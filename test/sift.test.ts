import { describe, expect, test } from 'vitest';
import { DEFAULT_SETTINGS, LIMITS, normalizeSettings, type Settings } from '../lib/settings-model';
import { sift, type Breakdown, type Product, type SiftResult, type Thresholds } from '../lib/sift';
import source from '../lib/sift.ts?raw';

let nextId = 1;

function card(rating: number | null, ratingsCount: number | null, extra: Partial<Product> = {}): Product {
  const id = nextId++;
  return { id, asin: `B${String(id).padStart(9, '0')}`, rating, ratingsCount, sponsored: false, ...extra };
}

const PAGE_ORDER_NO_BREAKDOWNS: Settings = {
  ...DEFAULT_SETTINGS,
  sortBy: 'amazon',
  fiveStar: { ...DEFAULT_SETTINGS.fiveStar, enabled: false },
  oneStar: { ...DEFAULT_SETTINGS.oneStar, enabled: false },
  ratingBars: false,
};

function settings(overrides: Partial<Settings> = {}): Settings {
  return { ...PAGE_ORDER_NO_BREAKDOWNS, ...overrides };
}

const ids = (products: Product[]) => products.map((p) => p.id);
const shownIds = (result: SiftResult) => result.shown.map((s) => s.id);
const placements = (result: SiftResult) => result.shown.map((s) => s.placement);
const ready = (fiveStarPct: number, oneStarPct: number): Breakdown => ({
  state: 'ready',
  fiveStarPct,
  oneStarPct,
  middlePcts: null,
});
const ad = { sponsored: true };
const bothFilters = { fiveStar: { enabled: true, minPct: 70 }, oneStar: { enabled: true, maxPct: 5 } };

test('imports nothing from WXT', () => {
  expect(source).not.toMatch(/['"](#imports|wxt(\/[^'"]*)?|@wxt-dev\/[^'"]*)['"]/);
});

describe('thresholds', () => {
  test('a rich page takes its cutoffs from its top 10, and a few more results pass too', () => {
    const page = Array.from({ length: 20 }, (_, i) => card(4.6 + (i % 3) / 10, 1000 + i * 937));
    const result = sift(page, settings());

    expect(result.thresholds).toEqual({ stars: 4.7, ratings: 2874 });
    expect(shownIds(result)).toEqual(ids(page.filter((p, i) => i % 3 !== 0 && p.ratingsCount! >= 2874)));
    expect(result.shown).toHaveLength(12);
    expect(result.fallbackStep).toBe(0);
  });

  test('thin 4.8–4.9★ listings do not hide an established 4.7★ product', () => {
    const thin = [
      [4.9, 27],
      [4.8, 34],
      [4.9, 41],
      [4.8, 48],
      [4.9, 55],
      [4.8, 62],
      [4.9, 69],
      [4.8, 76],
      [4.9, 83],
      [4.8, 90],
    ].map(([rating, count]) => card(rating!, count!));
    const established = card(4.7, 84211);
    const others = [
      [4.6, 12000],
      [4.5, 5400],
      [4.6, 3100],
      [4.4, 9800],
      [4.5, 2200],
      [4.3, 15000],
      [4.2, 700],
      [4.6, 450],
      [4.5, 1300],
    ].map(([rating, count]) => card(rating!, count!));
    const result = sift([...thin, established, ...others], settings());

    expect(result.thresholds).toEqual({ stars: 4.7, ratings: 27 });
    expect(shownIds(result)).toEqual(ids([...thin, established]));
    expect(result.hidden.map((h) => h.id)).toEqual(ids(others));
  });

  test('high stars with thin counts cut at the k-th largest count', () => {
    const page = Array.from({ length: 10 }, (_, i) => card(4.7, 40 + i * 20));
    const result = sift(page, settings());

    expect(result.thresholds).toEqual({ stars: 4.7, ratings: 140 });
    expect(shownIds(result)).toEqual(ids(page.slice(5)));
  });

  test('with the shortlist off, everything that meets both minimums passes', () => {
    const page = [...Array.from({ length: 20 }, (_, i) => card(4.6 + (i % 3) / 10, 1000 + i * 937)), card(4.3, 9000)];
    const on = sift(page, settings());
    const off = sift(page, settings({ shortlist: { enabled: false, size: 10 } }));

    expect(on.thresholds).toEqual({ stars: 4.7, ratings: 2874 });
    expect(on.shown).toHaveLength(12);
    expect(off.thresholds).toEqual({ stars: 4.4, ratings: 25 });
    expect(shownIds(off)).toEqual(ids(page.slice(0, 20)));
    expect(off.hidden).toEqual([{ id: page[20]!.id, reasons: [{ kind: 'stars', value: 4.3, threshold: 4.4 }] }]);
  });

  test('with the shortlist off, more than half the rated results can pass', () => {
    const page = Array.from({ length: 10 }, (_, i) => card(4.7, 40 + i * 20));
    const largest = sift(page, settings({ shortlist: { enabled: true, size: 60 } }));
    const off = sift(page, settings({ shortlist: { enabled: false, size: 1 } }));

    expect(largest.thresholds).toEqual({ stars: 4.7, ratings: 140 });
    expect(shownIds(largest)).toEqual(ids(page.slice(5)));
    expect(off.thresholds).toEqual({ stars: 4.4, ratings: 25 });
    expect(shownIds(off)).toEqual(ids(page));
  });

  test('a popular page rated 4.4–4.5★ keeps its six best, all rated 4.5★', () => {
    const page = Array.from({ length: 12 }, (_, i) => card(i % 2 ? 4.5 : 4.4, 2000 + i * 1000));
    const result = sift(page, settings());

    expect(result.thresholds).toEqual({ stars: 4.5, ratings: 3000 });
    expect(shownIds(result)).toEqual(ids(page.filter((p) => p.rating === 4.5)));
  });

  test('fewer than k results meeting both minimums use the minimums', () => {
    const page = [
      card(4.6, 300),
      card(4.4, 25),
      card(4.9, 24),
      card(4.3, 9000),
      card(4.2, 4000),
      card(4.0, 800),
      card(5.0, 3),
      card(3.9, 12000),
    ];
    const result = sift(page, settings({ minResults: 0 }));

    expect(result.thresholds).toEqual({ stars: 4.4, ratings: 25 });
    expect(shownIds(result)).toEqual(ids(page.slice(0, 2)));
  });

  test('a tie at the k-th score goes to more ratings', () => {
    // The pool's mean is 4.0★ and its median count 300, so both score exactly 4.25.
    const fewer = card(5.0, 100);
    const more = card(4.5, 300);
    const page = [fewer, more, card(4.0, 300), card(3.5, 50), card(3.5, 300), card(3.5, 5000)];
    const result = sift(page, settings({ shortlist: { enabled: true, size: 1 }, minResults: 0 }));

    expect(result.thresholds).toEqual({ stars: 4.5, ratings: 300 });
    expect(shownIds(result)).toEqual([more.id]);
    expect(result.hidden[0]).toEqual({ id: fewer.id, reasons: [{ kind: 'ratings', value: 100, threshold: 300 }] });
  });

  test('a tie at a mean that floats cannot hold, such as 4.4★, still goes to more ratings', () => {
    // The pool's mean is exactly 4.4★, so every 4.4★ entry ties at 4.4 but rounds to slightly different floats.
    const above = [4.6, 4.7, 4.8, 4.6, 4.7, 4.8].map((rating, i) => card(rating, 9000 + i));
    const atMean = Array.from({ length: 8 }, (_, i) => card(4.4, 100 * (i + 1)));
    const below = Array.from({ length: 6 }, (_, i) => card(4.1, 50 + i));
    const result = sift([...above, ...atMean, ...below], settings());

    expect(result.thresholds).toEqual({ stars: 4.4, ratings: 500 });
    expect(shownIds(result)).toEqual([...ids(above), ...ids(atMean.slice(4))]);
  });

  test('scores about 5e-13 apart still rank by score, not as a tie', () => {
    // Just below the 4.504★ mean, 1,000,000 ratings score slightly higher than 1,000,020.
    const thin = [...Array.from({ length: 11 }, (_, i) => card(4.2, 5 + i)), card(4.3, 20)];
    const leaders = Array.from({ length: 9 }, (_, i) => card(4.9, 2_000_000 + i));
    const higher = card(4.5, 1_000_000);
    const lower = card(4.5, 1_000_020);
    const result = sift([...thin, ...leaders, higher, lower], settings());

    expect(result.thresholds).toEqual({ stars: 4.5, ratings: 1_000_000 });
    expect(shownIds(result)).toEqual([...ids(leaders), higher.id, lower.id]);
  });

  test('16 cards with 10 rated use k = 5', () => {
    const rated = Array.from({ length: 10 }, (_, i) => card(4.8, 30 * (i + 1)));
    const unrated = Array.from({ length: 6 }, () => card(null, null));
    const result = sift([...rated, ...unrated], settings());

    expect(result.thresholds).toEqual({ stars: 4.8, ratings: 180 });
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

    expect(result.thresholds).toEqual({ stars: 4.8, ratings: 320 });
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
    const computed = sift(page, settings({ minStars: 4.1, minResults: 0 }));

    expect(computed.thresholds).toEqual({ stars: 4.1, ratings: 100 });
    expect(shownIds(computed)).toEqual(ids(page.slice(0, 2)));

    const locked = sift(page, settings({ minResults: 0 }), { stars: 4.6 - 0.5, ratings: 50 });
    expect(placements(locked)).toEqual(['pass', 'pass', 'pass']);
  });

  test('locked thresholds are used as is, even below the minimums', () => {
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
      ratingBars: new Map(),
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
    expect(result.hidden[0]?.reasons).toEqual([{ kind: 'stars', value: 4.0, threshold: 4.8 }]);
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

  test('score orders passing cards by adjusted score', () => {
    const cards = page();
    const result = sift(cards, settings({ minResults: 0, sortBy: 'score' }), { stars: 4.6, ratings: 500 });

    expect(shownIds(result)).toEqual(ids([cards[1]!, cards[4]!, cards[0]!, cards[3]!]));
  });

  test('a 5.0★ card with 30 ratings ranks below a 4.7★ card with 20,000', () => {
    const cards = [card(5.0, 30), card(4.7, 20000), card(4.2, 400), card(4.4, 1200), card(4.5, 90)];
    const result = sift(cards, settings({ minResults: 0, sortBy: 'score' }), { stars: 1, ratings: 0 });

    expect(shownIds(result).indexOf(cards[1]!.id)).toBeLessThan(shownIds(result).indexOf(cards[0]!.id));
  });

  const mixed = () => [
    card(null, null, { price: 7 }),
    card(4.7, 900, { price: 30 }),
    card(4.8, 5000, { price: null }),
    card(4.9, 700, { price: 12 }),
    card(4.1, 80, { price: 9 }),
    card(4.7, 5000, { price: 12 }),
    card(4.3, 60, { price: 5 }),
    card(null, null, { price: 3 }),
    card(4.6, 800),
  ];
  const cutoffs = { stars: 4.6, ratings: 500 };

  test('lowest price puts the cheapest first in each group, with ties and missing prices in input order', () => {
    const cards = mixed();
    const result = sift(cards, settings({ minResults: 7, sortBy: 'price' }), cutoffs);

    expect(shownIds(result)).toEqual(ids([3, 5, 1, 2, 8, 6, 4, 7, 0].map((i) => cards[i]!)));
    expect(placements(result).slice(5)).toEqual(['fallback', 'fallback', 'unrated', 'unrated']);
  });

  test('most ratings puts the largest count first in each group, with ties in input order', () => {
    const cards = mixed();
    const result = sift(cards, settings({ minResults: 7, sortBy: 'ratings' }), cutoffs);

    expect(shownIds(result)).toEqual(ids([2, 5, 1, 8, 3, 4, 6, 0, 7].map((i) => cards[i]!)));
  });

  test('equal scores keep input order', () => {
    const cards = [card(4.0, 100), card(4.0, 100), card(4.0, 100)];
    const result = sift(cards, settings());

    expect(shownIds(result)).toEqual(ids(cards));
  });
});

describe('1★ shares in the score order', () => {
  const sorted = settings({ minResults: 0, sortBy: 'score' });
  const open = { stars: 1, ratings: 0 };
  const share = (rating: number, count: number, rankingOneStarPct?: number) => card(rating, count, { rankingOneStarPct });
  const order = (cards: Product[], overrides: Partial<Settings> = {}) =>
    shownIds(sift(cards, { ...sorted, ...overrides }, open)).map((id) => cards.findIndex((c) => c.id === id));

  test('fewer 1★ ratings come first when the rating and number of ratings match', () => {
    // The pair from #87: B has more 5★ ratings, but 5% of its ratings are 1★ and only 1% of A's are.
    expect(order([share(4.6, 2000, 5), share(4.6, 2000, 1)])).toEqual([1, 0]);
    expect(order([share(4.6, 2000, 1), share(4.6, 2000, 5)])).toEqual([0, 1]);
  });

  test('a clear winner stays first however many 1★ ratings it has', () => {
    expect(order([share(4.8, 5000, 100), share(4.6, 5000, 0), share(4.5, 5000, 0)])).toEqual([0, 1, 2]);
  });

  test('a small sample gains little from having no 1★ ratings', () => {
    const cards = [share(4.6, 20000, 3), share(4.6, 25, 0), share(4.4, 3000, 3)];
    expect(order(cards)).toEqual([0, 1, 2]);
  });

  test('a big seller with a typical share does not fall behind one with few ratings', () => {
    const cards = [share(4.5, 20000, 3), share(4.5, 30, 3), share(4.4, 900, 3), share(4.6, 900, 3)];
    expect(order(cards)).toEqual(order(cards.map(({ rating, ratingsCount }) => card(rating, ratingsCount))));
  });

  test('an unchecked result counts as typical for its rating', () => {
    const cards = [share(4.6, 2000, 5), share(4.6, 2000), share(4.6, 2000, 1), share(4.6, 2000, 3)];
    expect(order(cards)).toEqual([2, 1, 3, 0]);
  });

  test('checking a highly rated result does not put it ahead of an unchecked one like it', () => {
    const rest = [share(4.6, 2100, 4), share(4.5, 1800, 5), share(4.4, 2200, 7), share(4.5, 1500, 6)];
    for (const leader of [undefined, 1, 2]) {
      expect(order([share(4.8, 2030, leader), share(4.8, 2000, 2), ...rest]).slice(0, 2)).toEqual([0, 1]);
    }
  });

  test.each([2, 3, 4])('an unchecked leader stays first when results like it share %d%', (pct) => {
    const cards = [share(4.6, 2100), share(4.6, 2050, pct), share(4.6, 2000, pct), share(4.6, 1950, pct)];
    expect(order(cards)).toEqual([0, 1, 2, 3]);
    // One extreme share moves only its own result.
    expect(order([...cards, share(4.5, 2000, 12)])).toEqual([0, 1, 2, 3, 4]);
  });

  test('different products with the same number of ratings all count towards what is typical', () => {
    const rest = [share(4.6, 2000, 3), share(4.5, 2000, 4), share(4.4, 2000, 5), share(4.3, 2000, 6)];
    expect(order([share(4.6, 2100), ...rest, share(4.0, 2000, 15)])).toEqual([0, 1, 2, 3, 4, 5]);
  });

  test('hiding a result leaves the others in place', () => {
    const cards = [share(4.6, 2000, 1), share(4.6, 2000), share(4.6, 2000, 3), share(4.6, 2000, 12)].map((c) => ({
      ...c,
      breakdown: ready(80, c.rankingOneStarPct ?? 0),
    }));
    const all = order(cards);
    const hidden = order(cards, { oneStar: { enabled: true, maxPct: 5 } });
    expect(hidden).toEqual(all.filter((i) => i !== 3));
  });

  test('a point which could be rounding only decides a near tie', () => {
    // 1.49% and 1.51% show as 1% and 2%.
    const behind = (count: number) => order([share(4.6, 2000, 2), share(4.6, count, 1), share(4.2, 2000), share(4.4, 2000)]);
    expect(behind(1990).slice(0, 2)).toEqual([1, 0]);
    expect(behind(1800).slice(0, 2)).toEqual([0, 1]);
  });

  test('shares far above typical still order each other', () => {
    expect(order([share(4.6, 2000, 60), share(4.6, 2000, 40), share(4.6, 2000, 20)])).toEqual([2, 1, 0]);
  });

  test('a repeated product counts once towards what is typical', () => {
    // The median is 3%, so the unchecked result ties with that one. Counting 0% three times would make it 0%.
    const cards = [share(4.6, 2000, 0), share(4.6, 2000, 3), share(4.6, 2000), share(4.6, 2000, 7)];
    expect(order(cards)).toEqual([0, 1, 2, 3]);
    expect(order([share(4.6, 2000, 0), share(4.6, 2000, 0), ...cards])).toEqual([0, 1, 2, 3, 4, 5]);
  });

  test('equal shares keep the input order', () => {
    expect(order([share(4.6, 2000, 2), share(4.6, 2000, 2), share(4.6, 2000, 2)])).toEqual([0, 1, 2]);
  });

  test('only the score order uses them', () => {
    const cards = [share(4.6, 2000, 5), share(4.6, 2000, 1)];
    expect(order(cards, { sortBy: 'amazon' })).toEqual([0, 1]);
    const result = sift(cards, { ...sorted, minResults: 2 }, { stars: 4.7, ratings: 0 });
    expect(placements(result)).toEqual(['fallback', 'fallback']);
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

describe('rating bars', () => {
  const locked = { stars: 4.0, ratings: 10 };

  test('with both filters off, passing cards wait for a breakdown but still pass', () => {
    const page = [
      card(4.5, 100),
      card(4.5, 100, { breakdown: ready(0, 100) }),
      card(4.5, 100, { breakdown: { state: 'unavailable', reason: 'cap' } }),
      card(3.5, 100),
      card(null, null),
    ];
    const result = sift(page, settings({ minResults: 0, ratingBars: true }), locked);

    expect(result.shown).toEqual(
      [page[0]!, page[1]!, page[2]!, page[4]!].map(({ id }, index) => ({
        id,
        placement: index === 3 ? 'unrated' : 'pass',
        unchecked: false,
      })),
    );
    expect(result.awaitingBreakdown).toEqual([page[0]!.id]);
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
    ratingBars: new Map(),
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
              : ready(pct(), pct());
      products.push({ id, asin: `A${id}`, rating, ratingsCount, sponsored: chance(0.15), breakdown });
    }

    const settings = normalizeSettings({
      minStars: stars(),
      minRatings: Math.floor(10 ** (random() * 3.5)),
      shortlist: { enabled: chance(0.8), size: int(1, 60) },
      minResults: chance(0.8) ? int(0, 10) : int(0, 60),
      fiveStar: { enabled: chance(0.4), minPct: pct() },
      oneStar: { enabled: chance(0.4), maxPct: pct() },
      hideSponsored: chance(0.7),
      showUnrated: chance(0.7),
      sortBy: chance(0.3) ? 'score' : 'amazon',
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

  function literalTopK(pool: { stars: number; count: number }[], settings: Settings) {
    if (!settings.shortlist.enabled) return { k: 0, top: [], thresholds: null };
    const k = Math.min(settings.shortlist.size, Math.max(1, Math.ceil(pool.length / 2)));
    const eligible = pool.filter((u) => u.stars >= t(settings.minStars) && u.count >= settings.minRatings);
    if (eligible.length < k) return { k, top: eligible, thresholds: null };
    const n = BigInt(pool.length);
    const totalTenths = BigInt(pool.reduce((sum, u) => sum + u.stars, 0));
    const counts = pool.map((u) => u.count).sort((a, b) => a - b);
    const half = Math.floor(counts.length / 2);
    const median = counts.length % 2 === 1 ? counts[half]! : (counts[half - 1]! + counts[half]!) / 2;
    const twiceWeight = BigInt(2 * Math.max(settings.minRatings, median));
    // (weight*mean + count*stars)/(weight + count) as an exact fraction, so ties in the spec's arithmetic stay ties.
    const score = (u: { stars: number; count: number }) => {
      const count = BigInt(u.count);
      return { num: twiceWeight * totalTenths + 2n * n * count * BigInt(u.stars), den: 10n * n * (twiceWeight + 2n * count) };
    };
    const byScore = (a: { stars: number; count: number }, b: { stars: number; count: number }) => {
      const difference = score(b).num * score(a).den - score(a).num * score(b).den;
      return difference > 0n ? 1 : difference < 0n ? -1 : 0;
    };
    const top = eligible.sort((a, b) => byScore(a, b) || b.count - a.count || b.stars - a.stars).slice(0, k);
    const stars = Math.min(...top.map((u) => u.stars)) / 10;
    return { k, top, thresholds: { stars, ratings: Math.min(...top.map((u) => u.count)) } };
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

  test('computed thresholds never fall below the minimums', () => {
    forAllPages(({ settings, locked }, result) => {
      if (locked || !result.thresholds) return;
      const { stars, ratings } = result.thresholds;
      check(stars >= settings.minStars && stars <= LIMITS.stars.max, `stars ${stars}`);
      check(ratings >= settings.minRatings, `ratings ${ratings}`);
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

  test('the order changes nothing but the order', () => {
    let moved = 0;
    forAllPages(({ products, settings, locked, random }) => {
      const priced = products.map((p) => ({ ...p, price: random() < 0.8 ? Math.ceil(random() * 40) : null }));
      const [amazon, ...others] = (['amazon', 'score', 'price', 'ratings'] as const).map((sortBy) => {
        const { shown, oneStarLevel: _, ratingBars, ...rest } = sift(priced, { ...settings, sortBy }, locked);
        const sorted = [...shown].sort((a, b) => a.id - b.id);
        return { order: shown.map(({ id }) => id).join(), rest: JSON.stringify([sorted, [...ratingBars], rest]) };
      });
      for (const { order, rest } of others) {
        check(rest === amazon!.rest, 'something besides the order changed');
        if (order !== amazon!.order) moved++;
      }
    });
    expect(moved).toBeGreaterThan(1000);
  });

  test('1★ shares only swap close scores and never change what is shown', () => {
    forAllPages(({ products, settings, locked, random }, before) => {
      const shares = new Map(products.map((p) => [p.id, random() < 0.6 ? Math.floor(random() * 101) : undefined]));
      const ranked = products.map((p) => ({ ...p, rankingOneStarPct: shares.get(p.id) }));
      const after = sift(ranked, settings, locked);
      const { shown: was, oneStarLevel: _, ...rest } = before;
      const { shown: now, oneStarLevel: __, ...others } = after;
      check(JSON.stringify(rest) === JSON.stringify(others), 'something besides the order changed');
      const sorted = (shown: SiftResult['shown']) => JSON.stringify([...shown].sort((a, b) => a.id - b.id));
      check(sorted(was) === sorted(now), 'a different set is shown');
      now.forEach((entry, i) => {
        if (entry.id === was[i]!.id) return;
        check(settings.sortBy === 'score', 'moved a card in page order');
        check(entry.placement === 'pass' || entry.placement === 'pending', `moved a ${entry.placement} card`);
      });
      const unchecked = (shown: SiftResult['shown']) => shown.filter(({ id }) => shares.get(id) === undefined).map(({ id }) => id);
      check(unchecked(now).join() === unchecked(was).join(), 'reordered cards with no share');
      // The shares can't outweigh a tenth of a star.
      const position = new Map(now.map((entry, i) => [entry.id, i]));
      const kept = was.filter(({ placement }) => placement === 'pass' || placement === 'pending').map(({ id }) => products[id]!);
      for (const a of kept) {
        for (const b of kept) {
          if (settings.sortBy !== 'score' || after.pageUnreadable || t(a.rating!) <= t(b.rating!) || a.ratingsCount !== b.ratingsCount) continue;
          check(position.get(a.id)! < position.get(b.id)!, `${b.rating}★ passed ${a.rating}★ with the same number of ratings`);
        }
      }
    });
  });

  test('computed thresholds match the top k by score, and every top-k entry passes them', () => {
    let chosen = 0;
    forAllPages((page, result) => {
      if (page.locked || !result.thresholds) return;
      const pool = uniquePool(ratedCards(page));
      const { k, top, thresholds } = literalTopK(pool, page.settings);
      const expected = thresholds ?? { stars: page.settings.minStars, ratings: page.settings.minRatings };
      check(
        JSON.stringify(result.thresholds) === JSON.stringify(expected),
        `thresholds ${JSON.stringify(result.thresholds)}, expected ${JSON.stringify(expected)}`,
      );
      const passes = (u: { stars: number; count: number }) =>
        u.count >= result.thresholds!.ratings && u.stars >= t(result.thresholds!.stars);
      check(top.every(passes), `a top-${k} entry fails ${JSON.stringify(result.thresholds)}`);
      if (!thresholds) return;
      chosen++;
      check(top.length === k, `${top.length} top entries, k = ${k}`);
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
  const heavy = settings({ ...bothFilters, sortBy: 'score' });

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
    sift(cards, settings({ minResults: 0, sortBy: 'score' }), everything).shown.map((shown) =>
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

  test('the score weight never drops below minRatings', () => {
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
