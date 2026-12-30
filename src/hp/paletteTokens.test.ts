/// <reference types="vite/client" />
import { describe, expect, it } from 'vitest';

const HP_SOURCES = import.meta.glob('./**/*.{ts,tsx}', {
  query: '?raw',
  import: 'default',
  eager: true,
}) as Record<string, string>;

const COLOR_LITERAL_PATTERN =
  /(#[0-9a-fA-F]{3,8}\b|\b(?:rgb|rgba|hsl|hsla|oklch|oklab)\s*\()/;

const BANNED_DEV_JARGON = [
  'WASM',
  'InstancedMesh',
  'WebRTC',
  'Wake Lock',
  'Pure Reducer',
  'FUZZ',
  'SDP',
  'P2P',
  'Offer',
  'Answer',
  'STUN',
  'ドローコール',
  'サーバーレス',
  'バイナリ',
  'リデューサ',
  'ファズ',
  'FSK',
];

async function readLocalText(relativePath: string): Promise<string> {
  const fsModuleName = 'node:fs/promises';
  const fs = (await import(/* @vite-ignore */ fsModuleName)) as {
    readFile: (path: URL, encoding: 'utf8') => Promise<string>;
  };
  return fs.readFile(new URL(relativePath, import.meta.url), 'utf8');
}

describe('LP Palette Tokenization & Anti-Slop Policy', () => {
  it('centralizes all LP colors in src/hp/tokens.css with zero hardcoded color literals in TS/TSX', () => {
    const violations: string[] = [];

    for (const [path, source] of Object.entries(HP_SOURCES)) {
      if (path.endsWith('.test.ts') || path.endsWith('.test.tsx')) continue;
      if (COLOR_LITERAL_PATTERN.test(source)) {
        violations.push(path);
      }
    }

    expect(violations).toEqual([]);
  });

  it('keeps src/hp/hp.css free of hardcoded color literals outside src/hp/tokens.css', async () => {
    const [hpCss, tokensCss] = await Promise.all([
      readLocalText('./hp.css'),
      readLocalText('./tokens.css'),
    ]);

    expect(tokensCss).toContain('--lp-bg:');
    expect(tokensCss).toContain('--lp-accent:');
    expect(hpCss).toContain('@import "./tokens.css";');
    expect(COLOR_LITERAL_PATTERN.test(hpCss)).toBe(false);
  });

  it('keeps user-facing LP copy free of internal developer jargon', () => {
    const userCopy = `${HP_SOURCES['./data/content.ts'] ?? ''}\n${HP_SOURCES['./LandingPage.tsx'] ?? ''}`;
    const found = BANNED_DEV_JARGON.filter((term) => userCopy.includes(term));
    expect(found).toEqual([]);
  });
});
