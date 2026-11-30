import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { App, MAX_RETRY_MS, UNDO_MS, WRITE_INTERVAL_MS } from '../entrypoints/popup/App';
import { HOLD_DELAY_MS, HOLD_REPEAT_MS, TYPING_DEBOUNCE_MS } from '../entrypoints/popup/controls';
import { hostPermissions } from '../lib/amazon-domains';
import { DEFAULT_SETTINGS, type Settings } from '../lib/settings-model';

type PermissionCheck = (permissions: { origins: string[] }) => Promise<boolean>;
let contains: ReturnType<typeof vi.fn<PermissionCheck>>;
let request: ReturnType<typeof vi.fn<PermissionCheck>>;

beforeEach(async () => {
  await fakeBrowser.storage.sync.clear();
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
  if (stored) await fakeBrowser.storage.sync.set({ settings: stored });
  const set = vi.spyOn(fakeBrowser.storage.sync, 'set');
  render(() => <App />);
  await screen.findByRole('switch', { name: 'Filter Amazon searches' });
  return set;
}

const field = (name: string) => screen.getByRole<HTMLInputElement>('spinbutton', { name });
const slider = (name: string) => screen.getByRole<HTMLInputElement>('slider', { name });
const toggle = (name: string) => screen.getByRole<HTMLInputElement>('switch', { name });
const stepper = (name: string, direction: 'up' | 'down') =>
  field(name).parentElement!.querySelector<HTMLButtonElement>(`.${direction}`)!;
const onTop = (name: string) => slider(name).classList.contains('top');
const saved = (settings: Settings) => ({ settings });
const storedSettings = async () => (await fakeBrowser.storage.sync.get('settings')).settings;
const banner = () => screen.queryByRole('button', { name: 'Grant access to Amazon' });
const info = (name: string) => screen.getByRole<HTMLButtonElement>('button', { name: `About ${name}` });
const expanded = (name: string) => info(name).getAttribute('aria-expanded');
const explanation = (name: string) => document.getElementById(info(name).getAttribute('aria-controls')!)!;
const openExplanations = () => document.querySelectorAll('.help:not([hidden])');

test('a switch persists immediately', async () => {
  const set = await renderPopup();

  fireEvent.click(toggle('Hide sponsored results'));

  expect(set).toHaveBeenCalledExactlyOnceWith(saved({ ...DEFAULT_SETTINGS, hideSponsored: false }));
});

test('typing persists once after 400 ms', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  fireEvent.input(field('Target results'), { target: { value: '2' } });
  fireEvent.input(field('Target results'), { target: { value: '25' } });
  vi.advanceTimersByTime(TYPING_DEBOUNCE_MS - 1);
  expect(set).not.toHaveBeenCalled();

  vi.advanceTimersByTime(1);
  expect(set).toHaveBeenCalledExactlyOnceWith(saved({ ...DEFAULT_SETTINGS, targetResults: 25 }));
});

test('a change event persists immediately and shows the normalised value', async () => {
  const set = await renderPopup();

  fireEvent.change(field('Target results'), { target: { value: '99' } });

  expect(set).toHaveBeenCalledExactlyOnceWith(saved({ ...DEFAULT_SETTINGS, targetResults: 60 }));
  expect(field('Target results').value).toBe('60');
});

test('pagehide flushes a pending write', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  fireEvent.input(field('Minimum results'), { target: { value: '5' } });
  window.dispatchEvent(new Event('pagehide'));
  expect(set).toHaveBeenCalledExactlyOnceWith(saved({ ...DEFAULT_SETTINGS, minResults: 5 }));

  vi.advanceTimersByTime(TYPING_DEBOUNCE_MS);
  expect(set).toHaveBeenCalledOnce();
});

test('pagehide flushes a commit that is waiting out the write interval', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  fireEvent.click(toggle('Sort by score'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS / 2);
  fireEvent.click(toggle('Hide sponsored results'));
  expect(set).toHaveBeenCalledOnce();

  window.dispatchEvent(new Event('pagehide'));
  expect(set).toHaveBeenCalledTimes(2);
  expect(set).toHaveBeenLastCalledWith(saved({ ...DEFAULT_SETTINGS, sortByScore: true, hideSponsored: false }));
});

test('a trailing write waits while a field is being typed in', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  fireEvent.click(toggle('Sort by score'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS / 2);
  fireEvent.click(toggle('Hide sponsored results'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS / 2 - 100);
  fireEvent.input(field('Target results'), { target: { value: '2' } });
  await vi.advanceTimersByTimeAsync(TYPING_DEBOUNCE_MS - 1);
  expect(set).toHaveBeenCalledOnce();

  await vi.advanceTimersByTimeAsync(1);
  expect(set).toHaveBeenCalledTimes(2);
  expect(set).toHaveBeenLastCalledWith(
    saved({ ...DEFAULT_SETTINGS, sortByScore: true, hideSponsored: false, targetResults: 2 }),
  );
});

test('an empty input is not persisted and reverts on change', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  fireEvent.input(field('Target results'), { target: { value: '' } });
  vi.advanceTimersByTime(TYPING_DEBOUNCE_MS);
  fireEvent.change(field('Target results'), { target: { value: '' } });
  window.dispatchEvent(new Event('pagehide'));

  expect(set).not.toHaveBeenCalled();
  expect(field('Target results').value).toBe('10');
});

test('a typed then deleted keystroke is not persisted', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  field('Target results').focus();

  fireEvent.input(field('Target results'), { target: { value: '2' } });
  fireEvent.input(field('Target results'), { target: { value: '' } });
  expect(field('Target results').value).toBe('');
  vi.advanceTimersByTime(TYPING_DEBOUNCE_MS);
  window.dispatchEvent(new Event('pagehide'));
  expect(set).not.toHaveBeenCalled();

  fireEvent.change(field('Target results'), { target: { value: '' } });
  expect(field('Target results').value).toBe('10');
});

test('clearing a field after its typed value was saved restores the saved value', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  field('Target results').focus();

  fireEvent.input(field('Target results'), { target: { value: '2' } });
  fireEvent.input(field('Target results'), { target: { value: '25' } });
  await vi.advanceTimersByTimeAsync(TYPING_DEBOUNCE_MS);
  expect(set).toHaveBeenCalledExactlyOnceWith(saved({ ...DEFAULT_SETTINGS, targetResults: 25 }));

  fireEvent.input(field('Target results'), { target: { value: '' } });
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  fireEvent.change(field('Target results'), { target: { value: '' } });

  expect(set).toHaveBeenCalledOnce();
  expect(await storedSettings()).toEqual({ ...DEFAULT_SETTINGS, targetResults: 25 });
  expect(field('Target results').value).toBe('25');
});

test('clearing a field restores a value synced in while it had focus', async () => {
  const set = await renderPopup();
  field('Target results').focus();
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, targetResults: 20 }));
  expect(field('Target results').value).toBe('20');
  set.mockClear();

  fireEvent.input(field('Target results'), { target: { value: '' } });
  fireEvent.change(field('Target results'), { target: { value: '' } });
  await settle();

  expect(set).not.toHaveBeenCalled();
  expect(await storedSettings()).toEqual({ ...DEFAULT_SETTINGS, targetResults: 20 });
  expect(field('Target results').value).toBe('20');
});

test('commits within the write interval coalesce into one trailing write', async () => {
  const writes: number[] = [];
  const set = await renderPopup();
  vi.useFakeTimers();
  set.mockImplementation(async () => void writes.push(Date.now()));
  const start = Date.now();

  // Chrome fires `change` on every ArrowUp press.
  for (let value = 11; value <= 60; value++) {
    fireEvent.change(field('Target results'), { target: { value: String(value) } });
    await vi.advanceTimersByTimeAsync(30);
  }
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);

  expect(writes.map((time) => time - start)).toEqual([0, 1000, 2000]);
  expect(set).toHaveBeenLastCalledWith(saved({ ...DEFAULT_SETTINGS, targetResults: 60 }));
});

test('rejected writes are retried after a delay that doubles up to a cap and resets on success', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  const delays = [2, 4, 8, 16, 32].map((n) => n * WRITE_INTERVAL_MS).concat(MAX_RETRY_MS, MAX_RETRY_MS);
  for (const _ of delays) set.mockRejectedValueOnce(new Error('MAX_WRITE_OPERATIONS_PER_MINUTE'));

  fireEvent.click(toggle('Sort by score'));
  for (const [index, delay] of delays.entries()) {
    await vi.advanceTimersByTimeAsync(delay - 1);
    expect(set).toHaveBeenCalledTimes(index + 1);
    await vi.advanceTimersByTimeAsync(1);
    expect(set).toHaveBeenCalledTimes(index + 2);
  }
  expect(await storedSettings()).toEqual({ ...DEFAULT_SETTINGS, sortByScore: true });

  fireEvent.click(toggle('Show unrated results'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(await storedSettings()).toEqual({ ...DEFAULT_SETTINGS, sortByScore: true, showUnrated: false });
});

test('a commit while a write is in flight waits for it to settle', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  const write = deferred<void>();
  set.mockImplementationOnce(() => write.promise);

  fireEvent.click(toggle('Sort by score'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS * 2);
  fireEvent.click(toggle('Hide sponsored results'));
  expect(set).toHaveBeenCalledOnce();

  write.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(set).toHaveBeenCalledTimes(2);
  expect(set).toHaveBeenLastCalledWith(saved({ ...DEFAULT_SETTINGS, sortByScore: true, hideSponsored: false }));
});

test('an outside change during a write waits for it, then is read back; later ones apply at once', async () => {
  const set = await renderPopup();
  const pending = deferred<void>();
  set.mockImplementationOnce(() => pending.promise);

  fireEvent.click(toggle('Sort by score'));
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, minResults: 7 }));
  expect(field('Minimum results').value).toBe('3');
  expect(toggle('Sort by score').checked).toBe(true);

  pending.resolve();
  await waitFor(() => expect(field('Minimum results').value).toBe('7'));
  expect(toggle('Sort by score').checked).toBe(false);

  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, minResults: 9 }));
  expect(field('Minimum results').value).toBe('9');
});

/** Leaves the popup re-reading storage after an outside change it missed during a write. */
async function readBackInFlight(set: Awaited<ReturnType<typeof renderPopup>>) {
  vi.useFakeTimers();
  const write = deferred<void>();
  set.mockImplementationOnce(() => write.promise);
  fireEvent.click(toggle('Sort by score'));
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, minResults: 7 }));
  const snapshot = await fakeBrowser.storage.sync.get('settings');
  const read = deferred<typeof snapshot>();
  const get = vi.spyOn(fakeBrowser.storage.sync, 'get').mockImplementationOnce(() => read.promise);

  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  write.resolve();
  await vi.advanceTimersByTimeAsync(0);
  expect(get).toHaveBeenCalledOnce();
  return {
    resolve: () => read.resolve(snapshot),
    reject: () => read.reject(new Error('storage unavailable')),
  };
}

test('a read-back that lands after a new edit leaves the edit alone', async () => {
  const read = await readBackInFlight(await renderPopup());

  fireEvent.input(field('Target results'), { target: { value: '25' } });
  read.resolve();
  await vi.advanceTimersByTimeAsync(0);

  expect(field('Target results').value).toBe('25');
  expect(field('Minimum results').value).toBe('3');
});

test('a read-back that lands during a new write leaves the written value alone', async () => {
  const set = await renderPopup();
  const read = await readBackInFlight(set);
  set.mockImplementationOnce(() => deferred<void>().promise);

  fireEvent.click(toggle('Hide sponsored results'));
  expect(set).toHaveBeenLastCalledWith(saved({ ...DEFAULT_SETTINGS, sortByScore: true, hideSponsored: false }));
  read.resolve();
  await vi.advanceTimersByTimeAsync(0);

  expect(toggle('Hide sponsored results').checked).toBe(false);
});

test('a failed read-back is caught', async () => {
  const read = await readBackInFlight(await renderPopup());

  read.reject();
  await vi.advanceTimersByTimeAsync(0);

  expect(field('Minimum results').value).toBe('3');
});

test("a write's own echo is not read back, and a missed change is read back only once", async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  const get = vi.spyOn(fakeBrowser.storage.sync, 'get');

  fireEvent.click(toggle('Sort by score'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(get).not.toHaveBeenCalled();

  const write = deferred<void>();
  set.mockImplementationOnce(() => write.promise);
  fireEvent.click(toggle('Hide sponsored results'));
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, minResults: 7 }));
  write.resolve();
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(get).toHaveBeenCalledOnce();
  expect(field('Minimum results').value).toBe('7');

  fireEvent.click(toggle('Show unrated results'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(set).toHaveBeenLastCalledWith(saved({ ...DEFAULT_SETTINGS, minResults: 7, showUnrated: false }));
  expect(get).toHaveBeenCalledOnce();
});

test('an outside change missed during an edit that ends unchanged is read back', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  fireEvent.input(field('Minimum results'), { target: { value: '5' } });
  fireEvent.input(field('Minimum results'), { target: { value: '3' } });
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, targetResults: 20 }));
  expect(field('Target results').value).toBe('10');

  await vi.advanceTimersByTimeAsync(TYPING_DEBOUNCE_MS);

  expect(field('Target results').value).toBe('20');
  expect(set).toHaveBeenCalledOnce();
});

test('a stepper press steps by one, holding repeats, and writes stay one per interval', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  const up = stepper('Target results', 'up');

  fireEvent.pointerDown(up, { button: 0 });
  expect(field('Target results').value).toBe('11');
  expect(set).toHaveBeenCalledExactlyOnceWith(saved({ ...DEFAULT_SETTINGS, targetResults: 11 }));

  await vi.advanceTimersByTimeAsync(HOLD_DELAY_MS);
  expect(field('Target results').value).toBe('12');
  await vi.advanceTimersByTimeAsync(HOLD_REPEAT_MS * 3);
  expect(field('Target results').value).toBe('15');

  fireEvent.pointerUp(up);
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS * 2);
  expect(field('Target results').value).toBe('15');
  expect(set).toHaveBeenCalledTimes(2);
  expect(set).toHaveBeenLastCalledWith(saved({ ...DEFAULT_SETTINGS, targetResults: 15 }));
});

test.each(['pointerUp', 'pointerLeave', 'pointerCancel'] as const)('%s stops a held stepper', async (end) => {
  await renderPopup();
  vi.useFakeTimers();
  const up = stepper('Target results', 'up');

  fireEvent.pointerDown(up, { button: 0 });
  fireEvent[end](up);
  await vi.advanceTimersByTimeAsync(HOLD_DELAY_MS * 2);

  expect(field('Target results').value).toBe('11');
});

test('only the primary button presses a stepper', async () => {
  const set = await renderPopup();

  fireEvent.pointerDown(stepper('Target results', 'up'), { button: 2 });

  expect(field('Target results').value).toBe('10');
  expect(set).not.toHaveBeenCalled();
});

test('closing the popup stops a held stepper', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  fireEvent.pointerDown(stepper('Target results', 'up'), { button: 0 });
  cleanup();
  await vi.advanceTimersByTimeAsync(HOLD_DELAY_MS + WRITE_INTERVAL_MS * 2);

  expect(set).toHaveBeenCalledOnce();
});

test('the up stepper is disabled at the maximum', async () => {
  await renderPopup({ ...DEFAULT_SETTINGS, targetResults: 60 });

  expect(stepper('Target results', 'up').disabled).toBe(true);
  expect(stepper('Target results', 'down').disabled).toBe(false);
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

  fireEvent.pointerDown(stepper('Target results', 'up'), { button: 0 });
  field('Target results').blur();
  await vi.advanceTimersByTimeAsync(HOLD_DELAY_MS * 2);

  expect(field('Target results').value).toBe('11');
});

test('steppers stay out of the tab order and the accessibility tree', async () => {
  await renderPopup();

  for (const button of [stepper('Target results', 'up'), stepper('Target results', 'down')]) {
    expect(button.tabIndex).toBe(-1);
    expect(button.getAttribute('aria-hidden')).toBe('true');
  }
});

test('a % input and its steppers are disabled while its switch is off', async () => {
  await renderPopup();
  const pct = () => field('Minimum 5★ percentage');

  expect(pct().disabled).toBe(true);
  expect(stepper('Minimum 5★ percentage', 'up').disabled).toBe(true);
  expect(stepper('Minimum 5★ percentage', 'down').disabled).toBe(true);
  expect(toggle('5★ reviews at least').compareDocumentPosition(pct()) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  fireEvent.click(screen.getByText('5★ reviews at least'));

  expect(toggle('5★ reviews at least').checked).toBe(true);
  expect(pct().disabled).toBe(false);
  expect(stepper('Minimum 5★ percentage', 'up').disabled).toBe(false);
  expect(field('Maximum 1★ percentage').disabled).toBe(true);
});

test('the star sliders show their values and write on release', async () => {
  const set = await renderPopup();

  expect(screen.getByText('At least 4.4★, aims for 4.6★')).toBeTruthy();
  expect(slider('Stars: at least').value).toBe('8');
  expect(slider('Stars: aim for').getAttribute('aria-valuetext')).toBe('4.6 stars');

  fireEvent.input(slider('Stars: at least'), { target: { value: '7' } });
  fireEvent.input(slider('Stars: at least'), { target: { value: '6' } });
  expect(set).not.toHaveBeenCalled();
  fireEvent.change(slider('Stars: at least'), { target: { value: '6' } });

  expect(set).toHaveBeenCalledExactlyOnceWith(saved({ ...DEFAULT_SETTINGS, stars: { min: 4.2, max: 4.6 } }));
  expect(screen.getByText('At least 4.2★, aims for 4.6★')).toBeTruthy();
});

test('moving one end past the other pushes it instead of swapping', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  fireEvent.change(slider('Stars: at least'), { target: { value: '13' } });
  expect(set).toHaveBeenLastCalledWith(saved({ ...DEFAULT_SETTINGS, stars: { min: 4.9, max: 4.9 } }));
  expect(slider('Stars: aim for').value).toBe('13');

  fireEvent.change(slider('Stars: aim for'), { target: { value: '2' } });
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(set).toHaveBeenLastCalledWith(saved({ ...DEFAULT_SETTINGS, stars: { min: 3, max: 3 } }));
});

test('the star sliders snap to 1, 2, 3, 3.5, then 4.0–5.0 in tenths', async () => {
  await renderPopup();
  const highest = slider('Stars: aim for');

  const rungs = Array.from({ length: Number(highest.max) + 1 }, (_, position) => {
    fireEvent.input(highest, { target: { value: String(position) } });
    return highest.getAttribute('aria-valuetext');
  });

  expect(rungs).toEqual(
    ['1.0', '2.0', '3.0', '3.5', '4.0', '4.1', '4.2', '4.3', '4.4', '4.5', '4.6', '4.7', '4.8', '4.9', '5.0'].map(
      (stars) => `${stars} stars`,
    ),
  );
});

test('an off-ladder star rating shows exactly and stays until its own handle moves', async () => {
  const set = await renderPopup({ ...DEFAULT_SETTINGS, stars: { min: 2.7, max: 4.6 } });

  expect(slider('Stars: at least').value).toBe('2');
  expect(slider('Stars: at least').getAttribute('aria-valuetext')).toBe('2.7 stars');
  expect(screen.getByText('At least 2.7★, aims for 4.6★')).toBeTruthy();

  fireEvent.change(slider('Stars: aim for'), { target: { value: '11' } });
  expect(set).toHaveBeenLastCalledWith(saved({ ...DEFAULT_SETTINGS, stars: { min: 2.7, max: 4.7 } }));
});

test('equal handles at either end of the track put the one that can move on top', async () => {
  await renderPopup({ ...DEFAULT_SETTINGS, stars: { min: 5, max: 5 }, ratings: { min: 0, max: 0 } });
  const track = slider('Ratings: at least').parentElement!;
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 20));

  fireEvent.pointerMove(track, { clientX: 0 });

  expect(onTop('Stars: at least')).toBe(true);
  expect(onTop('Stars: aim for')).toBe(false);
  expect(onTop('Ratings: aim for')).toBe(true);
  expect(onTop('Ratings: at least')).toBe(false);
});

test('apart handles put the one nearer the pointer on top, but not mid-drag', async () => {
  await renderPopup();
  const track = slider('Stars: at least').parentElement!;
  vi.spyOn(track, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 20));

  fireEvent.pointerMove(track, { clientX: 0 });
  expect(onTop('Stars: at least')).toBe(true);
  expect(onTop('Stars: aim for')).toBe(false);

  fireEvent.pointerMove(track, { clientX: 200 });
  expect(onTop('Stars: aim for')).toBe(true);

  fireEvent.pointerMove(track, { clientX: 0, buttons: 1 });
  expect(onTop('Stars: aim for')).toBe(true);
});

test('the ratings sliders snap to the ladder', async () => {
  const set = await renderPopup();

  expect(slider('Ratings: at least').value).toBe('3');
  expect(slider('Ratings: aim for').value).toBe('7');
  expect(screen.getByText('At least 25, aims for 500')).toBeTruthy();

  fireEvent.change(slider('Ratings: aim for'), { target: { value: '9' } });

  expect(set).toHaveBeenCalledExactlyOnceWith(saved({ ...DEFAULT_SETTINGS, ratings: { min: 25, max: 2500 } }));
  expect(screen.getByText('At least 25, aims for 2,500')).toBeTruthy();
  expect(slider('Ratings: aim for').getAttribute('aria-valuetext')).toBe('2,500 ratings');
});

test('an off-ladder rating shows exactly and stays until its own handle moves', async () => {
  const set = await renderPopup({ ...DEFAULT_SETTINGS, ratings: { min: 30, max: 500 } });

  expect(slider('Ratings: at least').value).toBe('3');
  expect(slider('Ratings: at least').getAttribute('aria-valuetext')).toBe('30 ratings');
  expect(screen.getByText('At least 30, aims for 500')).toBeTruthy();

  fireEvent.change(slider('Ratings: aim for'), { target: { value: '8' } });
  expect(set).toHaveBeenLastCalledWith(saved({ ...DEFAULT_SETTINGS, ratings: { min: 30, max: 1000 } }));
});

test('reset writes DEFAULT_SETTINGS', async () => {
  const set = await renderPopup({ ...DEFAULT_SETTINGS, enabled: false, targetResults: 40 });
  expect(toggle('Filter Amazon searches').checked).toBe(false);
  expect(field('Target results').value).toBe('40');

  fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }));

  expect(set).toHaveBeenCalledExactlyOnceWith(saved(DEFAULT_SETTINGS));
  expect(toggle('Filter Amazon searches').checked).toBe(true);
  expect(field('Target results').value).toBe('10');
});

test('the rating breakdown note says what turning a filter on does', async () => {
  await renderPopup();

  expect(
    screen.getByText("Turning one on loads Amazon's rating breakdown for up to 20 results per page, as you scroll near them."),
  ).toBeTruthy();
});

const button = (name: string) => screen.queryByRole('button', { name });
const resetStatus = () => screen.getByRole('status').textContent;

test('undo after a reset restores and saves the previous settings', async () => {
  const previous = { ...DEFAULT_SETTINGS, enabled: false, targetResults: 40, stars: { min: 4, max: 4.8 } };
  const set = await renderPopup(previous);
  vi.useFakeTimers();

  fireEvent.click(button('Reset to defaults')!);
  expect(resetStatus()).toBe('Settings reset.');
  expect(button('Reset to defaults')).toBeNull();

  fireEvent.click(button('Undo')!);
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);

  expect(set).toHaveBeenCalledTimes(2);
  expect(set).toHaveBeenLastCalledWith(saved(previous));
  expect(toggle('Filter Amazon searches').checked).toBe(false);
  expect(field('Target results').value).toBe('40');
  expect(resetStatus()).toBe('');
  expect(button('Reset to defaults')).toBeTruthy();
});

test('the undo offer ends after its timeout and the reset stays', async () => {
  const set = await renderPopup({ ...DEFAULT_SETTINGS, targetResults: 40 });
  vi.useFakeTimers();

  fireEvent.click(button('Reset to defaults')!);
  vi.advanceTimersByTime(UNDO_MS - 1);
  expect(button('Undo')).toBeTruthy();

  vi.advanceTimersByTime(1);
  expect(button('Undo')).toBeNull();
  expect(resetStatus()).toBe('');
  expect(button('Reset to defaults')).toBeTruthy();
  expect(set).toHaveBeenCalledExactlyOnceWith(saved(DEFAULT_SETTINGS));
});

test('another edit ends the undo offer', async () => {
  await renderPopup({ ...DEFAULT_SETTINGS, targetResults: 40 });

  fireEvent.click(button('Reset to defaults')!);
  fireEvent.click(toggle('Sort by score'));

  expect(button('Undo')).toBeNull();
  expect(button('Reset to defaults')).toBeTruthy();
});

test('typing ends the undo offer', async () => {
  await renderPopup({ ...DEFAULT_SETTINGS, targetResults: 40 });

  fireEvent.click(button('Reset to defaults')!);
  fireEvent.input(field('Minimum results'), { target: { value: '5' } });

  expect(button('Undo')).toBeNull();
});

test('closing the popup while undo is offered keeps the reset', async () => {
  const set = await renderPopup({ ...DEFAULT_SETTINGS, targetResults: 40 });
  vi.useFakeTimers();

  fireEvent.click(toggle('Sort by score'));
  fireEvent.click(button('Reset to defaults')!);
  expect(set).toHaveBeenCalledOnce();

  window.dispatchEvent(new Event('pagehide'));
  cleanup();
  await vi.advanceTimersByTimeAsync(UNDO_MS);

  expect(set).toHaveBeenCalledTimes(2);
  expect(set).toHaveBeenLastCalledWith(saved(DEFAULT_SETTINGS));
  expect(await storedSettings()).toEqual(DEFAULT_SETTINGS);
});

test('an outside watchSettings change updates the controls', async () => {
  await renderPopup();

  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, sortByScore: true, minResults: 7 }));

  expect(toggle('Sort by score').checked).toBe(true);
  expect(field('Minimum results').value).toBe('7');
});

test('an outside change does not overwrite a pending typed value', async () => {
  await renderPopup();
  vi.useFakeTimers();

  fireEvent.input(field('Minimum results'), { target: { value: '5' } });
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, minResults: 7 }));

  expect(field('Minimum results').value).toBe('5');
});

test('the controls wait for the stored settings', async () => {
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, targetResults: 40 }));
  const stored = await fakeBrowser.storage.sync.get('settings');
  const load = deferred<typeof stored>();
  vi.spyOn(fakeBrowser.storage.sync, 'get').mockImplementationOnce(() => load.promise);

  render(() => <App />);
  await settle();
  expect(screen.queryByRole('switch')).toBeNull();
  expect(screen.queryByRole('spinbutton')).toBeNull();

  load.resolve(stored);
  expect((await screen.findByRole<HTMLInputElement>('spinbutton', { name: 'Target results' })).value).toBe('40');
});

test('a failed load still renders the defaults', async () => {
  vi.spyOn(fakeBrowser.storage.sync, 'get').mockRejectedValueOnce(new Error('storage unavailable'));

  render(() => <App />);

  expect(await screen.findByRole('switch', { name: 'Filter Amazon searches' })).toBeTruthy();
  expect(field('Target results').value).toBe('10');
});

test('a failed load retries the read with backoff, and edits made before it succeeds are dropped', async () => {
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, targetResults: 40 }));
  const get = vi
    .spyOn(fakeBrowser.storage.sync, 'get')
    .mockRejectedValueOnce(new Error('storage unavailable'))
    .mockRejectedValueOnce(new Error('storage unavailable'));
  const set = vi.spyOn(fakeBrowser.storage.sync, 'set');
  vi.useFakeTimers();
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  expect(get).toHaveBeenCalledTimes(2);
  expect(field('Target results').value).toBe('10');

  fireEvent.click(toggle('Sort by score'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS * 2);
  expect(get).toHaveBeenCalledTimes(3);
  expect(field('Target results').value).toBe('40');
  expect(toggle('Sort by score').checked).toBe(false);
  expect(set).not.toHaveBeenCalled();

  fireEvent.click(toggle('Sort by score'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(set).toHaveBeenCalledExactlyOnceWith(saved({ ...DEFAULT_SETTINGS, targetResults: 40, sortByScore: true }));
});

test('the undo offer ends when the first read succeeds, so undo never saves unread placeholders', async () => {
  await fakeBrowser.storage.sync.set(saved({ ...DEFAULT_SETTINGS, targetResults: 40 }));
  vi.spyOn(fakeBrowser.storage.sync, 'get')
    .mockRejectedValueOnce(new Error('storage unavailable'))
    .mockRejectedValueOnce(new Error('storage unavailable'));
  const set = vi.spyOn(fakeBrowser.storage.sync, 'set');
  vi.useFakeTimers();
  render(() => <App />);
  await vi.advanceTimersByTimeAsync(0);
  expect(field('Target results').value).toBe('10');

  fireEvent.click(button('Reset to defaults')!);
  expect(button('Undo')).toBeTruthy();
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS * 2);
  expect(field('Target results').value).toBe('40');
  expect(button('Undo')).toBeNull();
  expect(resetStatus()).toBe('');

  await vi.advanceTimersByTimeAsync(UNDO_MS);
  expect(set).not.toHaveBeenCalled();
  expect(await storedSettings()).toEqual({ ...DEFAULT_SETTINGS, targetResults: 40 });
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

test('the access banner stays hidden while access is being checked', async () => {
  contains.mockReturnValue(deferred<boolean>().promise);
  await renderPopup();

  expect(contains).toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Grant access to Amazon' })).toBeNull();
});

test.each([
  ['Cutoffs', 'For each search, Sifter starts at "Aim for"'],
  ['Target results', "Sifter sets each search's cutoffs"],
  ['Minimum results', 'If fewer results than this pass'],
  ['Sort by score', 'Orders results by score'],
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

test('opening an explanation closes the one that was open', async () => {
  await renderPopup();

  fireEvent.click(info('Cutoffs'));
  fireEvent.click(info('Target results'));
  expect(expanded('Cutoffs')).toBe('false');
  expect(expanded('Target results')).toBe('true');
  expect([...openExplanations()]).toEqual([explanation('Target results')]);

  fireEvent.click(info('Sort by score'));
  expect(expanded('Target results')).toBe('false');
  expect(expanded('Sort by score')).toBe('true');
  expect([...openExplanations()]).toEqual([explanation('Sort by score')]);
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
  const label = screen.getByText('Sort by score');
  const button = info('Sort by score');

  expect(label.compareDocumentPosition(button) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(button.compareDocumentPosition(toggle('Sort by score')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

  fireEvent.click(button);
  expect(toggle('Sort by score').checked).toBe(false);
  expect(set).not.toHaveBeenCalled();

  fireEvent.click(label);
  expect(toggle('Sort by score').checked).toBe(true);
});
