import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserName } from '../harness';
import { decide, failureReport, runWarnings, summary, type PageResult, type Report, type Verdict } from './verdict';

// The canary workflow's report job: merges the browser jobs' reports, decides the verdict and makes every issue write.

const MARKUP = { title: 'Canary: Amazon markup change detected', label: 'canary' };
const BLOCKED = { title: 'Canary: blocked on GitHub runners', label: 'canary-blocked' };
const BLOCKED_STREAK = 3;

const dir = process.argv[2] ?? '.canary';
const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};
const runId = Number(env('GITHUB_RUN_ID'));
const runUrl = `${env('GITHUB_SERVER_URL')}/${env('GITHUB_REPOSITORY')}/actions/runs/${runId}`;
/** The browser matrix's combined result, for a browser that left no report. */
const jobResult = env('CANARY_BROWSER_JOBS');

const reports = (['chrome', 'firefox'] satisfies BrowserName[]).map((browser): Report => {
  const path = join(dir, `report-${browser}.json`);
  if (existsSync(path)) return JSON.parse(readFileSync(path, 'utf8'));
  // A cancelled or skipped job checked nothing; one that ran and left no report broke the harness, which needs a look.
  const pages: PageResult[] =
    jobResult === 'cancelled' || jobResult === 'skipped'
      ? []
      : [
          {
            browser,
            search: 'harness',
            store: 'com',
            query: '(no report)',
            url: runUrl,
            outcome: 'fail',
            failed: ['page'],
            attempts: [],
            note: `the ${browser} job left no report (browser jobs: ${jobResult})`,
          },
        ];
  return { browser, version: 'unknown', target: 'live', simulate: 'none', pages };
});
const pages = reports.flatMap((report) => report.pages);
const verdict: Verdict = decide(pages);
const drill = reports.find((report) => report.target === 'fixtures');
const drillNote = drill
  ? `\n\n_Drill: target \`fixtures\`, simulate \`${drill.simulate}\`. Amazon was not contacted._`
  : '';

appendFileSync(env('GITHUB_STEP_SUMMARY'), `${summary(reports, verdict, runUrl)}\n`);
appendFileSync(env('GITHUB_OUTPUT'), `verdict=${verdict}\n`);
for (const warning of runWarnings(pages)) console.log(`::warning title=Canary::${warning}`);
console.log(`Verdict: ${verdict}`);

gh('label', 'create', MARKUP.label, '--force', '--color', 'b60205', '--description', 'Weekly live Amazon canary');
gh('label', 'create', BLOCKED.label, '--force', '--color', 'fbca04', '--description', 'Canary blocked on GitHub runners');

const markupIssue = findOpen(MARKUP);
const blockedIssue = findOpen(BLOCKED);
if (verdict === 'fail') {
  const body = `${failureReport(pages, runUrl)}${drillNote}`;
  if (markupIssue) {
    gh('issue', 'comment', String(markupIssue), '--body', body);
    console.log(`Commented on #${markupIssue}`);
  } else {
    const intro =
      'The weekly canary found Amazon search pages that Sifter no longer reads correctly. Later failing runs comment here, and the next passing run closes this issue.\n\n';
    console.log(gh('issue', 'create', '--title', MARKUP.title, '--label', MARKUP.label, '--body', intro + body));
  }
} else if (verdict === 'pass' && markupIssue) {
  gh('issue', 'close', String(markupIssue), '--comment', `[Run](${runUrl}) passed.${drillNote}`);
  console.log(`Closed #${markupIssue}`);
}

if (verdict === 'inconclusive') {
  console.log(`::warning title=Canary inconclusive::Too few pages were checked; see ${runUrl}`);
  const streak = inconclusiveStreak();
  console.log(`Inconclusive streak: ${streak}`);
  if (streak >= BLOCKED_STREAK) {
    const body = `[Run](${runUrl}) makes ${streak} inconclusive runs in a row: Amazon blocked too many pages to reach a verdict.${drillNote}`;
    if (blockedIssue) {
      gh('issue', 'comment', String(blockedIssue), '--body', body);
      console.log(`Commented on #${blockedIssue}`);
    } else {
      const advice =
        '\n\nThe canary needs at least one amazon.com page and 3 of its 5 searches checked. Consider a self-hosted runner, or run `bun run canary` locally on a schedule (see the README).';
      console.log(gh('issue', 'create', '--title', BLOCKED.title, '--label', BLOCKED.label, '--body', body + advice));
    }
  }
} else if (blockedIssue) {
  gh('issue', 'close', String(blockedIssue), '--comment', `[Run](${runUrl}) reached a verdict (${verdict}).${drillNote}`);
  console.log(`Closed #${blockedIssue}`);
}

function gh(...args: string[]): string {
  const result = Bun.spawnSync(['gh', ...args], { stderr: 'pipe' });
  if (!result.success) throw new Error(`gh ${args.slice(0, 2).join(' ')} failed: ${result.stderr.toString()}`);
  return result.stdout.toString().trim();
}

function findOpen({ title, label }: { title: string; label: string }): number | undefined {
  const issues: { number: number; title: string }[] = JSON.parse(
    gh('issue', 'list', '--label', label, '--state', 'open', '--limit', '50', '--json', 'number,title'),
  );
  return issues.filter((issue) => issue.title === title).sort((a, b) => a.number - b.number)[0]?.number;
}

/** This run plus the completed runs right before it whose `conclusive` job didn't succeed. */
function inconclusiveStreak(): number {
  const runs: { databaseId: number; status: string }[] = JSON.parse(
    gh('run', 'list', '--workflow', 'canary.yml', '--limit', '10', '--json', 'databaseId,status'),
  );
  const previous = runs
    .filter((run) => run.databaseId < runId && run.status === 'completed')
    .slice(0, BLOCKED_STREAK - 1);
  let streak = 1;
  for (const run of previous) {
    const { jobs }: { jobs: { name: string; conclusion: string }[] } = JSON.parse(
      gh('run', 'view', String(run.databaseId), '--json', 'jobs'),
    );
    if (jobs.find((job) => job.name === 'conclusive')?.conclusion === 'success') break;
    streak++;
  }
  return streak;
}
