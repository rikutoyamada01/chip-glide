import { describe, expect, it } from 'vitest';
import {
  decodePacket,
  encodeActionIntent,
  encodeChipHover,
  encodePingPong,
  encodeSnapshotSync,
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

  it('round-trips heartbeat and snapshot frames', () => {
    const ping = encodePingPong(false, 123456);
    expect(ping.byteLength).toBe(5);
    expect(decodePacket(ping)).toEqual({ type: 'ping', timestamp: 123456 });

    const snap = encodeSnapshotSync(9, JSON.stringify({ room: 'A7K2' }));
    expect(decodePacket(snap)).toEqual({
      type: 'snapshot_sync',
      stateVersion: 9,
      json: '{"room":"A7K2"}',
    });
  });
});
