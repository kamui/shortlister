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
  await saveSettings({ ...DEFAULT_SETTINGS, stars: { min: 9, max: 4.24 }, targetResults: 0 });
  const expected = { ...DEFAULT_SETTINGS, stars: { min: 4.2, max: 5 }, targetResults: 1 };

  expect(await fakeBrowser.storage.sync.get('settings')).toEqual({ settings: expected });
  expect(await loadSettings()).toEqual(expected);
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
