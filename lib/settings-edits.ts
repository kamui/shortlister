import { browser } from '#imports';
import { DEFAULT_SETTINGS, type Settings } from './settings-model';

/** storage.sync allows 120 writes a minute, so commits closer together share a write. */
export const WRITE_INTERVAL_MS = 1000;
export const MAX_RETRY_MS = 60_000;

export function retryDelay(failures: number) {
  return Math.min(WRITE_INTERVAL_MS * 2 ** failures, MAX_RETRY_MS);
}

// A rule's switch and its number can be edited independently.
export function flatten({ shortlist, fiveStar, oneStar, ...rest }: Settings) {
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
export type Field = keyof Values;
// Readers in the content script don't need the writer's field list.
export const fields = /* @__PURE__ */ Object.keys(/* @__PURE__ */ flatten(DEFAULT_SETTINGS)) as Field[];
export type Value = Values[Field];
export type Edit = { from: Value; to: Value; baseId?: string | null; follows?: string[] };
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

export const QUEUE_PREFIX = 'settings-edit:';
export type Batch = { owner: string; changes: Edits; time: number; sequence: number };
export const stampKey = (field: string) => 'settingsWrite:' + field;
export const requestSwitches: readonly Field[] = ['enabled', 'ratingBars', 'fiveStar', 'oneStar'];
export const offKey = (field: string) => 'settingsOff:' + field;
/** `legacy` is the value the 0.2.1 settings object gave this field at the time of the write, in today's format. */
export type Stamp = { id: string; owner: string; sequence: number; legacy?: Value; afterOff?: string | null };

// The worker picks a fresh write ID on each retry. The popup submission stays the same.
export const submission = (edit: Pick<Stamp, 'owner' | 'sequence'>) => edit.owner + ':' + edit.sequence;

let sequence = 0;
let lastTime = 0;

// Compared across menus and the worker, so it must keep up through sleep, which `performance.now()` may not.
// Keep adjacent events in one context ordered within a millisecond.
export function eventTime() {
  lastTime = Math.max(lastTime + 0.001, Date.now());
  return lastTime;
}

export function queueEdits(owner: string, changes: Edits) {
  const batch: Batch = { owner, changes, time: eventTime(), sequence: ++sequence };
  const id = QUEUE_PREFIX + crypto.randomUUID();
  return { id, sequence: batch.sequence, send: () => browser.storage.local.set({ [id]: batch }) };
}

export function hasEdits(changes: Edits) {
  return Object.keys(changes).length > 0;
}
