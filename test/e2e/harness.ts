import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import puppeteer, { type Browser, type ElementHandle, type Frame, type LaunchOptions, type Page } from 'puppeteer-core';
import { DEFAULT_SETTINGS, type Settings, type Sort } from '../../lib/settings-model';
import { HOSTS } from './fixtures/pages';
import type { FixtureServer } from './server';

export const BROWSERS = ['chrome', 'edge', 'firefox'] as const;
export type BrowserName = (typeof BROWSERS)[number];

const EXECUTABLES: Record<BrowserName, string> = {
  chrome: 'google-chrome',
  edge: 'microsoft-edge',
  firefox: 'firefox',
};

const VIEWPORT = { width: 1280, height: 800 };
const WAIT_MS = 10_000;

export function resolveExecutable(name: BrowserName): string {
  const path = Bun.which(EXECUTABLES[name]);
  if (!path) throw new Error(`${EXECUTABLES[name]} is not on PATH; install ${name} to run its e2e tests.`);
  return path;
}

export function browserVersion(executable: string): string {
  return Bun.spawnSync([executable, '--version']).stdout.toString().trim();
}

export interface Session {
  browser: Browser;
  extensionId: string;
  page: Page;
  /** The first page's console messages and errors, for failure reports. */
  log: string[];
}

/** Closes the browser, killing it if a wedged protocol connection keeps it from closing. */
export async function close({ browser }: Session): Promise<void> {
  const closed = browser.close().catch(() => {});
  const timeout = Bun.sleep(5000).then(() => browser.process()?.kill('SIGKILL'));
  await Promise.race([closed, timeout]);
}

export interface LaunchSettings {
  headless?: boolean;
  /** A BCP 47 tag; it sets the browser's UI language and Accept-Language. */
  lang?: string;
}

/** Launches a fresh profile with the extension installed. With a fixture server, Amazon's hosts resolve to it. */
export async function launch(
  name: BrowserName,
  executable: string,
  extensionDir: string,
  route: Pick<FixtureServer, 'port' | 'spki'> | null,
  { headless = true, lang = 'en-US' }: LaunchSettings = {},
): Promise<Session> {
  const acceptLanguages = lang.includes('-') ? `${lang},${lang.split('-')[0]}` : lang;
  const common: LaunchOptions = {
    executablePath: executable,
    headless,
    enableExtensions: true,
    defaultViewport: VIEWPORT,
    // Edge's first launches on a fresh runner have taken over 30 s; the scenario timeout still bounds a real hang.
    protocolTimeout: 90_000,
  };
  let profile: string | undefined;
  let options: LaunchOptions;
  if (name === 'firefox') {
    options = {
      ...common,
      browser: 'firefox',
      acceptInsecureCerts: route !== null,
      extraPrefsFirefox: {
        ...(route && {
          'network.dns.localDomains': HOSTS.join(','),
          'network.dns.disableIPv6': true,
          'network.socket.forcePort': `443=${route.port}`,
        }),
        // MV3 host permissions are opt-in in Firefox unless this grants them at install.
        'extensions.originControls.grantByDefault': true,
        'intl.locale.requested': lang,
        'intl.accept_languages': acceptLanguages,
      },
    };
  } else {
    // Chrome takes Accept-Language from the profile, not from --lang.
    profile = mkdtempSync(join(tmpdir(), 'shortlister-profile-'));
    mkdirSync(join(profile, 'Default'));
    writeFileSync(
      join(profile, 'Default', 'Preferences'),
      JSON.stringify({ intl: { accept_languages: acceptLanguages } }),
    );
    options = {
      ...common,
      browser: 'chrome',
      userDataDir: profile,
      // CDP's Extensions.loadUnpacked needs the pipe transport.
      pipe: true,
      // Trusting only the fixture certificate's key avoids `acceptInsecureCerts`, whose per-target CDP call can hang on extension pages.
      args: [
        ...(route
          ? [
              `--host-resolver-rules=${HOSTS.map((host) => `MAP ${host} 127.0.0.1:${route.port}`).join(',')}`,
              `--ignore-certificate-errors-spki-list=${route.spki}`,
            ]
          : []),
        `--lang=${lang}`,
      ],
    };
  }
  const browser = await puppeteer.launch(options);
  if (profile) {
    const dir = profile;
    browser.process()?.once('exit', () => rmSync(dir, { recursive: true, force: true }));
  }
  try {
    const { id: extensionId } = await browser.installExtension(extensionDir);
    const page = (await browser.pages())[0] ?? (await browser.newPage());
    const log: string[] = [];
    page.on('console', (message) => log.push(`console.${message.type()}: ${message.text()}`));
    page.on('pageerror', (error) => log.push(`pageerror: ${error instanceof Error ? error.message : String(error)}`));
    return { browser, extensionId, page, log };
  } catch (error) {
    await browser.close();
    throw error;
  }
}

export const searchUrl = (host: string, query: string, params = '') =>
  `https://${host}/s?k=${encodeURIComponent(query).replaceAll('%20', '+')}${params}`;

/** Every scenario starts here, so a content script that never ran fails loudly instead of passing vacuously. */
export async function openSearch(page: Page, url: string): Promise<void> {
  await page.goto(url, { waitUntil: 'load' });
  try {
    await page.waitForSelector('[shortlister-status-bar]', { timeout: WAIT_MS });
  } catch {
    const state = await page
      .evaluate(() => ({
        url: location.href,
        readyState: document.readyState,
        loading: document.documentElement.hasAttribute('data-shortlister-loading'),
        cards: document.querySelectorAll('[data-component-type="s-search-result"]').length,
        sifted: document.querySelectorAll('[data-shortlister-state]').length,
      }))
      .catch((error: unknown) => String(error));
    throw new Error(`content script did not run on ${url}: ${JSON.stringify(state)}`);
  }
}

export async function waitFor(page: Page | Frame, what: string, predicate: () => boolean): Promise<void> {
  try {
    await page.waitForFunction(predicate, { timeout: WAIT_MS, polling: 50 });
  } catch (error) {
    throw new Error(`timed out waiting for ${what}`, { cause: error });
  }
}

/** Scenarios start in page order with no breakdown checks; only the scenarios about those features turn them on. */
const BASELINE: Settings = {
  ...DEFAULT_SETTINGS,
  sortBy: 'amazon',
  fiveStar: { ...DEFAULT_SETTINGS.fiveStar, enabled: false },
  oneStar: { ...DEFAULT_SETTINGS.oneStar, enabled: false },
  ratingBars: false,
};

/** Writes `storage.sync` through the e2e build's bridge, which works in every browser. */
export async function setSettings(page: Page, changes: Partial<Settings>): Promise<void> {
  const json = JSON.stringify({ ...BASELINE, ...changes });
  await page.evaluate(
    (detail, timeout) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(
          () => reject(new Error('the settings bridge did not answer; is this a SHORTLISTER_E2E=1 build?')),
          timeout,
        );
        document.addEventListener(
          'shortlister:e2e-done',
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
        document.dispatchEvent(new CustomEvent('shortlister:e2e-set', { detail }));
      }),
    json,
    WAIT_MS,
  );
}

/** Opens a small search page and writes settings there, before the page under test loads. */
export async function presetSettings(page: Page, changes: Partial<Settings>): Promise<void> {
  await openSearch(page, searchUrl('www.amazon.com', 'setup'));
  await setSettings(page, changes);
}

/** Clicks the switch `change` names, or runs it. Chrome and Edge drive the real popup; Firefox can't open it over BiDi, so it falls back to the bridge. */
export async function changeSettingInPopup(
  session: Session,
  name: BrowserName,
  change: string | ((popup: Page) => Promise<void>),
  fallback: Partial<Settings>,
  searchPage: Page,
): Promise<'popup' | 'bridge'> {
  if (name === 'firefox') {
    await setSettings(searchPage, fallback);
    return 'bridge';
  }
  const popup = await session.browser.newPage();
  await popup.goto(`chrome-extension://${session.extensionId}/popup.html`);
  await (typeof change === 'string' ? clickSwitch(popup, change) : change(popup));
  await searchPage.bringToFront();
  return 'popup';
}

/** Clicks the popup's switch with this label, in the toolbar popup's page or the settings menu's frame. */
export async function clickSwitch(popup: Page | Frame, name: string): Promise<void> {
  const control = await popup.waitForFunction(
    (name) =>
      [...document.querySelectorAll<HTMLInputElement>('input[role="switch"]')].find(
        (input) => (input.getAttribute('aria-label') ?? input.labels?.[0]?.textContent)?.trim() === name,
      ) ?? null,
    { timeout: WAIT_MS, polling: 50 },
    name,
  );
  await (control as ElementHandle<HTMLInputElement>).click();
}

/** Picks an order from the menu in the bar. */
export async function pickSort(page: Page, sort: Sort): Promise<void> {
  const menu = await page.waitForSelector('[shortlister-status-bar] >>> select', { visible: true, timeout: WAIT_MS });
  await menu!.select(sort);
}

export async function clickGear(page: Page): Promise<void> {
  const gear = await page.waitForSelector('[shortlister-status-bar] >>> .gear', { visible: true, timeout: WAIT_MS });
  await gear!.click();
}

export interface MenuView {
  expanded: string | null;
  open: boolean;
  frameHeight: number;
  /** The focused element inside the bar's shadow root, by class or tag. */
  focus: string | null;
}

export function readMenu(page: Page): Promise<MenuView | null> {
  return page.evaluate(() => {
    const root = document.querySelector('[shortlister-status-bar]')?.shadowRoot;
    if (!root) return null;
    const focused = root.activeElement;
    return {
      expanded: root.querySelector('.gear')?.getAttribute('aria-expanded') ?? null,
      open: root.querySelector<HTMLElement>('.menu')?.hidden === false,
      frameHeight: root.querySelector('iframe')?.getBoundingClientRect().height ?? 0,
      focus: focused ? focused.className || focused.localName : null,
    };
  });
}

/** The settings menu's frame. Firefox's BiDi doesn't expose extension frames, so it has none. */
export async function menuFrame(page: Page): Promise<Frame> {
  for (const deadline = Date.now() + WAIT_MS; Date.now() < deadline; await Bun.sleep(50)) {
    const frame = page.frames().find((frame) => frame.url().endsWith('/popup.html'));
    if (frame) return frame;
  }
  throw new Error('timed out waiting for the settings menu frame');
}

export async function clickBarButton(page: Page, which: 'reveal' | 'pause'): Promise<void> {
  const selector =
    which === 'reveal'
      ? '[shortlister-status-bar] >>> button.reveal'
      : '[shortlister-status-bar] >>> .actions button:not(.reveal)';
  const button = await page.waitForSelector(selector, { visible: true, timeout: WAIT_MS });
  await button!.click();
}

export interface BarView {
  summary: string;
  lines: string[];
  buttons: string[];
}

export function readBar(page: Page): Promise<BarView | null> {
  return page.evaluate(() => {
    const root = document.querySelector('[shortlister-status-bar]')?.shadowRoot;
    if (!root) return null;
    const visible = (selector: string) =>
      [...root.querySelectorAll<HTMLElement>(selector)].filter((el) => !el.hidden).map((el) => el.textContent ?? '');
    return {
      summary: root.querySelector('[role="status"]')?.textContent ?? '',
      lines: visible('.text > span:not([role])'),
      buttons: root.querySelector<HTMLElement>('.actions')?.hidden ? [] : visible('button'),
    };
  });
}

export interface CardView {
  asin: string;
  state: string | null;
  displayed: boolean;
  visibility: string;
  label: { kind: string; text: string } | null;
  top: number;
  left: number;
}

export function readCards(page: Page): Promise<CardView[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.s-main-slot > [data-component-type="s-search-result"]')].map(
      (card) => {
        const style = getComputedStyle(card);
        const rect = card.getBoundingClientRect();
        const label = card.querySelector<HTMLElement>('[data-shortlister-label]');
        return {
          asin: card.dataset.asin ?? '',
          state: card.getAttribute('data-shortlister-state'),
          displayed: style.display !== 'none',
          visibility: style.visibility,
          label: label ? { kind: label.dataset.shortlisterLabel ?? '', text: label.textContent ?? '' } : null,
          top: Math.round(rect.top + scrollY),
          left: Math.round(rect.left),
        };
      },
    ),
  );
}

/** Displayed cards in reading order (rows top to bottom, then left to right). */
export function visualOrder(cards: CardView[]): string[] {
  return cards
    .filter((card) => card.displayed)
    .sort((a, b) => a.top - b.top || a.left - b.left)
    .map((card) => card.asin);
}

export interface WidgetView {
  type: string;
  state: string | null;
  displayed: boolean;
}

export function readWidgets(page: Page): Promise<WidgetView[]> {
  return page.evaluate(() =>
    [...document.querySelectorAll<HTMLElement>('.s-main-slot > :not([data-component-type="s-search-result"])')].map(
      (widget) => ({
        type: widget.dataset.componentType ?? '',
        state: widget.getAttribute('data-shortlister-state'),
        displayed: getComputedStyle(widget).display !== 'none',
      }),
    ),
  );
}

/** Compares the live page with a fresh parse of the same response, so "original" never depends on Shortlister's timing. */
export function pageMatchesOriginal(
  page: Page,
): Promise<{ slot: boolean; inlineOrders: number; shortlisterAttributes: string[] }> {
  return page.evaluate(async () => {
    const response = await fetch(location.href, { credentials: 'omit' });
    const original = new DOMParser().parseFromString(await response.text(), 'text/html');
    const live = document.querySelector('.s-main-slot');
    return {
      slot: live?.outerHTML === original.querySelector('.s-main-slot')?.outerHTML,
      inlineOrders: live?.querySelectorAll(':scope > [style*="--shortlister-order:"]').length ?? 0,
      shortlisterAttributes: [...document.querySelectorAll('*')].flatMap((el) =>
        el.getAttributeNames().filter((attribute) => attribute.startsWith('data-shortlister')),
      ),
    };
  });
}

export function popoverAsins(server: Pick<FixtureServer, 'popovers'>): string[] {
  return server.popovers.map((request) => request.asin);
}
