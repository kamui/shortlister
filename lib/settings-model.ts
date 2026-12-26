export interface Range {
  min: number;
  max: number;
}

/** The orders both menus offer, in the order they list them. The first is the default. */
export const SORTS = ['score', 'price', 'ratings', 'amazon'] as const;
export type Sort = (typeof SORTS)[number];

export interface Settings {
  enabled: boolean;
  minStars: number;
  minRatings: number;
  shortlist: { enabled: boolean; size: number };
  minResults: number;
  fiveStar: { enabled: boolean; minPct: number };
  oneStar: { enabled: boolean; maxPct: number };
  ratingBars: boolean;
  hideSponsored: boolean;
  showUnrated: boolean;
  sortBy: Sort;
}

export const LIMITS = {
  stars: { min: 1, max: 5, step: 0.1 },
  ratings: { min: 0, max: 100000 },
  shortlist: { min: 1, max: 60 },
  minResults: { min: 0, max: 60 },
  pct: { min: 0, max: 100 },
} as const;

/** Whether anything that's on needs Amazon's rating popups. */
export function usesBreakdowns({ fiveStar, oneStar, ratingBars }: Settings): boolean {
  return fiveStar.enabled || oneStar.enabled || ratingBars;
}

function fields(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function flag(value: unknown): boolean {
  return value !== false;
}

function clamp(value: unknown, fallback: number, { min, max }: Range): number {
  return typeof value === 'number' && isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function integer(value: unknown, fallback: number, limits: Range): number {
  return Math.round(clamp(value, fallback, limits));
}

function stars(value: unknown, fallback: number): number {
  // Rounding in whole steps then dividing gives 4.6; `46 * 0.1` gives 4.6000000000000005.
  const stepsPerStar = 1 / LIMITS.stars.step;
  return Math.round(clamp(value, fallback, LIMITS.stars) * stepsPerStar) / stepsPerStar;
}

export function normalizeSettings(raw: unknown, overrides?: Record<string, unknown>): Settings {
  const legacy = fields(raw);
  const input = { ...legacy, ...overrides };
  const fiveStar = fields(legacy.fiveStar);
  const oneStar = fields(legacy.oneStar);
  const shortlist = fields(legacy.shortlist);

  return {
    enabled: flag(input.enabled),
    // Settings stored before #44 hold `stars` and `ratings` as `{ min, max }` ranges.
    minStars: stars(input.minStars ?? fields(input.stars).min, 4.4),
    minRatings: integer(input.minRatings ?? fields(input.ratings).min, 25, LIMITS.ratings),
    // Settings stored before #46 hold the shortlist size as `targetResults`, with no way to turn it off.
    shortlist: {
      enabled: flag(overrides?.shortlist ?? shortlist.enabled),
      size: integer(overrides?.size ?? shortlist.size ?? input.targetResults, 10, LIMITS.shortlist),
    },
    minResults: integer(input.minResults, 3, LIMITS.minResults),
    fiveStar: {
      enabled: flag(overrides?.fiveStar ?? fiveStar.enabled),
      minPct: integer(overrides?.minPct ?? fiveStar.minPct, 70, LIMITS.pct),
    },
    oneStar: {
      enabled: flag(overrides?.oneStar ?? oneStar.enabled),
      maxPct: integer(overrides?.maxPct ?? oneStar.maxPct, 5, LIMITS.pct),
    },
    ratingBars: flag(overrides ? overrides.ratingBars : input.ratingBars),
    hideSponsored: flag(input.hideSponsored),
    showUnrated: flag(input.showUnrated),
    // Settings stored before #88 only turn the score order on or off.
    sortBy: SORTS.find((sort) => sort === input.sortBy) ?? (flag(input.sortByScore) ? 'score' : 'amazon'),
  };
}

export const DEFAULT_SETTINGS = /* @__PURE__ */ normalizeSettings({});
