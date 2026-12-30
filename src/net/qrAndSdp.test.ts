import { describe, expect, it } from 'vitest';
import { buildQrSvgData, generateQrMatrix } from './qrCode';
import {
  buildInviteUrl,
  decodeSdpToken,
  encodeSdpToken,
  extractJoinCodeFromSearch,
  minifyDataChannelSdp,
} from './sdpCodec';

const SAMPLE_WEBRTC_SDP = [
  'v=0',
  'o=- 4729104829104829104 2 IN IP4 127.0.0.1',
  's=-',
  't=0 0',
  'a=group:BUNDLE 0',
  'a=extmap-allow-mixed',
  'a=msid-semantic: WMS',
  'm=application 54321 UDP/DTLS/SCTP webrtc-datachannel',
  'c=IN IP4 192.168.1.42',
  'a=candidate:1 1 udp 2122260223 192.168.1.42 54321 typ host generation 0',
  'a=candidate:2 1 tcp 1518280447 192.168.1.42 9 typ host tcptype active generation 0',
  'a=candidate:3 1 udp 1686052607 203.0.113.10 54321 typ srflx raddr 192.168.1.42 rport 54321 generation 0',
  'a=ice-ufrag:AbCd',
  'a=ice-pwd:1234567890abcdefghijklmnop',
  'a=ice-options:trickle',
  'a=fingerprint:sha-256 AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99:AA:BB:CC:DD:EE:FF:00:11:22:33:44:55:66:77:88:99',
  'a=setup:actpass',
  'a=mid:0',
  'a=sctp-port:5000',
  'a=max-message-size:262144',
  '',
].join('\r\n');

describe('Zero-Dependency QR Code Generator & Compressed SDP Codec', () => {
  it('generates valid QR matrices with finder patterns and timing lines for invite URLs', () => {
    const url = buildInviteUrl('A7K2', 'https://example.com/app/?mode=demo');
    expect(url).toBe('https://example.com/app/?join=A7K2');
    expect(extractJoinCodeFromSearch('?join=a7k2')).toBe('A7K2');

    const qr = generateQrMatrix(url);
    expect(qr.version).toBeGreaterThanOrEqual(2);
    expect(qr.version).toBeLessThanOrEqual(4);
    expect(qr.size).toBe(qr.version * 4 + 17);
    expect(qr.modules.length).toBe(qr.size * qr.size);

    // Verify top-left finder outer border (0,0..6) and inner 3x3 center (2..4, 2..4)
    for (let i = 0; i < 7; i++) {
      expect(qr.modules[i]).toBe(1);
      expect(qr.modules[6 * qr.size + i]).toBe(1);
      expect(qr.modules[i * qr.size]).toBe(1);
      expect(qr.modules[i * qr.size + 6]).toBe(1);
    }
    expect(qr.modules[3 * qr.size + 3]).toBe(1);
    // Separator around top-left finder must be light (0)
    for (let i = 0; i < 8; i++) {
      expect(qr.modules[7 * qr.size + i]).toBe(0);
      expect(qr.modules[i * qr.size + 7]).toBe(0);
    }
    // Fixed dark module at (size - 8, 8)
    expect(qr.modules[(qr.size - 8) * qr.size + 8]).toBe(1);

    const svg = buildQrSvgData(url);
    expect(svg.viewBoxSize).toBe(qr.size + 8);
    expect(svg.pathD.startsWith('M')).toBe(true);
    expect(svg.pathD.length).toBeGreaterThan(100);
  });

  it('compresses WebRTC SDP via deflate-raw + base64url and fits cleanly into a scannable QR code', async () => {
    const token = await encodeSdpToken({
      type: 'offer',
      sdp: SAMPLE_WEBRTC_SDP,
      roomCode: 'Q9M4',
    });
    expect(token.startsWith('CG1.')).toBe(true);
    expect(token.length).toBeLessThan(SAMPLE_WEBRTC_SDP.length);

    const decoded = await decodeSdpToken(token);
    expect(decoded.type).toBe('offer');
    expect(decoded.roomCode).toBe('Q9M4');
    expect(decoded.sdp).toContain('m=application 54321 UDP/DTLS/SCTP webrtc-datachannel');
    expect(decoded.sdp).toContain('a=fingerprint:sha-256');
    expect(decoded.sdp).not.toContain('a=extmap-allow-mixed');
    expect(decoded.sdp).not.toContain('tcptype active');

    // Verify compressed SDP token encodes cleanly to QR SVG without overflowing capacity
    const qr = buildQrSvgData(token);
    expect(qr.version).toBeLessThanOrEqual(16);
    expect(qr.pathD.length).toBeGreaterThan(200);
  });

  it('supports uncompressed fallback (CG0) and rejects malformed tokens safely', async () => {
    const minified = minifyDataChannelSdp(SAMPLE_WEBRTC_SDP);
    expect(minified).not.toContain('tcptype active');

    const fallbackToken = await encodeSdpToken(
      { type: 'answer', sdp: SAMPLE_WEBRTC_SDP, roomCode: 'ZX92' },
      { forceUncompressedFallback: true }
    );
    expect(fallbackToken.startsWith('CG0.')).toBe(true);

    const decoded = await decodeSdpToken(fallbackToken);
    expect(decoded.type).toBe('answer');
    expect(decoded.roomCode).toBe('ZX92');
    expect(decoded.sdp).toContain('a=ice-ufrag:AbCd');

    await expect(decodeSdpToken('')).rejects.toThrow();
    await expect(decodeSdpToken('CG0.invalid!!!')).rejects.toThrow();
  });

  it('preserves LAN signaling/noBroadcast params when building ?join=XXXX invite URLs', () => {
    const url = buildInviteUrl(
      'k8p3',
      'http://127.0.0.1:4173/app/?signaling=ws%3A%2F%2F127.0.0.1%3A9999&noBroadcast=1&tab=host'
    );
    const parsed = new URL(url);
    expect(parsed.searchParams.get('join')).toBe('K8P3');
    expect(parsed.searchParams.get('signaling')).toBe('ws://127.0.0.1:9999');
    expect(parsed.searchParams.get('noBroadcast')).toBe('1');
    expect(parsed.searchParams.get('tab')).toBeNull();
  });
});
