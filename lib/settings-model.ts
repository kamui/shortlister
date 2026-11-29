export interface Range {
  min: number;
  max: number;
}

export interface Settings {
  enabled: boolean;
  stars: Range;
  ratings: Range;
  targetResults: number;
  minResults: number;
  fiveStar: { enabled: boolean; minPct: number };
  oneStar: { enabled: boolean; maxPct: number };
  hideSponsored: boolean;
  showUnrated: boolean;
  sortByScore: boolean;
}

export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  stars: { min: 4.4, max: 4.6 },
  ratings: { min: 25, max: 500 },
  targetResults: 10,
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
  targetResults: { min: 1, max: 60 },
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
  // Dividing by 10 yields 4.4 exactly; multiplying by a 0.1 step yields 4.4000000000000004.
  const stepsPerStar = 1 / LIMITS.stars.step;
  return Math.round(clamp(value, fallback, LIMITS.stars) * stepsPerStar) / stepsPerStar;
}

function range(value: unknown, fallback: Range, normalizeEnd: (value: unknown, fallback: number) => number): Range {
  const input = fields(value);
  const min = normalizeEnd(input.min, fallback.min);
  const max = normalizeEnd(input.max, fallback.max);
  return min <= max ? { min, max } : { min: max, max: min };
}

export function normalizeSettings(raw: unknown): Settings {
  const input = fields(raw);
  const fiveStar = fields(input.fiveStar);
  const oneStar = fields(input.oneStar);
  const defaults = DEFAULT_SETTINGS;

  return {
    enabled: flag(input.enabled, defaults.enabled),
    stars: range(input.stars, defaults.stars, stars),
    ratings: range(input.ratings, defaults.ratings, (value, fallback) => integer(value, fallback, LIMITS.ratings)),
    targetResults: integer(input.targetResults, defaults.targetResults, LIMITS.targetResults),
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
