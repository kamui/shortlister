import { browser } from '#imports';
import { fromStorage, readRaw, PROGRESS, type Guard, type Changes } from './settings';
import { normalizeSettings } from './settings-model';
import {
  edits, eventTime, fields, flatten, hasEdits, offKey, requestSwitches, QUEUE_PREFIX, retryDelay, stampKey, submission, type Batch, type Edit, type Field, type Stamp,
} from './settings-edits';

type Pending = Edit & Pick<Batch, 'owner' | 'sequence'>;
type Queue = Partial<Record<Field, Pending>>;
export type Progress = {
  batches: string[];
  pending: Queue;
  sending?: { id: string; sent: Queue };
  guard?: Guard;
  retireAt?: number;
  interrupted?: Progress['sending'];
};

const RETRY = 'retry-settings';
const RETIRE = 'retire-settings';
// Bound the time a restarted worker remembers an interrupted write.
const LATE_WRITE_MS = 5 * 60_000;

// A record this version can't read would otherwise fail every recovery, and no edit could save.
const isProgress = (value: unknown): value is Progress => {
  const record = value as Partial<Progress> | undefined;
  return Array.isArray(record?.batches) && typeof record.pending === 'object' && record.pending !== null;
};

function scheduleAlarm(name: string, when: number) {
  void Promise.resolve(browser.alarms.create(name, { when })).catch(() => {});
}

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
  let interrupted: Progress['sending'];
  const startup: { changes: Changes; time: number }[] = [];
  let retireAt = 0;
  let retirement: ReturnType<typeof setTimeout> | undefined;
  let checkpoint = Promise.resolve();
  let raw: Record<string, unknown> = {};
  const owner = crypto.randomUUID();
  let adopted = 0;
  const revisions: Partial<Record<Field, { time: number; stamp?: string }>> = {};

  const persist = (settled = false) => {
    const sending = flight && { id: flight.id, sent: flight.sent };
    const state: Progress = settled
      ? { pending: {}, batches: [] }
      : { pending, batches: [...batches], sending, interrupted };
    if (interrupted) state.retireAt = retireAt;
    if (Object.keys(guard).length) state.guard = guard;
    checkpoint = browser.storage.local.set({ [PROGRESS]: structuredClone(state) });
    void checkpoint.catch(() => {});
  };

  const retire = () => {
    if (!interrupted || Date.now() < retireAt) return;
    for (const key of fields) {
      if (guard[key]?.id === interrupted.id && !pending[key]) delete guard[key];
    }
    interrupted = undefined;
    if (busy || batches.size || hasEdits(pending)) persist();
    else void browser.storage.local.remove(PROGRESS).catch(() => {});
  };

  const stampFor = (key: Field) => raw[stampKey(key)] as Stamp | undefined;

  // While a save waits to retry, searches and reopened popups should already honour an opt-out.
  const holdOff = (key: Field) => {
    const edit = pending[key];
    if (!edit || !requestSwitches.includes(key)) return;
    const correction = guard[key];
    const id = stampFor(key)?.id;
    if (correction ? correction.id === id : edit.to === false) {
      guard[key] = { id, written: raw[key] as Edit['to'] | undefined, value: edit.to };
    }
  };

  // 0.2.1 only writes the legacy object, which a separate key hides. Each write records the legacy value it saw, so
  // a different one is a newer choice, whether it arrived just now or before this browser updated. Matching values
  // are saved too, or turning a switch on and back off in 0.2.1 would look like no change.
  const adoptLegacy = (changes?: Changes, own?: Set<string | undefined>) => {
    const legacy = flatten(normalizeSettings(raw.settings));
    const before = changes && flatten(normalizeSettings(changes.settings ? changes.settings.oldValue : raw.settings));
    const stored = flatten(fromStorage(raw));
    for (const key of fields) {
      const stamp = stampFor(key);
      if (stamp?.legacy === undefined) continue;
      const arrived = changes && stampKey(key) in changes;
      const waiting = pending[key] || flight?.sent[key];
      // The key was written after this legacy value.
      if (stamp.legacy === legacy[key] && (arrived || !waiting)) continue;
      if (before && before[key] !== legacy[key]) revisions[key] = { time: eventTime() };
      // Another browser's key may have seen a legacy value which is still on its way here.
      else if (waiting || (changes && !(arrived && own?.has(stamp.id)))) continue;
      pending[key] = { owner, sequence: ++adopted, baseId: stamp.id, from: stored[key], to: legacy[key] };
      if (retry) holdOff(key);
    }
  };

  const enqueue = (id: string, batch: Batch) => {
    if (batches.has(id)) return;
    batches.add(id);
    const stored = flatten(fromStorage(raw));
    for (const key of fields) {
      const edit = batch.changes[key];
      if (!edit) continue;
      // A notification may arrive after an edit which already saw that exact write.
      const revision = revisions[key];
      if (revision && revision.time > batch.time && (!revision.stamp || edit.baseId !== revision.stamp)) continue;
      revisions[key] = { time: batch.time };
      const stamp = stampFor(key);
      // A popup opened after sync may already have a newer starting point than the checkpoint.
      const current = edit.from === stored[key] && edit.baseId === (stamp?.id ?? null);
      const previous = current ? undefined : pending[key];
      // A retry can finish between the other popup's last click and this handoff.
      const follows = stamp && edit.follows?.includes(submission(stamp));
      const earlier = stamp?.owner === batch.owner && stamp.sequence < batch.sequence;
      pending[key] = {
        owner: batch.owner, sequence: batch.sequence,
        baseId: previous ? previous.baseId : earlier || follows ? stamp.id : edit.baseId,
        from: previous?.from ?? (follows ? stored[key] : edit.from), to: edit.to,
      };

      // A search can start requests on the very first sync event. Mask the outgoing
      // enable before its echo, including while the follow-up disable is retrying.
      if (flight?.sent[key]?.to === true && requestSwitches.includes(key)) {
        if (edit.to === false) guard[key] = { id: flight.id, written: true, value: false };
        else if (guard[key]?.id === flight.id) delete guard[key];
      } else if (retry) holdOff(key);
    }
    if (ready && (flight || retry)) persist();
  };

  const confirm = (id: string, sent: Queue) => {
    for (const key of fields) {
      const edit = sent[key];
      if (!edit || stampFor(key)?.id !== id) continue;
      const older = interrupted?.sent[key];
      if (interrupted && interrupted.id !== id && older && guard[key]?.id !== id) {
        if (older.to === edit.to) delete guard[key];
        else guard[key] = { id: interrupted.id, written: older.to, value: edit.to };
      }
      const newer = pending[key];
      const synced = guard[key]?.id === id ? guard[key].value : undefined;
      if (newer && (newer.owner !== edit.owner || newer.sequence !== edit.sequence)) {
        newer.from = edit.to;
        newer.baseId = id;
      } else if (synced !== undefined && synced !== edit.to) {
        pending[key] = { ...edit, from: edit.to, to: synced, baseId: id };
      } else delete pending[key];
    }
  };

  const receive = (changes: Changes, time: number) => {
    const prior = { ...raw };
    const before = fromStorage(prior);
    for (const key in changes) {
      const value = changes[key]?.newValue;
      if (value == null) delete raw[key];
      else raw[key] = value;
    }
    const after = fromStorage(raw);
    const synced = edits(before, after);
    let acknowledged = false;
    let late = false;
    const own = new Set([flight?.id, interrupted?.id]);
    for (const key of fields) {
      const stamp = changes[stampKey(key)];
      const id = (stamp?.newValue as Stamp | undefined)?.id;
      const changedId = id && id !== (prior[stampKey(key)] as Stamp | undefined)?.id;
      if (id && id === interrupted?.id) {
        late = true;
        continue;
      }
      if (id && id === flight?.id) {
        acknowledged = true;
        continue;
      }
      // A new write can confirm the raw value while superseding a correction that hid it.
      if (!synced[key] && !changedId) continue;
      if (changedId && pending[key]?.baseId === id && pending[key]?.from === flatten(after)[key]) continue;
      revisions[key] = { time, stamp: changedId ? id : undefined };
      const sending = flight?.sent[key] ? flight : interrupted;
      const sent = sending?.sent[key];
      if (sending && sent) {
        guard[key] = { id: sending.id, written: sent.to, value: flatten(after)[key] };
      } else delete guard[key];
      delete pending[key];
    }
    if (late && interrupted) {
      confirm(interrupted.id, interrupted.sent);
      interrupted = undefined;
      clearTimeout(retirement);
      void browser.alarms.clear(RETIRE);
    }
    if (acknowledged && flight) {
      confirm(flight.id, flight.sent);
      flight.confirm();
      flight = undefined;
    }
    adoptLegacy(changes, own);
    if (!ready) return;
    if (!batches.size && !late && !busy && !retry && !hasEdits(pending) && !Object.keys(guard).length) return;
    if (!interrupted && !batches.size && !hasEdits(pending) && !busy) {
      guard = {};
      clearTimeout(retry);
      retry = undefined;
      void browser.alarms.clear(RETRY);
      void browser.storage.local.remove(PROGRESS).catch(() => {});
      return;
    }
    persist(!busy && !batches.size && !hasEdits(pending));
    if (!hasEdits(pending)) {
      clearTimeout(retry);
      retry = undefined;
    }
    void drain();
  };

  browser.storage.sync.onChanged.addListener((changes) => {
    changedDuringRead = true;
    const time = eventTime();
    if (ready) receive(changes, time);
    else startup.push({ changes, time });
  });

  // A short timer keeps retries responsive. The alarm can wake a suspended MV3 worker,
  // which recovers the journal on startup even if the timer was lost.
  const backoff = (task: () => void) => {
    const delay = retryDelay(++failures);
    scheduleAlarm(RETRY, Date.now() + Math.max(delay, 30_000));
    retry = setTimeout(() => {
      retry = undefined;
      task();
    }, delay);
  };
  browser.alarms.onAlarm.addListener(({ name }) => {
    if (name === RETIRE && ready) retire();
    if (name !== RETRY || retry === undefined) return;
    clearTimeout(retry);
    retry = undefined;
    if (ready) void drain();
    else void recover();
  });

  const drain = async () => {
    if (!ready || busy || retry !== undefined || (!batches.size && !hasEdits(pending))) return;
    busy = true;
    try {
      while (hasEdits(pending)) {
        changedDuringRead = false;
        const snapshot = await readRaw();
        if (changedDuringRead) continue;
        raw = snapshot;
        const stored = flatten(fromStorage(raw));
        const legacy = flatten(normalizeSettings(raw.settings));
        const id = crypto.randomUUID();
        const values: Record<string, number | boolean | string | Stamp> = {};
        for (const key of fields) {
          const edit = pending[key];
          if (!edit) continue;
          const replaced = edit.baseId !== undefined && (stampFor(key)?.id ?? null) !== edit.baseId;
          // Repair the underlying value even if an opt-out already masks it for readers.
          const correction = guard[key];
          const repairing = correction && correction.id === edit.baseId && correction.written === edit.from;
          const current = repairing ? raw[key] : stored[key];
          const settled = current === edit.to && (stampFor(key)?.legacy ?? legacy[key]) === legacy[key];
          if (replaced || current !== edit.from || settled) {
            const old = interrupted?.sent[key];
            if (interrupted && old && old.to !== stored[key]) {
              guard[key] = { id: interrupted.id, written: old.to, value: stored[key] };
            } else delete guard[key];
            delete pending[key];
            continue;
          }
          values[key] = edit.to;
          const stamp: Stamp = { id, owner: edit.owner, sequence: edit.sequence, legacy: legacy[key] };
          if (requestSwitches.includes(key)) {
            const off = raw[offKey(key)];
            if (edit.to) stamp.afterOff = typeof off === 'string' ? off : null;
            else values[offKey(key)] = id;
          }
          values[stampKey(key)] = stamp;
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
      // A previous worker's write can land after startup replay has finished. Keep just its
      // per-field corrections until the acknowledgement or expiry, without holding up the queue.
      for (const key of fields) {
        if (!interrupted || guard[key]?.id !== interrupted.id) delete guard[key];
      }
      const done = [...batches];
      if (interrupted && Object.keys(guard).length) {
        persist(true);
        await checkpoint;
        await browser.storage.local.remove(done);
      } else {
        // A successful replay doesn't acknowledge the original write. Remember its ID for
        // later notifications even if there is currently no correction to keep on disk.
        await browser.storage.local.remove([...done, PROGRESS]);
      }
      for (const id of done) batches.delete(id);
      failures = 0;
      void browser.alarms.clear(RETRY);
    } catch {
      flight = undefined;
      for (const key of fields) holdOff(key);
      persist();
      backoff(drain);
    } finally {
      flight = undefined;
      busy = false;
      if ((batches.size || hasEdits(pending)) && !retry) void drain();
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
      const saved: unknown = local[PROGRESS];
      const progress = isProgress(saved) ? saved : undefined;
      if (progress) {
        for (const id of progress.batches) batches.add(id);
        Object.assign(pending, progress.pending);
        guard = progress.guard ?? {};
        if (progress.interrupted && progress.sending) confirm(progress.sending.id, progress.sending.sent);
      }
      interrupted = progress?.interrupted ?? progress?.sending;
      // A settled checkpoint contains only the correction and its deadline. Reconstruct
      // enough of the late write to repair it without retaining a popup or batch ID.
      if (!interrupted && progress?.retireAt) {
        for (const key of fields) {
          const correction = guard[key];
          if (correction?.id === undefined || correction.written === undefined) continue;
          interrupted ??= { id: correction.id, sent: {} };
          interrupted.sent[key] = {
            owner: crypto.randomUUID(), sequence: 0, from: correction.value, to: correction.written,
          };
        }
      }
      if (interrupted && fields.some((key) => stampFor(key)?.id === interrupted?.id)) {
        confirm(interrupted.id, interrupted.sent);
        interrupted = undefined;
      }
      if (interrupted) {
        retireAt = progress?.retireAt ?? Date.now() + LATE_WRITE_MS;
        if (retireAt > Date.now()) {
          retirement = setTimeout(retire, retireAt - Date.now());
          scheduleAlarm(RETIRE, retireAt);
        } else retire();
      }
      for (const { changes, time } of startup) receive(changes, time);
      startup.length = 0;
      adoptLegacy();
      const entries = Object.entries(local).filter(([id]) => id.startsWith(QUEUE_PREFIX)) as [string, Batch][];
      entries.sort(([, a], [, b]) => a.time - b.time || a.sequence - b.sequence);
      for (const [id, batch] of entries) enqueue(id, batch);
      for (const [id, batch] of arrivals) enqueue(id, batch);
      arrivals.clear();
      ready = true;
      if (!batches.size && !hasEdits(pending)) {
        void browser.alarms.clear(RETRY);
        if (saved && !interrupted) void browser.storage.local.remove(PROGRESS).catch(() => {});
      }
      void drain();
    } catch {
      backoff(recover);
    }
  };
  void recover();
}
