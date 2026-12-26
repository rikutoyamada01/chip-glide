export type Street = 'idle' | 'preflop' | 'flop' | 'turn' | 'river' | 'showdown';

export type ActionType = 'fold' | 'check' | 'call' | 'bet' | 'raise' | 'allin';

export type PlayerStatus = 'active' | 'folded' | 'allin' | 'sitting_out' | 'waiting_next_hand';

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

export interface PotSlice {
  id: string;
  label: string;
  amount: number;
  eligiblePlayerIds: string[];
}

export interface ActionLogEntry {
  id: string;
  handNumber: number;
  street: Street;
  playerId: string;
  playerName: string;
  action: ActionType | 'blind' | 'win' | 'rebuy' | 'join' | 'sit_out';
  amount: number;
  timestamp: number;
}

export interface HandSummary {
  handNumber: number;
  totalPot: number;
  winners: { playerId: string; playerName: string; amount: number }[];
  timestamp: number;
}

export interface TableSettings {
  initialStack: number;
  smallBlind: number;
  bigBlind: number;
  showAllStacks: boolean;
  displayInBB: boolean;
  compactMode: boolean;
  themeId: 'classic-green' | 'vegas-gold';
}

export interface GameState {
  roomCode: string;
  stateVersion: number;
  handNumber: number;
  street: Street;
  settings: TableSettings;
  players: Player[];
  dealerSeatIndex: number;
  activePlayerId: string | null;
  currentBet: number;
  minRaiseDelta: number;
  pots: PotSlice[];
  actionLog: ActionLogEntry[];
  handHistory: HandSummary[];
  /** Previous snapshots for Host Undo */
  undoStack: Omit<GameState, 'undoStack'>[];
  lastAllInEvent?: { playerId: string; playerName: string; amount: number; timestamp: number };
}

export interface ActionIntent {
  playerId: string;
  action: ActionType;
  /** Total target bet on this street for bet/raise; ignored for fold/check/call/allin */
  amount?: number;
}
