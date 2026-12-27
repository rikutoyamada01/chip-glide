import { describe, expect, it } from 'vitest';
import {
  AppLogger,
  MAX_BEACON_BYTES,
  MAX_LOG_ENTRIES,
  MAX_TELEMETRY_EVENTS,
  OBSERVABILITY_SCHEMA_VERSION,
  TelemetryService,
  detectPlatform,
  redactString,
  sanitizeMeta,
  type StructuredLogEntry,
} from './index';

describe('Chip Glide Observability Policy, Logger & Telemetry', () => {
  it('strips forbidden PII/secret keys and redacts IPs, mDNS, emails, and tokens', () => {
    const cleaned = sanitizeMeta({
      playerName: 'Alice',
      name: 'Bob',
      roomCode: 'A7K2',
      local_ip: '192.168.1.5',
      sdp: 'v=0 o=- 123',
      firebase_token: 'secret-tok',
      email: 'alice@example.com',
      nested: { shouldDrop: true },
      nanVal: Number.NaN,
      street: 'preflop',
      note: 'peer 192.168.0.42 via iphone.local and fe80::1ff:fe23:4567:890a Bearer abc123DEF',
      count: 3,
      ok: true,
    });

    expect(cleaned).toEqual({
      street: 'preflop',
      note: 'peer [REDACTED_IP] via [REDACTED_MDNS] and [REDACTED_IP] [REDACTED_TOKEN]',
      count: 3,
      ok: true,
    });

    expect(redactString('contact test@poker.jp now')).toBe('contact [REDACTED_EMAIL] now');
    expect(redactString('a'.repeat(300)).length).toBeLessThanOrEqual(161);
  });

  it('classifies platform accurately without storing raw user-agent strings', () => {
    expect(detectPlatform('Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)')).toBe('ios');
    expect(detectPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 5)).toBe('ios');
    expect(detectPlatform('Mozilla/5.0 (Linux; Android 15; Pixel 9)')).toBe('android');
    expect(detectPlatform('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7)', 0)).toBe('desktop');
  });

  it('enforces log levels, ring buffer cap, and PII sanitization in AppLogger', () => {
    const consoleCalls: StructuredLogEntry[] = [];
    let clock = 1000;
    const prodLogger = new AppLogger({
      isDev: false,
      now: () => (clock += 10),
      consoleSink: (e) => consoleCalls.push(e),
    });

    // Debug is muted in prod
    expect(prodLogger.log('debug', 'engine', 'debug_trace', { step: 1 })).toBeNull();
    // Info is buffered but not emitted to prod console
    prodLogger.info('engine', 'hand_started', { handNumber: 1, playerName: 'SecretName' });
    expect(consoleCalls.length).toBe(0);
    // Warn & error emit to console sink, sanitized
    prodLogger.warn('net', 'packet_decode_failed', { byteLength: 3, roomCode: 'ZX99' });
    prodLogger.error('render', 'wasm_init_failed', { reason: 'from 10.0.0.1' });

    expect(consoleCalls.length).toBe(2);
    expect(consoleCalls[0].meta).toEqual({ byteLength: 3 });
    expect(consoleCalls[1].meta).toEqual({ reason: 'from [REDACTED_IP]' });

    // Ring buffer stays strictly bounded at MAX_LOG_ENTRIES
    for (let i = 0; i < MAX_LOG_ENTRIES + 40; i++) {
      prodLogger.info('ui', 'tick', { idx: i });
    }
    const entries = prodLogger.getEntries();
    expect(entries.length).toBe(MAX_LOG_ENTRIES);
    expect(entries[entries.length - 1].meta).toEqual({ idx: MAX_LOG_ENTRIES + 39 });
  });

  it('computes accurate rolling averages, action breakdowns, and bounded sendBeacon flushes', () => {
    let clock = 5000;
    const telemetry = new TelemetryService({
      endpointUrl: 'https://telemetry.example.invalid/collect',
      platform: 'ios',
      now: () => (clock += 100),
    });

    telemetry.update({ connectionMode: 'webrtc-p2p', wakeLockActive: true });
    telemetry.recordHand();
    telemetry.recordAction('call', 9);
    telemetry.recordAction('raise', 9);
    telemetry.recordAction('allin', 9);
    telemetry.recordUndo();
    telemetry.recordAbortHand();
    telemetry.recordBlindsChange(25, 50, false);
    telemetry.recordRejectedCommand('PLAYER_ACTION', 'RAISE_TOO_SMALL');
    telemetry.recordDisconnect();
    telemetry.recordReconnect(200);
    telemetry.recordReconnect(400);
    telemetry.recordRtt(20);
    telemetry.recordRtt(40);
    telemetry.recordSonicPairing('chime', false);
    telemetry.recordSonicPairing('chime', true);
    telemetry.recordRenderSample(60, 0.2, 0.5, 30);
    telemetry.recordRenderSample(50, 0.4, 0.9, 30);
    telemetry.recordWebGLContextLost();

    const snap = telemetry.getSnapshot();
    expect(snap.handsPlayed).toBe(1);
    expect(snap.actionsCount).toBe(3);
    expect(snap.allInCount).toBe(1);
    expect(snap.actionCounts).toEqual({
      fold: 0,
      check: 0,
      call: 1,
      bet: 0,
      raise: 1,
      allin: 1,
    });
    expect(snap.undoCount).toBe(1);
    expect(snap.abortHandCount).toBe(1);
    expect(snap.blindsChangeCount).toBe(1);
    expect(snap.rejectedCommandCount).toBe(1);
    expect(snap.disconnectCount).toBe(1);
    expect(snap.reconnectCount).toBe(2);
    expect(snap.lastReconnectMs).toBe(400);
    expect(snap.avgReconnectMs).toBe(300);
    expect(snap.avgRttMs).toBe(30);
    expect(snap.sonicAttempts).toBe(2);
    expect(snap.sonicSuccesses).toBe(1);
    expect(snap.pairingMethod).toBe('sonic-chime');
    expect(snap.avgFps).toBe(55);
    expect(snap.avgWasmStepMs).toBe(0.3);
    expect(snap.maxWasmStepMs).toBe(0.9);
    expect(snap.sampledFrames).toBe(60);
    expect(snap.webglContextLostCount).toBe(1);

    // Queue bounding & 16KB beacon budget check
    for (let i = 0; i < MAX_TELEMETRY_EVENTS + 30; i++) {
      telemetry.recordEvent('ui', 'large_event', {
        detail: 'x'.repeat(140),
        playerName: 'MustBeStripped',
        roomCode: 'ABCD',
      });
    }
    expect(telemetry.getPendingEventCount()).toBe(MAX_TELEMETRY_EVENTS);

    const sent: { url: string; body: string }[] = [];
    const ok = telemetry.flush('hand_end', (url, body) => {
      sent.push({ url, body });
      return true;
    });
    expect(ok).toBe(true);
    expect(sent.length).toBe(1);
    expect(sent[0].body.length).toBeLessThanOrEqual(MAX_BEACON_BYTES);
    expect(sent[0].body).not.toContain('MustBeStripped');
    expect(sent[0].body).not.toContain('ABCD');
    expect(telemetry.getPendingEventCount()).toBe(0);

    const parsed = JSON.parse(sent[0].body) as { schemaVersion: number; reason: string; platform: string };
    expect(parsed.schemaVersion).toBe(OBSERVABILITY_SCHEMA_VERSION);
    expect(parsed.reason).toBe('hand_end');
    expect(parsed.platform).toBe('ios');

    // Diagnostic report contains schemaVersion + sanitized logs
    const logger = new AppLogger({ isDev: false, now: () => 9999, consoleSink: () => {} });
    logger.info('engine', 'test_ev', { playerName: 'Hidden', handNumber: 2 });
    const report = telemetry.buildDiagnosticReport(logger);
    expect(report.schemaVersion).toBe(OBSERVABILITY_SCHEMA_VERSION);
    expect(report.platform).toBe('ios');
    expect(JSON.stringify(report)).not.toContain('Hidden');
  });

  it('POLICY ENFORCEMENT: bans raw console.* calls outside logger.ts and keeps src/core/ pure', () => {
    const rawModules = (
      import.meta as unknown as {
        glob: (
          pattern: string,
          opts: { query: string; import: string; eager: boolean }
        ) => Record<string, string>;
      }
    ).glob('../**/*.{ts,tsx}', {
      query: '?raw',
      import: 'default',
      eager: true,
    });

    const entries = Object.entries(rawModules);
    expect(entries.length).toBeGreaterThan(5);

    for (const [relPath, content] of entries) {
      const normalized = relPath.replace(/^\.\.\//, '');
      if (
        normalized.endsWith('.test.ts') ||
        normalized === './logger.ts' ||
        normalized === 'observability/logger.ts'
      ) {
        continue;
      }

      expect(
        /\bconsole\.(log|info|warn|error|debug)\s*\(/.test(content),
        `Raw console.* call forbidden in ${normalized}; use AppLogger instead`
      ).toBe(false);

      if (normalized.startsWith('core/')) {
        expect(
          /from\s+['"]\.\.\/observability/.test(content),
          `src/core/ must remain pure and not import observability (${normalized})`
        ).toBe(false);
      }
    }
  });
});
