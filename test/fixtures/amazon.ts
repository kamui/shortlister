export const BASE_URL = 'https://www.amazon.com/s?k=usb+c+cable';

interface CardOptions {
  asin?: string;
  ratingLabel?: string;
  countLabel?: string;
  popoverUrl?: string;
  sponsored?: 'AdHolder' | 'label' | 'info-icon' | 'sspa-link';
  legacy?: boolean;
  /** co.jp shape: the count link carries the aria-label with no wrapper, and its text is abbreviated. */
  bareCount?: string;
  /** As the store writes it, such as `$1,234.56`, or null for a card without one. */
  price?: string | null;
}

function attr(value: unknown): string {
  return JSON.stringify(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;');
}

export function popoverPath(asin: string): string {
  return `/review/widgets/average-customer-review/popover/ref=acr_search__popover?ie=UTF8&asin=${asin}&ref=acr_search__popover&contextId=search`;
}

/** Trimmed from amazon.com, amazon.de and amazon.co.jp search pages served in December 2026. */
export function priceBlock(price: string | null): string {
  if (price === null) return '<div data-cy="price-recipe" class="a-section"></div>';
  // The whole part keeps its decimal separator, and a currency without minor units has no fraction.
  const [, before = '', whole = '', separator = '', fraction = '', after = ''] =
    /^(\P{Nd}*)([\p{Nd}., '٬]*?)(?:([.,٫])(\p{Nd}{2}))?(\P{Nd}*)$/u.exec(price) ?? [];
  const symbol = (text: string) => (text ? `<span class="a-price-symbol">${text}</span>` : '');
  return `<div data-cy="price-recipe" class="a-section"><a class="a-link-normal" href="/dp/x"><span class="a-price" data-a-size="xl" data-a-color="base"><span class="a-offscreen">${price}</span><span aria-hidden="true">${symbol(before)}<span class="a-price-whole">${whole}${separator && `<span class="a-price-decimal">${separator}</span>`}</span>${fraction && `<span class="a-price-fraction">${fraction}</span>`}${symbol(after)}</span></span></a></div>`;
}

/** A unit price or a crossed-out one, which Amazon puts after the price. */
export function textPrice(price: string, strike = false): string {
  return `<span class="a-price a-text-price" data-a-size="b"${strike ? ' data-a-strike="true"' : ''}><span class="a-offscreen">${price}</span><span aria-hidden="true">${price}</span></span>`;
}

function ratingBlock({ asin = 'B000000001', ratingLabel, countLabel, popoverUrl, legacy, bareCount }: CardOptions): string {
  if (ratingLabel === undefined) return '';
  const popover = attr({ url: popoverUrl ?? popoverPath(asin), position: 'triggerBottom', closeButton: true });
  if (bareCount !== undefined) {
    return `
      <div class="a-row a-size-small">
        <span class="a-declarative" data-action="a-popover" data-a-popover="${popover}">
          <a href="javascript:void(0)" class="a-popover-trigger"><i data-cy="reviews-ratings-slot" class="a-icon a-icon-star-mini"><span class="a-icon-alt">${ratingLabel}</span></i></a>
        </span>
        <a aria-label="${countLabel ?? ''}" class="a-link-normal s-underline-text" href="/dp/${asin}/ref=sr_1_1#customerReviews"><span class="a-size-mini">${bareCount}</span></a>
      </div>`;
  }
  if (legacy) {
    return `
      <span class="a-declarative" data-action="a-popover" data-a-popover="${popover}">
        <a href="javascript:void(0)" class="a-popover-trigger"><i class="a-icon a-icon-star-small a-star-small-4-5"><span class="a-icon-alt">${ratingLabel}</span></i></a>
      </span>
      ${countLabel === undefined ? '' : `<a class="a-link-normal" href="/dp/${asin}#customerReviews"><span class="a-size-base">${countLabel}</span></a>`}`;
  }
  return `
    <div class="a-row a-size-small">
      <span class="a-declarative" data-action="a-popover" data-a-popover="${popover}" data-csa-c-type="widget">
        <a aria-label="${ratingLabel}, rating details" href="javascript:void(0)" role="button" class="a-popover-trigger a-declarative">
          <i data-cy="reviews-ratings-slot" aria-hidden="true" class="a-icon a-icon-star-mini a-star-mini-4-5"><span class="a-icon-alt">${ratingLabel}</span></i>
        </a>
      </span>
      ${
        countLabel === undefined
          ? ''
          : `<div class="s-csa-instrumentation-wrapper" data-csa-c-type="alf-af-component" data-csa-c-content-id="alf-customer-ratings-count-component" data-csa-c-asin="${asin}">
              <a aria-label="${countLabel}" class="a-link-normal s-underline-text" href="/dp/${asin}/ref=sr_1_1#customerReviews"><span class="a-size-mini">(9.9K)</span></a>
            </div>`
      }
    </div>`;
}

export function card(options: CardOptions = {}): string {
  const { asin = 'B000000001', sponsored } = options;
  const classes = ['sg-col-4-of-24', 's-result-item', 's-asin', ...(sponsored === 'AdHolder' ? ['AdHolder'] : [])];
  const productLink = sponsored === 'sspa-link' ? `/sspa/click?ie=UTF8&spc=x&url=%2Fdp%2F${asin}` : `/dp/${asin}`;
  return `
    <div role="listitem" data-asin="${asin}" data-index="3" data-component-type="s-search-result" class="${classes.join(' ')}">
      <div class="puis-card-container s-card-container">
        ${sponsored === 'label' ? '<span class="puis-label-popover-default"><span class="a-color-secondary puis-sponsored-label-text">Sponsored</span></span>' : ''}
        ${sponsored === 'info-icon' ? '<span class="s-sponsored-label-info-icon"></span>' : ''}
        <h2 class="a-size-base-plus"><a class="a-link-normal s-link-style" href="${productLink}"><span>Product ${asin}</span></a></h2>
        ${ratingBlock(options)}
        ${priceBlock(options.price === undefined ? '$9.99' : options.price)}
      </div>
    </div>`;
}

export function searchPage(...children: string[]): string {
  return `
    <div class="s-main-slot s-result-list s-search-results sg-row">
      <div class="s-result-item s-widget" data-asin="" data-component-type="s-messaging-widget-results-header"><span>1-16 of over 1,000 results</span></div>
      ${children.join('\n')}
      <div class="s-result-item s-widget" data-asin="" data-component-type="s-pagination"><a class="s-pagination-next" href="/s?k=x&page=2">Next</a></div>
    </div>`;
}

interface MobileCardOptions {
  asin?: string;
  ratingLabel?: string;
  countLabel?: string;
  /** amazon.com wraps the count in the ratings-count component; co.jp puts it right after the stars. */
  countShape?: 'component' | 'bare';
  sponsored?: boolean;
}

/** Trimmed from amazon.com and amazon.co.jp search pages served to iPhone Safari in December 2026. */
export function mobileCard({
  asin = 'B000000001',
  ratingLabel,
  countLabel,
  countShape = 'component',
  sponsored = false,
}: MobileCardOptions = {}): string {
  const detail = `/Product/dp/${asin}/ref=mp_s_a_1_3`;
  const count =
    countLabel === undefined
      ? ''
      : countShape === 'bare'
        ? `<span aria-label="${countLabel}" class="a-size-mini a-color-secondary puis-normal-weight-text">(2.1万)</span>`
        : `<span data-component-type="s-client-side-analytics" class="rush-component"><div style="display: inline-block" class="s-csa-instrumentation-wrapper alf-search-csa-instrumentation-wrapper" data-csa-c-type="alf-af-component" data-csa-c-content-id="alf-customer-ratings-count-component" data-csa-c-slot-id="alf-reviews" data-csa-c-layout="LIST" data-csa-c-asin="${asin}"><span aria-label="${countLabel}" class="a-size-mini a-color-secondary puis-normal-weight-text">(92.3K)</span></div></span>`;
  const reviews =
    ratingLabel === undefined
      ? ''
      : `<div data-cy="reviews-block" class="a-section a-spacing-none a-spacing-top-micro"><span class="a-declarative" data-action="detail-page-link-tap"><a class="a-link-normal s-faceout-link aok-block a-text-normal" href="${detail}" role="link">
          <div class="a-row a-size-mini"><span aria-hidden="true" class="a-size-mini a-color-base">4.7</span><i data-cy="reviews-ratings-slot" aria-label="${ratingLabel}" class="a-icon a-icon-star-mini a-star-mini-4-5 mvt-review-star-mini aok-align-bottom"><span class="a-icon-alt">${ratingLabel}</span></i> ${count}</div>
          <div class="a-row a-size-mini"><span class="a-size-mini a-color-secondary">10K+ bought in past month</span></div>
        </a></span></div>`;
  const label = sponsored
    ? '<div class="aok-inline-block s-ad-feedback-label puis-sponsored-label-text"><span aria-label="View Sponsored information or leave ad feedback" class="a-color-secondary">Sponsored</span></div>'
    : '';
  const classes = ['s-result-item', 's-asin', ...(sponsored ? ['AdHolder'] : []), 'sg-col', 'sg-col-12-of-12'];
  return `
    <div role="listitem" data-asin="${asin}" data-index="6" data-component-type="s-search-result" class="${classes.join(' ')}">
      <div class="sg-col-inner"><div class="s-widget-container s-spacing-small celwidget" data-csa-c-type="item" data-csa-c-item-id="amzn1.asin.1.${asin}">
        <div class="puis-card-container puis-overflow-hidden s-card-container aok-relative mobile-list-view" data-cy="asin-faceout-container">
          <div data-cy="title-recipe" class="a-section a-spacing-none s-title-instructions-style">
            ${label}
            <a class="a-link-normal s-faceout-link aok-block a-text-normal" href="${detail}" role="link"><h2 class="a-size-small a-spacing-none a-color-base s-line-clamp-2 a-text-normal"><span>Product ${asin}</span></h2></a>
          </div>
          ${reviews}
          ${priceBlock('$9.99')}
        </div>
      </div></div>
    </div>`;
}

export function mobileSearchPage(...children: string[]): string {
  return `
    <div class="s-main-slot s-result-list s-search-results sg-row">
      <div class="a-section a-spacing-none s-result-item s-flex-full-width s-mobile-toolbar-sticky"><span>Filters</span></div>
      ${children.join('\n')}
      <div data-asin="" data-component-type="" class="s-result-item s-widget-no-divider s-widget sg-col sg-col-12-of-12">
        <div class="sg-col-inner"><div class="s-widget-container celwidget" data-csa-c-content-id="pagination-button">
          <span data-component-type="s-infinite-scroll-defer-latency" class="rush-component s-progressive-scroll-container">
            <div class="a-section a-spacing-none s-progressive-scroll-pagination">
              <nav class="a-text-center"><ul class="a-pagination"><li class="a-disabled">Previous</li>
              <li class="a-last"><a href="/s?k=usb+c+cable&amp;srl=list&amp;page=2&amp;qid=1&amp;ref=is_ps_1">Next</a></li></ul></nav>
            </div>
          </span>
        </div></div>
      </div>
    </div>`;
}

export const MOBILE_SPONSORED_WIDGET = `
  <div class="s-result-item s-widget s-widget-spacing-large AdHolder s-flex-full-width" data-asin="" data-index="1">
    <div class="celwidget" cel_widget_id="loom-mobile-top-slot_sb-unified-search" data-csa-c-type="widget">
      <a aria-label="Sponsored ad from Brand. Shop Brand." class="a-link-normal" href="https://sponsored-ads.amazon.com/clk/?_encoding=UTF8&amp;p=x"></a>
    </div>
  </div>`;

export const SPONSORED_BRAND_WIDGET = `
  <div class="s-result-item s-widget AdHolder" data-asin="" data-component-type="sp-sponsored-result">
    <div class="sbv-video">Sponsored brand video</div>
  </div>`;

export const SPONSORED_LABEL_WIDGET = `
  <div class="s-result-item s-widget" data-asin="" data-component-type="s-ads-metrics">
    <span class="puis-sponsored-label-text">Sponsored</span>
  </div>`;

export const SPONSORED_CAROUSEL_WIDGET = `
  <div class="s-result-item s-widget" data-asin="" data-component-type="s-impression-logger">
    <span class="a-color-secondary s-widget-sponsored-label-text">Sponsored</span>
    <a href="/sspa/click?ie=UTF8&amp;spc=x">Brand carousel</a>
  </div>`;

export const PLAIN_WIDGET = `
  <div class="s-result-item s-widget" data-asin="" data-component-type="s-searchgrid-carousel"><h2>Related searches</h2></div>`;

const STARS = ['five_star', 'four_star', 'three_star', 'two_star', 'one_star'];

/** Like Amazon's, a mapped popup links every row but those at 0%. */
export function popover(percents: number[], { mapped = true, order = STARS } = {}): string {
  const rows = order.map((star, i) => {
    const tag = mapped && percents[i] === 0 ? 'span' : 'a';
    const param = mapped && tag === 'a' ? ` data-reviews-state-param="${attr({ filterByStar: star, pageNumber: '1', nextPageToken: '' })}"` : '';
    return `
      <li class="a-align-center a-spacing-none"><span class="a-list-item">
        <${tag}${param} aria-label="row" class="a-link-normal histogram-row-container"${tag === 'a' ? ` href="/portal/customer-reviews/B000000001?filterByStar=${star}"` : ' role="link" aria-disabled="true"'}>
          <div class="a-section a-spacing-none"><span class="histogram-column-space">${5 - i} star</span></div>
          <div class="a-section a-spacing-none"><div class="a-meter" role="progressbar" aria-valuenow="${percents[i]}"><div class="a-meter-bar" style="width: ${percents[i]}%;"></div></div></div>
        </${tag}>
      </span></li>`;
  });
  return `<!doctype html><html><body>
    <div class="a-fixed-left-grid"><span class="a-size-medium">4.7 out of 5</span></div>
    <ul id="histogramTable" class="a-unordered-list a-nostyle a-vertical histogram" role="list">${rows.join('')}</ul>
  </body></html>`;
}

export const CAPTCHA_FORM_PAGE = `<!doctype html><html><body>
  <form method="get" action="/errors/validateCaptcha" name=""><input type="hidden" name="amzn" value="x"><input id="captchacharacters" name="field-keywords" type="text"></form>
</body></html>`;

/** Amazon's "Continue shopping" interstitial: HTTP 200, the full nav bar, and no captcha markers. */
export const CHECKPOINT_PAGE = `<!doctype html><html><head><title>Amazon.com</title></head><body>
  <header id="navbar-main"><div id="nav-logo"><a href="/" aria-label="Amazon">Amazon</a></div><form id="nav-search-bar-form" action="/s"><input id="twotabsearchtextbox" name="k" type="text"></form></header>
  <div class="a-section a-text-center"><h4>Click the button below to continue shopping</h4>
  <form method="post" action="/checkpoint/continue"><span class="a-button a-button-primary"><button type="submit" class="a-button-text">Continue shopping</button></span></form></div>
</body></html>`;

export const CAPTCHA_IMAGE_PAGE = `<!doctype html><html><body>
  <div class="a-row a-text-center"><img src="https://images-na.ssl-images-amazon.com/captcha/abcdefg/Captcha_xyz.jpg"></div>
</body></html>`;
