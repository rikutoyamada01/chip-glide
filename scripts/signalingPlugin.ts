import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';
import type { Plugin } from 'vite';
import { WebSocket, WebSocketServer } from 'ws';

interface RoomPeer {
  ws: WebSocket;
  peerId: string;
  role: 'host' | 'guest';
  roomCode: string;
}

export interface SignalingRelayOptions {
  /** Artificial one-way latency in milliseconds (for network condition simulation). */
  latencyMs?: number;
  /** Random jitter +/- ms added to latency. */
  jitterMs?: number;
  /** Probability [0..1] of dropping a non-join signaling packet (e.g. ICE candidate drop). */
  dropRate?: number;
}

export interface SignalingRelayController {
  wss: WebSocketServer;
  setImpairment(opts: SignalingRelayOptions): void;
  setOffline(offline: boolean): void;
  dropAllConnections(): void;
  getRoomPeers(roomCode: string): Array<{ peerId: string; role: 'host' | 'guest' }>;
  getStats(): {
    activeConnections: number;
    relayedMessages: number;
    droppedMessages: number;
  };
  close(): Promise<void>;
}

/**
 * Creates a lightweight room-scoped WebRTC signaling relay with optional
 * network impairment hooks (latency, jitter, packet drop, offline blackout)
 * for realistic smartphone connectivity simulation.
 */
export function createSignalingRelay(initialOpts: SignalingRelayOptions = {}): SignalingRelayController {
  const wss = new WebSocketServer({ noServer: true });
  const rooms = new Map<string, Map<string, RoomPeer>>();
  const wsToPeer = new Map<WebSocket, RoomPeer>();

  let impairment: SignalingRelayOptions = { ...initialOpts };
  let isOffline = false;
  let relayedMessages = 0;
  let droppedMessages = 0;

  const sendSafe = (target: WebSocket, payload: unknown, allowDrop = false) => {
    if (isOffline) {
      droppedMessages += 1;
      return;
    }
    if (allowDrop && impairment.dropRate && Math.random() < impairment.dropRate) {
      droppedMessages += 1;
      return;
    }
    const raw = JSON.stringify(payload);
    const baseDelay = impairment.latencyMs ?? 0;
    const jitter = impairment.jitterMs ? (Math.random() * 2 - 1) * impairment.jitterMs : 0;
    const delay = Math.max(0, Math.round(baseDelay + jitter));

    const deliver = () => {
      if (!isOffline && target.readyState === WebSocket.OPEN) {
        target.send(raw);
        relayedMessages += 1;
      }
    };

    if (delay > 0) {
      setTimeout(deliver, delay);
    } else {
      deliver();
    }
  };

  wss.on('connection', (ws) => {
    ws.on('message', (data) => {
      if (isOffline) {
        droppedMessages += 1;
        return;
      }
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(String(data)) as Record<string, unknown>;
      } catch {
        return;
      }

      if (msg.type === 'join') {
        const roomCode = String(msg.roomCode ?? '').toUpperCase().slice(0, 12);
        const peerId = String(msg.peerId ?? '');
        const role = msg.role === 'host' ? 'host' : 'guest';
        if (!roomCode || !peerId) return;

        let room = rooms.get(roomCode);
        if (!room) {
          room = new Map();
          rooms.set(roomCode, room);
        }

        // Notify existing peers of the newcomer, and inform newcomer of existing peers
        for (const existing of room.values()) {
          if (existing.peerId === peerId) continue;
          sendSafe(existing.ws, { type: 'peer_joined', peerId, role });
          sendSafe(ws, { type: 'peer_joined', peerId: existing.peerId, role: existing.role });
        }

        const peer: RoomPeer = { ws, peerId, role, roomCode };
        room.set(peerId, peer);
        wsToPeer.set(ws, peer);
        return;
      }

      const sender = wsToPeer.get(ws);
      if (!sender) return;
      const room = rooms.get(sender.roomCode);
      if (!room) return;

      if (msg.type === 'reconnect_req') {
        const targetId = typeof msg.to === 'string' ? msg.to : null;
        for (const peer of room.values()) {
          if (peer.peerId === sender.peerId) continue;
          if (!targetId || peer.peerId === targetId || peer.role === 'host') {
            sendSafe(peer.ws, { type: 'reconnect_req', from: sender.peerId, to: peer.peerId });
          }
        }
        return;
      }

      if (msg.type === 'offer' || msg.type === 'answer' || msg.type === 'ice') {
        const targetId = String(msg.to ?? '');
        const target = room.get(targetId);
        if (target) {
          // Allow simulated drop on trickle ICE candidates if dropRate > 0
          const allowDrop = msg.type === 'ice';
          sendSafe(target.ws, { ...msg, from: sender.peerId }, allowDrop);
        }
      }
    });

    ws.on('close', () => {
      const peer = wsToPeer.get(ws);
      if (!peer) return;
      wsToPeer.delete(ws);
      const room = rooms.get(peer.roomCode);
      if (!room) return;
      if (room.get(peer.peerId)?.ws === ws) {
        room.delete(peer.peerId);
        for (const other of room.values()) {
          sendSafe(other.ws, { type: 'peer_left', peerId: peer.peerId });
        }
      }
      if (room.size === 0) {
        rooms.delete(peer.roomCode);
      }
    });
  });

  return {
    wss,
    setImpairment(opts) {
      impairment = { ...opts };
    },
    setOffline(offline) {
      isOffline = offline;
    },
    dropAllConnections() {
      for (const client of wss.clients) {
        client.terminate();
      }
    },
    getRoomPeers(roomCode) {
      const room = rooms.get(roomCode.toUpperCase());
      if (!room) return [];
      return [...room.values()].map((p) => ({ peerId: p.peerId, role: p.role }));
    },
    getStats() {
      return {
        activeConnections: wss.clients.size,
        relayedMessages,
        droppedMessages,
      };
    },
    close() {
      return new Promise((resolve) => {
        for (const client of wss.clients) {
          client.terminate();
        }
        wss.close(() => resolve());
      });
    },
  };
}

/**
 * Vite plugin that mounts `/__signaling` WebSocket signaling on both `vite dev`
 * and `vite preview`, enabling real multi-device LAN smartphone WebRTC pairing
 * with zero external server setup.
 */
export function chipGlideSignalingPlugin(): Plugin {
  const attachUpgrade = (server: {
    httpServer: {
      on: (
        event: 'upgrade',
        listener: (req: IncomingMessage, socket: Duplex, head: Buffer) => void
      ) => void;
      once: (event: 'close', listener: () => void) => void;
    } | null;
  }) => {
    if (!server.httpServer) return;
    const relay = createSignalingRelay();
    server.httpServer.on('upgrade', (req, socket, head) => {
      if (!req.url?.startsWith('/__signaling')) return;
      relay.wss.handleUpgrade(req, socket, head, (ws) => {
        relay.wss.emit('connection', ws, req);
      });
    });
    server.httpServer.once('close', () => {
      void relay.close();
    });
  };

  return {
    name: 'chip-glide-webrtc-signaling',
    configureServer(server) {
      attachUpgrade(server);
    },
    configurePreviewServer(server) {
      attachUpgrade(server);
    },
  };
}
