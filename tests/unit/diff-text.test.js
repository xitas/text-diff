'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../../assets/js/diff-text.js');

const o = (x) => T.normalizeOptions(x);

test('splitLines keeps every line ending so joining gives the text back', () => {
  const cases = {
    '': [],
    'a': ['a'],
    'a\n': ['a\n'],
    '\n': ['\n'],
    '\n\n': ['\n', '\n'],
    'a\r\nb\rc\n\nd': ['a\r\n', 'b\r', 'c\n', '\n', 'd'],
    '\r\r\n\n': ['\r', '\r\n', '\n'],
  };
  for (const [text, lines] of Object.entries(cases)) {
    assert.deepEqual(T.splitLines(text), lines, JSON.stringify(text));
    assert.equal(T.splitLines(text).join(''), text);
  }
});

test('eolOf and contentOf', () => {
  assert.equal(T.eolOf('a\r\n'), '\r\n');
  assert.equal(T.eolOf('a\n'), '\n');
  assert.equal(T.eolOf('a\r'), '\r');
  assert.equal(T.eolOf('a'), '');
  assert.equal(T.contentOf('a b\r\n'), 'a b');
});

test('options are checked one by one', () => {
  assert.deepEqual(o(undefined), o({}));
  const d = o({});
  assert.equal(d.ignoreWhitespace, 'none');
  assert.equal(d.normalizeLineEndings, true);
  assert.equal(d.normalizeUnicode, true);
  assert.equal(d.ignoreCase, false);
  assert.equal(d.ignoreBlankLines, false);
  const bad = o({ ignoreWhitespace: 'some', ignoreCase: 'yes', workBudget: -1, timeBudgetMs: NaN, algorithm: 'fast' });
  assert.deepEqual(bad, d);
  assert.equal(o({ ignoreWhitespace: 'amount' }).ignoreWhitespace, 'amount');
  assert.equal(d.alignTimeBudgetMs, d.timeBudgetMs, 'aligning shares the whole budget by default');
  assert.equal(o({ alignTimeBudgetMs: 400 }).alignTimeBudgetMs, 400);
  assert.equal(o({ alignTimeBudgetMs: 1e9 }).alignTimeBudgetMs, d.timeBudgetMs, 'never more than the whole budget');
});

test('line keys: line endings, Unicode form, whitespace and case', () => {
  const key = (line, opts) => T.lineKey(line, o(opts));
  assert.equal(key('a\r\n'), key('a\n'));
  assert.equal(key('a'), key('a\n'), 'a missing final line break is not a change');
  assert.notEqual(key('a\r\n', { normalizeLineEndings: false }), key('a\n', { normalizeLineEndings: false }));
  assert.notEqual(key('a', { normalizeLineEndings: false }), key('a\n', { normalizeLineEndings: false }));

  assert.equal(key('caf\u00e9'), key('cafe\u0301'), 'NFC by default');
  assert.notEqual(key('caf\u00e9', { normalizeUnicode: false }), key('cafe\u0301', { normalizeUnicode: false }));

  assert.notEqual(key('a b'), key('a  b'));
  assert.equal(key(' a  b ', { ignoreWhitespace: 'all' }), key('ab', { ignoreWhitespace: 'all' }));
  assert.equal(key('a b \t', { ignoreWhitespace: 'trailing' }), key('a b', { ignoreWhitespace: 'trailing' }));
  assert.notEqual(key(' a b', { ignoreWhitespace: 'trailing' }), key('a b', { ignoreWhitespace: 'trailing' }));
  assert.equal(key('a \t b  ', { ignoreWhitespace: 'amount' }), key('a b', { ignoreWhitespace: 'amount' }));
  assert.notEqual(key('ab', { ignoreWhitespace: 'amount' }), key('a b', { ignoreWhitespace: 'amount' }));
  assert.notEqual(key(' a', { ignoreWhitespace: 'amount' }), key('a', { ignoreWhitespace: 'amount' }));

  assert.notEqual(key('Hello'), key('hello'));
  assert.equal(key('Hello', { ignoreCase: true }), key('hELLO', { ignoreCase: true }));
  assert.equal(key('STRASSE', { ignoreCase: true }), key('stra\u00dfe', { ignoreCase: true }));
});

test('blank and trivial lines', () => {
  for (const l of ['', '\n', '  \t\r\n']) assert.ok(T.isBlank(l), JSON.stringify(l));
  assert.ok(!T.isBlank(' x\n'));
  for (const l of ['}\n', '  });\n', '\n', 'end\n', '-- \n', '* * *']) assert.ok(T.isTrivial(l), l);
  for (const l of ['return x;\n', 'word', '  foo()']) assert.ok(!T.isTrivial(l), l);
  for (const l of ['}\n', '  });\n', '\n', '-- \n', '* * *']) assert.ok(T.isPunctuation(l), l);
  for (const l of ['end\n', 'fi', 'x;']) assert.ok(!T.isPunctuation(l), l);
});

const TRICKY = [
  ['e\u0301', 'é as e + combining accent'],
  ['\u00e9', 'é precomposed'],
  ['👍🏽', 'emoji with skin tone'],
  ['👨‍👩‍👧', 'family (zero-width joiners)'],
  ['🇫🇷', 'flag'],
  ['❤️', 'heart with variation selector'],
  ['🏴󠁧󠁢󠁳󠁣󠁴󠁿', 'tag sequence flag'],
  ['\r\n', 'CRLF'],
];

for (const [name, split] of [['Intl.Segmenter', T.graphemes], ['fallback', T.graphemesFallback]]) {
  test(`graphemes (${name}) never split a character made of several parts`, () => {
    for (const [ch, what] of TRICKY) {
      assert.deepEqual(split('a' + ch + 'b'), ['a', ch, 'b'], what);
    }
    assert.deepEqual(split(''), []);
  });
}

for (const [name, split] of [['Intl.Segmenter', T.words], ['fallback', T.wordsFallback]]) {
  test(`words (${name}) keep spaces and punctuation as their own pieces`, () => {
    assert.deepEqual(split('Hello,  world!'), ['Hello', ',', '  ', 'world', '!']);
    assert.deepEqual(split('naïve café\r\nx'), ['naïve', ' ', 'café', '\r\n', 'x']);
    assert.deepEqual(split('don\u2019t 3.14'), ['don\u2019t', ' ', '3.14']);
    for (const [ch, what] of TRICKY) {
      const pieces = split('x ' + ch + ' y');
      assert.ok(pieces.includes(ch), what);
      assert.equal(pieces.join(''), 'x ' + ch + ' y');
    }
  });
}

test('the segmenter is available in this Node', () => {
  assert.equal(T.hasSegmenter, true);
});

test('piece keys follow the options', () => {
  assert.equal(T.pieceKey('\r\n', o({})), '\n');
  assert.equal(T.pieceKey('\r\n', o({ normalizeLineEndings: false })), '\r\n');
  assert.equal(T.pieceKey('   ', o({ ignoreWhitespace: 'amount' })), ' ');
  assert.equal(T.pieceKey('   ', o({})), '   ');
  assert.equal(T.pieceKey('Word', o({ ignoreCase: true })), T.pieceKey('wORD', o({ ignoreCase: true })));
});
