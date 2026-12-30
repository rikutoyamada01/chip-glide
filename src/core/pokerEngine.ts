import { calculateSidePots, splitPotAmount } from './sidePots';
import type {
  ActingControlState,
  ActionIntent,
  ActionLogKind,
  EngineErrorCode,
  GameCommand,
  GameSnapshot,
  GameState,
  Player,
  ReducerContext,
  SessionMode,
  Street,
  TableSettings,
  TransitionResult,
  ValidActionInfo,
} from './types';

export const MAX_UNDO_HISTORY = 30;
export const MAX_ACTION_LOG = 200;
export const MAX_HAND_HISTORY = 100;
export const MAX_BLIND_VALUE = 1_000_000;

export const BLIND_PRESETS: ReadonlyArray<{ smallBlind: number; bigBlind: number; label: string }> = [
  { smallBlind: 5, bigBlind: 10, label: '5 / 10' },
  { smallBlind: 10, bigBlind: 20, label: '10 / 20' },
  { smallBlind: 25, bigBlind: 50, label: '25 / 50' },
  { smallBlind: 50, bigBlind: 100, label: '50 / 100' },
  { smallBlind: 100, bigBlind: 200, label: '100 / 200' },
  { smallBlind: 250, bigBlind: 500, label: '250 / 500' },
];

export const DEFAULT_SETTINGS: TableSettings = {
  initialStack: 2000,
  smallBlind: 10,
  bigBlind: 20,
  showAllStacks: true,
  displayInBB: false,
  compactMode: false,
  themeId: 'classic-green',
  chipSkinId: 'classic-clay',
  tableSkinId: 'classic-emerald',
};

function fail(state: GameState, code: EngineErrorCode, message: string): TransitionResult {
  return { ok: false, state, error: { code, message } };
}

function succeed(state: GameState, command: GameCommand): TransitionResult {
  return { ok: true, state, command };
}

function stripUndo(state: GameState): GameSnapshot {
  const { undoStack: _ignored, ...rest } = state;
  return structuredClone(rest);
}

function pushUndo(state: GameState): GameSnapshot[] {
  const next = [...state.undoStack, stripUndo(state)];
  if (next.length > MAX_UNDO_HISTORY) {
    next.shift();
  }
  return next;
}

function appendLog(
  next: GameSnapshot,
  entry: {
    playerId: string;
    playerName: string;
    action: ActionLogKind;
    amount: number;
    detail?: string;
  },
  now: number
): void {
  next.eventSeq += 1;
  next.actionLog.push({
    id: `ev-${next.eventSeq}`,
    handNumber: next.handNumber,
    street: next.street,
    playerId: entry.playerId,
    playerName: entry.playerName,
    action: entry.action,
    amount: entry.amount,
    timestamp: now,
    detail: entry.detail,
  });
  if (next.actionLog.length > MAX_ACTION_LOG) {
    next.actionLog.splice(0, next.actionLog.length - MAX_ACTION_LOG);
  }
}

function appendHandHistory(
  next: GameSnapshot,
  summary: {
    handNumber: number;
    totalPot: number;
    winners: { playerId: string; playerName: string; amount: number }[];
  },
  now: number
): void {
  next.handHistory.push({
    ...summary,
    timestamp: now,
  });
  if (next.handHistory.length > MAX_HAND_HISTORY) {
    next.handHistory.splice(0, next.handHistory.length - MAX_HAND_HISTORY);
  }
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

export function validateBlinds(smallBlind: number, bigBlind: number): string | null {
  if (!Number.isInteger(smallBlind) || !Number.isInteger(bigBlind)) {
    return 'SB/BB は整数で指定してください';
  }
  if (smallBlind < 1 || bigBlind < 1) {
    return 'SB/BB は 1 以上にしてください';
  }
  if (smallBlind > bigBlind) {
    return 'SB は BB 以下にしてください';
  }
  if (bigBlind > MAX_BLIND_VALUE) {
    return `BB は ${MAX_BLIND_VALUE.toLocaleString()} 以下にしてください`;
  }
  return null;
}

export function createInitialGameState(
  roomCode: string,
  playersInput: { id: string; name: string; isHost?: boolean; stack?: number }[],
  settingsOverride?: Partial<TableSettings>
): GameState {
  const merged: TableSettings = { ...DEFAULT_SETTINGS, ...settingsOverride };
  const safeSB = Math.max(1, Math.floor(merged.smallBlind || DEFAULT_SETTINGS.smallBlind));
  const safeBB = Math.max(safeSB, Math.floor(merged.bigBlind || DEFAULT_SETTINGS.bigBlind));
  const safeInitial = Math.max(1, Math.floor(merged.initialStack || DEFAULT_SETTINGS.initialStack));

  const settings: TableSettings = {
    ...merged,
    initialStack: safeInitial,
    smallBlind: safeSB,
    bigBlind: safeBB,
  };

  const players: Player[] = playersInput.map((p, idx) => {
    const startStack = Math.max(0, Math.floor(p.stack ?? settings.initialStack));
    return {
      id: p.id,
      seatIndex: idx,
      name: p.name.trim() || `Player ${idx + 1}`,
      stack: startStack,
      bet: 0,
      totalContributed: 0,
      status: startStack > 0 ? 'active' : 'sitting_out',
      hasActedThisStreet: false,
      isConnected: true,
      isHost: p.isHost,
      totalBuyIn: startStack,
    };
  });

  return {
    roomCode,
    stateVersion: 1,
    eventSeq: 0,
    handNumber: 0,
    street: 'idle',
    settings,
    pendingBlinds: null,
    players,
    cashedOutPlayers: [],
    dealerSeatIndex: 0,
    activePlayerId: null,
    currentBet: 0,
    minRaiseDelta: settings.bigBlind,
    raiseLockedPlayerIds: [],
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

export function isPlayerRaiseLocked(state: GameState, playerId: string): boolean {
  return state.raiseLockedPlayerIds.includes(playerId);
}

export function getValidActions(state: GameState, playerId: string): ValidActionInfo {
  const empty: ValidActionInfo = {
    canFold: false,
    canCheck: false,
    canCall: false,
    callAmount: 0,
    canBetOrRaise: false,
    minBetOrRaiseTotal: state.settings.bigBlind,
    maxBetOrRaiseTotal: 0,
    canAllIn: false,
    allInAmount: 0,
    isRaiseLocked: false,
  };

  const isBetting =
    state.street === 'preflop' ||
    state.street === 'flop' ||
    state.street === 'turn' ||
    state.street === 'river';
  if (!isBetting || state.activePlayerId !== playerId) return empty;

  const player = state.players.find((p) => p.id === playerId);
  if (!player || player.status !== 'active') return empty;

  const callAmount = getCallAmount(state, playerId);
  const maxTotal = player.bet + player.stack;
  const minTotal = getMinRaiseTotal(state, playerId);
  const raiseLocked = isPlayerRaiseLocked(state, playerId);
  const canBetOrRaise = !raiseLocked && player.stack > callAmount;

  return {
    canFold: true,
    canCheck: callAmount === 0,
    canCall: callAmount > 0,
    callAmount,
    canBetOrRaise,
    minBetOrRaiseTotal: minTotal,
    maxBetOrRaiseTotal: maxTotal,
    canAllIn: !raiseLocked && player.stack > 0,
    allInAmount: player.stack,
    isRaiseLocked: raiseLocked,
  };
}

/**
 * Pure control-authority resolver for hybrid local/remote play.
 * - Any terminal may control its own seat when it is their active turn.
 * - A host terminal (`sessionMode === 'host'`) automatically gains proxy control
 *   ONLY when the active turn belongs to an unconnected/disconnected player (`isConnected === false`).
 * - Connected guest seats (`isConnected === true`) are strictly non-controllable from the host terminal.
 */
export function resolveActingControl(
  state: GameState,
  localPlayerId: string,
  sessionMode: SessionMode
): ActingControlState {
  const none: ActingControlState = {
    actingPlayerId: null,
    isProxyTurn: false,
    actingPlayer: null,
  };

  const isBetting =
    state.street === 'preflop' ||
    state.street === 'flop' ||
    state.street === 'turn' ||
    state.street === 'river';
  if (!isBetting || !state.activePlayerId) return none;

  const activePlayer = state.players.find((p) => p.id === state.activePlayerId);
  if (!activePlayer || activePlayer.status !== 'active') return none;

  if (activePlayer.id === localPlayerId) {
    return {
      actingPlayerId: activePlayer.id,
      isProxyTurn: false,
      actingPlayer: activePlayer,
    };
  }

  if (sessionMode === 'host' && activePlayer.isConnected === false) {
    return {
      actingPlayerId: activePlayer.id,
      isProxyTurn: true,
      actingPlayer: activePlayer,
    };
  }

  return none;
}

function finalizeSingleWinner(next: GameSnapshot, winner: Player, now: number): void {
  const total = next.players.reduce((s, p) => s + p.totalContributed, 0);
  winner.stack += total;
  appendHandHistory(
    next,
    {
      handNumber: next.handNumber,
      totalPot: total,
      winners: [{ playerId: winner.id, playerName: winner.name, amount: total }],
    },
    now
  );
  appendLog(
    next,
    {
      playerId: winner.id,
      playerName: winner.name,
      action: 'win',
      amount: total,
    },
    now
  );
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
  next.minRaiseDelta = next.settings.bigBlind;
  next.raiseLockedPlayerIds = [];
  next.pots = [];
}

/**
 * Evaluates whether the hand ends by fold, whether the current street is complete,
 * or who acts next.
 * @param advanceFromCurrentActor Pass true after the activePlayerId acted; pass false when a non-active player sat out.
 */
function advanceStreetOrShowdown(
  next: GameSnapshot,
  advanceFromCurrentActor: boolean,
  now: number
): void {
  const livePlayers = next.players.filter(
    (p) => p.status === 'active' || p.status === 'allin'
  );

  if (livePlayers.length === 1) {
    finalizeSingleWinner(next, livePlayers[0], now);
    return;
  }

  if (livePlayers.length === 0) {
    // Safety fallback: refund any contributed chips if somehow zero live players remain
    for (const p of next.players) {
      p.stack += p.totalContributed;
      p.bet = 0;
      p.totalContributed = 0;
      p.hasActedThisStreet = false;
      p.hoveringChips = 0;
    }
    next.street = 'idle';
    next.activePlayerId = null;
    next.currentBet = 0;
    next.minRaiseDelta = next.settings.bigBlind;
    next.raiseLockedPlayerIds = [];
    next.pots = [];
    return;
  }

  const activePlayers = next.players.filter((p) => p.status === 'active');

  // Betting round is complete if:
  // - No active players remain, OR
  // - Only 1 active player remains and they already matched (or exceeded) currentBet, OR
  // - All active players have acted this street and matched currentBet.
  const onlyOneCoveringActive =
    activePlayers.length === 1 && activePlayers[0].bet >= next.currentBet;
  const allMatched =
    activePlayers.length === 0 ||
    onlyOneCoveringActive ||
    activePlayers.every((p) => p.hasActedThisStreet && p.bet === next.currentBet);

  if (!allMatched) {
    if (!advanceFromCurrentActor && next.activePlayerId) {
      const stillActive = next.players.find(
        (p) => p.id === next.activePlayerId && p.status === 'active'
      );
      if (stillActive) return;
    }

    const currentActor = next.players.find((p) => p.id === next.activePlayerId);
    const nextActor = getNextSeatPlayer(
      next.players,
      currentActor?.seatIndex ?? next.dealerSeatIndex,
      (p) => p.status === 'active'
    );
    next.activePlayerId = nextActor?.id ?? null;
    return;
  }

  // Street complete -> reset street bets & locks
  for (const p of next.players) {
    p.bet = 0;
    p.hasActedThisStreet = false;
    p.hoveringChips = 0;
  }
  next.currentBet = 0;
  next.minRaiseDelta = next.settings.bigBlind;
  next.raiseLockedPlayerIds = [];
  next.pots = calculateSidePots(next.players);

  // If fewer than 2 players can still make bets (everyone else all-in), proceed directly to showdown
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

function refundCurrentHandToStacks(next: GameSnapshot): number {
  let totalRefunded = 0;
  for (const p of next.players) {
    if (p.totalContributed > 0) {
      p.stack += p.totalContributed;
      totalRefunded += p.totalContributed;
    }
    p.bet = 0;
    p.totalContributed = 0;
    p.hasActedThisStreet = false;
    p.hoveringChips = 0;
    if (p.stack > 0 && p.status !== 'sitting_out') {
      p.status = 'active';
    } else if (p.stack === 0) {
      p.status = 'sitting_out';
    }
  }
  next.currentBet = 0;
  next.minRaiseDelta = next.settings.bigBlind;
  next.raiseLockedPlayerIds = [];
  next.pots = [];
  next.activePlayerId = null;
  next.lastAllInEvent = undefined;
  return totalRefunded;
}

function handleStartHand(state: GameState, now: number): TransitionResult {
  if (state.street !== 'idle') {
    return fail(
      state,
      'INVALID_STREET',
      'ハンド進行中は新規ハンドを開始できません。先にショーダウン確定またはハンド中止を行ってください。'
    );
  }

  const next = stripUndo(state);
  const undoStack = pushUndo(state);

  // Promote pending mid-game blind changes cleanly at hand boundary
  if (next.pendingBlinds) {
    next.settings.smallBlind = next.pendingBlinds.smallBlind;
    next.settings.bigBlind = next.pendingBlinds.bigBlind;
    const applied = next.pendingBlinds;
    next.pendingBlinds = null;
    appendLog(
      next,
      {
        playerId: 'table',
        playerName: 'TABLE',
        action: 'blinds_change',
        amount: applied.bigBlind,
        detail: `SB ${applied.smallBlind} / BB ${applied.bigBlind}`,
      },
      now
    );
  }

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
    return fail(
      state,
      'INSUFFICIENT_PLAYERS',
      'ハンドを開始するにはチップを持つ参加者が2人以上必要です。'
    );
  }

  const handNumber = state.handNumber + 1;
  next.handNumber = handNumber;
  next.street = 'preflop';

  const dealer: Player =
    state.handNumber === 0
      ? eligible[0]
      : (getNextSeatPlayer(eligible, state.dealerSeatIndex, () => true) ?? eligible[0]);

  // Heads-up rule: Dealer is Small Blind, other player is Big Blind
  const isHeadsUp = eligible.length === 2;
  const sbPlayer = isHeadsUp
    ? dealer
    : (getNextSeatPlayer(eligible, dealer.seatIndex, () => true) as Player);
  const bbPlayer = getNextSeatPlayer(eligible, sbPlayer.seatIndex, () => true) as Player;

  const postBlind = (player: Player, amount: number, label: 'SB' | 'BB') => {
    const actual = Math.min(player.stack, amount);
    player.stack -= actual;
    player.bet += actual;
    player.totalContributed += actual;
    if (player.stack === 0) {
      player.status = 'allin';
    }
    appendLog(
      next,
      {
        playerId: player.id,
        playerName: player.name,
        action: 'blind',
        amount: actual,
        detail: label,
      },
      now
    );
  };

  postBlind(sbPlayer, next.settings.smallBlind, 'SB');
  postBlind(bbPlayer, next.settings.bigBlind, 'BB');

  const currentBet = Math.max(sbPlayer.bet, bbPlayer.bet);
  next.dealerSeatIndex = dealer.seatIndex;
  next.currentBet = currentBet;
  next.minRaiseDelta = next.settings.bigBlind;
  next.raiseLockedPlayerIds = [];
  next.pots = calculateSidePots(next.players);
  next.lastAllInEvent = undefined;

  const activePlayers = next.players.filter((p) => p.status === 'active');
  const needsNoBetting =
    activePlayers.length === 0 ||
    (activePlayers.length === 1 && activePlayers[0].bet >= currentBet);

  if (needsNoBetting) {
    for (const p of next.players) {
      p.bet = 0;
      p.hasActedThisStreet = false;
    }
    next.currentBet = 0;
    next.street = 'showdown';
    next.activePlayerId = null;
  } else {
    // Preflop first to act: first active player clockwise left of BB (BTN/SB in heads-up)
    const firstToAct = getNextSeatPlayer(
      next.players,
      bbPlayer.seatIndex,
      (p) => p.status === 'active'
    );
    next.activePlayerId = firstToAct?.id ?? null;
  }

  return succeed(
    {
      ...next,
      stateVersion: state.stateVersion + 1,
      undoStack,
      lastTransitionType: 'START_HAND',
    },
    { type: 'START_HAND' }
  );
}

function handlePlayerAction(
  state: GameState,
  intent: ActionIntent,
  now: number
): TransitionResult {
  const isBetting =
    state.street === 'preflop' ||
    state.street === 'flop' ||
    state.street === 'turn' ||
    state.street === 'river';
  if (!isBetting) {
    return fail(state, 'INVALID_STREET', '現在はアクション可能な状態ではありません。');
  }
  if (state.activePlayerId !== intent.playerId) {
    return fail(state, 'NOT_ACTIVE_PLAYER', '現在の手番プレイヤーではありません。');
  }

  const existing = state.players.find((p) => p.id === intent.playerId);
  if (!existing) {
    return fail(state, 'PLAYER_NOT_FOUND', 'プレイヤーが見つかりません。');
  }
  if (existing.status !== 'active') {
    return fail(state, 'PLAYER_NOT_ACTIVE', 'このプレイヤーは現在アクションできません。');
  }

  const next = stripUndo(state);
  const undoStack = pushUndo(state);
  const player = next.players.find((p) => p.id === intent.playerId)!;
  const raiseLocked = next.raiseLockedPlayerIds.includes(player.id);

  let addedChips = 0;
  let recordedAction = intent.action;

  switch (intent.action) {
    case 'fold': {
      player.status = 'folded';
      player.hasActedThisStreet = true;
      break;
    }
    case 'check': {
      if (player.bet < next.currentBet) {
        return fail(state, 'CANNOT_CHECK', '現在のベット額に足りていないためチェックできません。');
      }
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
      if (raiseLocked) {
        return fail(
          state,
          'RAISE_LOCKED',
          'ショートオールインに対しては再レイズできません（コールまたはフォールドのみ）。'
        );
      }
      const rawDesired = intent.amount ?? getMinRaiseTotal(state, player.id);
      if (!Number.isFinite(rawDesired) || rawDesired <= 0) {
        return fail(state, 'INVALID_AMOUNT', 'ベット額が不正です。');
      }
      const desiredTotal = Math.floor(rawDesired);
      const maxTotal = player.bet + player.stack;
      const minRaiseTotal = getMinRaiseTotal(state, player.id);

      if (desiredTotal > maxTotal) {
        // Clamp to all-in if requested slightly above stack (e.g. preset rounding)
        // Only reject if player literally has 0 chips to add
      }
      const targetTotal = Math.min(maxTotal, desiredTotal);
      const isAllIn = targetTotal === maxTotal;

      if (!isAllIn && targetTotal < minRaiseTotal) {
        return fail(
          state,
          'RAISE_TOO_SMALL',
          `最小ベット/レイズ合計額は ${minRaiseTotal} です。`
        );
      }

      addedChips = targetTotal - player.bet;
      if (addedChips <= 0) {
        return fail(state, 'INVALID_AMOUNT', '追加チップ額は 1 以上必要です。');
      }

      const prevBet = next.currentBet;
      player.stack -= addedChips;
      player.bet += addedChips;
      player.totalContributed += addedChips;
      player.hasActedThisStreet = true;

      if (player.bet > prevBet) {
        const raiseDelta = player.bet - prevBet;
        const requiredFullDelta = Math.max(next.minRaiseDelta, next.settings.bigBlind);
        const isFullRaise = prevBet === 0 ? raiseDelta >= next.settings.bigBlind : raiseDelta >= requiredFullDelta;

        if (isFullRaise) {
          next.minRaiseDelta = raiseDelta;
          next.raiseLockedPlayerIds = [];
        } else {
          // Short all-in raise: players who already acted this street cannot re-raise,
          // only call or fold.
          const locked = new Set(next.raiseLockedPlayerIds);
          for (const other of next.players) {
            if (other.id !== player.id && other.status === 'active' && other.hasActedThisStreet) {
              locked.add(other.id);
            }
          }
          next.raiseLockedPlayerIds = Array.from(locked);
        }

        next.currentBet = player.bet;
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
      if (addedChips <= 0) {
        return fail(state, 'INVALID_AMOUNT', 'スタックが 0 のためオールインできません。');
      }
      const resultingBet = player.bet + addedChips;
      if (raiseLocked && resultingBet > next.currentBet) {
        return fail(
          state,
          'RAISE_LOCKED',
          'ショートオールインに対しては再レイズできません（コールまたはフォールドのみ）。'
        );
      }

      const prevBet = next.currentBet;
      player.stack = 0;
      player.bet = resultingBet;
      player.totalContributed += addedChips;
      player.status = 'allin';
      player.hasActedThisStreet = true;

      if (player.bet > prevBet) {
        const raiseDelta = player.bet - prevBet;
        const requiredFullDelta = Math.max(next.minRaiseDelta, next.settings.bigBlind);
        const isFullRaise = prevBet === 0 ? raiseDelta >= next.settings.bigBlind : raiseDelta >= requiredFullDelta;

        if (isFullRaise) {
          next.minRaiseDelta = raiseDelta;
          next.raiseLockedPlayerIds = [];
        } else {
          const locked = new Set(next.raiseLockedPlayerIds);
          for (const other of next.players) {
            if (other.id !== player.id && other.status === 'active' && other.hasActedThisStreet) {
              locked.add(other.id);
            }
          }
          next.raiseLockedPlayerIds = Array.from(locked);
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
      timestamp: now,
    };
  }

  appendLog(
    next,
    {
      playerId: player.id,
      playerName: player.name,
      action: recordedAction,
      amount: addedChips,
    },
    now
  );

  next.pots = calculateSidePots(next.players);
  advanceStreetOrShowdown(next, true, now);

  return succeed(
    {
      ...next,
      stateVersion: state.stateVersion + 1,
      undoStack,
      lastTransitionType: 'PLAYER_ACTION',
    },
    { type: 'PLAYER_ACTION', intent }
  );
}

function handleResolveShowdown(
  state: GameState,
  winnersByPotId: Record<string, string[]>,
  now: number
): TransitionResult {
  if (state.street !== 'showdown') {
    return fail(state, 'INVALID_STREET', '現在はショーダウン状態ではありません。');
  }

  const next = stripUndo(state);
  const undoStack = pushUndo(state);
  const totalsByWinner = new Map<string, number>();

  for (const pot of next.pots) {
    if (pot.eligiblePlayerIds.length === 0) {
      return fail(state, 'INVALID_WINNERS', `ポット ${pot.label} に有効な勝者候補がいません。`);
    }

    const chosen = Array.from(
      new Set(
        (winnersByPotId[pot.id] ?? []).filter((id) => pot.eligiblePlayerIds.includes(id))
      )
    );
    const effectiveWinners =
      pot.eligiblePlayerIds.length === 1
        ? [pot.eligiblePlayerIds[0]]
        : chosen.length > 0
          ? chosen
          : [pot.eligiblePlayerIds[0]];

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
      appendLog(
        next,
        {
          playerId,
          playerName: p.name,
          action: 'win',
          amount,
        },
        now
      );
    }
  }

  appendHandHistory(
    next,
    {
      handNumber: next.handNumber,
      totalPot,
      winners: winnersSummary,
    },
    now
  );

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
  next.minRaiseDelta = next.settings.bigBlind;
  next.raiseLockedPlayerIds = [];
  next.pots = [];

  return succeed(
    {
      ...next,
      stateVersion: state.stateVersion + 1,
      undoStack,
      lastTransitionType: 'RESOLVE_SHOWDOWN',
    },
    { type: 'RESOLVE_SHOWDOWN', winnersByPotId }
  );
}

function handleAbortHand(state: GameState, now: number): TransitionResult {
  if (state.street === 'idle' || state.street === 'ended') {
    return fail(state, 'INVALID_STREET', '進行中のハンドがありません。');
  }

  const next = stripUndo(state);
  const undoStack = pushUndo(state);
  const refunded = refundCurrentHandToStacks(next);
  next.street = 'idle';

  appendLog(
    next,
    {
      playerId: 'table',
      playerName: 'TABLE',
      action: 'abort',
      amount: refunded,
      detail: 'ハンド中止（チップ返却）',
    },
    now
  );

  return succeed(
    {
      ...next,
      stateVersion: state.stateVersion + 1,
      undoStack,
      lastTransitionType: 'ABORT_HAND',
    },
    { type: 'ABORT_HAND' }
  );
}

function handleEndGame(state: GameState, now: number): TransitionResult {
  if (state.street === 'ended') {
    return fail(state, 'INVALID_STREET', 'すでにゲームは終了しています。');
  }

  const next = stripUndo(state);
  const undoStack = pushUndo(state);
  const refunded = refundCurrentHandToStacks(next);
  next.street = 'ended';

  appendLog(
    next,
    {
      playerId: 'table',
      playerName: 'TABLE',
      action: 'end_game',
      amount: refunded,
      detail: refunded > 0 ? '進行中チップを返却して終了' : '試合終了',
    },
    now
  );

  return succeed(
    {
      ...next,
      stateVersion: state.stateVersion + 1,
      undoStack,
      lastTransitionType: 'END_GAME',
    },
    { type: 'END_GAME' }
  );
}

function handleReopenGame(state: GameState): TransitionResult {
  if (state.street !== 'ended') {
    return fail(state, 'INVALID_STREET', '終了状態ではありません。');
  }
  const next = stripUndo(state);
  const undoStack = pushUndo(state);
  next.street = 'idle';
  return succeed(
    {
      ...next,
      stateVersion: state.stateVersion + 1,
      undoStack,
      lastTransitionType: 'REOPEN_GAME',
    },
    { type: 'REOPEN_GAME' }
  );
}

function handleUpdateBlinds(
  state: GameState,
  smallBlind: number,
  bigBlind: number,
  applyImmediately: boolean,
  now: number
): TransitionResult {
  const err = validateBlinds(smallBlind, bigBlind);
  if (err) {
    return fail(state, 'INVALID_BLINDS', err);
  }

  const next = stripUndo(state);
  const undoStack = pushUndo(state);
  const isMidHand = state.street !== 'idle' && state.street !== 'ended';

  if (!isMidHand || applyImmediately) {
    next.settings.smallBlind = smallBlind;
    next.settings.bigBlind = bigBlind;
    next.pendingBlinds = null;
    if (next.currentBet === 0) {
      next.minRaiseDelta = bigBlind;
    }
    appendLog(
      next,
      {
        playerId: 'table',
        playerName: 'TABLE',
        action: 'blinds_change',
        amount: bigBlind,
        detail: `SB ${smallBlind} / BB ${bigBlind}${isMidHand ? '（即時反映）' : ''}`,
      },
      now
    );
  } else {
    next.pendingBlinds = { smallBlind, bigBlind };
    appendLog(
      next,
      {
        playerId: 'table',
        playerName: 'TABLE',
        action: 'blinds_change',
        amount: bigBlind,
        detail: `次ハンド予約 SB ${smallBlind} / BB ${bigBlind}`,
      },
      now
    );
  }

  return succeed(
    {
      ...next,
      stateVersion: state.stateVersion + 1,
      undoStack,
      lastTransitionType: 'UPDATE_BLINDS',
    },
    { type: 'UPDATE_BLINDS', smallBlind, bigBlind, applyImmediately }
  );
}

function handleCancelPendingBlinds(state: GameState): TransitionResult {
  if (!state.pendingBlinds) {
    return fail(state, 'INVALID_BLINDS', '予約中のブラインド変更はありません。');
  }
  const next = stripUndo(state);
  const undoStack = pushUndo(state);
  next.pendingBlinds = null;
  return succeed(
    {
      ...next,
      stateVersion: state.stateVersion + 1,
      undoStack,
      lastTransitionType: 'CANCEL_PENDING_BLINDS',
    },
    { type: 'CANCEL_PENDING_BLINDS' }
  );
}

function handleAddPlayer(
  state: GameState,
  id: string,
  name: string,
  stack: number | undefined,
  isConnected: boolean | undefined,
  now: number
): TransitionResult {
  if (state.street === 'ended') {
    return fail(state, 'INVALID_STREET', '終了済みの試合にはプレイヤーを追加できません。');
  }
  if (state.players.some((p) => p.id === id)) {
    return fail(state, 'DUPLICATE_PLAYER', '同じIDのプレイヤーがすでに着席しています。');
  }
  const trimmed = name.trim();
  if (!trimmed) {
    return fail(state, 'INVALID_AMOUNT', 'プレイヤー名を入力してください。');
  }
  const buyIn = Math.floor(stack ?? state.settings.initialStack);
  if (!Number.isInteger(buyIn) || buyIn <= 0) {
    return fail(state, 'INVALID_AMOUNT', '初期チップは 1 以上の整数にしてください。');
  }

  const next = stripUndo(state);
  const undoStack = pushUndo(state);
  const maxSeat = next.players.reduce((m, p) => Math.max(m, p.seatIndex), -1);
  const connectedFlag = isConnected ?? true;

  next.players.push({
    id,
    seatIndex: maxSeat + 1,
    name: trimmed,
    stack: buyIn,
    bet: 0,
    totalContributed: 0,
    status: next.street === 'idle' ? 'active' : 'waiting_next_hand',
    hasActedThisStreet: false,
    isConnected: connectedFlag,
    totalBuyIn: buyIn,
  });

  appendLog(
    next,
    {
      playerId: id,
      playerName: trimmed,
      action: 'join',
      amount: buyIn,
    },
    now
  );

  return succeed(
    {
      ...next,
      stateVersion: state.stateVersion + 1,
      undoStack,
      lastTransitionType: 'ADD_PLAYER',
    },
    { type: 'ADD_PLAYER', id, name: trimmed, stack: buyIn, isConnected: connectedFlag }
  );
}

function handleSetPlayerConnected(
  state: GameState,
  playerId: string,
  isConnected: boolean
): TransitionResult {
  const existing = state.players.find((p) => p.id === playerId);
  if (!existing) {
    return fail(state, 'PLAYER_NOT_FOUND', 'プレイヤーが見つかりません。');
  }
  if (existing.isConnected === isConnected) {
    return succeed(state, { type: 'SET_PLAYER_CONNECTED', playerId, isConnected });
  }

  const next = stripUndo(state);
  const target = next.players.find((p) => p.id === playerId)!;
  target.isConnected = isConnected;

  return succeed(
    {
      ...next,
      stateVersion: state.stateVersion + 1,
      undoStack: state.undoStack,
      lastTransitionType: 'SET_PLAYER_CONNECTED',
    },
    { type: 'SET_PLAYER_CONNECTED', playerId, isConnected }
  );
}

function handleRemovePlayer(state: GameState, playerId: string, now: number): TransitionResult {
  if (state.street === 'ended') {
    return fail(state, 'INVALID_STREET', '終了済みの試合からは退席処理できません。');
  }
  const target = state.players.find((p) => p.id === playerId);
  if (!target) {
    return fail(state, 'PLAYER_NOT_FOUND', 'プレイヤーが見つかりません。');
  }
  if (target.totalContributed > 0 || (state.street !== 'idle' && (target.status === 'active' || target.status === 'allin'))) {
    return fail(
      state,
      'PLAYER_IN_HAND',
      'ハンド参加中のプレイヤーは退席できません。先に離席するかハンド終了後に実行してください。'
    );
  }
  if (state.players.length <= 2) {
    return fail(state, 'INSUFFICIENT_PLAYERS', '卓には最低2人のプレイヤーが必要です。');
  }

  const next = stripUndo(state);
  const undoStack = pushUndo(state);
  const idx = next.players.findIndex((p) => p.id === playerId);
  const [removed] = next.players.splice(idx, 1);

  next.cashedOutPlayers.push({
    id: removed.id,
    name: removed.name,
    finalStack: removed.stack,
    totalBuyIn: removed.totalBuyIn,
  });

  appendLog(
    next,
    {
      playerId: removed.id,
      playerName: removed.name,
      action: 'remove',
      amount: removed.stack,
    },
    now
  );

  return succeed(
    {
      ...next,
      stateVersion: state.stateVersion + 1,
      undoStack,
      lastTransitionType: 'REMOVE_PLAYER',
    },
    { type: 'REMOVE_PLAYER', playerId }
  );
}

function handleToggleSitOut(state: GameState, playerId: string, now: number): TransitionResult {
  if (state.street === 'ended') {
    return fail(state, 'INVALID_STREET', '終了済みの試合では離席/復帰できません。');
  }
  const existing = state.players.find((p) => p.id === playerId);
  if (!existing) {
    return fail(state, 'PLAYER_NOT_FOUND', 'プレイヤーが見つかりません。');
  }

  // Returning from sitting_out
  if (existing.status === 'sitting_out') {
    if (existing.stack <= 0) {
      return fail(
        state,
        'PLAYER_BUSTED',
        'チップが 0 のため復帰できません。先にリバイしてください。'
      );
    }
    const next = stripUndo(state);
    const undoStack = pushUndo(state);
    const target = next.players.find((p) => p.id === playerId)!;
    target.status = next.street === 'idle' ? 'active' : 'waiting_next_hand';

    appendLog(
      next,
      {
        playerId: target.id,
        playerName: target.name,
        action: 'return',
        amount: 0,
      },
      now
    );

    return succeed(
      {
        ...next,
        stateVersion: state.stateVersion + 1,
        undoStack,
        lastTransitionType: 'TOGGLE_SIT_OUT',
      },
      { type: 'TOGGLE_SIT_OUT', playerId }
    );
  }

  // Sitting out
  const isMidHand = state.street !== 'idle' && state.street !== 'showdown';
  const wasActiveActor = isMidHand && state.activePlayerId === playerId;
  const wasInHand = existing.status === 'active' || existing.status === 'allin';

  // Do not allow sitting out someone who is currently all-in during showdown/mid-hand with pot equity?
  // Wait: if someone sits out while active mid-hand, they forfeit their hand (same as fold + sit_out).
  // If they are already all-in, they can sit out starting next hand — for safety during showdown, disallow forfeiting all-in at showdown.
  if (existing.status === 'allin' && state.street !== 'idle') {
    return fail(
      state,
      'PLAYER_IN_HAND',
      'オールイン中のプレイヤーはハンド終了後に離席してください。'
    );
  }
  if (state.street === 'showdown' && wasInHand) {
    return fail(
      state,
      'PLAYER_IN_HAND',
      'ショーダウン確定後に離席してください。'
    );
  }

  const next = stripUndo(state);
  const undoStack = pushUndo(state);
  const target = next.players.find((p) => p.id === playerId)!;

  target.status = 'sitting_out';
  target.hasActedThisStreet = true;
  target.hoveringChips = 0;

  appendLog(
    next,
    {
      playerId: target.id,
      playerName: target.name,
      action: 'sit_out',
      amount: 0,
    },
    now
  );

  if (isMidHand) {
    next.pots = calculateSidePots(next.players);
    advanceStreetOrShowdown(next, wasActiveActor, now);
  }

  return succeed(
    {
      ...next,
      stateVersion: state.stateVersion + 1,
      undoStack,
      lastTransitionType: 'TOGGLE_SIT_OUT',
    },
    { type: 'TOGGLE_SIT_OUT', playerId }
  );
}

function handleRebuyPlayer(
  state: GameState,
  playerId: string,
  amount: number,
  now: number
): TransitionResult {
  if (state.street === 'ended') {
    return fail(state, 'INVALID_STREET', '終了済みの試合ではリバイできません。');
  }
  const cleanAmount = Math.floor(amount);
  if (!Number.isInteger(cleanAmount) || cleanAmount <= 0) {
    return fail(state, 'INVALID_AMOUNT', 'リバイ額は 1 以上の整数にしてください。');
  }
  const existing = state.players.find((p) => p.id === playerId);
  if (!existing) {
    return fail(state, 'PLAYER_NOT_FOUND', 'プレイヤーが見つかりません。');
  }

  const next = stripUndo(state);
  const undoStack = pushUndo(state);
  const target = next.players.find((p) => p.id === playerId)!;

  target.stack += cleanAmount;
  target.totalBuyIn += cleanAmount;
  if (target.status === 'sitting_out' && target.stack > 0) {
    target.status = next.street === 'idle' ? 'active' : 'waiting_next_hand';
  }

  appendLog(
    next,
    {
      playerId: target.id,
      playerName: target.name,
      action: 'rebuy',
      amount: cleanAmount,
    },
    now
  );

  return succeed(
    {
      ...next,
      stateVersion: state.stateVersion + 1,
      undoStack,
      lastTransitionType: 'REBUY_PLAYER',
    },
    { type: 'REBUY_PLAYER', playerId, amount: cleanAmount }
  );
}

function handleUpdateSettings(
  state: GameState,
  patch: Partial<TableSettings>,
  now: number
): TransitionResult {
  // Route blind changes through the validated blind handler if included in patch
  const hasBlindChange =
    patch.smallBlind !== undefined || patch.bigBlind !== undefined;
  const nextSB = patch.smallBlind ?? state.settings.smallBlind;
  const nextBB = patch.bigBlind ?? state.settings.bigBlind;

  if (hasBlindChange) {
    const err = validateBlinds(nextSB, nextBB);
    if (err) {
      return fail(state, 'INVALID_BLINDS', err);
    }
  }

  const { smallBlind: _sb, bigBlind: _bb, ...displayPatch } = patch;
  let working: GameState = {
    ...state,
    settings: { ...state.settings, ...displayPatch },
    stateVersion: state.stateVersion + 1,
    lastTransitionType: 'UPDATE_SETTINGS',
  };

  if (hasBlindChange) {
    const blindRes = handleUpdateBlinds(working, nextSB, nextBB, false, now);
    if (!blindRes.ok) return blindRes;
    working = blindRes.state;
  }

  return succeed(working, { type: 'UPDATE_SETTINGS', patch });
}

function restoreWithLiveConnectionState(
  current: GameState,
  snapshot: GameSnapshot
): GameSnapshot {
  const liveConnected = new Map(current.players.map((p) => [p.id, p.isConnected]));
  const restored = structuredClone(snapshot);
  for (const p of restored.players) {
    const live = liveConnected.get(p.id);
    if (live !== undefined) {
      p.isConnected = live;
    }
  }
  return restored;
}

function handleUndo(state: GameState, steps = 1): TransitionResult {
  const count = Math.max(1, Math.floor(steps));
  if (state.undoStack.length === 0) {
    return fail(state, 'NOTHING_TO_UNDO', '戻せる履歴がありません。');
  }

  const undoStack = [...state.undoStack];
  let previous: GameSnapshot | undefined;
  for (let i = 0; i < count && undoStack.length > 0; i++) {
    previous = undoStack.pop();
  }
  if (!previous) {
    return fail(state, 'NOTHING_TO_UNDO', '戻せる履歴がありません。');
  }

  return succeed(
    {
      ...restoreWithLiveConnectionState(state, previous),
      stateVersion: state.stateVersion + 1,
      undoStack,
      lastTransitionType: 'UNDO',
    },
    { type: 'UNDO', steps: count }
  );
}

function handleUndoToPlayerTurn(state: GameState, playerId: string): TransitionResult {
  if (state.undoStack.length === 0) {
    return fail(state, 'NOTHING_TO_UNDO', '戻せる履歴がありません。');
  }

  // Search from most recent snapshot backward for a turn belonging to playerId or idle table
  for (let i = state.undoStack.length - 1; i >= 0; i--) {
    const snap = state.undoStack[i];
    if (snap.activePlayerId === playerId || snap.street === 'idle') {
      const undoStack = state.undoStack.slice(0, i);
      return succeed(
        {
          ...restoreWithLiveConnectionState(state, snap),
          stateVersion: state.stateVersion + 1,
          undoStack,
          lastTransitionType: 'UNDO_TO_PLAYER_TURN',
        },
        { type: 'UNDO_TO_PLAYER_TURN', playerId }
      );
    }
  }

  // Fallback to single-step undo if no matching player turn exists in history
  return handleUndo(state, 1);
}

/**
 * Single authoritative, deterministic pure reducer for all Chip Glide game transitions.
 */
export function reduceGame(
  state: GameState,
  command: GameCommand,
  ctx: ReducerContext = {}
): TransitionResult {
  const now = ctx.now ?? 0;

  switch (command.type) {
    case 'START_HAND':
      return handleStartHand(state, now);
    case 'PLAYER_ACTION':
      return handlePlayerAction(state, command.intent, now);
    case 'RESOLVE_SHOWDOWN':
      return handleResolveShowdown(state, command.winnersByPotId, now);
    case 'ABORT_HAND':
      return handleAbortHand(state, now);
    case 'END_GAME':
      return handleEndGame(state, now);
    case 'REOPEN_GAME':
      return handleReopenGame(state);
    case 'UPDATE_BLINDS':
      return handleUpdateBlinds(
        state,
        command.smallBlind,
        command.bigBlind,
        command.applyImmediately ?? false,
        now
      );
    case 'CANCEL_PENDING_BLINDS':
      return handleCancelPendingBlinds(state);
    case 'ADD_PLAYER':
      return handleAddPlayer(state, command.id, command.name, command.stack, command.isConnected, now);
    case 'SET_PLAYER_CONNECTED':
      return handleSetPlayerConnected(state, command.playerId, command.isConnected);
    case 'REMOVE_PLAYER':
      return handleRemovePlayer(state, command.playerId, now);
    case 'TOGGLE_SIT_OUT':
      return handleToggleSitOut(state, command.playerId, now);
    case 'REBUY_PLAYER':
      return handleRebuyPlayer(state, command.playerId, command.amount, now);
    case 'UPDATE_SETTINGS':
      return handleUpdateSettings(state, command.patch, now);
    case 'UNDO':
      return handleUndo(state, command.steps ?? 1);
    case 'UNDO_TO_PLAYER_TURN':
      return handleUndoToPlayerTurn(state, command.playerId);
  }
}

// ==================== Backwards-compatible pure helpers ====================

export function startNewHand(state: GameState, ctx?: ReducerContext): GameState {
  return reduceGame(state, { type: 'START_HAND' }, ctx).state;
}

export function applyAction(
  state: GameState,
  intent: ActionIntent,
  ctx?: ReducerContext
): GameState {
  return reduceGame(state, { type: 'PLAYER_ACTION', intent }, ctx).state;
}

export function resolveShowdown(
  state: GameState,
  winnersByPotId: Record<string, string[]>,
  ctx?: ReducerContext
): GameState {
  return reduceGame(state, { type: 'RESOLVE_SHOWDOWN', winnersByPotId }, ctx).state;
}

export function addLatePlayer(
  state: GameState,
  id: string,
  name: string,
  stack?: number,
  ctx?: ReducerContext
): GameState {
  return reduceGame(state, { type: 'ADD_PLAYER', id, name, stack }, ctx).state;
}

export function toggleSitOut(
  state: GameState,
  playerId: string,
  ctx?: ReducerContext
): GameState {
  return reduceGame(state, { type: 'TOGGLE_SIT_OUT', playerId }, ctx).state;
}

export function rebuyPlayer(
  state: GameState,
  playerId: string,
  amount: number,
  ctx?: ReducerContext
): GameState {
  return reduceGame(state, { type: 'REBUY_PLAYER', playerId, amount }, ctx).state;
}

export function updateSettings(
  state: GameState,
  patch: Partial<TableSettings>,
  ctx?: ReducerContext
): GameState {
  return reduceGame(state, { type: 'UPDATE_SETTINGS', patch }, ctx).state;
}

export function undoLastState(state: GameState, ctx?: ReducerContext): GameState {
  return reduceGame(state, { type: 'UNDO' }, ctx).state;
}
