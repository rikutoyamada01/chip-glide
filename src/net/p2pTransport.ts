import {
  decodePacket,
  encodeActionIntent,
  encodeChipHover,
  encodeJoinRequest,
  encodePingPong,
  encodeSnapshotSync,
  type DecodedPacket,
} from './protocol';
import {
  createSignalingClient,
  resolveNetworkConfig,
  type NetworkRuntimeConfig,
  type SignalMessage,
  type SignalingClient,
} from './signaling';
import { decodeSdpToken, encodeSdpToken } from './sdpCodec';
import type { ActionType } from '../core/types';
import type { ConnectionMode } from '../observability/telemetry';

export type TransportStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface PeerWebRTCStats {
  peerId: string;
  iceConnectionState: RTCIceConnectionState;
  connectionState: RTCPeerConnectionState | 'unknown';
  dtlsState: string;
  reliableState: RTCDataChannelState | 'none';
  unreliableState: RTCDataChannelState | 'none';
  bytesSent: number;
  bytesReceived: number;
  messagesSent: number;
  messagesReceived: number;
  currentRoundTripTimeMs: number | null;
}

export interface TransportDiagnosticsSnapshot {
  mode: ConnectionMode;
  status: TransportStatus;
  signalingConnected: boolean;
  connectedPeers: number;
  openReliableChannels: number;
  openUnreliableChannels: number;
  peers: PeerWebRTCStats[];
}

export interface StarTransportCallbacks {
  onPacket: (packet: DecodedPacket, byteLength: number, fromPeerId?: string) => void;
  onStatusChange: (status: TransportStatus) => void;
  onTransportModeChange?: (mode: ConnectionMode) => void;
  onPeerOpen?: (peerId: string) => void;
  onPeerClose?: (peerId: string) => void;
  onRttUpdate?: (rttMs: number) => void;
  onReconnectComplete?: (durationMs: number) => void;
  onPacketDecodeError?: (byteLength: number) => void;
}

interface PeerEntry {
  peerId: string;
  pc: RTCPeerConnection;
  reliable: RTCDataChannel | null;
  unreliable: RTCDataChannel | null;
  pendingIce: RTCIceCandidateInit[];
  remoteDescSet: boolean;
  opened: boolean;
  createdAt: number;
  lastSeenAt: number;
}

/**
 * Serverless & Signaled Star-Topology P2P Transport
 *
 * Uses the exact same binary protocol (9B ActionIntent, 6B ChipHover, 32-bit Snapshot frames) across:
 * 1. Real WebRTC DataChannel (dual channel: Reliable ordered + Unreliable maxRetransmits=0)
 *    paired automatically via pluggable Signaling (LAN WebSocket / Firebase RTDB) or offline SDP exchange.
 * 2. BroadcastChannel fallback for instant zero-server multi-tab Host <-> Guest sync on the same browser.
 */
export class StarP2PTransport {
  private roomCode: string;
  private localPeerId: string;
  private isHost: boolean;
  private callbacks: StarTransportCallbacks;
  private config: NetworkRuntimeConfig;
  private bc: BroadcastChannel | null = null;
  private signaling: SignalingClient | null = null;
  private signalingConnected = false;
  private peers = new Map<string, PeerEntry>();
  private seq = 0;
  private pingTimer: number | null = null;
  private reconnectTimer: number | null = null;
  private reconnectingSince: number | null = null;
  private status: TransportStatus = 'disconnected';
  private transportMode: ConnectionMode = 'broadcast-local';
  private destroyed = false;

  constructor(
    roomCode: string,
    isHost: boolean,
    callbacks: StarTransportCallbacks,
    localPeerId?: string,
    runtimeConfig?: Partial<NetworkRuntimeConfig>
  ) {
    this.roomCode = roomCode.toUpperCase();
    this.isHost = isHost;
    this.callbacks = callbacks;
    this.localPeerId = localPeerId ?? (isHost ? 'host-1' : `guest-${Math.random().toString(36).slice(2, 6)}`);
    const resolved = resolveNetworkConfig();
    this.config = {
      signalingUrl: runtimeConfig?.signalingUrl !== undefined ? runtimeConfig.signalingUrl : resolved.signalingUrl,
      rtdbBaseUrl: runtimeConfig?.rtdbBaseUrl !== undefined ? runtimeConfig.rtdbBaseUrl : resolved.rtdbBaseUrl,
      iceServers: runtimeConfig?.iceServers ?? resolved.iceServers,
      disableLocalBroadcast:
        runtimeConfig?.disableLocalBroadcast !== undefined
          ? runtimeConfig.disableLocalBroadcast
          : resolved.disableLocalBroadcast,
    };
  }

  public getTransportMode(): ConnectionMode {
    return this.transportMode;
  }

  public getStatus(): TransportStatus {
    return this.status;
  }

  public getConnectedPeerCount(): number {
    let count = 0;
    for (const peer of this.peers.values()) {
      if (peer.opened && peer.reliable && peer.reliable.readyState === 'open') {
        count += 1;
      }
    }
    return count;
  }

  public isPeerConnected(peerId: string): boolean {
    const peer = this.peers.get(peerId);
    return Boolean(peer?.opened && peer.reliable && peer.reliable.readyState === 'open');
  }

  private setStatus(next: TransportStatus): void {
    if (this.status === next) return;
    this.status = next;
    this.callbacks.onStatusChange(next);
  }

  private setTransportMode(mode: ConnectionMode): void {
    if (this.transportMode === mode) return;
    this.transportMode = mode;
    this.callbacks.onTransportModeChange?.(mode);
  }

  /**
   * Connects both cross-device WebRTC signaling (when configured / on LAN) and
   * local same-browser BroadcastChannel fallback (unless disabled).
   */
  public async connect(): Promise<void> {
    if (this.destroyed) return;
    this.setStatus('connecting');

    if (!this.config.disableLocalBroadcast) {
      this.attachLocalBroadcastChannel();
    }

    const client = createSignalingClient(
      this.config,
      this.roomCode,
      this.localPeerId,
      this.isHost ? 'host' : 'guest'
    );

    if (client && typeof RTCPeerConnection !== 'undefined') {
      this.signaling = client;
      client.onStatus?.((connected) => {
        this.signalingConnected = connected;
        if (connected && !this.isHost && this.getConnectedPeerCount() === 0 && !this.destroyed) {
          // Join message already triggers host offer; only retry after 5s if handshake stalls
          this.scheduleGuestReconnect(5000);
        }
      });
      client.onMessage((msg) => {
        void this.handleSignalMessage(msg);
      });
      const ok = await client.connect();
      this.signalingConnected = ok;
      if (ok) {
        this.setTransportMode('webrtc-p2p');
        if (this.isHost) {
          this.setStatus('connected');
        }
        this.startHeartbeat();
        return;
      }
    }

    // Fallback: BroadcastChannel-only mode
    if (this.bc) {
      this.setTransportMode('broadcast-local');
      this.setStatus('connected');
      this.startHeartbeat();
    }
  }

  /**
   * Starts instant serverless BroadcastChannel transport (multi-tab same-device sync).
   */
  public connectLocalChannel(): void {
    this.setStatus('connecting');
    this.attachLocalBroadcastChannel();
    this.setTransportMode('broadcast-local');
    this.setStatus('connected');
    this.startHeartbeat();
  }

  private attachLocalBroadcastChannel(): void {
    if (this.bc || typeof BroadcastChannel === 'undefined') return;
    this.bc = new BroadcastChannel(`chip-glide-room-${this.roomCode}`);
    this.bc.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
      this.handleIncomingBytes(new Uint8Array(ev.data), 'local-bc');
    };
  }

  private async handleSignalMessage(msg: SignalMessage): Promise<void> {
    if (this.destroyed) return;

    if (msg.type === 'peer_joined') {
      if (this.isHost && msg.role === 'guest') {
        await this.initiateSignaledOffer(msg.peerId);
      }
      return;
    }

    if (msg.type === 'reconnect_req') {
      if (this.isHost && msg.from && msg.from !== this.localPeerId) {
        await this.initiateSignaledOffer(msg.from);
      }
      return;
    }

    if (msg.type === 'peer_left') {
      const existing = this.peers.get(msg.peerId);
      if (existing) {
        this.closePeerEntry(msg.peerId, existing, false);
      }
      return;
    }

    if (msg.type === 'offer') {
      if (msg.to !== this.localPeerId) return;
      await this.handleSignaledOffer(msg.from, msg.sdp);
      return;
    }

    if (msg.type === 'answer') {
      if (msg.to !== this.localPeerId) return;
      const entry = this.peers.get(msg.from);
      if (!entry) return;
      try {
        if (entry.pc.signalingState === 'have-local-offer') {
          await entry.pc.setRemoteDescription(msg.sdp);
          entry.remoteDescSet = true;
          await this.flushPendingIce(entry);
        }
      } catch {
        // Ignore stale answer race
      }
      return;
    }

    if (msg.type === 'ice') {
      if (msg.to !== this.localPeerId) return;
      const entry = this.peers.get(msg.from);
      if (!entry) return;
      if (entry.remoteDescSet) {
        await entry.pc.addIceCandidate(msg.candidate).catch(() => {});
      } else {
        entry.pendingIce.push(msg.candidate);
      }
    }
  }

  private createPeerEntry(peerId: string): PeerEntry {
    const existing = this.peers.get(peerId);
    if (existing) {
      this.closePeerEntry(peerId, existing, true);
    }

    const pc = new RTCPeerConnection({
      iceServers: this.config.iceServers,
    });

    const now = performance.now();
    const entry: PeerEntry = {
      peerId,
      pc,
      reliable: null,
      unreliable: null,
      pendingIce: [],
      remoteDescSet: false,
      opened: false,
      createdAt: now,
      lastSeenAt: now,
    };
    this.peers.set(peerId, entry);

    pc.onicecandidate = (ev) => {
      if (ev.candidate && this.signaling && !this.destroyed) {
        this.signaling.send({
          type: 'ice',
          from: this.localPeerId,
          to: peerId,
          candidate: ev.candidate.toJSON(),
        });
      }
    };

    const handleDisconnect = () => {
      if (this.destroyed) return;
      // Ignore if this peer entry was already replaced by a newer PC
      if (this.peers.get(peerId) !== entry) return;
      const iceState = pc.iceConnectionState;
      const connState = pc.connectionState;
      if (
        iceState === 'disconnected' ||
        iceState === 'failed' ||
        iceState === 'closed' ||
        connState === 'disconnected' ||
        connState === 'failed' ||
        connState === 'closed'
      ) {
        this.onPeerDropped(peerId, entry);
      } else if (
        (iceState === 'connected' || iceState === 'completed') &&
        entry.reliable?.readyState === 'open' &&
        !entry.opened
      ) {
        entry.opened = true;
        entry.lastSeenAt = performance.now();
        this.setStatus('connected');
        this.callbacks.onPeerOpen?.(peerId);
      }
    };

    pc.oniceconnectionstatechange = handleDisconnect;
    pc.onconnectionstatechange = handleDisconnect;

    return entry;
  }

  private async initiateSignaledOffer(peerId: string): Promise<void> {
    if (!this.signaling || this.destroyed) return;
    const existing = this.peers.get(peerId);
    if (
      existing &&
      !existing.opened &&
      existing.pc.signalingState !== 'closed' &&
      (existing.pc.iceConnectionState === 'checking' ||
        (existing.pc.signalingState === 'have-local-offer' &&
          performance.now() - existing.createdAt < 2500))
    ) {
      return;
    }
    const entry = this.createPeerEntry(peerId);
    const reliable = entry.pc.createDataChannel('cg-reliable', { ordered: true });
    const unreliable = entry.pc.createDataChannel('cg-unreliable', {
      ordered: false,
      maxRetransmits: 0,
    });
    entry.reliable = reliable;
    entry.unreliable = unreliable;
    this.wireDataChannel(entry, reliable, true);
    this.wireDataChannel(entry, unreliable, false);

    try {
      const offer = await entry.pc.createOffer();
      await entry.pc.setLocalDescription(offer);
      if (entry.pc.localDescription) {
        this.signaling.send({
          type: 'offer',
          from: this.localPeerId,
          to: peerId,
          sdp: entry.pc.localDescription.toJSON
            ? entry.pc.localDescription.toJSON()
            : { type: entry.pc.localDescription.type, sdp: entry.pc.localDescription.sdp },
        });
      }
    } catch {
      // Peer connection closed mid-offer
    }
  }

  private async handleSignaledOffer(
    fromPeerId: string,
    sdp: RTCSessionDescriptionInit
  ): Promise<void> {
    if (!this.signaling || this.destroyed) return;
    const entry = this.createPeerEntry(fromPeerId);

    entry.pc.ondatachannel = (ev) => {
      if (ev.channel.label === 'cg-unreliable') {
        entry.unreliable = ev.channel;
        this.wireDataChannel(entry, ev.channel, false);
      } else {
        entry.reliable = ev.channel;
        this.wireDataChannel(entry, ev.channel, true);
      }
    };

    try {
      await entry.pc.setRemoteDescription(sdp);
      entry.remoteDescSet = true;
      await this.flushPendingIce(entry);

      const answer = await entry.pc.createAnswer();
      await entry.pc.setLocalDescription(answer);
      if (entry.pc.localDescription) {
        this.signaling.send({
          type: 'answer',
          from: this.localPeerId,
          to: fromPeerId,
          sdp: entry.pc.localDescription.toJSON
            ? entry.pc.localDescription.toJSON()
            : { type: entry.pc.localDescription.type, sdp: entry.pc.localDescription.sdp },
        });
      }
    } catch {
      // Ignore offer error if peer reset concurrently
    }
  }

  private async flushPendingIce(entry: PeerEntry): Promise<void> {
    while (entry.pendingIce.length > 0) {
      const cand = entry.pendingIce.shift()!;
      await entry.pc.addIceCandidate(cand).catch(() => {});
    }
  }

  /**
   * Creates a compressed WebRTC Offer token (`CG1...` / `CG0...`) for zero-server QR/text exchange
   * using local host/mDNS candidates (plus STUN when configured).
   */
  public async createWebRTCOffer(peerId: string): Promise<string> {
    const entry = this.createPeerEntry(peerId);
    const reliable = entry.pc.createDataChannel('cg-reliable', { ordered: true });
    const unreliable = entry.pc.createDataChannel('cg-unreliable', {
      ordered: false,
      maxRetransmits: 0,
    });
    entry.reliable = reliable;
    entry.unreliable = unreliable;
    this.wireDataChannel(entry, reliable, true);
    this.wireDataChannel(entry, unreliable, false);

    const offer = await entry.pc.createOffer();
    await entry.pc.setLocalDescription(offer);
    await this.waitForIceComplete(entry.pc, 1500);
    const local = entry.pc.localDescription;
    if (!local?.sdp) {
      throw new Error('招待コードを作成できませんでした');
    }
    return encodeSdpToken({
      type: 'offer',
      sdp: local.sdp,
      roomCode: this.roomCode,
    });
  }

  public async acceptWebRTCOffer(peerId: string, encodedOffer: string): Promise<string> {
    const decoded = await decodeSdpToken(encodedOffer);
    if (decoded.type !== 'offer') {
      throw new Error('ホストの招待コードではありません');
    }
    const entry = this.createPeerEntry(peerId);

    entry.pc.ondatachannel = (ev) => {
      if (ev.channel.label === 'cg-unreliable') {
        entry.unreliable = ev.channel;
        this.wireDataChannel(entry, ev.channel, false);
      } else {
        entry.reliable = ev.channel;
        this.wireDataChannel(entry, ev.channel, true);
      }
    };

    await entry.pc.setRemoteDescription({ type: 'offer', sdp: decoded.sdp });
    entry.remoteDescSet = true;
    const answer = await entry.pc.createAnswer();
    await entry.pc.setLocalDescription(answer);
    await this.waitForIceComplete(entry.pc, 1500);
    const local = entry.pc.localDescription;
    if (!local?.sdp) {
      throw new Error('返答コードを作成できませんでした');
    }
    return encodeSdpToken({
      type: 'answer',
      sdp: local.sdp,
      roomCode: decoded.roomCode ?? this.roomCode,
    });
  }

  public async completeWebRTCAnswer(peerId: string, encodedAnswer: string): Promise<void> {
    const decoded = await decodeSdpToken(encodedAnswer);
    if (decoded.type !== 'answer') {
      throw new Error('ゲストの返答コードではありません');
    }
    const entry = this.peers.get(peerId);
    if (!entry) {
      throw new Error('招待QRを先に作成してください');
    }
    await entry.pc.setRemoteDescription({ type: 'answer', sdp: decoded.sdp });
    entry.remoteDescSet = true;
  }

  private wireDataChannel(entry: PeerEntry, dc: RTCDataChannel, isReliable: boolean): void {
    dc.binaryType = 'arraybuffer';
    dc.onerror = () => {
      // Transient WebKit RTCDataChannel error during teardown is handled by onclose / liveness watchdog
    };
    dc.onopen = () => {
      if (this.destroyed || this.peers.get(entry.peerId) !== entry) return;
      this.setTransportMode('webrtc-p2p');
      this.startHeartbeat();

      if (isReliable) {
        if (this.reconnectTimer !== null) {
          window.clearTimeout(this.reconnectTimer);
          this.reconnectTimer = null;
        }
        if (this.reconnectingSince !== null) {
          const elapsed = Math.max(1, performance.now() - this.reconnectingSince);
          this.reconnectingSince = null;
          this.callbacks.onReconnectComplete?.(elapsed);
        }
        entry.opened = true;
        entry.lastSeenAt = performance.now();
        this.setStatus('connected');
        this.callbacks.onPeerOpen?.(entry.peerId);
        // Immediately measure RTT once channel opens
        if (!this.isHost) {
          this.sendRawToPeer(entry, encodePingPong(false, Date.now() & 0xffffffff), true);
        }
      }
    };
    dc.onclose = () => {
      if (this.destroyed || this.peers.get(entry.peerId) !== entry) return;
      if (isReliable) {
        this.onPeerDropped(entry.peerId, entry);
      }
    };
    dc.onmessage = (ev: MessageEvent<ArrayBuffer | Blob>) => {
      if (this.destroyed) return;
      if (ev.data instanceof ArrayBuffer) {
        this.handleIncomingBytes(new Uint8Array(ev.data), entry.peerId);
      } else if (typeof Blob !== 'undefined' && ev.data instanceof Blob) {
        void ev.data.arrayBuffer().then((ab) => {
          if (!this.destroyed) {
            this.handleIncomingBytes(new Uint8Array(ab), entry.peerId);
          }
        });
      }
    };
  }

  private onPeerDropped(peerId: string, entry: PeerEntry): void {
    if (this.destroyed || this.peers.get(peerId) !== entry) return;
    const wasOpened = entry.opened;
    entry.opened = false;
    if (wasOpened) {
      this.callbacks.onPeerClose?.(peerId);
    }

    if (this.reconnectingSince === null) {
      this.reconnectingSince = performance.now();
    }

    if (!this.isHost) {
      this.setStatus('reconnecting');
      this.scheduleGuestReconnect();
    } else if (this.getConnectedPeerCount() === 0 && !this.bc) {
      this.setStatus('reconnecting');
    }
  }

  private hasActiveHandshake(): boolean {
    const now = performance.now();
    for (const entry of this.peers.values()) {
      if (entry.pc.signalingState === 'closed') continue;
      if (
        entry.pc.iceConnectionState === 'checking' ||
        entry.pc.iceConnectionState === 'connected' ||
        entry.pc.iceConnectionState === 'completed' ||
        now - entry.createdAt < 4000
      ) {
        return true;
      }
    }
    return false;
  }

  private scheduleGuestReconnect(delayMs = 300): void {
    if (this.destroyed || this.isHost || this.reconnectTimer !== null) return;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (this.destroyed || this.getConnectedPeerCount() > 0) return;
      if (this.hasActiveHandshake()) {
        // Wait for current Slow-3G ICE/DTLS handshake to finish before retrying
        this.scheduleGuestReconnect(3000);
        return;
      }
      if (this.signaling) {
        if (this.signalingConnected) {
          this.signaling.send({ type: 'reconnect_req', from: this.localPeerId });
        } else {
          void this.signaling.connect();
        }
        // Keep retrying if peer still has not opened after handover jitter
        this.scheduleGuestReconnect(4500);
      }
    }, delayMs);
  }

  /**
   * Called when iOS Safari returns to foreground (`visibilitychange: visible`)
   * or the browser regains network connectivity (`window.online`).
   * Triggers immediate reconnection if the WebRTC DataChannel dropped while suspended.
   */
  public handleNetworkResume(): void {
    if (this.destroyed) return;
    if (this.transportMode !== 'webrtc-p2p' && !this.signaling) return;

    if (!this.isHost && this.getConnectedPeerCount() === 0) {
      if (this.reconnectingSince === null) {
        this.reconnectingSince = performance.now();
      }
      this.setStatus('reconnecting');
      if (this.signaling) {
        if (!this.signalingConnected) {
          // Opening WebSocket immediately sends `join` -> Host sends a single clean Offer
          void this.signaling.connect();
        } else {
          this.signaling.send({ type: 'reconnect_req', from: this.localPeerId });
          this.scheduleGuestReconnect(4500);
        }
      }
    } else if (this.isHost && this.signaling && !this.signalingConnected) {
      void this.signaling.connect();
    }
  }

  /**
   * Drops active peer connections without destroying the transport (used to
   * simulate sudden iOS background suspension or Wi-Fi->5G handover in tests).
   */
  public forceDropPeersForRecoveryTest(): void {
    if (this.destroyed) return;
    if (this.reconnectingSince === null) {
      this.reconnectingSince = performance.now();
    }
    for (const [pid, entry] of [...this.peers.entries()]) {
      this.closePeerEntry(pid, entry, true);
    }
    this.setStatus('reconnecting');
  }

  private closePeerEntry(peerId: string, entry: PeerEntry, silent: boolean): void {
    entry.pc.onicecandidate = null;
    entry.pc.oniceconnectionstatechange = null;
    entry.pc.onconnectionstatechange = null;
    entry.pc.ondatachannel = null;
    if (entry.reliable) {
      entry.reliable.onopen = null;
      entry.reliable.onclose = null;
      entry.reliable.onerror = null;
      entry.reliable.onmessage = null;
      try {
        entry.reliable.close();
      } catch {
        // Ignore already-closed channel
      }
    }
    if (entry.unreliable) {
      entry.unreliable.onopen = null;
      entry.unreliable.onclose = null;
      entry.unreliable.onerror = null;
      entry.unreliable.onmessage = null;
      try {
        entry.unreliable.close();
      } catch {
        // Ignore already-closed channel
      }
    }
    try {
      entry.pc.close();
    } catch {
      // Ignore already-closed PC
    }
    if (this.peers.get(peerId) === entry) {
      this.peers.delete(peerId);
    }
    if (!silent && entry.opened) {
      this.callbacks.onPeerClose?.(peerId);
    }
  }

  private handleIncomingBytes(bytes: Uint8Array, fromPeerId: string): void {
    const senderPeer = this.peers.get(fromPeerId);
    if (senderPeer) {
      senderPeer.lastSeenAt = performance.now();
    }
    const decoded = decodePacket(bytes);
    if (!decoded) {
      this.callbacks.onPacketDecodeError?.(bytes.byteLength);
      return;
    }
    if (decoded.type === 'ping') {
      const pong = encodePingPong(true, decoded.timestamp);
      if (senderPeer) {
        this.sendRawToPeer(senderPeer, pong, true);
      } else {
        this.sendRaw(pong, true);
      }
      return;
    }
    if (decoded.type === 'pong') {
      const nowLow = Date.now() & 0xffffffff;
      const diff = (nowLow - decoded.timestamp) >>> 0;
      const rtt = Math.max(1, Math.min(diff, 9999));
      this.callbacks.onRttUpdate?.(rtt);
      return;
    }
    this.callbacks.onPacket(decoded, bytes.byteLength, fromPeerId);
  }

  private waitForIceComplete(pc: RTCPeerConnection, timeoutMs: number): Promise<void> {
    return new Promise((resolve) => {
      if (pc.iceGatheringState === 'complete') {
        resolve();
        return;
      }
      const timer = window.setTimeout(resolve, timeoutMs);
      pc.onicegatheringstatechange = () => {
        if (pc.iceGatheringState === 'complete') {
          window.clearTimeout(timer);
          resolve();
        }
      };
    });
  }

  private startHeartbeat(): void {
    if (this.pingTimer !== null) return;
    this.pingTimer = window.setInterval(() => {
      if (this.destroyed) return;
      if (!this.isHost) {
        this.sendRaw(encodePingPong(false, Date.now() & 0xffffffff), true);
        return;
      }
      // Host liveness watchdog: detects sudden battery-death / silent UDP drops within ~4.5s
      const now = performance.now();
      for (const [pid, peer] of [...this.peers.entries()]) {
        if (peer.opened && now - peer.lastSeenAt > 4500) {
          this.onPeerDropped(pid, peer);
        }
      }
    }, 1500);
  }

  public sendActionIntent(playerIndex: number, action: ActionType, amount: number): number {
    this.seq = (this.seq + 1) & 0xffff;
    const bytes = encodeActionIntent(this.seq, playerIndex, action, amount);
    this.sendRaw(bytes, true);
    return bytes.byteLength;
  }

  public sendChipHover(playerIndex: number, amount: number): number {
    const bytes = encodeChipHover(playerIndex, amount);
    this.sendRaw(bytes, false);
    return bytes.byteLength;
  }

  public sendSnapshot(stateVersion: number, json: string, targetPeerId?: string): number {
    const bytes = encodeSnapshotSync(stateVersion, json);
    if (targetPeerId) {
      const peer = this.peers.get(targetPeerId);
      if (peer) {
        this.sendRawToPeer(peer, bytes, true);
        return bytes.byteLength;
      }
    }
    this.sendRaw(bytes, true);
    return bytes.byteLength;
  }

  public sendJoinRequest(playerId: string, playerName: string): void {
    this.sendRaw(encodeJoinRequest(playerId, playerName), true);
  }

  private sendRawToPeer(peer: PeerEntry, bytes: Uint8Array, reliable: boolean): void {
    if (!peer.opened) return;
    const ch = reliable ? peer.reliable : (peer.unreliable ?? peer.reliable);
    if (!ch || ch.readyState !== 'open') return;
    const ab = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(ab).set(bytes);
    try {
      ch.send(ab);
    } catch {
      // Channel closing concurrently
    }
  }

  private sendRaw(bytes: Uint8Array, reliable: boolean): void {
    const ab = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(ab).set(bytes);
    if (this.bc) {
      this.bc.postMessage(ab);
    }
    for (const peer of this.peers.values()) {
      if (!peer.opened) continue;
      const ch = reliable ? peer.reliable : (peer.unreliable ?? peer.reliable);
      if (ch && ch.readyState === 'open') {
        try {
          ch.send(ab);
        } catch {
          // Ignore send failure on closing channel
        }
      }
    }
  }

  /**
   * Collects PII-free WebRTC stats from active RTCPeerConnections (via pc.getStats()).
   * Never exposes IP addresses, mDNS hostnames, or raw SDP payloads.
   */
  public async getConnectionStats(): Promise<TransportDiagnosticsSnapshot> {
    const peerStats: PeerWebRTCStats[] = [];
    let openReliable = 0;
    let openUnreliable = 0;

    for (const entry of this.peers.values()) {
      const reliableState = entry.reliable?.readyState ?? 'none';
      const unreliableState = entry.unreliable?.readyState ?? 'none';
      if (reliableState === 'open') openReliable += 1;
      if (unreliableState === 'open') openUnreliable += 1;

      let dtlsState = 'unknown';
      let bytesSent = 0;
      let bytesReceived = 0;
      let messagesSent = 0;
      let messagesReceived = 0;
      let currentRoundTripTimeMs: number | null = null;

      try {
        const report = await entry.pc.getStats();
        report.forEach((stat: Record<string, unknown>) => {
          if (stat.type === 'transport' && typeof stat.dtlsState === 'string') {
            dtlsState = stat.dtlsState;
          }
          if (stat.type === 'data-channel') {
            if (typeof stat.bytesSent === 'number') bytesSent += stat.bytesSent;
            if (typeof stat.bytesReceived === 'number') bytesReceived += stat.bytesReceived;
            if (typeof stat.messagesSent === 'number') messagesSent += stat.messagesSent;
            if (typeof stat.messagesReceived === 'number') messagesReceived += stat.messagesReceived;
          }
          if (
            stat.type === 'candidate-pair' &&
            stat.state === 'succeeded' &&
            typeof stat.currentRoundTripTime === 'number'
          ) {
            currentRoundTripTimeMs = Math.round(stat.currentRoundTripTime * 1000);
          }
        });
      } catch {
        // getStats unsupported or peer closed
      }

      peerStats.push({
        peerId: entry.peerId,
        iceConnectionState: entry.pc.iceConnectionState,
        connectionState: entry.pc.connectionState ?? 'unknown',
        dtlsState,
        reliableState,
        unreliableState,
        bytesSent,
        bytesReceived,
        messagesSent,
        messagesReceived,
        currentRoundTripTimeMs,
      });
    }

    return {
      mode: this.transportMode,
      status: this.status,
      signalingConnected: this.signalingConnected,
      connectedPeers: openReliable,
      openReliableChannels: openReliable,
      openUnreliableChannels: openUnreliable,
      peers: peerStats,
    };
  }

  public destroy(): void {
    this.destroyed = true;
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.signaling?.close();
    this.signaling = null;
    this.signalingConnected = false;
    this.bc?.close();
    this.bc = null;
    for (const [pid, peer] of [...this.peers.entries()]) {
      this.closePeerEntry(pid, peer, true);
    }
    this.peers.clear();
    this.status = 'disconnected';
  }
}
