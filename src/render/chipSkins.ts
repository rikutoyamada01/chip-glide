import type { ChipSkinId } from '../core/types';
export type { ChipSkinId };

export type EdgeSpotStyle =
  | 'paulson'
  | 'ceramic-aligned'
  | 'brass-inset'
  | 'urushi-maki';

export interface ChipDenomPalette {
  value: number;
  label: string;
  baseHex: string;
  spotHex: string;
  accentHex: string;
  spots: number;
  inlayBgHex: string;
  inlayInkHex: string;
  inlayRingHex: string;
}

export interface ChipPhysicsProfile {
  gravity: number;
  feltFriction: number;
  bounce: number;
}

export interface ChipAcousticProfile {
  /** Synthesis character family for distinct material timbre */
  character: 'clay' | 'ceramic' | 'brass' | 'urushi';
  /** Primary modal click resonance (Hz) */
  baseFreqHz: number;
  /** Secondary modal overtone ratio */
  overtoneRatio: number;
  /** Third modal partial ratio (used for metallic / hollow-wood formants) */
  thirdRatio: number;
  /** Relative amplitude of secondary partial */
  overtoneGain: number;
  /** High-frequency transient click bandpass center (Hz) */
  noiseFreqHz: number;
  /** Bandpass Q for transient click */
  noiseQ: number;
  /** Relative noise mix (lower = cleaner tonal material character) */
  noiseMix: number;
  /** Modal ring decay duration (sec) */
  decaySec: number;
  /** Low table/body impact thud frequency (Hz) */
  thudFreqHz: number;
  /** Relative amplitude of low-end body thud */
  thudGain: number;
}

export interface ChipMaterialProfile {
  roughness: number;
  metalness: number;
  clearcoat: number;
  clearcoatRoughness: number;
  bumpScale: number;
  edgeGrooves: number;
}

export interface ChipSkinSpec {
  id: ChipSkinId;
  name: string;
  subtitle: string;
  spotStyle: EdgeSpotStyle;
  /** Swatch colors used for crisp skin picker previews */
  previewColors: [string, string, string];
  material: ChipMaterialProfile;
  physics: ChipPhysicsProfile;
  acoustics: ChipAcousticProfile;
  denoms: readonly ChipDenomPalette[];
}

export const DEFAULT_CHIP_SKIN_ID: ChipSkinId = 'classic-clay';

export const CHIP_SKINS: readonly ChipSkinSpec[] = [
  {
    id: 'classic-clay',
    name: 'クラシッククレイ',
    subtitle: '圧縮粘土の乾いた手触りと王道エッジ模様',
    spotStyle: 'paulson',
    previewColors: ['#C4342B', '#1E7A4C', '#D8A83B'],
    material: {
      roughness: 0.72,
      metalness: 0.04,
      clearcoat: 0.0,
      clearcoatRoughness: 0.5,
      bumpScale: 0.015,
      edgeGrooves: 72,
    },
    physics: {
      gravity: -16.8,
      feltFriction: 0.86,
      bounce: 0.17,
    },
    acoustics: {
      // Dry, matte compressed clay "kotsu" — low-mid dry knock, very short decay, zero metallic ring
      character: 'clay',
      baseFreqHz: 940,
      overtoneRatio: 1.58,
      thirdRatio: 2.15,
      overtoneGain: 0.34,
      noiseFreqHz: 2350,
      noiseQ: 1.8,
      noiseMix: 0.55,
      decaySec: 0.046,
      thudFreqHz: 220,
      thudGain: 0.34,
    },
    denoms: [
      {
        value: 1,
        label: '1',
        baseHex: '#EAE4D6',
        spotHex: '#20457A',
        accentHex: '#B64638',
        spots: 3,
        inlayBgHex: '#FAF6EC',
        inlayInkHex: '#1E2D3D',
        inlayRingHex: '#20457A',
      },
      {
        value: 5,
        label: '5',
        baseHex: '#C4342B',
        spotHex: '#F3EAD4',
        accentHex: '#20457A',
        spots: 4,
        inlayBgHex: '#FAF6EC',
        inlayInkHex: '#9E231C',
        inlayRingHex: '#C4342B',
      },
      {
        value: 25,
        label: '25',
        baseHex: '#1D7A4C',
        spotHex: '#E8D9A8',
        accentHex: '#D88D2B',
        spots: 4,
        inlayBgHex: '#FAF6EC',
        inlayInkHex: '#145836',
        inlayRingHex: '#1D7A4C',
      },
      {
        value: 100,
        label: '100',
        baseHex: '#23272D',
        spotHex: '#E4B84A',
        accentHex: '#F0ECE0',
        spots: 6,
        inlayBgHex: '#FAF6EC',
        inlayInkHex: '#1A1E24',
        inlayRingHex: '#C6952C',
      },
      {
        value: 500,
        label: '500',
        baseHex: '#663494',
        spotHex: '#E5B9F8',
        accentHex: '#F4DF9B',
        spots: 6,
        inlayBgHex: '#FAF6EC',
        inlayInkHex: '#4A2170',
        inlayRingHex: '#663494',
      },
      {
        value: 1000,
        label: '1K',
        baseHex: '#DDA42B',
        spotHex: '#261A16',
        accentHex: '#B5382A',
        spots: 8,
        inlayBgHex: '#FAF6EC',
        inlayInkHex: '#7A5108',
        inlayRingHex: '#B88318',
      },
    ],
  },
  {
    id: 'tournament-ceramic',
    name: 'トーナメントセラミック',
    subtitle: 'くっきり額面と硬質で澄んだクリック音',
    spotStyle: 'ceramic-aligned',
    previewColors: ['#2155A8', '#D94336', '#ECEAE2'],
    material: {
      roughness: 0.36,
      metalness: 0.06,
      clearcoat: 0.24,
      clearcoatRoughness: 0.32,
      bumpScale: 0.006,
      edgeGrooves: 0,
    },
    physics: {
      gravity: -16.0,
      feltFriction: 0.90,
      bounce: 0.25,
    },
    acoustics: {
      // Crisp, glassy porcelain ceramic "kachin!" — bright high-Q clean ring, snappy attack
      character: 'ceramic',
      baseFreqHz: 2980,
      overtoneRatio: 1.56,
      thirdRatio: 2.04,
      overtoneGain: 0.62,
      noiseFreqHz: 5600,
      noiseQ: 3.4,
      noiseMix: 0.32,
      decaySec: 0.105,
      thudFreqHz: 290,
      thudGain: 0.06,
    },
    denoms: [
      {
        value: 1,
        label: '1',
        baseHex: '#ECEAE2',
        spotHex: '#2155A8',
        accentHex: '#7FA5E0',
        spots: 4,
        inlayBgHex: '#182438',
        inlayInkHex: '#F4F3EE',
        inlayRingHex: '#5C8ED8',
      },
      {
        value: 5,
        label: '5',
        baseHex: '#D13B32',
        spotHex: '#F4F1E8',
        accentHex: '#F2A93B',
        spots: 4,
        inlayBgHex: '#1A191D',
        inlayInkHex: '#F7F4EC',
        inlayRingHex: '#EB6057',
      },
      {
        value: 25,
        label: '25',
        baseHex: '#1C7E54',
        spotHex: '#F2F0E6',
        accentHex: '#6FD19B',
        spots: 6,
        inlayBgHex: '#12241D',
        inlayInkHex: '#F3F6F1',
        inlayRingHex: '#4DC488',
      },
      {
        value: 100,
        label: '100',
        baseHex: '#1F242B',
        spotHex: '#E8E4D8',
        accentHex: '#E6B948',
        spots: 6,
        inlayBgHex: '#111418',
        inlayInkHex: '#F5D276',
        inlayRingHex: '#E6B948',
      },
      {
        value: 500,
        label: '500',
        baseHex: '#5A3D9E',
        spotHex: '#EFEAF8',
        accentHex: '#C2A8F5',
        spots: 6,
        inlayBgHex: '#1B142C',
        inlayInkHex: '#F3EEFC',
        inlayRingHex: '#A787EB',
      },
      {
        value: 1000,
        label: '1K',
        baseHex: '#E3A42B',
        spotHex: '#1D1A17',
        accentHex: '#FFF1C7',
        spots: 8,
        inlayBgHex: '#22180C',
        inlayInkHex: '#FCE29B',
        inlayRingHex: '#F2C15A',
      },
    ],
  },
  {
    id: 'obsidian-brass',
    name: 'オブシディアン＆真鍮',
    subtitle: '黒曜石ベースに金属インレイが光る重厚モデル',
    spotStyle: 'brass-inset',
    previewColors: ['#191C1F', '#CFA249', '#8E3232'],
    material: {
      roughness: 0.28,
      metalness: 0.56,
      clearcoat: 0.16,
      clearcoatRoughness: 0.24,
      bumpScale: 0.012,
      edgeGrooves: 48,
    },
    physics: {
      gravity: -19.2,
      feltFriction: 0.87,
      bounce: 0.15,
    },
    acoustics: {
      // Heavy metallic core "chariin / kiin" — deep bass thud + inharmonic brass disc shimmer (0.26s)
      character: 'brass',
      baseFreqHz: 1640,
      overtoneRatio: 1.66,
      thirdRatio: 2.73,
      overtoneGain: 0.78,
      noiseFreqHz: 4400,
      noiseQ: 4.2,
      noiseMix: 0.22,
      decaySec: 0.26,
      thudFreqHz: 145,
      thudGain: 0.44,
    },
    denoms: [
      {
        value: 1,
        label: '1',
        baseHex: '#353A40',
        spotHex: '#D4D9DF',
        accentHex: '#9AA4B0',
        spots: 4,
        inlayBgHex: '#1C2024',
        inlayInkHex: '#E4E8ED',
        inlayRingHex: '#C0C7D0',
      },
      {
        value: 5,
        label: '5',
        baseHex: '#3E1C1E',
        spotHex: '#D29F4A',
        accentHex: '#B8423B',
        spots: 4,
        inlayBgHex: '#1A1112',
        inlayInkHex: '#E8BD6B',
        inlayRingHex: '#C74942',
      },
      {
        value: 25,
        label: '25',
        baseHex: '#163529',
        spotHex: '#D4A84E',
        accentHex: '#369A6B',
        spots: 6,
        inlayBgHex: '#0F1E18',
        inlayInkHex: '#E8C26E',
        inlayRingHex: '#3AA372',
      },
      {
        value: 100,
        label: '100',
        baseHex: '#181B1F',
        spotHex: '#DFB354',
        accentHex: '#8E6D28',
        spots: 6,
        inlayBgHex: '#111316',
        inlayInkHex: '#F1CB72',
        inlayRingHex: '#DFB354',
      },
      {
        value: 500,
        label: '500',
        baseHex: '#2B1D3C',
        spotHex: '#DFB354',
        accentHex: '#9C6DD6',
        spots: 6,
        inlayBgHex: '#181122',
        inlayInkHex: '#E8C9FF',
        inlayRingHex: '#B384EB',
      },
      {
        value: 1000,
        label: '1K',
        baseHex: '#9B7526',
        spotHex: '#191B1E',
        accentHex: '#F4D47C',
        spots: 8,
        inlayBgHex: '#18140C',
        inlayInkHex: '#F9DC8A',
        inlayRingHex: '#F4D47C',
      },
    ],
  },
  {
    id: 'kyoto-urushi',
    name: '黒漆＆金蒔絵',
    subtitle: '深い艶のクリアコート漆と金粉の和モダン意匠',
    spotStyle: 'urushi-maki',
    previewColors: ['#161417', '#B82E26', '#DFB048'],
    material: {
      roughness: 0.16,
      metalness: 0.14,
      clearcoat: 0.92,
      clearcoatRoughness: 0.08,
      bumpScale: 0.008,
      edgeGrooves: 0,
    },
    physics: {
      gravity: -16.4,
      feltFriction: 0.91,
      bounce: 0.22,
    },
    acoustics: {
      // Warm resonant lacquered hardwood "kon / karan" (like Wajima lacquerware / wooden hyoshigi)
      character: 'urushi',
      baseFreqHz: 610,
      overtoneRatio: 1.94,
      thirdRatio: 3.12,
      overtoneGain: 0.68,
      noiseFreqHz: 3100,
      noiseQ: 2.6,
      noiseMix: 0.24,
      decaySec: 0.115,
      thudFreqHz: 265,
      thudGain: 0.28,
    },
    denoms: [
      {
        value: 1,
        label: '1',
        baseHex: '#E8E0CE',
        spotHex: '#B89038',
        accentHex: '#2C3D4F',
        spots: 3,
        inlayBgHex: '#19171A',
        inlayInkHex: '#EFE6D2',
        inlayRingHex: '#D8AE48',
      },
      {
        value: 5,
        label: '5',
        baseHex: '#B22A22',
        spotHex: '#E3B954',
        accentHex: '#1C1414',
        spots: 4,
        inlayBgHex: '#1E1112',
        inlayInkHex: '#F3D27E',
        inlayRingHex: '#E3B954',
      },
      {
        value: 25,
        label: '25',
        baseHex: '#1E5B3E',
        spotHex: '#E3B954',
        accentHex: '#9AC9A6',
        spots: 4,
        inlayBgHex: '#102119',
        inlayInkHex: '#F2D282',
        inlayRingHex: '#E3B954',
      },
      {
        value: 100,
        label: '100',
        baseHex: '#151316',
        spotHex: '#E3B954',
        accentHex: '#B8342A',
        spots: 6,
        inlayBgHex: '#0F0D10',
        inlayInkHex: '#F5D480',
        inlayRingHex: '#E3B954',
      },
      {
        value: 500,
        label: '500',
        baseHex: '#4E2A70',
        spotHex: '#E3B954',
        accentHex: '#D5B5F2',
        spots: 6,
        inlayBgHex: '#1C1128',
        inlayInkHex: '#F5D687',
        inlayRingHex: '#E3B954',
      },
      {
        value: 1000,
        label: '1K',
        baseHex: '#C9962B',
        spotHex: '#161417',
        accentHex: '#FAF0D4',
        spots: 8,
        inlayBgHex: '#1A140A',
        inlayInkHex: '#FCE29B',
        inlayRingHex: '#F5D276',
      },
    ],
  },
];

export function getChipSkin(skinId: ChipSkinId | undefined): ChipSkinSpec {
  return CHIP_SKINS.find((skin) => skin.id === skinId) ?? CHIP_SKINS[0];
}

export function isChipSkinId(value: unknown): value is ChipSkinId {
  return typeof value === 'string' && CHIP_SKINS.some((skin) => skin.id === value);
}

/**
 * Breaks a chip amount into denomination indices (0..5) for realistic 3D stacks.
 */
export function decomposeToChipDenoms(amount: number, maxChips = 28): number[] {
  const denoms = CHIP_SKINS[0].denoms;
  const result: number[] = [];
  let rem = Math.max(0, Math.floor(amount));
  for (let i = denoms.length - 1; i >= 0; i--) {
    const val = denoms[i].value;
    while (rem >= val && result.length < maxChips) {
      result.push(i);
      rem -= val;
    }
  }
  if (amount > 0 && result.length === 0) {
    result.push(0);
  }
  return result;
}

/**
 * Builds a realistic casino player rack (e.g., 2,000 -> 1K + 500 + 100s + 25s + 5s)
 * so the player's own stack feels like an authentic multi-barrel playable chip set.
 */
export function decomposeToPlayableStack(amount: number, maxChips = 42): number[] {
  const denoms = CHIP_SKINS[0].denoms;
  const total = Math.max(0, Math.floor(amount));
  if (total === 0) return [];
  if (total < 100) return decomposeToChipDenoms(total, maxChips);

  const counts = new Int32Array(denoms.length);
  let rem = total;

  // Target realistic small-denomination reserves (from low to high) so players have playable change
  const desiredSmall: [number, number][] = [
    [1, 8], // up to 8x 5-chips
    [2, 6], // up to 6x 25-chips
    [3, 5], // up to 5x 100-chips
    [4, 2], // up to 2x 500-chips
  ];

  for (const [idx, cap] of desiredSmall) {
    const val = denoms[idx].value;
    // Only reserve smaller chips if they take at most ~35% of remaining value
    const maxAffordable = Math.floor((rem * 0.38) / val);
    const take = Math.min(cap, maxAffordable);
    if (take > 0) {
      counts[idx] += take;
      rem -= take * val;
    }
  }

  // Fill remaining value greedily from highest denomination down
  for (let i = denoms.length - 1; i >= 0; i--) {
    const val = denoms[i].value;
    if (rem >= val) {
      const n = Math.floor(rem / val);
      counts[i] += n;
      rem -= n * val;
    }
  }

  // Pack into flat array (highest denominations first, capped cleanly at maxChips)
  const result: number[] = [];
  for (let i = denoms.length - 1; i >= 0; i--) {
    for (let k = 0; k < counts[i] && result.length < maxChips; k++) {
      result.push(i);
    }
  }
  return result;
}

