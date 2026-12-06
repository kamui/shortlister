import { beforeEach, expect, test } from 'vitest';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import background from '../entrypoints/background';
import { DEFAULT_SETTINGS, type Settings } from '../lib/settings-model';

const CACHED = { 'bd:www.amazon.com:B1': { at: 1, fiveStarPct: 70, oneStarPct: 5 }, 'bd:prunedAt': 1 };
const BOTH_OFF: Settings = {
  ...DEFAULT_SETTINGS,
  fiveStar: { ...DEFAULT_SETTINGS.fiveStar, enabled: false },
  oneStar: { ...DEFAULT_SETTINGS.oneStar, enabled: false },
};

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
const cached = async () => Object.keys(await fakeBrowser.storage.local.get(null)).sort();

beforeEach(async () => {
  fakeBrowser.reset();
  await fakeBrowser.storage.local.set(CACHED);
});

test('turning both breakdown filters off deletes the cache', async () => {
  background.main();
  await fakeBrowser.storage.sync.set({ settings: { ...BOTH_OFF, oneStar: DEFAULT_SETTINGS.oneStar } });
  await flush();
  expect(await cached()).toEqual(Object.keys(CACHED).sort());

  await fakeBrowser.storage.sync.set({ settings: BOTH_OFF });
  await flush();
  expect(await cached()).toEqual([]);
});

test.each(['onInstalled', 'onStartup'] as const)('%s deletes the cache when both filters are already off', async (event) => {
  await fakeBrowser.storage.sync.set({ settings: BOTH_OFF });
  background.main();
  await fakeBrowser.runtime[event].trigger({ reason: 'update', previousVersion: '0.2.0' });
  await flush();
  expect(await cached()).toEqual([]);
});

test('keeps the cache at start-up while a filter is on', async () => {
  background.main();
  await fakeBrowser.runtime.onStartup.trigger();
  await flush();
  expect(await cached()).toEqual(Object.keys(CACHED).sort());
});
