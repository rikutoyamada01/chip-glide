import { useEffect, useMemo, useRef, useState } from 'react';
import {
  getCallAmount,
  getMinRaiseTotal,
  getTotalPot,
} from '../core/pokerEngine';
import type { ActionType, GameState, Player } from '../core/types';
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

type GlideMode = 'none' | 'cancel' | 'base' | 'raise' | 'allin' | 'fold';

function getSeatPos(idx: number, total: number): { left: string; top: string; x3d: number; z3d: number } {
  if (total === 1) return { left: '50%', top: '13%', x3d: 0, z3d: -1.4 };
  if (total === 2) {
    return idx === 0
      ? { left: '22%', top: '18%', x3d: -1.25, z3d: -0.95 }
      : { left: '78%', top: '18%', x3d: 1.25, z3d: -0.95 };
  }
  if (total === 3) {
    const slots = [
      { left: '17%', top: '24%', x3d: -1.4, z3d: -0.35 },
      { left: '50%', top: '12%', x3d: 0, z3d: -1.45 },
      { left: '83%', top: '24%', x3d: 1.4, z3d: -0.35 },
    ];
    return slots[idx % 3];
  }
  const slots = [
    { left: '15%', top: '34%', x3d: -1.45, z3d: 0.45 },
    { left: '20%', top: '17%', x3d: -1.3, z3d: -0.95 },
    { left: '50%', top: '11%', x3d: 0, z3d: -1.45 },
    { left: '80%', top: '17%', x3d: 1.3, z3d: -0.95 },
    { left: '85%', top: '34%', x3d: 1.45, z3d: 0.45 },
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

  // Unified Slide-Glide & Preview State
  const [glideOpen, setGlideOpen] = useState(false);
  const [glideMode, setGlideMode] = useState<GlideMode>('none');
  const [glideRatio, setGlideRatio] = useState(0); // 0..1 on the vertical rail
  /** Amount added from player's stack for this action (includes callAmount + raiseExtra) */
  const [selectedAddAmount, setSelectedAddAmount] = useState(0);
  const [isDraggingGlide, setIsDraggingGlide] = useState(false);
  const [allInCharged, setAllInCharged] = useState(false);

  const [raiseTrayOpen, setRaiseTrayOpen] = useState(false);
  const [boardOpen, setBoardOpen] = useState(false);
  const [allInBanner, setAllInBanner] = useState<string | null>(null);
  const [selectedWinners, setSelectedWinners] = useState<Record<string, string[]>>({});
  const [showGestureHint, setShowGestureHint] = useState(true);

  const pointerStartRef = useRef<{ x: number; y: number; time: number } | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const allInChargeTimerRef = useRef<number | null>(null);
  const lastTapTimeRef = useRef(0);
  const lastLogIdRef = useRef<string | null>(null);
  const railRef = useRef<HTMLDivElement | null>(null);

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
  const minRaiseAdd = Math.min(localPlayer.stack, Math.max(callAmount + 1, minRaiseTotal - localPlayer.bet));
  const maxAdd = localPlayer.stack;
  const totalPot = getTotalPot(state);

  // Concrete preset amounts (how much gets added from player's stack)
  // Pot-sized raise in poker = call + (pot + call)
  const potRaiseAdd = Math.min(maxAdd, Math.max(minRaiseAdd, callAmount + totalPot + callAmount));
  const halfPotAdd = Math.min(maxAdd, Math.max(minRaiseAdd, callAmount + Math.floor((totalPot + callAmount) * 0.5)));
  const twoXAdd = Math.min(
    maxAdd,
    Math.max(minRaiseAdd, state.currentBet > 0 ? state.currentBet * 2 - localPlayer.bet : state.settings.bigBlind * 2)
  );

  const formatChips = (amount: number): string => {
    if (state.settings.displayInBB) {
      const bb = amount / Math.max(1, state.settings.bigBlind);
      return `${Number.isInteger(bb) ? bb : bb.toFixed(1)}BB`;
    }
    return amount.toLocaleString();
  };

  // Convert an added amount into 0..1 vertical rail position (0.08..0.92 range for raises)
  const amountToRatio = (addAmt: number): number => {
    if (addAmt <= callAmount) return 0;
    if (addAmt >= maxAdd) return 1;
    const span = Math.max(1, maxAdd - minRaiseAdd);
    const t = Math.max(0, Math.min(1, (addAmt - minRaiseAdd) / span));
    return 0.12 + t * 0.8;
  };

  // Convert 0..1 vertical rail position into a clean rounded chip amount
  const ratioToAmount = (r: number): number => {
    if (r < 0.08) return callAmount;
    if (r >= 0.93) return maxAdd;
    const t = (r - 0.08) / (0.93 - 0.08);
    const raw = minRaiseAdd + t * Math.max(0, maxAdd - minRaiseAdd);
    const step = state.settings.bigBlind >= 20 ? 10 : 5;
    const rounded = Math.round(raw / step) * step;
    return Math.min(maxAdd, Math.max(minRaiseAdd, rounded));
  };

  // Initialize Three.js 3D Table
  useEffect(() => {
    if (!canvasHostRef.current) return;
    const t3d = new PokerTable3D(canvasHostRef.current, {
      onChipImpact: (energy) => sound.playChipClick(Math.min(1.5, energy * 0.45)),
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

  // Sync player's real 3D chip stack cluster
  const remainingPreviewStack =
    glideOpen && (glideMode === 'raise' || glideMode === 'base' || glideMode === 'allin')
      ? Math.max(0, localPlayer.stack - selectedAddAmount)
      : localPlayer.stack;

  useEffect(() => {
    table3dRef.current?.syncMyChipStacks(remainingPreviewStack);
  }, [remainingPreviewStack]);

  useEffect(() => {
    table3dRef.current?.setTheme(state.settings.themeId);
  }, [state.settings.themeId]);

  // Animate opponent actions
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

  useEffect(() => {
    if (!state.lastAllInEvent) return;
    setAllInBanner(
      `${state.lastAllInEvent.playerName} ALL-IN  ${state.lastAllInEvent.amount.toLocaleString()}`
    );
    const timer = window.setTimeout(() => setAllInBanner(null), 1500);
    return () => window.clearTimeout(timer);
  }, [state.lastAllInEvent?.timestamp]);

  // Reset UI on turn/street change
  useEffect(() => {
    closeGlide();
    setRaiseTrayOpen(false);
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.activePlayerId, state.street, state.handNumber]);

  const clearAllInCharge = () => {
    if (allInChargeTimerRef.current !== null) {
      window.clearTimeout(allInChargeTimerRef.current);
      allInChargeTimerRef.current = null;
    }
    setAllInCharged(false);
  };

  const closeGlide = () => {
    clearAllInCharge();
    setGlideOpen(false);
    setGlideMode('none');
    setGlideRatio(0);
    setSelectedAddAmount(0);
    setIsDraggingGlide(false);
    table3dRef.current?.clearStaging();
    onHoverStaging(0);
  };

  const executeCheck = () => {
    if (!canCheck) return;
    sound.unlock();
    sound.playCheckKnock();
    table3dRef.current?.triggerCheckKnock();
    setShowGestureHint(false);
    closeGlide();
    onAction(localPlayer.id, 'check');
  };

  const executeCall = () => {
    if (!isMyTurn || callAmount <= 0) return;
    sound.unlock();
    const isAllIn = callAmount >= localPlayer.stack;
    table3dRef.current?.commitGlideToPot(callAmount, isAllIn);
    if (isAllIn) sound.playAllInImpact();
    else sound.playFeltGlide(false);
    setShowGestureHint(false);
    closeGlide();
    onAction(localPlayer.id, isAllIn ? 'allin' : 'call');
  };

  const executeFold = () => {
    if (!isMyTurn) return;
    sound.unlock();
    sound.playFoldSlide();
    closeGlide();
    onAction(localPlayer.id, 'fold');
  };

  const executeCommitAmount = (addAmt: number, forceAllIn = false) => {
    if (!isMyTurn) return;
    sound.unlock();
    setShowGestureHint(false);
    if (addAmt <= 0 && canCheck) {
      executeCheck();
      return;
    }
    const isAllIn = forceAllIn || addAmt >= localPlayer.stack;
    if (isAllIn) {
      table3dRef.current?.commitGlideToPot(localPlayer.stack, true);
      sound.playAllInImpact();
      closeGlide();
      onAction(localPlayer.id, 'allin');
      return;
    }
    if (addAmt === callAmount && callAmount > 0) {
      executeCall();
      return;
    }
    table3dRef.current?.commitGlideToPot(addAmt, false);
    sound.playFeltGlide(false);
    closeGlide();
    onAction(
      localPlayer.id,
      state.currentBet === 0 ? 'bet' : 'raise',
      localPlayer.bet + addAmt
    );
  };

  // Opens preview bar at a specific concrete preset amount (user confirms or fine-tunes)
  const openPresetPreview = (addAmt: number) => {
    if (!isMyTurn) return;
    sound.unlock();
    const clamped = Math.min(maxAdd, Math.max(minRaiseAdd, addAmt));
    const isAllIn = clamped >= maxAdd;
    const ratio = amountToRatio(clamped);
    setRaiseTrayOpen(false);
    setGlideOpen(true);
    setIsDraggingGlide(false);
    setGlideMode(isAllIn ? 'allin' : 'raise');
    setGlideRatio(ratio);
    setSelectedAddAmount(clamped);
    setAllInCharged(isAllIn);
    table3dRef.current?.setLiveGlidePreview(clamped, ratio);
    sound.playChipClick(0.9);
    onHoverStaging(clamped);
  };

  // Update unified vertical rail from drag delta or direct rail pointer Y
  const updateGlideFromDelta = (dx: number, dy: number) => {
    // Horizontal slide (> 65px) -> FOLD mode
    if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.15) {
      clearAllInCharge();
      if (glideMode !== 'fold') sound.playChipClick(0.5);
      setGlideMode('fold');
      setSelectedAddAmount(0);
      table3dRef.current?.clearStaging();
      return;
    }

    // Pulled below start -> CANCEL
    if (dy > 32) {
      clearAllInCharge();
      setGlideMode('cancel');
      setGlideRatio(0);
      setSelectedAddAmount(0);
      table3dRef.current?.clearStaging();
      return;
    }

    // Upward travel: 0..240px maps to 0..1 on the rail
    const ratio = Math.max(0, Math.min(1, -dy / 230));
    setGlideRatio(ratio);

    if (ratio < 0.08) {
      clearAllInCharge();
      setGlideMode('base');
      setSelectedAddAmount(callAmount);
      table3dRef.current?.setLiveGlidePreview(callAmount, 0.05);
      return;
    }

    if (ratio >= 0.93) {
      setGlideMode('allin');
      setSelectedAddAmount(maxAdd);
      table3dRef.current?.setLiveGlidePreview(maxAdd, 1);
      if (allInChargeTimerRef.current === null && !allInCharged) {
        sound.playChipClick(1.2, 10);
        allInChargeTimerRef.current = window.setTimeout(() => {
          setAllInCharged(true);
          sound.vibrate([20, 40, 35]);
        }, 320);
      }
      return;
    }

    clearAllInCharge();
    const amt = ratioToAmount(ratio);
    if (amt !== selectedAddAmount) {
      sound.playChipClick(0.6, Math.round(ratio * 12));
    }
    setGlideMode('raise');
    setSelectedAddAmount(amt);
    table3dRef.current?.setLiveGlidePreview(amt, ratio);
    onHoverStaging(amt);
  };

  // Direct pointer interaction on the player's own 3D chip pile area
  const handleChipPadPointerDown = (e: React.PointerEvent) => {
    if (!isMyTurn) return;
    sound.unlock();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointerStartRef.current = { x: e.clientX, y: e.clientY, time: Date.now() };
    setRaiseTrayOpen(false);

    // Long-press (200ms) opens the unified Glide bar immediately at base (CALL / CHECK)
    holdTimerRef.current = window.setTimeout(() => {
      setGlideOpen(true);
      setIsDraggingGlide(true);
      setGlideMode('base');
      setGlideRatio(0);
      setSelectedAddAmount(callAmount);
      sound.playChipClick(0.8);
    }, 200);
  };

  const handleChipPadPointerMove = (e: React.PointerEvent) => {
    if (!pointerStartRef.current || !isMyTurn) return;
    const dx = e.clientX - pointerStartRef.current.x;
    const dy = e.clientY - pointerStartRef.current.y;
    const dist = Math.hypot(dx, dy);

    if (!isDraggingGlide && dist > 14) {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      setGlideOpen(true);
      setIsDraggingGlide(true);
    }

    if (isDraggingGlide || dist > 14) {
      updateGlideFromDelta(dx, dy);
    }
  };

  const handleChipPadPointerUp = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    const start = pointerStartRef.current;
    pointerStartRef.current = null;
    if (!start || !isMyTurn) return;

    if (isDraggingGlide) {
      setIsDraggingGlide(false);
      if (glideMode === 'fold') {
        executeFold();
      } else if (glideMode === 'cancel') {
        closeGlide();
      } else if (glideMode === 'base') {
        if (callAmount > 0) executeCall();
        else executeCheck();
      } else if (glideMode === 'allin') {
        executeCommitAmount(maxAdd, true);
      } else if (glideMode === 'raise') {
        executeCommitAmount(selectedAddAmount, false);
      } else {
        closeGlide();
      }
      return;
    }

    // Crisp double-tap on the chip pile -> CHECK or CALL!
    const now = Date.now();
    if (now - lastTapTimeRef.current < 360) {
      lastTapTimeRef.current = 0;
      if (callAmount > 0) executeCall();
      else executeCheck();
    } else {
      lastTapTimeRef.current = now;
    }
  };

  // Allow direct dragging on the vertical rail itself when opened via preset preview
  const handleRailPointerMove = (e: React.PointerEvent) => {
    if (e.buttons !== 1 || !railRef.current || !isMyTurn) return;
    const rect = railRef.current.getBoundingClientRect();
    const ratio = Math.max(0, Math.min(1, 1 - (e.clientY - rect.top) / rect.height));
    setGlideRatio(ratio);
    if (ratio < 0.08) {
      setGlideMode('base');
      setSelectedAddAmount(callAmount);
      table3dRef.current?.setLiveGlidePreview(callAmount, 0.05);
    } else if (ratio >= 0.93) {
      setGlideMode('allin');
      setSelectedAddAmount(maxAdd);
      setAllInCharged(true);
      table3dRef.current?.setLiveGlidePreview(maxAdd, 1);
    } else {
      const amt = ratioToAmount(ratio);
      setGlideMode('raise');
      setSelectedAddAmount(amt);
      setAllInCharged(false);
      table3dRef.current?.setLiveGlidePreview(amt, ratio);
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

  // Derived breakdown for the raise/re-raise readout
  const raiseExtra = Math.max(0, selectedAddAmount - callAmount);
  const newTotalStreetBet = localPlayer.bet + selectedAddAmount;

  // Rail marker positions (percentages from bottom)
  const markers = [
    { label: `1/2 (${formatChips(halfPotAdd)})`, pct: amountToRatio(halfPotAdd) * 100 },
    { label: `POT (${formatChips(potRaiseAdd)})`, pct: amountToRatio(potRaiseAdd) * 100 },
  ];

  return (
    <div
      className={`table-shell ${glideMode === 'allin' ? 'allin-charging' : ''} ${
        state.settings.themeId === 'vegas-gold' ? 'theme-vegas' : ''
      }`}
    >
      {/* Fullscreen Three.js 3D Felt + Real 3D Chip Stacks */}
      <div className="canvas-layer" ref={canvasHostRef} data-testid="table-canvas" />

      {/* Minimal Top Strip (36px) */}
      <header className="top-strip">
        <button
          className="strip-btn"
          onClick={onOpenDrawer}
          data-testid="btn-open-drawer"
          aria-label="メニュー"
        >
          ≡
        </button>

        <div className="strip-center-label">
          <span className="strip-street">
            {state.street === 'idle' ? 'READY' : state.street.toUpperCase()}
          </span>
          <span className="strip-sep">/</span>
          <span className="strip-blinds tabular">
            SB {state.settings.smallBlind} · BB {state.settings.bigBlind}
          </span>
        </div>

        <div className="strip-right">
          <button className="strip-btn-text" onClick={onToggleBB} data-testid="btn-toggle-bb">
            {state.settings.displayInBB ? 'BB' : '実数'}
          </button>
          <button
            className="strip-btn-text dev-trigger"
            onClick={onToggleDev}
            data-testid="btn-toggle-dev"
          >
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

      {/* Solid All-In Ticker */}
      {allInBanner && (
        <div className="allin-ticker" data-testid="allin-banner">
          {allInBanner}
        </div>
      )}

      {/* Opponent Seat Plates + Clear In-Play Bet Tags (No ambiguous "B:"!) */}
      <div className="seats-layer">
        {opponents.map((opp, idx) => {
          const pos = getSeatPos(idx, opponents.length);
          const isTurn = state.activePlayerId === opp.id;
          const role = getRoleBadge(opp);
          return (
            <div
              key={opp.id}
              className="seat-anchor"
              style={{ left: pos.left, top: pos.top }}
            >
              <div
                className={`seat-plate ${isTurn ? 'is-turn' : ''} ${
                  opp.status === 'folded' ? 'is-folded' : ''
                } ${opp.status === 'allin' ? 'is-allin' : ''}`}
                data-testid={`seat-${opp.id}`}
              >
                <div className="plate-row-top">
                  <span className="plate-name">{opp.name}</span>
                  {role && <span className="dealer-badge">{role}</span>}
                  {opp.status === 'allin' && <span className="plate-state-allin">ALL-IN</span>}
                  {opp.status === 'folded' && <span className="plate-state-fold">FOLD</span>}
                  {opp.status === 'sitting_out' && <span className="plate-state-fold">離席</span>}
                </div>
                {state.settings.showAllStacks && (
                  <div className="plate-stack tabular">{formatChips(opp.stack)}</div>
                )}
              </div>
              {opp.bet > 0 && (
                <div className="seat-street-bet tabular">場 {formatChips(opp.bet)}</div>
              )}
            </div>
          );
        })}
      </div>

      {/* Prominent Center POT Display right below the 3D Pot Chips! */}
      <button
        className="center-pot-board"
        onClick={() => setBoardOpen((v) => !v)}
        data-testid="btn-pot-board"
      >
        <span className="center-pot-label">POT 総額</span>
        <strong className="center-pot-amount tabular">{formatChips(totalPot)}</strong>
        {state.pots.length > 1 && (
          <div className="center-sidepots tabular">
            {state.pots.map((p) => (
              <span key={p.id}>
                {p.label === 'Main Pot' ? 'Main' : p.label.replace('Side Pot ', 'S')}:{' '}
                {formatChips(p.amount)}
              </span>
            ))}
          </div>
        )}
      </button>

      {/* Player's Own Current Street Bet (clearly visible right below Bet Line) */}
      {localPlayer.bet > 0 && state.street !== 'idle' && (
        <div className="my-street-bet-tag tabular" data-testid="my-street-bet">
          あなたの場: {formatChips(localPlayer.bet)}
        </div>
      )}

      {/* Idle Deal CTA */}
      {state.street === 'idle' && (
        <div className="floating-deal-cta">
          <button
            className="btn-sharp-gold"
            onClick={onStartNextHand}
            data-testid="btn-deal-hand"
          >
            ハンド #{state.handNumber + 1} を開始（SB/BB 自動徴収）
          </button>
        </div>
      )}

      {/* Interactive Direct Chip-Pile Touch Pad (Double-tap: CALL/CHECK, Hold+Slide: Raise/All-in/Fold) */}
      {isMyTurn && (
        <div
          className="chip-glide-pad"
          onPointerDown={handleChipPadPointerDown}
          onPointerMove={handleChipPadPointerMove}
          onPointerUp={handleChipPadPointerUp}
          onPointerCancel={closeGlide}
          data-testid="chip-glide-pad"
        >
          {showGestureHint && !glideOpen && (
            <div className="glide-micro-hint">
              2回タップ: {callAmount > 0 ? `CALL ${formatChips(callAmount)}` : 'CHECK'} ／ 長押し上スライド: レイズ・ALL-IN ／ 横: FOLD
            </div>
          )}
        </div>
      )}

      {/* Unified Vertical Glide Slide Rail + Clear Amount Breakdown */}
      {isMyTurn && glideOpen && (
        <div className="glide-overlay" data-testid="glide-overlay">
          {/* Amount & Breakdown Readout */}
          <div className={`glide-readout ${glideMode}`}>
            {glideMode === 'fold' && (
              <>
                <span className="readout-title">FOLD（降りる）</span>
                <span className="readout-sub">離すとフォールド確定</span>
              </>
            )}
            {glideMode === 'cancel' && (
              <>
                <span className="readout-title">キャンセル</span>
                <span className="readout-sub">離すと操作を取り消します</span>
              </>
            )}
            {glideMode === 'base' && (
              <>
                <span className="readout-title">
                  {callAmount > 0 ? `CALL ${formatChips(callAmount)}` : 'CHECK'}
                </span>
                <span className="readout-sub">
                  上へスライドでレイズ ／ 横スライドでFOLD
                </span>
              </>
            )}
            {glideMode === 'raise' && (
              <>
                <div className="readout-main-row">
                  <span className="readout-label">
                    {callAmount > 0 ? '追加レイズ' : 'ベット額'}
                  </span>
                  <strong className="readout-big tabular">
                    {callAmount > 0
                      ? `+${formatChips(raiseExtra)}`
                      : formatChips(selectedAddAmount)}
                  </strong>
                </div>
                <div className="readout-breakdown tabular">
                  {callAmount > 0 ? (
                    <>
                      コール {formatChips(callAmount)} + 追加 {formatChips(raiseExtra)} ＝{' '}
                      <strong>今回計 {formatChips(selectedAddAmount)}</strong>
                      {localPlayer.bet > 0 && `（場計 ${formatChips(newTotalStreetBet)}）`}
                    </>
                  ) : (
                    <>
                      手元から出す額: <strong>{formatChips(selectedAddAmount)}</strong>
                    </>
                  )}
                </div>
              </>
            )}
            {glideMode === 'allin' && (
              <>
                <span className="readout-title allin-text">
                  ALL-IN {formatChips(maxAdd)}
                </span>
                <span className="readout-sub">
                  {allInCharged
                    ? 'チャージ完了！離すと全チップ雪崩滑走'
                    : 'ALL-IN チャージ中...'}
                </span>
              </>
            )}

            {/* Confirm / Cancel buttons shown when opened via preset (non-dragging preview) */}
            {!isDraggingGlide && (
              <div className="preview-confirm-row">
                <button
                  className="btn-sharp-gold"
                  onClick={() => executeCommitAmount(selectedAddAmount, glideMode === 'allin')}
                  data-testid="btn-confirm-preview"
                >
                  {glideMode === 'allin'
                    ? `ALL-IN ${formatChips(maxAdd)} 確定`
                    : `この額で確定（${formatChips(selectedAddAmount)}）`}
                </button>
                <button className="btn-secondary" onClick={closeGlide}>
                  戻す
                </button>
              </div>
            )}
          </div>

          {/* Vertical Slide Track with POT / 1/2 POT reference lines */}
          <div
            className="glide-track"
            ref={railRef}
            onPointerDown={handleRailPointerMove}
            onPointerMove={handleRailPointerMove}
          >
            <div className="track-top-label">ALL-IN</div>
            <div className="track-fill" style={{ height: `${Math.round(glideRatio * 100)}%` }} />
            {markers.map((m) => (
              <div
                key={m.label}
                className="track-marker"
                style={{ bottom: `${Math.min(88, Math.max(14, m.pct))}%` }}
              >
                <span className="marker-line" />
                <span className="marker-text tabular">{m.label}</span>
              </div>
            ))}
            <div className="track-thumb" style={{ bottom: `${Math.round(glideRatio * 100)}%` }} />
            <div className="track-bottom-label">
              {callAmount > 0 ? `CALL ${formatChips(callAmount)}` : 'CHECK'}
            </div>
          </div>
        </div>
      )}

      {/* Concrete Preset Strip (opens preview first, never fires blindly!) */}
      {isMyTurn && raiseTrayOpen && (
        <div className="raise-preset-strip" data-testid="raise-preset-strip">
          <button onClick={() => openPresetPreview(minRaiseAdd)} data-testid="preset-min">
            MIN ({formatChips(minRaiseAdd)})
          </button>
          <button onClick={() => openPresetPreview(halfPotAdd)} data-testid="preset-half">
            1/2 ({formatChips(halfPotAdd)})
          </button>
          <button onClick={() => openPresetPreview(potRaiseAdd)} data-testid="preset-pot">
            POT ({formatChips(potRaiseAdd)})
          </button>
          <button onClick={() => openPresetPreview(twoXAdd)} data-testid="preset-2x">
            2x ({formatChips(twoXAdd)})
          </button>
        </div>
      )}

      {/* Bottom Assist Bar (48px solid) */}
      <footer className={`bottom-assist-bar ${isMyTurn ? 'my-turn' : ''}`}>
        <div className="me-compact-stats">
          <div className="me-label-row">
            <span>{localPlayer.name}</span>
            {localPlayer.seatIndex === state.dealerSeatIndex && (
              <span className="dealer-badge">D</span>
            )}
          </div>
          <div className="me-stack-val tabular" data-testid="my-stack">
            {formatChips(remainingPreviewStack)}
          </div>
        </div>

        <div className="assist-actions">
          <button
            className="assist-btn assist-fold"
            disabled={!isMyTurn}
            onClick={executeFold}
            data-testid="btn-fold"
          >
            FOLD
          </button>

          {callAmount > 0 ? (
            <button
              className="assist-btn assist-call"
              disabled={!isMyTurn}
              onClick={executeCall}
              data-testid="btn-call"
            >
              CALL <span className="tabular">{formatChips(callAmount)}</span>
            </button>
          ) : (
            <button
              className="assist-btn assist-check"
              disabled={!canCheck}
              onClick={executeCheck}
              data-testid="btn-check"
            >
              CHECK
            </button>
          )}

          <button
            className={`assist-btn assist-raise ${raiseTrayOpen || glideOpen ? 'active' : ''}`}
            disabled={!isMyTurn || localPlayer.stack <= callAmount}
            onClick={() => setRaiseTrayOpen((v) => !v)}
            data-testid="btn-reraise-toggle"
          >
            {state.currentBet > 0 ? 'RAISE' : 'BET'}
          </button>

          <button
            className="assist-btn assist-allin"
            disabled={!isMyTurn || localPlayer.stack <= 0}
            onClick={() => openPresetPreview(maxAdd)}
            data-testid="btn-allin"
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
