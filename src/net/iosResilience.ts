/**
 * iOS Safari Resilience & Lightweight Telemetry Module
 * - Screen Wake Lock API (with visibilitychange auto-reacquire)
 * - Host state persistence in localStorage (0.5s instant recovery on reload/background kill)
 * - Batched sendBeacon metrics collector (never blocks gameplay)
 */

const STORAGE_PREFIX = 'chip_glide_state_v1_';

export interface SessionMetrics {
  connectionMode: 'demo' | 'broadcast-local' | 'webrtc-p2p';
  handsPlayed: number;
  actionsCount: number;
  allInCount: number;
  undoCount: number;
  reconnectCount: number;
  wakeLockActive: boolean;
  avgRttMs: number;
  lastPacketBytes: number;
}

export class WakeLockGuard {
  private sentinel: WakeLockSentinel | null = null;
  private enabled = false;

  public async acquire(): Promise<boolean> {
    this.enabled = true;
    if (!('wakeLock' in navigator)) return false;
    try {
      this.sentinel = await navigator.wakeLock.request('screen');
      this.sentinel.addEventListener('release', () => {
        this.sentinel = null;
      });
      return true;
    } catch {
      return false;
    }
  }

  public attachVisibilityListener(): () => void {
    const handler = () => {
      if (document.visibilityState === 'visible' && this.enabled && !this.sentinel) {
        void this.acquire();
      }
    };
    document.addEventListener('visibilitychange', handler);
    return () => document.removeEventListener('visibilitychange', handler);
  }

  public async release(): Promise<void> {
    this.enabled = false;
    if (this.sentinel) {
      await this.sentinel.release().catch(() => {});
      this.sentinel = null;
    }
  }

  public isActive(): boolean {
    return this.sentinel !== null;
  }
}

export function savePersistedState(roomCode: string, json: string): void {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${roomCode}`, json);
  } catch {
    // Ignore quota errors in private browsing
  }
}

export function loadPersistedState(roomCode: string): string | null {
  try {
    return localStorage.getItem(`${STORAGE_PREFIX}${roomCode}`);
  } catch {
    return null;
  }
}

export class MetricsCollector {
  private metrics: SessionMetrics = {
    connectionMode: 'demo',
    handsPlayed: 0,
    actionsCount: 0,
    allInCount: 0,
    undoCount: 0,
    reconnectCount: 0,
    wakeLockActive: false,
    avgRttMs: 0,
    lastPacketBytes: 0,
  };

  private endpointUrl: string | null = null;

  constructor(endpointUrl?: string) {
    this.endpointUrl = endpointUrl ?? null;
  }

  public update(patch: Partial<SessionMetrics>): void {
    this.metrics = { ...this.metrics, ...patch };
  }

  public recordAction(isAllIn: boolean, packetBytes = 9): void {
    this.metrics.actionsCount += 1;
    this.metrics.lastPacketBytes = packetBytes;
    if (isAllIn) this.metrics.allInCount += 1;
  }

  public recordHand(): void {
    this.metrics.handsPlayed += 1;
  }

  public recordUndo(): void {
    this.metrics.undoCount += 1;
  }

  public recordReconnect(): void {
    this.metrics.reconnectCount += 1;
  }

  public getSnapshot(): SessionMetrics {
    return { ...this.metrics };
  }

  /**
   * Flushes anonymized telemetry via navigator.sendBeacon (non-blocking).
   */
  public flush(): void {
    if (!this.endpointUrl || typeof navigator.sendBeacon !== 'function') return;
    const payload = JSON.stringify({
      app: 'chip-glide',
      ts: Date.now(),
      uaPlatform: navigator.userAgent.includes('iPhone')
        ? 'ios'
        : navigator.userAgent.includes('Android')
          ? 'android'
          : 'desktop',
      metrics: this.metrics,
    });
    navigator.sendBeacon(this.endpointUrl, payload);
  }
}
