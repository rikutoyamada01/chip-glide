import { calculateSidePots, splitPotAmount } from './sidePots';
import type { ActionIntent, GameState, Player, Street, TableSettings } from './types';

const MAX_UNDO_HISTORY = 25;

export const DEFAULT_SETTINGS: TableSettings = {
  initialStack: 2000,
  smallBlind: 10,
  bigBlind: 20,
  showAllStacks: true,
  displayInBB: false,
  compactMode: false,
  themeId: 'classic-green',
};

function stripUndo(state: GameState): Omit<GameState, 'undoStack'> {
  const { undoStack: _ignored, ...rest } = state;
  return structuredClone(rest);
}

function pushUndo(state: GameState): Omit<GameState, 'undoStack'>[] {
  const next = [...state.undoStack, stripUndo(state)];
  if (next.length > MAX_UNDO_HISTORY) {
    next.shift();
  }
  return next;
}

function sortedBySeat(players: Player[]): Player[] {
  return [...players].sort((a, b) => a.seatIndex - b.seatIndex);
}

function getNextSeatPlayer(
  players: Player[],
  afterSeat: number,
  predicate: (p: Player) => boolean
): Player | null {
  const ordered = sortedBySeat(players);
  if (ordered.length === 0) return null;
  const after = ordered.filter((p) => p.seatIndex > afterSeat && predicate(p));
  if (after.length > 0) return after[0];
  const wrapped = ordered.filter((p) => p.seatIndex <= afterSeat && predicate(p));
  return wrapped[0] ?? null;
}

export function createInitialGameState(
  roomCode: string,
  playersInput: { id: string; name: string; isHost?: boolean; stack?: number }[],
  settingsOverride?: Partial<TableSettings>
): GameState {
  const settings: TableSettings = { ...DEFAULT_SETTINGS, ...settingsOverride };
  const players: Player[] = playersInput.map((p, idx) => ({
    id: p.id,
    seatIndex: idx,
    name: p.name,
    stack: p.stack ?? settings.initialStack,
    bet: 0,
    totalContributed: 0,
    status: 'active',
    hasActedThisStreet: false,
    isConnected: true,
    isHost: p.isHost,
    totalBuyIn: p.stack ?? settings.initialStack,
  }));

  return {
    roomCode,
    stateVersion: 1,
    handNumber: 0,
    street: 'idle',
    settings,
    players,
    dealerSeatIndex: 0,
    activePlayerId: null,
    currentBet: 0,
    minRaiseDelta: settings.bigBlind,
    pots: [],
    actionLog: [],
    handHistory: [],
    undoStack: [],
  };
}

export function getTotalPot(state: GameState): number {
  return state.players.reduce((sum, p) => sum + p.totalContributed, 0);
}

export function getCallAmount(state: GameState, playerId: string): number {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return 0;
  return Math.max(0, Math.min(player.stack, state.currentBet - player.bet));
}

export function getMinRaiseTotal(state: GameState, playerId: string): number {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return state.settings.bigBlind;
  const target =
    state.currentBet === 0
      ? state.settings.bigBlind
      : state.currentBet + Math.max(state.minRaiseDelta, state.settings.bigBlind);
  return Math.min(player.bet + player.stack, target);
}

export function startNewHand(state: GameState): GameState {
  const next = structuredClone(stripUndo(state));
  const undoStack = pushUndo(state);

  // Seat waiting players with chips; mark busted players as sitting_out
  for (const p of next.players) {
    p.bet = 0;
    p.totalContributed = 0;
    p.hasActedThisStreet = false;
    p.hoveringChips = 0;
    if (p.stack <= 0) {
      p.status = 'sitting_out';
    } else if (p.status !== 'sitting_out') {
      p.status = 'active';
    }
  }

  const eligible = sortedBySeat(next.players.filter((p) => p.status === 'active' && p.stack > 0));
  if (eligible.length < 2) {
    return {
      ...next,
      street: 'idle',
      activePlayerId: null,
      pots: [],
      stateVersion: state.stateVersion + 1,
      undoStack,
    };
  }

  const handNumber = state.handNumber + 1;
  // Advance dealer button clockwise
  let dealer: Player;
  if (state.handNumber === 0) {
    dealer = eligible[0];
  } else {
    dealer =
      getNextSeatPlayer(eligible, state.dealerSeatIndex, () => true) ?? eligible[0];
  }

  // Heads-up rule: Dealer is Small Blind, other player is Big Blind
  const isHeadsUp = eligible.length === 2;
  const sbPlayer = isHeadsUp
    ? dealer
    : (getNextSeatPlayer(eligible, dealer.seatIndex, () => true) as Player);
  const bbPlayer = getNextSeatPlayer(eligible, sbPlayer.seatIndex, () => true) as Player;

  const postBlind = (player: Player, amount: number) => {
    const actual = Math.min(player.stack, amount);
    player.stack -= actual;
    player.bet += actual;
    player.totalContributed += actual;
    if (player.stack === 0) {
      player.status = 'allin';
    }
    next.actionLog.push({
      id: `${handNumber}-blind-${player.id}-${Date.now()}`,
      handNumber,
      street: 'preflop',
      playerId: player.id,
      playerName: player.name,
      action: 'blind',
      amount: actual,
      timestamp: Date.now(),
    });
  };

  postBlind(sbPlayer, next.settings.smallBlind);
  postBlind(bbPlayer, next.settings.bigBlind);

  const currentBet = Math.max(sbPlayer.bet, bbPlayer.bet);

  // Preflop first to act: left of BB (in heads-up, that's BTN/SB)
  const firstToAct = getNextSeatPlayer(
    next.players,
    bbPlayer.seatIndex,
    (p) => p.status === 'active'
  );

  const pots = calculateSidePots(next.players);
  const canActCount = next.players.filter((p) => p.status === 'active').length;

  return {
    ...next,
    handNumber,
    street: canActCount <= 1 ? 'showdown' : 'preflop',
    dealerSeatIndex: dealer.seatIndex,
    activePlayerId: canActCount <= 1 ? null : (firstToAct?.id ?? null),
    currentBet,
    minRaiseDelta: next.settings.bigBlind,
    pots,
    stateVersion: state.stateVersion + 1,
    undoStack,
    lastAllInEvent: undefined,
  };
}

function advanceStreetOrShowdown(next: Omit<GameState, 'undoStack'>): void {
  const livePlayers = next.players.filter(
    (p) => p.status === 'active' || p.status === 'allin'
  );

  // Only 1 player left (everyone else folded) -> immediate win
  if (livePlayers.length === 1) {
    const winner = livePlayers[0];
    const total = next.players.reduce((s, p) => s + p.totalContributed, 0);
    winner.stack += total;
    next.handHistory.push({
      handNumber: next.handNumber,
      totalPot: total,
      winners: [{ playerId: winner.id, playerName: winner.name, amount: total }],
      timestamp: Date.now(),
    });
    next.actionLog.push({
      id: `${next.handNumber}-win-${winner.id}-${Date.now()}`,
      handNumber: next.handNumber,
      street: next.street,
      playerId: winner.id,
      playerName: winner.name,
      action: 'win',
      amount: total,
      timestamp: Date.now(),
    });
    for (const p of next.players) {
      p.bet = 0;
      p.totalContributed = 0;
      p.hasActedThisStreet = false;
    }
    next.street = 'idle';
    next.activePlayerId = null;
    next.currentBet = 0;
    next.pots = [];
    return;
  }

  // Check if betting round is complete
  const activePlayers = next.players.filter((p) => p.status === 'active');
  const allMatched = activePlayers.every(
    (p) => p.hasActedThisStreet && p.bet === next.currentBet
  );

  if (!allMatched) {
    const currentActor = next.players.find((p) => p.id === next.activePlayerId);
    const nextActor = getNextSeatPlayer(
      next.players,
      currentActor?.seatIndex ?? next.dealerSeatIndex,
      (p) => p.status === 'active'
    );
    next.activePlayerId = nextActor?.id ?? null;
    return;
  }

  // Street is complete -> reset street bets
  for (const p of next.players) {
    p.bet = 0;
    p.hasActedThisStreet = false;
    p.hoveringChips = 0;
  }
  next.currentBet = 0;
  next.minRaiseDelta = next.settings.bigBlind;
  next.pots = calculateSidePots(next.players);

  // If fewer than 2 players can still bet (everyone else all-in), jump straight to showdown
  if (activePlayers.length < 2) {
    next.street = 'showdown';
    next.activePlayerId = null;
    return;
  }

  const streetOrder: Street[] = ['preflop', 'flop', 'turn', 'river', 'showdown'];
  const idx = streetOrder.indexOf(next.street);
  const nextStreet = streetOrder[Math.min(idx + 1, streetOrder.length - 1)];
  next.street = nextStreet;

  if (nextStreet === 'showdown') {
    next.activePlayerId = null;
    return;
  }

  // Post-flop first to act: first active player clockwise left of dealer
  const firstPostFlop = getNextSeatPlayer(
    next.players,
    next.dealerSeatIndex,
    (p) => p.status === 'active'
  );
  next.activePlayerId = firstPostFlop?.id ?? null;
}

export function applyAction(state: GameState, intent: ActionIntent): GameState {
  if (state.street === 'idle' || state.street === 'showdown') return state;
  if (state.activePlayerId !== intent.playerId) return state;

  const next = structuredClone(stripUndo(state));
  const undoStack = pushUndo(state);
  const player = next.players.find((p) => p.id === intent.playerId);
  if (!player || player.status !== 'active') return state;

  let addedChips = 0;
  let recordedAction = intent.action;

  switch (intent.action) {
    case 'fold': {
      player.status = 'folded';
      player.hasActedThisStreet = true;
      break;
    }
    case 'check': {
      if (player.bet < next.currentBet) return state;
      player.hasActedThisStreet = true;
      break;
    }
    case 'call': {
      const needed = Math.max(0, next.currentBet - player.bet);
      addedChips = Math.min(player.stack, needed);
      player.stack -= addedChips;
      player.bet += addedChips;
      player.totalContributed += addedChips;
      player.hasActedThisStreet = true;
      if (player.stack === 0) {
        player.status = 'allin';
        recordedAction = 'allin';
      }
      break;
    }
    case 'bet':
    case 'raise': {
      const desiredTotal = intent.amount ?? getMinRaiseTotal(state, player.id);
      const maxTotal = player.bet + player.stack;
      const targetTotal = Math.min(maxTotal, Math.max(desiredTotal, next.currentBet));
      addedChips = Math.max(0, targetTotal - player.bet);
      if (addedChips === 0) return state;

      const prevBet = next.currentBet;
      player.stack -= addedChips;
      player.bet += addedChips;
      player.totalContributed += addedChips;
      player.hasActedThisStreet = true;

      if (player.bet > prevBet) {
        const raiseDelta = player.bet - prevBet;
        if (raiseDelta >= next.minRaiseDelta) {
          next.minRaiseDelta = raiseDelta;
        }
        next.currentBet = player.bet;
        // Re-open action for other active players
        for (const other of next.players) {
          if (other.id !== player.id && other.status === 'active') {
            other.hasActedThisStreet = false;
          }
        }
      }

      if (player.stack === 0) {
        player.status = 'allin';
        recordedAction = 'allin';
      }
      break;
    }
    case 'allin': {
      addedChips = player.stack;
      if (addedChips <= 0) return state;
      const prevBet = next.currentBet;
      player.stack = 0;
      player.bet += addedChips;
      player.totalContributed += addedChips;
      player.status = 'allin';
      player.hasActedThisStreet = true;

      if (player.bet > prevBet) {
        const raiseDelta = player.bet - prevBet;
        if (raiseDelta >= next.minRaiseDelta) {
          next.minRaiseDelta = raiseDelta;
        }
        next.currentBet = player.bet;
        for (const other of next.players) {
          if (other.id !== player.id && other.status === 'active') {
            other.hasActedThisStreet = false;
          }
        }
      }
      break;
    }
  }

  if (recordedAction === 'allin') {
    next.lastAllInEvent = {
      playerId: player.id,
      playerName: player.name,
      amount: addedChips,
      timestamp: Date.now(),
    };
  }

  next.actionLog.push({
    id: `${next.handNumber}-${next.street}-${player.id}-${Date.now()}`,
    handNumber: next.handNumber,
    street: next.street,
    playerId: player.id,
    playerName: player.name,
    action: recordedAction,
    amount: addedChips,
    timestamp: Date.now(),
  });

  next.pots = calculateSidePots(next.players);
  advanceStreetOrShowdown(next);

  return {
    ...next,
    stateVersion: state.stateVersion + 1,
    undoStack,
  };
}

/**
 * Resolves showdown by assigning winners (1 or multiple for chop) to each pot slice.
 */
export function resolveShowdown(
  state: GameState,
  winnersByPotId: Record<string, string[]>
): GameState {
  if (state.street !== 'showdown') return state;

  const next = structuredClone(stripUndo(state));
  const undoStack = pushUndo(state);
  const totalsByWinner = new Map<string, number>();

  for (const pot of next.pots) {
    const chosen = (winnersByPotId[pot.id] ?? []).filter((id) =>
      pot.eligiblePlayerIds.includes(id)
    );
    const effectiveWinners = chosen.length > 0 ? chosen : [pot.eligiblePlayerIds[0]];
    const payouts = splitPotAmount(
      pot.amount,
      effectiveWinners,
      next.players,
      next.dealerSeatIndex
    );
    for (const [playerId, amount] of payouts.entries()) {
      const target = next.players.find((p) => p.id === playerId);
      if (target) {
        target.stack += amount;
        totalsByWinner.set(playerId, (totalsByWinner.get(playerId) ?? 0) + amount);
      }
    }
  }

  const totalPot = next.pots.reduce((s, p) => s + p.amount, 0);
  const winnersSummary: { playerId: string; playerName: string; amount: number }[] = [];

  for (const [playerId, amount] of totalsByWinner.entries()) {
    const p = next.players.find((pl) => pl.id === playerId);
    if (p) {
      winnersSummary.push({ playerId, playerName: p.name, amount });
      next.actionLog.push({
        id: `${next.handNumber}-win-${playerId}-${Date.now()}`,
        handNumber: next.handNumber,
        street: 'showdown',
        playerId,
        playerName: p.name,
        action: 'win',
        amount,
        timestamp: Date.now(),
      });
    }
  }

  next.handHistory.push({
    handNumber: next.handNumber,
    totalPot,
    winners: winnersSummary,
    timestamp: Date.now(),
  });

  for (const p of next.players) {
    p.bet = 0;
    p.totalContributed = 0;
    p.hasActedThisStreet = false;
    p.hoveringChips = 0;
    if (p.stack === 0 && p.status !== 'sitting_out') {
      p.status = 'sitting_out';
    }
  }

  next.street = 'idle';
  next.activePlayerId = null;
  next.currentBet = 0;
  next.pots = [];

  return {
    ...next,
    stateVersion: state.stateVersion + 1,
    undoStack,
  };
}

export function addLatePlayer(
  state: GameState,
  id: string,
  name: string,
  stack?: number
): GameState {
  if (state.players.some((p) => p.id === id)) return state;
  const next = structuredClone(stripUndo(state));
  const undoStack = pushUndo(state);
  const maxSeat = next.players.reduce((m, p) => Math.max(m, p.seatIndex), -1);
  const buyIn = stack ?? next.settings.initialStack;

  next.players.push({
    id,
    seatIndex: maxSeat + 1,
    name,
    stack: buyIn,
    bet: 0,
    totalContributed: 0,
    status: next.street === 'idle' ? 'active' : 'waiting_next_hand',
    hasActedThisStreet: false,
    isConnected: true,
    totalBuyIn: buyIn,
  });

  next.actionLog.push({
    id: `join-${id}-${Date.now()}`,
    handNumber: next.handNumber,
    street: next.street,
    playerId: id,
    playerName: name,
    action: 'join',
    amount: buyIn,
    timestamp: Date.now(),
  });

  return {
    ...next,
    stateVersion: state.stateVersion + 1,
    undoStack,
  };
}

export function toggleSitOut(state: GameState, playerId: string): GameState {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return state;

  // If leaving mid-hand while active, fold automatically so the table never stalls
  let working = state;
  if (
    player.status === 'active' &&
    state.street !== 'idle' &&
    state.street !== 'showdown'
  ) {
    if (state.activePlayerId === playerId) {
      working = applyAction(state, { playerId, action: 'fold' });
    }
  }

  const next = structuredClone(stripUndo(working));
  const undoStack = pushUndo(state);
  const target = next.players.find((p) => p.id === playerId);
  if (!target) return state;

  if (target.status === 'sitting_out') {
    target.status = next.street === 'idle' ? 'active' : 'waiting_next_hand';
  } else {
    target.status = 'sitting_out';
    next.actionLog.push({
      id: `sitout-${playerId}-${Date.now()}`,
      handNumber: next.handNumber,
      street: next.street,
      playerId,
      playerName: target.name,
      action: 'sit_out',
      amount: 0,
      timestamp: Date.now(),
    });
  }

  if (next.street !== 'idle' && next.street !== 'showdown') {
    advanceStreetOrShowdown(next);
  }

  return {
    ...next,
    stateVersion: working.stateVersion + 1,
    undoStack,
  };
}

export function rebuyPlayer(state: GameState, playerId: string, amount: number): GameState {
  if (amount <= 0) return state;
  const next = structuredClone(stripUndo(state));
  const undoStack = pushUndo(state);
  const target = next.players.find((p) => p.id === playerId);
  if (!target) return state;

  target.stack += amount;
  target.totalBuyIn += amount;
  if (target.status === 'sitting_out' && target.stack > 0) {
    target.status = next.street === 'idle' ? 'active' : 'waiting_next_hand';
  }

  next.actionLog.push({
    id: `rebuy-${playerId}-${Date.now()}`,
    handNumber: next.handNumber,
    street: next.street,
    playerId,
    playerName: target.name,
    action: 'rebuy',
    amount,
    timestamp: Date.now(),
  });

  return {
    ...next,
    stateVersion: state.stateVersion + 1,
    undoStack,
  };
}

export function updateSettings(
  state: GameState,
  patch: Partial<TableSettings>
): GameState {
  return {
    ...state,
    settings: { ...state.settings, ...patch },
    stateVersion: state.stateVersion + 1,
  };
}

export function undoLastState(state: GameState): GameState {
  if (state.undoStack.length === 0) return state;
  const undoStack = [...state.undoStack];
  const previous = undoStack.pop()!;
  return {
    ...structuredClone(previous),
    stateVersion: state.stateVersion + 1,
    undoStack,
  };
}
