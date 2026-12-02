import { copyFile } from 'node:fs/promises';
import { join } from 'node:path';
import { deflateSync } from 'node:zlib';
import { Resvg } from '@resvg/resvg-js';

const ROOT = join(import.meta.dir, '..');
const SOURCES = [
  { svg: 'icon-small.svg', sizes: [16, 32] },
  { svg: 'icon.svg', sizes: [48, 96, 128] },
];
// Chrome Web Store shows the 128 px icon as a tile and expects 96 px of artwork inside 16 px of transparent padding.
const PADDED = new Map([[128, 96]]);
const PROMO = { width: 440, height: 280, icon: { x: 136, y: 52, size: 172 } };

const readAsset = (svg: string) => Bun.file(join(ROOT, 'assets', svg)).text();
const render = (svg: string, width: number) => new Resvg(svg, { fitTo: { mode: 'width', value: width } }).render();

function padded(svg: string, size: number, artwork: number): string {
  const margin = ((size / artwork - 1) * 128) / 2;
  const extent = 128 + margin * 2;
  return svg.replace('viewBox="0 0 128 128"', `viewBox="${-margin} ${-margin} ${extent} ${extent}"`);
}

function chunk(type: string, data: Uint8Array): Uint8Array {
  const out = new Uint8Array(12 + data.length);
  const view = new DataView(out.buffer);
  view.setUint32(0, data.length);
  out.set(new TextEncoder().encode(type), 4);
  out.set(data, 8);
  view.setUint32(8 + data.length, Bun.hash.crc32(out.subarray(4, 8 + data.length)));
  return out;
}

// Chrome Web Store rejects promo tiles with an alpha channel, and resvg always writes one.
function rgbPng(rgba: Uint8Array, width: number, height: number): Uint8Array {
  const stride = 1 + width * 3;
  const raw = new Uint8Array(height * stride);
  for (let pixel = 0; pixel < width * height; pixel++) {
    const row = Math.floor(pixel / width);
    raw.set(rgba.subarray(pixel * 4, pixel * 4 + 3), row * stride + 1 + (pixel % width) * 3);
  }
  const header = new Uint8Array(13);
  new DataView(header.buffer).setUint32(0, width);
  new DataView(header.buffer).setUint32(4, height);
  header.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([
    new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', new Uint8Array()),
  ]);
}

for (const { svg, sizes } of SOURCES) {
  const source = await readAsset(svg);
  for (const size of sizes) {
    const artwork = PADDED.get(size);
    const input = artwork === undefined ? source : padded(source, size, artwork);
    await Bun.write(join(ROOT, 'public', 'icon', `${size}.png`), render(input, size).asPng());
  }
}

const icon = await readAsset('icon.svg');
await copyFile(join(ROOT, 'public', 'icon', '128.png'), join(ROOT, 'store', 'store-icon-128.png'));
await Bun.write(join(ROOT, 'store', 'logo-300.png'), render(icon, 300).asPng());

const { x, y, size } = PROMO.icon;
const nestedIcon = icon.replace(/<svg[^>]*>/, `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="0 0 128 128">`);
const promo = (await readAsset('promo-small.svg')).replace('</svg>', `${nestedIcon}</svg>`);
const tile = render(promo, PROMO.width);
await Bun.write(join(ROOT, 'store', 'promo-small-440x280.png'), rgbPng(tile.pixels, PROMO.width, PROMO.height));
