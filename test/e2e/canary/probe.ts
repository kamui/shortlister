import { queryKey, setPaused } from '../../../entrypoints/content/session';
import { findResultCards, findSponsoredWidgets, isCaptchaPage, parseBreakdown, readCard, readPrice } from '../../../lib/amazon';
import type { RatingShares } from '../../../lib/sift';
import { isBlockStatus } from './verdict';

// Bundled and evaluated in the live page, so every count comes from the parser the extension ships.

export interface ParseProbe {
  cards: number;
  rated: number;
  withPopover: number;
  priced: number;
  /** Organic cards with a rating and a count: the cards Shortlister can rank. */
  ratedOrganic: number;
  sponsoredCards: number;
  sponsoredWidgets: number;
  layout: 'grid' | 'list' | 'unknown';
  /** Up to three popover URLs spread across the page's rated organic cards. */
  samples: string[];
  /** Trimmed outerHTML of up to five cards missing a rating or a count. */
  unparsed: string[];
}

export interface BreakdownProbe {
  status: number;
  blocked: boolean;
  breakdown: RatingShares | null;
}

const MAX_UNPARSED = 5;
const MAX_CARD_HTML = 4000;

function trim(card: Element): string {
  const copy = card.cloneNode(true) as Element;
  for (const el of copy.querySelectorAll('script, style, noscript, svg')) el.remove();
  for (const el of copy.querySelectorAll('[srcset]')) el.removeAttribute('srcset');
  return copy.outerHTML.replace(/\s+/g, ' ').slice(0, MAX_CARD_HTML);
}

function layoutOf(cards: Element[]): ParseProbe['layout'] {
  const lefts = new Set<number>();
  for (const card of cards.slice(0, 12)) {
    const rect = card.getBoundingClientRect();
    if (rect.width > 0 && rect.height > 0) lefts.add(Math.round(rect.left));
  }
  return lefts.size === 0 ? 'unknown' : lefts.size === 1 ? 'list' : 'grid';
}

/** Amazon's checkpoint interstitial has no captcha markers, so its path is what marks it as a block, not a markup change. */
export function classify(doc: Document, pathname: string): 'results' | 'blocked' | 'other' {
  if (pathname.startsWith('/checkpoint/') || isCaptchaPage(doc)) return 'blocked';
  return doc.querySelector('.s-main-slot') ? 'results' : 'other';
}

const api = {
  classify: () => classify(document, location.pathname),

  parse(): ParseProbe {
    const cards = findResultCards(document);
    const data = cards.map((card) => readCard(card, location.href));
    const isRated = (index: number) => data[index]!.rating !== null && data[index]!.ratingsCount !== null;
    const organic = data.flatMap((card, index) => (isRated(index) && !card.sponsored ? [card] : []));
    const withUrl = organic.filter((card) => card.popoverUrl !== null);
    const picks = withUrl.length <= 3 ? withUrl : [0, Math.floor(withUrl.length / 2), withUrl.length - 1].map((i) => withUrl[i]!);
    return {
      cards: cards.length,
      rated: data.filter((_, index) => isRated(index)).length,
      withPopover: data.filter((card) => card.popoverUrl !== null).length,
      priced: cards.filter((card) => readPrice(card) !== null).length,
      ratedOrganic: organic.length,
      sponsoredCards: data.filter((card) => card.sponsored).length,
      sponsoredWidgets: findSponsoredWidgets(document).length,
      layout: layoutOf(cards),
      samples: picks.map((card) => card.popoverUrl!),
      unparsed: cards.filter((_, index) => !isRated(index)).slice(0, MAX_UNPARSED).map(trim),
    };
  },

  async breakdown(url: string): Promise<BreakdownProbe> {
    const response = await fetch(url, { credentials: 'include' });
    const doc = new DOMParser().parseFromString(await response.text(), 'text/html');
    const blocked = isBlockStatus(response.status) || isCaptchaPage(doc);
    return { status: response.status, blocked, breakdown: response.ok && !blocked ? parseBreakdown(doc) : null };
  },

  sifted(): { cards: number; unmarked: number; shown: number } {
    const cards = findResultCards(document);
    const states = cards.map((card) => card.getAttribute('data-shortlister-state'));
    return {
      cards: cards.length,
      unmarked: states.filter((state) => state === null).length,
      shown: states.filter((state) => state !== null && state !== 'hidden').length,
    };
  },

  /**
   * Saves the pause the bar's button would, for this page's query only. Release builds close the bar's shadow root, so the
   * canary can't reach the button itself; e2e scenario 5 clicks it.
   */
  pause(): void {
    setPaused([queryKey()], true);
    // Shortlister runs again to put its bar back, and that run sees the pause.
    document.querySelector('[shortlister-status-bar]')?.remove();
  },

  /** After pause: Shortlister's marks are gone, and the cards read in page order. */
  restored(): { shortlisterAttributes: number; inlineOrders: number; outOfOrder: number } {
    const slot = document.querySelector('.s-main-slot');
    const cards = findResultCards(document);
    const boxes = cards
      .map((card, index) => ({ index, rect: card.getBoundingClientRect() }))
      .filter(({ rect }) => rect.width > 0 && rect.height > 0)
      .map(({ index, rect }) => ({ index, top: Math.round(rect.top + scrollY), left: Math.round(rect.left) }));
    const rtl = getComputedStyle(slot ?? document.documentElement).direction === 'rtl';
    const visual = [...boxes].sort((a, b) => a.top - b.top || (rtl ? b.left - a.left : a.left - b.left));
    return {
      shortlisterAttributes: [...document.querySelectorAll('*')].filter((el) =>
        el.getAttributeNames().some((name) => name.startsWith('data-shortlister')),
      ).length,
      inlineOrders: slot?.querySelectorAll(':scope > [style*="--shortlister-order:"]').length ?? 0,
      outOfOrder: visual.filter((box, position) => box.index !== boxes[position]!.index).length,
    };
  },
};

export type ProbeApi = typeof api;

Object.assign(globalThis, { shortlisterCanary: api });
