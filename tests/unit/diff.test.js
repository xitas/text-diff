'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const jsdiff = require('diff');
const Diff = require('../../assets/js/diff.js');
const T = require('../../assets/js/diff-text.js');
const { rng } = require('../helpers/random.js');
const { text, mutate, check, editCount, join } = require('../helpers/texts.js');

const types = (res) => res.ops.map((op) => op.type);
const cmp = (a, b, o) => check(a, b, Diff.compare(a, b, o));

test('empty texts', () => {
  assert.deepEqual(cmp('', '').ops, []);
  assert.deepEqual(types(cmp('', 'a\nb\n')), ['added']);
  assert.deepEqual(types(cmp('a\nb', '')), ['removed']);
  assert.deepEqual(cmp('', '').stats.equal, 0);
});

test('equal texts give one equal op', () => {
  const res = cmp('a\nb\nc\n', 'a\nb\nc\n');
  assert.deepEqual(types(res), ['equal']);
  assert.equal(res.stats.equal, 3);
});

test('a missing final line break is not a change, but is reported', () => {
  const res = cmp('a\nb', 'a\nb\n');
  assert.deepEqual(types(res), ['equal']);
  assert.deepEqual(res.finalNewline, { a: false, b: true });
  assert.deepEqual(types(cmp('a\nb', 'a\nb\n', { normalizeLineEndings: false })), ['equal', 'changed']);
});

test('\\r\\n and \\n are the same by default, and output keeps each exactly', () => {
  const a = 'one\r\ntwo\r\nthree\r\n';
  const b = 'one\ntwo\nthree\n';
  const res = cmp(a, b);
  assert.deepEqual(types(res), ['equal']);
  assert.deepEqual(res.ops[0].a, ['one\r\n', 'two\r\n', 'three\r\n']);
  assert.deepEqual(res.ops[0].b, ['one\n', 'two\n', 'three\n']);
  assert.equal(cmp(a, b, { normalizeLineEndings: false }).stats.changed, 3);
});

test('a similar removed and added line become one changed line', () => {
  const res = cmp('alpha\nthe quick brown fox\nomega\n', 'alpha\nthe quick red fox\nomega\n');
  assert.deepEqual(types(res), ['equal', 'changed', 'equal']);
  const res2 = cmp('alpha\nthe quick brown fox\nomega\n', 'alpha\nsomething else entirely\nomega\n');
  assert.deepEqual(types(res2), ['equal', 'removed', 'added', 'equal']);
});

test('changed pairs follow the similarity threshold of 0.5', () => {
  assert.equal(Diff.SIMILARITY, 0.5);
  assert.ok(Diff.similarity('the quick brown fox', 'the quick red fox') >= 0.5);
  assert.ok(Diff.similarity('the quick brown fox', 'lorem ipsum dolor') < 0.5);
  assert.equal(Diff.similarity('', ''), 1);
  assert.equal(Diff.similarity('Hello World', 'hello world', { ignoreCase: true }), 1);
});

test('pairs keep their order in a block of several lines', () => {
  const a = 'function one() {\nlet total = 0;\nreturn total;\n}\n';
  const b = 'function one(x) {\nlet total = x;\nconsole.log(total);\nreturn total + 1;\n}\n';
  const res = cmp(a, b);
  const changed = res.ops.filter((op) => op.type === 'changed').map((op) => [op.aStart, op.bStart]);
  assert.deepEqual(changed, [[0, 0], [1, 1], [2, 3]]);
});

test('a lone brace or blank line does not split one change in two', () => {
  const a = 'if (a) {\n  one();\n}\n\nif (b) {\n  two();\n}\n';
  const b = 'while (x) {\n  three();\n}\n\nwhile (y) {\n  four();\n}\n';
  const readable = cmp(a, b);
  assert.equal(readable.stats.folded, 2);
  // One block of change, then the real closing brace at the end.
  const t = types(readable);
  assert.equal(t.indexOf('equal'), t.length - 1, t.join());
  const changed = readable.ops.filter((op) => op.type === 'changed');
  assert.ok(changed.every((op) => op.a[0].trim().length > 1), 'folded lines are not paired with themselves');
  const minimal = cmp(a, b, { algorithm: 'minimal' });
  assert.ok(minimal.ops.some((op) => op.type === 'equal'));
  assert.equal(minimal.stats.folded, 0);
});

test('real matches between changes are kept', () => {
  const res = cmp('a\nkeep this line\nb\n', 'x\nkeep this line\ny\n');
  assert.ok(res.ops.some((op) => op.type === 'equal' && op.a[0] === 'keep this line\n'));
  const short = cmp('one two three\nend\nfour\n', 'five six seven\nend\neight\n');
  assert.ok(short.ops.some((op) => op.type === 'equal' && op.a[0] === 'end\n'), 'a short word is a real match');
});

test('readable diff anchors on unique lines', () => {
  const a = 'function a() {\n  return 1;\n}\n\nfunction c() {\n  return 3;\n}\n';
  const b = 'function a() {\n  return 1;\n}\n\nfunction b() {\n  return 2;\n}\n\nfunction c() {\n  return 3;\n}\n';
  const res = cmp(a, b);
  const added = res.ops.filter((op) => op.type === 'added').flatMap((op) => op.b);
  assert.deepEqual(added, ['function b() {\n', '  return 2;\n', '}\n', '\n']);
});

// True brute force over line keys: the most lines kept in order.
function bruteLCS(a, b) {
  const isSub = (s, t) => { let j = 0; for (const x of t) if (j < s.length && s[j] === x) j++; return j === s.length; };
  let best = 0;
  for (let mask = 0; mask < 1 << a.length; mask++) {
    const s = a.filter((_, i) => mask & (1 << i));
    if (s.length > best && isSub(s, b)) best = s.length;
  }
  return best;
}

test('minimal: added plus removed lines equal the brute-force minimum', () => {
  const r = rng(21);
  const vocab = ['a', 'b', 'c', '}', ''];
  for (let t = 0; t < 600; t++) {
    const a = text(r, Math.floor(r() * 8), { vocab, maxWords: 1, final: true, eol: '\n' });
    const b = text(r, Math.floor(r() * 8), { vocab, maxWords: 1, final: true, eol: '\n' });
    const keys = (s) => T.splitLines(s).map((l) => l);
    const best = bruteLCS(keys(a), keys(b));
    const min = keys(a).length + keys(b).length - 2 * best;
    const minimal = cmp(a, b, { algorithm: 'minimal' });
    assert.equal(editCount(minimal), min, `minimal ${JSON.stringify([a, b])}`);
    const readable = cmp(a, b);
    assert.equal(editCount(readable), min + 2 * readable.stats.folded, `readable ${JSON.stringify([a, b])}`);
  }
});

test('independent check: the same number of changes as jsdiff', () => {
  const r = rng(33);
  for (let t = 0; t < 300; t++) {
    const a = text(r, Math.floor(r() * 40), { final: true, eol: '\n' });
    const b = mutate(r, a, 1 + Math.floor(r() * 6)).replace(/\r\n?/g, '\n').replace(/([^\n])$/, '$1\n');
    let theirs = 0;
    for (const part of jsdiff.diffLines(a, b)) if (part.added || part.removed) theirs += part.count;
    const minimal = cmp(a, b, { algorithm: 'minimal' });
    assert.equal(editCount(minimal), theirs, `minimal vs jsdiff ${JSON.stringify([a, b])}`);
    const readable = cmp(a, b);
    assert.equal(editCount(readable), theirs + 2 * readable.stats.folded, 'readable vs jsdiff');
  }
});

test('the main check holds for random pairs with every kind of edit', () => {
  const r = rng(44);
  for (let t = 0; t < 300; t++) {
    const a = text(r, Math.floor(r() * 30), { mixed: r() < 0.3 });
    const b = mutate(r, a, Math.floor(r() * 8));
    cmp(a, b, { algorithm: r() < 0.3 ? 'minimal' : 'readable' });
  }
});

test('apply refuses ops that do not fit the text', () => {
  const res = Diff.compare('a\nb\n', 'a\nc\n');
  assert.throws(() => Diff.apply('a\nx\n', res), /does not match/);
  assert.throws(() => Diff.apply('a\nb\nc\n', res), /cover/);
  assert.equal(Diff.apply('a\nb\n', res.ops), 'a\nc\n');
});

test('non-string input is treated as text', () => {
  check('', '', Diff.compare(undefined, null));
  check('12', '', Diff.compare(12, undefined));
});

test('joined lines keep the text exact', () => {
  const r = rng(5);
  assert.equal(join(r, ['a', 'b'], { eol: '\r\n', final: false }), 'a\r\nb');
});

test('a spent work budget falls back, marks the result approximate and stays exact to apply', () => {
  const r = rng(61);
  const a = text(r, 400, { final: true, eol: '\n' });
  const b = text(r, 400, { final: true, eol: '\n' });
  const res = cmp(a, b, { workBudget: 2000 });
  assert.equal(res.approximate, true);
  assert.equal(cmp(a, b).approximate, false);
  assert.equal(cmp('a\n', 'b\n', { workBudget: 1 }).approximate, false, 'nothing to search, nothing lost');
});

test('quick fuzz sample (the full run is in test:slow)', () => {
  require('../slow/diff-fuzz.js').run(150, 2024);
});

test('a comparison run in slices gives the same result as in one go', () => {
  const r = rng(91);
  for (let t = 0; t < 40; t++) {
    const a = text(r, 50 + Math.floor(r() * 200));
    const b = mutate(r, a, 5 + Math.floor(r() * 30));
    const whole = Diff.compare(a, b);
    const job = Diff.start(a, b);
    let step;
    let slices = 0;
    let last = 0;
    do {
      step = job.next(0); // the smallest slice: one block at a time
      slices++;
      if (!step.done) {
        assert.ok(step.progress.done >= last && step.progress.done <= step.progress.total, 'progress never goes back');
        last = step.progress.done;
      }
    } while (!step.done);
    assert.ok(slices > 1 || job.total <= 2, 'it really ran in slices');
    const { work: w1, ...one } = whole;
    const { work: w2, ...sliced } = step.result;
    assert.deepEqual(sliced, one);
    check(a, b, step.result);
  }
});

test('one large block of changes is processed in many slices', () => {
  const n = 3000;
  const a = Array.from({ length: n }, (_, i) => `item ${i} has value ${i * 7}`).join('\n') + '\n';
  const b = Array.from({ length: n }, (_, i) => `item ${i} has value ${i * 7 + 1}`).join('\n') + '\n';
  const job = Diff.start(a, b);
  let step;
  let slices = 0;
  do { step = job.next(0); slices++; } while (!step.done);
  assert.ok(slices > 50, `${slices} slices`);
  assert.equal(step.result.stats.changed, n);
  check(a, b, step.result);
});

test('a short alignment budget does not cut the details short', () => {
  const a = Array.from({ length: 400 }, (_, i) => `line ${i} of the text`).join('\n') + '\n';
  const b = a.replace(/of the/g, 'in the');
  const res = Diff.compare(a, b, { alignTimeBudgetMs: 1 });
  assert.equal(res.stats.changed, 400);
  assert.equal(res.approximate, false);
});

test('hidden differences count what the options hid from the view', () => {
  assert.equal(Diff.hiddenDifferences(Diff.compare('a\nb\n', 'a\nb\n')), 0);
  assert.equal(Diff.hiddenDifferences(Diff.compare('a\r\nb\r\n', 'a\nb\n')), 2, 'line endings, hidden by default');
  assert.equal(Diff.hiddenDifferences(Diff.compare('a\nb', 'a\nb\n')), 1, 'a missing final newline');
  assert.equal(Diff.hiddenDifferences(Diff.compare('Hi\nx\n', 'hi\ny\n', { ignoreCase: true })), 1);
  assert.equal(Diff.hiddenDifferences(Diff.compare('a\n\nb\n', 'a\nb\n', { ignoreBlankLines: true })), 1);
  assert.equal(Diff.hiddenDifferences(Diff.compare('a\nb\n', 'a\nc\n')), 0, 'a visible change is not hidden');
});
