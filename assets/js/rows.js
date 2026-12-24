/* Rows: turns a diff result into the rows each view shows. Pure: no DOM.
 *
 * Views:
 * - 'split'   side by side: one row holds a left cell (text A) and a right
 *             cell (text B). In a block of changes, removed lines and added
 *             lines are lined up row by row, a changed pair always shares a
 *             row, and the shorter side gets empty filler cells (null).
 * - 'inline'  one column: in each block of changes, every line from text A
 *             (marked −) comes first, then every line from text B (+).
 * - 'changes' like inline, but unchanged runs fold down to `context` lines
 *             next to each change; the rest becomes one fold row, unless its
 *             key is in `expanded`.
 * - 'redline' one column of paragraphs: consecutive prose lines join into
 *             one, split at blank lines; list items, headings, quotes and
 *             code stay their own. A changed paragraph shows its changes
 *             inline, runs of added or of removed paragraphs are one block,
 *             a moved block is one bar, and unchanged paragraphs fold like
 *             'changes' (blank lines are not shown). Rows: { redline: 'para'
 *             | 'pair' | 'block' | 'move', entries (its lines in order),
 *             paras (a block's paragraphs), kind ('added' | 'removed' for a
 *             block), role ('from' | 'to' for a move), moveId, change }.
 *
 * A line entry: { kind: 'same' | 'removed' | 'added' | 'ignored',
 *   a, b (1-based line numbers, 0 when the line isn't on that side),
 *   text (the line without its ending), eol (its ending: '\r\n', '\n',
 *   '\r' or ''), op (index into result.ops),
 *   side ('a' or 'b': where text comes from), pair (part of a changed
 *   pair), moveId, moveRole ('from' | 'to'), moveStart (first line of the
 *   moved block), change (index of its block of changes, or -1) }.
 * Exposes one global: Rows. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./diff-inline.js'));
  else root.Rows = factory(root.DiffInline);
}(this, function (I) {
  'use strict';

  var EOL = /(\r\n|\r|\n)$/;

  function strip(line) {
    return line.replace(EOL, '');
  }

  // Splits ops into blocks: runs of changes, and runs of unchanged lines
  // (equal ops and blank lines the options ignore).
  function blocksOf(ops) {
    var out = [];
    var cur = null;
    for (var k = 0; k < ops.length; k++) {
      var isChange = ops[k].type !== 'equal' && !ops[k].ignored;
      if (!cur || cur.change !== isChange) {
        cur = { change: isChange, ops: [] };
        out.push(cur);
      }
      cur.ops.push(k);
    }
    return out;
  }

  function entry(kind, op, k, side, i, change) {
    var raw = side === 'a' ? op.a[i] : op.b[i];
    var e = {
      kind: kind,
      a: 0,
      b: 0,
      text: strip(raw),
      eol: (EOL.exec(raw) || [''])[0],
      op: k,
      side: side,
      change: change
    };
    if (side === 'a' || kind === 'same') e.a = op.aStart + i + 1;
    if (side === 'b' || kind === 'same') e.b = op.bStart + i + 1;
    if (op.type === 'changed') e.pair = true;
    if (op.moveId) {
      e.moveId = op.moveId;
      e.moveRole = op.type === 'move-from' ? 'from' : 'to';
      e.moveStart = i === 0;
    }
    return e;
  }

  // Entries of a block of changes: A side in order, B side in order, and
  // for the split view the rows lining them up.
  function changeBlock(ops, list, change) {
    var left = [];
    var right = [];
    var rows = [];
    var qa = [];
    var qb = [];
    function flush() {
      for (var r = 0; r < Math.max(qa.length, qb.length); r++) rows.push({ left: qa[r] || null, right: qb[r] || null, change: change });
      qa = [];
      qb = [];
    }
    for (var n = 0; n < list.length; n++) {
      var k = list[n];
      var op = ops[k];
      var i;
      if (op.type === 'changed') {
        flush();
        var ea = entry('removed', op, k, 'a', 0, change);
        var eb = entry('added', op, k, 'b', 0, change);
        left.push(ea);
        right.push(eb);
        rows.push({ left: ea, right: eb, change: change });
        continue;
      }
      for (i = 0; i < op.a.length; i++) { var x = entry('removed', op, k, 'a', i, change); left.push(x); qa.push(x); }
      for (i = 0; i < op.b.length; i++) { var y = entry('added', op, k, 'b', i, change); right.push(y); qb.push(y); }
    }
    flush();
    return { left: left, right: right, rows: rows };
  }

  // Entries of an unchanged block, one per row; split rows pair the sides.
  function sameBlock(ops, list) {
    var lines = [];
    var rows = [];
    for (var n = 0; n < list.length; n++) {
      var k = list[n];
      var op = ops[k];
      var i;
      if (op.type === 'equal') {
        for (i = 0; i < op.a.length; i++) {
          var l = entry('same', op, k, 'a', i, -1);
          var r = entry('same', op, k, 'b', i, -1);
          lines.push(r); // inline shows text B (the newer text)
          rows.push({ left: l, right: r, change: -1 });
        }
      } else {
        for (i = 0; i < op.a.length; i++) { var ea = entry('ignored', op, k, 'a', i, -1); lines.push(ea); rows.push({ left: ea, right: null, change: -1 }); }
        for (i = 0; i < op.b.length; i++) { var eb = entry('ignored', op, k, 'b', i, -1); lines.push(eb); rows.push({ left: null, right: eb, change: -1 }); }
      }
    }
    return { lines: lines, rows: rows };
  }

  function foldKey(line) {
    return 'f' + line.a + ':' + line.b;
  }

  // Lays out a result for one view. options: { context, expanded (Set),
  // lines (Redline: every line is a paragraph, as in documents) }.
  // Returns { rows, changes: [{ first, last }], moves: { id: { from, to } } }.
  function layout(result, view, options) {
    options = options || {};
    if (view === 'redline') return redlineLayout(result, options);
    var context = typeof options.context === 'number' && options.context >= 0 ? options.context : 3;
    var expanded = options.expanded || new Set();
    var ops = result.ops;
    var blocks = blocksOf(ops);
    var rows = [];
    var changes = [];
    var change = 0;
    var b;
    for (b = 0; b < blocks.length; b++) {
      var block = blocks[b];
      var first = rows.length;
      if (block.change) {
        var cb = changeBlock(ops, block.ops, change);
        if (view === 'split') {
          for (var r = 0; r < cb.rows.length; r++) rows.push(cb.rows[r]);
        } else {
          for (var x = 0; x < cb.left.length; x++) rows.push(cb.left[x]);
          for (var y = 0; y < cb.right.length; y++) rows.push(cb.right[y]);
        }
        changes.push({ first: first, last: rows.length - 1 });
        change++;
        continue;
      }
      var sb = sameBlock(ops, block.ops);
      if (view === 'split') {
        for (var s = 0; s < sb.rows.length; s++) rows.push(sb.rows[s]);
      } else if (view === 'inline') {
        for (var t = 0; t < sb.lines.length; t++) rows.push(sb.lines[t]);
      } else {
        foldInto(rows, sb.lines, b > 0, b < blocks.length - 1, context, expanded);
      }
    }
    return { rows: rows, changes: changes, moves: moveTargets(rows) };
  }

  // Adds an unchanged run to the changes-only view: context lines next to
  // the changes around it, and a fold for the rest.
  function foldInto(rows, lines, changeBefore, changeAfter, context, expanded, wrap, unit) {
    wrap = wrap || function (x) { return x; };
    var n = lines.length;
    var head = changeBefore ? Math.min(context, n) : 0;
    var tail = changeAfter ? Math.min(context, n - head) : 0;
    var hidden = n - head - tail;
    var key = hidden > 0 ? foldKey(lines[head]) : '';
    // A fold must hide at least 2 lines, or 1 when no context is wanted.
    var fold = hidden >= 2 || (hidden === 1 && context === 0);
    if (!fold || expanded.has(key)) {
      for (var i = 0; i < n; i++) rows.push(wrap(lines[i]));
      return;
    }
    for (var h = 0; h < head; h++) rows.push(wrap(lines[h]));
    rows.push({ fold: true, key: key, count: hidden, change: -1, a: lines[head].a, b: lines[head].b, unit: unit || 'line' });
    for (var t = n - tail; t < n; t++) rows.push(wrap(lines[t]));
  }

  // ---------- Redline ----------

  // Lines that always stay their own paragraph: list items, headings,
  // quotes and indented code. Fences (``` or ~~~) open and close code
  // blocks, whose lines also stay apart.
  var OWN_LINE = /^(?: {0,3}(?:[-*+]|\d{1,9}[.)])(?:\s|$)| {0,3}#{1,6}(?:\s|$)| {0,3}>| {4}|\t)/;
  var FENCE = /^ {0,3}(?:```|~~~)/;

  // Paragraph number of each line (without its ending), or -1 for a blank
  // line. Consecutive prose lines share one; a blank line ends it.
  function paragraphs(texts) {
    var ids = new Int32Array(texts.length);
    var id = -1;
    var joinable = false;
    var fence = false;
    for (var i = 0; i < texts.length; i++) {
      var t = texts[i];
      if (FENCE.test(t)) { fence = !fence; ids[i] = ++id; joinable = false; continue; }
      if (t.trim() === '') { ids[i] = -1; joinable = false; continue; }
      if (fence || OWN_LINE.test(t)) { ids[i] = ++id; joinable = false; continue; }
      if (!joinable) id++;
      ids[i] = id;
      joinable = true;
    }
    return ids;
  }

  // Each non-blank line its own paragraph: documents, whose lines already
  // are paragraphs.
  function lineParagraphs(texts) {
    var ids = new Int32Array(texts.length);
    var id = -1;
    for (var i = 0; i < texts.length; i++) ids[i] = texts[i].trim() === '' ? -1 : ++id;
    return ids;
  }

  // Paragraph numbers for both texts, rebuilt from the ops.
  function sideParagraphs(ops, byLine) {
    var a = [];
    var b = [];
    for (var k = 0; k < ops.length; k++) {
      var op = ops[k];
      for (var i = 0; i < op.a.length; i++) a[op.aStart + i] = strip(op.a[i]);
      for (var j = 0; j < op.b.length; j++) b[op.bStart + j] = strip(op.b[j]);
    }
    for (var x = 0; x < a.length; x++) if (a[x] === undefined) a[x] = '';
    for (var y = 0; y < b.length; y++) if (b[y] === undefined) b[y] = '';
    var of = byLine ? lineParagraphs : paragraphs;
    return { a: of(a), b: of(b) };
  }

  // Splits the result into units, in order: moved blocks, and paragraphs
  // made of the lines linked to one paragraph of text A or of text B. A
  // paragraph whose lines were rewritten in place stays one unit.
  function redlineUnits(result, byLine) {
    var ops = result.ops;
    var ids = sideParagraphs(ops, byLine);
    var units = [];
    var cur = null;
    var change = -1;
    var inChange = false;
    function add(e, pa, pb) {
      var joins = cur && !cur.move && ((pa >= 0 && pa === cur.pa) || (pb >= 0 && pb === cur.pb));
      if (!joins) { cur = { entries: [], pa: -1, pb: -1 }; units.push(cur); }
      cur.entries.push(e);
      if (pa >= 0) cur.pa = pa;
      if (pb >= 0) cur.pb = pb;
    }
    for (var k = 0; k < ops.length; k++) {
      var op = ops[k];
      var isChange = op.type !== 'equal' && !op.ignored;
      if (isChange && !inChange) change++;
      inChange = isChange;
      var i;
      if (op.ignored) continue;
      if (op.type === 'equal') {
        for (i = 0; i < op.b.length; i++) {
          var s = entry('same', op, k, 'b', i, -1);
          if (s.text.trim() !== '') add(s, ids.a[s.a - 1], ids.b[s.b - 1]);
        }
      } else if (op.type === 'changed') {
        var ea = entry('removed', op, k, 'a', 0, change);
        var eb = entry('added', op, k, 'b', 0, change);
        // The two halves of a pair link both paragraphs.
        add(ea, ids.a[ea.a - 1], ids.b[eb.b - 1]);
        cur.entries.push(eb);
      } else if (op.moveId) {
        cur = { move: op, entries: lineEntries(op, k, change) };
        units.push(cur);
      } else {
        var side = op.a.length ? 'a' : 'b';
        var es = lineEntries(op, k, change);
        for (i = 0; i < es.length; i++) {
          if (es[i].text.trim() === '') continue;
          if (side === 'a') add(es[i], ids.a[es[i].a - 1], -1);
          else add(es[i], -1, ids.b[es[i].b - 1]);
        }
      }
    }
    return units;
  }

  function lineEntries(op, k, change) {
    var out = [];
    var side = op.a.length ? 'a' : 'b';
    var kind = op.type === 'equal' ? 'same' : side === 'a' ? 'removed' : 'added';
    var n = side === 'a' ? op.a.length : op.b.length;
    for (var i = 0; i < n; i++) out.push(entry(kind, op, k, side, i, change));
    return out;
  }

  // What a unit is: 'same', 'removed' or 'added' (all its lines), 'move',
  // or 'changed' (a mix).
  function unitKind(u) {
    if (u.move) return 'move';
    var kind = u.entries[0].pair ? 'changed' : u.entries[0].kind;
    for (var i = 1; i < u.entries.length && kind !== 'changed'; i++) {
      var e = u.entries[i];
      if (e.pair || e.kind !== kind) kind = 'changed';
    }
    return kind;
  }

  // Diff changes (blocks of changed lines) a unit holds: [first, last].
  function unitChanges(u) {
    var lo = -1;
    var hi = -1;
    for (var i = 0; i < u.entries.length; i++) {
      var c = u.entries[i].change;
      if (c < 0) continue;
      if (lo < 0) lo = c;
      hi = c;
    }
    return [lo, hi];
  }

  function redlineLayout(result, options) {
    var context = typeof options.context === 'number' && options.context >= 0 ? options.context : 3;
    var expanded = options.expanded || new Set();
    var units = redlineUnits(result, !!options.lines);
    var rows = [];
    var changes = [];
    var lastDiff = -2; // last diff change in the rows so far
    var run = [];
    var para = function (u) { return { redline: 'para', entries: u.entries, change: -1 }; };
    var flushRun = function (more) {
      if (!run.length) return;
      foldInto(rows, run, rows.length > 0, more, context, expanded, para, 'paragraph');
      run = [];
    };
    for (var n = 0; n < units.length; n++) {
      var u = units[n];
      var kind = unitKind(u);
      if (kind === 'same') {
        u.a = u.entries[0].a;
        u.b = u.entries[0].b;
        run.push(u);
        lastDiff = -2;
        continue;
      }
      flushRun(true);
      // One change per run of rows that share a block of changed lines.
      var span = unitChanges(u);
      if (span[0] !== lastDiff) changes.push({ first: rows.length, last: rows.length });
      var id = changes.length - 1;
      lastDiff = span[1];
      var prev = rows[rows.length - 1];
      for (var x = 0; x < u.entries.length; x++) u.entries[x].change = id;
      if ((kind === 'added' || kind === 'removed') && prev && prev.redline === 'block' && prev.kind === kind && prev.change === id) {
        prev.paras.push(u.entries);
        prev.entries = prev.entries.concat(u.entries);
      } else if (kind === 'added' || kind === 'removed') {
        rows.push({ redline: 'block', kind: kind, change: id, entries: u.entries.slice(), paras: [u.entries] });
      } else if (kind === 'move') {
        rows.push({ redline: 'move', role: u.move.type === 'move-from' ? 'from' : 'to', moveId: u.move.moveId, change: id, entries: u.entries });
      } else {
        rows.push({ redline: 'pair', change: id, entries: u.entries });
      }
      changes[id].last = rows.length - 1;
    }
    flushRun(false);
    return { rows: rows, changes: changes, moves: moveTargets(rows) };
  }

  // Hidden text read before a Redline paragraph: "Changed paragraph, old
  // lines 4–6, new lines 4–7".
  function paragraphLabel(kind, entries) {
    function lines(side) {
      var first = 0;
      var last = 0;
      for (var i = 0; i < entries.length; i++) {
        var n = entries[i][side];
        if (!n) continue;
        if (!first) first = n;
        last = n;
      }
      if (!first) return '';
      return first === last ? 'line ' + first : 'lines ' + first + '\u2013' + last;
    }
    switch (kind) {
      case 'removed': return 'Removed paragraph, ' + lines('a');
      case 'added': return 'Added paragraph, ' + lines('b');
      case 'changed': return 'Changed paragraph, old ' + (lines('a') || 'none') + ', new ' + (lines('b') || 'none');
      default: return 'Unchanged paragraph, ' + lines('b');
    }
  }

  // ---------- Toolbar counters and change map ----------

  // The counters "+12 −5 ~3 ↕1", each with a label to read out.
  function counters(stats) {
    var out = [];
    var plural = function (n, one, many) { return n + ' ' + (n === 1 ? one : many); };
    if (stats.added) out.push({ kind: 'added', text: '+' + stats.added, label: plural(stats.added, 'added line', 'added lines') });
    if (stats.removed) out.push({ kind: 'removed', text: '\u2212' + stats.removed, label: plural(stats.removed, 'removed line', 'removed lines') });
    if (stats.changed) out.push({ kind: 'changed', text: '~' + stats.changed, label: plural(stats.changed, 'changed line', 'changed lines') });
    if (stats.moves) out.push({ kind: 'moved', text: '\u2195' + stats.moves, label: plural(stats.moves, 'moved block', 'moved blocks') });
    return out;
  }

  // What each change is, for the change map: 'added', 'removed',
  // 'changed' (both, or a changed pair) or 'moved' (only moved lines).
  function changeKinds(lay) {
    var flags = new Uint8Array(lay.changes.length);
    var mark = function (c, e) {
      if (!e) return;
      if (e.moveId) flags[c] |= 8;
      else if (e.pair) flags[c] |= 4;
      else if (e.kind === 'added') flags[c] |= 1;
      else if (e.kind === 'removed') flags[c] |= 2;
    };
    for (var i = 0; i < lay.rows.length; i++) {
      var row = lay.rows[i];
      if (!(row.change >= 0)) continue;
      var es = row.redline ? row.entries : 'left' in row ? [row.left, row.right] : [row];
      for (var j = 0; j < es.length; j++) mark(row.change, es[j]);
    }
    var kinds = [];
    for (var c = 0; c < flags.length; c++) {
      var f = flags[c];
      kinds.push((f & 4) || (f & 3) === 3 ? 'changed' : f & 1 ? 'added' : f & 2 ? 'removed' : 'moved');
    }
    return kinds;
  }

  // Marks for the change map: where each change sits in the whole list,
  // scaled to a strip `height` pixels tall. offsets[i] is the top of row i
  // (offsets[rows] the total height). Marks are at least minHeight tall;
  // overlapping marks of one kind are merged, so even 100,000 lines give a
  // short list. Returns [{ y, h, kind, change }].
  function mapMarks(changes, kinds, offsets, height, minHeight) {
    var min = minHeight || 3;
    var total = offsets[offsets.length - 1] || 1;
    var out = [];
    for (var i = 0; i < changes.length; i++) {
      var c = changes[i];
      var y = (offsets[c.first] / total) * height;
      var h = Math.max(min, ((offsets[c.last + 1] - offsets[c.first]) / total) * height);
      var prev = out[out.length - 1];
      if (prev && prev.kind === kinds[i] && y <= prev.y + prev.h) {
        prev.h = Math.max(prev.h, y + h - prev.y);
        continue;
      }
      out.push({ y: y, h: h, kind: kinds[i], change: i });
    }
    return out;
  }

  // Row index of the first line of each end of every move.
  function moveTargets(rows) {
    var moves = {};
    for (var i = 0; i < rows.length; i++) {
      var row = rows[i];
      if (row.redline === 'move') {
        var rm = moves[row.moveId] || (moves[row.moveId] = { from: -1, to: -1 });
        rm[row.role] = i;
        continue;
      }
      if (row.redline) continue;
      var cells = row.fold ? [] : 'left' in row ? [row.left, row.right] : [row];
      for (var c = 0; c < cells.length; c++) {
        var e = cells[c];
        if (!e || !e.moveStart) continue;
        var m = moves[e.moveId] || (moves[e.moveId] = { from: -1, to: -1 });
        m[e.moveRole] = i;
      }
    }
    return moves;
  }

  // Pieces of a line to draw: [{ text, mark }] where mark means a changed
  // word or character. detail: 'lines' | 'words' | 'chars'.
  function segments(e, result, detail) {
    var op = result.ops[e.op];
    if (!op || op.type !== 'changed' || detail === 'lines') return [{ text: e.text, mark: false }];
    var parts = op.inline;
    if (detail === 'chars') {
      if (!op.inlineChars) op.inlineChars = I.diff(op.a[0], op.b[0], result.options, undefined, 'chars');
      parts = op.inlineChars;
    }
    var out = [];
    var own = e.side === 'a' ? 'removed' : 'added';
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (p.type !== 'equal' && p.type !== own) continue;
      var text = p[e.side];
      var mark = p.type === own && !p.ignored;
      var last = out[out.length - 1];
      if (last && last.mark === mark) last.text += text;
      else out.push({ text: text, mark: mark });
    }
    // Drop the line ending, which is not drawn.
    while (out.length) {
      var end = out[out.length - 1];
      end.text = end.text.replace(EOL, '');
      if (end.text) break;
      out.pop();
    }
    return out.length ? out : [{ text: '', mark: false }];
  }

  // Hidden text read before a line: "Added, line 12".
  function label(e) {
    if (e.moveId) {
      return e.moveRole === 'from' ? 'Moved away, line ' + e.a : 'Moved here, line ' + e.b;
    }
    switch (e.kind) {
      case 'removed': return (e.pair ? 'Changed, old' : 'Removed') + ', line ' + e.a;
      case 'added': return (e.pair ? 'Changed, new' : 'Added') + ', line ' + e.b;
      case 'ignored': return 'Ignored blank line ' + (e.a || e.b);
      default: return 'Unchanged, line ' + (e.b || e.a);
    }
  }

  // The summary line.
  function summary(result, textA, textB) {
    var s = result.stats;
    var parts = [];
    if (s.added) parts.push(s.added + ' added');
    if (s.removed) parts.push(s.removed + ' removed');
    if (s.changed) parts.push(s.changed + ' changed');
    if (s.moves) parts.push(s.moves + ' moved');
    if (parts.length) return { text: parts.join(' \u00b7 '), identical: false };
    return {
      text: textA === textB ? 'The texts are identical' : 'The texts are identical except for ignored differences',
      identical: true
    };
  }

  // Plain text of a line for copying: no numbers, signs or labels.
  function plain(e) {
    return e ? e.text : '';
  }

  return {
    layout: layout,
    counters: counters,
    changeKinds: changeKinds,
    mapMarks: mapMarks,
    segments: segments,
    label: label,
    paragraphs: paragraphs,
    paragraphLabel: paragraphLabel,
    summary: summary,
    plain: plain
  };
}));
