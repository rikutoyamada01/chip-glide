import { useCallback, useEffect, useRef, useState } from 'react';
import {
  createInitialGameState,
  getValidActions,
  reduceGame,
  resolveActingControl,
} from './core/pokerEngine';
import type {
  ActionType,
  ChipSkinId,
  GameCommand,
  GameState,
  TableSettings,
  TransitionResult,
} from './core/types';
import { SoundEngine } from './audio/soundEngine';
import {
  WakeLockGuard,
  clearPersistedState,
  loadPersistedState,
  savePersistedState,
} from './net/iosResilience';
import { StarP2PTransport, type TransportStatus } from './net/p2pTransport';
import { parseGameSnapshot } from './net/protocol';
import { decodeSdpToken } from './net/sdpCodec';
import type { SonicBand } from './net/sonicPairing';
import { AppLogger, TelemetryService, type ConnectionMode } from './observability';
import { getChipSkin } from './render/chipSkins';
import type { RenderPerfSample } from './render/PokerTable3D';
import { DevToolsPanel } from './ui/DevToolsPanel';
import { HostDrawer, type DrawerSectionFocus } from './ui/HostDrawer';
import { Lobby, type LobbyStartConfig } from './ui/Lobby';
import { OfflineQrPairingSheet } from './ui/OfflineQrPairingSheet';
import { TableView } from './ui/TableView';

const TELEMETRY_ENDPOINT =
  (import.meta as unknown as { env?: { VITE_TELEMETRY_ENDPOINT?: string } }).env
    ?.VITE_TELEMETRY_ENDPOINT ?? null;

function getOrCreateGuestPeerId(roomCode: string): string {
  const key = `chip_glide_pid_${roomCode.toUpperCase()}`;
  try {
    const existing = sessionStorage.getItem(key);
    if (existing) return existing;
    const generated = `guest-${Math.random().toString(36).slice(2, 8)}`;
    sessionStorage.setItem(key, generated);
    return generated;
  } catch {
    return `guest-${Math.random().toString(36).slice(2, 8)}`;
  }
}

export function App() {
  const [session, setSession] = useState<LobbyStartConfig | null>(null);
  const [gameState, setGameState] = useState<GameState | null>(null);
  const [localPlayerId, setLocalPlayerId] = useState<string>('p1');
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerFocus, setDrawerFocus] = useState<DrawerSectionFocus>('top');
  const [offlineQrOpen, setOfflineQrOpen] = useState(false);
  const [devOpen, setDevOpen] = useState(false);
  const [autoOpponents, setAutoOpponents] = useState(true);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [soundMuted, setSoundMuted] = useState(false);
  const [toastMessage, setToastMessage] = useState<string | null>(null);
  const [transportStatus, setTransportStatus] = useState<TransportStatus>('disconnected');
  const [transportMode, setTransportMode] = useState<ConnectionMode>('demo');
  const [connectedPeerCount, setConnectedPeerCount] = useState(0);

  const soundRef = useRef<SoundEngine | null>(null);
  const wakeLockRef = useRef<WakeLockGuard | null>(null);
  const loggerRef = useRef<AppLogger | null>(null);
  const telemetryRef = useRef<TelemetryService | null>(null);
  const transportRef = useRef<StarP2PTransport | null>(null);
  const pendingGuestTransportRef = useRef<StarP2PTransport | null>(null);
  const stateRef = useRef<GameState | null>(null);
  const sessionRef = useRef<LobbyStartConfig | null>(null);
  const peerToPlayerRef = useRef<Map<string, string>>(new Map());
  const needsResyncRef = useRef<boolean>(false);
  const toastTimerRef = useRef<number | null>(null);

  if (!soundRef.current) soundRef.current = new SoundEngine();
  if (!wakeLockRef.current) wakeLockRef.current = new WakeLockGuard();
  if (!loggerRef.current) loggerRef.current = new AppLogger();
  if (!telemetryRef.current) {
    telemetryRef.current = new TelemetryService({ endpointUrl: TELEMETRY_ENDPOINT });
  }

  stateRef.current = gameState;
  sessionRef.current = session;

  const isHostAuthority = session?.mode === 'demo' || session?.mode === 'host';

  const showToast = useCallback((msg: string) => {
    setToastMessage(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastMessage(null);
      toastTimerRef.current = null;
    }, 2600);
  }, []);

  const broadcastHostState = useCallback((next: GameState, targetPeerId?: string) => {
    const { undoStack: _u, ...wireState } = next;
    const json = JSON.stringify(wireState);
    if (!targetPeerId) {
      const saved = savePersistedState(next.roomCode, json);
      if (!saved) {
        loggerRef.current?.warn('resilience', 'persist_state_failed', {
          stateVersion: next.stateVersion,
          bytes: json.length,
        });
      }
    }
    transportRef.current?.sendSnapshot(next.stateVersion, json, targetPeerId);
  }, []);

  /**
   * Single authoritative command dispatcher.
   * Reads & updates stateRef synchronously, records structured observability logs/metrics
   * (strictly PII-free), and triggers non-blocking telemetry flush only at hand/game boundaries.
   */
  const dispatchCommand = useCallback(
    (command: GameCommand, opts?: { allowGuestLocalSettings?: boolean }): TransitionResult | null => {
      const current = stateRef.current;
      const activeSession = sessionRef.current;
      if (!current || !activeSession) return null;

      const isGuest = activeSession.mode === 'guest';
      if (isGuest) {
        if (opts?.allowGuestLocalSettings && command.type === 'UPDATE_SETTINGS') {
          const { smallBlind: _sb, bigBlind: _bb, ...displayOnly } = command.patch;
          const next: GameState = {
            ...current,
            settings: { ...current.settings, ...displayOnly },
          };
          stateRef.current = next;
          setGameState(next);
          loggerRef.current?.debug('ui', 'guest_display_setting_updated');
          return { ok: true, state: next, command };
        }
        loggerRef.current?.warn('engine', 'guest_command_blocked', {
          commandType: command.type,
        });
        telemetryRef.current?.recordRejectedCommand(command.type, 'GUEST_FORBIDDEN');
        showToast('この操作はホスト端末のみ実行できます');
        return {
          ok: false,
          state: current,
          error: {
            code: 'NOT_ACTIVE_PLAYER',
            message: 'この操作はホスト端末のみ実行できます',
          },
        };
      }

      const prevStreet = current.street;
      const result = reduceGame(current, command, { now: Date.now() });
      if (!result.ok) {
        loggerRef.current?.warn('engine', 'command_rejected', {
          commandType: command.type,
          errorCode: result.error.code,
          street: current.street,
        });
        telemetryRef.current?.recordRejectedCommand(command.type, result.error.code);
        showToast(result.error.message);
        return result;
      }

      stateRef.current = result.state;
      setGameState(result.state);

      if (command.type === 'START_HAND') {
        telemetryRef.current?.recordHand();
        loggerRef.current?.info('engine', 'hand_started', {
          handNumber: result.state.handNumber,
          sb: result.state.settings.smallBlind,
          bb: result.state.settings.bigBlind,
          playerCount: result.state.players.length,
        });
      } else if (command.type === 'UNDO' || command.type === 'UNDO_TO_PLAYER_TURN') {
        telemetryRef.current?.recordUndo();
        loggerRef.current?.info('engine', 'state_undone', {
          commandType: command.type,
          street: result.state.street,
          remainingUndo: result.state.undoStack.length,
        });
      } else if (command.type === 'PLAYER_ACTION') {
        telemetryRef.current?.recordAction(command.intent.action, 9);
        loggerRef.current?.debug('engine', 'player_action_applied', {
          action: command.intent.action,
          street: result.state.street,
          stateVersion: result.state.stateVersion,
        });
      } else if (command.type === 'ABORT_HAND') {
        telemetryRef.current?.recordAbortHand();
        loggerRef.current?.info('engine', 'hand_aborted', {
          handNumber: result.state.handNumber,
        });
      } else if (command.type === 'UPDATE_BLINDS') {
        telemetryRef.current?.recordBlindsChange(
          command.smallBlind,
          command.bigBlind,
          Boolean(command.applyImmediately)
        );
        loggerRef.current?.info('engine', 'blinds_updated', {
          sb: command.smallBlind,
          bb: command.bigBlind,
          immediate: Boolean(command.applyImmediately),
        });
      } else if (command.type === 'END_GAME') {
        loggerRef.current?.info('engine', 'game_ended', {
          handsPlayed: result.state.handNumber,
        });
      }

      // Non-blocking telemetry flush ONLY at safe boundaries (hand complete or game end)
      if (prevStreet !== 'idle' && result.state.street === 'idle') {
        telemetryRef.current?.flush('hand_end');
      } else if (prevStreet !== 'ended' && result.state.street === 'ended') {
        telemetryRef.current?.flush('game_end');
      }

      if (activeSession.mode === 'host') {
        broadcastHostState(result.state);
      }
      return result;
    },
    [broadcastHostState, showToast]
  );

  const handleSonicPairingResult = useCallback((band: SonicBand, success: boolean) => {
    telemetryRef.current?.recordSonicPairing(band, success);
    if (success) {
      loggerRef.current?.info('net', 'sonic_pairing_succeeded', { band });
    } else {
      loggerRef.current?.warn('net', 'sonic_pairing_failed', { band });
    }
  }, []);

  const handleRenderPerfSample = useCallback((sample: RenderPerfSample) => {
    telemetryRef.current?.recordRenderSample(
      sample.avgFps,
      sample.avgWasmStepMs,
      sample.maxWasmStepMs,
      sample.frameCount
    );
    loggerRef.current?.debug('render', 'perf_sample', {
      avgFps: sample.avgFps,
      avgWasmStepMs: sample.avgWasmStepMs,
      maxWasmStepMs: sample.maxWasmStepMs,
      frames: sample.frameCount,
    });
  }, []);

  const handleWebGLContextLost = useCallback(() => {
    telemetryRef.current?.recordWebGLContextLost();
    loggerRef.current?.warn('render', 'webgl_context_lost');
  }, []);

  const handleWebGLContextRestored = useCallback(() => {
    loggerRef.current?.info('render', 'webgl_context_restored');
  }, []);

  const handleWasmInitResult = useCallback((ok: boolean) => {
    if (ok) {
      loggerRef.current?.info('render', 'wasm_initialized');
    } else {
      loggerRef.current?.warn('render', 'wasm_init_failed');
    }
  }, []);

  const handleStartSession = async (config: LobbyStartConfig) => {
    soundRef.current?.unlock();
    const locked = await wakeLockRef.current!.acquire();
    setWakeLockActive(locked);
    telemetryRef.current?.reset();
    telemetryRef.current?.update({
      connectionMode: config.mode === 'demo' ? 'demo' : 'broadcast-local',
      pairingMethod: config.pairingMethod ?? (config.mode === 'demo' ? 'demo' : 'code'),
      wakeLockActive: locked,
    });
    loggerRef.current?.info('ui', 'session_started', {
      mode: config.mode,
      pairingMethod: config.pairingMethod ?? (config.mode === 'demo' ? 'demo' : 'code'),
      wakeLockActive: locked,
      sb: config.smallBlind,
      bb: config.bigBlind,
    });
    if (!locked) {
      loggerRef.current?.warn('resilience', 'wakelock_unavailable');
    }

    setDrawerOpen(false);
    setDevOpen(false);
    setAutoOpponents(true);
    setToastMessage(null);
    setSession(config);
    sessionRef.current = config;

    if (config.mode === 'demo') {
      setLocalPlayerId('p1');
      setTransportMode('demo');
      setTransportStatus('connected');
      setConnectedPeerCount(0);
      const base = createInitialGameState(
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
      const started = reduceGame(base, { type: 'START_HAND' }, { now: Date.now() }).state;
      telemetryRef.current?.recordHand();
      stateRef.current = started;
      setGameState(started);
      return;
    }

    const isHost = config.mode === 'host';
    const myId = isHost ? 'host-1' : getOrCreateGuestPeerId(config.roomCode);
    setLocalPlayerId(myId);
    needsResyncRef.current = !isHost;
    setTransportStatus('connecting');
    setTransportMode('broadcast-local');
    setConnectedPeerCount(0);

    peerToPlayerRef.current.clear();
    transportRef.current?.destroy();
    const transport = new StarP2PTransport(
      config.roomCode,
      isHost,
      {
        onTransportModeChange: (mode) => {
          setTransportMode(mode);
          telemetryRef.current?.update({ connectionMode: mode });
          loggerRef.current?.info('net', 'transport_mode_changed', { mode });
        },
        onStatusChange: (status) => {
          setTransportStatus(status);
          loggerRef.current?.info('net', 'transport_status_changed', { status });
          if (status === 'reconnecting') {
            if (!isHost) {
              needsResyncRef.current = true;
            }
            telemetryRef.current?.recordDisconnect();
          }
        },
        onPeerOpen: (peerId) => {
          setConnectedPeerCount(transport.getConnectedPeerCount());
          loggerRef.current?.info('net', 'peer_channel_opened', {
            connectedPeers: transport.getConnectedPeerCount(),
          });
          if (!isHost) {
            transport.sendJoinRequest(myId, config.playerName);
          } else {
            const cur = stateRef.current;
            const playerId = peerToPlayerRef.current.get(peerId) ?? peerId;
            if (cur) {
              const target = cur.players.find((p) => p.id === playerId);
              if (target) {
                if (!target.isConnected) {
                  const res = reduceGame(
                    cur,
                    { type: 'SET_PLAYER_CONNECTED', playerId, isConnected: true },
                    { now: Date.now() }
                  );
                  if (res.ok) {
                    stateRef.current = res.state;
                    setGameState(res.state);
                    broadcastHostState(res.state);
                    return;
                  }
                }
                broadcastHostState(cur, peerId);
              }
            }
          }
        },
        onPeerClose: (peerId) => {
          setConnectedPeerCount(transport.getConnectedPeerCount());
          if (!isHost) return;
          const cur = stateRef.current;
          const playerId = peerToPlayerRef.current.get(peerId) ?? peerId;
          if (!cur || transport.isPeerConnected(peerId)) return;
          const target = cur.players.find((p) => p.id === playerId);
          if (target && target.isConnected) {
            const res = reduceGame(
              cur,
              { type: 'SET_PLAYER_CONNECTED', playerId, isConnected: false },
              { now: Date.now() }
            );
            if (res.ok) {
              loggerRef.current?.info('net', 'peer_disconnected_proxy_enabled', {
                connectedPeers: transport.getConnectedPeerCount(),
              });
              stateRef.current = res.state;
              setGameState(res.state);
              broadcastHostState(res.state);
            }
          }
        },
        onReconnectComplete: (durationMs) => {
          telemetryRef.current?.recordReconnect(durationMs);
          loggerRef.current?.info('net', 'transport_reconnected', {
            durationMs: Math.round(durationMs),
          });
        },
        onPacketDecodeError: (byteLength) => {
          loggerRef.current?.warn('net', 'packet_decode_failed', { byteLength });
        },
        onRttUpdate: (rttMs) => telemetryRef.current?.recordRtt(rttMs),
        onPacket: (pkt, byteLength, fromPeerId) => {
          const cur = stateRef.current;
          if (isHost && cur) {
            if (pkt.type === 'join_req') {
              if (fromPeerId && fromPeerId !== 'local-bc') {
                peerToPlayerRef.current.set(fromPeerId, pkt.playerId);
              }
              const existingPlayer = cur.players.find((p) => p.id === pkt.playerId);
              if (existingPlayer) {
                loggerRef.current?.info('net', 'guest_rejoined', {
                  playerCount: cur.players.length,
                });
                if (!existingPlayer.isConnected) {
                  const res = reduceGame(
                    cur,
                    { type: 'SET_PLAYER_CONNECTED', playerId: existingPlayer.id, isConnected: true },
                    { now: Date.now() }
                  );
                  if (res.ok) {
                    stateRef.current = res.state;
                    setGameState(res.state);
                    broadcastHostState(res.state);
                    return;
                  }
                }
                broadcastHostState(cur, fromPeerId);
                return;
              }
              const res = reduceGame(
                cur,
                { type: 'ADD_PLAYER', id: pkt.playerId, name: pkt.playerName, isConnected: true },
                { now: Date.now() }
              );
              if (res.ok) {
                loggerRef.current?.info('net', 'guest_joined', {
                  playerCount: res.state.players.length,
                });
                stateRef.current = res.state;
                setGameState(res.state);
                broadcastHostState(res.state);
              }
            } else if (pkt.type === 'action_intent') {
              const pl = cur.players[pkt.playerIndex];
              if (pl) {
                const res = reduceGame(
                  cur,
                  {
                    type: 'PLAYER_ACTION',
                    intent: {
                      playerId: pl.id,
                      action: pkt.action,
                      amount: pkt.amount > 0 ? pkt.amount : undefined,
                    },
                  },
                  { now: Date.now() }
                );
                if (res.ok) {
                  telemetryRef.current?.recordAction(pkt.action, byteLength);
                  stateRef.current = res.state;
                  setGameState(res.state);
                  broadcastHostState(res.state);
                } else {
                  telemetryRef.current?.recordRejectedCommand('PLAYER_ACTION', res.error.code);
                  loggerRef.current?.warn('net', 'remote_action_rejected', {
                    action: pkt.action,
                    errorCode: res.error.code,
                  });
                }
              }
            } else if (pkt.type === 'chip_hover') {
              const pl = cur.players[pkt.playerIndex];
              if (pl) {
                const next: GameState = {
                  ...cur,
                  players: cur.players.map((p) =>
                    p.id === pl.id ? { ...p, hoveringChips: pkt.amount } : p
                  ),
                };
                stateRef.current = next;
                setGameState(next);
              }
            }
          } else if (!isHost && pkt.type === 'snapshot_sync') {
            const parsed = parseGameSnapshot(pkt.json);
            if (!parsed) {
              loggerRef.current?.warn('net', 'snapshot_parse_failed', { byteLength });
              return;
            }
            const allowSameVersionResync = needsResyncRef.current;
            if (
              cur &&
              cur.roomCode === parsed.roomCode &&
              (allowSameVersionResync
                ? parsed.stateVersion < cur.stateVersion
                : parsed.stateVersion <= cur.stateVersion)
            ) {
              loggerRef.current?.debug('net', 'stale_snapshot_ignored', {
                incomingVersion: parsed.stateVersion,
                currentVersion: cur.stateVersion,
              });
              return;
            }
            needsResyncRef.current = false;
            // Preserve guest's own display preferences across snapshots
            const mergedSettings: TableSettings = cur
              ? {
                  ...parsed.settings,
                  displayInBB: cur.settings.displayInBB,
                  showAllStacks: cur.settings.showAllStacks,
                  themeId: cur.settings.themeId,
                  chipSkinId: cur.settings.chipSkinId,
                  tableSkinId: cur.settings.tableSkinId,
                }
              : parsed.settings;
            const synced: GameState = { ...parsed, settings: mergedSettings, undoStack: [] };
            stateRef.current = synced;
            setGameState(synced);
          }
        },
      },
      myId
    );

    transportRef.current = transport;

    if (isHost) {
      const saved = loadPersistedState(config.roomCode);
      const parsed = saved ? parseGameSnapshot(saved) : null;
      if (parsed && parsed.street !== 'ended') {
        loggerRef.current?.info('resilience', 'host_state_restored', {
          stateVersion: parsed.stateVersion,
          handNumber: parsed.handNumber,
        });
        const restored: GameState = {
          ...parsed,
          players: parsed.players.map((p) => ({
            ...p,
            isConnected: p.id === myId ? true : false,
          })),
          undoStack: [],
        };
        stateRef.current = restored;
        setGameState(restored);
      } else {
        const initial = createInitialGameState(
          config.roomCode,
          [{ id: myId, name: config.playerName, isHost: true, stack: config.initialStack }],
          {
            initialStack: config.initialStack,
            smallBlind: config.smallBlind,
            bigBlind: config.bigBlind,
          }
        );
        stateRef.current = initial;
        setGameState(initial);
      }
      await transport.connect();
      if (stateRef.current) {
        broadcastHostState(stateRef.current);
      }
    } else {
      const placeholder: GameState = {
        ...createInitialGameState(config.roomCode, [
          { id: myId, name: config.playerName, stack: config.initialStack },
        ]),
        stateVersion: 0,
      };
      stateRef.current = placeholder;
      setGameState(placeholder);
      await transport.connect();
      if (transport.getTransportMode() === 'broadcast-local') {
        transport.sendJoinRequest(myId, config.playerName);
      }
    }
  };

  // Visibility wake lock listener + iOS Safari / network reconnect + non-blocking telemetry flush
  useEffect(() => {
    const detachVis = wakeLockRef.current?.attachVisibilityListener((acquired) => {
      setWakeLockActive(acquired);
      telemetryRef.current?.update({ wakeLockActive: acquired });
      loggerRef.current?.info('resilience', 'wakelock_reacquired', { acquired });
    });
    const onVisibility = () => {
      if (document.visibilityState === 'hidden') {
        telemetryRef.current?.flush('background');
      } else if (document.visibilityState === 'visible') {
        transportRef.current?.handleNetworkResume();
      }
    };
    const onOnline = () => {
      loggerRef.current?.info('net', 'browser_online_resumed');
      transportRef.current?.handleNetworkResume();
    };
    const onUnload = () => telemetryRef.current?.flush('pagehide');
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    window.addEventListener('pagehide', onUnload);

    // Expose PII-free network diagnostics API for automated emulator & E2E verification
    const win = window as unknown as {
      __chipGlideNet?: {
        getTransportStats: () => Promise<unknown>;
        getTelemetry: () => unknown;
        simulateDrop: () => void;
        triggerResume: () => void;
      };
    };
    win.__chipGlideNet = {
      getTransportStats: () =>
        transportRef.current
          ? transportRef.current.getConnectionStats()
          : Promise.resolve(null),
      getTelemetry: () => telemetryRef.current?.getSnapshot() ?? null,
      simulateDrop: () => transportRef.current?.forceDropPeersForRecoveryTest(),
      triggerResume: () => transportRef.current?.handleNetworkResume(),
    };

    // Support direct ?mode=demo entry from Product HP CTA (one-time)
    const params = new URLSearchParams(window.location.search);
    if (params.get('mode') === 'demo' && !sessionRef.current) {
      window.history.replaceState({}, '', window.location.pathname);
      void handleStartSession({
        mode: 'demo',
        playerName: 'You',
        roomCode: 'DEMO',
        initialStack: 2000,
        smallBlind: 10,
        bigBlind: 20,
        pairingMethod: 'demo',
      });
    }

    return () => {
      detachVis?.();
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
      window.removeEventListener('pagehide', onUnload);
      delete win.__chipGlideNet;
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
      void wakeLockRef.current?.release();
      transportRef.current?.destroy();
    };
  }, []);

  // Demo mode: automated opponent turns (paused while management drawer or DevTools is open!)
  useEffect(() => {
    if (!session || session.mode !== 'demo' || !gameState || !autoOpponents) return;
    if (drawerOpen || devOpen) return;
    if (
      gameState.street === 'idle' ||
      gameState.street === 'showdown' ||
      gameState.street === 'ended'
    ) {
      return;
    }
    if (!gameState.activePlayerId || gameState.activePlayerId === localPlayerId) return;

    const actorId = gameState.activePlayerId;
    const timer = window.setTimeout(() => {
      const prev = stateRef.current;
      if (!prev || prev.activePlayerId !== actorId) return;
      const valid = getValidActions(prev, actorId);
      if (!valid.canFold) return;

      if (valid.canCheck) {
        if (
          valid.canBetOrRaise &&
          Math.random() < 0.22 &&
          valid.maxBetOrRaiseTotal >= valid.minBetOrRaiseTotal * 2
        ) {
          dispatchCommand({
            type: 'PLAYER_ACTION',
            intent: {
              playerId: actorId,
              action: 'bet',
              amount: valid.minBetOrRaiseTotal,
            },
          });
          return;
        }
        dispatchCommand({
          type: 'PLAYER_ACTION',
          intent: { playerId: actorId, action: 'check' },
        });
        return;
      }

      dispatchCommand({
        type: 'PLAYER_ACTION',
        intent: { playerId: actorId, action: 'call' },
      });
    }, 650);

    return () => window.clearTimeout(timer);
  }, [session, gameState, localPlayerId, autoOpponents, drawerOpen, devOpen, dispatchCommand]);

  const handleAction = useCallback(
    (playerId: string, action: ActionType, amount?: number) => {
      const cur = stateRef.current;
      const activeSession = sessionRef.current;
      if (!cur || !activeSession) return;

      if (activeSession.mode === 'guest') {
        const idx = cur.players.findIndex((p) => p.id === playerId);
        if (idx >= 0) {
          const bytes = transportRef.current?.sendActionIntent(idx, action, amount ?? 0) ?? 9;
          telemetryRef.current?.recordAction(action, bytes);
        }
        return;
      }

      if (activeSession.mode === 'host') {
        const control = resolveActingControl(cur, localPlayerId, 'host');
        if (control.actingPlayerId !== playerId) {
          loggerRef.current?.warn('engine', 'host_action_blocked_connected_guest', {
            action,
          });
          telemetryRef.current?.recordRejectedCommand('PLAYER_ACTION', 'NOT_ACTIVE_PLAYER');
          showToast('接続中のプレイヤーのターンは本人の端末から操作します');
          return;
        }
      }

      dispatchCommand({
        type: 'PLAYER_ACTION',
        intent: { playerId, action, amount },
      });
    },
    [dispatchCommand, localPlayerId, showToast]
  );

  const handleHoverStaging = useCallback(
    (amount: number) => {
      const cur = stateRef.current;
      const activeSession = sessionRef.current;
      if (!cur || !activeSession || activeSession.mode === 'demo') return;
      const targetId =
        activeSession.mode === 'host'
          ? (resolveActingControl(cur, localPlayerId, 'host').actingPlayerId ?? localPlayerId)
          : localPlayerId;
      const idx = cur.players.findIndex((p) => p.id === targetId);
      if (idx >= 0) {
        transportRef.current?.sendChipHover(idx, amount);
      }
    },
    [localPlayerId]
  );

  const handleLeaveRoom = useCallback((clearSaved = true) => {
    const cur = stateRef.current;
    loggerRef.current?.info('ui', 'session_left', {
      handsPlayed: cur?.handNumber ?? 0,
    });
    if (clearSaved && cur) {
      clearPersistedState(cur.roomCode);
    }
    telemetryRef.current?.flush('game_end');
    telemetryRef.current?.reset();
    peerToPlayerRef.current.clear();
    pendingGuestTransportRef.current?.destroy();
    pendingGuestTransportRef.current = null;
    transportRef.current?.destroy();
    transportRef.current = null;
    void wakeLockRef.current?.release();
    setWakeLockActive(false);
    setTransportStatus('disconnected');
    setTransportMode('demo');
    setConnectedPeerCount(0);
    setDrawerOpen(false);
    setOfflineQrOpen(false);
    setDevOpen(false);
    setAutoOpponents(true);
    setToastMessage(null);
    stateRef.current = null;
    sessionRef.current = null;
    setSession(null);
    setGameState(null);
  }, []);

  const handleCreateOfflineOffer = useCallback(async (): Promise<{
    peerId: string;
    token: string;
  }> => {
    const transport = transportRef.current;
    if (!transport) {
      throw new Error('通信の準備ができていません');
    }
    const peerId = `offline-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 5)}`;
    const token = await transport.createWebRTCOffer(peerId);
    loggerRef.current?.info('net', 'offline_qr_offer_created');
    return { peerId, token };
  }, []);

  const handleCompleteOfflineAnswer = useCallback(
    async (peerId: string, answerToken: string): Promise<void> => {
      const transport = transportRef.current;
      if (!transport) {
        throw new Error('通信の準備ができていません');
      }
      await transport.completeWebRTCAnswer(peerId, answerToken);
      loggerRef.current?.info('net', 'offline_qr_answer_applied');
    },
    []
  );

  const handleCancelGuestOfflineOffer = useCallback(() => {
    if (pendingGuestTransportRef.current && pendingGuestTransportRef.current !== transportRef.current) {
      pendingGuestTransportRef.current.destroy();
    }
    pendingGuestTransportRef.current = null;
  }, []);

  const handleGuestAcceptOfflineOffer = useCallback(
    async (offerToken: string, guestName: string): Promise<string> => {
      const decoded = await decodeSdpToken(offerToken);
      if (decoded.type !== 'offer') {
        throw new Error('ホストの招待コードではありません');
      }
      const roomCode = decoded.roomCode ?? 'OFFL';
      const cleanName = guestName.trim() || 'Guest';

      soundRef.current?.unlock();
      const locked = await wakeLockRef.current!.acquire();
      setWakeLockActive(locked);

      const myId = getOrCreateGuestPeerId(roomCode);
      const guestConfig: LobbyStartConfig = {
        mode: 'guest',
        playerName: cleanName,
        roomCode,
        initialStack: 2000,
        smallBlind: 10,
        bigBlind: 20,
        pairingMethod: 'offline-qr',
      };

      pendingGuestTransportRef.current?.destroy();
      const transport = new StarP2PTransport(
        roomCode,
        false,
        {
          onTransportModeChange: (mode) => {
            setTransportMode(mode);
            telemetryRef.current?.update({ connectionMode: mode });
            loggerRef.current?.info('net', 'transport_mode_changed', { mode });
          },
          onStatusChange: (status) => {
            setTransportStatus(status);
            loggerRef.current?.info('net', 'transport_status_changed', { status });
            if (status === 'reconnecting') {
              needsResyncRef.current = true;
              telemetryRef.current?.recordDisconnect();
            }
          },
          onPeerOpen: () => {
            setConnectedPeerCount(transport.getConnectedPeerCount());
            transportRef.current = transport;
            pendingGuestTransportRef.current = null;
            telemetryRef.current?.reset();
            telemetryRef.current?.update({
              connectionMode: 'webrtc-p2p',
              pairingMethod: 'offline-qr',
              wakeLockActive: locked,
            });
            loggerRef.current?.info('net', 'offline_qr_guest_connected');
            setLocalPlayerId(myId);
            needsResyncRef.current = true;
            setSession(guestConfig);
            sessionRef.current = guestConfig;
            if (!stateRef.current) {
              const placeholder: GameState = {
                ...createInitialGameState(roomCode, [{ id: myId, name: cleanName, stack: 2000 }]),
                stateVersion: 0,
              };
              stateRef.current = placeholder;
              setGameState(placeholder);
            }
            transport.sendJoinRequest(myId, cleanName);
          },
          onPeerClose: () => {
            setConnectedPeerCount(transport.getConnectedPeerCount());
          },
          onReconnectComplete: (durationMs) => {
            telemetryRef.current?.recordReconnect(durationMs);
          },
          onPacketDecodeError: (byteLength) => {
            loggerRef.current?.warn('net', 'packet_decode_failed', { byteLength });
          },
          onRttUpdate: (rttMs) => telemetryRef.current?.recordRtt(rttMs),
          onPacket: (pkt, byteLength) => {
            if (pkt.type !== 'snapshot_sync') return;
            const parsed = parseGameSnapshot(pkt.json);
            if (!parsed) {
              loggerRef.current?.warn('net', 'snapshot_parse_failed', { byteLength });
              return;
            }
            const cur = stateRef.current;
            const allowSameVersionResync = needsResyncRef.current;
            if (
              cur &&
              cur.roomCode === parsed.roomCode &&
              (allowSameVersionResync
                ? parsed.stateVersion < cur.stateVersion
                : parsed.stateVersion <= cur.stateVersion)
            ) {
              return;
            }
            needsResyncRef.current = false;
            const mergedSettings: TableSettings = cur
              ? {
                  ...parsed.settings,
                  displayInBB: cur.settings.displayInBB,
                  showAllStacks: cur.settings.showAllStacks,
                  themeId: cur.settings.themeId,
                  chipSkinId: cur.settings.chipSkinId,
                  tableSkinId: cur.settings.tableSkinId,
                }
              : parsed.settings;
            const synced: GameState = { ...parsed, settings: mergedSettings, undoStack: [] };
            stateRef.current = synced;
            setGameState(synced);
          },
        },
        myId,
        {
          signalingUrl: null,
          rtdbBaseUrl: null,
          disableLocalBroadcast: true,
        }
      );

      pendingGuestTransportRef.current = transport;
      const answerToken = await transport.acceptWebRTCOffer('host-1', offerToken);
      loggerRef.current?.info('net', 'offline_qr_answer_created');
      return answerToken;
    },
    []
  );

  const openDrawer = useCallback((focus: DrawerSectionFocus = 'top') => {
    setDrawerFocus(focus);
    setDrawerOpen(true);
  }, []);

  const buildDiagnosticJson = useCallback(() => {
    const report = telemetryRef.current!.buildDiagnosticReport(loggerRef.current!);
    return JSON.stringify(report, null, 2);
  }, []);

  if (!session || !gameState) {
    return (
      <Lobby
        onStart={(cfg) => void handleStartSession(cfg)}
        onSonicPairingResult={handleSonicPairingResult}
        onAcceptOfflineOffer={handleGuestAcceptOfflineOffer}
        onCancelOfflineOffer={handleCancelGuestOfflineOffer}
      />
    );
  }

  const triggerMultiAllInScenario = () => {
    let s = createInitialGameState(
      gameState.roomCode,
      [
        { id: 'p1', name: session.playerName || 'You', isHost: true, stack: 2000 },
        { id: 'p2', name: 'Kenji', stack: 600 },
        { id: 'p3', name: 'Mika', stack: 1400 },
        { id: 'p4', name: 'Taro', stack: 2200 },
      ],
      {
        smallBlind: gameState.settings.smallBlind,
        bigBlind: gameState.settings.bigBlind,
      }
    );
    s = reduceGame(s, { type: 'START_HAND' }, { now: Date.now() }).state;
    let guard = 0;
    while (s.street !== 'showdown' && s.activePlayerId && guard < 10) {
      s = reduceGame(
        s,
        { type: 'PLAYER_ACTION', intent: { playerId: s.activePlayerId, action: 'allin' } },
        { now: Date.now() }
      ).state;
      guard++;
    }
    loggerRef.current?.info('ui', 'dev_multi_allin_triggered');
    setLocalPlayerId('p1');
    stateRef.current = s;
    setGameState(s);
    if (session.mode === 'host') broadcastHostState(s);
    setDevOpen(false);
  };

  const resetDemoTable = () => {
    const base = createInitialGameState(
      gameState.roomCode,
      [
        { id: 'p1', name: session.playerName || 'You', isHost: true, stack: 2000 },
        { id: 'p2', name: 'Kenji', stack: 1850 },
        { id: 'p3', name: 'Mika', stack: 2400 },
        { id: 'p4', name: 'Taro', stack: 950 },
      ],
      {
        smallBlind: gameState.settings.smallBlind,
        bigBlind: gameState.settings.bigBlind,
      }
    );
    const s = reduceGame(base, { type: 'START_HAND' }, { now: Date.now() }).state;
    loggerRef.current?.info('ui', 'demo_table_reset');
    setLocalPlayerId('p1');
    stateRef.current = s;
    setGameState(s);
    if (session.mode === 'host') broadcastHostState(s);
    setDevOpen(false);
  };

  const dealNextHandCleanly = () => {
    const cur = stateRef.current;
    if (!cur) return;
    if (cur.street === 'ended') {
      dispatchCommand({ type: 'REOPEN_GAME' });
    } else if (cur.street !== 'idle') {
      const aborted = dispatchCommand({ type: 'ABORT_HAND' });
      if (!aborted?.ok) return;
    }
    dispatchCommand({ type: 'START_HAND' });
    setDevOpen(false);
  };

  return (
    <>
      <TableView
        state={gameState}
        sessionMode={session.mode}
        localPlayerId={localPlayerId}
        isHostAuthority={isHostAuthority}
        sound={soundRef.current!}
        wakeLockActive={wakeLockActive}
        transportStatus={transportStatus}
        transportMode={transportMode}
        connectedPeerCount={connectedPeerCount}
        toastMessage={toastMessage}
        onAction={handleAction}
        onHoverStaging={handleHoverStaging}
        onResolveShowdown={(winnersByPotId) =>
          dispatchCommand({ type: 'RESOLVE_SHOWDOWN', winnersByPotId })
        }
        onStartNextHand={() => dispatchCommand({ type: 'START_HAND' })}
        onUndo={() => dispatchCommand({ type: 'UNDO' })}
        onReopenGame={() => dispatchCommand({ type: 'REOPEN_GAME' })}
        onResetMatch={resetDemoTable}
        onLeaveRoom={() => handleLeaveRoom(true)}
        onToggleBB={() =>
          dispatchCommand(
            {
              type: 'UPDATE_SETTINGS',
              patch: { displayInBB: !gameState.settings.displayInBB },
            },
            { allowGuestLocalSettings: true }
          )
        }
        onOpenDrawer={(focus) => openDrawer(focus)}
        onOpenOfflineQr={session.mode === 'host' ? () => setOfflineQrOpen(true) : undefined}
        onToggleDev={() => setDevOpen((v) => !v)}
        onRenderPerfSample={handleRenderPerfSample}
        onWebGLContextLost={handleWebGLContextLost}
        onWebGLContextRestored={handleWebGLContextRestored}
        onWasmInitResult={handleWasmInitResult}
      />

      {session.mode === 'demo' && (
        <DevToolsPanel
          open={devOpen}
          onClose={() => setDevOpen(false)}
          state={gameState}
          localPlayerId={localPlayerId}
          autoOpponents={autoOpponents}
          metrics={telemetryRef.current!.getSnapshot()}
          recentLogs={loggerRef.current!.getEntries(12)}
          onSwitchSeat={(pid) => setLocalPlayerId(pid)}
          onToggleAutoOpponents={(enabled) => setAutoOpponents(enabled)}
          onTriggerMultiAllIn={triggerMultiAllInScenario}
          onAddMyStack={(amt) =>
            dispatchCommand({ type: 'REBUY_PLAYER', playerId: localPlayerId, amount: amt })
          }
          onResetDemoTable={resetDemoTable}
          onDealNextHand={dealNextHandCleanly}
        />
      )}

      <HostDrawer
        open={drawerOpen}
        focusSection={drawerFocus}
        onClose={() => setDrawerOpen(false)}
        state={gameState}
        sessionMode={session.mode}
        localPlayerId={localPlayerId}
        autoOpponents={autoOpponents}
        metrics={telemetryRef.current!.getSnapshot()}
        audioCtx={soundRef.current!.getContext()}
        onDispatch={dispatchCommand}
        soundMuted={soundMuted}
        onToggleSoundMuted={(muted: boolean) => {
          setSoundMuted(muted);
          soundRef.current?.setMuted(muted);
        }}
        onPreviewChipSkinSound={(skinId: ChipSkinId) => {
          const sound = soundRef.current;
          if (!sound) return;
          sound.setChipAcousticProfile(getChipSkin(skinId).acoustics);
          sound.playSkinPreview();
        }}
        onSonicPairingResult={handleSonicPairingResult}
        onOpenOfflineQr={
          session.mode === 'host'
            ? () => {
                setDrawerOpen(false);
                setOfflineQrOpen(true);
              }
            : undefined
        }
        onBuildDiagnosticJson={buildDiagnosticJson}
        onLeaveRoom={() => handleLeaveRoom(true)}
      />

      {session.mode === 'host' && (
        <OfflineQrPairingSheet
          mode="host"
          open={offlineQrOpen}
          onClose={() => setOfflineQrOpen(false)}
          onCreateOffer={handleCreateOfflineOffer}
          onCompleteAnswer={handleCompleteOfflineAnswer}
        />
      )}
    </>
  );
}
