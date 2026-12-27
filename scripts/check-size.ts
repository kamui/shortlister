import { existsSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import packageJson from '../package.json';
import { APPROVAL_LABEL, compareSizes, type Growth } from './size-growth';

interface Manifest {
  content_scripts?: { js?: string[]; css?: string[] }[];
  action?: { default_popup?: string };
}

const KB = 1024;
const OUTPUT = join(import.meta.dir, '..', 'dist');
// Loose on purpose. Growth in a pull request is checked against the base commit's build instead.
const CEILINGS = { contentJs: 50 * KB, contentCss: 8 * KB, popup: 70 * KB, shipped: 150 * KB };

const { values: options } = parseArgs({
  options: { baseline: { type: 'string' }, 'growth-approved': { type: 'boolean', default: false } },
});

function extensionPath(reference: string, from = ''): string {
  return new URL(reference, new URL(from, 'http://extension/')).pathname.slice(1);
}

async function popupFiles(dir: string, page: string): Promise<Set<string>> {
  const files = new Set<string>();
  new HTMLRewriter()
    .on('script[src], link[rel="stylesheet"], link[rel="modulepreload"]', {
      element(element) {
        const reference = element.getAttribute('src') ?? element.getAttribute('href');
        if (reference) files.add(extensionPath(reference, page));
      },
    })
    .transform(await Bun.file(join(dir, page)).text());

  const transpiler = new Bun.Transpiler({ loader: 'js' });
  const queue = [...files];
  for (let file = queue.pop(); file !== undefined; file = queue.pop()) {
    if (!file.endsWith('.js')) continue;
    for (const { path } of transpiler.scanImports(await Bun.file(join(dir, file)).text())) {
      const imported = extensionPath(path, file);
      if (!files.has(imported)) {
        files.add(imported);
        queue.push(imported);
      }
    }
  }
  return files;
}

function requireFile(path: string, hint: string): string {
  if (!existsSync(path)) {
    console.error(`Missing ${path}. Run \`${hint}\` first.`);
    process.exit(1);
  }
  return path;
}

function sizeOf(dir: string, files: Iterable<string>): number {
  return [...new Set(files)].reduce((total, file) => total + statSync(join(dir, file)).size, 0);
}

/** Measures the parts whose growth is checked, in any browser's unpacked build. */
async function measureParts(dir: string, buildCommand: string) {
  const manifest: Manifest = await Bun.file(requireFile(join(dir, 'manifest.json'), buildCommand)).json();
  const popup = manifest.action?.default_popup;
  if (!manifest.content_scripts?.length) throw new Error(`${dir}: no content scripts in the manifest`);
  if (!popup) throw new Error(`${dir}: no popup in the manifest`);

  return [
    {
      item: 'Content-script JS',
      bytes: sizeOf(dir, manifest.content_scripts.flatMap((s) => s.js ?? [])),
      ceiling: CEILINGS.contentJs,
    },
    {
      item: 'Content CSS',
      bytes: sizeOf(dir, manifest.content_scripts.flatMap((s) => s.css ?? [])),
      ceiling: CEILINGS.contentCss,
    },
    { item: 'Popup JS + CSS', bytes: sizeOf(dir, await popupFiles(dir, popup)), ceiling: CEILINGS.popup },
  ];
}

async function checkBuild(browser: 'chrome' | 'firefox' | 'safari') {
  const dir = join(OUTPUT, browser);
  const parts = await measureParts(dir, `bun run build:${browser}`);
  // Safari ships inside an app, not a zip, so its unpacked files stand in; they are larger than a zip of them.
  const shipped =
    browser === 'safari'
      ? { item: 'Extension files', bytes: sizeOf(dir, new Bun.Glob('**').scanSync(dir)) }
      : {
          item: 'Extension zip',
          bytes: statSync(
            requireFile(
              join(OUTPUT, `${packageJson.name}-${browser}.zip`),
              `bun run zip:${browser}`,
            ),
          ).size,
        };
  return [...parts, { ...shipped, ceiling: CEILINGS.shipped }].map((entry) => ({ browser, ...entry }));
}

const inKB = (bytes: number) => `${(bytes / KB).toFixed(2)} KB`;
const signedKB = (bytes: number) => `${bytes < 0 ? '-' : '+'}${inKB(Math.abs(bytes))}`;

function describeChange({ baseline, change }: Growth): string {
  return baseline > 0 ? `${signedKB(change)} (${((change / baseline) * 100).toFixed(1)}%)` : signedKB(change);
}

const chrome = await checkBuild('chrome');
const results = [...chrome, ...(await checkBuild('firefox')), ...(await checkBuild('safari'))];
console.table(
  results.map(({ browser, item, bytes, ceiling }) => ({
    Build: browser,
    Item: item,
    Size: inKB(bytes),
    Ceiling: inKB(ceiling),
    Status: bytes <= ceiling ? 'ok' : 'OVER',
  })),
);

if (results.some(({ bytes, ceiling }) => bytes > ceiling)) {
  console.error("Over a size ceiling. Look at what's using the space before raising it in scripts/check-size.ts.");
  process.exitCode = 1;
}

if (options.baseline === undefined) {
  console.log("Growth wasn't measured. To measure it, pass --baseline <the base commit's dist/chrome>.");
} else {
  // Chrome only: the content script and popup are the same size in every browser's build.
  const baseline = await measureParts(resolve(options.baseline), 'bun run build:chrome');
  const growth = compareSizes(baseline, chrome);
  const approved = options['growth-approved'];
  console.table(
    growth.map((entry) => ({
      Item: entry.item,
      Base: inKB(entry.baseline),
      'This PR': inKB(entry.bytes),
      Change: describeChange(entry),
      Allowed: signedKB(entry.allowed),
      Status: !entry.over ? 'ok' : approved ? 'approved' : 'OVER',
    })),
  );
  if (growth.some(({ over }) => over)) {
    if (approved) {
      console.log(`The ${APPROVAL_LABEL} label approves this growth.`);
    } else {
      console.error(
        `Grew more than one pull request may. Explain the growth in the pull request, then add the ${APPROVAL_LABEL} label.`,
      );
      process.exitCode = 1;
    }
  }
}
