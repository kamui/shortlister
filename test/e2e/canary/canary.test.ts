import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';
import { CAPTCHA_FORM_PAGE, CHECKPOINT_PAGE } from '../../fixtures/amazon';
import { decide, SCOPES, type OpenIssue, type PastRun, type Situation } from './decide';
import { classify } from './probe';
import {
  CHECKS,
  isBlockStatus,
  popoverChecks,
  judgePage,
  runWarnings,
  verdictOf,
  type Attempt,
  type CheckName,
  type Outcome,
  type PageResult,
  type Target,
} from './verdict';

const RESULTS = '<!doctype html><html><body><div class="s-main-slot"></div></body></html>';

function results(failed: CheckName[] = [], layout = 'grid'): Attempt {
  return {
    status: 200,
    kind: 'results',
    checks: CHECKS.map((name) => ({ name, ok: !failed.includes(name), detail: '' })),
    metrics: { cards: 16, ratedPct: 100, popoverPct: 100, pricedPct: 100, sponsoredCards: 0, sponsoredWidgets: 1, layout },
    warnings: [],
  };
}
const other: Attempt = {
  status: 200,
  kind: 'other',
  checks: [{ name: 'page', ok: false, detail: 'no .s-main-slot at /s' }],
  metrics: null,
  warnings: [],
};
const blocked: Attempt = { status: 503, kind: 'blocked', checks: [], metrics: null, warnings: [] };
const error = (detail: string): Attempt => ({
  status: null,
  kind: 'error',
  checks: [],
  metrics: null,
  warnings: [],
  error: detail,
});

const doc = (html: string) => new DOMParser().parseFromString(html, 'text/html');

test('the filters can still work when none of the sampled popups can draw bars', () => {
  const endpoints = { fiveStarPct: 80, oneStarPct: 5, middlePcts: null };
  const sample = { status: 200, blocked: false, breakdown: endpoints };
  expect(popoverChecks([sample, sample, sample])).toMatchObject([
    { name: 'popover', ok: true },
    { name: 'ratingBars', ok: false },
  ]);
  const full = { ...sample, breakdown: { ...endpoints, middlePcts: [10, 3, 2] as [number, number, number] } };
  expect(popoverChecks([sample, full, sample]).every((check) => check.ok)).toBe(true);
});

describe('isBlockStatus', () => {
  test('Amazon error and rate-limit statuses are blocks, not markup changes', () => {
    expect([429, 500, 502, 503, 504].map(isBlockStatus)).toEqual([true, true, true, true, true]);
    expect([200, 301, 404, null].map(isBlockStatus)).toEqual([false, false, false, false]);
  });
});

describe('classify', () => {
  test("Amazon's checkpoint page is a block", () => {
    expect(classify(doc(CHECKPOINT_PAGE), '/checkpoint/continue')).toBe('blocked');
  });

  test('the checkpoint is recognised by its path, so the same page served at /s still fails', () => {
    expect(classify(doc(CHECKPOINT_PAGE), '/s')).toBe('other');
  });

  test('a renamed results container at /s is not a block', () => {
    expect(classify(doc(RESULTS.replace('s-main-slot', 's-results-slot')), '/s')).toBe('other');
  });

  test('captcha pages are blocks and results are results', () => {
    expect(classify(doc(CAPTCHA_FORM_PAGE), '/errors/validateCaptcha')).toBe('blocked');
    expect(classify(doc(RESULTS), '/s')).toBe('results');
  });
});

describe('judgePage', () => {
  test('a clean first load passes without a retry', () => {
    expect(judgePage(results())).toEqual({ outcome: 'pass', failed: [] });
  });

  test.each([
    ['a failed check', results(['rated'])],
    ['a missing results container', other],
    ['a block', blocked],
    ['a harness error', error('detached frame')],
  ])('%s on the first load asks for a retry', (_, first) => {
    expect(judgePage(first)).toBe('retry');
  });

  test('the same check failing on both loads fails the page', () => {
    expect(judgePage(results(['rated', 'bar']), results(['rated']))).toEqual({ outcome: 'fail', failed: ['rated'] });
  });

  test('no results container on both loads fails the page', () => {
    expect(judgePage(other, other)).toEqual({ outcome: 'fail', failed: ['page'] });
  });

  test('different checks failing on each load pass the page with a note', () => {
    const judged = judgePage(results(['rated']), results(['popover']));
    expect(judged.outcome).toBe('pass');
    expect(judged.note).toBe('load 1 failed rated; load 2 failed popover; no check failed twice');
  });

  test('a retry that passes passes the page', () => {
    expect(judgePage(results(['rated']), results())).toMatchObject({ outcome: 'pass', failed: [] });
    expect(judgePage(blocked, results())).toMatchObject({ outcome: 'pass', failed: [] });
  });

  test('blocked then failed is blocked: one load cannot fail a page', () => {
    expect(judgePage(blocked, results(['rated']))).toEqual({
      outcome: 'blocked',
      failed: [],
      note: "load 1 was blocked; load 2 failed rated; one load can't fail a page",
    });
  });

  test('failed then blocked is blocked', () => {
    expect(judgePage(results(['rated']), blocked)).toEqual({
      outcome: 'blocked',
      failed: [],
      note: 'load 1 failed rated; load 2 was blocked',
    });
  });

  test('blocked twice is blocked', () => {
    expect(judgePage(blocked, blocked)).toEqual({ outcome: 'blocked', failed: [] });
  });

  test('harness errors leave the page unchecked and keep their detail', () => {
    expect(judgePage(error('detached frame'), error('load timed out after 180 s'))).toEqual({
      outcome: 'error',
      failed: [],
      note: 'load 1 hit a harness error (detached frame); load 2 hit a harness error (load timed out after 180 s)',
    });
    expect(judgePage(error('detached frame'), results(['rated']))).toMatchObject({ outcome: 'error', failed: [] });
    expect(judgePage(results(['rated']), error('detached frame'))).toMatchObject({ outcome: 'error', failed: [] });
  });

  test('a block and a harness error together are blocked', () => {
    expect(judgePage(error('detached frame'), blocked).outcome).toBe('blocked');
  });
});

function page(outcome: Outcome, search: string, store: PageResult['store'] = 'com', layout = 'grid'): PageResult {
  const attempts = outcome === 'pass' ? [results([], layout)] : [results(['rated']), results(['rated'])];
  return {
    browser: 'chrome',
    search,
    store,
    query: search,
    url: `https://www.amazon.${store}/s?k=${search}`,
    outcome,
    failed: outcome === 'fail' ? ['rated'] : [],
    attempts,
  };
}

const PASSING = [page('pass', 'com-grid'), page('pass', 'com-list', 'com', 'list'), page('pass', 'co.jp', 'co.jp')];
const FAILING = [page('fail', 'com-grid'), ...PASSING.slice(1)];
const UNCHECKED = [page('blocked', 'com-grid'), page('error', 'com-list'), page('pass', 'co.jp', 'co.jp')];

describe('verdictOf', () => {
  test('both amazon.com searches checked in different browsers pass, with every other store blocked', () => {
    const pages = [
      page('pass', 'com-grid'),
      { ...page('blocked', 'com-list'), browser: 'chrome' as const },
      { ...page('pass', 'com-list', 'com', 'list'), browser: 'firefox' as const },
      page('blocked', 'co.uk', 'co.uk'),
      page('blocked', 'co.jp', 'co.jp'),
    ];
    expect(verdictOf(pages)).toBe('pass');
  });

  test('other stores cannot stand in for an unchecked amazon.com search', () => {
    const pages = [
      page('pass', 'com-grid'),
      page('blocked', 'com-list'),
      page('pass', 'co.uk', 'co.uk'),
      page('pass', 'de', 'de'),
      page('pass', 'co.jp', 'co.jp'),
    ];
    expect(verdictOf(pages)).toBe('inconclusive');
  });

  test('a harness error on an amazon.com search leaves the run inconclusive', () => {
    expect(verdictOf([page('pass', 'com-grid'), page('error', 'com-list')])).toBe('inconclusive');
  });

  test('a page that fails in one browser fails the run even when the other browser passed it', () => {
    const pages = [
      page('pass', 'com-grid'),
      page('pass', 'com-list', 'com', 'list'),
      { ...page('fail', 'com-grid'), browser: 'firefox' as const },
    ];
    expect(verdictOf(pages)).toBe('fail');
  });
});

const issue = (number: number, target: Target, kind: 'markup' | 'blocked'): OpenIssue => ({
  number,
  title: SCOPES[target][kind].title,
  labels: [SCOPES[target][kind].label],
});
const run = (databaseId: number, target: Target | string, conclusion = 'success', headBranch = 'main'): PastRun => ({
  databaseId,
  status: 'completed',
  conclusion,
  displayTitle: target in SCOPES ? SCOPES[target as Target].runName : target,
  headBranch,
});

function situation(overrides: Partial<Situation> = {}): Situation {
  return {
    runId: 100,
    runUrl: 'https://github.com/o/r/actions/runs/100',
    target: 'live',
    simulate: 'none',
    browserJobs: 'success',
    pages: PASSING,
    open: [],
    history: [],
    wasConclusive: () => false,
    ...overrides,
  };
}

describe('decide', () => {
  test('a pass with nothing open writes nothing', () => {
    expect(decide(situation())).toEqual({ verdict: 'pass', streak: null, writes: [] });
  });

  test('a pass closes the open markup and blocked issues', () => {
    const { writes } = decide(situation({ open: [issue(7, 'live', 'markup'), issue(8, 'live', 'blocked')] }));
    expect(writes.map((w) => [w.action, 'issue' in w && w.issue])).toEqual([
      ['close', 7],
      ['close', 8],
    ]);
  });

  test('a fail opens the markup issue, or comments on the open one', () => {
    const created = decide(situation({ pages: FAILING }));
    expect(created.verdict).toBe('fail');
    expect(created.writes).toEqual([
      expect.objectContaining({ action: 'create', title: 'Canary: Amazon markup change detected', label: 'canary' }),
    ]);
    const commented = decide(situation({ pages: FAILING, open: [issue(7, 'live', 'markup')] }));
    expect(commented.writes).toEqual([expect.objectContaining({ action: 'comment', issue: 7 })]);
  });

  test('blocked and harness-error pages are inconclusive and never touch the markup issue', () => {
    const decision = decide(situation({ pages: UNCHECKED, open: [issue(7, 'live', 'markup')] }));
    expect(decision).toEqual({ verdict: 'inconclusive', streak: 1, writes: [] });
  });

  test('the third inconclusive live run in a row opens the blocked issue', () => {
    const decision = decide(
      situation({ pages: UNCHECKED, history: [run(99, 'live'), run(98, 'live'), run(97, 'live')] }),
    );
    expect(decision.streak).toBe(3);
    expect(decision.writes).toEqual([
      expect.objectContaining({
        action: 'create',
        title: 'Canary: blocked on GitHub runners',
        label: 'canary-blocked',
      }),
    ]);
  });

  test('a conclusive run ends the streak', () => {
    const decision = decide(
      situation({ pages: UNCHECKED, history: [run(99, 'live'), run(98, 'live')], wasConclusive: (id) => id === 98 }),
    );
    expect(decision).toMatchObject({ streak: 2, writes: [] });
  });

  test('cancelled runs are skipped, not counted, when computing the streak', () => {
    const history = [run(99, 'live', 'cancelled'), run(98, 'live', 'cancelled'), run(97, 'live'), run(96, 'live')];
    const conclusiveAt96 = decide(situation({ pages: UNCHECKED, history, wasConclusive: (id) => id === 96 }));
    expect(conclusiveAt96.streak).toBe(2);
    expect(decide(situation({ pages: UNCHECKED, history })).streak).toBe(3);
  });

  test('cancelled browser jobs write nothing, whatever the pages say', () => {
    const decision = decide(
      situation({
        browserJobs: 'cancelled',
        pages: FAILING,
        open: [issue(7, 'live', 'markup'), issue(8, 'live', 'blocked')],
      }),
    );
    expect(decision).toEqual({ verdict: 'cancelled', streak: null, writes: [] });
  });

  test('drill runs and old push runs do not count toward the live streak', () => {
    const history = [
      run(99, 'fixtures'),
      run(98, 'fixtures'),
      run(97, 'ci(canary): canary drill 6 (fixtures, blocked)'),
    ];
    expect(decide(situation({ pages: UNCHECKED, history })).streak).toBe(1);
  });

  test('runs from branches other than main do not count toward the streak', () => {
    const history = [run(99, 'live', 'success', 'feat/canary'), run(98, 'live', 'success', 'feat/canary')];
    expect(decide(situation({ pages: UNCHECKED, history })).streak).toBe(1);
  });

  test('the blocked issue counts what happened and blames Amazon only when blocks dominate', () => {
    const history = [run(99, 'live'), run(98, 'live')];
    const blockedBody = decide(situation({ pages: [page('blocked', 'com-grid'), page('blocked', 'de'), page('error', 'com-list')], history })).writes[0];
    expect(blockedBody).toMatchObject({ action: 'create' });
    expect(blockedBody && 'body' in blockedBody && blockedBody.body).toContain('0 passed, 2 blocked by Amazon, 1 hit harness errors');
    expect(blockedBody && 'body' in blockedBody && blockedBody.body).toContain('No browser checked com-grid or com-list on amazon.com');
    expect(blockedBody && 'body' in blockedBody && blockedBody.body).toContain('self-hosted runner');

    const brokenBody = decide(situation({ pages: [page('error', 'com-grid'), page('error', 'de'), page('blocked', 'com-list')], history })).writes[0];
    expect(brokenBody && 'body' in brokenBody && brokenBody.body).toContain('the canary itself looks broken');
    expect(brokenBody && 'body' in brokenBody && brokenBody.body).not.toContain('self-hosted runner');

    const empty = decide(situation({ pages: [], history })).writes[0];
    expect(empty && 'body' in empty && empty.body).toContain('no browser job left a report');
  });

  test('live runs do not count toward the drill streak', () => {
    const history = [run(99, 'live'), run(98, 'live')];
    expect(decide(situation({ target: 'fixtures', pages: UNCHECKED, history })).streak).toBe(1);
  });

  test('a failing drill opens a drill issue and leaves the open live issue alone', () => {
    const decision = decide(
      situation({ target: 'fixtures', simulate: 'fail', pages: FAILING, open: [issue(7, 'live', 'markup')] }),
    );
    expect(decision.writes).toEqual([
      expect.objectContaining({
        action: 'create',
        title: 'Canary: Amazon markup change detected (drill)',
        label: 'canary-drill',
      }),
    ]);
    expect(decision.writes[0]).toMatchObject({ body: expect.stringContaining('Amazon was not contacted') });
  });

  test('a passing drill closes only drill issues', () => {
    const open = [
      issue(7, 'live', 'markup'),
      issue(8, 'live', 'blocked'),
      issue(9, 'fixtures', 'markup'),
      issue(10, 'fixtures', 'blocked'),
    ];
    const { writes } = decide(situation({ target: 'fixtures', open }));
    expect(writes.map((w) => 'issue' in w && w.issue)).toEqual([9, 10]);
  });

  test('a passing live run leaves drill issues alone', () => {
    const { writes } = decide(situation({ open: [issue(9, 'fixtures', 'markup'), issue(10, 'fixtures', 'blocked')] }));
    expect(writes).toEqual([]);
  });

  test('three inconclusive drills open the drill blocked issue', () => {
    const decision = decide(
      situation({ target: 'fixtures', pages: UNCHECKED, history: [run(99, 'fixtures'), run(98, 'fixtures')] }),
    );
    expect(decision.writes).toEqual([
      expect.objectContaining({
        action: 'create',
        title: 'Canary: blocked on GitHub runners (drill)',
        label: 'canary-drill',
      }),
    ]);
  });

  test("the workflow's run-name produces each scope's run name", () => {
    const workflow = readFileSync('.github/workflows/canary.yml', 'utf8');
    const runName = /^run-name: (.+)$/m.exec(workflow)?.[1];
    expect(runName).toBeDefined();
    for (const target of ['live', 'fixtures'] as const) {
      expect(runName!.replace('${{ inputs.target }}', target)).toBe(SCOPES[target].runName);
    }
  });
});

describe('runWarnings', () => {
  test('warns when the passing pages miss a grid or a list', () => {
    expect(runWarnings(PASSING)).toEqual([]);
    expect(runWarnings([page('pass', 'com-grid'), page('pass', 'co.jp', 'co.jp')])).toEqual([
      'No page that passed has a list layout; the canary wants at least one grid and one list.',
    ]);
  });
});
