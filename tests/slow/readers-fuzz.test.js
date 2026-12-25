'use strict';
// Long random-damage runs for every reader of untrusted input: ZIP, XML,
// Word and OpenDocument files, PDFs and share links. Each must refuse
// cleanly, never crash, hang or escape with another error. (npm test has a
// short sample of each.)
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Zip = require('../../assets/js/zip.js');
const Xml = require('../../assets/js/xml.js');
const Docs = require('../../assets/js/docs.js');
const Share = require('../../assets/js/share.js');
const PdfText = require('../../assets/js/pdf-text.js');
const B = require('../helpers/pdf-build.js');
const { pdfjs, cmap } = require('../helpers/pdfjs.js');
const { rng } = require('../helpers/random.js');

const DIR = path.join(__dirname, '..', 'fixtures', 'documents');
const damage = (r, bytes, max) => {
  const b = Buffer.from(bytes);
  for (let k = 0; k < 1 + Math.floor(r() * max); k++) b[Math.floor(r() * b.length)] = Math.floor(r() * 256);
  return r() < 0.1 ? b.subarray(0, Math.floor(r() * b.length)) : b;
};

test('XML: 20,000 damaged documents', { timeout: 120000 }, () => {
  const xml = '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t xml:space="preserve">Hello &amp; welcome</w:t></w:r></w:p><w:tbl><w:tr><w:tc><w:p/></w:tc></w:tr></w:tbl></w:body></w:document>';
  const r = rng(101);
  for (let i = 0; i < 20000; i++) {
    const chars = [...xml];
    for (let k = 0; k < 1 + Math.floor(r() * 4); k++) chars[Math.floor(r() * chars.length)] = '<>&"/=;a!?[] '[Math.floor(r() * 13)];
    try { Xml.parse(chars.join('')); } catch (e) { assert.match(e.message, /^The XML is damaged/); }
  }
});

test('ZIP: 3,000 damaged archives', { timeout: 120000 }, async () => {
  const good = fs.readFileSync(path.join(DIR, 'features.odt'));
  const r = rng(102);
  for (let i = 0; i < 3000; i++) {
    try {
      const z = Zip.open(new Uint8Array(damage(r, good, 6)));
      for (const n of z.names) await z.read(n).catch((e) => assert.ok(e.reason, e.message));
    } catch (e) {
      assert.ok(e.reason, e.message);
    }
  }
});

test('Word and OpenDocument: 1,500 damaged files', { timeout: 120000 }, async () => {
  const files = ['features.docx', 'features.odt', 'contract-v1.docx', 'soft-breaks.odt'].map((f) => fs.readFileSync(path.join(DIR, f)));
  const r = rng(103);
  for (let i = 0; i < 1500; i++) {
    try { await Docs.extract(new Uint8Array(damage(r, files[i % files.length], 5))); } catch (e) { assert.ok(e.refused, e.message); }
  }
});

test('PDF: 300 damaged files', { timeout: 120000 }, async () => {
  const files = [B.document([{ h: 'Title' }, { p: 'Some words in a paragraph of text.' }, { pageBreak: true }, { p: 'More.' }]), fs.readFileSync(path.join(DIR, 'urdu-v1.pdf'))];
  const r = rng(104);
  for (let i = 0; i < 300; i++) {
    try { await PdfText.extract(pdfjs(), new Uint8Array(damage(r, files[i % 2], 6)), { cmap }); } catch (e) { assert.ok(e.refused, e.message); }
  }
});

test('share links: 5,000 damaged links', { timeout: 120000 }, async () => {
  const good = await Share.encode({ a: 'Original text\n'.repeat(20), b: 'Changed text\n'.repeat(20), nameA: 'a.txt', nameB: 'b.txt', options: {} });
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_+/=%';
  const r = rng(105);
  for (let i = 0; i < 5000; i++) {
    const chars = [...good];
    for (let k = 0; k < 1 + Math.floor(r() * 4); k++) chars[Math.floor(r() * chars.length)] = alphabet[Math.floor(r() * alphabet.length)];
    try { await Share.decode(chars.join('')); } catch (e) { assert.ok(['format', 'size', 'checksum', 'content'].includes(e.reason), e.message); }
  }
});
