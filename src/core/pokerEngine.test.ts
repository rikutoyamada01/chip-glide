import { describe, expect, it } from 'vitest';
import {
  addLatePlayer,
  applyAction,
  createInitialGameState,
  resolveShowdown,
  startNewHand,
  toggleSitOut,
  undoLastState,
} from './pokerEngine';
import { calculateSidePots, splitPotAmount } from './sidePots';

describe('Chip Glide Poker Core Engine', () => {
  it('handles heads-up blind rules (BTN = SB, acts first preflop, last postflop)', () => {
    let state = createInitialGameState('ABCD', [
      { id: 'p1', name: 'Alice', isHost: true },
      { id: 'p2', name: 'Bob' },
    ]);
    state = startNewHand(state);

    expect(state.street).toBe('preflop');
    expect(state.dealerSeatIndex).toBe(0);
    // p1 is BTN & SB (10), p2 is BB (20)
    expect(state.players[0].bet).toBe(10);
    expect(state.players[1].bet).toBe(20);
    expect(state.activePlayerId).toBe('p1');

    // p1 calls 10 -> p2 checks -> moves to flop where BB (p2) acts first
    state = applyAction(state, { playerId: 'p1', action: 'call' });
    state = applyAction(state, { playerId: 'p2', action: 'check' });
    expect(state.street).toBe('flop');
    expect(state.activePlayerId).toBe('p2');
  });

  it('computes multi-way all-in main pot and side pots automatically', () => {
    let state = createInitialGameState('SIDE', [
      { id: 'p1', name: 'Short', stack: 100 },
      { id: 'p2', name: 'Mid', stack: 300 },
      { id: 'p3', name: 'Deep', stack: 1000 },
    ]);
    state = startNewHand(state);

    // Everyone goes all-in / calls
    state = applyAction(state, { playerId: state.activePlayerId!, action: 'allin' });
    state = applyAction(state, { playerId: state.activePlayerId!, action: 'allin' });
    state = applyAction(state, { playerId: state.activePlayerId!, action: 'call' });

    expect(state.street).toBe('showdown');
    expect(state.pots.length).toBe(2);
    // Main pot: 100 * 3 = 300 (p1, p2, p3 eligible)
    expect(state.pots[0].amount).toBe(300);
    expect(state.pots[0].eligiblePlayerIds.sort()).toEqual(['p1', 'p2', 'p3']);
    // Side pot 1: (300 - 100) * 2 = 400 (p2, p3 eligible)
    expect(state.pots[1].amount).toBe(400);
    expect(state.pots[1].eligiblePlayerIds.sort()).toEqual(['p2', 'p3']);

    // Short wins main pot (300), Deep wins side pot (400)
    state = resolveShowdown(state, {
      [state.pots[0].id]: ['p1'],
      [state.pots[1].id]: ['p3'],
    });

    expect(state.street).toBe('idle');
    expect(state.players.find((p) => p.id === 'p1')!.stack).toBe(300);
    expect(state.players.find((p) => p.id === 'p2')!.stack).toBe(0);
    expect(state.players.find((p) => p.id === 'p3')!.stack).toBe(1100);
  });

  it('distributes odd chips clockwise from left of dealer on chop', () => {
    const state = createInitialGameState('CHOP', [
      { id: 'p1', name: 'D' },
      { id: 'p2', name: 'SB' },
      { id: 'p3', name: 'BB' },
    ]);
    const payouts = splitPotAmount(101, ['p1', 'p2'], state.players, 0);
    // Left of dealer (seat 0) is p2 (seat 1), so p2 gets the odd chip
    expect(payouts.get('p2')).toBe(51);
    expect(payouts.get('p1')).toBe(50);
  });

  it('supports late join, mid-hand sit out, and undo', () => {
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

    // Undo restores prior state cleanly
    state = undoLastState(state);
    expect(state.players.find((p) => p.id === actor)!.status).toBe('active');
    expect(state.stateVersion).toBeGreaterThan(beforeFoldVersion);
  });

  it('handles dead money from folded players correctly in side pots', () => {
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
  });
});
