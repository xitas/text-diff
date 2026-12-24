'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const PdfText = require('../../assets/js/pdf-text.js');
const B = require('../helpers/pdf-build.js');
const { pdfjs, cmap, loaded } = require('../helpers/pdfjs.js');

// A run of text: x from the left, y (baseline) from the top.
const run = (str, x, y, size = 11, w) => ({ str, x, y, w: w === undefined ? str.length * size * 0.5 : w, size, dir: 'ltr' });
const page = (items, width = 612, height = 792) => ({ width, height, items });
// Lines of text, one under another, at x.
const lines = (texts, { x = 72, y = 100, size = 11, pitch = 14 } = {}) => texts.map((t, i) => run(t, x, y + i * pitch, size));
const shape = (r) => r.paragraphs.map((p) => `${p.kind}${p.marker ? ` [${p.marker}]` : ''} p${p.page}: ${p.text}`);

test('lines join into paragraphs; gaps, indents and hyphens are read right', () => {
  const r = PdfText.paragraphs([page([
    ...lines(['The Supplier shall provide the services in each', 'order form with reasonable skill and care. It', 'shall keep its staff trained and well super-', 'vised.']),
    // A blank line, then a new paragraph.
    ...lines(['The Client shall pay each invoice within thirty', 'days.'], { y: 170 }),
    // A first-line indent starts a paragraph too.
    ...lines(['A third paragraph with an indent on its first'], { y: 198, x: 90 }),
    ...lines(['line, then more text.'], { y: 212 }),
  ])]);
  assert.deepEqual(shape(r), [
    'normal p1: The Supplier shall provide the services in each order form with reasonable skill and care. It shall keep its staff trained and well supervised.',
    'normal p1: The Client shall pay each invoice within thirty days.',
    'normal p1: A third paragraph with an indent on its first line, then more text.',
  ]);
});

test('runs on one line are joined with spaces only where there is a gap', () => {
  const r = PdfText.paragraphs([page([run('Pay', 72, 100, 11, 18), run('ment', 90, 100, 11, 24), run('terms', 117, 100, 11, 26)])]);
  assert.deepEqual(shape(r), ['normal p1: Payment terms']);
});

test('repeated headers, footers and page numbers go; a paragraph runs on to the next page', () => {
  const pages = [1, 2, 3].map((n) => page([
    run('ACME Ltd - Confidential', 72, 40, 9),
    ...(n === 1 ? lines(['The first page ends in the middle of a', 'sentence that goes on'], { y: 700 }) : []),
    ...(n === 2 ? lines(['on the next page and ends here.', 'Another paragraph follows.'], { y: 100, pitch: 30 }) : []),
    ...(n === 3 ? lines(['Page three text.']) : []),
    run(String(n), 300, 760, 9),
  ]));
  const r = PdfText.paragraphs(pages);
  assert.deepEqual(shape(r), [
    'normal p1: The first page ends in the middle of a sentence that goes on on the next page and ends here.',
    'normal p2: Another paragraph follows.',
    'normal p3: Page three text.',
  ]);
  assert.equal(r.dropped, 6);
});

test('two columns are read left column first; a full-width heading comes before both', () => {
  const left = lines(['Left one, the start of', 'the left column text.', 'Left two goes on here', 'and ends in this line.'], { x: 72, y: 150, pitch: 14 });
  const right = lines(['Right one, the start', 'of the right column.', 'Right two goes on and', 'ends here as well.'], { x: 330, y: 150, pitch: 14 });
  // Interleave by line, as pdf.js often gives them.
  const items = [run('A heading across both columns', 72, 110, 16)];
  for (let i = 0; i < 4; i++) items.push(right[i], left[i]);
  const r = PdfText.paragraphs([page(items)]);
  assert.deepEqual(shape(r), [
    'heading p1: A heading across both columns',
    'normal p1: Left one, the start of the left column text. Left two goes on here and ends in this line.',
    'normal p1: Right one, the start of the right column. Right two goes on and ends here as well.',
  ]);
});

test('headings by size, and list items with their markers', () => {
  const r = PdfText.paragraphs([page([
    run('Agreement', 72, 80, 20),
    run('1. Payment', 72, 110, 15),
    ...lines(['Body text in the normal size for this page.', 'More body text so the body size is clear.'], { y: 140 }),
    ...lines(['\u2022 First item', '\u2022 Second item that wraps onto', 'a second line', '2) Numbered item'], { y: 200 }),
  ])]);
  assert.deepEqual(shape(r), [
    'heading p1: Agreement',
    'heading p1: 1. Payment',
    'normal p1: Body text in the normal size for this page. More body text so the body size is clear.',
    'list [\u2022] p1: First item',
    'list [\u2022] p1: Second item that wraps onto a second line',
    'list [2)] p1: Numbered item',
  ]);
  assert.deepEqual(r.paragraphs.map((p) => p.level), [1, 2, 0, 1, 1, 1]);
  assert.deepEqual(r.paragraphs.map((p) => p.heading), [0, 1, 1, 1, 1, 1]);
});

test('right-to-left lines: glyph runs in visual order become logical text, presentation forms normal letters', () => {
  // As Chromium's PDFs give Urdu: one run per glyph, left to right on the
  // page, shaped (presentation-form) letters, Latin and numbers embedded.
  const rtl = (s, x) => ({ str: s, x, y: 100, w: 6, size: 12, dir: 'rtl' });
  const ltr = (s, x, w) => ({ str: s, x, y: 100, w, size: 12, dir: 'ltr' });
  const items = [
    ltr('.', 400.2, 2.6), ltr('(', 402.8, 3.6), ltr('USD 4', 406.4, 32.8), ltr(')', 439.2, 3.6), ltr(' ', 442.8, 4.4),
    rtl('\u06d2', 446.1), rtl('\u06c1', 452.1), ltr(' ', 460.1, 4.4), rtl('\u06d2', 463.4), rtl('\u067e', 469.4), rtl('\u0631\u0648', 475.4), ltr(' ', 488.5, 4.4),
    ltr('1,200', 491.8, 28.5), ltr(' ', 520.2, 4.4),
    rtl('\ufe96', 523.5), rtl('\ufee4', 529.5), rtl('\ufbff', 535.5), rtl('\ufed7', 541.5), ltr(' ', 551.6, 4.4), ltr(':', 554.9, 2.6), ltr('Mixed', 557.5, 32.5),
  ];
  // The page is mostly Urdu, which makes right to left the base direction.
  const urdu = [rtl('\u06d4\u06c1\u06d2', 400, 60), ltr(' ', 425, 4), rtl('\u06cc\u06c1', 430, 60), ltr(' ', 455, 4), rtl('\u0645\u0639\u0627\u06c1\u062f\u06c1', 460, 60)]
    .map((x) => ({ ...x, w: 24 }));
  const r = PdfText.paragraphs([page([...urdu, ...items.map((x) => ({ ...x, y: 160 }))])]);
  assert.deepEqual(r.paragraphs.map((p) => p.text), [
    '\u0645\u0639\u0627\u06c1\u062f\u06c1 \u06cc\u06c1 \u06d4\u06c1\u06d2',
    'Mixed: \u0642\u06cc\u0645\u062a 1,200 \u0631\u0648\u067e\u06d2 \u06c1\u06d2 (USD 4).',
  ]);
  assert.equal(PdfText.normalizeArabic('\ufefb\ufe8e'), '\u0644\u0627\u0627');
  // Hebrew inside a left-to-right line, given in visual order.
  const he = PdfText.paragraphs([page([ltr('The word', 72, 50), ltr(' ', 122, 4), { str: '\u05dd\u05d5\u05dc\u05e9', x: 126, y: 100, w: 30, size: 12, dir: 'ltr' }, ltr(' means peace.', 160, 70)])]);
  assert.deepEqual(he.paragraphs.map((p) => p.text), ['The word \u05e9\u05dc\u05d5\u05dd means peace.']);
});

// ---------- Real PDFs, read with the vendored pdf.js ----------

const extract = (bytes, hooks = {}) => PdfText.extract(pdfjs(), new Uint8Array(bytes), { cmap, ...hooks });

test('a laid-out PDF: pages kept, the running header and page numbers left out', async () => {
  const blocks = [{ h: 'Payment terms' }, { p: 'The Client shall pay each invoice within thirty days of the invoice date. Payments shall be made by bank transfer to the account named on the invoice, in the currency of the invoice.' }, { pageBreak: true }, { h: 'Termination' }, { p: 'Either party may end this agreement with three months written notice.' }];
  const doc = await extract(B.document(blocks));
  assert.equal(doc.format, 'pdf');
  assert.equal(doc.label, 'PDF document');
  assert.equal(doc.pages, 2);
  assert.equal(doc.pagesExact, true);
  assert.deepEqual(doc.paragraphs.map((p) => [p.kind, p.page, p.text]), [
    ['heading', 1, 'Payment terms'],
    ['normal', 1, 'The Client shall pay each invoice within thirty days of the invoice date. Payments shall be made by bank transfer to the account named on the invoice, in the currency of the invoice.'],
    ['heading', 2, 'Termination'],
    ['normal', 2, 'Either party may end this agreement with three months written notice.'],
  ]);
  assert.deepEqual(doc.notes, ['Page numbers are the PDF\u2019s own pages.', 'Repeated page headers, footers and page numbers are left out.']);
  assert.equal(doc.text.split('\n').length, 5);
});

test('progress after each page, and Cancel between pages', async () => {
  const blocks = Array.from({ length: 6 }, (_, i) => [{ h: `Part ${i + 1}` }, { p: 'Some text.' }, { pageBreak: true }]).flat();
  const seen = [];
  await extract(B.document(blocks), { progress: (d, t) => seen.push(`${d}/${t}`) });
  assert.deepEqual(seen, ['0/6', '1/6', '2/6', '3/6', '4/6', '5/6', '6/6']);
  let calls = 0;
  await assert.rejects(extract(B.document(blocks), { cancelled: () => ++calls > 3 }), (e) => e.cancelled === true);
});

test('Japanese text loads only the character maps it needs', async () => {
  loaded.length = 0;
  const bytes = B.pdf([{ lines: [{ x: 72, y: 700, size: 12, text: '\u65e5\u672c\u8a9e\u306e\u5951\u7d04\u66f8', cjk: true }] }]);
  const doc = await extract(bytes);
  assert.deepEqual(doc.paragraphs.map((p) => p.text), ['\u65e5\u672c\u8a9e\u306e\u5951\u7d04\u66f8']);
  assert.ok(loaded.length >= 1 && loaded.length <= 3, loaded.join());
  assert.ok(loaded.includes('UniJIS-UCS2-H'));
  // A map that can't be loaded: refused, never wrong text.
  await assert.rejects(extract(bytes, { cmap: () => Promise.reject(new Error('blocked')) }), (e) => e.refused && /text can\u2019t be read/.test(e.message));
});

test('refused PDFs: password-protected, scanned, damaged and not a PDF', async () => {
  const cases = [
    [B.pdf([{ lines: [{ x: 72, y: 700, text: 'secret' }] }], { password: true }), /protected with a password/],
    [B.pdf([{ image: true }, { image: true }]), /has no text to compare; scanned pages aren\u2019t supported/],
    [Buffer.from('%PDF-1.7\nthis is not really a PDF at all\n'), /damaged|could not be read/],
    [Buffer.from('plain text'), /is not a PDF file/],
  ];
  for (const [bytes, why] of cases) await assert.rejects(extract(bytes), (e) => e.refused && why.test(e.message), String(why));
});

test('random damage to a PDF never escapes as anything but a refusal', async () => {
  const good = B.document([{ h: 'Title' }, { p: 'Some words in a paragraph of text.' }]);
  let seed = 5;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 40; i++) {
    const b = Buffer.from(good);
    for (let k = 0; k < 4; k++) b[Math.floor(rnd() * b.length)] = Math.floor(rnd() * 256);
    try { await extract(b); } catch (e) { assert.ok(e.refused, e.message); }
  }
});

test('right to left: Urdu PDFs and Arabic Word files read exactly; one changed word is one changed word', async () => {
  const fs = require('node:fs');
  const path = require('node:path');
  const Diff = require('../../assets/js/diff.js');
  const Docs = require('../../assets/js/docs.js');
  const { URDU } = require('../helpers/doc-samples.js');
  const DIR = path.join(__dirname, '..', 'fixtures', 'documents');
  const pdf = (name) => extract(fs.readFileSync(path.join(DIR, name)));
  const docx = (name) => Docs.extract(new Uint8Array(fs.readFileSync(path.join(DIR, name))));
  const changedWords = (a, b) => {
    const res = Diff.compare(a.text, b.text);
    return res.ops.filter((op) => op.type === 'changed').flatMap((op) => op.inline.filter((p) => p.type !== 'equal').map((p) => `${p.type} ${(p.a || p.b).trim()}`));
  };
  const [u1, u1copy, u2] = await Promise.all([pdf('urdu-v1.pdf'), pdf('urdu-v1-copy.pdf'), pdf('urdu-v2.pdf')]);
  assert.deepEqual(u1.paragraphs.map((p) => p.text), URDU.v1);
  assert.ok(!/[\ufb50-\ufdff\ufe70-\ufeff]/.test(u1.text), 'no presentation forms left');
  // The same text laid out differently reads the same: no differences.
  assert.equal(u1copy.text, u1.text);
  assert.deepEqual(changedWords(u1, u2), ['removed \u062a\u06cc\u0633', 'added \u067e\u06cc\u0646\u062a\u0627\u0644\u06cc\u0633']);
  assert.equal(Diff.compare(u1.text, u2.text).stats.changed, 1);
  const [a1, a2] = await Promise.all([docx('arabic-v1.docx'), docx('arabic-v2.docx')]);
  assert.equal(Diff.compare(a1.text, (await docx('arabic-v1.docx')).text).stats.changed, 0);
  assert.deepEqual(changedWords(a1, a2), ['removed \u062b\u0644\u0627\u062b\u064a\u0646', 'added \u0633\u062a\u064a\u0646']);
});

test('a numbered heading at the top of every page is kept, not taken for a running header', async () => {
  const blocks = Array.from({ length: 3 }, (_, i) => [{ h: `Part ${i + 1}` }, { p: 'The same paragraph text on every page of this document.' }, { pageBreak: true }]).flat();
  const doc = await extract(B.document(blocks));
  assert.deepEqual(doc.paragraphs.map((p) => `${p.kind} ${p.page}: ${p.text}`), [1, 2, 3].flatMap((n) => [
    `heading ${n}: Part ${n}`, `normal ${n}: The same paragraph text on every page of this document.`,
  ]));
});
