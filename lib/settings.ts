import { browser } from '#imports';
import { fields, flatten } from './settings-edits';
import { normalizeSettings, type Settings } from './settings-model';

type Stored = Record<string, unknown>;
export const readSettings = () => browser.storage.sync.get(null);

// Existing installs have one settings object. Each field gets its own sync key on its first edit.
// The bars switch has always had its own key, even if a preview build also put it in settings.
export function fromStorage(stored: Stored): Settings {
  return normalizeSettings(stored.settings, stored);
}

export async function loadSettings(): Promise<Settings> {
  return fromStorage(await readSettings());
}

/** Replace all settings, including any fields already stored separately. */
export async function saveSettings(settings: Settings): Promise<void> {
  const next = normalizeSettings(settings);
  const { ratingBars, ...rest } = next;
  const values = flatten(next);
  const stored = await readSettings();
  const replacement: Stored = { settings: rest, ratingBars };
  for (const key of fields) {
    if (key in stored) replacement[key] = values[key];
  }
  await browser.storage.sync.set(replacement);
}

type Changes = Record<string, { oldValue?: unknown; newValue?: unknown }>;

export function watchSettings(cb: (settings: Settings) => void, initial?: Promise<Stored>): () => void {
  return watchChanges((next) => cb(next), initial);
}

export function watchChanges(cb: (settings: Settings, changes: Changes) => void, initial?: Promise<Stored>): () => void {
  let snapshot: Stored | undefined;
  let pending: Changes | undefined;
  let reading = false;
  let stopped = false;

  const apply = (changes: Changes) => {
    for (const key in changes) {
      const value = changes[key]?.newValue;
      if (value == null) delete snapshot![key];
      else snapshot![key] = value;
    }
    cb(fromStorage(snapshot!), changes);
  };

  const seed = (read: Promise<Stored>, retry = true) => {
    reading = true;
    void read.then(
      (stored) => {
        if (stopped) return;
        snapshot = { ...stored };
        if (pending) apply(pending);
        pending = undefined;
      },
      () => {
        reading = false;
        if (!stopped && pending && retry) seed(readSettings(), false);
      },
    );
  };

  const listener = (changes: Changes) => {
    if (snapshot) return apply(changes);
    pending = { ...pending, ...changes };
    if (!reading) seed(readSettings());
  };
  browser.storage.sync.onChanged.addListener(listener);
  if (initial) seed(initial);
  return () => {
    stopped = true;
    browser.storage.sync.onChanged.removeListener(listener);
  };
}
