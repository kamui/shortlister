import { describe, expect, test } from 'vitest';
import { DEFAULT_SETTINGS, normalizeSettings, type Settings } from '../lib/settings-model';
import { sift, type Breakdown, type Product, type SiftResult, type Thresholds } from '../lib/sift';
import source from '../lib/sift.ts?raw';

let nextId = 1;

function card(rating: number | null, ratingsCount: number | null, extra: Partial<Product> = {}): Product {
  const id = nextId++;
  return { id, asin: `B${String(id).padStart(9, '0')}`, rating, ratingsCount, sponsored: false, ...extra };
}

function settings(overrides: Partial<Settings> = {}): Settings {
  return { ...DEFAULT_SETTINGS, ...overrides };
}

const ids = (products: Product[]) => products.map((p) => p.id);
const shownIds = (result: SiftResult) => result.shown.map((s) => s.id);
const placements = (result: SiftResult) => result.shown.map((s) => s.placement);
const ready = (fiveStarPct: number, oneStarPct: number): Breakdown => ({ state: 'ready', fiveStarPct, oneStarPct });
const ad = { sponsored: true };
const bothFilters = { fiveStar: { enabled: true, minPct: 70 }, oneStar: { enabled: true, maxPct: 5 } };

test('imports nothing from WXT', () => {
  expect(source).not.toMatch(/['"](#imports|wxt(\/[^'"]*)?|@wxt-dev\/[^'"]*)['"]/);
});

describe('thresholds', () => {
  test('a rich page tightens to 4.6★ / 500', () => {
    const page = Array.from({ length: 20 }, (_, i) => card(4.6 + (i % 3) / 10, 1000 + i * 937));
    const result = sift(page, settings());

    expect(result.thresholds).toEqual({ stars: 4.6, ratings: 500 });
    expect(placements(result)).toEqual(Array(20).fill('pass'));
    expect(result.fallbackStep).toBe(0);
  });

  test('high stars with thin counts keep 4.6★ and drop the count to the k-th largest', () => {
    const page = Array.from({ length: 10 }, (_, i) => card(4.7, 40 + i * 20));
    const result = sift(page, settings());

    expect(result.thresholds).toEqual({ stars: 4.6, ratings: 140 });
    expect(shownIds(result)).toEqual(ids(page.slice(5)));
  });

  test('a popular page rated 4.4–4.5★ settles on 4.5★ / 500', () => {
    const page = Array.from({ length: 12 }, (_, i) => card(i % 2 ? 4.5 : 4.4, 2000 + i * 1000));
    const result = sift(page, settings());

    expect(result.thresholds).toEqual({ stars: 4.5, ratings: 500 });
    expect(shownIds(result)).toEqual(ids(page.filter((p) => p.rating === 4.5)));
  });

  test('16 cards with 10 rated use k = 5', () => {
    const rated = Array.from({ length: 10 }, (_, i) => card(4.8, 30 * (i + 1)));
    const unrated = Array.from({ length: 6 }, () => card(null, null));
    const result = sift([...rated, ...unrated], settings());

    expect(result.thresholds).toEqual({ stars: 4.6, ratings: 180 });
    expect(shownIds(result)).toEqual([...ids(rated.slice(5)), ...ids(unrated)]);
    expect(placements(result)).toEqual([...Array(5).fill('pass'), ...Array(6).fill('unrated')]);
  });

  test('a popular page rated 4.0–4.3★ falls to the floor and fallback step 3 shows 3', () => {
    const page = [4.0, 4.3, 4.1, 4.2, 4.3, 4.0, 4.1, 4.2, 4.3, 4.1].map((rating, i) => card(rating, 5000 + i * 100));
    const result = sift(page, settings());

    expect(result.thresholds).toEqual({ stars: 4.4, ratings: 25 });
    expect(result.fallbackStep).toBe(3);
    expect(result.fallbackAdded).toBe(3);
    expect(placements(result)).toEqual(['fallback', 'fallback', 'fallback']);
    expect(shownIds(result)).toEqual(ids([page[8]!, page[4]!, page[1]!]));
  });

  test('a page with every card under 25 ratings falls back at step 2', () => {
    const page = [card(4.9, 3), card(4.0, 20), card(4.6, 12), card(4.3, 20), card(3.9, 24), card(4.8, 8)];
    const result = sift(page, settings());

    expect(result.thresholds).toEqual({ stars: 4.4, ratings: 25 });
    expect(result.fallbackStep).toBe(2);
    expect(result.fallbackAdded).toBe(3);
    expect(new Set(shownIds(result))).toEqual(new Set(ids([page[0]!, page[2]!, page[5]!])));
  });

  test('a page with no rated cards uses the floor', () => {
    const page = [card(null, null), card(4.5, 0), card(4.9, 900, ad)];
    const result = sift(page, settings());

    expect(result.thresholds).toEqual({ stars: 4.4, ratings: 25 });
    expect(result.fallbackStep).toBe(0);
    expect(placements(result)).toEqual(['unrated', 'unrated']);
    expect(result.hidden).toEqual([{ id: page[2]!.id, reasons: [{ kind: 'sponsored' }] }]);
    expect(result.sponsoredHidden).toBe(1);
  });

  test('a single strong rated card sets the thresholds from itself', () => {
    const page = [card(4.8, 320)];
    const result = sift(page, settings());

    expect(result.thresholds).toEqual({ stars: 4.6, ratings: 320 });
    expect(placements(result)).toEqual(['pass']);
    expect(result.fallbackStep).toBe(0);
  });

  test('a single weak rated card is shown as fallback', () => {
    const page = [card(3.9, 10)];
    const result = sift(page, settings());

    expect(result.thresholds).toEqual({ stars: 4.4, ratings: 25 });
    expect(placements(result)).toEqual(['fallback']);
    expect(result.fallbackStep).toBe(3);
  });

  test('12 variants of 3 products count each review pool once', () => {
    const pools: [number, number, number][] = [
      [4.8, 2000, 2],
      [4.6, 300, 2],
      [4.5, 100, 8],
    ];
    const page = pools.flatMap(([rating, count, variants]) =>
      Array.from({ length: variants }, () => card(rating, count)),
    );
    const result = sift(page, settings());

    expect(page).toHaveLength(12);
    expect(result.thresholds).toEqual({ stars: 4.6, ratings: 300 });
    expect(shownIds(result)).toEqual(ids(page.slice(0, 4)));
  });

  test('a 4.1★ card passes a 4.1 threshold', () => {
    const page = [card(4.1, 100), card(4.1, 120), card(41 * 0.1, 90)];
    const computed = sift(page, settings({ stars: { min: 4.1, max: 4.6 }, minResults: 0 }));

    expect(computed.thresholds).toEqual({ stars: 4.1, ratings: 100 });
    expect(shownIds(computed)).toEqual(ids(page.slice(0, 2)));

    const locked = sift(page, settings({ minResults: 0 }), { stars: 4.6 - 0.5, ratings: 50 });
    expect(placements(locked)).toEqual(['pass', 'pass', 'pass']);
  });

  test('locked thresholds are used as is, even outside the settings ranges', () => {
    const locked = { stars: 3.0, ratings: 5 };
    const page = [card(3.0, 5), card(2.9, 900), card(4.9, 4)];
    const result = sift(page, settings({ minResults: 0 }), locked);

    expect(result.thresholds).toEqual(locked);
    expect(shownIds(result)).toEqual(ids(page.slice(0, 1)));
    expect(result.hidden).toEqual([
      { id: page[1]!.id, reasons: [{ kind: 'stars', value: 2.9, threshold: 3.0 }] },
      { id: page[2]!.id, reasons: [{ kind: 'ratings', value: 4, threshold: 5 }] },
    ]);
  });
});

describe('classification', () => {
  test('an unreadable page shows everything and reports no counters', () => {
    const page = [card(4.5, null), card(null, 30), card(4.9, 900, ad), card(4.6, null), card(4.8, 800)];
    const result = sift(page, settings());

    expect(result).toEqual({
      shown: page.map(({ id }) => ({ id, placement: 'pass', unchecked: false })),
      hidden: [],
      thresholds: null,
      fallbackStep: 0,
      fallbackAdded: 0,
      sponsoredHidden: 0,
      awaitingBreakdown: [],
      breakdownUnavailable: 0,
      pageUnreadable: true,
    });
  });

  test('exactly half unreadable is not an unreadable page', () => {
    const page = [card(4.5, null), card(null, 30), card(4.8, 800), card(4.7, 700)];
    const result = sift(page, settings());

    expect(result.pageUnreadable).toBe(false);
    expect(result.hidden.slice(0, 2)).toEqual([
      { id: page[0]!.id, reasons: [{ kind: 'unreadable' }] },
      { id: page[1]!.id, reasons: [{ kind: 'unreadable' }] },
    ]);
  });

  test('sponsored cards count toward the unreadable share only when they are not hidden', () => {
    const page = [card(4.5, null), card(null, 30), card(4.8, 800), card(4.7, 700, ad), card(4.6, 600, ad)];

    expect(sift(page, settings()).pageUnreadable).toBe(true);
    expect(sift(page, settings({ hideSponsored: false })).pageUnreadable).toBe(false);
  });

  test('sponsored cards are sifted like any other when hideSponsored is off', () => {
    const page = [card(4.8, 800, ad), card(4.0, 800, ad)];
    const result = sift(page, settings({ hideSponsored: false, minResults: 0 }));

    expect(result.sponsoredHidden).toBe(0);
    expect(shownIds(result)).toEqual(ids(page.slice(0, 1)));
    expect(result.hidden[0]?.reasons).toEqual([{ kind: 'stars', value: 4.0, threshold: 4.6 }]);
  });

  test('unrated cards are hidden when showUnrated is off and never count toward minResults', () => {
    const page = [card(null, null), card(4.2, 0), card(4.0, 100), card(3.9, 100), card(3.8, 100)];
    const result = sift(page, settings({ showUnrated: false }));

    expect(result.fallbackAdded).toBe(3);
    expect(placements(result)).toEqual(['fallback', 'fallback', 'fallback']);
    expect(result.hidden).toEqual([
      { id: page[0]!.id, reasons: [{ kind: 'unrated' }] },
      { id: page[1]!.id, reasons: [{ kind: 'unrated' }] },
    ]);
  });

  test('a hidden rated card lists every check it failed', () => {
    const page = [card(4.8, 900), card(4.0, 10, { breakdown: ready(40, 20) })];
    const result = sift(page, settings({ minResults: 1, ...bothFilters }), { stars: 4.6, ratings: 500 });

    expect(result.hidden).toEqual([
      {
        id: page[1]!.id,
        reasons: [
          { kind: 'stars', value: 4.0, threshold: 4.6 },
          { kind: 'ratings', value: 10, threshold: 500 },
          { kind: 'fiveStar', value: 40, threshold: 70 },
          { kind: 'oneStar', value: 20, threshold: 5 },
        ],
      },
    ]);
  });
});

describe('order', () => {
  const page = () => [
    card(4.6, 600),
    card(4.9, 40000),
    card(4.1, 9000),
    card(null, null),
    card(4.7, 3000),
    card(3.0, 50000),
  ];

  test('passing cards keep input order, then fallback by score, then unrated', () => {
    const cards = page();
    const result = sift(cards, settings({ minResults: 5 }), { stars: 4.6, ratings: 500 });

    expect(shownIds(result)).toEqual(ids([cards[0]!, cards[1]!, cards[4]!, cards[2]!, cards[5]!, cards[3]!]));
    expect(placements(result)).toEqual(['pass', 'pass', 'pass', 'fallback', 'fallback', 'unrated']);
  });

  test('sortByScore orders passing cards by adjusted score', () => {
    const cards = page();
    const result = sift(cards, settings({ minResults: 0, sortByScore: true }), { stars: 4.6, ratings: 500 });

    expect(shownIds(result)).toEqual(ids([cards[1]!, cards[4]!, cards[0]!, cards[3]!]));
  });

  test('a 5.0★ card with 30 ratings ranks below a 4.7★ card with 20,000', () => {
    const cards = [card(5.0, 30), card(4.7, 20000), card(4.2, 400), card(4.4, 1200), card(4.5, 90)];
    const result = sift(cards, settings({ minResults: 0, sortByScore: true }), { stars: 1, ratings: 0 });

    expect(shownIds(result).indexOf(cards[1]!.id)).toBeLessThan(shownIds(result).indexOf(cards[0]!.id));
  });

  test('equal scores keep input order', () => {
    const cards = [card(4.0, 100), card(4.0, 100), card(4.0, 100)];
    const result = sift(cards, settings());

    expect(shownIds(result)).toEqual(ids(cards));
  });
});

describe('breakdown filters', () => {
  const filters = settings({ minResults: 0, ...bothFilters });
  const locked = { stars: 4.0, ratings: 10 };

  test('pending, unavailable and ready breakdowns', () => {
    const page = [
      card(4.5, 100),
      card(4.5, 100, { breakdown: { state: 'pending' } }),
      card(4.5, 100, { breakdown: { state: 'unavailable', reason: 'cap' } }),
      card(4.5, 100, { breakdown: ready(70, 5) }),
      card(4.5, 100, { breakdown: ready(69, 5) }),
      card(4.5, 100, { breakdown: ready(80, 6) }),
      card(3.5, 100, { breakdown: { state: 'unavailable', reason: 'error' } }),
    ];
    const result = sift(page, filters, locked);

    expect(result.shown).toEqual([
      { id: page[0]!.id, placement: 'pending', unchecked: false },
      { id: page[1]!.id, placement: 'pending', unchecked: false },
      { id: page[2]!.id, placement: 'pass', unchecked: true },
      { id: page[3]!.id, placement: 'pass', unchecked: false },
    ]);
    expect(result.awaitingBreakdown).toEqual(ids(page.slice(0, 2)));
    expect(result.breakdownUnavailable).toBe(1);
    expect(result.hidden).toEqual([
      { id: page[4]!.id, reasons: [{ kind: 'fiveStar', value: 69, threshold: 70 }] },
      { id: page[5]!.id, reasons: [{ kind: 'oneStar', value: 6, threshold: 5 }] },
      { id: page[6]!.id, reasons: [{ kind: 'stars', value: 3.5, threshold: 4.0 }] },
    ]);
  });

  test('only the enabled filter applies', () => {
    const page = [card(4.5, 100, { breakdown: ready(10, 50) })];
    const result = sift(page, settings({ minResults: 0, oneStar: { enabled: true, maxPct: 50 } }), locked);

    expect(placements(result)).toEqual(['pass']);
  });

  test('pending cards count toward minResults provisionally', () => {
    const page = [card(4.5, 100), card(4.5, 100), card(4.5, 100), card(3.0, 100)];
    const result = sift(page, { ...filters, minResults: 3 }, locked);

    expect(placements(result)).toEqual(['pending', 'pending', 'pending']);
    expect(result.fallbackAdded).toBe(0);
  });

  test('fallback ignores the breakdown filters', () => {
    const page = [card(4.5, 100, { breakdown: ready(10, 50) }), card(3.0, 100)];
    const result = sift(page, { ...filters, minResults: 1 }, locked);

    expect(result.shown).toEqual([{ id: page[0]!.id, placement: 'fallback', unchecked: false }]);
    expect(result.fallbackStep).toBe(1);
  });

  test('breakdowns are ignored when both filters are off', () => {
    const page = [
      card(4.5, 100),
      card(4.5, 100, { breakdown: { state: 'unavailable', reason: 'no-url' } }),
      card(4.5, 100, { breakdown: ready(0, 100) }),
    ];
    const result = sift(page, settings({ minResults: 0 }), locked);

    expect(result.shown).toEqual(page.map(({ id }) => ({ id, placement: 'pass', unchecked: false })));
    expect(result.awaitingBreakdown).toEqual([]);
    expect(result.breakdownUnavailable).toBe(0);
  });
});

test('an empty page has fallbackStep 0', () => {
  expect(sift([], settings())).toEqual({
    shown: [],
    hidden: [],
    thresholds: { stars: 4.4, ratings: 25 },
    fallbackStep: 0,
    fallbackAdded: 0,
    sponsoredHidden: 0,
    awaitingBreakdown: [],
    breakdownUnavailable: 0,
    pageUnreadable: false,
  });
});

describe('properties', () => {
  const CASES = 10_000;
  const BASE_SEED = 0x51f7e5;

  function mulberry32(seed: number): () => number {
    let a = seed >>> 0;
    return () => {
      a = (a + 0x6d2b79f5) >>> 0;
      let t = a;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  interface Case {
    products: Product[];
    settings: Settings;
    locked: Thresholds | undefined;
    random: () => number;
  }

  function generate(random: () => number): Case {
    const int = (min: number, max: number) => min + Math.floor(random() * (max - min + 1));
    const chance = (p: number) => random() < p;
    const stars = () => int(10, 50) / 10;
    const count = () => (chance(0.05) ? 0 : Math.floor(10 ** (random() * 5)));
    const pct = () => int(0, 100);
    const unreadableShare = chance(0.05) ? 0.7 : 0.05;

    const products: Product[] = [];
    const length = int(0, 60);
    for (let id = 0; id < length; id++) {
      const variantOf = products.length > 0 && chance(0.2) ? products[int(0, products.length - 1)] : undefined;
      let rating: number | null = variantOf ? variantOf.rating : chance(0.8) ? int(35, 50) / 10 : stars();
      let ratingsCount: number | null = variantOf ? variantOf.ratingsCount : count();
      if (!variantOf && rating !== null && chance(0.1)) rating = Math.round(rating * 10) * 0.1;
      if (chance(0.08)) [rating, ratingsCount] = [null, null];
      else if (chance(unreadableShare)) {
        if (chance(0.5)) rating = null;
        else ratingsCount = null;
      }

      const roll = random();
      const breakdown: Breakdown | undefined =
        roll < 0.3
          ? undefined
          : roll < 0.4
            ? { state: 'pending' }
            : roll < 0.55
              ? { state: 'unavailable', reason: 'error' }
              : { state: 'ready', fiveStarPct: pct(), oneStarPct: pct() };
      products.push({ id, asin: `A${id}`, rating, ratingsCount, sponsored: chance(0.15), breakdown });
    }

    const settings = normalizeSettings({
      stars: { min: stars(), max: stars() },
      ratings: { min: Math.floor(10 ** (random() * 3.5)), max: Math.floor(10 ** (random() * 5)) },
      targetResults: int(1, 60),
      minResults: chance(0.8) ? int(0, 10) : int(0, 60),
      fiveStar: { enabled: chance(0.4), minPct: pct() },
      oneStar: { enabled: chance(0.4), maxPct: pct() },
      hideSponsored: chance(0.7),
      showUnrated: chance(0.7),
      sortByScore: chance(0.3),
    });
    const locked = chance(0.2) ? { stars: stars(), ratings: Math.floor(10 ** (random() * 4)) } : undefined;
    return { products, settings, locked, random };
  }

  const t = (x: number) => Math.round(x * 10);

  function ratedCards({ products, settings }: Case): Product[] {
    return products.filter(
      (p) =>
        !(settings.hideSponsored && p.sponsored) && p.rating !== null && p.ratingsCount !== null && p.ratingsCount > 0,
    );
  }

  function uniquePool(rated: Product[]): { stars: number; count: number }[] {
    const pool = new Map<string, { stars: number; count: number }>();
    for (const p of rated) {
      pool.set(`${t(p.rating!)}/${p.ratingsCount}`, { stars: t(p.rating!), count: p.ratingsCount! });
    }
    return [...pool.values()];
  }

  function literalLevel(pool: { stars: number; count: number }[], settings: Settings) {
    const k = Math.min(settings.targetResults, Math.max(1, Math.ceil(pool.length / 2)));
    for (let level = t(settings.stars.max); level >= t(settings.stars.min); level--) {
      const q = pool.filter((u) => u.stars >= level && u.count >= settings.ratings.min);
      if (q.length >= k) {
        const kth = q.map((u) => u.count).sort((a, b) => b - a)[k - 1]!;
        return { k, thresholds: { stars: level / 10, ratings: Math.min(settings.ratings.max, kth) } };
      }
    }
    return { k, thresholds: null };
  }

  function check(condition: boolean, message: string): asserts condition {
    if (!condition) throw new Error(message);
  }

  function forAllPages(property: (page: Case, result: SiftResult) => void) {
    for (let i = 0; i < CASES; i++) {
      const seed = BASE_SEED + i;
      const page = generate(mulberry32(seed));
      try {
        property(page, sift(page.products, page.settings, page.locked));
      } catch (error) {
        throw new Error(`Property failed for seed ${seed}: ${error instanceof Error ? error.message : String(error)}`, {
          cause: error,
        });
      }
    }
  }

  test(`every input id appears exactly once in shown ∪ hidden (${CASES} pages)`, () => {
    forAllPages(({ products }, result) => {
      const seen = [...shownIds(result), ...result.hidden.map((h) => h.id)].sort((a, b) => a - b);
      check(JSON.stringify(seen) === JSON.stringify(ids(products)), `ids ${JSON.stringify(seen)}`);
    });
  });

  test('every hidden card has a reason, and breakdown reasons only come from ready breakdowns', () => {
    forAllPages(({ products }, result) => {
      for (const { id, reasons } of result.hidden) {
        check(reasons.length > 0, `card ${id} has no reason`);
        const breakdownReason = reasons.some((r) => r.kind === 'fiveStar' || r.kind === 'oneStar');
        check(!breakdownReason || products[id]?.breakdown?.state === 'ready', `card ${id} has a breakdown reason`);
      }
    });
  });

  test('computed thresholds stay within the settings ranges', () => {
    forAllPages(({ settings, locked }, result) => {
      if (locked || !result.thresholds) return;
      const { stars, ratings } = result.thresholds;
      check(stars >= settings.stars.min && stars <= settings.stars.max, `stars ${stars}`);
      check(ratings >= settings.ratings.min && ratings <= settings.ratings.max, `ratings ${ratings}`);
      check(t(stars) / 10 === stars, `stars ${stars} is not in tenths`);
    });
  });

  test('at least min(minResults, rated count) rated cards are shown', () => {
    forAllPages((page, result) => {
      const rated = new Set(ids(ratedCards(page)));
      const shownRated = result.shown.filter((s) => rated.has(s.id)).length;
      const expected = Math.min(page.settings.minResults, rated.size);
      check(shownRated >= expected, `${shownRated} rated shown, expected at least ${expected}`);
    });
  });

  test('resolving a pending card to ready never removes a fallback card', () => {
    let resolved = 0;
    forAllPages((page, result) => {
      const pending = result.shown.filter((s) => s.placement === 'pending');
      const target = pending[Math.floor(page.random() * pending.length)];
      if (!target) return;
      resolved++;
      const breakdown: Breakdown = ready(Math.floor(page.random() * 101), Math.floor(page.random() * 101));
      const products = page.products.map((p) => (p.id === target.id ? { ...p, breakdown } : p));
      const after = sift(products, page.settings, page.locked);
      const fallbackAfter = new Set(after.shown.filter((s) => s.placement === 'fallback').map((s) => s.id));
      for (const s of result.shown) {
        check(s.placement !== 'fallback' || fallbackAfter.has(s.id), `fallback card ${s.id} removed`);
      }
    });
    expect(resolved).toBeGreaterThan(1000);
  });

  test('computed thresholds match the level loop, and a chosen level lets at least k of U pass', () => {
    let chosen = 0;
    forAllPages((page, result) => {
      if (page.locked || !result.thresholds) return;
      const pool = uniquePool(ratedCards(page));
      const { k, thresholds } = literalLevel(pool, page.settings);
      const expected = thresholds ?? { stars: page.settings.stars.min, ratings: page.settings.ratings.min };
      check(
        JSON.stringify(result.thresholds) === JSON.stringify(expected),
        `thresholds ${JSON.stringify(result.thresholds)}, expected ${JSON.stringify(expected)}`,
      );
      if (!thresholds) return;
      chosen++;
      const passing = pool.filter((u) => u.count >= thresholds.ratings && u.stars >= t(thresholds.stars)).length;
      check(passing >= k, `${passing} of U pass, k = ${k}`);
    });
    expect(chosen).toBeGreaterThan(1000);
  });
});

test('sifting 60 cards takes well under 1 ms on average', () => {
  const random = (() => {
    let seed = 7;
    return () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  })();
  const page: Product[] = Array.from({ length: 60 }, (_, id) => ({
    id,
    asin: `B${id}`,
    rating: id % 13 === 0 ? null : Math.round(35 + random() * 15) / 10,
    ratingsCount: id % 13 === 0 ? null : Math.floor(10 ** (random() * 5)),
    sponsored: id % 9 === 0,
    breakdown: id % 3 === 0 ? undefined : ready(Math.floor(random() * 100), Math.floor(random() * 20)),
  }));
  const heavy = settings({ ...bothFilters, sortByScore: true });

  for (let i = 0; i < 500; i++) sift(page, heavy);
  const runs = 5000;
  const start = performance.now();
  for (let i = 0; i < runs; i++) sift(page, heavy);
  const average = (performance.now() - start) / runs;

  expect(average, `average ${average.toFixed(4)} ms`).toBeLessThan(1);
});

describe('pinned details', () => {
  const everything: Thresholds = { stars: 1, ratings: 0 };
  const ranked = (cards: Product[]) =>
    sift(cards, settings({ minResults: 0, sortByScore: true }), everything).shown.map((shown) =>
      cards.findIndex((c) => c.id === shown.id),
    );

  test('a 4.1★ card passes a locked threshold that drifted to 4.1000000000000005', () => {
    const page = [card(4.1, 100), card(4.1, 10)];
    const result = sift(page, settings({ minResults: 0 }), { stars: 41 * 0.1, ratings: 50 });
    expect(result.shown.map((s) => s.id)).toEqual([page[0]!.id]);
    expect(result.hidden).toEqual([{ id: page[1]!.id, reasons: [{ kind: 'ratings', value: 10, threshold: 50 }] }]);
  });

  test('the score mean counts each review pool once', () => {
    expect(ranked([card(3.0, 2), card(4.0, 20), card(4.5, 2), card(4.5, 2)])).toEqual([1, 2, 3, 0]);
  });

  test('the score median counts each review pool once', () => {
    expect(ranked([card(3.0, 2), card(4.5, 10), card(4.0, 1000), card(4.0, 1000)])).toEqual([1, 2, 3, 0]);
  });

  test('an even pool uses the mean of the two middle counts', () => {
    expect(ranked([card(3.0, 2), card(3.0, 10), card(4.5, 1000), card(5.0, 50)])).toEqual([3, 2, 0, 1]);
  });

  test('the score weight never drops below ratings.min', () => {
    expect(ranked([card(3.0, 2), card(4.0, 20), card(4.5, 2)])).toEqual([1, 2, 0]);
  });

  test('fallbackStep is the last step that added a card', () => {
    const result = sift([card(4.5, 30), card(4.5, 10)], settings({ minResults: 2 }), { stars: 4.8, ratings: 500 });
    expect(result.fallbackStep).toBe(2);
    expect(result.fallbackAdded).toBe(2);
  });

  test('a null rating with a zero count is unreadable', () => {
    const page = [card(null, 0), card(4.8, 900), card(4.7, 900)];
    expect(sift(page, settings()).hidden).toEqual([{ id: page[0]!.id, reasons: [{ kind: 'unreadable' }] }]);
  });

  test('a fallback card is never unchecked', () => {
    const page = [card(4.0, 100, { breakdown: { state: 'unavailable', reason: 'cap' } })];
    const result = sift(page, settings({ minResults: 1, fiveStar: { enabled: true, minPct: 70 } }));
    expect(result.shown).toEqual([{ id: page[0]!.id, placement: 'fallback', unchecked: false }]);
    expect(result.breakdownUnavailable).toBe(0);
  });
});
