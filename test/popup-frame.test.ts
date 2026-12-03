import { afterEach, expect, test, vi } from 'vitest';
import { connectToPage } from '../entrypoints/popup/frame';
import { decodeMenuMessage } from '../lib/menu-frame';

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
  const postMessage = vi.fn<(message: unknown, targetOrigin: string) => void>();
  connectToPage({ postMessage } as unknown as Window);
  const sent = () => postMessage.mock.calls.map(([message]) => decodeMenuMessage(message));
  return { resized: () => resized!(), sent };
}

test('marks the page as framed, so the frame sets its width', () => {
  connect();
  expect(document.documentElement.classList.contains('framed')).toBe(true);
});

test('reports its height, rounded up, whenever the body resizes', () => {
  const { resized, sent } = connect();
  vi.spyOn(document.body, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 360, 537.2));
  resized();
  expect(sent()).toEqual([{ kind: 'height', height: 538 }]);
});

test('asks the page to close the menu on Escape, and on no other key', () => {
  const { sent } = connect();
  dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  expect(sent()).toEqual([{ kind: 'close' }]);
});
