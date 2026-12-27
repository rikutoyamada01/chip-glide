import type { TableSkinId } from '../core/types';
export type { TableSkinId };

export interface TableSkinSpec {
  id: TableSkinId;
  name: string;
  subtitle: string;
  weave: 'wool' | 'suited';
  previewHex: string;
  previewRailHex: string;
  roomBgHex: string;
  feltCenterHex: string;
  feltMidHex: string;
  feltEdgeHex: string;
  betLineHex: string;
  ovalLineHex: string;
  racetrackBaseHex: string;
  racetrackGrainHex: string;
  brassTrimHex: string;
  leatherHex: string;
  leatherStitchHex: string;
  keyLightHex: string;
  hemiGroundHex: string;
}

export const DEFAULT_TABLE_SKIN_ID: TableSkinId = 'classic-emerald';

export const TABLE_SKINS: readonly TableSkinSpec[] = [
  {
    id: 'classic-emerald',
    name: 'クラシック緑',
    subtitle: 'ウールフェルトとウォールナット木枠',
    weave: 'wool',
    previewHex: '#134D36',
    previewRailHex: '#3A2416',
    roomBgHex: '#06150E',
    feltCenterHex: '#165D41',
    feltMidHex: '#0F3F2C',
    feltEdgeHex: '#072217',
    betLineHex: 'rgba(229, 192, 92, 0.56)',
    ovalLineHex: 'rgba(229, 192, 92, 0.34)',
    racetrackBaseHex: '#472B19',
    racetrackGrainHex: '#2B180D',
    brassTrimHex: '#C79C3C',
    leatherHex: '#1A1614',
    leatherStitchHex: '#42372F',
    keyLightHex: '#FFF5E1',
    hemiGroundHex: '#1A4534',
  },
  {
    id: 'tournament-navy',
    name: 'トーナメント紺',
    subtitle: 'トランプ柄スピードクロスと黒レザー',
    weave: 'suited',
    previewHex: '#18375A',
    previewRailHex: '#1F242B',
    roomBgHex: '#070E18',
    feltCenterHex: '#1F4975',
    feltMidHex: '#143252',
    feltEdgeHex: '#0A1A2D',
    betLineHex: 'rgba(222, 232, 245, 0.48)',
    ovalLineHex: 'rgba(222, 232, 245, 0.26)',
    racetrackBaseHex: '#2B3038',
    racetrackGrainHex: '#1A1E24',
    brassTrimHex: '#BFC8D6',
    leatherHex: '#14171C',
    leatherStitchHex: '#363E4A',
    keyLightHex: '#F4F8FF',
    hemiGroundHex: '#1A3452',
  },
  {
    id: 'vegas-crimson',
    name: 'ベガス深紅',
    subtitle: '深紅のスピードクロスと真鍮トリム',
    weave: 'suited',
    previewHex: '#5D1726',
    previewRailHex: '#8E6723',
    roomBgHex: '#160509',
    feltCenterHex: '#6E1C2E',
    feltMidHex: '#49111E',
    feltEdgeHex: '#24070E',
    betLineHex: 'rgba(242, 206, 108, 0.60)',
    ovalLineHex: 'rgba(242, 206, 108, 0.36)',
    racetrackBaseHex: '#4E2216',
    racetrackGrainHex: '#2C110A',
    brassTrimHex: '#DDA940',
    leatherHex: '#1F1312',
    leatherStitchHex: '#573D26',
    keyLightHex: '#FFF0D4',
    hemiGroundHex: '#4A1822',
  },
  {
    id: 'midnight-obsidian',
    name: 'ミッドナイト黒',
    subtitle: '漆黒クロスとスモークウッド',
    weave: 'suited',
    previewHex: '#1D2224',
    previewRailHex: '#2F2722',
    roomBgHex: '#080A0B',
    feltCenterHex: '#272E30',
    feltMidHex: '#1A1F21',
    feltEdgeHex: '#0E1112',
    betLineHex: 'rgba(218, 179, 86, 0.52)',
    ovalLineHex: 'rgba(218, 179, 86, 0.28)',
    racetrackBaseHex: '#302721',
    racetrackGrainHex: '#1B1512',
    brassTrimHex: '#C9A14A',
    leatherHex: '#121314',
    leatherStitchHex: '#3A352D',
    keyLightHex: '#FAF6EE',
    hemiGroundHex: '#22282B',
  },
];

export function getTableSkin(skinId: TableSkinId | undefined): TableSkinSpec {
  return TABLE_SKINS.find((skin) => skin.id === skinId) ?? TABLE_SKINS[0];
}

export function isTableSkinId(value: unknown): value is TableSkinId {
  return typeof value === 'string' && TABLE_SKINS.some((skin) => skin.id === value);
}

/**
 * Maps legacy v1 themeId ('classic-green' | 'vegas-gold') cleanly to TableSkinId.
 */
export function resolveTableSkinId(
  tableSkinId?: TableSkinId,
  legacyThemeId?: 'classic-green' | 'vegas-gold'
): TableSkinId {
  if (isTableSkinId(tableSkinId)) return tableSkinId;
  return legacyThemeId === 'vegas-gold' ? 'vegas-crimson' : 'classic-emerald';
}
