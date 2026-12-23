'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../../assets/js/diff-inline.js');
const Diff = require('../../assets/js/diff.js');
const { rng } = require('../helpers/random.js');
const { checkInline, line, mutate } = require('../helpers/texts.js');

const parts = (a, b, o) => {
  const p = I.diff(a, b, o);
  checkInline(a, b, p);
  return p;
};
const show = (p) => p.map((x) => (x.type === 'equal' ? x.a : x.type === 'removed' ? `[-${x.a}-]` : `{+${x.b}+}`)).join('');

test('word changes keep spaces and punctuation as their own pieces', () => {
  assert.equal(show(parts('The cat sat on the mat.', 'The dog sat on the mat!')), 'The [-cat-]{+dog+} sat on the mat[-.-]{+!+}');
  assert.equal(show(parts('one two three', 'one three')), 'one [-two -]three');
});

test('a short stretch of spaces between two changes is folded in', () => {
  assert.equal(show(parts('the quick brown fox', 'the slow red fox')), 'the [-quick brown-]{+slow red+} fox');
});

test('a single typo is shown character by character', () => {
  assert.equal(show(parts('I recieve mail', 'I receive mail')), 'I rec[-i-]e{+i+}ve mail');
  assert.equal(show(parts('cats and dogs', 'cat and dogs')), 'cat[-s-] and dogs');
  // Too different for character level: whole words.
  assert.equal(show(parts('a cat here', 'a dog here')), 'a [-cat-]{+dog+} here');
});

test('emoji, flags and accented letters are never split', () => {
  const cases = [
    ['I like 👍🏽 a lot', 'I like 👍🏿 a lot'],
    ['flag 🇫🇷 here', 'flag 🇩🇪 here'],
    ['family 👨‍👩‍👧 trip', 'family 👨‍👩‍👦 trip'],
    ['cafe\u0301 au lait', 'cafe au lait'],
    ['naïve idea', 'naive idea'],
    ['re\u0301sume\u0301', 're\u0301sume'],
  ];
  const whole = new Set(['👍🏽', '👍🏿', '🇫🇷', '🇩🇪', '👨‍👩‍👧', '👨‍👩‍👦', 'e\u0301', 'ï']);
  for (const [a, b] of cases) {
    const p = parts(a, b);
    for (const x of p) {
      for (const text of [x.a, x.b]) {
        if (text === undefined) continue;
        // No part may start with a combining mark, modifier or joiner, or
        // end with a lone regional indicator or joiner.
        assert.ok(!/^[\p{M}\u200D\u{1F3FB}-\u{1F3FF}]/u.test(text), `${show(p)} starts mid-character`);
        assert.ok(!/\u200D$/u.test(text), `${show(p)} ends with a joiner`);
        const ri = [...text].filter((c) => /\p{Regional_Indicator}/u.test(c)).length;
        assert.equal(ri % 2, 0, `${show(p)} splits a flag`);
      }
    }
    assert.ok(p.some((x) => x.type !== 'equal'), `${a} -> ${b} shows a change`);
  }
  assert.ok(whole.size > 0);
  assert.equal(show(parts('cafe\u0301', 'cafe')), 'caf[-e\u0301-]{+e+}');
});

test('options: ignore case keeps both spellings, ignored whitespace is marked', () => {
  const p = parts('Hello World foo', 'hello world bar', { ignoreCase: true });
  assert.deepEqual(p[0], { type: 'equal', a: 'Hello World ', b: 'hello world ' });
  const ws = parts('a b  c x\n', 'a b c y\n', { ignoreWhitespace: 'amount' });
  assert.equal(show(ws), 'a b  c [-x-]{+y+}\n');
  const all = parts('a b x\n', 'a  b y \n', { ignoreWhitespace: 'all' });
  assert.equal(show(all), 'a b [-x-]{+y+}{+ +}\n');
  assert.deepEqual(all.filter((x) => x.ignored), [{ type: 'added', b: ' ', ignored: true }]);
  const trailing = parts('x y  \n', 'x z\n', { ignoreWhitespace: 'trailing' });
  assert.ok(trailing.some((x) => x.ignored), show(trailing));
});

test('line endings are pieces too', () => {
  assert.equal(show(parts('a b\r\n', 'a c\n')), 'a [-b-]{+c+}\r\n');
  const p = parts('a b\r\n', 'a c\n', { normalizeLineEndings: false });
  assert.ok(p.some((x) => x.type === 'removed' && x.a.includes('\r\n')));
});

test('changed ops from Diff.compare carry inline parts', () => {
  const res = Diff.compare('x\nthe quick brown fox\ny\n', 'x\nthe quick red fox\ny\n');
  const op = res.ops.find((o) => o.type === 'changed');
  assert.equal(show(op.inline), 'the quick [-brown-]{+red+} fox\n');
});

test('inline parts rebuild both lines for random edits', () => {
  const r = rng(9);
  for (let t = 0; t < 400; t++) {
    const a = line(r) + (r() < 0.5 ? '\n' : '');
    const b = mutate(r, a, 1 + Math.floor(r() * 3)).split('\n')[0] + (r() < 0.5 ? '\n' : '');
    for (const o of [{}, { ignoreCase: true }, { ignoreWhitespace: 'all' }, { ignoreWhitespace: 'trailing' }]) parts(a, b, o);
  }
});

test('a long paragraph with a few edits', () => {
  const words = Array.from({ length: 400 }, (_, i) => `word${i}`);
  const a = words.join(' ') + '.';
  const b = words.map((w, i) => (i % 97 === 0 ? 'CHANGED' : w)).join(' ') + '.';
  const p = parts(a, b);
  assert.equal(p.filter((x) => x.type === 'added').length, 5);
});

test('character level throughout, never splitting graphemes', () => {
  const p = I.diff('kitten 👍🏽', 'sitting 👍🏿', {}, undefined, 'chars');
  checkInline('kitten 👍🏽', 'sitting 👍🏿', p);
  assert.equal(show(p), '[-k-]{+s+}itt[-e-]{+i+}n{+g+} [-👍🏽-]{+👍🏿+}');
  const r = rng(12);
  for (let t = 0; t < 200; t++) {
    const a = line(r);
    const b = mutate(r, a, 2).split('\n')[0];
    checkInline(a, b, I.diff(a, b, { ignoreCase: r() < 0.5 }, undefined, 'chars'));
  }
});
