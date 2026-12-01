import { t } from '../../lib/i18n';
import type { Thresholds } from '../../lib/sift';

export type StatusBarState =
  | { mode: 'paused' }
  | { mode: 'unreadable' }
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

// The host needs `!important`: a page rule that matches it beats an unimportant `:host` rule.
const CSS = `
:host { all: initial !important; display: block !important; }
.bar {
  display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 14px;
  margin-bottom: 8px; padding: 6px 8px; padding-inline-start: 12px;
  border: 1px solid #e1e1e5; border-radius: 10px; background: #f7f7f8; color: #1d1d20;
  font: 13px/1.4 system-ui, -apple-system, 'Segoe UI', Roboto, sans-serif;
}
.text { display: flex; flex: 1 1 20em; flex-wrap: wrap; align-items: center; gap: 4px 14px; }
strong { color: #b8404a; }
[role='status'] { font-weight: 600; }
.warning { padding: 1px 8px; border: 1px solid #ffd15c; border-radius: 6px; background: #fff3dc; color: #5c3b00; }
.actions { display: flex; gap: 8px; margin-inline-start: auto; }
button {
  padding: 3px 10px; border: 1px solid #8a8a93; border-radius: 8px; background: #fff;
  color: inherit; font: inherit; cursor: pointer;
}
.reveal { min-width: 11em; }
button:hover { border-color: #b8404a; color: #b8404a; }
button:focus-visible { outline: 2px solid #5f7891; outline-offset: 2px; }
[hidden] { display: none !important; }
@media (forced-colors: active) {
  .bar, .warning { border-color: CanvasText; }
  button, button:hover { border-color: ButtonText; color: ButtonText; }
  button:focus-visible { outline-color: Highlight; }
}
`;

export const STATUS_BAR_TAG = 'shortlister-status-bar';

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
  const host = document.createElement(STATUS_BAR_TAG);
  const root = host.attachShadow({ mode: 'open' });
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
  actions.hidden = true;
  const button = (onClick: () => void) => {
    const element = appendElement(actions, 'button');
    element.type = 'button';
    element.addEventListener('click', onClick);
    return element;
  };
  const reveal = button(() => opts.onToggleReveal());
  reveal.className = 'reveal';
  const pause = button(() => opts.onTogglePause());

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
          : t(state.mode === 'paused' ? 'bar_paused' : 'bar_unreadable'),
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

      actions.hidden = state.mode === 'unreadable';
      let revealLabel: string | null = null;
      if (normal?.revealed) revealLabel = t('bar_hide');
      else if (normal?.hiddenCount) revealLabel = t('bar_show_hidden', count.format(normal.hiddenCount));
      if (revealLabel === null && root.activeElement === reveal) pause.focus();
      setLine(reveal, revealLabel);
      setText(pause, t(state.mode === 'paused' ? 'bar_resume' : 'bar_pause'));
    },
    destroy() {
      host.remove();
    },
  };
}
