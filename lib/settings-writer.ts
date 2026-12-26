import { browser } from '#imports';
import { fromStorage, readRaw, PROGRESS, watchChanges } from './settings';
import {
  edits, fields, flatten, hasEdits, QUEUE_PREFIX, retryDelay, type Batch, type Edit, type Field, type Stamp,
} from './settings-edits';

type Pending = Edit & { owner: string };
type Queue = Partial<Record<Field, Pending>>;
type Progress = {
  batches: string[];
  pending: Queue;
  guard?: { id: string; values: Record<string, boolean | number> };
};

// Each popup hands off immutable batches. The worker keeps a checkpoint of what is left, including
// corrections to an overlapping write, so a restart doesn't replay the whole history of a switch.
export function listenForSettingsEdits() {
  const arrivals = new Map<string, Batch>();
  const pending: Queue = {};
  const batches = new Set<string>();
  let ready = false;
  let busy = false;
  let changedDuringRead = false;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let flight: { id: string; sent: Queue; confirm: () => void } | undefined;
  let guard: Progress['guard'];
  let checkpoint = Promise.resolve();

  const persist = () => {
    const state: Progress = { pending, batches: [...batches], guard };
    checkpoint = browser.storage.local.set({ [PROGRESS]: structuredClone(state) });
    void checkpoint.catch(() => {});
  };

  const enqueue = (id: string, batch: Batch) => {
    if (batches.has(id)) return;
    batches.add(id);
    for (const key of fields) {
      const edit = batch.changes[key];
      if (edit) pending[key] = { owner: batch.owner, from: pending[key]?.from ?? edit.from, to: edit.to };
    }
  };

  watchChanges((next, changes, raw) => {
    if (!batches.size) return;
    changedDuringRead = true;
    const stamp = changes.settingsWrite?.newValue as Stamp | undefined;
    if (flight && stamp?.id === flight.id) {
      // Only this write's stamp confirms it. A matching value alone could be a sync from elsewhere.
      for (const key of fields) {
        const sent = flight.sent[key];
        if (!sent) continue;
        const newer = pending[key];
        const synced = guard?.id === flight.id ? guard.values[key] : undefined;
        if (newer && newer !== sent) newer.from = sent.to;
        else if (synced !== undefined && synced !== sent.to) pending[key] = { ...sent, from: sent.to, to: synced };
        else delete pending[key];
      }
      if (guard?.id !== flight.id) guard = undefined;
      flight.confirm();
      flight = undefined;
      persist();
      return;
    }

    const before = { ...raw };
    for (const key in changes) {
      const old = changes[key]?.oldValue;
      if (old == null) delete before[key];
      else before[key] = old;
    }
    const synced = edits(fromStorage(before), next);
    for (const key of fields) {
      const change = synced[key];
      if (!change) continue;
      if (flight?.sent[key]) {
        if (guard?.id !== flight.id) guard = { id: flight.id, values: {} };
        guard.values[key] = change.to;
      } else if (guard) delete guard.values[key];
      delete pending[key];
    }
    persist();
    if (!hasEdits(pending)) {
      clearTimeout(retry);
      retry = undefined;
      void drain();
    }
  }, readRaw());

  const backoff = (task: () => void) => {
    retry = setTimeout(() => {
      retry = undefined;
      task();
    }, retryDelay(++failures));
  };

  const drain = async () => {
    if (!ready || busy || retry !== undefined || !batches.size) return;
    busy = true;
    try {
      while (hasEdits(pending)) {
        changedDuringRead = false;
        const stored = flatten(fromStorage(await readRaw()));
        if (changedDuringRead) continue;
        const stamp: Stamp = { id: crypto.randomUUID(), owners: {} };
        const values: Record<string, number | boolean> = {};
        for (const key of fields) {
          const edit = pending[key];
          if (!edit) continue;
          if (stored[key] !== edit.from || stored[key] === edit.to) {
            delete pending[key];
            continue;
          }
          values[key] = edit.to;
          stamp.owners[key] = edit.owner;
        }
        if (!hasEdits(pending)) break;
        // Wait for both signals. Their order varies between browsers.
        let confirm!: () => void;
        const echoed = new Promise<void>((resolve) => { confirm = resolve; });
        flight = { id: stamp.id, sent: { ...pending }, confirm };
        await browser.storage.sync.set({ ...values, settingsWrite: stamp });
        await echoed;
        await checkpoint;
        failures = 0;
      }
      const done = [...batches];
      await browser.storage.local.remove([...done, PROGRESS]);
      for (const id of done) batches.delete(id);
      failures = 0;
    } catch {
      persist();
      backoff(drain);
    } finally {
      flight = undefined;
      busy = false;
      if (batches.size && !retry) void drain();
    }
  };

  browser.storage.local.onChanged.addListener((changes) => {
    for (const [id, change] of Object.entries(changes)) {
      if (!id.startsWith(QUEUE_PREFIX) || !change.newValue) continue;
      const batch = change.newValue as Batch;
      if (ready) enqueue(id, batch);
      else arrivals.set(id, batch);
    }
    void drain();
  });

  const recover = async () => {
    try {
      const local = await browser.storage.local.get(null);
      const progress = local[PROGRESS] as Progress | undefined;
      if (progress) {
        for (const id of progress.batches) batches.add(id);
        Object.assign(pending, progress.pending);
        guard = progress.guard;
        if (guard) {
          const raw = await readRaw();
          const stamp = raw.settingsWrite as Stamp | undefined;
          if (stamp?.id === guard.id) {
            const stored = flatten(fromStorage(raw));
            for (const key of fields) {
              const to = guard.values[key];
              if (to !== undefined && !pending[key]) {
                pending[key] = { from: stored[key], to, owner: stamp.owners[key] ?? '' };
              }
            }
          }
        }
      }
      const entries = Object.entries(local).filter(([id]) => id.startsWith(QUEUE_PREFIX)) as [string, Batch][];
      entries.sort(([, a], [, b]) => a.time - b.time || a.sequence - b.sequence);
      for (const [id, batch] of entries) enqueue(id, batch);
      for (const [id, batch] of arrivals) enqueue(id, batch);
      arrivals.clear();
      ready = true;
      void drain();
    } catch {
      backoff(recover);
    }
  };
  void recover();
}
