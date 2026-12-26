import {
  card,
  PLAIN_WIDGET,
  popover,
  searchPage,
  SPONSORED_BRAND_WIDGET,
  SPONSORED_CAROUSEL_WIDGET,
  SPONSORED_LABEL_WIDGET,
} from '../../fixtures/amazon';

type Expected = 'pass' | 'fallback' | 'unrated' | 'hidden';

interface CardSpec {
  asin: string;
  stars?: number;
  ratings?: number;
  /** A rating with no count, which Shortlister can't read. */
  noCount?: boolean;
  sponsored?: 'AdHolder' | 'label' | 'info-icon' | 'sspa-link';
  legacy?: boolean;
  fiveStarPct?: number;
  /** As the store writes it, or null for a card without one. */
  price?: string | null;
  expect?: Expected;
  /** The label text a hidden card shows in reveal mode. */
  reason?: string;
}

interface Widget {
  before: number;
  html: string;
  sponsored: boolean;
}

type Locale = 'en' | 'de' | 'ja' | 'ar';

export interface Fixture {
  host: string;
  locale: Locale;
  layout: 'grid' | 'list';
  cardHeight: number;
  cards: CardSpec[];
  widgets?: Widget[];
  thresholds?: string;
  throwFlag?: boolean;
  /** Ends the body with a script the server holds back this long, which delays DOMContentLoaded. */
  slowScriptMs?: number;
}

export const HOSTS = [
  'www.amazon.com',
  'www.amazon.co.uk',
  'www.amazon.de',
  'www.amazon.co.jp',
  'www.amazon.sa',
] as const;

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const arabic = (text: string) =>
  text
    .replace(/\d/g, (digit) => ARABIC_DIGITS[Number(digit)]!)
    .replaceAll('.', '٫')
    .replaceAll(',', '٬');
const grouped = (n: number) => n.toLocaleString('en-US');

const LABELS: Record<
  Locale,
  { rating(stars: number): string; count(ratings: number): string; lang: string; dir: string }
> = {
  en: { rating: (s) => `${s} out of 5 stars`, count: (n) => `${grouped(n)} ratings`, lang: 'en-us', dir: 'ltr' },
  de: {
    rating: (s) => `${String(s).replace('.', ',')} von 5 Sternen`,
    count: (n) => `${n.toLocaleString('de-DE')} Sternebewertungen`,
    lang: 'de-de',
    dir: 'ltr',
  },
  ja: { rating: (s) => `5つ星のうち${s}`, count: (n) => `${grouped(n)} レーティング`, lang: 'ja-jp', dir: 'ltr' },
  ar: {
    rating: (s) => `${arabic(String(s))} من ${arabic('5')} نجوم`,
    count: (n) => `${arabic(grouped(n))} تقييمًا`,
    lang: 'ar-sa',
    dir: 'rtl',
  },
};

function cardHtml(spec: CardSpec, locale: Locale): string {
  const labels = LABELS[locale];
  const { asin, stars, ratings, sponsored, legacy } = spec;
  if (stars === undefined) return card({ asin, sponsored });
  const ratingLabel = labels.rating(stars);
  if (spec.noCount) return card({ asin, ratingLabel, sponsored });
  if (legacy) return card({ asin, ratingLabel, countLabel: grouped(ratings!), legacy, sponsored });
  // co.jp has no count wrapper, and its visible count is abbreviated.
  if (locale === 'ja') return card({ asin, ratingLabel, countLabel: labels.count(ratings!), bareCount: '(1.6千)' });
  return card({ asin, ratingLabel, countLabel: labels.count(ratings!), sponsored, price: spec.price });
}

export function renderFixture(fixture: Fixture, query: string): string {
  const { lang, dir } = LABELS[fixture.locale];
  const children: string[] = [];
  fixture.cards.forEach((spec, index) => {
    for (const widget of fixture.widgets ?? []) if (widget.before === index) children.push(widget.html);
    children.push(cardHtml(spec, fixture.locale));
  });
  const columns = fixture.layout === 'grid' ? 'repeat(4, minmax(0, 1fr))' : 'minmax(0, 1fr)';
  return `<!doctype html>
<html lang="${lang}" dir="${dir}">
<head>
<meta charset="utf-8">
${fixture.throwFlag ? '<meta name="shortlister:e2e-throw">' : ''}
<title>Amazon fixture : ${escapeHtml(query)}</title>
<style>
  body { margin: 0; font: 14px/1.4 sans-serif; }
  .s-main-slot { display: grid; grid-template-columns: ${columns}; gap: 8px; padding: 8px; }
  .s-main-slot > .s-widget { grid-column: 1 / -1; }
  .s-main-slot > [data-component-type="s-search-result"] { height: ${fixture.cardHeight}px; overflow: hidden; border: 1px solid #ccc; }
</style>
</head>
<body><div id="search"><div class="s-desktop-content">${searchPage(...children)}</div></div>${
    fixture.slowScriptMs ? `<script src="/slow.js?ms=${fixture.slowScriptMs}"></script>` : ''
  }</body>
</html>`;
}

function escapeHtml(text: string): string {
  return text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

const rated = (asin: string, stars: number, ratings: number, rest: Partial<CardSpec> = {}): CardSpec => ({
  asin,
  stars,
  ratings,
  ...rest,
});
const pass = (asin: string, stars: number, ratings: number, rest: Partial<CardSpec> = {}) =>
  rated(asin, stars, ratings, { expect: 'pass', ...rest });
const hidden = (asin: string, stars: number, ratings: number, reason: string) =>
  rated(asin, stars, ratings, { expect: 'hidden', reason });
const under = (stars: number, threshold = 4.7) => `${stars.toFixed(1)}★, under ${threshold.toFixed(1)}★`;
const few = (ratings: number, threshold = 650) => `Ratings: ${grouped(ratings)}, under ${grouped(threshold)}`;

/** Spreads the cards across the page so that reordering is visible: 7 and 48 are coprime. */
function interleave<T>(items: T[], stride = 7): T[] {
  return items.map((_, index) => items[(index * stride) % items.length]!);
}

// Defaults (at least 4.4★ and 25 ratings, target 10) choose 4.7★ / 650 here: the lowest stars and count among the ten best by
// score. Six more cards clear both cutoffs, and RICH-H05 and RICH-S08 sit one step outside them.
const RICH_CARDS: CardSpec[] = [
  pass('RICH-P01', 4.8, 12345),
  pass('RICH-P02', 4.8, 12345),
  pass('RICH-P03', 4.9, 30000),
  pass('RICH-P04', 4.7, 2400),
  pass('RICH-P05', 4.7, 1200),
  pass('RICH-P06', 4.7, 1000),
  pass('RICH-P07', 4.7, 880),
  pass('RICH-P08', 4.9, 650),
  pass('RICH-P09', 5.0, 700),
  pass('RICH-P10', 4.8, 9100),
  pass('RICH-P11', 4.7, 5600, { legacy: true }),
  pass('RICH-P12', 4.7, 18000),
  pass('RICH-P13', 4.9, 1500),
  pass('RICH-P14', 4.8, 760),
  pass('RICH-P15', 4.7, 3300),
  pass('RICH-P16', 4.7, 2050),
  hidden('RICH-H01', 4.9, 180, few(180)),
  hidden('RICH-H02', 4.8, 120, few(120)),
  hidden('RICH-H03', 4.7, 60, few(60)),
  hidden('RICH-H04', 5.0, 30, few(30)),
  hidden('RICH-H05', 4.8, 649, few(649)),
  hidden('RICH-H06', 4.9, 250, few(250)),
  hidden('RICH-H07', 5.0, 3, few(3)),
  hidden('RICH-H08', 4.9, 8, few(8)),
  hidden('RICH-H09', 4.7, 20, few(20)),
  hidden('RICH-S01', 4.5, 9000, under(4.5)),
  hidden('RICH-S02', 4.5, 6000, under(4.5)),
  hidden('RICH-S03', 4.4, 20000, under(4.4)),
  hidden('RICH-S04', 4.3, 1500, under(4.3)),
  hidden('RICH-S05', 4.2, 700, under(4.2)),
  hidden('RICH-S06', 4.0, 3000, under(4.0)),
  hidden('RICH-S07', 3.8, 900, under(3.8)),
  hidden('RICH-S08', 4.6, 650, under(4.6)),
  hidden('RICH-S09', 4.5, 2500, under(4.5)),
  hidden('RICH-S10', 4.4, 800, under(4.4)),
  hidden('RICH-S11', 3.9, 5000, under(3.9)),
  hidden('RICH-B01', 4.1, 40, `${under(4.1)} · ${few(40)}`),
  hidden('RICH-B02', 3.5, 12, `${under(3.5)} · ${few(12)}`),
  hidden('RICH-B03', 4.4, 300, `${under(4.4)} · ${few(300)}`),
  hidden('RICH-B04', 2.9, 80, `${under(2.9)} · ${few(80)}`),
  rated('RICH-A01', 4.8, 5000, { sponsored: 'AdHolder', expect: 'hidden', reason: 'Sponsored' }),
  rated('RICH-A02', 4.8, 5000, { sponsored: 'label', expect: 'hidden', reason: 'Sponsored' }),
  rated('RICH-A03', 4.8, 5000, { sponsored: 'info-icon', expect: 'hidden', reason: 'Sponsored' }),
  rated('RICH-A04', 4.8, 5000, { sponsored: 'sspa-link', expect: 'hidden', reason: 'Sponsored' }),
  { asin: 'RICH-U01', expect: 'unrated' },
  { asin: 'RICH-U02', expect: 'unrated' },
  { asin: 'RICH-U03', expect: 'unrated' },
  { asin: 'RICH-X01', stars: 4.8, noCount: true, expect: 'hidden', reason: "Couldn't read rating" },
];

const RICH_WIDGETS: Widget[] = [
  { before: 4, html: SPONSORED_BRAND_WIDGET, sponsored: true },
  { before: 13, html: SPONSORED_LABEL_WIDGET, sponsored: true },
  { before: 24, html: PLAIN_WIDGET, sponsored: false },
  { before: 36, html: SPONSORED_CAROUSEL_WIDGET, sponsored: true },
];

const rich: Fixture = {
  host: 'www.amazon.com',
  locale: 'en',
  layout: 'grid',
  cardHeight: 120,
  cards: interleave(RICH_CARDS),
  widgets: RICH_WIDGETS,
  thresholds: '≥4.7★ · 650+ ratings',
};

// On its own this page would choose 4.5★ / 450; locked to page 1 it keeps 4.7★ / 650.
const richPage2: Fixture = {
  ...rich,
  widgets: [],
  cards: [
    rated('RICH2-01', 4.5, 600),
    rated('RICH2-02', 4.5, 700),
    rated('RICH2-03', 4.4, 900),
    rated('RICH2-04', 4.3, 100),
    rated('RICH2-05', 4.5, 1000),
    rated('RICH2-06', 4.4, 2000),
    rated('RICH2-07', 4.2, 50),
    rated('RICH2-08', 4.5, 450),
  ],
  thresholds: '≥4.7★ · 650+ ratings',
};

// Only THIN-1 passes 4.4★ / 25, so the fallback adds THIN-2 (step 2: ≥ 4.4★) and THIN-3 (step 3: best score).
const thin: Fixture = {
  host: 'www.amazon.com',
  locale: 'en',
  layout: 'grid',
  cardHeight: 120,
  cards: [
    rated('THIN-4', 4.2, 800, { expect: 'hidden' }),
    pass('THIN-1', 4.5, 30),
    rated('THIN-5', 4.0, 60, { expect: 'hidden' }),
    rated('THIN-2', 4.6, 5, { expect: 'fallback' }),
    rated('THIN-6', 3.9, 2000, { expect: 'hidden' }),
    rated('THIN-7', 4.1, 10, { expect: 'hidden' }),
    rated('THIN-3', 4.3, 5000, { expect: 'fallback' }),
    rated('THIN-8', 3.5, 40, { expect: 'hidden' }),
  ],
  thresholds: '≥4.4★ · 25+ ratings',
};

// 16 unique rated cards cap k at 8. The eight 4.8–4.9★ cards then set 4.8★ / 1,000; an uncapped k of 10 would reach the 4.5★ cards.
// The unrated card comes first on the page, and any order but Amazon's puts it last.
const list: Fixture = {
  host: 'www.amazon.com',
  locale: 'en',
  layout: 'list',
  cardHeight: 90,
  cards: [
    { asin: 'LIST-U1', expect: 'unrated' },
    ...Array.from({ length: 16 }, (_, i) =>
      i % 2 === 0
        ? pass(`LIST-L${i / 2 + 1}`, i % 4 === 0 ? 4.9 : 4.8, 1000 + i * 137)
        : hidden(`LIST-M${(i + 1) / 2}`, 4.5, 1100 + i * 211, under(4.5, 4.8)),
    ),
  ],
  thresholds: '≥4.8★ · 1,000+ ratings',
};

const localized = (prefix: string, host: string, locale: Locale): Fixture => ({
  host,
  locale,
  layout: 'grid',
  cardHeight: 120,
  cards: [
    hidden(`${prefix}-1`, 4.3, 1652, under(4.3, 4.6)),
    pass(`${prefix}-2`, 4.7, 15755),
    pass(`${prefix}-3`, 4.8, 3210),
    pass(`${prefix}-4`, 4.6, 980),
    hidden(`${prefix}-5`, 4.9, 15, few(15, 980)),
    hidden(`${prefix}-6`, 4.5, 22000, under(4.5, 4.6)),
    hidden(`${prefix}-7`, 4.2, 300, `${under(4.2, 4.6)} · ${few(300, 980)}`),
    pass(`${prefix}-8`, 4.7, 1200),
  ],
  thresholds: '≥4.6★ · 980+ ratings',
});

/** A deterministic mix for the performance scenario: no expected states, only realistic work. */
function perfCards(): CardSpec[] {
  let seed = 20261129;
  const next = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  return Array.from({ length: 60 }, (_, i) => {
    const asin = `PERF-${String(i + 1).padStart(2, '0')}`;
    const roll = next();
    if (roll < 0.05) return { asin };
    const stars = Math.round((3.5 + next() * 1.5) * 10) / 10;
    const ratings = Math.floor(next() ** 3 * 50000);
    return rated(asin, stars, ratings, roll < 0.15 ? { sponsored: 'label' } : {});
  });
}

// Tall cards keep most of the 36 passing cards out of the viewport until the test scrolls. They share three review pools, so
// fewer than k pool entries meet the minimums and the cutoffs stay at 4.4★ / 25.
const breakdown: Fixture = {
  host: 'www.amazon.com',
  locale: 'en',
  layout: 'grid',
  cardHeight: 400,
  cards: interleave(
    [
      ...Array.from({ length: 36 }, (_, i) =>
        pass(`BD-P${String(i + 1).padStart(2, '0')}`, [4.7, 4.8, 4.9][i % 3]!, [1000, 2000, 3000][i % 3]!, {
          fiveStarPct: i % 6 === 5 ? 55 : 82,
        }),
      ),
      ...Array.from({ length: 8 }, (_, i) => hidden(`BD-S${i + 1}`, 4.2, 2000 + i * 13, under(4.2, 4.4))),
    ],
    5,
  ),
};

// Every order differs, and by text $1,204.00 would sort before $16.49.
const order: Fixture = {
  host: 'www.amazon.com',
  locale: 'en',
  layout: 'grid',
  cardHeight: 120,
  cards: [
    { asin: 'ORDER-U', expect: 'unrated' },
    pass('ORDER-NO-PRICE', 4.6, 9100, { price: null }),
    pass('ORDER-GROVE', 4.7, 3218, { price: '$13.99' }),
    pass('ORDER-KITA', 4.9, 4127, { price: '$1,204.00' }),
    rated('ORDER-WEAK', 4.0, 9900, { expect: 'hidden', price: '$2.99' }),
    pass('ORDER-ROAST', 4.6, 8440, { price: '$16.49' }),
  ],
};

// Unrated, so turning a breakdown filter on here never sends popover requests that a later step would count.
const setup: Fixture = {
  host: 'www.amazon.com',
  locale: 'en',
  layout: 'grid',
  cardHeight: 120,
  cards: [{ asin: 'SETUP-1', expect: 'unrated' }],
};

export const FIXTURES = {
  rich,
  richPage2,
  thin,
  list,
  ja: localized('JA', 'www.amazon.co.jp', 'ja'),
  ar: localized('AR', 'www.amazon.sa', 'ar'),
  throw: { ...rich, throwFlag: true },
  slow: { ...rich, slowScriptMs: 2500 },
  perf: { host: 'www.amazon.com', locale: 'en', layout: 'grid', cardHeight: 120, cards: perfCards() },
  breakdown,
  order,
  setup,
} satisfies Record<string, Fixture>;

type FixtureName = keyof typeof FIXTURES;

/** The search query's first word names the fixture, so `k=rich+again` is a new query on the same page. */
export function fixtureFor(url: URL): Fixture | null {
  const word = (url.searchParams.get('k') ?? '').split(/[\s-]/)[0]!;
  if (!(word in FIXTURES)) return null;
  const name = (word === 'rich' && url.searchParams.get('page') === '2' ? 'richPage2' : word) as FixtureName;
  const fixture: Fixture = FIXTURES[name];
  return fixture.host === url.hostname ? fixture : null;
}

/** The shown cards in the order Amazon gave them, which is how the scenarios start. */
export function expectedOrder(fixture: Fixture): string[] {
  return fixture.cards.filter((c) => c.expect && c.expect !== 'hidden').map((c) => c.asin);
}

const fiveStarPcts = new Map(
  Object.values(FIXTURES).flatMap((fixture: Fixture) =>
    fixture.cards.map((c) => [c.asin, c.fiveStarPct ?? 80] as const),
  ),
);

export function popoverHtml(asin: string): string {
  const five = fiveStarPcts.get(asin) ?? 80;
  return popover([five, Math.max(0, 92 - five), 3, 2, 3]);
}
