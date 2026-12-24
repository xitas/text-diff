'use strict';
// Writes small PDFs for tests: text at given places in Helvetica (Latin-1),
// Japanese text in a CID font that needs pdf.js's character maps, a page
// that is only an image (like a scan), and a password-protected file.
// Deterministic bytes.
//
// pdf(pages, opts): pages: [{ width, height, lines: [{ x, y, size, text,
// cjk }], image }]; y counts from the bottom, as in PDF. opts: { password }.

const esc = (s) => s.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');

function hex(s) {
  let out = '';
  for (const ch of s) out += ch.codePointAt(0).toString(16).padStart(4, '0');
  return `<${out}>`;
}

function pdf(pages, opts = {}) {
  const objs = [null, null, null];
  const add = (body) => { objs.push(body); return objs.length - 1; };
  const helv = add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  const cidDesc = add('<< /Type /FontDescriptor /FontName /HeiseiMin-W3 /Flags 6 /FontBBox [0 -141 1000 859] /ItalicAngle 0 /Ascent 859 /Descent -141 /CapHeight 709 /StemV 69 >>');
  const cid = add(`<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HeiseiMin-W3 /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> /FontDescriptor ${cidDesc} 0 R /DW 1000 >>`);
  const jp = add(`<< /Type /Font /Subtype /Type0 /BaseFont /HeiseiMin-W3 /Encoding /UniJIS-UCS2-H /DescendantFonts [${cid} 0 R] >>`);
  const img = add('<< /Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8 /Length 4 >>\nstream\n\x00\xff\xff\x00\nendstream');
  const kids = [];
  for (const p of pages) {
    const w = p.width || 612;
    const h = p.height || 792;
    let stream = '';
    if (p.image) stream += `q ${w - 72} 0 0 ${h - 72} 36 36 cm /Im1 Do Q\n`;
    for (const l of p.lines || []) {
      const s = l.cjk ? `${hex(l.text)} Tj` : `(${esc(l.text)}) Tj`;
      stream += `BT /${l.cjk ? 'F2' : 'F1'} ${l.size || 11} Tf ${l.x} ${l.y} Td ${s} ET\n`;
    }
    const content = add(`<< /Length ${Buffer.byteLength(stream, 'latin1')} >>\nstream\n${stream}endstream`);
    kids.push(add(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents ${content} 0 R /Resources << /Font << /F1 ${helv} 0 R /F2 ${jp} 0 R >> /XObject << /Im1 ${img} 0 R >> >> >>`));
  }
  objs[1] = '<< /Type /Catalog /Pages 2 0 R >>';
  objs[2] = `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(' ')}] /Count ${kids.length} >>`;
  let encrypt = '';
  if (opts.password) {
    // A standard security handler whose empty user password is wrong.
    const e = add(`<< /Filter /Standard /V 1 /R 2 /O <${'ab'.repeat(32)}> /U <${'cd'.repeat(32)}> /P -4 >>`);
    encrypt = ` /Encrypt ${e} 0 R /ID [<${'01'.repeat(16)}> <${'01'.repeat(16)}>]`;
  }
  let out = '%PDF-1.4\n%\xe2\xe3\xcf\xd3\n';
  const offsets = [];
  for (let i = 1; i < objs.length; i++) {
    offsets[i] = Buffer.byteLength(out, 'latin1');
    out += `${i} 0 obj\n${objs[i]}\nendobj\n`;
  }
  const xref = Buffer.byteLength(out, 'latin1');
  out += `xref\n0 ${objs.length}\n0000000000 65535 f \n${offsets.slice(1).map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${objs.length} /Root 1 0 R${encrypt} >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out, 'latin1');
}

// Lays out paragraphs as lines on pages, like a word processor: wrapped at
// `chars` characters, a blank line between paragraphs, a running header
// and a page number on each page, and optional headings ({ h: text }).
function document(blocks, opts = {}) {
  const chars = opts.chars || 80;
  const perPage = opts.lines || 44;
  const pages = [];
  let lines = [];
  const flush = () => { pages.push(lines); lines = []; };
  for (const b of blocks) {
    if (b.pageBreak) { flush(); continue; }
    const words = (b.h || b.p).split(' ');
    const wrapped = [];
    let cur = '';
    for (const word of words) {
      if (cur && (cur + ' ' + word).length > chars) { wrapped.push(cur); cur = word; } else cur = cur ? `${cur} ${word}` : word;
    }
    if (cur) wrapped.push(cur);
    for (const text of wrapped) {
      if (lines.length >= perPage) flush();
      lines.push({ text, size: b.h ? 16 : 11, gap: b.h ? 22 : 14 });
    }
    lines.push(null); // a blank line after each paragraph
  }
  if (lines.length) flush();
  return pdf(pages.map((ls, i) => {
    let y = 720;
    const out = [{ x: 72, y: 760, size: 9, text: opts.header || 'Master services agreement - draft' }];
    for (const l of ls) {
      if (!l) { y -= 8; continue; }
      out.push({ x: 72, y, size: l.size, text: l.text });
      y -= l.gap;
    }
    out.push({ x: 300, y: 36, size: 9, text: `Page ${i + 1} of ${pages.length}` });
    return { lines: out };
  }));
}

module.exports = { pdf, document };
