import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { clearBreakdownCache, createBreakdownLoader } from '../lib/breakdown';
import { CAPTCHA_FORM_PAGE, CAPTCHA_IMAGE_PAGE, popover, popoverPath } from './fixtures/amazon';

const ORIGIN = 'https://www.amazon.com';
const T0 = Date.UTC(2026, 10, 29);
const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;
const BACKOFF = 30 * 60 * 1000;
const POPOVER = popover([78, 10, 5, 3, 4]);
const READY = { state: 'ready', fiveStarPct: 78, oneStarPct: 4, middlePcts: [10, 5, 3] };

let clock: number;
const now = () => clock;
const urlFor = (asin: string) => `${ORIGIN}${popoverPath(asin)}`;
const cacheKey = (asin: string) => `bd:www.amazon.com:${asin}`;
const asins = (count: number, prefix = 'B') => Array.from({ length: count }, (_, i) => `${prefix}${String(i).padStart(9, '0')}`);
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

function respond(body = POPOVER, status = 200) {
  return vi.fn<typeof fetch>(async () => new Response(body, { status }));
}

function deferredFetch() {
  const pending: ((response: Response) => void)[] = [];
  const fetch = vi.fn<typeof globalThis.fetch>(() => new Promise<Response>((resolve) => pending.push(resolve)));
  return { fetch, resolveNext: () => pending.shift()?.(new Response(POPOVER)) };
}

function loader(fetch: typeof globalThis.fetch) {
  return createBreakdownLoader({ origin: ORIGIN, fetch, now });
}

function request(l: ReturnType<typeof loader>, asin: string) {
  return l.request(asin, urlFor(asin));
}

beforeEach(async () => {
  clock = T0;
  await fakeBrowser.storage.local.clear();
});

describe('no-url', () => {
  test.each([
    ['a null URL', null],
    ['a cross-origin URL', `https://www.amazon.co.uk${popoverPath('B0')}`],
    ['another scheme on the same host', `http://www.amazon.com${popoverPath('B0')}`],
    ['a relative URL', popoverPath('B0')],
    ['a blob URL for the same origin', `blob:${ORIGIN}/0b4d5e6f`],
    ['a URL with credentials', `https://user:pass@www.amazon.com${popoverPath('B0')}`],
  ])('resolves %s to no-url without fetching', async (_, url) => {
    const fetch = respond();
    expect(await loader(fetch).request('B0', url)).toEqual({ state: 'unavailable', reason: 'no-url' });
    expect(fetch).not.toHaveBeenCalled();
  });
});

test('parses each popover response once', async () => {
  const parse = vi.spyOn(DOMParser.prototype, 'parseFromString');
  try {
    expect(await request(loader(respond()), 'B1')).toEqual(READY);
    expect(parse).toHaveBeenCalledOnce();
  } finally {
    parse.mockRestore();
  }
});

test('fetches the given URL with credentials and caches the parsed breakdown', async () => {
  const fetch = respond();
  expect(await request(loader(fetch), 'B1')).toEqual(READY);
  expect(fetch).toHaveBeenCalledExactlyOnceWith(urlFor('B1'), { credentials: 'include' });
  expect(await fakeBrowser.storage.local.get(cacheKey('B1'))).toEqual({
    [cacheKey('B1')]: { at: T0, fiveStarPct: 78, oneStarPct: 4, middlePcts: [10, 5, 3] },
  });
});

test('defaults to the global fetch', async () => {
  const fetch = respond();
  vi.stubGlobal('fetch', fetch);
  try {
    expect(await createBreakdownLoader({ origin: ORIGIN, now }).request('B1', urlFor('B1'))).toEqual(READY);
    expect(fetch).toHaveBeenCalledExactlyOnceWith(urlFor('B1'), { credentials: 'include' });
  } finally {
    vi.unstubAllGlobals();
  }
});

test('runs at most 3 requests at once and starts queued ones as slots free', async () => {
  const { fetch, resolveNext } = deferredFetch();
  const l = loader(fetch);
  const results = asins(5).map((asin) => request(l, asin));

  await flush();
  expect(fetch).toHaveBeenCalledTimes(3);
  resolveNext();
  await flush();
  expect(fetch).toHaveBeenCalledTimes(4);
  resolveNext();
  await flush();
  expect(fetch).toHaveBeenCalledTimes(5);
  resolveNext();
  resolveNext();
  resolveNext();
  expect(await Promise.all(results)).toEqual(Array(5).fill(READY));
});

test('concurrent requests for one ASIN share a single fetch and promise', async () => {
  const fetch = respond();
  const l = loader(fetch);
  const first = request(l, 'B1');
  const second = l.request('B1', urlFor('B1'));

  expect(second).toBe(first);
  expect(await Promise.all([first, second])).toEqual([READY, READY]);
  expect(fetch).toHaveBeenCalledTimes(1);
});

describe('per-page cap', () => {
  test('makes at most 20 network requests and resolves the rest to cap', async () => {
    const fetch = respond();
    const l = loader(fetch);
    const results = await Promise.all(asins(25).map((asin) => request(l, asin)));

    expect(fetch).toHaveBeenCalledTimes(20);
    expect(results.filter((r) => r.state === 'ready')).toHaveLength(20);
    expect(results.filter((r) => r.state === 'unavailable' && r.reason === 'cap')).toHaveLength(5);
  });

  test('does not count cache hits', async () => {
    const cached = asins(10, 'C');
    await fakeBrowser.storage.local.set(
      Object.fromEntries(cached.map((asin) => [cacheKey(asin), { at: T0, fiveStarPct: 50, oneStarPct: 9, middlePcts: null }])),
    );
    const fetch = respond();
    const l = loader(fetch);

    const hits = await Promise.all(cached.map((asin) => request(l, asin)));
    const misses = await Promise.all(asins(20).map((asin) => request(l, asin)));
    const repeats = await Promise.all(asins(20).map((asin) => request(l, asin)));

    expect(hits).toEqual(Array(10).fill({ state: 'ready', fiveStarPct: 50, oneStarPct: 9, middlePcts: null }));
    expect(misses).toEqual(Array(20).fill(READY));
    expect(repeats).toEqual(Array(20).fill(READY));
    expect(fetch).toHaveBeenCalledTimes(20);
    expect(await request(l, 'X000000001')).toEqual({ state: 'unavailable', reason: 'cap' });
  });
});

describe('cache', () => {
  beforeEach(async () => {
    await fakeBrowser.storage.local.set({ [cacheKey('B1')]: { at: T0, fiveStarPct: 61, oneStarPct: 7, middlePcts: null } });
  });

  test('a hit just inside 24 h resolves from storage without fetching', async () => {
    clock = T0 + DAY - 1;
    const fetch = respond();
    expect(await request(loader(fetch), 'B1')).toEqual({ state: 'ready', fiveStarPct: 61, oneStarPct: 7, middlePcts: null });
    expect(fetch).not.toHaveBeenCalled();
  });

  test('an entry exactly 24 h old has expired and is fetched again', async () => {
    clock = T0 + DAY;
    const fetch = respond();
    expect(await request(loader(fetch), 'B1')).toEqual(READY);
    expect(fetch).toHaveBeenCalledOnce();
    expect((await fakeBrowser.storage.local.get(cacheKey('B1')))[cacheKey('B1')]).toEqual({
      at: T0 + DAY,
      fiveStarPct: 78,
      oneStarPct: 4,
      middlePcts: [10, 5, 3],
    });
  });

  test('a future-dated entry is a miss', async () => {
    await fakeBrowser.storage.local.set({ [cacheKey('B1')]: { at: T0 + 10 * DAY, fiveStarPct: 61, oneStarPct: 7, middlePcts: null } });
    const fetch = respond();
    expect(await request(loader(fetch), 'B1')).toEqual(READY);
    expect(fetch).toHaveBeenCalledOnce();
  });

  test('a malformed entry is a miss and is pruned', async () => {
    await fakeBrowser.storage.local.set({ [cacheKey('B1')]: { at: T0, oneStarPct: 7 }, [cacheKey('B2')]: { at: T0, fiveStarPct: 61 } });
    const fetch = respond();
    expect(await request(loader(fetch), 'B1')).toEqual(READY);
    expect(fetch).toHaveBeenCalledOnce();
    expect(await fakeBrowser.storage.local.get(cacheKey('B2'))).toEqual({});
  });

  test.each([
    ['stored before the rating bars', {}],
    ['with malformed middle shares', { middlePcts: [10, 'x', 3] }],
    ['over 100%', { middlePcts: [120, 3, 2] }],
    ['with a negative share', { middlePcts: null, fiveStarPct: -1 }],
    ['with a fractional share', { middlePcts: null, oneStarPct: 1.5 }],
  ])('an entry %s is a miss', async (_, extra) => {
    await fakeBrowser.storage.local.set({ [cacheKey('B1')]: { at: T0, fiveStarPct: 61, oneStarPct: 7, ...extra } });
    const fetch = respond();
    expect(await request(loader(fetch), 'B1')).toEqual(READY);
    expect(fetch).toHaveBeenCalledOnce();
  });

  test('a miss for another ASIN or store fetches', async () => {
    const fetch = respond();
    await request(loader(fetch), 'B2');
    await createBreakdownLoader({ origin: 'https://www.amazon.co.jp', fetch, now }).request(
      'B1',
      `https://www.amazon.co.jp${popoverPath('B1')}`,
    );
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('pruning', () => {
  test('removes expired breakdown entries once per loader and leaves everything else', async () => {
    await fakeBrowser.storage.local.set({
      [cacheKey('OLD1')]: { at: T0 - DAY, fiveStarPct: 1, oneStarPct: 1, middlePcts: null },
      'bd:www.amazon.co.jp:OLD2': { at: T0 - 2 * DAY, fiveStarPct: 1, oneStarPct: 1, middlePcts: null },
      [cacheKey('BAD')]: 'corrupt',
      [cacheKey('FRESH')]: { at: T0 - DAY + 1, fiveStarPct: 1, oneStarPct: 1, middlePcts: null },
      'bd:backoffUntil': T0 - HOUR,
      'bd:prunedAt': T0 - 2 * HOUR,
      other: { at: 0 },
    });
    const get = vi.spyOn(fakeBrowser.storage.local, 'get');
    const remove = vi.spyOn(fakeBrowser.storage.local, 'remove');
    const l = loader(respond());

    await Promise.all([request(l, 'B1'), request(l, 'B2')]);
    await request(l, 'B3');

    expect(get.mock.calls.filter(([keys]) => keys === null)).toHaveLength(1);
    expect(remove).toHaveBeenCalledOnce();
    expect(new Set(remove.mock.calls[0]?.[0])).toEqual(
      new Set([cacheKey('OLD1'), 'bd:www.amazon.co.jp:OLD2', cacheKey('BAD')]),
    );
    expect(Object.keys(await fakeBrowser.storage.local.get(null)).sort()).toEqual(
      ['bd:backoffUntil', 'bd:prunedAt', cacheKey('B1'), cacheKey('B2'), cacheKey('B3'), cacheKey('FRESH'), 'other'].sort(),
    );
    expect(await fakeBrowser.storage.local.get('bd:prunedAt')).toEqual({ 'bd:prunedAt': T0 });
  });

  test('prunes at most once an hour across loaders', async () => {
    const expired = (asin: string) => ({ [cacheKey(asin)]: { at: T0 - 2 * DAY, fiveStarPct: 1, oneStarPct: 1, middlePcts: null } });
    const get = vi.spyOn(fakeBrowser.storage.local, 'get');
    const fullReads = () => get.mock.calls.filter(([keys]) => keys === null).length;
    await fakeBrowser.storage.local.set(expired('OLD1'));
    await request(loader(respond()), 'B1');
    expect(fullReads()).toBe(1);

    await fakeBrowser.storage.local.set(expired('OLD2'));
    clock = T0 + HOUR - 1;
    await request(loader(respond()), 'B2');
    expect(fullReads()).toBe(1);
    expect(await fakeBrowser.storage.local.get(cacheKey('OLD2'))).not.toEqual({});

    clock = T0 + HOUR;
    await request(loader(respond()), 'B3');
    expect(fullReads()).toBe(2);
    expect(await fakeBrowser.storage.local.get(cacheKey('OLD2'))).toEqual({});
  });

  test('a future-dated prune time does not hold pruning off', async () => {
    await fakeBrowser.storage.local.set({
      'bd:prunedAt': T0 + DAY,
      [cacheKey('OLD1')]: { at: T0 - 2 * DAY, fiveStarPct: 1, oneStarPct: 1, middlePcts: null },
    });
    await request(loader(respond()), 'B1');
    expect(await fakeBrowser.storage.local.get(cacheKey('OLD1'))).toEqual({});
    expect(await fakeBrowser.storage.local.get('bd:prunedAt')).toEqual({ 'bd:prunedAt': T0 });
  });

  test('skips the remove call when nothing has expired', async () => {
    await fakeBrowser.storage.local.set({ [cacheKey('FRESH')]: { at: T0, fiveStarPct: 1, oneStarPct: 1, middlePcts: null } });
    const remove = vi.spyOn(fakeBrowser.storage.local, 'remove');
    await request(loader(respond()), 'B1');
    expect(remove).not.toHaveBeenCalled();
  });

  test('evicts the oldest entries so a page of new entries stays within 2,000', async () => {
    const seeded = asins(2000);
    await fakeBrowser.storage.local.set(
      Object.fromEntries(seeded.map((asin, i) => [cacheKey(asin), { at: T0 - DAY + 1 + i, fiveStarPct: 1, oneStarPct: 1, middlePcts: null }])),
    );
    await request(loader(respond()), 'NEW0000001');

    const left = new Set(Object.keys(await fakeBrowser.storage.local.get(null)));
    expect(left.size).toBe(1982);
    expect(left.has('bd:prunedAt')).toBe(true);
    expect(seeded.slice(0, 20).filter((asin) => left.has(cacheKey(asin)))).toEqual([]);
    expect(seeded.slice(20).every((asin) => left.has(cacheKey(asin)))).toBe(true);
    expect(left.has(cacheKey('NEW0000001'))).toBe(true);
  });
});

test('clearing the cache deletes every breakdown and keeps the backoff', async () => {
  await fakeBrowser.storage.local.set({
    [cacheKey('B1')]: { at: T0, fiveStarPct: 1, oneStarPct: 1, middlePcts: null },
    'bd:www.amazon.co.jp:B2': { at: T0, fiveStarPct: 1, oneStarPct: 1, middlePcts: null },
    'bd:prunedAt': T0,
    'bd:backoffUntil': T0 + BACKOFF,
    other: 1,
  });
  await clearBreakdownCache();
  expect(await fakeBrowser.storage.local.get(null)).toEqual({ 'bd:backoffUntil': T0 + BACKOFF, other: 1 });
});

describe('backoff', () => {
  test.each([
    ['HTTP 503', '', 503],
    ['HTTP 429', '', 429],
    ['a captcha form', CAPTCHA_FORM_PAGE, 200],
    ['a captcha image', CAPTCHA_IMAGE_PAGE, 200],
  ])('%s starts a 30 min shared backoff', async (_, body, status) => {
    const fetch = respond(body, status);
    const l = loader(fetch);
    expect(l.isRateLimited()).toBe(false);

    expect(await request(l, 'B1')).toEqual({ state: 'unavailable', reason: 'backoff' });
    expect(l.isRateLimited()).toBe(true);
    expect(await fakeBrowser.storage.local.get('bd:backoffUntil')).toEqual({ 'bd:backoffUntil': T0 + BACKOFF });
    expect(await fakeBrowser.storage.local.get(cacheKey('B1'))).toEqual({});

    clock = T0 + BACKOFF - 1;
    expect(await request(l, 'B2')).toEqual({ state: 'unavailable', reason: 'backoff' });
    expect(fetch).toHaveBeenCalledOnce();

    clock = T0 + BACKOFF;
    fetch.mockImplementation(async () => new Response(POPOVER));
    expect(l.isRateLimited()).toBe(false);
    expect(await request(l, 'B2')).toEqual(READY);
  });

  test('a captcha page with an error status still starts the backoff', async () => {
    const l = loader(respond(CAPTCHA_FORM_PAGE, 403));
    expect(await request(l, 'B1')).toEqual({ state: 'unavailable', reason: 'backoff' });
    expect(await fakeBrowser.storage.local.get('bd:backoffUntil')).toEqual({ 'bd:backoffUntil': T0 + BACKOFF });
  });

  test('a shorter stored backoff never shortens a longer one', async () => {
    await fakeBrowser.storage.local.set({ 'bd:backoffUntil': T0 + 2 * BACKOFF });
    const fetch = respond();
    const l = loader(fetch);
    expect(await request(l, 'B1')).toEqual({ state: 'unavailable', reason: 'backoff' });

    await fakeBrowser.storage.local.set({ 'bd:backoffUntil': T0 + BACKOFF });
    clock = T0 + BACKOFF;
    expect(await request(l, 'B2')).toEqual({ state: 'unavailable', reason: 'backoff' });
    expect(l.isRateLimited()).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('a new backoff never shortens a longer one learned while its request was in flight', async () => {
    let respond503!: () => void;
    const fetch = vi.fn<typeof globalThis.fetch>(
      () => new Promise<Response>((resolve) => (respond503 = () => resolve(new Response('', { status: 503 })))),
    );
    const l = loader(fetch);
    const first = request(l, 'B1');
    await flush();

    await fakeBrowser.storage.local.set({ 'bd:backoffUntil': T0 + 3 * BACKOFF });
    expect(await request(l, 'B2')).toEqual({ state: 'unavailable', reason: 'backoff' });
    respond503();
    expect(await first).toEqual({ state: 'unavailable', reason: 'backoff' });

    clock = T0 + BACKOFF + 1;
    await fakeBrowser.storage.local.set({ 'bd:backoffUntil': 0 });
    expect(await request(l, 'B3')).toEqual({ state: 'unavailable', reason: 'backoff' });
    expect(fetch).toHaveBeenCalledOnce();
  });

  test('a backoff written by one loader is honoured by another', async () => {
    await request(loader(respond('', 503)), 'B1');
    const fetch = respond();
    const other = loader(fetch);

    expect(other.isRateLimited()).toBe(false);
    expect(await request(other, 'B2')).toEqual({ state: 'unavailable', reason: 'backoff' });
    expect(other.isRateLimited()).toBe(true);
    expect(fetch).not.toHaveBeenCalled();
  });

  test('a queued request re-reads the shared backoff before fetching', async () => {
    const { fetch, resolveNext } = deferredFetch();
    const l = loader(fetch);
    const results = asins(4).map((asin) => request(l, asin));
    await flush();

    await fakeBrowser.storage.local.set({ 'bd:backoffUntil': T0 + BACKOFF });
    resolveNext();
    resolveNext();
    resolveNext();

    expect(await Promise.all(results)).toEqual([READY, READY, READY, { state: 'unavailable', reason: 'backoff' }]);
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  test('queued requests skipped by backoff do not use up the cap', async () => {
    const fetch = respond('', 503);
    const l = loader(fetch);
    await Promise.all(asins(25).map((asin) => request(l, asin)));
    expect(fetch).toHaveBeenCalledTimes(3);

    clock = T0 + BACKOFF;
    fetch.mockImplementation(async () => new Response(POPOVER));
    const results = await Promise.all(asins(20, 'N').map((asin) => request(l, asin)));
    expect(results).toEqual(Array(17).fill(READY).concat(Array(3).fill({ state: 'unavailable', reason: 'cap' })));
  });

  test('reports backoff rather than cap once both apply', async () => {
    const l = loader(respond());
    await Promise.all(asins(20).map((asin) => request(l, asin)));
    await fakeBrowser.storage.local.set({ 'bd:backoffUntil': T0 + BACKOFF });

    expect(await request(l, 'X000000001')).toEqual({ state: 'unavailable', reason: 'backoff' });
  });

  test('cached breakdowns are still served during a backoff', async () => {
    await fakeBrowser.storage.local.set({
      'bd:backoffUntil': T0 + BACKOFF,
      [cacheKey('B1')]: { at: T0, fiveStarPct: 61, oneStarPct: 7, middlePcts: null },
    });
    const fetch = respond();
    expect(await request(loader(fetch), 'B1')).toEqual({ state: 'ready', fiveStarPct: 61, oneStarPct: 7, middlePcts: null });
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe('failures', () => {
  test.each([
    ['a network error', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['an unparseable page', async () => new Response('<html><body>nope</body></html>')],
    ['an HTTP error page', async () => new Response(POPOVER, { status: 500 })],
    ['a body read error', async () => ({ ok: true, status: 200, text: () => Promise.reject(new Error('aborted')) }) as Response],
  ])('%s resolves to error, is not cached and is retried', async (_, fail) => {
    const fetch = vi.fn<typeof globalThis.fetch>(fail);
    const l = loader(fetch);

    expect(await request(l, 'B1')).toEqual({ state: 'unavailable', reason: 'error' });
    expect(await fakeBrowser.storage.local.get(cacheKey('B1'))).toEqual({});
    expect(l.isRateLimited()).toBe(false);

    fetch.mockImplementation(async () => new Response(POPOVER));
    expect(await request(l, 'B1')).toEqual(READY);
    expect(fetch).toHaveBeenCalledTimes(2);
  });
});

describe('storage failures', () => {
  test('a failed first read resolves to error without fetching, and later requests recover', async () => {
    const get = vi.spyOn(fakeBrowser.storage.local, 'get').mockRejectedValueOnce(new Error('storage unavailable'));
    const fetch = respond();
    const l = loader(fetch);

    expect(await request(l, 'B1')).toEqual(READY);
    get.mockRejectedValueOnce(new Error('storage unavailable'));
    expect(await request(l, 'B2')).toEqual({ state: 'unavailable', reason: 'error' });
    expect(fetch).toHaveBeenCalledOnce();

    expect(await request(l, 'B2')).toEqual(READY);
  });

  test('every read failing resolves to error without fetching or an unhandled rejection', async () => {
    vi.spyOn(fakeBrowser.storage.local, 'get').mockRejectedValue(new Error('storage unavailable'));
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      const fetch = respond();
      const l = loader(fetch);
      expect(await request(l, 'B1')).toEqual({ state: 'unavailable', reason: 'error' });
      await flush();
      expect(fetch).not.toHaveBeenCalled();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
      vi.restoreAllMocks();
    }
  });

  test('a failed cache write still returns the breakdown', async () => {
    vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValue(new Error('quota'));
    try {
      expect(await request(loader(respond()), 'B1')).toEqual(READY);
      expect(await fakeBrowser.storage.local.get(cacheKey('B1'))).toEqual({});
    } finally {
      vi.restoreAllMocks();
    }
  });

  test('a failed backoff write still reports and honours the backoff', async () => {
    vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValue(new Error('quota'));
    try {
      const fetch = respond('', 503);
      const l = loader(fetch);
      expect(await request(l, 'B1')).toEqual({ state: 'unavailable', reason: 'backoff' });
      expect(await request(l, 'B2')).toEqual({ state: 'unavailable', reason: 'backoff' });
      expect(fetch).toHaveBeenCalledOnce();
    } finally {
      vi.restoreAllMocks();
    }
  });
});

describe('cached', () => {
  test('returns fresh entries without fetching or using up the request cap', async () => {
    const fetch = respond();
    const entry = { at: T0, fiveStarPct: 78, oneStarPct: 4, middlePcts: [10, 5, 3] };
    await fakeBrowser.storage.local.set({
      [cacheKey('B1')]: entry,
      [cacheKey('B2')]: { ...entry, at: T0 - DAY },
      [cacheKey('B3')]: { ...entry, oneStarPct: 'x' },
    });
    const l = loader(fetch);
    expect(await l.cached(['B1', 'B2', 'B3', 'B4'])).toEqual([['B1', READY], ['B2', undefined], ['B3', undefined], ['B4', undefined]]);
    expect(fetch).not.toHaveBeenCalled();
    await Promise.all(asins(21, 'C').map((asin) => request(l, asin)));
    expect(fetch).toHaveBeenCalledTimes(20);
  });
});
