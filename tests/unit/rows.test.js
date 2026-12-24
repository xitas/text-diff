'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Diff = require('../../assets/js/diff.js');
const Rows = require('../../assets/js/rows.js');
const { rng } = require('../helpers/random.js');
const { text, mutate } = require('../helpers/texts.js');

const lines = (...l) => l.map((x) => x + '\n').join('');
const cell = (e) => (e ? `${e.kind[0]}${e.a || ''}/${e.b || ''}` : '--');
const splitShape = (rows) => rows.map((r) => `${cell(r.left)} ${cell(r.right)}`);
const inlineShape = (rows) => rows.map((r) => (r.fold ? `fold ${r.count}` : cell(r)));

test('split: changed pairs share a row, and filler cells fill the shorter side', () => {
  const a = lines('same', 'the quick brown fox', 'old only', 'tail');
  const b = lines('same', 'the quick red fox', 'new one', 'new two', 'tail');
  const res = Diff.compare(a, b);
  const { rows, changes } = Rows.layout(res, 'split');
  assert.deepEqual(splitShape(rows), [
    's1/1 s1/1',
    'r2/ a/2',
    'r3/ a/3',
    '-- a/4',
    's4/5 s4/5',
  ]);
  assert.ok(rows[1].left.pair && rows[1].right.pair, 'the changed pair is on one row');
  assert.deepEqual(changes, [{ first: 1, last: 3 }]);
  assert.equal(rows[3].left, null, 'filler on the left');
});

test('split: removed and added lines before a changed pair line up above it', () => {
  const a = lines('x', 'gone line', 'the quick brown fox jumps', 'y');
  const b = lines('x', 'brand new', 'other new', 'the quick red fox jumps', 'y');
  const { rows } = Rows.layout(Diff.compare(a, b), 'split');
  assert.deepEqual(splitShape(rows), ['s1/1 s1/1', 'r2/ a/2', '-- a/3', 'r3/ a/4', 's4/5 s4/5']);
  assert.ok(rows[3].left.pair);
});

test('inline: removed lines above added lines, each with its line number', () => {
  const a = lines('same', 'one', 'two', 'tail');
  const b = lines('same', 'uno', 'dos', 'tres', 'tail');
  const { rows, changes } = Rows.layout(Diff.compare(a, b), 'inline');
  assert.deepEqual(inlineShape(rows), ['s1/1', 'r2/', 'r3/', 'a/2', 'a/3', 'a/4', 's4/5']);
  assert.deepEqual(changes, [{ first: 1, last: 5 }]);
  assert.equal(rows[0].text, 'same');
});

test('changes only: unchanged runs fold down to the context lines', () => {
  const body = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`);
  const b = body.slice();
  b[14] = 'line fifteen';
  const res = Diff.compare(lines(...body), lines(...b));
  const shape = (context) => inlineShape(Rows.layout(res, 'changes', { context }).rows);
  assert.deepEqual(shape(3), ['fold 11', 's12/12', 's13/13', 's14/14', 'r15/', 'a/15', 's16/16', 's17/17', 's18/18', 'fold 12']);
  assert.deepEqual(shape(0), ['fold 14', 'r15/', 'a/15', 'fold 15']);
  assert.equal(shape(10).length, 2 + 20 + 2);
  const { rows } = Rows.layout(res, 'changes', { context: 3 });
  assert.equal(rows[0].key, 'f1:1');
  assert.equal(rows[0].change, -1);
});

test('changes only: an expanded fold shows every line; short runs never fold', () => {
  const body = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`);
  const b = body.slice();
  b[0] = 'first changed';
  b[19] = 'last changed';
  const res = Diff.compare(lines(...body), lines(...b));
  const folded = Rows.layout(res, 'changes', { context: 3 }).rows;
  const fold = folded.find((r) => r.fold);
  assert.equal(fold.count, 18 - 6);
  const open = Rows.layout(res, 'changes', { context: 3, expanded: new Set([fold.key]) }).rows;
  assert.ok(!open.some((r) => r.fold));
  assert.equal(open.length, 2 + 18 + 2);
  // A run of 7 lines with 3 lines of context each side hides 1: not folded.
  const seven = body.slice(0, 9);
  const seven2 = seven.slice();
  seven2[0] = 'x first';
  seven2[8] = 'x last';
  assert.ok(!Rows.layout(Diff.compare(lines(...seven), lines(...seven2)), 'changes', { context: 3 }).rows.some((r) => r.fold));
});

test('changes only: identical texts fold into one row', () => {
  const t = lines('a', 'b', 'c', 'd');
  const { rows, changes } = Rows.layout(Diff.compare(t, t), 'changes', { context: 3 });
  assert.deepEqual(inlineShape(rows), ['fold 4']);
  assert.deepEqual(changes, []);
});

test('moves are linked at both ends, in every view', () => {
  const FN = ['function total(items) {', '  let sum = 0;', '  for (const x of items) sum += x;', '  return sum;', '}'];
  const OTHER = ['const a = load("first file");', 'const b = load("second file");', 'print(compare(a, b));'];
  const res = Diff.compare(lines(...FN, '', ...OTHER), lines(...OTHER, '', ...FN));
  for (const view of ['split', 'inline', 'changes']) {
    const { rows, moves } = Rows.layout(res, view, { context: 3 });
    const m = moves[1];
    assert.ok(m.from >= 0 && m.to >= 0, view);
    const at = (i, role) => (view === 'split' ? (role === 'from' ? rows[i].left : rows[i].right) : rows[i]);
    assert.equal(at(m.from, 'from').moveRole, 'from', view);
    assert.equal(at(m.to, 'to').moveRole, 'to', view);
    assert.equal(at(m.from, 'from').text, OTHER[0]);
  }
});

test('ignored blank lines are unchanged rows, not changes', () => {
  const res = Diff.compare('a\nb\n', 'a\n\nb\n', { ignoreBlankLines: true });
  const { rows, changes } = Rows.layout(res, 'split');
  assert.deepEqual(changes, []);
  assert.deepEqual(splitShape(rows), ['s1/1 s1/1', '-- i/2', 's2/3 s2/3']);
});

test('segments for each detail level', () => {
  const res = Diff.compare('x\nI recieve the mail\ny\n', 'x\nI receive the post\ny\n');
  const { rows } = Rows.layout(res, 'split');
  const left = rows[1].left;
  const right = rows[1].right;
  const show = (segs) => segs.map((s) => (s.mark ? `[${s.text}]` : s.text)).join('');
  assert.equal(show(Rows.segments(left, res, 'lines')), 'I recieve the mail');
  assert.equal(show(Rows.segments(left, res, 'words')), 'I rec[i]eve the [mail]');
  assert.equal(show(Rows.segments(right, res, 'words')), 'I rece[i]ve the [post]');
  assert.equal(show(Rows.segments(right, res, 'chars')).replace(/[[\]]/g, ''), 'I receive the post');
  assert.ok(Rows.segments(right, res, 'chars').some((s) => s.mark));
  // Unchanged lines are never marked.
  assert.deepEqual(Rows.segments(rows[0].left, res, 'words'), [{ text: 'x', mark: false }]);
});

test('labels for screen readers', () => {
  const res = Diff.compare(lines('keep', 'old', 'the quick brown fox'), lines('keep', 'the quick red fox', 'new'));
  const labels = Rows.layout(res, 'inline').rows.map(Rows.label);
  assert.deepEqual(labels, ['Unchanged, line 1', 'Removed, line 2', 'Changed, old, line 3', 'Changed, new, line 2', 'Added, line 3']);
});

test('summary line', () => {
  const s = (a, b, o) => Rows.summary(Diff.compare(a, b, o), a, b).text;
  assert.equal(s('a\nb\n', 'a\nb\n'), 'The texts are identical');
  assert.equal(s('a\nb\n', 'A\nb\n', { ignoreCase: true }), 'The texts are identical except for ignored differences');
  assert.equal(s('', ''), 'The texts are identical');
  assert.equal(s(lines('k', 'gone', 'the quick brown fox'), lines('k', 'the quick red fox', 'new', 'newer')),
    '2 added \u00b7 1 removed \u00b7 1 changed');
});

test('every line appears exactly once in every view, for random pairs', () => {
  const r = rng(8);
  for (let t = 0; t < 150; t++) {
    const a = text(r, Math.floor(r() * 30));
    const b = mutate(r, a, Math.floor(r() * 8));
    const res = Diff.compare(a, b, { ignoreBlankLines: r() < 0.3 });
    const nA = res.ops.reduce((n, op) => n + op.a.length, 0);
    const nB = res.ops.reduce((n, op) => n + op.b.length, 0);
    const split = Rows.layout(res, 'split').rows;
    const seenA = split.flatMap((row) => (row.left ? [row.left.a] : []));
    const seenB = split.flatMap((row) => (row.right ? [row.right.b] : []));
    assert.deepEqual(seenA, Array.from({ length: nA }, (_, i) => i + 1), 'split A lines in order');
    assert.deepEqual(seenB, Array.from({ length: nB }, (_, i) => i + 1), 'split B lines in order');
    const inline = Rows.layout(res, 'inline');
    const aNums = inline.rows.filter((e) => e.a && e.kind !== 'added').map((e) => e.a);
    assert.equal(new Set(aNums).size, nA, 'inline covers A');
    const bNums = inline.rows.filter((e) => e.b).map((e) => e.b);
    assert.equal(new Set(bNums).size, nB, 'inline covers B');
    const changes = Rows.layout(res, 'changes', { context: 3 });
    assert.equal(changes.changes.length, inline.changes.length);
    const hidden = changes.rows.filter((x) => x.fold).reduce((n, x) => n + x.count, 0);
    assert.equal(changes.rows.filter((x) => !x.fold).length + hidden, inline.rows.length);
    // Redline, with its folds open: every non-blank line of each text once,
    // in order; changes cover their rows in order; moves point at moves.
    const folds = Rows.layout(res, 'redline', { context: 0 }).rows.filter((x) => x.fold).map((x) => x.key);
    const red = Rows.layout(res, 'redline', { context: 0, expanded: new Set(folds) });
    const lines = (side) => res.ops.flatMap((op) => op[side].map((l, i) => [op[side + 'Start'] + i + 1, l]))
      .filter(([, l]) => l.trim() !== '').map(([n]) => n).sort((x, y) => x - y);
    const entries = red.rows.flatMap((x) => x.entries);
    const aNos = entries.filter((e) => e.kind !== 'added').map((e) => e.a);
    const bNos = entries.filter((e) => e.kind !== 'removed').map((e) => e.b);
    assert.deepEqual(aNos, lines('a'), 'redline A lines once, in order');
    assert.deepEqual([...bNos].sort((x, y) => x - y), lines('b'), 'redline B lines once');
    red.rows.forEach((x, i) => {
      if (x.change < 0) return;
      assert.ok(red.changes[x.change].first <= i && i <= red.changes[x.change].last, 'row inside its change');
    });
    red.changes.forEach((c, i) => assert.ok(c.first <= c.last && (i === 0 || red.changes[i - 1].last < c.first), 'changes in order'));
    for (const m of Object.values(red.moves)) {
      assert.equal(red.rows[m.from].redline, 'move');
      assert.equal(red.rows[m.to].redline, 'move');
    }
  }
});

test('each line keeps its line ending for Show whitespace', () => {
  const res = Diff.compare('a\r\nb\rc', 'a\nb\nc\n');
  const { rows } = Rows.layout(res, 'split');
  assert.deepEqual(rows.map((r) => [r.left.eol, r.right.eol]), [['\r\n', '\n'], ['\r', '\n'], ['', '\n']]);
});

// Paragraphs separated by blank lines, each given as its lines.
const paras = (...p) => p.map((x) => (Array.isArray(x) ? x : [x]).map((l) => l + '\n').join('')).join('\n');
const redlineShape = (rows) => rows.map((r) => (r.fold ? `fold ${r.count} ${r.unit}` : r.redline === 'block' ? `${r.kind} ${r.paras.length}`
  : r.redline === 'move' ? `move-${r.role} ${r.entries.length}` : `${r.redline} ${r.entries.length}`));

test('redline: paragraphs grouped into pairs, blocks, moves and folds', () => {
  const FN = ['The first moved paragraph has enough words to count as a move.', 'And a second line goes with it.'];
  const keep = Array.from({ length: 8 }, (_, i) => `Unchanged paragraph number ${i + 1}.`);
  const a = paras(FN, ...keep.slice(0, 4), 'The client shall pay within thirty days.', 'Old clause one.', 'Old clause two.', ...keep.slice(4));
  const b = paras(...keep.slice(0, 4), 'The client shall pay within forty-five days.', 'New clause added.', ...keep.slice(4), FN);
  const res = Diff.compare(a, b);
  const { rows, changes, moves } = Rows.layout(res, 'redline', { context: 1 });
  // One paragraph of context each side of a change; "Old clause one" and
  // "New clause added" are similar enough to pair.
  assert.deepEqual(redlineShape(rows), [
    'move-from 2', 'para 1', 'fold 2 paragraph', 'para 1', 'pair 2', 'pair 2', 'removed 1', 'para 1', 'fold 2 paragraph', 'para 1', 'move-to 2',
  ]);
  assert.equal(changes.length, 3);
  assert.ok(moves[1].from === 0 && moves[1].to === rows.length - 1);
  // Blank lines are never paragraphs.
  assert.ok(rows.every((r) => r.fold || r.entries.every((e) => e.text.trim() !== '')));
  // With the fold opened, every unchanged paragraph shows.
  const open = Rows.layout(res, 'redline', { context: 1, expanded: new Set(rows.filter((r) => r.fold).map((r) => r.key)) });
  assert.equal(open.rows.filter((r) => r.redline === 'para').length, 8);
});

test('redline paragraphs: prose lines join until a blank line', () => {
  const ids = (t) => Array.from(Rows.paragraphs(t.split('\n')));
  assert.deepEqual(ids('one\ntwo\nthree\n\nfour\n  five'), [0, 0, 0, -1, 1, 1]);
  assert.deepEqual(ids('a\n   \t\nb'), [0, -1, 1], 'a line of spaces is blank');
  // List items, headings, quotes and indented code stay their own.
  assert.deepEqual(ids('Intro line\n- dash\n* star\n+ plus\n1. dot\n2) paren\nafter'), [0, 1, 2, 3, 4, 5, 6]);
  assert.deepEqual(ids('# Title\nText under it\n## Next\n> quoted\n> more\n    code\n\tcode\nprose'), [0, 1, 2, 3, 4, 5, 6, 7]);
  // Not list items: no space after the marker, or too much indent.
  assert.deepEqual(ids('start\n-5 degrees\n*bold* text\n2.5 percent\n#hashtag'), [0, 0, 0, 0, 0]);
  // Lines in a fenced block, and the fences, stay apart; blank lines in it
  // are still blank.
  assert.deepEqual(ids('text\n```js\nlet a\nlet b\n\n```\nmore\nprose'), [0, 1, 2, 3, -1, 4, 5, 5]);
  assert.deepEqual(ids('~~~\nx\n~~~'), [0, 1, 2]);
});

test('redline: a hard-wrapped paragraph with one changed line is one changed paragraph', () => {
  const P = ['The Supplier shall deliver the goods', 'to the address given in the order', 'within thirty days of the order date.'];
  const Q = ['The Supplier shall deliver the goods', 'to the address given in the order', 'within forty-five days of the order date.'];
  for (const eol of ['\n', '\r\n']) {
    const join = (x) => x.join(eol) + eol;
    const a = join(['Intro paragraph.', '', ...P, '', 'Closing paragraph.']);
    const b = join(['Intro paragraph.', '', ...Q, '', 'Closing paragraph.']);
    const lay = Rows.layout(Diff.compare(a, b), 'redline', { context: 3 });
    assert.deepEqual(redlineShape(lay.rows), ['para 1', 'pair 4', 'para 1'], JSON.stringify(eol));
    const pair = lay.rows[1];
    // Unchanged lines and the changed pair, in order, with line numbers.
    assert.deepEqual(pair.entries.map((e) => `${e.kind[0]}${e.a}/${e.b}`), ['s3/3', 's4/4', 'r5/0', 'a0/5']);
    assert.ok(pair.entries.every((e) => !/[\r\n]/.test(e.text)));
    assert.equal(Rows.paragraphLabel('changed', pair.entries), 'Changed paragraph, old lines 3\u20135, new lines 3\u20135');
    assert.deepEqual(lay.changes, [{ first: 1, last: 1 }]);
    assert.deepEqual(Rows.changeKinds(lay), ['changed']);
  }
});

test('redline: changes inside one paragraph count as one change', () => {
  const a = paras(['Line one of the text.', 'Line two of the text.', 'Line three of the text.', 'Line four of the text.'], 'After.');
  const b = paras(['Line one of the text!', 'Line two of the text.', 'A new line slipped in.', 'Line three of the text.', 'Line four of the text?'], 'After.');
  const res = Diff.compare(a, b);
  assert.ok(Rows.layout(res, 'changes').changes.length >= 2);
  const lay = Rows.layout(res, 'redline');
  assert.deepEqual(redlineShape(lay.rows), ['pair 7', 'para 1']);
  assert.equal(lay.changes.length, 1);
  assert.ok(lay.rows[0].entries.every((e) => e.change === 0));
});

test('redline: whole new and removed paragraphs, and list items, stay apart', () => {
  const a = paras(['First paragraph, line one', 'and line two.'], ['- apples', '- pears from the market', '- plums'], 'Last.');
  const b = paras(['First paragraph, line one', 'and line two.'], ['- apples', '- pears from the shop', '- plums'], ['A new paragraph', 'on two lines.'], 'Another new one.', 'Last.');
  const lay = Rows.layout(Diff.compare(a, b), 'redline', { context: 3 });
  // Each list item is its own paragraph; the two new paragraphs are one
  // block with two paragraphs, in the right order.
  assert.deepEqual(redlineShape(lay.rows), ['para 2', 'para 1', 'pair 2', 'para 1', 'added 2', 'para 1']);
  const block = lay.rows[4];
  assert.deepEqual(block.paras.map((p) => p.map((e) => e.b)), [[8, 9], [11]]);
  assert.equal(Rows.paragraphLabel('added', block.paras[0]), 'Added paragraph, lines 8\u20139');
  assert.equal(Rows.paragraphLabel('same', lay.rows[0].entries), 'Unchanged paragraph, lines 1\u20132');
  assert.equal(lay.changes.length, 2);
});

test('redline: a move inside wrapped prose still points at the right rows and lines', () => {
  const M = ['This whole paragraph about the notice period moves from the start', 'of the agreement to its very end, line breaks and all.'];
  const mid = Array.from({ length: 6 }, (_, i) => [`Paragraph ${i + 1} first line,`, `and paragraph ${i + 1} second line.`]);
  const a = paras(M, ...mid);
  const b = paras(...mid, M);
  const lay = Rows.layout(Diff.compare(a, b), 'redline', { context: 1 });
  const from = lay.rows[lay.moves[1].from];
  const to = lay.rows[lay.moves[1].to];
  assert.equal(from.role, 'from');
  assert.equal(to.role, 'to');
  assert.equal(from.entries[0].a, 1);
  assert.equal(to.entries[0].b, 19);
  assert.equal(lay.changes.length, 2);
  assert.equal(lay.changes[1].first, lay.moves[1].to);
});

test('toolbar counters and their labels', () => {
  assert.deepEqual(Rows.counters({ added: 12, removed: 5, changed: 3, moves: 1 }), [
    { kind: 'added', text: '+12', label: '12 added lines' },
    { kind: 'removed', text: '\u22125', label: '5 removed lines' },
    { kind: 'changed', text: '~3', label: '3 changed lines' },
    { kind: 'moved', text: '\u21951', label: '1 moved block' },
  ]);
  assert.deepEqual(Rows.counters({ added: 1, removed: 0, changed: 0, moves: 0 }), [{ kind: 'added', text: '+1', label: '1 added line' }]);
  assert.deepEqual(Rows.counters({ added: 0, removed: 0, changed: 0, moves: 0 }), []);
});

test('change kinds and change map marks', () => {
  const body = Array.from({ length: 40 }, (_, i) => `steady line ${i}`);
  const a = lines(...body.slice(0, 10), 'gone for good', ...body.slice(10, 20), 'the quick brown fox', ...body.slice(20));
  const b = lines('brand new top line', ...body.slice(0, 10), ...body.slice(10, 20), 'the quick red fox', ...body.slice(20));
  const lay = Rows.layout(Diff.compare(a, b), 'split');
  const kinds = Rows.changeKinds(lay);
  assert.deepEqual(kinds, ['added', 'removed', 'changed']);
  // Every row 10 px tall: marks sit at their share of a 200 px strip.
  const offsets = Float64Array.from({ length: lay.rows.length + 1 }, (_, i) => i * 10);
  const marks = Rows.mapMarks(lay.changes, kinds, offsets, 200, 3);
  const total = lay.rows.length * 10;
  assert.equal(marks.length, 3);
  assert.equal(marks[0].y, 0);
  assert.ok(Math.abs(marks[1].y - (lay.changes[1].first * 10 / total) * 200) < 1e-9);
  assert.ok(marks.every((m) => m.h >= 3));
  // Close marks of one kind merge, so a huge list stays short.
  const many = Array.from({ length: 1000 }, (_, i) => ({ first: i * 2, last: i * 2 }));
  const huge = Float64Array.from({ length: 2001 }, (_, i) => i * 20);
  const merged = Rows.mapMarks(many, many.map(() => 'added'), huge, 300, 3);
  assert.ok(merged.length < 120, `${merged.length} marks`);
  assert.equal(merged[0].change, 0);
});

test('100,000 lines: layout, kinds and marks stay fast', () => {
  const big = Array.from({ length: 100000 }, (_, i) => `row ${i}`);
  const b2 = big.slice();
  for (let i = 0; i < 500; i++) b2[i * 200] = `changed ${i}`;
  const res = Diff.compare(big.join('\n') + '\n', b2.join('\n') + '\n');
  const t0 = performance.now();
  const lay = Rows.layout(res, 'split');
  const kinds = Rows.changeKinds(lay);
  const offsets = Float64Array.from({ length: lay.rows.length + 1 }, (_, i) => i * 22);
  const marks = Rows.mapMarks(lay.changes, kinds, offsets, 800, 3);
  const ms = performance.now() - t0;
  assert.ok(marks.length > 0 && marks.length <= 500);
  assert.ok(ms < 1500, `${ms.toFixed(0)} ms`);
});
