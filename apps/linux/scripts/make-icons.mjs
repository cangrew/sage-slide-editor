// Renders the Mac app's SVG icons (apps/mac/packaging) into the PNG sizes Linux desktops use:
//   build/icons/<n>x<n>.png                      the app icon (electron-builder's linux.icon)
//   build/icons/mime/<name>-<n>.png              document icons for the .talk and .talktheme types
// The app icon is full-bleed artwork, inset to 80 % like make-icon.swift does for macOS;
// document icons already leave the page margins and fill the canvas.
//   node scripts/make-icons.mjs
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

const HERE = dirname(fileURLToPath(import.meta.url));
const SRC = join(HERE, '../../mac/packaging');
const OUT = join(HERE, '../build/icons');
const SIZES = [16, 22, 24, 32, 48, 64, 128, 256, 512, 1024];
const INSET = 0.8;

function inset(svg) {
  const open = svg.indexOf('>', svg.indexOf('<svg')) + 1;
  const close = svg.lastIndexOf('</svg>');
  const margin = (1024 * (1 - INSET)) / 2;
  return `${svg.slice(0, open)}<g transform="translate(${margin} ${margin * 1.15}) scale(${INSET})">${svg.slice(open, close)}</g></svg>`;
}

function render(svg, px, file) {
  const png = new Resvg(svg, { fitTo: { mode: 'width', value: px } }).render().asPng();
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, png);
}

const app = inset(readFileSync(join(SRC, 'AppIcon.svg'), 'utf8'));
for (const px of SIZES) render(app, px, join(OUT, `${px}x${px}.png`));
writeFileSync(join(OUT, 'scalable.svg'), app);
for (const [name, file] of [['application-x-sage-talk', 'TalkDocument.svg'], ['application-x-sage-talktheme', 'ThemeDocument.svg']]) {
  const svg = readFileSync(join(SRC, file), 'utf8');
  for (const px of SIZES.filter((s) => s <= 512)) render(svg, px, join(OUT, 'mime', `${name}-${px}.png`));
  writeFileSync(join(OUT, 'mime', `${name}.svg`), svg);
}
console.log(OUT);
