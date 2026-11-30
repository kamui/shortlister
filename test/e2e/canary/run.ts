import { appendFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import type { HTTPResponse, Page } from 'puppeteer-core';
import {
  browserVersion,
  clickBarButton,
  close,
  launch,
  resolveExecutable,
  searchUrl,
  type BrowserName,
  type Session,
} from '../harness';
import { SIMULATIONS, startFixtureServer, type FixtureServer, type Simulation } from '../server';
import type { ProbeApi } from './probe';
import {
  LOAD_SPACING_MS,
  MIN_CARDS,
  MIN_POPOVER_PCT,
  MIN_RATED_PCT,
  MIN_RESULTS,
  POPOVER_SAMPLES,
  POPOVER_SPACING_MS,
  RETRY_DELAY_MS,
  STORES,
  type Search,
  type Store,
} from './searches';
import {
  decide,
  expectedSearches,
  summary,
  type Attempt,
  type Check,
  type CheckName,
  type PageResult,
  type Report,
  type Target,
} from './verdict';

const ROOT = join(import.meta.dir, '..', '..', '..');
const CANARY_BROWSERS = ['chrome', 'firefox'] as const satisfies BrowserName[];
const NAVIGATION_TIMEOUT_MS = 45_000;
const WAIT_MS = 10_000;
const SETTLE_MS = 20_000;
/** Bounds a wedged browser; a full load with its popover checks takes well under a minute. */
const ATTEMPT_TIMEOUT_MS = 180_000;
const LAUNCH_TRIES = 2;

const { values } = parseArgs({
  options: {
    browser: { type: 'string', default: 'chrome' },
    target: { type: 'string', default: 'live' },
    simulate: { type: 'string', default: 'none' },
    stores: { type: 'string', default: STORES.join(',') },
    headed: { type: 'boolean', default: false },
    screenshots: { type: 'string' },
    out: { type: 'string', default: join(ROOT, '.canary') },
  },
});

const usage = `Usage: bun run canary [--browser chrome,firefox] [--target live|fixtures] [--simulate ${SIMULATIONS.join('|')}] [--stores ${STORES.join(',')}] [--headed] [--screenshots <dir>] [--out <dir>]`;
const browsers = values.browser.split(',') as BrowserName[];
const target = values.target as Target;
const simulate = values.simulate as Simulation;
const stores = values.stores.split(',').map((store) => store.trim()) as Store[];
const problems = [
  ...browsers.filter((b) => !(CANARY_BROWSERS as readonly string[]).includes(b)).map((b) => `unknown browser ${b}`),
  ...(target === 'live' || target === 'fixtures' ? [] : [`unknown target ${target}`]),
  ...(SIMULATIONS.includes(simulate) ? [] : [`unknown simulation ${simulate}`]),
  ...stores.filter((s) => !(STORES as readonly string[]).includes(s)).map((s) => `unknown store ${s}`),
  // Simulations live in the fixture server, so live Amazon is never asked for a bad page.
  ...(simulate !== 'none' && target !== 'fixtures' ? ['--simulate needs --target fixtures'] : []),
];
if (problems.length > 0) {
  console.error(`${problems.join('\n')}\n${usage}`);
  process.exit(2);
}

const out = values.out;
const shots = values.screenshots ?? join(out, 'screenshots');
mkdirSync(shots, { recursive: true });
mkdirSync(join(out, 'cards'), { recursive: true });

const bundle = await Bun.build({ entrypoints: [join(import.meta.dir, 'probe.ts')], format: 'iife', target: 'browser' });
if (!bundle.success) throw new AggregateError(bundle.logs, 'could not bundle the page probe');
const probeSource = await bundle.outputs[0]!.text();

const server: FixtureServer | null = target === 'fixtures' ? startFixtureServer({ simulate }) : null;
const reports: Report[] = [];
let lastLoadAt = -Infinity;

for (const name of browsers) {
  const extensionDir = join(ROOT, '.output', name === 'firefox' ? 'firefox-mv3' : 'chrome-mv3');
  if (!existsSync(join(extensionDir, 'manifest.json'))) {
    console.error(`No build in ${extensionDir}. Run \`bun run build${name === 'firefox' ? ':firefox' : ''}\` first.`);
    process.exit(1);
  }
  const executable = resolveExecutable(name);
  const version = browserVersion(executable);
  console.log(`${name}: ${version} (${executable})`);
  const pages: PageResult[] = [];
  const report: Report = { browser: name, version, target, simulate, pages };
  reports.push(report);
  for (const search of expectedSearches(stores, name)) {
    pages.push(await checkPage(name, executable, extensionDir, search));
    writeFileSync(join(out, `report-${name}.json`), `${JSON.stringify(report, null, 2)}\n`);
    const page = pages.at(-1)!;
    console.log(`${page.outcome === 'pass' ? '✓' : '✗'} ${name} ${search.store} "${search.query}": ${page.outcome}`);
  }
  writeFileSync(join(out, `report-${name}.json`), `${JSON.stringify(report, null, 2)}\n`);
}
server?.stop();

const allPages = reports.flatMap((report) => report.pages);
const verdict = decide(allPages);
console.log(`\n${summary(reports, verdict)}`);
if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `debug=${allPages.some((page) => page.outcome !== 'pass')}\n`);
}
// In Actions the report job owns the verdict across both browser jobs; a browser job fails only when the harness does.
process.exit(verdict === 'fail' && process.env.GITHUB_ACTIONS !== 'true' ? 1 : 0);

async function checkPage(name: BrowserName, executable: string, extensionDir: string, search: Search) {
  const url = searchUrl(search.host, search.query, `${search.params}&language=${search.lang.replace('-', '_')}`);
  const base = { browser: name, search: search.id, store: search.store, query: search.query, url };
  const load = (n: number, notBefore: number) => attempt(name, executable, extensionDir, search, url, n, notBefore);

  const first = await load(1, 0);
  const firstFailed = failures(first);
  if (first.kind !== 'blocked' && firstFailed.length === 0) {
    return { ...base, outcome: 'pass', failed: [], attempts: [first] } satisfies PageResult;
  }
  // Nothing has loaded since, so the last load is this page's first.
  const second = await load(2, lastLoadAt + RETRY_DELAY_MS);
  const attempts = [first, second];
  const secondFailed = failures(second);
  const listed = (names: CheckName[]) => names.join(', ');
  if (second.kind === 'blocked') {
    const note = first.kind === 'blocked' ? undefined : `load 1 failed ${listed(firstFailed)}; the reload was blocked`;
    return { ...base, outcome: 'blocked', failed: [], attempts, note } satisfies PageResult;
  }
  if (first.kind === 'blocked') {
    // A page fails only when the same check fails on two loads, and the retry budget allows no third.
    return secondFailed.length === 0
      ? ({ ...base, outcome: 'pass', failed: [], attempts } satisfies PageResult)
      : ({
          ...base,
          outcome: 'blocked',
          failed: [],
          attempts,
          note: `load 1 was blocked and load 2 failed ${listed(secondFailed)}; one load can't fail a page`,
        } satisfies PageResult);
  }
  const repeated = secondFailed.filter((check) => firstFailed.includes(check));
  if (repeated.length > 0) return { ...base, outcome: 'fail', failed: repeated, attempts } satisfies PageResult;
  const note = `load 1 failed ${listed(firstFailed)}${secondFailed.length > 0 ? `, load 2 failed ${listed(secondFailed)}` : ''}; no check failed twice`;
  return { ...base, outcome: 'pass', failed: [], attempts, note } satisfies PageResult;
}

function failures(attempt: Attempt): CheckName[] {
  return attempt.checks.filter((check) => !check.ok).map((check) => check.name);
}

/** Waits until the last page load is at least LOAD_SPACING_MS old, then claims the next slot. */
async function spaced(): Promise<void> {
  await sleepUntil(lastLoadAt + LOAD_SPACING_MS);
  lastLoadAt = Date.now();
}

async function sleepUntil(time: number) {
  const wait = time - Date.now();
  if (wait > 0) await Bun.sleep(wait);
}

type Api = { sifterCanary: ProbeApi };

async function attempt(
  name: BrowserName,
  executable: string,
  extensionDir: string,
  search: Search,
  url: string,
  n: number,
  notBefore: number,
): Promise<Attempt> {
  const stem = `${name}-${search.id}-${n}`;
  await sleepUntil(notBefore);
  let session: Session | undefined;
  let page: Page | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  // Chrome sometimes fails to start or hands over a half-ready first tab; no request has reached Amazon yet, so relaunch.
  const open = async (): Promise<Page> => {
    for (let tries = 1; ; tries++) {
      try {
        session = await launch(name, executable, extensionDir, server, { headless: !values.headed, lang: search.lang });
        return await session.browser.newPage();
      } catch (error) {
        if (session) await close(session);
        session = undefined;
        if (tries === LAUNCH_TRIES) throw error;
      }
    }
  };
  const visit = async (): Promise<Attempt> => {
    page = await open();
    // Before the first document, so a challenge page that reloads itself still gets the probe.
    await page.evaluateOnNewDocument(probeSource);
    await spaced();
    const response = await page.goto(url, { waitUntil: 'domcontentloaded', timeout: NAVIGATION_TIMEOUT_MS });
    const { status, kind } = await settle(page, response?.status() ?? null);
    if (kind !== 'results') {
      await screenshot(page, stem);
      const title = await page.title().catch(() => '');
      const at = new URL(page.url()).pathname;
      const checks: Check[] =
        kind === 'blocked' ? [] : [{ name: 'page', ok: false, detail: `no .s-main-slot at ${at} (HTTP ${status}, "${title}")` }];
      return { status, kind, checks, metrics: null, warnings: [] };
    }
    return await checkResults(page, search, status, stem);
  };
  try {
    return await Promise.race([
      visit(),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`load timed out after ${ATTEMPT_TIMEOUT_MS / 1000} s`)), ATTEMPT_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    const detail = error instanceof Error ? error.message.split('\n')[0]! : String(error);
    if (page) await screenshot(page, stem);
    return { status: null, kind: 'error', checks: [{ name: 'page', ok: false, detail }], metrics: null, warnings: [] };
  } finally {
    clearTimeout(timer);
    if (session) await close(session);
  }
}

/**
 * Amazon may answer with a challenge page that runs a script and reloads itself into results or a 503 block page,
 * so the page is classified by its last document, once it shows results or a block.
 */
async function settle(page: Page, first: number | null): Promise<Pick<Attempt, 'status' | 'kind'>> {
  let status = first;
  const onResponse = (response: HTTPResponse) => {
    if (response.request().isNavigationRequest() && response.frame() === page.mainFrame()) status = response.status();
  };
  page.on('response', onResponse);
  try {
    const deadline = Date.now() + SETTLE_MS;
    for (;;) {
      const kind =
        status === 503
          ? 'blocked'
          : await page.evaluate(() => (globalThis as unknown as Api).sifterCanary.classify()).catch(() => null);
      if (kind === 'results' || kind === 'blocked' || Date.now() > deadline) return { status, kind: kind ?? 'other' };
      await Bun.sleep(500);
    }
  } finally {
    page.off('response', onResponse);
  }
}

async function checkResults(page: Page, search: Search, status: number | null, stem: string): Promise<Attempt> {
  const checks: Check[] = [{ name: 'page', ok: true, detail: `HTTP ${status}` }];
  const warnings: string[] = [];
  const bar = await page.waitForSelector('sifter-status-bar', { timeout: WAIT_MS }).then(
    () => true,
    () => false,
  );
  const marked = await page
    .waitForFunction(
      () => {
        const cards = document.querySelectorAll('.s-main-slot > [data-component-type="s-search-result"]');
        return cards.length > 0 && [...cards].every((card) => card.hasAttribute('data-sifter-state'));
      },
      { timeout: bar ? WAIT_MS : 1, polling: 100 },
    )
    .then(
      () => true,
      () => false,
    );
  const parsed = await page.evaluate(() => (globalThis as unknown as Api).sifterCanary.parse());
  const sifted = await page.evaluate(() => (globalThis as unknown as Api).sifterCanary.sifted());
  await screenshot(page, stem);
  if (parsed.unparsed.length > 0) {
    writeFileSync(join(out, 'cards', `${stem}.html`), `${parsed.unparsed.join('\n\n<!-- next card -->\n\n')}\n`);
  }

  const share = (count: number) => (parsed.cards === 0 ? 0 : (count / parsed.cards) * 100);
  const metrics = {
    cards: parsed.cards,
    ratedPct: share(parsed.rated),
    popoverPct: share(parsed.withPopover),
    sponsoredCards: parsed.sponsoredCards,
    sponsoredWidgets: parsed.sponsoredWidgets,
    layout: parsed.layout,
  };
  const pctText = (value: number, min: number) => `${value.toFixed(1)}% (min ${min}%)`;
  checks.push(
    { name: 'cards', ok: parsed.cards >= MIN_CARDS, detail: `${parsed.cards} (min ${MIN_CARDS})` },
    { name: 'rated', ok: metrics.ratedPct >= MIN_RATED_PCT, detail: pctText(metrics.ratedPct, MIN_RATED_PCT) },
    {
      name: 'popoverUrl',
      ok: metrics.popoverPct >= MIN_POPOVER_PCT,
      detail: pctText(metrics.popoverPct, MIN_POPOVER_PCT),
    },
  );
  if (parsed.layout !== search.layout) warnings.push(`layout is ${parsed.layout}, expected ${search.layout}`);

  const breakdowns = [];
  for (const [index, sample] of parsed.samples.entries()) {
    if (index > 0) await Bun.sleep(POPOVER_SPACING_MS);
    breakdowns.push(await page.evaluate((u) => (globalThis as unknown as Api).sifterCanary.breakdown(u), sample));
  }
  if (breakdowns.some((b) => b.blocked)) {
    const codes = breakdowns.map((b) => b.status).join(', ');
    return { status, kind: 'blocked', checks, metrics, warnings: [...warnings, `popover requests were blocked (${codes})`] };
  }
  const valid = breakdowns.filter(
    (b) => b.breakdown !== null && b.breakdown.fiveStarPct + b.breakdown.oneStarPct <= 100,
  );
  checks.push({
    name: 'popover',
    ok: valid.length === POPOVER_SAMPLES,
    detail: `${valid.length}/${POPOVER_SAMPLES} valid${breakdowns.length < POPOVER_SAMPLES ? ` (${breakdowns.length} sampled)` : ''}`,
  });

  checks.push(
    { name: 'bar', ok: bar, detail: bar ? '' : 'no status bar' },
    {
      name: 'states',
      ok: marked && sifted.unmarked === 0,
      detail: sifted.unmarked === 0 ? `${sifted.cards} marked` : `${sifted.unmarked} of ${sifted.cards} unmarked`,
    },
  );
  const enough = parsed.ratedOrganic >= MIN_RESULTS;
  checks.push({
    name: 'shown',
    ok: !enough || sifted.shown >= MIN_RESULTS,
    detail: `${sifted.shown} shown${enough ? ` (min ${MIN_RESULTS})` : `; only ${parsed.ratedOrganic} rated`}`,
  });

  if (parsed.rated === 0) checks.push({ name: 'pause', ok: true, detail: 'not applicable: no card is readable' });
  else checks.push(bar ? await checkPause(page) : { name: 'pause', ok: false, detail: 'no status bar to pause' });
  return { status, kind: 'results', checks, metrics, warnings };
}

async function checkPause(page: Page): Promise<Check> {
  try {
    await clickBarButton(page, 'pause');
    await page.waitForFunction(() => document.querySelector('[data-sifter-state]') === null, {
      timeout: WAIT_MS,
      polling: 50,
    });
    const restored = await page.evaluate(() => (globalThis as unknown as Api).sifterCanary.restored());
    const problems = [
      restored.sifterAttributes > 0 ? `${restored.sifterAttributes} elements keep data-sifter-*` : '',
      restored.inlineOrders > 0 ? `${restored.inlineOrders} inline orders` : '',
      restored.outOfOrder > 0 ? `${restored.outOfOrder} cards out of page order` : '',
    ].filter(Boolean);
    return { name: 'pause', ok: problems.length === 0, detail: problems.join(', ') || 'page order restored' };
  } catch (error) {
    return { name: 'pause', ok: false, detail: error instanceof Error ? error.message : String(error) };
  }
}

async function screenshot(page: Page, stem: string) {
  await Promise.race([
    page.screenshot({ path: join(shots, `${stem}.png`) as `${string}.png` }).catch(() => {}),
    Bun.sleep(10_000),
  ]);
}
