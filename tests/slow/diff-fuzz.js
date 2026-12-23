'use strict';
// Fuzzing for the diff engine: random texts, random edits (inserts,
// deletes, moves, case and whitespace changes, line endings) and random
// options. Nothing may throw or hang, and the main check must hold. The
// full run is in test:slow; npm test runs a quick sample.
const assert = require('node:assert/strict');
const Diff = require('../../assets/js/diff.js');
const { rng, pick, int } = require('../helpers/random.js');
const { text, mutate, check } = require('../helpers/texts.js');

const OPTIONS = [
  {}, { ignoreCase: true }, { ignoreWhitespace: 'all' }, { ignoreWhitespace: 'trailing' },
  { ignoreWhitespace: 'amount' }, { ignoreBlankLines: true }, { normalizeLineEndings: false },
  { normalizeUnicode: false }, { algorithm: 'minimal' }, { detectMoves: false },
  { ignoreCase: true, ignoreWhitespace: 'all', ignoreBlankLines: true },
  { workBudget: 500 },
];

// Raw strings of any code units: lone surrogates, NUL, stray \r.
function garbage(r, n) {
  const units = [];
  for (let i = 0; i < n; i++) {
    units.push(pick(r, [
      () => String.fromCharCode(int(r, 0, 0xffff)),
      () => pick(r, ['\n', '\r', '\r\n', '\0', '\uD800', '\uDFFF', '\u0301', '\u200D', '🇫', ' ', '\t']),
      () => pick(r, ['a', 'b', 'é', '👍🏽', '}', 'the']),
    ])());
  }
  return units.join('');
}

function run(cases, seed = 1, maxMs = 3000) {
  const r = rng(seed);
  for (let i = 0; i < cases; i++) {
    let a;
    let b;
    if (r() < 0.1) {
      a = garbage(r, int(r, 0, 200));
      b = r() < 0.5 ? garbage(r, int(r, 0, 200)) : a.slice(int(r, 0, a.length)) + garbage(r, 20);
    } else {
      a = text(r, int(r, 0, r() < 0.05 ? 400 : 40), { mixed: r() < 0.3 });
      b = mutate(r, a, int(r, 0, 12));
    }
    if (r() < 0.5) [a, b] = [b, a];
    const o = pick(r, OPTIONS);
    const label = `seed ${seed} case ${i} ${JSON.stringify(o)}`;
    const t0 = performance.now();
    const res = Diff.compare(a, b, o);
    const ms = performance.now() - t0;
    assert.ok(ms < maxMs, `${label} took ${ms.toFixed(0)} ms`);
    check(a, b, res, label);
    assert.equal(typeof res.approximate, 'boolean');
  }
}

module.exports = { run };
