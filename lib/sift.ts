import type { Settings } from './settings-model';

export interface RatingShares {
  fiveStarPct: number;
  oneStarPct: number;
  /** The 4★, 3★ and 2★ shares, in that order. Only the rating bars need them, so the filters work without. */
  middlePcts: [number, number, number] | null;
}

export type Breakdown =
  | { state: 'pending' }
  | { state: 'unavailable'; reason: 'no-url' | 'cap' | 'backoff' | 'error' }
  | ({ state: 'ready' } & RatingShares);

export interface Product {
  id: number;
  asin: string;
  rating: number | null;
  ratingsCount: number | null;
  sponsored: boolean;
  breakdown?: Breakdown;
  /** The 1★ share the score order may use. The caller fixes it at each sort, so a reply can't move a card. */
  rankingOneStarPct?: number;
}

export type Placement = 'pass' | 'pending' | 'fallback' | 'unrated';

export type HiddenReason =
  | { kind: 'sponsored' | 'unrated' | 'unreadable' }
  | { kind: 'stars' | 'ratings' | 'fiveStar' | 'oneStar'; value: number; threshold: number };

export interface Thresholds {
  stars: number;
  ratings: number;
}

export interface SiftResult {
  shown: { id: number; placement: Placement; unchecked: boolean }[];
  hidden: { id: number; reasons: HiddenReason[] }[];
  thresholds: Thresholds | null;
  fallbackStep: 0 | 1 | 2 | 3;
  fallbackAdded: number;
  sponsoredHidden: number;
  awaitingBreakdown: number[];
  ratingBars: Map<number, RatingShares>;
  breakdownUnavailable: number;
  pageUnreadable: boolean;
}

type Status = 'sponsored' | 'unreadable' | 'unrated' | 'failed' | 'pass' | 'pending' | 'fallback';

interface Card {
  product: Product;
  status: Status;
  rating: number;
  tenths: number;
  count: number;
  score: number;
  unchecked: boolean;
}

// Stars compare as integer tenths: 4.1 * 10 is 41.00000000000001, and stepping by 0.1 drifts the same way,
// so float comparisons would reject a 4.1★ card against a 4.1 threshold.
const tenths = (stars: number): number => Math.round(stars * 10);

const byScore = (a: Card, b: Card): number => b.score - a.score;

// Each point of 1★ share above or below the page's average moves a rating by about 0.005★, levelling off below 0.025★.
// That's a quarter of the smallest step Amazon shows, so it only settles results which already score about the same.
const STARS_PER_ONE_STAR_POINT = 0.005;
const ONE_STAR_POINTS_LIMIT = 5;

export function sift(products: Product[], settings: Settings, locked?: Thresholds): SiftResult {
  const cards: Card[] = [];
  const rated: Card[] = [];
  let sponsoredHidden = 0;
  let unreadable = 0;

  for (const product of products) {
    const { rating, ratingsCount } = product;
    const card: Card = { product, status: 'failed', rating: 0, tenths: 0, count: 0, score: 0, unchecked: false };
    if (settings.hideSponsored && product.sponsored) {
      card.status = 'sponsored';
      sponsoredHidden++;
    } else if (rating === null || ratingsCount === null) {
      card.status = rating === null && ratingsCount === null ? 'unrated' : 'unreadable';
      if (card.status === 'unreadable') unreadable++;
    } else if (ratingsCount === 0) {
      card.status = 'unrated';
    } else {
      card.rating = rating;
      card.tenths = tenths(rating);
      card.count = ratingsCount;
      rated.push(card);
    }
    cards.push(card);
  }

  if (unreadable * 2 > products.length - sponsoredHidden) {
    // Show everything, with the counters of an empty page.
    const shown = products.map(({ id }) => ({ id, placement: 'pass' as const, unchecked: false }));
    return { ...sift([], settings), shown, thresholds: null, pageUnreadable: true };
  }

  const pool = uniquePool(rated);
  const score = scorer(pool, settings);
  for (const card of rated) card.score = score(card.rating, card.count);
  const thresholds = locked ?? chooseThresholds(pool, score, settings);

  const thresholdTenths = tenths(thresholds.stars);
  const filtering = settings.fiveStar.enabled || settings.oneStar.enabled;
  const awaitingBreakdown: number[] = [];
  const ratingBars = new Map<number, RatingShares>();
  let breakdownUnavailable = 0;
  let counted = 0;

  for (const card of rated) {
    if (card.count < thresholds.ratings || card.tenths < thresholdTenths) continue;
    const breakdown = card.product.breakdown;
    if (settings.ratingBars && breakdown?.state === 'ready') ratingBars.set(card.product.id, breakdown);
    if (!filtering) {
      card.status = 'pass';
      if (settings.ratingBars && !breakdown) awaitingBreakdown.push(card.product.id);
    } else if (!breakdown || breakdown.state === 'pending') {
      card.status = 'pending';
      awaitingBreakdown.push(card.product.id);
    } else if (breakdown.state === 'unavailable') {
      card.status = 'pass';
      card.unchecked = true;
      breakdownUnavailable++;
    } else if (breakdownFailures(breakdown, settings).length === 0) {
      card.status = 'pass';
    }
    if (card.status !== 'failed') counted++;
  }

  const minStars = tenths(settings.minStars);
  const steps = [
    (card: Card) => card.count >= settings.minRatings && card.tenths >= minStars,
    (card: Card) => card.tenths >= minStars,
    () => true,
  ] as const;
  let fallbackAdded = 0;
  let fallbackStep: SiftResult['fallbackStep'] = 0;
  let needed = settings.minResults - counted;

  for (const [index, eligible] of steps.entries()) {
    if (needed <= 0) break;
    const candidates = rated.filter((card) => card.status === 'failed' && eligible(card)).sort(byScore);
    const added = candidates.slice(0, needed);
    if (added.length === 0) continue;
    for (const card of added) card.status = 'fallback';
    fallbackAdded += added.length;
    needed -= added.length;
    fallbackStep = (index + 1) as 1 | 2 | 3;
  }

  const kept = rated.filter((card) => card.status === 'pass' || card.status === 'pending');
  if (settings.sortByScore) {
    scoreOneStars(kept, score);
    kept.sort(byScore);
  }
  const fallback = rated.filter((card) => card.status === 'fallback').sort(byScore);

  const unrated = settings.showUnrated ? cards.filter((card) => card.status === 'unrated') : [];
  const shown = [...kept, ...fallback, ...unrated].map(({ product, status, unchecked }) => ({
    id: product.id,
    placement: status as Placement,
    unchecked,
  }));

  const hidden: SiftResult['hidden'] = [];
  for (const card of cards) {
    const reasons = hiddenReasons(card, thresholds, thresholdTenths, settings);
    if (reasons) hidden.push({ id: card.product.id, reasons });
  }

  return {
    shown,
    hidden,
    thresholds,
    fallbackStep,
    fallbackAdded,
    sponsoredHidden,
    awaitingBreakdown,
    ratingBars,
    breakdownUnavailable,
    pageUnreadable: false,
  };
}

interface PoolEntry {
  tenths: number;
  count: number;
}

function uniquePool(rated: Card[]): PoolEntry[] {
  const sorted = rated.map(({ tenths, count }) => ({ tenths, count }));
  sorted.sort((a, b) => b.tenths - a.tenths || b.count - a.count);
  return sorted.filter((entry, i) => {
    const previous = sorted[i - 1];
    return !previous || previous.tenths !== entry.tenths || previous.count !== entry.count;
  });
}

type Score = (stars: number, count: number) => number;

// Entries whose scores are equal in exact arithmetic can round a few ULPs apart, which would order them
// before the ratings tie-break. Rounding stays below about 1e-15 of the score; a wider band would also merge
// scores that really differ, such as two products with about a million ratings each.
const sameScore = (a: number, b: number): boolean => Math.abs(a - b) <= 1e-14 * Math.max(a, b);

function scorer(pool: PoolEntry[], { minRatings }: Settings): Score {
  let total = 0;
  for (const entry of pool) total += entry.tenths;
  const mean = total / 10 / pool.length;

  const counts = pool.map((entry) => entry.count).sort((a, b) => a - b);
  const middle = counts.length >> 1;
  const median = counts.length % 2 ? counts[middle]! : (counts[middle - 1]! + counts[middle]!) / 2;
  const weight = Math.max(minRatings, median);

  return (stars, count) => (weight * mean + count * stars) / (weight + count);
}

/** Lets the 1★ share settle close calls. A result without one counts as average, so its score stays as it is. */
function scoreOneStars(cards: Card[], score: Score) {
  const known = cards.filter((card) => card.product.rankingOneStarPct !== undefined);
  // Variants and sponsored copies share their ratings, so they count once here too.
  const pools = new Map(
    known.map(({ tenths, count, product: { rankingOneStarPct: pct } }) => [`${tenths}/${count}/${pct}`, pct!]),
  );
  let total = 0;
  for (const pct of pools.values()) total += pct;
  for (const card of known) {
    const points = card.product.rankingOneStarPct! - total / pools.size;
    const bounded = points / (1 + Math.abs(points) / ONE_STAR_POINTS_LIMIT);
    // Going through the score gives a share from few ratings little say, as it does for the rating itself.
    card.score = score(card.rating - bounded * STARS_PER_ONE_STAR_POINT, card.count);
  }
}

function chooseThresholds(pool: PoolEntry[], score: Score, { minStars, minRatings, shortlist }: Settings): Thresholds {
  const minimums = { stars: minStars, ratings: minRatings };
  if (!shortlist.enabled) return minimums;
  const k = Math.min(shortlist.size, Math.max(1, Math.ceil(pool.length / 2)));
  const top = pool
    .filter((entry) => entry.count >= minRatings && entry.tenths >= tenths(minStars))
    .map((entry) => ({ ...entry, score: score(entry.tenths / 10, entry.count) }))
    .sort((a, b) => (sameScore(a.score, b.score) ? 0 : b.score - a.score) || b.count - a.count || b.tenths - a.tenths)
    .slice(0, k);
  if (top.length < k) return minimums;
  return {
    stars: Math.min(...top.map((entry) => entry.tenths)) / 10,
    ratings: Math.min(...top.map((entry) => entry.count)),
  };
}

function breakdownFailures(breakdown: Breakdown, { fiveStar, oneStar }: Settings): HiddenReason[] {
  const reasons: HiddenReason[] = [];
  if (breakdown.state !== 'ready') return reasons;
  if (fiveStar.enabled && breakdown.fiveStarPct < fiveStar.minPct) {
    reasons.push({ kind: 'fiveStar', value: breakdown.fiveStarPct, threshold: fiveStar.minPct });
  }
  if (oneStar.enabled && breakdown.oneStarPct > oneStar.maxPct) {
    reasons.push({ kind: 'oneStar', value: breakdown.oneStarPct, threshold: oneStar.maxPct });
  }
  return reasons;
}

function hiddenReasons(
  card: Card,
  thresholds: Thresholds,
  thresholdTenths: number,
  settings: Settings,
): HiddenReason[] | null {
  switch (card.status) {
    case 'sponsored':
    case 'unreadable':
      return [{ kind: card.status }];
    case 'unrated':
      return settings.showUnrated ? null : [{ kind: 'unrated' }];
    case 'failed': {
      const reasons: HiddenReason[] = [];
      if (card.tenths < thresholdTenths) {
        reasons.push({ kind: 'stars', value: card.rating, threshold: thresholds.stars });
      }
      if (card.count < thresholds.ratings) {
        reasons.push({ kind: 'ratings', value: card.count, threshold: thresholds.ratings });
      }
      const { breakdown } = card.product;
      if (breakdown) reasons.push(...breakdownFailures(breakdown, settings));
      return reasons;
    }
    default:
      return null;
  }
}
