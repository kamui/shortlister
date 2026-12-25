import { browser } from '#imports';
import { normalizeSettings, type Settings } from './settings-model';

// Older versions replace the whole settings object on every save. Keep the opt-out where they can't erase it.
const KEY = 'settings';
const BARS = 'ratingBars';

function fromStorage(raw: unknown, ratingBars: unknown): Settings {
  const settings = normalizeSettings(raw);
  if (typeof ratingBars === 'boolean') settings.ratingBars = ratingBars;
  return settings;
}

export async function loadSettings(): Promise<Settings> {
  const stored = await browser.storage.sync.get([KEY, BARS]);
  return fromStorage(stored[KEY], stored[BARS]);
}

/** Writes immediately; `storage.sync` allows 120 writes a minute, so frequent callers must batch. */
export async function saveSettings(settings: Settings): Promise<void> {
  const { ratingBars, ...rest } = normalizeSettings(settings);
  await browser.storage.sync.set({ [KEY]: rest, [BARS]: ratingBars });
}

export function watchSettings(cb: (settings: Settings) => void): () => void {
  let revision = 0;
  const listener = (changes: Record<string, { newValue?: unknown }>) => {
    if (!(KEY in changes || BARS in changes)) return;
    const current = ++revision;
    if (KEY in changes && BARS in changes) {
      cb(fromStorage(changes[KEY]?.newValue, changes[BARS]?.newValue));
      return;
    }
    // Sync can deliver just one key. Read both and ignore a read overtaken by another change.
    void loadSettings().then(
      (settings) => {
        if (current === revision) cb(settings);
      },
      () => {},
    );
  };
  browser.storage.sync.onChanged.addListener(listener);
  return () => {
    revision++;
    browser.storage.sync.onChanged.removeListener(listener);
  };
}
