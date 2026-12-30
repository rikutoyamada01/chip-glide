/**
 * Zero-Server Compressed WebRTC SDP Token Codec & Invite URL Helper
 *
 * Encodes RTCSessionDescriptionInit + optional roomCode into a compact, QR-friendly token:
 * - Primary: `CG1.<base64url(deflate-raw(json))>` via browser CompressionStream API
 * - Fallback: `CG0.<base64url(minified-json)>` when CompressionStream is unavailable
 * - Legacy compatible: also decodes raw `btoa(JSON.stringify(RTCSessionDescriptionInit))`
 *
 * Strictly never logs SDP contents (per OBSERVABILITY.md zero-PII/secret policy).
 */

export interface OfflineSignalPayload {
  type: 'offer' | 'answer';
  sdp: string;
  roomCode?: string;
}

interface CompactWirePayload {
  t: 'o' | 'a';
  s: string;
  r?: string;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function base64UrlToBytes(input: string): Uint8Array {
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const mod = padded.length % 4;
  const b64 = mod === 0 ? padded : padded + '='.repeat(4 - mod);
  const binary = atob(b64);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

/**
 * Strips non-essential SDP bloat (e.g. redundant TCP candidates when UDP exists)
 * while keeping all mandatory DataChannel / ICE / DTLS lines 100% WebRTC-valid.
 */
export function minifyDataChannelSdp(sdp: string): string {
  const rawLines = sdp.replace(/\r\n/g, '\n').split('\n').filter((l) => l.length > 0);
  const hasUdpCandidate = rawLines.some(
    (l) => l.startsWith('a=candidate:') && /\budp\b/i.test(l)
  );

  const kept: string[] = [];
  let candidateCount = 0;

  for (const line of rawLines) {
    if (line.startsWith('a=extmap-allow-mixed')) continue;
    if (line.startsWith('a=candidate:')) {
      // Skip TCP candidates when UDP candidates exist; cap to 6 best candidates for compact QR
      if (hasUdpCandidate && /\btcp\b/i.test(line)) continue;
      if (candidateCount >= 6) continue;
      candidateCount++;
    }
    kept.push(line);
  }

  return `${kept.join('\r\n')}\r\n`;
}

async function deflateRaw(input: Uint8Array): Promise<Uint8Array | null> {
  if (typeof CompressionStream === 'undefined') return null;
  try {
    const cs = new CompressionStream('deflate-raw');
    const readerPromise = new Response(cs.readable).arrayBuffer();
    const writer = cs.writable.getWriter();
    const copy = new Uint8Array(input.byteLength);
    copy.set(input);
    const writePromise = (async () => {
      await writer.write(copy);
      await writer.close();
    })();
    const [buf] = await Promise.all([readerPromise, writePromise]);
    return new Uint8Array(buf);
  } catch {
    return null;
  }
}

async function inflateRaw(input: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('このブラウザは圧縮コードの展開に対応していません');
  }
  const ds = new DecompressionStream('deflate-raw');
  const readerPromise = new Response(ds.readable).arrayBuffer();
  const writer = ds.writable.getWriter();
  const copy = new Uint8Array(input.byteLength);
  copy.set(input);
  const writePromise = (async () => {
    await writer.write(copy);
    await writer.close();
  })();
  const [buf] = await Promise.all([readerPromise, writePromise]);
  return new Uint8Array(buf);
}

export async function encodeSdpToken(
  payload: OfflineSignalPayload,
  options?: { forceUncompressedFallback?: boolean }
): Promise<string> {
  const wire: CompactWirePayload = {
    t: payload.type === 'offer' ? 'o' : 'a',
    s: minifyDataChannelSdp(payload.sdp),
    ...(payload.roomCode ? { r: payload.roomCode.toUpperCase().slice(0, 6) } : {}),
  };
  const jsonBytes = new TextEncoder().encode(JSON.stringify(wire));

  if (!options?.forceUncompressedFallback) {
    const compressed = await deflateRaw(jsonBytes);
    if (compressed && compressed.byteLength < jsonBytes.byteLength) {
      return `CG1.${bytesToBase64Url(compressed)}`;
    }
  }
  return `CG0.${bytesToBase64Url(jsonBytes)}`;
}

export async function decodeSdpToken(rawToken: string): Promise<OfflineSignalPayload> {
  const token = rawToken.trim();
  if (!token) {
    throw new Error('コードが空です');
  }

  let jsonText: string;
  if (token.startsWith('CG1.')) {
    const bytes = base64UrlToBytes(token.slice(4));
    const inflated = await inflateRaw(bytes);
    jsonText = new TextDecoder().decode(inflated);
  } else if (token.startsWith('CG0.')) {
    const bytes = base64UrlToBytes(token.slice(4));
    jsonText = new TextDecoder().decode(bytes);
  } else {
    // Legacy raw base64 JSON fallback
    jsonText = atob(token);
  }

  const parsed = JSON.parse(jsonText) as Partial<CompactWirePayload & RTCSessionDescriptionInit>;
  if ((parsed.t === 'o' || parsed.t === 'a') && typeof parsed.s === 'string' && parsed.s.length > 0) {
    return {
      type: parsed.t === 'o' ? 'offer' : 'answer',
      sdp: parsed.s,
      roomCode: typeof parsed.r === 'string' ? parsed.r.toUpperCase() : undefined,
    };
  }
  if ((parsed.type === 'offer' || parsed.type === 'answer') && typeof parsed.sdp === 'string') {
    return {
      type: parsed.type,
      sdp: parsed.sdp,
    };
  }
  throw new Error('招待コードの形式が正しくありません');
}

/**
 * Builds an auto-join invite URL (`?join=XXXX`) preserving active network parameters
 * (such as LAN signaling/STUN settings) while clearing one-shot demo/tab flags.
 */
export function buildInviteUrl(roomCode: string, currentHref?: string): string {
  const cleanCode = roomCode.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  const href =
    currentHref ?? (typeof window !== 'undefined' ? window.location.href : 'https://chip-glide.local/app/');
  try {
    const url = new URL(href);
    url.searchParams.delete('mode');
    url.searchParams.delete('tab');
    url.searchParams.set('join', cleanCode);
    url.hash = '';
    return url.toString();
  } catch {
    return `?join=${cleanCode}`;
  }
}

export function extractJoinCodeFromSearch(search: string): string | null {
  const params = new URLSearchParams(search);
  const raw = params.get('join');
  if (!raw) return null;
  const clean = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);
  return clean.length >= 4 ? clean : null;
}
