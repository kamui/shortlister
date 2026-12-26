import { browser } from '#imports';
import { DEFAULT_SETTINGS, normalizeSettings, type Settings } from './settings-model';

// Older versions replace the whole settings object on every save. Keep the opt-out where they can't erase it.
const KEY = 'settings';
const BARS = 'ratingBars';

function fromStorage(raw: unknown, ratingBars: unknown): Settings {
  const settings = normalizeSettings(raw);
  settings.ratingBars = typeof ratingBars === 'boolean' ? ratingBars : DEFAULT_SETTINGS.ratingBars;
  return settings;
}

export async function loadSettings(): Promise<Settings> {
  const stored = await browser.storage.sync.get([KEY, BARS]);
  return fromStorage(stored[KEY], stored[BARS]);
}

export type SettingsKey = typeof KEY | typeof BARS;

export function changedKeys(next: Settings, previous?: Settings): Set<SettingsKey> {
  if (!previous) return new Set([KEY, BARS]);
  const { ratingBars, ...rest } = next;
  const { ratingBars: previousBars, ...previousRest } = previous;
  const keys = new Set<SettingsKey>();
  if (JSON.stringify(previousRest) !== JSON.stringify(rest)) keys.add(KEY);
  if (previousBars !== ratingBars) keys.add(BARS);
  return keys;
}

/** Writes immediately; `storage.sync` allows 120 writes a minute, so frequent callers must batch. */
export async function saveSettings(settings: Settings, keys = changedKeys(settings)): Promise<void> {
  const { ratingBars, ...rest } = normalizeSettings(settings);
  const update: Record<string, unknown> = {};
  if (keys.has(KEY)) update[KEY] = rest;
  if (keys.has(BARS)) update[BARS] = ratingBars;
  await browser.storage.sync.set(update);
}

type Changes = Record<string, { newValue?: unknown }>;

export function watchSettings(cb: (settings: Settings) => void, initial?: Promise<Settings>): () => void {
  let snapshot: Settings | undefined;
  let pending: Changes | undefined;
  let reading = false;
  let stopped = false;

  const apply = (changes: Changes) => {
    const raw = KEY in changes ? changes[KEY]?.newValue : snapshot;
    const bars = BARS in changes ? changes[BARS]?.newValue : snapshot?.ratingBars;
    snapshot = fromStorage(raw, bars);
    cb(snapshot);
  };

  // A change can arrive before the initial read. Keep it even if the read returns an older value.
  const seed = (read: Promise<Settings>, retry = true) => {
    reading = true;
    void read.then(
      (settings) => {
        if (stopped || snapshot) return;
        snapshot = settings;
        if (pending) apply(pending);
        pending = undefined;
      },
      () => {
        reading = false;
        if (!stopped && !snapshot && pending && retry) seed(loadSettings(), false);
      },
    );
  };

  const listener = (changes: Changes) => {
    if (!(KEY in changes || BARS in changes)) return;
    if (snapshot) return apply(changes);
    pending = { ...pending, ...changes };
    if (KEY in pending && BARS in pending) apply(pending);
    else if (!reading) seed(loadSettings());
  };
  browser.storage.sync.onChanged.addListener(listener);
  if (initial) seed(initial);
  return () => {
    stopped = true;
    browser.storage.sync.onChanged.removeListener(listener);
  };
}
