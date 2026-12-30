import { describe, expect, it } from 'vitest';
import { assertGameInvariants, computeSettlement, validateGameInvariants } from './invariants';
import { computeTableStats } from './playerStats';
import {
  addLatePlayer,
  applyAction,
  createInitialGameState,
  getValidActions,
  reduceGame,
  resolveActingControl,
  resolveShowdown,
  startNewHand,
  toggleSitOut,
  undoLastState,
} from './pokerEngine';
import { calculateSidePots, splitPotAmount } from './sidePots';
import type { GameCommand, GameState } from './types';

function mustReduce(state: GameState, cmd: GameCommand, now = 1000): GameState {
  const res = reduceGame(state, cmd, { now });
  if (!res.ok) {
    throw new Error(`Expected command ${cmd.type} to succeed, got ${res.error.code}: ${res.error.message}`);
  }
  assertGameInvariants(res.state);
  return res.state;
}

describe('Chip Glide Verifiable Poker Core Engine', () => {
  it('handles heads-up blind rules (BTN = SB, acts first preflop, last postflop)', () => {
    let state = createInitialGameState('ABCD', [
      { id: 'p1', name: 'Alice', isHost: true },
      { id: 'p2', name: 'Bob' },
    ]);
    assertGameInvariants(state);
    state = mustReduce(state, { type: 'START_HAND' });

    expect(state.street).toBe('preflop');
    expect(state.dealerSeatIndex).toBe(0);
    expect(state.players[0].bet).toBe(10);
    expect(state.players[1].bet).toBe(20);
    expect(state.activePlayerId).toBe('p1');

    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: 'p1', action: 'call' },
    });
    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: 'p2', action: 'check' },
    });
    expect(state.street).toBe('flop');
    expect(state.activePlayerId).toBe('p2');
  });

  it('computes multi-way all-in main pot and side pots automatically', () => {
    let state = createInitialGameState('SIDE', [
      { id: 'p1', name: 'Short', stack: 100 },
      { id: 'p2', name: 'Mid', stack: 300 },
      { id: 'p3', name: 'Deep', stack: 1000 },
    ]);
    state = mustReduce(state, { type: 'START_HAND' });

    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: state.activePlayerId!, action: 'allin' },
    });
    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: state.activePlayerId!, action: 'allin' },
    });
    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: state.activePlayerId!, action: 'call' },
    });

    expect(state.street).toBe('showdown');
    expect(state.pots.length).toBe(2);
    expect(state.pots[0].amount).toBe(300);
    expect(state.pots[0].eligiblePlayerIds.sort()).toEqual(['p1', 'p2', 'p3']);
    expect(state.pots[1].amount).toBe(400);
    expect(state.pots[1].eligiblePlayerIds.sort()).toEqual(['p2', 'p3']);

    state = mustReduce(state, {
      type: 'RESOLVE_SHOWDOWN',
      winnersByPotId: {
        [state.pots[0].id]: ['p1'],
        [state.pots[1].id]: ['p3'],
      },
    });

    expect(state.street).toBe('idle');
    expect(state.players.find((p) => p.id === 'p1')!.stack).toBe(300);
    expect(state.players.find((p) => p.id === 'p2')!.stack).toBe(0);
    expect(state.players.find((p) => p.id === 'p3')!.stack).toBe(1100);
  });

  it('distributes odd chips clockwise from left of dealer on chop and deduplicates winner IDs', () => {
    const state = createInitialGameState('CHOP', [
      { id: 'p1', name: 'D' },
      { id: 'p2', name: 'SB' },
      { id: 'p3', name: 'BB' },
    ]);
    const payouts = splitPotAmount(101, ['p1', 'p2', 'p2'], state.players, 0);
    expect(payouts.get('p2')).toBe(51);
    expect(payouts.get('p1')).toBe(50);
  });

  it('rejects illegal sub-minimum non-all-in raises', () => {
    let state = createInitialGameState('MINR', [
      { id: 'p1', name: 'A', stack: 2000 },
      { id: 'p2', name: 'B', stack: 2000 },
      { id: 'p3', name: 'C', stack: 2000 },
    ]);
    state = mustReduce(state, { type: 'START_HAND' });
    // currentBet=20, minRaiseDelta=20 => minRaiseTotal=40
    const bad = reduceGame(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: state.activePlayerId!, action: 'raise', amount: 30 },
    });
    expect(bad.ok).toBe(false);
    if (!bad.ok) expect(bad.error.code).toBe('RAISE_TOO_SMALL');
  });

  it('enforces NLHE short all-in raise-lock rule (no re-raise for already-acted players)', () => {
    // 3 players: p1(D, 2000), p2(SB, 2000), p3(BB, 130)
    // Preflop: p1 raises to 100 (full raise +80 -> minRaiseDelta=80).
    // p2 calls 100 (acted at 100).
    // p3 goes all-in for 130 (+30 < 80 -> short raise!).
    // Action returns to p1: p1 already acted, so p1 is raise-locked (can call 30 or fold, NOT raise!).
    let state = createInitialGameState('LOCK', [
      { id: 'p1', name: 'A', stack: 2000 },
      { id: 'p2', name: 'B', stack: 2000 },
      { id: 'p3', name: 'ShortBB', stack: 130 },
    ]);
    state = mustReduce(state, { type: 'START_HAND' });
    expect(state.activePlayerId).toBe('p1');

    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: 'p1', action: 'raise', amount: 100 },
    });
    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: 'p2', action: 'call' },
    });
    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: 'p3', action: 'allin' },
    });

    expect(state.activePlayerId).toBe('p1');
    expect(state.currentBet).toBe(130);
    expect(state.minRaiseDelta).toBe(80); // unchanged by short all-in

    const validP1 = getValidActions(state, 'p1');
    expect(validP1.isRaiseLocked).toBe(true);
    expect(validP1.canBetOrRaise).toBe(false);
    expect(validP1.canCall).toBe(true);
    expect(validP1.callAmount).toBe(30);

    const illegalReRaise = reduceGame(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: 'p1', action: 'raise', amount: 300 },
    });
    expect(illegalReRaise.ok).toBe(false);
    if (!illegalReRaise.ok) expect(illegalReRaise.error.code).toBe('RAISE_LOCKED');

    // Calling 30 succeeds cleanly
    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: 'p1', action: 'call' },
    });
    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: 'p2', action: 'call' },
    });
    expect(state.street).toBe('flop');
    // On new street, raise lock is cleared
    expect(state.raiseLockedPlayerIds).toEqual([]);
  });

  it('does not jump straight to showdown when blinds are all-in but a third player still needs to act', () => {
    let state = createInitialGameState('BLAI', [
      { id: 'p1', name: 'BTN', stack: 2000 },
      { id: 'p2', name: 'SB', stack: 10 },
      { id: 'p3', name: 'BB', stack: 20 },
    ]);
    state = mustReduce(state, { type: 'START_HAND' });
    expect(state.street).toBe('preflop');
    expect(state.activePlayerId).toBe('p1');
    expect(getValidActions(state, 'p1').callAmount).toBe(20);
  });

  it('keeps sitting-out players ineligible for pots and never skips active actor turn', () => {
    let state = createInitialGameState('SITO', [
      { id: 'p1', name: 'A', stack: 2000 },
      { id: 'p2', name: 'B', stack: 2000 },
      { id: 'p3', name: 'C', stack: 2000 },
      { id: 'p4', name: 'D', stack: 2000 },
    ]);
    state = mustReduce(state, { type: 'START_HAND' });
    // p1=D, p2=SB(10), p3=BB(20), p4=UTG (activePlayerId)
    expect(state.activePlayerId).toBe('p4');

    // Non-active player p2 (SB) sits out -> p4 MUST still be activePlayerId!
    state = mustReduce(state, { type: 'TOGGLE_SIT_OUT', playerId: 'p2' });
    expect(state.activePlayerId).toBe('p4');
    // p2 must NOT be in pot eligiblePlayerIds even though p2 contributed 10!
    for (const pot of state.pots) {
      expect(pot.eligiblePlayerIds).not.toContain('p2');
    }

    // Also p3 (BB) sits out -> now p4 and p1 have 0 contribution, dead money 30 stays in Main Pot!
    state = mustReduce(state, { type: 'TOGGLE_SIT_OUT', playerId: 'p3' });
    expect(state.activePlayerId).toBe('p4');
    expect(state.pots.reduce((s, p) => s + p.amount, 0)).toBe(30);
    expect(state.pots[0].eligiblePlayerIds.sort()).toEqual(['p1', 'p4']);
  });

  it('supports mid-game SB/BB updates (queued next hand, cancelable, or immediate) with validation', () => {
    let state = createInitialGameState('BLND', [
      { id: 'p1', name: 'A', stack: 2000 },
      { id: 'p2', name: 'B', stack: 2000 },
    ]);

    // Invalid blinds rejected
    const bad1 = reduceGame(state, { type: 'UPDATE_BLINDS', smallBlind: 50, bigBlind: 20 });
    expect(bad1.ok).toBe(false);
    if (!bad1.ok) expect(bad1.error.code).toBe('INVALID_BLINDS');

    const bad2 = reduceGame(state, { type: 'UPDATE_BLINDS', smallBlind: 0, bigBlind: 20 });
    expect(bad2.ok).toBe(false);

    // Idle update applies immediately
    state = mustReduce(state, { type: 'UPDATE_BLINDS', smallBlind: 25, bigBlind: 50 });
    expect(state.settings.smallBlind).toBe(25);
    expect(state.settings.bigBlind).toBe(50);
    expect(state.pendingBlinds).toBeNull();

    // Start hand with 25/50
    state = mustReduce(state, { type: 'START_HAND' });
    expect(state.players[0].bet).toBe(25);
    expect(state.players[1].bet).toBe(50);

    // Mid-hand default update queues pendingBlinds without corrupting active hand
    state = mustReduce(state, { type: 'UPDATE_BLINDS', smallBlind: 50, bigBlind: 100 });
    expect(state.settings.smallBlind).toBe(25);
    expect(state.settings.bigBlind).toBe(50);
    expect(state.pendingBlinds).toEqual({ smallBlind: 50, bigBlind: 100 });

    // Cancel pending works
    state = mustReduce(state, { type: 'CANCEL_PENDING_BLINDS' });
    expect(state.pendingBlinds).toBeNull();

    // Queue again and finish hand by fold
    state = mustReduce(state, { type: 'UPDATE_BLINDS', smallBlind: 100, bigBlind: 200 });
    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: state.activePlayerId!, action: 'fold' },
    });
    expect(state.street).toBe('idle');

    // Starting next hand automatically promotes pendingBlinds to 100/200!
    state = mustReduce(state, { type: 'START_HAND' });
    expect(state.settings.smallBlind).toBe(100);
    expect(state.settings.bigBlind).toBe(200);
    expect(state.pendingBlinds).toBeNull();
    expect(state.players.reduce((s, p) => s + p.totalContributed, 0)).toBe(300);

    // Immediate mid-hand blind apply updates settings immediately while preserving chip conservation
    state = mustReduce(state, {
      type: 'UPDATE_BLINDS',
      smallBlind: 150,
      bigBlind: 300,
      applyImmediately: true,
    });
    expect(state.settings.smallBlind).toBe(150);
    expect(state.settings.bigBlind).toBe(300);
    expect(state.pendingBlinds).toBeNull();
  });

  it('prevents chip loss on START_HAND mid-hand, and cleanly refunds on ABORT_HAND and END_GAME', () => {
    let state = createInitialGameState('LIFE', [
      { id: 'p1', name: 'You', stack: 2000 },
      { id: 'p2', name: 'Kenji', stack: 2000 },
      { id: 'p3', name: 'Mika', stack: 2000 },
    ]);
    state = mustReduce(state, { type: 'START_HAND' });
    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: state.activePlayerId!, action: 'raise', amount: 200 },
    });

    // START_HAND mid-hand MUST fail (no chip destruction!)
    const badStart = reduceGame(state, { type: 'START_HAND' });
    expect(badStart.ok).toBe(false);
    if (!badStart.ok) expect(badStart.error.code).toBe('INVALID_STREET');

    // ABORT_HAND refunds every chip back to 2000 each
    state = mustReduce(state, { type: 'ABORT_HAND' });
    expect(state.street).toBe('idle');
    expect(state.players.map((p) => p.stack)).toEqual([2000, 2000, 2000]);

    // Undo after ABORT_HAND restores the exact mid-hand state
    state = mustReduce(state, { type: 'UNDO' });
    expect(state.street).toBe('preflop');
    expect(state.players.reduce((s, p) => s + p.totalContributed, 0)).toBe(230);

    // END_GAME mid-hand refunds pot chips and transitions to ended with balanced settlement
    state = mustReduce(state, { type: 'END_GAME' });
    expect(state.street).toBe('ended');
    const settlement = computeSettlement(state);
    expect(settlement.isBalanced).toBe(true);
    expect(settlement.totalChips).toBe(6000);
    expect(settlement.transfers).toEqual([]);

    // Reopen returns cleanly to idle
    state = mustReduce(state, { type: 'REOPEN_GAME' });
    expect(state.street).toBe('idle');
  });

  it('supports UNDO_TO_PLAYER_TURN, cashed-out player settlement, and accurate TableStats totalChipsInPlay', () => {
    let state = createInitialGameState('STAT', [
      { id: 'p1', name: 'You', stack: 2000 },
      { id: 'p2', name: 'Kenji', stack: 2000 },
      { id: 'p3', name: 'Mika', stack: 2000 },
    ]);
    state = mustReduce(state, { type: 'START_HAND' });
    // p1 acts first preflop (BTN)
    expect(state.activePlayerId).toBe('p1');

    // Check TableStats does NOT double-count bet + pots!
    expect(computeTableStats(state).totalChipsInPlay).toBe(6000);

    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: 'p1', action: 'call' },
    });
    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: 'p2', action: 'call' },
    });
    expect(computeTableStats(state).totalChipsInPlay).toBe(6000);

    // UNDO_TO_PLAYER_TURN jumps straight back to p1's turn!
    state = mustReduce(state, { type: 'UNDO_TO_PLAYER_TURN', playerId: 'p1' });
    expect(state.activePlayerId).toBe('p1');
    expect(state.players.find((p) => p.id === 'p1')!.bet).toBe(0);

    // Finish hand by p1 raising and others folding -> p1 wins +30
    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: 'p1', action: 'raise', amount: 100 },
    });
    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: 'p2', action: 'fold' },
    });
    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: 'p3', action: 'fold' },
    });
    expect(state.street).toBe('idle');
    expect(state.players.find((p) => p.id === 'p1')!.stack).toBe(2030);

    // Cash out p3 (Mika lost 20) -> chip conservation & settlement stay 100% balanced!
    state = mustReduce(state, { type: 'REMOVE_PLAYER', playerId: 'p3' });
    state = mustReduce(state, { type: 'END_GAME' });
    const settlement = computeSettlement(state);
    expect(settlement.isBalanced).toBe(true);
    expect(settlement.entries.length).toBe(3);
    expect(settlement.transfers).toEqual([
      { fromId: 'p3', fromName: 'Mika', toId: 'p1', toName: 'You', amount: 20 },
      { fromId: 'p2', fromName: 'Kenji', toId: 'p1', toName: 'You', amount: 10 },
    ]);
  });

  it('maintains backwards-compatible wrapper APIs and dead-money side pots', () => {
    let state = createInitialGameState('LATE', [
      { id: 'p1', name: 'A' },
      { id: 'p2', name: 'B' },
      { id: 'p3', name: 'C' },
    ]);
    state = startNewHand(state);
    state = addLatePlayer(state, 'p4', 'LateComer', 1500);
    expect(state.players.find((p) => p.id === 'p4')!.status).toBe('waiting_next_hand');

    const beforeFoldVersion = state.stateVersion;
    const actor = state.activePlayerId!;
    state = toggleSitOut(state, actor);
    expect(state.players.find((p) => p.id === actor)!.status).toBe('sitting_out');

    state = undoLastState(state);
    expect(state.players.find((p) => p.id === actor)!.status).toBe('active');
    expect(state.stateVersion).toBeGreaterThan(beforeFoldVersion);
    assertGameInvariants(state);

    const pots = calculateSidePots([
      {
        id: 'p1',
        seatIndex: 0,
        name: 'Folded',
        stack: 900,
        bet: 0,
        totalContributed: 150,
        status: 'folded',
        hasActedThisStreet: true,
        isConnected: true,
        totalBuyIn: 1000,
      },
      {
        id: 'p2',
        seatIndex: 1,
        name: 'AllIn',
        stack: 0,
        bet: 0,
        totalContributed: 100,
        status: 'allin',
        hasActedThisStreet: true,
        isConnected: true,
        totalBuyIn: 100,
      },
      {
        id: 'p3',
        seatIndex: 2,
        name: 'Caller',
        stack: 800,
        bet: 0,
        totalContributed: 200,
        status: 'active',
        hasActedThisStreet: true,
        isConnected: true,
        totalBuyIn: 1000,
      },
    ]);
    expect(pots.reduce((s, p) => s + p.amount, 0)).toBe(450);

    // Silence unused-import warning while checking wrapper parity
    const acted = applyAction(state, { playerId: state.activePlayerId!, action: 'call' });
    expect(acted.stateVersion).toBe(state.stateVersion + 1);
    const noopShowdown = resolveShowdown(acted, {});
    expect(noopShowdown.stateVersion).toBe(acted.stateVersion);
  });

  it('PROPERTY FUZZ TEST: preserves all mathematical invariants across 1,500+ randomized transitions', () => {
    // Deterministic xorshift32 PRNG for reproducible verification
    let seed = 0x1337c0de;
    const rand = () => {
      seed ^= seed << 13;
      seed ^= seed >>> 17;
      seed ^= seed << 5;
      return (seed >>> 0) / 0xffffffff;
    };
    const pick = <T,>(arr: T[]): T => arr[Math.floor(rand() * arr.length)];

    let state = createInitialGameState('FUZZ', [
      { id: 'p1', name: 'P1', stack: 400 },
      { id: 'p2', name: 'P2', stack: 850 },
      { id: 'p3', name: 'P3', stack: 1500 },
      { id: 'p4', name: 'P4', stack: 2400 },
    ]);
    assertGameInvariants(state);

    let step = 0;
    for (let i = 0; i < 1500; i++) {
      step++;
      let cmd: GameCommand;
      const roll = rand();

      if (state.street === 'ended') {
        cmd = { type: 'REOPEN_GAME' };
      } else if (roll < 0.04 && state.undoStack.length > 0) {
        cmd = { type: 'UNDO', steps: 1 };
      } else if (roll < 0.07) {
        const sb = pick([5, 10, 25, 50, 100]);
        const bb = sb * 2;
        cmd = {
          type: 'UPDATE_BLINDS',
          smallBlind: sb,
          bigBlind: bb,
          applyImmediately: rand() < 0.3,
        };
      } else if (roll < 0.09) {
        const target = pick(state.players);
        cmd = { type: 'TOGGLE_SIT_OUT', playerId: target.id };
      } else if (roll < 0.12) {
        const target = pick(state.players);
        cmd = { type: 'REBUY_PLAYER', playerId: target.id, amount: pick([200, 500, 1000]) };
      } else if (roll < 0.14 && state.street !== 'idle') {
        cmd = { type: 'ABORT_HAND' };
      } else if (roll < 0.15) {
        cmd = { type: 'END_GAME' };
      } else if (state.street === 'idle') {
        const playable = state.players.filter((p) => p.status !== 'sitting_out' && p.stack > 0);
        if (playable.length < 2) {
          const busted = state.players.find((p) => p.stack === 0);
          if (busted) {
            cmd = { type: 'REBUY_PLAYER', playerId: busted.id, amount: 1000 };
          } else {
            const sat = state.players.find((p) => p.status === 'sitting_out')!;
            cmd = { type: 'TOGGLE_SIT_OUT', playerId: sat.id };
          }
        } else {
          cmd = { type: 'START_HAND' };
        }
      } else if (state.street === 'showdown') {
        const winnersByPotId: Record<string, string[]> = {};
        for (const pot of state.pots) {
          if (pot.eligiblePlayerIds.length >= 2 && rand() < 0.25) {
            winnersByPotId[pot.id] = [pot.eligiblePlayerIds[0], pot.eligiblePlayerIds[1]];
          } else {
            winnersByPotId[pot.id] = [pick(pot.eligiblePlayerIds)];
          }
        }
        cmd = { type: 'RESOLVE_SHOWDOWN', winnersByPotId };
      } else {
        const actorId = state.activePlayerId!;
        const valid = getValidActions(state, actorId);
        const choices: GameCommand[] = [
          { type: 'PLAYER_ACTION', intent: { playerId: actorId, action: 'fold' } },
        ];
        if (valid.canCheck) {
          choices.push({ type: 'PLAYER_ACTION', intent: { playerId: actorId, action: 'check' } });
        }
        if (valid.canCall) {
          choices.push({ type: 'PLAYER_ACTION', intent: { playerId: actorId, action: 'call' } });
        }
        if (valid.canBetOrRaise) {
          const span = Math.max(0, valid.maxBetOrRaiseTotal - valid.minBetOrRaiseTotal);
          const amt = valid.minBetOrRaiseTotal + Math.floor(rand() * (span + 1));
          choices.push({
            type: 'PLAYER_ACTION',
            intent: {
              playerId: actorId,
              action: state.currentBet === 0 ? 'bet' : 'raise',
              amount: amt,
            },
          });
        }
        if (valid.canAllIn) {
          choices.push({ type: 'PLAYER_ACTION', intent: { playerId: actorId, action: 'allin' } });
        }
        cmd = pick(choices);
      }

      const res = reduceGame(state, cmd, { now: step * 1000 });
      state = res.state;
      const violations = validateGameInvariants(state);
      expect(violations, `Invariant violation at step ${step} (${cmd.type})`).toEqual([]);
    }
  });

  it('enables host auto-proxy ONLY for unconnected/disconnected seats and strictly blocks connected guests', () => {
    let state = createInitialGameState('HYBR', [
      { id: 'host-1', name: 'Host', isHost: true, stack: 2000 },
    ]);
    // Connected remote guest joins via P2P
    state = mustReduce(state, {
      type: 'ADD_PLAYER',
      id: 'guest-1',
      name: 'Alice',
      stack: 1500,
      isConnected: true,
    });
    // Local seat added by host without a smartphone
    state = mustReduce(state, {
      type: 'ADD_PLAYER',
      id: 'local-1',
      name: 'Kenji',
      stack: 1000,
      isConnected: false,
    });

    expect(state.players.find((p) => p.id === 'guest-1')!.isConnected).toBe(true);
    expect(state.players.find((p) => p.id === 'local-1')!.isConnected).toBe(false);

    // Start hand (3-way: seat0=host-1 BTN, seat1=guest-1 SB, seat2=local-1 BB -> preflop first to act is host-1)
    state = mustReduce(state, { type: 'START_HAND' });
    expect(state.activePlayerId).toBe('host-1');

    // Host's own turn: controllable, NOT proxy
    const hostOwn = resolveActingControl(state, 'host-1', 'host');
    expect(hostOwn.actingPlayerId).toBe('host-1');
    expect(hostOwn.isProxyTurn).toBe(false);
    // Guest cannot act on host's turn
    expect(resolveActingControl(state, 'guest-1', 'guest').actingPlayerId).toBeNull();

    // Host calls -> turn moves to connected guest-1
    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: 'host-1', action: 'call' },
    });
    expect(state.activePlayerId).toBe('guest-1');

    // STRICT GUARD: host MUST NOT be able to control connected guest-1
    const hostBlocked = resolveActingControl(state, 'host-1', 'host');
    expect(hostBlocked.actingPlayerId).toBeNull();
    expect(hostBlocked.isProxyTurn).toBe(false);
    // Connected guest-1 controls their own turn
    const guestOwn = resolveActingControl(state, 'guest-1', 'guest');
    expect(guestOwn.actingPlayerId).toBe('guest-1');
    expect(guestOwn.isProxyTurn).toBe(false);

    // Guest-1 disconnects (battery died / network dropped) -> host auto-proxy engages immediately
    const undoDepthBefore = state.undoStack.length;
    state = mustReduce(state, {
      type: 'SET_PLAYER_CONNECTED',
      playerId: 'guest-1',
      isConnected: false,
    });
    // Connection changes must NOT pollute undoStack
    expect(state.undoStack.length).toBe(undoDepthBefore);
    const hostProxyDisconnected = resolveActingControl(state, 'host-1', 'host');
    expect(hostProxyDisconnected.actingPlayerId).toBe('guest-1');
    expect(hostProxyDisconnected.isProxyTurn).toBe(true);
    expect(hostProxyDisconnected.actingPlayer?.name).toBe('Alice');

    // Guest-1 reconnects -> host immediately loses proxy control and guest resumes exclusive control
    state = mustReduce(state, {
      type: 'SET_PLAYER_CONNECTED',
      playerId: 'guest-1',
      isConnected: true,
    });
    expect(resolveActingControl(state, 'host-1', 'host').actingPlayerId).toBeNull();
    expect(resolveActingControl(state, 'guest-1', 'guest').actingPlayerId).toBe('guest-1');

    // Guest-1 calls -> turn moves to locally added unconnected seat (local-1)
    state = mustReduce(state, {
      type: 'PLAYER_ACTION',
      intent: { playerId: 'guest-1', action: 'call' },
    });
    expect(state.activePlayerId).toBe('local-1');

    // Host automatically gets proxy control for local-1
    const hostProxyLocal = resolveActingControl(state, 'host-1', 'host');
    expect(hostProxyLocal.actingPlayerId).toBe('local-1');
    expect(hostProxyLocal.isProxyTurn).toBe(true);
    // Guest terminal NEVER gets proxy control
    expect(resolveActingControl(state, 'guest-1', 'guest').actingPlayerId).toBeNull();
    // Demo mode NEVER gets proxy control
    expect(resolveActingControl(state, 'host-1', 'demo').actingPlayerId).toBeNull();

    // If guest-1 disconnects again and host runs UNDO, guest-1's live disconnected status is preserved
    state = mustReduce(state, {
      type: 'SET_PLAYER_CONNECTED',
      playerId: 'guest-1',
      isConnected: false,
    });
    state = mustReduce(state, { type: 'UNDO', steps: 1 });
    expect(state.activePlayerId).toBe('guest-1');
    expect(state.players.find((p) => p.id === 'guest-1')!.isConnected).toBe(false);
    expect(resolveActingControl(state, 'host-1', 'host').isProxyTurn).toBe(true);
  });
});
