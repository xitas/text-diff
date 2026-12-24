'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Patch = require('../../assets/js/patch.js');
const { applyPatch } = require('../helpers/apply-patch.js');
const { rng } = require('../helpers/random.js');
const { text, mutate } = require('../helpers/texts.js');

const P = (a, b, o) => Patch.unified(a, b, o);

test('a simple change, with typed-text headers', () => {
  assert.equal(P('one\ntwo\nthree\n', 'one\n2\nthree\n'),
    '--- a\n+++ b\n@@ -1,3 +1,3 @@\n one\n-two\n+2\n three\n');
});

test('file names in the headers, with a/ and b/ prefixes', () => {
  assert.equal(P('x\n', 'y\n', { nameA: 'old notes.txt', nameB: 'new\tnotes.txt' }),
    '--- a/old notes.txt\n+++ b/new notes.txt\n@@ -1 +1 @@\n-x\n+y\n');
  assert.match(P('x\n', 'y\n', { nameA: 'only.txt' }), /^--- a\/only\.txt\n\+\+\+ b\n/);
});

test('identical texts give an empty patch', () => {
  assert.equal(P('same\n', 'same\n'), '');
  assert.equal(P('', ''), '');
});

test('empty files on either side', () => {
  assert.equal(P('', 'a\nb\n'), '--- a\n+++ b\n@@ -0,0 +1,2 @@\n+a\n+b\n');
  assert.equal(P('a\n', ''), '--- a\n+++ b\n@@ -1 +0,0 @@\n-a\n');
});

test('no newline at end of file, on either or both sides', () => {
  assert.equal(P('a\nb', 'a\nb\n'), '--- a\n+++ b\n@@ -1,2 +1,2 @@\n a\n-b\n\\ No newline at end of file\n+b\n');
  assert.equal(P('a\nb\n', 'a\nc'), '--- a\n+++ b\n@@ -1,2 +1,2 @@\n a\n-b\n+c\n\\ No newline at end of file\n');
  assert.equal(P('x', 'y'), '--- a\n+++ b\n@@ -1 +1 @@\n-x\n\\ No newline at end of file\n+y\n\\ No newline at end of file\n');
  // Unchanged last line without a newline, as context.
  assert.equal(P('a\nz', 'b\nz'), '--- a\n+++ b\n@@ -1,2 +1,2 @@\n-a\n+b\n z\n\\ No newline at end of file\n');
});

test('line endings follow the texts: CRLF stays CRLF, a changed ending is a change', () => {
  assert.equal(P('a\r\nb\r\n', 'a\r\nc\r\n'), '--- a\n+++ b\n@@ -1,2 +1,2 @@\n a\r\n-b\r\n+c\r\n');
  assert.equal(P('a\r\n', 'a\n'), '--- a\n+++ b\n@@ -1 +1 @@\n-a\r\n+a\n');
  // A lone \r is part of the line, as git sees it.
  assert.equal(P('a\rb\n', 'a\rc\n'), '--- a\n+++ b\n@@ -1 +1 @@\n-a\rb\n+a\rc\n');
});

test('context lines: hunks split and merge at twice the context', () => {
  const lines = Array.from({ length: 20 }, (_, i) => `l${i + 1}`);
  const a = lines.join('\n') + '\n';
  const b = lines.map((l, i) => (i === 2 || i === 12 ? l.toUpperCase() : l)).join('\n') + '\n';
  const three = P(a, b);
  assert.deepEqual(three.match(/^@@.*@@$/gm), ['@@ -1,6 +1,6 @@', '@@ -10,7 +10,7 @@']);
  const five = P(a, b, { context: 5 });
  assert.deepEqual(five.match(/^@@.*@@$/gm), ['@@ -1,18 +1,18 @@'], 'gap of 9 lines is within 2 x 5');
  const zero = P(a, b, { context: 0 });
  assert.deepEqual(zero.match(/^@@.*@@$/gm), ['@@ -3 +3 @@', '@@ -13 +13 @@']);
  assert.equal(P(a, b, { context: 10 }).match(/^ /gm).length, 18);
});

test('Unicode, emoji and options-hidden differences are all in the patch', () => {
  const p = P('caf\u00e9 👍\nKEEP\n', 'cafe\u0301 👍\nkeep\n');
  assert.equal(p, '--- a\n+++ b\n@@ -1,2 +1,2 @@\n-caf\u00e9 👍\n-KEEP\n+cafe\u0301 👍\n+keep\n');
});

test('splitLines is git-style', () => {
  assert.deepEqual(Patch.splitLines('a\r\nb\rc\n\nd'), ['a\r\n', 'b\rc\n', '\n', 'd']);
  assert.deepEqual(Patch.splitLines(''), []);
});

test('applying the patch (with a reference applier) gives the second text', () => {
  const r = rng(13);
  for (let t = 0; t < 400; t++) {
    const a = r() < 0.05 ? '' : text(r, Math.floor(r() * 40), { mixed: r() < 0.3 });
    const b = r() < 0.05 ? '' : mutate(r, a, Math.floor(r() * 10));
    const context = [0, 3, 5, 10][t % 4];
    const p = P(a, b, { context });
    if (a === b) { assert.equal(p, ''); continue; }
    assert.equal(applyPatch(a, p), b, JSON.stringify({ a, b, context }));
  }
});
