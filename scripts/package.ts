import { copyFile, mkdir, readdir, rm } from 'node:fs/promises';
import { join, relative } from 'node:path';
import { name, version } from '../package.json';

const ROOT = join(import.meta.dir, '..');
const DIST = join(ROOT, 'dist');
const OUT = join(ROOT, 'release');

function fail(message: string): never {
  console.error(`package: ${message}`);
  process.exit(1);
}

async function run(...cmd: string[]): Promise<string> {
  const proc = Bun.spawn(cmd, { cwd: ROOT, stdout: 'pipe', stderr: 'inherit' });
  const text = await new Response(proc.stdout).text();
  if ((await proc.exited) !== 0) fail(`${cmd.join(' ')} failed`);
  return text.trim();
}

// wxt.config.ts sends e2e builds to .e2e/output, but the release is read from dist/.
const { SHORTLISTER_E2E: _, ...buildEnv } = process.env;

async function bunRun(script: string): Promise<void> {
  const proc = Bun.spawn([process.execPath, 'run', script], { cwd: ROOT, env: buildEnv, stdout: 'inherit', stderr: 'inherit' });
  if ((await proc.exited) !== 0) fail(`bun run ${script} failed`);
}

async function buildFiles(browser: string): Promise<Map<string, Uint8Array>> {
  const dir = join(DIST, browser);
  const files = new Map<string, Uint8Array>();
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile()) continue;
    const path = join(entry.parentPath, entry.name);
    files.set(relative(dir, path), await Bun.file(path).bytes());
  }
  return files;
}

// AMO rebuilds the Firefox zip from the sources zip with this Bun, and another Bun can bundle different code.
const pinnedBun = (await Bun.file(join(ROOT, '.bun-version')).text()).trim();
if (Bun.version !== pinnedBun) fail(`.bun-version pins Bun ${pinnedBun}, but this is Bun ${Bun.version}`);

if (await run('git', 'status', '--porcelain')) fail('commit or stash your changes first, so the zips match a commit');
const commit = await run('git', 'rev-parse', '--short', 'HEAD');

await bunRun('zip:chrome');
await bunRun('zip:firefox');
// WXT puts every file in the directory into the sources zip, including ones Git ignores, and AMO's reviewers read it.
const tracked = new Set((await run('git', 'ls-files', '-z')).split('\0'));
const untracked = (await run('unzip', '-Z1', join(DIST, `${name}-sources.zip`)))
  .split('\n')
  .filter((entry) => !entry.endsWith('/') && !tracked.has(entry));
if (untracked.length) fail(`the sources zip holds files Git doesn't track: ${untracked.join(', ')}`);
const firefox = await buildFiles('firefox');
await bunRun('build:firefox');
const rebuilt = await buildFiles('firefox');
const paths = new Set([...firefox.keys(), ...rebuilt.keys()]);
const differing = [...paths].filter((path) => !Bun.deepEquals(firefox.get(path), rebuilt.get(path))).sort();
if (differing.length) fail(`building Firefox twice gave different files: ${differing.join(', ')}`);

const zips = [
  { from: `${name}-chrome.zip`, to: `${name}-${version}-chrome.zip` },
  { from: `${name}-firefox.zip`, to: `${name}-${version}-firefox.zip` },
  { from: `${name}-sources.zip`, to: `${name}-${version}-sources.zip` },
];
for (const from of [`${name}-chrome.zip`, `${name}-firefox.zip`]) {
  const packed: unknown = JSON.parse(await run('unzip', '-p', join(DIST, from), 'manifest.json')).version;
  if (packed !== version) fail(`${from}'s manifest.json says ${packed}, but package.json says ${version}`);
}

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT);
console.log(`Packaged ${version} from ${commit} in release/:`);
for (const { from, to } of zips) {
  await copyFile(join(DIST, from), join(OUT, to));
  const count = (await run('unzip', '-Z1', join(OUT, to))).split('\n').filter((entry) => !entry.endsWith('/')).length;
  console.log(`  ${to} (${count} files)`);
}
