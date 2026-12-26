import {
  findPaginationLinks,
  findResultCards,
  findSponsoredWidgets,
  isFeaturedSort,
  isSponsored,
  parseRatings,
  ratingInputs,
  readCard,
  readPrice,
  type CardData,
} from '../../lib/amazon';
import { createBreakdownLoader, type BreakdownResult } from '../../lib/breakdown';
import { countFormat, starFormat, t } from '../../lib/i18n';
import { fromStorage, readSettings, watchSettings } from '../../lib/settings';
import { usesBreakdowns, type Settings, type Sort } from '../../lib/settings-model';
import { sift, type HiddenReason, type Product, type RatingShares, type SiftResult } from '../../lib/sift';
import { createRatingBars, RATING_BARS_ATTR } from './rating-bars';
import { isPaused, queryKey, readLock, setPaused, viewKey, writeLock } from './session';
import { createStatusBar, STATUS_BAR_ATTR, type StatusBarState } from './status-bar';

const SLOT = '.s-main-slot';
const LOADING = 'data-shortlister-loading';
const REVEAL = 'data-shortlister-reveal';
const STATE = 'data-shortlister-state';
const ID = 'data-shortlister-id';
const LABEL = 'data-shortlister-label';
const ORDER = '--shortlister-order';
const SAVED_ORDER = 'data-shortlister-order';
const FAILSAFE_MS = 1500;
const FAILSAFE_CEILING_MS = 5000;
const MUTATION_DEBOUNCE_MS = 150;
const SETTLE_MS = 500;
const CACHE_WAIT_MS = 200;
const BREAKDOWN_DEBOUNCE_MS = 100;
const BAR_INTERVAL_MS = 500;
const ORDER_BEFORE_RESULTS = -2000000;
const ORDER_SHOWN = -1000000;
const ORDER_REVEALED = -500000;

type LabelKind = 'badge' | 'unchecked' | 'reason';

interface Mark {
  id: string | null;
  state: string | null;
  order: string;
  label: { kind: LabelKind; text: string } | null;
  /** The breakdown the rating bars draw. The same object means the same bars, and a new one redraws them. */
  bars: RatingShares | null;
}

interface Written {
  bars: Mark['bars'];
  labelElement: HTMLElement | null;
  barsElement: HTMLElement | null;
}

interface PricedCard extends CardData {
  /** Null unless the page is sorted by price. */
  price: number | null;
}

interface CachedCard extends ReturnType<typeof ratingInputs> {
  data: PricedCard;
  content: Element | null;
}

type Mode = 'off' | 'paused' | 'noslot' | 'active';

const UNMARKED: Mark = { id: null, state: null, order: '', label: null, bars: null };

export function startShortlister(ctx: { onInvalidated(cb: () => void): void }): void {
  const html = document.documentElement;
  const written = new Map<HTMLElement, Written>();
  const cardData = new WeakMap<Element, CachedCard>();
  const slotReorders = new WeakSet<Element>();
  const breakdowns = new Map<string, BreakdownResult>();
  // The 1★ shares the current order uses. A reply waits for the next sort, so it can't move a card under the pointer.
  const rankedShares = new Map<string, number | undefined>();
  let oneStarLevel: number | undefined;
  let resortPending = false;
  const lookedUp = new Set<string>();
  const requested = new Set<string>();
  const watched = new Set<Element>();
  const reasonTexts = new Map<string, string>();
  let settings: Settings | undefined;
  let started = false;
  let invalidated = false;
  let revealed = false;
  let mode: Mode = 'off';
  let lastSlot: Element | null = null;
  let lastView = viewKey();
  let lastResults: PricedCard[] = [];
  /** The order picked in the bar, for this page only. */
  let pageSort: Sort | undefined;
  /** The order of the last run, or null if the page kept Amazon's whatever is picked here. */
  let lastSort: Sort | null | undefined;
  let settleAt = 0;
  let lockTimer: ReturnType<typeof setTimeout> | undefined;
  let pendingView = lastView;
  let pendingInputs = '';
  let mutationTimer: ReturnType<typeof setTimeout> | undefined;
  let breakdownTimer: ReturnType<typeof setTimeout> | undefined;
  let loader: ReturnType<typeof createBreakdownLoader> | undefined;
  let intersections: IntersectionObserver | undefined;
  let bar: ReturnType<typeof createStatusBar> | undefined;
  let barRendered = '';
  let barQueued: StatusBarState | undefined;
  let barTimer: ReturnType<typeof setTimeout> | undefined;
  let barAt = -Infinity;
  let firstApplyFrom: number | undefined;

  if (!isPaused(queryKey())) html.setAttribute(LOADING, '');
  let failsafe = setTimeout(finishLoading, FAILSAFE_CEILING_MS);
  const domReady =
    document.readyState === 'loading'
      ? new Promise<void>((resolve) => document.addEventListener('DOMContentLoaded', () => resolve(), { once: true }))
      : Promise.resolve();
  // The first apply waits for DOMContentLoaded, so the failsafe counts from there; counted from document_start, it would
  // show a slow page's results unfiltered and then hide most of them.
  void domReady.then(() => {
    clearTimeout(failsafe);
    failsafe = setTimeout(finishLoading, FAILSAFE_MS);
  });

  // While Amazon streams results, time the last change to the inputs used for filtering.
  // The 150 ms delay still batches DOM writes. A price or title edit leaves the deadline alone.
  function trackResults(view: string, cards: HTMLElement[]) {
    const inputs = JSON.stringify(cards.map((card) => [card.dataset.asin, parseRatings(ratingInputs(card)), isSponsored(card)]));
    if (view !== pendingView || inputs !== pendingInputs) settleAt = Date.now() + SETTLE_MS;
    pendingView = view;
    pendingInputs = inputs;
  }

  const mutations = new MutationObserver((records) => {
    const view = viewKey();
    // Unreadable results may never lock. Only time edits to the slot so a late recovery still gets the full wait.
    const resultsChanged = () => !lastSlot?.isConnected || records.some(({ target }) => lastSlot?.contains(target));
    if (settings?.enabled && (view !== lastView || (settleAt && mode !== 'paused' && resultsChanged()))) {
      trackResults(view, findResultCards(document));
    }
    mutationTimer ??= setTimeout(() => {
      mutationTimer = undefined;
      if (needsRun()) run();
    }, MUTATION_DEBOUNCE_MS);
  });

  const onPageShow = (event: PageTransitionEvent) => {
    // This also fires once the page has loaded. By then a late stylesheet may have made the results a grid.
    if (event.persisted || lastSort === null) run();
  };
  addEventListener('pageshow', onPageShow);

  const initial = readSettings().catch(readSettings);
  const unwatch = watchSettings((next) => {
    settings = next;
    run();
  }, initial);

  const loaded = initial.then(
    (value) => {
      settings ??= fromStorage(value);
      if (!settings.enabled) finishLoading();
    },
    finishLoading,
  );

  void Promise.all([loaded, domReady]).then(async () => {
    if (invalidated) return;
    if (__SHORTLISTER_E2E__) {
      const navigation = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
      firstApplyFrom = navigation?.domContentLoadedEventStart || performance.now();
    }
    // Keep observing even while off so the settings gear survives a replacement of the results.
    mutations.observe(html, { childList: true, subtree: true, characterData: true, attributeFilter: ['aria-label'] });
    // A slow read shouldn't hold up the filters. The first run reads again if this one hasn't finished.
    await Promise.race([readCached(), new Promise((resolve) => setTimeout(resolve, CACHE_WAIT_MS))]);
    started = true;
    run();
  });

  ctx.onInvalidated(() => {
    invalidated = true;
    unwatch();
    removeEventListener('pageshow', onPageShow);
    mutations.disconnect();
    clearTimeout(mutationTimer);
    stopBreakdowns();
    clearTimeout(lockTimer);
    clearTimeout(breakdownTimer);
    cancelBarUpdate();
    restore(document.querySelector(SLOT));
    bar?.destroy();
    finishLoading();
  });

  function finishLoading() {
    clearTimeout(failsafe);
    html.removeAttribute(LOADING);
  }

  // A result can miss settings changes while detached. Strip its marks so it gets a fresh pass on return.
  function cleanMarks(slot: Element | null) {
    for (const card of written.keys()) {
      if (!slot || card.parentElement !== slot) write(card, UNMARKED);
    }
    // Clones copy our markup, but only the original nodes belong to the card.
    for (const node of slot?.querySelectorAll(`[${RATING_BARS_ATTR}], [${LABEL}]`) ?? []) {
      const card = node.closest<HTMLElement>(`[${ID}]`);
      const mark = card && written.get(card);
      if (mark?.barsElement !== node && mark?.labelElement !== node) node.remove();
    }
  }

  function needsRun(): boolean {
    const slot = document.querySelector(SLOT);
    if (slot !== lastSlot || viewKey() !== lastView) return true;
    if (!slot || mode === 'noslot') return false;
    if (!barMounted(slot)) return true;
    if (mode !== 'active') {
      restore(slot);
      return false;
    }
    cleanMarks(slot);
    const cards = findResultCards(document);
    if (cards.length !== lastResults.length) return true;
    return cards.some((card, index) => {
      if (!card.hasAttribute(ID) || parse(card) !== lastResults[index]) return true;
      const mark = written.get(card);
      return mark?.labelElement?.isConnected === false ||
        (mark?.barsElement && cardData.get(card)!.count?.nextSibling !== mark.barsElement);
    });
  }

  function barMounted(slot: Element) {
    return slot.previousElementSibling?.hasAttribute(STATUS_BAR_ATTR) ?? false;
  }

  /** Reads the cache for results not looked up yet, so their breakdowns count before they near the viewport. */
  async function readCached() {
    if (!settings || !usesBreakdowns(settings)) return;
    loader ??= createBreakdownLoader({ origin: location.origin });
    const asins = findResultCards(document).map((card) => card.dataset.asin!).filter((asin) => !lookedUp.has(asin));
    if (!asins.length) return;
    for (const [asin, breakdown] of await loader.cached(asins)) {
      lookedUp.add(asin);
      if (breakdown) breakdowns.set(asin, breakdown);
    }
    run();
  }

  function run(throttleBar = false) {
    if (!started || invalidated || !settings) return;
    if (__SHORTLISTER_E2E__ && document.querySelector('meta[name="shortlister:e2e-throw"]'))
      throw new Error('shortlister:e2e-throw');
    const begin = __SHORTLISTER_E2E__ ? performance.now() : 0;
    let current = settings;
    const slot = document.querySelector<HTMLElement>(SLOT);
    const key = queryKey();
    lastSlot = slot;
    clearTimeout(lockTimer);
    const next = viewKey(key);
    const newView = next !== lastView;
    if (newView) {
      throttleBar = false;
      pageSort = undefined;
    }
    lastView = next;

    const paused = isPaused(key);
    if (!current.enabled || paused || !slot) {
      mode = !current.enabled ? 'off' : paused && slot ? 'paused' : 'noslot';
      stopBreakdowns();
      resortPending = true;
      restore(slot);
      if (mode !== 'noslot' && slot) showBar(slot, { mode }, false);
      else hideBar();
      firstApplyFrom = undefined;
      finishLoading();
      return;
    }
    mode = 'active';
    cleanMarks(slot);

    const sort = isFeaturedSort(location.search) && reorders(slot) ? (pageSort ?? current.sortBy) : null;
    current = { ...current, sortBy: sort ?? 'amazon' };
    const reorder = current.sortBy !== 'amazon';
    // Set before the cards are parsed, which reads prices only for this order.
    lastSort = sort;
    const children = [...slot.children];
    const cards = findResultCards(document);
    const widgets = current.hideSponsored ? findSponsoredWidgets(document) : [];
    if (settleAt || next !== pendingView) trackResults(next, cards);
    lastResults = cards.map(parse);
    const ranking = sort === 'score' && usesBreakdowns(current);
    // The URL can change before the results do, so start afresh once they're all new too. Later, a page which redraws the
    // same search keeps its order, unless the URL last changed after its results did.
    resortPending ||= newView;
    const replaced = resortPending && !cards.some((card) => written.has(card));
    resortPending &&= !replaced;
    if (!ranking || newView || replaced) {
      rankedShares.clear();
      oneStarLevel = undefined;
    }
    // sift returns IDs for this run only. Async lookups use the element and ASIN.
    const products: Product[] = lastResults.map((data, id) => {
      const { asin } = data;
      const breakdown = breakdowns.get(asin);
      // Hold off until the cache has been read, or a new result would count as typical until the next sort.
      if (ranking && !rankedShares.has(asin) && lookedUp.has(asin)) {
        rankedShares.set(asin, breakdown?.state === 'ready' ? breakdown.oneStarPct : undefined);
      }
      return { id, ...data, breakdown, rankingOneStarPct: rankedShares.get(asin) };
    });

    const filtering = current.fiveStar.enabled || current.oneStar.enabled;
    const locked = readLock(key, current);
    if (locked) settleAt = 0;
    const result = sift(products, current, locked, oneStarLevel);
    const { thresholds } = result;
    if (!locked && thresholds && cards.length) {
      // Recheck the DOM in case the last batch is still waiting for the mutation debounce.
      const wait = settleAt - Date.now();
      if (wait > 0) lockTimer = setTimeout(run, wait);
      else {
        settleAt = 0;
        writeLock(searchKeys(key), current, thresholds);
      }
    }
    // One early result shouldn't decide what's typical for the page.
    if (!settleAt && cards.every((card) => lookedUp.has(card.dataset.asin!))) oneStarLevel ||= result.oneStarLevel;

    const marks = new Map<Element, Mark>();
    result.shown.forEach(({ id, placement, unchecked }, position) => {
      let label: Mark['label'] = null;
      if (placement === 'fallback') label = { kind: 'badge', text: t('card_best_available') };
      else if (placement === 'unrated') label = { kind: 'badge', text: t('card_hidden_unrated') };
      else if (unchecked) label = { kind: 'unchecked', text: t('card_not_checked') };
      marks.set(cards[id]!, {
        id: String(id),
        state: placement,
        order: reorder ? String(ORDER_SHOWN + position) : '',
        label,
        bars: result.ratingBars.get(id) ?? null,
      });
    });
    for (const { id, reasons } of result.hidden) {
      marks.set(cards[id]!, {
        id: String(id),
        state: 'hidden',
        order: reorder && revealed ? String(ORDER_REVEALED + id) : '',
        label: revealed ? { kind: 'reason', text: reasonText(reasons) } : null,
        bars: revealed ? (result.ratingBars.get(id) ?? null) : null,
      });
    }
    const hiddenWidgets = result.pageUnreadable ? [] : widgets;
    for (const widget of hiddenWidgets) marks.set(widget, { ...UNMARKED, state: 'hidden' });
    const firstCard = cards[0] ? children.indexOf(cards[0]) : -1;
    if (reorder) {
      for (let index = 0; index < firstCard; index++) {
        const child = children[index]!;
        marks.set(child, { ...(marks.get(child) ?? UNMARKED), order: String(ORDER_BEFORE_RESULTS + index) });
      }
    }

    for (const child of children) write(child as HTMLElement, marks.get(child) ?? UNMARKED);
    finishLoading();
    showBar(slot, barState(result, sort, cards.length, hiddenWidgets.length, filtering), throttleBar);
    trackBreakdowns(cards, result.awaitingBreakdown);
    void readCached();

    // The page's own timeline holds these, where its real-user monitoring could collect them.
    if (__SHORTLISTER_E2E__) {
      performance.measure('shortlister:run', { start: begin });
      if (firstApplyFrom !== undefined) {
        performance.measure('shortlister:first-apply', { start: firstApplyFrom });
        firstApplyFrom = undefined;
      }
    }
  }

  function reorders(slot: Element): boolean {
    if (slotReorders.has(slot)) return true;
    const { display } = getComputedStyle(slot);
    const reorder = display === 'grid' || display === 'flex';
    // A stylesheet can change the slot's display until the page has loaded, or make it a grid even later.
    if (reorder && document.readyState === 'complete') slotReorders.add(slot);
    return reorder;
  }

  function parse(card: HTMLElement): PricedCard {
    const cached = cardData.get(card);
    const content = card.lastElementChild;
    const inputs = ratingInputs(card);
    const price = lastSort === 'price' ? readPrice(card) : null;
    if (
      cached?.content === content &&
      cached.data.asin === card.dataset.asin &&
      cached.data.price === price &&
      (!settleAt || cached.data.sponsored === isSponsored(card)) &&
      cached.count === inputs.count &&
      cached.label === inputs.label &&
      cached.stars === inputs.stars
    ) {
      return cached.data;
    }
    const data = { ...readCard(card, location.href, inputs), price };
    cardData.set(card, { data, content, ...inputs });
    return data;
  }

  function barState(
    result: SiftResult,
    sort: Sort | null,
    total: number,
    widgetsHidden: number,
    filtering: boolean,
  ): StatusBarState {
    if (result.pageUnreadable || !result.thresholds) return { mode: 'unreadable' };
    if (total === 0 && widgetsHidden === 0) return { mode: 'empty' };
    return {
      mode: 'normal',
      sort,
      shown: result.shown.length,
      total,
      thresholds: result.thresholds,
      sponsoredHidden: result.sponsoredHidden + widgetsHidden,
      fallbackAdded: result.fallbackAdded,
      hiddenCount: result.hidden.length + widgetsHidden,
      revealed,
      breakdown: filtering
        ? {
            checking: result.awaitingBreakdown.length,
            unavailable: result.breakdownUnavailable,
            rateLimited: loader?.isRateLimited() ?? false,
          }
        : null,
    };
  }

  // Hidden cards mostly share a few reasons, and each fresh string costs i18n and Intl calls.
  function reasonText(reasons: HiddenReason[]): string {
    const key = JSON.stringify(reasons);
    let text = reasonTexts.get(key);
    if (text === undefined) reasonTexts.set(key, (text = formatReasons(reasons)));
    return text;
  }

  function formatReasons(reasons: HiddenReason[]): string {
    return reasons
      .map((reason) => {
        // The messages for `fiveStar` and `oneStar` are `card_hidden_five_star` and `card_hidden_one_star`.
        const name = `card_hidden_${reason.kind.replace('Star', '_star')}`;
        if (!('value' in reason)) return t(name);
        const { format } = reason.kind === 'stars' ? starFormat : countFormat;
        return t(name, format(reason.value), format(reason.threshold));
      })
      .join(' · ');
  }

  function write(element: HTMLElement, mark: Mark) {
    const prev = written.get(element);
    // A copied row carries our marks but has no entry in written.
    setAttribute(element, ID, mark.id);
    setAttribute(element, STATE, mark.state);
    const { style } = element;
    // Drop inline !important while ranking. A copy can restore it unless the page has changed the order.
    if (mark.order && style.getPropertyPriority('order')) {
      element.setAttribute(SAVED_ORDER, style.order);
      style.setProperty('order', style.order);
    } else if (!mark.order && element.hasAttribute(SAVED_ORDER)) {
      if (style.order === element.getAttribute(SAVED_ORDER)) style.setProperty('order', style.order, 'important');
      element.removeAttribute(SAVED_ORDER);
    }
    if (style.getPropertyValue(ORDER) !== mark.order) {
      style.setProperty(ORDER, mark.order);
      if (element.getAttribute('style') === '') element.removeAttribute('style');
    }

    let labelElement = prev?.labelElement ?? null;
    if (!mark.label) {
      labelElement?.remove();
      labelElement = null;
    } else {
      if (!labelElement) {
        labelElement = document.createElement('span');
        labelElement.dir = 'auto';
      }
      setAttribute(labelElement, LABEL, mark.label.kind);
      if (labelElement.textContent !== mark.label.text) labelElement.textContent = mark.label.text;
      if (!labelElement.isConnected) (element.querySelector(':scope > .sg-col-inner') ?? element).prepend(labelElement);
    }

    let barsElement = prev?.barsElement ?? null;
    if (prev?.bars !== mark.bars) {
      barsElement?.remove();
      barsElement = mark.bars?.middlePcts
        ? createRatingBars([mark.bars.fiveStarPct, ...mark.bars.middlePcts, mark.bars.oneStarPct])
        : null;
    }
    if (barsElement) {
      const count = cardData.get(element)?.count;
      if (count && count.nextSibling !== barsElement) count.after(barsElement);
    }

    if (mark === UNMARKED) written.delete(element);
    else written.set(element, { bars: mark.bars, labelElement, barsElement });
  }

  function restore(slot: Element | null) {
    cleanMarks(slot);
    if (slot) {
      for (const child of slot.children) write(child as HTMLElement, UNMARKED);
    }
    html.removeAttribute(REVEAL);
    revealed = false;
  }

  function cancelBarUpdate() {
    clearTimeout(barTimer);
    barTimer = undefined;
    barQueued = undefined;
  }

  function showBar(slot: Element, state: StatusBarState, throttle: boolean) {
    bar ??= createStatusBar({ onSort: sortPage, onToggleReveal: toggleReveal, onTogglePause: togglePause });
    if (!barMounted(slot)) bar.mount(slot);
    const json = JSON.stringify(state);
    if (json === barRendered) return cancelBarUpdate();
    const wait = barAt + BAR_INTERVAL_MS - performance.now();
    if (throttle && wait > 0) {
      barQueued = state;
      barTimer ??= setTimeout(() => {
        barTimer = undefined;
        if (barQueued) renderBar(barQueued);
      }, wait);
      return;
    }
    renderBar(state);
  }

  function renderBar(state: StatusBarState) {
    cancelBarUpdate();
    bar?.update(state);
    barRendered = JSON.stringify(state);
    barAt = performance.now();
  }

  function hideBar() {
    cancelBarUpdate();
    barRendered = '';
    bar?.destroy();
  }

  function sortPage(sort: Sort) {
    pageSort = sort;
    // If the search has just changed, the pick goes with the old one and the menu has to go back to the default.
    barRendered = '';
    run();
  }

  function toggleReveal() {
    revealed = !revealed;
    setAttribute(html, REVEAL, revealed ? '' : null);
    run();
  }

  function togglePause() {
    const key = queryKey();
    // The button can still belong to the previous search while a mutation is pending.
    if (viewKey(key) === lastView) setPaused(searchKeys(key), !isPaused(key));
    run();
  }

  function trackBreakdowns(cards: HTMLElement[], awaiting: number[]) {
    const targets = new Set<Element>(awaiting.map((id) => cards[id]!));
    for (const card of targets) if (requested.has(cardData.get(card)!.data.asin)) targets.delete(card);
    if (targets.size === 0) return stopBreakdowns();
    intersections ??= new IntersectionObserver(onIntersect, { rootMargin: '100% 0px' });
    for (const card of watched) {
      if (!targets.has(card)) {
        intersections.unobserve(card);
        watched.delete(card);
      }
    }
    for (const card of targets) {
      if (!watched.has(card)) {
        intersections.observe(card);
        watched.add(card);
      }
    }
  }

  function onIntersect(entries: IntersectionObserverEntry[]) {
    for (const { isIntersecting, target } of entries) {
      const data = cardData.get(target)?.data;
      if (!isIntersecting || !data || !loader || !watched.delete(target)) continue;
      intersections?.unobserve(target);
      if (requested.has(data.asin)) continue;
      requested.add(data.asin);
      void loader.request(data.asin, data.popoverUrl).then((breakdown) => {
        breakdowns.set(data.asin, breakdown);
        breakdownTimer ??= setTimeout(() => {
          breakdownTimer = undefined;
          run(true);
        }, BREAKDOWN_DEBOUNCE_MS);
      });
    }
  }

  function stopBreakdowns() {
    intersections?.disconnect();
    intersections = undefined;
    watched.clear();
  }
}

// Amazon may autocorrect the query, and page 2 keys on the corrected query its pagination links carry.
function searchKeys(key: string): string[] {
  return [...new Set([key, ...findPaginationLinks(document).map(queryKey)])];
}

function setAttribute(element: Element, name: string, value: string | null) {
  if (element.getAttribute(name) === value) return;
  if (value === null) element.removeAttribute(name);
  else element.setAttribute(name, value);
}
