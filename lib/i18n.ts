import { browser } from '#imports';

// The messages follow the browser's locale, not the page's, so the numbers do too.
export const countFormat = /* @__PURE__ */ new Intl.NumberFormat();
export const starFormat = /* @__PURE__ */ new Intl.NumberFormat(undefined, {
  minimumFractionDigits: 1,
  maximumFractionDigits: 1,
});

export function t(key: string, ...subs: (string | number)[]): string {
  // WXT narrows `getMessage` to the literal keys it finds in `_locales`; the shared contract takes any string.
  const i18n: { getMessage(key: string, substitutions: string[]): string } = browser.i18n;
  return i18n.getMessage(key, subs.map(String));
}
