import { mkdir, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { Resvg } from '@resvg/resvg-js';

const ROOT = join(import.meta.dir, '..');
const EXTENSION = join(ROOT, 'dist', 'safari');
const OUT = join(ROOT, 'dist', 'xcode');
const APP_NAME = 'Shortlister';
const DERIVED = join(OUT, 'build');

const USAGE = `Usage: bun run safari [--ios] [--team <id>] [--bundle-id <id>]

Builds dist/safari, regenerates the Xcode project in dist/xcode/ and builds the app:
  (default)        the macOS app, ad-hoc signed, for Safari's "Allow unsigned extensions"
  --ios            the iOS and iPadOS app for the Simulator
  --ios --team ID  the iOS and iPadOS app for devices, signed with that team (a free personal team works)
  --bundle-id ID   the app's bundle identifier (default io.github.kamui.shortlister); a personal team needs one
                   that no other Apple account has registered`;

function fail(message: string): never {
  console.error(`safari: ${message}`);
  process.exit(1);
}

const { values: options } = (() => {
  try {
    return parseArgs({
      options: {
        ios: { type: 'boolean', default: false },
        team: { type: 'string' },
        'bundle-id': { type: 'string', default: 'io.github.kamui.shortlister' },
        help: { type: 'boolean', default: false },
      },
    });
  } catch (error) {
    return fail(`${(error as Error).message}\n\n${USAGE}`);
  }
})();
if (options.help) {
  console.log(USAGE);
  process.exit(0);
}
if (options.team !== undefined && !options.ios) fail('--team signs the iOS app; the macOS app is ad-hoc signed');

async function run(cmd: string[], { quiet = false } = {}): Promise<{ ok: boolean; stdout: string }> {
  const proc = Bun.spawn(cmd, { cwd: ROOT, stdout: quiet ? 'pipe' : 'inherit', stderr: quiet ? 'pipe' : 'inherit' });
  const stdout = quiet ? await new Response(proc.stdout).text() : '';
  return { ok: (await proc.exited) === 0, stdout };
}

async function mustRun(cmd: string[], opts?: { quiet?: boolean }): Promise<string> {
  const { ok, stdout } = await run(cmd, opts);
  if (!ok) fail(`${cmd.slice(0, 2).join(' ')} failed`);
  return stdout;
}

if (process.platform !== 'darwin') fail('building the Safari app needs macOS and Xcode');
for (const tool of ['safari-web-extension-converter', 'xcodebuild']) {
  if (!(await run(['xcrun', '--find', tool], { quiet: true })).ok) {
    fail(
      `xcrun can't find ${tool}. It comes with Xcode, not the Command Line Tools. Install Xcode, open it once, ` +
        'then run: sudo xcode-select -s /Applications/Xcode.app/Contents/Developer',
    );
  }
}

// wxt.config.ts sends e2e builds to .e2e/output, but the app is made from dist/safari.
const { SHORTLISTER_E2E: _, ...buildEnv } = process.env;
const build = Bun.spawn([process.execPath, 'run', 'build:safari'], { cwd: ROOT, env: buildEnv, stdout: 'inherit', stderr: 'inherit' });
if ((await build.exited) !== 0) fail('bun run build:safari failed');

await rm(OUT, { recursive: true, force: true });
await mkdir(OUT, { recursive: true });
await mustRun([
  'xcrun',
  'safari-web-extension-converter',
  EXTENSION,
  '--project-location',
  OUT,
  '--app-name',
  APP_NAME,
  '--bundle-identifier',
  options['bundle-id'],
  '--swift',
  '--copy-resources',
  '--no-open',
  '--no-prompt',
  '--force',
]);

const iconSvg = await Bun.file(join(ROOT, 'assets', 'icon.svg')).text();
const render = (svg: string, size: number) => new Resvg(svg, { fitTo: { mode: 'width', value: size } }).render().asPng();
// iOS masks the icon to its own rounded square, so it gets the tile without corners.
const squareSvg = iconSvg.replace('<rect width="128" height="128" rx="28"/>', '<rect width="128" height="128"/>');
if (squareSvg === iconSvg) fail('assets/icon.svg no longer has the rounded tile this script squares off for iOS');
// macOS draws the icon as it is, and Apple's grid puts the 824 px tile in the middle of a 1024 px canvas.
const margin = ((1024 / 824 - 1) * 128) / 2;
const macSvg = iconSvg.replace(
  'viewBox="0 0 128 128"',
  `viewBox="${-margin} ${-margin} ${128 + 2 * margin} ${128 + 2 * margin}"`,
);
if (macSvg === iconSvg) fail('assets/icon.svg no longer has the 128 px viewBox this script pads for macOS');

const macSlots = [16, 32, 128, 256, 512].flatMap((points) =>
  [1, 2].map((scale) => ({ points, scale, filename: `mac-${points}@${scale}x.png` })),
);
const contents = {
  images: [
    { filename: 'ios-1024.png', idiom: 'universal', platform: 'ios', size: '1024x1024' },
    ...macSlots.map(({ points, scale, filename }) => ({ filename, idiom: 'mac', scale: `${scale}x`, size: `${points}x${points}` })),
  ],
  info: { author: 'xcode', version: 1 },
};
const iconSets = [...new Bun.Glob('**/AppIcon.appiconset').scanSync({ cwd: OUT, onlyFiles: false })];
if (iconSets.length === 0) fail(`the converter made no AppIcon.appiconset under ${OUT}`);
for (const set of iconSets) {
  const dir = join(OUT, set);
  await rm(dir, { recursive: true });
  await mkdir(dir);
  await Bun.write(join(dir, 'ios-1024.png'), render(squareSvg, 1024));
  for (const { points, scale, filename } of macSlots) await Bun.write(join(dir, filename), render(macSvg, points * scale));
  await Bun.write(join(dir, 'Contents.json'), `${JSON.stringify(contents, null, 2)}\n`);
}
// The app's welcome screen shows Icon.png, which the converter copies from the 128 px toolbar icon.
for (const path of new Bun.Glob('**/Resources/Icon.png').scanSync({ cwd: OUT })) {
  await Bun.write(join(OUT, path), render(iconSvg, 256));
}

const projects = [...new Bun.Glob('**/*.xcodeproj').scanSync({ cwd: OUT, onlyFiles: false })];
if (projects.length !== 1) fail(`expected one Xcode project under ${OUT}, found ${projects.length}`);
const PROJECT = join(OUT, projects[0]!);
const { project } = JSON.parse(await mustRun(['xcodebuild', '-list', '-json', '-project', PROJECT], { quiet: true })) as {
  project: { schemes: string[] };
};
const platform = options.ios ? 'iOS' : 'macOS';
const scheme = project.schemes.find((name) => name.endsWith(`(${platform})`));
if (!scheme) fail(`no ${platform} scheme in ${PROJECT}: ${project.schemes.join(', ')}`);

const destination = !options.ios
  ? 'generic/platform=macOS'
  : options.team
    ? 'generic/platform=iOS'
    : 'generic/platform=iOS Simulator';
const signing = options.team
  ? [`DEVELOPMENT_TEAM=${options.team}`, 'CODE_SIGN_STYLE=Automatic', '-allowProvisioningUpdates']
  : ['CODE_SIGN_IDENTITY=-', 'CODE_SIGN_STYLE=Manual', 'DEVELOPMENT_TEAM='];
await mustRun([
  'xcodebuild',
  '-project',
  PROJECT,
  '-scheme',
  scheme,
  '-configuration',
  'Debug',
  '-destination',
  destination,
  '-derivedDataPath',
  DERIVED,
  ...signing,
  'build',
]);

const products = options.ios ? (options.team ? 'Debug-iphoneos' : 'Debug-iphonesimulator') : 'Debug';
const app = join(DERIVED, 'Build', 'Products', products, `${APP_NAME}.app`);
console.log(`\nBuilt ${app}\nXcode project: ${PROJECT}`);
if (!options.ios) {
  console.log(`Next: open "${app}", then in Safari turn on Settings > Developer > Allow unsigned extensions,
and turn Shortlister on in Settings > Extensions. See the README's Safari section.`);
} else if (!options.team) {
  console.log(`Next: install it with \`xcrun simctl install booted "${app}"\` on a booted Simulator. See the README.`);
} else {
  console.log(`Next: install it with \`xcrun devicectl device install app --device <name or UDID> "${app}"\`,
or open "${PROJECT}" in Xcode and run the ${scheme} scheme on your device. See the README.`);
}
