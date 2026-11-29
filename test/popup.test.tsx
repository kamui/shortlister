import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { App, TYPING_DEBOUNCE_MS, WRITE_INTERVAL_MS } from '../entrypoints/popup/App';
import { HOLD_DELAY_MS, HOLD_REPEAT_MS } from '../entrypoints/popup/controls';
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
  const promise = new Promise<T>((res) => {
    resolve = res;
  });
  return { promise, resolve };
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

async function renderPopup(stored?: Settings) {
  if (stored) await fakeBrowser.storage.sync.set({ settings: stored });
  const set = vi.spyOn(fakeBrowser.storage.sync, 'set');
  render(() => <App />);
  await screen.findByRole('switch', { name: 'Sifter' });
  return set;
}

const field = (name: string) => screen.getByRole<HTMLInputElement>('spinbutton', { name });
const slider = (name: string) => screen.getByRole<HTMLInputElement>('slider', { name });
const toggle = (name: string) => screen.getByRole<HTMLInputElement>('switch', { name });
const stepper = (name: string, direction: 'up' | 'down') =>
  field(name).parentElement!.querySelector<HTMLButtonElement>(`.${direction}`)!;
const saved = (settings: Settings) => ({ settings });
const storedSettings = async () => (await fakeBrowser.storage.sync.get('settings')).settings;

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

test('clearing a field after its typed value was saved restores the value it had on focus', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  field('Target results').focus();

  fireEvent.input(field('Target results'), { target: { value: '2' } });
  await vi.advanceTimersByTimeAsync(TYPING_DEBOUNCE_MS);
  expect(set).toHaveBeenLastCalledWith(saved({ ...DEFAULT_SETTINGS, targetResults: 2 }));

  fireEvent.input(field('Target results'), { target: { value: '' } });
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  fireEvent.change(field('Target results'), { target: { value: '' } });

  expect(set).toHaveBeenCalledTimes(2);
  expect(await storedSettings()).toEqual(DEFAULT_SETTINGS);
  expect(field('Target results').value).toBe('10');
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

test('a rejected write is caught and retried after the write interval', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();
  set.mockRejectedValueOnce(new Error('MAX_WRITE_OPERATIONS_PER_MINUTE'));

  fireEvent.click(toggle('Sort by score'));
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS - 1);
  expect(set).toHaveBeenCalledOnce();

  await vi.advanceTimersByTimeAsync(1);
  expect(set).toHaveBeenCalledTimes(2);
  expect(await storedSettings()).toEqual({ ...DEFAULT_SETTINGS, sortByScore: true });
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

  fireEvent.click(toggle('5★ reviews at least'));

  expect(pct().disabled).toBe(false);
  expect(stepper('Minimum 5★ percentage', 'up').disabled).toBe(false);
  expect(field('Maximum 1★ percentage').disabled).toBe(true);
});

test('the star sliders show their values and write on release', async () => {
  const set = await renderPopup();

  expect(screen.getByText('4.4★ – 4.6★')).toBeTruthy();
  expect(slider('Lowest star rating').value).toBe('4.4');
  expect(slider('Highest star rating').getAttribute('aria-valuetext')).toBe('4.6 stars');

  fireEvent.input(slider('Lowest star rating'), { target: { value: '4.3' } });
  fireEvent.input(slider('Lowest star rating'), { target: { value: '4.2' } });
  expect(set).not.toHaveBeenCalled();
  fireEvent.change(slider('Lowest star rating'), { target: { value: '4.2' } });

  expect(set).toHaveBeenCalledExactlyOnceWith(saved({ ...DEFAULT_SETTINGS, stars: { min: 4.2, max: 4.6 } }));
  expect(screen.getByText('4.2★ – 4.6★')).toBeTruthy();
});

test('moving one end past the other pushes it instead of swapping', async () => {
  const set = await renderPopup();
  vi.useFakeTimers();

  fireEvent.change(slider('Lowest star rating'), { target: { value: '4.9' } });
  expect(set).toHaveBeenLastCalledWith(saved({ ...DEFAULT_SETTINGS, stars: { min: 4.9, max: 4.9 } }));
  expect(slider('Highest star rating').value).toBe('4.9');

  fireEvent.change(slider('Highest star rating'), { target: { value: '3' } });
  await vi.advanceTimersByTimeAsync(WRITE_INTERVAL_MS);
  expect(set).toHaveBeenLastCalledWith(saved({ ...DEFAULT_SETTINGS, stars: { min: 3, max: 3 } }));
});

test('the ratings sliders snap to the ladder', async () => {
  const set = await renderPopup();

  expect(slider('Lowest number of ratings').value).toBe('3');
  expect(slider('Highest number of ratings').value).toBe('7');
  expect(screen.getByText('25 – 500')).toBeTruthy();

  fireEvent.change(slider('Highest number of ratings'), { target: { value: '9' } });

  expect(set).toHaveBeenCalledExactlyOnceWith(saved({ ...DEFAULT_SETTINGS, ratings: { min: 25, max: 2500 } }));
  expect(screen.getByText('25 – 2,500')).toBeTruthy();
  expect(slider('Highest number of ratings').getAttribute('aria-valuetext')).toBe('2,500 ratings');
});

test('an off-ladder rating shows exactly and stays until its own handle moves', async () => {
  const set = await renderPopup({ ...DEFAULT_SETTINGS, ratings: { min: 30, max: 500 } });

  expect(slider('Lowest number of ratings').value).toBe('3');
  expect(slider('Lowest number of ratings').getAttribute('aria-valuetext')).toBe('30 ratings');
  expect(screen.getByText('30 – 500')).toBeTruthy();

  fireEvent.change(slider('Highest number of ratings'), { target: { value: '8' } });
  expect(set).toHaveBeenLastCalledWith(saved({ ...DEFAULT_SETTINGS, ratings: { min: 30, max: 1000 } }));
});

test('reset writes DEFAULT_SETTINGS', async () => {
  const set = await renderPopup({ ...DEFAULT_SETTINGS, enabled: false, targetResults: 40 });
  expect(toggle('Sifter').checked).toBe(false);
  expect(field('Target results').value).toBe('40');

  fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }));

  expect(set).toHaveBeenCalledExactlyOnceWith(saved(DEFAULT_SETTINGS));
  expect(toggle('Sifter').checked).toBe(true);
  expect(field('Target results').value).toBe('10');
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

  expect(await screen.findByRole('switch', { name: 'Sifter' })).toBeTruthy();
  expect(field('Target results').value).toBe('10');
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
  expect(screen.getByRole('button', { name: 'Grant access to Amazon' })).toBeTruthy();
});

test('the access banner stays hidden while access is being checked', async () => {
  contains.mockReturnValue(deferred<boolean>().promise);
  await renderPopup();

  expect(contains).toHaveBeenCalled();
  expect(screen.queryByRole('button', { name: 'Grant access to Amazon' })).toBeNull();
});
