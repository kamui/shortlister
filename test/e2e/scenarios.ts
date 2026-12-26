import assert from 'node:assert/strict';
import type { Frame, Page } from 'puppeteer-core';
import { expectedOrder, FIXTURES, type Fixture } from './fixtures/pages';
import {
  changeSettingInPopup,
  clickBarButton,
  clickGear,
  clickSwitch,
  menuFrame,
  openSearch,
  pickSort,
  pageMatchesOriginal,
  popoverAsins,
  presetSettings,
  readBar,
  readCards,
  readMenu,
  readWidgets,
  searchUrl,
  setSettings,
  visualOrder,
  waitFor,
  type BrowserName,
  type Session,
} from './harness';
import type { FixtureServer } from './server';

export interface Context {
  browser: BrowserName;
  /** Its mutations throw once the scenario is abandoned, so a timed-out scenario can't change a later one's server. */
  server: Omit<FixtureServer, 'stop'>;
  session: Session;
  /** A fresh browser and profile, for steps that must not share storage with earlier ones. */
  newSession(): Promise<Session>;
  /** A fresh browser with the base commit's e2e build instead, when run.ts was given `--baseline`. */
  newBaselineSession?(): Promise<Session>;
  /** Goes into the report whether or not the scenario passes. */
  details: Record<string, unknown>;
}

export interface Scenario {
  id: number;
  name: string;
  browsers?: BrowserName[];
  run(context: Context): Promise<void>;
}

const urlOf = (fixture: Fixture, query: string, params = '') => searchUrl(fixture.host, query, params);

async function assertSifted(page: Page, fixture: Fixture): Promise<void> {
  const cards = await readCards(page);
  assert.equal(cards.length, fixture.cards.length, 'card count');
  for (const card of cards) assert.notEqual(card.state, null, `${card.asin} has no data-shortlister-state`);
  const states = Object.fromEntries(cards.map((card) => [card.asin, card.state]));
  const expected = Object.fromEntries(fixture.cards.filter((c) => c.expect).map((c) => [c.asin, c.expect]));
  assert.deepEqual(
    Object.fromEntries(Object.keys(expected).map((asin) => [asin, states[asin]])),
    expected,
    'card states',
  );
  for (const card of cards) assert.equal(card.displayed, card.state !== 'hidden', `${card.asin} displayed`);
  assert.deepEqual(visualOrder(cards), expectedOrder(fixture), 'visual order');
  if (fixture.thresholds)
    assert.ok((await readBar(page))?.lines.includes(fixture.thresholds), `bar shows ${fixture.thresholds}`);
}

async function reveal(page: Page): Promise<void> {
  await clickBarButton(page, 'reveal');
  await waitFor(page, 'reveal mode', () => document.documentElement.hasAttribute('data-shortlister-reveal'));
}

async function assertReasons(page: Page, fixture: Fixture): Promise<void> {
  const cards = new Map((await readCards(page)).map((card) => [card.asin, card]));
  for (const spec of fixture.cards) {
    const card = cards.get(spec.asin)!;
    if (card.state !== 'hidden') continue;
    assert.ok(card.displayed, `${spec.asin} is shown in reveal mode`);
    assert.equal(card.label?.kind, 'reason', `${spec.asin} has a reason label`);
    assert.ok(card.label.text.length > 0, `${spec.asin} reason is not empty`);
    if (spec.reason) assert.equal(card.label.text, spec.reason, `${spec.asin} reason`);
  }
}

/** Breakdowns resolve card by card, so the page settles once no pending card is within a viewport's height of it. */
async function settleBreakdowns(page: Page): Promise<void> {
  await waitFor(page, 'breakdowns near the viewport to resolve', () =>
    [...document.querySelectorAll('[data-shortlister-state="pending"]')].every((card) => {
      const rect = card.getBoundingClientRect();
      return rect.top >= 2 * innerHeight || rect.bottom <= -innerHeight;
    }),
  );
}

async function nextFrames(page: Page | Frame): Promise<void> {
  await page.evaluate(() => new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function waitForOffBar(page: Page): Promise<void> {
  await waitFor(
    page,
    'the off bar',
    () =>
      document.querySelector('[shortlister-status-bar]')?.shadowRoot?.querySelector('[role="status"]')?.textContent ===
      'Off',
  );
}

const menuOpen = () =>
  document.querySelector('[shortlister-status-bar]')?.shadowRoot?.querySelector<HTMLElement>('.menu')?.hidden === false;
const menuClosed = () =>
  document.querySelector('[shortlister-status-bar]')?.shadowRoot?.querySelector<HTMLElement>('.menu')?.hidden === true;

const sponsoredShown = () =>
  [...document.querySelectorAll('.AdHolder[data-component-type="s-search-result"]')].every(
    (card) => card.getAttribute('data-shortlister-state') === 'pass',
  );

const passingAsins = (fixture: Fixture) => new Set(fixture.cards.filter((c) => c.expect === 'pass').map((c) => c.asin));

function assertSameOrigin(server: Pick<FixtureServer, 'popovers'>, page: Page): void {
  const { hostname } = new URL(page.url());
  const elsewhere = server.popovers.filter((request) => request.host !== hostname).map((request) => request.host);
  assert.deepEqual(elsewhere, [], `popover requests to hosts other than ${hostname}`);
  const missing = server.popovers.filter((request) => !request.cookie).map((request) => request.asin);
  assert.deepEqual(missing, [], 'popover requests without the page session cookie');
}

/**
 * Rich's passing and sponsored cards by the Bayesian average the score order ranks on, then the unrated cards in page order.
 * Equal scores keep page order. Written out rather than computed, so a broken sort can't also break the expectation.
 */
const SORTED_BY_SCORE = [
  'RICH-P03',
  'RICH-P01',
  'RICH-P02',
  'RICH-P10',
  'RICH-P13',
  'RICH-A03',
  'RICH-A04',
  'RICH-A01',
  'RICH-A02',
  'RICH-P09',
  'RICH-P08',
  'RICH-P12',
  'RICH-P11',
  'RICH-P15',
  'RICH-P14',
  'RICH-P04',
  'RICH-P16',
  'RICH-P05',
  'RICH-P06',
  'RICH-P07',
  'RICH-U01',
  'RICH-U02',
  'RICH-U03',
];

export const SCENARIOS: Scenario[] = [
  {
    id: 1,
    name: 'Rich grid page (48 cards)',
    async run({ session: { page }, details }) {
      const fixture = FIXTURES.rich;
      await openSearch(page, urlOf(fixture, 'rich'));
      await assertSifted(page, fixture);
      const widgets = await readWidgets(page);
      const sponsored = widgets.filter((w) =>
        ['sp-sponsored-result', 's-ads-metrics', 's-impression-logger'].includes(w.type),
      );
      assert.equal(sponsored.length, 3);
      for (const widget of sponsored)
        assert.deepEqual([widget.state, widget.displayed], ['hidden', false], widget.type);
      const plain = widgets.find((w) => w.type === 's-searchgrid-carousel')!;
      assert.deepEqual([plain.state, plain.displayed], [null, true], 'plain widget untouched');
      for (const card of (await readCards(page)).filter((c) => c.state === 'unrated')) {
        assert.deepEqual(card.label, { kind: 'badge', text: 'No ratings yet' }, `${card.asin} badge`);
      }
      const bar = (await readBar(page))!;
      assert.equal(bar.summary, 'Showing 19 of 48');
      assert.ok(bar.lines.includes('Sponsored hidden: 7'), 'bar counts 4 sponsored cards and 3 widgets');
      Object.assign(details, { bar });
    },
  },
  {
    id: 2,
    name: 'Thin page fallback',
    async run({ session: { page }, details }) {
      const fixture = FIXTURES.thin;
      await openSearch(page, urlOf(fixture, 'thin'));
      await assertSifted(page, fixture);
      const cards = await readCards(page);
      for (const card of cards.filter((c) => c.state === 'fallback')) {
        assert.deepEqual(card.label, { kind: 'badge', text: 'Best available' }, `${card.asin} badge`);
      }
      const bar = (await readBar(page))!;
      assert.equal(bar.summary, 'Showing 3 of 8');
      assert.ok(bar.lines.includes('Best available added: 2'));
      Object.assign(details, { bar });
    },
  },
  {
    id: 3,
    name: 'List layout (17 cards)',
    async run({ session: { page }, details }) {
      const fixture = FIXTURES.list;
      await openSearch(page, urlOf(fixture, 'list'));
      await assertSifted(page, fixture);
      const shown = (await readCards(page)).filter((c) => c.displayed);
      assert.equal(new Set(shown.map((c) => c.left)).size, 1, 'one column');
      const bar = (await readBar(page))!;
      assert.equal(bar.summary, 'Showing 9 of 17', 'k is capped at 8, half the 16 unique rated cards');
      Object.assign(details, { bar });
    },
  },
  {
    id: 4,
    name: 'Japanese and Arabic-Indic digits',
    async run({ session: { page }, details }) {
      for (const [name, fixture] of [
        ['ja', FIXTURES.ja],
        ['ar', FIXTURES.ar],
      ] as const) {
        await openSearch(page, urlOf(fixture, name));
        const cards = await readCards(page);
        const states = Object.fromEntries(cards.map((card) => [card.asin, card.state]));
        assert.deepEqual(states, Object.fromEntries(fixture.cards.map((c) => [c.asin, c.expect])), `${name} states`);
        const bar = (await readBar(page))!;
        assert.equal(bar.summary, 'Showing 4 of 8', name);
        assert.ok(bar.lines.includes(fixture.thresholds!), `${name} thresholds`);
        await reveal(page);
        await assertReasons(page, fixture);
        details[name] = bar;
      }
    },
  },
  {
    id: 5,
    name: 'Reveal and pause',
    async run({ session: { page }, details }) {
      const fixture = FIXTURES.rich;
      await openSearch(page, urlOf(fixture, 'rich'));
      await reveal(page);
      await assertReasons(page, fixture);
      assert.ok((await readBar(page))!.buttons.includes('Hide again'));
      const fading = await page.evaluate(() => {
        const opacity = (element: Element | null): number =>
          element ? Number(getComputedStyle(element).opacity) * opacity(element.parentElement) : 1;
        const cards = [...document.querySelectorAll('[data-shortlister-state="hidden"]:has([data-shortlister-label])')];
        return {
          cards: cards.length,
          labels: [...new Set(cards.map((card) => opacity(card.querySelector('[data-shortlister-label]'))))],
          content: [...new Set(cards.map((card) => opacity(card.querySelector('h2'))))],
        };
      });
      assert.deepEqual(
        { labels: fading.labels, content: fading.content },
        { labels: [1], content: [0.5] },
        `hidden cards fade their content and not their reason (${fading.cards} cards)`,
      );

      await clickBarButton(page, 'pause');
      await waitFor(page, 'the paused bar', () => {
        const root = document.querySelector('[shortlister-status-bar]')?.shadowRoot;
        return root?.querySelector('[role="status"]')?.textContent === 'Paused for this search';
      });
      const restored = await pageMatchesOriginal(page);
      assert.deepEqual(restored, { slot: true, inlineOrders: 0, shortlisterAttributes: [] }, 'pause restores the page');

      await openSearch(page, urlOf(FIXTURES.richPage2, 'rich', '&page=2&qid=1764460000&ref=sr_pg_2'));
      assert.equal((await readBar(page))!.summary, 'Paused for this search', 'page 2 stays paused');
      assert.ok(
        (await readCards(page)).every((card) => card.state === null),
        'page 2 is untouched while paused',
      );
      await clickBarButton(page, 'pause');
      await waitFor(page, 'page 2 to resume', () => document.querySelector('[data-shortlister-state]') !== null);
      const page2 = (await readBar(page))!;
      assert.ok(
        page2.lines.includes('≥4.7★ · 650+ ratings'),
        'page 2 keeps page 1 thresholds (alone it would pick 4.5★ / 450)',
      );

      await openSearch(page, urlOf(fixture, 'rich fresh'));
      const fresh = (await readBar(page))!;
      assert.equal(fresh.summary, 'Showing 19 of 48', 'a new query is not paused');
      Object.assign(details, { page2, fresh });
    },
  },
  {
    id: 6,
    name: 'Live settings change',
    async run({ browser, session, details }) {
      const { page } = session;
      const fixture = FIXTURES.rich;
      await openSearch(page, urlOf(fixture, 'rich'));
      await page.evaluate(() => Object.assign(window, { shortlisterE2eDocument: true }));
      const via = await changeSettingInPopup(
        session,
        browser,
        'Hide sponsored results',
        { hideSponsored: false },
        page,
      );
      await waitFor(page, 'sponsored cards to be shown', () =>
        [...document.querySelectorAll('.AdHolder[data-component-type="s-search-result"]')].every(
          (card) => card.getAttribute('data-shortlister-state') === 'pass',
        ),
      );
      assert.equal(await page.evaluate(() => 'shortlisterE2eDocument' in window), true, 'no reload');
      const cards = await readCards(page);
      for (const asin of ['RICH-A01', 'RICH-A02', 'RICH-A03', 'RICH-A04']) {
        assert.equal(cards.find((c) => c.asin === asin)?.state, 'pass', asin);
      }
      assert.ok(
        (await readWidgets(page)).every((widget) => widget.displayed),
        'sponsored widgets are shown',
      );
      const bar = (await readBar(page))!;
      assert.equal(bar.summary, 'Showing 23 of 48');
      assert.ok(!bar.lines.some((line) => line.startsWith('Sponsored hidden')));

      const sortVia = await changeSettingInPopup(
        session,
        browser,
        async (popup) => {
          await popup.waitForSelector('#sortBy');
          const height = await popup.evaluate(() => document.body.getBoundingClientRect().height);
          assert.ok(height <= 600, `the popup is ${height}px tall, and Chrome scrolls one over 600px`);
          await popup.select('#sortBy', 'score');
        },
        { hideSponsored: false, sortBy: 'score' },
        page,
      );
      await waitFor(page, 'the cards to be reordered', () => {
        const first = [...document.querySelectorAll<HTMLElement>('[data-shortlister-state="pass"]')].sort(
          (a, b) => Number(getComputedStyle(a).order) - Number(getComputedStyle(b).order),
        )[0];
        return first !== undefined && first.dataset.asin !== 'RICH-P01';
      });
      assert.equal(await page.evaluate(() => 'shortlisterE2eDocument' in window), true, 'no reload');
      assert.deepEqual(visualOrder(await readCards(page)), SORTED_BY_SCORE, 'visual order sorted by score');
      Object.assign(details, { via, sortVia, bar });
    },
  },
  {
    id: 7,
    name: 'Breakdown filters',
    async run({ server, session, newSession, details }) {
      const fixture = FIXTURES.breakdown;
      const passing = passingAsins(fixture);
      const { page } = session;

      await openSearch(page, urlOf(fixture, 'breakdown'));
      await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
      await nextFrames(page);
      await nextFrames(page);
      // A slow runner can start a request after the frames; this bounds that wait instead of passing early.
      await Bun.sleep(300);
      assert.equal(server.popovers.length, 0, 'no popover requests with both filters off');

      await presetSettings(page, { fiveStar: { enabled: true, minPct: 70 } });
      server.reset();
      await openSearch(page, urlOf(fixture, 'breakdown'));
      await settleBreakdowns(page);
      const nearViewport = popoverAsins(server);
      assert.ok(nearViewport.length > 0, 'cards near the viewport are requested');
      assert.ok(nearViewport.length < passing.size, 'cards far below the viewport wait');
      assert.ok(nearViewport.length <= 20);
      for (const asin of nearViewport) assert.ok(passing.has(asin), `${asin} passes the thresholds`);
      assert.ok(
        (await readCards(page)).some((card) => card.state === 'pending'),
        'some passing cards are still pending',
      );

      for (;;) {
        const scrolled = await page.evaluate(() => {
          const card = document.querySelector('[data-shortlister-state="pending"]');
          card?.scrollIntoView({ block: 'center' });
          return card !== null;
        });
        if (!scrolled) break;
        await settleBreakdowns(page);
      }
      const requested = popoverAsins(server);
      assert.equal(requested.length, 20, 'requests stop at the 20-request cap');
      assert.equal(new Set(requested).size, 20, 'no ASIN is requested twice');
      for (const asin of requested) assert.ok(passing.has(asin), `${asin} passes the thresholds`);
      assertSameOrigin(server, page);
      const cards = new Map((await readCards(page)).map((card) => [card.asin, card]));
      for (const spec of fixture.cards.filter((c) => passing.has(c.asin))) {
        const card = cards.get(spec.asin)!;
        if (!requested.includes(spec.asin)) {
          assert.deepEqual([card.state, card.label], ['pass', { kind: 'unchecked', text: 'Breakdown not checked' }], spec.asin);
        } else if (spec.fiveStarPct! < 70) {
          assert.equal(card.state, 'hidden', `${spec.asin} fails the 5★ filter`);
        } else {
          assert.equal(card.state, 'pass', spec.asin);
        }
      }
      const capped = { nearViewport: nearViewport.length, total: requested.length };

      await setSettings(page, {});
      await presetSettings(page, { fiveStar: { enabled: true, minPct: 70 } });
      server.reset();
      await openSearch(page, urlOf(fixture, 'breakdown'));
      await settleBreakdowns(page);
      const refetched = popoverAsins(server).length;
      assert.ok(refetched > 0, 'turning both filters off deleted the cached breakdowns');

      await page.goto('about:blank');
      server.reset();
      server.popoverStatus = 503;
      const fresh = await newSession();
      await presetSettings(fresh.page, { fiveStar: { enabled: true, minPct: 70 } });
      await openSearch(fresh.page, urlOf(fixture, 'breakdown'));
      await waitFor(fresh.page, 'the rate-limited notice', () => {
        const warning = document
          .querySelector('[shortlister-status-bar]')
          ?.shadowRoot?.querySelector<HTMLElement>('.warning');
        return warning !== null && warning !== undefined && !warning.hidden;
      });
      const limited = server.popovers.length;
      assert.ok(limited >= 1 && limited <= 3, `backoff stops new requests after the in-flight ones (${limited})`);
      assertSameOrigin(server, fresh.page);
      Object.assign(details, { capped, refetched, rateLimited: { requests: limited } });
    },
  },
  {
    id: 8,
    name: 'Global off',
    async run({ browser, session, details }) {
      const { page } = session;
      await openSearch(page, urlOf(FIXTURES.rich, 'rich'));
      const via = await changeSettingInPopup(session, browser, 'Filter Amazon searches', { enabled: false }, page);
      await waitForOffBar(page);
      assert.deepEqual(await pageMatchesOriginal(page), { slot: true, inlineOrders: 0, shortlisterAttributes: [] });
      const bar = (await readBar(page))!;
      assert.deepEqual(bar.lines, [], 'the off bar shows only its notice');
      assert.deepEqual(await readMenu(page), { expanded: 'false', open: false, frameHeight: 0, focus: null }, 'the off bar keeps a closed settings gear');
      Object.assign(details, { via, bar });
    },
  },
  {
    id: 9,
    name: 'No flash and failsafe',
    async run({ session: { page }, details }) {
      await page.evaluateOnNewDocument(() => {
        const log: Record<string, unknown> = {};
        Object.assign(window, { shortlisterE2eFlash: log });
        // Preload scripts run before the parser creates <html>, so look it up each time.
        const loading = () => document.documentElement.hasAttribute('data-shortlister-loading');
        const firstCard = () => document.querySelector('[data-component-type="s-search-result"]');
        new MutationObserver((_, observer) => {
          const card = firstCard();
          if (!card) return;
          log.firstCard = { loading: loading(), visibility: getComputedStyle(card).visibility };
          observer.disconnect();
        }).observe(document, { childList: true, subtree: true });
        new MutationObserver(() => {
          if (log.cleared || loading()) return;
          const cards = [...document.querySelectorAll('[data-component-type="s-search-result"]')];
          log.cleared = {
            at: performance.now(),
            allSifted: cards.length > 0 && cards.every((c) => c.hasAttribute('data-shortlister-state')),
          };
        }).observe(document, { attributes: true, subtree: true, attributeFilter: ['data-shortlister-loading'] });
        document.addEventListener('DOMContentLoaded', () => {
          const card = firstCard();
          log.domContentLoaded = { loading: loading(), visibility: card && getComputedStyle(card).visibility };
        });
      });
      const read = () =>
        page.evaluate(
          () => (window as unknown as { shortlisterE2eFlash: Record<string, unknown> }).shortlisterE2eFlash,
        );

      await openSearch(page, urlOf(FIXTURES.rich, 'rich'));
      await waitFor(page, 'the first apply', () => !document.documentElement.hasAttribute('data-shortlister-loading'));
      const normal = await read();
      assert.deepEqual(normal.firstCard, { loading: true, visibility: 'hidden' }, 'cards are hidden as they parse');
      assert.equal(
        (normal.cleared as { allSifted: boolean }).allSifted,
        true,
        'cards are revealed only after the first apply',
      );

      await page.goto(urlOf(FIXTURES.throw, 'throw'), { waitUntil: 'load' });
      await waitFor(page, 'the failsafe', () => !document.documentElement.hasAttribute('data-shortlister-loading'));
      const failsafe = await read();
      assert.deepEqual(failsafe.firstCard, { loading: true, visibility: 'hidden' }, 'content script ran');
      assert.deepEqual(
        failsafe.domContentLoaded,
        { loading: true, visibility: 'hidden' },
        'still hidden at DOMContentLoaded',
      );
      const cleared = failsafe.cleared as { at: number; allSifted: boolean };
      assert.equal(cleared.allSifted, false, 'the content script threw before applying');
      assert.ok(cleared.at >= 1450 && cleared.at < 4000, `failsafe cleared the flag at ${Math.round(cleared.at)} ms`);
      const cards = await readCards(page);
      assert.ok(
        cards.every((card) => card.visibility === 'visible'),
        'cards are visible after the failsafe',
      );
      assert.equal(await page.$('[shortlister-status-bar]'), null);

      // DOMContentLoaded lands after the failsafe's 1500 ms here, so a failsafe counted from script start reveals the page unfiltered.
      await page.goto(urlOf(FIXTURES.slow, 'slow'), { waitUntil: 'load' });
      await waitFor(page, 'the first apply', () => !document.documentElement.hasAttribute('data-shortlister-loading'));
      const slow = (await read()).cleared as { at: number; allSifted: boolean };
      assert.equal(slow.allSifted, true, `a slow page was revealed before the first apply, at ${Math.round(slow.at)} ms`);
      Object.assign(details, { failsafeMs: Math.round(cleared.at), slowFirstApplyMs: Math.round(slow.at) });
    },
  },
  {
    id: 10,
    name: 'Performance (60 cards, 20 loads)',
    browsers: ['chrome'],
    async run({ session, newBaselineSession, details }) {
      // Alternating loads with the base commit's build on the same runner cancels out the runner's speed.
      const builds = [{ page: session.page, loads: [] as Load[] }];
      if (newBaselineSession) builds.push({ page: (await newBaselineSession()).page, loads: [] });
      for (const { page } of builds) {
        // The default. Amazon order would skip ranking and placing the cards.
        await presetSettings(page, { sortBy: 'score' });
        await page.evaluateOnNewDocument(observeLongTasks);
      }
      for (let i = 0; i < 20; i++) {
        // Swapping which build loads first in each pair keeps either from always running after the other.
        for (const build of i % 2 === 0 ? builds : builds.toReversed()) {
          build.loads.push(await measureLoad(build.page, `perf ${i}`));
        }
      }
      const [{ loads }, baseline] = [builds[0]!, builds[1]];
      const sorted = (values: number[]) => [...values].sort((a, b) => a - b);
      const median = (values: number[]) => sorted(values)[Math.floor(values.length / 2)]!;
      const p95 = (values: number[]) => sorted(values)[Math.ceil(values.length * 0.95) - 1]!;
      const runs = loads.map((load) => load.run);
      const firstApplies = loads.map((load) => load.firstApply);
      const stats = {
        runMedianMs: round(median(runs)),
        runP95Ms: round(p95(runs)),
        runMaxMs: round(Math.max(...runs)),
        firstApplyMedianMs: round(median(firstApplies)),
        firstApplyMaxMs: round(Math.max(...firstApplies)),
        shortlisterLongTasks: loads.flatMap((load) => load.longTasks).map(round),
        runMedianBudgetScale: MEDIAN_BUDGET_SCALE,
      };
      Object.assign(details, stats);
      if (baseline) {
        const baselineMedian = median(baseline.loads.map((load) => load.run));
        const ratio = median(runs) / baselineMedian;
        Object.assign(details, { baselineMedianMs: round(baselineMedian), baselineRatio: round(ratio) });
        assert.ok(
          ratio <= BASELINE_RATIO_LIMIT,
          `parse + sift + apply median ${stats.runMedianMs} ms is ${round(ratio)}× the base commit's ${round(baselineMedian)} ms (limit ${BASELINE_RATIO_LIMIT}×)`,
        );
      }
      const medianBudget = MEDIAN_BUDGET_MS * MEDIAN_BUDGET_SCALE;
      assert.ok(
        stats.runMedianMs <= medianBudget,
        `parse + sift + apply median ${stats.runMedianMs} ms > ${medianBudget} ms`,
      );
      assert.ok(stats.runP95Ms <= 15, `parse + sift + apply p95 ${stats.runP95Ms} ms > 15 ms`);
      assert.ok(
        stats.firstApplyMaxMs <= 100,
        `first apply ${stats.firstApplyMaxMs} ms after DOMContentLoaded > 100 ms`,
      );
      assert.deepEqual(stats.shortlisterLongTasks, [], 'long tasks attributable to Shortlister');
    },
  },
  {
    id: 11,
    name: 'Settings menu in the bar',
    async run({ browser, session: { page }, details }) {
      await openSearch(page, urlOf(FIXTURES.rich, 'rich'));
      if (browser === 'firefox') {
        // Firefox over BiDi delivers Enter to a focused button without activating it.
        await clickGear(page);
      } else {
        await (await page.waitForSelector('[shortlister-status-bar] >>> .gear'))!.focus();
        await page.keyboard.press('Enter');
      }
      await waitFor(page, 'the menu to take the popup height', () => {
        const frame = document.querySelector('[shortlister-status-bar]')?.shadowRoot?.querySelector('iframe');
        return (frame?.getBoundingClientRect().height ?? 0) > 100;
      });
      const opened = (await readMenu(page))!;
      assert.deepEqual([opened.expanded, opened.open, opened.focus], ['true', true, 'iframe'], 'the open menu has focus');

      let via: 'menu' | 'bridge';
      if (browser === 'firefox') {
        // Firefox's BiDi doesn't expose the extension frame, so the bridge turns Shortlister off instead.
        via = 'bridge';
        await setSettings(page, { enabled: false });
      } else {
        via = 'menu';
        const frame = await menuFrame(page);
        await waitFor(frame, 'the menu to show its switches', () => !!document.querySelector('input[role="switch"]'));
        await waitFor(frame, 'the menu to fit without scrolling', () => document.documentElement.scrollHeight <= innerHeight);
        await page.keyboard.press('Tab');
        assert.equal(
          await frame.evaluate(() => document.activeElement?.getAttribute('aria-label')),
          'Filter Amazon searches',
          'Tab moves into the menu',
        );
        await clickSwitch(frame, 'Hide sponsored results');
        await waitFor(page, 'sponsored cards to be shown', sponsoredShown);
        await clickSwitch(frame, 'Filter Amazon searches');
      }
      await waitForOffBar(page);
      assert.deepEqual(
        await pageMatchesOriginal(page),
        { slot: true, inlineOrders: 0, shortlisterAttributes: [] },
        'turning off restores the page',
      );
      assert.equal((await readMenu(page))!.open, true, 'the menu stays open in the off bar');

      await page.keyboard.press('Escape');
      await waitFor(page, 'Escape to close the menu', menuClosed);
      assert.equal((await readMenu(page))!.focus, 'gear', 'focus returns to the gear');

      await clickGear(page);
      await waitFor(page, 'the menu to reopen', menuOpen);
      if (browser !== 'firefox') {
        const frame = await menuFrame(page);
        // Chrome drops a click that lands in the frame's first two frames after it shows again.
        await nextFrames(frame);
        await clickSwitch(frame, 'Filter Amazon searches');
        await waitFor(page, 'Shortlister to filter again', sponsoredShown);
      }
      await page.mouse.click(4, 400);
      await waitFor(page, 'a click outside to close the menu', menuClosed);
      Object.assign(details, { via, opened });
    },
  },
  {
    id: 12,
    name: 'Page scripts',
    async run({ session: { page, extensionId }, details }) {
      await page.evaluateOnNewDocument(() => {
        const messages: { origin: string; data: string }[] = [];
        Object.assign(window, { shortlisterE2eMessages: messages });
        addEventListener('message', (event) => messages.push({ origin: event.origin, data: JSON.stringify(event.data) }));
      });
      await openSearch(page, urlOf(FIXTURES.rich, 'rich'));
      await assertSifted(page, FIXTURES.rich);

      const popupHeight = () => {
        const frame = document.querySelector('[shortlister-status-bar]')?.shadowRoot?.querySelector('iframe');
        return (frame?.getBoundingClientRect().height ?? 0) > 100;
      };
      // Firefox can hand a page the frame element, and e2e builds open the bar's root, so read it as a page can.
      const frameView = () => {
        const frame = document.querySelector('[shortlister-status-bar]')?.shadowRoot?.querySelector('iframe');
        let href: string | null = null;
        try {
          href = frame?.contentWindow?.location.href ?? null;
        } catch {}
        return { found: frame !== null && frame !== undefined, src: frame?.getAttribute('src') ?? null, href };
      };
      await clickGear(page);
      await waitFor(page, 'the menu to take the popup height', popupHeight);
      const messages = await page.evaluate(
        () => (window as unknown as { shortlisterE2eMessages: { origin: string; data: string }[] }).shortlisterE2eMessages,
      );
      assert.deepEqual(messages, [], 'the page receives no message from Shortlister');
      assert.deepEqual(
        await page.evaluate(frameView),
        { found: true, src: null, href: null },
        'a page holding the frame reads its URL',
      );
      await page.keyboard.press('Escape');
      await waitFor(page, 'Escape to close the menu', menuClosed);

      await page.evaluate(() => document.querySelector('[shortlister-status-bar]')!.remove());
      await waitFor(page, 'the bar to be mounted again', () => document.querySelector('[shortlister-status-bar]') !== null);
      await clickGear(page);
      await waitFor(page, 'the menu to open again', menuOpen);
      await waitFor(page, 'the mounted-again menu to take the popup height', popupHeight);
      assert.deepEqual(
        await page.evaluate(frameView),
        { found: true, src: null, href: null },
        'the mounted-again menu loads the popup',
      );
      await page.keyboard.press('Escape');
      await waitFor(page, 'Escape to close the mounted-again menu', menuClosed);

      await page.evaluate(() => {
        const bar = document.querySelector('[shortlister-status-bar]')!;
        bar.parentElement!.insertBefore(bar, bar.nextSibling);
      });
      await clickGear(page);
      await waitFor(page, 'the moved menu to open', menuOpen);
      await waitFor(page, 'the moved menu to take the popup height', popupHeight);
      assert.deepEqual(await page.evaluate(frameView), { found: true, src: null, href: null }, 'the moved menu loads the popup');
      await page.keyboard.press('Escape');
      await waitFor(page, 'Escape in the popup to close the moved menu', menuClosed);

      // WXT names this event after the extension, and its ID is public.
      const forged = await page.evaluate((id) => {
        document.dispatchEvent(
          new CustomEvent(`${id}:content:wxt:content-script-started`, {
            detail: { contentScriptName: 'content', messageId: 'forged' },
          }),
        );
        return {
          bar: document.querySelector('[shortlister-status-bar]') !== null,
          marked: document.querySelectorAll('[data-shortlister-state]').length,
        };
      }, extensionId);
      assert.equal(forged.bar, true, "a page's forged start event removed the bar");
      await assertSifted(page, FIXTURES.rich);
      Object.assign(details, { forged });
    },
  },
  {
    id: 13,
    name: 'Rating bars',
    async run({ browser, server, session, details }) {
      const { page } = session;
      const fixture = FIXTURES.breakdown;
      const passing = passingAsins(fixture);
      await presetSettings(page, { ratingBars: true });
      server.reset();
      await openSearch(page, urlOf(fixture, 'breakdown'));
      const productBars = await page.waitForSelector('[data-asin="BD-P01"] [data-shortlister-rating-bars]');

      const drawn = await productBars!.evaluate((bars) => {
        const box = bars.getBoundingClientRect();
        const count = bars.previousElementSibling!.getBoundingClientRect();
        return {
          asin: bars.closest('[data-asin]')!.getAttribute('data-asin')!,
          label: bars.getAttribute('aria-label'),
          size: [box.width, box.height],
          fills: [...bars.querySelectorAll(':scope > span > span')].map(
            (fill) => Math.round(fill.getBoundingClientRect().width * 10) / 10,
          ),
          afterCount: box.left >= count.right && box.top < count.bottom && box.bottom > count.top,
        };
      });
      // BD-P01's popup says 82, 10, 3, 2 and 3%, of a 36 px track.
      assert.deepEqual(drawn.size, [36, 14], 'size of the bars');
      assert.deepEqual(drawn.fills, [29.5, 3.6, 1.1, 1, 1.1], 'bar widths');
      assert.equal(drawn.label, '5★ 82%, 4★ 10%, 3★ 3%, 2★ 2%, 1★ 3%');
      assert.equal(drawn.afterCount, true, 'the bars sit on the line of the ratings count, after it');
      for (const asin of popoverAsins(server)) assert.ok(passing.has(asin), `${asin} passes the thresholds`);
      assertSameOrigin(server, page);
      assert.ok((await readCards(page)).every((card) => card.state !== 'pending'), 'the bars alone leave no card pending');

      const via = await changeSettingInPopup(session, browser, 'Show rating bars', { ratingBars: false }, page);
      await waitFor(page, 'the bars to go', () => document.querySelector('[data-shortlister-rating-bars]') === null);
      Object.assign(details, { via, drawn });
    },
  },
  {
    id: 14,
    name: "Amazon's sort",
    async run({ session: { page }, details }) {
      // Thin shows its "Best available" results out of page order, and list shows its unrated one last.
      const shown = (fixture: Fixture) => fixture.cards.filter((c) => c.expect !== 'hidden').map((c) => c.asin);
      await presetSettings(page, { sortBy: 'score' });
      for (const [name, fixture] of [
        ['thin', FIXTURES.thin],
        ['list', FIXTURES.list],
      ] as const) {
        await openSearch(page, urlOf(fixture, name, '&s=relevanceblender'));
        const featured = visualOrder(await readCards(page));
        assert.notDeepEqual(featured, shown(fixture), `${name}: Featured results are reordered`);
        if (name === 'thin') assert.deepEqual(featured, ['THIN-1', 'THIN-3', 'THIN-2'], 'Best available follows by score');
        else assert.equal(featured.at(-1), 'LIST-U1', 'the unrated result goes last');

        await page.evaluate(() => {
          const slot = document.querySelector('.s-main-slot')!;
          const url = new URL(location.href);
          url.searchParams.set('s', 'price-asc-rank');
          history.replaceState(null, '', url);
          slot.innerHTML = slot.innerHTML;
        });
        await waitFor(page, 'copied Featured order to clear', () =>
          [...document.querySelectorAll('.s-main-slot > *')].every((child) => getComputedStyle(child).order === '0'),
        );
        assert.deepEqual(visualOrder(await readCards(page)), shown(fixture), `${name}: copied cards keep the price order`);

        // An inline !important order would beat the Featured stylesheet and push the top result to the end.
        await page.evaluate((asin) => {
          const card = document.querySelector<HTMLElement>(`[data-asin="${asin}"]`)!;
          card.style.setProperty('order', '7', 'important');
          const url = new URL(location.href);
          url.searchParams.delete('s');
          history.replaceState(null, '', url);
          const slot = document.querySelector('.s-main-slot')!;
          slot.replaceWith(slot.cloneNode(true));
        }, featured[0]!);
        await waitFor(page, 'Featured order to return', () =>
          document.querySelector('.s-main-slot > [style*="--shortlister-order:"]') !== null,
        );
        assert.deepEqual(visualOrder(await readCards(page)), featured, `${name}: Featured beats inline !important`);
        await clickBarButton(page, 'pause');
        await waitFor(page, 'Pause to clear the cards', () => document.querySelector('[data-shortlister-state]') === null);
        const restored = await page.evaluate((asin) => {
          const { style } = document.querySelector<HTMLElement>(`[data-asin="${asin}"]`)!;
          return [style.order, style.getPropertyPriority('order')];
        }, featured[0]!);
        assert.deepEqual(restored, ['7', 'important'], `${name}: Pause restores inline priority`);
        await clickBarButton(page, 'pause');
        await waitFor(page, 'Featured to resume', () => document.querySelector('[data-shortlister-state]') !== null);

        for (const sort of ['price-asc-rank', 'a-sort-amazon-adds-later']) {
          await openSearch(page, urlOf(fixture, name, `&s=${sort}`));
          assert.deepEqual(visualOrder(await readCards(page)), shown(fixture), `${name}: ${sort} keeps the page order`);
          await reveal(page);
          assert.deepEqual(
            visualOrder(await readCards(page)),
            fixture.cards.map((c) => c.asin),
            `${name}: ${sort} keeps revealed results in place`,
          );
        }

        await openSearch(page, urlOf(fixture, name));
        assert.deepEqual(visualOrder(await readCards(page)), featured, `${name}: back on Featured`);
        details[name] = featured;
      }
    },
  },
  {
    id: 15,
    name: 'Page order menu',
    async run({ browser, server, session: { page }, details }) {
      const fixture = FIXTURES.order;
      const asins = (...names: string[]) => names.map((name) => `ORDER-${name}`);
      const BY_SCORE = asins('KITA', 'GROVE', 'NO-PRICE', 'ROAST', 'U');
      const BY_PRICE = asins('GROVE', 'ROAST', 'KITA', 'NO-PRICE', 'U');
      const BY_RATINGS = asins('NO-PRICE', 'ROAST', 'KITA', 'GROVE', 'U');
      const read = () =>
        page.evaluate(() => {
          const root = document.querySelector('[shortlister-status-bar]')!.shadowRoot!;
          const menu = root.querySelector('select')!;
          return {
            menu: menu.checkVisibility() ? menu.value : null,
            message: [...root.querySelectorAll<HTMLElement>('.actions > span')].find((el) => el.checkVisibility())?.textContent ?? null,
            focus: root.activeElement?.localName ?? null,
          };
        });
      const order = async () => visualOrder(await readCards(page));

      await presetSettings(page, { sortBy: 'score', shortlist: { enabled: false, size: 10 }, minResults: 0 });
      server.reset();
      await openSearch(page, urlOf(fixture, 'order'));
      assert.deepEqual(await read(), { menu: 'score', message: null, focus: null });
      assert.deepEqual(await order(), BY_SCORE);
      const before = await readBar(page);

      const menu = (await page.waitForSelector('[shortlister-status-bar] >>> select'))!;
      await menu.focus();
      if (browser === 'firefox') await pickSort(page, 'price');
      else await page.keyboard.press('L');
      assert.deepEqual(await read(), { menu: 'price', message: null, focus: 'select' }, 'the menu keeps focus');
      assert.deepEqual(await order(), BY_PRICE, 'cheapest first');
      assert.deepEqual(await readBar(page), before, 'the cutoffs and counts stay');
      await pickSort(page, 'ratings');
      assert.deepEqual(await order(), BY_RATINGS, 'most ratings first');
      await pickSort(page, 'amazon');
      assert.deepEqual(await order(), expectedOrder(fixture), "Amazon's order");

      const sortOnAmazon = (sort: string | null) =>
        page.evaluate((sort) => {
          const url = new URL(location.href);
          if (sort) url.searchParams.set('s', sort);
          else url.searchParams.delete('s');
          history.replaceState(null, '', url);
          const slot = document.querySelector('.s-main-slot')!;
          slot.innerHTML = slot.innerHTML;
        }, sort);
      await menu.focus();
      await sortOnAmazon('price-desc-rank');
      await waitFor(page, "the message to replace the menu", () => {
        const root = document.querySelector('[shortlister-status-bar]')!.shadowRoot!;
        return !root.querySelector('select')!.checkVisibility();
      });
      assert.deepEqual(
        await read(),
        { menu: null, message: "✓ Using Amazon's order", focus: 'button' },
        'focus moves from the menu to Pause',
      );
      await sortOnAmazon(null);
      await waitFor(page, 'the menu to return', () => {
        const root = document.querySelector('[shortlister-status-bar]')!.shadowRoot!;
        return root.querySelector('select')!.checkVisibility();
      });
      assert.equal((await read()).menu, 'score', 'Featured returns with the saved default');
      assert.deepEqual(await order(), BY_SCORE);

      await pickSort(page, 'price');
      await openSearch(page, urlOf(fixture, 'order', '&page=2'));
      assert.equal((await read()).menu, 'score', 'page 2 opens with the saved default');
      assert.deepEqual(await order(), BY_SCORE);

      const overflow = () =>
        page.evaluate(() => {
          const root = document.querySelector('[shortlister-status-bar]')!.shadowRoot!;
          const bar = root.querySelector('.bar')!.getBoundingClientRect();
          return [...root.querySelectorAll('.text > *, .actions > *')]
            .filter((element) => element.checkVisibility())
            .map((element) => element.getBoundingClientRect())
            .filter((box) => box.left < bar.left || box.right > bar.right || box.bottom > bar.bottom).length;
        });
      await clickBarButton(page, 'reveal');
      for (const width of [320, 390, 768]) {
        await page.setViewport({ width, height: 800 });
        assert.equal(await overflow(), 0, `the bar fits at ${width}px`);
      }
      await page.setViewport({ width: 320, height: 800 });
      await clickGear(page);
      await waitFor(page, 'the menu to open', menuOpen);
      if (browser !== 'firefox') {
        const frame = await menuFrame(page);
        const dropdown = (await frame.waitForSelector('#sortBy'))!;
        assert.ok(
          await frame.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
          'the settings menu fits at 320px',
        );
        await dropdown.focus();
        await page.keyboard.press('M');
        await waitFor(page, 'the page to follow the new default', () => {
          const root = document.querySelector('[shortlister-status-bar]')!.shadowRoot!;
          return root.querySelector('select')!.value === 'ratings';
        });
      }
      assert.equal(server.popovers.length, 0, 'sorting sends no requests of its own');

      // A pick can bring unchecked results near the screen. They're checked like any others there, within the same limit.
      const checked = FIXTURES.breakdown;
      await presetSettings(page, { fiveStar: { enabled: true, minPct: 70 } });
      // Short enough to leave some checks for the pick, and tall enough that the picks would pass the limit without one.
      await page.setViewport({ width: 1280, height: 600 });
      server.reset();
      await openSearch(page, urlOf(checked, 'breakdown'));
      await settleBreakdowns(page);
      const onLoad = server.popovers.length;
      await pickSort(page, 'ratings');
      await settleBreakdowns(page);
      const afterPick = server.popovers.length;
      assert.ok(onLoad < afterPick, `results a pick brings near the screen are checked (${onLoad}, then ${afterPick})`);
      for (const sort of ['score', 'amazon', 'ratings'] as const) {
        await pickSort(page, sort);
        await settleBreakdowns(page);
      }
      const requested = popoverAsins(server);
      assert.equal(requested.length, 20, 'picks use up the limit of 20 and stop there');
      assert.equal(new Set(requested).size, requested.length, 'no result is checked twice');
      Object.assign(details, { bar: before, requests: { onLoad, afterPick, afterMorePicks: requested.length } });
    },
  },
];

/** #1's median run budget for parse + sift + apply. A scaled median over it fails. */
export const MEDIAN_BUDGET_MS = 5;

/**
 * The scaled budget can't see a regression that stays under it, such as 4 ms more per run (#26). With `--baseline`, the
 * median also fails above this multiple of the base commit's median, measured in the same job.
 */
export const BASELINE_RATIO_LIMIT = 1.5;

/**
 * #1's 5 ms median run budget holds on a developer machine (about 3 ms), but shared CI runners measure about 1.7× slower
 * and land near 5 ms. ci.yml sets this to 2 for the median only; the p95, first-apply and long-task limits never scale.
 */
const MEDIAN_BUDGET_SCALE = Number(process.env.SHORTLISTER_PERF_BUDGET_SCALE ?? '1');

const round = (ms: number) => Math.round(ms * 100) / 100;

interface Load {
  run: number;
  firstApply: number;
  longTasks: number[];
}

function observeLongTasks() {
  const longTasks: { start: number; duration: number }[] = [];
  Object.assign(window, { shortlisterE2eLongTasks: longTasks });
  new PerformanceObserver((list) => {
    for (const entry of list.getEntries()) longTasks.push({ start: entry.startTime, duration: entry.duration });
  }).observe({ type: 'longtask', buffered: true });
}

async function measureLoad(page: Page, query: string): Promise<Load> {
  await openSearch(page, searchUrl('www.amazon.com', query));
  await waitFor(
    page,
    'the first-apply measure',
    () => performance.getEntriesByName('shortlister:first-apply').length > 0,
  );
  return page.evaluate(async () => {
    // Long-task entries arrive in a later task, so let the queue drain before reading them.
    await new Promise<void>((resolve) => requestIdleCallback(() => resolve(), { timeout: 1000 }));
    const runs = performance.getEntriesByName('shortlister:run');
    const longTasks = (window as unknown as { shortlisterE2eLongTasks: { start: number; duration: number }[] })
      .shortlisterE2eLongTasks;
    const overlapsShortlister = (task: { start: number; duration: number }) =>
      runs.some((run) => task.start < run.startTime + run.duration && run.startTime < task.start + task.duration);
    return {
      run: runs[0]!.duration,
      firstApply: performance.getEntriesByName('shortlister:first-apply')[0]!.duration,
      longTasks: [
        ...longTasks.filter(overlapsShortlister).map((task) => task.duration),
        ...runs.map((run) => run.duration).filter((d) => d > 50),
      ],
    };
  });
}
