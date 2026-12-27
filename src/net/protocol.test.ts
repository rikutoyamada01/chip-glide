import { describe, expect, it } from 'vitest';
import {
  decodePacket,
  encodeActionIntent,
  encodeChipHover,
  encodeJoinRequest,
  encodePingPong,
  encodeSnapshotSync,
  parseGameSnapshot,
} from './protocol';

describe('Chip Glide Binary Packet Protocol', () => {
  it('encodes action intent in exactly 9 bytes and decodes accurately', () => {
    const packet = encodeActionIntent(42, 3, 'raise', 650);
    expect(packet.byteLength).toBe(9);
    const decoded = decodePacket(packet);
    expect(decoded).toEqual({
      type: 'action_intent',
      seq: 42,
      playerIndex: 3,
      action: 'raise',
      amount: 650,
    });
  });

  it('encodes unreliable chip hover in exactly 6 bytes', () => {
    const packet = encodeChipHover(2, 1200);
    expect(packet.byteLength).toBe(6);
    expect(decodePacket(packet)).toEqual({
      type: 'chip_hover',
      playerIndex: 2,
      amount: 1200,
    });
  });

  it('round-trips heartbeat, join request, and large (>64KB) snapshot frames without truncation', () => {
    const ping = encodePingPong(false, 123456);
    expect(ping.byteLength).toBe(5);
    expect(decodePacket(ping)).toEqual({ type: 'ping', timestamp: 123456 });

    const join = encodeJoinRequest('guest-1', 'Taro');
    expect(decodePacket(join)).toEqual({
      type: 'join_req',
      playerId: 'guest-1',
      playerName: 'Taro',
    });

    const largePayload = JSON.stringify({ room: 'A7K2', padding: 'x'.repeat(72000) });
    expect(largePayload.length).toBeGreaterThan(65535);
    const snap = encodeSnapshotSync(9, largePayload);
    expect(decodePacket(snap)).toEqual({
      type: 'snapshot_sync',
      stateVersion: 9,
      json: largePayload,
    });
  });

  it('rejects malformed or truncated packets safely without throwing', () => {
    expect(decodePacket(new Uint8Array([]))).toBeNull();
    expect(decodePacket(new Uint8Array([0x01, 0, 1]))).toBeNull();
    expect(decodePacket(new Uint8Array([0x03, 0, 0, 0, 1, 0, 1, 0, 0]))).toBeNull();
    // Corrupt JSON inside join_req
    const badJoin = new Uint8Array([0x06, 0, 3, 123, 123, 123]);
    expect(decodePacket(badJoin)).toBeNull();
  });

  it('safely parses and migrates legacy GameSnapshot JSON', () => {
    expect(parseGameSnapshot('not json')).toBeNull();
    expect(parseGameSnapshot('{}')).toBeNull();

    const legacy = JSON.stringify({
      roomCode: 'LEGACY',
      stateVersion: 4,
      handNumber: 2,
      street: 'idle',
      settings: { smallBlind: 25, bigBlind: 50 },
      players: [],
      dealerSeatIndex: 0,
      activePlayerId: null,
      currentBet: 0,
      minRaiseDelta: 50,
      pots: [],
      actionLog: [],
      handHistory: [],
    });
    const parsed = parseGameSnapshot(legacy);
    expect(parsed).not.toBeNull();
    expect(parsed!.pendingBlinds).toBeNull();
    expect(parsed!.cashedOutPlayers).toEqual([]);
    expect(parsed!.raiseLockedPlayerIds).toEqual([]);
    expect(parsed!.settings.smallBlind).toBe(25);
    expect(parsed!.settings.bigBlind).toBe(50);
  });
});
