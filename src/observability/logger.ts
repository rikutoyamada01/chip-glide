import {
  MAX_LOG_ENTRIES,
  sanitizeMeta,
  type LogDomain,
  type LogLevel,
  type SanitizedMeta,
} from './policy';

export interface StructuredLogEntry {
  seq: number;
  ts: number;
  level: LogLevel;
  domain: LogDomain;
  event: string;
  meta?: SanitizedMeta;
}

export interface LoggerOptions {
  isDev?: boolean;
  maxEntries?: number;
  now?: () => number;
  consoleSink?: (entry: StructuredLogEntry) => void;
}

function defaultConsoleSink(entry: StructuredLogEntry): void {
  const prefix = `[chip-glide:${entry.domain}] ${entry.event}`;
  const payload = entry.meta ?? '';
  if (entry.level === 'error') {
    // eslint-disable-next-line no-console
    console.error(prefix, payload);
  } else if (entry.level === 'warn') {
    // eslint-disable-next-line no-console
    console.warn(prefix, payload);
  } else if (entry.level === 'info') {
    // eslint-disable-next-line no-console
    console.info(prefix, payload);
  } else {
    // eslint-disable-next-line no-console
    console.debug(prefix, payload);
  }
}

/**
 * Bounded, PII-safe structured logger for Chip Glide.
 * All application modules MUST log through AppLogger rather than calling raw console.*.
 */
export class AppLogger {
  private entries: StructuredLogEntry[] = [];
  private seq = 0;
  private isDev: boolean;
  private maxEntries: number;
  private nowFn: () => number;
  private consoleSink: (entry: StructuredLogEntry) => void;

  constructor(options: LoggerOptions = {}) {
    const metaEnv = (import.meta as unknown as { env?: { DEV?: boolean } }).env;
    this.isDev = options.isDev ?? Boolean(metaEnv?.DEV);
    this.maxEntries = Math.max(10, options.maxEntries ?? MAX_LOG_ENTRIES);
    this.nowFn = options.now ?? (() => Date.now());
    this.consoleSink = options.consoleSink ?? defaultConsoleSink;
  }

  public log(
    level: LogLevel,
    domain: LogDomain,
    event: string,
    meta?: Record<string, unknown>
  ): StructuredLogEntry | null {
    if (level === 'debug' && !this.isDev) {
      return null;
    }

    const sanitized = sanitizeMeta(meta);
    this.seq += 1;
    const entry: StructuredLogEntry = {
      seq: this.seq,
      ts: this.nowFn(),
      level,
      domain,
      event,
      ...(sanitized ? { meta: sanitized } : {}),
    };

    this.entries.push(entry);
    if (this.entries.length > this.maxEntries) {
      this.entries.splice(0, this.entries.length - this.maxEntries);
    }

    if (level === 'warn' || level === 'error' || this.isDev) {
      this.consoleSink(entry);
    }

    return entry;
  }

  public debug(domain: LogDomain, event: string, meta?: Record<string, unknown>): void {
    this.log('debug', domain, event, meta);
  }

  public info(domain: LogDomain, event: string, meta?: Record<string, unknown>): void {
    this.log('info', domain, event, meta);
  }

  public warn(domain: LogDomain, event: string, meta?: Record<string, unknown>): void {
    this.log('warn', domain, event, meta);
  }

  public error(domain: LogDomain, event: string, meta?: Record<string, unknown>): void {
    this.log('error', domain, event, meta);
  }

  public getEntries(limit?: number): StructuredLogEntry[] {
    if (limit !== undefined && limit >= 0) {
      return this.entries.slice(-limit);
    }
    return [...this.entries];
  }

  public clear(): void {
    this.entries = [];
  }
}
