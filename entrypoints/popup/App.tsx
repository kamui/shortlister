import { Show, createSignal, onCleanup, onMount, type JSX } from 'solid-js';
import { createStore, reconcile, unwrap } from 'solid-js/store';
import { browser } from '#imports';
import { hostPermissions } from '../../lib/amazon-domains';
import { countFormat, starFormat, t } from '../../lib/i18n';
import { fromStorage, PROGRESS, readSettings, watchVisible, type Changes } from '../../lib/settings';
import { apply, edits, fields, flatten, hasEdits, queueEdits, retryDelay, stampKey, submission, WRITE_INTERVAL_MS, type Field, type Stamp } from '../../lib/settings-edits';
import { DEFAULT_SETTINGS, LIMITS, normalizeSettings, SORTS, type Range, type Settings, type Sort } from '../../lib/settings-model';
import type { Progress } from '../../lib/settings-writer';
import { NumberField, Slider, Switch, TYPING_DEBOUNCE_MS } from './controls';

export const UNDO_MS = 8000;
const STARS_LADDER = [1, 2, 3, 3.5, 4, 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 5];
const RATINGS_LADDER = [0, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000];

function createSettings() {
  const [settings, setSettings] = createStore<Settings>(structuredClone(DEFAULT_SETTINGS));
  const [loaded, setLoaded] = createSignal(false);
  const [beforeReset, setBeforeReset] = createSignal<Settings>();
  let undoTimer: ReturnType<typeof setTimeout> | undefined;
  let typing: ReturnType<typeof setTimeout> | undefined;
  let trailing: ReturnType<typeof setTimeout> | undefined;
  const owner = crypto.randomUUID();
  // Clearing a field restores its last commit. The draft can also be ahead of both storage and the writer.
  let committed = DEFAULT_SETTINGS;
  let stored: Settings | undefined;
  let submitted: Settings | undefined;
  let failures = 0;
  let sending: ReturnType<typeof queueEdits> | undefined;
  const latest: Partial<Record<Field, number>> = {};
  const observed: Partial<Record<Field, string | null>> = {};
  // Another popup's submission can still be in backoff when this one edits the field.
  let progress: Progress | undefined;
  const earlier: Partial<Record<Field, string[]>> = {};
  const submittedAfter: Partial<Record<Field, string[]>> = {};
  const noteDraft = () => {
    if (!submitted || !progress) return;
    const draft = edits(submitted, unwrap(settings));
    for (const key of fields) {
      if (!draft[key]) continue;
      // Sync can replace or clear the queue while the old write is still in flight.
      const prior = new Set<string>();
      for (const edit of [progress.pending[key], progress.sending?.sent[key]]) {
        if (edit && edit.owner !== owner) prior.add(submission(edit));
      }
      if (prior.size) earlier[key] = [...prior];
    }
  };
  let accepted = false;
  let rollback: Settings | undefined;
  let closed = false;
  let lastWrite = Number.NEGATIVE_INFINITY;

  const accept = (next: Settings, changes?: Changes, snapshot?: Record<string, unknown>) => {
    if (!stored || !submitted) {
      progress ??= snapshot?.[PROGRESS] as Progress | undefined;
      for (const key of fields) {
        observed[key] = (snapshot?.[stampKey(key)] as Stamp | undefined)?.id ?? null;
      }
      clearTimeout(trailing);
      trailing = undefined;
      endUndo();
      committed = submitted = next;
      setSettings(reconcile(structuredClone(next)));
    } else {
      // A fresh remote write supersedes a draft even when it confirms the same stored value.
      // Our own acknowledgement can arrive after another local edit.
      const synced = edits(stored, next);
      const draft = edits(submitted, unwrap(settings));
      const local = edits(submitted, next);
      for (const key of fields) {
        const change = changes?.[stampKey(key)];
        const source = change?.newValue as Stamp | undefined;
        if (!change || observed[key] === source?.id) continue;
        observed[key] = source?.id ?? null;
        if (source && source.owner !== owner && earlier[key]?.includes(submission(source))) {
          // A draft with no queued predecessor must save against the value that just landed.
          if (!submittedAfter[key]?.includes(submission(source))) {
            submitted = apply(submitted, { [key]: local[key] });
            if (rollback) rollback = apply(rollback, { [key]: local[key] });
          }
          delete synced[key];
          continue;
        }
        if (source && source.owner !== owner && source.id !== (change.oldValue as Stamp | undefined)?.id) {
          synced[key] = { from: flatten(stored)[key], to: flatten(next)[key] };
        }
        if (source?.owner === owner && (source.sequence !== latest[key] || draft[key] || !local[key])) {
          delete synced[key];
        }
      }
      // The worker shows an opt-out to readers before it saves. That's this menu's own choice coming back, so it
      // can't replace a newer click.
      if (changes && PROGRESS in changes) {
        for (const key of fields) if (!local[key]) delete synced[key];
      }
      if (rollback) rollback = apply(rollback, synced);
      submitted = apply(submitted, synced);
      committed = apply(committed, synced);
      setSettings(reconcile(apply(unwrap(settings), synced)));
      const undo = beforeReset();
      if (undo) setBeforeReset(apply(undo, synced));
    }
    stored = next;
  };

  const retryLoad = () => {
    void readSettings().then(
      (raw) => {
        if (!stored && !closed) accept(fromStorage(raw), undefined, raw);
      },
      () => {
        if (!stored && !closed) trailing = setTimeout(retryLoad, retryDelay(++failures));
      },
    );
  };

  const write = () => {
    clearTimeout(trailing);
    trailing = undefined;
    if (!submitted || typing !== undefined) return;
    const next = normalizeSettings(unwrap(settings));
    const changes = edits(submitted, next);
    for (const key of fields) {
      const queued = progress?.pending[key];
      const prior = earlier[key];
      const unsubmitted = prior?.filter((id) => !submittedAfter[key]?.includes(id));
      // Both clicks can fit into one trailing save. The switch then matches this menu's
      // starting value but still has to undo the other menu's outstanding write.
      if (!changes[key] && queued && unsubmitted?.includes(submission(queued))) {
        const to = flatten(next)[key];
        if (queued.to !== to) changes[key] = { from: queued.to, to };
      }
      if (changes[key]) {
        changes[key].baseId = observed[key] ?? null;
        if (unsubmitted?.length) changes[key].follows = unsubmitted;
      }
    }
    if (!hasEdits(changes)) return;
    rollback = submitted;
    submitted = next;
    lastWrite = Date.now();
    const enqueue = queueEdits(owner, changes);
    for (const key of fields) {
      if (!changes[key]) continue;
      latest[key] = enqueue.sequence;
      submittedAfter[key] = earlier[key];
    }
    sending = enqueue;
    accepted = false;
    const first = enqueue.send();
    const handoff = closed ? Promise.any([first, enqueue.send()]) : first;
    void handoff
      .catch(() => {
        if (sending === enqueue && !accepted) {
          submitted = rollback;
          lastWrite -= WRITE_INTERVAL_MS / 2;
        }
      })
      .finally(() => {
        if (sending !== enqueue) return;
        sending = undefined;
        rollback = undefined;
        if (!closed && submitted && hasEdits(edits(submitted, unwrap(settings)))) schedule();
      });
  };

  const schedule = () => {
    if (sending || trailing !== undefined || typing !== undefined) return;
    const wait = lastWrite + WRITE_INTERVAL_MS - Date.now();
    if (wait > 0) trailing = setTimeout(write, wait);
    else write();
  };

  const commit = () => {
    clearTimeout(typing);
    typing = undefined;
    committed = normalizeSettings(unwrap(settings));
    setSettings(reconcile(structuredClone(committed)));
    noteDraft();
    if (submitted) schedule();
  };

  const type = () => {
    noteDraft();
    clearTimeout(typing);
    typing = setTimeout(commit, TYPING_DEBOUNCE_MS);
  };

  const replace = (next: Settings) => {
    setSettings(reconcile(structuredClone(next)));
    commit();
  };

  const endUndo = () => {
    clearTimeout(undoTimer);
    setBeforeReset(undefined);
  };

  const reset = () => {
    const previous = structuredClone(unwrap(settings));
    replace(DEFAULT_SETTINGS);
    clearTimeout(undoTimer);
    setBeforeReset(previous);
    undoTimer = setTimeout(endUndo, UNDO_MS);
  };

  const undo = () => {
    const previous = beforeReset();
    endUndo();
    if (previous) replace(previous);
  };

  const edited = (change: () => void) => () => {
    endUndo();
    change();
  };

  const initial = readSettings();
  const unwatch = watchVisible(accept, initial);
  const received = (changes: Changes) => {
    if (PROGRESS in changes) progress = changes[PROGRESS]?.newValue as Progress | undefined;
    if (sending && sending.id in changes) accepted = true;
  };
  browser.storage.local.onChanged.addListener(received);
  const flush = () => {
    closed = true;
    clearTimeout(typing);
    typing = undefined;
    // Repeat an unconfirmed handoff under the same local key before this document goes away.
    if (sending && !accepted) void sending.send().catch(() => {});
    if (submitted) write();
  };
  const resume = () => {
    if (closed && !stored) retryLoad();
    closed = false;
  };
  window.addEventListener('pageshow', resume);
  window.addEventListener('pagehide', flush);
  onCleanup(() => {
    closed = true;
    unwatch();
    browser.storage.local.onChanged.removeListener(received);
    window.removeEventListener('pageshow', resume);
    window.removeEventListener('pagehide', flush);
    clearTimeout(typing);
    clearTimeout(trailing);
    clearTimeout(undoTimer);
  });

  onMount(async () => {
    const next = await initial.catch(() => undefined);
    // A change can arrive before this read, and is newer.
    if (!stored && next) accept(fromStorage(next), undefined, next);
    else if (!stored) retryLoad();
    setLoaded(true);
  });

  return {
    settings,
    committed: () => committed,
    setSettings,
    loaded,
    commit: edited(commit),
    type: edited(type),
    reset,
    undo,
    undoable: () => beforeReset() !== undefined,
  };
}

function createHostAccess() {
  const origins = hostPermissions();
  const [granted, setGranted] = createSignal(true);
  // Firefox gives a popup framed in a web page no `permissions` API, so the in-page menu can neither check nor ask.
  onMount(() => browser.permissions?.contains({ origins }).then(setGranted, () => {}));
  // Firefox can close the popup while its prompt is open, so the next open re-checks `contains`.
  const request = () => browser.permissions.request({ origins }).then(setGranted, () => {});
  return { granted, request };
}

const SLOT = '\uE000';

/** A switch that gates a number; the message decides where the field and any unit sit in the sentence. */
function Rule(props: {
  id: string;
  message: string;
  switchLabel: string;
  fieldLabel: string;
  enabled: boolean;
  value: number;
  fallback: number;
  limits: Range;
  explainers?: Explainers;
  onToggle(checked: boolean): void;
  onValue(value: number, commit: boolean): void;
}) {
  const parts = () => t(props.message, SLOT).split(SLOT);
  return (
    <div class="row" classList={{ helped: props.explainers !== undefined }}>
      <Switch id={props.id} label={props.switchLabel} checked={props.enabled} onChange={props.onToggle} />
      <Show when={props.explainers} fallback={<label class="label" for={props.id}>{parts()[0]}</label>}>
        {(explainers) => (
          <span class="label">
            <label for={props.id}>{parts()[0]}</label>
            <InfoButton id={props.id} explainers={explainers()} />
          </span>
        )}
      </Show>
      <NumberField
        label={props.fieldLabel}
        value={props.value}
        fallback={props.fallback}
        limits={props.limits}
        disabled={!props.enabled}
        onValue={props.onValue}
      />
      <Show when={parts()[1]}>
        <span class="unit">{parts()[1]}</span>
      </Show>
      <Show when={props.explainers}>{(explainers) => <Help id={props.id} explainers={explainers()} />}</Show>
    </div>
  );
}

type Explainers = { isOpen(id: string): boolean; toggle(id: string): void };

/** `id` names the setting's `popup_{id}` label and `popup_{id}_help` explanation messages. */
type Explained = { id: string; explainers: Explainers };

function InfoButton(props: Explained) {
  return (
    <button
      type="button"
      class="info"
      aria-expanded={props.explainers.isOpen(props.id)}
      aria-controls={`${props.id}-help`}
      aria-label={t('popup_help', t(`popup_${props.id}`))}
      onClick={() => props.explainers.toggle(props.id)}
    >
      <svg viewBox="0 0 16 16" aria-hidden="true">
        <circle cx="8" cy="8" r="6.75" />
        <path d="M8 7.25v4M8 4.6v.1" />
      </svg>
    </button>
  );
}

function Help(props: Explained) {
  return (
    <p class="help" id={`${props.id}-help`} hidden={!props.explainers.isOpen(props.id)}>
      {t(`popup_${props.id}_help`)}
    </p>
  );
}

function HelpRow(props: Explained & { children: JSX.Element }) {
  return (
    <div class="row helped">
      <span class="label">
        <label for={props.id}>{t(`popup_${props.id}`)}</label>
        <InfoButton id={props.id} explainers={props.explainers} />
      </span>
      {props.children}
      <Help id={props.id} explainers={props.explainers} />
    </div>
  );
}

export function App() {
  const { settings, committed, setSettings, loaded, commit, type, reset, undo, undoable } = createSettings();
  const access = createHostAccess();
  const stars = (value: number) => t('popup_stars_value', starFormat.format(value));
  const [explained, setExplained] = createSignal<string>();
  const explainers: Explainers = {
    isOpen: (id) => explained() === id,
    toggle: (id) => setExplained(explained() === id ? undefined : id),
  };

  const edit = (apply: (value: number) => void) => (value: number, done: boolean) => {
    apply(value);
    if (done) commit();
    else type();
  };
  const toggle = (apply: (checked: boolean) => void) => (checked: boolean) => {
    apply(checked);
    commit();
  };

  return (
    <>
      <header class="header">
        <img src="/icon/48.png" width="32" height="32" alt="" />
        <div>
          <h1>{t('popup_title')}</h1>
          <p>{t('popup_tagline')}</p>
        </div>
        <Show when={loaded()}>
          <Switch
            label={t('popup_enabled')}
            checked={settings.enabled}
            onChange={toggle((checked) => setSettings('enabled', checked))}
          />
        </Show>
      </header>

      <Show when={!access.granted()}>
        <div class="banner" role="status">
          <p>{t('popup_access_text')}</p>
          <button type="button" onClick={() => void access.request()}>
            {t('popup_access_grant')}
          </button>
        </div>
      </Show>

      <Show when={loaded()}>
        <fieldset class="settings" disabled={!settings.enabled}>
          <div class="heading">
            <h2>{t('popup_thresholds')}</h2>
            <InfoButton id="thresholds" explainers={explainers} />
          </div>
          <Help id="thresholds" explainers={explainers} />
          <div class="card">
            <Slider
              label={t('popup_stars')}
              handleLabel={t('popup_stars_min')}
              readout={t('popup_at_least', stars(settings.minStars))}
              value={settings.minStars}
              ladder={STARS_LADDER}
              valueText={(value) => t('popup_stars_valuetext', starFormat.format(value))}
              onValue={edit((value) => setSettings('minStars', value))}
            />
            <Slider
              label={t('popup_ratings')}
              handleLabel={t('popup_ratings_min')}
              readout={t('popup_at_least', countFormat.format(settings.minRatings))}
              value={settings.minRatings}
              ladder={RATINGS_LADDER}
              valueText={(value) => t('popup_ratings_valuetext', countFormat.format(value))}
              onValue={edit((value) => setSettings('minRatings', value))}
            />
          </div>

          <h2>{t('popup_results')}</h2>
          <div class="card">
            <Rule
              id="shortlist"
              message="popup_shortlist_rule"
              switchLabel={t('popup_shortlist')}
              fieldLabel={t('popup_shortlist_size')}
              enabled={settings.shortlist.enabled}
              value={settings.shortlist.size}
              fallback={committed().shortlist.size}
              limits={LIMITS.shortlist}
              explainers={explainers}
              onToggle={toggle((checked) => setSettings('shortlist', 'enabled', checked))}
              onValue={edit((value) => setSettings('shortlist', 'size', value))}
            />
            <HelpRow id="minResults" explainers={explainers}>
              <NumberField
                id="minResults"
                value={settings.minResults}
                fallback={committed().minResults}
                limits={LIMITS.minResults}
                onValue={edit((value) => setSettings('minResults', value))}
              />
            </HelpRow>
          </div>

          <h2>{t('popup_breakdown')}</h2>
          <div class="card">
            <Rule
              id="fiveStar"
              message="popup_fiveStar_rule"
              switchLabel={t('popup_fiveStar')}
              fieldLabel={t('popup_fiveStar_pct')}
              enabled={settings.fiveStar.enabled}
              value={settings.fiveStar.minPct}
              fallback={committed().fiveStar.minPct}
              limits={LIMITS.pct}
              onToggle={toggle((checked) => setSettings('fiveStar', 'enabled', checked))}
              onValue={edit((value) => setSettings('fiveStar', 'minPct', value))}
            />
            <Rule
              id="oneStar"
              message="popup_oneStar_rule"
              switchLabel={t('popup_oneStar')}
              fieldLabel={t('popup_oneStar_pct')}
              enabled={settings.oneStar.enabled}
              value={settings.oneStar.maxPct}
              fallback={committed().oneStar.maxPct}
              limits={LIMITS.pct}
              onToggle={toggle((checked) => setSettings('oneStar', 'enabled', checked))}
              onValue={edit((value) => setSettings('oneStar', 'maxPct', value))}
            />
            <div class="row">
              <Switch
                id="ratingBars"
                checked={settings.ratingBars}
                onChange={toggle((checked) => setSettings('ratingBars', checked))}
              />
              <label class="label" for="ratingBars">
                {t('popup_ratingBars')}
              </label>
            </div>
          </div>
          <p class="note">{t('popup_breakdown_note')}</p>

          <h2>{t('popup_display')}</h2>
          <div class="card">
            <label class="row">
              <span class="label">{t('popup_hideSponsored')}</span>
              <Switch
                checked={settings.hideSponsored}
                onChange={toggle((checked) => setSettings('hideSponsored', checked))}
              />
            </label>
            <label class="row">
              <span class="label">{t('popup_showUnrated')}</span>
              <Switch checked={settings.showUnrated} onChange={toggle((checked) => setSettings('showUnrated', checked))} />
            </label>
            <HelpRow id="sortBy" explainers={explainers}>
              <select
                id="sortBy"
                aria-describedby="sortBy-note"
                value={settings.sortBy}
                onChange={(event) => {
                  setSettings('sortBy', event.currentTarget.value as Sort);
                  commit();
                }}
              >
                {SORTS.map((sort) => (
                  <option value={sort}>{t(`sort_${sort}`)}</option>
                ))}
              </select>
            </HelpRow>
          </div>
          <p class="note" id="sortBy-note">
            {t('popup_sortBy_note')}
          </p>
        </fieldset>

        <div class="reset">
          <p role="status">{undoable() ? t('popup_reset_done') : ''}</p>
          <button type="button" onClick={() => (undoable() ? undo() : reset())}>
            {undoable() ? t('popup_undo') : t('popup_reset')}
          </button>
        </div>
      </Show>
    </>
  );
}
