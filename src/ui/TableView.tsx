import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getCallAmount,
  getMinRaiseTotal,
  getTotalPot,
} from '../core/pokerEngine';
import type { ActionType, GameState, Player } from '../core/types';
import { CHIP_DENOMS, decomposeToChipDenoms } from '../render/proceduralTextures';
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
}

const RACK_DENOMS = [
  { idx: 1, value: 5, label: '5', bg: '#C9332B', fg: '#FFF' },
  { idx: 2, value: 25, label: '25', bg: '#1E7E4E', fg: '#FFF' },
  { idx: 3, value: 100, label: '100', bg: '#1F2328', fg: '#E5B94C' },
  { idx: 4, value: 500, label: '500', bg: '#6E359B', fg: '#FFF' },
];

// Symmetrical elliptical seat coordinates based on opponent count
function getSeatPos(idx: number, total: number): { left: string; top: string; x3d: number; z3d: number } {
  if (total === 1) {
    return { left: '50%', top: '16%', x3d: 0, z3d: -1.4 };
  }
  if (total === 2) {
    return idx === 0
      ? { left: '22%', top: '26%', x3d: -1.25, z3d: -0.95 }
      : { left: '78%', top: '26%', x3d: 1.25, z3d: -0.95 };
  }
  if (total === 3) {
    const slots = [
      { left: '17%', top: '36%', x3d: -1.4, z3d: -0.35 },
      { left: '50%', top: '15%', x3d: 0, z3d: -1.45 },
      { left: '83%', top: '36%', x3d: 1.4, z3d: -0.35 },
    ];
    return slots[idx % 3];
  }
  const slots = [
    { left: '16%', top: '58%', x3d: -1.45, z3d: 0.45 },
    { left: '20%', top: '24%', x3d: -1.3, z3d: -0.95 },
    { left: '50%', top: '14%', x3d: 0, z3d: -1.45 },
    { left: '80%', top: '24%', x3d: 1.3, z3d: -0.95 },
    { left: '84%', top: '58%', x3d: 1.45, z3d: 0.45 },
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
}: TableViewProps) {
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const table3dRef = useRef<PokerTable3D | null>(null);

  const [stagedAmount, setStagedAmount] = useState(0);
  const [stagedChipCount, setStagedChipCount] = useState(0);
  const [boardOpen, setBoardOpen] = useState(false);
  const [allInCharging, setAllInCharging] = useState(false);
  const [allInBanner, setAllInBanner] = useState<string | null>(null);
  const [selectedWinners, setSelectedWinners] = useState<Record<string, string[]>>({});
  const [checkHintVisible, setCheckHintVisible] = useState(true);

  const lastFeltTapRef = useRef(0);
  const dragStartYRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const allInTimerRef = useRef<number | null>(null);
  const lastLogIdRef = useRef<string | null>(null);

  const localPlayer = useMemo(
    () => state.players.find((p) => p.id === localPlayerId) ?? state.players[0],
    [state.players, localPlayerId]
  );

  // Order opponents clockwise relative to local player so seat positions match physical table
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

  const formatChips = (amount: number): string => {
    if (state.settings.displayInBB) {
      const bb = amount / Math.max(1, state.settings.bigBlind);
      return `${Number.isInteger(bb) ? bb : bb.toFixed(1)} BB`;
    }
    return amount.toLocaleString();
  };

  // Initialize Three.js 3D Table + C/WASM Physics
  useEffect(() => {
    if (!canvasHostRef.current) return;
    const t3d = new PokerTable3D(canvasHostRef.current, {
      onChipImpact: (energy) => sound.playChipClick(Math.min(1.5, energy * 0.45)),
    });
    table3dRef.current = t3d;
    void t3d.init().then(() => {
      t3d.setTheme(state.settings.themeId);
      t3d.resetTableChips(getTotalPot(state));
    });
    return () => {
      t3d.dispose();
      table3dRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Theme sync
  useEffect(() => {
    table3dRef.current?.setTheme(state.settings.themeId);
  }, [state.settings.themeId]);

  // Animate opponent actions & hand resets in 3D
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

  // All-in dramatic banner sync across all devices
  useEffect(() => {
    if (!state.lastAllInEvent) return;
    setAllInBanner(`${state.lastAllInEvent.playerName} ALL-IN! (${state.lastAllInEvent.amount.toLocaleString()})`);
    const timer = window.setTimeout(() => setAllInBanner(null), 1600);
    return () => window.clearTimeout(timer);
  }, [state.lastAllInEvent?.timestamp]);

  // Reset staging when turn or street changes
  useEffect(() => {
    setStagedAmount(0);
    setStagedChipCount(0);
    table3dRef.current?.clearStaging();
    if (state.street === 'idle') {
      table3dRef.current?.resetTableChips(0);
    }
    if (state.street === 'showdown') {
      const defaults: Record<string, string[]> = {};
      for (const pot of state.pots) {
        defaults[pot.id] = pot.eligiblePlayerIds.length > 0 ? [pot.eligiblePlayerIds[0]] : [];
      }
      setSelectedWinners(defaults);
    }
  }, [state.activePlayerId, state.street, state.handNumber]);

  const addChipToStaging = (denomIdx: number, value: number) => {
    if (!isMyTurn) return;
    sound.unlock();
    const maxAdd = localPlayer.stack;
    const nextAmt = Math.min(maxAdd, stagedAmount + value);
    if (nextAmt === stagedAmount) return;
    setStagedAmount(nextAmt);
    setStagedChipCount((c) => {
      const nextCount = c + 1;
      table3dRef.current?.dropStagingChip(denomIdx, c);
      sound.playChipClick(0.95, nextCount);
      return nextCount;
    });
    onHoverStaging(nextAmt);
  };

  const applyPresetToStaging = (targetAdded: number) => {
    if (!isMyTurn) return;
    sound.unlock();
    const clamped = Math.min(localPlayer.stack, Math.max(1, Math.floor(targetAdded)));
    table3dRef.current?.clearStaging();
    const denoms = decomposeToChipDenoms(clamped, 14);
    denoms.forEach((d, idx) => {
      window.setTimeout(() => {
        table3dRef.current?.dropStagingChip(d, idx);
        sound.playChipClick(0.85, idx);
      }, idx * 24);
    });
    setStagedAmount(clamped);
    setStagedChipCount(denoms.length);
    onHoverStaging(clamped);
  };

  const clearStaging = () => {
    setStagedAmount(0);
    setStagedChipCount(0);
    table3dRef.current?.clearStaging();
    onHoverStaging(0);
  };

  const commitStagedGlide = () => {
    if (!isMyTurn || stagedAmount <= 0) return;
    const isAllIn = stagedAmount >= localPlayer.stack;
    table3dRef.current?.commitGlideToPot(isAllIn);
    if (isAllIn) {
      sound.playAllInImpact();
      onAction(localPlayer.id, 'allin');
    } else if (stagedAmount === callAmount && callAmount > 0) {
      sound.playFeltGlide(false);
      onAction(localPlayer.id, 'call');
    } else {
      sound.playFeltGlide(false);
      const totalStreetBet = localPlayer.bet + stagedAmount;
      onAction(localPlayer.id, state.currentBet === 0 ? 'bet' : 'raise', totalStreetBet);
    }
    setStagedAmount(0);
    setStagedChipCount(0);
  };

  const commitMagnetCall = () => {
    if (!isMyTurn || callAmount <= 0) return;
    sound.unlock();
    const denoms = decomposeToChipDenoms(callAmount, 10);
    denoms.forEach((d, idx) => table3dRef.current?.dropStagingChip(d, idx));
    const isAllIn = callAmount >= localPlayer.stack;
    window.setTimeout(() => {
      table3dRef.current?.commitGlideToPot(isAllIn);
      if (isAllIn) sound.playAllInImpact();
      else sound.playFeltGlide(false);
      onAction(localPlayer.id, isAllIn ? 'allin' : 'call');
    }, 35);
  };

  const triggerAllInPush = () => {
    if (!isMyTurn || localPlayer.stack <= 0) return;
    sound.unlock();
    const denoms = decomposeToChipDenoms(localPlayer.stack, 22);
    table3dRef.current?.clearStaging();
    denoms.forEach((d, idx) => table3dRef.current?.dropStagingChip(d, idx));
    window.setTimeout(() => {
      table3dRef.current?.commitGlideToPot(true);
      sound.playAllInImpact();
      onAction(localPlayer.id, 'allin');
    }, 45);
  };

  const handleFeltTap = () => {
    if (!canCheck || stagedAmount > 0) return;
    const now = Date.now();
    if (now - lastFeltTapRef.current < 360) {
      sound.playCheckKnock();
      table3dRef.current?.triggerCheckKnock();
      setCheckHintVisible(false);
      onAction(localPlayer.id, 'check');
      lastFeltTapRef.current = 0;
    } else {
      lastFeltTapRef.current = now;
    }
  };

  // Drag-up over Bet Line gesture on Staging Zone
  const handleStagingPointerDown = (e: React.PointerEvent) => {
    dragStartYRef.current = e.clientY;
  };

  const handleStagingPointerUp = (e: React.PointerEvent) => {
    if (dragStartYRef.current === null) return;
    const dy = e.clientY - dragStartYRef.current;
    dragStartYRef.current = null;
    if (stagedAmount > 0 && dy < -32) {
      commitStagedGlide();
    } else if (stagedAmount > 0 && dy > 45) {
      clearStaging();
    } else if (stagedAmount === 0) {
      handleFeltTap();
    }
  };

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
      table3dRef.current?.sweepPotToSeat(0, 1.8);
    } else {
      const oppIdx = opponents.findIndex((o) => o.id === winId);
      const pos = getSeatPos(Math.max(0, oppIdx), opponents.length);
      table3dRef.current?.sweepPotToSeat(pos.x3d, pos.z3d);
    }
    onResolveShowdown(selectedWinners);
  };

  const getRoleBadge = (p: Player): string | null => {
    if (p.seatIndex === state.dealerSeatIndex) return 'D';
    return null;
  };

  return (
    <div
      className={`table-shell ${allInCharging ? 'allin-charging' : ''} ${
        state.settings.themeId === 'vegas-gold' ? 'theme-vegas' : ''
      }`}
    >
      {/* Fullscreen Three.js 3D Felt + InstancedMesh Chips */}
      <div className="canvas-layer" ref={canvasHostRef} />

      {/* Top Bar HUD (7%) */}
      <header className="top-hud">
        <button
          className="hud-btn"
          onClick={onOpenDrawer}
          data-testid="btn-open-drawer"
          aria-label="メニュー"
        >
          ≡
        </button>

        <button
          className="pot-pill"
          onClick={() => setBoardOpen((v) => !v)}
          data-testid="btn-pot-board"
        >
          <span className="pot-label">
            {state.street === 'idle' ? 'READY' : state.street.toUpperCase()} · POT
          </span>
          <strong className="pot-value tabular">{formatChips(totalPot)}</strong>
          {state.pots.length > 1 && (
            <span className="side-pot-tag">+{state.pots.length - 1} Side</span>
          )}
        </button>

        <div className="hud-right">
          <button className="hud-btn-sm" onClick={onToggleBB} data-testid="btn-toggle-bb">
            {state.settings.displayInBB ? 'BB' : '実数'}
          </button>
          <span
            className={`conn-dot ${wakeLockActive ? 'wakelock' : ''}`}
            title={wakeLockActive ? 'Connected + Wake Lock ON' : 'Connected'}
          />
        </div>
      </header>

      {/* Dramatic All-In Banner */}
      {allInBanner && (
        <div className="allin-banner" data-testid="allin-banner">
          {allInBanner}
        </div>
      )}

      {/* Zone 1: Table Horizon (Opponents arranged elliptically in real seat order) */}
      <section className="zone-horizon">
        {opponents.map((opp, idx) => {
          const pos = getSeatPos(idx, opponents.length);
          const isTurn = state.activePlayerId === opp.id;
          const role = getRoleBadge(opp);
          return (
            <div
              key={opp.id}
              className={`seat-card ${isTurn ? 'is-turn' : ''} ${
                opp.status === 'folded' ? 'is-folded' : ''
              } ${opp.status === 'allin' ? 'is-allin' : ''}`}
              style={{ left: pos.left, top: pos.top }}
              data-testid={`seat-${opp.id}`}
            >
              <div className="seat-head">
                <span className="seat-name">{opp.name}</span>
                {role && <span className="dealer-chip">{role}</span>}
              </div>
              {state.settings.showAllStacks && (
                <div className="seat-stack tabular">{formatChips(opp.stack)}</div>
              )}
              {opp.bet > 0 && (
                <div className="seat-bet tabular">BET {formatChips(opp.bet)}</div>
              )}
              {opp.status === 'allin' && <div className="seat-tag-allin">ALL-IN</div>}
              {opp.status === 'folded' && <div className="seat-tag-fold">FOLD</div>}
              {opp.status === 'sitting_out' && <div className="seat-tag-fold">離席</div>}
              {opp.hoveringChips && opp.hoveringChips > 0 ? (
                <div className="seat-hover-cue">チップ操作中...</div>
              ) : null}
            </div>
          );
        })}
      </section>

      {/* Bet Line Visual Guide */}
      <div className="bet-line-label">
        <span>▲ BET LINE — ラインを越えて奥へ滑らせる ▲</span>
      </div>

      {/* Zone 2: Staging & Glide Area */}
      <section
        className="zone-staging"
        onPointerDown={handleStagingPointerDown}
        onPointerUp={handleStagingPointerUp}
        data-testid="zone-staging"
      >
        {state.street === 'idle' && (
          <div className="center-cta">
            <button
              className="btn-primary btn-large"
              onClick={onStartNextHand}
              data-testid="btn-deal-hand"
            >
              ハンド #{state.handNumber + 1} を開始（SB/BB自動徴収）
            </button>
          </div>
        )}

        {isMyTurn && stagedAmount > 0 && (
          <div className="staging-pill-wrap">
            <button
              className="staging-commit-pill"
              onClick={commitStagedGlide}
              data-testid="btn-glide-commit"
            >
              <span className="glide-arrow">▲ GLIDE 確定</span>
              <strong className="tabular">
                {stagedAmount >= localPlayer.stack
                  ? `ALL-IN ${formatChips(stagedAmount)}`
                  : formatChips(localPlayer.bet + stagedAmount)}
              </strong>
            </button>
            <button
              className="btn-clear-staging"
              onClick={clearStaging}
              data-testid="btn-clear-staging"
            >
              戻す ({stagedChipCount}枚)
            </button>
          </div>
        )}

        {isMyTurn && stagedAmount === 0 && callAmount > 0 && (
          <button
            className="magnet-call-btn"
            onClick={commitMagnetCall}
            data-testid="btn-magnet-call"
          >
            <span>▲ スワイプ / タップで即コール</span>
            <strong className="tabular">CALL {formatChips(callAmount)}</strong>
          </button>
        )}

        {canCheck && stagedAmount === 0 && (
          <div className="check-area">
            <button
              className="check-tap-btn"
              onClick={() => {
                sound.playCheckKnock();
                table3dRef.current?.triggerCheckKnock();
                onAction(localPlayer.id, 'check');
              }}
              data-testid="btn-check"
            >
              CHECK（トントン）
            </button>
            {checkHintVisible && (
              <span className="check-hint">フェルトを2回タップでもチェック</span>
            )}
          </div>
        )}

        {/* Subtle Smart Presets on the right edge */}
        {isMyTurn && (
          <div className="preset-rail">
            <button
              onClick={() =>
                applyPresetToStaging(Math.max(1, minRaiseTotal - localPlayer.bet))
              }
              data-testid="preset-min"
            >
              Min
            </button>
            <button
              onClick={() => applyPresetToStaging(Math.max(state.settings.bigBlind, Math.floor(totalPot * 0.5)))}
              data-testid="preset-half"
            >
              1/2
            </button>
            <button
              onClick={() => applyPresetToStaging(Math.max(state.settings.bigBlind, totalPot))}
              data-testid="preset-pot"
            >
              Pot
            </button>
            <button
              onClick={() =>
                applyPresetToStaging(Math.max(state.settings.bigBlind * 2, state.currentBet * 2 - localPlayer.bet))
              }
              data-testid="preset-2x"
            >
              2x
            </button>
          </div>
        )}
      </section>

      {/* Zone 3: My Chip Rack & Action Edges */}
      <footer className={`zone-rack ${isMyTurn ? 'my-turn' : ''}`}>
        <div className="my-status-bar">
          <div className="my-name-group">
            <strong>{localPlayer.name}</strong>
            {localPlayer.seatIndex === state.dealerSeatIndex && (
              <span className="dealer-chip">D</span>
            )}
            {isMyTurn && <span className="turn-pill">YOUR TURN</span>}
          </div>
          <div className="my-stack-display tabular" data-testid="my-stack">
            {formatChips(localPlayer.stack)}
            {localPlayer.bet > 0 && (
              <span className="my-bet-sub"> (場: {formatChips(localPlayer.bet)})</span>
            )}
          </div>
        </div>

        <div className="rack-controls">
          <button
            className="btn-fold"
            disabled={!isMyTurn}
            onClick={() => {
              sound.playFoldSlide();
              onAction(localPlayer.id, 'fold');
            }}
            data-testid="btn-fold"
          >
            FOLD
          </button>

          <div className="chip-rack-buttons">
            {RACK_DENOMS.map((chip) => {
              const disabled = !isMyTurn || localPlayer.stack < chip.value;
              return (
                <button
                  key={chip.value}
                  className="clay-chip-btn"
                  style={{
                    backgroundColor: chip.bg,
                    color: chip.fg,
                    borderColor: CHIP_DENOMS[chip.idx].stripeHex,
                  }}
                  disabled={disabled}
                  data-testid={`chip-btn-${chip.value}`}
                  onPointerDown={() => {
                    if (disabled) return;
                    addChipToStaging(chip.idx, chip.value);
                    holdTimerRef.current = window.setInterval(() => {
                      addChipToStaging(chip.idx, chip.value);
                    }, 150);
                  }}
                  onPointerUp={() => {
                    if (holdTimerRef.current !== null) {
                      window.clearInterval(holdTimerRef.current);
                      holdTimerRef.current = null;
                    }
                  }}
                  onPointerLeave={() => {
                    if (holdTimerRef.current !== null) {
                      window.clearInterval(holdTimerRef.current);
                      holdTimerRef.current = null;
                    }
                  }}
                >
                  <span className="chip-inner-ring">{chip.label}</span>
                </button>
              );
            })}
          </div>

          <button
            className="btn-allin"
            disabled={!isMyTurn || localPlayer.stack <= 0}
            data-testid="btn-allin"
            onPointerDown={() => {
              if (!isMyTurn || localPlayer.stack <= 0) return;
              setAllInCharging(true);
              allInTimerRef.current = window.setTimeout(() => {
                setAllInCharging(false);
                triggerAllInPush();
              }, 380);
            }}
            onPointerUp={() => {
              if (allInTimerRef.current !== null) {
                window.clearTimeout(allInTimerRef.current);
                allInTimerRef.current = null;
              }
              setAllInCharging(false);
            }}
            onClick={() => {
              // Accessibility fallback for quick single click in desktop/testing
              if (!allInCharging && isMyTurn && localPlayer.stack > 0) {
                triggerAllInPush();
              }
            }}
          >
            ALL-IN
          </button>
        </div>
      </footer>

      {/* Showdown Winner Selection Overlay (Supports Side Pots + Chop) */}
      {state.street === 'showdown' && (
        <div className="showdown-overlay" data-testid="showdown-overlay">
          <div className="showdown-card">
            <h3>ショーダウン — 勝者を選択</h3>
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
              className="btn-primary btn-large"
              onClick={confirmShowdown}
              data-testid="btn-confirm-showdown"
            >
              ポットを勝者へ配分する
            </button>
          </div>
        </div>
      )}

      {/* Instant All-Stacks & Pot Breakdown Sheet */}
      {boardOpen && (
        <div className="sheet-backdrop" onClick={() => setBoardOpen(false)}>
          <div className="board-sheet" onClick={(e) => e.stopPropagation()} data-testid="board-sheet">
            <div className="sheet-head">
              <h3>全員スタック＆ポット内訳</h3>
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
                  <th>プレイヤー</th>
                  <th>スタック</th>
                  <th>収支</th>
                  <th>状態</th>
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
