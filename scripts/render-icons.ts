import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const ROOT = join(import.meta.dir, '..');
const SOURCES = [
  { svg: 'icon-small.svg', sizes: [16, 32] },
  { svg: 'icon.svg', sizes: [48, 96, 128] },
];
// Chrome Web Store shows the 128 px icon as a tile and expects 96 px of artwork inside 16 px of transparent padding.
const PADDED = new Map([[128, 96]]);

function padded(svg: string, size: number, artwork: number): string {
  const margin = ((size / artwork - 1) * 128) / 2;
  const extent = 128 + margin * 2;
  return svg.replace('viewBox="0 0 128 128"', `viewBox="${-margin} ${-margin} ${extent} ${extent}"`);
}

for (const { svg, sizes } of SOURCES) {
  const source = await Bun.file(join(ROOT, 'assets', svg)).text();
  for (const size of sizes) {
    const artwork = PADDED.get(size);
    const input = artwork === undefined ? source : padded(source, size, artwork);
    const png = new Resvg(input, { fitTo: { mode: 'width', value: size } }).render().asPng();
    await Bun.write(join(ROOT, 'public', 'icon', `${size}.png`), png);
  }
}
