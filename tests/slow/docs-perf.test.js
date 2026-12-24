'use strict';
// A 50-page Word and OpenDocument file (2,000 paragraphs, about 25,000
// words, with headings, lists, tables, page breaks and footnotes, and the
// run formatting real files carry) must be read in under a second.
const test = require('node:test');
const assert = require('node:assert/strict');
const Docs = require('../../assets/js/docs.js');
const build = require('../helpers/doc-build.js');
const B = require('../helpers/bench-texts.js');

function blocks50() {
  const paras = B.document50().a.trim().split('\n');
  const out = [];
  paras.forEach((p, i) => {
    if (i % 40 === 0) {
      if (i) out.push({ pageBreak: true });
      out.push({ h: 1 + ((i / 40) % 2), text: `Section ${i / 40 + 1}` });
    }
    if (i % 100 === 50) out.push({ table: [['Item', 'Amount', 'Note'], ['First', '10', p.slice(0, 20)], ['Second', '20', 'none']] });
    const words = p.split(' ');
    const cut = Math.ceil(words.length / 3);
    // Real paragraphs are split into several runs.
    const runs = [words.slice(0, cut).join(' ') + ' ', words.slice(cut, 2 * cut).join(' ') + ' ', words.slice(2 * cut).join(' ')];
    if (i % 15 === 7) out.push({ li: p, list: i % 2 ? 'bullet' : 'number' });
    else if (i % 97 === 3) out.push({ p: [...runs, { fn: `Footnote for paragraph ${i}.` }] });
    else out.push({ p: runs });
  });
  return out;
}

for (const [label, make] of [['Word', (b) => build.docx(b, { heavy: true })], ['OpenDocument', (b) => build.odt(b)]]) {
  test(`a 50-page ${label} file is read in under a second`, { timeout: 120000 }, async (t) => {
    const bytes = new Uint8Array(make(blocks50()));
    await Docs.extract(bytes); // warm up the engine once
    const t0 = performance.now();
    const doc = await Docs.extract(bytes);
    const ms = performance.now() - t0;
    const words = doc.text.split(/\s+/).filter(Boolean).length;
    t.diagnostic(`${ms.toFixed(0)} ms, ${(bytes.length / 1024).toFixed(0)} KB file, ${doc.paragraphs.length} paragraphs, ${words} words, ${doc.pages} pages`);
    assert.equal(doc.pages, 50);
    assert.ok(words > 20000);
    assert.ok(ms < 1000, `took ${ms.toFixed(0)} ms`);
  });
}

test('a 50-page text PDF is read in under 3 seconds, with progress per page', { timeout: 120000 }, async (t) => {
  const PdfText = require('../../assets/js/pdf-text.js');
  const PDF = require('../helpers/pdf-build.js');
  const { pdfjs, cmap } = require('../helpers/pdfjs.js');
  const paras = B.document50().a.trim().split('\n');
  // As many paragraphs (with a heading every 20) as fill 50 pages.
  const make = (n) => PDF.document(paras.slice(0, n).flatMap((p, i) => (i % 20 === 0 ? [{ h: `Section ${i / 20 + 1}` }, { p }] : [{ p }])));
  const pagesOf = (bytes) => Number(/\/Count (\d+)/.exec(bytes.toString('latin1'))[1]);
  let n = 900;
  while (pagesOf(make(n)) > 50) n -= 10;
  while (pagesOf(make(n + 1)) <= 50) n += 1;
  const bytes = new Uint8Array(make(n));
  const lib = pdfjs();
  await PdfText.extract(lib, bytes, { cmap }); // warm up once
  const seen = [];
  const t0 = performance.now();
  const doc = await PdfText.extract(lib, bytes, { cmap, progress: (d) => seen.push(d) });
  const ms = performance.now() - t0;
  const words = doc.text.split(/\s+/).filter(Boolean).length;
  t.diagnostic(`${ms.toFixed(0)} ms, ${(bytes.length / 1024).toFixed(0)} KB, ${doc.paragraphs.length} paragraphs, ${words} words, ${doc.pages} pages`);
  assert.equal(doc.pages, 50);
  assert.equal(seen.length, 51);
  assert.ok(words > 10000);
  assert.ok(ms < 3000, `took ${ms.toFixed(0)} ms`);
});
