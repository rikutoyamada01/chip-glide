import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getCallAmount,
  getMinRaiseTotal,
  getTotalPot,
} from '../core/pokerEngine';
import type { ActionType, GameState, Player } from '../core/types';
import { decomposeToChipDenoms } from '../render/proceduralTextures';
import { PokerTable3D } from '../render/PokerTable3D';
import type { SoundEngine } from '../audio/soundEngine';

interface TableViewProps {
  state: GameState;
  localPlayerId: string;
  sound: SoundEngine;
  wakeLockActive: boolean;
  onAction: (playerId: string, action: ActionType, amount?: number) => void;
  onHoverStaging: (amount: number) => void;
  onResolveShowdown: (winnersByPotId: Record<string, string[]>) => void;
  onStartNextHand: () => void;
  onToggleBB: () => void;
  onOpenDrawer: () => void;
  onToggleDev: () => void;
}

// Symmetrical elliptical seat coordinates (compact & high-density along table top arc)
function getSeatPos(idx: number, total: number): { left: string; top: string; x3d: number; z3d: number } {
  if (total === 1) {
    return { left: '50%', top: '12%', x3d: 0, z3d: -1.4 };
  }
  if (total === 2) {
    return idx === 0
      ? { left: '22%', top: '18%', x3d: -1.25, z3d: -0.95 }
      : { left: '78%', top: '18%', x3d: 1.25, z3d: -0.95 };
  }
  if (total === 3) {
    const slots = [
      { left: '17%', top: '24%', x3d: -1.4, z3d: -0.35 },
      { left: '50%', top: '11%', x3d: 0, z3d: -1.45 },
      { left: '83%', top: '24%', x3d: 1.4, z3d: -0.35 },
    ];
    return slots[idx % 3];
  }
  const slots = [
    { left: '15%', top: '36%', x3d: -1.45, z3d: 0.45 },
    { left: '20%', top: '17%', x3d: -1.3, z3d: -0.95 },
    { left: '50%', top: '10%', x3d: 0, z3d: -1.45 },
    { left: '80%', top: '17%', x3d: 1.3, z3d: -0.95 },
    { left: '85%', top: '36%', x3d: 1.45, z3d: 0.45 },
  ];
  return slots[idx % slots.length];
}

export function TableView({
  state,
  localPlayerId,
  sound,
  wakeLockActive,
  onAction,
  onHoverStaging,
  onResolveShowdown,
  onStartNextHand,
  onToggleBB,
  onOpenDrawer,
  onToggleDev,
}: TableViewProps) {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const table3dRef = useRef<PokerTable3D | null>(null);

  const [stagedAmount, setStagedAmount] = useState(0);
  const [stagedChipCount, setStagedChipCount] = useState(0);
  const [raiseTrayOpen, setRaiseTrayOpen] = useState(false);
  const [boardOpen, setBoardOpen] = useState(false);
  const [allInCharging, setAllInCharging] = useState(false);
  const [allInBanner, setAllInBanner] = useState<string | null>(null);
  const [selectedWinners, setSelectedWinners] = useState<Record<string, string[]>>({});

  const allInTimerRef = useRef<number | null>(null);
  const lastLogIdRef = useRef<string | null>(null);

  // Refs for fresh state inside Three.js canvas pointer callbacks
  const latestRef = useRef({
    isMyTurn: false,
    canCheck: false,
    callAmount: 0,
    stagedAmount: 0,
    localStack: 0,
    localBet: 0,
    currentBet: 0,
    localId: localPlayerId,
  });

  const localPlayer = useMemo(
    () => state.players.find((p) => p.id === localPlayerId) ?? state.players[0],
    [state.players, localPlayerId]
  );

  const opponents = useMemo(() => {
    const ordered = [...state.players].sort((a, b) => a.seatIndex - b.seatIndex);
    const myIdx = ordered.findIndex((p) => p.id === localPlayer.id);
    if (myIdx < 0) return ordered.slice(1);
    return [...ordered.slice(myIdx + 1), ...ordered.slice(0, myIdx)];
  }, [state.players, localPlayer.id]);

  const isMyTurn =
    state.activePlayerId === localPlayer.id &&
    state.street !== 'idle' &&
    state.street !== 'showdown';

  const callAmount = getCallAmount(state, localPlayer.id);
  const canCheck = isMyTurn && callAmount === 0;
  const minRaiseTotal = getMinRaiseTotal(state, localPlayer.id);
  const totalPot = getTotalPot(state);
  const availableRackStack = Math.max(0, localPlayer.stack - stagedAmount);

  latestRef.current = {
    isMyTurn,
    canCheck,
    callAmount,
    stagedAmount,
    localStack: localPlayer.stack,
    localBet: localPlayer.bet,
    currentBet: state.currentBet,
    localId: localPlayer.id,
  };

  const formatChips = (amount: number): string => {
    if (state.settings.displayInBB) {
      const bb = amount / Math.max(1, state.settings.bigBlind);
      return `${Number.isInteger(bb) ? bb : bb.toFixed(1)}BB`;
    }
    return amount.toLocaleString();
  };

  const addChipFrom3DRack = (denomIdx: number, value: number) => {
    const cur = latestRef.current;
    if (!cur.isMyTurn) return;
    sound.unlock();
    const nextAmt = Math.min(cur.localStack, cur.stagedAmount + value);
    if (nextAmt === cur.stagedAmount) return;

    setStagedAmount(nextAmt);
    setStagedChipCount((c) => {
      const nextCount = c + 1;
      table3dRef.current?.dropStagingChip(denomIdx, c);
      sound.playChipClick(0.95, nextCount);
      return nextCount;
    });
    onHoverStaging(nextAmt);
  };

  const clearStaging = () => {
    setStagedAmount(0);
    setStagedChipCount(0);
    setRaiseTrayOpen(false);
    table3dRef.current?.clearStaging();
    onHoverStaging(0);
  };

  const commitStagedGlide = () => {
    const cur = latestRef.current;
    if (!cur.isMyTurn || cur.stagedAmount <= 0) return;
    const isAllIn = cur.stagedAmount >= cur.localStack;
    table3dRef.current?.commitGlideToPot(isAllIn);
    if (isAllIn) {
      sound.playAllInImpact();
      onAction(cur.localId, 'allin');
    } else if (cur.stagedAmount === cur.callAmount && cur.callAmount > 0) {
      sound.playFeltGlide(false);
      onAction(cur.localId, 'call');
    } else {
      sound.playFeltGlide(false);
      onAction(
        cur.localId,
        cur.currentBet === 0 ? 'bet' : 'raise',
        cur.localBet + cur.stagedAmount
      );
    }
    setStagedAmount(0);
    setStagedChipCount(0);
    setRaiseTrayOpen(false);
  };

  const commitQuickCall = () => {
    const cur = latestRef.current;
    if (!cur.isMyTurn || cur.callAmount <= 0) return;
    sound.unlock();
    table3dRef.current?.clearStaging();
    const denoms = decomposeToChipDenoms(cur.callAmount, 10);
    denoms.forEach((d, idx) => table3dRef.current?.dropStagingChip(d, idx));
    const isAllIn = cur.callAmount >= cur.localStack;
    window.setTimeout(() => {
      table3dRef.current?.commitGlideToPot(isAllIn);
      if (isAllIn) sound.playAllInImpact();
      else sound.playFeltGlide(false);
      onAction(cur.localId, isAllIn ? 'allin' : 'call');
    }, 35);
    setStagedAmount(0);
    setStagedChipCount(0);
    setRaiseTrayOpen(false);
  };

  const commitCheck = () => {
    const cur = latestRef.current;
    if (!cur.canCheck) return;
    sound.unlock();
    sound.playCheckKnock();
    table3dRef.current?.triggerCheckKnock();
    onAction(cur.localId, 'check');
  };

  /**
   * 1-tap RE-RAISE / BET preset: commits immediately and automatically glides
   * the corresponding 3D chips from the player's stacks into the central pot.
   */
  const commitQuickRaise = (targetAdded: number) => {
    if (!isMyTurn) return;
    sound.unlock();
    const clamped = Math.min(localPlayer.stack, Math.max(1, Math.floor(targetAdded)));
    const isAllIn = clamped >= localPlayer.stack;
    table3dRef.current?.clearStaging();
    const denoms = decomposeToChipDenoms(clamped, isAllIn ? 18 : 12);
    denoms.forEach((d, idx) => table3dRef.current?.dropStagingChip(d, idx));

    window.setTimeout(() => {
      table3dRef.current?.commitGlideToPot(isAllIn);
      if (isAllIn) {
        sound.playAllInImpact();
        onAction(localPlayer.id, 'allin');
      } else {
        sound.playFeltGlide(false);
        onAction(
          localPlayer.id,
          state.currentBet === 0 ? 'bet' : 'raise',
          localPlayer.bet + clamped
        );
      }
    }, 35);

    setStagedAmount(0);
    setStagedChipCount(0);
    setRaiseTrayOpen(false);
    onHoverStaging(0);
  };

  const triggerAllInPush = () => {
    if (!isMyTurn || localPlayer.stack <= 0) return;
    sound.unlock();
    setStagedAmount(0);
    setStagedChipCount(0);
    setRaiseTrayOpen(false);
    table3dRef.current?.commitGlideToPot(true);
    sound.playAllInImpact();
    onAction(localPlayer.id, 'allin');
  };

  // Initialize Three.js 3D Table + Direct 3D Chip Stack Raycasting
  useEffect(() => {
    if (!canvasHostRef.current) return;
    const t3d = new PokerTable3D(canvasHostRef.current, {
      onChipImpact: (energy) => sound.playChipClick(Math.min(1.5, energy * 0.45)),
      onRackChipTap: (denomIdx, value) => addChipFrom3DRack(denomIdx, value),
      onSwipeGlide: () => {
        if (latestRef.current.stagedAmount > 0) {
          commitStagedGlide();
        } else if (latestRef.current.callAmount > 0) {
          commitQuickCall();
        }
      },
      onSwipeClear: () => {
        if (latestRef.current.stagedAmount > 0) clearStaging();
      },
      onDoubleTapCheck: () => {
        if (latestRef.current.stagedAmount === 0 && latestRef.current.canCheck) {
          commitCheck();
        }
      },
    });
    table3dRef.current = t3d;
    void t3d.init().then(() => {
      t3d.setTheme(state.settings.themeId);
      t3d.resetTableChips(getTotalPot(state), localPlayer.stack);
    });
    return () => {
      t3d.dispose();
      table3dRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Keep player's real 3D clay chip stacks synced with remaining stack!
  useEffect(() => {
    table3dRef.current?.syncMyChipStacks(availableRackStack);
  }, [availableRackStack]);

  // Theme sync
  useEffect(() => {
    table3dRef.current?.setTheme(state.settings.themeId);
  }, [state.settings.themeId]);

  // Animate opponent actions in 3D
  useEffect(() => {
    const latest = state.actionLog[state.actionLog.length - 1];
    if (!latest || latest.id === lastLogIdRef.current) return;
    lastLogIdRef.current = latest.id;

    if (latest.playerId !== localPlayer.id && latest.amount > 0) {
      const oppIdx = opponents.findIndex((o) => o.id === latest.playerId);
      const pos = getSeatPos(Math.max(0, oppIdx), opponents.length);
      if (latest.action === 'allin') {
        table3dRef.current?.tossOpponentChipsToPot(latest.amount, pos.x3d, pos.z3d, true);
        sound.playAllInImpact();
      } else if (latest.action !== 'win' && latest.action !== 'rebuy' && latest.action !== 'join') {
        table3dRef.current?.tossOpponentChipsToPot(latest.amount, pos.x3d, pos.z3d, false);
        sound.playFeltGlide(false);
      }
    }
  }, [state.actionLog, localPlayer.id, opponents, sound]);

  // All-in dramatic banner
  useEffect(() => {
    if (!state.lastAllInEvent) return;
    setAllInBanner(
      `${state.lastAllInEvent.playerName} ALL-IN  ${state.lastAllInEvent.amount.toLocaleString()}`
    );
    const timer = window.setTimeout(() => setAllInBanner(null), 1500);
    return () => window.clearTimeout(timer);
  }, [state.lastAllInEvent?.timestamp]);

  // Reset staging on turn/street change
  useEffect(() => {
    setStagedAmount(0);
    setStagedChipCount(0);
    setRaiseTrayOpen(false);
    table3dRef.current?.clearStaging();
    if (state.street === 'idle') {
      table3dRef.current?.resetTableChips(0, localPlayer.stack);
    }
    if (state.street === 'showdown') {
      const defaults: Record<string, string[]> = {};
      for (const pot of state.pots) {
        defaults[pot.id] = pot.eligiblePlayerIds.length > 0 ? [pot.eligiblePlayerIds[0]] : [];
      }
      setSelectedWinners(defaults);
    }
  }, [state.activePlayerId, state.street, state.handNumber, localPlayer.stack]);

  const toggleWinnerSelection = (potId: string, playerId: string) => {
    setSelectedWinners((prev) => {
      const current = prev[potId] ?? [];
      const exists = current.includes(playerId);
      const next = exists ? current.filter((id) => id !== playerId) : [...current, playerId];
      return { ...prev, [potId]: next.length > 0 ? next : [playerId] };
    });
  };

  const confirmShowdown = () => {
    sound.playPotWin();
    const firstPot = state.pots[0];
    const winId = firstPot ? selectedWinners[firstPot.id]?.[0] : undefined;
    if (winId === localPlayer.id) {
      table3dRef.current?.sweepPotToSeat(0, 1.95);
    } else {
      const oppIdx = opponents.findIndex((o) => o.id === winId);
      const pos = getSeatPos(Math.max(0, oppIdx), opponents.length);
      table3dRef.current?.sweepPotToSeat(pos.x3d, pos.z3d);
    }
    onResolveShowdown(selectedWinners);
  };

  const getRoleBadge = (p: Player): string | null =>
    p.seatIndex === state.dealerSeatIndex ? 'D' : null;

  return (
    <div
      className={`table-shell ${allInCharging ? 'allin-charging' : ''} ${
        state.settings.themeId === 'vegas-gold' ? 'theme-vegas' : ''
      }`}
    >
      {/* Fullscreen Interactive Three.js 3D Felt + Real 3D Chip Stacks */}
      <div className="canvas-layer" ref={canvasHostRef} data-testid="table-canvas" />

      {/* Ultra-Slim Sharp Top Strip (36px) */}
      <header className="top-strip">
        <button
          className="strip-btn"
          onClick={onOpenDrawer}
          data-testid="btn-open-drawer"
          aria-label="メニュー"
        >
          ≡
        </button>

        <button
          className="strip-pot-btn"
          onClick={() => setBoardOpen((v) => !v)}
          data-testid="btn-pot-board"
        >
          <span className="strip-street">
            {state.street === 'idle' ? 'READY' : state.street.toUpperCase()}
          </span>
          <span className="strip-sep">|</span>
          <span className="strip-pot-label">POT</span>
          <strong className="strip-pot-val tabular">{formatChips(totalPot)}</strong>
          {state.pots.length > 1 && (
            <span className="strip-side-tag">+{state.pots.length - 1} SIDE</span>
          )}
        </button>

        <div className="strip-right">
          <button className="strip-btn-text" onClick={onToggleBB} data-testid="btn-toggle-bb">
            {state.settings.displayInBB ? 'BB' : '実数'}
          </button>
          <button className="strip-btn-text dev-trigger" onClick={onToggleDev} data-testid="btn-toggle-dev">
            DEV
          </button>
          <span
            className={`wakelock-tag ${wakeLockActive ? 'on' : ''}`}
            title={wakeLockActive ? 'Screen Wake Lock ON' : 'Connected'}
          >
            {wakeLockActive ? 'WL' : 'ON'}
          </span>
        </div>
      </header>

      {/* Sharp All-In Ticker */}
      {allInBanner && (
        <div className="allin-ticker" data-testid="allin-banner">
          {allInBanner}
        </div>
      )}

      {/* High-Density Tactical Seat Plates (pointer-events: none so 3D felt stays interactive) */}
      <div className="seats-layer">
        {opponents.map((opp, idx) => {
          const pos = getSeatPos(idx, opponents.length);
          const isTurn = state.activePlayerId === opp.id;
          const role = getRoleBadge(opp);
          return (
            <div
              key={opp.id}
              className={`seat-plate ${isTurn ? 'is-turn' : ''} ${
                opp.status === 'folded' ? 'is-folded' : ''
              } ${opp.status === 'allin' ? 'is-allin' : ''}`}
              style={{ left: pos.left, top: pos.top }}
              data-testid={`seat-${opp.id}`}
            >
              <div className="plate-row-top">
                <span className="plate-name">{opp.name}</span>
                {role && <span className="dealer-badge">{role}</span>}
                {opp.status === 'allin' && <span className="plate-state-allin">ALL-IN</span>}
                {opp.status === 'folded' && <span className="plate-state-fold">FOLD</span>}
                {opp.status === 'sitting_out' && <span className="plate-state-fold">離席</span>}
              </div>
              <div className="plate-row-stats">
                {state.settings.showAllStacks && (
                  <strong className="plate-stack tabular">{formatChips(opp.stack)}</strong>
                )}
                {opp.bet > 0 && (
                  <span className="plate-bet tabular">B:{formatChips(opp.bet)}</span>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {/* Idle Deal CTA */}
      {state.street === 'idle' && (
        <div className="floating-deal-cta">
          <button
            className="btn-sharp-gold"
            onClick={onStartNextHand}
            data-testid="btn-deal-hand"
          >
            ハンド #{state.handNumber + 1} 開始（SB/BB 自動徴収）
          </button>
        </div>
      )}

      {/* Compact Floating Commit Bar (appears ONLY when chips are staged on the felt) */}
      {isMyTurn && stagedAmount > 0 && (
        <div className="staging-commit-bar">
          <button
            className="commit-glide-btn"
            onClick={commitStagedGlide}
            data-testid="btn-glide-commit"
          >
            <span>▲ GLIDE 確定</span>
            <strong className="tabular">
              {stagedAmount >= localPlayer.stack
                ? `ALL-IN ${formatChips(stagedAmount)}`
                : formatChips(localPlayer.bet + stagedAmount)}
            </strong>
          </button>
          <button
            className="commit-clear-btn"
            onClick={clearStaging}
            data-testid="btn-clear-staging"
            title="ステージングを戻す"
          >
            × ({stagedChipCount})
          </button>
        </div>
      )}

      {/* Subtle Denomination Footnote Markers under the 4 Real 3D Chip Stacks (non-button, zero clutter) */}
      <div className="rack-denom-labels" aria-hidden="true">
        <span>5</span>
        <span>25</span>
        <span>100</span>
        <span>500</span>
      </div>

      {/* Expandable 1-Row Instant Re-Raise Strip (1-tap commits immediately + auto 3D Glide) */}
      {isMyTurn && raiseTrayOpen && (
        <div className="raise-preset-strip" data-testid="raise-preset-strip">
          <button
            onClick={() => commitQuickRaise(Math.max(1, minRaiseTotal - localPlayer.bet))}
            data-testid="preset-min"
          >
            MIN ({formatChips(minRaiseTotal)})
          </button>
          <button
            onClick={() =>
              commitQuickRaise(Math.max(state.settings.bigBlind, Math.floor(totalPot * 0.5)))
            }
            data-testid="preset-half"
          >
            1/2 POT
          </button>
          <button
            onClick={() => commitQuickRaise(Math.max(state.settings.bigBlind, totalPot))}
            data-testid="preset-pot"
          >
            POT
          </button>
          <button
            onClick={() =>
              commitQuickRaise(
                Math.max(state.settings.bigBlind * 2, state.currentBet * 2 - localPlayer.bet)
              )
            }
            data-testid="preset-2x"
          >
            2x
          </button>
        </div>
      )}

      {/* Ultra-Slim Sharp Bottom Assist Bar (48px: My Stats + FOLD / CALL / RE-RAISE / ALL-IN) */}
      <footer className={`bottom-assist-bar ${isMyTurn ? 'my-turn' : ''}`}>
        <div className="me-compact-stats">
          <div className="me-label-row">
            <span>{localPlayer.name}</span>
            {localPlayer.seatIndex === state.dealerSeatIndex && (
              <span className="dealer-badge">D</span>
            )}
          </div>
          <div className="me-stack-val tabular" data-testid="my-stack">
            {formatChips(availableRackStack)}
            {localPlayer.bet > 0 && (
              <span className="me-bet-inline"> B:{formatChips(localPlayer.bet)}</span>
            )}
          </div>
        </div>

        <div className="assist-actions">
          <button
            className="assist-btn assist-fold"
            disabled={!isMyTurn}
            onClick={() => {
              sound.playFoldSlide();
              onAction(localPlayer.id, 'fold');
            }}
            data-testid="btn-fold"
          >
            FOLD
          </button>

          {callAmount > 0 ? (
            <button
              className="assist-btn assist-call"
              disabled={!isMyTurn}
              onClick={commitQuickCall}
              data-testid="btn-call"
            >
              CALL <span className="tabular">{formatChips(callAmount)}</span>
            </button>
          ) : (
            <button
              className="assist-btn assist-check"
              disabled={!canCheck}
              onClick={commitCheck}
              data-testid="btn-check"
            >
              CHECK
            </button>
          )}

          <button
            className={`assist-btn assist-raise ${raiseTrayOpen ? 'active' : ''}`}
            disabled={!isMyTurn || localPlayer.stack <= callAmount}
            onClick={() => setRaiseTrayOpen((v) => !v)}
            data-testid="btn-reraise-toggle"
          >
            {state.currentBet > 0 ? 'RE-RAISE' : 'BET'}
          </button>

          <button
            className="assist-btn assist-allin"
            disabled={!isMyTurn || localPlayer.stack <= 0}
            data-testid="btn-allin"
            onPointerDown={() => {
              if (!isMyTurn || localPlayer.stack <= 0) return;
              setAllInCharging(true);
              allInTimerRef.current = window.setTimeout(() => {
                setAllInCharging(false);
                triggerAllInPush();
              }, 360);
            }}
            onPointerUp={() => {
              if (allInTimerRef.current !== null) {
                window.clearTimeout(allInTimerRef.current);
                allInTimerRef.current = null;
              }
              setAllInCharging(false);
            }}
            onClick={() => {
              if (!allInCharging && isMyTurn && localPlayer.stack > 0) {
                triggerAllInPush();
              }
            }}
          >
            ALL-IN
          </button>
        </div>
      </footer>

      {/* Showdown Winner Selection Overlay */}
      {state.street === 'showdown' && (
        <div className="showdown-overlay" data-testid="showdown-overlay">
          <div className="showdown-card">
            <h3>SHOWDOWN — 勝者を選択</h3>
            <p className="muted">複数タップでチョップ（端数はボタン左隣から自動配分）</p>
            {state.pots.map((pot) => (
              <div key={pot.id} className="pot-winner-group">
                <div className="pot-winner-head">
                  <strong>{pot.label}</strong>
                  <span className="tabular">{formatChips(pot.amount)}</span>
                </div>
                <div className="winner-chips-row">
                  {pot.eligiblePlayerIds.map((pid) => {
                    const pl = state.players.find((p) => p.id === pid);
                    if (!pl) return null;
                    const active = (selectedWinners[pot.id] ?? []).includes(pid);
                    return (
                      <button
                        key={pid}
                        className={`winner-select-btn ${active ? 'selected' : ''}`}
                        onClick={() => toggleWinnerSelection(pot.id, pid)}
                        data-testid={`winner-${pot.id}-${pid}`}
                      >
                        {pl.name}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
            <button
              className="btn-sharp-gold"
              onClick={confirmShowdown}
              data-testid="btn-confirm-showdown"
            >
              ポットを勝者へ配分
            </button>
          </div>
        </div>
      )}

      {/* Instant All-Stacks & Pot Breakdown Sheet */}
      {boardOpen && (
        <div className="sheet-backdrop" onClick={() => setBoardOpen(false)}>
          <div className="board-sheet" onClick={(e) => e.stopPropagation()} data-testid="board-sheet">
            <div className="sheet-head">
              <h3>TABLE STATS ＆ ポット内訳</h3>
              <button className="btn-icon" onClick={() => setBoardOpen(false)}>
                ✕
              </button>
            </div>
            {state.pots.length > 0 && (
              <div className="pot-breakdown">
                {state.pots.map((pot) => (
                  <div key={pot.id} className="pot-slice-row">
                    <span>{pot.label}</span>
                    <strong className="tabular">{formatChips(pot.amount)}</strong>
                  </div>
                ))}
              </div>
            )}
            <table className="stacks-table">
              <thead>
                <tr>
                  <th>PLAYER</th>
                  <th>STACK</th>
                  <th>NET</th>
                  <th>STATUS</th>
                </tr>
              </thead>
              <tbody>
                {state.players.map((p) => {
                  const net = p.stack - p.totalBuyIn;
                  return (
                    <tr key={p.id}>
                      <td>
                        {p.name} {p.seatIndex === state.dealerSeatIndex ? '(D)' : ''}
                      </td>
                      <td className="tabular">{formatChips(p.stack)}</td>
                      <td className={`tabular ${net >= 0 ? 'pos' : 'neg'}`}>
                        {net >= 0 ? `+${net}` : net}
                      </td>
                      <td>{p.status}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
