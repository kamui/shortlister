import { join } from 'node:path';
import { Resvg } from '@resvg/resvg-js';

const ROOT = join(import.meta.dir, '..');
const SOURCES = [
  { svg: 'icon-small.svg', sizes: [16, 32] },
  { svg: 'icon.svg', sizes: [48, 96, 128] },
];

for (const { svg, sizes } of SOURCES) {
  const source = await Bun.file(join(ROOT, 'assets', svg)).text();
  for (const size of sizes) {
    const png = new Resvg(source, { fitTo: { mode: 'width', value: size } }).render().asPng();
    await Bun.write(join(ROOT, 'public', 'icon', `${size}.png`), png);
  }
}
