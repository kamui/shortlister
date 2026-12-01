import { beforeEach, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { loadSettings, saveSettings, watchSettings } from '../lib/settings';
import { DEFAULT_SETTINGS } from '../lib/settings-model';

beforeEach(async () => {
  await fakeBrowser.storage.sync.clear();
});

test('loadSettings returns the defaults when nothing is stored', async () => {
  expect(await loadSettings()).toEqual(DEFAULT_SETTINGS);
});

test('saveSettings then loadSettings returns normalised values', async () => {
  await saveSettings({ ...DEFAULT_SETTINGS, minStars: 4.24, minRatings: 1e9, shortlist: { enabled: true, size: 0 } });
  const expected = { ...DEFAULT_SETTINGS, minStars: 4.2, minRatings: 100000, shortlist: { enabled: true, size: 1 } };

  expect(await fakeBrowser.storage.sync.get('settings')).toEqual({ settings: expected });
  expect(await loadSettings()).toEqual(expected);
});

test('loadSettings keeps the minimums from the old range shape, and the next save drops it', async () => {
  const { minStars: _stars, minRatings: _ratings, ...rest } = DEFAULT_SETTINGS;
  const old = { ...rest, stars: { min: 4.1, max: 4.8 }, ratings: { min: 50, max: 2000 } };
  await fakeBrowser.storage.sync.set({ settings: old });
  const expected = { ...DEFAULT_SETTINGS, minStars: 4.1, minRatings: 50 };

  expect(await loadSettings()).toStrictEqual(expected);

  await saveSettings(await loadSettings());
  expect(await fakeBrowser.storage.sync.get('settings')).toStrictEqual({ settings: expected });
});

test('loadSettings keeps an old Target results as the shortlist size, and the next save drops it', async () => {
  const { shortlist: _shortlist, ...rest } = DEFAULT_SETTINGS;
  await fakeBrowser.storage.sync.set({ settings: { ...rest, targetResults: 25 } });
  const expected = { ...DEFAULT_SETTINGS, shortlist: { enabled: true, size: 25 } };

  expect(await loadSettings()).toStrictEqual(expected);

  await saveSettings(await loadSettings());
  expect(await fakeBrowser.storage.sync.get('settings')).toStrictEqual({ settings: expected });
});

test('loadSettings normalises a raw storage.sync write', async () => {
  await fakeBrowser.storage.sync.set({ settings: { minResults: 999 } });

  expect(await loadSettings()).toEqual({ ...DEFAULT_SETTINGS, minResults: 60 });
});

test('watchSettings fires with normalised values until unwatched', async () => {
  const cb = vi.fn();
  const unwatch = watchSettings(cb);

  await fakeBrowser.storage.sync.set({ settings: { minResults: 999 } });
  expect(cb).toHaveBeenCalledExactlyOnceWith({ ...DEFAULT_SETTINGS, minResults: 60 });

  await fakeBrowser.storage.sync.remove('settings');
  expect(cb).toHaveBeenLastCalledWith(DEFAULT_SETTINGS);

  unwatch();
  await fakeBrowser.storage.sync.set({ settings: { minResults: 1 } });
  expect(cb).toHaveBeenCalledTimes(2);
});
