import type { Settings } from '../../lib/settings-model';
import type { Thresholds } from '../../lib/sift';

const VOLATILE_PARAMS = new Set([
  'page',
  'ref',
  'qid',
  'crid',
  'sprefix',
  'xpid',
  'dib',
  'dib_tag',
  '_encoding',
  'content-id',
  'ds',
]);

export function queryKey({ pathname, search }: { pathname: string; search: string }): string {
  const params = [...new URLSearchParams(search)]
    .filter(([name]) => !VOLATILE_PARAMS.has(name) && !/^p[df]_rd_/.test(name))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${pathname.replace(/^\/-\/[^/]+(?=\/)/, '')}?${new URLSearchParams(params)}`;
}

const pausedKey = (query: string) => `shortlister:paused:${query}`;
const lockKey = (query: string) => `shortlister:thresholds:${query}`;
const settingsKey = (s: Settings) =>
  JSON.stringify([s.minStars, s.minRatings, s.shortlist.enabled, s.shortlist.size, s.hideSponsored]);

// sessionStorage throws when the browser blocks site data; Shortlister then behaves as unpaused and unlocked.
function attempt<T>(read: () => T, fallback: T): T {
  try {
    return read();
  } catch {
    return fallback;
  }
}

export function isPaused(query: string): boolean {
  return attempt(() => sessionStorage.getItem(pausedKey(query)) !== null, false);
}

export function setPaused(query: string, paused: boolean): void {
  attempt(() => {
    if (paused) sessionStorage.setItem(pausedKey(query), '1');
    else sessionStorage.removeItem(pausedKey(query));
  }, undefined);
}

export function readLock(query: string, settings: Settings): Thresholds | undefined {
  return attempt(() => {
    const lock: unknown = JSON.parse(sessionStorage.getItem(lockKey(query)) ?? 'null');
    if (typeof lock !== 'object' || lock === null) return undefined;
    const { stars, ratings, settingsKey: key } = lock as Record<string, unknown>;
    if (key !== settingsKey(settings) || typeof stars !== 'number' || typeof ratings !== 'number') return undefined;
    return { stars, ratings };
  }, undefined);
}

export function writeLock(query: string, settings: Settings, { stars, ratings }: Thresholds): void {
  attempt(() => {
    sessionStorage.setItem(lockKey(query), JSON.stringify({ stars, ratings, settingsKey: settingsKey(settings) }));
  }, undefined);
}
