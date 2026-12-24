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
 * dissolved: an equal run of at most 2 lines that are blank or only
 * brackets and punctuation, between two changes, is folded into them, so
 * one change isn't cut in two by a stray "}". Short words such as "end"
 * are real matches and stay. Each block of removed and
 * added lines is then paired into "changed" lines when similar enough.
 *
 * Similarity of two lines, with case folded: the larger of two shares
 * (Dice coefficients). One is the words, numbers and punctuation marks
 * they have in common, weighted by length; the other is the pairs of
 * neighbouring characters they have in common, spaces left out, which
 * catches joined or split words ("ab" / "a b") and short lines. At 0.5 or
 * more the lines are a changed pair: at least half of what's there is the
 * same, so showing the edit inside the line helps; below that, a removed
 * line and an added line read better than a mostly-red, mostly-green mix.
 * Exposes one global: Diff. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./diff-text.js'), require('./diff-core.js'), require('./diff-inline.js'),
      require('./diff-moves.js'));
    module.exports.factory = factory;
  } else {
    root.Diff = factory(root.DiffText, root.DiffCore, root.DiffInline, root.DiffMoves);
    root.Diff.factory = factory; // for building the Blob worker
  }
}(this, function (T, C, I, Mv) {
  'use strict';

  var SIMILARITY = 0.5;
  var MAX_WEAK_RUN = 2;
  var PAIR_DP_CELLS = 10000;
  var PAIR_WINDOW = 8;
  var PIECE = /[\p{L}\p{M}\p{N}_]+|[^\s\p{L}\p{M}\p{N}_]/gu;

  function asText(t) {
    if (typeof t === 'string') return t;
    return t === null || t === undefined ? '' : String(t);
  }

  // ---------- Cleanup ----------

  // Folds short runs of trivial equal lines that sit between two changes
  // into those changes. Returns the number of lines folded.
  function dissolveWeak(runs, aLines, bLines, ignoreBlank) {
    var aEnd = aLines.length;
    var bEnd = bLines.length;
    // Lines in [from, to) that count as a change (blank ones may not).
    var real = function (lines, from, to) {
      if (!ignoreBlank) return to - from;
      var n = 0;
      for (var i = from; i < to; i++) if (!T.isBlank(lines[i])) n++;
      return n;
    };
    var folded = 0;
    var out = [];
    var pa = 0;
    var pb = 0;
    for (var r = 0; r < runs.length; r += 3) {
      var ai = runs[r];
      var bj = runs[r + 1];
      var len = runs[r + 2];
      var nextA = r + 3 < runs.length ? runs[r + 3] : aEnd;
      var nextB = r + 3 < runs.length ? runs[r + 4] : bEnd;
      var remBefore = real(aLines, pa, ai);
      var addBefore = real(bLines, pb, bj);
      var remAfter = real(aLines, ai + len, nextA);
      var addAfter = real(bLines, bj + len, nextB);
      // Between two changes that together both remove and add something.
      var weak = len <= MAX_WEAK_RUN && remBefore + addBefore > 0 && remAfter + addAfter > 0 &&
        remBefore + remAfter > 0 && addBefore + addAfter > 0;
      for (var k = 0; weak && k < len; k++) weak = T.isPunctuation(aLines[ai + k]);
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

  // ---------- Ignoring blank lines ----------

  // Aligns only the non-blank lines, then maps the runs back. Blank lines
  // left at the edges of a gap on both sides are matched to each other, so
  // unchanged spacing still shows as equal.
  function alignSkippingBlank(aLines, bLines, aIds, bIds, ctx, mode) {
    var ai = [];
    var bi = [];
    var i, j;
    for (i = 0; i < aLines.length; i++) if (!T.isBlank(aLines[i])) ai.push(i);
    for (j = 0; j < bLines.length; j++) if (!T.isBlank(bLines[j])) bi.push(j);
    var sub = C.align(Int32Array.from(ai, function (x) { return aIds[x]; }),
      Int32Array.from(bi, function (x) { return bIds[x]; }), ctx, mode);
    // Matched pairs in original line numbers.
    var pairs = [];
    for (var r = 0; r < sub.length; r += 3) {
      for (var k = 0; k < sub[r + 2]; k++) pairs.push(ai[sub[r] + k], bi[sub[r + 1] + k]);
    }
    var out = [];
    var add = function (x, y) {
      var n = out.length;
      if (n && out[n - 3] + out[n - 1] === x && out[n - 2] + out[n - 1] === y) out[n - 1]++;
      else out.push(x, y, 1);
    };
    var pa = 0;
    var pb = 0;
    for (var p = 0; p <= pairs.length; p += 2) {
      var ea = p < pairs.length ? pairs[p] : aLines.length;
      var eb = p < pairs.length ? pairs[p + 1] : bLines.length;
      // Blank lines at the start of the gap on both sides.
      var x = pa;
      var y = pb;
      while (x < ea && y < eb && T.isBlank(aLines[x]) && T.isBlank(bLines[y])) add(x++, y++);
      // ...and at its end.
      var x2 = ea;
      var y2 = eb;
      while (x2 > x && y2 > y && T.isBlank(aLines[x2 - 1]) && T.isBlank(bLines[y2 - 1])) { x2--; y2--; }
      for (; x2 < ea; x2++, y2++) add(x2, y2);
      if (p < pairs.length) add(ea, eb);
      pa = ea + 1;
      pb = eb + 1;
    }
    return out;
  }

  // ---------- Pairing changed lines ----------

  // Two bags per line, both on the case-folded key: word pieces weighted
  // by length, and pairs of neighbouring characters with spaces removed.
  function bagOf(key) {
    var folded = key.normalize('NFC').toUpperCase().toLowerCase();
    var words = new Map();
    var wordTotal = 0;
    var m = folded.match(PIECE);
    if (m) {
      for (var i = 0; i < m.length; i++) {
        words.set(m[i], (words.get(m[i]) || 0) + m[i].length);
        wordTotal += m[i].length;
      }
    }
    var pairs = new Map();
    var squeezed = folded.replace(/\s+/g, '');
    for (var k = 0; k + 1 < squeezed.length; k++) {
      var pair = squeezed.substr(k, 2);
      pairs.set(pair, (pairs.get(pair) || 0) + 1);
    }
    return { words: words, wordTotal: wordTotal, pairs: pairs, pairTotal: Math.max(0, squeezed.length - 1), empty: squeezed === '' };
  }

  // Dice coefficient of two weighted bags.
  function dice(x, xTotal, y, yTotal) {
    if (xTotal + yTotal === 0) return 0;
    var small = x.size <= y.size ? x : y;
    var big = small === x ? y : x;
    var shared = 0;
    small.forEach(function (w, piece) {
      var other = big.get(piece);
      if (other) shared += Math.min(w, other);
    });
    return (2 * shared) / (xTotal + yTotal);
  }

  function similarity(x, y) {
    if (x.empty && y.empty) return 1;
    return Math.max(dice(x.words, x.wordTotal, y.words, y.wordTotal), dice(x.pairs, x.pairTotal, y.pairs, y.pairTotal));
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

  var now = typeof performance === 'object' && performance && typeof performance.now === 'function'
    ? function () { return performance.now(); }
    : function () { return Date.now(); };

  // Compares two texts in one go.
  function compare(textA, textB, options) {
    var job = start(textA, textB, options);
    var step;
    do { step = job.next(Infinity); } while (!step.done);
    return step.result;
  }

  // Starts a comparison that can run in slices. Lines are split, aligned
  // and checked for moves right away; job.next(sliceMs) then builds the ops
  // for about sliceMs at a time and returns { done: false, progress:
  // { done, total } } until it returns { done: true, result }.
  function start(textA, textB, options) {
    var o = T.normalizeOptions(options);
    // Aligning the lines may get a shorter time budget of its own.
    var ctx = C.context({ workBudget: o.workBudget, timeBudgetMs: o.alignTimeBudgetMs });
    textA = asText(textA);
    textB = asText(textB);
    var aLines = T.splitLines(textA);
    var bLines = T.splitLines(textB);
    var aKeys = aLines.map(function (l) { return T.lineKey(l, o); });
    var bKeys = bLines.map(function (l) { return T.lineKey(l, o); });
    var dict = new Map();
    var aIds = C.intern(aKeys, dict);
    var bIds = C.intern(bKeys, dict);

    var runs = o.ignoreBlankLines ? alignSkippingBlank(aLines, bLines, aIds, bIds, ctx, o.algorithm)
      : C.align(aIds, bIds, ctx, o.algorithm);
    var folded = 0;
    if (o.algorithm === 'readable') {
      var d = dissolveWeak(runs, aLines, bLines, o.ignoreBlankLines);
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

    // A block of changes, processed pair by pair so it can pause.
    function beginHunk(as, ae, bs, be) {
      var candA = [];
      var candB = [];
      var i, j;
      for (i = as; i < ae; i++) if (!aMove[i] && !(ignoreBlank && T.isBlank(aLines[i]))) candA.push(i);
      for (j = bs; j < be; j++) if (!bMove[j] && !(ignoreBlank && T.isBlank(bLines[j]))) candB.push(j);
      return { pairs: pairLines(candA, candB, bagA, bagB, dctx, sameKey), p: 0, ia: as, jb: bs, ae: ae, be: be };
    }

    // Works on a block until it is done (true) or the slice is used up.
    function runHunk(h, t0, sliceMs) {
      while (h.p < h.pairs.length) {
        var pi = h.pairs[h.p][0];
        var pj = h.pairs[h.p][1];
        emitA(h.ia, pi, h.jb);
        emitB(h.jb, pj, pi);
        push({ type: 'changed', aStart: pi, bStart: pj, a: [aLines[pi]], b: [bLines[pj]],
          inline: I.diff(aLines[pi], bLines[pj], o, dctx) });
        h.ia = pi + 1;
        h.jb = pj + 1;
        h.p++;
        if ((h.p & 15) === 0 && h.p < h.pairs.length && now() - t0 >= sliceMs) return false;
      }
      emitA(h.ia, h.ae, h.jb);
      emitB(h.jb, h.be, h.ae);
      return true;
    }

    var pa = 0;
    var pb = 0;
    var r = 0;
    var cur = null; // the block of changes being worked on
    var after = null; // the equal run that follows it
    var total = aLines.length + bLines.length;
    // The details get their own budget, after aligning the lines.
    var dctx = C.context(o);

    function pushEqual(e) {
      ops.push({ type: 'equal', aStart: e.ai, bStart: e.bj, a: aLines.slice(e.ai, e.ai + e.len), b: bLines.slice(e.bj, e.bj + e.len) });
    }

    function progress() {
      var done = cur ? cur.ia + cur.jb : pa + pb;
      return { done: false, progress: { done: Math.min(done, total), total: total } };
    }

    function next(sliceMs) {
      var t0 = now();
      for (;;) {
        if (cur) {
          if (!runHunk(cur, t0, sliceMs)) return progress();
          cur = null;
          if (after) { pushEqual(after); after = null; }
          if (r <= runs.length && now() - t0 >= sliceMs) return progress();
          continue;
        }
        if (r > runs.length) break;
        var ai = r < runs.length ? runs[r] : aLines.length;
        var bj = r < runs.length ? runs[r + 1] : bLines.length;
        var len = r < runs.length ? runs[r + 2] : 0;
        r += 3;
        var eq = len ? { ai: ai, bj: bj, len: len } : null;
        var gapA = pa;
        var gapB = pb;
        pa = ai + len;
        pb = bj + len;
        if (ai > gapA || bj > gapB) {
          cur = beginHunk(gapA, ai, gapB, bj);
          after = eq;
          continue;
        }
        if (eq) pushEqual(eq);
        if (r <= runs.length && now() - t0 >= sliceMs) return progress();
      }
      return {
        done: true,
        result: {
          ops: ops,
          moves: moves,
          stats: statsOf(ops, folded, moves.length),
          approximate: ctx.approximate || dctx.approximate,
          options: o,
          finalNewline: { a: T.eolOf(textA) !== '' || textA === '', b: T.eolOf(textB) !== '' || textB === '' },
          work: ctx.work + dctx.work
        }
      };
    }

    return { next: next, total: total };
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

  // Lines the options hid: shown as unchanged though their text differs
  // (case, whitespace, line endings, Unicode form), plus ignored blank
  // lines. A patch, which describes the exact texts, includes them.
  function hiddenDifferences(result) {
    var n = 0;
    var ops = result && result.ops ? result.ops : [];
    for (var k = 0; k < ops.length; k++) {
      var op = ops[k];
      if (op.ignored) { n += op.a.length + op.b.length; continue; }
      if (op.type !== 'equal') continue;
      for (var i = 0; i < op.a.length; i++) if (op.a[i] !== op.b[i]) n++;
    }
    return n;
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
    ready: true,
    SIMILARITY: SIMILARITY,
    compare: compare,
    start: start,
    hiddenDifferences: hiddenDifferences,
    apply: apply,
    rebuild: rebuild,
    similarity: function (x, y, options) {
      var o = T.normalizeOptions(options);
      return similarity(bagOf(T.lineKey(x, o)), bagOf(T.lineKey(y, o)));
    }
  };
}));
