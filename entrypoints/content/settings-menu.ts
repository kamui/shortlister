import { browser } from '#imports';
import { t } from '../../lib/i18n';
import { decodeMenuMessage, MENU_PORT } from '../../lib/menu-frame';

/**
 * Drops the toolbar popup down from `gear` in a frame inside `panel`. The frame loads on first open and then stays,
 * hidden while closed, so a settings write the popup has throttled still lands after the menu closes.
 */
export function attachSettingsMenu(host: Element, gear: HTMLButtonElement, panel: HTMLElement): { close(): void } {
  let frame: HTMLIFrameElement | undefined;
  let port: MessagePort | undefined;
  let sentBack = false;
  panel.id = 'shortlister-settings';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-label', t('bar_settings_menu'));
  gear.setAttribute('aria-haspopup', 'dialog');
  gear.setAttribute('aria-controls', panel.id);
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

  // Clicks and focus inside the frame never reach this document, so any that do are outside the menu unless in the bar.
  const onOutside = (event: Event) => {
    if (!event.composedPath().includes(host)) close();
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') close();
  };

  const popupUrl = browser.runtime.getURL('/popup.html');

  const onLoad = () => {
    port?.close();
    port = undefined;
    // The popup is unreadable from here or reads as itself, so a readable document at another URL is the about:blank a
    // moved frame starts over at, or a page the page navigated it to. Sent back once, so a failing popup can't loop.
    const held = frame?.contentDocument;
    if (held && held.URL !== popupUrl && !sentBack) {
      sentBack = true;
      frame!.style.height = '';
      frame!.contentWindow!.location.replace(popupUrl);
      return;
    }
    sentBack = false;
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
      frame.contentWindow!.location.replace(popupUrl);
      frame.addEventListener('load', onLoad);
    }
    panel.hidden = false;
    gear.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', onOutside, true);
    document.addEventListener('focusin', onOutside, true);
    document.addEventListener('keydown', onKeyDown, true);
    frame.focus();
  }

  function close() {
    if (panel.hidden) return;
    panel.hidden = true;
    gear.setAttribute('aria-expanded', 'false');
    document.removeEventListener('pointerdown', onOutside, true);
    document.removeEventListener('focusin', onOutside, true);
    document.removeEventListener('keydown', onKeyDown, true);
  }

  gear.addEventListener('click', () => (panel.hidden ? open() : close()));
  return { close };
}
