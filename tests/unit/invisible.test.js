'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const I = require('../../assets/js/invisible.js');
const { rng } = require('../helpers/random.js');
const { text, mutate } = require('../helpers/texts.js');

const kinds = (a, b, o) => I.find(a, b, o).map((n) => n.kind);
const say = (a, b, o) => I.find(a, b, o).map((n) => n.text);

test('identical texts have no notes', () => {
  assert.deepEqual(I.find('a b\n\tc\n', 'a b\n\tc\n'), []);
  assert.deepEqual(I.find('', ''), []);
});

test('line endings: \\r\\n versus \\n', () => {
  assert.deepEqual(say('a\r\nb\r\n', 'a\nb\n'), ['Line endings differ: the original uses \\r\\n (Windows) on 2 lines, the changed text uses \\n (Unix) on 2 lines.']);
  assert.deepEqual(kinds('a\rb\r', 'a\nb\n'), ['line-endings']);
});

test('mixed line endings in one text, with the odd lines named', () => {
  assert.deepEqual(say('a\r\nb\nc\r\nd\r\n', 'a\r\nb\r\nc\r\nd\r\n'),
    ['Text A mixes line endings: 3 \\r\\n (Windows) and 1 \\n (Unix) (the less common on line 2).']);
});

test('trailing spaces, with line numbers on both sides', () => {
  assert.deepEqual(say('x\none \ntwo\nthree\t\n', 'x\none\ntwo\nthree\n'), ['Trailing spaces differ on 2 lines (lines 2 and 4).']);
  assert.deepEqual(say('one \n', 'new\none\n'), ['Trailing spaces differ on 1 line (original line 1; changed line 2).']);
});

test('tabs versus spaces', () => {
  assert.deepEqual(say('\tindented\n', '    indented\n'), ['Tabs and spaces differ on 1 line (line 1).']);
});

test('a byte order mark on only one side', () => {
  assert.deepEqual(say('\ufeffhello\n', 'hello\n'), ['A byte order mark (an invisible mark at the very start) is only in the original.']);
  assert.deepEqual(kinds('hello\n', 'hello\n', { bomB: true }), ['bom']);
  assert.deepEqual(kinds('hello\n', 'hello\n', { bomA: true, bomB: true }), []);
});

test('no-break spaces and other special spaces', () => {
  assert.deepEqual(say('10\u00a0km\n', '10 km\n'), ['Special spaces differ on 1 line (line 1): no-break space (U+00A0).']);
  assert.deepEqual(kinds('a\u202fb\n', 'a b\n'), ['spaces']);
});

test('zero-width and other invisible characters, by name', () => {
  assert.deepEqual(say('pass\u200bword\n', 'password\n'), ['Invisible characters differ on 1 line (line 1): zero width space (U+200B).']);
  assert.deepEqual(say('a\u00adb \u2060c\n', 'ab c\n'),
    ['Invisible characters differ on 1 line (line 1): soft hyphen (U+00AD), word joiner (U+2060).']);
  assert.deepEqual(kinds('abc\u202e\n', 'abc\n'), ['invisible']);
});

test('text that differs only in Unicode normalization', () => {
  assert.deepEqual(say('caf\u00e9\n', 'cafe\u0301\n'),
    ['Unicode normalization differs on 1 line (line 1): the same letters are stored as one character in one text and as a letter plus accent in the other.']);
});

test('look-alike letters from different alphabets', () => {
  assert.deepEqual(say('paypal\n', 'p\u0430yp\u0430l\n'),
    ['Look-alike letters from different alphabets on 1 line (line 1): Latin a (U+0061) and Cyrillic \u0430 (U+0430).']);
  assert.deepEqual(kinds('ABC\n', '\u0391BC\n'), ['lookalike'], 'Greek Alpha');
  assert.deepEqual(kinds('abc\n', '\uff41bc\n'), ['lookalike'], 'fullwidth a');
});

test('several kinds on one line, and lists that get long', () => {
  assert.deepEqual(kinds('caf\u00e9 \n', 'cafe\u0301\n').sort(), ['normalization', 'trailing']);
  const a = Array.from({ length: 12 }, (_, i) => `line ${i} `).join('\n') + '\n';
  const b = Array.from({ length: 12 }, (_, i) => `line ${i}`).join('\n') + '\n';
  assert.deepEqual(say(a, b), ['Trailing spaces differ on 12 lines (lines 1, 2, 3, 4, 5, 6, 7, 8 and 4 more).']);
});

test('visible changes are not reported as invisible', () => {
  assert.deepEqual(I.find('the cat\n', 'the dog\n'), []);
  assert.deepEqual(I.find('Hello\n', 'hello\n'), [], 'a case change is visible');
});

test('random texts never throw', () => {
  const r = rng(5);
  for (let t = 0; t < 300; t++) {
    const a = text(r, Math.floor(r() * 30), { mixed: true });
    const b = mutate(r, a, Math.floor(r() * 6)).replace(/ /g, () => (r() < 0.05 ? '\u00a0' : ' '));
    for (const n of I.find(a, b)) assert.equal(typeof n.text, 'string');
  }
});
