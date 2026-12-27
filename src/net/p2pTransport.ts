import {
  decodePacket,
  encodeActionIntent,
  encodeChipHover,
  encodeJoinRequest,
  encodePingPong,
  encodeSnapshotSync,
  type DecodedPacket,
} from './protocol';
import type { ActionType } from '../core/types';

export type TransportStatus = 'disconnected' | 'connecting' | 'connected' | 'reconnecting';

export interface StarTransportCallbacks {
  onPacket: (packet: DecodedPacket, byteLength: number) => void;
  onStatusChange: (status: TransportStatus) => void;
  onRttUpdate?: (rttMs: number) => void;
  onReconnectComplete?: (durationMs: number) => void;
  onPacketDecodeError?: (byteLength: number) => void;
}

/**
 * Serverless Star-Topology P2P Transport
 *
 * Uses the exact same binary protocol (9B ActionIntent, 6B ChipHover, Snapshot frames) across:
 * 1. BroadcastChannel (instant zero-server multi-tab Host <-> Guest sync on the same device)
 * 2. WebRTC DataChannel (dual channel: Reliable ordered + Unreliable maxRetransmits=0)
 *    with offline compressed SDP exchange for serverless LAN/P2P rooms.
 */
export class StarP2PTransport {
  private roomCode: string;
  private isHost: boolean;
  private callbacks: StarTransportCallbacks;
  private bc: BroadcastChannel | null = null;
  private peers = new Map<
    string,
    { pc: RTCPeerConnection; reliable: RTCDataChannel | null; unreliable: RTCDataChannel | null }
  >();
  private seq = 0;
  private pingTimer: number | null = null;
  private reconnectingSince: number | null = null;

  constructor(roomCode: string, isHost: boolean, callbacks: StarTransportCallbacks) {
    this.roomCode = roomCode.toUpperCase();
    this.isHost = isHost;
    this.callbacks = callbacks;
  }

  /**
   * Starts instant serverless BroadcastChannel transport (great for multi-tab demo & local fallback).
   */
  public connectLocalChannel(): void {
    this.callbacks.onStatusChange('connecting');
    if (typeof BroadcastChannel !== 'undefined') {
      this.bc = new BroadcastChannel(`chip-glide-room-${this.roomCode}`);
      this.bc.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
        const bytes = new Uint8Array(ev.data);
        const decoded = decodePacket(bytes);
        if (!decoded) {
          this.callbacks.onPacketDecodeError?.(bytes.byteLength);
          return;
        }
        if (decoded.type === 'ping') {
          this.sendRaw(encodePingPong(true, decoded.timestamp), true);
          return;
        }
        if (decoded.type === 'pong') {
          const rtt = Math.max(1, (Date.now() & 0xffffffff) - decoded.timestamp);
          this.callbacks.onRttUpdate?.(Math.min(rtt, 999));
          return;
        }
        this.callbacks.onPacket(decoded, bytes.byteLength);
      };
    }
    this.callbacks.onStatusChange('connected');
    this.startHeartbeat();
  }

  /**
   * Creates a WebRTC Offer (Guest or Host) for serverless QR/text SDP exchange
   * using STUN + local mDNS host candidates.
   */
  public async createWebRTCOffer(peerId: string): Promise<string> {
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });

    const reliable = pc.createDataChannel('cg-reliable', { ordered: true });
    const unreliable = pc.createDataChannel('cg-unreliable', {
      ordered: false,
      maxRetransmits: 0,
    });
    this.wireDataChannel(reliable);
    this.wireDataChannel(unreliable);

    this.peers.set(peerId, { pc, reliable, unreliable });

    const offer = await pc.createOffer();
    await pc.setLocalDescription(offer);
    await this.waitForIceComplete(pc, 1800);
    return btoa(JSON.stringify(pc.localDescription));
  }

  public async acceptWebRTCOffer(peerId: string, encodedOffer: string): Promise<string> {
    const pc = new RTCPeerConnection({
      iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
    });
    const entry: {
      pc: RTCPeerConnection;
      reliable: RTCDataChannel | null;
      unreliable: RTCDataChannel | null;
    } = { pc, reliable: null, unreliable: null };
    this.peers.set(peerId, entry);

    pc.ondatachannel = (ev) => {
      if (ev.channel.label === 'cg-unreliable') {
        entry.unreliable = ev.channel;
      } else {
        entry.reliable = ev.channel;
      }
      this.wireDataChannel(ev.channel);
    };

    const desc = JSON.parse(atob(encodedOffer)) as RTCSessionDescriptionInit;
    await pc.setRemoteDescription(desc);
    const answer = await pc.createAnswer();
    await pc.setLocalDescription(answer);
    await this.waitForIceComplete(pc, 1800);
    return btoa(JSON.stringify(pc.localDescription));
  }

  public async completeWebRTCAnswer(peerId: string, encodedAnswer: string): Promise<void> {
    const entry = this.peers.get(peerId);
    if (!entry) return;
    const desc = JSON.parse(atob(encodedAnswer)) as RTCSessionDescriptionInit;
    await entry.pc.setRemoteDescription(desc);
  }

  private wireDataChannel(dc: RTCDataChannel): void {
    dc.binaryType = 'arraybuffer';
    dc.onopen = () => {
      if (this.reconnectingSince !== null) {
        const elapsed = Math.max(0, performance.now() - this.reconnectingSince);
        this.reconnectingSince = null;
        this.callbacks.onReconnectComplete?.(elapsed);
      }
      this.callbacks.onStatusChange('connected');
    };
    dc.onclose = () => {
      if (this.reconnectingSince === null) {
        this.reconnectingSince = performance.now();
      }
      this.callbacks.onStatusChange('reconnecting');
    };
    dc.onmessage = (ev: MessageEvent<ArrayBuffer>) => {
      const bytes = new Uint8Array(ev.data);
      const decoded = decodePacket(bytes);
      if (!decoded) {
        this.callbacks.onPacketDecodeError?.(bytes.byteLength);
        return;
      }
      this.callbacks.onPacket(decoded, bytes.byteLength);
    };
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
    if (this.pingTimer !== null) window.clearInterval(this.pingTimer);
    this.pingTimer = window.setInterval(() => {
      if (!this.isHost) {
        this.sendRaw(encodePingPong(false, Date.now() & 0xffffffff), true);
      }
    }, 5000);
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

  public sendSnapshot(stateVersion: number, json: string): number {
    const bytes = encodeSnapshotSync(stateVersion, json);
    this.sendRaw(bytes, true);
    return bytes.byteLength;
  }

  public sendJoinRequest(playerId: string, playerName: string): void {
    this.sendRaw(encodeJoinRequest(playerId, playerName), true);
  }

  private sendRaw(bytes: Uint8Array, reliable: boolean): void {
    const ab = new ArrayBuffer(bytes.byteLength);
    new Uint8Array(ab).set(bytes);
    if (this.bc) {
      this.bc.postMessage(ab);
    }
    for (const peer of this.peers.values()) {
      const ch = reliable ? peer.reliable : (peer.unreliable ?? peer.reliable);
      if (ch && ch.readyState === 'open') {
        ch.send(ab);
      }
    }
  }

  public destroy(): void {
    if (this.pingTimer !== null) {
      window.clearInterval(this.pingTimer);
      this.pingTimer = null;
    }
    this.bc?.close();
    this.bc = null;
    for (const peer of this.peers.values()) {
      peer.reliable?.close();
      peer.unreliable?.close();
      peer.pc.close();
    }
    this.peers.clear();
  }
}
