'use strict';
// Builds small Word (.docx) and OpenDocument (.odt) files from a list of
// blocks, for tests and committed fixtures. Deterministic bytes.
//
// Blocks:
//   { h: level, text }                 a heading
//   { p: text | runs }                 a paragraph; runs: [{ t }, { ins },
//                                      { del }, { fn: note text, fnBreak
//                                      (OpenDocument: a soft page break in
//                                      the note) },
//                                      { comment: text }, { tab: true },
//                                      { rendered: true } (where a page broke
//                                      when last laid out: Word's
//                                      lastRenderedPageBreak, LibreOffice's
//                                      soft-page-break)]
//   { softBreak: true }                (OpenDocument) a soft page break
//                                      between paragraphs
//   { li: text, list: 'bullet' | 'number', lvl: 0 }  a list item
//   { table: [['a', 'b'], ['c', 'd']] }
//   { pageBreak: true }
//   { p, markDeleted: true }           (Word) its paragraph mark deleted
const { zip } = require('./zip-write.js');

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const runsOf = (p) => (Array.isArray(p) ? p : [p]).map((r) => (typeof r === 'string' ? { t: r } : r));

// ---------- Word ----------

const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

// What Word adds to every run, for files as heavy as real ones (opts.heavy).
const HEAVY = ' w:rsidR="00A1B2C3" w:rsidRPr="00D4E5F6"><w:rPr><w:rFonts w:ascii="Calibri" w:eastAsia="Calibri" w:hAnsi="Calibri" w:cs="Times New Roman"/><w:color w:val="1F1F1F"/><w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-GB" w:eastAsia="en-US"/></w:rPr>';

function docx(blocks, opts = {}) {
  const notes = [];
  let comments = 0;
  const run = (r) => {
    if (r.t !== undefined) return `<w:r${opts.heavy ? HEAVY : '>'}<w:t xml:space="preserve">${esc(r.t)}</w:t></w:r>`;
    if (r.tab) return '<w:r><w:tab/></w:r>';
    if (r.rendered) return '<w:r><w:lastRenderedPageBreak/></w:r>';
    if (r.ins !== undefined) return `<w:ins w:id="9${notes.length}" w:author="A" w:date="2026-01-01T00:00:00Z"><w:r><w:t xml:space="preserve">${esc(r.ins)}</w:t></w:r></w:ins>`;
    if (r.del !== undefined) return `<w:del w:id="8${notes.length}" w:author="A" w:date="2026-01-01T00:00:00Z"><w:r><w:delText xml:space="preserve">${esc(r.del)}</w:delText></w:r></w:del>`;
    if (r.fn !== undefined) { notes.push(r.fn); return `<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="${notes.length}"/></w:r>`; }
    if (r.comment !== undefined) { comments++; return `<w:commentRangeStart w:id="${comments}"/><w:commentRangeEnd w:id="${comments}"/><w:r><w:commentReference w:id="${comments}"/></w:r>`; }
    throw new Error('bad run');
  };
  const body = blocks.map((b) => {
    if (b.h) return `<w:p><w:pPr><w:pStyle w:val="Heading${b.h}"/></w:pPr>${run({ t: b.text })}</w:p>`;
    if (b.li !== undefined) return `<w:p><w:pPr><w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${b.lvl || 0}"/><w:numId w:val="${b.list === 'number' ? 2 : 1}"/></w:numPr></w:pPr>${run({ t: b.li })}</w:p>`;
    if (b.table) {
      const rows = b.table.map((row) => `<w:tr>${row.map((c) => `<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr><w:p>${run({ t: c })}</w:p></w:tc>`).join('')}</w:tr>`).join('');
      return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/></w:tblPr>${rows}</w:tbl>`;
    }
    if (b.pageBreak) return '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    const mark = b.markDeleted ? '<w:pPr><w:rPr><w:del w:id="7" w:author="A" w:date="2026-01-01T00:00:00Z"/></w:rPr></w:pPr>' : '';
    return `<w:p>${mark}${runsOf(b.p).map(run).join('')}</w:p>`;
  }).join('');
  const files = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>' },
    { name: '_rels/.rels', data: '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>' },
    { name: 'word/document.xml', data: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="${W}" xmlns:r="${R}"><w:body>${body}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/></w:sectPr></w:body></w:document>` },
    { name: 'word/styles.xml', data: `<?xml version="1.0" encoding="UTF-8"?><w:styles xmlns:w="${W}"><w:style w:type="paragraph" w:styleId="Normal"><w:name w:val="Normal"/></w:style>${[1, 2, 3].map((n) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="${n - 1}"/></w:pPr></w:style>`).join('')}<w:style w:type="paragraph" w:styleId="ListParagraph"><w:name w:val="List Paragraph"/><w:basedOn w:val="Normal"/></w:style></w:styles>` },
    { name: 'word/numbering.xml', data: `<?xml version="1.0" encoding="UTF-8"?><w:numbering xmlns:w="${W}"><w:abstractNum w:abstractNumId="0"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="bullet"/><w:lvlText w:val="\u2022"/></w:lvl></w:abstractNum><w:abstractNum w:abstractNumId="1"><w:lvl w:ilvl="0"><w:start w:val="1"/><w:numFmt w:val="decimal"/><w:lvlText w:val="%1."/></w:lvl><w:lvl w:ilvl="1"><w:start w:val="1"/><w:numFmt w:val="lowerLetter"/><w:lvlText w:val="%2)"/></w:lvl></w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>` },
  ];
  const rels = ['<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>',
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>'];
  if (notes.length) {
    rels.push('<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>');
    files.push({ name: 'word/footnotes.xml', data: `<?xml version="1.0" encoding="UTF-8"?><w:footnotes xmlns:w="${W}"><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote><w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>${notes.map((n, i) => `<w:footnote w:id="${i + 1}"><w:p><w:r><w:footnoteRef/></w:r><w:r><w:t xml:space="preserve"> ${esc(n)}</w:t></w:r></w:p></w:footnote>`).join('')}</w:footnotes>` });
  }
  if (comments) {
    rels.push('<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/comments" Target="comments.xml"/>');
    files.push({ name: 'word/comments.xml', data: `<?xml version="1.0" encoding="UTF-8"?><w:comments xmlns:w="${W}"><w:comment w:id="1" w:author="A"><w:p><w:r><w:t>A comment</w:t></w:r></w:p></w:comment></w:comments>` });
  }
  if (opts.header) {
    rels.push('<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/header" Target="header1.xml"/>');
    files.push({ name: 'word/header1.xml', data: `<?xml version="1.0" encoding="UTF-8"?><w:hdr xmlns:w="${W}"><w:p><w:r><w:t>${esc(opts.header)}</w:t></w:r></w:p></w:hdr>` });
  }
  files.push({ name: 'word/_rels/document.xml.rels', data: `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.join('')}</Relationships>` });
  return zip(files);
}

// ---------- OpenDocument ----------

const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0"';

function odt(blocks, opts = {}) {
  const deleted = [];
  let pendingBreak = false;
  const span = (r) => {
    if (r.t !== undefined) return esc(r.t);
    if (r.tab) return '<text:tab/>';
    if (r.rendered) return '<text:soft-page-break/>';
    if (r.ins !== undefined) { deleted.push(null); return `<text:change-start text:change-id="c${deleted.length}"/>${esc(r.ins)}<text:change-end text:change-id="c${deleted.length}"/>`; }
    if (r.del !== undefined) { deleted.push(r.del); return `<text:change text:change-id="c${deleted.length}"/>`; }
    if (r.fn !== undefined) return `<text:note text:id="n1" text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body>${r.fnBreak ? '<text:soft-page-break/>' : ''}<text:p>${esc(r.fn)}</text:p></text:note-body></text:note>`;
    if (r.comment !== undefined) return `<office:annotation><text:p>${esc(r.comment)}</text:p></office:annotation>`;
    throw new Error('bad run');
  };
  const style = () => { const s = pendingBreak ? ' text:style-name="PB"' : ' text:style-name="P1"'; pendingBreak = false; return s; };
  const out = [];
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    if (b.pageBreak) { pendingBreak = true; continue; }
    if (b.softBreak) { out.push('<text:soft-page-break/>'); continue; }
    if (b.h) { out.push(`<text:h${style()} text:outline-level="${b.h}">${esc(b.text)}</text:h>`); continue; }
    if (b.li !== undefined) {
      const kind = b.list;
      const items = [];
      while (i < blocks.length && blocks[i].li !== undefined && blocks[i].list === kind) items.push(blocks[i++]);
      i--;
      out.push(`<text:list text:style-name="${kind === 'number' ? 'L2' : 'L1'}">${items.map((x) => `<text:list-item><text:p${style()}>${esc(x.li)}</text:p></text:list-item>`).join('')}</text:list>`);
      continue;
    }
    if (b.table) {
      const cols = b.table.find((r) => Array.isArray(r)).length;
      // A row given as 'softBreak' is a soft page break between rows.
      out.push(`<table:table table:name="T"><table:table-column table:number-columns-repeated="${cols}"/>${b.table.map((row) => (row === 'softBreak' ? '<text:soft-page-break/>' : `<table:table-row>${row.map((c) => `<table:table-cell><text:p>${esc(c)}</text:p></table:table-cell>`).join('')}</table:table-row>`)).join('')}</table:table>`);
      continue;
    }
    out.push(`<text:p${style()}>${runsOf(b.p).map(span).join('')}</text:p>`);
  }
  const tracked = deleted.length
    ? `<text:tracked-changes>${deleted.map((d, i) => (d === null
      ? `<text:changed-region text:id="c${i + 1}"><text:insertion><office:change-info><dc:creator xmlns:dc="http://purl.org/dc/elements/1.1/">A</dc:creator></office:change-info></text:insertion></text:changed-region>`
      : `<text:changed-region text:id="c${i + 1}"><text:deletion><office:change-info><dc:creator xmlns:dc="http://purl.org/dc/elements/1.1/">A</dc:creator></office:change-info><text:p>${esc(d)}</text:p></text:deletion></text:changed-region>`)).join('')}</text:tracked-changes>`
    : '';
  const content = `<?xml version="1.0" encoding="UTF-8"?><office:document-content ${NS} office:version="1.3"><office:automatic-styles><style:style style:name="P1" style:family="paragraph" style:parent-style-name="Standard"/><style:style style:name="PB" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:break-before="page"/></style:style><text:list-style style:name="L1"><text:list-level-style-bullet text:level="1" text:bullet-char="\u2022"/></text:list-style><text:list-style style:name="L2"><text:list-level-style-number text:level="1" style:num-format="1" style:num-suffix="."/></text:list-style></office:automatic-styles><office:body><office:text>${tracked}${out.join('')}</office:text></office:body></office:document-content>`;
  const styles = `<?xml version="1.0" encoding="UTF-8"?><office:document-styles ${NS} office:version="1.3"><office:styles><style:style style:name="Standard" style:family="paragraph"/></office:styles><office:master-styles><style:master-page style:name="Standard">${opts.header ? `<style:header><text:p>${esc(opts.header)}</text:p></style:header>` : ''}</style:master-page></office:master-styles></office:document-styles>`;
  const manifest = `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.3"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml">${opts.encrypted ? '<manifest:encryption-data manifest:checksum-type="SHA1/1K" manifest:checksum="AAAA"><manifest:algorithm manifest:algorithm-name="Blowfish CFB" manifest:initialisation-vector="AAAA"/></manifest:encryption-data>' : ''}</manifest:file-entry></manifest:manifest>`;
  return zip([
    { name: 'mimetype', data: 'application/vnd.oasis.opendocument.text', store: true },
    { name: 'content.xml', data: opts.encrypted ? Buffer.from([1, 2, 3, 4, 5, 6, 7, 8]) : content, store: !!opts.encrypted },
    { name: 'styles.xml', data: styles },
    { name: 'META-INF/manifest.xml', data: manifest },
  ]);
}

// An old-style Office file (compound file): the signature and a stream
// name, enough for the reader to tell what it is.
function ole(streamName) {
  const head = Buffer.alloc(512);
  Buffer.from([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]).copy(head);
  const dir = Buffer.alloc(128);
  Buffer.from(streamName, 'utf16le').copy(dir);
  return Buffer.concat([head, dir]);
}

module.exports = { docx, odt, ole };
