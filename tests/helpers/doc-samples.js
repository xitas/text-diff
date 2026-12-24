'use strict';
// The documents behind the committed fixtures in tests/fixtures/documents,
// built by tools/make-fixtures.js. Tests read the files and compare what
// they extract with these definitions.
const { zip } = require('./zip-write.js');
const build = require('./doc-build.js');

// Every feature the readers handle: headings, lists, a table, a footnote,
// a page break, tracked changes, a comment and a header.
const FEATURES = [
  { h: 1, text: 'Service agreement' },
  { p: ['The Supplier provides the services', { fn: 'As described in the order form.' }, ' listed below.'] },
  { li: 'Hosting', list: 'bullet' },
  { li: 'Support', list: 'bullet' },
  { h: 2, text: 'Payment' },
  { li: 'Invoices are sent monthly.', list: 'number' },
  { li: 'Payment is due in 30 days.', list: 'number' },
  { table: [['Item', 'Price'], ['Hosting', '100']] },
  { pageBreak: true },
  { h: 2, text: 'Term' },
  { p: ['The agreement runs for ', { del: 'one year' }, { ins: 'two years' }, '.', { comment: 'Check this' }] },
];

// A contract in two versions, for the browser tests and screenshots.
const intro = 'This agreement is made between the Client and the Supplier and sets out the terms on which the Supplier provides its services.';
const CONTRACT_V1 = [
  { h: 1, text: 'Master services agreement' },
  { p: intro },
  { h: 2, text: '1. Services' },
  { p: 'The Supplier shall provide the services described in each order form with reasonable skill and care.' },
  { li: 'Hosting of the platform', list: 'bullet' },
  { li: 'Support during business hours', list: 'bullet' },
  { h: 2, text: '2. Fees and payment' },
  { p: 'The Client shall pay each invoice within thirty days of the invoice date.' },
  { table: [['Service', 'Monthly fee'], ['Hosting', '1,000'], ['Support', '500']] },
  { pageBreak: true },
  { h: 2, text: '3. Confidentiality' },
  { p: 'Each party shall keep the confidential information of the other party secret and use it only for this agreement.' },
  { h: 2, text: '4. Term and termination' },
  { p: 'This agreement starts on the effective date and continues for one year.' },
  { p: 'Either party may end this agreement with three months written notice.' },
];
const CONTRACT_V2 = [
  { h: 1, text: 'Master services agreement' },
  { p: intro },
  { h: 2, text: '1. Services' },
  { p: 'The Supplier shall provide the services described in each order form with reasonable skill and care.' },
  { li: 'Hosting of the platform', list: 'bullet' },
  { li: 'Support during business hours', list: 'bullet' },
  { li: 'Monthly security reports', list: 'bullet' },
  { h: 2, text: '2. Fees and payment' },
  { p: 'The Client shall pay each invoice within forty-five days of the invoice date.' },
  { table: [['Service', 'Monthly fee'], ['Hosting', '1,200'], ['Support', '500']] },
  { pageBreak: true },
  { h: 2, text: '3. Confidentiality' },
  { p: 'Each party shall keep the confidential information of the other party secret and use it only for this agreement.' },
  { h: 2, text: '4. Term and termination' },
  { p: 'This agreement starts on the effective date and continues for two years.' },
];

// Right-to-left text: an Urdu contract (as PDFs, made by
// tools/make-pdf-fixtures.js) and an Arabic one (as Word files). Version 2
// changes one word: thirty days becomes forty-five (Urdu) or sixty
// (Arabic) days.
const URDU = {
  v1: ['\u0645\u0639\u0627\u06c1\u062f\u06c1', '\u06cc\u06c1 \u0645\u0639\u0627\u06c1\u062f\u06c1 \u062f\u0648 \u0641\u0631\u06cc\u0642\u0648\u06ba \u06a9\u06d2 \u062f\u0631\u0645\u06cc\u0627\u0646 \u06c1\u06d2\u06d4', '\u0627\u062f\u0627\u0626\u06cc\u06af\u06cc \u062a\u06cc\u0633 \u062f\u0646 \u0645\u06cc\u06ba \u06a9\u06cc \u062c\u0627\u0626\u06d2 \u06af\u06cc\u06d4'],
};
URDU.v2 = [URDU.v1[0], URDU.v1[1], URDU.v1[2].replace('\u062a\u06cc\u0633', '\u067e\u06cc\u0646\u062a\u0627\u0644\u06cc\u0633')];
const ARABIC = {
  v1: [{ h: 1, text: '\u0627\u0644\u0639\u0642\u062f' }, { p: '\u064a\u062a\u0645 \u062f\u0641\u0639 \u0643\u0644 \u0641\u0627\u062a\u0648\u0631\u0629 \u062e\u0644\u0627\u0644 \u062b\u0644\u0627\u062b\u064a\u0646 \u064a\u0648\u0645\u0627.' }, { p: '\u064a\u062c\u0648\u0632 \u0644\u0623\u064a \u0637\u0631\u0641 \u0625\u0646\u0647\u0627\u0621 \u0647\u0630\u0627 \u0627\u0644\u0639\u0642\u062f.' }],
};
ARABIC.v2 = ARABIC.v1.map((b, i) => (i === 1 ? { p: b.p.replace('\u062b\u0644\u0627\u062b\u064a\u0646', '\u0633\u062a\u064a\u0646') } : b));

// LibreOffice's soft page breaks (where pages broke when it last laid the
// file out): between paragraphs, inside one, between table rows, and in a
// footnote (which must not count), with an explicit break they win over.
const SOFT_BREAKS = [
  { h: 1, text: 'Lease' },
  { p: ['Text on page one.', { fn: 'A note.', fnBreak: true }] },
  { softBreak: true },
  { p: 'Starts page two.' },
  { p: ['Ends page two, ', { rendered: true }, 'goes on to page three.'] },
  { table: [['Rent', '900'], 'softBreak', ['Deposit', '1,800']] },
  { pageBreak: true },
  { p: 'Still page four by the soft breaks.' },
];

function fixtures() {
  const ok = build.docx([{ p: 'Hello' }]);
  return {
    'features.docx': build.docx(FEATURES, { header: 'Confidential' }),
    'features.odt': build.odt(FEATURES, { header: 'Confidential' }),
    'contract-v1.docx': build.docx(CONTRACT_V1),
    'contract-v2.docx': build.docx(CONTRACT_V2),
    'contract-v2.odt': build.odt(CONTRACT_V2),
    'soft-breaks.odt': build.odt(SOFT_BREAKS),
    'arabic-v1.docx': build.docx(ARABIC.v1),
    'arabic-v2.docx': build.docx(ARABIC.v2),
    'password.docx': build.ole('EncryptedPackage'),
    'password.odt': build.odt([{ p: 'secret' }], { encrypted: true }),
    'old.doc': build.ole('WordDocument'),
    'old.xls': build.ole('Workbook'),
    // Cut in the middle: the list of contents at the end is gone.
    'broken.docx': ok.subarray(0, Math.floor(ok.length / 2)),
    // Claims a tiny size but unpacks to 1 MB of zeros.
    'bomb.docx': zip([
      { name: '[Content_Types].xml', data: '<Types/>' },
      { name: 'word/document.xml', data: Buffer.alloc(1024 * 1024, 0x20), lieSize: 100 },
    ]),
    // Honest headers that add up to more than 200 MB.
    'bomb-declared.docx': zip([
      { name: 'a.xml', data: 'x', lieSize: 150 * 1024 * 1024 },
      { name: 'b.xml', data: 'y', lieSize: 150 * 1024 * 1024 },
    ]),
  };
}

module.exports = { FEATURES, CONTRACT_V1, CONTRACT_V2, URDU, ARABIC, SOFT_BREAKS, fixtures };
