'use strict';
// Every option through Diff.compare: it changes what counts as a change,
// while the ops always carry the original text exactly as typed.
const test = require('node:test');
const assert = require('node:assert/strict');
const Diff = require('../../assets/js/diff.js');
const { rng } = require('../helpers/random.js');
const { text, mutate, check } = require('../helpers/texts.js');

const cmp = (a, b, o) => check(a, b, Diff.compare(a, b, o));
const counted = (res) => res.stats.removed + res.stats.added + res.stats.changed + res.stats.moved;

test('ignore whitespace: all', () => {
  const a = 'let x = 1;\nfoo( a, b )\n';
  const b = 'let  x=1;  \nfoo(a,b)\n';
  assert.equal(counted(cmp(a, b)), 2);
  const res = cmp(a, b, { ignoreWhitespace: 'all' });
  assert.equal(counted(res), 0);
  assert.deepEqual(res.ops[0].b, ['let  x=1;  \n', 'foo(a,b)\n'], 'B keeps its own spacing');
});

test('ignore whitespace: only at line ends', () => {
  const o = { ignoreWhitespace: 'trailing' };
  assert.equal(counted(cmp('a b\nc\n', 'a b   \nc\t\n', o)), 0);
  assert.equal(counted(cmp('a b\n', ' a b\n', o)), 1, 'leading space still counts');
  assert.equal(counted(cmp('a b\n', 'a  b\n', o)), 1, 'inner space still counts');
});

test('ignore whitespace: only changes in the amount', () => {
  const o = { ignoreWhitespace: 'amount' };
  assert.equal(counted(cmp('a b\tc\n', 'a   b c  \n', o)), 0);
  assert.equal(counted(cmp('ab\n', 'a b\n', o)), 1, 'adding a space where there was none counts');
  assert.equal(counted(cmp('  a\n', ' a\n', o)), 0);
  assert.equal(counted(cmp('a\n', ' a\n', o)), 1);
});

test('ignore case', () => {
  assert.equal(counted(cmp('Hello World\n', 'hello world\n')), 1);
  const res = cmp('Hello World\nÉté\n', 'hello WORLD\nété\n', { ignoreCase: true });
  assert.equal(counted(res), 0);
  assert.deepEqual(res.ops[0].b, ['hello WORLD\n', 'été\n']);
});

test('ignore blank lines', () => {
  const a = 'one\ntwo\n\nthree\n';
  const b = 'one\n\n\ntwo\nthree\n  \n';
  assert.ok(counted(cmp(a, b)) > 0);
  const res = cmp(a, b, { ignoreBlankLines: true });
  assert.equal(counted(res), 0);
  assert.equal(res.stats.ignored, 4);
  assert.ok(res.ops.filter((op) => op.ignored).every((op) => op.type === 'removed' || op.type === 'added'));
  // Real changes still count, and blank lines are never paired as changed.
  const res2 = cmp('a\nb\n', 'a\n\nc\n', { ignoreBlankLines: true });
  assert.equal(res2.stats.ignored, 1);
  assert.equal(counted(res2), 2);
});

test('line endings: same by default, different when asked', () => {
  const a = 'x\r\ny\r\nz';
  const b = 'x\ny\nz\n';
  assert.equal(counted(cmp(a, b)), 0);
  const res = cmp(a, b, { normalizeLineEndings: false });
  assert.equal(counted(res), 3);
  for (const op of res.ops.filter((o) => o.type === 'changed')) {
    assert.ok(op.inline.some((p) => p.type !== 'equal'), 'the ending shows as the change');
  }
  assert.equal(counted(cmp('a\rb\r', 'a\nb\n')), 0, 'old Mac endings too');
});

test('Unicode normalization: NFC by default, off when asked', () => {
  const a = 'caf\u00e9 cr\u00e8me\n';
  const b = 'cafe\u0301 cre\u0300me\n';
  const res = cmp(a, b);
  assert.equal(counted(res), 0);
  assert.equal(res.ops[0].b[0], b, 'B keeps its decomposed form');
  assert.equal(counted(cmp(a, b, { normalizeUnicode: false })), 1);
});

test('options combine', () => {
  const o = { ignoreCase: true, ignoreWhitespace: 'all', ignoreBlankLines: true };
  assert.equal(counted(cmp('Hello  World\r\n\r\nBye\r\n', 'hello world\nBYE\n\n', o)), 0);
});

test('bad options fall back to defaults', () => {
  const res = cmp('a\r\n', 'a\n', { ignoreWhitespace: 'sometimes', normalizeLineEndings: 'no' });
  assert.equal(res.options.ignoreWhitespace, 'none');
  assert.equal(res.options.normalizeLineEndings, true);
  assert.equal(counted(res), 0);
});

test('the main check holds for random pairs under every option', () => {
  const r = rng(77);
  const all = [{}, { ignoreCase: true }, { ignoreWhitespace: 'all' }, { ignoreWhitespace: 'trailing' },
    { ignoreWhitespace: 'amount' }, { ignoreBlankLines: true }, { normalizeLineEndings: false },
    { normalizeUnicode: false }, { algorithm: 'minimal' }, { detectMoves: false }];
  for (let t = 0; t < 120; t++) {
    const a = text(r, Math.floor(r() * 25), { mixed: true });
    const b = mutate(r, a, 1 + Math.floor(r() * 6));
    for (const o of all) cmp(a, b, o);
  }
});
