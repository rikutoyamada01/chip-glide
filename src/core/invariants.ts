import type { GameState } from './types';

export interface InvariantViolation {
  code: string;
  message: string;
}

export interface SettlementEntry {
  playerId: string;
  name: string;
  finalStack: number;
  totalBuyIn: number;
  net: number;
  isCashedOut: boolean;
}

export interface SettlementTransfer {
  fromId: string;
  fromName: string;
  toId: string;
  toName: string;
  amount: number;
}

export interface GameSettlement {
  entries: SettlementEntry[];
  transfers: SettlementTransfer[];
  totalBuyIn: number;
  totalChips: number;
  isBalanced: boolean;
}

function isNonNegativeInt(value: number): boolean {
  return Number.isInteger(value) && value >= 0;
}

/**
 * Verifies all mathematical and poker-domain invariants on a GameState.
 * Returning an empty array proves the state is internally consistent.
 */
export function validateGameInvariants(state: GameState): InvariantViolation[] {
  const violations: InvariantViolation[] = [];

  // 1. Blinds validity
  if (
    !Number.isInteger(state.settings.smallBlind) ||
    !Number.isInteger(state.settings.bigBlind) ||
    state.settings.smallBlind < 1 ||
    state.settings.bigBlind < state.settings.smallBlind
  ) {
    violations.push({
      code: 'INVALID_SETTINGS_BLINDS',
      message: `Invalid active blinds: SB=${state.settings.smallBlind}, BB=${state.settings.bigBlind}`,
    });
  }

  if (state.pendingBlinds) {
    if (
      !Number.isInteger(state.pendingBlinds.smallBlind) ||
      !Number.isInteger(state.pendingBlinds.bigBlind) ||
      state.pendingBlinds.smallBlind < 1 ||
      state.pendingBlinds.bigBlind < state.pendingBlinds.smallBlind
    ) {
      violations.push({
        code: 'INVALID_PENDING_BLINDS',
        message: `Invalid pending blinds: SB=${state.pendingBlinds.smallBlind}, BB=${state.pendingBlinds.bigBlind}`,
      });
    }
  }

  // 2. Player uniqueness and non-negative integer constraints
  const seenIds = new Set<string>();
  const seenSeats = new Set<number>();
  let totalPlayerChips = 0;
  let totalContributed = 0;
  let totalBuyIn = 0;

  for (const p of state.players) {
    if (seenIds.has(p.id)) {
      violations.push({
        code: 'DUPLICATE_PLAYER_ID',
        message: `Duplicate player id: ${p.id}`,
      });
    }
    seenIds.add(p.id);

    if (seenSeats.has(p.seatIndex) || !isNonNegativeInt(p.seatIndex)) {
      violations.push({
        code: 'INVALID_SEAT_INDEX',
        message: `Invalid or duplicate seatIndex ${p.seatIndex} for player ${p.id}`,
      });
    }
    seenSeats.add(p.seatIndex);

    if (!isNonNegativeInt(p.stack)) {
      violations.push({
        code: 'NEGATIVE_STACK',
        message: `Player ${p.id} has invalid stack ${p.stack}`,
      });
    }
    if (!isNonNegativeInt(p.bet)) {
      violations.push({
        code: 'NEGATIVE_BET',
        message: `Player ${p.id} has invalid bet ${p.bet}`,
      });
    }
    if (!isNonNegativeInt(p.totalContributed)) {
      violations.push({
        code: 'NEGATIVE_CONTRIBUTION',
        message: `Player ${p.id} has invalid totalContributed ${p.totalContributed}`,
      });
    }
    if (!isNonNegativeInt(p.totalBuyIn)) {
      violations.push({
        code: 'NEGATIVE_BUYIN',
        message: `Player ${p.id} has invalid totalBuyIn ${p.totalBuyIn}`,
      });
    }
    if (p.bet > p.totalContributed) {
      violations.push({
        code: 'BET_EXCEEDS_CONTRIBUTION',
        message: `Player ${p.id} has bet (${p.bet}) > totalContributed (${p.totalContributed})`,
      });
    }

    totalPlayerChips += p.stack + p.totalContributed;
    totalContributed += p.totalContributed;
    totalBuyIn += p.totalBuyIn;
  }

  for (const c of state.cashedOutPlayers) {
    if (!isNonNegativeInt(c.finalStack) || !isNonNegativeInt(c.totalBuyIn)) {
      violations.push({
        code: 'INVALID_CASHED_OUT_LEDGER',
        message: `Invalid cashed-out record for ${c.id}`,
      });
    }
    totalPlayerChips += c.finalStack;
    totalBuyIn += c.totalBuyIn;
  }

  // 3. Chip Conservation Invariant
  if (totalPlayerChips !== totalBuyIn) {
    violations.push({
      code: 'CHIP_CONSERVATION_VIOLATED',
      message: `Total chips (${totalPlayerChips}) !== total buy-ins (${totalBuyIn})`,
    });
  }

  // 4. Street / Pot / Active Player consistency
  const isBettingStreet =
    state.street === 'preflop' ||
    state.street === 'flop' ||
    state.street === 'turn' ||
    state.street === 'river';

  const potSum = state.pots.reduce((sum, pot) => sum + pot.amount, 0);

  if (state.street === 'idle' || state.street === 'ended') {
    if (state.activePlayerId !== null) {
      violations.push({
        code: 'ACTIVE_PLAYER_IN_INACTIVE_STREET',
        message: `activePlayerId must be null on street '${state.street}'`,
      });
    }
    if (state.pots.length > 0 || totalContributed !== 0 || state.currentBet !== 0) {
      violations.push({
        code: 'RESIDUAL_CHIPS_IN_INACTIVE_STREET',
        message: `Found residual pot/bets on '${state.street}' (pots=${potSum}, contrib=${totalContributed}, currentBet=${state.currentBet})`,
      });
    }
    for (const p of state.players) {
      if (p.bet !== 0) {
        violations.push({
          code: 'RESIDUAL_PLAYER_BET',
          message: `Player ${p.id} has bet=${p.bet} on '${state.street}'`,
        });
      }
    }
  } else {
    if (potSum !== totalContributed) {
      violations.push({
        code: 'POT_MISMATCH',
        message: `Pot slices sum (${potSum}) !== totalContributed (${totalContributed})`,
      });
    }
    for (const pot of state.pots) {
      if (!Number.isInteger(pot.amount) || pot.amount <= 0) {
        violations.push({
          code: 'INVALID_POT_AMOUNT',
          message: `Pot ${pot.id} has invalid amount ${pot.amount}`,
        });
      }
      if (pot.eligiblePlayerIds.length === 0) {
        violations.push({
          code: 'EMPTY_POT_ELIGIBLE',
          message: `Pot ${pot.id} has no eligible players`,
        });
      }
      for (const pid of pot.eligiblePlayerIds) {
        const pl = state.players.find((p) => p.id === pid);
        if (!pl || (pl.status !== 'active' && pl.status !== 'allin')) {
          violations.push({
            code: 'INELIGIBLE_PLAYER_IN_POT',
            message: `Pot ${pot.id} includes ineligible player ${pid} (status=${pl?.status ?? 'missing'})`,
          });
        }
      }
    }
  }

  if (isBettingStreet) {
    if (!state.activePlayerId) {
      violations.push({
        code: 'MISSING_ACTIVE_PLAYER',
        message: `Betting street '${state.street}' has no activePlayerId`,
      });
    } else {
      const actor = state.players.find((p) => p.id === state.activePlayerId);
      if (!actor || actor.status !== 'active') {
        violations.push({
          code: 'INVALID_ACTIVE_PLAYER',
          message: `activePlayerId '${state.activePlayerId}' is not an active player`,
        });
      }
    }
  } else if (state.street === 'showdown') {
    if (state.activePlayerId !== null) {
      violations.push({
        code: 'ACTIVE_PLAYER_IN_SHOWDOWN',
        message: `showdown street must have activePlayerId === null`,
      });
    }
  }

  return violations;
}

export function assertGameInvariants(state: GameState): void {
  const violations = validateGameInvariants(state);
  if (violations.length > 0) {
    const details = violations.map((v) => `[${v.code}] ${v.message}`).join('; ');
    throw new Error(`GameState invariant violation(s): ${details}`);
  }
}

/**
 * Computes final net profit/loss for all seated + cashed-out players and generates
 * a minimal list of peer-to-peer chip settlement transfers.
 */
export function computeSettlement(state: GameState): GameSettlement {
  const entries: SettlementEntry[] = [
    ...state.players.map((p) => ({
      playerId: p.id,
      name: p.name,
      finalStack: p.stack + p.totalContributed,
      totalBuyIn: p.totalBuyIn,
      net: p.stack + p.totalContributed - p.totalBuyIn,
      isCashedOut: false,
    })),
    ...state.cashedOutPlayers.map((c) => ({
      playerId: c.id,
      name: c.name,
      finalStack: c.finalStack,
      totalBuyIn: c.totalBuyIn,
      net: c.finalStack - c.totalBuyIn,
      isCashedOut: true,
    })),
  ].sort((a, b) => b.net - a.net);

  const totalBuyIn = entries.reduce((sum, e) => sum + e.totalBuyIn, 0);
  const totalChips = entries.reduce((sum, e) => sum + e.finalStack, 0);

  const debtors = entries
    .filter((e) => e.net < 0)
    .map((e) => ({ id: e.playerId, name: e.name, remaining: -e.net }))
    .sort((a, b) => b.remaining - a.remaining);

  const creditors = entries
    .filter((e) => e.net > 0)
    .map((e) => ({ id: e.playerId, name: e.name, remaining: e.net }))
    .sort((a, b) => b.remaining - a.remaining);

  const transfers: SettlementTransfer[] = [];
  let di = 0;
  let ci = 0;
  while (di < debtors.length && ci < creditors.length) {
    const d = debtors[di];
    const c = creditors[ci];
    const amount = Math.min(d.remaining, c.remaining);
    if (amount > 0) {
      transfers.push({
        fromId: d.id,
        fromName: d.name,
        toId: c.id,
        toName: c.name,
        amount,
      });
      d.remaining -= amount;
      c.remaining -= amount;
    }
    if (d.remaining === 0) di++;
    if (c.remaining === 0) ci++;
  }

  return {
    entries,
    transfers,
    totalBuyIn,
    totalChips,
    isBalanced: totalBuyIn === totalChips,
  };
}
