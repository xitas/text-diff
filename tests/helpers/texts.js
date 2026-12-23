'use strict';
// Random texts and edits for the engine tests, and the main check that
// every result must pass.
const assert = require('node:assert/strict');
const Diff = require('../../assets/js/diff.js');
const { pick, int } = require('./random.js');

const WORDS = ['the', 'a', 'cat', 'sat', 'on', 'mat', 'and', 'dog', 'ran', 'café', 'naïve', 'Straße', 'über',
  'e\u0301t\u00e9', '👍🏽', '👨‍👩‍👧', '🇫🇷', 'x', 'y', '42', '3.14', 'return', 'if', '(x)', '{', '}', ';', ',', '.', '—'];
const TRIVIAL = ['', '}', '{', '  }', ');', 'end'];

function line(r, vocab = WORDS, maxWords = 8) {
  if (r() < 0.12) return pick(r, TRIVIAL);
  const n = int(r, 1, maxWords);
  const out = [];
  for (let i = 0; i < n; i++) out.push(pick(r, vocab));
  const indent = r() < 0.3 ? ' '.repeat(int(r, 1, 4)) : '';
  return indent + out.join(r() < 0.1 ? '  ' : ' ');
}

// A text of n lines; endings mostly \n, sometimes \r\n, maybe no final one.
function text(r, n, opts = {}) {
  const lines = [];
  for (let i = 0; i < n; i++) lines.push(line(r, opts.vocab, opts.maxWords));
  return join(r, lines, opts);
}

function join(r, lines, opts = {}) {
  const eol = opts.eol || (r() < 0.15 ? '\r\n' : '\n');
  let out = '';
  for (let i = 0; i < lines.length; i++) {
    const e = opts.mixed && r() < 0.2 ? pick(r, ['\n', '\r\n']) : eol;
    out += lines[i] + (i < lines.length - 1 || opts.final !== false ? e : '');
  }
  if (opts.final === undefined && r() < 0.15 && out.endsWith('\n')) out = out.replace(/\r?\n$/, '');
  return out;
}

const split = (t) => t.split(/(?<=\n)/).filter((x) => x !== '');

// Applies k random edits: insert, delete, change a word, typo, move a
// block, change case, change whitespace, change a line ending.
function mutate(r, t, k, opts = {}) {
  let lines = split(t);
  const eolOf = (l) => (l.endsWith('\r\n') ? '\r\n' : l.endsWith('\n') ? '\n' : '');
  const body = (l) => l.slice(0, l.length - eolOf(l).length);
  for (let e = 0; e < k; e++) {
    const at = int(r, 0, Math.max(0, lines.length - 1));
    const kind = int(r, 0, 8);
    const l = lines[at] || '';
    if (kind === 0 || !lines.length) {
      lines.splice(int(r, 0, lines.length), 0, line(r, opts.vocab) + '\n');
    } else if (kind === 1) {
      lines.splice(at, int(r, 1, 3));
    } else if (kind === 2) {
      const w = body(l).split(' ');
      w[int(r, 0, w.length - 1)] = pick(r, opts.vocab || WORDS);
      lines[at] = w.join(' ') + eolOf(l);
    } else if (kind === 3) {
      const b = [...body(l)];
      if (b.length) b.splice(int(r, 0, b.length - 1), 1, pick(r, ['e', 'é', 'z', '😀', '']));
      lines[at] = b.join('') + eolOf(l);
    } else if (kind === 4 && lines.length > 4) {
      const len = int(r, 1, Math.min(6, lines.length - 1));
      const block = lines.splice(at, len);
      if (block.length && !eolOf(block[block.length - 1])) block[block.length - 1] += '\n';
      const to = int(r, 0, lines.length);
      lines.splice(to, 0, ...block);
    } else if (kind === 5) {
      lines[at] = (r() < 0.5 ? body(l).toUpperCase() : body(l).toLowerCase()) + eolOf(l);
    } else if (kind === 6) {
      lines[at] = body(l).replace(/ /g, () => pick(r, [' ', '  ', '\t', ''])) + pick(r, ['', ' ', '\t']) + eolOf(l);
    } else if (kind === 7) {
      lines[at] = body(l) + pick(r, ['\n', '\r\n', '\r']);
    } else {
      lines.splice(at, 0, '\n');
    }
  }
  // Only the last line may lack an ending.
  for (let i = 0; i < lines.length - 1; i++) if (!eolOf(lines[i]) && !lines[i].endsWith('\r')) lines[i] += '\n';
  return lines.join('');
}

// The main check. Applying the ops to A gives exactly B; the equal and
// removed parts rebuild A; ops are in order and cover both texts; every
// changed pair's inline parts rebuild both lines.
function check(a, b, result, label = '') {
  assert.equal(Diff.apply(a, result), b, `apply ${label}`);
  assert.equal(Diff.rebuild(result, 'a'), a, `rebuild A ${label}`);
  assert.equal(Diff.rebuild(result, 'b'), b, `rebuild B ${label}`);
  let ia = 0;
  let jb = 0;
  for (const op of result.ops) {
    if (op.a.length) assert.equal(op.aStart, ia, `aStart ${label}`);
    if (op.b.length) assert.equal(op.bStart, jb, `bStart ${label}`);
    ia += op.a.length;
    jb += op.b.length;
    if (op.type === 'equal') assert.equal(op.a.length, op.b.length);
    if (op.type === 'changed') {
      assert.equal(op.a.length, 1);
      assert.equal(op.b.length, 1);
      if (op.inline) checkInline(op.a[0], op.b[0], op.inline, label);
    }
    if (op.type === 'removed' || op.type === 'move-from') assert.equal(op.b.length, 0);
    if (op.type === 'added' || op.type === 'move-to') assert.equal(op.a.length, 0);
  }
  return result;
}

function checkInline(a, b, parts, label = '') {
  let ra = '';
  let rb = '';
  for (const p of parts) {
    assert.ok(['equal', 'removed', 'added'].includes(p.type), label);
    if (p.type !== 'added') ra += p.a;
    if (p.type !== 'removed') rb += p.b;
    if (p.type === 'removed') assert.equal(p.b, undefined);
    if (p.type === 'added') assert.equal(p.a, undefined);
  }
  assert.equal(ra, a, `inline rebuilds A ${label}`);
  assert.equal(rb, b, `inline rebuilds B ${label}`);
}

// Lines removed and added, counting changed pairs and moves as both.
function editCount(result) {
  let n = 0;
  for (const op of result.ops) if (op.type !== 'equal') n += op.a.length + op.b.length;
  return n;
}

module.exports = { WORDS, line, text, join, mutate, check, checkInline, editCount, split };
