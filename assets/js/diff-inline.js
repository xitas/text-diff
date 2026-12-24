/* DiffInline: what changed inside a changed line or paragraph. Pure: no
 * DOM.
 *
 * Word level first: both lines are cut into word pieces with
 * Intl.Segmenter (words, runs of spaces and each punctuation mark are their
 * own pieces) and aligned like lines are. Short equal stretches of only
 * spaces or punctuation between two changes are folded into them, so
 * "quick brown" -> "slow red" reads as one replacement rather than word,
 * space, word.
 *
 * Character level for short edits: when one word is replaced by one word,
 * at most 2 characters are removed or added (a swapped letter counts as
 * one of each) and at least half of the longer word stays (a typo, a
 * plural, an accent), the edit is shown character by character instead. Characters are grapheme clusters, so an emoji, a flag
 * or a letter with its accent is never split.
 *
 * Parts: { type: 'equal', a, b } (a and b can differ when options ignore
 * the difference), { type: 'removed', a } and { type: 'added', b }.
 * Whitespace-only parts that the whitespace option ignores carry
 * ignored: true. Joining the a texts gives line A, the b texts line B.
 * Exposes one global: DiffInline. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./diff-text.js'), require('./diff-core.js'));
    module.exports.factory = factory;
  } else {
    root.DiffInline = factory(root.DiffText, root.DiffCore);
    root.DiffInline.factory = factory; // for building the Blob worker
  }
}(this, function (T, C) {
  'use strict';

  var MAX_FOLD = 3; // longest space/punctuation stretch folded into changes
  var MAX_CHAR_EDITS = 2;
  var MAX_CHAR_WORD = 40; // graphemes
  var SOFT = /^[\s\p{P}]*$/u;
  var WORDY = /^[\p{L}\p{N}\p{M}_'\u2019.]+$/u;
  var SPACE = /^\s+$/;

  function keysOf(pieces, o) {
    var keys = new Array(pieces.length);
    for (var i = 0; i < pieces.length; i++) keys[i] = T.pieceKey(pieces[i], o);
    if (o.ignoreWhitespace === 'trailing') {
      // Spaces just before the line break, or at the very end, don't count.
      for (var k = pieces.length - 1; k >= 0; k--) {
        var p = pieces[k];
        if (p === '\n' || p === '\r\n' || p === '\r') continue;
        if (SPACE.test(p)) { keys[k] = ''; continue; }
        break;
      }
    }
    return keys;
  }

  // Builds parts from pieces and matched runs.
  function partsFrom(aP, bP, runs) {
    var parts = [];
    var pa = 0;
    var pb = 0;
    for (var r = 0; r <= runs.length; r += 3) {
      var ai = r < runs.length ? runs[r] : aP.length;
      var bj = r < runs.length ? runs[r + 1] : bP.length;
      var len = r < runs.length ? runs[r + 2] : 0;
      if (ai > pa) parts.push({ type: 'removed', a: aP.slice(pa, ai).join('') });
      if (bj > pb) parts.push({ type: 'added', b: bP.slice(pb, bj).join('') });
      if (len) parts.push({ type: 'equal', a: aP.slice(ai, ai + len).join(''), b: bP.slice(bj, bj + len).join('') });
      pa = ai + len;
      pb = bj + len;
    }
    return parts;
  }

  // Joins neighbours of the same type and puts removed before added within
  // each change.
  function tidy(parts) {
    var out = [];
    var i = 0;
    while (i < parts.length) {
      if (parts[i].type === 'equal') {
        var eq = { type: 'equal', a: '', b: '' };
        while (i < parts.length && parts[i].type === 'equal') { eq.a += parts[i].a; eq.b += parts[i].b; i++; }
        out.push(eq);
        continue;
      }
      var rem = '';
      var add = '';
      while (i < parts.length && parts[i].type !== 'equal') {
        if (parts[i].type === 'removed') rem += parts[i].a; else add += parts[i].b;
        i++;
      }
      if (rem) out.push({ type: 'removed', a: rem });
      if (add) out.push({ type: 'added', b: add });
    }
    return out;
  }

  // Folds short space/punctuation-only equal parts between changes.
  function fold(parts) {
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      var before = out.length && out[out.length - 1].type !== 'equal';
      var after = i + 1 < parts.length && parts[i + 1].type !== 'equal';
      if (p.type === 'equal' && before && after && p.a === p.b && p.a.length <= MAX_FOLD && SOFT.test(p.a)) {
        out.push({ type: 'removed', a: p.a }, { type: 'added', b: p.b });
      } else {
        out.push(p);
      }
    }
    return tidy(out);
  }

  // Character-level parts for a short word edit, or null if not suitable.
  function charParts(a, b, o, ctx) {
    if (!WORDY.test(a) || !WORDY.test(b)) return null;
    var ga = T.graphemes(a);
    var gb = T.graphemes(b);
    if (ga.length > MAX_CHAR_WORD || gb.length > MAX_CHAR_WORD) return null;
    var dict = new Map();
    var ka = C.intern(ga.map(function (g) { return T.pieceKey(g, o); }), dict);
    var kb = C.intern(gb.map(function (g) { return T.pieceKey(g, o); }), dict);
    var runs = C.align(ka, kb, ctx, 'minimal');
    var kept = 0;
    for (var r = 2; r < runs.length; r += 3) kept += runs[r];
    var edits = ga.length + gb.length - 2 * kept;
    var longer = Math.max(ga.length, gb.length);
    if (edits > MAX_CHAR_EDITS || kept * 2 < longer) return null;
    return tidy(partsFrom(ga, gb, runs));
  }

  function refine(parts, o, ctx) {
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      var q = parts[i + 1];
      if (p.type === 'removed' && q && q.type === 'added') {
        var chars = charParts(p.a, q.b, o, ctx);
        if (chars) {
          for (var k = 0; k < chars.length; k++) out.push(chars[k]);
          i++;
          continue;
        }
      }
      out.push(p);
    }
    return out;
  }

  // With all whitespace ignored, spaces at the edges of a changed part are
  // split off so they can be marked ignored on their own.
  function splitEdges(parts) {
    var out = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      var key = p.type === 'removed' ? 'a' : p.type === 'added' ? 'b' : null;
      var m = key ? /^([^\S\r\n]*)([^]*?)([^\S\r\n]*)$/.exec(p[key]) : null;
      if (!m || !m[2] || (!m[1] && !m[3])) { out.push(p); continue; }
      [m[1], m[2], m[3]].forEach(function (t) {
        if (!t) return;
        var q = { type: p.type };
        q[key] = t;
        out.push(q);
      });
    }
    return out;
  }

  function markIgnored(parts, o) {
    if (o.ignoreWhitespace === 'none') return parts;
    if (o.ignoreWhitespace === 'all' || o.ignoreWhitespace === 'trailing') parts = splitEdges(parts);
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i];
      if (p.type === 'equal') continue;
      var side = p.type === 'removed' ? 'a' : 'b';
      var text = p[side];
      if (!SPACE.test(text) || /[\r\n]/.test(text)) continue;
      if (o.ignoreWhitespace === 'all') p.ignored = true;
      else if (o.ignoreWhitespace === 'trailing' && restIsBlank(parts, i + 1, side)) p.ignored = true;
    }
    return parts;
  }

  // True when everything after index from on one side is whitespace.
  function restIsBlank(parts, from, side) {
    for (var k = from; k < parts.length; k++) {
      var t = parts[k][side];
      if (t !== undefined && !/^\s*$/.test(t)) return false;
    }
    return true;
  }

  // Character by character over the whole line (the "characters" detail
  // level), on grapheme clusters.
  function chars(a, b, o, ctx) {
    var ga = T.graphemes(a);
    var gb = T.graphemes(b);
    ctx.spend(ga.length + gb.length);
    var dict = new Map();
    var runs = C.align(C.intern(keysOf(ga, o), dict), C.intern(keysOf(gb, o), dict), ctx, 'minimal');
    return markIgnored(tidy(partsFrom(ga, gb, runs)), o);
  }

  // Word and character changes between two lines (with their endings).
  // level: 'words' (default: words, and characters for short word edits)
  // or 'chars' (characters throughout).
  function diff(a, b, options, ctx, level) {
    var o = T.normalizeOptions(options);
    ctx = ctx || C.context(o);
    if (a === b) return a === '' ? [] : [{ type: 'equal', a: a, b: b }];
    if (ctx.exhausted) {
      ctx.approximate = true;
      return tidy([{ type: 'removed', a: a }, { type: 'added', b: b }].filter(function (p) { return (p.a || p.b) !== ''; }));
    }
    if (level === 'chars') return chars(a, b, o, ctx);
    var aP = T.words(a);
    var bP = T.words(b);
    ctx.spend(aP.length + bP.length);
    var dict = new Map();
    var aIds = C.intern(keysOf(aP, o), dict);
    var bIds = C.intern(keysOf(bP, o), dict);
    var runs = C.align(aIds, bIds, ctx, 'readable');
    var parts = fold(tidy(partsFrom(aP, bP, runs)));
    return markIgnored(refine(parts, o, ctx), o);
  }

  return {
    diff: diff,
    MAX_CHAR_EDITS: MAX_CHAR_EDITS
  };
}));
