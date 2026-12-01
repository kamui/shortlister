import { failureReport, uncheckedSearches, verdictOf, type PageResult, type RunVerdict, type Target } from './verdict';

export const BLOCKED_STREAK = 3;

export interface IssueKind {
  title: string;
  label: string;
}

export interface Scope {
  /** The workflow's `run-name` for this target, which is how past runs are matched to a scope. */
  runName: string;
  markup: IssueKind;
  blocked: IssueKind;
}

/** Fixture drills get their own titles and label, so they never touch the live issues or the live blocked streak. */
export const SCOPES: Record<Target, Scope> = {
  live: {
    runName: 'Canary (live)',
    markup: { title: 'Canary: Amazon markup change detected', label: 'canary' },
    blocked: { title: 'Canary: blocked on GitHub runners', label: 'canary-blocked' },
  },
  fixtures: {
    runName: 'Canary (fixtures)',
    markup: { title: 'Canary: Amazon markup change detected (drill)', label: 'canary-drill' },
    blocked: { title: 'Canary: blocked on GitHub runners (drill)', label: 'canary-drill' },
  },
};

/** A row of `gh run list --json databaseId,status,conclusion,displayTitle,headBranch`. */
export interface PastRun {
  databaseId: number;
  status: string;
  conclusion: string;
  displayTitle: string;
  headBranch: string;
}

export interface OpenIssue {
  number: number;
  title: string;
  labels: string[];
}

export interface Situation {
  runId: number;
  runUrl: string;
  target: Target;
  simulate: string;
  /** `needs.browser.result` */
  browserJobs: string;
  pages: PageResult[];
  /** Every open issue with a canary label, live or drill. */
  open: OpenIssue[];
  history: PastRun[];
  /** Whether a past run's `conclusive` job succeeded. */
  wasConclusive(runId: number): boolean;
}

export type IssueWrite =
  | { action: 'create'; title: string; label: string; body: string }
  | { action: 'comment'; issue: number; body: string }
  | { action: 'close'; issue: number; comment: string };

export interface Decision {
  verdict: RunVerdict;
  /** This run plus the inconclusive runs right before it in the same scope; null unless the run is inconclusive. */
  streak: number | null;
  writes: IssueWrite[];
}

function oldestOpen(open: OpenIssue[], { title, label }: IssueKind): number | undefined {
  return open
    .filter((issue) => issue.title === title && issue.labels.includes(label))
    .sort((a, b) => a.number - b.number)[0]?.number;
}

export function blockedStreak(
  runId: number,
  history: PastRun[],
  scope: Scope,
  wasConclusive: (runId: number) => boolean,
): number {
  const previous = history
    .filter(
      (run) =>
        run.databaseId < runId &&
        run.status === 'completed' &&
        run.conclusion !== 'cancelled' &&
        run.headBranch === 'main' &&
        run.displayTitle === scope.runName,
    )
    .sort((a, b) => b.databaseId - a.databaseId)
    .slice(0, BLOCKED_STREAK - 1);
  let streak = 1;
  for (const run of previous) {
    if (wasConclusive(run.databaseId)) break;
    streak++;
  }
  return streak;
}

export function decide(s: Situation): Decision {
  if (s.browserJobs === 'cancelled') return { verdict: 'cancelled', streak: null, writes: [] };
  const scope = SCOPES[s.target];
  const verdict = verdictOf(s.pages);
  const markup = oldestOpen(s.open, scope.markup);
  const blocked = oldestOpen(s.open, scope.blocked);
  const drillNote =
    s.target === 'fixtures'
      ? `\n\n_Drill: target \`fixtures\`, simulate \`${s.simulate}\`. Amazon was not contacted._`
      : '';
  const writes: IssueWrite[] = [];

  if (verdict === 'fail') {
    const body = `${failureReport(s.pages, s.runUrl)}${drillNote}`;
    const intro =
      'The weekly canary found Amazon search pages that Shortlister no longer reads correctly. Later failing runs comment here, and the next passing run closes this issue.\n\n';
    writes.push(
      markup ? { action: 'comment', issue: markup, body } : { action: 'create', ...scope.markup, body: intro + body },
    );
  } else if (verdict === 'pass' && markup) {
    writes.push({ action: 'close', issue: markup, comment: `[Run](${s.runUrl}) passed.${drillNote}` });
  }

  if (verdict !== 'inconclusive') {
    if (blocked) {
      writes.push({
        action: 'close',
        issue: blocked,
        comment: `[Run](${s.runUrl}) reached a verdict (${verdict}).${drillNote}`,
      });
    }
    return { verdict, streak: null, writes };
  }

  const streak = blockedStreak(s.runId, s.history, scope, s.wasConclusive);
  if (streak >= BLOCKED_STREAK) {
    const count = (outcome: PageResult['outcome']) => s.pages.filter((page) => page.outcome === outcome).length;
    const blockedPages = count('blocked');
    const errors = count('error');
    const checked =
      s.pages.length === 0
        ? 'no browser job left a report'
        : `${count('pass')} passed, ${blockedPages} blocked by Amazon, ${errors} hit harness errors`;
    const body = `[Run](${s.runUrl}) makes ${streak} inconclusive runs in a row. No browser checked ${uncheckedSearches(s.pages).join(' or ')} on amazon.com: ${checked}.${drillNote}`;
    const advice =
      blockedPages > 0 && blockedPages >= errors
        ? '\n\nThe canary needs both amazon.com searches checked, in either browser. Consider a self-hosted runner, or run `bun run canary` locally on a schedule (see the README).'
        : '\n\nMost pages were not blocked by Amazon, so the canary itself looks broken. Check the job logs.';
    writes.push(
      blocked
        ? { action: 'comment', issue: blocked, body }
        : { action: 'create', ...scope.blocked, body: body + advice },
    );
  }
  return { verdict, streak, writes };
}
