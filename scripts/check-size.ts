import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import packageJson from '../package.json';

interface Manifest {
  content_scripts?: { js?: string[]; css?: string[] }[];
  action?: { default_popup?: string };
}

const KB = 1024;
const OUTPUT = join(import.meta.dir, '..', 'dist');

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

async function checkBuild(browser: 'chrome' | 'firefox' | 'safari') {
  const dir = join(OUTPUT, browser);
  const manifest: Manifest = await Bun.file(requireFile(join(dir, 'manifest.json'), `bun run build:${browser}`)).json();
  const popup = manifest.action?.default_popup;
  if (!manifest.content_scripts?.length) throw new Error(`${browser}: no content scripts in the manifest`);
  if (!popup) throw new Error(`${browser}: no popup in the manifest`);

  const sizeOf = (files: Iterable<string>) =>
    [...new Set(files)].reduce((total, file) => total + statSync(join(dir, file)).size, 0);
  // Safari ships inside an app, not a zip, so its unpacked files stand in; they are larger than a zip of them.
  const shipped =
    browser === 'safari'
      ? { item: 'Extension files', bytes: sizeOf(new Bun.Glob('**').scanSync(dir)) }
      : {
          item: 'Extension zip',
          bytes: statSync(
            requireFile(
              join(OUTPUT, browser === 'chrome' ? `${packageJson.name}.zip` : `${packageJson.name}-${browser}.zip`),
              `bun run zip:${browser}`,
            ),
          ).size,
        };

  const items = [
    { item: 'Content-script JS', bytes: sizeOf(manifest.content_scripts.flatMap((s) => s.js ?? [])), limit: 30 * KB },
    { item: 'Content CSS', bytes: sizeOf(manifest.content_scripts.flatMap((s) => s.css ?? [])), limit: 4 * KB },
    { item: 'Popup JS + CSS', bytes: sizeOf(await popupFiles(dir, popup)), limit: 44 * KB },
    { ...shipped, limit: 150 * KB },
  ];
  return items.map((entry) => ({ browser, ...entry }));
}

const results = [...(await checkBuild('chrome')), ...(await checkBuild('firefox')), ...(await checkBuild('safari'))];
const inKB = (bytes: number) => `${(bytes / KB).toFixed(2)} KB`;

console.table(
  results.map(({ browser, item, bytes, limit }) => ({
    Build: browser,
    Item: item,
    Size: inKB(bytes),
    Limit: inKB(limit),
    Status: bytes <= limit ? 'ok' : 'OVER',
  })),
);

if (results.some(({ bytes, limit }) => bytes > limit)) {
  console.error('Size budget exceeded.');
  process.exit(1);
}
