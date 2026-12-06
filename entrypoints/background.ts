import { browser, defineBackground } from '#imports';
import { clearBreakdownCache } from '../lib/breakdown';
import { loadSettings, watchSettings } from '../lib/settings';
import type { Settings } from '../lib/settings-model';

// Only a filtered search page prunes the cache, so with both filters off the background is what deletes it: after a
// change from the popup or browser sync, after an update for anyone who turned them off before, and at browser start
// for a check that finished after they went off.
export default defineBackground(() => {
  const clearIfFiltersOff = (settings: Settings) => {
    if (!settings.fiveStar.enabled && !settings.oneStar.enabled) void clearBreakdownCache().catch(() => {});
  };
  const check = () => void loadSettings().then(clearIfFiltersOff, () => {});
  watchSettings(clearIfFiltersOff);
  browser.runtime.onInstalled.addListener(check);
  browser.runtime.onStartup.addListener(check);
});
