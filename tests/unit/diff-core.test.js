'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../../assets/js/diff-core.js');
const { rng } = require('../helpers/random.js');

// Checks that runs are in order, don't overlap and really match.
function checkMatches(a, b, runs) {
  let pa = 0;
  let pb = 0;
  let total = 0;
  for (let i = 0; i < runs.length; i += 3) {
    const [ai, bj, len] = [runs[i], runs[i + 1], runs[i + 2]];
    assert.ok(len > 0 && ai >= pa && bj >= pb, `run ${i / 3} in order`);
    if (i > 0) assert.ok(ai > pa || bj > pb, 'adjacent runs are joined');
    for (let k = 0; k < len; k++) assert.equal(a[ai + k], b[bj + k], 'matched values are equal');
    pa = ai + len;
    pb = bj + len;
    total += len;
  }
  assert.ok(pa <= a.length && pb <= b.length);
  return total;
}

// True brute force: the longest subsequence of a (tried from the longest
// down, over every subset) that is also a subsequence of b.
function bruteLCS(a, b) {
  const isSub = (s, t) => { let j = 0; for (const x of t) if (j < s.length && s[j] === x) j++; return j === s.length; };
  let best = 0;
  for (let mask = 0; mask < 1 << a.length; mask++) {
    const s = a.filter((_, i) => mask & (1 << i));
    if (s.length > best && isSub(s, b)) best = s.length;
  }
  return best;
}

// Exact dynamic programming, for sizes brute force can't reach.
function dpLCS(a, b) {
  const row = new Array(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    let diag = 0;
    for (let j = 1; j <= b.length; j++) {
      const tmp = row[j];
      row[j] = a[i - 1] === b[j - 1] ? diag + 1 : Math.max(row[j], row[j - 1]);
      diag = tmp;
    }
  }
  return row[b.length];
}

const randArr = (r, n, alphabet) => Int32Array.from({ length: n }, () => Math.floor(r() * alphabet));

test('edge cases', () => {
  for (const mode of ['readable', 'minimal']) {
    assert.deepEqual(C.align([], [], null, mode), []);
    assert.deepEqual(C.align([1, 2], [], null, mode), []);
    assert.deepEqual(C.align([], [1], null, mode), []);
    assert.deepEqual(C.align([1, 2, 3], [1, 2, 3], null, mode), [0, 0, 3]);
    assert.deepEqual(C.align([1, 2, 3], [4, 5, 6], null, mode), []);
    assert.deepEqual(C.align([1, 2, 3], [1, 9, 3], null, mode), [0, 0, 1, 2, 2, 1]);
  }
});

test('minimal: matches the brute-force optimum on small random pairs', () => {
  const r = rng(7);
  for (let t = 0; t < 1500; t++) {
    const alphabet = 1 + Math.floor(r() * 4);
    const a = randArr(r, Math.floor(r() * 9), alphabet);
    const b = randArr(r, Math.floor(r() * 9), alphabet);
    const best = bruteLCS([...a], [...b]);
    for (const mode of ['minimal', 'readable']) {
      const got = checkMatches(a, b, C.align(a, b, C.context(), mode));
      assert.equal(got, best, `${mode} ${a} | ${b}`);
    }
  }
});

test('minimal: matches exact dynamic programming on medium random pairs', () => {
  const r = rng(11);
  for (let t = 0; t < 200; t++) {
    const alphabet = 2 + Math.floor(r() * 30);
    const a = randArr(r, Math.floor(r() * 120), alphabet);
    const b = randArr(r, Math.floor(r() * 120), alphabet);
    const best = dpLCS(a, b);
    for (const mode of ['minimal', 'readable']) {
      assert.equal(checkMatches(a, b, C.align(a, b, C.context(), mode)), best, mode);
    }
    assert.equal(C.distance(a, b, a.length + b.length), a.length + b.length - 2 * best);
  }
});

test('readable: anchors on unique lines instead of stray repeats', () => {
  // A function inserted before another; both end with the same "}" (9) and
  // blank (8). Unique lines anchor, so the shared tail stays together.
  const a = [1, 2, 9, 8, 3, 4, 9];
  const b = [5, 6, 9, 8, 1, 2, 9, 8, 3, 4, 9];
  const runs = C.align(Int32Array.from(a), Int32Array.from(b), C.context(), 'readable');
  assert.deepEqual(runs, [0, 4, 7]);
});

test('readable falls back to Myers when anchoring would cost more', () => {
  // The unique line 7 moved from the start to the end: anchoring on it would
  // remove and re-add all the 1s.
  const a = Int32Array.from([7, 1, 1, 1, 1, 1]);
  const b = Int32Array.from([1, 1, 1, 1, 1, 7]);
  assert.equal(checkMatches(a, b, C.align(a, b, C.context(), 'readable')), 5);
});

test('linear memory: two 200,000-line inputs with scattered changes', () => {
  const r = rng(3);
  const a = Int32Array.from({ length: 200000 }, (_, i) => i);
  const b = Int32Array.from(a);
  for (let k = 0; k < 50; k++) b[Math.floor(r() * b.length)] = -1 - k;
  const runs = C.align(a, b, C.context(), 'minimal');
  assert.equal(checkMatches(a, b, runs), 200000 - 50);
});

test('an exhausted budget gives an approximate but valid alignment', () => {
  const r = rng(5);
  const a = randArr(r, 1500, 40);
  const b = randArr(r, 1500, 40);
  const ctx = C.context({ workBudget: 10000 });
  const runs = C.align(a, b, ctx, 'minimal');
  checkMatches(a, b, runs);
  assert.equal(ctx.approximate, true);
  assert.ok(ctx.work < 200000, `work stayed near the budget (${ctx.work})`);
  const full = C.context();
  C.align(a, b, full, 'minimal');
  assert.equal(full.approximate, false);
});

test('lis and intern', () => {
  assert.deepEqual(C.lis([3, 1, 4, 1, 5, 9, 2, 6]).length, 4);
  assert.deepEqual(C.lis([]), []);
  const m = new Map();
  assert.deepEqual([...C.intern(['a', 'b', 'a'], m)], [0, 1, 0]);
  assert.deepEqual([...C.intern(['b', 'c'], m)], [1, 2]);
});
