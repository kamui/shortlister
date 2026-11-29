import { cleanup, fireEvent, render, screen, waitFor } from '@solidjs/testing-library';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { App, TYPING_DEBOUNCE_MS } from '../entrypoints/popup/App';
import { hostPermissions } from '../lib/amazon-domains';
import { DEFAULT_SETTINGS, type Settings } from '../lib/settings-model';

let contains: ReturnType<typeof vi.fn<(permissions: { origins: string[] }) => Promise<boolean>>>;
let request: ReturnType<typeof vi.fn<(permissions: { origins: string[] }) => Promise<boolean>>>;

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

async function renderPopup(stored?: Settings) {
  if (stored) await fakeBrowser.storage.sync.set({ settings: stored });
  const set = vi.spyOn(fakeBrowser.storage.sync, 'set');
  render(() => <App />);
  await screen.findByRole('switch', { name: 'Filter search results' });
  return set;
}

const field = (name: string) => screen.getByRole<HTMLInputElement>('spinbutton', { name });
const toggle = (name: string) => screen.getByRole<HTMLInputElement>('switch', { name });
const saved = (settings: Settings) => ({ settings });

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

test('a change event persists immediately and shows the normalised values', async () => {
  const set = await renderPopup();

  fireEvent.change(field('Lowest star rating'), { target: { value: '4.84' } });

  expect(set).toHaveBeenCalledExactlyOnceWith(saved({ ...DEFAULT_SETTINGS, stars: { min: 4.6, max: 4.8 } }));
  expect(field('Lowest star rating').value).toBe('4.6');
  expect(field('Highest star rating').value).toBe('4.8');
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

test('reset writes DEFAULT_SETTINGS', async () => {
  const set = await renderPopup({ ...DEFAULT_SETTINGS, enabled: false, targetResults: 40 });
  expect(toggle('Filter search results').checked).toBe(false);
  expect(field('Target results').value).toBe('40');

  fireEvent.click(screen.getByRole('button', { name: 'Reset to defaults' }));

  expect(set).toHaveBeenCalledExactlyOnceWith(saved(DEFAULT_SETTINGS));
  expect(toggle('Filter search results').checked).toBe(true);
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

test('the access banner shows when host access is missing and requests it on click', async () => {
  contains.mockResolvedValue(false);
  await renderPopup();

  const grant = await screen.findByRole('button', { name: 'Grant access to Amazon' });
  expect(contains).toHaveBeenCalledWith({ origins: hostPermissions() });

  fireEvent.click(grant);

  expect(request).toHaveBeenCalledExactlyOnceWith({ origins: hostPermissions() });
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Grant access to Amazon' })).toBeNull());
});

test('the access banner stays hidden when host access is granted', async () => {
  await renderPopup();

  await waitFor(() => expect(contains).toHaveBeenCalled());
  expect(screen.queryByRole('button', { name: 'Grant access to Amazon' })).toBeNull();
});
