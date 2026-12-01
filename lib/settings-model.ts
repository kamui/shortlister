export interface Range {
  min: number;
  max: number;
}

export interface Settings {
  enabled: boolean;
  minStars: number;
  minRatings: number;
  shortlist: { enabled: boolean; size: number };
  minResults: number;
  fiveStar: { enabled: boolean; minPct: number };
  oneStar: { enabled: boolean; maxPct: number };
  hideSponsored: boolean;
  showUnrated: boolean;
  sortByScore: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  minStars: 4.4,
  minRatings: 25,
  shortlist: { enabled: true, size: 10 },
  minResults: 3,
  fiveStar: { enabled: false, minPct: 70 },
  oneStar: { enabled: false, maxPct: 5 },
  hideSponsored: true,
  showUnrated: true,
  sortByScore: false,
};

export const LIMITS = {
  stars: { min: 1, max: 5, step: 0.1 },
  ratings: { min: 0, max: 100000 },
  shortlist: { min: 1, max: 60 },
  minResults: { min: 0, max: 60 },
  pct: { min: 0, max: 100 },
} as const;

function fields(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

function flag(value: unknown, fallback: boolean): boolean {
  return typeof value === 'boolean' ? value : fallback;
}

function clamp(value: unknown, fallback: number, { min, max }: Range): number {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : fallback;
}

function integer(value: unknown, fallback: number, limits: Range): number {
  return Math.round(clamp(value, fallback, limits));
}

function stars(value: unknown, fallback: number): number {
  // Rounding in whole steps then dividing gives 4.6; `46 * 0.1` gives 4.6000000000000005.
  const stepsPerStar = 1 / LIMITS.stars.step;
  return Math.round(clamp(value, fallback, LIMITS.stars) * stepsPerStar) / stepsPerStar;
}

export function normalizeSettings(raw: unknown): Settings {
  const input = fields(raw);
  const fiveStar = fields(input.fiveStar);
  const oneStar = fields(input.oneStar);
  const shortlist = fields(input.shortlist);
  const defaults = DEFAULT_SETTINGS;

  return {
    enabled: flag(input.enabled, defaults.enabled),
    // Settings stored before #44 hold `stars` and `ratings` as `{ min, max }` ranges.
    minStars: stars(input.minStars ?? fields(input.stars).min, defaults.minStars),
    minRatings: integer(input.minRatings ?? fields(input.ratings).min, defaults.minRatings, LIMITS.ratings),
    // Settings stored before #46 hold the shortlist size as `targetResults`, with no way to turn it off.
    shortlist: {
      enabled: flag(shortlist.enabled, defaults.shortlist.enabled),
      size: integer(shortlist.size ?? input.targetResults, defaults.shortlist.size, LIMITS.shortlist),
    },
    minResults: integer(input.minResults, defaults.minResults, LIMITS.minResults),
    fiveStar: {
      enabled: flag(fiveStar.enabled, defaults.fiveStar.enabled),
      minPct: integer(fiveStar.minPct, defaults.fiveStar.minPct, LIMITS.pct),
    },
    oneStar: {
      enabled: flag(oneStar.enabled, defaults.oneStar.enabled),
      maxPct: integer(oneStar.maxPct, defaults.oneStar.maxPct, LIMITS.pct),
    },
    hideSponsored: flag(input.hideSponsored, defaults.hideSponsored),
    showUnrated: flag(input.showUnrated, defaults.showUnrated),
    sortByScore: flag(input.sortByScore, defaults.sortByScore),
  };
}
