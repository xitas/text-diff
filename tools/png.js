'use strict';
/*
 * Reads the PNG files Playwright's screenshots make (8-bit RGB or RGBA, not
 * interlaced) into RGBA pixels, with Node's own zlib, and shrinks them, so
 * the README media script needs no extra package.
 */
const zlib = require('node:zlib');

/** PNG bytes → { width, height, data: RGBA Uint8Array }. */
function decode(buffer) {
  if (buffer.toString('latin1', 1, 4) !== 'PNG') throw new Error('Not a PNG');
  let pos = 8;
  let width = 0, height = 0, colorType = 0;
  const idat = [];
  while (pos < buffer.length) {
    const len = buffer.readUInt32BE(pos);
    const type = buffer.toString('latin1', pos + 4, pos + 8);
    const body = buffer.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = body.readUInt32BE(0);
      height = body.readUInt32BE(4);
      const depth = body[8];
      colorType = body[9];
      if (depth !== 8 || (colorType !== 2 && colorType !== 6) || body[12] !== 0) throw new Error('Unsupported PNG');
    } else if (type === 'IDAT') idat.push(body);
    else if (type === 'IEND') break;
    pos += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idat));
  const stride = width * bpp;
  const rows = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)];
    const line = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    const out = rows.subarray(y * stride, (y + 1) * stride);
    const up = y ? rows.subarray((y - 1) * stride, y * stride) : null;
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? out[i - bpp] : 0;
      const b = up ? up[i] : 0;
      const c = up && i >= bpp ? up[i - bpp] : 0;
      let v = line[i];
      if (filter === 1) v += a;
      else if (filter === 2) v += b;
      else if (filter === 3) v += (a + b) >> 1;
      else if (filter === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      out[i] = v & 255;
    }
  }
  const data = new Uint8Array(width * height * 4);
  for (let i = 0, j = 0; i < rows.length; i += bpp, j += 4) {
    data[j] = rows[i]; data[j + 1] = rows[i + 1]; data[j + 2] = rows[i + 2];
    data[j + 3] = bpp === 4 ? rows[i + 3] : 255;
  }
  return { width, height, data };
}

/**
 * RGBA pixels → the same picture `width` pixels wide, each new pixel the
 * average of the area of old pixels it covers (so text stays smooth).
 */
function shrink(img, width) {
  const scale = img.width / width;
  const height = Math.round(img.height / scale);
  const data = new Uint8Array(width * height * 4);
  const acc = new Float64Array(4);
  for (let y = 0; y < height; y++) {
    const y0 = y * scale, y1 = Math.min(img.height, y0 + scale);
    for (let x = 0; x < width; x++) {
      const x0 = x * scale, x1 = Math.min(img.width, x0 + scale);
      acc.fill(0);
      let total = 0;
      for (let sy = Math.floor(y0); sy < y1; sy++) {
        const wy = Math.min(sy + 1, y1) - Math.max(sy, y0);
        for (let sx = Math.floor(x0); sx < x1; sx++) {
          const w = wy * (Math.min(sx + 1, x1) - Math.max(sx, x0));
          const i = (sy * img.width + sx) * 4;
          acc[0] += img.data[i] * w; acc[1] += img.data[i + 1] * w; acc[2] += img.data[i + 2] * w; acc[3] += img.data[i + 3] * w;
          total += w;
        }
      }
      const o = (y * width + x) * 4;
      for (let c = 0; c < 4; c++) data[o + c] = Math.round(acc[c] / total);
    }
  }
  return { width, height, data };
}

module.exports = { decode, shrink };
