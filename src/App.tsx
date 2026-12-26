import { useCallback, useEffect, useRef, useState } from 'react';
import {
  addLatePlayer,
  applyAction,
  createInitialGameState,
  getCallAmount,
  rebuyPlayer,
  resolveShowdown,
  startNewHand,
  toggleSitOut,
  undoLastState,
  updateSettings,
} from './core/pokerEngine';
import type { ActionType, GameState, TableSettings } from './core/types';
import { SoundEngine } from './audio/soundEngine';
import {
  MetricsCollector,
  WakeLockGuard,
  loadPersistedState,
  savePersistedState,
} from './net/iosResilience';
import { StarP2PTransport } from './net/p2pTransport';
import { DevToolsPanel } from './ui/DevToolsPanel';
import { HostDrawer } from './ui/HostDrawer';
import { Lobby, type LobbyStartConfig } from './ui/Lobby';
import { TableView } from './ui/TableView';

export function App() {
  const [session, setSession] = useState<LobbyStartConfig | null>(null);
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [localPlayerId, setLocalPlayerId] = useState<string>('p1');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [devOpen, setDevOpen] = useState(false);
  const [autoOpponents, setAutoOpponents] = useState(true);
  const [wakeLockActive, setWakeLockActive] = useState(false);

  const soundRef = useRef<SoundEngine | null>(null);
  const wakeLockRef = useRef<WakeLockGuard | null>(null);
  const metricsRef = useRef<MetricsCollector | null>(null);
  const transportRef = useRef<StarP2PTransport | null>(null);
  const stateRef = useRef<GameState | null>(null);

  if (!soundRef.current) soundRef.current = new SoundEngine();
  if (!wakeLockRef.current) wakeLockRef.current = new WakeLockGuard();
  if (!metricsRef.current) metricsRef.current = new MetricsCollector();

  stateRef.current = gameState;

  const broadcastHostState = useCallback((next: GameState) => {
    const { undoStack: _u, ...wireState } = next;
    const json = JSON.stringify(wireState);
    savePersistedState(next.roomCode, json);
    transportRef.current?.sendSnapshot(next.stateVersion, json);
  }, []);

  const handleStartSession = async (config: LobbyStartConfig) => {
    soundRef.current?.unlock();
    const locked = await wakeLockRef.current!.acquire();
    setWakeLockActive(locked);
    metricsRef.current?.update({
      connectionMode: config.mode === 'demo' ? 'demo' : 'broadcast-local',
      wakeLockActive: locked,
    });

    setSession(config);

    if (config.mode === 'demo') {
      setLocalPlayerId('p1');
      let initial = createInitialGameState(
        'DEMO',
        [
          { id: 'p1', name: config.playerName || 'You', isHost: true, stack: 2000 },
          { id: 'p2', name: 'Kenji', stack: 1850 },
          { id: 'p3', name: 'Mika', stack: 2400 },
          { id: 'p4', name: 'Taro', stack: 950 },
        ],
        {
          initialStack: config.initialStack,
          smallBlind: config.smallBlind,
          bigBlind: config.bigBlind,
        }
      );
      initial = startNewHand(initial);
      metricsRef.current?.recordHand();
      setGameState(initial);
      return;
    }

    const isHost = config.mode === 'host';
    const myId = isHost ? 'host-1' : `guest-${Math.random().toString(36).slice(2, 6)}`;
    setLocalPlayerId(myId);

    const transport = new StarP2PTransport(config.roomCode, isHost, {
      onStatusChange: (status) => {
        if (status === 'reconnecting') metricsRef.current?.recordReconnect();
      },
      onRttUpdate: (rttMs) => metricsRef.current?.update({ avgRttMs: rttMs }),
      onPacket: (pkt, byteLength) => {
        if (isHost && stateRef.current) {
          if (pkt.type === 'join_req') {
            const updated = addLatePlayer(stateRef.current, pkt.playerId, pkt.playerName);
            setGameState(updated);
            broadcastHostState(updated);
          } else if (pkt.type === 'action_intent') {
            const pl = stateRef.current.players[pkt.playerIndex];
            if (pl) {
              const updated = applyAction(stateRef.current, {
                playerId: pl.id,
                action: pkt.action,
                amount: pkt.amount,
              });
              metricsRef.current?.recordAction(pkt.action === 'allin', byteLength);
              setGameState(updated);
              broadcastHostState(updated);
            }
          } else if (pkt.type === 'chip_hover') {
            const pl = stateRef.current.players[pkt.playerIndex];
            if (pl) {
              const next: GameState = {
                ...stateRef.current,
                players: stateRef.current.players.map((p) =>
                  p.id === pl.id ? { ...p, hoveringChips: pkt.amount } : p
                ),
              };
              setGameState(next);
            }
          }
        } else if (!isHost && pkt.type === 'snapshot_sync') {
          const parsed = JSON.parse(pkt.json) as Omit<GameState, 'undoStack'>;
          setGameState({ ...parsed, undoStack: [] });
        }
      },
    });

    transport.connectLocalChannel();
    transportRef.current = transport;

    if (isHost) {
      const saved = loadPersistedState(config.roomCode);
      if (saved) {
        const parsed = JSON.parse(saved) as Omit<GameState, 'undoStack'>;
        const restored: GameState = { ...parsed, undoStack: [] };
        setGameState(restored);
        broadcastHostState(restored);
      } else {
        const initial = createInitialGameState(
          config.roomCode,
          [
            { id: myId, name: config.playerName, isHost: true, stack: config.initialStack },
            { id: 'seat-2', name: 'Player 2', stack: config.initialStack },
          ],
          {
            initialStack: config.initialStack,
            smallBlind: config.smallBlind,
            bigBlind: config.bigBlind,
          }
        );
        setGameState(initial);
        broadcastHostState(initial);
      }
    } else {
      const placeholder = createInitialGameState(config.roomCode, [
        { id: myId, name: config.playerName, stack: config.initialStack },
      ]);
      setGameState(placeholder);
      transport.sendJoinRequest(myId, config.playerName);
    }
  };

  // Visibility wake lock listener & session flush on unload
  useEffect(() => {
    const detachVis = wakeLockRef.current?.attachVisibilityListener();
    const onUnload = () => metricsRef.current?.flush();
    window.addEventListener('pagehide', onUnload);
    return () => {
      detachVis?.();
      window.removeEventListener('pagehide', onUnload);
      void wakeLockRef.current?.release();
      transportRef.current?.destroy();
    };
  }, []);

  // Demo mode: automated opponent turns for single-device testing
  useEffect(() => {
    if (!session || session.mode !== 'demo' || !gameState || !autoOpponents) return;
    if (gameState.street === 'idle' || gameState.street === 'showdown') return;
    if (!gameState.activePlayerId || gameState.activePlayerId === localPlayerId) return;

    const actorId = gameState.activePlayerId;
    const timer = window.setTimeout(() => {
      setGameState((prev) => {
        if (!prev || prev.activePlayerId !== actorId) return prev;
        const actor = prev.players.find((p) => p.id === actorId);
        if (!actor) return prev;
        const need = getCallAmount(prev, actorId);

        if (need === 0) {
          // Check or occasional small bet
          if (Math.random() < 0.25 && actor.stack > prev.settings.bigBlind * 2) {
            return applyAction(prev, {
              playerId: actorId,
              action: 'bet',
              amount: prev.settings.bigBlind * 2,
            });
          }
          return applyAction(prev, { playerId: actorId, action: 'check' });
        }
        // Call (or all-in call if short) so side pots are easy to experience
        if (need >= actor.stack) {
          return applyAction(prev, { playerId: actorId, action: 'allin' });
        }
        return applyAction(prev, { playerId: actorId, action: 'call' });
      });
    }, 650);

    return () => window.clearTimeout(timer);
  }, [session, gameState, localPlayerId]);

  const handleAction = (playerId: string, action: ActionType, amount?: number) => {
    if (!gameState || !session) return;
    if (session.mode === 'guest') {
      const idx = gameState.players.findIndex((p) => p.id === playerId);
      if (idx >= 0) {
        const bytes = transportRef.current?.sendActionIntent(idx, action, amount ?? 0) ?? 9;
        metricsRef.current?.recordAction(action === 'allin', bytes);
      }
      return;
    }

    const next = applyAction(gameState, { playerId, action, amount });
    metricsRef.current?.recordAction(action === 'allin', 9);
    setGameState(next);
    if (session.mode === 'host') broadcastHostState(next);
  };

  const handleHoverStaging = (amount: number) => {
    if (!gameState || !session || session.mode === 'demo') return;
    const idx = gameState.players.findIndex((p) => p.id === localPlayerId);
    if (idx >= 0) {
      transportRef.current?.sendChipHover(idx, amount);
    }
  };

  const mutateHostState = (fn: (s: GameState) => GameState) => {
    if (!gameState) return;
    const next = fn(gameState);
    setGameState(next);
    if (session?.mode === 'host') broadcastHostState(next);
  };

  if (!session || !gameState) {
    return <Lobby onStart={(cfg) => void handleStartSession(cfg)} />;
  }

  const triggerMultiAllInScenario = () => {
    let s = createInitialGameState('DEMO', [
      { id: 'p1', name: session?.playerName || 'You', isHost: true, stack: 2000 },
      { id: 'p2', name: 'Kenji', stack: 600 },
      { id: 'p3', name: 'Mika', stack: 1400 },
      { id: 'p4', name: 'Taro', stack: 2200 },
    ]);
    s = startNewHand(s);
    // Drive 3 players all-in so Main Pot + 2 Side Pots appear immediately
    let guard = 0;
    while (s.street !== 'showdown' && s.activePlayerId && guard < 10) {
      s = applyAction(s, { playerId: s.activePlayerId, action: 'allin' });
      guard++;
    }
    setLocalPlayerId('p1');
    setGameState(s);
    setDevOpen(false);
  };

  const resetDemoTable = () => {
    let s = createInitialGameState('DEMO', [
      { id: 'p1', name: session?.playerName || 'You', isHost: true, stack: 2000 },
      { id: 'p2', name: 'Kenji', stack: 1850 },
      { id: 'p3', name: 'Mika', stack: 2400 },
      { id: 'p4', name: 'Taro', stack: 950 },
    ]);
    s = startNewHand(s);
    setLocalPlayerId('p1');
    setGameState(s);
    setDevOpen(false);
  };

  return (
    <>
      <TableView
        state={gameState}
        localPlayerId={localPlayerId}
        sound={soundRef.current!}
        wakeLockActive={wakeLockActive}
        onAction={handleAction}
        onHoverStaging={handleHoverStaging}
        onResolveShowdown={(winners) => mutateHostState((s) => resolveShowdown(s, winners))}
        onStartNextHand={() => {
          metricsRef.current?.recordHand();
          mutateHostState((s) => startNewHand(s));
        }}
        onToggleBB={() =>
          mutateHostState((s) => updateSettings(s, { displayInBB: !s.settings.displayInBB }))
        }
        onOpenDrawer={() => setDrawerOpen(true)}
        onToggleDev={() => setDevOpen((v) => !v)}
      />

      <DevToolsPanel
        open={devOpen}
        onClose={() => setDevOpen(false)}
        state={gameState}
        localPlayerId={localPlayerId}
        autoOpponents={autoOpponents}
        metrics={metricsRef.current!.getSnapshot()}
        onSwitchSeat={(pid) => setLocalPlayerId(pid)}
        onToggleAutoOpponents={(enabled) => setAutoOpponents(enabled)}
        onTriggerMultiAllIn={triggerMultiAllInScenario}
        onAddMyStack={(amt) => mutateHostState((s) => rebuyPlayer(s, localPlayerId, amt))}
        onResetDemoTable={resetDemoTable}
        onDealNextHand={() => {
          metricsRef.current?.recordHand();
          mutateHostState((s) => startNewHand(s));
          setDevOpen(false);
        }}
      />

      <HostDrawer
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        state={gameState}
        metrics={metricsRef.current!.getSnapshot()}
        audioCtx={soundRef.current!.getContext()}
        onUndo={() => {
          metricsRef.current?.recordUndo();
          mutateHostState((s) => undoLastState(s));
        }}
        onAddPlayer={(name, stack) =>
          mutateHostState((s) => addLatePlayer(s, `p-${Date.now()}`, name, stack))
        }
        onToggleSitOut={(pid) => mutateHostState((s) => toggleSitOut(s, pid))}
        onRebuy={(pid, amt) => mutateHostState((s) => rebuyPlayer(s, pid, amt))}
        onUpdateSettings={(patch: Partial<TableSettings>) =>
          mutateHostState((s) => updateSettings(s, patch))
        }
        onStartNextHand={() => {
          metricsRef.current?.recordHand();
          mutateHostState((s) => startNewHand(s));
        }}
        onLeaveRoom={() => {
          transportRef.current?.destroy();
          setDrawerOpen(false);
          setSession(null);
          setGameState(null);
        }}
      />
    </>
  );
}
