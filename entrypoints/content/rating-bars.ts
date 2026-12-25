import { t } from '../../lib/i18n';

export const RATING_BARS_ATTR = 'data-shortlister-rating-bars';

/** Amazon's 5★ to 1★ histogram in miniature. `pcts` runs from 5★ to 1★. */
export function createRatingBars(pcts: number[]): HTMLElement {
  const bars = document.createElement('span');
  bars.setAttribute(RATING_BARS_ATTR, '');
  bars.setAttribute('role', 'img');
  bars.setAttribute('aria-label', t('card_rating_bars', ...pcts));
  for (const pct of pcts) {
    const track = document.createElement('span');
    if (pct > 0) {
      const fill = document.createElement('span');
      fill.style.width = `${pct}%`;
      track.append(fill);
    }
    bars.append(track);
  }
  return bars;
}
