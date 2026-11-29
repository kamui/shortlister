import { Show, createSignal, onCleanup, onMount } from 'solid-js';
import { createStore, reconcile, unwrap } from 'solid-js/store';
import { browser } from '#imports';
import { hostPermissions } from '../../lib/amazon-domains';
import { t } from '../../lib/i18n';
import { loadSettings, saveSettings, watchSettings } from '../../lib/settings';
import { DEFAULT_SETTINGS, LIMITS, normalizeSettings, type Range, type Settings } from '../../lib/settings-model';

export const TYPING_DEBOUNCE_MS = 400;

function createSettings() {
  const [settings, setSettings] = createStore<Settings>(structuredClone(DEFAULT_SETTINGS));
  const [loaded, setLoaded] = createSignal(false);
  let timer: ReturnType<typeof setTimeout> | undefined;
  let writes = 0;

  const persist = () => {
    clearTimeout(timer);
    timer = undefined;
    const next = normalizeSettings(unwrap(settings));
    setSettings(reconcile(next));
    writes++;
    void saveSettings(next).finally(() => writes--);
  };

  const schedule = () => {
    clearTimeout(timer);
    timer = setTimeout(persist, TYPING_DEBOUNCE_MS);
  };

  const flush = () => {
    if (timer !== undefined) persist();
  };

  const reset = () => {
    setSettings(reconcile(structuredClone(DEFAULT_SETTINGS)));
    persist();
  };

  const unwatch = watchSettings((next) => {
    if (timer === undefined && writes === 0) setSettings(reconcile(next));
  });
  window.addEventListener('pagehide', flush);
  onCleanup(() => {
    unwatch();
    window.removeEventListener('pagehide', flush);
  });

  onMount(async () => {
    setSettings(reconcile(await loadSettings()));
    setLoaded(true);
  });

  return { settings, setSettings, loaded, persist, schedule, reset };
}

function createHostAccess() {
  const origins = hostPermissions();
  const [granted, setGranted] = createSignal(true);
  onMount(async () => setGranted(await browser.permissions.contains({ origins })));
  // Firefox can close the popup while its prompt is open, so the next open re-checks `contains`.
  const request = async () => setGranted(await browser.permissions.request({ origins }));
  return { granted, request };
}

type FieldEvent = Event & { currentTarget: HTMLInputElement };

function NumberInput(props: {
  label: string;
  value: number;
  limits: Range;
  step?: number;
  disabled?: boolean;
  onValue(value: number, commit: boolean): void;
}) {
  const read = (event: FieldEvent, commit: boolean) => {
    const input = event.currentTarget;
    const value = input.value.trim() === '' ? Number.NaN : Number(input.value);
    if (Number.isFinite(value)) props.onValue(value, commit);
    else if (commit) input.value = String(props.value);
  };
  return (
    <input
      type="number"
      aria-label={props.label}
      min={props.limits.min}
      max={props.limits.max}
      step={props.step ?? 1}
      value={props.value}
      disabled={props.disabled}
      onInput={(event) => read(event, false)}
      onChange={(event) => read(event, true)}
    />
  );
}

function Switch(props: { label: string; checked: boolean; onChange(checked: boolean): void }) {
  return (
    <input
      type="checkbox"
      role="switch"
      aria-label={props.label}
      checked={props.checked}
      onChange={(event) => props.onChange(event.currentTarget.checked)}
    />
  );
}

export function App() {
  const { settings, setSettings, loaded, persist, schedule, reset } = createSettings();
  const access = createHostAccess();

  const edit = (apply: (value: number) => void) => (value: number, commit: boolean) => {
    apply(value);
    if (commit) persist();
    else schedule();
  };
  const toggle = (apply: (checked: boolean) => void) => (checked: boolean) => {
    apply(checked);
    persist();
  };

  return (
    <>
      <header class="header">
        <img src="/icon/48.png" width="32" height="32" alt="" />
        <div>
          <h1>Sifter</h1>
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
        <h2>{t('popup_thresholds')}</h2>
        <div class="card">
          <div class="row columns" aria-hidden="true">
            <span class="label" />
            <span class="column">{t('popup_lowest')}</span>
            <span class="column">{t('popup_highest')}</span>
          </div>
          <div class="row">
            <span class="label">{t('popup_stars')}</span>
            <NumberInput
              label={t('popup_stars_min')}
              value={settings.stars.min}
              limits={LIMITS.stars}
              step={LIMITS.stars.step}
              onValue={edit((value) => setSettings('stars', 'min', value))}
            />
            <NumberInput
              label={t('popup_stars_max')}
              value={settings.stars.max}
              limits={LIMITS.stars}
              step={LIMITS.stars.step}
              onValue={edit((value) => setSettings('stars', 'max', value))}
            />
          </div>
          <div class="row">
            <span class="label">{t('popup_ratings')}</span>
            <NumberInput
              label={t('popup_ratings_min')}
              value={settings.ratings.min}
              limits={LIMITS.ratings}
              onValue={edit((value) => setSettings('ratings', 'min', value))}
            />
            <NumberInput
              label={t('popup_ratings_max')}
              value={settings.ratings.max}
              limits={LIMITS.ratings}
              onValue={edit((value) => setSettings('ratings', 'max', value))}
            />
          </div>
        </div>
        <p class="note">{t('popup_thresholds_note')}</p>

        <h2>{t('popup_results')}</h2>
        <div class="card">
          <div class="row">
            <span class="label">{t('popup_targetResults')}</span>
            <NumberInput
              label={t('popup_targetResults')}
              value={settings.targetResults}
              limits={LIMITS.targetResults}
              onValue={edit((value) => setSettings('targetResults', value))}
            />
          </div>
          <div class="row">
            <span class="label">{t('popup_minResults')}</span>
            <NumberInput
              label={t('popup_minResults')}
              value={settings.minResults}
              limits={LIMITS.minResults}
              onValue={edit((value) => setSettings('minResults', value))}
            />
          </div>
        </div>

        <h2>{t('popup_breakdown')}</h2>
        <div class="card">
          <div class="row">
            <span class="label">{t('popup_fiveStar')}</span>
            <NumberInput
              label={t('popup_fiveStar_pct')}
              value={settings.fiveStar.minPct}
              limits={LIMITS.pct}
              disabled={!settings.fiveStar.enabled}
              onValue={edit((value) => setSettings('fiveStar', 'minPct', value))}
            />
            <span class="unit">%</span>
            <Switch
              label={t('popup_fiveStar')}
              checked={settings.fiveStar.enabled}
              onChange={toggle((checked) => setSettings('fiveStar', 'enabled', checked))}
            />
          </div>
          <div class="row">
            <span class="label">{t('popup_oneStar')}</span>
            <NumberInput
              label={t('popup_oneStar_pct')}
              value={settings.oneStar.maxPct}
              limits={LIMITS.pct}
              disabled={!settings.oneStar.enabled}
              onValue={edit((value) => setSettings('oneStar', 'maxPct', value))}
            />
            <span class="unit">%</span>
            <Switch
              label={t('popup_oneStar')}
              checked={settings.oneStar.enabled}
              onChange={toggle((checked) => setSettings('oneStar', 'enabled', checked))}
            />
          </div>
        </div>
        <p class="note">{t('popup_breakdown_note')}</p>

        <h2>{t('popup_display')}</h2>
        <div class="card">
          <label class="row">
            <span class="label">{t('popup_hideSponsored')}</span>
            <Switch
              label={t('popup_hideSponsored')}
              checked={settings.hideSponsored}
              onChange={toggle((checked) => setSettings('hideSponsored', checked))}
            />
          </label>
          <label class="row">
            <span class="label">{t('popup_showUnrated')}</span>
            <Switch
              label={t('popup_showUnrated')}
              checked={settings.showUnrated}
              onChange={toggle((checked) => setSettings('showUnrated', checked))}
            />
          </label>
          <label class="row">
            <span class="label">{t('popup_sortByScore')}</span>
            <Switch
              label={t('popup_sortByScore')}
              checked={settings.sortByScore}
              onChange={toggle((checked) => setSettings('sortByScore', checked))}
            />
          </label>
        </div>

        <button type="button" class="reset" onClick={reset}>
          {t('popup_reset')}
        </button>
      </Show>
    </>
  );
}
