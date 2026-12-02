import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import {
  BROWSERS,
  browserVersion,
  close,
  launch,
  presetSettings,
  resolveExecutable,
  type BrowserName,
  type Session,
} from './harness';
import { BASELINE_RATIO_LIMIT, MEDIAN_BUDGET_MS, SCENARIOS, type Context } from './scenarios';
import { startFixtureServer, type FixtureServer } from './server';

const ROOT = join(import.meta.dir, '..', '..');
const OUT = join(ROOT, '.e2e');
const SCENARIO_TIMEOUT_MS = 120_000;

const { values } = parseArgs({
  options: { browser: { type: 'string' }, only: { type: 'string' }, baseline: { type: 'string' } },
});
const name = values.browser as BrowserName;
if (!BROWSERS.includes(name)) {
  console.error(
    `Usage: bun run test:e2e --browser <${BROWSERS.join('|')}> [--only 1,5] [--baseline <base commit's e2e build>]`,
  );
  process.exit(2);
}
const only = values.only?.split(',').map(Number);

const buildCommand = `bun run build:e2e${name === 'firefox' ? ' -b firefox' : ''}`;
const extensionDir = join(OUT, 'output', name === 'firefox' ? 'firefox' : 'chrome');
requireE2eBuild(extensionDir, `Run \`${buildCommand}\` first.`);
const baselineDir = values.baseline;
if (baselineDir !== undefined) requireE2eBuild(baselineDir, `Run \`${buildCommand}\` in a checkout of the base commit.`);

function requireE2eBuild(dir: string, fix: string) {
  const contentScript = join(dir, 'content-scripts', 'content.js');
  if (existsSync(contentScript) && readFileSync(contentScript, 'utf8').includes('shortlister:e2e-set')) return;
  console.error(`No e2e build in ${dir}. ${fix}`);
  process.exit(1);
}

const executable = resolveExecutable(name);
const version = browserVersion(executable);
console.log(`${name}: ${version} (${executable})`);

type Status = 'passed' | 'failed' | 'not applicable' | 'not run';
interface Result {
  id: number;
  name: string;
  status: Status;
  ms: number;
  details?: Record<string, unknown>;
  error?: string;
  log?: string[];
}

mkdirSync(join(OUT, 'screenshots'), { recursive: true });
const server = startFixtureServer();
const results: Result[] = [];

/** Rewritten after every scenario, so a job killed by a hang still uploads what finished. */
function writeReport() {
  writeFileSync(join(OUT, `report-${name}.json`), `${JSON.stringify({ browser: name, version, results }, null, 2)}\n`);
}

/** The server as one scenario sees it: once that scenario is abandoned, its writes throw instead of landing in the next one. */
function scopedServer(signal: AbortSignal): Context['server'] {
  return {
    port: server.port,
    spki: server.spki,
    get popovers() {
      return server.popovers;
    },
    get popoverStatus() {
      return server.popoverStatus;
    },
    set popoverStatus(status) {
      signal.throwIfAborted();
      server.popoverStatus = status;
    },
    reset() {
      signal.throwIfAborted();
      server.reset();
    },
  } satisfies Omit<FixtureServer, 'stop'>;
}

for (const scenario of SCENARIOS) {
  const base = { id: scenario.id, name: scenario.name, ms: 0 };
  if (scenario.browsers && !scenario.browsers.includes(name)) {
    results.push({ ...base, status: 'not applicable' });
    writeReport();
    continue;
  }
  if (only && !only.includes(scenario.id)) {
    results.push({ ...base, status: 'not run' });
    writeReport();
    continue;
  }
  server.reset();
  const abandoned = new AbortController();
  const { signal } = abandoned;
  const sessions: Session[] = [];
  const sessionWith = async (dir: string) => {
    signal.throwIfAborted();
    const session = await launch(name, executable, dir, server);
    sessions.push(session);
    await presetSettings(session.page, {});
    if (signal.aborted) {
      await close(session);
      signal.throwIfAborted();
    }
    return session;
  };
  const newSession = () => sessionWith(extensionDir);
  const newBaselineSession = baselineDir === undefined ? undefined : () => sessionWith(baselineDir);
  const started = performance.now();
  const details: Record<string, unknown> = {};
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      newSession().then((session) =>
        scenario.run({
          browser: name,
          server: scopedServer(signal),
          session,
          newSession,
          newBaselineSession,
          details,
        } satisfies Context),
      ),
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => {
          const error = new Error(`scenario timed out after ${SCENARIO_TIMEOUT_MS} ms`);
          abandoned.abort(error);
          reject(error);
        }, SCENARIO_TIMEOUT_MS);
      }),
    ]);
    results.push({ ...base, status: 'passed', ms: performance.now() - started, details });
  } catch (error) {
    const message =
      error instanceof Error ? `${error.message}${error.cause ? `\n${String(error.cause)}` : ''}` : String(error);
    const log = sessions.flatMap((session) => session.log).slice(-20);
    results.push({ ...base, status: 'failed', ms: performance.now() - started, details, error: message, log });
    await screenshots(sessions, scenario.id);
  } finally {
    clearTimeout(timer);
    abandoned.abort(new Error('scenario finished'));
    await Promise.all(sessions.map(close));
  }
  writeReport();
  const last = results.at(-1)!;
  console.log(`${last.status === 'passed' ? '✓' : '✗'} ${scenario.id}. ${scenario.name} (${Math.round(last.ms)} ms)`);
  if (last.error) console.log(indent([last.error, ...(last.log ?? [])].join('\n')));
}
server.stop();

async function screenshots(sessions: Session[], id: number) {
  let index = 0;
  for (const session of sessions) {
    for (const page of await session.browser.pages().catch(() => [])) {
      const path = join(OUT, 'screenshots', `${name}-${id}-${index++}.png`) as `${string}.png`;
      await page.screenshot({ path, fullPage: true }).catch(() => {});
    }
  }
}

function indent(text: string) {
  return text.replace(/^/gm, '    ');
}

const summary = [
  `### e2e (${name})`,
  '',
  `Browser: ${version}`,
  '',
  '| # | Scenario | Status | Time |',
  '|---|---|---|---|',
  ...results.map((r) => `| ${r.id} | ${r.name} | ${r.status} | ${r.ms ? `${(r.ms / 1000).toFixed(1)} s` : ''} |`),
  '',
];
const perf = results.find((r) => r.id === 10 && r.details?.runMedianMs !== undefined);
if (perf) {
  summary.push('**Performance** (60 cards, 20 loads)', '', '| Metric | Value | Budget |', '|---|---|---|');
  const d = perf.details as Record<string, number | number[]>;
  const scale = d.runMedianBudgetScale as number;
  const scaled = (ms: number) => (scale === 1 ? `≤ ${ms} ms` : `≤ ${ms * scale} ms (${ms} ms × ${scale} CI scale)`);
  summary.push(
    `| parse + sift + apply, median | ${d.runMedianMs} ms | ${scaled(MEDIAN_BUDGET_MS)} |`,
    ...(d.baselineRatio === undefined
      ? ['| base commit, median | not measured (no `--baseline`) | |']
      : [
          `| base commit, median | ${d.baselineMedianMs} ms | |`,
          `| median ÷ base commit's median | ${d.baselineRatio} | ≤ ${BASELINE_RATIO_LIMIT} |`,
        ]),
    `| parse + sift + apply, p95 | ${d.runP95Ms} ms | ≤ 15 ms |`,
    `| parse + sift + apply, max | ${d.runMaxMs} ms | |`,
    `| first apply after DOMContentLoaded, median | ${d.firstApplyMedianMs} ms | |`,
    `| first apply after DOMContentLoaded, max | ${d.firstApplyMaxMs} ms | ≤ 100 ms |`,
    `| long tasks attributable to Shortlister | ${(d.shortlisterLongTasks as number[]).length} | 0 over 50 ms |`,
    '',
  );
}
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${summary.join('\n')}\n`);
if (perf) console.log(summary.slice(summary.indexOf('**Performance** (60 cards, 20 loads)')).join('\n'));

process.exit(results.some((r) => r.status === 'failed') ? 1 : 0);
