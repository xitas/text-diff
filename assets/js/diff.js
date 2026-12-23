/* Diff: the diff engine. Pure: no DOM, tested in Node.
 *
 * Diff.compare(textA, textB, options) returns
 *   { ops, stats, approximate, options, finalNewline }
 * where ops is the list of operations in order. Each op has
 *   type    'equal' | 'removed' | 'added' | 'changed' | 'move-from' | 'move-to'
 *   aStart  first line number in text A (0-based), bStart the same in B
 *   a, b    the original lines (with their line endings) on each side,
 *           exactly as typed: options only decide what counts as a change
 * plus, by type: inline (word and character changes of a changed pair),
 * moveId (links a move-from to its move-to; result.moves lists each move
 * with both places) and ignored (a blank line that ignoreBlankLines says
 * not to count).
 *
 * Diff.apply(textA, result) turns text A into text B using only the ops.
 *
 * How lines are aligned: DiffCore (patience anchoring with Myers, minimal
 * in edit count). Then, in readable mode, tiny accidental matches are
 * dissolved: an equal run of at most 2 trivial lines (blank, a lone brace,
 * under 4 visible characters) between two changes is folded into them, so
 * one change isn't cut in two by a stray "}". Each block of removed and
 * added lines is then paired into "changed" lines when similar enough.
 *
 * Similarity of two lines: the words, numbers and punctuation marks they
 * share, weighted by length, as a share of both lines (Dice coefficient of
 * the two bags of pieces, spaces left out). At 0.5 or more, the lines are
 * a changed pair: at least half of what's there is the same, so showing
 * the edit inside the line helps; below that, a removed line and an added
 * line read better than a mostly-red, mostly-green mix.
 * Exposes one global: Diff. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./diff-text.js'), require('./diff-core.js'), require('./diff-inline.js'),
      require('./diff-moves.js'));
  } else {
    root.Diff = factory(root.DiffText, root.DiffCore, root.DiffInline, root.DiffMoves);
  }
}(this, function (T, C, I, Mv) {
  'use strict';

  var SIMILARITY = 0.5;
  var MAX_WEAK_RUN = 2;
  var PAIR_DP_CELLS = 10000;
  var PAIR_WINDOW = 8;
  var PIECE = /[\p{L}\p{N}_]+|[^\s\p{L}\p{N}_]/gu;

  function asText(t) {
    if (typeof t === 'string') return t;
    return t === null || t === undefined ? '' : String(t);
  }

  // ---------- Cleanup ----------

  // Folds short runs of trivial equal lines that sit between two changes
  // into those changes. Returns the number of lines folded.
  function dissolveWeak(runs, aLines, aEnd, bEnd) {
    var folded = 0;
    var out = [];
    var pa = 0;
    var pb = 0;
    // Pending gap (change) before the current run, and whether it has
    // removed and added lines.
    for (var r = 0; r < runs.length; r += 3) {
      var ai = runs[r];
      var bj = runs[r + 1];
      var len = runs[r + 2];
      var gapBefore = ai > pa || bj > pb;
      var nextA = r + 3 < runs.length ? runs[r + 3] : aEnd;
      var nextB = r + 3 < runs.length ? runs[r + 4] : bEnd;
      var gapAfter = nextA > ai + len || nextB > bj + len;
      var weak = gapBefore && gapAfter && len <= MAX_WEAK_RUN;
      if (weak) {
        // The merged change must both remove and add something.
        var removes = (ai - pa) + (nextA - ai - len);
        var adds = (bj - pb) + (nextB - bj - len);
        weak = removes > 0 && adds > 0;
      }
      for (var k = 0; weak && k < len; k++) weak = T.isTrivial(aLines[ai + k]);
      if (weak) {
        folded += len;
        continue; // drop the run; pa/pb stay, so the gaps merge
      }
      out.push(ai, bj, len);
      pa = ai + len;
      pb = bj + len;
    }
    return { runs: out, folded: folded };
  }

  // ---------- Pairing changed lines ----------

  function bagOf(key) {
    var bag = new Map();
    var total = 0;
    var m = key.match(PIECE);
    if (m) {
      for (var i = 0; i < m.length; i++) {
        bag.set(m[i], (bag.get(m[i]) || 0) + 1);
        total += m[i].length;
      }
    }
    return { bag: bag, total: total };
  }

  function similarity(x, y) {
    if (x.total + y.total === 0) return 1;
    var small = x.bag.size <= y.bag.size ? x : y;
    var big = small === x ? y : x;
    var shared = 0;
    small.bag.forEach(function (count, piece) {
      var other = big.bag.get(piece);
      if (other) shared += Math.min(count, other) * piece.length;
    });
    return (2 * shared) / (x.total + y.total);
  }

  // Pairs lines of a change in order, maximizing total similarity; only
  // pairs at or above the threshold. as/bs are line indexes. Returns
  // [[ai, bj], ...].
  function pairLines(as, bs, bagA, bagB, ctx, sameKey) {
    var k = as.length;
    var m = bs.length;
    var pairs = [];
    if (!k || !m) return pairs;
    var i, j;
    if (k * m <= PAIR_DP_CELLS) {
      var w = m + 1;
      var score = new Float64Array((k + 1) * w);
      var sims = new Float64Array(k * m);
      for (i = 1; i <= k; i++) {
        for (j = 1; j <= m; j++) {
          // Lines that compare equal were split apart on purpose (folded
          // cleanup); they are never a changed pair.
          var s = sameKey(as[i - 1], bs[j - 1]) ? 0 : similarity(bagA(as[i - 1]), bagB(bs[j - 1]));
          sims[(i - 1) * m + j - 1] = s;
          var best = Math.max(score[(i - 1) * w + j], score[i * w + j - 1]);
          if (s >= SIMILARITY) best = Math.max(best, score[(i - 1) * w + j - 1] + s);
          score[i * w + j] = best;
        }
      }
      ctx.spend(k * m);
      for (i = k, j = m; i > 0 && j > 0;) {
        var here = score[i * w + j];
        if (here === score[(i - 1) * w + j]) i--;
        else if (here === score[i * w + j - 1]) j--;
        else { pairs.push([as[i - 1], bs[j - 1]]); i--; j--; }
      }
      return pairs.reverse();
    }
    // Large blocks: greedy, looking near the matching position only.
    var last = -1;
    for (i = 0; i < k; i++) {
      if (ctx.spend(2 * PAIR_WINDOW)) break;
      var center = Math.floor((i * m) / k);
      var lo = Math.max(last + 1, center - PAIR_WINDOW);
      var hi = Math.min(m - 1, center + PAIR_WINDOW);
      var bestJ = -1;
      var bestS = SIMILARITY;
      for (j = lo; j <= hi; j++) {
        var sim = sameKey(as[i], bs[j]) ? 0 : similarity(bagA(as[i]), bagB(bs[j]));
        if (sim >= bestS && (bestJ === -1 || sim > bestS)) { bestS = sim; bestJ = j; }
      }
      if (bestJ !== -1) { pairs.push([as[i], bs[bestJ]]); last = bestJ; }
    }
    return pairs;
  }

  // ---------- Building ops ----------

  function compare(textA, textB, options) {
    var o = T.normalizeOptions(options);
    var ctx = C.context(o);
    textA = asText(textA);
    textB = asText(textB);
    var aLines = T.splitLines(textA);
    var bLines = T.splitLines(textB);
    var aKeys = aLines.map(function (l) { return T.lineKey(l, o); });
    var bKeys = bLines.map(function (l) { return T.lineKey(l, o); });
    var dict = new Map();
    var aIds = C.intern(aKeys, dict);
    var bIds = C.intern(bKeys, dict);

    var runs = C.align(aIds, bIds, ctx, o.algorithm);
    var folded = 0;
    if (o.algorithm === 'readable') {
      var d = dissolveWeak(runs, aLines, aLines.length, bLines.length);
      runs = d.runs;
      folded = d.folded;
    }

    // Moved blocks, among the lines the alignment left unmatched.
    var aMove = new Int32Array(aLines.length);
    var bMove = new Int32Array(bLines.length);
    var moves = [];
    if (o.detectMoves) {
      var aFree = new Uint8Array(aLines.length).fill(1);
      var bFree = new Uint8Array(bLines.length).fill(1);
      for (var q = 0; q < runs.length; q += 3) {
        aFree.fill(0, runs[q], runs[q] + runs[q + 2]);
        bFree.fill(0, runs[q + 1], runs[q + 1] + runs[q + 2]);
      }
      moves = Mv.find(aLines, bLines, aIds, bIds, aFree, bFree, ctx);
      moves.forEach(function (mv) {
        aMove.fill(mv.id, mv.aStart, mv.aEnd);
        bMove.fill(mv.id, mv.bStart, mv.bEnd);
      });
    }

    var bagsA = new Map();
    var bagsB = new Map();
    var bagA = function (i) { var b = bagsA.get(i); if (!b) { b = bagOf(aKeys[i]); bagsA.set(i, b); } return b; };
    var bagB = function (j) { var b = bagsB.get(j); if (!b) { b = bagOf(bKeys[j]); bagsB.set(j, b); } return b; };
    var sameKey = function (i, j) { return aIds[i] === bIds[j]; };
    var ignoreBlank = o.ignoreBlankLines;
    var ops = [];

    function push(op) {
      var last = ops[ops.length - 1];
      // Join with the previous op of the same kind when they touch.
      if (last && last.type === op.type && op.type !== 'changed' && !!last.ignored === !!op.ignored &&
          last.moveId === op.moveId &&
          last.aStart + last.a.length === op.aStart && last.bStart + last.b.length === op.bStart) {
        for (var i = 0; i < op.a.length; i++) last.a.push(op.a[i]);
        for (var j = 0; j < op.b.length; j++) last.b.push(op.b[j]);
        return;
      }
      ops.push(op);
    }

    function emitA(from, to, bAt) {
      for (var i = from; i < to; i++) {
        var op = { type: 'removed', aStart: i, bStart: bAt, a: [aLines[i]], b: [] };
        if (aMove[i]) { op.type = 'move-from'; op.moveId = aMove[i]; } else if (ignoreBlank && T.isBlank(aLines[i])) op.ignored = true;
        push(op);
      }
    }

    function emitB(from, to, aAt) {
      for (var j = from; j < to; j++) {
        var op = { type: 'added', aStart: aAt, bStart: j, a: [], b: [bLines[j]] };
        if (bMove[j]) { op.type = 'move-to'; op.moveId = bMove[j]; } else if (ignoreBlank && T.isBlank(bLines[j])) op.ignored = true;
        push(op);
      }
    }

    function hunk(as, ae, bs, be) {
      var candA = [];
      var candB = [];
      var i, j;
      for (i = as; i < ae; i++) if (!aMove[i] && !(ignoreBlank && T.isBlank(aLines[i]))) candA.push(i);
      for (j = bs; j < be; j++) if (!bMove[j] && !(ignoreBlank && T.isBlank(bLines[j]))) candB.push(j);
      var pairs = pairLines(candA, candB, bagA, bagB, ctx, sameKey);
      var ia = as;
      var jb = bs;
      for (var p = 0; p < pairs.length; p++) {
        var pi = pairs[p][0];
        var pj = pairs[p][1];
        emitA(ia, pi, jb);
        emitB(jb, pj, pi);
        push({ type: 'changed', aStart: pi, bStart: pj, a: [aLines[pi]], b: [bLines[pj]],
          inline: I.diff(aLines[pi], bLines[pj], o, ctx) });
        ia = pi + 1;
        jb = pj + 1;
      }
      emitA(ia, ae, jb);
      emitB(jb, be, ae);
    }

    var pa = 0;
    var pb = 0;
    for (var r = 0; r <= runs.length; r += 3) {
      var ai = r < runs.length ? runs[r] : aLines.length;
      var bj = r < runs.length ? runs[r + 1] : bLines.length;
      var len = r < runs.length ? runs[r + 2] : 0;
      if (ai > pa || bj > pb) hunk(pa, ai, pb, bj);
      if (len) {
        ops.push({ type: 'equal', aStart: ai, bStart: bj, a: aLines.slice(ai, ai + len), b: bLines.slice(bj, bj + len) });
      }
      pa = ai + len;
      pb = bj + len;
    }

    return {
      ops: ops,
      moves: moves,
      stats: statsOf(ops, folded, moves.length),
      approximate: ctx.approximate,
      options: o,
      finalNewline: { a: T.eolOf(textA) !== '' || textA === '', b: T.eolOf(textB) !== '' || textB === '' },
      work: ctx.work
    };
  }

  function statsOf(ops, folded, moves) {
    var s = { equal: 0, removed: 0, added: 0, changed: 0, moved: 0, moves: 0, ignored: 0, folded: folded };
    for (var i = 0; i < ops.length; i++) {
      var op = ops[i];
      if (op.ignored) { s.ignored += op.a.length + op.b.length; continue; }
      switch (op.type) {
        case 'equal': s.equal += op.a.length; break;
        case 'removed': s.removed += op.a.length; break;
        case 'added': s.added += op.b.length; break;
        case 'changed': s.changed += 1; break;
        case 'move-from': s.moved += op.a.length; break;
        default: break;
      }
    }
    s.moves = moves;
    return s;
  }

  // ---------- Applying ----------

  // Turns textA into textB with the result's ops. Throws if the ops don't
  // fit textA, so a wrong diff can never pass silently.
  function apply(textA, result) {
    var lines = T.splitLines(asText(textA));
    var ops = result && result.ops ? result.ops : result;
    var i = 0;
    var out = [];
    for (var k = 0; k < ops.length; k++) {
      var op = ops[k];
      if (op.aStart !== i && op.a.length) throw new Error('Operation ' + k + ' starts at line ' + op.aStart + ', expected ' + i);
      for (var x = 0; x < op.a.length; x++, i++) {
        if (lines[i] !== op.a[x]) throw new Error('Line ' + i + ' does not match operation ' + k);
      }
      for (var y = 0; y < op.b.length; y++) out.push(op.b[y]);
    }
    if (i !== lines.length) throw new Error('The operations cover ' + i + ' of ' + lines.length + ' lines');
    return out.join('');
  }

  // Rebuilds one side ('a' or 'b') from the ops alone.
  function rebuild(result, side) {
    var ops = result && result.ops ? result.ops : result;
    var out = [];
    for (var k = 0; k < ops.length; k++) {
      var lines = ops[k][side];
      for (var x = 0; x < lines.length; x++) out.push(lines[x]);
    }
    return out.join('');
  }

  return {
    // The page turns comparing on once it can show results.
    ready: false,
    SIMILARITY: SIMILARITY,
    compare: compare,
    apply: apply,
    rebuild: rebuild,
    similarity: function (x, y, options) {
      var o = T.normalizeOptions(options);
      return similarity(bagOf(T.lineKey(x, o)), bagOf(T.lineKey(y, o)));
    }
  };
}));
