import { encodeMenuMessage, MENU_PORT, type MenuMessage } from '../../lib/menu-frame';

/**
 * Reports to the search page that frames this popup as its settings menu, which can't read a frame of another origin.
 * It reports over the port the content script sends, because a message posted to the page's window would show every page
 * script the extension's origin, which in Firefox carries a per-install ID.
 */
export function connectToPage(page: Window): void {
  document.documentElement.classList.add('framed');
  const onPort = (event: MessageEvent) => {
    const [port] = event.ports;
    if (event.source !== page || event.data !== MENU_PORT || !port) return;
    removeEventListener('message', onPort);
    const send = (message: MenuMessage) => port.postMessage(encodeMenuMessage(message));
    new ResizeObserver(() => send({ kind: 'height', height: Math.ceil(document.body.getBoundingClientRect().height) })).observe(
      document.body,
    );
    addEventListener('keydown', (key) => {
      if (key.key === 'Escape') send({ kind: 'close' });
    });
  };
  addEventListener('message', onPort);
}
