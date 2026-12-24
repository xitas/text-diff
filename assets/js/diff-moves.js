/* DiffMoves: finds blocks of lines removed in one place and added,
 * unchanged, somewhere else. Pure: no DOM.
 *
 * Only lines the alignment left unmatched take part: removed lines in A,
 * added lines in B. A block is the longest run of lines that are equal on
 * both sides (under the options), with blank lines trimmed from its ends.
 *
 * Trivial lines (blank, only brackets or punctuation, fewer than 4 visible
 * characters) never start a match: a lone "}" or blank line turns up
 * everywhere, so matching it says nothing about a move. They may sit inside
 * a block that real lines hold together.
 *
 * A block counts as moved when it carries real content: at least 2
 * non-trivial lines with 24 visible characters between them, or a single
 * line or paragraph of at least 64 visible characters. Shorter matches
 * (a repeated "return x;", a heading word) are too likely to be chance.
 * Larger blocks are taken first; a line belongs to at most one move.
 * Exposes one global: DiffMoves. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./diff-text.js'));
    module.exports.factory = factory;
  } else {
    root.DiffMoves = factory(root.DiffText);
    root.DiffMoves.factory = factory; // for building the Blob worker
  }
}(this, function (T) {
  'use strict';

  var MIN_LINES = 2;
  var MIN_CHARS = 24;
  var MIN_CHARS_SINGLE = 64;
  var MAX_CANDIDATES = 32; // places tried per line, so repeats stay cheap

  function visible(line) {
    return line.replace(/\s+/g, '').length;
  }

  // aFree[i] / bFree[j] are 1 for lines the alignment left unmatched.
  // Returns moves sorted by aStart: { id, aStart, aEnd, bStart, bEnd }.
  function find(aLines, bLines, aIds, bIds, aFree, bFree, ctx) {
    var n = aLines.length;
    var m = bLines.length;
    var trivialA = new Int8Array(n);
    var i, j;
    for (i = 0; i < n; i++) if (aFree[i]) trivialA[i] = T.isTrivial(aLines[i]) ? 1 : 0;

    var index = new Map();
    for (j = 0; j < m; j++) {
      if (!bFree[j] || T.isTrivial(bLines[j])) continue;
      var list = index.get(bIds[j]);
      if (!list) index.set(bIds[j], (list = []));
      if (list.length < MAX_CANDIDATES) list.push(j);
    }
    if (ctx) ctx.spend(n + m);

    var seen = new Set();
    var cands = [];
    for (i = 0; i < n; i++) {
      if (!aFree[i] || trivialA[i]) continue;
      var places = index.get(aIds[i]);
      if (!places) continue;
      for (var c = 0; c < places.length; c++) {
        var s = i;
        var t = places[c];
        while (s > 0 && t > 0 && aFree[s - 1] && bFree[t - 1] && aIds[s - 1] === bIds[t - 1]) { s--; t--; }
        var id = s * (m + 1) + t;
        if (seen.has(id)) continue;
        seen.add(id);
        var e = i;
        var f = places[c];
        while (e < n && f < m && aFree[e] && bFree[f] && aIds[e] === bIds[f]) { e++; f++; }
        if (ctx && ctx.spend(e - s + 1)) break;
        // Trim blank lines from both ends.
        while (s < e && T.isBlank(aLines[s])) { s++; t++; }
        while (e > s && T.isBlank(aLines[e - 1])) { e--; f--; }
        var lines = 0;
        var chars = 0;
        for (var k = s; k < e; k++) {
          if (T.isTrivial(aLines[k])) continue;
          lines++;
          chars += visible(aLines[k]);
        }
        if ((lines >= MIN_LINES && chars >= MIN_CHARS) || chars >= MIN_CHARS_SINGLE) {
          cands.push({ aStart: s, bStart: t, len: e - s, weight: chars });
        }
      }
    }

    cands.sort(function (x, y) { return y.weight - x.weight || x.aStart - y.aStart || x.bStart - y.bStart; });
    var usedA = new Uint8Array(n);
    var usedB = new Uint8Array(m);
    var moves = [];
    for (var q = 0; q < cands.length; q++) {
      var cand = cands[q];
      var free = true;
      for (var x = 0; x < cand.len && free; x++) free = !usedA[cand.aStart + x] && !usedB[cand.bStart + x];
      if (!free) continue;
      for (x = 0; x < cand.len; x++) { usedA[cand.aStart + x] = 1; usedB[cand.bStart + x] = 1; }
      moves.push({ aStart: cand.aStart, aEnd: cand.aStart + cand.len, bStart: cand.bStart, bEnd: cand.bStart + cand.len });
    }
    moves.sort(function (x, y) { return x.aStart - y.aStart; });
    for (var z = 0; z < moves.length; z++) moves[z].id = z + 1;
    return moves;
  }

  return {
    find: find,
    MIN_LINES: MIN_LINES,
    MIN_CHARS: MIN_CHARS,
    MIN_CHARS_SINGLE: MIN_CHARS_SINGLE
  };
}));
