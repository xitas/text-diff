'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Diff = require('../../assets/js/diff.js');
const Rows = require('../../assets/js/rows.js');
const Report = require('../../assets/js/report.js');

const css = fs.readFileSync(path.join(__dirname, '..', '..', 'assets', 'css', 'style.css'), 'utf8');
function themeBlock(theme) {
  const i = css.indexOf(`:root[data-theme="${theme}"]`);
  const body = css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i));
  return Object.fromEntries([...body.matchAll(/--([a-z-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
}

function model(a, b, view, extra = {}) {
  const result = Diff.compare(a, b);
  return {
    nameA: 'old.txt', nameB: 'new.txt', date: '24 December 2026', summary: Rows.summary(result, a, b).text,
    options: 'Comparing exactly', counters: Rows.counters(result.stats), view, layout: Rows.layout(result, view, { context: 1 }),
    result, detail: 'words', docs: null, theme: 'dark', scope: 'Full text', ...extra,
  };
}

test('the report uses the page\u2019s own colors, in both themes', () => {
  for (const theme of ['dark', 'light']) {
    const page = themeBlock(theme);
    for (const [k, v] of Object.entries(Report.PALETTES[theme])) assert.equal(v, page[k], `${theme} --${k}`);
  }
});

test('every view, with each change kept together and the counts on top', () => {
  const a = 'same\nthe quick fox\nold only\nend\n' + 'filler\n'.repeat(6) + 'last old\n';
  const b = 'same\nthe slow fox\nend\n' + 'filler\n'.repeat(6) + 'last new\nadded\n';
  for (const view of ['split', 'inline', 'changes', 'redline']) {
    const m = model(a, b, view);
    const html = Report.html(m);
    const groups = (html.match(/class="change"/g) || []).length;
    assert.equal(groups, m.layout.changes.length, view);
    assert.match(html, /<del>quick<\/del>/, view);
    assert.match(html, /<ins>slow<\/ins>/, view);
    assert.match(html, /class="counts"><span class="added"/);
  }
  assert.match(Report.html(model(a, b, 'changes')), /\u22ef 5 unchanged lines/);
  assert.match(Report.html(model(a, b, 'split')), /class="filler"/);
});

test('text is always escaped; the file holds no scripts and loads nothing', () => {
  const evil = '<script>alert(1)</script> & "quotes" \'single\' <img src=x onerror=alert(2)>';
  const m = model(`${evil}\nsame\n`, `${evil} more\nsame\n`, 'split', { nameA: '<b>a</b>.txt', nameB: 'b"x.txt', date: '<i>now</i>' });
  const html = Report.html(m);
  assert.ok(!/<script/i.test(html), 'no script element');
  assert.ok(!/<img/i.test(html), 'no image element');
  assert.ok(!/<[^>]*\son[a-z]+=/i.test(html), 'no event handler attributes in any tag');
  assert.ok(html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(html.includes('&lt;b&gt;a&lt;/b&gt;.txt'));
  assert.ok(html.includes('b&quot;x.txt'));
  assert.match(html, /<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'">/);
  assert.ok(!/https?:\/\//.test(html), 'no URLs');
  // Prints in light colors, keeping each change on one page.
  assert.match(html, /@media print\{:root\{--bg:#f2f2f2;/);
  assert.match(html, /break-inside:avoid/);
});

test('Redline for documents: headings, list markers and table cells keep their kind', () => {
  const a = 'Title\nFirst item\nCell text\n';
  const b = 'Title\nFirst item here\nCell text\n';
  const meta = (texts) => texts.map((text, i) => [{ text, kind: 'heading', level: 1 }, { text, kind: 'list', level: 1, marker: '1.' }, { text, kind: 'table', row: 2, cell: 3 }][i]);
  const result = Diff.compare(a, b);
  const m = model(a, b, 'redline', { layout: Rows.layout(result, 'redline', { lines: true, context: 5 }), result, docs: { a: meta(['Title', 'First item', 'Cell text']), b: meta(['Title', 'First item here', 'Cell text']) } });
  const html = Report.html(m);
  assert.match(html, /<p class="h h1" dir="auto">Title<\/p>/);
  assert.match(html, /<p class="pair li" dir="auto"><span class="mark">1\.<\/span> First item<ins> here<\/ins><\/p>|<p class="pair li" dir="auto"><span class="mark">1\.<\/span> First item <ins>here<\/ins><\/p>/);
  assert.match(html, /<span class="cell-label">Table, row 2, cell 3<\/span>Cell text/);
});
