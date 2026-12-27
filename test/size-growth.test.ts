import { expect, test } from 'vitest';
import { compareSizes } from '../scripts/size-growth';

const KB = 1024;

function grow(from: number, to: number) {
  return compareSizes([{ item: 'Content-script JS', bytes: from }], [{ item: 'Content-script JS', bytes: to }])[0]!;
}

test('a large file may grow by 5%', () => {
  expect(grow(30 * KB, 30 * KB * 1.04).over).toBe(false);
  expect(grow(30 * KB, 30 * KB * 1.05)).toMatchObject({ change: 1536, allowed: 1536, over: false });
  expect(grow(30 * KB, 30 * KB * 1.05 + 1).over).toBe(true);
  expect(grow(30 * KB, 30 * KB * 1.06).over).toBe(true);
});

test('a small file may grow by 512 bytes', () => {
  expect(grow(1500, 1800).over).toBe(false);
  expect(grow(1500, 2012)).toMatchObject({ change: 512, allowed: 512, over: false });
  expect(grow(1500, 2013).over).toBe(true);
});

test('a file may shrink by any amount', () => {
  expect(grow(30 * KB, 10 * KB)).toMatchObject({ change: -20 * KB, over: false });
});

test('each item has its own allowance', () => {
  const baseline = [
    { item: 'Content-script JS', bytes: 30 * KB },
    { item: 'Popup JS + CSS', bytes: 42 * KB },
  ];
  const current = [
    { item: 'Popup JS + CSS', bytes: 45 * KB },
    { item: 'Extension zip', bytes: 90 * KB },
    { item: 'Content-script JS', bytes: 20 * KB },
  ];
  expect(compareSizes(baseline, current).map(({ item, over }) => [item, over])).toEqual([
    ['Content-script JS', false],
    ['Popup JS + CSS', true],
  ]);
});

test('a missing item is an error, not a pass', () => {
  expect(() => compareSizes([{ item: 'Content CSS', bytes: 1500 }], [])).toThrow('no current size for Content CSS');
});
