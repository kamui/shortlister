import { Show, createSignal, onCleanup, onMount } from 'solid-js';
import { createStore, reconcile, unwrap } from 'solid-js/store';
import { browser } from '#imports';
import { hostPermissions } from '../../lib/amazon-domains';
import { t } from '../../lib/i18n';
import { loadSettings, saveSettings, watchSettings } from '../../lib/settings';
import { DEFAULT_SETTINGS, LIMITS, normalizeSettings, type Range, type Settings } from '../../lib/settings-model';
import { NumberField, RangeSlider, Switch } from './controls';

export const TYPING_DEBOUNCE_MS = 400;
/** `storage.sync` rejects more than 120 writes a minute, so commits closer together than this share one write. */
export const WRITE_INTERVAL_MS = 1000;
const RATINGS_LADDER = [0, 5, 10, 25, 50, 100, 250, 500, 1000, 2500, 5000, 10000, 25000, 50000, 100000];

function createSettings() {
  const [settings, setSettings] = createStore<Settings>(structuredClone(DEFAULT_SETTINGS));
  const [loaded, setLoaded] = createSignal(false);
  let typing: ReturnType<typeof setTimeout> | undefined;
  let trailing: ReturnType<typeof setTimeout> | undefined;
  let dirty = false;
  let writing = 0;
  let missedOutside = false;
  let lastWrite = Number.NEGATIVE_INFINITY;
  let stored = '';
  let sent = '';

  const normalize = () => {
    const next = normalizeSettings(unwrap(settings));
    setSettings(reconcile(next));
    return next;
  };

  const accept = (next: Settings) => {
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
    if (json === stored) {
      if (!writing) catchUp();
      return;
    }
    writing++;
    sent = json;
    lastWrite = Date.now();
    saveSettings(next)
      .then(
        () => (stored = json),
        () => (dirty = true),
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
    const wait = lastWrite + WRITE_INTERVAL_MS - Date.now();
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

  const reset = () => {
    setSettings(reconcile(structuredClone(DEFAULT_SETTINGS)));
    commit();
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
  });

  onMount(async () => {
    const next = await loadSettings().catch(() => undefined);
    if (next) accept(next);
    setLoaded(true);
  });

  return { settings, setSettings, loaded, commit, type, reset };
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

function nearestRung(value: number): number {
  let best = 0;
  RATINGS_LADDER.forEach((rung, index) => {
    if (Math.abs(rung - value) < Math.abs(RATINGS_LADDER[best]! - value)) best = index;
  });
  return best;
}

const SLOT = '';

/** A switch that gates a percentage; the message decides where the field and the % sign sit in the sentence. */
function PercentRule(props: {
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
      <Switch label={props.switchLabel} checked={props.enabled} onChange={props.onToggle} />
      <span class="label">{parts()[0]}</span>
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

export function App() {
  const { settings, setSettings, loaded, commit, type, reset } = createSettings();
  const access = createHostAccess();
  const starFormat = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const countFormat = new Intl.NumberFormat();
  const stars = (value: number) => t('popup_stars_value', starFormat.format(value));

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
          <h1 id="title">{t('popup_title')}</h1>
          <p>{t('popup_tagline')}</p>
        </div>
        <Show when={loaded()}>
          <Switch
            labelledBy="title"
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
        <h2>{t('popup_thresholds')}</h2>
        <div class="card">
          <RangeSlider
            label={t('popup_stars')}
            endLabels={{ min: t('popup_stars_min'), max: t('popup_stars_max') }}
            readout={t('popup_range', stars(settings.stars.min), stars(settings.stars.max))}
            range={settings.stars}
            positions={LIMITS.stars}
            toPosition={(value) => value}
            fromPosition={(position) => position}
            valueText={(value) => t('popup_stars_valuetext', starFormat.format(value))}
            onValue={editRange('stars')}
          />
          <RangeSlider
            label={t('popup_ratings')}
            endLabels={{ min: t('popup_ratings_min'), max: t('popup_ratings_max') }}
            readout={t(
              'popup_range',
              countFormat.format(settings.ratings.min),
              countFormat.format(settings.ratings.max),
            )}
            range={settings.ratings}
            positions={{ min: 0, max: RATINGS_LADDER.length - 1, step: 1 }}
            toPosition={nearestRung}
            fromPosition={(position) => RATINGS_LADDER[position]!}
            valueText={(value) => t('popup_ratings_valuetext', countFormat.format(value))}
            onValue={editRange('ratings')}
          />
        </div>
        <p class="note">{t('popup_thresholds_note')}</p>

        <h2>{t('popup_results')}</h2>
        <div class="card">
          <div class="row">
            <label class="label" for="targetResults">
              {t('popup_targetResults')}
            </label>
            <NumberField
              id="targetResults"
              value={settings.targetResults}
              limits={LIMITS.targetResults}
              onValue={edit((value) => setSettings('targetResults', value))}
            />
          </div>
          <div class="row">
            <label class="label" for="minResults">
              {t('popup_minResults')}
            </label>
            <NumberField
              id="minResults"
              value={settings.minResults}
              limits={LIMITS.minResults}
              onValue={edit((value) => setSettings('minResults', value))}
            />
          </div>
        </div>

        <h2>{t('popup_breakdown')}</h2>
        <div class="card">
          <PercentRule
            message="popup_fiveStar_rule"
            switchLabel={t('popup_fiveStar')}
            fieldLabel={t('popup_fiveStar_pct')}
            enabled={settings.fiveStar.enabled}
            value={settings.fiveStar.minPct}
            onToggle={toggle((checked) => setSettings('fiveStar', 'enabled', checked))}
            onValue={edit((value) => setSettings('fiveStar', 'minPct', value))}
          />
          <PercentRule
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
          <label class="row">
            <span class="label">{t('popup_sortByScore')}</span>
            <Switch checked={settings.sortByScore} onChange={toggle((checked) => setSettings('sortByScore', checked))} />
          </label>
        </div>

        <button type="button" class="reset" onClick={reset}>
          {t('popup_reset')}
        </button>
      </Show>
    </>
  );
}
