'use strict';
// The icons: made from the one source SVG by tools/make-icons.js, the
// right sizes, and the committed files exactly what the tool makes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build, readSource, DARK } = require('../../tools/make-icons.js');

const DIR = path.join(__dirname, '..', '..', 'assets', 'icons');
const SIZES = { 'favicon-32.png': 32, 'apple-touch-icon.png': 180, 'icon-192.png': 192, 'icon-512.png': 512, 'icon-maskable-512.png': 512 };

// Width, height and colour type from a PNG's header.
function pngInfo(bytes) {
  assert.deepEqual([...bytes.subarray(0, 8)], [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20), type: bytes[25] };
}

test('the committed icons are what tools/make-icons.js makes', () => {
  const files = build();
  assert.deepEqual(Object.keys(files).sort(), ['apple-touch-icon.png', 'favicon-32.png', 'favicon.svg', 'icon-192.png', 'icon-512.png', 'icon-maskable-512.png']);
  for (const [name, bytes] of Object.entries(files)) {
    assert.ok(fs.readFileSync(path.join(DIR, name)).equals(bytes), `${name} is out of date: run node tools/make-icons.js`);
  }
});

test('sizes, and monochrome: only the square\u2019s and the bars\u2019 grays', () => {
  for (const [name, size] of Object.entries(SIZES)) {
    const info = pngInfo(fs.readFileSync(path.join(DIR, name)));
    assert.deepEqual([info.width, info.height, info.type], [size, size, 6], name);
  }
  const mark = readSource(fs.readFileSync(path.join(DIR, 'icon.svg'), 'utf8'));
  assert.deepEqual([mark.size, mark.radius, mark.bars.length], [32, 8, 5]);
  for (const c of [mark.square, mark.barColor]) {
    const [r, g, b] = [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
    assert.ok(r === g && g === b && r > 0 && r < 255, `${c} is a gray, never pure black or white`);
  }
  // The SVG favicon has a dark-mode version.
  assert.match(fs.readFileSync(path.join(DIR, 'favicon.svg'), 'utf8'), /@media \(prefers-color-scheme:dark\)/);
});

// A pixel of a PNG made by the tool (no filter, RGBA): [r, g, b, a].
function pixel(name, x, y) {
  const zlib = require('node:zlib');
  const bytes = fs.readFileSync(path.join(DIR, name));
  const size = bytes.readUInt32BE(16);
  const idat = bytes.indexOf('IDAT');
  const raw = zlib.inflateSync(bytes.subarray(idat + 4, idat + 4 + bytes.readUInt32BE(idat - 4)));
  const i = y * (size * 4 + 1) + 1 + x * 4;
  return [...raw.subarray(i, i + 4)];
}

test('the maskable icon is full-bleed; the others have see-through corners', () => {
  assert.equal(pixel('icon-512.png', 0, 0)[3], 0);
  assert.equal(pixel('icon-maskable-512.png', 0, 0)[3], 255);
  assert.equal(pixel('apple-touch-icon.png', 0, 0)[3], 255);
});

test('the PNG icons are a light square with dark bars; the favicon SVG follows the theme', () => {
  const hex = (p) => '#' + p.slice(0, 3).map((v) => v.toString(16).padStart(2, '0')).join('');
  for (const [name, size] of Object.entries(SIZES)) {
    // A spot in the square (below the bars), and one on the middle bar.
    assert.equal(hex(pixel(name, Math.round(size / 2), Math.round(size * 0.88))), DARK.square, `${name} square`);
    assert.equal(hex(pixel(name, Math.round(size / 2), Math.round(size / 2))), DARK.bars, `${name} bar`);
  }
  const svg = fs.readFileSync(path.join(DIR, 'favicon.svg'), 'utf8');
  assert.match(svg, /\.s\{fill:#222222\}\.b\{stroke:#f2f2f2\}@media \(prefers-color-scheme:dark\)\{\.s\{fill:#e8e8e8\}\.b\{stroke:#1c1c1c\}\}/);
});
