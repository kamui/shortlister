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
}

function attr(value: unknown): string {
  return JSON.stringify(value).replaceAll('&', '&amp;').replaceAll('"', '&quot;');
}

export function popoverPath(asin: string): string {
  return `/review/widgets/average-customer-review/popover/ref=acr_search__popover?ie=UTF8&asin=${asin}&ref=acr_search__popover&contextId=search`;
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
        <div class="a-row"><span class="a-price"><span class="a-offscreen">$9.99</span></span></div>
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

export function popover(percents: number[], { mapped = true, order = STARS } = {}): string {
  const rows = order.map((star, i) => {
    const param = mapped ? ` data-reviews-state-param="${attr({ filterByStar: star, pageNumber: '1', nextPageToken: '' })}"` : '';
    return `
      <li class="a-align-center a-spacing-none"><span class="a-list-item">
        <a${param} aria-label="row" class="a-link-normal histogram-row-container" href="/portal/customer-reviews/B000000001?filterByStar=${star}">
          <div class="a-section a-spacing-none"><span class="histogram-column-space">${5 - i} star</span></div>
          <div class="a-section a-spacing-none"><div class="a-meter" role="progressbar" aria-valuenow="${percents[i]}"><div class="a-meter-bar" style="width: ${percents[i]}%;"></div></div></div>
        </a>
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
