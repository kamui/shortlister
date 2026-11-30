import { beforeEach, describe, expect, test, vi } from 'vitest';
import { createStatusBar, type StatusBarState } from '../entrypoints/content/status-bar';

type Normal = Extract<StatusBarState, { mode: 'normal' }>;

const normal = (overrides: Partial<Normal> = {}): Normal => ({
  mode: 'normal',
  shown: 12,
  total: 48,
  thresholds: { stars: 4.5, ratings: 180 },
  sponsoredHidden: 0,
  fallbackAdded: 0,
  hiddenCount: 36,
  revealed: false,
  breakdown: null,
  ...overrides,
});

const everything = normal({
  sponsoredHidden: 7,
  fallbackAdded: 2,
  breakdown: { checking: 4, unavailable: 1, rateLimited: true },
});

const EVERYTHING_TEXT = [
  'Sifter',
  'Showing 12 of 48',
  '≥4.5★ · ratings ≥180',
  'Sponsored hidden: 7',
  'Best available added: 2',
  'Checking star breakdowns: 4',
  'Breakdowns not checked: 1',
  'Amazon is rate-limiting; breakdown filters paused',
  'Show hidden (36)',
  'Pause',
];
const MINIMAL_TEXT = ['Sifter', 'Showing 12 of 48', '≥4.5★ · ratings ≥180', 'Show hidden (36)', 'Pause'];
const PAUSED_TEXT = ['Sifter', 'Sifter is paused for this search', 'Resume'];
const UNREADABLE_TEXT = ['Sifter', "Sifter couldn't read this page's ratings, so nothing is filtered"];

let slot: HTMLElement;

beforeEach(() => {
  document.documentElement.lang = 'en-us';
  document.body.innerHTML = '<div id="column"><h1>Results</h1><div class="s-main-slot"></div></div>';
  slot = document.querySelector<HTMLElement>('.s-main-slot')!;
});

function setup() {
  const onToggleReveal = vi.fn();
  const onTogglePause = vi.fn();
  const bar = createStatusBar({ onToggleReveal, onTogglePause });
  bar.mount(slot);
  const host = slot.previousElementSibling!;
  const root = host.shadowRoot!;
  const visible = () =>
    [...root.querySelectorAll<HTMLElement>('div *')]
      .filter((element) => element.children.length === 0 && !element.closest('[hidden]'))
      .map((element) => element.textContent);
  const button = (name: string) => {
    const match = [...root.querySelectorAll('button')].find(
      (element) => element.textContent === name && !element.closest('[hidden]'),
    );
    if (!match) throw new Error(`No visible "${name}" button`);
    return match;
  };
  return { bar, host, root, visible, button, onToggleReveal, onTogglePause };
}

test('mount inserts the host immediately before the result slot', () => {
  const { host } = setup();
  expect([...document.querySelector('#column')!.children]).toEqual([document.querySelector('h1'), host, slot]);
});

test('keeps its styles and content inside the shadow root', () => {
  const { bar, host, root } = setup();
  bar.update(everything);
  expect(host.childNodes).toHaveLength(0);
  expect(root.querySelector('style')).not.toBeNull();
  expect(document.querySelector('style')).toBeNull();
});

describe('normal mode', () => {
  test('shows every line when every value is set', () => {
    const { bar, visible } = setup();
    bar.update(everything);
    expect(visible()).toEqual(EVERYTHING_TEXT);
  });

  test('omits zero counts and, without a breakdown filter, the breakdown lines', () => {
    const { bar, visible } = setup();
    bar.update(normal());
    expect(visible()).toEqual(MINIMAL_TEXT);
  });

  test('shows breakdown progress at zero, without the rate-limit warning', () => {
    const { bar, visible } = setup();
    bar.update(normal({ breakdown: { checking: 0, unavailable: 0, rateLimited: false } }));
    expect(visible()).toEqual([
      'Sifter',
      'Showing 12 of 48',
      '≥4.5★ · ratings ≥180',
      'Checking star breakdowns: 0',
      'Breakdowns not checked: 0',
      'Show hidden (36)',
      'Pause',
    ]);
  });

  test('offers to hide again while results are revealed', () => {
    const { bar, visible } = setup();
    bar.update(normal({ revealed: true }));
    expect(visible()).toEqual(['Sifter', 'Showing 12 of 48', '≥4.5★ · ratings ≥180', 'Hide again', 'Pause']);
  });
});

test('paused mode shows only the notice and a Resume button', () => {
  const { bar, visible } = setup();
  bar.update({ mode: 'paused' });
  expect(visible()).toEqual(PAUSED_TEXT);
});

test('unreadable mode shows only the notice', () => {
  const { bar, visible } = setup();
  bar.update({ mode: 'unreadable' });
  expect(visible()).toEqual(UNREADABLE_TEXT);
});

test('switching modes back and forth leaves nothing stale', () => {
  const { bar, visible } = setup();
  const steps: [StatusBarState, string[]][] = [
    [everything, EVERYTHING_TEXT],
    [{ mode: 'paused' }, PAUSED_TEXT],
    [everything, EVERYTHING_TEXT],
    [{ mode: 'unreadable' }, UNREADABLE_TEXT],
    [{ mode: 'paused' }, PAUSED_TEXT],
    [{ mode: 'unreadable' }, UNREADABLE_TEXT],
    [normal(), MINIMAL_TEXT],
  ];
  for (const [state, text] of steps) {
    bar.update(state);
    expect(visible()).toEqual(text);
  }
});

test('each button calls its own callback', () => {
  const { bar, button, onToggleReveal, onTogglePause } = setup();

  bar.update(normal());
  button('Show hidden (36)').click();
  expect(onToggleReveal).toHaveBeenCalledTimes(1);
  expect(onTogglePause).not.toHaveBeenCalled();

  bar.update(normal({ revealed: true }));
  button('Hide again').click();
  expect(onToggleReveal).toHaveBeenCalledTimes(2);

  button('Pause').click();
  expect(onTogglePause).toHaveBeenCalledTimes(1);

  bar.update({ mode: 'paused' });
  button('Resume').click();
  expect(onTogglePause).toHaveBeenCalledTimes(2);
  expect(onToggleReveal).toHaveBeenCalledTimes(2);
});

test('the buttons are non-submitting <button> elements', () => {
  const { root } = setup();
  expect([...root.querySelectorAll('button')].map((element) => element.type)).toEqual(['button', 'button']);
});

test('update changes the bar in place, without remounting or rebuilding it', () => {
  const { bar, host, root } = setup();
  bar.update(normal());
  const nodes = [...root.querySelectorAll('*')];
  const page = new MutationObserver(() => {});
  page.observe(document.body, { childList: true, subtree: true, attributes: true });

  bar.update(everything);
  bar.update({ mode: 'paused' });
  bar.update(normal({ shown: 3 }));

  expect(page.takeRecords()).toEqual([]);
  expect(slot.previousElementSibling).toBe(host);
  expect(host.shadowRoot).toBe(root);
  const after = [...root.querySelectorAll('*')];
  expect(after).toHaveLength(nodes.length);
  after.forEach((node, i) => expect(node).toBe(nodes[i]));
});

test('repeating a state rewrites no text, so nothing is announced again', () => {
  const { bar, root } = setup();
  bar.update(everything);
  const observer = new MutationObserver(() => {});
  observer.observe(root, { childList: true, characterData: true, subtree: true });
  bar.update(everything);
  expect(observer.takeRecords()).toEqual([]);
});

test('only the summary text is a live region', () => {
  const { bar, root } = setup();
  const states: [StatusBarState, string][] = [
    [everything, 'Showing 12 of 48'],
    [{ mode: 'paused' }, 'Sifter is paused for this search'],
    [{ mode: 'unreadable' }, "Sifter couldn't read this page's ratings, so nothing is filtered"],
  ];
  for (const [state, summary] of states) {
    bar.update(state);
    const live = [...root.querySelectorAll('[role], [aria-live]')];
    expect(live).toHaveLength(1);
    expect(live[0]!.getAttribute('role')).toBe('status');
    expect(live[0]!.getAttribute('aria-live')).toBeNull();
    expect(live[0]!.textContent).toBe(summary);
    expect(live[0]!.children).toHaveLength(0);
    expect(live[0]!.closest('[hidden]')).toBeNull();
  }
});

test('destroy removes the bar and leaves the page as it was', () => {
  const before = document.body.innerHTML;
  const { bar, host } = setup();
  bar.update(normal());
  bar.destroy();
  expect(host.isConnected).toBe(false);
  expect(document.body.innerHTML).toBe(before);
});

describe('number formatting', () => {
  const large = normal({
    shown: 1234,
    total: 5678,
    thresholds: { stars: 4.5, ratings: 100000 },
    sponsoredHidden: 1001,
    fallbackAdded: 1002,
    hiddenCount: 4444,
    breakdown: { checking: 1003, unavailable: 1004, rateLimited: false },
  });

  test("follows the page's language", () => {
    document.documentElement.lang = 'de';
    const { bar, visible } = setup();
    bar.update(large);
    expect(visible()).toEqual([
      'Sifter',
      'Showing 1.234 of 5.678',
      '≥4,5★ · ratings ≥100.000',
      'Sponsored hidden: 1.001',
      'Best available added: 1.002',
      'Checking star breakdowns: 1.003',
      'Breakdowns not checked: 1.004',
      'Show hidden (4.444)',
      'Pause',
    ]);
  });

  test.each(['', 'en_US'])('falls back to the browser locale for the page language "%s"', (lang) => {
    document.documentElement.lang = lang;
    const { bar, visible } = setup();
    bar.update(large);
    const expected = new Intl.NumberFormat().format(1234);
    expect(visible()[1]).toContain(`Showing ${expected} of`);
  });
});
