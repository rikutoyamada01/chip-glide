import http from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { WebSocket } from 'ws';
import { createSignalingRelay } from '../../scripts/signalingPlugin';
import { resolveNetworkConfig } from './signaling';

describe('WebRTC Signaling Relay & Runtime Network Config', () => {
  const cleanups: Array<() => Promise<void>> = [];

  afterEach(async () => {
    while (cleanups.length > 0) {
      await cleanups.pop()!();
    }
  });

  async function startTestRelay() {
    const relay = createSignalingRelay();
    const server = http.createServer();
    server.on('upgrade', (req, socket, head) => {
      relay.wss.handleUpgrade(req, socket, head, (ws) => {
        relay.wss.emit('connection', ws, req);
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const port = (server.address() as { port: number }).port;
    cleanups.push(async () => {
      await relay.close();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    });
    return { relay, url: `ws://127.0.0.1:${port}` };
  }

  function connectClient(url: string): Promise<{ ws: WebSocket; messages: Array<Record<string, unknown>> }> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      const messages: Array<Record<string, unknown>> = [];
      ws.on('message', (data) => {
        messages.push(JSON.parse(String(data)) as Record<string, unknown>);
      });
      ws.on('open', () => resolve({ ws, messages }));
      ws.on('error', reject);
      cleanups.push(async () => {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      });
    });
  }

  it('pairs peers within the same room and isolates different rooms', async () => {
    const { url } = await startTestRelay();
    const host = await connectClient(url);
    const guestA = await connectClient(url);
    const otherRoomGuest = await connectClient(url);

    host.ws.send(JSON.stringify({ type: 'join', roomCode: 'A7K2', peerId: 'host-1', role: 'host' }));
    guestA.ws.send(JSON.stringify({ type: 'join', roomCode: 'A7K2', peerId: 'guest-1', role: 'guest' }));
    otherRoomGuest.ws.send(JSON.stringify({ type: 'join', roomCode: 'ZZZZ', peerId: 'guest-9', role: 'guest' }));

    await new Promise((r) => setTimeout(r, 80));

    expect(host.messages).toContainEqual({ type: 'peer_joined', peerId: 'guest-1', role: 'guest' });
    expect(guestA.messages).toContainEqual({ type: 'peer_joined', peerId: 'host-1', role: 'host' });
    expect(otherRoomGuest.messages).toHaveLength(0);

    // Relay SDP offer directly to guest-1
    host.ws.send(
      JSON.stringify({
        type: 'offer',
        from: 'host-1',
        to: 'guest-1',
        sdp: { type: 'offer', sdp: 'v=0...' },
      })
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(guestA.messages.some((m) => m.type === 'offer' && m.from === 'host-1')).toBe(true);
    expect(otherRoomGuest.messages).toHaveLength(0);
  });

  it('simulates network latency, ICE packet drop, and offline blackout accurately', async () => {
    const { relay, url } = await startTestRelay();
    const host = await connectClient(url);
    const guest = await connectClient(url);

    host.ws.send(JSON.stringify({ type: 'join', roomCode: 'SIM1', peerId: 'host-1', role: 'host' }));
    guest.ws.send(JSON.stringify({ type: 'join', roomCode: 'SIM1', peerId: 'guest-1', role: 'guest' }));
    await new Promise((r) => setTimeout(r, 60));

    // Drop 100% of trickle ICE candidates
    relay.setImpairment({ latencyMs: 30, jitterMs: 0, dropRate: 1 });
    host.ws.send(JSON.stringify({ type: 'ice', from: 'host-1', to: 'guest-1', candidate: { candidate: 'c1' } }));
    await new Promise((r) => setTimeout(r, 70));
    expect(guest.messages.filter((m) => m.type === 'ice')).toHaveLength(0);
    expect(relay.getStats().droppedMessages).toBeGreaterThanOrEqual(1);

    // Offline blackout drops everything
    relay.setOffline(true);
    const beforeCount = guest.messages.length;
    host.ws.send(JSON.stringify({ type: 'offer', from: 'host-1', to: 'guest-1', sdp: { type: 'offer', sdp: 'x' } }));
    await new Promise((r) => setTimeout(r, 60));
    expect(guest.messages.length).toBe(beforeCount);

    // Recover online -> signaling resumes cleanly
    relay.setOffline(false);
    relay.setImpairment({ latencyMs: 5, jitterMs: 0, dropRate: 0 });
    host.ws.send(JSON.stringify({ type: 'offer', from: 'host-1', to: 'guest-1', sdp: { type: 'offer', sdp: 'recovered' } }));
    await new Promise((r) => setTimeout(r, 60));
    expect(guest.messages.some((m) => m.type === 'offer')).toBe(true);
  });

  it('provides safe default ICE servers when running outside browser window', () => {
    const cfg = resolveNetworkConfig();
    expect(cfg.iceServers.length).toBeGreaterThanOrEqual(1);
    expect(cfg.disableLocalBroadcast).toBe(false);
  });
});
