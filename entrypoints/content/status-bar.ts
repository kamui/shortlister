import { t } from '../../lib/i18n';
import type { Thresholds } from '../../lib/sift';
import { attachSettingsMenu } from './settings-menu';
import CSS from './status-bar.css?inline';

export type StatusBarState =
  | { mode: 'off' }
  | { mode: 'paused' }
  | { mode: 'unreadable' }
  | { mode: 'empty' }
  | {
      mode: 'normal';
      shown: number;
      total: number;
      thresholds: Thresholds;
      sponsoredHidden: number;
      fallbackAdded: number;
      hiddenCount: number;
      revealed: boolean;
      breakdown: { checking: number; unavailable: number; rateLimited: boolean } | null;
    };

const GEAR_ICON =
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" aria-hidden="true"><circle cx="8" cy="8" r="2.25"/>' +
  '<path d="M13.2 6.8 14.9 7v2l-1.7.2-.7 1.6 1.1 1.4-1.4 1.4-1.4-1.1-1.6.7-.2 1.7H7l-.2-1.7-1.6-.7-1.4 1.1-1.4-1.4 1.1-1.4-.7-1.6L1.1 9V7l1.7-.2.7-1.6-1.1-1.4 1.4-1.4 1.4 1.1 1.6-.7L7 1.1h2l.2 1.7 1.6.7 1.4-1.1 1.4 1.4-1.1 1.4z"/></svg>';

export const STATUS_BAR_ATTR = 'shortlister-status-bar';

function appendElement<K extends keyof HTMLElementTagNameMap>(parent: Node, tag: K): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.dir = 'auto';
  parent.appendChild(element);
  return element;
}

// Rewriting identical text would make screen readers repeat the live region.
function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

function setLine(element: HTMLElement, text: string | null): void {
  element.hidden = text === null;
  if (text !== null) setText(element, text);
}

export function createStatusBar(opts: { onToggleReveal(): void; onTogglePause(): void }): {
  mount(before: Element): void;
  update(state: StatusBarState): void;
  destroy(): void;
} {
  // The messages follow the browser's locale, not the page's, so the numbers do too.
  const count = new Intl.NumberFormat();
  const stars = new Intl.NumberFormat(undefined, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  // Built in, because a page can define a custom element first and read even its closed root through ElementInternals.
  const host = document.createElement('div');
  host.setAttribute(STATUS_BAR_ATTR, '');
  // Closed, so page scripts can't reach into the bar, though Firefox can still hand them the menu frame (see
  // settings-menu.ts). The e2e harness reads the bar through an open root.
  const root = host.attachShadow({ mode: __SHORTLISTER_E2E__ ? 'open' : 'closed' });
  root.appendChild(document.createElement('style')).textContent = CSS;
  const bar = root.appendChild(document.createElement('div'));
  bar.className = 'bar';

  const text = bar.appendChild(document.createElement('div'));
  text.className = 'text';
  const line = () => {
    const element = appendElement(text, 'span');
    element.hidden = true;
    return element;
  };
  appendElement(text, 'strong').textContent = t('bar_brand');
  const summary = appendElement(text, 'span');
  summary.setAttribute('role', 'status');
  const thresholds = line();
  const sponsored = line();
  const fallback = line();
  const checking = line();
  const unchecked = line();
  const rateLimited = line();
  rateLimited.className = 'warning';

  const actions = bar.appendChild(document.createElement('div'));
  actions.className = 'actions';
  const button = (onClick: () => void) => {
    const element = appendElement(actions, 'button');
    element.type = 'button';
    element.hidden = true;
    element.addEventListener('click', onClick);
    return element;
  };
  const reveal = button(() => opts.onToggleReveal());
  reveal.className = 'reveal';
  const pause = button(() => opts.onTogglePause());
  const gear = appendElement(actions, 'button');
  gear.type = 'button';
  gear.className = 'gear';
  gear.setAttribute('aria-label', t('bar_settings'));
  gear.append(new DOMParser().parseFromString(GEAR_ICON, 'image/svg+xml').documentElement);
  const panel = bar.appendChild(document.createElement('div'));
  panel.className = 'menu';
  const menu = attachSettingsMenu(host, gear, panel);

  return {
    mount(before) {
      before.before(host);
    },
    update(state) {
      const normal = state.mode === 'normal' ? state : null;
      const breakdown = normal?.breakdown;

      setText(
        summary,
        state.mode === 'normal'
          ? t('bar_showing', count.format(state.shown), count.format(state.total))
          : t(`bar_${state.mode}`),
      );
      setLine(
        thresholds,
        normal && t('bar_thresholds', stars.format(normal.thresholds.stars), count.format(normal.thresholds.ratings)),
      );
      setLine(sponsored, normal?.sponsoredHidden ? t('bar_sponsored', count.format(normal.sponsoredHidden)) : null);
      setLine(fallback, normal?.fallbackAdded ? t('bar_fallback', count.format(normal.fallbackAdded)) : null);
      setLine(checking, breakdown?.checking ? t('bar_checking', count.format(breakdown.checking)) : null);
      setLine(unchecked, breakdown?.unavailable ? t('bar_unchecked', count.format(breakdown.unavailable)) : null);
      setLine(rateLimited, breakdown?.rateLimited ? t('bar_rate_limited') : null);

      let revealLabel: string | null = null;
      if (normal?.revealed) revealLabel = t('bar_hide');
      else if (normal?.hiddenCount) revealLabel = t('bar_show_hidden', count.format(normal.hiddenCount));
      let pauseLabel: string | null = null;
      if (state.mode === 'paused') pauseLabel = t('bar_resume');
      else if (normal) pauseLabel = t('bar_pause');
      if (
        (revealLabel === null && root.activeElement === reveal) ||
        (pauseLabel === null && root.activeElement === pause)
      )
        (pauseLabel === null ? gear : pause).focus();
      setLine(reveal, revealLabel);
      setLine(pause, pauseLabel);
    },
    destroy() {
      menu.close();
      host.remove();
    },
  };
}
