import type { Settings } from './settings-model';

export type Breakdown =
  | { state: 'pending' }
  | { state: 'unavailable'; reason: 'no-url' | 'cap' | 'backoff' | 'error' }
  | { state: 'ready'; fiveStarPct: number; oneStarPct: number };

export interface Product {
  id: number;
  asin: string;
  rating: number | null;
  ratingsCount: number | null;
  sponsored: boolean;
  breakdown?: Breakdown;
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

  if (unreadable * 2 > products.length - sponsoredHidden) return unreadablePage(products);

  const pool = uniquePool(rated);
  const thresholds = locked ?? chooseThresholds(pool, settings);
  scoreCards(rated, pool, settings);

  const thresholdTenths = tenths(thresholds.stars);
  const filtering = settings.fiveStar.enabled || settings.oneStar.enabled;
  const awaitingBreakdown: number[] = [];
  let breakdownUnavailable = 0;
  let counted = 0;

  for (const card of rated) {
    if (card.count < thresholds.ratings || card.tenths < thresholdTenths) continue;
    const breakdown = card.product.breakdown;
    if (!filtering) {
      card.status = 'pass';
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

  const minStars = tenths(settings.stars.min);
  const steps = [
    (card: Card) => card.count >= settings.ratings.min && card.tenths >= minStars,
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
  if (settings.sortByScore) kept.sort(byScore);
  const fallback = rated.filter((card) => card.status === 'fallback').sort(byScore);

  const shown: SiftResult['shown'] = [];
  for (const card of kept) shown.push(shownEntry(card, card.status === 'pending' ? 'pending' : 'pass'));
  for (const card of fallback) shown.push(shownEntry(card, 'fallback'));
  if (settings.showUnrated) {
    for (const card of cards) if (card.status === 'unrated') shown.push(shownEntry(card, 'unrated'));
  }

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
    breakdownUnavailable,
    pageUnreadable: false,
  };
}

function unreadablePage(products: Product[]): SiftResult {
  return {
    shown: products.map(({ id }) => ({ id, placement: 'pass', unchecked: false })),
    hidden: [],
    thresholds: null,
    fallbackStep: 0,
    fallbackAdded: 0,
    sponsoredHidden: 0,
    awaitingBreakdown: [],
    breakdownUnavailable: 0,
    pageUnreadable: true,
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

function chooseThresholds(pool: PoolEntry[], { stars, ratings, targetResults }: Settings): Thresholds {
  const k = Math.min(targetResults, Math.max(1, Math.ceil(pool.length / 2)));
  const qualified = pool.filter((entry) => entry.count >= ratings.min);
  // The pool is sorted by stars, so stepping the level down from stars.max first finds k qualified
  // entries at the k-th best qualified rating, capped at stars.max.
  const kthBest = qualified[k - 1];
  if (!kthBest || kthBest.tenths < tenths(stars.min)) return { stars: stars.min, ratings: ratings.min };
  const level = Math.min(tenths(stars.max), kthBest.tenths);

  const counts = qualified.filter((entry) => entry.tenths >= level).map((entry) => entry.count);
  counts.sort((a, b) => b - a);
  return { stars: level / 10, ratings: Math.min(ratings.max, counts[k - 1]!) };
}

function scoreCards(rated: Card[], pool: PoolEntry[], settings: Settings): void {
  if (pool.length === 0) return;
  let total = 0;
  for (const entry of pool) total += entry.tenths;
  const mean = total / 10 / pool.length;

  const counts = pool.map((entry) => entry.count).sort((a, b) => a - b);
  const middle = counts.length >> 1;
  const median = counts.length % 2 ? counts[middle]! : (counts[middle - 1]! + counts[middle]!) / 2;
  const weight = Math.max(settings.ratings.min, median);

  for (const card of rated) card.score = (weight * mean + card.count * card.rating) / (weight + card.count);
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

function shownEntry(card: Card, placement: Placement): SiftResult['shown'][number] {
  return { id: card.product.id, placement, unchecked: card.unchecked };
}
