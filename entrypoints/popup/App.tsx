import { Show, createSignal, onCleanup, onMount, type JSX } from 'solid-js';
import { createStore, reconcile, unwrap } from 'solid-js/store';
import { browser } from '#imports';
import { hostPermissions } from '../../lib/amazon-domains';
import { t } from '../../lib/i18n';
import { loadSettings, saveSettings, watchSettings } from '../../lib/settings';
import { DEFAULT_SETTINGS, LIMITS, normalizeSettings, type Range, type Settings } from '../../lib/settings-model';
import { NumberField, RangeSlider, Switch, TYPING_DEBOUNCE_MS } from './controls';

/** `storage.sync` rejects more than 120 writes a minute, so commits closer together than this share one write. */
export const WRITE_INTERVAL_MS = 1000;
export const MAX_RETRY_MS = 60_000;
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
  let dirty = false;
  let writing = 0;
  let missedOutside = false;
  let synced = false;
  let failures = 0;
  let lastWrite = Number.NEGATIVE_INFINITY;
  let stored = '';
  let sent = '';

  const normalize = () => {
    const next = normalizeSettings(unwrap(settings));
    setSettings(reconcile(next));
    return next;
  };

  const accept = (next: Settings) => {
    if (!synced) endUndo();
    synced = true;
    stored = JSON.stringify(next);
    setSettings(reconcile(next));
  };

  const write = (flush = false) => {
    clearTimeout(trailing);
    trailing = undefined;
    if (typing !== undefined && !flush) return;
    clearTimeout(typing);
    typing = undefined;
    const next = normalize();
    const json = JSON.stringify(next);
    dirty = false;
    if (synced && json === stored) {
      if (!writing) catchUp();
      return;
    }
    writing++;
    sent = json;
    lastWrite = Date.now();
    // Until a read succeeds the store holds defaults, and writing them would overwrite the user's settings.
    const request = synced ? saveSettings(next).then(() => (stored = json)) : loadSettings().then(accept);
    request
      .then(
        () => (failures = 0),
        () => {
          failures++;
          dirty = true;
        },
      )
      .finally(settle);
  };

  const settle = () => {
    if (--writing > 0) return;
    if (dirty) schedule();
    else catchUp();
  };

  const catchUp = () => {
    if (!missedOutside) return;
    missedOutside = false;
    loadSettings().then(
      (next) => dirty || writing || accept(next),
      () => {},
    );
  };

  const schedule = () => {
    if (writing || trailing !== undefined || typing !== undefined) return;
    const wait = lastWrite + Math.min(WRITE_INTERVAL_MS * 2 ** failures, MAX_RETRY_MS) - Date.now();
    if (wait > 0) trailing = setTimeout(write, wait);
    else write();
  };

  const commit = () => {
    clearTimeout(typing);
    typing = undefined;
    dirty = true;
    normalize();
    schedule();
  };

  const type = () => {
    dirty = true;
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

  const unwatch = watchSettings((next) => {
    if (!dirty && !writing) accept(next);
    else if (JSON.stringify(next) !== sent) missedOutside = true;
  });
  const flush = () => dirty && write(true);
  window.addEventListener('pagehide', flush);
  onCleanup(() => {
    unwatch();
    window.removeEventListener('pagehide', flush);
    clearTimeout(typing);
    clearTimeout(trailing);
    clearTimeout(undoTimer);
  });

  onMount(async () => {
    const next = await loadSettings().catch(() => undefined);
    if (next) accept(next);
    else {
      dirty = true;
      schedule();
    }
    setLoaded(true);
  });

  return {
    settings,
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
  onMount(() => browser.permissions.contains({ origins }).then(setGranted, () => {}));
  // Firefox can close the popup while its prompt is open, so the next open re-checks `contains`.
  const request = () => browser.permissions.request({ origins }).then(setGranted, () => {});
  return { granted, request };
}

/** Moving one end past the other drags the other along, so the end the user moved keeps its value. */
function pushBound(range: Range, end: keyof Range, value: number): Range {
  return end === 'min' ? { min: value, max: Math.max(range.max, value) } : { min: Math.min(range.min, value), max: value };
}

const SLOT = '\uE000';

/** A switch that gates a percentage; the message decides where the field and the % sign sit in the sentence. */
function PercentRule(props: {
  id: string;
  message: string;
  switchLabel: string;
  fieldLabel: string;
  enabled: boolean;
  value: number;
  onToggle(checked: boolean): void;
  onValue(value: number, commit: boolean): void;
}) {
  const parts = () => t(props.message, SLOT).split(SLOT);
  return (
    <div class="row">
      <Switch id={props.id} label={props.switchLabel} checked={props.enabled} onChange={props.onToggle} />
      <label class="label" for={props.id}>
        {parts()[0]}
      </label>
      <NumberField
        label={props.fieldLabel}
        value={props.value}
        limits={LIMITS.pct}
        disabled={!props.enabled}
        onValue={props.onValue}
      />
      <span class="unit">{parts()[1]}</span>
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
  const { settings, setSettings, loaded, commit, type, reset, undo, undoable } = createSettings();
  const access = createHostAccess();
  const starFormat = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const countFormat = new Intl.NumberFormat();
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
  const editRange = (key: 'stars' | 'ratings') => (end: keyof Range, value: number, done: boolean) =>
    edit((next) => setSettings(key, pushBound(settings[key], end, next)))(value, done);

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
        <div class="heading">
          <h2>{t('popup_thresholds')}</h2>
          <InfoButton id="thresholds" explainers={explainers} />
        </div>
        <Help id="thresholds" explainers={explainers} />
        <div class="card">
          <RangeSlider
            label={t('popup_stars')}
            endLabels={{ min: t('popup_stars_min'), max: t('popup_stars_max') }}
            readout={t('popup_cutoffs', stars(settings.stars.min), stars(settings.stars.max))}
            range={settings.stars}
            ladder={STARS_LADDER}
            valueText={(value) => t('popup_stars_valuetext', starFormat.format(value))}
            onValue={editRange('stars')}
          />
          <RangeSlider
            label={t('popup_ratings')}
            endLabels={{ min: t('popup_ratings_min'), max: t('popup_ratings_max') }}
            readout={t(
              'popup_cutoffs',
              countFormat.format(settings.ratings.min),
              countFormat.format(settings.ratings.max),
            )}
            range={settings.ratings}
            ladder={RATINGS_LADDER}
            valueText={(value) => t('popup_ratings_valuetext', countFormat.format(value))}
            onValue={editRange('ratings')}
          />
        </div>
        <p class="note">{t('popup_thresholds_note')}</p>

        <h2>{t('popup_results')}</h2>
        <div class="card">
          <HelpRow id="targetResults" explainers={explainers}>
            <NumberField
              id="targetResults"
              value={settings.targetResults}
              limits={LIMITS.targetResults}
              onValue={edit((value) => setSettings('targetResults', value))}
            />
          </HelpRow>
          <HelpRow id="minResults" explainers={explainers}>
            <NumberField
              id="minResults"
              value={settings.minResults}
              limits={LIMITS.minResults}
              onValue={edit((value) => setSettings('minResults', value))}
            />
          </HelpRow>
        </div>

        <h2>{t('popup_breakdown')}</h2>
        <div class="card">
          <PercentRule
            id="fiveStar"
            message="popup_fiveStar_rule"
            switchLabel={t('popup_fiveStar')}
            fieldLabel={t('popup_fiveStar_pct')}
            enabled={settings.fiveStar.enabled}
            value={settings.fiveStar.minPct}
            onToggle={toggle((checked) => setSettings('fiveStar', 'enabled', checked))}
            onValue={edit((value) => setSettings('fiveStar', 'minPct', value))}
          />
          <PercentRule
            id="oneStar"
            message="popup_oneStar_rule"
            switchLabel={t('popup_oneStar')}
            fieldLabel={t('popup_oneStar_pct')}
            enabled={settings.oneStar.enabled}
            value={settings.oneStar.maxPct}
            onToggle={toggle((checked) => setSettings('oneStar', 'enabled', checked))}
            onValue={edit((value) => setSettings('oneStar', 'maxPct', value))}
          />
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
          <HelpRow id="sortByScore" explainers={explainers}>
            <Switch
              id="sortByScore"
              checked={settings.sortByScore}
              onChange={toggle((checked) => setSettings('sortByScore', checked))}
            />
          </HelpRow>
        </div>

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
