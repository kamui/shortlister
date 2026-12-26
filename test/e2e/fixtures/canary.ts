import { SPONSORED_BRAND_WIDGET, SPONSORED_LABEL_WIDGET } from '../../fixtures/amazon';
import type { Fixture } from './pages';

const LOCALES: Record<string, Fixture['locale']> = {
  'www.amazon.com': 'en',
  'www.amazon.co.uk': 'en',
  'www.amazon.de': 'de',
  'www.amazon.co.jp': 'ja',
};

/** 30 cards: 27 organic and 2 sponsored rated cards, and 1 unrated card, so the rating and popover rates are 29/30. All have a price. */
function cards(prefix: string): Fixture['cards'] {
  return Array.from({ length: 30 }, (_, i) => {
    const asin = `${prefix}-${String(i + 1).padStart(2, '0')}`;
    if (i === 17) return { asin };
    const stars = [4.8, 4.6, 4.3, 4.7, 4.1, 4.5][i % 6]!;
    const ratings = [12000, 640, 85, 3100, 21, 950][i % 5]! + i;
    if (i === 3) return { asin, stars, ratings, sponsored: 'AdHolder' };
    if (i === 11) return { asin, stars, ratings, sponsored: 'label' };
    return { asin, stars, ratings };
  });
}

/** The canary's searches on every store it checks; the query's first word picks the layout. */
export function canaryFixtureFor(url: URL): Fixture | null {
  const locale = LOCALES[url.hostname];
  const word = (url.searchParams.get('k') ?? '').split(/[\s-]/)[0];
  if (!locale || (word !== 'usb' && word !== 'mystery')) return null;
  const grid = word === 'usb';
  return {
    host: url.hostname,
    locale,
    layout: grid ? 'grid' : 'list',
    cardHeight: grid ? 160 : 90,
    cards: cards(grid ? 'CANARY-G' : 'CANARY-L'),
    widgets: [
      { before: 0, html: SPONSORED_BRAND_WIDGET, sponsored: true },
      { before: 12, html: SPONSORED_LABEL_WIDGET, sponsored: true },
    ],
  };
}
