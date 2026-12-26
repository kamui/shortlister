export const AMAZON_DOMAINS = [
  'amazon.com',
  'amazon.ca',
  'amazon.com.mx',
  'amazon.com.br',
  'amazon.co.uk',
  'amazon.ie',
  'amazon.de',
  'amazon.fr',
  'amazon.it',
  'amazon.es',
  'amazon.nl',
  'amazon.com.be',
  'amazon.pl',
  'amazon.se',
  'amazon.com.tr',
  'amazon.ae',
  'amazon.sa',
  'amazon.eg',
  'amazon.in',
  'amazon.co.jp',
  'amazon.sg',
  'amazon.com.au',
  'amazon.co.za',
] as const;

export function contentScriptMatches(): string[] {
  return AMAZON_DOMAINS.flatMap((domain) => [`*://*.${domain}/s*`, `*://*.${domain}/*/s*`]);
}

export function hostPermissions(): string[] {
  return AMAZON_DOMAINS.map((domain) => `*://*.${domain}/*`);
}
