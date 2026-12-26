import { countFormat, starFormat, t } from '../../lib/i18n';
import { SORTS, type Sort } from '../../lib/settings-model';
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
      /** Null when the page keeps Amazon's order whatever is picked here, such as on another Amazon sort. */
      sort: Sort | null;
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

function appendElement<K extends keyof HTMLElementTagNameMap>(parent: Node, tag: K, hidden = false): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  element.dir = 'auto';
  element.hidden = hidden;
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

/** The message for a count, or null when there's nothing to count. */
function counted(key: string, count = 0): string | null {
  return count ? t(key, countFormat.format(count)) : null;
}

export function createStatusBar(opts: { onSort(sort: Sort): void; onToggleReveal(): void; onTogglePause(): void }): {
  mount(before: Element): void;
  update(state: StatusBarState): void;
  destroy(): void;
} {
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
  const line = () => appendElement(text, 'span', true);
  appendElement(text, 'strong').textContent = t('bar_brand');
  const summary = appendElement(text, 'span');
  summary.role = 'status';
  const thresholds = line();
  const sponsored = line();
  const fallback = line();
  const checking = line();
  const unchecked = line();
  const rateLimited = line();
  rateLimited.className = 'warning';

  const actions = bar.appendChild(document.createElement('div'));
  actions.className = 'actions';
  const sort = appendElement(actions, 'label', true);
  sort.textContent = t('bar_this_page');
  const select = sort.appendChild(document.createElement('select'));
  select.setAttribute('aria-label', t('bar_sort'));
  for (const value of SORTS) {
    const option = appendElement(select, 'option');
    option.value = value;
    option.textContent = t('sort_' + value);
  }
  select.addEventListener('change', () => opts.onSort(select.value as Sort));
  const amazonOrder = appendElement(actions, 'span', true);
  const button = (onClick: () => void) => {
    const element = appendElement(actions, 'button', true);
    element.type = 'button';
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
          ? t('bar_showing', countFormat.format(state.shown), countFormat.format(state.total))
          : t(`bar_${state.mode}`),
      );
      setLine(
        thresholds,
        normal && t('bar_thresholds', starFormat.format(normal.thresholds.stars), countFormat.format(normal.thresholds.ratings)),
      );
      setLine(sponsored, counted('bar_sponsored', normal?.sponsoredHidden));
      setLine(fallback, counted('bar_fallback', normal?.fallbackAdded));
      setLine(checking, counted('bar_checking', breakdown?.checking));
      setLine(unchecked, counted('bar_unchecked', breakdown?.unavailable));
      setLine(rateLimited, breakdown?.rateLimited ? t('bar_rate_limited') : null);

      let pauseLabel: string | null = null;
      if (state.mode === 'paused') pauseLabel = t('bar_resume');
      else if (normal) pauseLabel = t('bar_pause');
      const order = normal?.sort;
      sort.hidden = !order;
      // Setting the value it already has can move the highlight in an open menu.
      if (order && select.value !== order) select.value = order;
      setLine(amazonOrder, normal && !order ? t('bar_amazon_order') : null);
      setLine(reveal, normal?.revealed ? t('bar_hide') : counted('bar_show_hidden', normal?.hiddenCount));
      setLine(pause, pauseLabel);
      if (root.activeElement?.closest('.actions [hidden]')) (pause.hidden ? gear : pause).focus();
    },
    destroy() {
      menu.close();
      host.remove();
    },
  };
}
