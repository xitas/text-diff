'use strict';
// The icons: made from the one source SVG by tools/make-icons.js, the
// right sizes, and the committed files exactly what the tool makes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { build, readSource } = require('../../tools/make-icons.js');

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

test('the maskable icon is full-bleed; the others have see-through corners', () => {
  const zlib = require('node:zlib');
  // The first pixel of a PNG made by the tool (no filter, RGBA).
  const corner = (name) => {
    const bytes = fs.readFileSync(path.join(DIR, name));
    const idat = bytes.indexOf('IDAT');
    const raw = zlib.inflateSync(bytes.subarray(idat + 4, idat + 4 + bytes.readUInt32BE(idat - 4)));
    return raw[4]; // alpha of the top-left pixel
  };
  assert.equal(corner('icon-512.png'), 0);
  assert.equal(corner('icon-maskable-512.png'), 255);
  assert.equal(corner('apple-touch-icon.png'), 255);
});
