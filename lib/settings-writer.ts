import { browser } from '#imports';
import { fromStorage, loadSettings } from './settings';
import {
  edits, fields, flatten, hasEdits, QUEUE_PREFIX, retryDelay, type Batch, type Edit, type Field, type Stamp,
} from './settings-edits';

type Pending = Edit & { owner: string };
type Queue = Partial<Record<Field, Pending>>;

// The popup journals each batch under a fresh key so it can close immediately. Only remove those
// keys once the edits have reached sync storage or a newer change has superseded them.
export function listenForSettingsEdits() {
  const arrivals = new Map<string, Batch>();
  const pending: Queue = {};
  const batches = new Set<string>();
  let ready = false;
  let busy = false;
  let changedDuringRead = false;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;
  let flight: { id: string; sent: Queue; superseded: Queue; confirm: () => void } | undefined;

  const enqueue = (id: string, batch: Batch) => {
    if (batches.has(id)) return;
    batches.add(id);
    for (const key of fields) {
      const edit = batch.changes[key];
      if (edit) pending[key] = { owner: batch.owner, from: pending[key]?.from ?? edit.from, to: edit.to };
    }
  };

  browser.storage.sync.onChanged.addListener((changes) => {
    if (!batches.size) return;
    changedDuringRead = true;
    const stamp = changes.settingsWrite?.newValue as Stamp | undefined;
    if (flight && stamp?.id === flight.id) {
      // Even an identical value can come from another device. Only this write's stamp confirms it.
      for (const key of fields) {
        const sent = flight.sent[key];
        if (!sent) continue;
        const newer = pending[key];
        const synced = flight.superseded[key];
        if (newer && newer !== sent) newer.from = sent.to;
        else if (synced) pending[key] = { ...synced, from: sent.to };
        else delete pending[key];
      }
      flight.confirm();
      flight = undefined;
      return;
    }

    const legacy = edits(fromStorage({ settings: changes.settings?.oldValue }), fromStorage({ settings: changes.settings?.newValue }));
    for (const key of fields) {
      const change = changes[key];
      const value = change ? change.newValue : legacy[key]?.to;
      if ((typeof value !== 'boolean' && typeof value !== 'number') || (change && change.oldValue === value)) continue;
      const sent = flight?.sent[key];
      if (flight && sent) flight.superseded[key] = { ...sent, to: value };
      delete pending[key];
    }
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
        const stored = flatten(await loadSettings());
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
        flight = { id: stamp.id, sent: { ...pending }, superseded: {}, confirm };
        await browser.storage.sync.set({ ...values, settingsWrite: stamp });
        await echoed;
        flight = undefined;
        failures = 0;
      }
      const done = [...batches];
      await browser.storage.local.remove(done);
      for (const id of done) batches.delete(id);
      failures = 0;
    } catch {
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
      const entries = Object.entries(local).filter(([id]) => id.startsWith(QUEUE_PREFIX)) as [string, Batch][];
      for (const [id, batch] of entries.sort((a, b) => a[1].time - b[1].time)) enqueue(id, batch);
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
