import type { RatingShares } from './sift';

export interface CardData {
  asin: string;
  rating: number | null;
  ratingsCount: number | null;
  sponsored: boolean;
  popoverUrl: string | null;
}

const RESULT_CARD = '[data-component-type="s-search-result"][data-asin]:not([data-asin=""])';
const STARS = ['five_star', 'four_star', 'three_star', 'two_star', 'one_star'];
const DIGIT = /\p{Nd}/u;
// Visible count text is often abbreviated ("(92.2K)", "(1.5万)"), so it's only trusted when it is a bare number.
const PLAIN_COUNT = /^\(?[\p{Nd},.'\u0020\u00a0\u202f\u066c]+\)?$/u;

export function isSearchPath(pathname: string): boolean {
  return /(^|\/)s(\/|$)/.test(pathname);
}

/** Featured can have three names or no sort parameter. Preserve Amazon’s order for unknown sorts. */
export function isFeaturedSort(search: string): boolean {
  return /^(relevance(blender|rank)|featured-rank)?$/.test(new URLSearchParams(search).get('s') ?? '');
}

export function findResultCards(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>(`.s-main-slot > ${RESULT_CARD}`)];
}

export function findSponsoredWidgets(root: ParentNode): HTMLElement[] {
  return [...root.querySelectorAll<HTMLElement>('.s-main-slot > *')].filter(
    (el) =>
      !el.matches(RESULT_CARD) &&
      (el.classList.contains('AdHolder') ||
        el.querySelector('.puis-sponsored-label-text, .s-widget-sponsored-label-text') !== null),
  );
}

export function findPaginationLinks(root: ParentNode): HTMLAnchorElement[] {
  return [
    ...root.querySelectorAll<HTMLAnchorElement>(
      'a.s-pagination-previous, a.s-pagination-next, .s-main-slot .a-pagination a[href]',
    ),
  ];
}

const COUNT_LABEL = '[aria-label]:not([data-shortlister-rating-bars])';

function findRatingsCount(card: Element): Element | null {
  return (
    card.querySelector(`[data-csa-c-content-id="alf-customer-ratings-count-component"] ${COUNT_LABEL}`) ??
    card.querySelector('a[href*="#customerReviews"]') ??
    card.querySelector(`i[data-cy="reviews-ratings-slot"] ~ ${COUNT_LABEL}`)
  );
}

export function ratingInputs(el: Element) {
  const icon =
    el.querySelector('i[data-cy="reviews-ratings-slot"] .a-icon-alt') ??
    el.querySelector('i[class*="a-icon-star"] .a-icon-alt');
  const count = findRatingsCount(el);
  const label = count?.getAttribute('aria-label');
  const text = count?.textContent?.trim() ?? '';
  return {
    count,
    stars: icon?.textContent ?? '',
    label: label || (PLAIN_COUNT.test(text) ? text : ''),
  };
}

export function parseRatings({ stars, label }: ReturnType<typeof ratingInputs>) {
  return [parseRating(stars), parseCount(label)] as const;
}

/**
 * The price to buy it now. Amazon marks unit and crossed-out prices as text prices, and splits this one into its whole and
 * fraction, which avoids each store's separators. A range has no single price.
 */
export function readPrice(card: Element): number | null {
  const price = card.querySelector('.a-price:not(.a-text-price)');
  if (price?.closest('.a-price-range')) return null;
  const digits = (part: string) =>
    asciiDigits(price?.querySelector('.a-price-' + part)?.textContent ?? '').replace(/\D/g, '');
  const amount = Number(digits('whole') + '.' + digits('fraction'));
  // A line under a zero price says it needs a trial or membership. Without one, the product is free.
  const conditional = !amount && card.querySelector('[data-cy="price-recipe"] .a-row.a-color-secondary');
  return isNaN(amount) || conditional ? null : amount;
}

export function isSponsored(el: Element): boolean {
  return (
    el.classList.contains('AdHolder') ||
    el.querySelector('.puis-sponsored-label-text, .s-sponsored-label-info-icon, a[href*="/sspa/click"]') !== null
  );
}

export function readCard(el: Element, baseUrl: string, inputs = ratingInputs(el)): CardData {
  const asin = el.getAttribute('data-asin') ?? '';
  const [rating, ratingsCount] = parseRatings(inputs);
  return {
    asin,
    rating,
    ratingsCount,
    sponsored: isSponsored(el),
    popoverUrl: el.querySelector('[data-a-popover]')
      ? readPopoverUrl(el, baseUrl)
      : rating === null
        ? null
        : searchPopoverUrl(asin, baseUrl),
  };
}

export function parseBreakdown(doc: Document): RatingShares | null {
  const meters = [...doc.querySelectorAll('.a-meter')];
  const byStar = new Map<string, number | null>();
  const unmapped: Element[] = [];
  for (const meter of meters) {
    const row = meter.closest('a[data-reviews-state-param]');
    const star = jsonField(row?.getAttribute('data-reviews-state-param') ?? null, 'filterByStar');
    if (typeof star === 'string' && STARS.includes(star)) {
      byStar.set(star, byStar.has(star) ? null : meterPct(meter));
    } else unmapped.push(meter);
  }
  // With a partial mapping only the disabled 0% rows are interchangeable.
  const zeros =
    meters.length === 5 &&
    byStar.size + unmapped.length === 5 &&
    unmapped.every((meter) => meterPct(meter) === 0 && meter.closest('[aria-disabled="true"]'));
  const [five, four, three, two, one] =
    byStar.size === 0 && meters.length === 5
      ? meters.map(meterPct)
      : STARS.map((star) => (byStar.has(star) ? byStar.get(star) : zeros ? 0 : null));
  if (five == null || one == null) return null;
  return {
    fiveStarPct: five,
    oneStarPct: one,
    middlePcts: four == null || three == null || two == null ? null : [four, three, two],
  };
}

export function isCaptchaPage(doc: Document): boolean {
  return doc.querySelector('form[action*="validateCaptcha"], img[src*="captcha"]') !== null;
}

function asciiDigits(text: string): string {
  return text
    .replace(/\p{Nd}/gu, (digit) => {
      const codePoint = digit.codePointAt(0) ?? 0;
      // Unicode keeps every Nd digit in contiguous runs ordered 0–9, so a digit's value is its offset in its run.
      let runStart = codePoint;
      while (DIGIT.test(String.fromCodePoint(runStart - 1))) runStart--;
      return String((codePoint - runStart) % 10);
    })
    .replaceAll('٫', '.');
}

function parseRating(label: string): number | null {
  const [first, second] = (asciiDigits(label).match(/\d+(?:[.,]\d+)?/g) ?? [])
    .map((n) => Number(n.replace(',', '.')))
    .filter((n) => n >= 0 && n <= 5);
  if (first === undefined) return null;
  return second === undefined ? first : Math.min(first, second);
}

function parseCount(label: string): number | null {
  const group = asciiDigits(label).match(/\d+(?:[,.'   ٬]\d+)*/)?.[0];
  return group === undefined ? null : Number(group.replace(/\D/g, ''));
}

// Amazon's mobile site has no rating popover on its cards, but serves the desktop one's URL to mobile browsers too.
function searchPopoverUrl(asin: string, baseUrl: string): string {
  const url = new URL('/review/widgets/average-customer-review/popover/ref=acr_search__popover', baseUrl);
  url.search = new URLSearchParams({ ie: 'UTF8', asin, ref: 'acr_search__popover', contextId: 'search' }).toString();
  return url.href;
}

function readPopoverUrl(el: Element, baseUrl: string): string | null {
  for (const trigger of el.querySelectorAll('[data-a-popover]')) {
    const url = jsonField(trigger.getAttribute('data-a-popover'), 'url');
    if (typeof url !== 'string') continue;
    try {
      const resolved = new URL(url, baseUrl);
      if (!resolved.pathname.includes('average-customer-review')) continue;
      return resolved.origin === new URL(baseUrl).origin ? resolved.href : null;
    } catch {
      return null;
    }
  }
  return null;
}

function jsonField(json: string | null, key: string): unknown {
  try {
    const value: unknown = JSON.parse(json ?? '');
    return typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined;
  } catch {
    return undefined;
  }
}

function meterPct(meter: Element | null | undefined): number | null {
  const value = meter?.getAttribute('aria-valuenow') ?? '';
  return /^\d{1,3}$/.test(value) && Number(value) <= 100 ? Number(value) : null;
}
