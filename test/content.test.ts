import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createStatusBar } from '../entrypoints/content/status-bar';
import { queryKey } from '../entrypoints/content/session';
import { startShortlister } from '../entrypoints/content/shortlister';
import { findResultCards, readCard } from '../lib/amazon';
import { createBreakdownLoader } from '../lib/breakdown';
import { saveSettings as persistSettings, watchSettings } from '../lib/settings';
import { DEFAULT_SETTINGS, type Settings, type Sort } from '../lib/settings-model';
import { sift } from '../lib/sift';
import {
  card,
  MOBILE_SPONSORED_WIDGET,
  mobileCard,
  mobileSearchPage,
  PLAIN_WIDGET,
  popover,
  searchPage,
  SPONSORED_CAROUSEL_WIDGET,
} from './fixtures/amazon';

vi.mock('../lib/sift', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/sift')>();
  return { ...actual, sift: vi.fn(actual.sift) };
});
vi.mock('../lib/amazon', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/amazon')>();
  return { ...actual, findResultCards: vi.fn(actual.findResultCards), readCard: vi.fn(actual.readCard) };
});
vi.mock('../lib/breakdown', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/breakdown')>();
  return { ...actual, createBreakdownLoader: vi.fn(actual.createBreakdownLoader) };
});
vi.mock('../lib/settings', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/settings')>();
  return { ...actual, watchSettings: vi.fn(actual.watchSettings) };
});
vi.mock('../entrypoints/content/status-bar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../entrypoints/content/status-bar')>();
  return { ...actual, createStatusBar: vi.fn(actual.createStatusBar) };
});

const rated = (asin: string, stars: number, ratings: number) =>
  card({ asin, ratingLabel: `${stars} out of 5 stars`, countLabel: `${ratings.toLocaleString('en-US')} ratings` });

// Thresholds come out at 4.6★ / 800: A, B and C pass, G is unrated, and the rest are hidden.
const PAGE_ONE = searchPage(
  rated('A', 4.8, 5000),
  rated('B', 4.7, 3000),
  rated('C', 4.6, 800),
  rated('D', 4.2, 2000),
  PLAIN_WIDGET,
  SPONSORED_CAROUSEL_WIDGET,
  rated('E', 4.9, 10),
  card({ asin: 'F', ratingLabel: '4.8 out of 5 stars', countLabel: '9,000 ratings', sponsored: 'label' }),
  card({ asin: 'G' }),
  rated('H', 4.5, 600),
);
const PAGE_TWO = searchPage(rated('P', 4.5, 600), rated('Q', 4.5, 700), rated('R', 4.4, 900), rated('S', 4.3, 100));
// This page would give a higher cutoff than PAGE_ONE if it set its own.
const HIGH_RATED_PAGE = searchPage(
  ...['V', 'W', 'X', 'Y', 'Z'].map((asin) => rated(asin, 4.9, 90000)),
  rated('P', 4.5, 600),
);
const mobileRated = (asin: string, stars: number, ratings: number, sponsored = false) =>
  mobileCard({ asin, ratingLabel: `${stars} out of 5 stars`, countLabel: `${ratings.toLocaleString('en-US')} ratings`, sponsored });
// The same cards as PAGE_ONE, in the iPhone layout.
const MOBILE_PAGE_ONE = mobileSearchPage(
  mobileRated('A', 4.8, 5000),
  mobileRated('B', 4.7, 3000),
  mobileRated('C', 4.6, 800),
  mobileRated('D', 4.2, 2000),
  MOBILE_SPONSORED_WIDGET,
  mobileRated('E', 4.9, 10),
  mobileRated('F', 4.8, 9000, true),
  mobileCard({ asin: 'G' }),
  mobileRated('H', 4.5, 600),
);
const MOBILE_PAGE_TWO = mobileSearchPage(mobileRated('P', 4.5, 600), mobileRated('Q', 4.5, 700));
const GRID = '<style>.s-main-slot { display: grid }</style>';

let invalidate: (() => void) | undefined;

const slot = () => document.querySelector<HTMLElement>('.s-main-slot')!;
const cardEl = (asin: string) => document.querySelector<HTMLElement>(`[data-asin="${asin}"]`)!;
const state = (asin: string) => cardEl(asin).getAttribute('data-shortlister-state');
const order = (element: Element) => (element as HTMLElement).style.getPropertyValue('--shortlister-order');
const ordered = () => slot().querySelectorAll(':scope > [style*="order"]');
const barRoot = () => document.querySelector('[shortlister-status-bar]')?.shadowRoot ?? null;
const sortMenu = () => barRoot()!.querySelector('select')!;
const pickSort = (sort: Sort) => {
  sortMenu().value = sort;
  sortMenu().dispatchEvent(new Event('change'));
};
const barText = () => barRoot()?.querySelector('[role="status"]')?.textContent ?? null;
const barLines = () =>
  [...(barRoot()?.querySelectorAll<HTMLElement>('.text > *') ?? [])].filter((line) => !line.hidden).map((line) => line.textContent);
const barButton = (name: string) =>
  [...(barRoot()?.querySelectorAll('button') ?? [])].find((button) => button.textContent?.startsWith(name))!;
const flush = () => vi.advanceTimersByTimeAsync(200);
const reasons = () =>
  Object.fromEntries(
    [...document.querySelectorAll('[data-shortlister-label="reason"]')].map((label) => [
      label.closest('[data-asin]')!.getAttribute('data-asin'),
      label.textContent,
    ]),
  );
const pageShow = (persisted: boolean) => window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }));
const cardContent = (html: string) => {
  const template = document.createElement('template');
  template.innerHTML = html;
  return template.content.firstElementChild!.innerHTML;
};

const PAGE_ORDER_NO_BREAKDOWNS: Settings = {
  ...DEFAULT_SETTINGS,
  sortBy: 'amazon',
  fiveStar: { ...DEFAULT_SETTINGS.fiveStar, enabled: false },
  oneStar: { ...DEFAULT_SETTINGS.oneStar, enabled: false },
  ratingBars: false,
};

async function saveSettings(overrides: Partial<Settings>) {
  await persistSettings({ ...PAGE_ORDER_NO_BREAKDOWNS, ...overrides });
}

function open(path: string, body: string, head = GRID) {
  invalidate?.();
  invalidate = undefined;
  history.replaceState(null, '', path);
  document.head.innerHTML = head;
  document.body.innerHTML = `<div id="search">${body}</div>`;
}

function start() {
  startShortlister({ onInvalidated: (cb) => (invalidate = cb) });
}

async function load(path: string, body: string, head = GRID) {
  open(path, body, head);
  start();
  await flush();
}

beforeEach(async () => {
  vi.useFakeTimers();
  fakeBrowser.reset();
  sessionStorage.clear();
  vi.clearAllMocks();
  await saveSettings({});
});

afterEach(() => {
  invalidate?.();
  invalidate = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('first apply', () => {
  test('marks every card and hides sponsored results', async () => {
    await load('/s?k=cable', PAGE_ONE);
    expect(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map(state)).toEqual([
      'pass',
      'pass',
      'pass',
      'hidden',
      'hidden',
      'hidden',
      'unrated',
      'hidden',
    ]);
    expect(document.querySelector('[data-component-type="s-impression-logger"]')!.getAttribute('data-shortlister-state')).toBe(
      'hidden',
    );
    const labelled = [...document.querySelectorAll('[data-shortlister-label]')].map((label) =>
      label.closest('[data-asin]')!.getAttribute('data-asin'),
    );
    expect(labelled).toEqual(['G']);
    expect(barText()).toBe('Showing 4 of 8');
    expect(barLines()).toContain('Sponsored hidden: 2');
    expect(barButton('Show hidden').textContent).toBe('Show hidden (5)');
  });

  test('reason labels exist only while hidden cards are revealed', async () => {
    await load('/s?k=cable', PAGE_ONE);
    expect(reasons()).toEqual({});
    barButton('Show hidden').click();
    expect(reasons()).toEqual({
      D: '4.2★, under 4.6★',
      E: 'Ratings: 10, under 800',
      F: 'Sponsored',
      H: '4.5★, under 4.6★ · Ratings: 600, under 800',
    });
    barButton('Hide again').click();
    expect(reasons()).toEqual({});
  });

  test('orders shown cards first and keeps leading non-result children on top', async () => {
    await saveSettings({ sortBy: 'ratings' });
    await load('/s?k=cable', PAGE_ONE);
    const header = slot().firstElementChild!;
    expect(order(header)).toBe(String(-2000000));
    expect(['A', 'B', 'C', 'G'].map((asin) => order(cardEl(asin)))).toEqual(['-1000000', '-999999', '-999998', '-999997']);
    expect(['D', 'E', 'F', 'H'].map((asin) => order(cardEl(asin)))).toEqual(['', '', '', '']);
    expect(order(document.querySelector('[data-component-type="s-pagination"]')!)).toBe('');
  });

  test('reveal shows hidden cards after shown ones in Amazon order', async () => {
    await saveSettings({ sortBy: 'ratings' });
    await load('/s?k=cable', PAGE_ONE);
    barButton('Show hidden').click();
    expect(document.documentElement.hasAttribute('data-shortlister-reveal')).toBe(true);
    expect(['D', 'E', 'F', 'H'].map((asin) => order(cardEl(asin)))).toEqual(['-499997', '-499996', '-499995', '-499993']);
    barButton('Hide again').click();
    expect(document.documentElement.hasAttribute('data-shortlister-reveal')).toBe(false);
    expect(order(cardEl('D'))).toBe('');
  });

  test('tops up a thin page with Best available badges', async () => {
    await saveSettings({ minResults: 5 });
    await load('/s?k=cable', PAGE_ONE);
    const badges = Object.fromEntries(
      [...document.querySelectorAll('[data-shortlister-label="badge"]')].map((label) => [
        label.closest('[data-asin]')!.getAttribute('data-asin'),
        label.textContent,
      ]),
    );
    expect(badges).toEqual({ E: 'Best available', G: 'No ratings yet', H: 'Best available' });
    expect(['E', 'H'].map(state)).toEqual(['fallback', 'fallback']);
  });

  test('badges a shown unrated result No ratings yet', async () => {
    await load('/s?k=cable', PAGE_ONE);
    expect(state('G')).toBe('unrated');
    expect(cardEl('G').querySelector('[data-shortlister-label="badge"]')?.textContent).toBe('No ratings yet');
  });

  test('a hidden unrated result has no badge', async () => {
    await saveSettings({ showUnrated: false });
    await load('/s?k=cable', PAGE_ONE);
    expect(state('G')).toBe('hidden');
    expect(cardEl('G').querySelector('[data-shortlister-label]')).toBeNull();
    barButton('Show hidden').click();
    expect(cardEl('G').querySelector('[data-shortlister-label="reason"]')?.textContent).toBe('No ratings yet');
  });

  test('re-attaches a label the page removed', async () => {
    await saveSettings({ minResults: 5 });
    await load('/s?k=cable', PAGE_ONE);
    cardEl('E').querySelector('[data-shortlister-label]')!.remove();
    pageShow(true);
    await flush();
    expect(cardEl('E').querySelector('[data-shortlister-label="badge"]')?.textContent).toBe('Best available');
  });

  test('does not reorder a slot that is neither grid nor flex', async () => {
    await load('/s?k=cable', PAGE_ONE, '');
    expect(state('A')).toBe('pass');
    expect(document.querySelectorAll('[style*="order"]')).toHaveLength(0);
  });

  describe('the page order menu', () => {
    const priced = (asin: string, stars: number, ratings: number, price: string | null) =>
      card({ asin, ratingLabel: `${stars} out of 5 stars`, countLabel: `${ratings.toLocaleString('en-US')} ratings`, price });
    // The issue's coffee filters, plus one hidden for its stars.
    const FILTERS = searchPage(
      priced('Kita', 4.8, 4127, '$19.99'),
      priced('Grove', 4.7, 3218, '$13.99'),
      priced('Weak', 4.0, 9000, '$2.99'),
      priced('Roast', 4.6, 8440, '$16.49'),
    );
    const byOrder = () =>
      [...slot().querySelectorAll<HTMLElement>('[data-shortlister-state="pass"]')]
        .sort((a, b) => Number(order(a)) - Number(order(b)))
        .map((element) => element.dataset.asin);
    const page = () => ({
      cutoffs: barLines()[2],
      showing: barText(),
      states: ['Kita', 'Grove', 'Weak', 'Roast'].map(state),
      lock: Object.values(sessionStorage),
    });
    const settings = { minStars: 4.6, minRatings: 1000, shortlist: { enabled: false, size: 10 }, minResults: 0 };
    const stored = () => fakeBrowser.storage.sync.get(null);
    const BY_SCORE = ['Kita', 'Grove', 'Roast'];
    const BY_PRICE = ['Grove', 'Roast', 'Kita'];
    const BY_RATINGS = ['Roast', 'Kita', 'Grove'];

    beforeEach(() => saveSettings({ ...settings, sortBy: 'score' }));

    test('a pick reorders the same matches at once, for this page only', async () => {
      const saved = await stored();
      const fetch = vi.fn();
      vi.stubGlobal('fetch', fetch);
      await load('/s?k=filters', FILTERS);
      await vi.advanceTimersByTimeAsync(1000);
      expect(sortMenu().value).toBe('score');
      expect(byOrder()).toEqual(BY_SCORE);
      const before = page();

      for (const [sort, expected] of [
        ['price', BY_PRICE],
        ['ratings', BY_RATINGS],
        ['amazon', []],
        ['price', BY_PRICE],
      ] as const) {
        pickSort(sort);
        if (sort === 'amazon') expect(ordered()).toHaveLength(0);
        else expect(byOrder()).toEqual(expected);
        expect(sortMenu().value).toBe(sort);
        expect(page()).toEqual(before);
      }
      expect(await stored()).toEqual(saved);
      expect(fetch).not.toHaveBeenCalled();

      history.replaceState(null, '', '/s?k=filters&page=2');
      slot().innerHTML = cardContent(FILTERS);
      await vi.advanceTimersByTimeAsync(1000);
      expect(sortMenu().value).toBe('score');
      expect(byOrder()).toEqual(BY_SCORE);
    });

    test("another Amazon sort replaces the menu with a message, and Featured brings back the saved default", async () => {
      const saved = await stored();
      await load('/s?k=filters', FILTERS);
      pickSort('price');
      const message = () =>
        [...barRoot()!.querySelectorAll<HTMLElement>('.actions > span:not([hidden])')].map((element) => element.textContent);
      const menuShown = () => !sortMenu().closest('[hidden]');
      expect([menuShown(), message()]).toEqual([true, []]);

      const change = async (path: string) => {
        history.replaceState(null, '', path);
        slot().innerHTML = cardContent(FILTERS);
        await vi.advanceTimersByTimeAsync(1000);
      };
      await change('/s?k=filters&s=price-desc-rank');
      expect([menuShown(), message()]).toEqual([false, ["✓ Using Amazon's order"]]);
      expect(ordered()).toHaveLength(0);

      await change('/s?k=filters');
      expect([menuShown(), message()]).toEqual([true, []]);
      expect(sortMenu().value).toBe('score');
      expect(byOrder()).toEqual(BY_SCORE);
      expect(await stored()).toEqual(saved);
    });

    test('a pick outlasts card updates, a pause and a new default', async () => {
      await load('/s?k=filters', FILTERS);
      pickSort('price');
      cardEl('Kita').querySelector('.a-price-whole')!.firstChild!.textContent = '12';
      await flush();
      expect(byOrder()).toEqual(['Kita', 'Grove', 'Roast']);
      cardEl('Kita').querySelector('.a-price')!.remove();
      await flush();
      expect(byOrder()).toEqual(BY_PRICE);

      barButton('Pause').click();
      expect(sortMenu().closest('[hidden]')).not.toBeNull();
      barButton('Resume').click();
      expect(byOrder()).toEqual(BY_PRICE);

      await saveSettings({ ...settings, sortBy: 'ratings' });
      expect([sortMenu().value, byOrder()]).toEqual(['price', BY_PRICE]);
      await load('/s?k=filters', FILTERS);
      expect([sortMenu().value, byOrder()]).toEqual(['ratings', BY_RATINGS]);
    });

    test('reads prices only while the page is sorted by price', async () => {
      const prices = () => vi.mocked(sift).mock.lastCall![0].map(({ price }) => price);
      const none = [null, null, null, null];
      await load('/s?k=filters', FILTERS);
      for (const sort of ['score', 'ratings', 'amazon'] as const) {
        pickSort(sort);
        expect(prices()).toEqual(none);
      }
      pickSort('price');
      expect(prices()).toEqual([19.99, 13.99, 2.99, 16.49]);
      pickSort('score');
      expect(prices()).toEqual(none);

      await saveSettings({ ...settings, sortBy: 'price' });
      await load('/s?k=filters&s=price-asc-rank', FILTERS);
      expect(prices()).toEqual(none);
    });

    test('a new default reorders a page with no pick', async () => {
      await load('/s?k=filters', FILTERS);
      await saveSettings({ ...settings, sortBy: 'price' });
      expect([sortMenu().value, byOrder()]).toEqual(['price', BY_PRICE]);
    });

    test('a pick made after the address changed but before the results did goes back to the default', async () => {
      await load('/s?k=filters', FILTERS);
      history.replaceState(null, '', '/s?k=filters&page=2');
      pickSort('price');
      expect([sortMenu().value, byOrder()]).toEqual(['score', BY_SCORE]);
    });

    test('a page which cannot be reordered says it uses the order Amazon gave', async () => {
      await load('/s?k=filters', FILTERS, '');
      expect(sortMenu().closest('[hidden]')).not.toBeNull();
      expect(barRoot()!.querySelector<HTMLElement>('.actions > span')!.textContent).toBe("✓ Using Amazon's order");
    });
  });

  describe("Amazon's sort", () => {
    // A and C pass, B and E come back as Best available, and U is unrated. By score C leads and U is last.
    const MIXED = searchPage(
      card({ asin: 'U' }),
      rated('B', 4.3, 3000),
      rated('A', 4.5, 60),
      rated('D', 3.0, 500),
      rated('C', 4.9, 9000),
      rated('E', 4.6, 5),
    );
    const byOrder = () =>
      [...slot().querySelectorAll<HTMLElement>(':scope > [data-shortlister-state]:not([data-shortlister-state="hidden"])')]
        .sort((a, b) => Number(order(a)) - Number(order(b)))
        .map((element) => element.dataset.asin);

    const settings = { minResults: 4, shortlist: { enabled: false, size: 10 } };
    beforeEach(() => saveSettings({ ...settings, sortBy: 'score' }));

    describe.each(['', '&s=relevanceblender', '&s=relevancerank', '&s=featured-rank'])('Featured (%j)', (sort) => {
      test('sorts by score when enabled', async () => {
        await load(`/s?k=cable${sort}`, MIXED);
        expect(byOrder()).toEqual(['C', 'A', 'B', 'E', 'U']);
      });

      test('Amazon order leaves every result where Amazon put it', async () => {
        await saveSettings({ ...settings, sortBy: 'amazon' });
        await load(`/s?k=cable${sort}`, MIXED);
        expect(byOrder()).toEqual(['U', 'B', 'A', 'C', 'E']);
        expect(ordered()).toHaveLength(0);
      });
    });

    test.each(['price-asc-rank', 'price-desc-rank', 'date-desc-rank', 'some-new-rank'])(
      'on %s every result stays where Amazon put it',
      async (sort) => {
        await load(`/s?k=cable&s=${sort}`, MIXED);
        expect(byOrder()).toEqual(['U', 'B', 'A', 'C', 'E']);
        expect(['B', 'E'].map((asin) => cardEl(asin).querySelector('[data-shortlister-label]')?.textContent)).toEqual([
          'Best available',
          'Best available',
        ]);
        expect(state('D')).toBe('hidden');
        expect(ordered()).toHaveLength(0);
        barButton('Show hidden').click();
        expect(reasons()).toHaveProperty('D');
        expect(ordered()).toHaveLength(0);
      },
    );

    test('replaying Featured HTML on a price sort clears copied order from cards and the header', async () => {
      await load('/s?k=cable', MIXED);
      barButton('Show hidden').click();
      const html = slot().innerHTML;
      history.replaceState(null, '', '/s?k=cable&s=price-asc-rank');
      slot().innerHTML = html;
      await flush();
      expect(byOrder()).toEqual(['U', 'B', 'A', 'C', 'E']);
      expect(ordered()).toHaveLength(0);
      expect(reasons()).toHaveProperty('D');
    });

    test.each(['same cards', 'cloned cards'])('a price sort preserves Amazon’s inline styles (%s)', async (how) => {
      const page = MIXED.replace('data-asin="A"', 'data-asin="A" style="order: 7; color: red;"');
      await load('/s?k=cable', page);
      history.replaceState(null, '', '/s?k=cable&s=price-desc-rank');
      if (how === 'cloned cards') slot().replaceWith(slot().cloneNode(true));
      else document.body.append(document.createElement('aside'));
      await flush();
      expect(cardEl('A').style.order).toBe('7');
      expect(cardEl('A').style.color).toBe('red');
      expect(cardEl('B').style.order).toBe('');
    });

    test.each(['same cards', 'cloned cards'])('restores an important inline order after Featured (%s)', async (how) => {
      await load('/s?k=cable', MIXED.replace('data-asin="C"', 'data-asin="C" style="order: 7 !important; color: red;"'));
      expect(cardEl('C').style.getPropertyPriority('order')).toBe('');
      expect(order(cardEl('C'))).toBe('-1000000');
      barButton('Show hidden').click();
      history.replaceState(null, '', '/s?k=cable&s=price-asc-rank');
      if (how === 'cloned cards') slot().replaceWith(slot().cloneNode(true));
      else document.body.append(document.createElement('aside'));
      await flush();
      const card = cardEl('C');
      expect(card.style.order).toBe('7');
      expect(card.style.getPropertyPriority('order')).toBe('important');
      expect(card.style.color).toBe('red');
      expect(order(card)).toBe('');
      expect(card.hasAttribute('data-shortlister-order')).toBe(false);
    });

    test.each(['3', ''])('pausing keeps a newer inline order from the page (%j)', async (order) => {
      await load('/s?k=cable', MIXED.replace('data-asin="C"', 'data-asin="C" style="order: 7 !important;"'));
      cardEl('C').style.order = order;
      barButton('Pause').click();
      expect(cardEl('C').style.order).toBe(order);
      expect(cardEl('C').style.getPropertyPriority('order')).toBe('');
      expect(cardEl('C').hasAttribute('data-shortlister-order')).toBe(false);
    });

    test.each(['before', 'after'])('restores HTML copied %s pausing', async (when) => {
      open('/s?k=cable', MIXED);
      const original = slot().outerHTML;
      start();
      await flush();
      const html = slot().innerHTML;
      if (when === 'before') slot().innerHTML = html;
      barButton('Pause').click();
      if (when === 'after') slot().innerHTML = html;
      await flush();
      expect(slot().outerHTML).toBe(original);
    });

    test('switching sorts on the same page drops the score order and brings it back, without touching settings', async () => {
      await load('/s?k=cable', MIXED);
      const set = vi.spyOn(fakeBrowser.storage.sync, 'set');
      const resort = async (path: string) => {
        history.replaceState(null, '', path);
        document.body.append(document.createElement('div'));
        await flush();
      };
      await resort('/s?k=cable&s=price-asc-rank');
      expect(ordered()).toHaveLength(0);
      await resort('/s?k=cable&s=relevanceblender');
      expect(byOrder()).toEqual(['C', 'A', 'B', 'E', 'U']);
      expect(set).not.toHaveBeenCalled();
    });
  });

  test('an unreadable page shows the notice and filters nothing', async () => {
    const unreadable = searchPage(
      card({ asin: 'U1', ratingLabel: '4.5 out of 5 stars' }),
      card({ asin: 'U2', ratingLabel: '4.5 out of 5 stars' }),
      SPONSORED_CAROUSEL_WIDGET,
      rated('U3', 4.0, 50),
    );
    await load('/s?k=cable', unreadable);
    expect(barText()).toBe("Couldn't read this page's ratings, so nothing is filtered");
    expect(document.querySelectorAll('[data-shortlister-state="hidden"]')).toHaveLength(0);
    expect(sessionStorage.getItem('shortlister:thresholds:/s?k=cable')).toBeNull();
  });

  test('a page with no cards writes no lock', async () => {
    await load('/s?k=cable', searchPage());
    expect(barText()).toBe('No results to filter');
    expect(sessionStorage.getItem('shortlister:thresholds:/s?k=cable')).toBeNull();
  });

  test('a page whose only hidden items are sponsored widgets keeps the counts and Show hidden', async () => {
    await load('/s?k=cable', searchPage(SPONSORED_CAROUSEL_WIDGET));
    expect(barText()).toBe('Showing 0 of 0');
    expect(barButton('Show hidden').textContent).toBe('Show hidden (1)');
  });
});

describe('restore', () => {
  test.each([
    ['pausing', () => barButton('Pause').click()],
    ['disabling', () => saveSettings({ enabled: false })],
    ['invalidation', () => invalidate?.()],
  ])('%s returns the slot to its exact original markup', async (_, act) => {
    open('/s?k=cable', PAGE_ONE);
    const before = slot().outerHTML;
    start();
    await flush();
    barButton('Show hidden').click();
    expect(slot().outerHTML).not.toBe(before);
    await act();
    await flush();
    expect(slot().outerHTML).toBe(before);
    expect(document.documentElement.hasAttribute('data-shortlister-reveal')).toBe(false);
  });

  test('disabling leaves the off bar and re-enabling applies again', async () => {
    await load('/s?k=cable', PAGE_ONE);
    await saveSettings({ enabled: false });
    expect(barText()).toBe('Off');
    expect(barLines()).toEqual(['Shortlister', 'Off']);
    await saveSettings({ enabled: true });
    expect(state('A')).toBe('pass');
    expect(barText()).toBe('Showing 4 of 8');
  });

  test('pause shows the paused bar and resume re-applies', async () => {
    await load('/s?k=cable', PAGE_ONE);
    barButton('Pause').click();
    expect(barText()).toBe('Paused for this search');
    expect(sessionStorage.getItem('shortlister:paused:/s?k=cable')).not.toBeNull();
    barButton('Resume').click();
    expect(sessionStorage.getItem('shortlister:paused:/s?k=cable')).toBeNull();
    expect(state('A')).toBe('pass');
  });

  test('a paused page does not run for new cards', async () => {
    await load('/s?k=cable', PAGE_ONE);
    barButton('Pause').click();
    const getItem = vi.spyOn(sessionStorage, 'getItem');
    slot().insertAdjacentHTML('beforeend', rated('N', 4.9, 9000));
    await flush();
    expect(getItem).not.toHaveBeenCalled();
    expect(state('N')).toBeNull();
  });

  test('while disabled, keeps the off bar on a page that removes it or swaps its result slot', async () => {
    await saveSettings({ enabled: false });
    await load('/s?k=cable', PAGE_ONE);
    expect(barText()).toBe('Off');

    document.querySelector('[shortlister-status-bar]')!.remove();
    await flush();
    expect(slot().previousElementSibling?.hasAttribute('shortlister-status-bar')).toBe(true);

    document.querySelector('#search')!.innerHTML = PAGE_TWO;
    await flush();
    expect(slot().previousElementSibling?.hasAttribute('shortlister-status-bar')).toBe(true);
    expect(barText()).toBe('Off');
    expect(state('P')).toBeNull();
    expect(sift).not.toHaveBeenCalled();
  });

  test('while disabled, shows no bar on a page without a result slot', async () => {
    await saveSettings({ enabled: false });
    await load('/s?k=cable', '<div>No results</div>');
    expect(barRoot()).toBeNull();
  });
});

describe('re-runs', () => {
  test('runs once per page load, once more per unindexed card, and skips unrelated attributes', async () => {
    await load('/s?k=cable', PAGE_ONE);
    await vi.advanceTimersByTimeAsync(5000);
    expect(sift).toHaveBeenCalledTimes(1);

    slot().insertAdjacentHTML('beforeend', rated('N', 4.9, 9000));
    await flush();
    expect(sift).toHaveBeenCalledTimes(2);
    expect(state('N')).toBe('pass');

    cardEl('A').setAttribute('data-test', 'changed');
    cardEl('A').classList.add('changed');
    await flush();
    expect(sift).toHaveBeenCalledTimes(2);
  });

  test('non-result DOM changes elsewhere on the page do not run', async () => {
    await load('/s?k=cable', PAGE_ONE);
    document.body.append(document.createElement('div'));
    slot().insertAdjacentHTML('beforeend', PLAIN_WIDGET);
    await flush();
    expect(sift).toHaveBeenCalledTimes(1);
  });

  test('cloned cards get one badge each and lose it when disabled', async () => {
    await saveSettings({ minResults: 5 });
    await load('/s?k=cable', PAGE_ONE);
    const badges = () => slot().querySelectorAll('[data-shortlister-label="badge"]');
    for (const asin of ['E', 'G']) cardEl(asin).replaceWith(cardEl(asin).cloneNode(true));
    await flush();
    expect(badges()).toHaveLength(3);
    await saveSettings({ enabled: false });
    expect(badges()).toHaveLength(0);
  });

  test('re-mounts the bar when the page removes it', async () => {
    await load('/s?k=cable', PAGE_ONE);
    document.querySelector('[shortlister-status-bar]')!.remove();
    await flush();
    expect(slot().previousElementSibling?.hasAttribute('shortlister-status-bar')).toBe(true);
    expect(barText()).toBe('Showing 4 of 8');
  });

  test('re-applies when the page swaps in a new result slot', async () => {
    await load('/s?k=cable', PAGE_ONE);
    document.querySelector('#search')!.innerHTML = PAGE_TWO;
    await flush();
    expect(state('P')).not.toBeNull();
    expect(slot().previousElementSibling?.hasAttribute('shortlister-status-bar')).toBe(true);
  });

  test('applies when the result slot appears after DOMContentLoaded', async () => {
    await load('/s?k=cable', '<div>Loading</div>');
    document.querySelector('#search')!.innerHTML = PAGE_ONE;
    await flush();
    expect(state('A')).toBe('pass');
    expect(barText()).toBe('Showing 4 of 8');
  });

  test('re-runs on a back-forward cache restore, not on a normal pageshow', async () => {
    await load('/s?k=cable', PAGE_ONE);
    pageShow(false);
    await flush();
    expect(sift).toHaveBeenCalledTimes(1);
    pageShow(true);
    await flush();
    expect(sift).toHaveBeenCalledTimes(2);
  });

  test('re-reads a card only when its ASIN or its content changes', async () => {
    await load('/s?k=cable', PAGE_ONE);
    expect(readCard).toHaveBeenCalledTimes(8);
    pageShow(true);
    await flush();
    expect(readCard).toHaveBeenCalledTimes(8);

    cardEl('D').innerHTML = cardContent(rated('D', 4.9, 9000));
    pageShow(true);
    await flush();
    expect(readCard).toHaveBeenCalledTimes(9);
    expect(state('D')).toBe('pass');

    cardEl('H').setAttribute('data-asin', 'Z');
    pageShow(true);
    await flush();
    expect(readCard).toHaveBeenCalledTimes(10);
    expect(vi.mocked(sift).mock.calls.at(-1)![0].map((product) => product.asin)).toContain('Z');
  });

  test('a re-run with an unchanged result writes nothing', async () => {
    await saveSettings({ minResults: 5 });
    await load('/s?k=cable', PAGE_ONE);
    barButton('Show hidden').click();
    const records: MutationRecord[] = [];
    const observer = new MutationObserver((batch) => records.push(...batch));
    observer.observe(document, { attributes: true, childList: true, subtree: true, characterData: true });
    pageShow(true);
    await flush();
    observer.disconnect();
    expect(sift).toHaveBeenCalledTimes(3);
    expect(records).toHaveLength(0);
  });

  test('a live settings change re-sifts without a reload', async () => {
    await load('/s?k=cable', PAGE_ONE);
    await saveSettings({ hideSponsored: false });
    expect(state('F')).not.toBe('hidden');
    expect(document.querySelector('[data-component-type="s-impression-logger"]')!.hasAttribute('data-shortlister-state')).toBe(
      false,
    );
  });
});

describe('pause and locked thresholds across pages', () => {
  const lockArg = () => vi.mocked(sift).mock.calls.at(-1)![2];

  async function appendLateBatch() {
    slot().insertAdjacentHTML('beforeend', rated('Z1', 4.9, 90000) + rated('Z2', 4.9, 80000) + rated('Z3', 4.9, 70000));
    await flush();
  }

  test('a stale Resume click refreshes the bar without pausing the new sort', async () => {
    await load('/s?k=cable', PAGE_ONE);
    barButton('Pause').click();
    history.replaceState(null, '', '/s?k=cable&s=price-asc-rank');
    slot().replaceChildren();
    await vi.advanceTimersByTimeAsync(50);
    barButton('Resume').click();
    slot().innerHTML = cardContent(PAGE_ONE);
    await flush();
    expect(state('A')).toBe('pass');
    expect(barButton('Pause')).toBeDefined();
    await load('/s?k=cable', PAGE_ONE);
    expect(barText()).toBe('Paused for this search');
  });

  test('page 2 of the same query keeps the pause', async () => {
    await load('/s?k=cable', PAGE_ONE);
    barButton('Pause').click();
    open('/s?k=cable&page=2&qid=1795986685&ref=sr_pg_2&xpid=7kdF&pd_rd_w=x&pf_rd_p=y', PAGE_TWO);
    start();
    expect(document.documentElement.hasAttribute('data-shortlister-loading')).toBe(false);
    await flush();
    expect(barText()).toBe('Paused for this search');
    expect(state('P')).toBeNull();
    expect(sift).toHaveBeenCalledTimes(1);
  });

  test('page 2 of the same query reuses the locked thresholds', async () => {
    await load('/s?k=cable', PAGE_ONE);
    expect(lockArg()).toBeUndefined();
    await load('/s?page=2&k=cable&qid=1&ref=sr_pg_2', PAGE_TWO);
    expect(lockArg()).toEqual({ stars: 4.6, ratings: 800 });
    expect(barLines()).toContain('≥4.6★ · 800+ ratings');
  });

  test('a different query is unpaused and unlocked', async () => {
    await load('/s?k=cable', PAGE_ONE);
    barButton('Pause').click();
    await load('/s?k=charger', PAGE_TWO);
    expect(lockArg()).toBeUndefined();
    expect(state('P')).not.toBeNull();
  });

  test.each([
    { minStars: 4 },
    { minRatings: 30 },
    { shortlist: { enabled: false, size: 10 } },
    { shortlist: { enabled: true, size: 4 } },
    { hideSponsored: false },
  ])('changing %j discards the lock', async (change) => {
    await load('/s?k=cable', PAGE_ONE);
    await saveSettings(change);
    expect(lockArg()).toBeUndefined();
  });

  describe('when Amazon changes the results without reloading the page', () => {
    // Amazon empties the slot as it changes the URL, then streams the new results in.
    const change = async (path: string, page: string, ...batches: number[]) => {
      history.replaceState(null, '', path);
      const template = document.createElement('template');
      template.innerHTML = page;
      const incoming = [...template.content.querySelector('.s-main-slot')!.children];
      slot().replaceChildren();
      await flush();
      for (const size of [...batches, incoming.length]) {
        slot().append(...incoming.splice(0, size));
        await flush();
      }
    };
    const cutoffs = () => barLines().find((line) => line?.startsWith('≥'));

    test('the cutoffs come from every result, not the first to arrive', async () => {
      await load('/s?k=cable', PAGE_TWO);
      const before = cutoffs();
      await change('/s?k=cable&s=price-asc-rank', PAGE_ONE, 2, 1);
      expect(cutoffs()).toBe('≥4.6★ · 800+ ratings');
      expect(before).not.toBe(cutoffs());
      expect(['A', 'B', 'C', 'D'].map(state)).toEqual(['pass', 'pass', 'pass', 'hidden']);
    });

    test.each(['reload', 'in-page'])('page 2 keeps cutoffs after 550 ms of stable results (%s)', async (how) => {
      await load('/s?k=charger', PAGE_TWO);
      history.replaceState(null, '', '/s?k=cable');
      slot().innerHTML = cardContent(PAGE_ONE);
      const count = cardEl('A').querySelector('[href*="#customerReviews"] span')!;
      count.textContent = '(5,000)';
      await vi.advanceTimersByTimeAsync(100);
      count.textContent = '(5K)';
      cardEl('B').querySelector('[href*="#customerReviews"]')!.setAttribute('aria-label', '3000 ratings');
      cardEl('C').querySelector('.a-icon-alt')!.textContent = '4.60 out of 5 stars';
      document.body.append(document.createElement('aside'));
      slot().insertAdjacentHTML('beforeend', PLAIN_WIDGET);
      slot().querySelector('[data-component-type="s-messaging-widget-results-header"] span')!.textContent = '1–48 of 100';
      cardEl('A').querySelector('.a-price .a-offscreen')!.textContent = '$10.99';
      await vi.advanceTimersByTimeAsync(450);
      expect(cutoffs()).toBe('≥4.6★ · 800+ ratings');
      if (how === 'reload') await load('/s?k=cable&page=2', HIGH_RATED_PAGE);
      else await change('/s?k=cable&page=2', HIGH_RATED_PAGE);
      expect(cutoffs()).toBe('≥4.6★ · 800+ ratings');
      await vi.advanceTimersByTimeAsync(500);
      await load('/s?k=cable', PAGE_ONE);
      expect(cutoffs()).toBe('≥4.6★ · 800+ ratings');
    });

    test.each(['one batch', 'two batches'])('unreadable results batch sidebar edits and recover in %s', async (how) => {
      await load('/s?k=charger', PAGE_TWO);
      await change('/s?k=cable', searchPage(card({ asin: 'A', ratingLabel: '4.8 out of 5 stars' })));
      await vi.advanceTimersByTimeAsync(1000);
      expect(barText()).toBe("Couldn't read this page's ratings, so nothing is filtered");

      vi.mocked(findResultCards).mockClear();
      const aside = document.body.appendChild(document.createElement('aside'));
      for (let i = 0; i < 5; i++) {
        aside.textContent = String(i);
        await vi.advanceTimersByTimeAsync(10);
      }
      expect(findResultCards).not.toHaveBeenCalled();
      await flush();
      expect(findResultCards).toHaveBeenCalledTimes(1);

      if (how === 'two batches') {
        slot().innerHTML = cardContent(searchPage(rated('A', 4.8, 5000)));
        await flush();
        expect(cutoffs()).toBe('≥4.8★ · 5,000+ ratings');
      }
      slot().innerHTML = cardContent(PAGE_ONE);
      await vi.advanceTimersByTimeAsync(550);
      await load('/s?k=cable&page=2', HIGH_RATED_PAGE);
      expect(cutoffs()).toBe('≥4.6★ · 800+ ratings');
    });

    test('page 2 keeps the cutoffs from page 1, and so does going back', async () => {
      await load('/s?k=charger', PAGE_TWO);
      await change('/s?k=cable', PAGE_ONE, 2);
      await vi.advanceTimersByTimeAsync(500);
      await change('/s?k=cable&page=2', HIGH_RATED_PAGE, 1, 3);
      expect(cutoffs()).toBe('≥4.6★ · 800+ ratings');
      await change('/s?k=cable&page=1', PAGE_TWO, 1);
      expect(cutoffs()).toBe('≥4.6★ · 800+ ratings');
    });

    test.each(['reload', 'in-page'])('leaving an incomplete search lets it start fresh on return (%s)', async (how) => {
      await load('/s?k=charger', PAGE_TWO);
      await change('/s?k=cable', searchPage(rated('A', 4.8, 5000)));
      if (how === 'reload') await load('/s?k=cable', PAGE_ONE);
      else {
        await change('/s?k=other', PAGE_TWO);
        await change('/s?k=cable', PAGE_ONE);
      }
      expect(cutoffs()).toBe('≥4.6★ · 800+ ratings');
    });

    test.each([
      ['smaller', HIGH_RATED_PAGE],
      ['same size', searchPage(...['V', 'W', 'X', 'Y'].map((asin) => rated(asin, 4.9, 90000)))],
    ])('a batch replaces old results still visible under the new URL (%s)', async (_, oldPage) => {
      await load('/s?k=charger', oldPage);
      history.replaceState(null, '', '/s?k=cable');
      pageShow(true);
      await flush();
      slot().innerHTML = cardContent(PAGE_TWO);
      await flush();
      await vi.advanceTimersByTimeAsync(500);
      await load('/s?k=cable&page=2', HIGH_RATED_PAGE);
      expect(lockArg()).toEqual({ stars: 4.5, ratings: 600 });
    });

    test.each([
      ['second batch', () => slot().insertAdjacentHTML('beforeend', rated('B', 4.7, 3000))],
      ['rating change', () => cardEl('A').querySelector('.a-icon-alt')!.replaceChildren('4.7 out of 5 stars')],
      ['count change', () => cardEl('A').querySelector('[href*="#customerReviews"]')!.setAttribute('aria-label', '4,900 ratings')],
      ['sponsored label', () => cardEl('A').insertAdjacentHTML('afterbegin', '<span class="puis-sponsored-label-text">Sponsored</span>')],
    ] as const)('a %s during the mutation delay restarts the wait', async (_, update) => {
      await load('/s?k=charger', PAGE_TWO);
      history.replaceState(null, '', '/s?k=cable');
      slot().innerHTML = cardContent(searchPage(rated('A', 4.8, 5000)));
      await vi.advanceTimersByTimeAsync(100);
      update();
      await vi.advanceTimersByTimeAsync(450);
      slot().innerHTML = cardContent(PAGE_ONE);
      await vi.advanceTimersByTimeAsync(550);
      await load('/s?k=cable&page=2', HIGH_RATED_PAGE);
      expect(lockArg()).toEqual({ stars: 4.6, ratings: 800 });
    });

    test('the last batch can land while its mutation is still waiting to run', async () => {
      await load('/s?k=charger', PAGE_TWO);
      await change('/s?k=cable', searchPage(rated('A', 4.8, 5000)));
      // change() already waited 200 ms. The next batch arrives at 450 ms, before the first save.
      await vi.advanceTimersByTimeAsync(250);
      slot().innerHTML = cardContent(PAGE_ONE);
      await vi.advanceTimersByTimeAsync(700);
      await load('/s?k=cable&page=2', PAGE_TWO);
      expect(lockArg()).toEqual({ stars: 4.6, ratings: 800 });
    });

    test('removing results before the lock changes the cutoffs', async () => {
      await load('/s?k=charger', PAGE_TWO);
      await change('/s?k=cable', PAGE_ONE);
      for (const asin of ['B', 'C', 'D', 'E', 'F', 'G', 'H']) cardEl(asin).remove();
      await vi.advanceTimersByTimeAsync(800);
      await load('/s?k=cable&page=2', PAGE_TWO);
      expect(lockArg()).toEqual({ stars: 4.8, ratings: 5000 });
    });

    test('showing hidden results leaves the save deadline alone', async () => {
      await load('/s?k=charger', PAGE_TWO);
      await change('/s?k=cable', PAGE_ONE, 2);
      await vi.advanceTimersByTimeAsync(200);
      barButton('Show hidden').click();
      await vi.advanceTimersByTimeAsync(250);
      await change('/s?k=cable&page=2', HIGH_RATED_PAGE, 1, 3);
      expect(cutoffs()).toBe('≥4.6★ · 800+ ratings');
    });

    test('a batch added a minute later leaves the settled cutoffs alone', async () => {
      await load('/s?k=charger', PAGE_TWO);
      await change('/s?k=cable', PAGE_ONE);
      await vi.advanceTimersByTimeAsync(60000);
      await appendLateBatch();
      expect(cutoffs()).toBe('≥4.6★ · 800+ ratings');
    });

    test('saves the corrected query when pagination arrives after the last result', async () => {
      await load('/s?k=charger', PAGE_TWO);
      await change('/s?k=cabl', PAGE_ONE);
      slot().querySelector('a.s-pagination-next')!.setAttribute('href', '/s?k=cable&page=2');
      await vi.advanceTimersByTimeAsync(500);
      await load('/s?k=cable&page=2', PAGE_TWO);
      expect(lockArg()).toEqual({ stars: 4.6, ratings: 800 });
    });

    test('a search already locked keeps its cutoffs when the shopper returns to it', async () => {
      await load('/s?k=cable', PAGE_ONE);
      await change('/s?k=cable&s=price-asc-rank', PAGE_TWO, 1);
      await change('/s?k=cable', PAGE_TWO, 1);
      expect(cutoffs()).toBe('≥4.6★ · 800+ ratings');
    });
  });

  test('a result added after a full page load does not move the cutoffs', async () => {
    await load('/s?k=cable', PAGE_ONE);
    await appendLateBatch();
    expect(state('Z1')).toBe('pass');
    expect(barLines()).toContain('≥4.6★ · 800+ ratings');
  });

  test('changing a setting in the lock key discards the lock', async () => {
    await load('/s?k=cable', PAGE_ONE);
    await saveSettings({ shortlist: { enabled: true, size: 4 } });
    expect(lockArg()).toBeUndefined();
    await load('/s?k=cable&page=2', PAGE_TWO);
    expect(lockArg()).not.toBeUndefined();
    await saveSettings({ shortlist: { enabled: true, size: 4 }, minResults: 1 });
    expect(lockArg()).toEqual(vi.mocked(sift).mock.calls.at(-2)![2]);
  });

  const SAME_QUERY = [
    [
      'a refinement signature that page 2 drops',
      '/s?k=cable&rh=n%3A172282&ds=v1%3AxR2dA',
      '/s?rh=n%3A172282&k=cable&page=2&ref=sr_pg_2',
    ],
    ['the /-/en path that co.jp uses for page 2', '/s?k=cable', '/-/en/s?k=cable&page=2&ref=sr_pg_2'],
    ['the list layout that the mobile site adds for page 2', '/s?k=cable', '/s?k=cable&srl=list&page=2&ref=is_ps_1'],
  ] as const;

  test.each(SAME_QUERY)('page 1 and page 2 share a key across %s', (_, one, two) => {
    expect(queryKey(new URL(two, 'https://www.amazon.co.jp'))).toBe(queryKey(new URL(one, 'https://www.amazon.co.jp')));
  });

  test.each(SAME_QUERY)('page 2 keeps the pause across %s', async (_, one, two) => {
    await load(one, PAGE_ONE);
    barButton('Pause').click();
    await load(two, PAGE_TWO);
    expect(barText()).toBe('Paused for this search');
    expect(state('P')).toBeNull();
  });

  test.each(SAME_QUERY)('page 2 keeps the lock across %s', async (_, one, two) => {
    await load(one, PAGE_ONE);
    await load(two, PAGE_TWO);
    expect(lockArg()).toEqual({ stars: 4.6, ratings: 800 });
  });

  describe('when Amazon autocorrects the query', () => {
    const linking = (page: string, href: string) => page.replace('/s?k=x&page=2', href);
    const ONE = '/s?k=usb+c+cable';
    const TWO = '/-/en/s?k=usb+c+able&page=2&qid=1&ref=sr_pg_2';
    const AUTOCORRECTED_ONE = linking(PAGE_ONE, TWO);
    const CORRECTED_TWO = linking(PAGE_TWO, '/-/en/s?k=usb+c+able&page=3&qid=1&ref=sr_pg_3');

    test('page 2 keeps the pause', async () => {
      await load(ONE, AUTOCORRECTED_ONE);
      barButton('Pause').click();
      await load(TWO, CORRECTED_TWO);
      expect(barText()).toBe('Paused for this search');
      expect(state('P')).toBeNull();
    });

    test('page 2 reuses the lock', async () => {
      await load(ONE, AUTOCORRECTED_ONE);
      await load(TWO, CORRECTED_TWO);
      expect(lockArg()).toEqual({ stars: 4.6, ratings: 800 });
    });

    test('resuming on page 1 leaves page 2 unpaused', async () => {
      await load(ONE, AUTOCORRECTED_ONE);
      barButton('Pause').click();
      barButton('Resume').click();
      await load(TWO, CORRECTED_TWO);
      expect(state('P')).not.toBeNull();
    });

    test('resuming on page 2 and going back leaves page 1 unpaused', async () => {
      await load(ONE, AUTOCORRECTED_ONE);
      barButton('Pause').click();
      await load(TWO, CORRECTED_TWO);
      barButton('Resume').click();
      expect(state('P')).not.toBeNull();
      await load(ONE, AUTOCORRECTED_ONE);
      expect(barText()).toBe('Showing 4 of 8');
      expect(state('A')).toBe('pass');
    });
  });
});

describe('anti-flicker', () => {
  test('hides cards from the first statement until the first apply', async () => {
    open('/s?k=cable', PAGE_ONE);
    start();
    expect(document.documentElement.hasAttribute('data-shortlister-loading')).toBe(true);
    await flush();
    expect(document.documentElement.hasAttribute('data-shortlister-loading')).toBe(false);
  });

  test('clears as soon as settings resolve as disabled', async () => {
    await saveSettings({ enabled: false });
    Object.defineProperty(document, 'readyState', { value: 'loading', configurable: true });
    try {
      open('/s?k=cable', PAGE_ONE);
      start();
      await vi.advanceTimersByTimeAsync(0);
      expect(document.documentElement.hasAttribute('data-shortlister-loading')).toBe(false);
      expect(sift).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(document, 'readyState');
    }
  });

  test('clears when there is no result slot', async () => {
    await load('/s?k=cable', '<div>No results</div>');
    expect(document.documentElement.hasAttribute('data-shortlister-loading')).toBe(false);
    expect(barRoot()).toBeNull();
  });

  test('invalidation before the first apply applies nothing', async () => {
    open('/s?k=cable', PAGE_ONE);
    start();
    invalidate!();
    invalidate = undefined;
    await flush();
    expect(sift).not.toHaveBeenCalled();
    expect(document.documentElement.hasAttribute('data-shortlister-loading')).toBe(false);
  });

  test('the failsafe clears it after 1500 ms when main throws', async () => {
    vi.mocked(watchSettings).mockImplementationOnce(() => {
      throw new Error('boom');
    });
    open('/s?k=cable', PAGE_ONE);
    expect(start).toThrow('boom');
    await vi.advanceTimersByTimeAsync(1499);
    expect(document.documentElement.hasAttribute('data-shortlister-loading')).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(document.documentElement.hasAttribute('data-shortlister-loading')).toBe(false);
  });

  describe('on a page still parsing', () => {
    const loading = () => document.documentElement.hasAttribute('data-shortlister-loading');

    beforeEach(() => {
      vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');
      vi.mocked(watchSettings).mockImplementationOnce(() => {
        throw new Error('boom');
      });
      open('/s?k=cable', PAGE_ONE);
      expect(start).toThrow('boom');
    });

    test('the failsafe counts its 1500 ms from DOMContentLoaded', async () => {
      await vi.advanceTimersByTimeAsync(3000);
      expect(loading()).toBe(true);
      document.dispatchEvent(new Event('DOMContentLoaded'));
      await vi.advanceTimersByTimeAsync(1499);
      expect(loading()).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(loading()).toBe(false);
    });

    test('the failsafe clears it 5000 ms after start when DOMContentLoaded never comes', async () => {
      await vi.advanceTimersByTimeAsync(4999);
      expect(loading()).toBe(true);
      await vi.advanceTimersByTimeAsync(1);
      expect(loading()).toBe(false);
    });
  });
});

describe('breakdowns', () => {
  const observed: Element[] = [];
  let intersect: ((targets: Element[], isIntersecting?: boolean) => void) | undefined;
  let options: IntersectionObserverInit | undefined;
  let disconnected = 0;

  class FakeIntersectionObserver {
    constructor(callback: IntersectionObserverCallback, init?: IntersectionObserverInit) {
      options = init;
      intersect = (targets, isIntersecting = true) =>
        callback(
          targets.map((target) => ({ target, isIntersecting }) as IntersectionObserverEntry),
          this as unknown as IntersectionObserver,
        );
    }
    observe(target: Element) {
      observed.push(target);
    }
    unobserve(target: Element) {
      observed.splice(observed.indexOf(target), 1);
    }
    disconnect() {
      observed.length = 0;
      disconnected++;
    }
  }

  const FIVE_STAR = { fiveStar: { enabled: true, minPct: 70 }, minResults: 0 } satisfies Partial<Settings>;

  beforeEach(() => {
    observed.length = 0;
    intersect = undefined;
    options = undefined;
    disconnected = 0;
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  });

  test('with both filters and the rating bars off, no loader is created and nothing is fetched', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>();
    vi.stubGlobal('fetch', fetch);
    await load('/s?k=cable', PAGE_ONE);
    await vi.advanceTimersByTimeAsync(5000);
    expect(createBreakdownLoader).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
    expect(intersect).toBeUndefined();
  });

  test('requests only threshold-passing cards as they near the viewport', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async (input) =>
      String(input).includes('asin=A') ? new Response(popover([50, 20, 10, 10, 10])) : new Response(popover([80, 10, 5, 3, 2])),
    );
    vi.stubGlobal('fetch', fetch);
    await saveSettings({ fiveStar: { enabled: true, minPct: 70 }, minResults: 0 });
    await load('/s?k=cable', PAGE_ONE);

    expect(createBreakdownLoader).toHaveBeenCalledTimes(1);
    expect(options).toEqual({ rootMargin: '100% 0px' });
    expect(['A', 'B', 'C'].map(state)).toEqual(['pending', 'pending', 'pending']);
    expect(observed.map((element) => element.getAttribute('data-asin'))).toEqual(['A', 'B', 'C']);
    expect(barLines()).toContain('Checking rating breakdowns: 3');
    intersect!([cardEl('A'), cardEl('B'), cardEl('C')], false);
    await flush();
    expect(fetch).not.toHaveBeenCalled();

    intersect!([cardEl('A'), cardEl('B')]);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(state('A')).toBe('hidden');
    barButton('Show hidden').click();
    expect(reasons()).toMatchObject({ A: '50% 5★, under 70%' });
    expect(state('B')).toBe('pass');
    expect(state('C')).toBe('pending');
    expect(observed.map((element) => element.getAttribute('data-asin'))).toEqual(['C']);

    intersect!([cardEl('C')]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(state('C')).toBe('pass');
    expect(observed).toHaveLength(0);
    expect(disconnected).toBe(1);
    expect(createBreakdownLoader).toHaveBeenCalledTimes(1);
  });

  test('a breakdown arriving while results settle leaves the save deadline alone', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(popover([80, 10, 5, 3, 2]))));
    await saveSettings({ ratingBars: true });
    await load('/s?k=charger', PAGE_TWO);
    history.replaceState(null, '', '/s?k=cable');
    slot().innerHTML = cardContent(PAGE_ONE);
    await vi.advanceTimersByTimeAsync(400);
    intersect!([cardEl('A')]);
    await vi.advanceTimersByTimeAsync(350);
    expect(cardEl('A').querySelector('[data-shortlister-rating-bars]')).not.toBeNull();
    await load('/s?k=cable&page=2', HIGH_RATED_PAGE);
    expect(barLines()).toContain('≥4.6★ · 800+ ratings');
  });

  test('a pick in the bar holds while breakdowns arrive, and picking Score uses them', async () => {
    const pcts: Record<string, number[]> = { A: [80, 10, 4, 1, 5], B: [82, 12, 3, 1, 2], C: [78, 12, 5, 2, 3] };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => new Response(popover(pcts[new URL(url).searchParams.get('asin')!]!))),
    );
    await saveSettings({ ratingBars: true, sortBy: 'score', minResults: 0 });
    const tied = (asin: string, price: string) =>
      card({ asin, ratingLabel: '4.6 out of 5 stars', countLabel: '2,000 ratings', price });
    await load('/s?k=cable', searchPage(tied('A', '$20.00'), tied('B', '$30.00'), tied('C', '$10.00')));
    const byOrder = () => ['A', 'B', 'C'].sort((a, b) => Number(order(cardEl(a))) - Number(order(cardEl(b)))).join('');
    expect(byOrder()).toBe('ABC');
    pickSort('price');
    expect(byOrder()).toBe('CAB');

    intersect!(['A', 'B', 'C'].map(cardEl));
    await vi.advanceTimersByTimeAsync(1000);
    expect(document.querySelectorAll('[data-shortlister-rating-bars]')).toHaveLength(3);
    expect(byOrder()).toBe('CAB');
    pickSort('score');
    expect(byOrder()).toBe('BCA');
    expect(fetch).toHaveBeenCalledTimes(3);
  });

  test("a breakdown that arrives leaves Amazon's sort alone", async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response(popover([80, 10, 5, 3, 2]))));
    await saveSettings({ ...FIVE_STAR, sortBy: 'score' });
    await load('/s?k=cable&s=price-asc-rank&page=2', PAGE_ONE);
    intersect!([cardEl('A'), cardEl('C')]);
    await flush();
    expect(['A', 'B', 'C'].map(state)).toEqual(['pass', 'pending', 'pass']);
    expect(ordered()).toHaveLength(0);
  });

  describe('1★ shares in the score order', () => {
    // The same rating and number of ratings, so only the 1★ share can separate them.
    const TIED = searchPage(...['A', 'B', 'C'].map((asin) => rated(asin, 4.6, 2000)));
    const PCTS: Record<string, number[]> = {
      A: [83, 9, 2, 1, 5],
      B: [80, 12, 4, 1, 3],
      C: [76, 16, 5, 2, 1],
      D: [70, 10, 5, 3, 12],
      T: [80, 10, 5, 2, 3],
      V: [80, 10, 4, 2, 4],
      W: [78, 10, 5, 2, 5],
      X: [50, 15, 10, 10, 15],
    };
    const settings = { ratingBars: true, sortBy: 'score' as const, minResults: 0 };
    const cache = (...asins: string[]) =>
      fakeBrowser.storage.local.set(
        Object.fromEntries(
          asins.map((asin) => {
            const [fiveStarPct, four, three, two, oneStarPct] = PCTS[asin]!;
            return [`bd:${location.hostname}:${asin}`, { at: Date.now(), fiveStarPct, oneStarPct, middlePcts: [four, three, two] }];
          }),
        ),
      );
    const byOrder = () =>
      [...slot().querySelectorAll<HTMLElement>('[data-shortlister-state="pass"]')]
        .sort((a, b) => Number(order(a)) - Number(order(b)))
        .map((element) => element.dataset.asin);
    // Only the lookup for a page of results asks for more than two keys.
    const beforeCacheRead = (wait: () => Promise<void>) => {
      const get: (keys?: null | string | string[]) => Promise<Record<string, unknown>> =
        fakeBrowser.storage.local.get.bind(fakeBrowser.storage.local);
      const read = vi.spyOn(fakeBrowser.storage.local, 'get') as unknown as ReturnType<typeof vi.fn<typeof get>>;
      read.mockImplementation(async (keys) => {
        if (Array.isArray(keys) && keys.length > 2) await wait();
        return get(keys);
      });
    };
    let fetch: ReturnType<typeof vi.fn<typeof globalThis.fetch>>;

    beforeEach(async () => {
      fetch = vi.fn<typeof globalThis.fetch>(async (input) =>
        new Response(popover(PCTS[new URL(String(input)).searchParams.get('asin')!]!)),
      );
      vi.stubGlobal('fetch', fetch);
      await saveSettings(settings);
    });

    const resort = {
      'picking Amazon order and then Score in the settings': async () => {
        await saveSettings({ ...settings, sortBy: 'amazon' });
        await saveSettings(settings);
      },
      'pausing and resuming': async () => {
        barButton('Pause').click();
        barButton('Resume').click();
      },
      'picking another sort and coming back to Featured': async () => {
        for (const path of ['/s?k=cable&s=price-asc-rank', '/s?k=cable']) {
          history.replaceState(null, '', path);
          document.body.append(document.createElement('div'));
          await flush();
        }
      },
    };

    test('cached shares count from the first sort, without a request', async () => {
      await cache('A', 'B', 'C');
      await load('/s?k=cable', TIED);
      expect(byOrder()).toEqual(['C', 'B', 'A']);
      expect(observed).toHaveLength(0);
      expect(fetch).not.toHaveBeenCalled();
    });

    test('a result without a cached share counts as typical', async () => {
      await cache('A', 'C');
      await load('/s?k=cable', TIED);
      expect(byOrder()).toEqual(['C', 'B', 'A']);
      await cache('B', 'C');
      await fakeBrowser.storage.local.remove(`bd:${location.hostname}:A`);
      await load('/s?k=cable', TIED);
      expect(byOrder()).toEqual(['C', 'A', 'B']);
    });

    test.each([
      ['picking Amazon order and then Score in the settings', 'CAB'],
      ['pausing and resuming', 'ABC'],
      ['picking another sort and coming back to Featured', 'CBA'],
    ] as const)('replies move nothing until %s (%s)', async (how, replies) => {
      await load('/s?k=cable', TIED);
      for (const asin of replies) {
        intersect!([cardEl(asin)]);
        await flush();
        expect(byOrder()).toEqual(['A', 'B', 'C']);
      }
      await saveSettings({ ...settings, hideSponsored: false });
      expect(byOrder()).toEqual(['A', 'B', 'C']);
      await saveSettings(settings);
      await resort[how]();
      expect(byOrder()).toEqual(['C', 'B', 'A']);
      expect(fetch).toHaveBeenCalledTimes(3);
    });

    test('a failed check counts as unknown', async () => {
      const respond = fetch.getMockImplementation()!;
      fetch.mockImplementation(async (input) =>
        String(input).includes('asin=B') ? new Response('', { status: 500 }) : respond(input),
      );
      await load('/s?k=cable', TIED);
      intersect!(['A', 'B', 'C'].map(cardEl));
      await flush();
      await resort['pausing and resuming']();
      // Counted as a high share B would come last, and as a low one it would come first.
      expect(byOrder()).toEqual(['C', 'B', 'A']);
      expect(fetch).toHaveBeenCalledTimes(3);
    });

    test('new results in the same page use cached shares', async () => {
      await cache('A', 'B', 'C');
      await load('/s?k=charger', PAGE_TWO);
      history.replaceState(null, '', '/s?k=cable');
      slot().innerHTML = cardContent(TIED);
      await vi.advanceTimersByTimeAsync(1000);
      expect(byOrder()).toEqual(['C', 'B', 'A']);
    });

    test.each([200, 400])('a batch arriving %d ms into a new search uses cached shares', async (at) => {
      await cache('A', 'B', 'C');
      await load('/s?k=charger', PAGE_TWO);
      history.replaceState(null, '', '/s?k=cable');
      slot().innerHTML = cardContent(searchPage(rated('Z', 4.6, 2000)));
      await vi.advanceTimersByTimeAsync(at);
      slot().insertAdjacentHTML('beforeend', cardContent(TIED));
      await vi.advanceTimersByTimeAsync(1000);
      // Z has no share and ties with B, which has the middle one.
      expect(byOrder()).toEqual(['C', 'Z', 'B', 'A']);
      expect(document.querySelectorAll('[data-shortlister-rating-bars]')).toHaveLength(3);
    });

    test.each([200, 2000])('replies which beat the results of a new search by %d ms count in it', async (wait) => {
      const reply = Promise.withResolvers<void>();
      const respond = fetch.getMockImplementation()!;
      fetch.mockImplementation(async (input) => {
        await reply.promise;
        return respond(input);
      });
      await load('/s?k=charger', TIED);
      intersect!(['A', 'B', 'C'].map(cardEl));
      history.replaceState(null, '', '/s?k=cable');
      document.body.append(document.createElement('div'));
      await vi.advanceTimersByTimeAsync(wait);
      reply.resolve();
      await flush();
      slot().innerHTML = cardContent(TIED);
      await vi.advanceTimersByTimeAsync(1000);
      expect(byOrder()).toEqual(['C', 'B', 'A']);
    });

    test.each(['together', 'one first'])('a result seen earlier does not decide what is typical (%s)', async (how) => {
      await cache('X', 'T', 'V', 'W');
      await saveSettings({ ...settings, minStars: 3.5, shortlist: { enabled: false, size: 10 } });
      const outlier = rated('X', 4.0, 1900);
      const rest = [rated('U', 4.6, 2100), rated('T', 4.6, 2001), rated('V', 4.5, 2002), rated('W', 4.4, 2003)];
      await load('/s?k=charger', searchPage(outlier));
      history.replaceState(null, '', '/s?k=cable');
      slot().innerHTML = cardContent(how === 'together' ? searchPage(outlier, ...rest) : searchPage(outlier));
      await vi.advanceTimersByTimeAsync(300);
      if (how === 'one first') slot().insertAdjacentHTML('beforeend', cardContent(searchPage(...rest)));
      await vi.advanceTimersByTimeAsync(1500);
      // T was checked and U wasn't, but T's share is ordinary and U has more ratings.
      expect(byOrder()).toEqual(['U', 'T', 'V', 'W', 'X']);
    });

    test.each(['a page load', 'an in-page search'])('redrawing after %s keeps the order, and resuming applies the replies', async (how) => {
      if (how === 'a page load') await load('/s?k=cable', TIED);
      else {
        await load('/s?k=charger', PAGE_TWO);
        history.replaceState(null, '', '/s?k=cable');
        slot().innerHTML = cardContent(TIED);
        await vi.advanceTimersByTimeAsync(2000);
      }
      intersect!(['A', 'B', 'C'].map(cardEl));
      await flush();
      slot().innerHTML = cardContent(TIED);
      await flush();
      expect(byOrder()).toEqual(['A', 'B', 'C']);
      barButton('Pause').click();
      barButton('Resume').click();
      expect(byOrder()).toEqual(['C', 'B', 'A']);
    });

    test('a late result does not reorder the others', async () => {
      await cache('A', 'C', 'D');
      await load('/s?k=cable', TIED);
      const before = byOrder();
      slot().insertAdjacentHTML('beforeend', cardContent(searchPage(rated('D', 4.6, 2000))));
      await flush();
      expect(byOrder()).toEqual([...before, 'D']);
    });

    test('the status bar updates as soon as cached breakdowns land', async () => {
      await cache('A', 'B', 'C');
      await saveSettings({ ...settings, oneStar: { enabled: true, maxPct: 2 } });
      await load('/s?k=charger', PAGE_TWO);
      history.replaceState(null, '', '/s?k=cable');
      slot().innerHTML = cardContent(TIED);
      await vi.advanceTimersByTimeAsync(150);
      expect(byOrder()).toEqual(['C']);
      expect(barText()).toBe('Showing 1 of 3');
      expect(barLines().some((line) => line?.includes('Checking'))).toBe(false);
    });

    test('results added while paused use cached shares after resuming', async () => {
      await cache('A', 'B', 'C');
      await load('/s?k=cable', searchPage(rated('Z', 4.6, 2000)));
      barButton('Pause').click();
      slot().insertAdjacentHTML('beforeend', cardContent(TIED));
      await flush();
      barButton('Resume').click();
      await flush();
      expect(byOrder()).toEqual(['C', 'Z', 'B', 'A']);
    });

    test('turning the bars on after loading uses cached shares', async () => {
      await cache('A', 'B', 'C');
      await saveSettings({ sortBy: 'score', minResults: 0 });
      await load('/s?k=cable', TIED);
      expect(byOrder()).toEqual(['A', 'B', 'C']);
      await saveSettings(settings);
      await flush();
      expect(byOrder()).toEqual(['C', 'B', 'A']);
    });

    test('a slow cache read holds up the filters for 200 ms at most, then still counts', async () => {
      await cache('A', 'B', 'C');
      beforeCacheRead(() => new Promise((resolve) => setTimeout(resolve, 2000)));
      open('/s?k=cable', TIED);
      start();
      await vi.advanceTimersByTimeAsync(199);
      expect(state('A')).toBeNull();
      await vi.advanceTimersByTimeAsync(1);
      expect(byOrder()).toEqual(['A', 'B', 'C']);
      await vi.advanceTimersByTimeAsync(2000);
      expect(byOrder()).toEqual(['C', 'B', 'A']);
    });

    test('with the filters and bars off, the score alone decides and the cache is not read', async () => {
      await cache('A', 'B', 'C');
      await saveSettings({ sortBy: 'score', minResults: 0 });
      await load('/s?k=cable', TIED);
      expect(byOrder()).toEqual(['A', 'B', 'C']);
      expect(createBreakdownLoader).not.toHaveBeenCalled();
      await saveSettings(settings);
      await saveSettings({ sortBy: 'score', minResults: 0 });
      expect(byOrder()).toEqual(['A', 'B', 'C']);
      expect(fetch).not.toHaveBeenCalled();
    });

    test('a failed cache read still shows the results by score', async () => {
      await cache('A', 'B', 'C');
      beforeCacheRead(() => Promise.reject(new Error('storage unavailable')));
      await load('/s?k=cable', TIED);
      expect(byOrder()).toEqual(['A', 'B', 'C']);
    });
  });

  describe('rating bars', () => {
    const bars = (asin: string) => cardEl(asin).querySelector<HTMLElement>('[data-shortlister-rating-bars]');
    const widths = (asin: string) =>
      [...(bars(asin)?.querySelectorAll<HTMLElement>(':scope > span > span') ?? [])].map((fill) => fill.style.width);
    const respondWith = (...pcts: number[]) => {
      const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(popover(pcts)));
      vi.stubGlobal('fetch', fetch);
      return fetch;
    };

    test('appear after the ratings count with both filters off, without marking cards as being checked', async () => {
      const fetch = respondWith(81, 9, 4, 1, 5);
      await saveSettings({ ratingBars: true, minResults: 0 });
      await load('/s?k=cable', PAGE_ONE);
      expect(['A', 'B', 'C'].map(state)).toEqual(['pass', 'pass', 'pass']);
      expect(observed.map((element) => element.getAttribute('data-asin'))).toEqual(['A', 'B', 'C']);

      intersect!([cardEl('A')]);
      await flush();
      expect(fetch).toHaveBeenCalledOnce();
      expect(widths('A')).toEqual(['81%', '9%', '4%', '1%', '5%']);
      expect(bars('A')!.previousElementSibling!.getAttribute('aria-label')).toBe('5,000 ratings');
      expect(bars('A')!.getAttribute('aria-label')).toBe('5★ 81%, 4★ 9%, 3★ 4%, 2★ 1%, 1★ 5%');
      expect(bars('B')).toBeNull();
      expect(barLines().some((line) => line?.includes('breakdown'))).toBe(false);
    });

    test('a tighter cutoff removes loaded bars from best available and revealed results', async () => {
      const fetch = respondWith(81, 9, 4, 1, 5);
      await saveSettings({ ratingBars: true });
      await load('/s?k=cable', searchPage(rated('A', 4.7, 100)));
      intersect!([cardEl('A')]);
      await flush();
      expect(bars('A')).not.toBeNull();

      await saveSettings({ ratingBars: true, minStars: 4.8, minResults: 1 });
      expect(state('A')).toBe('fallback');
      expect(bars('A')).toBeNull();
      await saveSettings({ ratingBars: true, minRatings: 101, minResults: 0 });
      barButton('Show hidden').click();
      expect(state('A')).toBe('hidden');
      expect(bars('A')).toBeNull();
      expect(fetch).toHaveBeenCalledOnce();
    });

    test('a revealed sponsored copy cannot borrow bars from a passing result', async () => {
      respondWith(81, 9, 4, 1, 5);
      const ad = card({ asin: 'A', ratingLabel: '4.7 out of 5 stars', countLabel: '100 ratings', sponsored: 'label' });
      await saveSettings({ ratingBars: true });
      await load('/s?k=cable', searchPage(rated('A', 4.7, 100), ad));
      intersect!([cardEl('A')]);
      await flush();
      barButton('Show hidden').click();
      expect(bars('A')).not.toBeNull();
      expect(slot().querySelectorAll('[data-shortlister-rating-bars]')).toHaveLength(1);
    });

    test('reattach after Amazon replaces the card contents without another request', async () => {
      const fetch = respondWith(81, 9, 4, 1, 5);
      const product = rated('A', 4.7, 100);
      await saveSettings({ ratingBars: true });
      await load('/s?k=cable', searchPage(product));
      intersect!([cardEl('A')]);
      await flush();
      const original = bars('A');
      expect(original).not.toBeNull();

      cardEl('A').innerHTML = cardContent(product);
      expect(bars('A')).toBeNull();
      await flush();
      expect(bars('A')).toBe(original);
      expect(fetch).toHaveBeenCalledOnce();
    });

    test.each(['rejected', 'delayed'])('a bars-only opt-out stops checks even with a %s storage read', async (mode) => {
      const fetch = respondWith(81, 9, 4, 1, 5);
      await saveSettings({ ratingBars: true });
      await load('/s?k=cable', PAGE_ONE);
      const read = Promise.withResolvers<Record<string, unknown>>();
      const get = vi.spyOn(fakeBrowser.storage.sync, 'get');
      if (mode === 'rejected') get.mockRejectedValueOnce(new Error('storage unavailable'));
      else get.mockImplementationOnce(() => read.promise);

      await fakeBrowser.storage.sync.set({ ratingBars: false });
      intersect!([cardEl('A')]);
      await flush();
      read.resolve({});
      expect(fetch).not.toHaveBeenCalled();
      expect(get).not.toHaveBeenCalled();
    });

    async function loadBars() {
      const fetch = respondWith(81, 9, 4, 1, 5);
      await saveSettings({ ratingBars: true, minResults: 0 });
      await load('/s?k=cable', searchPage(rated('A', 4.7, 100), rated('B', 4.7, 100)));
      intersect!([cardEl('A')]);
      await flush();
      return fetch;
    }

    test.each([
      [{}, 'pass'],
      [{ ratingBars: true, minRatings: 110, minResults: 0 }, 'hidden'],
      [{ enabled: false }, null],
    ] as const)('a returning result picks up %j while detached', async (settings, expected) => {
      await loadBars();
      const result = cardEl('A');
      result.remove();
      await saveSettings(settings);
      slot().append(result);
      await flush();
      expect(state('A')).toBe(expected);
      expect(bars('A')).toBeNull();
    });

    test('recheck the cutoff when a nested count becomes the preferred source', async () => {
      const fetch = await loadBars();
      const link = bars('A')!.previousElementSibling!;
      link.removeAttribute('aria-label');
      const span = link.querySelector('span')!;
      span.textContent = '100';
      await flush();
      expect(state('A')).toBe('pass');
      span.setAttribute('aria-label', '10 ratings');
      await flush();
      expect(state('A')).toBe('hidden');
      expect(bars('A')).toBeNull();
      span.removeAttribute('aria-label');
      await flush();
      expect(link.nextSibling).toBe(bars('A'));
      expect(fetch).toHaveBeenCalledOnce();
    });

    test('recheck the cutoff when only the star text changes', async () => {
      const fetch = await loadBars();
      const stars = cardEl('A').querySelector('.a-icon-alt')!;
      stars.textContent = '4.1 out of 5 stars';
      await flush();
      expect(state('A')).toBe('hidden');
      expect(bars('A')).toBeNull();
      stars.textContent = '4.7 out of 5 stars';
      await flush();
      expect(state('A')).toBe('pass');
      expect(bars('A')).not.toBeNull();
      expect(fetch).toHaveBeenCalledOnce();
    });

    test('recheck cutoffs when only the ratings row changes or the count disappears', async () => {
      const fetch = await loadBars();
      const row = () => cardEl('A').querySelector('.a-size-small')!;
      const original = row().outerHTML;
      expect(bars('A')).not.toBeNull();

      row().outerHTML = original.replace('100 ratings', '10 ratings');
      await flush();
      expect(state('A')).toBe('hidden');
      expect(bars('A')).toBeNull();

      row().outerHTML = original;
      await flush();
      expect(state('A')).toBe('pass');
      expect(bars('A')).not.toBeNull();
      expect(fetch).toHaveBeenCalledOnce();

      bars('A')!.previousElementSibling!.remove();
      await flush();
      expect(state('A')).toBe('hidden');
      expect(bars('A')).toBeNull();
    });

    test('recheck the same count link when its label or visible number changes', async () => {
      const fetch = await loadBars();
      const link = bars('A')!.previousElementSibling!;
      link.setAttribute('aria-label', '10 ratings');
      await flush();
      expect(state('A')).toBe('hidden');
      expect(bars('A')).toBeNull();

      link.removeAttribute('aria-label');
      link.textContent = '120';
      await flush();
      expect(state('A')).toBe('pass');
      expect(bars('A')).not.toBeNull();

      link.firstChild!.nodeValue = '10';
      await flush();
      expect(state('A')).toBe('hidden');
      expect(bars('A')).toBeNull();
      expect(fetch).toHaveBeenCalledOnce();
    });

    test('the bars follow a moved count and stay next to it when another sibling appears', async () => {
      const fetch = await loadBars();
      const chart = bars('A')!;
      const link = chart.previousElementSibling!;
      link.parentElement!.append(link);
      await flush();
      expect(link.nextElementSibling).toBe(chart);
      link.after(document.createElement('span'));
      await flush();
      expect(link.nextElementSibling).toBe(chart);
      const text = document.createTextNode(' · bought this month');
      link.after(text);
      await flush();
      expect(link.nextSibling).toBe(chart);
      expect(chart.nextSibling).toBe(text);
      expect(fetch).toHaveBeenCalledOnce();
    });

    test('remove copied bars with the original row still present and after switching off', async () => {
      await loadBars();
      const chart = bars('A')!;
      const row = chart.parentElement!;
      const copy = row.outerHTML;
      row.insertAdjacentHTML('afterend', copy);
      await flush();
      expect([...cardEl('A').querySelectorAll('[data-shortlister-rating-bars]')]).toEqual([chart]);
      await saveSettings({ ratingBars: false });
      row.outerHTML = copy;
      await flush();
      expect(bars('A')).toBeNull();
    });

    test('switching off before the mutation timer removes the bars from a cloned card', async () => {
      await loadBars();
      cardEl('A').replaceWith(cardEl('A').cloneNode(true));
      await saveSettings({ ratingBars: false });
      expect(bars('A')).toBeNull();
    });

    test('unloading before the mutation timer removes the bars from a copied row', async () => {
      await loadBars();
      const row = bars('A')!.parentElement!;
      row.innerHTML = row.innerHTML;
      invalidate?.();
      expect(bars('A')).toBeNull();
    });

    test('a copied ratings row has one chart while on and none while off', async () => {
      await loadBars();
      const row = bars('A')!.parentElement!;
      row.innerHTML = row.innerHTML;
      await flush();
      expect(row.querySelectorAll('[data-shortlister-rating-bars]')).toHaveLength(1);
      row.innerHTML = row.innerHTML;
      await saveSettings({ ratingBars: false });
      expect(bars('A')).toBeNull();
    });

    test('ignore queued intersections after the last switch goes off', async () => {
      const fetch = respondWith(81, 9, 4, 1, 5);
      await saveSettings({ ratingBars: true });
      await load('/s?k=cable', PAGE_ONE);
      await saveSettings({ ratingBars: false });
      intersect!([cardEl('A')]);
      await flush();
      expect(fetch).not.toHaveBeenCalled();
    });

    test('draw nothing for a 0% share', async () => {
      respondWith(97, 0, 0, 0, 3);
      await saveSettings({ ratingBars: true });
      await load('/s?k=cable', PAGE_ONE);
      intersect!([cardEl('A')]);
      await flush();
      expect([...bars('A')!.children].map((track) => track.childElementCount)).toEqual([1, 0, 0, 0, 1]);
    });

    test('follow their setting without another request, and leave the page as it was', async () => {
      const fetch = respondWith(81, 9, 4, 1, 4);
      const on = { ...FIVE_STAR, ratingBars: true };
      await saveSettings({ ...FIVE_STAR, ratingBars: false });
      open('/s?k=cable', PAGE_ONE);
      const before = slot().outerHTML;
      start();
      await flush();
      intersect!([cardEl('A')]);
      await flush();
      expect(bars('A')).toBeNull();

      await saveSettings(on);
      expect(bars('A')).not.toBeNull();
      expect(fetch).toHaveBeenCalledOnce();

      barButton('Pause').click();
      expect(slot().outerHTML).toBe(before);
    });

    test('show on a result a filter hid only while it is revealed', async () => {
      respondWith(50, 20, 10, 10, 10);
      await saveSettings({ ...FIVE_STAR, ratingBars: true });
      await load('/s?k=cable', PAGE_ONE);
      intersect!([cardEl('A')]);
      await flush();
      expect(state('A')).toBe('hidden');
      expect(bars('A')).toBeNull();
      barButton('Show hidden').click();
      expect(bars('A')).not.toBeNull();
      barButton('Hide again').click();
      expect(bars('A')).toBeNull();
    });

    test('are left out when the breakdown cannot be loaded', async () => {
      vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })));
      await saveSettings({ ratingBars: true });
      await load('/s?k=cable', PAGE_ONE);
      intersect!([cardEl('A')]);
      await flush();
      expect(bars('A')).toBeNull();
      expect(cardEl('A').querySelector('[data-shortlister-label]')).toBeNull();
    });

    test('appear on a mobile card', async () => {
      respondWith(81, 9, 4, 1, 5);
      await saveSettings({ ratingBars: true });
      await load('/s?k=cable', MOBILE_PAGE_ONE);
      intersect!([cardEl('A')]);
      await flush();
      expect(widths('A')).toHaveLength(5);
    });

    test('are never requested on a page Shortlister cannot read', async () => {
      const fetch = respondWith(81, 9, 4, 1, 5);
      await saveSettings({ ratingBars: true });
      await load('/s?k=cable', searchPage(card({ asin: 'U', ratingLabel: '4.8 out of 5 stars' }), card({ asin: 'V', ratingLabel: '4.7 out of 5 stars' })));
      expect(intersect).toBeUndefined();
      expect(fetch).not.toHaveBeenCalled();
    });
  });

  test('requests a mobile card breakdown from the desktop popover URL', async () => {
    const fetch = vi.fn<typeof globalThis.fetch>(async () => new Response(popover([50, 20, 10, 10, 10])));
    vi.stubGlobal('fetch', fetch);
    await saveSettings(FIVE_STAR);
    await load('/s?k=cable', MOBILE_PAGE_ONE);
    intersect!([cardEl('A')]);
    await flush();
    expect(fetch).toHaveBeenCalledOnce();
    expect(String(fetch.mock.calls[0]![0])).toContain('/review/widgets/average-customer-review/popover/');
    expect(state('A')).toBe('hidden');
  });

  test('a breakdown that cannot be fetched marks its card Breakdown not checked', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      }),
    );
    await saveSettings(FIVE_STAR);
    await load('/s?k=cable', PAGE_ONE);
    intersect!([cardEl('A')]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(state('A')).toBe('pass');
    expect(cardEl('A').querySelector('[data-shortlister-label="unchecked"]')?.textContent).toBe(
      'Breakdown not checked',
    );
    expect(barLines()).toContain('Rating breakdowns not checked: 1');
  });

  test('a 503 popover response shows the rate-limit notice', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 503 })));
    await saveSettings(FIVE_STAR);
    await load('/s?k=cable', PAGE_ONE);
    intersect!([cardEl('A')]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(barLines()).toContain('Amazon is limiting requests, so rating breakdown checks are on hold');
  });

  test('invalidation unsubscribes, drops pageshow, disconnects both observers and removes the bar', async () => {
    const unwatch = vi.fn();
    const disconnect = vi.spyOn(MutationObserver.prototype, 'disconnect');
    vi.mocked(watchSettings).mockReturnValueOnce(unwatch);
    const added = vi.spyOn(window, 'addEventListener');
    const removed = vi.spyOn(window, 'removeEventListener');
    await saveSettings(FIVE_STAR);
    await load('/s?k=cable', PAGE_ONE);
    expect(observed).toHaveLength(3);
    const onPageShow = added.mock.calls.find(([type]) => type === 'pageshow')![1];

    invalidate!();
    invalidate = undefined;
    expect(unwatch).toHaveBeenCalledOnce();
    expect(removed).toHaveBeenCalledWith('pageshow', onPageShow);
    expect(disconnected).toBe(1);
    expect(observed).toHaveLength(0);
    expect(disconnect).toHaveBeenCalledOnce();
    expect(barRoot()).toBeNull();
  });

  test('cards that stop awaiting a breakdown are no longer observed', async () => {
    vi.stubGlobal('fetch', vi.fn<typeof globalThis.fetch>());
    await saveSettings(FIVE_STAR);
    await load('/s?k=cable', PAGE_ONE);
    expect(observed.map((element) => element.getAttribute('data-asin'))).toEqual(['A', 'B', 'C']);

    await saveSettings({ ...FIVE_STAR, minStars: 4.8 });
    await flush();

    expect(observed.map((element) => element.getAttribute('data-asin'))).toEqual(['A']);
  });

  test('a card whose breakdown is in flight is not observed again on a re-run', async () => {
    vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>(() => {})));
    await saveSettings(FIVE_STAR);
    await load('/s?k=cable', PAGE_ONE);

    intersect!([cardEl('A')]);
    pageShow(true);
    await flush();

    expect(observed.map((element) => element.getAttribute('data-asin'))).toEqual(['B', 'C']);
  });

  test('a second card with the same ASIN does not request it again', async () => {
    const fetch = vi.fn(async () => new Response('', { status: 404 }));
    vi.stubGlobal('fetch', fetch);
    await saveSettings(FIVE_STAR);
    await load('/s?k=cable', searchPage(rated('A', 4.8, 5000), rated('A', 4.8, 5000), rated('B', 4.7, 3000)));
    const [first, second] = document.querySelectorAll('[data-asin="A"]');

    intersect!([first!]);
    await vi.advanceTimersByTimeAsync(1000);
    intersect!([second!]);
    await vi.advanceTimersByTimeAsync(1000);

    expect(fetch).toHaveBeenCalledOnce();
  });

  test('coalesces status bar updates while breakdowns load', async () => {
    const responses: ((response: Response) => void)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => responses.push(resolve))),
    );
    await saveSettings({ fiveStar: { enabled: true, minPct: 70 }, minResults: 0 });
    await load('/s?k=cable', PAGE_ONE);
    const update = vi.spyOn(vi.mocked(createStatusBar).mock.results[0]!.value as ReturnType<typeof createStatusBar>, 'update');
    await vi.advanceTimersByTimeAsync(1000);
    expect(update).not.toHaveBeenCalled();

    intersect!([cardEl('A'), cardEl('B'), cardEl('C')]);
    await vi.advanceTimersByTimeAsync(0);
    for (const resolve of responses.splice(0)) {
      resolve(new Response(popover([80, 10, 5, 3, 2])));
      await vi.advanceTimersByTimeAsync(150);
    }
    expect(update).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(update).toHaveBeenCalledTimes(2);
    expect(barLines().filter((line) => line?.startsWith('Checking'))).toEqual([]);

    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(update).toHaveBeenCalledTimes(2);
  });

  test('runs once for breakdowns that arrive within 100 ms of each other', async () => {
    const responses: ((response: Response) => void)[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((resolve) => responses.push(resolve))),
    );
    await saveSettings({ fiveStar: { enabled: true, minPct: 70 }, minResults: 0 });
    await load('/s?k=cable', PAGE_ONE);
    intersect!([cardEl('A'), cardEl('B'), cardEl('C')]);
    await vi.advanceTimersByTimeAsync(0);
    const runs = vi.mocked(sift).mock.calls.length;

    for (const resolve of responses.splice(0)) {
      resolve(new Response(popover([80, 10, 5, 3, 2])));
      await vi.advanceTimersByTimeAsync(30);
    }
    await vi.advanceTimersByTimeAsync(100);
    expect(vi.mocked(sift).mock.calls.length).toBe(runs + 1);
    expect(['A', 'B', 'C'].map(state)).toEqual(['pass', 'pass', 'pass']);
  });
});

describe('the slot display', () => {
  const slotReads = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter(([element]) => element === slot()).length;

  test('is read once per slot once the page has loaded', async () => {
    const read = vi.spyOn(window, 'getComputedStyle');
    await load('/s?k=cable', PAGE_ONE);
    pageShow(true);
    pageShow(true);
    expect(slotReads(read)).toBe(1);

    await load('/s?k=cable', PAGE_TWO);
    pageShow(true);
    expect(slotReads(read)).toBe(1);
  });

  test('is read on every run while stylesheets may still be loading', async () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
    const read = vi.spyOn(window, 'getComputedStyle');
    await load('/s?k=cable', PAGE_ONE);
    pageShow(true);
    expect(slotReads(read)).toBe(2);
  });

  test('a stylesheet which makes the results a grid after the first run brings the page menu and order', async () => {
    await saveSettings({ sortBy: 'ratings' });
    const readyState = vi.spyOn(document, 'readyState', 'get').mockReturnValue('interactive');
    await load('/s?k=cable', PAGE_ONE, '');
    expect(sortMenu().closest('[hidden]')).not.toBeNull();
    document.head.innerHTML = GRID;
    readyState.mockReturnValue('complete');
    pageShow(false);
    expect(sortMenu().closest('[hidden]')).toBeNull();
    expect(order(cardEl('A'))).toBe('-1000000');
  });

  test('a grid which arrives only after the page has loaded still counts at the next update', async () => {
    await load('/s?k=cable', PAGE_ONE, '');
    pageShow(false);
    expect(sortMenu().closest('[hidden]')).not.toBeNull();
    document.head.innerHTML = GRID;
    slot().append(cardEl('A').cloneNode(true));
    await flush();
    expect(sortMenu().closest('[hidden]')).toBeNull();
  });
});

describe('the mobile layout', () => {
  test('restores one badge when Amazon rebuilds the contents of an unrated result', async () => {
    await load('/s?k=cable', MOBILE_PAGE_ONE);
    const inner = cardEl('G').querySelector('.sg-col-inner')!;
    const badges = () => [...inner.querySelectorAll('[data-shortlister-label="badge"]')].map((badge) => badge.textContent);
    expect(badges()).toEqual(['No ratings yet']);
    inner.innerHTML = inner.innerHTML;
    await flush();
    expect(badges()).toEqual(['No ratings yet']);
  });

  test('marks every card, hides sponsored results and shows the status bar', async () => {
    await load('/s?k=cable', MOBILE_PAGE_ONE);
    expect(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H'].map(state)).toEqual([
      'pass',
      'pass',
      'pass',
      'hidden',
      'hidden',
      'hidden',
      'unrated',
      'hidden',
    ]);
    expect(document.querySelector('.AdHolder[data-index="1"]')!.getAttribute('data-shortlister-state')).toBe('hidden');
    expect(barText()).toBe('Showing 4 of 8');
    barButton('Show hidden').click();
    expect(reasons()).toMatchObject({ F: 'Sponsored', H: '4.5★, under 4.6★ · Ratings: 600, under 800' });
  });

  test('page 2 keeps the lock through the Next link of an autocorrected search', async () => {
    const two = '/s?k=usb+c+able&srl=list&page=2&qid=1&ref=is_ps_1';
    await load('/s?k=usb+c+cable', MOBILE_PAGE_ONE.replace('/s?k=usb+c+cable&amp;srl=list&amp;page=2&amp;qid=1&amp;ref=is_ps_1', two));
    await load(two, MOBILE_PAGE_TWO);
    expect(vi.mocked(sift).mock.calls.at(-1)![2]).toEqual({ stars: 4.6, ratings: 800 });
  });
});
