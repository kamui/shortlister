import { browser } from '#imports';
import { DEFAULT_SETTINGS, type Settings } from './settings-model';

/** storage.sync allows 120 writes a minute, so commits closer together share a write. */
export const WRITE_INTERVAL_MS = 1000;
export const MAX_RETRY_MS = 60_000;

export function retryDelay(failures: number) {
  return Math.min(WRITE_INTERVAL_MS * 2 ** failures, MAX_RETRY_MS);
}

// A rule's switch and its number can be edited independently.
function flatten({ shortlist, fiveStar, oneStar, ...rest }: Settings) {
  return {
    ...rest,
    shortlist: shortlist.enabled,
    size: shortlist.size,
    fiveStar: fiveStar.enabled,
    minPct: fiveStar.minPct,
    oneStar: oneStar.enabled,
    maxPct: oneStar.maxPct,
  };
}

type Values = ReturnType<typeof flatten>;
type Field = keyof Values;
export const fields = Object.keys(flatten(DEFAULT_SETTINGS)) as Field[];
type Edit = { from: number | boolean; to: number | boolean };
export type Edits = Partial<Record<Field, Edit>>;

export function edits(before: Settings, after: Settings): Edits {
  const from = flatten(before);
  const to = flatten(after);
  const changes: Edits = {};
  for (const key of fields) {
    if (from[key] !== to[key]) changes[key] = { from: from[key], to: to[key] };
  }
  return changes;
}

export function apply(settings: Settings, changes: Edits): Settings {
  const values = flatten(settings);
  for (const key of fields) {
    const change = changes[key];
    if (change) Object.assign(values, { [key]: change.to });
  }
  const { shortlist, size, fiveStar, minPct, oneStar, maxPct, ...rest } = values;
  return {
    ...rest,
    shortlist: { enabled: shortlist, size },
    fiveStar: { enabled: fiveStar, minPct },
    oneStar: { enabled: oneStar, maxPct },
  };
}

export async function sendEdits(changes: Edits): Promise<void> {
  await browser.runtime.sendMessage({ type: 'save-settings', changes });
}

export function hasEdits(changes: Edits) {
  return Object.keys(changes).length > 0;
}
