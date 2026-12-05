import { afterEach, expect, test, vi } from 'vitest';
import { connectToPage } from '../entrypoints/popup/frame';
import { decodeMenuMessage, MENU_PORT } from '../lib/menu-frame';

afterEach(() => {
  vi.unstubAllGlobals();
  document.documentElement.className = '';
});

function connect() {
  let resized: (() => void) | undefined;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        resized = callback;
      }
      observe() {}
    },
  );
  const page = {} as Window;
  const postMessage = vi.fn<(message: unknown) => void>();
  connectToPage(page);
  const handPort = (source: object = page, data: unknown = MENU_PORT) =>
    dispatchEvent(
      new MessageEvent('message', { data, source: source as Window, ports: [{ postMessage } as unknown as MessagePort] }),
    );
  const sent = () => postMessage.mock.calls.map(([message]) => decodeMenuMessage(message));
  return { handPort, resized: () => resized!(), sent, observing: () => resized !== undefined };
}

test('marks the page as framed, so the frame sets its width', () => {
  connect();
  expect(document.documentElement.classList.contains('framed')).toBe(true);
});

test('reports nothing until the page hands it a port, and only the port the page sends', () => {
  const { handPort, sent, observing } = connect();
  handPort({});
  handPort(undefined, 'shortlister:other');
  dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(observing()).toBe(false);
  expect(sent()).toEqual([]);

  handPort();
  expect(observing()).toBe(true);
});

test('reports its height, rounded up, whenever the body resizes', () => {
  const { handPort, resized, sent } = connect();
  handPort();
  vi.spyOn(document.body, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 360, 537.2));
  resized();
  expect(sent()).toEqual([{ kind: 'height', height: 538 }]);
});

test('asks the page to close the menu on Escape, and on no other key', () => {
  const { handPort, sent } = connect();
  handPort();
  dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(sent()).toEqual([{ kind: 'close' }]);
});
