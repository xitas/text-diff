'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Docs = require('../../assets/js/docs.js');
const build = require('../helpers/doc-build.js');
const { fixtures } = require('../helpers/doc-samples.js');

const DIR = path.join(__dirname, '..', 'fixtures', 'documents');
const read = (name) => new Uint8Array(fs.readFileSync(path.join(DIR, name)));
const extract = (bytes) => Docs.extract(new Uint8Array(bytes));
const shape = (doc) => doc.paragraphs.map((p) => {
  const where = p.kind === 'table' ? ` t${p.table} r${p.row} c${p.cell}` : p.kind === 'heading' || p.kind === 'list' ? ` ${p.level}` : '';
  return `${p.kind}${where}${p.marker ? ` [${p.marker}]` : ''} p${p.page} h${p.heading}: ${p.text}`;
});

const FEATURES = [
  'heading 1 p1 h0: Service agreement',
  'normal p1 h0: The Supplier provides the services listed below.',
  'list 1 [\u2022] p1 h0: Hosting',
  'list 1 [\u2022] p1 h0: Support',
  'heading 2 p1 h4: Payment',
  'list 1 [1.] p1 h4: Invoices are sent monthly.',
  'list 1 [2.] p1 h4: Payment is due in 30 days.',
  'table t1 r1 c1 p1 h4: Item',
  'table t1 r1 c2 p1 h4: Price',
  'table t1 r2 c1 p1 h4: Hosting',
  'table t1 r2 c2 p1 h4: 100',
  'heading 2 p2 h11: Term',
  'normal p2 h11: The agreement runs for two years.',
  'heading 1 p0 h13: Notes',
  'note [1] p0 h13: As described in the order form.',
];

test('the committed fixtures are what tools/make-fixtures.js makes', () => {
  for (const [name, bytes] of Object.entries(fixtures())) {
    assert.ok(Buffer.from(read(name)).equals(bytes), `${name} is out of date: run node tools/make-fixtures.js`);
    assert.ok(bytes.length < 4096, `${name} stays tiny`);
  }
});

test('Word: headings, lists, a table, a footnote, a page break, tracked changes', async () => {
  const doc = await extract(read('features.docx'));
  assert.equal(doc.format, 'docx');
  assert.equal(doc.label, 'Word document');
  assert.deepEqual(shape(doc), FEATURES);
  assert.equal(doc.pages, 2);
  assert.deepEqual(doc.notes, ['Tracked changes were read as if all were accepted.', 'Comments are not compared.', 'Headers and footers are not compared.']);
  // What is compared: one paragraph per line, markers left out.
  assert.equal(doc.text.split('\n')[2], 'Hosting');
  assert.ok(!doc.text.includes('one year'), 'deleted text is gone');
  assert.ok(!doc.text.includes('Confidential'), 'the header is left out');
  assert.ok(!doc.text.includes('Check this'), 'comments are left out');
});

test('OpenDocument reads the same document the same way', async () => {
  const odt = await extract(read('features.odt'));
  const docx = await extract(read('features.docx'));
  assert.equal(odt.format, 'odt');
  assert.equal(odt.label, 'OpenDocument text');
  assert.deepEqual(shape(odt), FEATURES);
  assert.equal(odt.text, docx.text);
  assert.deepEqual(odt.notes, docx.notes);
});

test('without page breaks, locations come from headings only', async () => {
  const doc = await extract(build.docx([{ p: 'Before any heading.' }, { h: 1, text: 'One' }, { p: 'Under one.' }, { h: 2, text: 'Two' }, { p: 'Under two.' }]));
  assert.equal(doc.pages, 0);
  assert.deepEqual(doc.paragraphs.map((p) => [p.page, p.heading]), [[0, -1], [0, 1], [0, 1], [0, 3], [0, 3]]);
});

test('Word details: nested numbering, a deleted paragraph mark, tabs and line breaks stay on one line', async () => {
  const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  const { zip } = require('../helpers/zip-write.js');
  const p = (inner, ppr = '') => `<w:p>${ppr ? `<w:pPr>${ppr}</w:pPr>` : ''}${inner}</w:p>`;
  const r = (t) => `<w:r><w:t xml:space="preserve">${t}</w:t></w:r>`;
  const num = (lvl) => `<w:numPr><w:ilvl w:val="${lvl}"/><w:numId w:val="2"/></w:numPr>`;
  const body = [
    p(r('One'), num(0)), p(r('One a'), num(1)), p(r('One b'), num(1)), p(r('Two'), num(0)), p(r('Two a'), num(1)),
    p(r('Joined'), '<w:rPr><w:del w:id="1" w:author="A" w:date="2026-01-01T00:00:00Z"/></w:rPr>'), p(r('to this.')),
    p(`${r('a')}<w:r><w:tab/></w:r>${r('b')}<w:r><w:br/></w:r>${r('c')}`),
    p(`<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${r('7')}<w:r><w:fldChar w:fldCharType="end"/></w:r>`),
    p(`<w:hyperlink r:id="x">${r('a link')}</w:hyperlink>`),
  ].join('');
  // The parts of a real file, with this body in place of its own.
  const base = build.docx([{ li: 'x', list: 'number' }]);
  const Zip = require('../../assets/js/zip.js');
  const z = Zip.open(new Uint8Array(base));
  const files = [];
  for (const name of z.names) files.push({ name, data: Buffer.from(await z.read(name)) });
  const docXml = `<w:document xmlns:w="${W}" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><w:body>${body}</w:body></w:document>`;
  const doc = await extract(zip(files.map((f) => (f.name === 'word/document.xml' ? { name: f.name, data: docXml } : f))));
  assert.deepEqual(doc.paragraphs.map((x) => `${x.marker} ${x.text}`), [
    '1. One', 'a) One a', 'b) One b', '2. Two', 'a) Two a', ' Joined to this.', ' a\tb c', ' 7', ' a link',
  ]);
  assert.deepEqual(doc.notes, ['Tracked changes were read as if all were accepted.']);
  assert.ok(!doc.text.slice(0, -1).includes('\r') && doc.text.split('\n').length === doc.paragraphs.length + 1);
});

test('refused files: old Office files, passwords, damage, ZIP bombs and other ZIPs', async () => {
  const cases = [
    ['old.doc', /old Word file \(\.doc\)/],
    ['old.xls', /Excel spreadsheet \(\.xls\)/],
    ['password.docx', /protected with a password/],
    ['password.odt', /protected with a password/],
    ['broken.docx', /is damaged/],
    ['bomb.docx', /more than it says/],
    ['bomb-declared.docx', /more than 200 MB/],
  ];
  for (const [name, why] of cases) {
    await assert.rejects(extract(read(name)), (e) => e.refused && why.test(e.message), name);
  }
  const { zip } = require('../helpers/zip-write.js');
  await assert.rejects(extract(zip([{ name: 'xl/workbook.xml', data: '<x/>' }])), /Excel workbook/);
  await assert.rejects(extract(zip([{ name: 'photo.jpg', data: 'x' }])), /ZIP archive, not a Word/);
  await assert.rejects(extract(zip([{ name: 'mimetype', data: 'application/vnd.oasis.opendocument.spreadsheet', store: true }])), /spreadsheet/);
  await assert.rejects(extract(Buffer.from('plain text')), /not a Word or OpenDocument/);
  // Broken XML inside a good archive.
  await assert.rejects(extract(zip([{ name: 'word/document.xml', data: '<w:document><w:body>' }])), /is damaged/);
  assert.equal(Docs.kind(read('old.doc')), 'ole');
  assert.equal(Docs.kind(read('features.odt')), 'zip');
  assert.equal(Docs.kind(new Uint8Array([1, 2, 3])), null);
});

test('random damage to a document never escapes as anything but a refusal', async () => {
  const good = read('features.docx');
  let seed = 11;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 150; i++) {
    const b = Buffer.from(good);
    for (let k = 0; k < 3; k++) b[Math.floor(rnd() * b.length)] = Math.floor(rnd() * 256);
    try { await extract(b); } catch (e) { assert.ok(e.refused, e.message); }
  }
});

test('Word\u2019s last-rendered page markers give the pages, and win over explicit breaks', async () => {
  const doc = await extract(build.docx([
    { h: 1, text: 'One' },
    { p: 'Text on page one.' },
    { p: [{ rendered: true }, 'Starts page two.'] },
    { p: ['Ends page two, ', { rendered: true }, 'goes on to page three.'] },
    { table: [['Cell on page three', 'x']] },
    { pageBreak: true }, // an explicit break: ignored, as the markers say more
    { p: 'Still page three by the markers.' },
  ]));
  assert.equal(doc.pageSource, 'word');
  assert.equal(doc.pages, 3);
  assert.deepEqual(doc.paragraphs.map((p) => [p.page, p.text]), [
    [1, 'One'], [1, 'Text on page one.'], [2, 'Starts page two.'], [2, 'Ends page two, goes on to page three.'],
    [3, 'Cell on page three'], [3, 'x'], [3, 'Still page three by the markers.'],
  ]);
  // Explicit breaks only: 'breaks'; neither: no pages.
  assert.equal((await extract(read('features.docx'))).pageSource, 'breaks');
  assert.equal((await extract(build.docx([{ p: 'x' }]))).pageSource, '');
  assert.equal((await extract(read('features.odt'))).pageSource, 'breaks');
});

test('LibreOffice\u2019s soft page breaks give an .odt file its pages, and win over explicit breaks', async () => {
  const doc = await extract(read('soft-breaks.odt'));
  assert.equal(doc.pageSource, 'libreoffice');
  assert.equal(doc.pages, 4);
  assert.deepEqual(doc.paragraphs.map((p) => [p.page, p.text]), [
    [1, 'Lease'], [1, 'Text on page one.'], [2, 'Starts page two.'], [2, 'Ends page two, goes on to page three.'],
    [3, 'Rent'], [3, '900'], [4, 'Deposit'], [4, '1,800'], [4, 'Still page four by the soft breaks.'],
    // The note's page isn't known; a soft break in it changes nothing.
    [0, 'Notes'], [0, 'A note.'],
  ]);
});
