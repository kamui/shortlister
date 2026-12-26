import { beforeEach, describe, expect, test } from 'vitest';
import {
  findPaginationLinks,
  findResultCards,
  findSponsoredWidgets,
  isCaptchaPage,
  isFeaturedSort,
  isSearchPath,
  parseBreakdown,
  readCard,
  readPrice,
} from '../lib/amazon';
import source from '../lib/amazon.ts?raw';
import {
  BASE_URL,
  CAPTCHA_FORM_PAGE,
  CAPTCHA_IMAGE_PAGE,
  MOBILE_SPONSORED_WIDGET,
  PLAIN_WIDGET,
  SPONSORED_BRAND_WIDGET,
  SPONSORED_CAROUSEL_WIDGET,
  SPONSORED_LABEL_WIDGET,
  card,
  mobileCard,
  mobileSearchPage,
  popover,
  priceBlock,
  popoverPath,
  searchPage,
  textPrice,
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

describe('isFeaturedSort', () => {
  test.each([
    '',
    '?k=cable',
    '?k=cable&s=',
    '?k=cable&s=featured-rank',
    '?k=cable&s=relevanceblender',
    '?k=novels&i=stripbooks&s=relevancerank&page=2',
  ])('recognises Featured on %s', (search) => {
    expect(isFeaturedSort(search)).toBe(true);
  });

  test.each([
    'price-asc-rank',
    'price-desc-rank',
    'review-rank',
    'date-desc-rank',
    'exact-aware-popularity-rank',
    'a-sort-amazon-adds-later',
  ])('is false when the shopper picked %s', (sort) => {
    expect(isFeaturedSort(`?k=cable&s=${sort}&page=2`)).toBe(false);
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

  test.each(['component', 'bare'] as const)('ignores the bars after a %s count disappears', (countShape) => {
    const html = mobileCard({ countShape, ratingLabel: '4.7 out of 5 stars', countLabel: '100 ratings' });
    const [el] = findResultCards(mount(mobileSearchPage(html)));
    expect(readCard(el!, BASE_URL).ratingsCount).toBe(100);
    el!.querySelector('[aria-label="100 ratings"]')!.outerHTML =
      '<span data-shortlister-rating-bars aria-label="5★ 81%, 4★ 9%, 3★ 4%, 2★ 1%, 1★ 5%"></span>';
    expect(readCard(el!, BASE_URL).ratingsCount).toBeNull();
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

describe('readPrice', () => {
  const priceOf = (html: string) => {
    document.body.innerHTML = `<div id="card">${html}</div>`;
    return readPrice(document.querySelector('#card')!);
  };

  // A line under the price is the only thing which tells these apart on live pages.
  const freeWith = (condition: string | null, size = 'base') =>
    `<div data-cy="price-recipe"><div class="a-row a-size-base a-color-base">${priceBlock('$0.00')}<span class="a-size-base a-color-secondary">Digital List Price: </span>${textPrice('$20.24', true)}</div>${
      condition === null ? '' : `<div class="a-row a-size-${size} a-color-secondary"><span>${condition}</span></div>`
    }</div>`;

  test.each([
    ['$13.99', 13.99],
    ['$1,234.56', 1234.56],
    ['1.234,56 €', 1234.56],
    ['2,02 USD', 2.02],
    ['1 234,50 kr', 1234.5],
    ['1 234,50 zł', 1234.5],
    ['₹1,23,456', 123456],
    ['¥1,280', 1280],
    ['١٬٢٣٤٫٥٦ جنيه', 1234.56],
  ])('reads %s', (text, price) => {
    expect(priceOf(priceBlock(text))).toBe(price);
  });

  test('reads the price to pay, not the unit price or the crossed-out one, whichever comes first', () => {
    const others = textPrice('$0.14') + textPrice('$19.99', true);
    expect(priceOf(priceBlock('$13.99') + others)).toBe(13.99);
    expect(priceOf(others + priceBlock('$13.99'))).toBe(13.99);
  });

  test('reads a product which is simply free as 0', () => {
    expect(priceOf(freeWith(null))).toBe(0);
  });

  test('a line under a price above zero changes nothing', () => {
    const promotion = '<div class="a-row a-size-base a-color-secondary"><span>Save 5% on 2 select items</span></div>';
    expect(priceOf(`<div data-cy="price-recipe">${priceBlock('$13.99')}${promotion}</div>`)).toBe(13.99);
  });

  test('takes the one-time price over the ones for other offers', () => {
    expect(priceOf(priceBlock('$10.15') + priceBlock('$12.59'))).toBe(10.15);
  });

  test.each([
    ['a card without a price', priceBlock(null)],
    ['a unit price alone', textPrice('$0.14')],
    ['a range', `<span class="a-price-range">${priceBlock('$10.00')}<span class="a-price-dash">-</span>${priceBlock('$20.00')}</span>`],
    ['a book which is only free with a trial', freeWith('Free with Audible trial')],
    ['a book which is only free with a membership, on a phone', freeWith('Free with Kindle+ membership', 'mini')],
  ])('has none for %s', (_, html) => {
    expect(priceOf(html)).toBeNull();
  });
});

describe('findPaginationLinks', () => {
  test.each([
    ['desktop', searchPage(card()), ['/s?k=x&page=2']],
    ['mobile', mobileSearchPage(mobileCard()), ['/s?k=usb+c+cable&srl=list&page=2&qid=1&ref=is_ps_1']],
  ])('finds the %s page links', (_, html, hrefs) => {
    expect(findPaginationLinks(mount(html)).map((link) => link.getAttribute('href'))).toEqual(hrefs);
  });
});

describe('the mobile layout', () => {
  function readMobile(html: string, baseUrl = BASE_URL) {
    const [el] = findResultCards(mount(mobileSearchPage(html)));
    if (!el) throw new Error('fixture has no result card');
    return readCard(el, baseUrl);
  }

  test('finds result cards and sponsored widgets', () => {
    const root = mount(
      mobileSearchPage(mobileCard({ asin: 'B0MOBILE01' }), MOBILE_SPONSORED_WIDGET, mobileCard({ asin: 'B0MOBILE02' })),
    );
    expect(findResultCards(root).map((el) => el.dataset.asin)).toEqual(['B0MOBILE01', 'B0MOBILE02']);
    expect(findSponsoredWidgets(root).map((el) => el.dataset.index)).toEqual(['1']);
  });

  test('reads the rating and the count from the ratings-count component', () => {
    expect(
      readMobile(mobileCard({ asin: 'B088NRLMPV', ratingLabel: '4.7 out of 5 stars', countLabel: '92,315 ratings' })),
    ).toEqual({
      asin: 'B088NRLMPV',
      rating: 4.7,
      ratingsCount: 92315,
      sponsored: false,
      popoverUrl: `https://www.amazon.com${popoverPath('B088NRLMPV')}`,
    });
  });

  test('reads a co.jp count that follows the stars, ignoring its abbreviated text', () => {
    const html = mobileCard({ asin: 'B0JP000002', ratingLabel: '5つ星のうち4.5', countLabel: '21,327 レーティング', countShape: 'bare' });
    expect(readMobile(html, 'https://www.amazon.co.jp/s?k=x')).toEqual({
      asin: 'B0JP000002',
      rating: 4.5,
      ratingsCount: 21327,
      sponsored: false,
      popoverUrl: `https://www.amazon.co.jp${popoverPath('B0JP000002')}`,
    });
  });

  test('detects a sponsored card', () => {
    const html = mobileCard({ ratingLabel: '4.5 out of 5 stars', countLabel: '1,090 ratings', sponsored: true });
    expect(readMobile(html).sponsored).toBe(true);
  });

  test('reads a card with no reviews as unrated, with no popover to request', () => {
    expect(readMobile(mobileCard({ asin: 'B0NOREVIEW' }))).toEqual({
      asin: 'B0NOREVIEW',
      rating: null,
      ratingsCount: null,
      sponsored: false,
      popoverUrl: null,
    });
  });

  test('reads a rating without a count', () => {
    expect(readMobile(mobileCard({ ratingLabel: '5.0 out of 5 stars' }))).toMatchObject({ rating: 5, ratingsCount: null });
  });
});

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');

describe('parseBreakdown', () => {
  test('maps rows by filterByStar', () => {
    const shuffled = ['one_star', 'two_star', 'three_star', 'four_star', 'five_star'];
    expect(parseBreakdown(parse(popover([4, 3, 5, 10, 78], { order: shuffled })))).toEqual({
      fiveStarPct: 78,
      oneStarPct: 4,
      middlePcts: [10, 5, 3],
    });
  });

  test('falls back to meter order without the mapping', () => {
    expect(parseBreakdown(parse(popover([87, 8, 2, 1, 2], { mapped: false })))).toEqual({
      fiveStarPct: 87,
      oneStarPct: 2,
      middlePcts: [8, 2, 1],
    });
  });

  test.each([
    [[91, 5, 2, 0, 2]],
    [[96, 0, 0, 0, 4]],
    [[82, 18, 0, 0, 0]],
    [[0, 0, 0, 0, 100]],
  ])('reads every share when the rows at zero are unlinked: %j', ([five, four, three, two, one]) => {
    expect(parseBreakdown(parse(popover([five!, four!, three!, two!, one!])))).toEqual({
      fiveStarPct: five,
      oneStarPct: one,
      middlePcts: [four, three, two],
    });
  });

  test('does not assign an unmapped 4★ link to an unlinked 1★ zero', () => {
    const order = ['five_star', 'one_star', 'four_star', 'three_star', 'two_star'];
    const doc = parse(popover([80, 0, 16, 3, 1], { order }));
    doc.querySelector('[href*="four_star"]')!.removeAttribute('data-reviews-state-param');
    expect(parseBreakdown(doc)).toBeNull();
  });

  test('skips the chart when an unlinked 3★ zero precedes an unmapped 4★ link', () => {
    const order = ['five_star', 'three_star', 'four_star', 'two_star', 'one_star'];
    const doc = parse(popover([80, 0, 16, 3, 1], { order }));
    doc.querySelector('[href*="four_star"]')!.removeAttribute('data-reviews-state-param');
    expect(parseBreakdown(doc)).toEqual({ fiveStarPct: 80, oneStarPct: 1, middlePcts: null });
  });

  test('a duplicate 4★ link cannot supply the missing 3★ percentage', () => {
    const order = ['five_star', 'four_star', 'four_star', 'two_star', 'one_star'];
    const doc = parse(popover([80, 8, 8, 3, 1], { order }));
    expect(parseBreakdown(doc)).toEqual({ fiveStarPct: 80, oneStarPct: 1, middlePcts: null });
  });

  test('keeps the 5★ and 1★ shares when a middle one is unreadable', () => {
    expect(parseBreakdown(parse(popover([87, 8, 2.5, 1, 2])))).toEqual({ fiveStarPct: 87, oneStarPct: 2, middlePcts: null });
  });

  test.each([
    ['a missing meter', popover([87, 8, 2, 1], { mapped: false })],
    ['six unmapped meters', popover([47, 30, 10, 5, 5, 3], { mapped: false, order: ['a', 'b', 'c', 'd', 'e', 'f'] })],
    ['a non-integer value', popover([87.5, 8, 2, 1, 1])],
    ['a value over 100', popover([101, 8, 2, 1, 1])],
    ['an empty page', '<html><body></body></html>'],
  ])('returns null for %s', (_, html) => {
    expect(parseBreakdown(parse(html))).toBeNull();
  });
});

describe('isCaptchaPage', () => {
  test.each([
    ['captcha form', CAPTCHA_FORM_PAGE, true],
    ['captcha image', CAPTCHA_IMAGE_PAGE, true],
    ['popover', popover([87, 8, 2, 1, 2]), false],
  ])('%s → %s', (_, html, expected) => {
    expect(isCaptchaPage(parse(html))).toBe(expected);
  });
});
