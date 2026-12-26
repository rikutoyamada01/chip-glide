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

const TRACK_HEIGHT_PX = 152;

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

  // Raise Panel + Long-Press Shift-Lever Glide State
  const [raisePanelOpen, setRaisePanelOpen] = useState(false);
  const [gestureActive, setGestureActive] = useState(false);
  const [gestureOrigin, setGestureOrigin] = useState<{ x: number; y: number } | null>(null);
  const [leverOffset, setLeverOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  /** Continuous finger pull vector for organic slime oozing into left/bottom/up passages */
  const [slimeVec, setSlimeVec] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [gestureMode, setGestureMode] = useState<GestureMode>('none');
  const [selectedAddAmount, setSelectedAddAmount] = useState(0);
  const [customInputText, setCustomInputText] = useState('');
  const [snappedLabel, setSnappedLabel] = useState<string | null>(null);
  const [allInChargePct, setAllInChargePct] = useState(0);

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
   * Non-linear online-poker slider curve (pow 0.45) with exact inverse.
   * Gentle magnetic snap (+-2.2%) so 1/2 Pot & Pot are easy to catch while every other number stays selectable.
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
      list.push({ label: '1/2 Pot', amount: halfPotAdd, pos: amountToPos(halfPotAdd) });
    }
    if (potRaiseAdd > minRaiseAdd && potRaiseAdd < maxAdd && potRaiseAdd !== halfPotAdd) {
      list.push({ label: 'Pot', amount: potRaiseAdd, pos: amountToPos(potRaiseAdd) });
    }
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [halfPotAdd, potRaiseAdd, minRaiseAdd, maxAdd]);

  const posToAmountWithSnap = (pos: number): { amount: number; snap: string | null } => {
    const clamped = Math.max(0, Math.min(1, pos));
    if (clamped >= 0.96) {
      return { amount: maxAdd, snap: 'ALL-IN' };
    }
    for (const target of snapTargets) {
      if (Math.abs(clamped - target.pos) <= 0.022) {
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
    setGestureOrigin(null);
    setGestureMode('none');
    setSelectedAddAmount(0);
    setCustomInputText('');
    setSnappedLabel(null);
    lastSnapRef.current = null;
    table3dRef.current?.clearStaging();
    onHoverStaging(0);
  };

  const applySelectedAmount = (amt: number, snap: string | null, syncText = true) => {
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
    if (syncText) setCustomInputText(String(clamped));
    setGestureMode(isAllIn ? 'allin' : 'raise');
    table3dRef.current?.setLiveGlidePreview(clamped, amountToPos(clamped));
    onHoverStaging(clamped);

    if (isAllIn) {
      startAllInCharge();
    } else {
      stopAllInCharge();
    }
  };

  const handleCustomNumberChange = (raw: string) => {
    setCustomInputText(raw);
    const digits = raw.replace(/[^0-9]/g, '');
    if (!digits) return;
    const parsed = parseInt(digits, 10);
    if (Number.isNaN(parsed)) return;
    const clamped = Math.min(maxAdd, Math.max(minRaiseAdd, parsed));
    applySelectedAmount(clamped, clamped >= maxAdd ? 'ALL-IN' : null, false);
  };

  const openRaisePanel = (initialAmt?: number) => {
    if (!isMyTurn) return;
    sound.unlock();
    const amt = initialAmt ?? minRaiseAdd;
    setRaisePanelOpen(true);
    setGestureActive(false);
    setGestureOrigin(null);
    const snap =
      amt >= maxAdd ? 'ALL-IN' : amt === potRaiseAdd ? 'Pot' : amt === halfPotAdd ? '1/2 Pot' : null;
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

  const updateHorizontalSlider = (clientX: number) => {
    if (!sliderTrackRef.current) return;
    const rect = sliderTrackRef.current.getBoundingClientRect();
    const pos = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    const { amount, snap } = posToAmountWithSnap(pos);
    applySelectedAmount(amount, snap);
  };

  /**
   * Computes a clamped screen origin inside the chip-pile region so:
   * - Top ALL IN cap NEVER overlaps the Center POT display (at ~37% height)
   * - Left (Fold), Bottom (Cancel), and Right Pot labels never clip offscreen
   */
  const computeSafeOrigin = (x: number, y: number): { x: number; y: number } => {
    const w = window.innerWidth || 390;
    const h = window.innerHeight || 844;
    const potSafeBottomY = h * 0.44 + TRACK_HEIGHT_PX + 48;
    const minY = Math.max(h * 0.68, potSafeBottomY);
    const maxY = h - 108;
    return {
      x: Math.max(108, Math.min(w - 138, x)),
      y: Math.max(minY, Math.min(maxY, y)),
    };
  };

  // Direct 3D Chip-Pile Pointer Interaction (Sketch-faithful Shift-Lever UI!)
  const handleChipPadPointerDown = (e: React.PointerEvent) => {
    if (!isMyTurn) return;
    sound.unlock();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const startPos = { x: e.clientX, y: e.clientY };
    pointerStartRef.current = startPos;

    holdTimerRef.current = window.setTimeout(() => {
      setRaisePanelOpen(false);
      setGestureActive(true);
      setGestureOrigin(computeSafeOrigin(startPos.x, startPos.y));
      setLeverOffset({ x: 0, y: 0 });
      setSlimeVec({ x: 0, y: 0 });
      setGestureMode('base');
      setSelectedAddAmount(callAmount);
      sound.playUiTap();
    }, 170);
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
      setGestureOrigin(computeSafeOrigin(pointerStartRef.current.x, pointerStartRef.current.y));
    }
    if (!gestureActive && dist <= 14) return;

    // 1. Left branch -> FOLD (slime oozes smoothly through left passage into fold circle!)
    if (dx < -38 && Math.abs(dy) < 55) {
      stopAllInCharge();
      if (gestureMode !== 'fold') sound.playSnapTick();
      setGestureMode('fold');
      setLeverOffset({ x: -78, y: 0 });
      setSlimeVec({ x: -78, y: 0 });
      setSelectedAddAmount(0);
      setSnappedLabel(null);
      table3dRef.current?.clearStaging();
      return;
    }

    // 2. Bottom branch -> CANCEL (slime oozes smoothly through bottom passage into cancel node!)
    if (dy > 34 && Math.abs(dx) < 60) {
      stopAllInCharge();
      if (gestureMode !== 'cancel') sound.playUiTap();
      setGestureMode('cancel');
      setLeverOffset({ x: 0, y: 66 });
      setSlimeVec({ x: 0, y: 66 });
      setSelectedAddAmount(0);
      setSnappedLabel(null);
      table3dRef.current?.clearStaging();
      return;
    }

    // 3. Center hub -> CALL / CHECK (knob stays locked identically to center slot, while slime subtly oozes toward left/bottom passage!)
    const rawUp = -dy;
    if (rawUp < 24) {
      stopAllInCharge();
      setGestureMode('base');
      setLeverOffset({ x: 0, y: 0 });
      // Slime leaks partway into whichever passage the finger is pulling toward
      const leakX = dx < 0 ? Math.max(-42, dx * 0.95) : 0;
      const leakY = dy > 0 ? Math.min(38, dy * 0.95) : Math.max(-24, dy * 0.85);
      setSlimeVec({ x: leakX, y: leakY });
      setSelectedAddAmount(callAmount);
      setSnappedLabel(null);
      table3dRef.current?.setLiveGlidePreview(callAmount, 0.04);
      return;
    }

    // 4. Vertical Raise Track -> slime stretches up the track & morphs into precision bar / ALL IN dome!
    const pos = Math.max(0, Math.min(1, (rawUp - 24) / TRACK_HEIGHT_PX));
    const { amount, snap } = posToAmountWithSnap(pos);
    const snappedPos = amountToPos(amount);
    const isTopAllIn = amount >= maxAdd;
    const targetY = isTopAllIn ? -(TRACK_HEIGHT_PX + 44) : -(26 + snappedPos * TRACK_HEIGHT_PX);
    setLeverOffset({ x: 0, y: targetY });
    setSlimeVec({ x: 0, y: targetY });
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

    // Double-tap on the chip pile -> CHECK or CALL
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
          onClick={() => {
            sound.playUiTap();
            onOpenDrawer();
          }}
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
          <button
            className="strip-btn-text"
            onClick={() => {
              sound.playUiTap();
              onToggleBB();
            }}
            data-testid="btn-toggle-bb"
          >
            {state.settings.displayInBB ? 'BB' : '実数'}
          </button>
          <button
            className="strip-btn-text dev-trigger"
            onClick={() => {
              sound.playUiTap();
              onToggleDev();
            }}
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

      {/* Opponent Seat Plates + Clear In-Play Bet Tags */}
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

      {/* Prominent Center POT Display (STAYS VISIBLE during long-press Glide!) */}
      <button
        className="center-pot-board"
        onClick={() => {
          sound.playUiTap();
          setBoardOpen((v) => !v);
        }}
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

      {/* Compact Top Readout Banner (Finger-Safe, sits cleanly at very top without hiding POT) */}
      {previewVisible && (
        <div
          className={`top-action-readout ${gestureMode}`}
          data-testid="finger-safe-readout"
        >
          <div className="fs-top-meta tabular">
            <span className="fs-mode-tag-inline">
              {gestureMode === 'fold'
                ? 'フォールド'
                : gestureMode === 'cancel'
                  ? 'キャンセル'
                  : gestureMode === 'base'
                    ? callAmount > 0
                      ? 'コール'
                      : 'チェック'
                    : gestureMode === 'allin'
                      ? 'ALL IN'
                      : callAmount > 0
                        ? '追加レイズ'
                        : 'ベット額'}
            </span>
            <span className="fs-remaining-stack">
              残り持ち: <strong>{formatChips(remainingPreviewStack)}</strong>
            </span>
          </div>

          {gestureMode === 'fold' && (
            <div className="fs-title danger">フォールド（離すと降りる）</div>
          )}
          {gestureMode === 'cancel' && (
            <div className="fs-title">キャンセル（離すと戻る）</div>
          )}
          {gestureMode === 'base' && (
            <div className="fs-big-amount tabular">
              {callAmount > 0 ? `コール ${formatChips(callAmount)}` : 'チェック'}
            </div>
          )}
          {gestureMode === 'raise' && (
            <>
              <div className="fs-amount-line">
                <div className="fs-big-amount tabular">
                  {callAmount > 0
                    ? `+${formatChips(raiseExtra)}`
                    : formatChips(selectedAddAmount)}
                </div>
                {snappedLabel && <span className="fs-snap-badge">{snappedLabel}</span>}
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
                <div className="fs-big-amount danger tabular">ALL IN {formatChips(maxAdd)}</div>
                <span className="fs-snap-badge danger">
                  {allInChargePct >= 100 ? 'MAX!' : 'CHARGE...'}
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
        </div>
      )}

      {/* PRECISION-MACHINED RECESSED GROOVE + 3D LIQUID-GLASS SLIME METABALL SHIFT-LEVER UI */}
      {isMyTurn && gestureActive && gestureOrigin && (() => {
        const slimeGradientId =
          gestureMode === 'fold' || gestureMode === 'allin'
            ? 'url(#slime-grad-danger)'
            : gestureMode === 'cancel'
              ? 'url(#slime-grad-cancel)'
              : gestureMode === 'raise'
                ? 'url(#slime-grad-gold)'
                : 'url(#slime-grad-call)';

        // SVG local coordinate center: (130, 245) inside 260x350 viewBox
        const cx = 130;
        const cy = 245;
        const leftOoze = slimeVec.x < -2 ? Math.min(78, -slimeVec.x) : 0;
        const bottomOoze = slimeVec.y > 2 ? Math.min(66, slimeVec.y) : 0;
        const upOoze = slimeVec.y < -2 ? Math.min(TRACK_HEIGHT_PX + 44, -slimeVec.y) : 0;
        const allInCy = cy - (TRACK_HEIGHT_PX + 44);

        return (
          <div
            className="lever-root"
            style={{ left: gestureOrigin.x, top: gestureOrigin.y }}
            data-testid="shift-lever-ui"
          >
            {/* Unified SVG: Layer 1 Recessed Machined Groove + Layer 2 3D Glossy Liquid Slime */}
            <svg
              className="slime-svg"
              width="260"
              height="350"
              viewBox="0 0 260 350"
              aria-hidden="true"
            >
              <defs>
                {/* Mode-aware dimensional liquid gradients */}
                <linearGradient id="slime-grad-call" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#35d483" />
                  <stop offset="55%" stopColor="#1fa360" />
                  <stop offset="100%" stopColor="#126b3e" />
                </linearGradient>
                <linearGradient id="slime-grad-gold" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#f5d57a" />
                  <stop offset="55%" stopColor="#dfae3e" />
                  <stop offset="100%" stopColor="#a87b1e" />
                </linearGradient>
                <linearGradient id="slime-grad-danger" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#f2655d" />
                  <stop offset="55%" stopColor="#dc3e37" />
                  <stop offset="100%" stopColor="#9c1f1a" />
                </linearGradient>
                <linearGradient id="slime-grad-cancel" x1="0%" y1="0%" x2="0%" y2="100%">
                  <stop offset="0%" stopColor="#7c968b" />
                  <stop offset="60%" stopColor="#566d63" />
                  <stop offset="100%" stopColor="#3a4b44" />
                </linearGradient>

                {/* LAYER 1 FILTER: Seamless Recessed Machined Groove with Outer Bevel Rim & Carved Inner Shadow */}
                <filter
                  id="chip-glide-groove"
                  filterUnits="userSpaceOnUse"
                  x="-40"
                  y="-40"
                  width="340"
                  height="430"
                  colorInterpolationFilters="sRGB"
                >
                  {/* Smoothly fuse all channel passages & sockets with organic fillets */}
                  <feGaussianBlur in="SourceGraphic" stdDeviation="5" result="gBlur" />
                  <feColorMatrix
                    in="gBlur"
                    mode="matrix"
                    values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 26 -11"
                    result="grooveShape"
                  />

                  {/* Subtle machined outer rim highlight */}
                  <feMorphology in="grooveShape" operator="dilate" radius="1.4" result="rimExpand" />
                  <feFlood floodColor="#d6f0e4" floodOpacity="0.16" result="rimTint" />
                  <feComposite in="rimTint" in2="rimExpand" operator="in" result="outerRim" />

                  {/* Dark felt-carved recessed floor */}
                  <feFlood floodColor="#07120e" floodOpacity="0.88" result="floorTint" />
                  <feComposite in="floorTint" in2="grooveShape" operator="in" result="grooveFloor" />

                  {/* True inner shadow (carved depth along top/left lip of the channel) */}
                  <feOffset in="grooveShape" dx="0" dy="3.5" result="offsetShape" />
                  <feComposite in="grooveShape" in2="offsetShape" operator="out" result="innerLip" />
                  <feGaussianBlur in="innerLip" stdDeviation="3.5" result="innerLipBlur" />
                  <feFlood floodColor="#000000" floodOpacity="0.82" result="shadowTint" />
                  <feComposite in="shadowTint" in2="innerLipBlur" operator="in" result="innerShadowRaw" />
                  <feComposite in="innerShadowRaw" in2="grooveShape" operator="in" result="innerShadow" />

                  <feMerge>
                    <feMergeNode in="outerRim" />
                    <feMergeNode in="grooveFloor" />
                    <feMergeNode in="innerShadow" />
                  </feMerge>
                </filter>

                {/* LAYER 2 FILTER: 3D Glossy Liquid-Glass Slime Metaball (Gooey Threshold + feSpecularLighting + Drop Shadow) */}
                <filter
                  id="chip-glide-slime"
                  filterUnits="userSpaceOnUse"
                  x="-40"
                  y="-40"
                  width="340"
                  height="430"
                  colorInterpolationFilters="sRGB"
                >
                  {/* Classic gooey metaball alpha threshold */}
                  <feGaussianBlur in="SourceGraphic" stdDeviation="7" result="blur" />
                  <feColorMatrix
                    in="blur"
                    mode="matrix"
                    values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 24 -10"
                    result="goo"
                  />

                  {/* Soft surface heightmap for 3D specular liquid-glass sheen */}
                  <feGaussianBlur in="goo" stdDeviation="3.2" result="heightMap" />
                  <feSpecularLighting
                    in="heightMap"
                    surfaceScale="5.5"
                    specularConstant="0.9"
                    specularExponent="26"
                    lightingColor="#ffffff"
                    result="specRaw"
                  >
                    <fePointLight x="95" y="75" z="155" />
                  </feSpecularLighting>
                  <feComponentTransfer in="specRaw" result="specSoft">
                    <feFuncA type="linear" slope="0.52" />
                  </feComponentTransfer>
                  <feComposite in="specSoft" in2="goo" operator="in" result="specClipped" />

                  {/* Subtle physical lift shadow inside the recessed groove */}
                  <feDropShadow
                    in="goo"
                    dx="0"
                    dy="3"
                    stdDeviation="3.2"
                    floodColor="#000000"
                    floodOpacity="0.48"
                    result="slimeLifted"
                  />

                  <feMerge>
                    <feMergeNode in="slimeLifted" />
                    <feMergeNode in="specClipped" />
                  </feMerge>
                </filter>
              </defs>

              {/* LAYER 1: Single Seamless Machined Groove Housing (ALL IN + Vertical Track + Hub + Left Fold + Bottom Cancel) */}
              <g filter="url(#chip-glide-groove)" fill="#07120e">
                {/* Center Call/Check socket */}
                <circle cx={cx} cy={cy} r={34} />
                {/* Left passage + Fold socket */}
                <rect x={cx - 78} y={cy - 11} width={78} height={22} rx={11} />
                <circle cx={cx - 78} cy={cy} r={32} />
                {/* Bottom passage + Cancel capsule socket */}
                <rect x={cx - 11} y={cy} width={22} height={66} rx={11} />
                <rect x={cx - 43} y={cy + 46} width={86} height={40} rx={20} />
                {/* Vertical Raise channel */}
                <rect
                  x={cx - 20}
                  y={allInCy}
                  width={40}
                  height={cy - allInCy}
                  rx={20}
                />
                {/* Top ALL IN dome socket */}
                <rect x={cx - 60} y={allInCy - 24} width={120} height={48} rx={24} />
              </g>

              {/* Subtle crisp hairline accents inside the recessed danger sockets & track */}
              <g pointerEvents="none" fill="none">
                <rect
                  x={cx - 57}
                  y={allInCy - 21}
                  width={114}
                  height={42}
                  rx={21}
                  stroke={gestureMode === 'allin' ? 'rgba(255,255,255,0.45)' : 'rgba(223,71,64,0.42)'}
                  strokeWidth="1.2"
                />
                <circle
                  cx={cx - 78}
                  cy={cy}
                  r={29}
                  stroke={gestureMode === 'fold' ? 'rgba(255,255,255,0.4)' : 'rgba(223,71,64,0.32)'}
                  strokeWidth="1.1"
                />
                {/* Vertical center hairline guide inside the raise channel */}
                <line
                  x1={cx}
                  y1={cy - 34}
                  x2={cx}
                  y2={allInCy + 28}
                  stroke="rgba(255,255,255,0.08)"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                />
              </g>

              {/* LAYER 2: 3D Glossy Liquid-Glass Slime Metaball */}
              <g filter="url(#chip-glide-slime)" fill={slimeGradientId} className="slime-group">
                {/* Core slime pool anchored at Call hub */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={gestureMode === 'base' ? 29 : 20}
                />

                {/* Slime oozing through LEFT passage into Fold circle */}
                {leftOoze > 0 && (
                  <>
                    <rect
                      x={cx - leftOoze}
                      y={cy - 8.5}
                      width={leftOoze}
                      height={17}
                      rx={8.5}
                    />
                    <circle
                      cx={cx - leftOoze}
                      cy={cy}
                      r={gestureMode === 'fold' ? 29 : 13 + (leftOoze / 78) * 14}
                    />
                  </>
                )}

                {/* Slime oozing through BOTTOM passage into Cancel capsule */}
                {bottomOoze > 0 && (
                  <>
                    <rect
                      x={cx - 8.5}
                      y={cy}
                      width={17}
                      height={bottomOoze}
                      rx={8.5}
                    />
                    <rect
                      x={cx - (gestureMode === 'cancel' ? 39 : 18 + (bottomOoze / 66) * 18)}
                      y={cy + bottomOoze - 17}
                      width={gestureMode === 'cancel' ? 78 : 36 + (bottomOoze / 66) * 36}
                      height={34}
                      rx={17}
                    />
                  </>
                )}

                {/* Slime flowing UP vertical track -> morphing into Raise Bar or ALL IN Dome */}
                {upOoze > 0 && (
                  <>
                    <rect
                      x={cx - 11.5}
                      y={cy - Math.min(upOoze, TRACK_HEIGHT_PX + 28)}
                      width={23}
                      height={Math.min(upOoze, TRACK_HEIGHT_PX + 28)}
                      rx={11.5}
                    />
                    {gestureMode === 'allin' ? (
                      <rect
                        x={cx - 56}
                        y={allInCy - 21}
                        width={112}
                        height={42}
                        rx={21}
                      />
                    ) : (
                      <rect
                        x={cx - 26}
                        y={cy - upOoze - 7.5}
                        width={52}
                        height={15}
                        rx={7.5}
                      />
                    )}
                  </>
                )}
              </g>
            </svg>

            {/* LAYER 3: Borderless Crisp Socket Labels & Magnetic Pot Tick Marks */}
            <div
              className={`lever-label-slot lever-label-allin ${gestureMode === 'allin' ? 'occupied' : ''}`}
              style={{ bottom: TRACK_HEIGHT_PX + 22 }}
            >
              ALL IN
            </div>

            <div className="lever-tick-rail" style={{ height: TRACK_HEIGHT_PX }}>
              {snapTargets.map((m) => (
                <div
                  key={m.label}
                  className={`lever-tick ${snappedLabel === m.label ? 'snapped' : ''}`}
                  style={{ bottom: `${m.pos * 100}%` }}
                >
                  <span className="lever-tick-line" />
                  <span className="lever-tick-label tabular">
                    ← {m.label} {formatChips(m.amount)}
                  </span>
                </div>
              ))}
            </div>

            <div className={`lever-label-slot lever-label-fold ${gestureMode === 'fold' ? 'occupied' : ''}`}>
              フォールド
            </div>

            <div className={`lever-label-slot lever-label-cancel ${gestureMode === 'cancel' ? 'occupied' : ''}`}>
              キャンセル
            </div>

            <div className={`lever-label-slot lever-label-hub ${gestureMode === 'base' ? 'occupied' : ''}`}>
              {callAmount > 0 ? 'コール' : 'チェック'}
            </div>

            {/* Crisp Non-Blurred Active Label Overlay sitting cleanly on top of the 3D Liquid Slime */}
            <div
              className={`lever-active-label mode-${gestureMode}`}
              style={{
                transform: `translate(calc(-50% + ${leverOffset.x}px), calc(-50% + ${leverOffset.y}px))`,
              }}
              data-testid="lever-morph-knob"
            >
              {gestureMode === 'base' && (callAmount > 0 ? 'コール' : 'チェック')}
              {gestureMode === 'fold' && 'フォールド'}
              {gestureMode === 'cancel' && 'キャンセル'}
              {gestureMode === 'allin' && 'ALL IN'}
            </div>
          </div>
        );
      })()}

      {/* Player's Own Stack + Street Bet centered right above their 3D chip pile */}
      {state.street !== 'idle' && !raisePanelOpen && !gestureActive && (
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

      {/* Direct 3D Chip-Pile Touch Pad */}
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
              長押しでスライド操作（上: レイズ・ALL IN ／ 左: フォールド ／ 下: キャンセル）
            </div>
          )}
        </div>
      )}

      {/* BOTTOM RAISE PANEL: Shortcuts + Direct Numeric Input beside them + Precision Slider */}
      {isMyTurn && raisePanelOpen && (
        <div className="poker-raise-panel" data-testid="poker-raise-panel">
          {/* Row 1: Shortcuts (MIN / 1/2 / POT / ALL-IN) + Direct Number Input beside them */}
          <div className="preset-with-input-row">
            <button
              className={selectedAddAmount === minRaiseAdd ? 'active' : ''}
              onClick={() => applySelectedAmount(minRaiseAdd, null)}
              data-testid="preset-min"
            >
              MIN
            </button>
            <button
              className={snappedLabel === '1/2 Pot' ? 'active' : ''}
              onClick={() => applySelectedAmount(halfPotAdd, '1/2 Pot')}
              data-testid="preset-half"
            >
              1/2
            </button>
            <button
              className={snappedLabel === 'Pot' ? 'active' : ''}
              onClick={() => applySelectedAmount(potRaiseAdd, 'Pot')}
              data-testid="preset-pot"
            >
              POT
            </button>
            <button
              className={`preset-allin ${gestureMode === 'allin' ? 'active' : ''}`}
              onClick={() => applySelectedAmount(maxAdd, 'ALL-IN')}
              data-testid="preset-allin"
            >
              ALL-IN
            </button>
            <input
              type="number"
              inputMode="numeric"
              pattern="[0-9]*"
              className="direct-amount-input tabular"
              value={customInputText}
              onChange={(e) => handleCustomNumberChange(e.target.value)}
              aria-label="ベット額を直接入力"
              placeholder={String(minRaiseAdd)}
              data-testid="input-raise-amount"
            />
          </div>

          {/* Row 2: [-] + Precision Horizontal Slider + [+] */}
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
                  <span className="h-tick-label">{m.label === '1/2 Pot' ? '1/2' : 'POT'}</span>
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

      {/* Standard Bottom Action Bar */}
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
