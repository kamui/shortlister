import { fakeBrowser } from 'wxt/testing/fake-browser';
import messages from '../public/_locales/en/messages.json';

const catalog: Record<string, { message: string }> = messages;
const i18n: { getMessage(key: string, substitutions?: string | string[]): string } = fakeBrowser.i18n;

i18n.getMessage = (key, substitutions = []) => {
  const values = [substitutions].flat();
  return (catalog[key]?.message ?? '').replace(/\$([1-9])/g, (_, n) => values[Number(n) - 1] ?? '');
};
