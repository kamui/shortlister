import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { App, UNDO_MS } from '../entrypoints/popup/App';
import { HOLD_DELAY_MS, HOLD_REPEAT_MS, TYPING_DEBOUNCE_MS } from '../entrypoints/popup/controls';
import { hostPermissions } from '../lib/amazon-domains';
import { MAX_RETRY_MS, WRITE_INTERVAL_MS } from '../lib/settings-edits';
import { listenForSettingsEdits } from '../lib/settings-writer';
import { loadSettings, readSettings, watchSettings } from '../lib/settings';
import { DEFAULT_SETTINGS, usesBreakdowns, type Settings, type Sort } from '../lib/settings-model';

type PermissionCheck = (permissions: { origins: string[] }) => Promise<boolean>;
let contains: ReturnType<typeof vi.fn<PermissionCheck>>;
let request: ReturnType<typeof vi.fn<PermissionCheck>>;

beforeEach(async () => {
  fakeBrowser.reset();
  listenForSettingsEdits();
  contains = vi.fn(async () => true);
  request = vi.fn(async () => true);
  Object.assign(fakeBrowser.permissions, { contains, request });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function renderPopup(stored?: Settings) {
  if (stored) await fakeBrowser.storage.sync.set(saved(stored));
  const set = vi.spyOn(fakeBrowser.storage.sync, 'set');
  render(() => <App />);
  await screen.findByRole('switch', { name: 'Filter Amazon searches' });
  return set;
}

const field = (name: string) => screen.getByRole<HTMLInputElement>('spinbutton', { name });
const slider = (name: string) => screen.getByRole<HTMLInputElement>('slider', { name });
const toggle = (name: string) => screen.getByRole<HTMLInputElement>('switch', { name });
const sortMenu = () => screen.getByRole<HTMLSelectElement>('combobox', { name: 'Sort each page by' });
const pickSort = (value: Sort) => fireEvent.change(sortMenu(), { target: { value } });
const flipSort = () => pickSort(sortMenu().value === 'score' ? 'amazon' : 'score');
const stepper = (name: string, direction: 'up' | 'down') =>
  field(name).parentElement!.querySelector<HTMLButtonElement>(`.${direction}`)!;
const saved = ({ ratingBars, ...settings }: Settings) => ({ settings, ratingBars });
const written = (values: Record<string, number | boolean | string>) => ({
  ...values,
  ...Object.fromEntries(['enabled', 'ratingBars', 'fiveStar', 'oneStar']
    .filter((key) => values[key] === false).map((key) => ['settingsOff:' + key, expect.any(String)])),
  ...Object.fromEntries(Object.keys(values).map((key) => ['settingsWrite:' + key, expect.any(Object)])),
});
const banner = () => screen.queryByRole('button', { name: 'Grant access to Amazon' });
const info = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name: `About ${name}` });
const expanded = (name: string) => info(name).getAttribute('aria-expanded');
const explanation = (name: string) => document.getElementById(info(name).getAttribute('aria-controls')!)!;
const openExplanations = () => document.querySelectorAll('.help:not([hidden])');

test('a switch persists immediately', async () => {
  const set = await renderPopup();

  fireEvent.click(toggle('Hide sponsored results'));

  await settle();
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ hideSponsored: false }));
});

test('typing persists once after 400 ms', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  fireEvent.input(field('Shortlist size'), { target: { value: '2' } });
  fireEvent.input(field('Shortlist size'), { target: { value: '25' } });
  vi.advanceTimersByTime(TYPING_DEBOUNCE_MS - 1);
  expect(set).not.toHaveBeenCalled();

  await vi.advanceTimersByTimeAsync(1);
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ size: 25 }));
});

test('a change event persists immediately and shows the normalised value', async () => {
  const set = await renderPopup();

  fireEvent.change(field('Shortlist size'), { target: { value: '99' } });

  await settle();
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ size: 60 }));
  expect(field('Shortlist size').value).toBe('60');
});

test('pagehide flushes a pending write', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  fireEvent.input(field('Minimum results'), { target: { value: '5' } });
  window.dispatchEvent(new Event('pagehide'));
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ minResults: 5 }));

  await vi.advanceTimersByTimeAsync(TYPING_DEBOUNCE_MS);
  expect(set).toHaveBeenCalledOnce();
});

test('pagehide flushes a commit that is waiting out the write interval', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  flipSort();
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS / 2);
  fireEvent.click(toggle('Hide sponsored results'));
  expect(set).toHaveBeenCalledOnce();

  window.dispatchEvent(new Event('pagehide'));
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledTimes(2);
  expect(set).toHaveBeenLastCalledWith(written({ hideSponsored: false }));
});

test('a trailing write waits while a field is being typed in', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  flipSort();
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS / 2);
  fireEvent.click(toggle('Hide sponsored results'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS / 2 - 100);
  fireEvent.input(field('Shortlist size'), { target: { value: '2' } });
  await vi.advanceTimersByTimeAsync(TYPING_DEBOUNCE_MS - 1);
  expect(set).toHaveBeenCalledOnce();

  await vi.advanceTimersByTimeAsync(1);
  expect(set).toHaveBeenCalledTimes(2);
  expect(set).toHaveBeenLastCalledWith(
    written({ hideSponsored: false, size: 2 }),
  );
});

test('an empty input is not persisted and reverts on change', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  fireEvent.input(field('Shortlist size'), { target: { value: '' } });
  vi.advanceTimersByTime(TYPING_DEBOUNCE_MS);
  fireEvent.change(field('Shortlist size'), { target: { value: '' } });
  window.dispatchEvent(new Event('pagehide'));

  expect(set).not.toHaveBeenCalled();
  expect(field('Shortlist size').value).toBe('10');
});

test('a typed then deleted keystroke is not persisted', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  field('Shortlist size').focus();

  fireEvent.input(field('Shortlist size'), { target: { value: '2' } });
  fireEvent.input(field('Shortlist size'), { target: { value: '' } });
  expect(field('Shortlist size').value).toBe('');
  vi.advanceTimersByTime(TYPING_DEBOUNCE_MS);
  window.dispatchEvent(new Event('pagehide'));
  expect(set).not.toHaveBeenCalled();

  fireEvent.change(field('Shortlist size'), { target: { value: '' } });
  expect(field('Shortlist size').value).toBe('10');
});

test('clearing a field after its typed value was saved restores the saved value', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  field('Shortlist size').focus();

  fireEvent.input(field('Shortlist size'), { target: { value: '2' } });
  fireEvent.input(field('Shortlist size'), { target: { value: '25' } });
  await vi.advanceTimersByTimeAsync(TYPING_DEBOUNCE_MS);
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ size: 25 }));

  fireEvent.input(field('Shortlist size'), { target: { value: '' } });
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  fireEvent.change(field('Shortlist size'), { target: { value: '' } });

  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledOnce();
  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, shortlist: { enabled: true, size: 25 } });
  expect(field('Shortlist size').value).toBe('25');
});

test('clearing a field restores a value synced in while it had focus', async () => {
  const set = await renderPopup();
  field('Shortlist size').focus();
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, shortlist: { enabled: true, size: 20 } }));
  expect(field('Shortlist size').value).toBe('20');
  set.mockClear();

  fireEvent.input(field('Shortlist size'), { target: { value: '' } });
  fireEvent.change(field('Shortlist size'), { target: { value: '' } });
  await settle();

  expect(set).not.toHaveBeenCalled();
  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, shortlist: { enabled: true, size: 20 } });
  expect(field('Shortlist size').value).toBe('20');
});

test('commits within the write interval coalesce into one trailing write', async () => {
  const save = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync);
  const writes: number[] = [];
  const set = await renderPopup();
  vi.useFakeTimers();
  set.mockImplementation(async (items) => {
    writes.push(Date.now());
    await save(items);
  });
  const start = Date.now();

  // Chrome fires `change` on every ArrowUp press.
  for (let value = 11; value <= 60; value++) {
    fireEvent.change(field('Shortlist size'), { target: { value: String(value) } });
    await vi.advanceTimersByTimeAsync(30);
  }
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);

  expect(writes.map((time) => time - start)).toEqual([0, 1000, 2000]);
  expect(set).toHaveBeenLastCalledWith(written({ size: 60 }));
});

test('rejected writes are retried after a delay that doubles up to a cap and resets on success', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  const delays = [2, 4, 8, 16, 32].map((n) => n * WRITE_INTERVAL_MS).concat(MAX_RETRY_MS, MAX_RETRY_MS);
  for (const _ of delays) set.mockRejectedValueOnce(new Error('MAX_WRITE_OPERATIONS_PER_MINUTE'));

  flipSort();
  for (const [index, delay] of delays.entries()) {
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(set).toHaveBeenCalledTimes(index + 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(set).toHaveBeenCalledTimes(index + 2);
  }
  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, sortBy: 'amazon' });

  fireEvent.click(toggle('Show unrated results'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, sortBy: 'amazon', showUnrated: false });
});

test('a commit while a write is in flight waits for it to settle', async () => {
  const save = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync);
  const set = await renderPopup();
  vi.useFakeTimers();
  const write = deferred<void>();
  set.mockImplementationOnce(async (items) => {
    await write.promise;
    await save(items);
  });

  flipSort();
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS * 2);
  fireEvent.click(toggle('Hide sponsored results'));
  expect(set).toHaveBeenCalledOnce();

  write.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledTimes(2);
  expect(set).toHaveBeenLastCalledWith(written({ hideSponsored: false }));
});

test('an outside change during a write updates only the changed controls', async () => {
  const save = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync);
  const set = await renderPopup();
  const pending = deferred<void>();
  set.mockImplementationOnce(async (items) => {
    await save(items);
    await pending.promise;
  });

  flipSort();
  await settle();
  await save(saved({ ...DEFAULT_SETTINGS, sortBy: 'amazon', minResults: 7 }));
  expect(field('Minimum results').value).toBe('7');
  expect(sortMenu().value).toBe('amazon');

  pending.resolve();
  await settle();
  await save({ sortBy: 'score', 'settingsWrite:sortBy': { id: 'remote', owner: 'other', legacy: 'amazon' }, minResults: 9 });
  expect(field('Minimum results').value).toBe('9');
  expect(sortMenu().value).toBe('score');
});

test('a late read before saving cannot overwrite a newer sync or a new edit', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  const read = deferred<Record<string, unknown>>();
  const get = vi.spyOn(fakeBrowser.storage.sync, 'get').mockImplementationOnce(() => read.promise);
  flipSort();
  expect(get).toHaveBeenCalledOnce();
  await fakeBrowser.storage.sync.set(saved({ ...filtersOff, minResults: 7 }));
  fireEvent.input(field('Shortlist size'), { target: { value: '25' } });
  read.resolve(saved(DEFAULT_SETTINGS));
  await vi.advanceTimersByTimeAsync(0);
  expect(field('Shortlist size').value).toBe('25');
  expect(field('Minimum results').value).toBe('7');
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledTimes(2);
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual({
    ...filtersOff, minResults: 7, sortBy: 'amazon', shortlist: { enabled: true, size: 25 },
  });
});

test('a failed read before saving retries against the latest settings after close', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  vi.spyOn(fakeBrowser.storage.sync, 'get').mockRejectedValueOnce(new Error('storage unavailable'));
  flipSort();
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  expect(set).not.toHaveBeenCalled();
  await fakeBrowser.storage.sync.set(saved(filtersOff));
  await vi.advanceTimersByTimeAsync(2 * WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual({ ...filtersOff, sortBy: 'amazon' });
});

test('an echo needs no further read and leaves a later edit alone', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  const get = vi.spyOn(fakeBrowser.storage.sync, 'get');
  flipSort();
  flipSort();
  await vi.advanceTimersByTimeAsync(0);
  expect(sortMenu().value).toBe('score');
  expect(get).toHaveBeenCalledOnce();
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(get).toHaveBeenCalledTimes(2);
  expect(set).toHaveBeenLastCalledWith(written({ sortBy: 'score' }));
});

test('an outside change during an edit that ends unchanged applies immediately', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  fireEvent.input(field('Minimum results'), { target: { value: '5' } });
  fireEvent.input(field('Minimum results'), { target: { value: '3' } });
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, shortlist: { enabled: true, size: 20 } }));
  expect(field('Shortlist size').value).toBe('20');

  await vi.advanceTimersByTimeAsync(TYPING_DEBOUNCE_MS);

  expect(field('Shortlist size').value).toBe('20');
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledOnce();
});

test('a stepper press steps by one, holding repeats, and writes stay one per interval', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  const up = stepper('Shortlist size', 'up');

  fireEvent.pointerDown(up, { button: 0 });
  expect(field('Shortlist size').value).toBe('11');
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ size: 11 }));

  await vi.advanceTimersByTimeAsync(HOLD_DELAY_MS);
  expect(field('Shortlist size').value).toBe('12');
  await vi.advanceTimersByTimeAsync(HOLD_REPEAT_MS * 3);
  expect(field('Shortlist size').value).toBe('15');

  fireEvent.pointerUp(up);
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS * 2);
  expect(field('Shortlist size').value).toBe('15');
  expect(set).toHaveBeenCalledTimes(2);
  expect(set).toHaveBeenLastCalledWith(written({ size: 15 }));
});

test.each(['pointerUp', 'pointerLeave', 'pointerCancel'] as const)('%s stops a held stepper', async (end) => {
  await renderPopup();
  vi.useFakeTimers();
  const up = stepper('Shortlist size', 'up');

  fireEvent.pointerDown(up, { button: 0 });
  fireEvent[end](up);
  await vi.advanceTimersByTimeAsync(HOLD_DELAY_MS * 2);

  expect(field('Shortlist size').value).toBe('11');
});

test('only the primary button presses a stepper', async () => {
  const set = await renderPopup();

  fireEvent.pointerDown(stepper('Shortlist size', 'up'), { button: 2 });

  expect(field('Shortlist size').value).toBe('10');
  expect(set).not.toHaveBeenCalled();
});

test('closing the popup stops a held stepper', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  fireEvent.pointerDown(stepper('Shortlist size', 'up'), { button: 0 });
  cleanup();
  await vi.advanceTimersByTimeAsync(HOLD_DELAY_MS + WRITE_INTERVAL_MS * 2);

  expect(set).toHaveBeenCalledOnce();
});

test('the up stepper is disabled at the maximum', async () => {
  await renderPopup({ ...DEFAULT_SETTINGS, shortlist: { enabled: true, size: 60 } });

  expect(stepper('Shortlist size', 'up').disabled).toBe(true);
  expect(stepper('Shortlist size', 'down').disabled).toBe(false);
});

test('holding a stepper stops at the bound and disables that stepper', async () => {
  await renderPopup({ ...DEFAULT_SETTINGS, minResults: 2 });
  vi.useFakeTimers();
  const down = stepper('Minimum results', 'down');

  fireEvent.pointerDown(down, { button: 0 });
  await vi.advanceTimersByTimeAsync(HOLD_DELAY_MS + HOLD_REPEAT_MS * 5);

  expect(field('Minimum results').value).toBe('0');
  expect(down.disabled).toBe(true);
  expect(stepper('Minimum results', 'up').disabled).toBe(false);
});

test('blurring the field stops a held stepper', async () => {
  await renderPopup();
  vi.useFakeTimers();

  fireEvent.pointerDown(stepper('Shortlist size', 'up'), { button: 0 });
  field('Shortlist size').blur();
  await vi.advanceTimersByTimeAsync(HOLD_DELAY_MS * 2);

  expect(field('Shortlist size').value).toBe('11');
});

test('steppers stay out of the tab order and the accessibility tree', async () => {
  await renderPopup();

  for (const button of [stepper('Shortlist size', 'up'), stepper('Shortlist size', 'down')]) {
    expect(button.tabIndex).toBe(-1);
    expect(button.getAttribute('aria-hidden')).toBe('true');
  }
});

test('a % input and its steppers are disabled while its switch is off', async () => {
  await renderPopup();
  const pct = () => field('Minimum 5★ percentage');

  expect(pct().disabled).toBe(false);
  expect(stepper('Minimum 5★ percentage', 'up').disabled).toBe(false);
  expect(toggle('5★ ratings at least').compareDocumentPosition(pct()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  fireEvent.click(screen.getByText('5★ ratings at least'));

  expect(toggle('5★ ratings at least').checked).toBe(false);
  expect(pct().disabled).toBe(true);
  expect(stepper('Minimum 5★ percentage', 'up').disabled).toBe(true);
  expect(stepper('Minimum 5★ percentage', 'down').disabled).toBe(true);
  expect(field('Maximum 1★ percentage').disabled).toBe(false);
});

// happy-dom doesn't carry a fieldset's `disabled` to the controls in it, so this checks each control is in the fieldset.
test('switching Shortlister off disables every setting below it, but not itself or reset', async () => {
  await renderPopup();
  const main = toggle('Filter Amazon searches');
  const reset = screen.getByRole('button', { name: 'Reset to defaults' });
  const gate = (control: Element) => control.closest('fieldset');
  const settings = [...document.querySelectorAll('input, button')].filter((control) => control !== main && control !== reset);
  const fieldset = gate(settings[0]!)!;

  expect(settings.length).toBeGreaterThan(20);
  expect(settings.every((control) => gate(control) === fieldset)).toBe(true);
  expect([gate(main), gate(reset)]).toEqual([null, null]);
  expect(fieldset.disabled).toBe(false);

  fireEvent.click(main);
  expect(fieldset.disabled).toBe(true);

  fireEvent.click(main);
  expect(fieldset.disabled).toBe(false);
});

test('the Shortlist row opens the Results card as one sentence: switch, "Shortlist the top", size, info', async () => {
  await renderPopup();
  const heading = screen.getByRole('heading', { name: 'Results' });
  const row = toggle('Shortlist').closest('.row')!;
  const text = screen.getByText('Shortlist the top');
  const order = [toggle('Shortlist'), text, info('Shortlist'), field('Shortlist size')];

  expect(heading.nextElementSibling!.firstElementChild).toBe(row);
  expect(order.every((node) => row.contains(node))).toBe(true);
  for (const [before, after] of order.slice(1).map((node, i) => [order[i]!, node] as const)) {
    expect(before.compareDocumentPosition(after) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  }
  expect(text.closest('label')!.htmlFor).toBe(toggle('Shortlist').id);
  expect(toggle('Shortlist').checked).toBe(true);
  expect(field('Shortlist size').value).toBe('10');
});

test('the shortlist size and its steppers are disabled while the Shortlist switch is off', async () => {
  const set = await renderPopup();

  fireEvent.click(toggle('Shortlist'));

  await settle();
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ shortlist: false }));
  expect(field('Shortlist size').disabled).toBe(true);
  expect(stepper('Shortlist size', 'up').disabled).toBe(true);
  expect(stepper('Shortlist size', 'down').disabled).toBe(true);
  expect(field('Shortlist size').value).toBe('10');

  fireEvent.click(screen.getByText('Shortlist the top'));

  expect(toggle('Shortlist').checked).toBe(true);
  expect(field('Shortlist size').disabled).toBe(false);
  expect(stepper('Shortlist size', 'up').disabled).toBe(false);
});

test('a stored shortlist that is off shows its size disabled', async () => {
  await renderPopup({ ...DEFAULT_SETTINGS, shortlist: { enabled: false, size: 25 } });

  expect(toggle('Shortlist').checked).toBe(false);
  expect(field('Shortlist size').value).toBe('25');
  expect(field('Shortlist size').disabled).toBe(true);
});

test('each minimum has one slider that shows its value and writes on release', async () => {
  const set = await renderPopup();

  expect(screen.getAllByRole('slider')).toHaveLength(2);
  expect(screen.getByText('At least 4.4★')).toBeTruthy();
  expect(slider('Stars: at least').value).toBe('8');
  expect(slider('Stars: at least').getAttribute('aria-valuetext')).toBe('4.4 stars');

  fireEvent.input(slider('Stars: at least'), { target: { value: '7' } });
  fireEvent.input(slider('Stars: at least'), { target: { value: '6' } });
  expect(set).not.toHaveBeenCalled();
  fireEvent.change(slider('Stars: at least'), { target: { value: '6' } });

  await settle();
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ minStars: 4.2 }));
  expect(screen.getByText('At least 4.2★')).toBeTruthy();
});

test('a slider shades the track from its handle to the top', async () => {
  await renderPopup();
  const track = () => slider('Stars: at least').parentElement!;

  expect(Number(track().style.getPropertyValue('--at'))).toBeCloseTo(8 / 14);

  fireEvent.input(slider('Stars: at least'), { target: { value: '14' } });
  expect(Number(track().style.getPropertyValue('--at'))).toBe(1);
});

test('the star slider snaps to 1, 2, 3, 3.5, then 4.0–5.0 in tenths', async () => {
  await renderPopup();
  const stars = slider('Stars: at least');

  const rungs = Array.from({ length: Number(stars.max) + 1 }, (_, position) => {
    fireEvent.input(stars, { target: { value: String(position) } });
    return stars.getAttribute('aria-valuetext');
  });

  expect(rungs).toEqual(
    ['1.0', '2.0', '3.0', '3.5', '4.0', '4.1', '4.2', '4.3', '4.4', '4.5', '4.6', '4.7', '4.8', '4.9', '5.0'].map(
      (stars) => `${stars} stars`,
    ),
  );
});

test('an off-ladder star rating shows exactly and stays until its own slider moves', async () => {
  const set = await renderPopup({ ...DEFAULT_SETTINGS, minStars: 2.7 });

  expect(slider('Stars: at least').value).toBe('2');
  expect(slider('Stars: at least').getAttribute('aria-valuetext')).toBe('2.7 stars');
  expect(screen.getByText('At least 2.7★')).toBeTruthy();

  fireEvent.change(slider('Ratings: at least'), { target: { value: '4' } });
  await settle();
  expect(set).toHaveBeenLastCalledWith(written({ minRatings: 50 }));
});

test('the ratings slider snaps to the ladder', async () => {
  const set = await renderPopup();

  expect(slider('Ratings: at least').value).toBe('3');
  expect(screen.getByText('At least 25')).toBeTruthy();

  fireEvent.change(slider('Ratings: at least'), { target: { value: '9' } });

  await settle();
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ minRatings: 2500 }));
  expect(screen.getByText('At least 2,500')).toBeTruthy();
  expect(slider('Ratings: at least').getAttribute('aria-valuetext')).toBe('2,500 ratings');
});

test('an off-ladder rating shows exactly and stays until its own slider moves', async () => {
  const set = await renderPopup({ ...DEFAULT_SETTINGS, minRatings: 30 });

  expect(slider('Ratings: at least').value).toBe('3');
  expect(slider('Ratings: at least').getAttribute('aria-valuetext')).toBe('30 ratings');
  expect(screen.getByText('At least 30')).toBeTruthy();

  fireEvent.change(slider('Stars: at least'), { target: { value: '11' } });
  await settle();
  expect(set).toHaveBeenLastCalledWith(written({ minStars: 4.7 }));
});

test('reset writes DEFAULT_SETTINGS', async () => {
  const set = await renderPopup({ ...DEFAULT_SETTINGS, enabled: false, shortlist: { enabled: true, size: 40 } });
  expect(toggle('Filter Amazon searches').checked).toBe(false);
  expect(field('Shortlist size').value).toBe('40');

  fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }));

  await settle();
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ enabled: true, size: 10 }));
  expect(toggle('Filter Amazon searches').checked).toBe(true);
  expect(field('Shortlist size').value).toBe('10');
});

test('Show rating bars is on by default, and Undo restores an opt-out after a reset', async () => {
  const set = await renderPopup();
  expect(toggle('Show rating bars').checked).toBe(true);
  fireEvent.click(toggle('Show rating bars'));
  await settle();
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ ratingBars: false }));
  await settle();

  fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }));
  expect(toggle('Show rating bars').checked).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Undo' }));
  expect(toggle('Show rating bars').checked).toBe(false);
});

test('a bars opt-out synced while the popup is open shows at once and survives a later edit', async () => {
  await renderPopup();
  await fakeBrowser.storage.sync.set({ ratingBars: false });
  expect(toggle('Show rating bars').checked).toBe(false);
  flipSort();
  await settle();
  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, ratingBars: false, sortBy: 'amazon' });
});

test('the rating breakdown note says what turning a switch on does', async () => {
  await renderPopup();

  expect(
    screen.getByText("These load Amazon's rating breakdown for up to 20 results per page, as you scroll near them."),
  ).toBeTruthy();
});

const button = (name: string) => screen.queryByRole('button', { name });
const resetStatus = () => screen.getByRole('status').textContent;

test('undo after a reset restores and saves the previous settings', async () => {
  const previous = { ...DEFAULT_SETTINGS, enabled: false, shortlist: { enabled: true, size: 40 }, minStars: 4.8 };
  const set = await renderPopup(previous);
  vi.useFakeTimers();

  fireEvent.click(button('Reset to defaults')!);
  expect(resetStatus()).toBe('Settings reset.');
  expect(button('Reset to defaults')).toBeNull();

  fireEvent.click(button('Undo')!);
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);

  expect(set).toHaveBeenCalledTimes(2);
  expect(set).toHaveBeenLastCalledWith(written({ enabled: false, size: 40, minStars: 4.8 }));
  expect(toggle('Filter Amazon searches').checked).toBe(false);
  expect(field('Shortlist size').value).toBe('40');
  expect(resetStatus()).toBe('');
  expect(button('Reset to defaults')).toBeTruthy();
});

test('the undo offer ends after its timeout and the reset stays', async () => {
  const set = await renderPopup({ ...DEFAULT_SETTINGS, shortlist: { enabled: true, size: 40 } });
  vi.useFakeTimers();

  fireEvent.click(button('Reset to defaults')!);
  vi.advanceTimersByTime(UNDO_MS - 1);
  expect(button('Undo')).toBeTruthy();

  vi.advanceTimersByTime(1);
  expect(button('Undo')).toBeNull();
  expect(resetStatus()).toBe('');
  expect(button('Reset to defaults')).toBeTruthy();
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ size: 10 }));
});

test('another edit ends the undo offer', async () => {
  await renderPopup({ ...DEFAULT_SETTINGS, shortlist: { enabled: true, size: 40 } });

  fireEvent.click(button('Reset to defaults')!);
  flipSort();

  expect(button('Undo')).toBeNull();
  expect(button('Reset to defaults')).toBeTruthy();
});

test('typing ends the undo offer', async () => {
  await renderPopup({ ...DEFAULT_SETTINGS, shortlist: { enabled: true, size: 40 } });

  fireEvent.click(button('Reset to defaults')!);
  fireEvent.input(field('Minimum results'), { target: { value: '5' } });

  expect(button('Undo')).toBeNull();
});

test('closing the popup while undo is offered keeps the reset', async () => {
  const set = await renderPopup({ ...DEFAULT_SETTINGS, shortlist: { enabled: true, size: 40 } });
  vi.useFakeTimers();

  flipSort();
  fireEvent.click(button('Reset to defaults')!);
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledOnce();

  window.dispatchEvent(new Event('pagehide'));
  cleanup();
  await vi.advanceTimersByTimeAsync(UNDO_MS);

  expect(set).toHaveBeenCalledTimes(2);
  expect(set).toHaveBeenLastCalledWith(written({ size: 10, sortBy: 'score' }));
  expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
});

test('an outside watchSettings change updates the controls', async () => {
  await renderPopup();

  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, sortBy: 'amazon', minResults: 7 }));

  expect(sortMenu().value).toBe('amazon');
  expect(field('Minimum results').value).toBe('7');
});

test('a newer sync to the same field supersedes a pending typed value', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  fireEvent.input(field('Minimum results'), { target: { value: '5' } });
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, minResults: 7 }));

  expect(field('Minimum results').value).toBe('7');
  await vi.advanceTimersByTimeAsync(TYPING_DEBOUNCE_MS);
  expect(set).toHaveBeenCalledOnce();
});

const filtersOff = {
  ...DEFAULT_SETTINGS,
  fiveStar: { ...DEFAULT_SETTINGS.fiveStar, enabled: false },
  oneStar: { ...DEFAULT_SETTINGS.oneStar, enabled: false },
  ratingBars: false,
};

function closePopup() {
  window.dispatchEvent(new Event('pagehide'));
  cleanup();
}

test('typing a percentage preserves a synced opt-out of both filters and the bars', async () => {
  await renderPopup();
  vi.useFakeTimers();
  fireEvent.input(field('Minimum 5★ percentage'), { target: { value: '85' } });
  await fakeBrowser.storage.sync.set(saved(filtersOff));
  await vi.advanceTimersByTimeAsync(TYPING_DEBOUNCE_MS);

  expect(await loadSettings()).toEqual({ ...filtersOff, fiveStar: { enabled: false, minPct: 85 } });
  expect(toggle('Show rating bars').checked).toBe(false);
  expect(field('Minimum 5★ percentage').disabled).toBe(true);
});

test('a queued Reset and its Undo both preserve a newer opt-out', async () => {
  await renderPopup({ ...DEFAULT_SETTINGS, minResults: 9 });
  vi.useFakeTimers();
  flipSort();
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(button('Reset to defaults')!);
  await fakeBrowser.storage.sync.set({ fiveStar: false, oneStar: false, ratingBars: false });
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual(filtersOff);

  fireEvent.click(button('Undo')!);
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual({ ...filtersOff, minResults: 9, sortBy: 'amazon' });
});

test('closing before a queued Reset saves keeps a synced opt-out', async () => {
  await renderPopup();
  vi.useFakeTimers();
  flipSort();
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(button('Reset to defaults')!);
  await fakeBrowser.storage.sync.set({ ratingBars: false });
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, ratingBars: false });
});

test('closing after reversing a pending switch keeps the reversal and number', async () => {
  const save = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync);
  const set = await renderPopup(filtersOff);
  vi.useFakeTimers();
  const first = deferred<void>();
  set.mockImplementationOnce(async (items) => {
    await first.promise;
    await save(items);
  });
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledOnce();
  fireEvent.click(toggle('Show rating bars'));
  fireEvent.input(field('Minimum results'), { target: { value: '5' } });
  closePopup();
  first.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual({ ...filtersOff, minResults: 5 });
});

test.each([true, false])('a write that fails after close retries the opt-out (pending number %s)', async (number) => {
  const set = await renderPopup({ ...filtersOff, ratingBars: true });
  vi.useFakeTimers();
  const first = deferred<void>();
  set.mockImplementationOnce(() => first.promise);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  if (number) fireEvent.input(field('Minimum results'), { target: { value: '5' } });
  closePopup();
  first.reject(new Error('storage unavailable'));
  await vi.advanceTimersByTimeAsync(2 * WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual({ ...filtersOff, minResults: number ? 5 : 3 });
});

test('an unrelated sync during retry keeps a failed filter opt-out', async () => {
  const initial = { ...filtersOff, fiveStar: DEFAULT_SETTINGS.fiveStar };
  const set = await renderPopup(initial);
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('storage unavailable'));
  fireEvent.click(toggle('5★ ratings at least'));
  await vi.advanceTimersByTimeAsync(0);
  await fakeBrowser.storage.sync.set(saved({ ...initial, minResults: 7 }));
  await vi.advanceTimersByTimeAsync(2 * WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual({ ...filtersOff, minResults: 7 });
});

test('returning a failed edit to its saved value skips the retry', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('storage unavailable'));
  fireEvent.change(field('Minimum results'), { target: { value: '5' } });
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.change(field('Minimum results'), { target: { value: '3' } });
  await fakeBrowser.storage.sync.set(saved(filtersOff));
  closePopup();
  await vi.advanceTimersByTimeAsync(2 * WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(set).toHaveBeenCalledTimes(2);
});

test('sync after Reset reaches storage wins while its promise is pending', async () => {
  const save = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync);
  const set = await renderPopup(filtersOff);
  vi.useFakeTimers();
  const first = deferred<void>();
  set.mockImplementationOnce(async (items) => {
    await save(items);
    await first.promise;
  });
  fireEvent.click(button('Reset to defaults')!);
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
  await save({ fiveStar: false, oneStar: false, ratingBars: false });
  fireEvent.input(field('Minimum results'), { target: { value: '5' } });
  closePopup();
  first.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual({ ...filtersOff, minResults: 5 });
});

test('a fresh choice of a previously submitted number after sync survives close', async () => {
  const save = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync);
  const set = await renderPopup();
  vi.useFakeTimers();
  const first = deferred<void>();
  set.mockImplementationOnce(async (items) => {
    await save(items);
    await first.promise;
  });
  fireEvent.change(field('Minimum results'), { target: { value: '5' } });
  await vi.advanceTimersByTimeAsync(0);
  await save({ minResults: 7 });
  expect(field('Minimum results').value).toBe('7');
  for (const direction of ['up', 'down', 'down', 'down'] as const) {
    fireEvent.pointerDown(stepper('Minimum results', direction), { button: 0 });
    fireEvent.pointerUp(stepper('Minimum results', direction));
  }
  expect(field('Minimum results').value).toBe('5');
  closePopup();
  first.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, minResults: 5 });
});

test('clearing a draft after a sync restores the synced number', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  const input = field('Minimum results');
  input.focus();
  fireEvent.input(input, { target: { value: '5' } });
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, minResults: 7 }));
  fireEvent.input(input, { target: { value: '' } });
  fireEvent.change(input, { target: { value: '' } });
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(input.value).toBe('7');
  expect(set).toHaveBeenCalledOnce();
});

test('a sync that lands between the read and the write survives the whole-object save', async () => {
  const save = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync);
  const set = await renderPopup();
  vi.useFakeTimers();
  const first = deferred<void>();
  set.mockImplementationOnce(async (items) => {
    await first.promise;
    await save(items);
  });
  fireEvent.change(field('Minimum results'), { target: { value: '5' } });
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledOnce();
  await save(saved(filtersOff));
  first.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual({ ...filtersOff, minResults: 5 });
  expect(toggle('5★ ratings at least').checked).toBe(false);
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ minResults: 5 }));
});

test('a sync to a failed field cancels its retry even if it changes back', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('quota'));
  fireEvent.change(field('Minimum results'), { target: { value: '5' } });
  await vi.advanceTimersByTimeAsync(0);
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, minResults: 8 }));
  await fakeBrowser.storage.sync.set(saved(DEFAULT_SETTINGS));
  await vi.advanceTimersByTimeAsync(2 * WRITE_INTERVAL_MS);
  expect(set).toHaveBeenCalledTimes(3);
  expect(field('Minimum results').value).toBe('3');
  expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
});

test.each([true, false])('a synced opt-out that matches a failed write wins over a reversal (close %s)', async (close) => {
  const set = await renderPopup({ ...filtersOff, ratingBars: true });
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('quota'));
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(toggle('Show rating bars'));
  await fakeBrowser.storage.sync.set({ ratingBars: false });
  expect(toggle('Show rating bars').checked).toBe(false);
  if (close) closePopup();
  await vi.advanceTimersByTimeAsync(2 * WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(set).toHaveBeenCalledTimes(2);
});

async function holdSave(initial: Settings) {
  const save = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync);
  const set = await renderPopup(initial);
  const gate = deferred<void>();
  vi.useFakeTimers();
  set.mockImplementationOnce(async (items) => {
    await gate.promise;
    await save(items);
  });
  return { set, save, release: gate.resolve };
}

test('a matching remote number cannot make a stale save turn either filter back on', async () => {
  const { set, save, release } = await holdSave({ ...DEFAULT_SETTINGS, ratingBars: false });
  const observed: Settings[] = [];
  const stop = watchSettings((next) => observed.push(next), readSettings());
  fireEvent.change(field('Minimum results'), { target: { value: '5' } });
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ minResults: 5 }));
  await save({ minResults: 5 });
  await save({ fiveStar: false, oneStar: false });
  observed.length = 0;
  release();
  await vi.advanceTimersByTimeAsync(0);
  stop();
  expect(observed.length).toBeGreaterThan(0);
  expect(observed.some(usesBreakdowns)).toBe(false);
  expect(await loadSettings()).toEqual({ ...filtersOff, minResults: 5 });
});

test('a matching remote update after a different one cannot trigger a spurious repair', async () => {
  const { save, release } = await holdSave(filtersOff);
  fireEvent.change(field('Minimum results'), { target: { value: '5' } });
  await vi.advanceTimersByTimeAsync(0);
  await save({ fiveStar: true, minResults: 7 });
  await save({ fiveStar: false, minResults: 5 });
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual({ ...filtersOff, minResults: 5 });
});

test('a newer bars opt-out survives an older enable that lands last', async () => {
  const { save, release } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  await save({ ratingBars: true });
  await save({ ratingBars: false });
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle('Show rating bars').checked).toBe(false);
  expect(await loadSettings()).toEqual(filtersOff);
});

test.each(['input', 'change'] as const)('an old write and repair leave a new %s after sync alone', async (event) => {
  const { save, release } = await holdSave(DEFAULT_SETTINGS);
  const input = field('Minimum results');
  fireEvent.change(input, { target: { value: '5' } });
  await vi.advanceTimersByTimeAsync(0);
  await save({ minResults: 7 });
  fireEvent[event](input, { target: { value: '6' } });
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(input.value).toBe('6');
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, minResults: 6 });
});

test('another edit waits for a delayed change event even when set has already resolved', async () => {
  const save = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync);
  const set = await renderPopup();
  vi.useFakeTimers();
  const echo = deferred<void>();
  set.mockImplementationOnce(async (items) => {
    void echo.promise.then(() => save(items));
  });
  flipSort();
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledOnce();
  echo.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, sortBy: 'amazon', ratingBars: false });
});

test.each([true, false])('a fresh background resumes a failed save unless superseded (sync %s)', async (sync) => {
  const set = await renderPopup();
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('quota'));
  fireEvent.change(field('Minimum results'), { target: { value: '8' } });
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledOnce();
  expect(Object.keys(await fakeBrowser.storage.local.get(null)).filter((key) => key.startsWith('settings-edit:'))).toHaveLength(1);

  vi.clearAllTimers();
  fakeBrowser.alarms.onAlarm.removeAllListeners();
  fakeBrowser.storage.local.onChanged.removeAllListeners();
  fakeBrowser.storage.sync.onChanged.removeAllListeners();
  if (sync) await fakeBrowser.storage.sync.set({ minResults: 7 });
  listenForSettingsEdits();
  await vi.advanceTimersByTimeAsync(0);
  expect((await loadSettings()).minResults).toBe(sync ? 7 : 8);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('a popup can close with messaging unavailable before a background has started', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  fakeBrowser.storage.local.onChanged.removeAllListeners();
  vi.spyOn(fakeBrowser.runtime, 'sendMessage').mockRejectedValue(new Error('no receiver'));
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  expect(set).not.toHaveBeenCalled();
  listenForSettingsEdits();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, ratingBars: false });
});

test.each([true, false])('restoring the page resumes an interrupted initial load (rejection %s)', async (reject) => {
  await fakeBrowser.storage.sync.set({ minResults: 7 });
  const retry = deferred<Record<string, unknown>>();
  vi.spyOn(fakeBrowser.storage.sync, 'get')
    .mockRejectedValueOnce(new Error('storage unavailable'))
    .mockImplementationOnce(() => retry.promise);
  vi.useFakeTimers();
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  window.dispatchEvent(new Event('pagehide'));
  if (reject) retry.reject(new Error('storage unavailable'));
  else retry.resolve({ minResults: 7 });
  await vi.advanceTimersByTimeAsync(0);
  window.dispatchEvent(new Event('pageshow'));
  await vi.advanceTimersByTimeAsync(0);
  expect(field('Minimum results').value).toBe('7');
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  expect((await loadSettings()).ratingBars).toBe(false);
});

test('the controls wait for the stored settings', async () => {
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, shortlist: { enabled: true, size: 40 } }));
  const stored = await fakeBrowser.storage.sync.get('settings');
  const load = deferred<typeof stored>();
  vi.spyOn(fakeBrowser.storage.sync, 'get').mockImplementationOnce(() => load.promise);

  render(() => <App />);
  await settle();
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.queryByRole('spinbutton')).toBeNull();

  load.resolve(stored);
  expect((await screen.findByRole<HTMLInputElement>('spinbutton', { name: 'Shortlist size' })).value).toBe('40');
});

test('a failed load still renders the defaults', async () => {
  vi.spyOn(fakeBrowser.storage.sync, 'get').mockRejectedValueOnce(new Error('storage unavailable'));

  render(() => <App />);

  expect(await screen.findByRole('switch', { name: 'Filter Amazon searches' })).toBeTruthy();
  expect(field('Shortlist size').value).toBe('10');
});

test('a failed load retries the read with backoff, and edits made before it succeeds are dropped', async () => {
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, shortlist: { enabled: true, size: 40 } }));
  const get = vi
    .spyOn(fakeBrowser.storage.sync, 'get')
    .mockRejectedValueOnce(new Error('storage unavailable'))
    .mockRejectedValueOnce(new Error('storage unavailable'));
  const set = vi.spyOn(fakeBrowser.storage.sync, 'set');
  vi.useFakeTimers();
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  expect(get).toHaveBeenCalledTimes(2);
  expect(field('Shortlist size').value).toBe('10');

  flipSort();
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS * 2);
  expect(get).toHaveBeenCalledTimes(3);
  expect(field('Shortlist size').value).toBe('40');
  expect(sortMenu().value).toBe('score');
  expect(set).not.toHaveBeenCalled();

  flipSort();
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ sortBy: 'amazon' }));
});

test('the undo offer ends when the first read succeeds, so undo never saves unread placeholders', async () => {
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, shortlist: { enabled: true, size: 40 } }));
  vi.spyOn(fakeBrowser.storage.sync, 'get')
    .mockRejectedValueOnce(new Error('storage unavailable'))
    .mockRejectedValueOnce(new Error('storage unavailable'));
  const set = vi.spyOn(fakeBrowser.storage.sync, 'set');
  vi.useFakeTimers();
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  expect(field('Shortlist size').value).toBe('10');

  fireEvent.click(button('Reset to defaults')!);
  expect(button('Undo')).toBeTruthy();
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS * 2);
  expect(field('Shortlist size').value).toBe('40');
  expect(button('Undo')).toBeNull();
  expect(resetStatus()).toBe('');

  await vi.advanceTimersByTimeAsync(UNDO_MS);
  expect(set).not.toHaveBeenCalled();
  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, shortlist: { enabled: true, size: 40 } });
});

test('the access banner shows when host access is missing and requests it on click', async () => {
  contains.mockResolvedValue(false);
  await renderPopup();

  const grant = await screen.findByRole('button', { name: 'Grant access to Amazon' });
  expect(contains).toHaveBeenCalledWith({ origins: hostPermissions() });

  fireEvent.click(grant);

  expect(request).toHaveBeenCalledExactlyOnceWith({ origins: hostPermissions() });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Grant access to Amazon' })).toBeNull());
});

test('the access banner stays when the request is denied', async () => {
  contains.mockResolvedValue(false);
  request.mockResolvedValue(false);
  await renderPopup();

  fireEvent.click(await screen.findByRole('button', { name: 'Grant access to Amazon' }));
  await settle();

  expect(request).toHaveBeenCalledOnce();
  expect(banner()).toBeTruthy();
});

test('a failed access request is caught and keeps the banner', async () => {
  contains.mockResolvedValue(false);
  request.mockRejectedValue(new Error('The popup closed'));
  await renderPopup();

  fireEvent.click(await screen.findByRole('button', { name: 'Grant access to Amazon' }));
  await settle();

  expect(request).toHaveBeenCalledOnce();
  expect(banner()).toBeTruthy();
});

test('a failed access check is caught and shows no banner', async () => {
  contains.mockRejectedValue(new Error('permissions unavailable'));
  await renderPopup();
  await settle();

  expect(contains).toHaveBeenCalled();
  expect(banner()).toBeNull();
});

test('a page without the permissions API shows no banner', async () => {
  const permissions = fakeBrowser.permissions;
  Reflect.set(fakeBrowser, 'permissions', undefined);
  try {
    await renderPopup();
    await settle();

    expect(banner()).toBeNull();
  } finally {
    Reflect.set(fakeBrowser, 'permissions', permissions);
  }
});

test('the access banner stays hidden while access is being checked', async () => {
  contains.mockReturnValue(deferred<boolean>().promise);
  await renderPopup();

  expect(contains).toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Grant access to Amazon' })).toBeNull();
});

test.each([
  ['Minimums', 'Shortlister hides results below either minimum'],
  ['Shortlist', 'Later pages keep those cutoffs'],
  ['Minimum results', 'If fewer results than this pass'],
  ['Sort each page by', 'without changing this setting'],
])('the %s info button toggles the explanation it controls', async (name, text) => {
  await renderPopup();

  expect(info(name).getAttribute('aria-controls')).toMatch(/-help$/);
  expect(explanation(name).textContent).toContain(text);
  expect(expanded(name)).toBe('false');
  expect(explanation(name).hidden).toBe(true);

  fireEvent.click(info(name));
  expect(expanded(name)).toBe('true');
  expect(explanation(name).hidden).toBe(false);

  fireEvent.click(info(name));
  expect(expanded(name)).toBe('false');
  expect(explanation(name).hidden).toBe(true);
});

test('the Shortlist explanation says how the size sets the cutoffs and what turning it off does', async () => {
  await renderPopup();

  expect(explanation('Shortlist').textContent).toBe(
    "On a search's first page, Shortlister raises the cutoffs above your minimums until about this many of the best results pass, weighing stars and ratings together. Later pages keep those cutoffs. Turn it off to see everything that meets your minimums.",
  );
  expect(explanation('Minimums').textContent).toContain("Shortlist can set higher cutoffs from a search's best results.");
});

test('opening an explanation closes the one that was open', async () => {
  await renderPopup();

  fireEvent.click(info('Minimums'));
  fireEvent.click(info('Shortlist'));
  expect(expanded('Minimums')).toBe('false');
  expect(expanded('Shortlist')).toBe('true');
  expect([...openExplanations()]).toEqual([explanation('Shortlist')]);

  fireEvent.click(info('Sort each page by'));
  expect(expanded('Shortlist')).toBe('false');
  expect(expanded('Sort each page by')).toBe('true');
  expect([...openExplanations()]).toEqual([explanation('Sort each page by')]);
});

test('explanations start closed each time the popup opens', async () => {
  await renderPopup();
  fireEvent.click(info('Minimum results'));
  cleanup();

  await renderPopup();

  expect(expanded('Minimum results')).toBe('false');
  expect(openExplanations()).toHaveLength(0);
});

test('an info button sits between its label and control and leaves the control alone', async () => {
  const set = await renderPopup();
  const label = screen.getByText('Sort each page by');
  const button = info('Sort each page by');

  expect(label.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(button.compareDocumentPosition(sortMenu()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  fireEvent.click(button);
  expect(sortMenu().value).toBe('score');
  expect(set).not.toHaveBeenCalled();

});

test('closing during an unconfirmed handoff repeats the same batch if the first local write fails', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  const first = deferred<void>();
  const local = vi.spyOn(fakeBrowser.storage.local, 'set').mockImplementationOnce(() => first.promise);
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  first.reject(new Error('storage unavailable'));
  await vi.advanceTimersByTimeAsync(0);
  expect(local.mock.calls[0]).toEqual(local.mock.calls[1]);
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ ratingBars: false }));
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

async function restartWriter() {
  vi.clearAllTimers();
  fakeBrowser.alarms.onAlarm.removeAllListeners();
  fakeBrowser.storage.local.onChanged.removeAllListeners();
  fakeBrowser.storage.sync.onChanged.removeAllListeners();
  listenForSettingsEdits();
  await vi.advanceTimersByTimeAsync(0);
}

test('restart after a failed reversal replays only the remaining turn-off', async () => {
  const { set, release } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  set.mockRejectedValueOnce(new Error('quota'));
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledTimes(2);
  await restartWriter();
  expect(await loadSettings()).toEqual(filtersOff);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('a failed correction keeps a stale bars enable out of searches through restart', async () => {
  const { set, save, release } = await holdSave(filtersOff);
  const seen: Settings[] = [];
  const stop = watchSettings((next) => seen.push(next), readSettings());
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  await save({ ratingBars: true });
  await save({ ratingBars: false });
  seen.length = 0;
  set.mockRejectedValueOnce(new Error('quota'));
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledTimes(2);
  expect(seen.some(usesBreakdowns)).toBe(false);
  expect(await loadSettings()).toEqual(filtersOff);
  stop();
  closePopup();
  await restartWriter();
  expect((await fakeBrowser.storage.sync.get('ratingBars')).ratingBars).toBe(false);
});

test('an opt-out superseding one failed field survives restart while the other field retries', async () => {
  const set = await renderPopup(filtersOff);
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('quota'));
  fireEvent.input(field('Minimum results'), { target: { value: '5' } });
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  await fakeBrowser.storage.sync.set({ ratingBars: true });
  await fakeBrowser.storage.sync.set({ ratingBars: false });
  closePopup();
  await restartWriter();
  expect(await loadSettings()).toEqual({ ...filtersOff, minResults: 5 });
});

test('rejection of a local reversal during sync backoff keeps the last choice', async () => {
  const set = await renderPopup(filtersOff);
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('quota'));
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValueOnce(new Error('local unavailable'));
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(4 * WRITE_INTERVAL_MS);
  expect(toggle('Show rating bars').checked).toBe(false);
  expect(await loadSettings()).toEqual(filtersOff);
});

test('the first journal attempt for a closing edit can fail', async () => {
  await renderPopup();
  vi.useFakeTimers();
  flipSort();
  await vi.advanceTimersByTimeAsync(0);
  vi.spyOn(fakeBrowser.storage.local, 'set').mockRejectedValueOnce(new Error('local unavailable'));
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, sortBy: 'amazon', ratingBars: false });
});

test('a delayed journal acknowledgement cannot recreate an already retired enable', async () => {
  await renderPopup(filtersOff);
  vi.useFakeTimers();
  const save = fakeBrowser.storage.local.set.bind(fakeBrowser.storage.local);
  const ack = deferred<void>();
  vi.spyOn(fakeBrowser.storage.local, 'set').mockImplementationOnce(async (items) => {
    await save(items);
    await ack.promise;
  });
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
  await fakeBrowser.storage.sync.set({ ratingBars: false });
  closePopup();
  ack.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(filtersOff);
});

test('a masked legacy change cannot cancel a failed filter opt-out', async () => {
  await fakeBrowser.storage.sync.set({ ...saved(filtersOff), fiveStar: true });
  const set = await renderPopup();
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('quota'));
  fireEvent.click(toggle('5★ ratings at least'));
  await vi.advanceTimersByTimeAsync(0);
  await fakeBrowser.storage.sync.set({ settings: { ...filtersOff, fiveStar: DEFAULT_SETTINGS.fiveStar } });
  await vi.advanceTimersByTimeAsync(2 * WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual(filtersOff);
});

test('removing the separate switch restores a legacy opt-out during a pending enable', async () => {
  const { save, release } = await holdSave(filtersOff);
  fireEvent.click(toggle('5★ ratings at least'));
  await vi.advanceTimersByTimeAsync(0);
  await save({ fiveStar: true });
  await fakeBrowser.storage.sync.remove('fiveStar');
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(filtersOff);
});

test('both menus show the last saved number and restore it on clear', async () => {
  const { release } = await holdSave(DEFAULT_SETTINGS);
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  const [a, b] = document.querySelectorAll<HTMLInputElement>('input#minResults');
  fireEvent.change(a!, { target: { value: '5' } });
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.change(b!, { target: { value: '6' } });
  await vi.advanceTimersByTimeAsync(0);
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect([a!.value, b!.value]).toEqual(['6', '6']);
  fireEvent.input(b!, { target: { value: '' } });
  fireEvent.change(b!, { target: { value: '' } });
  expect(b!.value).toBe('6');
  expect((await loadSettings()).minResults).toBe(6);
});

test('recovery orders same-time batches by submission sequence', async () => {
  vi.useFakeTimers();
  fakeBrowser.storage.local.onChanged.removeAllListeners();
  await fakeBrowser.storage.local.set({
    'settings-edit:b': { owner: 'a', time: 1, sequence: 2, changes: { minResults: { from: 5, to: 6 } } },
    'settings-edit:a': { owner: 'a', time: 1, sequence: 1, changes: { minResults: { from: 3, to: 5 } } },
  });
  await restartWriter();
  expect((await loadSettings()).minResults).toBe(6);
});

test('an unrelated sync cannot discard an unflushed reversal of a local enable', async () => {
  const { save, release } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(toggle('Show rating bars'));
  const read = deferred<Record<string, unknown>>();
  vi.spyOn(fakeBrowser.storage.local, 'get').mockImplementationOnce(() => read.promise);
  release();
  await vi.advanceTimersByTimeAsync(0);
  await save({ minResults: 6, 'settingsWrite:minResults': { id: 'remote', owner: 'other' } });
  read.resolve({});
  expect(toggle('Show rating bars').checked).toBe(false);
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual({ ...filtersOff, minResults: 6 });
});

test('a failed number correction stays visible with all switches off and through an unrelated stamp', async () => {
  const { set, save, release } = await holdSave(filtersOff);
  fireEvent.change(field('Minimum results'), { target: { value: '5' } });
  await vi.advanceTimersByTimeAsync(0);
  await save({ minResults: 7 });
  set.mockRejectedValueOnce(new Error('quota'));
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(field('Minimum results').value).toBe('7');
  await save({ sortBy: 'amazon', 'settingsWrite:sortBy': { id: 'remote', owner: 'other' } });
  expect(field('Minimum results').value).toBe('7');
  expect(await loadSettings()).toEqual({ ...filtersOff, minResults: 7, sortBy: 'amazon' });
});

test('a delayed handoff cannot resurrect an enable after a synced on then off', async () => {
  await renderPopup(filtersOff);
  vi.useFakeTimers();
  const local = fakeBrowser.storage.local.set.bind(fakeBrowser.storage.local);
  const gate = deferred<void>();
  vi.spyOn(fakeBrowser.storage.local, 'set').mockImplementationOnce(async (items) => {
    await gate.promise;
    await local(items);
  });
  fireEvent.click(toggle('Show rating bars'));
  await fakeBrowser.storage.sync.set({ ratingBars: true });
  await fakeBrowser.storage.sync.set({ ratingBars: false });
  gate.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('an earlier echo during an unresolved reversal cannot prevent the retry', async () => {
  const { release } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  const handoff = deferred<void>();
  vi.spyOn(fakeBrowser.storage.local, 'set').mockImplementationOnce(() => handoff.promise);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle('Show rating bars').checked).toBe(false);
  handoff.reject(new Error('storage unavailable'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual(filtersOff);
});

test('a restart before confirmation uses the accepted write stamp to replay the reversal', async () => {
  const { set, release } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledOnce();
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  fakeBrowser.storage.sync.onChanged.removeAllListeners();
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect((await fakeBrowser.storage.sync.get('ratingBars')).ratingBars).toBe(true);
  await restartWriter();
  expect(await loadSettings()).toEqual(filtersOff);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('a failed startup read retries independently of a sync notification', async () => {
  vi.useFakeTimers();
  fakeBrowser.storage.local.onChanged.removeAllListeners();
  fakeBrowser.storage.sync.onChanged.removeAllListeners();
  await fakeBrowser.storage.local.set({
    'settings-edit:pending': { owner: 'a', time: 1, sequence: 1, changes: { ratingBars: { from: true, to: false } } },
  });
  vi.spyOn(fakeBrowser.storage.sync, 'get').mockRejectedValueOnce(new Error('storage unavailable'));
  listenForSettingsEdits();
  await vi.advanceTimersByTimeAsync(0);
  await fakeBrowser.storage.sync.set({ minResults: 6, 'settingsWrite:minResults': { id: 'other' } });
  await vi.advanceTimersByTimeAsync(2 * WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, minResults: 6, ratingBars: false });
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('a search sees the final disable even if the second save already matches storage', async () => {
  const { save, release } = await holdSave({ ...filtersOff, ratingBars: true });
  const seen: Settings[] = [];
  const stop = watchSettings((next) => seen.push(next), readSettings());
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  await save({ ratingBars: false });
  await save({ ratingBars: true });
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(seen.at(-1)).toEqual(filtersOff);
  stop();
});

test('a search opened between an opt-out and the stale write starts with its correction', async () => {
  const { save, release, set } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  await save({ ratingBars: true });
  await save({ ratingBars: false });
  const seen: Settings[] = [];
  const stop = watchSettings((next) => seen.push(next), readSettings());
  await vi.advanceTimersByTimeAsync(0);
  // Deliver the stale write to the new page ahead of any further checkpoint notifications.
  fakeBrowser.storage.local.onChanged.removeAllListeners();
  set.mockRejectedValueOnce(new Error('quota'));
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(seen.at(-1)).toEqual(filtersOff);
  expect(seen.some(usesBreakdowns)).toBe(false);
  stop();
});

test.each(['reversal', 'sync'])('an unrelated save before restart preserves a bars %s', async (source) => {
  const { save, release } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  if (source === 'sync') {
    await save({ ratingBars: true });
    await save({ ratingBars: false });
  } else {
    fireEvent.click(toggle('Show rating bars'));
  }
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  fakeBrowser.storage.sync.onChanged.removeAllListeners();
  release();
  await vi.advanceTimersByTimeAsync(0);
  await save({ minResults: 7, 'settingsWrite:minResults': { id: 'other' } });
  await restartWriter();
  expect(await loadSettings()).toEqual({ ...filtersOff, minResults: 7 });
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('startup uses the separate switch when replaying a masked legacy change', async () => {
  await fakeBrowser.storage.sync.set({ ...saved(filtersOff), fiveStar: true });
  const set = await renderPopup();
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('quota'));
  fireEvent.click(toggle('5★ ratings at least'));
  await vi.advanceTimersByTimeAsync(0);
  vi.clearAllTimers();
  fakeBrowser.alarms.onAlarm.removeAllListeners();
  fakeBrowser.storage.local.onChanged.removeAllListeners();
  fakeBrowser.storage.sync.onChanged.removeAllListeners();
  const initial = await fakeBrowser.storage.sync.get(null);
  const read = deferred<Record<string, unknown>>();
  vi.spyOn(fakeBrowser.storage.sync, 'get').mockImplementationOnce(() => read.promise);
  listenForSettingsEdits();
  await fakeBrowser.storage.sync.set({ settings: { ...filtersOff, fiveStar: DEFAULT_SETTINGS.fiveStar } });
  read.resolve(initial);
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(filtersOff);
});

test('overlapping number edits during retry cannot replace a pending bars correction', async () => {
  const { save, release, set } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  await save({ ratingBars: true });
  await save({ ratingBars: false });
  set.mockRejectedValueOnce(new Error('quota'));
  release();
  await vi.advanceTimersByTimeAsync(0);
  const retry = deferred<void>();
  set.mockImplementationOnce(() => retry.promise);
  fireEvent.change(field('Minimum results'), { target: { value: '5' } });
  await vi.advanceTimersByTimeAsync(2 * WRITE_INTERVAL_MS);
  expect(set).toHaveBeenLastCalledWith(written({ minResults: 5, ratingBars: false }));
  await save({ minResults: 7 });
  retry.reject(new Error('quota'));
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual({ ...filtersOff, minResults: 7 });
  await vi.advanceTimersByTimeAsync(MAX_RETRY_MS);
  expect((await fakeBrowser.storage.sync.get('ratingBars')).ratingBars).toBe(false);
});

test('a newer stamped opt-out cancels a correction even if the raw switch was already off', async () => {
  const { set, save, release } = await holdSave({ ...filtersOff, ratingBars: true });
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  await save({ ratingBars: false });
  await save({ ratingBars: true });
  set.mockRejectedValueOnce(new Error('quota'));
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect((await loadSettings()).ratingBars).toBe(true);
  await save({ ratingBars: false, 'settingsWrite:ratingBars': { id: 'other', owner: 'remote', sequence: 1 } });
  await vi.advanceTimersByTimeAsync(MAX_RETRY_MS);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(toggle('Show rating bars').checked).toBe(false);
  expect(set).toHaveBeenCalledTimes(2);
});

test.each(['during', 'after'])('an interrupted enable landing %s startup preserves the synced opt-out', async (when) => {
  const { save, release } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  closePopup();
  fakeBrowser.storage.local.onChanged.removeAllListeners();
  fakeBrowser.storage.sync.onChanged.removeAllListeners();
  const initial = await fakeBrowser.storage.sync.get(null);
  const read = deferred<Record<string, unknown>>();
  vi.spyOn(fakeBrowser.storage.sync, 'get').mockImplementationOnce(() => read.promise);
  listenForSettingsEdits();
  await save({ ratingBars: true });
  await save({ ratingBars: false });
  if (when === 'during') release();
  read.resolve(initial);
  await vi.advanceTimersByTimeAsync(0);
  if (when === 'after') release();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('an already saved disable stays visible during an unrelated number retry', async () => {
  const { set, save, release } = await holdSave({ ...filtersOff, ratingBars: true });
  const seen: Settings[] = [];
  const stop = watchSettings((next) => seen.push(next), readSettings());
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  await save({ ratingBars: false });
  await save({ ratingBars: true });
  fireEvent.click(toggle('Show rating bars'));
  fireEvent.change(field('Minimum results'), { target: { value: '5' } });
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  set.mockRejectedValueOnce(new Error('quota'));
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenLastCalledWith(written({ minResults: 5 }));
  expect(seen.at(-1)).toEqual(filtersOff);
  expect(await loadSettings()).toEqual(filtersOff);
  await vi.advanceTimersByTimeAsync(MAX_RETRY_MS);
  expect(await loadSettings()).toEqual({ ...filtersOff, minResults: 5 });
  stop();
});

const barsStamp = { 'settingsWrite:ratingBars': { id: 'new', owner: 'other', sequence: 1 } };

test('a stamped opt-out supersedes a queued Reset even if the stored switch was already off', async () => {
  await renderPopup({ ...DEFAULT_SETTINGS, ratingBars: false });
  vi.useFakeTimers();
  flipSort();
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(button('Reset to defaults')!);
  await fakeBrowser.storage.sync.set({ ratingBars: false, ...barsStamp });
  expect(toggle('Show rating bars').checked).toBe(false);
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, ratingBars: false });
});

test('a stamped enable replaces the failed disable in the menu and cancels retry', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('quota'));
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  await fakeBrowser.storage.sync.set({ ratingBars: true, ...barsStamp });
  expect(toggle('Show rating bars').checked).toBe(true);
  await vi.advanceTimersByTimeAsync(MAX_RETRY_MS);
  expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
});

test('a failed enable cannot replace a stamped opt-out received while the worker was stopped', async () => {
  const set = await renderPopup(filtersOff);
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('quota'));
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  fakeBrowser.storage.sync.onChanged.removeAllListeners();
  await fakeBrowser.storage.sync.set({ ratingBars: false, ...barsStamp });
  await restartWriter();
  expect(await loadSettings()).toEqual(filtersOff);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('a delayed notification for a write already seen at startup leaves the reversal pending', async () => {
  const { release } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  fakeBrowser.storage.sync.onChanged.removeAllListeners();
  fakeBrowser.storage.local.onChanged.removeAllListeners();
  release();
  await vi.advanceTimersByTimeAsync(0);
  const initial = await fakeBrowser.storage.sync.get(null);
  const read = deferred<Record<string, unknown>>();
  vi.spyOn(fakeBrowser.storage.sync, 'get').mockImplementationOnce(async () => initial).mockImplementationOnce(() => read.promise);
  listenForSettingsEdits();
  await vi.advanceTimersByTimeAsync(0);
  await fakeBrowser.storage.sync.onChanged.trigger({
    ratingBars: { oldValue: false, newValue: true },
    'settingsWrite:ratingBars': { newValue: initial['settingsWrite:ratingBars'] },
  });
  read.resolve(initial);
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('a locally reversed enable can land after the restarted worker finishes replay', async () => {
  const { release } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  await restartWriter();
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('a synced opt-out after replay still wins when the interrupted enable lands', async () => {
  const { save, release } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  closePopup();
  await restartWriter();
  expect((await loadSettings()).ratingBars).toBe(true);
  await save({ ratingBars: false, ...barsStamp });
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('a fresh local opt-out after replay replaces the correction for an interrupted disable', async () => {
  const { release } = await holdSave({ ...filtersOff, ratingBars: true });
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  cleanup();
  await restartWriter();
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle('Show rating bars').checked).toBe(true);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(filtersOff);
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('startup preserves an edit based on the very stamp whose notification arrives late', async () => {
  fakeBrowser.storage.local.onChanged.removeAllListeners();
  fakeBrowser.storage.sync.onChanged.removeAllListeners();
  await fakeBrowser.storage.sync.set({ ...saved(filtersOff), ratingBars: true, ...barsStamp });
  await renderPopup();
  vi.useFakeTimers();
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  listenForSettingsEdits();
  await fakeBrowser.storage.sync.onChanged.trigger({
    ratingBars: { oldValue: false, newValue: true },
    'settingsWrite:ratingBars': { newValue: barsStamp['settingsWrite:ratingBars'] },
  });
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('a local opt-out saved after a successful replay supersedes the original enable', async () => {
  const { release } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  closePopup();
  cleanup();
  await restartWriter();
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle('Show rating bars').checked).toBe(true);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test.each([false, true])('a new opt-out after sync replaces an older failed enable on restart (stamped %s)', async (stamped) => {
  const set = await renderPopup(filtersOff);
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('quota'));
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  cleanup();
  vi.clearAllTimers();
  fakeBrowser.alarms.onAlarm.removeAllListeners();
  fakeBrowser.storage.local.onChanged.removeAllListeners();
  fakeBrowser.storage.sync.onChanged.removeAllListeners();
  await fakeBrowser.storage.sync.set({ ratingBars: true, ...(stamped ? barsStamp : {}) });
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle('Show rating bars').checked).toBe(true);
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  await restartWriter();
  expect(await loadSettings()).toEqual(filtersOff);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('a delayed enable from a different menu cannot overwrite a reversal', async () => {
  const { release } = await holdSave(filtersOff);
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  const [a, b] = document.querySelectorAll<HTMLInputElement>('input#ratingBars');
  fireEvent.click(a!);
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(b!);
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(b!);
  expect(b!.checked).toBe(false);
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(b!.checked).toBe(false);
  closePopup();
  await vi.advanceTimersByTimeAsync(MAX_RETRY_MS);
  expect(await loadSettings()).toEqual(filtersOff);
});

test('the last number in a second menu persists', async () => {
  const { release } = await holdSave(DEFAULT_SETTINGS);
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  const [a, b] = document.querySelectorAll<HTMLInputElement>('input#minResults');
  fireEvent.change(a!, { target: { value: '5' } });
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.change(b!, { target: { value: '6' } });
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.input(b!, { target: { value: '7' } });
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(b!.value).toBe('7');
  closePopup();
  await vi.advanceTimersByTimeAsync(MAX_RETRY_MS);
  expect((await loadSettings()).minResults).toBe(7);
});

test('a reopened popup keeps its opt-out when the first save lands', async () => {
  const { release } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  closePopup();
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle('Show rating bars').checked).toBe(false);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(toggle('Show rating bars'));
  expect(toggle('Show rating bars').checked).toBe(false);
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle('Show rating bars').checked).toBe(false);
  closePopup();
  await vi.advanceTimersByTimeAsync(MAX_RETRY_MS);
  expect(await loadSettings()).toEqual(filtersOff);
});

test('an interrupted write that never lands expires after a successful opt-out', async () => {
  const { set } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  closePopup();
  expect(set).toHaveBeenCalledOnce();
  await restartWriter();
  expect((await loadSettings()).ratingBars).toBe(true);
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  expect((await loadSettings()).ratingBars).toBe(false);
  const { 'settings-progress': progress } = await fakeBrowser.storage.local.get(null);
  expect(progress).toMatchObject({ batches: [], pending: {}, retireAt: expect.any(Number) });
  expect(progress).not.toHaveProperty('interrupted');
  await restartWriter();
  await vi.advanceTimersByTimeAsync(5 * 60_000 + 1);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test.each([
  ['ratingBars', 'Show rating bars'],
  ['enabled', 'Filter Amazon searches'],
] as const)('a failed repair on one browser preserves a %s opt-out on the other', async (key, label) => {
  const initial = key === 'enabled' ? { ...filtersOff, enabled: false, ratingBars: true } : filtersOff;
  await renderPopup(initial);
  vi.useFakeTimers();
  fireEvent.click(toggle(label));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  const enabled = await fakeBrowser.storage.sync.get(null);
  fireEvent.click(toggle(label));
  await vi.advanceTimersByTimeAsync(0);
  const disabled = await fakeBrowser.storage.sync.get(null);
  expect(disabled[key]).toBe(false);
  closePopup();

  // Start a separate profile with the original settings, then deliver the other profile's changes.
  vi.useRealTimers();
  vi.restoreAllMocks();
  fakeBrowser.reset();
  listenForSettingsEdits();
  const { set, save, release } = await holdSave(initial);
  fireEvent.click(toggle(label));
  await vi.advanceTimersByTimeAsync(0);
  await save(enabled);
  await save(disabled);
  set.mockRejectedValue(new Error('quota'));
  release();
  await vi.advanceTimersByTimeAsync(MAX_RETRY_MS);
  expect(set).toHaveBeenCalledWith(written({ [key]: false }));
  expect(await loadSettings()).toEqual(initial);
  const late = await fakeBrowser.storage.sync.get([key, 'settingsWrite:' + key]);
  expect(late[key]).toBe(true);
  closePopup();

  // Return only the changed sync keys. No guard or pending edit travels between profiles.
  vi.useRealTimers();
  vi.restoreAllMocks();
  fakeBrowser.reset();
  await fakeBrowser.storage.sync.set(disabled);
  listenForSettingsEdits();
  await renderPopup();
  await fakeBrowser.storage.sync.set(late);
  await settle();
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
  const current = await loadSettings();
  expect(current.enabled && usesBreakdowns(current)).toBe(false);
  expect(toggle(label).checked).toBe(false);
  fireEvent.click(toggle(label));
  await settle();
  expect((await loadSettings())[key]).toBe(true);
});

test('a failed save schedules a wake-up that clears after recovery', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('quota'));
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  expect(await fakeBrowser.alarms.get('retry-settings')).toBeDefined();
  await restartWriter();
  expect((await loadSettings()).ratingBars).toBe(false);
  expect(await fakeBrowser.alarms.get('retry-settings')).toBeUndefined();
});

test('the retry alarm also covers failed startup reads', async () => {
  vi.useFakeTimers();
  vi.spyOn(fakeBrowser.storage.local, 'get').mockRejectedValueOnce(new Error('unavailable'));
  await restartWriter();
  const alarm = await fakeBrowser.alarms.get('retry-settings');
  expect(alarm).toBeDefined();
  await fakeBrowser.alarms.onAlarm.trigger(alarm!);
  await vi.advanceTimersByTimeAsync(0);
  expect(await fakeBrowser.alarms.get('retry-settings')).toBeUndefined();
});

test.each([false, true])('a reversal during a trailing sort edit survives closing before the first save (%s)', async (closeFirst) => {
  const { release } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  closePopup();
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle('Show rating bars').checked).toBe(false);
  flipSort();
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(toggle('Show rating bars'));
  expect(toggle('Show rating bars').checked).toBe(false);
  if (closeFirst) closePopup();
  release();
  await vi.advanceTimersByTimeAsync(0);
  if (!closeFirst) {
    expect(toggle('Show rating bars').checked).toBe(false);
    closePopup();
  }
  await vi.advanceTimersByTimeAsync(MAX_RETRY_MS);
  expect(await loadSettings()).toEqual({ ...filtersOff, sortBy: 'amazon' });
});

test.each([false, true])('searches never see a reversed enable, including during retry (%s)', async (fail) => {
  const { release, set } = await holdSave(filtersOff);
  const seen: Settings[] = [];
  const stop = watchSettings((next) => seen.push(next), readSettings());
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  if (fail) set.mockRejectedValueOnce(new Error('quota'));
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledTimes(2);
  expect(await loadSettings()).toEqual(filtersOff);
  await vi.advanceTimersByTimeAsync(MAX_RETRY_MS);
  stop();
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.some(usesBreakdowns)).toBe(false);
  expect(await fakeBrowser.storage.sync.get('ratingBars')).toEqual({ ratingBars: false });
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test.each([false, true])('a reopened popup reverses an enable in backoff (close before retry %s)', async (closeFirst) => {
  const set = await renderPopup(filtersOff);
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('quota'));
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(1500);
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  flipSort();
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(toggle('Show rating bars'));
  fireEvent.click(toggle('Show rating bars'));
  if (!closeFirst) {
    await vi.advanceTimersByTimeAsync(600);
    expect(toggle('Show rating bars').checked).toBe(false);
  }
  closePopup();
  await vi.advanceTimersByTimeAsync(MAX_RETRY_MS);
  expect(await loadSettings()).toEqual({ ...filtersOff, sortBy: 'amazon' });
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('an earlier retry landing during the second popup’s handoff preserves its number', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('quota'));
  fireEvent.change(field('Minimum results'), { target: { value: '5' } });
  closePopup();
  await vi.advanceTimersByTimeAsync(1500);
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  const local = fakeBrowser.storage.local.set.bind(fakeBrowser.storage.local);
  const gate = deferred<void>();
  vi.spyOn(fakeBrowser.storage.local, 'set').mockImplementationOnce(async (batch) => {
    await gate.promise;
    await local(batch);
  });
  fireEvent.change(field('Minimum results'), { target: { value: '7' } });
  await vi.advanceTimersByTimeAsync(600);
  expect((await loadSettings()).minResults).toBe(5);
  gate.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect((await loadSettings()).minResults).toBe(7);
  expect(field('Minimum results').value).toBe('7');
});

test('a reopened popup preserves its reversal across both queued and in-flight edits', async () => {
  const { release } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  flipSort();
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(toggle('Show rating bars'));
  fireEvent.click(toggle('Show rating bars'));
  expect(toggle('Show rating bars').checked).toBe(false);
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle('Show rating bars').checked).toBe(false);
  closePopup();
  await vi.advanceTimersByTimeAsync(MAX_RETRY_MS);
  expect((await loadSettings()).ratingBars).toBe(false);
});

test('a remote enable clearing the queue leaves the earlier in-flight save identifiable', async () => {
  const { release, save } = await holdSave(filtersOff);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  closePopup();
  await save({ ratingBars: true, 'settingsWrite:ratingBars': { id: 'remote', owner: 'remote', sequence: 1, afterOff: null } });
  await vi.advanceTimersByTimeAsync(0);
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle('Show rating bars').checked).toBe(true);
  flipSort();
  await vi.advanceTimersByTimeAsync(0);
  fireEvent.click(toggle('Show rating bars'));
  expect(toggle('Show rating bars').checked).toBe(false);
  release();
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle('Show rating bars').checked).toBe(false);
  closePopup();
  await vi.advanceTimersByTimeAsync(MAX_RETRY_MS);
  expect((await loadSettings()).ratingBars).toBe(false);
});

// What 0.2.1 writes: the whole legacy object, and none of the separate keys.
const older = ({ ratingBars, sortBy, ...rest }: Settings) => ({ settings: { ...rest, sortByScore: sortBy === 'score' } });
const saveOlder = (settings: Settings) => fakeBrowser.storage.sync.set(older(settings));

test('an opt-out from 0.2.1 wins after this browser has changed the switch', async () => {
  await renderPopup({ ...filtersOff, fiveStar: DEFAULT_SETTINGS.fiveStar });
  vi.useFakeTimers();
  for (let i = 0; i < 2; i++) {
    fireEvent.click(toggle('5★ ratings at least'));
    await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  }
  await saveOlder(filtersOff);
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle('5★ ratings at least').checked).toBe(false);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('turning a switch on and back off in 0.2.1 undoes an enable it never saw', async () => {
  await renderPopup(filtersOff);
  vi.useFakeTimers();
  fireEvent.click(toggle('5★ ratings at least'));
  await vi.advanceTimersByTimeAsync(0);
  await saveOlder({ ...filtersOff, fiveStar: DEFAULT_SETTINGS.fiveStar });
  await vi.advanceTimersByTimeAsync(0);
  await saveOlder(filtersOff);
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(filtersOff);
});

test('an unrelated 0.2.1 edit cannot undo choices saved separately', async () => {
  await renderPopup(DEFAULT_SETTINGS);
  vi.useFakeTimers();
  fireEvent.click(toggle('5★ ratings at least'));
  fireEvent.change(field('Shortlist size'), { target: { value: '20' } });
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  await saveOlder({ ...DEFAULT_SETTINGS, minResults: 7 });
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual({
    ...DEFAULT_SETTINGS, minResults: 7, shortlist: { enabled: true, size: 20 }, fiveStar: { enabled: false, minPct: 70 },
  });
});

test('a browser keeps the opt-out it made in 0.2.1 when it updates', async () => {
  await renderPopup({ ...filtersOff, fiveStar: DEFAULT_SETTINGS.fiveStar });
  vi.useFakeTimers();
  for (let i = 0; i < 2; i++) {
    fireEvent.click(toggle('5★ ratings at least'));
    await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  }
  closePopup();
  fakeBrowser.storage.sync.onChanged.removeAllListeners();
  await saveOlder(filtersOff);
  await restartWriter();
  expect(await loadSettings()).toEqual(filtersOff);
});

test('a 0.2.1 opt-out during an enable wins after the enable lands', async () => {
  await fakeBrowser.storage.sync.set({ fiveStar: false, 'settingsWrite:fiveStar': { id: 'a', owner: 'other', sequence: 1, legacy: true } });
  const { release } = await holdSave({ ...filtersOff, fiveStar: DEFAULT_SETTINGS.fiveStar });
  fireEvent.click(toggle('5★ ratings at least'));
  await vi.advanceTimersByTimeAsync(0);
  await saveOlder(filtersOff);
  release();
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(toggle('5★ ratings at least').checked).toBe(false);
});

test('a menu whose page clock stopped during sleep still saves the last click', async () => {
  await renderPopup(filtersOff);
  // Earlier tests moved the clock forward, and event times never go back.
  vi.useFakeTimers({ now: Date.now() + 30 * 86_400_000 });
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  const stamp = (await fakeBrowser.storage.sync.get('settingsWrite:ratingBars'))['settingsWrite:ratingBars'] as { id: string };
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  // The older menu is a separate document, so it needs its own copy of the module's clock.
  vi.resetModules();
  const slept = await import('../lib/settings-edits');
  const awake = performance.now.bind(performance);
  vi.spyOn(performance, 'now').mockImplementation(() => awake() - 3_600_000);
  await slept.queueEdits('slept', { ratingBars: { from: true, to: false, baseId: stamp.id } }).send();
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual(filtersOff);
});

test.each([false, true])('an opt-out waiting to retry reaches searches and a reopened popup, with its own key %s', async (own) => {
  const on = { ...filtersOff, fiveStar: DEFAULT_SETTINGS.fiveStar };
  if (own) await fakeBrowser.storage.sync.set({ fiveStar: true, 'settingsWrite:fiveStar': { id: 'a', owner: 'other', sequence: 1 } });
  const set = await renderPopup(on);
  vi.useFakeTimers();
  const seen: Settings[] = [];
  const stop = watchSettings((next) => seen.push(next), readSettings());
  set.mockRejectedValueOnce(new Error('quota'));
  fireEvent.click(toggle('5★ ratings at least'));
  await vi.advanceTimersByTimeAsync(0);
  closePopup();
  expect(await loadSettings()).toEqual(filtersOff);
  expect(seen.at(-1)).toEqual(filtersOff);
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  expect(toggle('5★ ratings at least').checked).toBe(false);
  await vi.advanceTimersByTimeAsync(2 * WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
  expect(set).toHaveBeenCalledTimes(2);
  stop();
});

test('an opt-out made while another setting waits to retry shows when the popup reopens', async () => {
  const set = await renderPopup({ ...filtersOff, ratingBars: true });
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('quota'));
  flipSort();
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  fireEvent.click(toggle('Show rating bars'));
  closePopup();
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(filtersOff);
  await vi.advanceTimersByTimeAsync(2 * WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual({ ...filtersOff, sortBy: 'amazon' });
});

test.each(['before', 'after'])('turning a switch back on %s its opt-out fails keeps the last click', async (when) => {
  const set = await renderPopup({ ...filtersOff, ratingBars: true });
  vi.useFakeTimers();
  const gate = deferred<void>();
  set.mockImplementationOnce(() => gate.promise);
  fireEvent.click(toggle('Show rating bars'));
  await vi.advanceTimersByTimeAsync(0);
  if (when === 'before') fireEvent.click(toggle('Show rating bars'));
  gate.reject(new Error('quota'));
  await vi.advanceTimersByTimeAsync(0);
  if (when === 'after') fireEvent.click(toggle('Show rating bars'));
  expect(toggle('Show rating bars').checked).toBe(true);
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(toggle('Show rating bars').checked).toBe(true);
  expect((await loadSettings()).ratingBars).toBe(true);
  await vi.advanceTimersByTimeAsync(4 * WRITE_INTERVAL_MS);
  expect((await loadSettings()).ratingBars).toBe(true);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('a 0.2.1 switch flipped back during a retry replaces the change still waiting', async () => {
  const on = { ...filtersOff, fiveStar: DEFAULT_SETTINGS.fiveStar };
  const save = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync);
  const set = await renderPopup(on);
  vi.useFakeTimers();
  fireEvent.click(toggle('5★ ratings at least'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  fireEvent.click(toggle('5★ ratings at least'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  await saveOlder(filtersOff);
  await vi.advanceTimersByTimeAsync(0);
  const older = ({ ratingBars, ...settings }: Settings) => save({ settings });
  set.mockRejectedValueOnce(new Error('quota'));
  await older(on);
  await vi.advanceTimersByTimeAsync(0);
  await older(filtersOff);
  await vi.advanceTimersByTimeAsync(2 * WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual(filtersOff);
});

// Another updated browser saw 0.2.1's value and then saved its own choice.
const newerChoice = {
  fiveStar: false, 'settingsOff:fiveStar': 'c',
  'settingsWrite:fiveStar': { id: 'c', owner: 'other', sequence: 2, legacy: true },
};

test.each(['together', 'settings first', 'keys first'])('a choice made after a 0.2.1 change survives when they sync %s', async (order) => {
  await fakeBrowser.storage.sync.set({
    fiveStar: false, 'settingsOff:fiveStar': 'a',
    'settingsWrite:fiveStar': { id: 'a', owner: 'other', sequence: 1, legacy: false },
  });
  await renderPopup(filtersOff);
  vi.useFakeTimers();
  const { ratingBars, ...settings } = { ...filtersOff, fiveStar: DEFAULT_SETTINGS.fiveStar };
  const parts: Record<string, Record<string, unknown>[]> = { together: [{ settings, ...newerChoice }], 'settings first': [{ settings }, newerChoice], 'keys first': [newerChoice, { settings }] };
  for (const part of parts[order]!) await fakeBrowser.storage.sync.set(part);
  await vi.advanceTimersByTimeAsync(2 * WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(toggle('5★ ratings at least').checked).toBe(false);
});

test('the first sync to a new browser keeps the newer separate choices', async () => {
  await renderPopup();
  vi.useFakeTimers();
  await fakeBrowser.storage.sync.set({
    ...older({ ...DEFAULT_SETTINGS, minRatings: 100, sortBy: 'amazon' }),
    minRatings: 500, 'settingsWrite:minRatings': { id: 'a', owner: 'other', sequence: 1, legacy: 100 },
    sortBy: 'score', 'settingsWrite:sortBy': { id: 'b', owner: 'other', sequence: 2, legacy: 'amazon' },
  });
  await vi.advanceTimersByTimeAsync(2 * WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, minRatings: 500, sortBy: 'score' });
});

test('a newer sync leaves nothing behind when it cancels a 0.2.1 change waiting to retry', async () => {
  const on = { ...filtersOff, fiveStar: DEFAULT_SETTINGS.fiveStar };
  await fakeBrowser.storage.sync.set({ fiveStar: true, 'settingsWrite:fiveStar': { id: 'a', owner: 'other', sequence: 1, legacy: true } });
  const save = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync);
  const set = await renderPopup(on);
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('quota'));
  const { ratingBars, ...settings } = filtersOff;
  await save({ settings });
  await vi.advanceTimersByTimeAsync(0);
  expect(await loadSettings()).toEqual(filtersOff);
  await save({ ...newerChoice, 'settingsWrite:fiveStar': { ...newerChoice['settingsWrite:fiveStar'], legacy: false } });
  await vi.advanceTimersByTimeAsync(4 * WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual(filtersOff);
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
});

test('a 0.2.1 opt-out shows at once while another setting waits to retry', async () => {
  const on = { ...filtersOff, fiveStar: DEFAULT_SETTINGS.fiveStar };
  await fakeBrowser.storage.sync.set({ fiveStar: true, 'settingsWrite:fiveStar': { id: 'a', owner: 'other', sequence: 1, legacy: true } });
  const save = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync);
  const set = await renderPopup(on);
  vi.useFakeTimers();
  const seen: Settings[] = [];
  const stop = watchSettings((next) => seen.push(next), readSettings());
  set.mockRejectedValueOnce(new Error('quota'));
  flipSort();
  await vi.advanceTimersByTimeAsync(0);
  const { ratingBars, ...settings } = filtersOff;
  await save({ settings });
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledOnce();
  expect(toggle('5★ ratings at least').checked).toBe(false);
  expect(seen.at(-1)).toEqual(filtersOff);
  expect(await loadSettings()).toEqual(filtersOff);
  await vi.advanceTimersByTimeAsync(2 * WRITE_INTERVAL_MS);
  expect(await loadSettings()).toEqual({ ...filtersOff, sortBy: 'amazon' });
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
  stop();
});

test.each([{ pending: {} }, { batches: [] }, 'damaged'])('an unreadable retry record %j cannot stop saves', async (record) => {
  await fakeBrowser.storage.local.set({ 'settings-progress': record });
  vi.useFakeTimers();
  await restartWriter();
  expect(await fakeBrowser.storage.local.get(null)).toEqual({});
  await fakeBrowser.storage.local.set({
    'settings-edit:pending': { owner: 'a', time: Date.now(), sequence: 1, changes: { ratingBars: { from: true, to: false } } },
  });
  await vi.advanceTimersByTimeAsync(0);
  expect((await loadSettings()).ratingBars).toBe(false);
});

test('the sort dropdown saves its pick and lists the same orders as the search page', async () => {
  const set = await renderPopup();
  expect([...sortMenu().options].map((option) => option.textContent)).toEqual([
    'Score',
    'Lowest price',
    'Most ratings',
    'Amazon order',
  ]);
  expect(sortMenu().value).toBe('score');
  const note = document.getElementById(sortMenu().getAttribute('aria-describedby')!)!;
  expect(note.textContent).toBe("Applies only to Amazon's Featured sort. Other Amazon sorts take priority.");
  expect(note.closest('[hidden]')).toBeNull();

  pickSort('price');
  await settle();
  expect(set).toHaveBeenCalledExactlyOnceWith(written({ sortBy: 'price' }));
  expect((await loadSettings()).sortBy).toBe('price');
});

test.each([
  [true, 'score'],
  [false, 'amazon'],
] as const)('upgrading from 0.2.1 with Sort by score %s selects %s and writes nothing', async (sortByScore, sortBy) => {
  const { ratingBars, sortBy: _, ...settings } = DEFAULT_SETTINGS;
  await fakeBrowser.storage.sync.set({ settings: { ...settings, sortByScore } });
  const set = await renderPopup();
  expect(sortMenu().value).toBe(sortBy);
  expect(set).not.toHaveBeenCalled();
});

test('a pick outlasts other 0.2.1 changes, until 0.2.1 changes Sort by score', async () => {
  const { ratingBars, sortBy: _, ...rest } = DEFAULT_SETTINGS;
  const old = { ...rest, sortByScore: true };
  const save = fakeBrowser.storage.sync.set.bind(fakeBrowser.storage.sync);
  await save({ settings: old });
  await renderPopup();
  vi.useFakeTimers();
  pickSort('price');
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  await save({ settings: { ...old, minResults: 6 } });
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(sortMenu().value).toBe('price');
  await save({ settings: { ...old, sortByScore: false } });
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(sortMenu().value).toBe('amazon');
  expect((await loadSettings()).sortBy).toBe('amazon');
});
