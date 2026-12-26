import { browser } from '#imports';
import { fromStorage, loadSettings, saveSettings } from './settings';
import type { Settings } from './settings-model';
import { apply, edits, fields, hasEdits, retryDelay, type Edits } from './settings-edits';

// Keep writes and their retries alive when a toolbar popup goes away. All open menus share this queue.
export function listenForSettingsEdits() {
  const pending: Edits = {};
  let writing: Edits | undefined;
  let expected: { before: Settings; after: Settings } | undefined;
  let busy = false;
  let changedDuringRead = false;
  let failures = 0;
  let retry: ReturnType<typeof setTimeout> | undefined;

  const resetBackoff = () => {
    clearTimeout(retry);
    retry = undefined;
    failures = 0;
  };

  browser.storage.sync.onChanged.addListener((changes) => {
    if ((!busy && !expected && !hasEdits(pending)) || (!changes.settings && !changes.ratingBars)) return;
    changedDuringRead = true;
    const before = fromStorage(changes.settings?.oldValue, changes.ratingBars?.oldValue);
    const after = fromStorage(changes.settings?.newValue, changes.ratingBars?.newValue);
    const synced = edits(before, after);
    // The settings key is a single object. If sync landed between get and set, our echo's oldValue
    // contains the edits the write just displaced. Reapply those fields against a fresh read.
    let displaced: Edits = {};
    if (expected && changes.settings) {
      const difference = edits(expected.after, after);
      delete difference.ratingBars;
      if (!hasEdits(difference)) {
        displaced = edits(expected.before, before);
        delete displaced.ratingBars;
        expected = undefined;
      }
    }
    for (const key of fields) {
      const change = synced[key];
      const queued = pending[key];
      if (!change) continue;
      const sent = writing?.[key];
      if (writing) delete writing[key];
      if (displaced[key]) {
        pending[key] = { from: change.to, to: queued && queued !== sent ? queued.to : change.from };
        continue;
      }
      if (!queued || queued.from === change.to) continue;
      // An echo confirms only the submitted value. A reversal may already be queued behind it.
      if (sent?.to === change.to && queued !== sent) queued.from = change.to;
      else delete pending[key];
    }
    if (!hasEdits(pending)) resetBackoff();
    else if (hasEdits(displaced)) void write();
  });

  const write = async () => {
    if (busy || retry !== undefined || !hasEdits(pending)) return;
    busy = true;
    changedDuringRead = false;
    try {
      const stored = await loadSettings();
      if (changedDuringRead) return;
      // A sync can beat the message here. Discard edits based on a stale value and skip no-ops.
      const current = edits(stored, apply(stored, pending));
      for (const key of fields) {
        if (current[key]?.from !== pending[key]?.from) delete pending[key];
      }
      if (!hasEdits(pending)) return;
      const next = apply(stored, pending);
      const settings = fields.some((key) => key !== 'ratingBars' && pending[key]);
      if (settings) expected = { before: stored, after: next };
      writing = { ...pending };
      await saveSettings(next, { settings, ratingBars: !!pending.ratingBars });
      failures = 0;
      // Some browsers resolve set() before delivering onChanged.
      for (const key of fields) {
        const sent = writing[key];
        const queued = pending[key];
        if (!sent || !queued) continue;
        if (sent === queued) delete pending[key];
        else queued.from = sent.to;
      }
    } catch {
      expected = undefined;
      retry = setTimeout(() => {
        retry = undefined;
        void write();
      }, retryDelay(++failures));
    } finally {
      busy = false;
      writing = undefined;
      if (!hasEdits(pending)) resetBackoff();
      else if (retry === undefined) void write();
    }
  };

  browser.runtime.onMessage.addListener((message, _sender, respond) => {
    if (message?.type !== 'save-settings') return;
    const changes: Edits = message.changes;
    for (const key of fields) {
      const change = changes[key];
      if (change) pending[key] = { from: pending[key]?.from ?? change.from, to: change.to };
    }
    void write().then(() => respond(true));
    return true;
  });
}
