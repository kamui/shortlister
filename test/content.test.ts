import { afterEach, beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createStatusBar } from '../entrypoints/content/status-bar';
import { startSifter } from '../entrypoints/content/sifter';
import { createBreakdownLoader } from '../lib/breakdown';
import { watchSettings } from '../lib/settings';
import { DEFAULT_SETTINGS, type Settings } from '../lib/settings-model';
import { sift } from '../lib/sift';
import { card, PLAIN_WIDGET, popover, searchPage, SPONSORED_CAROUSEL_WIDGET } from './fixtures/amazon';

vi.mock('../lib/sift', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/sift')>();
  return { ...actual, sift: vi.fn(actual.sift) };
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

// Thresholds come out at 4.6★ / 500: A, B and C pass, G is unrated, and the rest are hidden.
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
const GRID = '<style>.s-main-slot { display: grid }</style>';

let invalidate: (() => void) | undefined;

const slot = () => document.querySelector<HTMLElement>('.s-main-slot')!;
const cardEl = (asin: string) => document.querySelector<HTMLElement>(`[data-asin="${asin}"]`)!;
const state = (asin: string) => cardEl(asin).getAttribute('data-sifter-state');
const order = (element: Element) => (element as HTMLElement).style.order;
const barRoot = () => document.querySelector('sifter-status-bar')?.shadowRoot ?? null;
const barText = () => barRoot()?.querySelector('[role="status"]')?.textContent ?? null;
const barLines = () =>
  [...(barRoot()?.querySelectorAll<HTMLElement>('.text > *') ?? [])].filter((line) => !line.hidden).map((line) => line.textContent);
const barButton = (name: string) =>
  [...(barRoot()?.querySelectorAll('button') ?? [])].find((button) => button.textContent?.startsWith(name))!;
const flush = () => vi.advanceTimersByTimeAsync(200);

async function saveSettings(overrides: Partial<Settings>) {
  await fakeBrowser.storage.sync.set({ settings: { ...DEFAULT_SETTINGS, ...overrides } });
}

function open(path: string, body: string, head = GRID) {
  invalidate?.();
  invalidate = undefined;
  history.replaceState(null, '', path);
  document.head.innerHTML = head;
  document.body.innerHTML = `<div id="search">${body}</div>`;
}

function start() {
  startSifter({ onInvalidated: (cb) => (invalidate = cb) });
}

async function load(path: string, body: string, head = GRID) {
  open(path, body, head);
  start();
  await flush();
}

beforeEach(() => {
  vi.useFakeTimers();
  fakeBrowser.reset();
  sessionStorage.clear();
  vi.clearAllMocks();
});

afterEach(() => {
  invalidate?.();
  invalidate = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('first apply', () => {
  test('marks every card, hides sponsored results and labels hidden ones', async () => {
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
    expect(document.querySelector('[data-component-type="s-impression-logger"]')!.getAttribute('data-sifter-state')).toBe(
      'hidden',
    );
    const reason = (asin: string) => cardEl(asin).querySelector('[data-sifter-label="reason"]')?.textContent;
    expect(reason('D')).toBe('4.2★, under 4.6★');
    expect(reason('E')).toBe('10 ratings, under 500');
    expect(reason('F')).toBe('Sponsored');
    expect(cardEl('A').querySelector('[data-sifter-label]')).toBeNull();
    expect(barText()).toBe('Showing 4 of 8');
  });

  test('orders shown cards first and keeps leading non-result children on top', async () => {
    await load('/s?k=cable', PAGE_ONE);
    const header = slot().firstElementChild!;
    expect(order(header)).toBe(String(-2000000));
    expect(['A', 'B', 'C', 'G'].map((asin) => order(cardEl(asin)))).toEqual(['-1000000', '-999999', '-999998', '-999997']);
    expect(['D', 'E', 'F', 'H'].map((asin) => order(cardEl(asin)))).toEqual(['', '', '', '']);
    expect(order(document.querySelector('[data-component-type="s-pagination"]')!)).toBe('');
  });

  test('reveal shows hidden cards after shown ones in Amazon order', async () => {
    await load('/s?k=cable', PAGE_ONE);
    barButton('Show hidden').click();
    expect(document.documentElement.hasAttribute('data-sifter-reveal')).toBe(true);
    expect(['D', 'E', 'F', 'H'].map((asin) => order(cardEl(asin)))).toEqual(['-499997', '-499996', '-499995', '-499993']);
    barButton('Hide again').click();
    expect(document.documentElement.hasAttribute('data-sifter-reveal')).toBe(false);
    expect(order(cardEl('D'))).toBe('');
  });

  test('tops up a thin page with Best available badges', async () => {
    await saveSettings({ minResults: 5 });
    await load('/s?k=cable', PAGE_ONE);
    const badged = [...document.querySelectorAll('[data-sifter-label="badge"]')].map((label) =>
      label.closest('[data-asin]')!.getAttribute('data-asin'),
    );
    expect(badged).toEqual(['E', 'H']);
    expect(badged.map((asin) => state(asin!))).toEqual(['fallback', 'fallback']);
  });

  test('does not reorder a slot that is neither grid nor flex', async () => {
    await load('/s?k=cable', PAGE_ONE, '');
    expect(state('A')).toBe('pass');
    expect(document.querySelectorAll('[style*="order"]')).toHaveLength(0);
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
    expect(document.querySelectorAll('[data-sifter-state="hidden"]')).toHaveLength(0);
    expect(sessionStorage.getItem('sifter:thresholds:/s?k=cable')).toBeNull();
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
    expect(document.documentElement.hasAttribute('data-sifter-reveal')).toBe(false);
  });

  test('disabling removes the bar and re-enabling applies again', async () => {
    await load('/s?k=cable', PAGE_ONE);
    await saveSettings({ enabled: false });
    expect(barRoot()).toBeNull();
    await saveSettings({ enabled: true });
    expect(state('A')).toBe('pass');
    expect(barText()).toBe('Showing 4 of 8');
  });

  test('pause shows the paused bar and resume re-applies', async () => {
    await load('/s?k=cable', PAGE_ONE);
    barButton('Pause').click();
    expect(barText()).toBe('Paused for this search');
    expect(sessionStorage.getItem('sifter:paused:/s?k=cable')).not.toBeNull();
    barButton('Resume').click();
    expect(sessionStorage.getItem('sifter:paused:/s?k=cable')).toBeNull();
    expect(state('A')).toBe('pass');
  });
});

describe('re-runs', () => {
  test('runs once per page load, once more per unindexed card, never for attribute changes', async () => {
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

  test('re-mounts the bar when the page removes it', async () => {
    await load('/s?k=cable', PAGE_ONE);
    document.querySelector('sifter-status-bar')!.remove();
    await flush();
    expect(slot().previousElementSibling?.localName).toBe('sifter-status-bar');
    expect(barText()).toBe('Showing 4 of 8');
  });

  test('re-applies when the page swaps in a new result slot', async () => {
    await load('/s?k=cable', PAGE_ONE);
    document.querySelector('#search')!.innerHTML = PAGE_TWO;
    await flush();
    expect(state('P')).not.toBeNull();
    expect(slot().previousElementSibling?.localName).toBe('sifter-status-bar');
  });

  test('applies when the result slot appears after DOMContentLoaded', async () => {
    await load('/s?k=cable', '<div>Loading</div>');
    document.querySelector('#search')!.innerHTML = PAGE_ONE;
    await flush();
    expect(state('A')).toBe('pass');
    expect(barText()).toBe('Showing 4 of 8');
  });

  test('a re-run with an unchanged result writes nothing', async () => {
    await load('/s?k=cable', PAGE_ONE);
    const records: MutationRecord[] = [];
    const observer = new MutationObserver((batch) => records.push(...batch));
    observer.observe(document, { attributes: true, childList: true, subtree: true, characterData: true });
    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await flush();
    observer.disconnect();
    expect(sift).toHaveBeenCalledTimes(2);
    expect(records).toHaveLength(0);
  });

  test('a live settings change re-sifts without a reload', async () => {
    await load('/s?k=cable', PAGE_ONE);
    await saveSettings({ hideSponsored: false });
    expect(state('F')).not.toBe('hidden');
    expect(document.querySelector('[data-component-type="s-impression-logger"]')!.hasAttribute('data-sifter-state')).toBe(
      false,
    );
  });
});

describe('pause and locked thresholds across pages', () => {
  const lockArg = () => vi.mocked(sift).mock.calls.at(-1)![2];

  test('page 2 of the same query keeps the pause', async () => {
    await load('/s?k=cable', PAGE_ONE);
    barButton('Pause').click();
    open('/s?k=cable&page=2&qid=1795986685&ref=sr_pg_2&xpid=7kdF&pd_rd_w=x&pf_rd_p=y', PAGE_TWO);
    start();
    expect(document.documentElement.hasAttribute('data-sifter-loading')).toBe(false);
    await flush();
    expect(barText()).toBe('Paused for this search');
    expect(state('P')).toBeNull();
    expect(sift).toHaveBeenCalledTimes(1);
  });

  test('page 2 of the same query reuses the locked thresholds', async () => {
    await load('/s?k=cable', PAGE_ONE);
    expect(lockArg()).toBeUndefined();
    await load('/s?page=2&k=cable&qid=1&ref=sr_pg_2', PAGE_TWO);
    expect(lockArg()).toEqual({ stars: 4.6, ratings: 500 });
    expect(barLines()).toContain('≥4.6★ · 500+ ratings');
  });

  test('a different query is unpaused and unlocked', async () => {
    await load('/s?k=cable', PAGE_ONE);
    barButton('Pause').click();
    await load('/s?k=charger', PAGE_TWO);
    expect(lockArg()).toBeUndefined();
    expect(state('P')).not.toBeNull();
  });

  test('changing a setting in the lock key discards the lock', async () => {
    await load('/s?k=cable', PAGE_ONE);
    await saveSettings({ targetResults: 4 });
    expect(lockArg()).toBeUndefined();
    await load('/s?k=cable&page=2', PAGE_TWO);
    expect(lockArg()).not.toBeUndefined();
    await saveSettings({ targetResults: 4, minResults: 1 });
    expect(lockArg()).toEqual(vi.mocked(sift).mock.calls.at(-2)![2]);
  });
});

describe('anti-flicker', () => {
  test('hides cards from the first statement until the first apply', async () => {
    open('/s?k=cable', PAGE_ONE);
    start();
    expect(document.documentElement.hasAttribute('data-sifter-loading')).toBe(true);
    await flush();
    expect(document.documentElement.hasAttribute('data-sifter-loading')).toBe(false);
  });

  test('clears as soon as settings resolve as disabled', async () => {
    await saveSettings({ enabled: false });
    Object.defineProperty(document, 'readyState', { value: 'loading', configurable: true });
    try {
      open('/s?k=cable', PAGE_ONE);
      start();
      await vi.advanceTimersByTimeAsync(0);
      expect(document.documentElement.hasAttribute('data-sifter-loading')).toBe(false);
      expect(sift).not.toHaveBeenCalled();
    } finally {
      Reflect.deleteProperty(document, 'readyState');
    }
  });

  test('clears when there is no result slot', async () => {
    await load('/s?k=cable', '<div>No results</div>');
    expect(document.documentElement.hasAttribute('data-sifter-loading')).toBe(false);
    expect(barRoot()).toBeNull();
  });

  test('the failsafe clears it after 1500 ms when main throws', async () => {
    vi.mocked(watchSettings).mockImplementationOnce(() => {
      throw new Error('boom');
    });
    open('/s?k=cable', PAGE_ONE);
    expect(start).toThrow('boom');
    await vi.advanceTimersByTimeAsync(1499);
    expect(document.documentElement.hasAttribute('data-sifter-loading')).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(document.documentElement.hasAttribute('data-sifter-loading')).toBe(false);
  });
});

describe('breakdowns', () => {
  const observed: Element[] = [];
  let intersect: ((targets: Element[], isIntersecting?: boolean) => void) | undefined;

  class FakeIntersectionObserver {
    constructor(callback: IntersectionObserverCallback, readonly options?: IntersectionObserverInit) {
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
    }
  }

  beforeEach(() => {
    observed.length = 0;
    intersect = undefined;
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver);
  });

  test('with both filters off, no loader is created and nothing is fetched', async () => {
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
    expect(['A', 'B', 'C'].map(state)).toEqual(['pending', 'pending', 'pending']);
    expect(observed.map((element) => element.getAttribute('data-asin'))).toEqual(['A', 'B', 'C']);
    expect(barLines()).toContain('Checking star breakdowns: 3');
    intersect!([cardEl('A'), cardEl('B'), cardEl('C')], false);
    await flush();
    expect(fetch).not.toHaveBeenCalled();

    intersect!([cardEl('A'), cardEl('B')]);
    await flush();
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(state('A')).toBe('hidden');
    expect(cardEl('A').querySelector('[data-sifter-label="reason"]')!.textContent).toBe('50% 5★, under 70%');
    expect(state('B')).toBe('pass');
    expect(state('C')).toBe('pending');
    expect(observed.map((element) => element.getAttribute('data-asin'))).toEqual(['C']);

    intersect!([cardEl('C')]);
    await vi.advanceTimersByTimeAsync(1000);
    expect(state('C')).toBe('pass');
    expect(observed).toHaveLength(0);
    expect(createBreakdownLoader).toHaveBeenCalledTimes(1);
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
      await vi.advanceTimersByTimeAsync(20);
    }
    expect(update).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(500);
    expect(update).toHaveBeenCalledTimes(2);
    expect(barLines().filter((line) => line?.startsWith('Checking'))).toEqual([]);

    window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }));
    await vi.advanceTimersByTimeAsync(1000);
    expect(update).toHaveBeenCalledTimes(2);
  });
});
