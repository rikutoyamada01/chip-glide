/**
 * iOS Safari Resilience Module
 * - Screen Wake Lock API (with visibilitychange auto-reacquire)
 * - Host state persistence in localStorage (0.5s instant recovery on reload/background kill)
 * - Re-exports unified TelemetryService / SessionMetrics from src/observability
 */

export {
  TelemetryService as MetricsCollector,
  type SessionMetrics,
} from '../observability/telemetry';

const STORAGE_PREFIX = 'chip_glide_state_v1_';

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

  public attachVisibilityListener(onReacquire?: (acquired: boolean) => void): () => void {
    const handler = () => {
      if (document.visibilityState === 'visible' && this.enabled && !this.sentinel) {
        void this.acquire().then((ok) => onReacquire?.(ok));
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

export function savePersistedState(roomCode: string, json: string): boolean {
  try {
    localStorage.setItem(`${STORAGE_PREFIX}${roomCode}`, json);
    return true;
  } catch {
    return false;
  }
}

export function loadPersistedState(roomCode: string): string | null {
  try {
    return localStorage.getItem(`${STORAGE_PREFIX}${roomCode}`);
  } catch {
    return null;
  }
}

export function clearPersistedState(roomCode: string): void {
  try {
    localStorage.removeItem(`${STORAGE_PREFIX}${roomCode}`);
  } catch {
    // Ignore storage errors in restricted environments
  }
}
