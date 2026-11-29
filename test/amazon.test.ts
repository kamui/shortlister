import { beforeEach, describe, expect, test } from 'vitest';
import {
  findResultCards,
  findSponsoredWidgets,
  isCaptchaPage,
  isSearchPath,
  parseBreakdown,
  readCard,
} from '../lib/amazon';
import source from '../lib/amazon.ts?raw';
import {
  BASE_URL,
  CAPTCHA_FORM_PAGE,
  CAPTCHA_IMAGE_PAGE,
  PLAIN_WIDGET,
  SPONSORED_BRAND_WIDGET,
  SPONSORED_CAROUSEL_WIDGET,
  SPONSORED_LABEL_WIDGET,
  card,
  popover,
  popoverPath,
  searchPage,
} from './fixtures/amazon';

function mount(html: string): HTMLElement {
  document.body.innerHTML = html;
  return document.body;
}

function readOne(html: string, baseUrl = BASE_URL) {
  const [el] = findResultCards(mount(searchPage(html)));
  if (!el) throw new Error('fixture has no result card');
  return readCard(el, baseUrl);
}

beforeEach(() => {
  document.body.innerHTML = '';
});

test('imports nothing from WXT and never reads the global location', () => {
  expect(source).not.toMatch(/['"](#imports|wxt(\/[^'"]*)?|@wxt-dev\/[^'"]*)['"]/);
  expect(source).not.toMatch(/\blocation\b/);
});

describe('isSearchPath', () => {
  test.each(['/s', '/s/ref=x', '/-/en/s', '/some-slug/s'])('matches %s', (path) => {
    expect(isSearchPath(path)).toBe(true);
  });

  test.each(['/stores/x', '/sp', '/dp/B0', '/', '/gp/s-help'])('rejects %s', (path) => {
    expect(isSearchPath(path)).toBe(false);
  });
});

describe('findResultCards', () => {
  test('returns only slot children that are result cards with an ASIN', () => {
    const root = mount(
      searchPage(
        card({ asin: 'B0AAAAAAA1' }),
        PLAIN_WIDGET,
        '<div data-component-type="s-search-result" data-asin="" class="s-result-item"></div>',
        card({ asin: 'B0AAAAAAA2' }),
      ) + `<div>${card({ asin: 'B0OUTSIDE1' })}</div>`,
    );
    expect(findResultCards(root).map((el) => el.dataset.asin)).toEqual(['B0AAAAAAA1', 'B0AAAAAAA2']);
  });
});

describe('findSponsoredWidgets', () => {
  test('returns non-card slot children marked AdHolder or carrying a sponsored label', () => {
    const root = mount(
      searchPage(
        card({ sponsored: 'AdHolder' }),
        SPONSORED_BRAND_WIDGET,
        PLAIN_WIDGET,
        SPONSORED_LABEL_WIDGET,
        SPONSORED_CAROUSEL_WIDGET,
      ),
    );
    expect(findSponsoredWidgets(root).map((el) => el.dataset.componentType)).toEqual([
      'sp-sponsored-result',
      's-ads-metrics',
      's-impression-logger',
    ]);
  });
});

describe('readCard', () => {
  test.each([
    ['English', '4.7 out of 5 stars', '92,216 ratings', 4.7, 92216],
    ['Japanese', '5つ星のうち4.3', '1,652 レーティング', 4.3, 1652],
    ['German', '4,5 von 5 Sternen', '12.345 Sternebewertungen', 4.5, 12345],
    ['French', '4,6 sur 5 étoiles', '3 210 évaluations', 4.6, 3210],
    ['Indian grouping', '4.2 out of 5 stars', '1,23,456 ratings', 4.2, 123456],
    ['Arabic-Indic', '٤٫٥ من ٥ نجوم', '١٢٬٣٤٥ تقييم', 4.5, 12345],
  ])('reads a %s rating and count', (_, ratingLabel, countLabel, rating, ratingsCount) => {
    expect(readOne(card({ asin: 'B0LANG0001', ratingLabel, countLabel }))).toEqual({
      asin: 'B0LANG0001',
      rating,
      ratingsCount,
      sponsored: false,
      popoverUrl: `https://www.amazon.com${popoverPath('B0LANG0001')}`,
    });
  });

  test('falls back to the star icon and the review link text', () => {
    const data = readOne(card({ ratingLabel: '4.1 out of 5 stars', countLabel: '(2,048)', legacy: true }));
    expect(data).toMatchObject({ rating: 4.1, ratingsCount: 2048 });
  });

  test('reads a co.jp count from the review link label, ignoring its abbreviated text', () => {
    const data = readOne(card({ ratingLabel: '5つ星のうち4.3', countLabel: '15,755 レーティング', bareCount: '(1.5万)' }));
    expect(data).toMatchObject({ rating: 4.3, ratingsCount: 15755 });
  });

  test.each(['(9.9K)', '(1.5万)'])('does not read abbreviated link text %s as a count', (countLabel) => {
    const data = readOne(card({ ratingLabel: '4.1 out of 5 stars', countLabel, legacy: true }));
    expect(data.ratingsCount).toBeNull();
  });

  test('falls through an empty aria-label to plain link text', () => {
    const data = readOne(card({ ratingLabel: '4.3 out of 5 stars', countLabel: '', bareCount: '(2,048)' }));
    expect(data.ratingsCount).toBe(2048);
  });

  test('skips an unrelated popover before the rating popover', () => {
    const other = `<span data-a-popover="{&quot;url&quot;:&quot;/gp/delivery/popover&quot;}"></span>`;
    const html = card({ asin: 'B0SKIP0001', ratingLabel: '4.7 out of 5 stars' }).replace(
      '<div class="puis-card-container s-card-container">',
      `<div class="puis-card-container s-card-container">${other}`,
    );
    expect(readOne(html).popoverUrl).toBe(`https://www.amazon.com${popoverPath('B0SKIP0001')}`);
  });

  test('reads a card with no reviews as unrated', () => {
    expect(readOne(card({ asin: 'B0NOREVIEW' }))).toEqual({
      asin: 'B0NOREVIEW',
      rating: null,
      ratingsCount: null,
      sponsored: false,
      popoverUrl: null,
    });
  });

  test('reads a rating without a count', () => {
    expect(readOne(card({ ratingLabel: '5.0 out of 5 stars' }))).toMatchObject({ rating: 5, ratingsCount: null });
  });

  test.each(['AdHolder', 'label', 'info-icon', 'sspa-link'] as const)('detects a sponsored card by %s', (sponsored) => {
    expect(readOne(card({ sponsored, ratingLabel: '4.4 out of 5 stars', countLabel: '10 ratings' })).sponsored).toBe(
      true,
    );
  });

  test('resolves the popover URL against the base URL of another store', () => {
    const data = readOne(card({ asin: 'B0JP000001', ratingLabel: '5つ星のうち4.3' }), 'https://www.amazon.co.jp/s?k=x');
    expect(data.popoverUrl).toBe(`https://www.amazon.co.jp${popoverPath('B0JP000001')}`);
  });

  test.each([
    ['cross-origin', 'https://evil.example/review/widgets/average-customer-review/popover/?asin=B0'],
    ['protocol-relative cross-origin', '//evil.example/review/widgets/average-customer-review/popover/'],
    ['unrelated', '/gp/delivery/popover?asin=B0'],
    ['path-traversing', '/review/widgets/average-customer-review/../../../gp/cart/add'],
  ])('rejects a %s popover URL', (_, popoverUrl) => {
    expect(readOne(card({ ratingLabel: '4.7 out of 5 stars', popoverUrl })).popoverUrl).toBeNull();
  });

  test('ignores unparsable popover JSON', () => {
    const html = card({ ratingLabel: '4.7 out of 5 stars' }).replace(/data-a-popover="[^"]*"/, 'data-a-popover="{oops"');
    expect(readOne(html).popoverUrl).toBeNull();
  });
});

describe('parseBreakdown', () => {
  test('maps rows by filterByStar', () => {
    const shuffled = ['one_star', 'two_star', 'three_star', 'four_star', 'five_star'];
    expect(parseBreakdown(popover([4, 3, 5, 10, 78], { order: shuffled }))).toEqual({ fiveStarPct: 78, oneStarPct: 4 });
  });

  test('falls back to meter order without the mapping', () => {
    expect(parseBreakdown(popover([87, 8, 2, 1, 2], { mapped: false }))).toEqual({ fiveStarPct: 87, oneStarPct: 2 });
  });

  test.each([
    ['a missing meter', popover([87, 8, 2, 1], { mapped: false })],
    ['six unmapped meters', popover([47, 30, 10, 5, 5, 3], { mapped: false, order: ['a', 'b', 'c', 'd', 'e', 'f'] })],
    ['a non-integer value', popover([87.5, 8, 2, 1, 1])],
    ['a value over 100', popover([101, 8, 2, 1, 1])],
    ['an empty page', '<html><body></body></html>'],
  ])('returns null for %s', (_, html) => {
    expect(parseBreakdown(html)).toBeNull();
  });
});

describe('isCaptchaPage', () => {
  test.each([
    ['captcha form', CAPTCHA_FORM_PAGE, true],
    ['captcha image', CAPTCHA_IMAGE_PAGE, true],
    ['popover', popover([87, 8, 2, 1, 2]), false],
  ])('%s → %s', (_, html, expected) => {
    expect(isCaptchaPage(html)).toBe(expected);
  });
});
