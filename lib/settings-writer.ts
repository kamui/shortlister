import { browser } from '#imports';
import { fromStorage, readRaw, PROGRESS, type Guard, type Changes } from './settings';
import {
  edits, eventTime, fields, flatten, hasEdits, QUEUE_PREFIX, retryDelay, stampKey, type Batch, type Edit, type Field, type Stamp,
} from './settings-edits';

type Pending = Edit & Pick<Batch, 'owner' | 'sequence'> & { repairOf?: string };
type Queue = Partial<Record<Field, Pending>>;
type Progress = {
  batches: string[];
  pending: Queue;
  sending?: { id: string; sent: Queue };
  guard?: Guard;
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
  let guard: Guard = {};
  const startup: { changes: Changes; time: number }[] = [];
  let checkpoint = Promise.resolve();
  let raw: Record<string, unknown> = {};
  const revisions: Partial<Record<Field, number>> = {};

  const persist = () => {
    const sending = flight && { id: flight.id, sent: flight.sent };
    const state: Progress = { pending, batches: [...batches], sending };
    if (Object.keys(guard).length) state.guard = guard;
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
      if (!edit || (raw[stampKey(key)] as Stamp | undefined)?.id !== id) continue;
      const newer = pending[key];
      const synced = guard[key]?.id === id ? guard[key].value : undefined;
      if (newer && (newer.owner !== edit.owner || newer.sequence !== edit.sequence)) newer.from = edit.to;
      else if (synced !== undefined && synced !== edit.to) {
        pending[key] = { ...edit, from: edit.to, to: synced, repairOf: id };
      } else delete pending[key];
    }
  };

  const receive = (changes: Changes, time: number, sending: Progress['sending'] = flight) => {
    const before = fromStorage(raw);
    for (const key in changes) {
      const value = changes[key]?.newValue;
      if (value == null) delete raw[key];
      else raw[key] = value;
    }
    const after = fromStorage(raw);
    const synced = edits(before, after);
    let acknowledged = false;
    for (const key of fields) {
      const stamp = changes[stampKey(key)];
      const id = (stamp?.newValue as Stamp | undefined)?.id;
      const changedId = id && id !== (stamp?.oldValue as Stamp | undefined)?.id;
      if (changedId && id === sending?.id) {
        acknowledged = true;
        continue;
      }
      // A new write can confirm the raw value while superseding a correction that hid it.
      if (!synced[key] && !changedId) continue;
      revisions[key] = time;
      const sent = sending?.sent[key];
      if (sending && sent) {
        guard[key] = { id: sending.id, written: sent.to, value: flatten(after)[key] };
      } else delete guard[key];
      delete pending[key];
    }
    if (acknowledged && sending) {
      confirm(sending.id, sending.sent);
      flight?.confirm();
      flight = undefined;
    }
    if (!ready || !batches.size) return;
    persist();
    if (!hasEdits(pending)) {
      clearTimeout(retry);
      retry = undefined;
      void drain();
    }
  };

  browser.storage.sync.onChanged.addListener((changes) => {
    changedDuringRead = true;
    const time = eventTime();
    if (ready) receive(changes, time);
    else startup.push({ changes, time });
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
        const id = crypto.randomUUID();
        const values: Record<string, number | boolean | Stamp> = {};
        for (const key of fields) {
          const edit = pending[key];
          if (!edit) continue;
          const replaced = edit.repairOf && (raw[stampKey(key)] as Stamp | undefined)?.id !== edit.repairOf;
          if (replaced || stored[key] !== edit.from || stored[key] === edit.to) {
            delete guard[key];
            delete pending[key];
            continue;
          }
          values[key] = edit.to;
          values[stampKey(key)] = { id, owner: edit.owner, sequence: edit.sequence };
        }
        if (!hasEdits(pending)) break;
        // Wait for both signals. Their order varies between browsers.
        let confirm!: () => void;
        const echoed = new Promise<void>((resolve) => { confirm = resolve; });
        flight = { id, sent: { ...pending }, confirm };
        persist();
        await checkpoint;
        if (changedDuringRead) {
          flight = undefined;
          continue;
        }
        await browser.storage.sync.set(values);
        await echoed;
        await checkpoint;
        failures = 0;
      }
      guard = {};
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
      raw = initial;
      // Replay every startup notification against the full snapshot, including unchanged keys
      // which may mask a legacy setting. The read can already include some of these events.
      for (const { changes } of [...startup].reverse()) {
        for (const key in changes) {
          const value = changes[key]?.oldValue;
          if (value == null) delete raw[key];
          else raw[key] = value;
        }
      }
      const progress = local[PROGRESS] as Progress | undefined;
      if (progress) {
        for (const id of progress.batches) batches.add(id);
        Object.assign(pending, progress.pending);
        guard = progress.guard ?? {};
        if (progress.sending) confirm(progress.sending.id, progress.sending.sent);
      }
      // An interrupted save may finish during startup. Treat it as outstanding until its stamp arrives.
      const sending = progress?.sending;
      const acknowledged = () => sending && fields.some((key) => (raw[stampKey(key)] as Stamp | undefined)?.id === sending.id);
      let outstanding = acknowledged() ? undefined : sending;
      for (const { changes, time } of startup) {
        receive(changes, time, outstanding);
        if (acknowledged()) outstanding = undefined;
      }
      startup.length = 0;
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
