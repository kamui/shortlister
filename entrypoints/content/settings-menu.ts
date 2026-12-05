import { browser } from '#imports';
import { t } from '../../lib/i18n';
import { decodeMenuMessage, MENU_PORT } from '../../lib/menu-frame';

/**
 * Drops the toolbar popup down from `gear` in a frame inside `panel`. The frame loads on first open and then stays,
 * hidden while closed, so a settings write the popup has throttled still lands after the menu closes. Call `dropFrame`
 * before inserting `host` again: a re-inserted frame gets a fresh about:blank document, which nothing navigates to the
 * popup and whose load would take the menu port.
 */
export function attachSettingsMenu(
  host: Element,
  gear: HTMLButtonElement,
  panel: HTMLElement,
): { close(): void; dropFrame(): void } {
  let frame: HTMLIFrameElement | undefined;
  let port: MessagePort | undefined;
  gear.setAttribute('aria-expanded', 'false');
  panel.hidden = true;

  const onMessage = (event: MessageEvent) => {
    if (!frame) return;
    const message = decodeMenuMessage(event.data);
    if (message?.kind === 'height') frame.style.height = `${message.height}px`;
    else if (message?.kind === 'close') {
      close();
      gear.focus();
    }
  };

  // Clicks inside the frame never reach this document, so any click that does is outside the menu unless it's in the bar.
  const onPointerDown = (event: Event) => {
    if (!event.composedPath().includes(host)) close();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') close();
  };

  const connect = () => {
    port?.close();
    const channel = new MessageChannel();
    port = channel.port1;
    port.onmessage = onMessage;
    // The port carries only the menu's height and close requests, so whatever document the frame holds may have it.
    frame?.contentWindow?.postMessage(MENU_PORT, '*', [channel.port2]);
  };

  function open() {
    if (!frame) {
      frame = document.createElement('iframe');
      frame.title = t('bar_settings_menu');
      panel.appendChild(frame);
      // Not `src`: Firefox hands a page the frame element (through the selection, or as a pointer event's
      // `originalTarget`), and the attribute would show it the per-install extension URL.
      frame.contentWindow!.location.replace(browser.runtime.getURL('/popup.html'));
      // After the initial about:blank document's load, which shares the page's origin, so its port goes to the popup.
      frame.addEventListener('load', connect);
    }
    panel.hidden = false;
    gear.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onPointerDown, true);
    document.addEventListener('keydown', onKeyDown, true);
    frame.focus();
  }

  function close() {
    if (panel.hidden) return;
    panel.hidden = true;
    gear.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onPointerDown, true);
    document.removeEventListener('keydown', onKeyDown, true);
  }

  function dropFrame() {
    close();
    port?.close();
    port = undefined;
    frame?.remove();
    frame = undefined;
  }

  gear.addEventListener('click', () => (panel.hidden ? open() : close()));
  return { close, dropFrame };
}
