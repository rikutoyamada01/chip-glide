/**
 * Pluggable WebRTC Signaling Layer for Cross-Device Smartphone P2P
 *
 * Supports:
 * 1. WebSocket Signaling (built-in Vite LAN `/__signaling`, custom `VITE_SIGNALING_URL`, or `?signaling=`)
 * 2. Firebase Realtime Database REST Signaling (`VITE_FIREBASE_DATABASE_URL` or `?rtdb=`, Spark free tier)
 *
 * Strictly PII-free: signaling payloads carry only ephemeral peerId, role, SDP, and ICE candidates
 * and are never logged to telemetry/console.
 */

export type PeerRole = 'host' | 'guest';

export type SignalMessage =
  | { type: 'join'; roomCode: string; peerId: string; role: PeerRole }
  | { type: 'peer_joined'; peerId: string; role: PeerRole }
  | { type: 'peer_left'; peerId: string }
  | { type: 'reconnect_req'; from: string; to?: string }
  | { type: 'offer'; from: string; to: string; sdp: RTCSessionDescriptionInit }
  | { type: 'answer'; from: string; to: string; sdp: RTCSessionDescriptionInit }
  | { type: 'ice'; from: string; to: string; candidate: RTCIceCandidateInit };

export interface SignalingClient {
  connect(): Promise<boolean>;
  send(msg: SignalMessage): void;
  onMessage(handler: (msg: SignalMessage) => void): void;
  onStatus?(handler: (connected: boolean) => void): void;
  close(): void;
}

export interface NetworkRuntimeConfig {
  signalingUrl: string | null;
  rtdbBaseUrl: string | null;
  iceServers: RTCIceServer[];
  disableLocalBroadcast: boolean;
}

const DEFAULT_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

/**
 * Resolves runtime signaling and ICE server configuration from URL query parameters
 * and Vite build-time env vars.
 */
export function resolveNetworkConfig(): NetworkRuntimeConfig {
  const env =
    (import.meta as unknown as {
      env?: {
        VITE_SIGNALING_URL?: string;
        VITE_FIREBASE_DATABASE_URL?: string;
        VITE_ICE_SERVERS?: string;
        DEV?: boolean;
      };
    }).env ?? {};

  const params =
    typeof window !== 'undefined'
      ? new URLSearchParams(window.location.search)
      : new URLSearchParams();

  const stunParam = params.get('stun');
  let iceServers: RTCIceServer[] = DEFAULT_ICE_SERVERS;
  if (stunParam === 'none' || stunParam === 'off') {
    iceServers = [];
  } else if (stunParam) {
    const urls = stunParam
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (urls.length > 0) {
      iceServers = urls.map((u) => ({ urls: u }));
    }
  } else if (env.VITE_ICE_SERVERS) {
    const urls = env.VITE_ICE_SERVERS.split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (urls.length > 0) {
      iceServers = urls.map((u) => ({ urls: u }));
    }
  }

  const signalingParam = params.get('signaling');
  const signalingDisabled = signalingParam === 'off' || signalingParam === 'none';
  const rtdbBaseUrl = signalingDisabled
    ? null
    : (params.get('rtdb') ?? env.VITE_FIREBASE_DATABASE_URL ?? null);

  let signalingUrl = signalingDisabled
    ? null
    : (signalingParam ?? env.VITE_SIGNALING_URL ?? null);
  if (!signalingDisabled && !signalingUrl && !rtdbBaseUrl && typeof window !== 'undefined') {
    const host = window.location.hostname;
    const isLocalOrLan =
      host === 'localhost' ||
      host === '127.0.0.1' ||
      host === '[::1]' ||
      /^192\.168\./.test(host) ||
      /^10\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
    if (isLocalOrLan || env.DEV) {
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      signalingUrl = `${proto}//${window.location.host}/__signaling`;
    }
  }

  const disableLocalBroadcast = params.get('noBroadcast') === '1';

  return {
    signalingUrl,
    rtdbBaseUrl,
    iceServers,
    disableLocalBroadcast,
  };
}

/**
 * WebSocket Signaling Client with automatic exponential-backoff reconnection.
 */
export class WebSocketSignalingClient implements SignalingClient {
  private url: string;
  private roomCode: string;
  private peerId: string;
  private role: PeerRole;
  private ws: WebSocket | null = null;
  private messageHandler: ((msg: SignalMessage) => void) | null = null;
  private statusHandler: ((connected: boolean) => void) | null = null;
  private pendingQueue: SignalMessage[] = [];
  private closed = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;

  constructor(url: string, roomCode: string, peerId: string, role: PeerRole) {
    this.url = url;
    this.roomCode = roomCode.toUpperCase();
    this.peerId = peerId;
    this.role = role;
  }

  public onMessage(handler: (msg: SignalMessage) => void): void {
    this.messageHandler = handler;
  }

  public onStatus(handler: (connected: boolean) => void): void {
    this.statusHandler = handler;
  }

  public connect(): Promise<boolean> {
    if (this.closed || typeof WebSocket === 'undefined') {
      return Promise.resolve(false);
    }
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      return Promise.resolve(true);
    }
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const stale = this.ws;
      stale.onopen = null;
      stale.onmessage = null;
      stale.onerror = null;
      stale.onclose = null;
      try {
        stale.close();
      } catch {
        // Ignore already-closed socket
      }
      this.ws = null;
    }
    return new Promise<boolean>((resolve) => {
      let settled = false;
      const finish = (ok: boolean) => {
        if (!settled) {
          settled = true;
          resolve(ok);
        }
      };

      const timeout = window.setTimeout(() => finish(false), 3500);

      let ws: WebSocket;
      try {
        ws = new WebSocket(this.url);
      } catch {
        window.clearTimeout(timeout);
        finish(false);
        return;
      }
      this.ws = ws;

      ws.onopen = () => {
        if (this.ws !== ws || this.closed) return;
        window.clearTimeout(timeout);
        this.reconnectAttempts = 0;
        this.statusHandler?.(true);
        const joinMsg: SignalMessage = {
          type: 'join',
          roomCode: this.roomCode,
          peerId: this.peerId,
          role: this.role,
        };
        ws.send(JSON.stringify(joinMsg));
        while (this.pendingQueue.length > 0 && ws.readyState === WebSocket.OPEN) {
          const next = this.pendingQueue.shift()!;
          ws.send(JSON.stringify(next));
        }
        finish(true);
      };

      ws.onmessage = (ev: MessageEvent<string>) => {
        if (this.ws !== ws || this.closed) return;
        try {
          const parsed = JSON.parse(String(ev.data)) as SignalMessage;
          if (parsed && typeof parsed.type === 'string') {
            this.messageHandler?.(parsed);
          }
        } catch {
          // Ignore malformed signaling frame
        }
      };

      ws.onerror = () => {
        if (this.ws !== ws) return;
        window.clearTimeout(timeout);
        finish(false);
      };

      ws.onclose = () => {
        if (this.ws !== ws) return;
        window.clearTimeout(timeout);
        this.ws = null;
        this.statusHandler?.(false);
        finish(false);
        if (!this.closed) {
          this.scheduleReconnect();
        }
      };
    });
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer !== null) return;
    const delayMs = Math.min(4000, 300 * Math.pow(1.6, this.reconnectAttempts));
    this.reconnectAttempts += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.closed) {
        void this.connect();
      }
    }, delayMs);
  }

  public send(msg: SignalMessage): void {
    if (this.closed) return;
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(msg));
    } else {
      if (this.pendingQueue.length < 64) {
        this.pendingQueue.push(msg);
      }
    }
  }

  public close(): void {
    this.closed = true;
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    this.pendingQueue = [];
    if (this.ws) {
      this.ws.onopen = null;
      this.ws.onmessage = null;
      this.ws.onerror = null;
      this.ws.onclose = null;
      this.ws.close();
      this.ws = null;
    }
  }
}

/**
 * Firebase Realtime Database REST Signaling Client (Spark free-tier compatible, zero SDK bloat).
 * Exchanges tiny SDP/ICE envelopes under `/cg_sig/<roomCode>/mailbox/<peerId>`.
 */
export class FirebaseRtdbSignalingClient implements SignalingClient {
  private baseUrl: string;
  private roomCode: string;
  private peerId: string;
  private role: PeerRole;
  private messageHandler: ((msg: SignalMessage) => void) | null = null;
  private statusHandler: ((connected: boolean) => void) | null = null;
  private pollTimer: number | null = null;
  private closed = false;
  private seenMsgKeys = new Set<string>();
  private seenPeers = new Set<string>();

  constructor(baseUrl: string, roomCode: string, peerId: string, role: PeerRole) {
    this.baseUrl = baseUrl.replace(/\/+$/, '');
    this.roomCode = roomCode.toUpperCase();
    this.peerId = peerId;
    this.role = role;
  }

  public onMessage(handler: (msg: SignalMessage) => void): void {
    this.messageHandler = handler;
  }

  public onStatus(handler: (connected: boolean) => void): void {
    this.statusHandler = handler;
  }

  public async connect(): Promise<boolean> {
    if (this.closed) return false;
    try {
      const peerUrl = `${this.baseUrl}/cg_sig/${encodeURIComponent(this.roomCode)}/peers/${encodeURIComponent(this.peerId)}.json`;
      const res = await fetch(peerUrl, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ role: this.role, ts: Date.now() }),
      });
      if (!res.ok) return false;
      this.statusHandler?.(true);
      this.startPolling();
      return true;
    } catch {
      return false;
    }
  }

  private startPolling(): void {
    if (this.pollTimer !== null) return;
    const poll = async () => {
      if (this.closed) return;
      try {
        const roomUrl = `${this.baseUrl}/cg_sig/${encodeURIComponent(this.roomCode)}.json`;
        const res = await fetch(roomUrl);
        if (!res.ok) return;
        const data = (await res.json()) as {
          peers?: Record<string, { role: PeerRole; ts: number }>;
          mailbox?: Record<string, Record<string, SignalMessage>>;
        } | null;
        if (!data) return;

        // Discover peers
        if (data.peers) {
          for (const [pid, info] of Object.entries(data.peers)) {
            if (pid === this.peerId || this.seenPeers.has(pid)) continue;
            this.seenPeers.add(pid);
            this.messageHandler?.({ type: 'peer_joined', peerId: pid, role: info.role });
          }
        }

        // Consume mailbox messages addressed to this peer
        const inbox = data.mailbox?.[this.peerId];
        if (inbox) {
          for (const [key, msg] of Object.entries(inbox)) {
            if (this.seenMsgKeys.has(key)) continue;
            this.seenMsgKeys.add(key);
            this.messageHandler?.(msg);
          }
        }
      } catch {
        // Retry on next poll tick
      }
    };
    void poll();
    this.pollTimer = window.setInterval(() => void poll(), 450);
  }

  public send(msg: SignalMessage): void {
    if (this.closed) return;
    if ('to' in msg && msg.to) {
      const url = `${this.baseUrl}/cg_sig/${encodeURIComponent(this.roomCode)}/mailbox/${encodeURIComponent(msg.to)}.json`;
      void fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(msg),
      }).catch(() => {});
    }
  }

  public close(): void {
    this.closed = true;
    if (this.pollTimer !== null) {
      window.clearInterval(this.pollTimer);
      this.pollTimer = null;
    }
    const peerUrl = `${this.baseUrl}/cg_sig/${encodeURIComponent(this.roomCode)}/peers/${encodeURIComponent(this.peerId)}.json`;
    void fetch(peerUrl, { method: 'DELETE' }).catch(() => {});
  }
}

export function createSignalingClient(
  config: NetworkRuntimeConfig,
  roomCode: string,
  peerId: string,
  role: PeerRole
): SignalingClient | null {
  if (config.signalingUrl) {
    return new WebSocketSignalingClient(config.signalingUrl, roomCode, peerId, role);
  }
  if (config.rtdbBaseUrl) {
    return new FirebaseRtdbSignalingClient(config.rtdbBaseUrl, roomCode, peerId, role);
  }
  return null;
}
