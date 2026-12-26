import { browser, defineBackground } from '#imports';
import { clearBreakdownCache } from '../lib/breakdown';
import { loadSettings, watchSettings } from '../lib/settings';
import { listenForSettingsEdits } from '../lib/settings-writer';
import { usesBreakdowns, type Settings } from '../lib/settings-model';

// Only a search page that loads breakdowns prunes the cache, so with both filters and the rating bars off the background
// is what deletes it: after a change from the popup or browser sync, after an update for anyone who turned them off
// before, and at browser start for a check that finished after they went off.
export default defineBackground(() => {
  const clearIfUnused = (settings: Settings) => {
    if (!usesBreakdowns(settings)) void clearBreakdownCache().catch(() => {});
  };
  const check = () => void loadSettings().catch(loadSettings).then(clearIfUnused, () => {});
  listenForSettingsEdits();
  watchSettings(clearIfUnused);
  browser.runtime.onInstalled.addListener(check);
  browser.runtime.onStartup.addListener(check);
});
