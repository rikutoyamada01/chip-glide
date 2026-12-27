import { describe, expect, it } from 'vitest';
import {
  CHIP_SKINS,
  DEFAULT_CHIP_SKIN_ID,
  decomposeToChipDenoms,
  decomposeToPlayableStack,
  getChipSkin,
  isChipSkinId,
} from './chipSkins';
import {
  DEFAULT_TABLE_SKIN_ID,
  TABLE_SKINS,
  getTableSkin,
  isTableSkinId,
  resolveTableSkinId,
} from './tableSkins';

describe('Chip & Table Skin Registries', () => {
  it('registers all 4 chip skins with 6 denominations, valid PBR, physics, and acoustic profiles', () => {
    expect(CHIP_SKINS.map((s) => s.id)).toEqual([
      'classic-clay',
      'tournament-ceramic',
      'obsidian-brass',
      'kyoto-urushi',
    ]);

    for (const skin of CHIP_SKINS) {
      expect(skin.denoms).toHaveLength(6);
      expect(skin.denoms.map((d) => d.value)).toEqual([1, 5, 25, 100, 500, 1000]);
      expect(skin.material.roughness).toBeGreaterThanOrEqual(0);
      expect(skin.material.roughness).toBeLessThanOrEqual(1);
      expect(skin.material.metalness).toBeGreaterThanOrEqual(0);
      expect(skin.material.metalness).toBeLessThanOrEqual(1);
      expect(skin.material.clearcoat).toBeGreaterThanOrEqual(0);
      expect(skin.material.clearcoat).toBeLessThanOrEqual(1);
      expect(skin.physics.gravity).toBeLessThan(0);
      expect(skin.physics.feltFriction).toBeGreaterThan(0.5);
      expect(skin.physics.feltFriction).toBeLessThan(1.0);
      expect(skin.physics.bounce).toBeGreaterThan(0);
      expect(skin.physics.bounce).toBeLessThan(0.6);
      expect(skin.acoustics.baseFreqHz).toBeGreaterThan(800);
      expect(skin.acoustics.decaySec).toBeGreaterThan(0.01);
    }

    expect(getChipSkin(undefined).id).toBe(DEFAULT_CHIP_SKIN_ID);
    expect(isChipSkinId('kyoto-urushi')).toBe(true);
    expect(isChipSkinId('unknown')).toBe(false);
  });

  it('registers all 4 table skins and safely migrates legacy themeId values', () => {
    expect(TABLE_SKINS.map((s) => s.id)).toEqual([
      'classic-emerald',
      'tournament-navy',
      'vegas-crimson',
      'midnight-obsidian',
    ]);

    expect(getTableSkin(undefined).id).toBe(DEFAULT_TABLE_SKIN_ID);
    expect(isTableSkinId('tournament-navy')).toBe(true);
    expect(isTableSkinId('invalid')).toBe(false);

    expect(resolveTableSkinId(undefined, 'classic-green')).toBe('classic-emerald');
    expect(resolveTableSkinId(undefined, 'vegas-gold')).toBe('vegas-crimson');
    expect(resolveTableSkinId('midnight-obsidian', 'vegas-gold')).toBe('midnight-obsidian');
  });

  it('decomposes chip stacks cleanly into denomination indices within maxChips cap', () => {
    const denoms = decomposeToChipDenoms(1631, 20);
    expect(denoms).toEqual([5, 4, 3, 2, 1, 0]);
    expect(decomposeToChipDenoms(0)).toEqual([]);

    const rack = decomposeToPlayableStack(2000, 42);
    const uniqueDenoms = new Set(rack);
    expect(uniqueDenoms.size).toBeGreaterThanOrEqual(4);
    expect(rack.length).toBeGreaterThanOrEqual(14);
    const summed = rack.reduce((acc, idx) => acc + CHIP_SKINS[0].denoms[idx].value, 0);
    expect(summed).toBe(2000);
  });
});
