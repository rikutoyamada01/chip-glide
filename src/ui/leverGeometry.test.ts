import { describe, expect, it } from 'vitest';
import {
  computeLeverGeometry,
  LEVER_METRICS,
  resolveSnapPillPositions,
} from './leverGeometry';

describe('leverGeometry mathematical non-overlap invariants', () => {
  const VIEWPORTS = [
    { name: 'iPhone SE (375x667)', w: 375, h: 667, potBottom: 295, barTop: 615 },
    { name: 'iPhone 14 (390x844)', w: 390, h: 844, potBottom: 356, barTop: 786 },
    { name: 'Desktop 1280x720 frame (396x688)', w: 396, h: 688, potBottom: 298, barTop: 632 },
    { name: 'Desktop 1440x900 frame (440x868)', w: 440, h: 868, potBottom: 365, barTop: 812 },
    { name: 'Short landscape/compact (360x600)', w: 360, h: 600, potBottom: 268, barTop: 548 },
  ];

  for (const vp of VIEWPORTS) {
    it(`guarantees ALL IN never overlaps POT board and Cancel never overlaps bottom bar on ${vp.name}`, () => {
      // Test extreme pointer positions (top-left, center, bottom-right)
      const pointers = [
        { x: 0, y: 0 },
        { x: vp.w * 0.5, y: vp.h * 0.72 },
        { x: vp.w, y: vp.h },
      ];

      for (const ptr of pointers) {
        const g = computeLeverGeometry({
          shellWidth: vp.w,
          shellHeight: vp.h,
          potBoardBottomY: vp.potBottom,
          bottomBarTopY: vp.barTop,
          pointerX: ptr.x,
          pointerY: ptr.y,
        });

        // Strict non-overlap with center POT board
        expect(g.bounds.allInTopY).toBeGreaterThanOrEqual(
          vp.potBottom + LEVER_METRICS.SAFE_TOP_MARGIN - 1
        );

        // Strict non-overlap with bottom assist bar
        expect(g.bounds.cancelBottomY).toBeLessThanOrEqual(
          vp.barTop - LEVER_METRICS.SAFE_BOTTOM_MARGIN + 1
        );

        // Horizontal bounds within shell
        expect(g.bounds.foldLeftX).toBeGreaterThanOrEqual(0);
        expect(g.bounds.pillsRightX).toBeLessThanOrEqual(vp.w);
      }
    });
  }

  it('guarantees snap pills never overlap vertically even when closely spaced on short tracks', () => {
    const trackHeights = [60, 96, 120, 152];
    const minSpacing = LEVER_METRICS.PILL_HEIGHT + LEVER_METRICS.PILL_MIN_GAP;

    for (const h of trackHeights) {
      const bottoms = resolveSnapPillPositions([0.12, 0.17], h);
      expect(bottoms).toHaveLength(2);
      expect(bottoms[1] - bottoms[0]).toBeGreaterThanOrEqual(minSpacing);
      expect(bottoms[0]).toBeGreaterThanOrEqual(LEVER_METRICS.PILL_HEIGHT / 2);
      expect(bottoms[1]).toBeLessThanOrEqual(h - LEVER_METRICS.PILL_HEIGHT / 2);
    }
  });
});
