import { beforeEach, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { loadSettings, readSettings, saveSettings, watchSettings } from '../lib/settings';
import { DEFAULT_SETTINGS, type Settings } from '../lib/settings-model';

const saved = ({ ratingBars, ...settings }: Settings) => ({ settings, ratingBars });

beforeEach(async () => {
  await fakeBrowser.storage.sync.clear();
});

test('loadSettings returns the defaults when nothing is stored', async () => {
  expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
});

test('reads and sync changes take the bars preference only from its own key', async () => {
  const cb = vi.fn();
  const unwatch = watchSettings(cb, readSettings());
  await fakeBrowser.storage.sync.set({ settings: { ratingBars: false, minResults: 5 } });
  const expected = { ...DEFAULT_SETTINGS, minResults: 5 };
  expect(await loadSettings()).toEqual(expected);
  expect(cb).toHaveBeenLastCalledWith(expected);
  unwatch();
});

test('an older browser can change a setting without turning the bars back on', async () => {
  const optedOut = {
    ...DEFAULT_SETTINGS,
    fiveStar: { ...DEFAULT_SETTINGS.fiveStar, enabled: false },
    oneStar: { ...DEFAULT_SETTINGS.oneStar, enabled: false },
    ratingBars: false,
  };
  await saveSettings(optedOut);
  const cb = vi.fn();
  const unwatch = watchSettings(cb);
  const { ratingBars, ...settings } = optedOut;
  await fakeBrowser.storage.sync.set({ settings: { ...settings, minResults: 7 } });
  const expected = { ...settings, minResults: 7, ratingBars };
  expect(await loadSettings()).toEqual(expected);
  expect(cb).toHaveBeenCalledExactlyOnceWith(expected);

  await fakeBrowser.storage.sync.set({ ratingBars: true });
  await vi.waitFor(() => expect(cb).toHaveBeenLastCalledWith({ ...expected, ratingBars: true }));
  unwatch();
});

test('a late read of one sync change cannot undo a newer opt-out', async () => {
  const cb = vi.fn();
  const unwatch = watchSettings(cb);
  const read = Promise.withResolvers<Record<string, unknown>>();
  const get = vi.spyOn(fakeBrowser.storage.sync, 'get').mockImplementationOnce(() => read.promise);
  await fakeBrowser.storage.sync.set({ settings: { minResults: 1 } });
  await saveSettings({ ...DEFAULT_SETTINGS, ratingBars: false });
  read.resolve({ settings: { minResults: 1 }, ratingBars: true });
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(cb).toHaveBeenCalledExactlyOnceWith({ ...DEFAULT_SETTINGS, ratingBars: false });
  unwatch();
  get.mockRestore();
});

test('a single-key change wins over an older initial snapshot and removal restores the default', async () => {
  const initial = Promise.withResolvers<Record<string, unknown>>();
  const cb = vi.fn();
  const unwatch = watchSettings(cb, initial.promise);
  await fakeBrowser.storage.sync.set({ ratingBars: false });
  const snapshot = { ...DEFAULT_SETTINGS, minResults: 5 };
  initial.resolve(saved(snapshot));
  await initial.promise;
  expect(cb).toHaveBeenCalledExactlyOnceWith({ ...snapshot, ratingBars: false });

  await fakeBrowser.storage.sync.remove('ratingBars');
  expect(cb).toHaveBeenLastCalledWith(snapshot);
  unwatch();
});

test('saveSettings then loadSettings returns normalised values', async () => {
  await saveSettings({ ...DEFAULT_SETTINGS, minStars: 4.24, minRatings: 1e9, shortlist: { enabled: true, size: 0 } });
  const expected = { ...DEFAULT_SETTINGS, minStars: 4.2, minRatings: 100000, shortlist: { enabled: true, size: 1 } };

  expect(await fakeBrowser.storage.sync.get(null)).toEqual(saved(expected));
  expect(await loadSettings()).toEqual(expected);
});

test('loadSettings keeps the minimums from the old range shape, and the next save drops it', async () => {
  const { minStars: _stars, minRatings: _ratings, ...rest } = DEFAULT_SETTINGS;
  const old = { ...rest, stars: { min: 4.1, max: 4.8 }, ratings: { min: 50, max: 2000 } };
  await fakeBrowser.storage.sync.set({ settings: old });
  const expected = { ...DEFAULT_SETTINGS, minStars: 4.1, minRatings: 50 };

  expect(await loadSettings()).toStrictEqual(expected);

  await saveSettings(await loadSettings());
  expect(await fakeBrowser.storage.sync.get(null)).toStrictEqual(saved(expected));
});

test('loadSettings keeps an old Target results as the shortlist size, and the next save drops it', async () => {
  const { shortlist: _shortlist, ...rest } = DEFAULT_SETTINGS;
  await fakeBrowser.storage.sync.set({ settings: { ...rest, targetResults: 25 } });
  const expected = { ...DEFAULT_SETTINGS, shortlist: { enabled: true, size: 25 } };

  expect(await loadSettings()).toStrictEqual(expected);

  await saveSettings(await loadSettings());
  expect(await fakeBrowser.storage.sync.get(null)).toStrictEqual(saved(expected));
});

test('loadSettings normalises a raw storage.sync write', async () => {
  await fakeBrowser.storage.sync.set({ settings: { minResults: 999 } });

  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, minResults: 60 });
});

test('watchSettings fires with normalised values until unwatched', async () => {
  const cb = vi.fn();
  const unwatch = watchSettings(cb);

  await fakeBrowser.storage.sync.set({ settings: { minResults: 999 } });
  await vi.waitFor(() => expect(cb).toHaveBeenCalledExactlyOnceWith({ ...DEFAULT_SETTINGS, minResults: 60 }));

  await fakeBrowser.storage.sync.remove('settings');
  await vi.waitFor(() => expect(cb).toHaveBeenLastCalledWith(DEFAULT_SETTINGS));

  unwatch();
  await fakeBrowser.storage.sync.set({ settings: { minResults: 1 } });
  expect(cb).toHaveBeenCalledTimes(2);
});

test('separate keys override only their own legacy fields, and a full save can replace them', async () => {
  const old = { ...DEFAULT_SETTINGS, fiveStar: { enabled: true, minPct: 60 }, minResults: 7 };
  await fakeBrowser.storage.sync.set({ ...saved(old), fiveStar: false, minResults: 9 });
  expect(await loadSettings()).toEqual({ ...old, fiveStar: { enabled: false, minPct: 60 }, minResults: 9 });
  await fakeBrowser.storage.sync.set({ settings: { ...old, fiveStar: { enabled: true, minPct: 80 } } });
  expect(await loadSettings()).toEqual({ ...old, fiveStar: { enabled: false, minPct: 80 }, minResults: 9 });
  await saveSettings(DEFAULT_SETTINGS);
  expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
});
