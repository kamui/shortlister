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
  'srl',
]);

export function queryKey({ pathname, search }: { pathname: string; search: string } = location): string {
  const params = [...new URLSearchParams(search)]
    .filter(([name]) => !VOLATILE_PARAMS.has(name) && !/^p[df]_rd_/.test(name))
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return `${pathname.replace(/^\/-\/[^/]+(?=\/)/, '')}?${new URLSearchParams(params)}`;
}

// Different pages share cutoffs but can arrive as separate batches in the same document.
export function viewKey(query = queryKey()): string {
  return query + '#' + (new URLSearchParams(location.search).get('page') || '1');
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

// Page 2 of an autocorrected search links only to the corrected query, so each pause records its whole group
// for resume to reach page 1's original query.
export function setPaused(queries: readonly string[], paused: boolean): void {
  attempt(() => {
    if (paused) for (const query of queries) sessionStorage.setItem(pausedKey(query), JSON.stringify(queries));
    else for (const query of [...queries, ...queries.flatMap(pausedWith)]) sessionStorage.removeItem(pausedKey(query));
  }, undefined);
}

function pausedWith(query: string): string[] {
  return attempt(() => {
    const group: unknown = JSON.parse(sessionStorage.getItem(pausedKey(query)) ?? '[]');
    return Array.isArray(group) ? group.filter((other): other is string => typeof other === 'string') : [];
  }, []);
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

export function writeLock(queries: readonly string[], settings: Settings, { stars, ratings }: Thresholds): void {
  attempt(() => {
    const lock = JSON.stringify({ stars, ratings, settingsKey: settingsKey(settings) });
    for (const query of queries) sessionStorage.setItem(lockKey(query), lock);
  }, undefined);
}
