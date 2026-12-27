import type { ActionLogEntry, GameState, Player } from './types';

export interface PlayerHudStats {
  player: Player;
  handsPlayed: number;
  handsWon: number;
  vpipPct: number | null;
  pfrPct: number | null;
  aggPct: number | null;
  foldPct: number | null;
  allInCount: number;
  totalActions: number;
  netProfit: number;
  playStyle: string;
  recentActions: ActionLogEntry[];
}

export interface TableHudStats {
  totalHands: number;
  totalChipsInPlay: number;
  avgPot: number;
  biggestPot: number;
  currentHandActions: ActionLogEntry[];
  playerStats: Record<string, PlayerHudStats>;
}

const VOLUNTARY_ACTIONS = new Set(['call', 'bet', 'raise', 'allin']);
const GAME_ACTIONS = new Set(['fold', 'check', 'call', 'bet', 'raise', 'allin', 'blind']);

export function formatActionJa(action: ActionLogEntry['action']): string {
  switch (action) {
    case 'fold':
      return 'フォールド';
    case 'check':
      return 'チェック';
    case 'call':
      return 'コール';
    case 'bet':
      return 'ベット';
    case 'raise':
      return 'レイズ';
    case 'allin':
      return 'ALL-IN';
    case 'blind':
      return 'ブラインド';
    case 'win':
      return '勝利';
    case 'rebuy':
      return 'リバイ';
    case 'join':
      return '着席';
    case 'sit_out':
      return '離席';
    case 'return':
      return '復帰';
    case 'remove':
      return '退席';
    case 'blinds_change':
      return 'ブラインド変更';
    case 'abort':
      return 'ハンド中止';
    case 'end_game':
      return '試合終了';
  }
}

export function formatStatusJa(status: Player['status']): string {
  switch (status) {
    case 'active':
      return '参加中';
    case 'folded':
      return 'FOLD';
    case 'allin':
      return 'ALL-IN';
    case 'sitting_out':
      return '離席中';
    case 'waiting_next_hand':
      return '次ハンド参加';
  }
}

export function computePlayerStats(state: GameState, player: Player): PlayerHudStats {
  const entries = state.actionLog.filter((e) => e.playerId === player.id);

  const handsParticipated = new Set<number>();
  const vpipHands = new Set<number>();
  const pfrHands = new Set<number>();
  const foldedHands = new Set<number>();

  let aggressiveCount = 0;
  let callCount = 0;
  let allInCount = 0;
  let totalActions = 0;

  for (const e of entries) {
    if (e.handNumber > 0 && GAME_ACTIONS.has(e.action)) {
      handsParticipated.add(e.handNumber);
    }
    if (e.action === 'fold') {
      totalActions++;
      if (e.handNumber > 0) foldedHands.add(e.handNumber);
    } else if (e.action === 'check') {
      totalActions++;
    } else if (e.action === 'call') {
      totalActions++;
      callCount++;
      if (e.street === 'preflop' && e.handNumber > 0) vpipHands.add(e.handNumber);
    } else if (e.action === 'bet' || e.action === 'raise' || e.action === 'allin') {
      totalActions++;
      aggressiveCount++;
      if (e.action === 'allin') allInCount++;
      if (e.street === 'preflop' && e.handNumber > 0) {
        vpipHands.add(e.handNumber);
        pfrHands.add(e.handNumber);
      }
    }
  }

  // Also count current active hand if player is seated in play
  if (
    state.handNumber > 0 &&
    state.street !== 'idle' &&
    state.street !== 'ended' &&
    player.status !== 'sitting_out' &&
    player.status !== 'waiting_next_hand'
  ) {
    handsParticipated.add(state.handNumber);
  }

  const handsPlayed = handsParticipated.size;
  const handsWon = state.handHistory.filter((h) =>
    h.winners.some((w) => w.playerId === player.id)
  ).length;

  const vpipPct = handsPlayed > 0 ? Math.round((vpipHands.size / handsPlayed) * 100) : null;
  const pfrPct = handsPlayed > 0 ? Math.round((pfrHands.size / handsPlayed) * 100) : null;
  const foldPct = handsPlayed > 0 ? Math.round((foldedHands.size / handsPlayed) * 100) : null;
  const aggDenom = aggressiveCount + callCount;
  const aggPct = aggDenom > 0 ? Math.round((aggressiveCount / aggDenom) * 100) : null;

  let playStyle = 'データ収集中';
  if (handsPlayed >= 2 && vpipPct !== null && pfrPct !== null) {
    if (vpipPct <= 24 && pfrPct >= 14) playStyle = 'TAG（堅実・攻撃的）';
    else if (vpipPct <= 24) playStyle = 'ROCK（超慎重派）';
    else if (vpipPct >= 40 && pfrPct >= 22) playStyle = 'LAG（積極・攻撃的）';
    else if (vpipPct >= 40 && (aggPct ?? 0) < 35) playStyle = 'CALLING STATION';
    else if ((aggPct ?? 0) >= 60) playStyle = 'アグレッシブ';
    else playStyle = 'バランス型';
  }

  const recentActions = entries
    .filter(
      (e) =>
        VOLUNTARY_ACTIONS.has(e.action) ||
        e.action === 'fold' ||
        e.action === 'check' ||
        e.action === 'win'
    )
    .slice(-10)
    .reverse();

  return {
    player,
    handsPlayed,
    handsWon,
    vpipPct,
    pfrPct,
    aggPct,
    foldPct,
    allInCount,
    totalActions,
    netProfit: player.stack + player.totalContributed - player.totalBuyIn,
    playStyle,
    recentActions,
  };
}

export function computeTableStats(state: GameState): TableHudStats {
  const playerStats: Record<string, PlayerHudStats> = {};
  for (const p of state.players) {
    playerStats[p.id] = computePlayerStats(state, p);
  }

  // Exact chip conservation: stack + totalContributed (never double-count bet + pots!)
  const totalChipsInPlay = state.players.reduce(
    (sum, p) => sum + p.stack + p.totalContributed,
    0
  );

  const hist = state.handHistory;
  const avgPot =
    hist.length > 0
      ? Math.round(hist.reduce((sum, h) => sum + h.totalPot, 0) / hist.length)
      : 0;
  const biggestPot = hist.reduce((max, h) => Math.max(max, h.totalPot), 0);

  const currentHandActions = state.actionLog
    .filter((e) => e.handNumber === state.handNumber && e.action !== 'join')
    .slice(-16)
    .reverse();

  return {
    totalHands: state.handNumber,
    totalChipsInPlay,
    avgPot,
    biggestPot,
    currentHandActions,
    playerStats,
  };
}
