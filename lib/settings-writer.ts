import { browser } from '#imports';
import { fromStorage, readRaw, PROGRESS } from './settings';
import {
  edits, eventTime, fields, flatten, hasEdits, QUEUE_PREFIX, retryDelay, type Batch, type Edit, type Field, type Stamp,
} from './settings-edits';

type Pending = Edit & Pick<Batch, 'owner' | 'sequence'>;
type Queue = Partial<Record<Field, Pending>>;
type Progress = {
  batches: string[];
  pending: Queue;
  sending?: { id: string; sent: Queue };
  guard?: { id: string; values: Record<string, boolean | number>; written: Record<string, boolean | number> };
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
  let raw: Record<string, unknown> = {};
  const revisions: Partial<Record<Field, number>> = {};

  const persist = () => {
    const sending = flight && { id: flight.id, sent: flight.sent };
    const state: Progress = { pending, batches: [...batches], guard, sending };
    checkpoint = browser.storage.local.set({ [PROGRESS]: structuredClone(state) });
    void checkpoint.catch(() => {});
  };

  const enqueue = (id: string, batch: Batch) => {
    if (batches.has(id)) return;
    batches.add(id);
    for (const key of fields) {
      const edit = batch.changes[key];
      if (!edit || (revisions[key] ?? 0) > batch.time) continue;
      revisions[key] = batch.time;
      pending[key] = {
        owner: batch.owner, sequence: batch.sequence,
        from: pending[key]?.from ?? edit.from, to: edit.to,
      };
    }
  };

  const confirm = (id: string, sent: Queue) => {
    for (const key of fields) {
      const edit = sent[key];
      if (!edit) continue;
      const newer = pending[key];
      const synced = guard?.id === id ? guard.values[key] : undefined;
      if (newer && (newer.owner !== edit.owner || newer.sequence !== edit.sequence)) newer.from = edit.to;
      else if (synced !== undefined && synced !== edit.to) pending[key] = { ...edit, from: edit.to, to: synced };
      else delete pending[key];
    }
    if (guard?.id !== id) guard = undefined;
  };

  // Never coalesce the writer's own notifications, even while the initial read is pending.
  browser.storage.sync.onChanged.addListener((changes) => {
    changedDuringRead = true;
    if (!ready) {
      for (const key in changes) raw[key] = changes[key]?.oldValue;
    }
    const before = fromStorage(raw);
    for (const key in changes) {
      const value = changes[key]?.newValue;
      if (value == null) delete raw[key];
      else raw[key] = value;
    }
    const stamp = changes.settingsWrite?.newValue as Stamp | undefined;
    if (flight && stamp?.id === flight.id) {
      confirm(flight.id, flight.sent);
      flight.confirm();
      flight = undefined;
      persist();
      return;
    }

    const synced = edits(before, fromStorage(raw));
    const time = eventTime();
    for (const key of fields) {
      const change = synced[key];
      if (!change) continue;
      revisions[key] = time;
      if (flight?.sent[key]) {
        if (guard?.id !== flight.id) guard = { id: flight.id, values: {}, written: {} };
        guard.values[key] = change.to;
        guard.written[key] = flight.sent[key].to;
      } else if (guard) delete guard.values[key];
      delete pending[key];
    }
    if (!ready || !batches.size) return;
    persist();
    if (!hasEdits(pending)) {
      clearTimeout(retry);
      retry = undefined;
      void drain();
    }
  });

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
        const snapshot = await readRaw();
        if (changedDuringRead) continue;
        raw = snapshot;
        const stored = flatten(fromStorage(raw));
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
          stamp.owners[key] = { owner: edit.owner, sequence: edit.sequence };
        }
        if (!hasEdits(pending)) break;
        // Wait for both signals. Their order varies between browsers.
        let confirm!: () => void;
        const echoed = new Promise<void>((resolve) => { confirm = resolve; });
        flight = { id: stamp.id, sent: { ...pending }, confirm };
        persist();
        await checkpoint;
        if (changedDuringRead) {
          flight = undefined;
          continue;
        }
        await browser.storage.sync.set({ ...values, settingsWrite: stamp });
        await echoed;
        await checkpoint;
        failures = 0;
      }
      guard = undefined;
      const done = [...batches];
      await browser.storage.local.remove([...done, PROGRESS]);
      for (const id of done) batches.delete(id);
      failures = 0;
    } catch {
      flight = undefined;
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
      changedDuringRead = false;
      const [local, initial] = await Promise.all([browser.storage.local.get(null), readRaw()]);
      if (changedDuringRead) return void recover();
      raw = initial;
      const progress = local[PROGRESS] as Progress | undefined;
      if (progress) {
        for (const id of progress.batches) batches.add(id);
        for (const key of fields) {
          const edit = progress.pending[key];
          if (edit && !revisions[key]) pending[key] = edit;
        }
        guard = progress.guard;
        const stamp = raw.settingsWrite as Stamp | undefined;
        if (progress.sending && stamp?.id === progress.sending.id) {
          confirm(progress.sending.id, progress.sending.sent);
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
      setTimeout(recover, retryDelay(++failures));
    }
  };
  void recover();
}
