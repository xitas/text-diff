'use strict';
/*
 * A small animated GIF writer for tools/make-readme-media.js, so the README's
 * demo needs no extra package. The interface is grays plus a muted green and
 * red, so one palette of the 256 most used colors (over all frames) holds it;
 * every other color (the edges of letters) takes its nearest palette color.
 * Each frame after the first only stores the rectangle that changed, which
 * keeps the file small.
 */

const key = (r, g, b) => ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3); // 15-bit color bin

/** The 256 most used color bins over all frames, each as its average color. */
function palette(frames) {
  const count = new Float64Array(32768);
  const sum = new Float64Array(32768 * 3);
  for (const { pixels: { data } } of frames) {
    for (let i = 0; i < data.length; i += 4) {
      const k = key(data[i], data[i + 1], data[i + 2]);
      count[k]++;
      sum[k * 3] += data[i]; sum[k * 3 + 1] += data[i + 1]; sum[k * 3 + 2] += data[i + 2];
    }
  }
  const bins = [];
  for (let k = 0; k < 32768; k++) if (count[k]) bins.push(k);
  bins.sort((x, y) => count[y] - count[x] || x - y);
  const colors = bins.slice(0, 256).map((k) => [0, 1, 2].map((c) => Math.round(sum[k * 3 + c] / count[k])));
  while (colors.length < 256) colors.push([0, 0, 0]);
  return colors;
}

/** Maps RGBA pixels to palette indices, nearest color per 15-bit bin. */
function indexer(colors) {
  const cache = new Int16Array(32768).fill(-1);
  return ({ data, width, height }) => {
    const out = new Uint8Array(width * height);
    for (let i = 0, j = 0; j < out.length; i += 4, j++) {
      const k = key(data[i], data[i + 1], data[i + 2]);
      let best = cache[k];
      if (best < 0) {
        const r = ((k >> 10) << 3) + 4, g = (((k >> 5) & 31) << 3) + 4, b = ((k & 31) << 3) + 4;
        let dist = Infinity;
        for (let p = 0; p < 256; p++) {
          const [pr, pg, pb] = colors[p];
          const d = (r - pr) ** 2 + (g - pg) ** 2 + (b - pb) ** 2;
          if (d < dist) { dist = d; best = p; }
        }
        cache[k] = best;
      }
      out[j] = best;
    }
    return out;
  };
}

/** GIF's LZW compression of palette indices, as data sub-blocks. */
function lzw(indices, minCodeSize = 8) {
  const clear = 1 << minCodeSize;
  const eoi = clear + 1;
  const bytes = [];
  let acc = 0;
  let bits = 0;
  let size = minCodeSize + 1;
  const write = (code) => {
    acc |= code << bits;
    bits += size;
    while (bits >= 8) { bytes.push(acc & 255); acc >>>= 8; bits -= 8; }
  };
  let table = new Map();
  let next = eoi + 1;
  write(clear);
  let prefix = indices[0];
  for (let i = 1; i < indices.length; i++) {
    const k = indices[i];
    const id = (prefix << 8) | k;
    const found = table.get(id);
    if (found !== undefined) { prefix = found; continue; }
    write(prefix);
    if (next === 4096) {
      write(clear);
      table = new Map();
      next = eoi + 1;
      size = minCodeSize + 1;
    } else {
      if (next >= 1 << size) size++;
      table.set(id, next++);
    }
    prefix = k;
  }
  write(prefix);
  write(eoi);
  if (bits > 0) bytes.push(acc & 255);
  const blocks = [minCodeSize];
  for (let i = 0; i < bytes.length; i += 255) {
    const part = bytes.slice(i, i + 255);
    blocks.push(part.length, ...part);
  }
  blocks.push(0);
  return Buffer.from(blocks);
}

const u16 = (n) => [n & 255, (n >> 8) & 255];

/**
 * frames: [{ pixels: { data, width, height } (RGBA), delay: ms }], all the same size.
 * Returns the GIF file, looping forever.
 */
function encode(frames) {
  const { width, height } = frames[0].pixels;
  const colors = palette(frames);
  const toIndex = indexer(colors);
  const parts = [Buffer.from('GIF89a'), Buffer.from([...u16(width), ...u16(height), 0xf7, 0, 0])];
  parts.push(Buffer.from(colors.flat()));
  parts.push(Buffer.from([0x21, 0xff, 11, ...Buffer.from('NETSCAPE2.0'), 3, 1, 0, 0, 0]));
  let prev = null;
  for (const { pixels, delay } of frames) {
    const idx = toIndex(pixels);
    // The rectangle that changed since the last frame (all of it for the first).
    let x0 = 0, y0 = 0, x1 = width - 1, y1 = height - 1;
    if (prev) {
      x0 = width; y0 = height; x1 = -1; y1 = -1;
      for (let y = 0; y < height; y++) {
        for (let x = 0; x < width; x++) {
          if (idx[y * width + x] !== prev[y * width + x]) {
            if (x < x0) x0 = x; if (x > x1) x1 = x;
            if (y < y0) y0 = y; if (y > y1) y1 = y;
          }
        }
      }
      if (x1 < 0) { x0 = 0; y0 = 0; x1 = 0; y1 = 0; } // nothing changed: one pixel
    }
    const w = x1 - x0 + 1;
    const h = y1 - y0 + 1;
    const sub = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) sub.set(idx.subarray((y0 + y) * width + x0, (y0 + y) * width + x0 + w), y * w);
    // Graphic control: keep the previous frame underneath (disposal 1).
    parts.push(Buffer.from([0x21, 0xf9, 4, 0x04, ...u16(Math.round(delay / 10)), 0, 0]));
    parts.push(Buffer.from([0x2c, ...u16(x0), ...u16(y0), ...u16(w), ...u16(h), 0]));
    parts.push(lzw(sub));
    prev = idx;
  }
  parts.push(Buffer.from([0x3b]));
  return Buffer.concat(parts);
}

module.exports = { encode, lzw, palette };
