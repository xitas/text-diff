/* DiffCore: sequence alignment for the diff engine. Pure: no DOM.
 *
 * Works on arrays of integers (each line or word already turned into a
 * number, equal numbers meaning equal pieces) and returns the matched runs
 * as a flat array [aStart, bStart, length, aStart, bStart, length, ...].
 *
 * - myers: Myers' O(ND) algorithm in its linear-space form. It finds the
 *   middle of the best path from both ends at once ("middle snake"), splits
 *   there, and repeats on the two halves, so memory stays O(N + M) however
 *   different the inputs are. Always minimal.
 * - readable: patience anchoring first. Lines that appear exactly once on
 *   each side are matched, the longest run of them that keeps the order is
 *   kept as anchors, and each gap between anchors is aligned on its own
 *   (anchoring again, then Myers when nothing is unique). Unique lines are
 *   the ones a person lines up by eye, so changes don't get matched against
 *   stray blank lines or braces. If anchoring ever costs more edits than
 *   the minimum (it can, when a unique line moved), the region falls back
 *   to Myers, so the result is still minimal.
 * - Budget: every step of the search is counted. When the work or time
 *   budget runs out, the regions still left are aligned by unique-line
 *   anchors only (fast, slightly less precise) and the result is marked
 *   approximate.
 * Exposes one global: DiffCore. */
(function (root, factory) {
  'use strict';
  var api = factory();
  api.factory = factory; // for building the Blob worker from loaded code
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DiffCore = api;
}(this, function () {
  'use strict';

  var now = typeof performance === 'object' && performance && typeof performance.now === 'function'
    ? function () { return performance.now(); }
    : function () { return Date.now(); };

  // Above this size (lines on both sides) a region is not double-checked
  // against Myers: the check would cost more than it is worth.
  var GUARD_LIMIT = 4000;
  var MAX_DEPTH = 64;

  function Context(opts) {
    opts = opts || {};
    this.work = 0;
    this.workBudget = opts.workBudget > 0 ? opts.workBudget : 4e7;
    this.deadline = now() + (opts.timeBudgetMs > 0 ? opts.timeBudgetMs : 4000);
    this.ticks = 0;
    this.exhausted = false;
    this.approximate = false;
  }

  // Counts work; returns true once the budget is used up.
  Context.prototype.spend = function (n) {
    if (this.exhausted) return true;
    this.work += n;
    if (this.work > this.workBudget) this.exhausted = true;
    else if ((++this.ticks & 255) === 0 && now() > this.deadline) this.exhausted = true;
    return this.exhausted;
  };

  function context(opts) {
    return new Context(opts);
  }

  // Appends a matched run, joining it to the previous one when they touch.
  function emit(out, ai, bj, len) {
    if (len <= 0) return;
    var n = out.length;
    if (n && out[n - 3] + out[n - 1] === ai && out[n - 2] + out[n - 1] === bj) out[n - 1] += len;
    else out.push(ai, bj, len);
  }

  // Finds where to split [al, ah) x [bl, bh): a point on a shortest edit
  // path, from the middle snake. Returns null when the budget runs out.
  function bisect(a, b, al, ah, bl, bh, ctx) {
    var N = ah - al;
    var M = bh - bl;
    var maxD = (N + M + 1) >> 1;
    var off = maxD + 1;
    var len = 2 * maxD + 4;
    var v1 = new Int32Array(len).fill(-1);
    var v2 = new Int32Array(len).fill(-1);
    v1[off + 1] = 0;
    v2[off + 1] = 0;
    var delta = N - M;
    var front = (delta & 1) !== 0;
    var k1s = 0;
    var k1e = 0;
    var k2s = 0;
    var k2e = 0;
    for (var d = 0; d < maxD; d++) {
      if (ctx.spend(2 * d + 2)) return null;
      var k1, i1, x1, y1, x0;
      for (k1 = -d + k1s; k1 <= d - k1e; k1 += 2) {
        i1 = off + k1;
        x1 = (k1 === -d || (k1 !== d && v1[i1 - 1] < v1[i1 + 1])) ? v1[i1 + 1] : v1[i1 - 1] + 1;
        y1 = x1 - k1;
        x0 = x1;
        while (x1 < N && y1 < M && a[al + x1] === b[bl + y1]) { x1++; y1++; }
        ctx.work += x1 - x0;
        v1[i1] = x1;
        if (x1 > N) k1e += 2;
        else if (y1 > M) k1s += 2;
        else if (front) {
          var i2 = off + delta - k1;
          if (i2 >= 0 && i2 < len && v2[i2] !== -1 && x1 >= N - v2[i2]) return [x1, y1];
        }
      }
      var k2, j2, x2, y2;
      for (k2 = -d + k2s; k2 <= d - k2e; k2 += 2) {
        j2 = off + k2;
        x2 = (k2 === -d || (k2 !== d && v2[j2 - 1] < v2[j2 + 1])) ? v2[j2 + 1] : v2[j2 - 1] + 1;
        y2 = x2 - k2;
        x0 = x2;
        while (x2 < N && y2 < M && a[ah - x2 - 1] === b[bh - y2 - 1]) { x2++; y2++; }
        ctx.work += x2 - x0;
        v2[j2] = x2;
        if (x2 > N) k2e += 2;
        else if (y2 > M) k2s += 2;
        else if (!front) {
          var j1 = off + delta - k2;
          if (j1 >= 0 && j1 < len && v1[j1] !== -1) {
            x1 = v1[j1];
            y1 = x1 - (j1 - off);
            if (x1 >= N - x2) return [x1, y1];
          }
        }
      }
    }
    // Nothing in common: no split, the region is a plain replacement.
    return [N, 0];
  }

  // Minimal alignment of a region, appended to out in order.
  function myersInto(a, b, al, ah, bl, bh, ctx, out) {
    var stack = [[al, ah, bl, bh]];
    while (stack.length) {
      var r = stack.pop();
      if (r.length === 3) { emit(out, r[0], r[1], r[2]); continue; }
      al = r[0]; ah = r[1]; bl = r[2]; bh = r[3];
      var p = 0;
      while (al + p < ah && bl + p < bh && a[al + p] === b[bl + p]) p++;
      emit(out, al, bl, p);
      al += p; bl += p;
      var s = 0;
      while (ah - s > al && bh - s > bl && a[ah - s - 1] === b[bh - s - 1]) s++;
      ah -= s; bh -= s;
      ctx.work += p + s;
      if (al === ah || bl === bh) { emit(out, ah, bh, s); continue; }
      if (s) stack.push([ah, bh, s]);
      if (ctx.exhausted) { ctx.approximate = true; continue; }
      var split = bisect(a, b, al, ah, bl, bh, ctx);
      if (!split) { ctx.approximate = true; continue; }
      var x = split[0];
      var y = split[1];
      if ((x === 0 && y === 0) || (x === ah - al && y === bh - bl) || (x === ah - al && y === 0)) continue;
      stack.push([al + x, ah, bl + y, bh]);
      stack.push([al, al + x, bl, bl + y]);
    }
  }

  // Length of the shortest edit script for a region, or -1 if over cap.
  function distance(a, b, al, ah, bl, bh, cap, ctx) {
    while (al < ah && bl < bh && a[al] === b[bl]) { al++; bl++; }
    while (ah > al && bh > bl && a[ah - 1] === b[bh - 1]) { ah--; bh--; }
    var N = ah - al;
    var M = bh - bl;
    var max = Math.min(cap, N + M);
    if (max < 0) return -1;
    var off = max + 1;
    var V = new Int32Array(2 * max + 3);
    V[off + 1] = 0;
    for (var d = 0; d <= max; d++) {
      if (ctx.spend(d + 1)) return -1;
      for (var k = -d; k <= d; k += 2) {
        var i = off + k;
        var x = (k === -d || (k !== d && V[i - 1] < V[i + 1])) ? V[i + 1] : V[i - 1] + 1;
        var y = x - k;
        var x0 = x;
        while (x < N && y < M && a[al + x] === b[bl + y]) { x++; y++; }
        ctx.work += x - x0;
        V[i] = x;
        if (x >= N && y >= M) return d;
      }
    }
    return -1;
  }

  // Longest increasing subsequence of bs (patience sorting); returns the
  // indices into bs that form it.
  function lis(bs) {
    var tails = [];
    var prev = new Int32Array(bs.length);
    for (var i = 0; i < bs.length; i++) {
      var lo = 0;
      var hi = tails.length;
      while (lo < hi) {
        var mid = (lo + hi) >> 1;
        if (bs[tails[mid]] < bs[i]) lo = mid + 1; else hi = mid;
      }
      prev[i] = lo > 0 ? tails[lo - 1] : -1;
      tails[lo] = i;
    }
    var out = new Array(tails.length);
    for (var k = tails.length - 1, j = tails[k]; k >= 0; k--, j = prev[j]) out[k] = j;
    return out;
  }

  function matchedLength(out, from) {
    var n = 0;
    for (var i = from + 2; i < out.length; i += 3) n += out[i];
    return n;
  }

  function patienceInto(a, b, al, ah, bl, bh, ctx, out, depth) {
    var p = 0;
    while (al + p < ah && bl + p < bh && a[al + p] === b[bl + p]) p++;
    emit(out, al, bl, p);
    al += p; bl += p;
    var s = 0;
    while (ah - s > al && bh - s > bl && a[ah - s - 1] === b[bh - s - 1]) s++;
    ah -= s; bh -= s;
    ctx.spend(p + s + 1);
    if (al < ah && bl < bh) alignMiddle(a, b, al, ah, bl, bh, ctx, out, depth);
    emit(out, ah, bh, s);
  }

  // Aligns a region whose first and last lines differ.
  function alignMiddle(a, b, al, ah, bl, bh, ctx, out, depth) {
    // Count each value on both sides: [countA, lastA, countB, lastB].
    var counts = new Map();
    var i, j, c;
    for (i = al; i < ah; i++) {
      c = counts.get(a[i]);
      if (c) { c[0]++; c[1] = i; } else counts.set(a[i], [1, i, 0, -1]);
    }
    var common = false;
    for (j = bl; j < bh; j++) {
      c = counts.get(b[j]);
      if (c) { c[2]++; c[3] = j; common = true; }
    }
    ctx.spend(ah - al + bh - bl);
    if (!common) return; // nothing in common: a plain replacement, exactly

    var as = [];
    var bs = [];
    for (i = al; i < ah; i++) {
      c = counts.get(a[i]);
      if (c[0] === 1 && c[2] === 1) { as.push(i); bs.push(c[3]); }
    }
    if (!as.length || depth > MAX_DEPTH) {
      myersInto(a, b, al, ah, bl, bh, ctx, out);
      return;
    }
    var keep = lis(bs);
    var start = out.length;
    var pa = al;
    var pb = bl;
    for (var k = 0; k < keep.length; k++) {
      var ai = as[keep[k]];
      var bj = bs[keep[k]];
      patienceInto(a, b, pa, ai, pb, bj, ctx, out, depth + 1);
      emit(out, ai, bj, 1);
      pa = ai + 1;
      pb = bj + 1;
    }
    patienceInto(a, b, pa, ah, pb, bh, ctx, out, depth + 1);

    // Guard: if anchoring cost more edits than the minimum, use Myers.
    var size = ah - al + bh - bl;
    if (size <= GUARD_LIMIT && !ctx.exhausted) {
      var cost = size - 2 * matchedLength(out, start);
      if (cost > 0) {
        var d = distance(a, b, al, ah, bl, bh, cost - 1, ctx);
        if (d >= 0) {
          out.length = start;
          myersInto(a, b, al, ah, bl, bh, ctx, out);
        }
      }
    }
  }

  // Aligns two integer arrays. mode: 'readable' (default) or 'minimal'.
  // Returns matched runs as a flat [aStart, bStart, length, ...] array.
  function align(a, b, ctx, mode) {
    ctx = ctx || context();
    var out = [];
    if (mode === 'minimal') {
      // Shortcut for inputs with nothing in common, which Myers would
      // otherwise spend O(N * M) steps proving.
      var seen = new Set();
      for (var i = 0; i < a.length; i++) seen.add(a[i]);
      var any = false;
      for (var j = 0; j < b.length && !any; j++) any = seen.has(b[j]);
      ctx.spend(a.length + b.length);
      if (any) myersInto(a, b, 0, a.length, 0, b.length, ctx, out);
    } else {
      patienceInto(a, b, 0, a.length, 0, b.length, ctx, out, 0);
    }
    return out;
  }

  // Turns values into small integers so they compare fast; equal values get
  // equal numbers. Shares one dictionary across calls with the same map.
  function intern(values, map) {
    var ids = new Int32Array(values.length);
    for (var i = 0; i < values.length; i++) {
      var id = map.get(values[i]);
      if (id === undefined) { id = map.size; map.set(values[i], id); }
      ids[i] = id;
    }
    return ids;
  }

  return {
    context: context,
    align: align,
    distance: function (a, b, cap, ctx) { return distance(a, b, 0, a.length, 0, b.length, cap, ctx || context()); },
    intern: intern,
    lis: lis,
    GUARD_LIMIT: GUARD_LIMIT
  };
}));
