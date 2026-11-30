import assert from 'node:assert/strict';
import { FIXTURES } from './fixtures/pages';
import { openSearch, readCards, searchUrl, type BrowserName, type Session } from './harness';
import type { FixtureServer } from './server';

export interface Context {
  browser: BrowserName;
  server: FixtureServer;
  session: Session;
  /** A fresh browser and profile, for steps that must not share storage with earlier ones. */
  newSession(): Promise<Session>;
}

export interface Scenario {
  id: number;
  name: string;
  browsers?: BrowserName[];
  run(context: Context): Promise<Record<string, unknown> | void>;
}

export const SCENARIOS: Scenario[] = [
  {
    id: 0,
    name: 'Smoke: the installed extension sifts a fixture page',
    async run({ session: { page } }) {
      await openSearch(page, searchUrl(FIXTURES.rich.host, 'rich'));
      const cards = await readCards(page);
      assert.equal(cards.length, 48);
      assert.ok(cards.every((card) => card.state !== null), 'every card has data-sifter-state');
    },
  },
];
