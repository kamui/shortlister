/** What the popup, framed in a search page as the settings menu, tells the content script it can't see into. */
export type MenuMessage = { kind: 'height'; height: number } | { kind: 'close' };

const TAG = 'shortlister:menu';

/** Sent with the port the framed popup reports on. */
export const MENU_PORT = 'shortlister:port';

// A string, because Firefox's Xray wrappers can hide a page-compartment object's properties from content scripts.
export function encodeMenuMessage(message: MenuMessage): string {
  return TAG + JSON.stringify(message);
}

export function decodeMenuMessage(data: unknown): MenuMessage | null {
  if (typeof data !== 'string' || !data.startsWith(TAG)) return null;
  return JSON.parse(data.slice(TAG.length)) as MenuMessage;
}
