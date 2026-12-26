import { beforeEach, expect, test, vi } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import background from '../entrypoints/background';
import { saveSettings } from '../lib/settings';
import { DEFAULT_SETTINGS, type Settings } from '../lib/settings-model';

const CACHED = { 'bd:www.amazon.com:B1': { at: 1, fiveStarPct: 70, oneStarPct: 5, middlePcts: null }, 'bd:prunedAt': 1 };
const ALL_OFF: Settings = {
  ...DEFAULT_SETTINGS,
  fiveStar: { ...DEFAULT_SETTINGS.fiveStar, enabled: false },
  oneStar: { ...DEFAULT_SETTINGS.oneStar, enabled: false },
  ratingBars: false,
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const cached = async () => Object.keys(await fakeBrowser.storage.local.get(null)).sort();

beforeEach(async () => {
  fakeBrowser.reset();
  await fakeBrowser.storage.local.set(CACHED);
});

test('turning off the last of both breakdown filters and the rating bars deletes the cache', async () => {
  background.main();
  for (const stillOn of [{ oneStar: DEFAULT_SETTINGS.oneStar }, { ratingBars: true }]) {
    await saveSettings({ ...ALL_OFF, ...stillOn });
    await flush();
    expect(await cached()).toEqual(Object.keys(CACHED).sort());
  }

  await saveSettings(ALL_OFF);
  await flush();
  expect(await cached()).toEqual([]);
});

test('a cold background retries a failed read when only the bars switch syncs', async () => {
  await saveSettings({ ...ALL_OFF, ratingBars: true });
  background.main();
  const get = vi.spyOn(fakeBrowser.storage.sync, 'get').mockRejectedValueOnce(new Error('storage unavailable'));
  try {
    await fakeBrowser.storage.sync.set({ ratingBars: false });
    await flush();
    expect(await cached()).toEqual([]);
  } finally {
    get.mockRestore();
  }
});

test.each(['onInstalled', 'onStartup'] as const)('%s deletes the cache when nothing needs it', async (event) => {
  await saveSettings(ALL_OFF);
  background.main();
  await fakeBrowser.runtime[event].trigger({ reason: 'update', previousVersion: '0.2.0' });
  await flush();
  expect(await cached()).toEqual([]);
});

test('keeps the cache at start-up with the default settings', async () => {
  background.main();
  await fakeBrowser.runtime.onStartup.trigger();
  await flush();
  expect(await cached()).toEqual(Object.keys(CACHED).sort());
});
