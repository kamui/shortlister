import { encodeMenuMessage, type MenuMessage } from '../../lib/menu-frame';

/** Reports to the search page that frames this popup as its settings menu, which can't read a frame of another origin. */
export function connectToPage(page: Window): void {
  // The message carries only a height or a close request, so any origin may read it.
  const send = (message: MenuMessage) => page.postMessage(encodeMenuMessage(message), '*');
  document.documentElement.classList.add('framed');
  new ResizeObserver(() => send({ kind: 'height', height: Math.ceil(document.body.getBoundingClientRect().height) })).observe(
    document.body,
  );
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape') send({ kind: 'close' });
  });
}
