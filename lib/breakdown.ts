import { browser } from '#imports';
import { isCaptchaPage, parseBreakdown } from './amazon';
import type { Breakdown, RatingShares } from './sift';

export type BreakdownResult = Exclude<Breakdown, { state: 'pending' }>;

interface CacheEntry extends RatingShares {
  at: number;
}

const PREFIX = 'bd:';
const BACKOFF_KEY = 'bd:backoffUntil';
const PRUNED_KEY = 'bd:prunedAt';
const TTL_MS = 24 * 60 * 60 * 1000;
const PRUNE_INTERVAL_MS = 60 * 60 * 1000;
const BACKOFF_MS = 30 * 60 * 1000;
const CONCURRENCY = 3;
const CAP = 20;
// Leaves room for one page's worth of new entries under the spec's 2,000-entry ceiling.
const MAX_ENTRIES = 2000 - CAP;

const isPct = (value: unknown): boolean =>
  typeof value === 'number' && value % 1 === 0 && value >= 0 && value <= 100;

const isMiddlePcts = (value: unknown): boolean =>
  Array.isArray(value) && value.length === 3 && value.every(isPct);

const unavailable = (reason: 'no-url' | 'cap' | 'backoff' | 'error'): BreakdownResult => ({
  state: 'unavailable',
  reason,
});

/** Deletes the cached breakdowns. The backoff stays, so switching the filters and bars off and on can't skip it. */
export async function clearBreakdownCache(): Promise<void> {
  const keys = Object.keys(await browser.storage.local.get(null)).filter(
    (key) => key.startsWith(PREFIX) && key !== BACKOFF_KEY,
  );
  if (keys.length > 0) await browser.storage.local.remove(keys);
}

export function createBreakdownLoader(opts: { origin: string; fetch?: typeof fetch; now?: () => number }): {
  /** Each ASIN with its breakdown, if a fresh one is already in the cache. Never rejects or sends a request. */
  cached(asins: string[]): Promise<[string, BreakdownResult | undefined][]>;
  request(asin: string, popoverUrl: string | null): Promise<BreakdownResult>;
  isRateLimited(): boolean;
} {
  const { origin, hostname, protocol } = new URL(opts.origin);
  // Firefox MV3 runs content-script fetch in the page's context, so the global fetch sends the page's cookies.
  // https://developer.mozilla.org/en-US/docs/Mozilla/Add-ons/WebExtensions/Content_scripts#xhr_and_fetch
  const fetchPage = opts.fetch ?? ((input, init) => fetch(input, init));
  const now = opts.now ?? Date.now;
  const inFlight = new Map<string, Promise<BreakdownResult>>();
  const waiting: (() => void)[] = [];
  let active = 0;
  let reserved = 0;
  let backoffUntil = 0;
  let pruned: Promise<void> | undefined;

  const isFresh = (value: unknown): value is CacheEntry => {
    const entry = value as Partial<CacheEntry> | undefined;
    return (
      typeof entry?.at === 'number' &&
      isPct(entry.fiveStarPct) &&
      isPct(entry.oneStarPct) &&
      // Entries stored before the rating bars lack this, and are fetched again.
      (entry.middlePcts === null || isMiddlePcts(entry.middlePcts)) &&
      entry.at <= now() &&
      now() - entry.at < TTL_MS
    );
  };

  const keyOf = (asin: string) => `${PREFIX}${hostname}:${asin}`;

  const fromCache = (entry: unknown): BreakdownResult | undefined => {
    if (!isFresh(entry)) return undefined;
    const { fiveStarPct, oneStarPct, middlePcts } = entry;
    return { state: 'ready', fiveStarPct, oneStarPct, middlePcts };
  };

  const noteBackoff = (stored: unknown) => {
    if (typeof stored === 'number') backoffUntil = Math.max(backoffUntil, stored);
  };

  async function prune() {
    const prunedAt = (await browser.storage.local.get(PRUNED_KEY))[PRUNED_KEY];
    if (typeof prunedAt === 'number' && prunedAt <= now() && now() - prunedAt < PRUNE_INTERVAL_MS) return;
    const all = await browser.storage.local.get(null);
    const fresh: [string, number][] = [];
    const remove: string[] = [];
    for (const [key, value] of Object.entries(all)) {
      if (!key.startsWith(PREFIX) || key === BACKOFF_KEY || key === PRUNED_KEY) continue;
      if (isFresh(value)) fresh.push([key, value.at]);
      else remove.push(key);
    }
    fresh.sort((a, b) => b[1] - a[1]);
    remove.push(...fresh.slice(MAX_ENTRIES).map(([key]) => key));
    if (remove.length > 0) await browser.storage.local.remove(remove);
    await browser.storage.local.set({ [PRUNED_KEY]: now() });
  }

  async function acquire(): Promise<boolean> {
    if (active < CONCURRENCY) {
      active++;
      return false;
    }
    await new Promise<void>((resolve) => waiting.push(resolve));
    return true;
  }

  function release() {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }

  async function backOff(): Promise<BreakdownResult> {
    backoffUntil = Math.max(backoffUntil, now() + BACKOFF_MS);
    await browser.storage.local.set({ [BACKOFF_KEY]: backoffUntil }).catch(() => {});
    return unavailable('backoff');
  }

  async function fetchBreakdown(url: string, key: string): Promise<BreakdownResult> {
    const waited = await acquire();
    try {
      if (waited) noteBackoff((await browser.storage.local.get(BACKOFF_KEY))[BACKOFF_KEY]);
      if (backoffUntil > now()) {
        reserved--;
        return unavailable('backoff');
      }
      let response: Response;
      let html: string;
      try {
        response = await fetchPage(url, { credentials: 'include' });
        if (response.status === 429 || response.status === 503) return await backOff();
        html = await response.text();
      } catch {
        return unavailable('error');
      }
      const doc = new DOMParser().parseFromString(html, 'text/html');
      if (isCaptchaPage(doc)) return await backOff();
      const parsed = response.ok ? parseBreakdown(doc) : null;
      if (!parsed) return unavailable('error');
      await browser.storage.local.set({ [key]: { at: now(), ...parsed } satisfies CacheEntry }).catch(() => {});
      return { state: 'ready', ...parsed };
    } finally {
      release();
    }
  }

  async function load(asin: string, url: string): Promise<BreakdownResult> {
    try {
      await (pruned ??= prune().catch(() => {}));
      const key = keyOf(asin);
      const stored = await browser.storage.local.get([BACKOFF_KEY, key]);
      noteBackoff(stored[BACKOFF_KEY]);
      const cached = fromCache(stored[key]);
      if (cached) return cached;
      if (backoffUntil > now()) return unavailable('backoff');
      if (reserved >= CAP) return unavailable('cap');
      reserved++;
      return await fetchBreakdown(url, key);
    } catch {
      return unavailable('error');
    }
  }

  return {
    async cached(asins) {
      const stored = await browser.storage.local.get(asins.map(keyOf)).catch((): Record<string, unknown> => ({}));
      return asins.map((asin) => [asin, fromCache(stored[keyOf(asin)])]);
    },
    request(asin, popoverUrl) {
      let url: URL;
      try {
        url = new URL(popoverUrl ?? '');
      } catch {
        return Promise.resolve(unavailable('no-url'));
      }
      if (url.origin !== origin || url.protocol !== protocol || url.username || url.password) {
        return Promise.resolve(unavailable('no-url'));
      }
      let pending = inFlight.get(asin);
      if (!pending) {
        pending = load(asin, url.href).finally(() => inFlight.delete(asin));
        inFlight.set(asin, pending);
      }
      return pending;
    },
    isRateLimited: () => backoffUntil > now(),
  };
}
