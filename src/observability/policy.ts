export const OBSERVABILITY_SCHEMA_VERSION = 1;
export const MAX_LOG_ENTRIES = 150;
export const MAX_TELEMETRY_EVENTS = 100;
export const MAX_BEACON_BYTES = 16 * 1024;
export const MAX_STRING_VALUE_LEN = 160;

export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export type LogDomain = 'engine' | 'net' | 'render' | 'audio' | 'resilience' | 'ui';

export type PlatformTag = 'ios' | 'android' | 'desktop';

export type SanitizedPrimitive = string | number | boolean;
export type SanitizedMeta = Record<string, SanitizedPrimitive>;

const FORBIDDEN_EXACT_KEYS = new Set([
  'name',
  'playername',
  'username',
  'displayname',
  'room',
  'roomcode',
  'ip',
  'ipaddress',
  'localip',
  'remoteip',
  'sdp',
  'offer',
  'answer',
  'candidate',
  'icecandidate',
  'token',
  'secret',
  'password',
  'apikey',
  'authorization',
  'cookie',
  'email',
]);

const FORBIDDEN_SUBSTRINGS = [
  'playername',
  'roomcode',
  'token',
  'secret',
  'password',
  'apikey',
  'email',
  'sdp',
  'candidate',
];

const IPV4_RE = /\b(?:\d{1,3}\.){3}\d{1,3}\b/g;
const IPV6_RE = /\b(?:[0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F]{0,4}\b/g;
const MDNS_RE = /\b[a-zA-Z0-9-]+\.local\b/gi;
const EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;
const BEARER_RE = /\bBearer\s+[A-Za-z0-9._~+/=-]+\b/gi;
const JWT_RE = /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g;

export function isForbiddenMetaKey(key: string): boolean {
  const normalized = key.toLowerCase().replace(/[_-]/g, '');
  if (FORBIDDEN_EXACT_KEYS.has(normalized)) return true;
  return FORBIDDEN_SUBSTRINGS.some((sub) => normalized.includes(sub));
}

/**
 * Redacts IPv4/IPv6 addresses, mDNS `.local` hostnames, emails, and bearer/JWT tokens
 * from arbitrary string values, and enforces a strict max length.
 */
export function redactString(input: string): string {
  const cleaned = input
    .replace(EMAIL_RE, '[REDACTED_EMAIL]')
    .replace(BEARER_RE, '[REDACTED_TOKEN]')
    .replace(JWT_RE, '[REDACTED_TOKEN]')
    .replace(MDNS_RE, '[REDACTED_MDNS]')
    .replace(IPV4_RE, '[REDACTED_IP]')
    .replace(IPV6_RE, '[REDACTED_IP]');
  return cleaned.length > MAX_STRING_VALUE_LEN
    ? `${cleaned.slice(0, MAX_STRING_VALUE_LEN)}…`
    : cleaned;
}

/**
 * Strips forbidden PII/secret keys and redacts primitive values so no sensitive data
 * can ever enter log buffers, console output, or telemetry beacons.
 */
export function sanitizeMeta(meta?: Record<string, unknown>): SanitizedMeta | undefined {
  if (!meta) return undefined;
  const out: SanitizedMeta = {};
  let count = 0;

  for (const [key, value] of Object.entries(meta)) {
    if (isForbiddenMetaKey(key)) continue;
    if (value === null || value === undefined) continue;

    if (typeof value === 'string') {
      out[key] = redactString(value);
      count++;
    } else if (typeof value === 'number') {
      if (Number.isFinite(value)) {
        out[key] = Math.round(value * 1000) / 1000;
        count++;
      }
    } else if (typeof value === 'boolean') {
      out[key] = value;
      count++;
    }
    // Nested objects/arrays are intentionally omitted to guarantee flat, bounded, PII-free telemetry
  }

  return count > 0 ? out : undefined;
}

/**
 * Returns an anonymized OS category (`ios` | `android` | `desktop`) without storing raw UA strings.
 */
export function detectPlatform(
  userAgent?: string,
  maxTouchPoints?: number
): PlatformTag {
  const ua =
    userAgent ?? (typeof navigator !== 'undefined' ? navigator.userAgent : '');
  const touchPoints =
    maxTouchPoints ?? (typeof navigator !== 'undefined' ? navigator.maxTouchPoints ?? 0 : 0);

  if (/iPhone|iPad|iPod/i.test(ua) || (/Macintosh/i.test(ua) && touchPoints > 1)) {
    return 'ios';
  }
  if (/Android/i.test(ua)) {
    return 'android';
  }
  return 'desktop';
}
