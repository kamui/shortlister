import type { BrowserName } from '../harness';

export const STORES = ['com', 'co.uk', 'de', 'co.jp'] as const;
export type Store = (typeof STORES)[number];

export interface Search {
  id: string;
  store: Store;
  host: string;
  query: string;
  /** Extra URL parameters, each starting with `&`. */
  params: string;
  /** Sets the profile's Accept-Language and the URL's `language` parameter. */
  lang: string;
  browsers: BrowserName[];
}

export const SEARCHES: Search[] = [
  {
    id: 'com-grid',
    store: 'com',
    host: 'www.amazon.com',
    query: 'usb c cable',
    params: '',
    lang: 'en-US',
    browsers: ['chrome', 'firefox'],
  },
  {
    id: 'com-list',
    store: 'com',
    host: 'www.amazon.com',
    query: 'mystery novels',
    params: '&i=stripbooks',
    lang: 'en-US',
    browsers: ['chrome', 'firefox'],
  },
  {
    id: 'co.uk',
    store: 'co.uk',
    host: 'www.amazon.co.uk',
    query: 'usb c cable',
    params: '',
    lang: 'en-GB',
    browsers: ['chrome'],
  },
  {
    id: 'de',
    store: 'de',
    host: 'www.amazon.de',
    query: 'usb c kabel',
    params: '',
    lang: 'de-DE',
    browsers: ['chrome'],
  },
  {
    id: 'co.jp',
    store: 'co.jp',
    host: 'www.amazon.co.jp',
    query: 'usb c ケーブル',
    params: '',
    lang: 'ja-JP',
    browsers: ['chrome'],
  },
];

/** A run passes only when every amazon.com search passed, in either browser. */
export const REQUIRED_SEARCHES = SEARCHES.filter((search) => search.store === 'com').map((search) => search.id);

export const MIN_CARDS = 10;
/**
 * Live rates were 100% on 2026-11-30, and a real markup break drops them to about 0%. 80% lets a 16-card page miss
 * three cards, where 90% would allow one.
 */
export const MIN_RATED_PCT = 80;
export const MIN_POPOVER_PCT = 80;
/** Stores leave out the price of what they won't ship to you: 62% had one on amazon.de from the US on 2026-12-26. */
export const MIN_PRICED_PCT = 30;
export const POPOVER_SAMPLES = 3;
/** Shortlister's default `minResults`. */
export const MIN_RESULTS = 3;

// Load limits toward Amazon: one first load per page, at most one retry each, spaced out.
export const MAX_FIRST_LOADS = 7;
export const LOAD_SPACING_MS = 10_000;
export const RETRY_DELAY_MS = 60_000;
export const POPOVER_SPACING_MS = 1_500;

const pages = SEARCHES.reduce((sum, search) => sum + search.browsers.length, 0);
if (pages > MAX_FIRST_LOADS) throw new Error(`${pages} canary pages exceed the ${MAX_FIRST_LOADS}-load limit`);
