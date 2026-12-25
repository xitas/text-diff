'use strict';
// Makes every icon from assets/icons/icon.svg: the favicon SVG (with a
// dark-mode version), and PNGs drawn by a small rasterizer (the mark is
// only a rounded square and round-capped bars), so the bytes are the same
// on every machine and a unit test can check them.
//
//   node tools/make-icons.js
//
// Files: favicon.svg, favicon-32.png, apple-touch-icon.png (180, square,
// as iOS rounds it), icon-192.png, icon-512.png, and icon-maskable-512.png
// (full-bleed, the mark inside the safe zone).

const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');
const Zip = require('../assets/js/zip.js');

const DIR = path.join(__dirname, '..', 'assets', 'icons');
// Dark mode: the same mark, light square and dark bars, as the header
// shows it in the dark theme. The PNG icons use it too: they can't follow
// the theme, and a light square stands out on dark home screens and
// taskbars as well as on light ones.
const DARK = { square: '#e8e8e8', bars: '#1c1c1c' };

// Reads the mark from the source SVG: the square and the bars.
function readSource(svg) {
  const rect = /<rect\b([^>]*)\/>/.exec(svg)[1];
  const p = /<path\b([^>]*)\/>/.exec(svg)[1];
  const attr = (s, n) => (new RegExp(`\\b${n}="([^"]*)"`).exec(s) || [])[1];
  const bars = [...attr(p, 'd').matchAll(/M\s*([\d.]+)[\s,]+([\d.]+)\s*h\s*([\d.]+)/g)].map((m) => ({ x: +m[1], y: +m[2], len: +m[3] }));
  return {
    size: Number(attr(rect, 'width')), radius: Number(attr(rect, 'rx')), square: attr(rect, 'fill'),
    bars, barColor: attr(p, 'stroke'), barWidth: Number(attr(p, 'stroke-width')),
  };
}

const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));

// Draws the mark on a size x size canvas. opts: { full: fill the whole
// canvas with the square's color (no rounded corners), scale: the mark's
// size as a share of the canvas }.
function render(mark, size, opts = {}) {
  const scale = opts.scale || 1;
  const unit = (size * scale) / mark.size;
  const off = (size - size * scale) / 2;
  const sq = rgb(mark.square);
  const bar = rgb(mark.barColor);
  const r = mark.radius;
  const half = mark.size / 2;
  const insideSquare = (x, y) => {
    if (opts.full) return true;
    const dx = Math.max(Math.abs(x - half) - (half - r), 0);
    const dy = Math.max(Math.abs(y - half) - (half - r), 0);
    return dx * dx + dy * dy <= r * r;
  };
  const w = mark.barWidth / 2;
  const onBar = (x, y) => mark.bars.some((b) => {
    const cx = Math.min(Math.max(x, b.x), b.x + b.len);
    return (x - cx) ** 2 + (y - b.y) ** 2 <= w * w;
  });
  const N = 4; // 4 x 4 samples a pixel
  const out = Buffer.alloc(size * size * 4);
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let a = 0;
      let rr = 0;
      let gg = 0;
      let bb = 0;
      for (let sy = 0; sy < N; sy++) {
        for (let sx = 0; sx < N; sx++) {
          // A sample in the mark's 32-unit space.
          const x = (px + (sx + 0.5) / N - off) / unit;
          const y = (py + (sy + 0.5) / N - off) / unit;
          const inMark = x >= 0 && y >= 0 && x <= mark.size && y <= mark.size;
          let c = null;
          if (inMark && onBar(x, y)) c = bar;
          else if (opts.full || (inMark && insideSquare(x, y))) c = sq;
          if (c) { a++; rr += c[0]; gg += c[1]; bb += c[2]; }
        }
      }
      const i = (py * size + px) * 4;
      if (a) {
        out[i] = Math.round(rr / a);
        out[i + 1] = Math.round(gg / a);
        out[i + 2] = Math.round(bb / a);
        out[i + 3] = Math.round((255 * a) / (N * N));
      }
    }
  }
  return out;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(Zip.crc32(body));
  return Buffer.concat([len, body, crc]);
}

// RGBA pixels to PNG bytes (no filter, deflate level 9: deterministic).
function png(pixels, size) {
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y++) pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0)),
  ]);
}

function faviconSvg(mark) {
  const d = mark.bars.map((b) => `M${b.x} ${b.y}h${b.len}`).join('');
  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${mark.size} ${mark.size}">`,
    `<style>.s{fill:${mark.square}}.b{stroke:${mark.barColor}}@media (prefers-color-scheme:dark){.s{fill:${DARK.square}}.b{stroke:${DARK.bars}}}</style>`,
    `<rect class="s" width="${mark.size}" height="${mark.size}" rx="${mark.radius}"/>`,
    `<path class="b" d="${d}" fill="none" stroke-width="${mark.barWidth}" stroke-linecap="round"/>`,
    '</svg>',
    '',
  ].join('\n');
}

function build() {
  const mark = readSource(fs.readFileSync(path.join(DIR, 'icon.svg'), 'utf8'));
  const light = { ...mark, square: DARK.square, barColor: DARK.bars };
  return {
    // The favicon SVG switches with the theme.
    'favicon.svg': Buffer.from(faviconSvg(mark)),
    'favicon-32.png': png(render(light, 32), 32),
    'apple-touch-icon.png': png(render(light, 180, { full: true }), 180),
    'icon-192.png': png(render(light, 192), 192),
    'icon-512.png': png(render(light, 512), 512),
    // Maskable: the platform crops it; the light background fills it and
    // the mark stays inside the central circle (the safe zone).
    'icon-maskable-512.png': png(render(light, 512, { full: true, scale: 0.8 }), 512),
  };
}

if (require.main === module) {
  for (const [name, bytes] of Object.entries(build())) {
    fs.writeFileSync(path.join(DIR, name), bytes);
    console.log(`${name}  ${bytes.length} bytes`);
  }
}

module.exports = { build, readSource, DARK };
