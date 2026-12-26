import { fakeBrowser } from 'wxt/testing/fake-browser';
import messages from '../public/_locales/en/messages.json';

const catalog: Record<string, { message: string }> = messages;
const i18n: { getMessage(key: string, substitutions?: string | string[]): string } = fakeBrowser.i18n;

i18n.getMessage = (key, substitutions = []) => {
  const entry = catalog[key];
  if (!entry) throw new Error(`Unknown i18n key "${key}"; add it to public/_locales/en/messages.json`);
  const values = [substitutions].flat();
  return entry.message.replace(/\$([1-9])/g, (_, n) => values[Number(n) - 1] ?? '');
};

// Release builds close the status bar's shadow root, and the tests read it.
const attachShadow = Element.prototype.attachShadow;
Element.prototype.attachShadow = function (init) {
  return attachShadow.call(this, { ...init, mode: 'open' });
};

// happy-dom has no reflected ARIA properties besides `role`.
for (const [property, attribute] of [
  ['ariaLabel', 'aria-label'],
  ['ariaExpanded', 'aria-expanded'],
  ['ariaHasPopup', 'aria-haspopup'],
] as const) {
  Object.defineProperty(Element.prototype, property, {
    get(this: Element) {
      return this.getAttribute(attribute);
    },
    set(this: Element, value: string) {
      this.setAttribute(attribute, value);
    },
  });
}
