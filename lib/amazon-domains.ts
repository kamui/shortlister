// Endings only: the content script ships this list, and its size is limited (scripts/check-size.ts).
export const AMAZON_DOMAINS = [
  'com', 'ca', 'com.mx', 'com.br', 'co.uk', 'ie', 'de', 'fr', 'it', 'es', 'nl', 'com.be',
  'pl', 'se', 'com.tr', 'ae', 'sa', 'eg', 'in', 'co.jp', 'sg', 'com.au', 'co.za',
].map((ending) => `amazon.${ending}`);

export function contentScriptMatches(): string[] {
  return AMAZON_DOMAINS.flatMap((domain) => [`*://*.${domain}/s*`, `*://*.${domain}/*/s*`]);
}

export function hostPermissions(): string[] {
  return AMAZON_DOMAINS.map((domain) => `*://*.${domain}/*`);
}
