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
  layout: 'grid' | 'list';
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
    layout: 'grid',
    lang: 'en-US',
    browsers: ['chrome', 'firefox'],
  },
  {
    id: 'com-list',
    store: 'com',
    host: 'www.amazon.com',
    query: 'mystery novels',
    params: '&i=stripbooks',
    layout: 'list',
    lang: 'en-US',
    browsers: ['chrome'],
  },
  {
    id: 'co.uk',
    store: 'co.uk',
    host: 'www.amazon.co.uk',
    query: 'usb c cable',
    params: '',
    layout: 'grid',
    lang: 'en-GB',
    browsers: ['chrome'],
  },
  {
    id: 'de',
    store: 'de',
    host: 'www.amazon.de',
    query: 'usb c kabel',
    params: '',
    layout: 'grid',
    lang: 'de-DE',
    browsers: ['chrome'],
  },
  {
    id: 'co.jp',
    store: 'co.jp',
    host: 'www.amazon.co.jp',
    query: 'usb c ケーブル',
    params: '',
    layout: 'grid',
    lang: 'ja-JP',
    browsers: ['chrome'],
  },
];

/** A run is conclusive only when this many distinct searches were checked. */
export const MIN_SEARCHES_CHECKED = 3;

export const MIN_CARDS = 10;
/** 10 points under the lowest rate in three local live runs on 2026-11-30 (100% for both); the canary PR lists them. */
export const MIN_RATED_PCT = 90;
export const MIN_POPOVER_PCT = 90;
export const POPOVER_SAMPLES = 3;
/** Sifter's default `minResults`. */
export const MIN_RESULTS = 3;

// Load limits toward Amazon: one first load per page, at most one retry each, spaced out.
export const MAX_FIRST_LOADS = 6;
export const LOAD_SPACING_MS = 10_000;
export const RETRY_DELAY_MS = 60_000;
export const POPOVER_SPACING_MS = 1_500;

const pages = SEARCHES.reduce((sum, search) => sum + search.browsers.length, 0);
if (pages > MAX_FIRST_LOADS) throw new Error(`${pages} canary pages exceed the ${MAX_FIRST_LOADS}-load limit`);
