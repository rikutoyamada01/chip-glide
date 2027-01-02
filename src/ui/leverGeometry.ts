export interface LeverGeometryInput {
  /** Width of the .table-shell container in px */
  shellWidth: number;
  /** Height of the .table-shell container in px */
  shellHeight: number;
  /** Bottom edge of .center-pot-board relative to .table-shell top (px) */
  potBoardBottomY: number;
  /** Top edge of the bottom assist bar relative to .table-shell top (px) */
  bottomBarTopY: number;
  /** Pointer X relative to .table-shell left (px) */
  pointerX: number;
  /** Pointer Y relative to .table-shell top (px) */
  pointerY: number;
}

export interface LeverGeometry {
  /** Clamped hub center X relative to .table-shell left (px) */
  originX: number;
  /** Clamped hub center Y relative to .table-shell top (px) */
  originY: number;
  /** Dynamically sized vertical raise track height (px) */
  trackHeight: number;
  /** Computed bounding edges (useful for layout invariants & tests) */
  bounds: {
    allInTopY: number;
    cancelBottomY: number;
    foldLeftX: number;
    pillsRightX: number;
  };
}

/** Structural constants matching src/index.css (.lever-* dimensions) */
export const LEVER_METRICS = {
  IDEAL_TRACK_HEIGHT: 152,
  MIN_TRACK_HEIGHT: 44,
  ALLIN_GAP_ABOVE_TRACK: 24,
  ALLIN_HEIGHT: 44,
  CANCEL_TOP_OFFSET: 48,
  CANCEL_HEIGHT: 36,
  FOLD_LEFT_EXTENT: 108, // right: 50px + width: 58px
  PILL_RIGHT_EXTENT: 144, // half-track 19px + left offset 25px + max pill width 100px
  SAFE_TOP_MARGIN: 12,
  SAFE_BOTTOM_MARGIN: 10,
  SAFE_SIDE_MARGIN: 10,
  PILL_HEIGHT: 24,
  PILL_MIN_GAP: 4,
} as const;

/**
 * Pure geometric solver that guarantees the shift-lever UI NEVER overlaps:
 * - the center POT board above (`allInTopY >= potBoardBottomY + SAFE_TOP_MARGIN`)
 * - the bottom assist bar below (`cancelBottomY <= bottomBarTopY - SAFE_BOTTOM_MARGIN`)
 * - the left / right edges of the responsive `.table-shell` container
 *
 * Rather than relying on hardcoded pixel offsets, it solves the available vertical span
 * `S_y = safeBottomY - safeTopY` and derives `trackHeight` and `[minY, maxY]` so
 * `minY <= maxY` holds mathematically for any viewport height.
 */
export function computeLeverGeometry(input: LeverGeometryInput): LeverGeometry {
  const {
    IDEAL_TRACK_HEIGHT,
    MIN_TRACK_HEIGHT,
    ALLIN_GAP_ABOVE_TRACK,
    ALLIN_HEIGHT,
    CANCEL_TOP_OFFSET,
    CANCEL_HEIGHT,
    FOLD_LEFT_EXTENT,
    PILL_RIGHT_EXTENT,
    SAFE_TOP_MARGIN,
    SAFE_BOTTOM_MARGIN,
    SAFE_SIDE_MARGIN,
  } = LEVER_METRICS;

  const safeTopY = input.potBoardBottomY + SAFE_TOP_MARGIN;
  const safeBottomY = input.bottomBarTopY - SAFE_BOTTOM_MARGIN;
  const availableY = Math.max(0, safeBottomY - safeTopY);

  const fixedAboveTrack = ALLIN_GAP_ABOVE_TRACK + ALLIN_HEIGHT; // 68px
  const fixedBelowHub = CANCEL_TOP_OFFSET + CANCEL_HEIGHT; // 84px
  const fixedVerticalOverhead = fixedAboveTrack + fixedBelowHub; // 152px

  // Solve trackHeight so that fixedVerticalOverhead + trackHeight <= availableY
  const maxFittingTrack = Math.floor(availableY - fixedVerticalOverhead);
  const trackHeight =
    maxFittingTrack >= MIN_TRACK_HEIGHT
      ? Math.min(IDEAL_TRACK_HEIGHT, maxFittingTrack)
      : Math.max(24, maxFittingTrack);

  // Because trackHeight <= availableY - fixedVerticalOverhead, minY <= maxY is guaranteed
  const minY = safeTopY + trackHeight + fixedAboveTrack;
  const maxY = Math.max(minY, safeBottomY - fixedBelowHub);
  const originY = Math.round(Math.max(minY, Math.min(maxY, input.pointerY)));

  // Horizontal safe clamp keeping Fold on the left and Pot snap pills on the right inside shell
  const minX = FOLD_LEFT_EXTENT + SAFE_SIDE_MARGIN;
  const maxX = input.shellWidth - (PILL_RIGHT_EXTENT + SAFE_SIDE_MARGIN);
  const originX =
    minX <= maxX
      ? Math.round(Math.max(minX, Math.min(maxX, input.pointerX)))
      : Math.round((minX + maxX) / 2);

  return {
    originX,
    originY,
    trackHeight,
    bounds: {
      allInTopY: originY - (trackHeight + fixedAboveTrack),
      cancelBottomY: originY + fixedBelowHub,
      foldLeftX: originX - FOLD_LEFT_EXTENT,
      pillsRightX: originX + PILL_RIGHT_EXTENT,
    },
  };
}

/**
 * Resolves vertical pixel positions (from track bottom) for snap pill labels so adjacent
 * pills never overlap and stay strictly within `[halfPill, trackHeight - halfPill]`.
 */
export function resolveSnapPillPositions(
  normalizedPositions: number[],
  trackHeight: number
): number[] {
  const n = normalizedPositions.length;
  if (n === 0) return [];

  const halfPill = LEVER_METRICS.PILL_HEIGHT / 2;
  const minSpacing = LEVER_METRICS.PILL_HEIGHT + LEVER_METRICS.PILL_MIN_GAP;
  const lo = Math.min(halfPill, trackHeight / 2);
  const hi = Math.max(lo, trackHeight - halfPill);

  const bottoms = normalizedPositions.map((pos) =>
    Math.max(lo, Math.min(hi, pos * trackHeight))
  );

  // Pass 1: push upward so each pill is at least minSpacing above the previous one
  for (let i = 1; i < n; i++) {
    if (bottoms[i] - bottoms[i - 1] < minSpacing) {
      bottoms[i] = bottoms[i - 1] + minSpacing;
    }
  }

  // Pass 2: if top pill exceeded hi, pull the stack downward while preserving spacing
  if (bottoms[n - 1] > hi) {
    bottoms[n - 1] = hi;
    for (let i = n - 2; i >= 0; i--) {
      if (bottoms[i + 1] - bottoms[i] < minSpacing) {
        bottoms[i] = Math.max(lo, bottoms[i + 1] - minSpacing);
      }
    }
  }

  return bottoms.map((v) => Math.round(v));
}
