// @vitest-environment-options {"settings": {"enableIframePageLoading": true}}
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { createStatusBar, type StatusBarState } from '../entrypoints/content/status-bar';
import { encodeMenuMessage, MENU_PORT, type MenuMessage } from '../lib/menu-frame';

type Normal = Extract<StatusBarState, { mode: 'normal' }>;

const normal = (overrides: Partial<Normal> = {}): Normal => ({
  mode: 'normal',
  sort: 'score',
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
  'Shortlister',
  'Showing 12 of 48',
  '≥4.5★ · 180+ ratings',
  'Sponsored hidden: 7',
  'Best available added: 2',
  'Checking rating breakdowns: 4',
  'Rating breakdowns not checked: 1',
  'Amazon is limiting requests, so rating breakdown checks are on hold',
  'Show hidden (36)',
  'Pause',
];
const MINIMAL_TEXT = ['Shortlister', 'Showing 12 of 48', '≥4.5★ · 180+ ratings', 'Show hidden (36)', 'Pause'];
const PAUSED_TEXT = ['Shortlister', 'Paused for this search', 'Resume'];
const UNREADABLE_TEXT = ['Shortlister', "Couldn't read this page's ratings, so nothing is filtered"];
const OFF_TEXT = ['Shortlister', 'Off'];
const EMPTY_TEXT = ['Shortlister', 'No results to filter'];

let slot: HTMLElement;

const NumberFormat = Intl.NumberFormat;

/** Stands in for the browser's locale, which is what `Intl` uses when it is given none. */
function setBrowserLocale(locale: string) {
  vi.spyOn(Intl, 'NumberFormat').mockImplementation(function (locales, options) {
    return new NumberFormat(locales ?? locale, options);
  });
}

beforeEach(() => {
  setBrowserLocale('en-US');
  document.body.innerHTML = '<div id="column"><h1>Results</h1><div class="s-main-slot"></div></div>';
  slot = document.querySelector<HTMLElement>('.s-main-slot')!;
});

function setup(create = createStatusBar) {
  const onSort = vi.fn();
  const onToggleReveal = vi.fn();
  const onTogglePause = vi.fn();
  const bar = create({ onSort, onToggleReveal, onTogglePause });
  bar.mount(slot);
  const host = slot.previousElementSibling!;
  const root = host.shadowRoot!;
  const visible = () =>
    [...root.querySelectorAll('.bar *')]
      .filter(
        (element) => element instanceof HTMLElement && element.children.length === 0 && !element.closest('[hidden], label'),
      )
      .map((element) => element.textContent);
  const button = (name: string) => {
    const match = [...root.querySelectorAll('button')].find(
      (element) => element.textContent === name && !element.closest('[hidden]'),
    );
    if (!match) throw new Error(`No visible "${name}" button`);
    return match;
  };
  const select = root.querySelector('select')!;
  const gear = root.querySelector<HTMLButtonElement>('button.gear')!;
  const menu = root.querySelector<HTMLElement>('.menu')!;
  return { bar, host, root, visible, button, select, gear, menu, onSort, onToggleReveal, onTogglePause };
}

test('mount inserts the host immediately before the result slot', () => {
  const { host } = setup();
  expect([...document.querySelector('#column')!.children]).toEqual([document.querySelector('h1'), host, slot]);
});

test("builds the host from an element whose constructor a page can't define", () => {
  const { host } = setup();
  expect(() => customElements.define(host.localName, class extends HTMLElement {})).toThrow();
});

test('shows only the brand before the first update', () => {
  const { visible } = setup();
  expect(visible()).toEqual(['Shortlister', '']);
});

test('each text element and button takes its direction from its own text', () => {
  const { root } = setup();
  const directions = [...root.querySelectorAll<HTMLElement>('strong, span, button, label, option')].map((element) => element.dir);
  expect(directions).toEqual(Array(17).fill('auto'));
});

test('keeps the buttons in their own container after the text, so wrapping text cannot move them', () => {
  const { root } = setup();
  const bar = root.querySelector('.bar')!;
  const text = bar.querySelector(':scope > .text')!;
  expect([...bar.children]).toEqual([text, bar.querySelector(':scope > .actions'), bar.querySelector(':scope > .menu')]);
  expect([...root.querySelectorAll('.text strong, .text span')].every((element) => element.parentElement === text)).toBe(true);
});

test('moves focus to Pause when the focused reveal button hides', () => {
  const { bar, root, button } = setup();
  bar.update({ ...everything, revealed: true });
  button('Hide again').focus();
  expect(root.activeElement).toBe(button('Hide again'));

  bar.update({ ...everything, revealed: false, hiddenCount: 0 });

  expect(root.activeElement).toBe(button('Pause'));
});

describe('page order menu', () => {
  test('offers the four orders with the current one selected, and reports a pick', () => {
    const { bar, select, onSort } = setup();
    bar.update(normal({ sort: 'ratings' }));
    expect(select.closest('[hidden]')).toBeNull();
    expect(select.getAttribute('aria-label')).toBe('Sort this page by');
    expect(select.closest('label')!.textContent).toMatch(/^This page ·/);
    expect([...select.options].map((option) => [option.value, option.textContent])).toEqual([
      ['score', 'Score'],
      ['price', 'Lowest price'],
      ['ratings', 'Most ratings'],
      ['amazon', 'Amazon order'],
    ]);
    expect(select.value).toBe('ratings');

    select.value = 'price';
    select.dispatchEvent(new Event('change'));
    expect(onSort).toHaveBeenCalledExactlyOnceWith('price');
  });

  test("gives way to a read-only message while the page keeps Amazon's order, and passes focus on", () => {
    const { bar, root, select, visible, button } = setup();
    bar.update(normal());
    expect(visible()).not.toContain("✓ Using Amazon's order");
    select.focus();

    bar.update(normal({ sort: null }));
    expect(select.closest('[hidden]')).not.toBeNull();
    expect(visible()).toContain("✓ Using Amazon's order");
    expect(root.activeElement).toBe(button('Pause'));
  });

  test.each(['paused', 'off', 'unreadable', 'empty'] as const)('is not offered while %s', (mode) => {
    const { bar, select, visible } = setup();
    bar.update(normal());
    bar.update({ mode });
    expect(select.closest('[hidden]')).not.toBeNull();
    expect(visible()).not.toContain("✓ Using Amazon's order");
  });

  test('an update leaves the selected order alone, so an open menu keeps its highlight', () => {
    const { bar, select } = setup();
    bar.update(normal());
    const set = vi.spyOn(select, 'value', 'set');
    bar.update(everything);
    expect(set).not.toHaveBeenCalled();
  });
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

  test.each([
    [0, 0, []],
    [4, 0, ['Checking rating breakdowns: 4']],
    [0, 1, ['Rating breakdowns not checked: 1']],
  ])('shows only non-zero breakdown counts (checking %i, unavailable %i)', (checking, unavailable, lines) => {
    const { bar, visible } = setup();
    bar.update(everything);
    bar.update(normal({ breakdown: { checking, unavailable, rateLimited: false } }));
    expect(visible()).toEqual([...MINIMAL_TEXT.slice(0, 3), ...lines, ...MINIMAL_TEXT.slice(3)]);
  });

  test('offers nothing to reveal when nothing is hidden', () => {
    const { bar, visible } = setup();
    bar.update(normal({ hiddenCount: 0 }));
    expect(visible()).toEqual(['Shortlister', 'Showing 12 of 48', '≥4.5★ · 180+ ratings', 'Pause']);
  });

  test.each([36, 0])('offers to hide again while results are revealed (%i hidden)', (hiddenCount) => {
    const { bar, visible } = setup();
    bar.update(normal({ revealed: true, hiddenCount }));
    expect(visible()).toEqual(['Shortlister', 'Showing 12 of 48', '≥4.5★ · 180+ ratings', 'Hide again', 'Pause']);
  });

  test.each([
    [4, '4.0'],
    [4.25, '4.3'],
  ])('shows a star threshold of %d with one decimal', (stars, shown) => {
    const { bar, visible } = setup();
    bar.update(normal({ thresholds: { stars, ratings: 1 } }));
    expect(visible()[2]).toBe(`≥${shown}★ · 1+ ratings`);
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

test('empty mode shows only the notice', () => {
  const { bar, visible } = setup();
  bar.update({ mode: 'empty' });
  expect(visible()).toEqual(EMPTY_TEXT);
});

test('off mode shows only the notice', () => {
  const { bar, visible } = setup();
  bar.update({ mode: 'off' });
  expect(visible()).toEqual(OFF_TEXT);
});

test('moves focus to the gear when the focused Pause hides', () => {
  const { bar, root, button, gear } = setup();
  bar.update(normal());
  button('Pause').focus();

  bar.update({ mode: 'off' });

  expect(root.activeElement).toBe(gear);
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
    [{ mode: 'off' }, OFF_TEXT],
    [everything, EVERYTHING_TEXT],
    [{ mode: 'empty' }, EMPTY_TEXT],
    [{ mode: 'off' }, OFF_TEXT],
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
  expect([...root.querySelectorAll('button')].map((element) => element.type)).toEqual(['button', 'button', 'button']);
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
    [{ mode: 'paused' }, 'Paused for this search'],
    [{ mode: 'unreadable' }, "Couldn't read this page's ratings, so nothing is filtered"],
    [{ mode: 'empty' }, 'No results to filter'],
  ];
  for (const [state, summary] of states) {
    bar.update(state);
    const live = [...root.querySelectorAll('[role="status"], [role="alert"], [role="log"], [aria-live]')];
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

test("formats numbers in the browser's locale, whatever the page's language", async () => {
  setBrowserLocale('de');
  document.documentElement.lang = 'ar-SA';
  // The formatters take the browser's locale when their module loads.
  vi.resetModules();
  const { bar, visible } = setup((await import('../entrypoints/content/status-bar')).createStatusBar);
  bar.update(
    normal({
      shown: 1234,
      total: 5678,
      thresholds: { stars: 4.5, ratings: 100000 },
      sponsoredHidden: 1001,
      fallbackAdded: 1002,
      hiddenCount: 4444,
      breakdown: { checking: 1003, unavailable: 1004, rateLimited: false },
    }),
  );
  expect(visible()).toEqual([
    'Shortlister',
    'Showing 1.234 of 5.678',
    '≥4,5★ · 100.000+ ratings',
    'Sponsored hidden: 1.001',
    'Best available added: 1.002',
    'Checking rating breakdowns: 1.003',
    'Rating breakdowns not checked: 1.004',
    'Show hidden (4.444)',
    'Pause',
  ]);
});

describe('settings menu', () => {
  // happy-dom can't load an extension page, and logs an error for a frame it can't load.
  beforeEach(() => {
    vi.spyOn(fakeBrowser.runtime, 'getURL').mockImplementation((path) => `about:blank#${path}`);
  });

  const frameOf = (root: ShadowRoot) => root.querySelector('iframe');
  // Stands in for the popup's window, and returns the port the frame is handed when it next loads.
  const portOf = async (frame: HTMLIFrameElement) => {
    const postMessage = vi.fn<(message: unknown, targetOrigin: string, transfer: MessagePort[]) => void>();
    Object.defineProperty(frame, 'contentWindow', { value: { postMessage }, configurable: true });
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalled());
    const [message, , [port]] = postMessage.mock.lastCall!;
    expect(message).toBe(MENU_PORT);
    return port!;
  };
  const fromFrame = (port: MessagePort, message: MenuMessage) => port.postMessage(encodeMenuMessage(message));

  test.each<StatusBarState>([normal(), { mode: 'paused' }, { mode: 'unreadable' }, { mode: 'empty' }, { mode: 'off' }])(
    'offers a labelled gear in $mode mode',
    (state) => {
      const { bar, root, gear } = setup();
      bar.update(state);
      expect(gear.closest('[hidden]')).toBeNull();
      expect(gear.getAttribute('aria-label')).toBe('Settings');
      expect(gear.getAttribute('aria-expanded')).toBe('false');
      expect(gear.getAttribute('aria-haspopup')).toBe('dialog');
      const panel = root.getElementById(gear.getAttribute('aria-controls')!)!;
      expect(panel.getAttribute('role')).toBe('dialog');
      expect(panel.getAttribute('aria-label')).toBe('Shortlister settings');
    },
  );

  test('loads the popup in a frame on first open, and keeps that frame while closed', () => {
    const { root, gear, menu } = setup();
    expect(frameOf(root)).toBeNull();

    gear.click();
    const frame = frameOf(root)!;
    expect(frame.contentWindow!.location.href).toBe('about:blank#/popup.html');
    expect(frame.hasAttribute('src')).toBe(false);
    expect(frame.title).toBe('Shortlister settings');
    expect(menu.hidden).toBe(false);
    expect(gear.getAttribute('aria-expanded')).toBe('true');

    gear.click();
    expect(menu.hidden).toBe(true);
    expect(gear.getAttribute('aria-expanded')).toBe('false');
    expect(frameOf(root)).toBe(frame);

    gear.click();
    expect(root.querySelectorAll('iframe')).toHaveLength(1);
  });

  test('sends a frame that starts over at about:blank back to the popup, and gives the port only to the popup', async () => {
    const { root, gear } = setup();
    gear.click();
    const frame = frameOf(root)!;
    const first = await portOf(frame);
    fromFrame(first, { kind: 'height', height: 512 });
    await vi.waitFor(() => expect(frame.style.height).toBe('512px'));

    const replace = vi.fn();
    const postMessage = vi.fn();
    Object.defineProperty(frame, 'contentWindow', { value: { location: { replace }, postMessage }, configurable: true });
    Object.defineProperty(frame, 'contentDocument', { value: { URL: 'about:blank' }, configurable: true });
    frame.dispatchEvent(new Event('load'));
    expect(replace).toHaveBeenCalledWith('about:blank#/popup.html');
    expect(postMessage).not.toHaveBeenCalled();
    expect(frame.style.height).toBe('');

    Object.defineProperty(frame, 'contentDocument', { value: null, configurable: true });
    const reloaded = portOf(frame);
    frame.dispatchEvent(new Event('load'));
    const second = await reloaded;
    fromFrame(first, { kind: 'height', height: 10 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(frame.style.height).toBe('');
    fromFrame(second, { kind: 'height', height: 300 });
    await vi.waitFor(() => expect(frame.style.height).toBe('300px'));
  });

  test('sends a page the page navigated the frame to back to the popup once, without a port', async () => {
    const { root, gear } = setup();
    gear.click();
    const frame = frameOf(root)!;
    await portOf(frame);

    const replace = vi.fn();
    const postMessage = vi.fn();
    Object.defineProperty(frame, 'contentWindow', { value: { location: { replace }, postMessage }, configurable: true });
    Object.defineProperty(frame, 'contentDocument', { value: { URL: 'about:blank#x' }, configurable: true });
    frame.dispatchEvent(new Event('load'));
    expect(replace).toHaveBeenCalledTimes(1);
    expect(postMessage).not.toHaveBeenCalled();

    frame.dispatchEvent(new Event('load'));
    expect(replace).toHaveBeenCalledTimes(1);
    expect(postMessage).toHaveBeenCalledTimes(1);
  });

  test('gives a popup that reads as itself the port', async () => {
    const { root, gear } = setup();
    gear.click();
    const frame = frameOf(root)!;
    await portOf(frame);
    Object.defineProperty(frame, 'contentDocument', { value: { URL: 'about:blank#/popup.html' }, configurable: true });
    const reloaded = portOf(frame);
    frame.dispatchEvent(new Event('load'));
    await reloaded;
  });

  test('moves focus into the frame when it opens', () => {
    const { root, gear } = setup();
    gear.click();
    expect(root.activeElement).toBe(frameOf(root));
  });

  test('takes the height the frame reports over its port, not from window messages', async () => {
    const { root, gear } = setup();
    gear.click();
    const frame = frameOf(root)!;
    const port = await portOf(frame);

    window.dispatchEvent(new MessageEvent('message', { data: encodeMenuMessage({ kind: 'height', height: 10 }), source: window }));
    expect(frame.style.height).toBe('');

    fromFrame(port, { kind: 'height', height: 512 });
    await vi.waitFor(() => expect(frame.style.height).toBe('512px'));
  });

  test('hands a reloaded frame a new port and stops listening on the old one', async () => {
    const { root, gear } = setup();
    gear.click();
    const frame = frameOf(root)!;
    const first = await portOf(frame);
    const reloaded = portOf(frame);
    frame.dispatchEvent(new Event('load'));
    const second = await reloaded;

    fromFrame(first, { kind: 'height', height: 10 });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(frame.style.height).toBe('');
    fromFrame(second, { kind: 'height', height: 300 });
    await vi.waitFor(() => expect(frame.style.height).toBe('300px'));
  });

  test('closes and returns focus to the gear when Escape is pressed in the frame', async () => {
    const { root, gear, menu } = setup();
    gear.click();
    fromFrame(await portOf(frameOf(root)!), { kind: 'close' });
    await vi.waitFor(() => expect(menu.hidden).toBe(true));
    expect(gear.getAttribute('aria-expanded')).toBe('false');
    expect(root.activeElement).toBe(gear);
  });

  test('closes on Escape in the page', () => {
    const { gear, menu } = setup();
    gear.click();
    gear.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, composed: true }));
    expect(menu.hidden).toBe(true);
  });

  test('closes on a click outside the bar, not inside it', () => {
    const { bar, gear, menu, button } = setup();
    bar.update(normal());
    gear.click();

    button('Pause').dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
    expect(menu.hidden).toBe(false);

    document.querySelector('h1')!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, composed: true }));
    expect(menu.hidden).toBe(true);
  });

  test('closes when focus moves outside the bar, not inside it', () => {
    const { bar, gear, menu, button } = setup();
    bar.update(normal());
    gear.click();

    button('Pause').dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    expect(menu.hidden).toBe(false);

    document.querySelector('h1')!.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    expect(menu.hidden).toBe(true);
  });

  test('stays open while the bar changes mode', () => {
    const { bar, gear, menu } = setup();
    bar.update(normal());
    gear.click();
    bar.update({ mode: 'off' });
    bar.update(normal());
    expect(menu.hidden).toBe(false);
  });

  test('destroy closes the menu', () => {
    const { bar, gear, menu } = setup();
    gear.click();
    bar.destroy();
    expect(menu.hidden).toBe(true);
    expect(gear.getAttribute('aria-expanded')).toBe('false');
  });
});
