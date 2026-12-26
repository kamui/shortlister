import { browser } from '#imports';
import { fields, flatten, offKey, requestSwitches, stampKey, type Stamp } from './settings-edits';
import { normalizeSettings, type Settings } from './settings-model';

type Stored = Record<string, unknown>;
export const readRaw = () => browser.storage.sync.get(null);
export const PROGRESS = 'settings-progress';

// An opt-out can wait on a setting which has never had its own key or write ID.
export type Guard = Record<string, { id?: string; written?: number | boolean; value: number | boolean }>;
type Progress = { guard?: Guard };

export async function readSettings(): Promise<Stored> {
  const read = () => browser.storage.local.get(PROGRESS);
  const [raw, local] = await Promise.all([readRaw(), read().catch(read)]);
  return { ...raw, ...local };
}

// Untouched keys fall back to the legacy settings object. A correction hides only the exact
// write which displaced a newer preference, including while the worker is waiting to retry.
export function fromStorage(stored: Stored): Settings {
  const guard = (stored[PROGRESS] as Progress | undefined)?.guard;
  const visible = { ...stored };
  // Enables name the opt-out they saw. An older enable cannot overwrite the separate
  // opt-out key, even on another browser where the local correction is unavailable.
  for (const key of requestSwitches) {
    const off = stored[offKey(key)];
    if (off && (stored[stampKey(key)] as Stamp | undefined)?.afterOff !== off) visible[key] = false;
  }
  for (const key in guard) {
    const correction = guard[key]!;
    if ((stored[stampKey(key)] as Stamp | undefined)?.id === correction.id && stored[key] === correction.written) {
      visible[key] = correction.value;
    }
  }
  return normalizeSettings(stored.settings, visible);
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
  for (const key of requestSwitches) {
    if (offKey(key) in stored) replacement[offKey(key)] = null;
  }
  await browser.storage.sync.set(replacement);
}

export type Changes = Record<string, { oldValue?: unknown; newValue?: unknown }>;

export function watchSettings(cb: (settings: Settings) => void, initial?: Promise<Stored>): () => void {
  return watchVisible((next) => cb(next), initial);
}

export function watchVisible(cb: (settings: Settings, changes: Changes, snapshot: Stored) => void, initial?: Promise<Stored>): () => void {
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
    cb(fromStorage(snapshot!), changes, snapshot!);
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
  // A correction can end without another sync event when the latest choice is already stored.
  const update = (changes: Changes) => {
    const change = changes[PROGRESS];
    if ((change?.oldValue as Progress)?.guard || (change?.newValue as Progress)?.guard) {
      listener({ [PROGRESS]: change! });
    }
  };
  browser.storage.local.onChanged.addListener(update);
  browser.storage.sync.onChanged.addListener(listener);
  if (initial) seed(initial);
  return () => {
    stopped = true;
    browser.storage.local.onChanged.removeListener(update);
    browser.storage.sync.onChanged.removeListener(listener);
  };
}
