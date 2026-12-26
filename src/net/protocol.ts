import type { ActionType } from '../core/types';

export const MSG_ACTION_INTENT = 0x01;
export const MSG_CHIP_HOVER = 0x02;
export const MSG_SNAPSHOT_SYNC = 0x03;
export const MSG_PING = 0x04;
export const MSG_PONG = 0x05;
export const MSG_JOIN_REQ = 0x06;

const ACTION_TO_CODE: Record<ActionType, number> = {
  fold: 0,
  check: 1,
  call: 2,
  bet: 3,
  raise: 4,
  allin: 5,
};

const CODE_TO_ACTION: ActionType[] = ['fold', 'check', 'call', 'bet', 'raise', 'allin'];

export type DecodedPacket =
  | { type: 'action_intent'; seq: number; playerIndex: number; action: ActionType; amount: number }
  | { type: 'chip_hover'; playerIndex: number; amount: number }
  | { type: 'snapshot_sync'; stateVersion: number; json: string }
  | { type: 'ping'; timestamp: number }
  | { type: 'pong'; timestamp: number }
  | { type: 'join_req'; playerId: string; playerName: string };

/**
 * Encodes an action intent into exactly 9 bytes:
 * [MsgType:1B][Seq:2B][PlayerIdx:1B][ActionCode:1B][Amount:4B]
 */
export function encodeActionIntent(
  seq: number,
  playerIndex: number,
  action: ActionType,
  amount: number
): Uint8Array {
  const buf = new ArrayBuffer(9);
  const view = new DataView(buf);
  view.setUint8(0, MSG_ACTION_INTENT);
  view.setUint16(1, seq & 0xffff, false);
  view.setUint8(3, playerIndex & 0xff);
  view.setUint8(4, ACTION_TO_CODE[action]);
  view.setUint32(5, Math.max(0, Math.floor(amount)), false);
  return new Uint8Array(buf);
}

/**
 * Encodes unreliable chip hover cue into exactly 6 bytes:
 * [MsgType:1B][PlayerIdx:1B][Amount:4B]
 */
export function encodeChipHover(playerIndex: number, amount: number): Uint8Array {
  const buf = new ArrayBuffer(6);
  const view = new DataView(buf);
  view.setUint8(0, MSG_CHIP_HOVER);
  view.setUint8(1, playerIndex & 0xff);
  view.setUint32(2, Math.max(0, Math.floor(amount)), false);
  return new Uint8Array(buf);
}

/**
 * Encodes heartbeat ping/pong into exactly 5 bytes.
 */
export function encodePingPong(isPong: boolean, timestamp: number): Uint8Array {
  const buf = new ArrayBuffer(5);
  const view = new DataView(buf);
  view.setUint8(0, isPong ? MSG_PONG : MSG_PING);
  view.setUint32(1, timestamp >>> 0, false);
  return new Uint8Array(buf);
}

/**
 * Encodes a full/delta JSON snapshot into a binary frame:
 * [MsgType:1B][StateVer:4B][PayloadLen:2B][UTF8...]
 */
export function encodeSnapshotSync(stateVersion: number, json: string): Uint8Array {
  const payload = new TextEncoder().encode(json);
  const buf = new ArrayBuffer(7 + payload.byteLength);
  const view = new DataView(buf);
  view.setUint8(0, MSG_SNAPSHOT_SYNC);
  view.setUint32(1, stateVersion >>> 0, false);
  view.setUint16(5, payload.byteLength & 0xffff, false);
  new Uint8Array(buf, 7).set(payload);
  return new Uint8Array(buf);
}

export function encodeJoinRequest(playerId: string, playerName: string): Uint8Array {
  const payload = new TextEncoder().encode(JSON.stringify({ playerId, playerName }));
  const buf = new ArrayBuffer(3 + payload.byteLength);
  const view = new DataView(buf);
  view.setUint8(0, MSG_JOIN_REQ);
  view.setUint16(1, payload.byteLength & 0xffff, false);
  new Uint8Array(buf, 3).set(payload);
  return new Uint8Array(buf);
}

export function decodePacket(bytes: Uint8Array): DecodedPacket | null {
  if (bytes.byteLength < 1) return null;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const msgType = view.getUint8(0);

  switch (msgType) {
    case MSG_ACTION_INTENT: {
      if (bytes.byteLength < 9) return null;
      const actionCode = view.getUint8(4);
      const action = CODE_TO_ACTION[actionCode];
      if (!action) return null;
      return {
        type: 'action_intent',
        seq: view.getUint16(1, false),
        playerIndex: view.getUint8(3),
        action,
        amount: view.getUint32(5, false),
      };
    }
    case MSG_CHIP_HOVER: {
      if (bytes.byteLength < 6) return null;
      return {
        type: 'chip_hover',
        playerIndex: view.getUint8(1),
        amount: view.getUint32(2, false),
      };
    }
    case MSG_PING:
    case MSG_PONG: {
      if (bytes.byteLength < 5) return null;
      return {
        type: msgType === MSG_PING ? 'ping' : 'pong',
        timestamp: view.getUint32(1, false),
      };
    }
    case MSG_SNAPSHOT_SYNC: {
      if (bytes.byteLength < 7) return null;
      const stateVersion = view.getUint32(1, false);
      const len = view.getUint16(5, false);
      const payload = bytes.subarray(7, 7 + len);
      return {
        type: 'snapshot_sync',
        stateVersion,
        json: new TextDecoder().decode(payload),
      };
    }
    case MSG_JOIN_REQ: {
      if (bytes.byteLength < 3) return null;
      const len = view.getUint16(1, false);
      const parsed = JSON.parse(new TextDecoder().decode(bytes.subarray(3, 3 + len))) as {
        playerId: string;
        playerName: string;
      };
      return { type: 'join_req', playerId: parsed.playerId, playerName: parsed.playerName };
    }
    default:
      return null;
  }
}
