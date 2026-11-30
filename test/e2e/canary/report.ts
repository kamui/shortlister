import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BrowserName } from '../harness';
import { decide, SCOPES, type OpenIssue, type PastRun } from './decide';
import { runWarnings, summary, uncheckedSearches, type Report, type Target } from './verdict';

const LABELS: Record<string, { color: string; description: string }> = {
  canary: { color: 'b60205', description: 'Weekly live Amazon canary' },
  'canary-blocked': { color: 'fbca04', description: 'Canary blocked on GitHub runners' },
  'canary-drill': { color: 'c5def5', description: 'Canary drill against the e2e fixture server' },
};

const dir = process.argv[2] ?? '.canary';
const env = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
};
const runId = Number(env('GITHUB_RUN_ID'));
const runUrl = `${env('GITHUB_SERVER_URL')}/${env('GITHUB_REPOSITORY')}/actions/runs/${runId}`;
const browserJobs = env('CANARY_BROWSER_JOBS');
const target = env('CANARY_TARGET') as Target;
if (!(target in SCOPES)) throw new Error(`unknown target ${target}`);

const missing: string[] = [];
const reports = (['chrome', 'firefox'] satisfies BrowserName[]).flatMap((browser): Report[] => {
  const path = join(dir, `report-${browser}.json`);
  if (existsSync(path)) return [JSON.parse(readFileSync(path, 'utf8'))];
  if (browserJobs !== 'cancelled' && browserJobs !== 'skipped') missing.push(browser);
  return [];
});
// Fixture pages must never reach the live issues, so a report from another target stops the run before any write.
const strays = reports.filter((report) => report.target !== target);
if (strays.length > 0) {
  throw new Error(`${strays.map((r) => r.browser).join(', ')} report target differs from CANARY_TARGET=${target}`);
}
for (const browser of missing) {
  console.log(
    `::error title=Canary::The ${browser} job left no report (browser jobs: ${browserJobs}); its pages count as unchecked.`,
  );
}

const pages = reports.flatMap((report) => report.pages);
const cancelled = browserJobs === 'cancelled';
const decision = decide({
  runId,
  runUrl,
  target,
  simulate: env('CANARY_SIMULATE'),
  browserJobs,
  pages,
  open: cancelled ? [] : openIssues(),
  history: cancelled ? [] : pastRuns(),
  wasConclusive,
});

const extra = [
  ...missing.map((browser) => `- The ${browser} job left no report; see the job log.`),
  ...(cancelled ? ['- The browser jobs were cancelled, so no issue was touched.'] : []),
];
appendFileSync(env('GITHUB_STEP_SUMMARY'), `${summary(reports, decision.verdict, runUrl)}${extra.join('\n')}\n`);
appendFileSync(env('GITHUB_OUTPUT'), `verdict=${decision.verdict}\n`);
for (const warning of runWarnings(pages)) console.log(`::warning title=Canary::${warning}`);
console.log(`Verdict: ${decision.verdict} (${target})`);
if (decision.verdict === 'inconclusive') {
  console.log(`::warning title=Canary inconclusive::No browser checked ${uncheckedSearches(pages).join(' or ')} on amazon.com; see ${runUrl}`);
  console.log(`Inconclusive streak: ${decision.streak}`);
}

for (const write of decision.writes) {
  if (write.action === 'create') {
    const label = LABELS[write.label]!;
    gh('label', 'create', write.label, '--force', '--color', label.color, '--description', label.description);
    console.log(gh('issue', 'create', '--title', write.title, '--label', write.label, '--body', write.body));
  } else if (write.action === 'comment') {
    gh('issue', 'comment', String(write.issue), '--body', write.body);
    console.log(`Commented on #${write.issue}`);
  } else {
    gh('issue', 'close', String(write.issue), '--comment', write.comment);
    console.log(`Closed #${write.issue}`);
  }
}

function gh(...args: string[]): string {
  const result = Bun.spawnSync(['gh', ...args], { stderr: 'pipe' });
  if (!result.success) throw new Error(`gh ${args.slice(0, 2).join(' ')} failed: ${result.stderr.toString()}`);
  return result.stdout.toString().trim();
}

function openIssues(): OpenIssue[] {
  const byNumber = new Map<number, OpenIssue>();
  for (const label of Object.keys(LABELS)) {
    const issues: { number: number; title: string; labels: { name: string }[] }[] = JSON.parse(
      gh('issue', 'list', '--label', label, '--state', 'open', '--limit', '50', '--json', 'number,title,labels'),
    );
    for (const issue of issues) byNumber.set(issue.number, { ...issue, labels: issue.labels.map((l) => l.name) });
  }
  return [...byNumber.values()];
}

function pastRuns(): PastRun[] {
  return JSON.parse(
    gh(
      'run',
      'list',
      '--workflow',
      'canary.yml',
      '--limit',
      '30',
      '--json',
      'databaseId,status,conclusion,displayTitle,headBranch',
    ),
  );
}

function wasConclusive(id: number): boolean {
  const { jobs }: { jobs: { name: string; conclusion: string }[] } = JSON.parse(
    gh('run', 'view', String(id), '--json', 'jobs'),
  );
  return jobs.find((job) => job.name === 'conclusive')?.conclusion === 'success';
}
