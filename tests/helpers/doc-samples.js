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

function fixtures() {
  const ok = build.docx([{ p: 'Hello' }]);
  return {
    'features.docx': build.docx(FEATURES, { header: 'Confidential' }),
    'features.odt': build.odt(FEATURES, { header: 'Confidential' }),
    'contract-v1.docx': build.docx(CONTRACT_V1),
    'contract-v2.docx': build.docx(CONTRACT_V2),
    'contract-v2.odt': build.odt(CONTRACT_V2),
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

module.exports = { FEATURES, CONTRACT_V1, CONTRACT_V2, fixtures };
