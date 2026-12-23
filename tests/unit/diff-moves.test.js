'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Diff = require('../../assets/js/diff.js');
const { rng } = require('../helpers/random.js');
const { text, mutate, check } = require('../helpers/texts.js');

const cmp = (a, b, o) => check(a, b, Diff.compare(a, b, o));
const lines = (...l) => l.map((x) => x + '\n').join('');

const FN = ['function total(items) {', '  let sum = 0;', '  for (const x of items) sum += x;', '  return sum;', '}'];
const OTHER = ['const a = load("first file");', 'const b = load("second file");', 'print(compare(a, b));'];

test('a block moved elsewhere is one move, linked at both places', () => {
  const a = lines(...FN, '', ...OTHER);
  const b = lines(...OTHER, '', ...FN);
  const res = cmp(a, b);
  assert.equal(res.moves.length, 1);
  const from = res.ops.filter((op) => op.type === 'move-from');
  const to = res.ops.filter((op) => op.type === 'move-to');
  assert.equal(from.length, 1);
  assert.equal(to.length, 1);
  assert.equal(from[0].moveId, to[0].moveId);
  assert.deepEqual(from[0].a, to[0].b);
  const mv = res.moves[0];
  assert.deepEqual([mv.aStart, mv.bStart, mv.aEnd - mv.aStart], [from[0].aStart, to[0].bStart, from[0].a.length]);
  // The larger block stays in place; the smaller one is the move.
  assert.deepEqual(from[0].a, lines(...OTHER).split(/(?<=\n)/));
  assert.equal(res.stats.moves, 1);
  // Only the blank separator is left as removed and added: trivial lines
  // are not part of a move.
  const rest = res.ops.filter((op) => op.type === 'removed' || op.type === 'added').flatMap((op) => [...op.a, ...op.b]);
  assert.deepEqual(rest, ['\n', '\n']);
});

test('a moved paragraph (one long line) is a move', () => {
  const p1 = 'The first paragraph explains what the tool does and why it keeps texts on the device.';
  const p2 = 'Second paragraph.';
  const p3 = 'Third paragraph, short.';
  const res = cmp(lines(p1, p2, p3), lines(p2, p3, p1));
  assert.equal(res.moves.length, 1);
  assert.equal(res.ops.find((op) => op.type === 'move-to').b[0], p1 + '\n');
});

test('trivial lines are never treated as moves', () => {
  // Braces and blank lines that end up elsewhere stay plain removed/added.
  const a = lines('alpha one', '}', '', '}', 'beta two', 'gamma three');
  const b = lines('alpha one', 'beta two', '}', '', '}', 'gamma three');
  const res = cmp(a, b);
  assert.equal(res.moves.length, 0);
  assert.ok(!res.ops.some((op) => op.type === 'move-from' || op.type === 'move-to'));
});

test('short blocks are below the minimum size', () => {
  const a = lines('return x;', 'middle line here', 'other stuff', 'end of file text');
  const b = lines('middle line here', 'other stuff', 'return x;', 'end of file text');
  assert.equal(cmp(a, b).moves.length, 0, 'one short line is not a move');
  const two = lines('ab = 1;', 'cd = 2;', 'keep this line in place', 'another fixed line');
  const two2 = lines('keep this line in place', 'ab = 1;', 'cd = 2;', 'another fixed line');
  assert.equal(cmp(two, two2).moves.length, 0, 'two very short lines are not a move');
});

test('blank lines at the edges of a moved block are left out of it', () => {
  const STAY = ['stay here please, this line', 'and this one stays too', 'a third line that stays'];
  const a = lines(...STAY, '', '', ...OTHER, '', '');
  const b = lines('', '', ...OTHER, '', '', ...STAY);
  const res = cmp(a, b, { algorithm: 'minimal' });
  assert.equal(res.moves.length, 1);
  const from = res.ops.find((op) => op.type === 'move-from');
  assert.equal(from.a.length, 3);
  assert.ok(from.a[0].trim() && from.a[2].trim(), 'starts and ends on a real line');
});

test('moves follow the options and keep the original text', () => {
  const a = lines(...FN, ...OTHER);
  const b = lines(...OTHER, ...FN.map((l) => l.toUpperCase()));
  // Case alone already prevents any match without ignoreCase.
  assert.equal(cmp(a, b).moves.length, 0);
  const res = cmp(a, b, { ignoreCase: true });
  assert.equal(res.moves.length, 1);
  // The function stays (equal); the moved block keeps its new spelling.
  assert.equal(res.ops.find((op) => op.type === 'move-to').b[0], OTHER[0] + '\n');
  const eq = res.ops.find((op) => op.type === 'equal');
  assert.equal(eq.a[0], FN[0] + '\n');
  assert.equal(eq.b[0], FN[0].toUpperCase() + '\n');
});

test('detectMoves: false gives plain removed and added lines', () => {
  const res = cmp(lines(...FN, '', ...OTHER), lines(...OTHER, '', ...FN), { detectMoves: false });
  assert.equal(res.moves.length, 0);
  assert.ok(res.stats.removed > 0 && res.stats.added > 0);
});

test('two blocks moved past each other are two moves', () => {
  const X = ['first block line number one', 'first block line number two', 'first block line three'];
  const Y = ['second block line number one', 'second block line number two', 'second block line three'];
  const Z = ['third block line number one', 'third block line number two', 'third block line three'];
  const res = cmp(lines(...X, ...Y, ...Z), lines(...Z, ...Y, ...X));
  assert.equal(res.moves.length, 2);
  const ids = new Set(res.ops.filter((op) => op.moveId).map((op) => op.moveId));
  assert.equal(ids.size, 2);
});

test('the main check holds with random moves', () => {
  const r = rng(17);
  for (let t = 0; t < 200; t++) {
    const a = text(r, 10 + Math.floor(r() * 30));
    cmp(a, mutate(r, a, 1 + Math.floor(r() * 6)));
  }
});
