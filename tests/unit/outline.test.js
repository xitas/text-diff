'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const Diff = require('../../assets/js/diff.js');
const Rows = require('../../assets/js/rows.js');
const Docs = require('../../assets/js/docs.js');
const Outline = require('../../assets/js/outline.js');

const DIR = path.join(__dirname, '..', 'fixtures', 'documents');
const read = (name) => Docs.extract(new Uint8Array(fs.readFileSync(path.join(DIR, name))));

test('summary: counts, the proportion bar and how much text changed', () => {
  const a = 'one two three four\nkeep this line\ngone line\nsame\n';
  const b = 'one two THREE four\nkeep this line\nsame\nnew line here\n';
  const s = Outline.summary(Diff.compare(a, b));
  assert.deepEqual([s.added, s.removed, s.changed, s.moved], [1, 1, 1, 0]);
  assert.deepEqual(s.bar.map((x) => x.kind), ['added', 'removed', 'changed']);
  assert.ok(s.bar.reduce((n, x) => n + x.share, 0) <= 1);
  // "three"/"THREE" (10), "gone line" (9) and "new line here" (13) of 94.
  assert.equal(Math.round(s.percent), 34);
  assert.equal(s.percentText, '34% of the text changed');
  assert.equal(s.pagesText, '');
  assert.equal(Outline.summary(Diff.compare('same\n', 'same\n')).percentText, 'No text changed');
  const long = 'word '.repeat(400);
  assert.equal(Outline.summary(Diff.compare(`${long}\nx\n`, `${long}\ny\n`)).percentText, 'Less than 1% of the text changed');
  // Pages only when every paragraph's page is known.
  assert.equal(Outline.summary(Diff.compare(a, b), { exact: true, total: 31, changed: 4 }).pagesText, 'Changes on 4 of 31 pages');
});

test('changes: location by page when the document has page breaks, label by heading or first words', async () => {
  const [v1, v2] = await Promise.all([read('contract-v1.docx'), read('contract-v2.docx')]);
  const res = Diff.compare(v1.text, v2.text);
  const lay = Rows.layout(res, 'redline', { lines: true, context: 1 });
  const items = Outline.changes(lay, v1.paragraphs, v2.paragraphs);
  assert.deepEqual(items.map((x) => [x.kind, x.location, x.label]), [
    ['added', 'Page 1', 'Monthly security reports'],
    ['changed', 'Page 1', 'The Client shall pay each invoice\u2026'],
    ['changed', 'Page 1', '1,200'],
    // The last paragraph changed and the one after it was removed: one change.
    ['changed', 'Page 2', 'This agreement starts on the effective\u2026'],
  ]);
  assert.deepEqual(items.map((x) => x.index), [0, 1, 2, 3]);
  assert.deepEqual(items.map((x) => x.side), ['b', 'b', 'b', 'b']);
  assert.deepEqual(Outline.changedPages(items, 2), { exact: true, total: 2, changed: 2 });
});

test('changes: without pages, the nearest heading; typed text by line', async () => {
  const build = require('../helpers/doc-build.js');
  const one = await Docs.extract(new Uint8Array(build.docx([{ p: 'Intro text.' }, { h: 1, text: 'A very long heading that goes on and on beyond forty characters' }, { p: 'Body one.' }, { h: 2, text: 'Short' }, { p: 'Body two.' }])));
  const two = await Docs.extract(new Uint8Array(build.docx([{ p: 'Intro text changed.' }, { h: 1, text: 'A very long heading that goes on and on beyond forty characters' }, { p: 'Body one.' }, { h: 2, text: 'Shorter' }, { p: 'Body two!' }])));
  const lay = Rows.layout(Diff.compare(one.text, two.text), 'split');
  const items = Outline.changes(lay, one.paragraphs, two.paragraphs);
  assert.deepEqual(items.map((x) => [x.location, x.label]), [
    ['Start', 'Intro text changed.'],
    ['Shorter', 'Shorter'],
  ]);
  // A typed text on one side: line numbers.
  const typed = Outline.changes(Rows.layout(Diff.compare('a\nb\n', 'a\nc\n'), 'inline'), null, null);
  assert.deepEqual(typed.map((x) => [x.location, x.label]), [['Line 2', 'c']]);
});

test('Redline with lines: each line is its own paragraph', () => {
  const res = Diff.compare('one\ntwo\nthree\n', 'one\ntwo!\nthree\n');
  const joined = Rows.layout(res, 'redline', { context: 5 });
  const lines = Rows.layout(res, 'redline', { context: 5, lines: true });
  assert.deepEqual(joined.rows.map((r) => r.redline), ['pair']);
  assert.deepEqual(lines.rows.map((r) => `${r.redline} ${r.entries.length}`), ['para 1', 'pair 2', 'para 1']);
});
