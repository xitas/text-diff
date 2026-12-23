'use strict';
// Benchmarks: big inputs, timed, each checked with apply and rebuild.
// Times are printed as test diagnostics.
const test = require('node:test');
const assert = require('node:assert/strict');
const Diff = require('../../assets/js/diff.js');
const B = require('../helpers/bench-texts.js');
const { check } = require('../helpers/texts.js');

const CASES = [
  ['50-page document (2,000 paragraphs, 25,000 words), scattered edits', B.document50, false],
  ['10,000-line file, many small changes', B.code10k, false],
  ['100,000-line file, a few changes', B.large100k, false],
  ['two completely different 10,000-line texts', B.different10k, false],
  ['two different 10,000-line texts sharing trivial lines (fallback)', B.differentShared10k, true],
];

for (const [name, make, approximate] of CASES) {
  test(name, { timeout: 120000 }, (t) => {
    const { a, b, words } = make();
    const t0 = performance.now();
    const res = Diff.compare(a, b);
    const ms = performance.now() - t0;
    check(a, b, res, name);
    assert.equal(res.approximate, approximate, 'approximate flag');
    t.diagnostic(`${ms.toFixed(0)} ms${words ? `, ${words} words` : ''}, ${JSON.stringify(res.stats)}`);
    assert.ok(ms < 10000, `${name} took ${ms.toFixed(0)} ms`);
  });
}

test('the time budget alone also triggers the fallback', { timeout: 120000 }, () => {
  const { a, b } = B.differentShared10k(9);
  const t0 = performance.now();
  const res = Diff.compare(a, b, { timeBudgetMs: 50, workBudget: 1e12 });
  const ms = performance.now() - t0;
  check(a, b, res);
  assert.equal(res.approximate, true);
  assert.ok(ms < 2000, `stopped soon after the time budget (${ms.toFixed(0)} ms)`);
});

test('a moved block is found in the 50-page document', { timeout: 120000 }, () => {
  const { a, b } = B.document50();
  const res = Diff.compare(a, b);
  assert.ok(res.moves.some((m) => m.aEnd - m.aStart === 4), 'the 4-paragraph block');
});
