export type Street = 'idle' | 'preflop' | 'flop' | 'turn' | 'river' | 'showdown' | 'ended';

export type ActionType = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'allin';

export type PlayerStatus = 'active' | 'folded' | 'allin' | 'sitting_out' | 'waiting_next_hand';

export interface BlindLevel {
  smallBlind: number;
  bigBlind: number;
}

export interface Player {
  id: string;
  seatIndex: number;
  name: string;
  stack: number;
  /** Current street bet */
  bet: number;
  /** Total chips contributed in the current hand */
  totalContributed: number;
  status: PlayerStatus;
  hasActedThisStreet: boolean;
  isConnected: boolean;
  isHost?: boolean;
  totalBuyIn: number;
  /** Unreliable hover/staging amount (visual cue only) */
  hoveringChips?: number;
}

export interface CashedOutPlayer {
  id: string;
  name: string;
  finalStack: number;
  totalBuyIn: number;
}

export interface PotSlice {
  id: string;
  label: string;
  amount: number;
  eligiblePlayerIds: string[];
}

export type ActionLogKind =
  | ActionType
  | 'blind'
  | 'win'
  | 'rebuy'
  | 'join'
  | 'sit_out'
  | 'return'
  | 'remove'
  | 'blinds_change'
  | 'abort'
  | 'end_game';

export interface ActionLogEntry {
  id: string;
  handNumber: number;
  street: Street;
  playerId: string;
  playerName: string;
  action: ActionLogKind;
  amount: number;
  timestamp: number;
  detail?: string;
}

export interface HandSummary {
  handNumber: number;
  totalPot: number;
  winners: { playerId: string; playerName: string; amount: number }[];
  timestamp: number;
}

export type ChipSkinId =
  | 'classic-clay'
  | 'tournament-ceramic'
  | 'obsidian-brass'
  | 'kyoto-urushi';

export type TableSkinId =
  | 'classic-emerald'
  | 'tournament-navy'
  | 'vegas-crimson'
  | 'midnight-obsidian';

export interface TableSettings {
  initialStack: number;
  smallBlind: number;
  bigBlind: number;
  showAllStacks: boolean;
  displayInBB: boolean;
  compactMode: boolean;
  themeId: 'classic-green' | 'vegas-gold';
  chipSkinId?: ChipSkinId;
  tableSkinId?: TableSkinId;
}

export interface AllInEvent {
  playerId: string;
  playerName: string;
  amount: number;
  timestamp: number;
}

export interface ActionIntent {
  playerId: string;
  action: ActionType;
  /** Total target bet on this street for bet/raise; ignored for fold/check/call/allin */
  amount?: number;
}

export type GameCommand =
  | { type: 'START_HAND' }
  | { type: 'PLAYER_ACTION'; intent: ActionIntent }
  | { type: 'RESOLVE_SHOWDOWN'; winnersByPotId: Record<string, string[]> }
  | { type: 'ABORT_HAND' }
  | { type: 'END_GAME' }
  | { type: 'REOPEN_GAME' }
  | {
      type: 'UPDATE_BLINDS';
      smallBlind: number;
      bigBlind: number;
      applyImmediately?: boolean;
    }
  | { type: 'CANCEL_PENDING_BLINDS' }
  | { type: 'ADD_PLAYER'; id: string; name: string; stack?: number; isConnected?: boolean }
  | { type: 'SET_PLAYER_CONNECTED'; playerId: string; isConnected: boolean }
  | { type: 'REMOVE_PLAYER'; playerId: string }
  | { type: 'TOGGLE_SIT_OUT'; playerId: string }
  | { type: 'REBUY_PLAYER'; playerId: string; amount: number }
  | { type: 'UPDATE_SETTINGS'; patch: Partial<TableSettings> }
  | { type: 'UNDO'; steps?: number }
  | { type: 'UNDO_TO_PLAYER_TURN'; playerId: string };

export type GameSnapshot = Omit<GameState, 'undoStack'>;

export interface GameState {
  roomCode: string;
  stateVersion: number;
  /** Monotonic sequence counter for deterministic log IDs */
  eventSeq: number;
  handNumber: number;
  street: Street;
  settings: TableSettings;
  /** Queued blind level applied automatically at the start of the next hand */
  pendingBlinds: BlindLevel | null;
  players: Player[];
  /** Departed players preserved for exact chip conservation and final settlement */
  cashedOutPlayers: CashedOutPlayer[];
  dealerSeatIndex: number;
  activePlayerId: string | null;
  currentBet: number;
  minRaiseDelta: number;
  /** Players who already acted on this street and cannot re-raise a short all-in */
  raiseLockedPlayerIds: string[];
  pots: PotSlice[];
  actionLog: ActionLogEntry[];
  handHistory: HandSummary[];
  /** Previous snapshots for deterministic Host Undo */
  undoStack: GameSnapshot[];
  lastAllInEvent?: AllInEvent;
  lastTransitionType?: GameCommand['type'];
}

export type EngineErrorCode =
  | 'INVALID_STREET'
  | 'NOT_ACTIVE_PLAYER'
  | 'PLAYER_NOT_FOUND'
  | 'PLAYER_NOT_ACTIVE'
  | 'CANNOT_CHECK'
  | 'RAISE_LOCKED'
  | 'RAISE_TOO_SMALL'
  | 'INVALID_AMOUNT'
  | 'INSUFFICIENT_PLAYERS'
  | 'INVALID_BLINDS'
  | 'DUPLICATE_PLAYER'
  | 'NOTHING_TO_UNDO'
  | 'PLAYER_BUSTED'
  | 'PLAYER_IN_HAND'
  | 'INVALID_WINNERS';

export interface EngineError {
  code: EngineErrorCode;
  message: string;
}

export interface ReducerContext {
  now?: number;
}

export type TransitionResult =
  | { ok: true; state: GameState; command: GameCommand }
  | { ok: false; state: GameState; error: EngineError };

export interface ValidActionInfo {
  canFold: boolean;
  canCheck: boolean;
  canCall: boolean;
  callAmount: number;
  canBetOrRaise: boolean;
  minBetOrRaiseTotal: number;
  maxBetOrRaiseTotal: number;
  canAllIn: boolean;
  allInAmount: number;
  isRaiseLocked: boolean;
}

export type SessionMode = 'demo' | 'host' | 'guest';

export interface ActingControlState {
  actingPlayerId: string | null;
  isProxyTurn: boolean;
  actingPlayer: Player | null;
}
