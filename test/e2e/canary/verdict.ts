import type { BrowserName } from '../harness';
import type { Simulation } from '../server';
import type { BreakdownProbe } from './probe';
import { POPOVER_SAMPLES, REQUIRED_SEARCHES, SEARCHES, type Store } from './searches';

export type Target = 'live' | 'fixtures';

/** Amazon error and rate-limit responses say nothing about its markup; a renamed results container still answers 200. */
export const isBlockStatus = (status: number | null): boolean => status !== null && (status === 429 || status >= 500);
export type Outcome = 'pass' | 'fail' | 'blocked' | 'error';
export type Verdict = 'pass' | 'fail' | 'inconclusive';
/** The report job's verdict: `cancelled` when the browser jobs were cancelled and checked nothing. */
export type RunVerdict = Verdict | 'cancelled';

export const CHECKS = ['page', 'cards', 'rated', 'popoverUrl', 'priced', 'popover', 'ratingBars', 'bar', 'states', 'shown', 'pause'] as const;
export type CheckName = (typeof CHECKS)[number];

export interface Check {
  name: CheckName;
  ok: boolean;
  detail: string;
}

export function popoverChecks(samples: BreakdownProbe[]): Check[] {
  const valid = samples.filter(
    (b) => b.breakdown !== null && b.breakdown.fiveStarPct + b.breakdown.oneStarPct <= 100,
  );
  const complete = valid.filter((b) => b.breakdown?.middlePcts);
  return [
    {
      name: 'popover',
      ok: valid.length === POPOVER_SAMPLES,
      detail: `${valid.length}/${POPOVER_SAMPLES} valid${samples.length < POPOVER_SAMPLES ? ` (${samples.length} sampled)` : ''}`,
    },
    {
      name: 'ratingBars',
      ok: complete.length > 0,
      detail: `${complete.length}/${samples.length} with all five shares`,
    },
  ];
}

export interface Metrics {
  cards: number;
  ratedPct: number;
  popoverPct: number;
  pricedPct: number;
  sponsoredCards: number;
  sponsoredWidgets: number;
  layout: string;
}

export interface Attempt {
  status: number | null;
  kind: 'results' | 'blocked' | 'other' | 'error';
  checks: Check[];
  metrics: Metrics | null;
  warnings: string[];
  /** Set on `error` loads: what broke in the harness. */
  error?: string;
}

export interface PageResult {
  browser: BrowserName;
  search: string;
  store: Store;
  query: string;
  url: string;
  outcome: Outcome;
  /** The checks that failed on both loads. */
  failed: CheckName[];
  attempts: Attempt[];
  note?: string;
}

export interface Report {
  browser: BrowserName;
  version: string;
  target: Target;
  simulate: Simulation;
  pages: PageResult[];
}

export type PageJudgement = Pick<PageResult, 'outcome' | 'failed' | 'note'>;

const unchecked = (attempt: Attempt) => attempt.kind === 'blocked' || attempt.kind === 'error';
const failures = (attempt: Attempt): CheckName[] =>
  attempt.checks.filter((check) => !check.ok).map((check) => check.name);
const passed = (attempt: Attempt) => !unchecked(attempt) && failures(attempt).length === 0;

function describe(attempt: Attempt, n: number): string {
  if (attempt.kind === 'blocked') return `load ${n} was blocked`;
  if (attempt.kind === 'error') return `load ${n} hit a harness error (${attempt.error ?? 'unknown'})`;
  return `load ${n} failed ${failures(attempt).join(', ')}`;
}

/**
 * A page fails only when the same check fails on two loads that reached a page. Blocked and harness-error loads check
 * nothing, and the retry budget allows no third load, so a page with one of them can't fail.
 */
export function judgePage(first: Attempt): PageJudgement | 'retry';
export function judgePage(first: Attempt, second: Attempt): PageJudgement;
export function judgePage(first: Attempt, second?: Attempt): PageJudgement | 'retry' {
  if (passed(first)) return { outcome: 'pass', failed: [] };
  if (!second) return 'retry';
  if (passed(second)) return { outcome: 'pass', failed: [], note: `${describe(first, 1)}; load 2 passed` };
  const either = [first, second];
  if (either.some(unchecked)) {
    const outcome = either.some((attempt) => attempt.kind === 'blocked') ? 'blocked' : 'error';
    if (first.kind === 'blocked' && second.kind === 'blocked') return { outcome, failed: [] };
    const tail = unchecked(first) && !unchecked(second) ? "; one load can't fail a page" : '';
    return { outcome, failed: [], note: `${describe(first, 1)}; ${describe(second, 2)}${tail}` };
  }
  const repeated = failures(second).filter((check) => failures(first).includes(check));
  if (repeated.length > 0) return { outcome: 'fail', failed: repeated };
  return { outcome: 'pass', failed: [], note: `${describe(first, 1)}; ${describe(second, 2)}; no check failed twice` };
}

export function uncheckedSearches(pages: PageResult[]): string[] {
  const checked = new Set(pages.filter((page) => page.outcome === 'pass').map((page) => page.search));
  return REQUIRED_SEARCHES.filter((search) => !checked.has(search));
}

export function verdictOf(pages: PageResult[]): Verdict {
  if (pages.some((page) => page.outcome === 'fail')) return 'fail';
  return uncheckedSearches(pages).length === 0 ? 'pass' : 'inconclusive';
}

/** Run-level warnings; page warnings are in each attempt. */
export function runWarnings(pages: PageResult[]): string[] {
  const measured = pages.flatMap((page) => page.attempts.flatMap((attempt) => attempt.metrics ?? []));
  const sponsored = measured.reduce((sum, m) => sum + m.sponsoredCards + m.sponsoredWidgets, 0);
  const passing = pages.filter((page) => page.outcome === 'pass');
  const layouts = new Set(passing.flatMap((page) => page.attempts.at(-1)?.metrics?.layout ?? []));
  const missing = ['grid', 'list'].filter((layout) => !layouts.has(layout));
  return [
    ...(measured.length > 0 && sponsored === 0
      ? ['No sponsored cards or widgets on any page; ads may not render for automation.']
      : []),
    ...(passing.length > 0 && missing.length > 0
      ? [`No page that passed has a ${missing.join(' or ')} layout; the canary wants at least one grid and one list.`]
      : []),
  ];
}

const ICON: Record<Outcome, string> = { pass: '✅ pass', fail: '❌ fail', blocked: '⛔ blocked', error: '⚠️ error' };
const pct = (value: number) => `${Math.round(value)}%`;

/** The last load decides each cell: it is the one the page's outcome rests on. */
export function summaryTable(pages: PageResult[]): string {
  const header = ['Browser', 'Store', 'Query', 'Outcome', ...CHECKS, 'Sponsored', 'Layout', 'Loads'];
  const rows = pages.map((page) => {
    const last = page.attempts.at(-1);
    const byName = new Map(last?.checks.map((check) => [check.name, check]));
    const cells = CHECKS.map((name) => {
      const check = byName.get(name);
      if (!check) return '–';
      const mark = check.ok ? '✅' : page.failed.includes(name) ? '❌' : '⚠️';
      return `${mark} ${check.detail}`.trim();
    });
    const m = last?.metrics;
    return [
      page.browser,
      page.store,
      `\`${page.query}\``,
      ICON[page.outcome],
      ...cells,
      m ? `${m.sponsoredCards} cards, ${m.sponsoredWidgets} widgets` : '–',
      m ? m.layout : '–',
      page.attempts.map((attempt) => attempt.status ?? attempt.kind).join(' → '),
    ];
  });
  const line = (cells: string[]) => `| ${cells.map((cell) => cell.replaceAll('|', '\\|')).join(' | ')} |`;
  return [line(header), line(header.map(() => '---')), ...rows.map(line)].join('\n');
}

export function summary(reports: Report[], verdict: RunVerdict, runUrl?: string): string {
  const pages = reports.flatMap((report) => report.pages);
  const first = reports[0];
  const notes = pages.flatMap((page) => [
    ...(page.note ? [`${page.browser} ${page.store} \`${page.query}\`: ${page.note}`] : []),
    ...page.attempts.flatMap((attempt, i) =>
      attempt.warnings.map((w) => `${page.browser} ${page.store} \`${page.query}\` load ${i + 1}: ${w}`),
    ),
  ]);
  return [
    `### Canary: ${verdict}`,
    '',
    first ? `Target: ${first.target}${first.simulate === 'none' ? '' : ` (simulate: ${first.simulate})`}` : '',
    ...reports.map((report) => `- ${report.browser}: ${report.version}`),
    runUrl ? `\n[Run](${runUrl})` : '',
    '',
    pages.length > 0 ? summaryTable(pages) : 'No pages were checked.',
    '',
    ...[...runWarnings(pages), ...notes].map((note) => `- ${note}`),
    '',
  ].join('\n');
}

/** The failure part of the markup-change issue: one section per failed page. */
export function failureReport(pages: PageResult[], runUrl: string): string {
  const failed = pages.filter((page) => page.outcome === 'fail');
  return [
    `[Run](${runUrl}) found ${failed.length} failing page${failed.length === 1 ? '' : 's'}.`,
    '',
    ...failed.flatMap((page) => {
      const last = page.attempts.at(-1);
      const m = last?.metrics;
      const checks = last?.checks.filter((check) => page.failed.includes(check.name)) ?? [];
      return [
        `#### ${page.store}, \`${page.query}\` (${page.browser})`,
        '',
        `- URL: ${page.url}`,
        ...(page.note ? [`- ${page.note}`] : []),
        ...checks.map((check) => `- Failed check \`${check.name}\`: ${check.detail}`),
        ...page.failed.filter((name) => !checks.some((c) => c.name === name)).map((name) => `- Failed check \`${name}\``),
        m
          ? `- Parse rates: ${pct(m.ratedPct)} of ${m.cards} cards have a rating and a count, ${pct(m.popoverPct)} have a popover URL, ${pct(m.pricedPct)} have a price`
          : '- Parse rates: not measured',
        '',
      ];
    }),
  ].join('\n');
}

export function expectedSearches(stores: Store[], browser: BrowserName) {
  return SEARCHES.filter((search) => stores.includes(search.store) && search.browsers.includes(browser));
}
