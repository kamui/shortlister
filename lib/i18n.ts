import { browser } from '#imports';

export function t(key: string, ...subs: (string | number)[]): string {
  // WXT narrows `getMessage` to the literal keys it finds in `_locales`; the shared contract takes any string.
  const i18n: { getMessage(key: string, substitutions: string[]): string } = browser.i18n;
  return i18n.getMessage(key, subs.map(String));
}
