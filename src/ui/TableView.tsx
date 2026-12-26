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

type GestureMode = 'none' | 'cancel' | 'base' | 'raise' | 'allin' | 'fold';

function getSeatPos(idx: number, total: number): { left: string; top: string; x3d: number; z3d: number } {
  if (total === 1) return { left: '50%', top: '13%', x3d: 0, z3d: -1.4 };
  if (total === 2) {
    return idx === 0
      ? { left: '22%', top: '18%', x3d: -1.25, z3d: -0.95 }
      : { left: '78%', top: '18%', x3d: 1.25, z3d: -0.95 };
  }
  if (total === 3) {
    const slots = [
      { left: '17%', top: '23%', x3d: -1.4, z3d: -0.35 },
      { left: '50%', top: '12%', x3d: 0, z3d: -1.45 },
      { left: '83%', top: '23%', x3d: 1.4, z3d: -0.35 },
    ];
    return slots[idx % 3];
  }
  const slots = [
    { left: '15%', top: '33%', x3d: -1.45, z3d: 0.45 },
    { left: '20%', top: '17%', x3d: -1.3, z3d: -0.95 },
    { left: '50%', top: '11%', x3d: 0, z3d: -1.45 },
    { left: '80%', top: '17%', x3d: 1.3, z3d: -0.95 },
    { left: '85%', top: '33%', x3d: 1.45, z3d: 0.45 },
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

  // Online-poker-style Raise Panel + Direct Chip Gesture State
  const [raisePanelOpen, setRaisePanelOpen] = useState(false);
  const [gestureActive, setGestureActive] = useState(false);
  const [gestureMode, setGestureMode] = useState<GestureMode>('none');
  const [selectedAddAmount, setSelectedAddAmount] = useState(0);
  const [snappedLabel, setSnappedLabel] = useState<string | null>(null);
  const [allInChargePct, setAllInChargePct] = useState(0); // 0..100 for dramatic 0.6s "tame"

  const [boardOpen, setBoardOpen] = useState(false);
  const [allInBanner, setAllInBanner] = useState<string | null>(null);
  const [selectedWinners, setSelectedWinners] = useState<Record<string, string[]>>({});
  const [showGestureHint, setShowGestureHint] = useState(true);

  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const chargeRafRef = useRef<number | null>(null);
  const chargeStartRef = useRef<number | null>(null);
  const lastTapTimeRef = useRef(0);
  const lastSnapRef = useRef<string | null>(null);
  const lastLogIdRef = useRef<string | null>(null);
  const sliderTrackRef = useRef<HTMLDivElement | null>(null);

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
  const minRaiseAdd = Math.min(
    localPlayer.stack,
    Math.max(callAmount + 1, minRaiseTotal - localPlayer.bet)
  );
  const maxAdd = localPlayer.stack;
  const totalPot = getTotalPot(state);
  const betStep = Math.max(1, state.settings.bigBlind);

  // Exact preset amounts (amount added from player's stack)
  const potRaiseAdd = Math.min(maxAdd, Math.max(minRaiseAdd, callAmount + totalPot + callAmount));
  const halfPotAdd = Math.min(
    maxAdd,
    Math.max(minRaiseAdd, callAmount + Math.floor((totalPot + callAmount) * 0.5))
  );

  const formatChips = (amount: number): string => {
    if (state.settings.displayInBB) {
      const bb = amount / Math.max(1, state.settings.bigBlind);
      return `${Number.isInteger(bb) ? bb : bb.toFixed(1)}BB`;
    }
    return amount.toLocaleString();
  };

  /**
   * Non-linear online-poker slider curve (pow 0.45) with exact inverse:
   * Gives generous thumb precision around 1/2 POT and POT even with deep stacks,
   * while keeping marker positions 100% exact to the chip amount.
   */
  const SLIDER_CURVE = 0.45;

  const amountToPos = (amt: number): number => {
    if (maxAdd <= minRaiseAdd) return 1;
    const t = Math.max(0, Math.min(1, (amt - minRaiseAdd) / (maxAdd - minRaiseAdd)));
    return Math.pow(t, SLIDER_CURVE);
  };

  const snapTargets = useMemo(() => {
    const list: { label: string; amount: number; pos: number }[] = [];
    if (halfPotAdd > minRaiseAdd && halfPotAdd < maxAdd) {
      list.push({ label: '1/2 POT', amount: halfPotAdd, pos: amountToPos(halfPotAdd) });
    }
    if (potRaiseAdd > minRaiseAdd && potRaiseAdd < maxAdd && potRaiseAdd !== halfPotAdd) {
      list.push({ label: 'POT', amount: potRaiseAdd, pos: amountToPos(potRaiseAdd) });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [halfPotAdd, potRaiseAdd, minRaiseAdd, maxAdd]);

  /**
   * Converts slider position 0..1 to amount with magnetic snapping (+-4.5%) to 1/2 POT, POT, and ALL-IN.
   */
  const posToAmountWithSnap = (pos: number): { amount: number; snap: string | null } => {
    const clamped = Math.max(0, Math.min(1, pos));
    if (clamped >= 0.96) {
      return { amount: maxAdd, snap: 'ALL-IN' };
    }
    for (const target of snapTargets) {
      if (Math.abs(clamped - target.pos) <= 0.045) {
        return { amount: target.amount, snap: target.label };
      }
    }
    const linearT = Math.pow(clamped, 1 / SLIDER_CURVE);
    const raw = minRaiseAdd + linearT * Math.max(0, maxAdd - minRaiseAdd);
    const step = state.settings.bigBlind >= 20 ? 10 : 5;
    const rounded = Math.round(raw / step) * step;
    return { amount: Math.min(maxAdd, Math.max(minRaiseAdd, rounded)), snap: null };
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

  const previewVisible =
    isMyTurn && (raisePanelOpen || (gestureActive && gestureMode !== 'none'));
  const remainingPreviewStack =
    previewVisible && (gestureMode === 'raise' || gestureMode === 'allin' || raisePanelOpen)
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
    closeAllPreviews();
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

  const stopAllInCharge = () => {
    if (chargeRafRef.current !== null) {
      cancelAnimationFrame(chargeRafRef.current);
      chargeRafRef.current = null;
    }
    chargeStartRef.current = null;
    setAllInChargePct(0);
    table3dRef.current?.setAllInChargeTension(false);
  };

  /**
   * Starts dramatic 0.6s ALL-IN "tame" charge (riser audio + camera zoom + progress gauge)
   */
  const startAllInCharge = () => {
    if (chargeStartRef.current !== null) return;
    chargeStartRef.current = performance.now();
    sound.playAllInChargeRiser();
    table3dRef.current?.setAllInChargeTension(true);

    const step = (now: number) => {
      if (chargeStartRef.current === null) return;
      const pct = Math.min(100, ((now - chargeStartRef.current) / 580) * 100);
      setAllInChargePct(pct);
      if (pct < 100) {
        chargeRafRef.current = requestAnimationFrame(step);
      } else {
        chargeRafRef.current = null;
      }
    };
    chargeRafRef.current = requestAnimationFrame(step);
  };

  const closeAllPreviews = () => {
    stopAllInCharge();
    setRaisePanelOpen(false);
    setGestureActive(false);
    setGestureMode('none');
    setSelectedAddAmount(0);
    setSnappedLabel(null);
    lastSnapRef.current = null;
    table3dRef.current?.clearStaging();
    onHoverStaging(0);
  };

  const applySelectedAmount = (amt: number, snap: string | null) => {
    const clamped = Math.min(maxAdd, Math.max(minRaiseAdd, amt));
    const isAllIn = clamped >= maxAdd;

    if (snap && snap !== lastSnapRef.current) {
      sound.playSnapTick();
    } else if (!snap && clamped !== selectedAddAmount) {
      sound.playChipClick(0.45, Math.round(amountToPos(clamped) * 10));
    }
    lastSnapRef.current = snap;
    setSnappedLabel(snap);
    setSelectedAddAmount(clamped);
    setGestureMode(isAllIn ? 'allin' : 'raise');
    table3dRef.current?.setLiveGlidePreview(clamped, amountToPos(clamped));
    onHoverStaging(clamped);

    if (isAllIn) {
      startAllInCharge();
    } else {
      stopAllInCharge();
    }
  };

  const openRaisePanel = (initialAmt?: number) => {
    if (!isMyTurn) return;
    sound.unlock();
    const amt = initialAmt ?? minRaiseAdd;
    setRaisePanelOpen(true);
    setGestureActive(false);
    const snap =
      amt >= maxAdd ? 'ALL-IN' : amt === potRaiseAdd ? 'POT' : amt === halfPotAdd ? '1/2 POT' : null;
    applySelectedAmount(amt, snap);
  };

  const executeCheck = () => {
    if (!canCheck) return;
    sound.unlock();
    sound.playCheckKnock();
    table3dRef.current?.triggerCheckKnock();
    setShowGestureHint(false);
    closeAllPreviews();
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
    closeAllPreviews();
    onAction(localPlayer.id, isAllIn ? 'allin' : 'call');
  };

  const executeFold = () => {
    if (!isMyTurn) return;
    sound.unlock();
    sound.playFoldSlide();
    closeAllPreviews();
    onAction(localPlayer.id, 'fold');
  };

  const executeCommitAmount = (addAmt: number, forceAllIn = false) => {
    if (!isMyTurn) return;
    sound.unlock();
    setShowGestureHint(false);
    const isAllIn = forceAllIn || addAmt >= localPlayer.stack;
    if (isAllIn) {
      table3dRef.current?.commitGlideToPot(localPlayer.stack, true);
      sound.playAllInImpact();
      closeAllPreviews();
      onAction(localPlayer.id, 'allin');
      return;
    }
    if (addAmt <= 0 && canCheck) {
      executeCheck();
      return;
    }
    if (addAmt === callAmount && callAmount > 0) {
      executeCall();
      return;
    }
    table3dRef.current?.commitGlideToPot(addAmt, false);
    sound.playFeltGlide(false);
    closeAllPreviews();
    onAction(
      localPlayer.id,
      state.currentBet === 0 ? 'bet' : 'raise',
      localPlayer.bet + addAmt
    );
  };

  // Horizontal Online-Poker Slider Pointer Handling (exact 1-to-1 + magnetic snap)
  const updateHorizontalSlider = (clientX: number) => {
    if (!sliderTrackRef.current) return;
    const rect = sliderTrackRef.current.getBoundingClientRect();
    const pos = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const { amount, snap } = posToAmountWithSnap(pos);
    applySelectedAmount(amount, snap);
  };

  // Direct 3D Chip-Pile Gesture (Double-tap: CHECK/CALL, Hold+Slide Up: Raise/ALL-IN, Side: FOLD)
  const handleChipPadPointerDown = (e: React.PointerEvent) => {
    if (!isMyTurn) return;
    sound.unlock();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    pointerStartRef.current = { x: e.clientX, y: e.clientY };

    holdTimerRef.current = window.setTimeout(() => {
      setRaisePanelOpen(false);
      setGestureActive(true);
      setGestureMode('base');
      setSelectedAddAmount(callAmount);
      sound.playChipClick(0.8);
    }, 200);
  };

  const handleChipPadPointerMove = (e: React.PointerEvent) => {
    if (!pointerStartRef.current || !isMyTurn) return;
    const dx = e.clientX - pointerStartRef.current.x;
    const dy = e.clientY - pointerStartRef.current.y;
    const dist = Math.hypot(dx, dy);

    if (!gestureActive && dist > 14) {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      setRaisePanelOpen(false);
      setGestureActive(true);
    }
    if (!gestureActive && dist <= 14) return;

    // Side slide -> FOLD
    if (Math.abs(dx) > 65 && Math.abs(dx) > Math.abs(dy) * 1.15) {
      stopAllInCharge();
      if (gestureMode !== 'fold') sound.playSnapTick();
      setGestureMode('fold');
      setSelectedAddAmount(0);
      setSnappedLabel(null);
      table3dRef.current?.clearStaging();
      return;
    }

    // Pulled below start -> CANCEL
    if (dy > 32) {
      stopAllInCharge();
      setGestureMode('cancel');
      setSelectedAddAmount(0);
      setSnappedLabel(null);
      table3dRef.current?.clearStaging();
      return;
    }

    // Upward slide: 0..220px maps cleanly to base -> [minRaiseAdd..maxAdd] with exact snapping
    const rawUp = -dy;
    if (rawUp < 22) {
      stopAllInCharge();
      setGestureMode('base');
      setSelectedAddAmount(callAmount);
      setSnappedLabel(null);
      table3dRef.current?.setLiveGlidePreview(callAmount, 0.04);
      return;
    }

    const pos = Math.max(0, Math.min(1, (rawUp - 22) / 210));
    const { amount, snap } = posToAmountWithSnap(pos);
    applySelectedAmount(amount, snap);
  };

  const handleChipPadPointerUp = () => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    const start = pointerStartRef.current;
    pointerStartRef.current = null;
    if (!start || !isMyTurn) return;

    if (gestureActive) {
      if (gestureMode === 'fold') executeFold();
      else if (gestureMode === 'cancel') closeAllPreviews();
      else if (gestureMode === 'base') {
        if (callAmount > 0) executeCall();
        else executeCheck();
      } else if (gestureMode === 'allin') {
        executeCommitAmount(maxAdd, true);
      } else if (gestureMode === 'raise') {
        executeCommitAmount(selectedAddAmount, false);
      } else {
        closeAllPreviews();
      }
      return;
    }

    // Crisp double-tap on the chip pile -> CHECK or CALL
    const now = Date.now();
    if (now - lastTapTimeRef.current < 360) {
      lastTapTimeRef.current = 0;
      if (callAmount > 0) executeCall();
      else executeCheck();
    } else {
      lastTapTimeRef.current = now;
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

  const sliderPosPct = amountToPos(selectedAddAmount) * 100;
  const raiseExtra = Math.max(0, selectedAddAmount - callAmount);
  const newTotalStreetBet = localPlayer.bet + selectedAddAmount;

  return (
    <div
      className={`table-shell ${gestureMode === 'allin' && previewVisible ? 'allin-charging' : ''} ${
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

      {/* Opponent Seat Plates + In-Play Bet Tags */}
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

      {/* Prominent Center POT Display (hidden temporarily while Finger-Safe Readout occupies center) */}
      {!previewVisible && (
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
      )}

      {/* FINGER-SAFE CENTER READOUT: Always high above the user's thumb so fingers NEVER block it! */}
      {previewVisible && (
        <div
          className={`finger-safe-readout ${gestureMode}`}
          data-testid="finger-safe-readout"
        >
          <div className="fs-top-meta tabular">
            <span className="fs-mode-tag-inline">
              {gestureMode === 'fold'
                ? 'FOLD（降りる）'
                : gestureMode === 'cancel'
                  ? 'キャンセル'
                  : gestureMode === 'base'
                    ? callAmount > 0
                      ? 'CALL'
                      : 'CHECK'
                    : gestureMode === 'allin'
                      ? 'ALL-IN'
                      : callAmount > 0
                        ? '追加レイズ'
                        : 'ベット額'}
            </span>
            <span className="fs-remaining-stack">
              残り持ち: <strong>{formatChips(remainingPreviewStack)}</strong>
            </span>
          </div>

          {gestureMode === 'fold' && (
            <>
              <div className="fs-title danger">←→ 離すと FOLD 確定</div>
              <div className="fs-sub">中央に戻すとキャンセルできます</div>
            </>
          )}
          {gestureMode === 'cancel' && (
            <>
              <div className="fs-title">↓ 離すとキャンセル</div>
              <div className="fs-sub">上へスライドするとレイズ額を選べます</div>
            </>
          )}
          {gestureMode === 'base' && (
            <>
              <div className="fs-big-amount tabular">
                {callAmount > 0 ? `CALL ${formatChips(callAmount)}` : 'CHECK'}
              </div>
              <div className="fs-sub">
                このまま離すと確定 ／ 上へスライドでレイズ
              </div>
            </>
          )}
          {gestureMode === 'raise' && (
            <>
              <div className="fs-amount-line">
                <div className="fs-big-amount tabular">
                  {callAmount > 0
                    ? `+${formatChips(raiseExtra)}`
                    : formatChips(selectedAddAmount)}
                </div>
                {snappedLabel && <span className="fs-snap-badge">{snappedLabel} 吸着</span>}
              </div>
              <div className="fs-breakdown tabular">
                {callAmount > 0 ? (
                  <>
                    コール {formatChips(callAmount)} + 追加 {formatChips(raiseExtra)} ＝{' '}
                    <strong>今回計 {formatChips(selectedAddAmount)}</strong>
                    {localPlayer.bet > 0 && `（場計 ${formatChips(newTotalStreetBet)}）`}
                  </>
                ) : (
                  <>
                    今回出す額: <strong>{formatChips(selectedAddAmount)}</strong>（POT {formatChips(totalPot)}）
                  </>
                )}
              </div>
            </>
          )}
          {gestureMode === 'allin' && (
            <>
              <div className="fs-amount-line">
                <div className="fs-big-amount danger tabular">{formatChips(maxAdd)}</div>
                <span className="fs-snap-badge danger">
                  {allInChargePct >= 100 ? 'CHARGE MAX!' : 'CHARGING...'}
                </span>
              </div>
              <div className="allin-charge-bar">
                <div
                  className="allin-charge-fill"
                  style={{ width: `${Math.round(allInChargePct)}%` }}
                />
              </div>
            </>
          )}

          {/* Finger-safe live visual gauge with exact 1/2 POT / POT / ALL-IN ticks (visible during slide too!) */}
          {(gestureMode === 'base' || gestureMode === 'raise' || gestureMode === 'allin') && (
            <div className="fs-gauge-wrap">
              <div className="fs-gauge-track">
                <div
                  className={`fs-gauge-fill ${gestureMode === 'allin' ? 'danger' : ''}`}
                  style={{
                    width: `${
                      gestureMode === 'base' ? 0 : Math.round(sliderPosPct)
                    }%`,
                  }}
                />
                {snapTargets.map((m) => (
                  <div
                    key={m.label}
                    className={`fs-gauge-tick ${snappedLabel === m.label ? 'snapped' : ''}`}
                    style={{ left: `${m.pos * 100}%` }}
                  >
                    <span className="fs-tick-bar" />
                    <span className="fs-tick-text">
                      {m.label === '1/2 POT' ? '1/2' : 'POT'}
                    </span>
                  </div>
                ))}
                <div
                  className={`fs-gauge-thumb ${gestureMode === 'allin' ? 'danger' : ''}`}
                  style={{
                    left: `${
                      gestureMode === 'base' ? 0 : Math.round(sliderPosPct)
                    }%`,
                  }}
                />
              </div>
              <div className="fs-gauge-ends tabular">
                <span>{callAmount > 0 ? `CALL ${formatChips(callAmount)}` : `MIN ${formatChips(minRaiseAdd)}`}</span>
                <span>ALL-IN {formatChips(maxAdd)}</span>
              </div>
            </div>
          )}

          {/* Explicit Direction Guide during hold-slide so Cancel & Fold are 100% obvious */}
          {gestureActive && (
            <div className="fs-compass">
              <span className={gestureMode === 'fold' ? 'active-danger' : ''}>←→ 横: FOLD</span>
              <span className={gestureMode === 'cancel' ? 'active-cancel' : ''}>↓ 下: キャンセル</span>
              <span className={gestureMode === 'raise' || gestureMode === 'allin' ? 'active-gold' : ''}>
                ↑ 上: レイズ/ALL-IN
              </span>
            </div>
          )}
        </div>
      )}

      {/* Player's Own Stack + Current Street Bet centered right above their 3D chip pile */}
      {state.street !== 'idle' && !raisePanelOpen && (
        <div className="my-center-stack-hud tabular" data-testid="my-center-stack">
          <span className="my-center-stack-val">
            持ちチップ <strong>{formatChips(remainingPreviewStack)}</strong>
          </span>
          {localPlayer.bet > 0 && (
            <span className="my-center-bet-val" data-testid="my-street-bet">
              あなたの場 {formatChips(localPlayer.bet)}
            </span>
          )}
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

      {/* Direct Chip-Pile Touch Pad (active when Raise Panel is closed) */}
      {isMyTurn && !raisePanelOpen && (
        <div
          className="chip-glide-pad"
          onPointerDown={handleChipPadPointerDown}
          onPointerMove={handleChipPadPointerMove}
          onPointerUp={handleChipPadPointerUp}
          onPointerCancel={closeAllPreviews}
          data-testid="chip-glide-pad"
        >
          {showGestureHint && !gestureActive && (
            <div className="glide-micro-hint">
              2回タップ: {callAmount > 0 ? `CALL ${formatChips(callAmount)}` : 'CHECK'} ／ 長押し上スライド: レイズ・ALL-IN ／ 横: FOLD
            </div>
          )}
        </div>
      )}

      {/* ONLINE-POKER-STYLE BOTTOM RAISE PANEL (Thumb-friendly controls, readout safely above!) */}
      {isMyTurn && raisePanelOpen && (
        <div className="poker-raise-panel" data-testid="poker-raise-panel">
          {/* Row 1: Concrete Preset Buttons */}
          <div className="preset-btn-row">
            <button
              className={selectedAddAmount === minRaiseAdd ? 'active' : ''}
              onClick={() => applySelectedAmount(minRaiseAdd, null)}
              data-testid="preset-min"
            >
              MIN ({formatChips(minRaiseAdd)})
            </button>
            <button
              className={snappedLabel === '1/2 POT' ? 'active' : ''}
              onClick={() => applySelectedAmount(halfPotAdd, '1/2 POT')}
              data-testid="preset-half"
            >
              1/2 ({formatChips(halfPotAdd)})
            </button>
            <button
              className={snappedLabel === 'POT' ? 'active' : ''}
              onClick={() => applySelectedAmount(potRaiseAdd, 'POT')}
              data-testid="preset-pot"
            >
              POT ({formatChips(potRaiseAdd)})
            </button>
            <button
              className={`preset-allin ${gestureMode === 'allin' ? 'active' : ''}`}
              onClick={() => applySelectedAmount(maxAdd, 'ALL-IN')}
              data-testid="preset-allin"
            >
              ALL-IN
            </button>
          </div>

          {/* Row 2: [-] + Precision Magnetic Horizontal Slider + [+] */}
          <div className="slider-control-row">
            <button
              className="step-btn"
              onClick={() => applySelectedAmount(selectedAddAmount - betStep, null)}
              aria-label="減額"
            >
              −
            </button>

            <div
              className="h-slider-track"
              ref={sliderTrackRef}
              onPointerDown={(e) => {
                (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
                updateHorizontalSlider(e.clientX);
              }}
              onPointerMove={(e) => {
                if (e.buttons === 1) updateHorizontalSlider(e.clientX);
              }}
              data-testid="h-slider-track"
            >
              <div className="h-slider-fill" style={{ width: `${sliderPosPct}%` }} />
              {snapTargets.map((m) => (
                <div
                  key={m.label}
                  className={`h-slider-tick ${snappedLabel === m.label ? 'snapped' : ''}`}
                  style={{ left: `${m.pos * 100}%` }}
                >
                  <span className="h-tick-line" />
                  <span className="h-tick-label">{m.label === '1/2 POT' ? '1/2' : 'POT'}</span>
                </div>
              ))}
              <div className="h-slider-thumb" style={{ left: `${sliderPosPct}%` }} />
            </div>

            <button
              className="step-btn"
              onClick={() => applySelectedAmount(selectedAddAmount + betStep, null)}
              aria-label="増額"
            >
              ＋
            </button>
          </div>

          {/* Row 3: Cancel + Explicit Confirm Commit */}
          <div className="raise-confirm-row">
            <button className="btn-secondary" onClick={closeAllPreviews}>
              キャンセル
            </button>
            <button
              className={gestureMode === 'allin' ? 'btn-allin-confirm' : 'btn-sharp-gold'}
              onClick={() => executeCommitAmount(selectedAddAmount, gestureMode === 'allin')}
              data-testid="btn-confirm-preview"
            >
              {gestureMode === 'allin'
                ? `ALL-IN ${formatChips(maxAdd)} 確定`
                : callAmount > 0
                  ? `RAISE 確定（計 ${formatChips(selectedAddAmount)}）`
                  : `BET 確定（${formatChips(selectedAddAmount)}）`}
            </button>
          </div>
        </div>
      )}

      {/* Standard 3-Action Bottom Bar (hidden while Raise Panel is expanded) */}
      {!raisePanelOpen && (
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
              className="assist-btn assist-raise"
              disabled={!isMyTurn || localPlayer.stack <= callAmount}
              onClick={() => openRaisePanel(minRaiseAdd)}
              data-testid="btn-reraise-toggle"
            >
              {state.currentBet > 0 ? 'RAISE' : 'BET'}
            </button>

            <button
              className="assist-btn assist-allin"
              disabled={!isMyTurn || localPlayer.stack <= 0}
              onClick={() => openRaisePanel(maxAdd)}
              data-testid="btn-allin"
            >
              ALL-IN
            </button>
          </div>
        </footer>
      )}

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
