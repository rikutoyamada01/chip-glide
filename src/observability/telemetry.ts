import type { ActionType } from '../core/types';
import type { AppLogger, StructuredLogEntry } from './logger';
import {
  MAX_BEACON_BYTES,
  MAX_TELEMETRY_EVENTS,
  OBSERVABILITY_SCHEMA_VERSION,
  detectPlatform,
  sanitizeMeta,
  type LogDomain,
  type PlatformTag,
  type SanitizedMeta,
} from './policy';

export type ConnectionMode = 'demo' | 'broadcast-local' | 'webrtc-p2p';
export type PairingMethod =
  | 'demo'
  | 'code'
  | 'qr'
  | 'offline-qr'
  | 'sonic-chime'
  | 'sonic-ultrasound';
export type FlushReason = 'hand_end' | 'game_end' | 'background' | 'pagehide' | 'manual';

export interface SessionMetrics {
  connectionMode: ConnectionMode;
  pairingMethod: PairingMethod;
  sonicAttempts: number;
  sonicSuccesses: number;
  handsPlayed: number;
  actionsCount: number;
  actionCounts: Record<ActionType, number>;
  allInCount: number;
  undoCount: number;
  abortHandCount: number;
  blindsChangeCount: number;
  rejectedCommandCount: number;
  disconnectCount: number;
  reconnectCount: number;
  lastReconnectMs: number;
  avgReconnectMs: number;
  wakeLockActive: boolean;
  avgRttMs: number;
  lastPacketBytes: number;
  avgFps: number;
  avgWasmStepMs: number;
  maxWasmStepMs: number;
  sampledFrames: number;
  webglContextLostCount: number;
}

export interface TelemetryEvent {
  ts: number;
  domain: LogDomain;
  event: string;
  meta?: SanitizedMeta;
}

export interface DiagnosticReport {
  schemaVersion: number;
  exportedAt: string;
  platform: PlatformTag;
  metrics: SessionMetrics;
  recentLogs: StructuredLogEntry[];
}

export interface TelemetryOptions {
  endpointUrl?: string | null;
  now?: () => number;
  platform?: PlatformTag;
  maxEvents?: number;
}

function createEmptyMetrics(): SessionMetrics {
  return {
    connectionMode: 'demo',
    pairingMethod: 'demo',
    sonicAttempts: 0,
    sonicSuccesses: 0,
    handsPlayed: 0,
    actionsCount: 0,
    actionCounts: {
      fold: 0,
      check: 0,
      call: 0,
      bet: 0,
      raise: 0,
      allin: 0,
    },
    allInCount: 0,
    undoCount: 0,
    abortHandCount: 0,
    blindsChangeCount: 0,
    rejectedCommandCount: 0,
    disconnectCount: 0,
    reconnectCount: 0,
    lastReconnectMs: 0,
    avgReconnectMs: 0,
    wakeLockActive: false,
    avgRttMs: 0,
    lastPacketBytes: 0,
    avgFps: 0,
    avgWasmStepMs: 0,
    maxWasmStepMs: 0,
    sampledFrames: 0,
    webglContextLostCount: 0,
  };
}

/**
 * Lightweight, non-blocking client telemetry & metrics aggregator.
 * - Zero hot-path allocations or network calls during active gameplay
 * - True rolling averages for RTT, reconnect latency, active FPS, and WASM step duration
 * - Strictly PII-free, bounded event queue flushed only at safe lifecycle boundaries via sendBeacon
 */
export class TelemetryService {
  private metrics: SessionMetrics = createEmptyMetrics();
  private events: TelemetryEvent[] = [];
  private endpointUrl: string | null;
  private nowFn: () => number;
  private platform: PlatformTag;
  private maxEvents: number;

  // Rolling average accumulators
  private rttSum = 0;
  private rttCount = 0;
  private reconnectSum = 0;
  private reconnectDurationCount = 0;
  private fpsWeightedSum = 0;
  private wasmWeightedSum = 0;

  constructor(options: TelemetryOptions | string = {}) {
    if (typeof options === 'string') {
      this.endpointUrl = options;
      this.nowFn = () => Date.now();
      this.platform = detectPlatform();
      this.maxEvents = MAX_TELEMETRY_EVENTS;
    } else {
      this.endpointUrl = options.endpointUrl ?? null;
      this.nowFn = options.now ?? (() => Date.now());
      this.platform = options.platform ?? detectPlatform();
      this.maxEvents = Math.max(10, options.maxEvents ?? MAX_TELEMETRY_EVENTS);
    }
  }

  public reset(): void {
    this.metrics = createEmptyMetrics();
    this.events = [];
    this.rttSum = 0;
    this.rttCount = 0;
    this.reconnectSum = 0;
    this.reconnectDurationCount = 0;
    this.fpsWeightedSum = 0;
    this.wasmWeightedSum = 0;
  }

  public update(patch: Partial<SessionMetrics>): void {
    this.metrics = { ...this.metrics, ...patch };
  }

  public recordEvent(
    domain: LogDomain,
    event: string,
    meta?: Record<string, unknown>
  ): void {
    const sanitized = sanitizeMeta(meta);
    this.events.push({
      ts: this.nowFn(),
      domain,
      event,
      ...(sanitized ? { meta: sanitized } : {}),
    });
    if (this.events.length > this.maxEvents) {
      this.events.splice(0, this.events.length - this.maxEvents);
    }
  }

  public recordAction(actionOrIsAllIn: ActionType | boolean, packetBytes = 9): void {
    this.metrics.actionsCount += 1;
    this.metrics.lastPacketBytes = packetBytes;
    if (typeof actionOrIsAllIn === 'boolean') {
      if (actionOrIsAllIn) {
        this.metrics.allInCount += 1;
        this.metrics.actionCounts.allin += 1;
      }
      return;
    }
    this.metrics.actionCounts[actionOrIsAllIn] += 1;
    if (actionOrIsAllIn === 'allin') {
      this.metrics.allInCount += 1;
    }
  }

  public recordHand(): void {
    this.metrics.handsPlayed += 1;
    this.recordEvent('engine', 'hand_started', { handCount: this.metrics.handsPlayed });
  }

  public recordAbortHand(): void {
    this.metrics.abortHandCount += 1;
    this.recordEvent('engine', 'hand_aborted');
  }

  public recordBlindsChange(smallBlind: number, bigBlind: number, immediate: boolean): void {
    this.metrics.blindsChangeCount += 1;
    this.recordEvent('engine', 'blinds_changed', {
      sb: smallBlind,
      bb: bigBlind,
      immediate,
    });
  }

  public recordUndo(): void {
    this.metrics.undoCount += 1;
    this.recordEvent('engine', 'undo_invoked', { undoCount: this.metrics.undoCount });
  }

  public recordRejectedCommand(commandType: string, errorCode: string): void {
    this.metrics.rejectedCommandCount += 1;
    this.recordEvent('engine', 'command_rejected', { commandType, errorCode });
  }

  public recordDisconnect(): void {
    this.metrics.disconnectCount += 1;
    this.recordEvent('net', 'disconnected', { disconnectCount: this.metrics.disconnectCount });
  }

  public recordReconnect(durationMs?: number): void {
    this.metrics.reconnectCount += 1;
    if (typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs >= 0) {
      const rounded = Math.round(durationMs);
      this.metrics.lastReconnectMs = rounded;
      this.reconnectSum += rounded;
      this.reconnectDurationCount += 1;
      this.metrics.avgReconnectMs = Math.round(
        this.reconnectSum / this.reconnectDurationCount
      );
      this.recordEvent('net', 'reconnected', { durationMs: rounded });
    } else {
      this.recordEvent('net', 'reconnected');
    }
  }

  public recordRtt(rttMs: number): void {
    if (!Number.isFinite(rttMs) || rttMs < 0) return;
    this.rttSum += rttMs;
    this.rttCount += 1;
    this.metrics.avgRttMs = Math.round(this.rttSum / this.rttCount);
  }

  public recordSonicPairing(band: 'chime' | 'ultrasound', success: boolean): void {
    this.metrics.sonicAttempts += 1;
    if (success) {
      this.metrics.sonicSuccesses += 1;
      this.metrics.pairingMethod = band === 'ultrasound' ? 'sonic-ultrasound' : 'sonic-chime';
    }
    this.recordEvent('net', 'sonic_pairing', { band, success });
  }

  public recordRenderSample(
    avgFps: number,
    avgWasmStepMs: number,
    maxWasmStepMs: number,
    frameCount: number
  ): void {
    if (frameCount <= 0 || !Number.isFinite(avgFps) || !Number.isFinite(avgWasmStepMs)) return;
    const prevFrames = this.metrics.sampledFrames;
    const nextFrames = prevFrames + frameCount;
    this.fpsWeightedSum += avgFps * frameCount;
    this.wasmWeightedSum += avgWasmStepMs * frameCount;

    this.metrics.sampledFrames = nextFrames;
    this.metrics.avgFps = Math.round((this.fpsWeightedSum / nextFrames) * 10) / 10;
    this.metrics.avgWasmStepMs = Math.round((this.wasmWeightedSum / nextFrames) * 1000) / 1000;
    this.metrics.maxWasmStepMs = Math.max(
      this.metrics.maxWasmStepMs,
      Math.round(maxWasmStepMs * 1000) / 1000
    );
  }

  public recordWebGLContextLost(): void {
    this.metrics.webglContextLostCount += 1;
    this.recordEvent('render', 'webgl_context_lost', {
      count: this.metrics.webglContextLostCount,
    });
  }

  public getSnapshot(): SessionMetrics {
    return {
      ...this.metrics,
      actionCounts: { ...this.metrics.actionCounts },
    };
  }

  public getPendingEventCount(): number {
    return this.events.length;
  }

  public buildDiagnosticReport(logger: AppLogger): DiagnosticReport {
    return {
      schemaVersion: OBSERVABILITY_SCHEMA_VERSION,
      exportedAt: new Date(this.nowFn()).toISOString(),
      platform: this.platform,
      metrics: this.getSnapshot(),
      recentLogs: logger.getEntries(50),
    };
  }

  /**
   * Flushes anonymized metrics + buffered events asynchronously via navigator.sendBeacon.
   * Enforces the 16KB beacon budget and never blocks gameplay.
   */
  public flush(
    reason: FlushReason = 'manual',
    beaconFn?: (url: string, body: string) => boolean
  ): boolean {
    if (!this.endpointUrl) return false;
    const send =
      beaconFn ??
      (typeof navigator !== 'undefined' && typeof navigator.sendBeacon === 'function'
        ? (url: string, body: string) => navigator.sendBeacon(url, body)
        : null);
    if (!send) return false;

    const eventsToSend = [...this.events];
    let payload = this.serializeBeacon(reason, eventsToSend);

    // Trim oldest events if payload exceeds 16KB budget
    while (payload.length > MAX_BEACON_BYTES && eventsToSend.length > 0) {
      eventsToSend.shift();
      payload = this.serializeBeacon(reason, eventsToSend);
    }

    try {
      const accepted = send(this.endpointUrl, payload);
      if (accepted) {
        this.events = [];
      }
      return accepted;
    } catch {
      return false;
    }
  }

  private serializeBeacon(reason: FlushReason, events: TelemetryEvent[]): string {
    return JSON.stringify({
      app: 'chip-glide',
      schemaVersion: OBSERVABILITY_SCHEMA_VERSION,
      ts: this.nowFn(),
      reason,
      platform: this.platform,
      metrics: this.getSnapshot(),
      events,
    });
  }
}
