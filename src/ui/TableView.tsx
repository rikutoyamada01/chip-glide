import { Menu } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { computeSettlement } from '../core/invariants';
import {
  getCallAmount,
  getMinRaiseTotal,
  getTotalPot,
  getValidActions,
  resolveActingControl,
} from '../core/pokerEngine';
import { computeTableStats, formatActionJa } from '../core/playerStats';
import { isContestedPot } from '../core/sidePots';
import type { ActionType, GameState, Player, SessionMode } from '../core/types';
import { DEFAULT_CHIP_SKIN_ID, getChipSkin } from '../render/chipSkins';
import { PokerTable3D, type RenderPerfSample } from '../render/PokerTable3D';
import { resolveTableSkinId } from '../render/tableSkins';
import type { SoundEngine } from '../audio/soundEngine';
import type { TransportStatus } from '../net/p2pTransport';
import { buildInviteUrl } from '../net/sdpCodec';
import type { ConnectionMode } from '../observability';
import { HandRankingsSheet } from './HandRankingsSheet';
import type { DrawerSectionFocus } from './HostDrawer';
import {
  computeLeverGeometry,
  LEVER_METRICS,
  resolveSnapPillPositions,
} from './leverGeometry';
import { QrCodeSvg } from './QrCodeSvg';

interface TableViewProps {
  state: GameState;
  sessionMode: SessionMode;
  localPlayerId: string;
  isHostAuthority: boolean;
  sound: SoundEngine;
  wakeLockActive: boolean;
  transportStatus?: TransportStatus;
  transportMode?: ConnectionMode;
  connectedPeerCount?: number;
  toastMessage: string | null;
  onAction: (playerId: string, action: ActionType, amount?: number) => void;
  onHoverStaging: (amount: number) => void;
  onResolveShowdown: (winnersByPotId: Record<string, string[]>) => void;
  onStartNextHand: () => void;
  onUndo: () => void;
  onReopenGame: () => void;
  onResetMatch: () => void;
  onLeaveRoom: () => void;
  onToggleBB: () => void;
  onOpenDrawer: (focus?: DrawerSectionFocus) => void;
  onOpenOfflineQr?: () => void;
  onToggleDev: () => void;
  onRenderPerfSample?: (sample: RenderPerfSample) => void;
  onWebGLContextLost?: () => void;
  onWebGLContextRestored?: () => void;
  onWasmInitResult?: (ok: boolean) => void;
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
  sessionMode,
  localPlayerId,
  isHostAuthority,
  sound,
  wakeLockActive,
  transportStatus = 'connected',
  transportMode = 'demo',
  connectedPeerCount = 0,
  toastMessage,
  onAction,
  onHoverStaging,
  onResolveShowdown,
  onStartNextHand,
  onUndo,
  onReopenGame,
  onResetMatch,
  onLeaveRoom,
  onToggleBB,
  onOpenDrawer,
  onOpenOfflineQr,
  onToggleDev,
  onRenderPerfSample,
  onWebGLContextLost,
  onWebGLContextRestored,
  onWasmInitResult,
}: TableViewProps) {
  const tableShellRef = useRef<HTMLDivElement | null>(null);
  const potBoardRef = useRef<HTMLButtonElement | null>(null);
  const bottomBarRef = useRef<HTMLElement | null>(null);
  const canvasHostRef = useRef<HTMLDivElement | null>(null);
  const table3dRef = useRef<PokerTable3D | null>(null);

  // Raise Panel + Long-Press Shift-Lever Glide State
  const [raisePanelOpen, setRaisePanelOpen] = useState(false);
  const [gestureActive, setGestureActive] = useState(false);
  const [gestureOrigin, setGestureOrigin] = useState<{ x: number; y: number } | null>(null);
  const [leverTrackHeight, setLeverTrackHeight] = useState<number>(LEVER_METRICS.IDEAL_TRACK_HEIGHT);
  const [leverOffset, setLeverOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  /** Continuous finger pull vector for organic slime oozing into left/bottom/up passages */
  const [slimeVec, setSlimeVec] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [gestureMode, setGestureMode] = useState<GestureMode>('none');
  const [selectedAddAmount, setSelectedAddAmount] = useState(0);
  const [customInputText, setCustomInputText] = useState('');
  const [snappedLabel, setSnappedLabel] = useState<string | null>(null);
  const [allInChargePct, setAllInChargePct] = useState(0);

  const [boardOpen, setBoardOpen] = useState(false);
  const [handRankingsOpen, setHandRankingsOpen] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [selectedStatsPlayerId, setSelectedStatsPlayerId] = useState<string | null>(null);
  const [allInBanner, setAllInBanner] = useState<string | null>(null);
  const [selectedWinners, setSelectedWinners] = useState<Record<string, string[]>>({});
  const [showGestureHint, setShowGestureHint] = useState(true);
  const [copiedSettlement, setCopiedSettlement] = useState(false);

  const inviteUrl = useMemo(
    () => (state.roomCode !== 'DEMO' ? buildInviteUrl(state.roomCode) : ''),
    [state.roomCode]
  );

  const tableStats = useMemo(() => computeTableStats(state), [state]);
  const settlement = useMemo(() => computeSettlement(state), [state]);
  const selectedPlayerStats = selectedStatsPlayerId
    ? tableStats.playerStats[selectedStatsPlayerId] ?? null
    : null;

  const pointerStartRef = useRef<{ x: number; y: number } | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const chargeRafRef = useRef<number | null>(null);
  const chargeStartRef = useRef<number | null>(null);
  const lastTapTimeRef = useRef(0);
  const lastSnapRef = useRef<string | null>(null);
  const lastEventSeqRef = useRef<number>(state.eventSeq);
  const lastLocalCommitPlayerRef = useRef<string | null>(null);
  const sliderTrackRef = useRef<HTMLDivElement | null>(null);

  const localPlayer = useMemo(
    () => state.players.find((p) => p.id === localPlayerId) ?? state.players[0],
    [state.players, localPlayerId]
  );

  const opponents = useMemo(() => {
    if (!localPlayer) return [];
    const ordered = [...state.players].sort((a, b) => a.seatIndex - b.seatIndex);
    const myIdx = ordered.findIndex((p) => p.id === localPlayer.id);
    if (myIdx < 0) return ordered.slice(1);
    return [...ordered.slice(myIdx + 1), ...ordered.slice(0, myIdx)];
  }, [state.players, localPlayer]);

  const actingControl = useMemo(
    () => resolveActingControl(state, localPlayer.id, sessionMode),
    [state, localPlayer.id, sessionMode]
  );
  const isProxyTurn = actingControl.isProxyTurn;
  const actingPlayer = actingControl.actingPlayer ?? localPlayer;

  const validActions = useMemo(
    () =>
      actingControl.actingPlayerId
        ? getValidActions(state, actingControl.actingPlayerId)
        : getValidActions(state, localPlayer.id),
    [state, actingControl.actingPlayerId, localPlayer.id]
  );

  const isMyTurn = actingControl.actingPlayerId !== null && validActions.canFold;
  const isOwnSeatTurn = isMyTurn && !isProxyTurn;
  const callAmount = getCallAmount(state, actingPlayer.id);
  const canCheck = validActions.canCheck;
  const minRaiseTotal = getMinRaiseTotal(state, actingPlayer.id);
  const minRaiseAdd = Math.min(
    actingPlayer.stack,
    Math.max(callAmount + 1, minRaiseTotal - actingPlayer.bet)
  );
  const maxAdd = actingPlayer.stack;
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
    const raw: { label: string; amount: number; pos: number }[] = [];
    if (halfPotAdd > minRaiseAdd && halfPotAdd < maxAdd) {
      raw.push({ label: '1/2 Pot', amount: halfPotAdd, pos: amountToPos(halfPotAdd) });
    }
    if (potRaiseAdd > minRaiseAdd && potRaiseAdd < maxAdd && potRaiseAdd !== halfPotAdd) {
      raw.push({ label: 'Pot', amount: potRaiseAdd, pos: amountToPos(potRaiseAdd) });
    }
    const labelBottoms = resolveSnapPillPositions(
      raw.map((r) => r.pos),
      leverTrackHeight
    );
    return raw.map((r, i) => ({
      ...r,
      labelBottomPx: labelBottoms[i],
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [halfPotAdd, potRaiseAdd, minRaiseAdd, maxAdd, leverTrackHeight]);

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
      onPhysicsAudio: (events, count, slideEnergy) =>
        sound.processPhysicsAudio(events, count, slideEnergy),
      onPerfSample: (sample) => onRenderPerfSample?.(sample),
      onWebGLContextLost: () => onWebGLContextLost?.(),
      onWebGLContextRestored: () => onWebGLContextRestored?.(),
    });
    table3dRef.current = t3d;
    const initialChipSkinId = state.settings.chipSkinId ?? DEFAULT_CHIP_SKIN_ID;
    const initialTableSkinId = resolveTableSkinId(
      state.settings.tableSkinId,
      state.settings.themeId
    );
    sound.setChipAcousticProfile(getChipSkin(initialChipSkinId).acoustics);

    void t3d.init().then((ok) => {
      onWasmInitResult?.(ok);
      t3d.setChipSkin(initialChipSkinId);
      t3d.setTableSkin(initialTableSkinId);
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
  const displayRackStack = isProxyTurn ? actingPlayer.stack : localPlayer.stack;
  const remainingPreviewStack =
    previewVisible && (gestureMode === 'raise' || gestureMode === 'allin' || raisePanelOpen)
      ? Math.max(0, displayRackStack - selectedAddAmount)
      : displayRackStack;

  useEffect(() => {
    table3dRef.current?.syncMyChipStacks(remainingPreviewStack);
  }, [remainingPreviewStack]);

  const activeChipSkinId = state.settings.chipSkinId ?? DEFAULT_CHIP_SKIN_ID;
  const activeTableSkinId = resolveTableSkinId(
    state.settings.tableSkinId,
    state.settings.themeId
  );

  useEffect(() => {
    sound.setChipAcousticProfile(getChipSkin(activeChipSkinId).acoustics);
    table3dRef.current?.setChipSkin(activeChipSkinId);
  }, [activeChipSkinId, sound]);

  useEffect(() => {
    table3dRef.current?.setTableSkin(activeTableSkinId);
  }, [activeTableSkinId]);

  // Glide 3D Ceramic Dealer Button puck smoothly to whoever holds the dealer seat
  useEffect(() => {
    const dealerPlayer = state.players.find((p) => p.seatIndex === state.dealerSeatIndex);
    if (!dealerPlayer) return;
    if (dealerPlayer.id === localPlayer.id) {
      table3dRef.current?.setDealerButtonPosition(-0.82, 1.56, state.handNumber <= 1);
    } else {
      const oppIdx = opponents.findIndex((o) => o.id === dealerPlayer.id);
      if (oppIdx >= 0) {
        const pos = getSeatPos(oppIdx, opponents.length);
        table3dRef.current?.setDealerButtonPosition(
          pos.x3d * 0.72,
          pos.z3d * 0.72 + 0.22,
          state.handNumber <= 1
        );
      }
    }
  }, [state.dealerSeatIndex, state.handNumber, state.players, localPlayer.id, opponents]);

  // Synchronize 3D pot & animate opponent actions cleanly (never replay stale tosses on Undo/Abort!)
  useEffect(() => {
    const isRewindOrReset =
      state.eventSeq < lastEventSeqRef.current ||
      state.lastTransitionType === 'UNDO' ||
      state.lastTransitionType === 'UNDO_TO_PLAYER_TURN' ||
      state.lastTransitionType === 'ABORT_HAND' ||
      state.lastTransitionType === 'END_GAME' ||
      state.lastTransitionType === 'START_HAND';

    if (isRewindOrReset) {
      lastEventSeqRef.current = state.eventSeq;
      lastLocalCommitPlayerRef.current = null;
      table3dRef.current?.resetTableChips(getTotalPot(state), displayRackStack);
      return;
    }

    if (state.eventSeq === lastEventSeqRef.current) return;
    lastEventSeqRef.current = state.eventSeq;

    const latest = state.actionLog[state.actionLog.length - 1];
    if (!latest) return;

    if (lastLocalCommitPlayerRef.current === latest.playerId) {
      lastLocalCommitPlayerRef.current = null;
      return;
    }
    lastLocalCommitPlayerRef.current = null;

    if (latest.playerId !== localPlayer.id && latest.amount > 0) {
      const oppIdx = opponents.findIndex((o) => o.id === latest.playerId);
      const pos = getSeatPos(Math.max(0, oppIdx), opponents.length);
      if (latest.action === 'allin') {
        table3dRef.current?.tossOpponentChipsToPot(latest.amount, pos.x3d, pos.z3d, true);
        sound.playAllInImpact();
      } else if (
        latest.action === 'call' ||
        latest.action === 'bet' ||
        latest.action === 'raise' ||
        latest.action === 'blind'
      ) {
        table3dRef.current?.tossOpponentChipsToPot(latest.amount, pos.x3d, pos.z3d, false);
      }
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.stateVersion, state.eventSeq, localPlayer.id, displayRackStack]);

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
    if (state.street === 'idle' || state.street === 'ended') {
      table3dRef.current?.resetTableChips(0, localPlayer.stack);
    }
    if (state.street === 'showdown') {
      const defaults: Record<string, string[]> = {};
      for (const pot of state.pots) {
        defaults[pot.id] = pot.eligiblePlayerIds.length > 0 ? [pot.eligiblePlayerIds[0]] : [];
      }
      setSelectedWinners(defaults);
    }
    if (state.street !== 'ended') {
      setCopiedSettlement(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [state.activePlayerId, state.street, state.handNumber, state.stateVersion]);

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

  const resetPreviewState = (preserveCommitted: boolean) => {
    stopAllInCharge();
    setRaisePanelOpen(false);
    setGestureActive(false);
    setGestureOrigin(null);
    setGestureMode('none');
    setSelectedAddAmount(0);
    setCustomInputText('');
    setSnappedLabel(null);
    lastSnapRef.current = null;
    if (!preserveCommitted) {
      table3dRef.current?.clearStaging();
    }
    onHoverStaging(0);
  };

  const closeAllPreviews = () => {
    resetPreviewState(false);
  };

  const applySelectedAmount = (amt: number, snap: string | null, syncText = true) => {
    const clamped = Math.min(maxAdd, Math.max(minRaiseAdd, amt));
    const isAllIn = clamped >= maxAdd;

    if (snap && snap !== lastSnapRef.current) {
      sound.playSnapTick();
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
    onAction(actingPlayer.id, 'check');
  };

  const executeCall = () => {
    if (!isMyTurn || callAmount <= 0) return;
    sound.unlock();
    const isAllIn = callAmount >= actingPlayer.stack;
    if (isProxyTurn) lastLocalCommitPlayerRef.current = actingPlayer.id;
    table3dRef.current?.commitGlideToPot(callAmount, isAllIn);
    if (isAllIn) sound.playAllInImpact();
    setShowGestureHint(false);
    resetPreviewState(true);
    onAction(actingPlayer.id, isAllIn ? 'allin' : 'call');
  };

  const executeFold = () => {
    if (!isMyTurn) return;
    sound.unlock();
    sound.playFoldSlide();
    closeAllPreviews();
    onAction(actingPlayer.id, 'fold');
  };

  const executeCommitAmount = (addAmt: number, forceAllIn = false) => {
    if (!isMyTurn) return;
    sound.unlock();
    setShowGestureHint(false);
    const isAllIn = forceAllIn || addAmt >= actingPlayer.stack;
    if (isAllIn) {
      if (isProxyTurn) lastLocalCommitPlayerRef.current = actingPlayer.id;
      table3dRef.current?.commitGlideToPot(actingPlayer.stack, true);
      sound.playAllInImpact();
      resetPreviewState(true);
      onAction(actingPlayer.id, 'allin');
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
    if (isProxyTurn) lastLocalCommitPlayerRef.current = actingPlayer.id;
    table3dRef.current?.commitGlideToPot(addAmt, false);
    resetPreviewState(true);
    onAction(
      actingPlayer.id,
      state.currentBet === 0 ? 'bet' : 'raise',
      actingPlayer.bet + addAmt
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
   * Mathematically computes the shift-lever origin and vertical track height from live DOM
   * bounds of `.center-pot-board` and `.bottom-assist-bar` so ALL IN, Cancel, Fold, and
   * snap pills are guaranteed never to overlap on any responsive viewport size.
   */
  const solveLeverGeometry = (clientX: number, clientY: number) => {
    const shellRect = tableShellRef.current?.getBoundingClientRect();
    const w = shellRect?.width || window.innerWidth || 390;
    const h = shellRect?.height || window.innerHeight || 844;
    const shellLeft = shellRect?.left ?? 0;
    const shellTop = shellRect?.top ?? 0;

    const potRect = potBoardRef.current?.getBoundingClientRect();
    // Account for up to +10px bottom expansion when .center-pot-board morphs into 2-column live readout
    const potBoardBottomY = potRect
      ? potRect.bottom - shellTop + (previewVisible ? 0 : 10)
      : h * 0.45;

    const barRect = bottomBarRef.current?.getBoundingClientRect();
    const bottomBarTopY = barRect ? barRect.top - shellTop : h - 56;

    return computeLeverGeometry({
      shellWidth: w,
      shellHeight: h,
      potBoardBottomY,
      bottomBarTopY,
      pointerX: clientX - shellLeft,
      pointerY: clientY - shellTop,
    });
  };

  // Direct 3D Chip-Pile Pointer Interaction (Shift-Lever Raise + Idle Chip Shuffle!)
  const handleChipPadPointerDown = (e: React.PointerEvent) => {
    sound.unlock();
    if (!isMyTurn) {
      if (localPlayer.stack > 0) {
        table3dRef.current?.shuffleMyRack();
      }
      return;
    }
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    const startPos = { x: e.clientX, y: e.clientY };
    pointerStartRef.current = startPos;

    holdTimerRef.current = window.setTimeout(() => {
      const geom = solveLeverGeometry(startPos.x, startPos.y);
      setRaisePanelOpen(false);
      setGestureActive(true);
      setLeverTrackHeight(geom.trackHeight);
      setGestureOrigin({ x: geom.originX, y: geom.originY });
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

    let activeTrackHeight = leverTrackHeight;
    if (!gestureActive && dist > 14) {
      if (holdTimerRef.current !== null) {
        window.clearTimeout(holdTimerRef.current);
        holdTimerRef.current = null;
      }
      const geom = solveLeverGeometry(pointerStartRef.current.x, pointerStartRef.current.y);
      activeTrackHeight = geom.trackHeight;
      setRaisePanelOpen(false);
      setGestureActive(true);
      setLeverTrackHeight(geom.trackHeight);
      setGestureOrigin({ x: geom.originX, y: geom.originY });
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
    if (!validActions.canBetOrRaise) {
      stopAllInCharge();
      setGestureMode('base');
      setLeverOffset({ x: 0, y: 0 });
      setSlimeVec({ x: 0, y: 0 });
      setSelectedAddAmount(callAmount);
      setSnappedLabel(null);
      return;
    }
    const pos = Math.max(0, Math.min(1, (rawUp - 24) / activeTrackHeight));
    const { amount, snap } = posToAmountWithSnap(pos);
    const snappedPos = amountToPos(amount);
    const isTopAllIn = amount >= maxAdd;
    const targetY = isTopAllIn ? -(activeTrackHeight + 44) : -(26 + snappedPos * activeTrackHeight);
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

  const handleCopySettlement = async () => {
    const lines: string[] = [
      `CHIP GLIDE 精算結果 (ROOM: ${state.roomCode} / ${state.handNumber}ハンド)`,
      '--- 収支 ---',
      ...settlement.entries.map(
        (e) =>
          `${e.name}: ${e.net >= 0 ? `+${e.net}` : e.net} (残 ${e.finalStack} / 買 ${e.totalBuyIn})`
      ),
    ];
    if (settlement.transfers.length > 0) {
      lines.push('--- 精算ガイド ---');
      for (const tr of settlement.transfers) {
        lines.push(`${tr.fromName} → ${tr.toName}: ${tr.amount.toLocaleString()}`);
      }
    }
    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedSettlement(true);
    } catch {
      setCopiedSettlement(false);
    }
  };

  const getRoleBadge = (p: Player): string | null =>
    p.seatIndex === state.dealerSeatIndex ? 'D' : null;

  const sliderPosPct = amountToPos(selectedAddAmount) * 100;
  const raiseExtra = Math.max(0, selectedAddAmount - callAmount);
  const newTotalStreetBet = actingPlayer.bet + selectedAddAmount;
  const pendingOutflow = previewVisible
    ? gestureMode === 'allin'
      ? maxAdd
      : gestureMode === 'raise'
        ? selectedAddAmount
        : gestureMode === 'base'
          ? callAmount
          : 0
    : 0;

  return (
    <div
      ref={tableShellRef}
      className={`table-shell ${gestureMode === 'allin' && previewVisible ? 'allin-charging' : ''} ${
        state.settings.themeId === 'vegas-gold' ? 'theme-vegas' : ''
      }`}
    >
      {/* Fullscreen Three.js 3D Felt + Real 3D Chip Stacks */}
      <div className="canvas-layer" ref={canvasHostRef} data-testid="table-canvas" />

      {/* Minimal Top Strip (always reachable above overlays) */}
      <header className="top-strip">
        <div className="strip-left">
          <button
            className="strip-btn"
            onClick={() => {
              sound.playUiTap();
              onOpenDrawer('top');
            }}
            data-testid="btn-open-drawer"
            aria-label="卓の管理メニュー"
          >
            <Menu size={18} strokeWidth={1.75} aria-hidden="true" />
          </button>
          <a
            href="../"
            className="strip-brand"
            data-testid="link-top-brand"
            title="Chip Glide トップページへ"
          >
            Chip Glide
          </a>
        </div>

        <button
          type="button"
          className="strip-center-label strip-blinds-btn"
          onClick={() => {
            sound.playUiTap();
            onOpenDrawer('blinds');
          }}
          disabled={!isHostAuthority}
          data-testid="btn-open-blinds"
          title={isHostAuthority ? 'タップしてブラインドを変更' : undefined}
        >
          <span className="strip-street">
            {state.street === 'idle'
              ? 'READY'
              : state.street === 'ended'
                ? 'ENDED'
                : state.street.toUpperCase()}
          </span>
          <span className="strip-sep">/</span>
          <span className="strip-blinds tabular" data-testid="top-blinds-label">
            <span className="strip-blinds-prefix">SB </span>
            {state.settings.smallBlind}/{state.settings.bigBlind}
          </span>
          {state.pendingBlinds && (
            <span className="strip-pending-blinds tabular" data-testid="top-pending-blinds">
              次 {state.pendingBlinds.smallBlind}/{state.pendingBlinds.bigBlind}
            </span>
          )}
        </button>

        <div className="strip-right">
          <button
            type="button"
            className={`strip-btn-text ${handRankingsOpen ? 'is-active' : ''}`}
            onClick={() => {
              sound.playUiTap();
              setHandRankingsOpen((v) => !v);
            }}
            aria-pressed={handRankingsOpen}
            data-testid="btn-open-hand-rankings"
            aria-label="役の強さ早見表"
          >
            役
          </button>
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
          {state.roomCode === 'DEMO' && (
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
          )}
          {state.roomCode !== 'DEMO' && (
            <span
              className={`net-status-tag tabular ${transportStatus}`}
              data-testid="net-status-badge"
              data-mode={transportMode}
              data-status={transportStatus}
              data-peers={connectedPeerCount}
              title={`Mode: ${transportMode} / Status: ${transportStatus}`}
            >
              {transportStatus === 'reconnecting'
                ? '再接続中'
                : transportMode === 'webrtc-p2p'
                  ? connectedPeerCount > 0
                    ? `P2P ${connectedPeerCount}`
                    : 'P2P待機'
                  : 'LOCAL'}
            </span>
          )}
          <span
            className={`wakelock-tag ${wakeLockActive ? 'on' : ''}`}
            title={wakeLockActive ? 'Screen Wake Lock ON' : 'Connected'}
          >
            {wakeLockActive ? 'WL' : 'ON'}
          </span>
        </div>
      </header>

      {/* Engine Validation / Info Toast */}
      {toastMessage && (
        <div className="engine-toast" data-testid="engine-toast">
          {toastMessage}
        </div>
      )}

      {/* Solid All-In Ticker */}
      {allInBanner && (
        <div className="allin-ticker" data-testid="allin-banner">
          {allInBanner}
        </div>
      )}

      {/* Opponent Seat Plates + Unified Local Player Seat Plate (all tappable for Player STATS!) */}
      <div className="seats-layer">
        {opponents.map((opp, idx) => {
          const pos = getSeatPos(idx, opponents.length);
          const isTurn = state.activePlayerId === opp.id;
          const isProxiedSeat = sessionMode === 'host' && !opp.isConnected;
          const showProxyDelta = isProxyTurn && actingPlayer.id === opp.id && pendingOutflow > 0;
          const role = getRoleBadge(opp);
          return (
            <div
              key={opp.id}
              className="seat-anchor"
              style={{ left: pos.left, top: pos.top }}
            >
              <button
                type="button"
                className={`seat-plate seat-plate-btn ${isTurn ? 'is-turn' : ''} ${
                  isTurn && isProxiedSeat ? 'is-proxy-active' : ''
                } ${opp.status === 'folded' ? 'is-folded' : ''} ${
                  opp.status === 'allin' ? 'is-allin' : ''
                }`}
                onClick={() => {
                  sound.playUiTap();
                  setSelectedStatsPlayerId(opp.id);
                }}
                data-testid={`seat-${opp.id}`}
                data-connected={opp.isConnected ? 'true' : 'false'}
              >
                <div className="plate-row-top">
                  <span className="plate-name">{opp.name}</span>
                  {role && <span className="dealer-badge">{role}</span>}
                  {opp.status === 'allin' && <span className="plate-state-allin">ALL-IN</span>}
                  {opp.status === 'folded' && <span className="plate-state-fold">FOLD</span>}
                  {opp.status === 'sitting_out' && <span className="plate-state-fold">離席</span>}
                  {isProxiedSeat && opp.status === 'active' && (
                    <span className="plate-state-proxy">代打ち</span>
                  )}
                </div>
                {state.settings.showAllStacks && (
                  <div className="plate-stack-row tabular">
                    <span className="plate-stack">{formatChips(opp.stack)}</span>
                    {showProxyDelta && (
                      <span
                        className={`plate-stack-delta ${
                          gestureMode === 'allin' ? 'danger' : gestureMode === 'base' ? 'call' : 'raise'
                        }`}
                      >
                        -{formatChips(pendingOutflow)}
                      </span>
                    )}
                  </div>
                )}
              </button>
              {opp.bet > 0 && (
                <div className="seat-street-bet tabular">場 {formatChips(opp.bet)}</div>
              )}
            </div>
          );
        })}

        {/* Local Player Unified Seat Plate (cleanly inside own side of the betting line, shows -N delta during preview) */}
        <div
          className="seat-anchor seat-anchor-me"
          style={{ left: '10px', top: '57.5%' }}
        >
          <button
            type="button"
            className={`seat-plate seat-plate-btn seat-plate-me ${isOwnSeatTurn ? 'is-turn' : ''} ${
              localPlayer.status === 'folded' ? 'is-folded' : ''
            } ${localPlayer.status === 'allin' ? 'is-allin' : ''}`}
            onClick={() => {
              sound.playUiTap();
              setSelectedStatsPlayerId(localPlayer.id);
            }}
            data-testid="seat-me"
          >
            <div className="plate-row-top">
              <span className="plate-name">{localPlayer.name}</span>
              {getRoleBadge(localPlayer) && (
                <span className="dealer-badge">{getRoleBadge(localPlayer)}</span>
              )}
              {localPlayer.status === 'allin' && <span className="plate-state-allin">ALL-IN</span>}
              {localPlayer.status === 'folded' && <span className="plate-state-fold">FOLD</span>}
            </div>
            <div className="plate-stack-row tabular">
              <span className="plate-stack" data-testid="my-stack">
                {formatChips(localPlayer.stack)}
              </span>
              {!isProxyTurn && pendingOutflow > 0 && (
                <span
                  className={`plate-stack-delta ${
                    gestureMode === 'allin' ? 'danger' : gestureMode === 'base' ? 'call' : 'raise'
                  }`}
                  data-testid="my-stack-delta"
                >
                  -{formatChips(pendingOutflow)}
                </span>
              )}
            </div>
          </button>
          {localPlayer.bet > 0 && (
            <div className="seat-street-bet tabular" data-testid="my-street-bet">
              場 {formatChips(localPlayer.bet)}
            </div>
          )}
        </div>
      </div>

      {/* Center POT Board -> Fixed-position HUD that smoothly morphs into 2 columns during Glide/Raise! */}
      {!(state.street === 'idle' && isHostAuthority && state.players.length < 2) && (
        <button
          ref={potBoardRef}
          type="button"
          className={`center-pot-board ${previewVisible ? `is-expanded mode-${gestureMode}` : ''}`}
          onClick={() => {
            sound.playUiTap();
            setBoardOpen((v) => !v);
          }}
          data-testid="btn-pot-board"
        >
        <div className="pot-col-main">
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
        </div>

        {previewVisible && (
          <div className="pot-col-live" data-testid="finger-safe-readout">
            {gestureMode === 'raise' && (
              <>
                <span className="pot-live-tag">
                  {callAmount > 0 ? '追加レイズ' : 'ベット'}
                  {snappedLabel && <em className="pot-snap-pill">{snappedLabel}</em>}
                </span>
                <strong className="pot-live-val gold tabular">
                  {callAmount > 0
                    ? `+${formatChips(raiseExtra)}`
                    : formatChips(selectedAddAmount)}
                </strong>
                <span className="pot-live-sub tabular">
                  計 {formatChips(selectedAddAmount)}
                  {actingPlayer.bet > 0 ? ` (場 ${formatChips(newTotalStreetBet)})` : ''}
                </span>
              </>
            )}

            {gestureMode === 'allin' && (
              <>
                <span className="pot-live-tag danger">
                  ALL IN {allInChargePct >= 100 ? 'MAX!' : ''}
                </span>
                <strong className="pot-live-val danger tabular">
                  {formatChips(maxAdd)}
                </strong>
                <div className="pot-allin-bar">
                  <div
                    className="pot-allin-fill"
                    style={{ width: `${Math.round(allInChargePct)}%` }}
                  />
                </div>
              </>
            )}

            {gestureMode === 'base' && (
              <>
                <span className="pot-live-tag call">
                  {callAmount > 0 ? 'コール' : 'チェック'}
                </span>
                <strong className="pot-live-val call tabular">
                  {callAmount > 0 ? formatChips(callAmount) : 'CHECK'}
                </strong>
                <span className="pot-live-sub">離すと確定</span>
              </>
            )}

            {gestureMode === 'fold' && (
              <>
                <span className="pot-live-tag danger">フォールド</span>
                <strong className="pot-live-val danger">FOLD</strong>
                <span className="pot-live-sub">離すと降りる</span>
              </>
            )}

            {gestureMode === 'cancel' && (
              <>
                <span className="pot-live-tag">キャンセル</span>
                <strong className="pot-live-val muted">CANCEL</strong>
                <span className="pot-live-sub">離すと戻る</span>
              </>
            )}
          </div>
        )}
        </button>
      )}

      {/* SLIME-METABALL MORPHING SHIFT-LEVER UI:
          Inline SVG Gooey filter makes liquid slime ooze through the left/bottom/top passages
          and morph seamlessly between Call Circle <-> Fold Circle <-> Cancel Capsule <-> Raise Bar <-> ALL IN Dome! */}
      {isMyTurn && gestureActive && gestureOrigin && (() => {
        const slimeFill =
          gestureMode === 'fold' || gestureMode === 'allin'
            ? '#df4740'
            : gestureMode === 'cancel'
              ? '#5a7268'
              : gestureMode === 'raise'
                ? '#e2b954'
                : '#239e62';

        // SVG local coordinate center: (130, 230)
        const cx = 130;
        const cy = 230;
        const leftOoze = slimeVec.x < -2 ? Math.min(78, -slimeVec.x) : 0;
        const bottomOoze = slimeVec.y > 2 ? Math.min(66, slimeVec.y) : 0;
        const upOoze = slimeVec.y < -2 ? Math.min(leverTrackHeight + 44, -slimeVec.y) : 0;

        return (
          <div
            className="lever-root"
            style={{ left: gestureOrigin.x, top: gestureOrigin.y }}
            data-testid="shift-lever-ui"
          >
            {/* Background Recessed Slots & Passages */}
            <div
              className={`lever-slot-allin ${gestureMode === 'allin' ? 'occupied' : ''}`}
              style={{ bottom: leverTrackHeight + 24 }}
            >
              ALL IN
            </div>

            <div className="lever-vtrack" style={{ height: leverTrackHeight }}>
              {snapTargets.map((m) => (
                <div
                  key={`${m.label}-line`}
                  className={`lever-tick ${snappedLabel === m.label ? 'snapped' : ''}`}
                  style={{ bottom: `${m.pos * 100}%` }}
                >
                  <span className="lever-tick-line" />
                </div>
              ))}
              {snapTargets.map((m) => {
                const displayDelta =
                  callAmount > 0
                    ? `+${formatChips(Math.max(0, m.amount - callAmount))}`
                    : formatChips(m.amount);
                return (
                  <span
                    key={`${m.label}-label`}
                    className={`lever-tick-label tabular ${snappedLabel === m.label ? 'snapped' : ''}`}
                    style={{ bottom: `${m.labelBottomPx}px` }}
                  >
                    ← {m.label} {displayDelta}
                  </span>
                );
              })}
            </div>

            <div className="lever-left-arm" />
            <div className={`lever-slot-fold ${gestureMode === 'fold' ? 'occupied' : ''}`}>
              フォールド
            </div>

            <div className="lever-bottom-arm" />
            <div className={`lever-slot-cancel ${gestureMode === 'cancel' ? 'occupied' : ''}`}>
              キャンセル
            </div>

            <div className={`lever-slot-hub ${gestureMode === 'base' ? 'occupied' : ''}`}>
              {callAmount > 0 ? 'コール' : 'チェック'}
            </div>

            {/* SVG GOOEY SLIME METABALL LAYER: fluidly oozes through passages! */}
            <svg
              className="slime-svg"
              width="260"
              height="330"
              viewBox="0 0 260 330"
              aria-hidden="true"
            >
              <defs>
                <filter id="chip-glide-slime">
                  <feGaussianBlur in="SourceGraphic" stdDeviation="7" result="blur" />
                  <feColorMatrix
                    in="blur"
                    mode="matrix"
                    values="1 0 0 0 0  0 1 0 0 0  0 0 1 0 0  0 0 0 22 -9"
                    result="goo"
                  />
                  <feComposite in="SourceGraphic" in2="goo" operator="atop" />
                </filter>
              </defs>

              <g filter="url(#chip-glide-slime)" fill={slimeFill} className="slime-group">
                {/* Core slime pool anchored at Call hub (shrinks slightly as it flows out) */}
                <circle
                  cx={cx}
                  cy={cy}
                  r={gestureMode === 'base' ? 30 : 21}
                />

                {/* Slime oozing through LEFT passage into Fold circle */}
                {leftOoze > 0 && (
                  <>
                    <rect
                      x={cx - leftOoze}
                      y={cy - 9}
                      width={leftOoze}
                      height={18}
                      rx={9}
                    />
                    <circle
                      cx={cx - leftOoze}
                      cy={cy}
                      r={gestureMode === 'fold' ? 30 : 14 + (leftOoze / 78) * 14}
                    />
                  </>
                )}

                {/* Slime oozing through BOTTOM passage into Cancel capsule */}
                {bottomOoze > 0 && (
                  <>
                    <rect
                      x={cx - 9}
                      y={cy}
                      width={18}
                      height={bottomOoze}
                      rx={9}
                    />
                    <rect
                      x={cx - (gestureMode === 'cancel' ? 40 : 18 + (bottomOoze / 66) * 18)}
                      y={cy + bottomOoze - 18}
                      width={gestureMode === 'cancel' ? 80 : 36 + (bottomOoze / 66) * 36}
                      height={36}
                      rx={18}
                    />
                  </>
                )}

                {/* Slime flowing UP vertical track -> morphing into Raise Bar or ALL IN Dome */}
                {upOoze > 0 && (
                  <>
                    <rect
                      x={cx - 12}
                      y={cy - Math.min(upOoze, leverTrackHeight + 28)}
                      width={24}
                      height={Math.min(upOoze, leverTrackHeight + 28)}
                      rx={12}
                    />
                    {gestureMode === 'allin' ? (
                      <rect
                        x={cx - 58}
                        y={cy - (leverTrackHeight + 44) - 23}
                        width={116}
                        height={46}
                        rx={23}
                      />
                    ) : (
                      <rect
                        x={cx - 27}
                        y={cy - upOoze - 8}
                        width={54}
                        height={16}
                        rx={8}
                      />
                    )}
                  </>
                )}
              </g>
            </svg>

            {/* Crisp Non-Blurred Active Label Overlay sitting cleanly on top of the Slime */}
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

      {/* Idle Deal CTA */}
      {state.street === 'idle' && (
        <div
          className={`floating-deal-cta ${
            isHostAuthority && state.players.length < 2 ? 'is-host-waiting' : ''
          }`}
        >
          {!isHostAuthority ? (
            <div className="waiting-room-banner" data-testid="guest-waiting-banner">
              ホストのハンド開始を待っています（参加 {state.players.length}人）
            </div>
          ) : state.players.length < 2 ? (
            <div className="waiting-room-banner host-invite-card" data-testid="host-waiting-banner">
              <div className="host-invite-head tabular">
                <span>参加者を待機中</span>
                <strong className="host-invite-code" data-testid="waiting-room-code">
                  ルーム {state.roomCode}
                </strong>
              </div>
              {inviteUrl && (
                <QrCodeSvg
                  value={inviteUrl}
                  size={132}
                  label={`ルーム ${state.roomCode} への招待QRコード`}
                  testId="host-waiting-qr"
                />
              )}
              <p className="host-invite-caption">
                カメラ読取か、4桁コードで参加できます
              </p>
              <div className="host-invite-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  data-testid="btn-copy-invite-url"
                  onClick={async () => {
                    try {
                      await navigator.clipboard.writeText(inviteUrl);
                      setCopiedInvite(true);
                      window.setTimeout(() => setCopiedInvite(false), 2000);
                    } catch {
                      setCopiedInvite(false);
                    }
                  }}
                >
                  {copiedInvite ? 'リンクをコピー済' : '招待リンクコピー'}
                </button>
                {onOpenOfflineQr && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      sound.playUiTap();
                      onOpenOfflineQr();
                    }}
                    data-testid="btn-open-offline-qr"
                  >
                    ネット不要QR
                  </button>
                )}
              </div>
            </div>
          ) : (
            <button
              className="btn-sharp-gold"
              onClick={onStartNextHand}
              data-testid="btn-deal-hand"
            >
              ハンド #{state.handNumber + 1} を開始（SB/BB 自動徴収）
            </button>
          )}
        </div>
      )}

      {/* Direct 3D Chip-Pile Touch Pad */}
      {isMyTurn && !raisePanelOpen && (
        <div
          className={`chip-glide-pad ${isProxyTurn ? 'is-proxy-turn' : ''}`}
          onPointerDown={handleChipPadPointerDown}
          onPointerMove={handleChipPadPointerMove}
          onPointerUp={handleChipPadPointerUp}
          onPointerCancel={closeAllPreviews}
          data-testid="chip-glide-pad"
        >
          {showGestureHint && !gestureActive && !isProxyTurn && (
            <div className="glide-micro-hint">
              長押しでスライド操作（上: レイズ・ALL IN ／ 左: フォールド ／ 下: キャンセル）
            </div>
          )}
        </div>
      )}

      {/* BOTTOM RAISE PANEL: Shortcuts + Direct Numeric Input beside them + Precision Slider */}
      {isMyTurn && raisePanelOpen && (
        <div className="poker-raise-panel" data-testid="poker-raise-panel">
          {isProxyTurn && (
            <div className="proxy-turn-banner proxy-turn-banner-inline" data-testid="proxy-turn-banner" role="status">
              <span className="proxy-banner-title">{actingPlayer.name} の代打ちターン</span>
              <span className="proxy-banner-stack tabular">持ち {formatChips(actingPlayer.stack)}</span>
            </div>
          )}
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

      {/* Host Auto-Proxy Turn Banner (ONLY for unconnected / disconnected seats) */}
      {isProxyTurn && !raisePanelOpen && state.street !== 'ended' && (
        <div className="proxy-turn-banner" data-testid="proxy-turn-banner" role="status">
          <span className="proxy-banner-title">{actingPlayer.name} の代打ちターン</span>
          <span className="proxy-banner-stack tabular">持ち {formatChips(actingPlayer.stack)}</span>
        </div>
      )}

      {/* Clean Full-Width Bottom Action Bar (player stack moved to unified middle-left seat plate) */}
      {!raisePanelOpen && state.street !== 'ended' && (
        <footer
          ref={bottomBarRef}
          className={`bottom-assist-bar ${isMyTurn ? 'my-turn' : ''} ${
            isProxyTurn ? 'is-proxy-turn' : ''
          }`}
        >
          <div className="assist-actions">
            <button
              className="assist-btn assist-fold"
              disabled={!validActions.canFold}
              onClick={executeFold}
              data-testid="btn-fold"
            >
              FOLD
            </button>

            {callAmount > 0 ? (
              <button
                className="assist-btn assist-call"
                disabled={!validActions.canCall}
                onClick={executeCall}
                data-testid="btn-call"
              >
                CALL <span className="tabular">{formatChips(callAmount)}</span>
              </button>
            ) : (
              <button
                className="assist-btn assist-check"
                disabled={!validActions.canCheck}
                onClick={executeCheck}
                data-testid="btn-check"
              >
                CHECK
              </button>
            )}

            <button
              className="assist-btn assist-raise"
              disabled={!validActions.canBetOrRaise}
              onClick={() => openRaisePanel(minRaiseAdd)}
              data-testid="btn-reraise-toggle"
              title={validActions.isRaiseLocked ? 'ショートオールインのため再レイズ不可' : undefined}
            >
              {state.currentBet > 0 ? 'RAISE' : 'BET'}
            </button>

            <button
              className="assist-btn assist-allin"
              disabled={!validActions.canAllIn}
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
            <div className="sheet-head">
              <h3>SHOWDOWN — 勝者を選択</h3>
              {isHostAuthority && state.undoStack.length > 0 && (
                <button
                  className="btn-ghost-sm"
                  onClick={onUndo}
                  data-testid="btn-showdown-undo"
                >
                  1手戻す
                </button>
              )}
            </div>
            <p className="muted">複数タップでチョップ（端数はボタン左隣から自動配分）</p>
            {state.pots.map((pot) => {
              const contested = isContestedPot(pot);
              const soleWinner = !contested
                ? state.players.find((p) => p.id === pot.eligiblePlayerIds[0])
                : null;
              return (
                <div key={pot.id} className="pot-winner-group">
                  <div className="pot-winner-head">
                    <strong>{pot.label}</strong>
                    <span className="tabular">{formatChips(pot.amount)}</span>
                  </div>
                  {contested ? (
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
                  ) : (
                    <div className="pot-auto-award">
                      単独獲得（自動配分）: <strong>{soleWinner?.name ?? '—'}</strong>
                    </div>
                  )}
                </div>
              );
            })}
            {isHostAuthority ? (
              <button
                className="btn-sharp-gold"
                onClick={confirmShowdown}
                data-testid="btn-confirm-showdown"
              >
                ポットを勝者へ配分
              </button>
            ) : (
              <p className="muted">ホストによる勝者確定を待機しています...</p>
            )}
          </div>
        </div>
      )}

      {/* Game Ended Settlement Overlay */}
      {state.street === 'ended' && (
        <div className="showdown-overlay" data-testid="settlement-overlay">
          <div className="showdown-card settlement-card">
            <div className="sheet-head">
              <h3>GAME SETTLED — 試合終了・精算</h3>
              <span className="settlement-balance-tag tabular">
                {settlement.isBalanced ? '総チップ一致 ✓' : '要確認'}
              </span>
            </div>
            <p className="muted tabular">
              ROOM: {state.roomCode} · {state.handNumber} ハンド · 総チップ{' '}
              {settlement.totalChips.toLocaleString()}
            </p>

            <table className="stacks-table">
              <thead>
                <tr>
                  <th>PLAYER</th>
                  <th>最終</th>
                  <th>買込</th>
                  <th>収支</th>
                </tr>
              </thead>
              <tbody>
                {settlement.entries.map((entry) => (
                  <tr key={entry.playerId}>
                    <td>
                      <strong>{entry.name}</strong>
                      {entry.isCashedOut ? <span className="muted"> (退席)</span> : null}
                    </td>
                    <td className="tabular">{entry.finalStack.toLocaleString()}</td>
                    <td className="tabular muted">{entry.totalBuyIn.toLocaleString()}</td>
                    <td className={`tabular ${entry.net >= 0 ? 'pos' : 'neg'}`}>
                      {entry.net >= 0 ? `+${entry.net.toLocaleString()}` : entry.net.toLocaleString()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>

            <div className="settlement-transfers">
              <div className="stats-section-title">精算ガイド（最小送金ルート）</div>
              {settlement.transfers.length === 0 ? (
                <p className="muted">全員プラマイゼロのため精算は不要です。</p>
              ) : (
                <ul className="transfer-list">
                  {settlement.transfers.map((tr, i) => (
                    <li key={`${tr.fromId}-${tr.toId}-${i}`} className="tabular">
                      <span>
                        <strong>{tr.fromName}</strong> → <strong>{tr.toName}</strong>
                      </span>
                      <strong className="gold">{tr.amount.toLocaleString()}</strong>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <button
              className="btn-secondary"
              onClick={() => void handleCopySettlement()}
              data-testid="btn-copy-settlement"
            >
              {copiedSettlement ? '精算結果をコピーしました' : '精算テキストをコピー'}
            </button>

            <div className="drawer-btn-row">
              {isHostAuthority && (
                <button
                  className="btn-secondary"
                  onClick={onReopenGame}
                  data-testid="btn-settlement-reopen"
                >
                  試合に戻る
                </button>
              )}
              {state.roomCode === 'DEMO' && (
                <button
                  className="btn-warning"
                  onClick={onResetMatch}
                  data-testid="btn-settlement-new"
                >
                  新しく遊ぶ
                </button>
              )}
            </div>

            <div className="drawer-btn-row">
              <button
                className="btn-sharp-gold"
                onClick={onLeaveRoom}
                data-testid="btn-settlement-lobby"
              >
                ロビーへ戻る
              </button>
              <a
                href="../"
                className="btn-secondary drawer-lp-btn"
                data-testid="link-settlement-lp"
              >
                トップページへ
              </a>
            </div>
          </div>
        </div>
      )}

      {/* Upgraded Table STATS & Hand Action History Sheet (opened by tapping Center POT) */}
      {boardOpen && (
        <div className="sheet-backdrop" onClick={() => setBoardOpen(false)}>
          <div
            className="board-sheet stats-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="テーブルスタッツ"
            onClick={(e) => e.stopPropagation()}
            data-testid="board-sheet"
          >
            <div className="sheet-head">
              <h3>TABLE STATS · ハンド #{state.handNumber}</h3>
              <button
                className="btn-icon"
                onClick={() => setBoardOpen(false)}
                aria-label="閉じる"
              >
                ✕
              </button>
            </div>

            <div className="stats-kpi-row tabular">
              <div className="stats-kpi">
                <span>現在 POT</span>
                <strong className="gold">{formatChips(totalPot)}</strong>
              </div>
              <div className="stats-kpi">
                <span>平均 POT</span>
                <strong>{tableStats.avgPot > 0 ? formatChips(tableStats.avgPot) : '—'}</strong>
              </div>
              <div className="stats-kpi">
                <span>最大 POT</span>
                <strong>{tableStats.biggestPot > 0 ? formatChips(tableStats.biggestPot) : '—'}</strong>
              </div>
              <div className="stats-kpi">
                <span>卓内総チップ</span>
                <strong>{formatChips(tableStats.totalChipsInPlay)}</strong>
              </div>
            </div>

            {state.pots.length > 0 && (
              <div className="pot-breakdown">
                {state.pots.map((pot) => {
                  const eligibleNames = pot.eligiblePlayerIds
                    .map((id) => state.players.find((pl) => pl.id === id)?.name)
                    .filter(Boolean)
                    .join(' · ');
                  return (
                    <div key={pot.id} className="pot-slice-row">
                      <div>
                        <strong>{pot.label}</strong>
                        {eligibleNames && <span className="pot-eligible-names">{eligibleNames}</span>}
                      </div>
                      <strong className="tabular gold">{formatChips(pot.amount)}</strong>
                    </div>
                  );
                })}
              </div>
            )}

            <div className="stats-section-title">プレイヤー別スタッツ（タップで詳細）</div>
            <table className="stacks-table">
              <thead>
                <tr>
                  <th>PLAYER</th>
                  <th>STACK</th>
                  <th>VPIP / PFR</th>
                  <th>NET</th>
                </tr>
              </thead>
              <tbody>
                {state.players.map((p) => {
                  const ps = tableStats.playerStats[p.id];
                  const net = ps?.netProfit ?? p.stack - p.totalBuyIn;
                  return (
                    <tr
                      key={p.id}
                      className="stats-row-clickable"
                      onClick={() => {
                        sound.playUiTap();
                        setBoardOpen(false);
                        setSelectedStatsPlayerId(p.id);
                      }}
                    >
                      <td>
                        <strong>{p.name}</strong> {p.seatIndex === state.dealerSeatIndex ? '(D)' : ''}
                      </td>
                      <td className="tabular">{formatChips(p.stack)}</td>
                      <td className="tabular muted">
                        {ps?.vpipPct !== null ? `${ps.vpipPct}%` : '—'} /{' '}
                        {ps?.pfrPct !== null ? `${ps.pfrPct}%` : '—'}
                      </td>
                      <td className={`tabular ${net >= 0 ? 'pos' : 'neg'}`}>
                        {net >= 0 ? `+${net}` : net}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>

            {tableStats.currentHandActions.length > 0 && (
              <>
                <div className="stats-section-title">このハンドの公開アクション履歴</div>
                <div className="action-history-list">
                  {tableStats.currentHandActions.map((entry) => (
                    <div key={entry.id} className="action-history-row tabular">
                      <span className="ah-street">{entry.street.toUpperCase()}</span>
                      <span className="ah-name">{entry.playerName}</span>
                      <span className={`ah-act act-${entry.action}`}>
                        {formatActionJa(entry.action)}
                        {entry.amount > 0 ? ` ${formatChips(entry.amount)}` : ''}
                      </span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Individual Player STATS Sheet (opened by tapping ANY player's chip badge!) */}
      {selectedPlayerStats && (
        <div className="sheet-backdrop" onClick={() => setSelectedStatsPlayerId(null)}>
          <div
            className="board-sheet stats-sheet"
            role="dialog"
            aria-modal="true"
            aria-label="プレイヤースタッツ"
            onClick={(e) => e.stopPropagation()}
            data-testid="player-stats-sheet"
          >
            <div className="sheet-head">
              <div className="player-stats-title">
                <h3>
                  {selectedPlayerStats.player.name}
                  {selectedPlayerStats.player.seatIndex === state.dealerSeatIndex ? ' (D)' : ''}
                </h3>
                <span className="play-style-badge">{selectedPlayerStats.playStyle}</span>
              </div>
              <button
                className="btn-icon"
                onClick={() => setSelectedStatsPlayerId(null)}
                aria-label="閉じる"
              >
                ✕
              </button>
            </div>

            <div className="stats-kpi-row tabular">
              <div className="stats-kpi">
                <span>現在チップ</span>
                <strong className="gold">{formatChips(selectedPlayerStats.player.stack)}</strong>
              </div>
              <div className="stats-kpi">
                <span>バイイン計</span>
                <strong>{formatChips(selectedPlayerStats.player.totalBuyIn)}</strong>
              </div>
              <div className="stats-kpi">
                <span>収支 (NET)</span>
                <strong className={selectedPlayerStats.netProfit >= 0 ? 'pos' : 'neg'}>
                  {selectedPlayerStats.netProfit >= 0
                    ? `+${selectedPlayerStats.netProfit}`
                    : selectedPlayerStats.netProfit}
                </strong>
              </div>
            </div>

            <div className="hud-metrics-grid tabular">
              <div className="hud-metric-card">
                <span className="hm-label">VPIP（参加率）</span>
                <strong className="hm-val">
                  {selectedPlayerStats.vpipPct !== null ? `${selectedPlayerStats.vpipPct}%` : '—'}
                </strong>
              </div>
              <div className="hud-metric-card">
                <span className="hm-label">PFR（プリフロレイズ）</span>
                <strong className="hm-val">
                  {selectedPlayerStats.pfrPct !== null ? `${selectedPlayerStats.pfrPct}%` : '—'}
                </strong>
              </div>
              <div className="hud-metric-card">
                <span className="hm-label">攻撃性（AF%）</span>
                <strong className="hm-val">
                  {selectedPlayerStats.aggPct !== null ? `${selectedPlayerStats.aggPct}%` : '—'}
                </strong>
              </div>
              <div className="hud-metric-card">
                <span className="hm-label">フォールド率</span>
                <strong className="hm-val">
                  {selectedPlayerStats.foldPct !== null ? `${selectedPlayerStats.foldPct}%` : '—'}
                </strong>
              </div>
            </div>

            <div className="stats-sub-row tabular">
              <span>参加ハンド: <strong>{selectedPlayerStats.handsPlayed}</strong></span>
              <span>勝利: <strong>{selectedPlayerStats.handsWon}</strong></span>
              <span>ALL-IN: <strong>{selectedPlayerStats.allInCount}回</strong></span>
            </div>

            <div className="stats-section-title">直近の公開アクション履歴</div>
            {selectedPlayerStats.recentActions.length > 0 ? (
              <div className="action-history-list">
                {selectedPlayerStats.recentActions.map((entry) => (
                  <div key={entry.id} className="action-history-row tabular">
                    <span className="ah-street">#{entry.handNumber} {entry.street.toUpperCase()}</span>
                    <span className={`ah-act act-${entry.action}`}>
                      {formatActionJa(entry.action)}
                      {entry.amount > 0 ? ` ${formatChips(entry.amount)}` : ''}
                    </span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="muted stats-empty-note">まだアクション履歴がありません。</p>
            )}
            <div className="stats-privacy-note">
              ※ ポーカールールに準拠し、公開ベット履歴のみ集計（伏せ札・手札は非公開）
            </div>
          </div>
        </div>
      )}

      <HandRankingsSheet
        open={handRankingsOpen}
        onClose={() => setHandRankingsOpen(false)}
      />
    </div>
  );
}
