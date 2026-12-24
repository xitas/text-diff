'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Diff = require('../../assets/js/diff.js');
const Rows = require('../../assets/js/rows.js');
const Merge = require('../../assets/js/merge.js');

const merge = (a, b) => Merge.create(Diff.compare(a, b));

test('each change: undecided shows the original; keep, use changed, or both', () => {
  const a = 'same\nold one\nkeep\nremoved line\nend\n';
  const b = 'same\nnew one\nkeep\nend\nadded line\n';
  const m = merge(a, b);
  // The same changes the views count.
  assert.equal(m.total, Rows.layout(Diff.compare(a, b), 'inline').changes.length);
  assert.equal(m.total, 3);
  assert.equal(m.decided(), 0);
  assert.equal(m.text(), 'same\nold one\nkeep\nremoved line\nend\n');
  m.choose(0, 'b');
  m.choose(1, 'a');
  m.choose(2, 'both');
  assert.equal(m.text(), 'same\nnew one\nkeep\nremoved line\nend\nadded line\n');
  assert.equal(m.decided(), 3);
  m.choose(0, 'both');
  assert.equal(m.text(), 'same\nold one\nnew one\nkeep\nremoved line\nend\nadded line\n');
  assert.equal(m.choice(0), 'both');
  assert.equal(m.choose(0, 'nonsense'), false);
  m.chooseAll('b');
  assert.equal(m.text(), b);
  m.chooseAll('a');
  assert.equal(m.text(), a.replace(/\n$/, '\n'));
});

test('a moved block: both ends decide together', () => {
  const block = ['A paragraph that moves somewhere else in the text.', 'With a second line that goes along with it.'];
  const a = ['Start.', ...block, 'Middle one.', 'Middle two.', 'Middle three.', 'End.'].join('\n') + '\n';
  const b = ['Start.', 'Middle one.', 'Middle two.', 'Middle three.', ...block, 'End.'].join('\n') + '\n';
  const res = Diff.compare(a, b);
  assert.equal(res.stats.moves, 1);
  const m = Merge.create(res);
  assert.equal(m.total, 2);
  m.choose(1, 'b'); // use changed at the new place: the block moves
  assert.equal(m.choice(0), 'b');
  assert.equal(m.text(), b);
  m.choose(0, 'a'); // keep original at the old place: it stays there
  assert.equal(m.choice(1), 'a');
  assert.equal(m.text(), a);
  m.choose(0, 'both'); // a copy in each place
  assert.equal(m.text(), ['Start.', ...block, 'Middle one.', 'Middle two.', 'Middle three.', ...block, 'End.'].join('\n') + '\n');
});

test('undo and redo; a run of typing is one step', () => {
  const m = merge('a\nx\nb\n', 'a\ny\nb\n');
  assert.equal(m.canUndo(), false);
  m.choose(0, 'b');
  m.edit('a\ny\nb\nmore\n');
  m.edit('a\ny\nb\nmore text\n');
  assert.equal(m.text(), 'a\ny\nb\nmore text\n');
  assert.equal(m.edited(), true);
  m.undo();
  assert.equal(m.text(), 'a\ny\nb\n');
  assert.equal(m.edited(), false);
  m.undo();
  assert.equal(m.text(), 'a\nx\nb\n');
  assert.equal(m.undo(), false);
  m.redo();
  m.redo();
  assert.equal(m.text(), 'a\ny\nb\nmore text\n');
  assert.equal(m.redo(), false);
  // A new action clears what could be redone.
  m.undo();
  m.choose(0, 'a');
  assert.equal(m.canRedo(), false);
});

test('hand edits are kept when choices are made elsewhere', () => {
  const a = 'intro\none\nmiddle\ntwo\noutro\n';
  const b = 'intro\nONE\nmiddle\nTWO\noutro\n';
  const m = merge(a, b);
  // An edit in unchanged text, and one inside the first change.
  m.edit('intro, edited\none\nmiddle\ntwo\noutro\n');
  m.edit('intro, edited\none (mine)\nmiddle\ntwo\noutro\n');
  assert.equal(m.choice(0), 'edited');
  m.choose(1, 'b');
  assert.equal(m.text(), 'intro, edited\none (mine)\nmiddle\nTWO\noutro\n');
  m.chooseAll('b'); // skips the change edited by hand
  assert.equal(m.text(), 'intro, edited\none (mine)\nmiddle\nTWO\noutro\n');
  // Choosing the edited change again replaces only that change.
  m.choose(0, 'b');
  assert.equal(m.text(), 'intro, edited\nONE\nmiddle\nTWO\noutro\n');
  // An edit across two changes joins them; they can't be chosen apart.
  m.edit('intro, edited\nboth rewritten\noutro\n');
  assert.equal(m.choosable(0), false);
  assert.equal(m.choosable(1), false);
  assert.equal(m.choose(1, 'a'), false);
  assert.equal(m.decided(), 2);
});

test('line endings, final newline and encodings of the output file', () => {
  assert.equal(Merge.finish('a\nb\n', { eol: '\r\n', finalNewline: true }), 'a\r\nb\r\n');
  assert.equal(Merge.finish('a\nb\n', { eol: '\n', finalNewline: false }), 'a\nb');
  assert.equal(Merge.eolOf('x\r\ny\r\n'), '\r\n');
  assert.equal(Merge.eolOf('x\ny\r\nz\n'), '\n');
  assert.equal(Merge.eolOf('x\ry\r'), '\r');
  assert.equal(Merge.eolOf('one line'), '\n');
  // Texts with different endings merge into \n inside.
  const m = merge('a\r\nb\r\n', 'a\nc\n');
  m.choose(0, 'both');
  assert.equal(m.text(), 'a\nb\nc\n');
  assert.deepEqual([...Merge.encode('h\u00e9', 'UTF-8', true).bytes], [0xef, 0xbb, 0xbf, 0x68, 0xc3, 0xa9]);
  assert.deepEqual([...Merge.encode('h\u00e9', 'UTF-8', false).bytes], [0x68, 0xc3, 0xa9]);
  assert.deepEqual([...Merge.encode('h\u00e9', 'UTF-16 LE', true).bytes], [0xff, 0xfe, 0x68, 0, 0xe9, 0]);
  assert.deepEqual([...Merge.encode('h\u00e9', 'UTF-16 BE', false).bytes], [0, 0x68, 0, 0xe9]);
  const w = Merge.encode('caf\u00e9 \u20ac \u201cq\u201d \u65e5', 'Windows-1252', false);
  assert.deepEqual([...w.bytes], [0x63, 0x61, 0x66, 0xe9, 0x20, 0x80, 0x20, 0x93, 0x71, 0x94, 0x20, 0x3f]);
  assert.equal(w.lost, 1);
});

test('identical texts: nothing to decide; random pairs: all changed gives the changed text', () => {
  const m = merge('same\n', 'same\n');
  assert.equal(m.total, 0);
  assert.equal(m.text(), 'same\n');
  const { rng } = require('../helpers/random.js');
  const { text, mutate } = require('../helpers/texts.js');
  const r = rng(21);
  for (let t = 0; t < 100; t++) {
    const a = text(r, Math.floor(r() * 25)).replace(/\r/g, '');
    const b = mutate(r, a, Math.floor(r() * 6)).replace(/\r/g, '');
    const mm = Merge.create(Diff.compare(a, b));
    const lf = (s) => (s && !s.endsWith('\n') ? s + '\n' : s);
    mm.chooseAll('b');
    assert.equal(mm.text(), lf(b));
    mm.chooseAll('a');
    assert.equal(mm.text(), lf(a));
  }
});
