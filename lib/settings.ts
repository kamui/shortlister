import { storage } from '#imports';
import { normalizeSettings, type Settings } from './settings-model';

const item = storage.defineItem<unknown>('sync:settings');

export async function loadSettings(): Promise<Settings> {
  return normalizeSettings(await item.getValue());
}

/** Writes immediately; `storage.sync` allows 120 writes a minute, so frequent callers must batch. */
export async function saveSettings(settings: Settings): Promise<void> {
  await item.setValue(normalizeSettings(settings));
}

export function watchSettings(cb: (settings: Settings) => void): () => void {
  return item.watch((value) => cb(normalizeSettings(value)));
}
