import { browser } from '#imports';
import { normalizeSettings, type Settings } from './settings-model';

const KEY = 'settings';

export async function loadSettings(): Promise<Settings> {
  return normalizeSettings((await browser.storage.sync.get(KEY))[KEY]);
}

/** Writes immediately; `storage.sync` allows 120 writes a minute, so frequent callers must batch. */
export async function saveSettings(settings: Settings): Promise<void> {
  await browser.storage.sync.set({ [KEY]: normalizeSettings(settings) });
}

export function watchSettings(cb: (settings: Settings) => void): () => void {
  const listener = (changes: Record<string, { newValue?: unknown }>) => {
    if (KEY in changes) cb(normalizeSettings(changes[KEY]?.newValue));
  };
  browser.storage.sync.onChanged.addListener(listener);
  return () => browser.storage.sync.onChanged.removeListener(listener);
}
