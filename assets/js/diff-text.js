/* DiffText: text helpers for the diff engine. Pure: no DOM.
 * - Lines: split a text into lines that keep their own line ending, so
 *   joining them gives back the text exactly.
 * - Options: check diff options and turn a line or word into the key
 *   that is compared (whitespace, case, line endings, Unicode form).
 * - Pieces: grapheme clusters and word pieces (Intl.Segmenter, with a
 *   regular-expression fallback), never splitting a character made of
 *   several code points.
 * Exposes one global: DiffText. */
(function (root, factory) {
  'use strict';
  var api = factory();
  api.factory = factory; // for building the Blob worker from loaded code
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.DiffText = api;
}(this, function () {
  'use strict';

  // ---------- Options ----------

  var WHITESPACE_MODES = ['none', 'all', 'trailing', 'amount'];
  var ALGORITHMS = ['readable', 'minimal'];

  var DEFAULTS = {
    ignoreWhitespace: 'none', // 'none' | 'all' | 'trailing' | 'amount'
    ignoreCase: false,
    ignoreBlankLines: false,
    normalizeLineEndings: true, // \r\n, \r and \n compare the same
    normalizeUnicode: true, // compare in NFC form
    algorithm: 'readable', // 'readable' | 'minimal' (pure Myers, no cleanup)
    detectMoves: true,
    workBudget: 40000000, // steps of the diff search before falling back
    timeBudgetMs: 4000, // wall-clock limit before falling back
    alignTimeBudgetMs: 0 // limit for aligning the lines alone (0: timeBudgetMs)
  };

  function positive(n) {
    return typeof n === 'number' && n > 0 && n <= 1e12;
  }

  // Returns a complete, valid options object; bad values get the default.
  function normalizeOptions(input) {
    var o = {};
    var src = input && typeof input === 'object' ? input : {};
    var has = function (k) { return Object.prototype.hasOwnProperty.call(src, k); };
    o.ignoreWhitespace = has('ignoreWhitespace') && WHITESPACE_MODES.indexOf(src.ignoreWhitespace) !== -1
      ? src.ignoreWhitespace : DEFAULTS.ignoreWhitespace;
    o.algorithm = has('algorithm') && ALGORITHMS.indexOf(src.algorithm) !== -1 ? src.algorithm : DEFAULTS.algorithm;
    ['ignoreCase', 'ignoreBlankLines', 'normalizeLineEndings', 'normalizeUnicode', 'detectMoves'].forEach(function (k) {
      o[k] = has(k) && typeof src[k] === 'boolean' ? src[k] : DEFAULTS[k];
    });
    o.workBudget = has('workBudget') && positive(src.workBudget) ? src.workBudget : DEFAULTS.workBudget;
    o.timeBudgetMs = has('timeBudgetMs') && positive(src.timeBudgetMs) ? src.timeBudgetMs : DEFAULTS.timeBudgetMs;
    o.alignTimeBudgetMs = has('alignTimeBudgetMs') && positive(src.alignTimeBudgetMs) ? Math.min(src.alignTimeBudgetMs, o.timeBudgetMs) : o.timeBudgetMs;
    return o;
  }

  // ---------- Lines ----------

  // Splits text into lines, each keeping its ending (\r\n, \n or \r).
  // The last line may have no ending. '' gives [].
  function splitLines(text) {
    var lines = [];
    var start = 0;
    var n = text.length;
    for (var i = 0; i < n; i++) {
      var c = text.charCodeAt(i);
      if (c === 10) {
        lines.push(text.slice(start, i + 1));
        start = i + 1;
      } else if (c === 13) {
        if (i + 1 < n && text.charCodeAt(i + 1) === 10) i++;
        lines.push(text.slice(start, i + 1));
        start = i + 1;
      }
    }
    if (start < n) lines.push(text.slice(start));
    return lines;
  }

  function eolOf(line) {
    var n = line.length;
    if (n && line.charCodeAt(n - 1) === 10) return n > 1 && line.charCodeAt(n - 2) === 13 ? '\r\n' : '\n';
    if (n && line.charCodeAt(n - 1) === 13) return '\r';
    return '';
  }

  function contentOf(line) {
    return line.slice(0, line.length - eolOf(line).length);
  }

  var NON_ASCII = /[^\u0000-\u007f]/;
  var BLANK = /^\s*$/;
  var PUNCT_ONLY = /^[\s\p{P}\p{S}]*$/u;

  function isBlank(line) {
    return BLANK.test(line);
  }

  // Blank, or only brackets and punctuation: a lone "}" or ");".
  function isPunctuation(line) {
    return PUNCT_ONLY.test(contentOf(line));
  }

  // A line too slight to mean anything on its own: blank, only brackets or
  // punctuation, or fewer than 4 visible characters.
  function isTrivial(line) {
    var c = contentOf(line);
    if (PUNCT_ONLY.test(c)) return true;
    return c.replace(/\s+/g, '').length < 4;
  }

  // Case folding: upper then lower also folds ß/SS and similar pairs.
  function fold(s) {
    return s.toUpperCase().toLowerCase();
  }

  // Applies whitespace, Unicode and case options to a piece of text.
  function transform(s, o) {
    if (o.normalizeUnicode && NON_ASCII.test(s)) s = s.normalize('NFC');
    switch (o.ignoreWhitespace) {
      case 'all': s = s.replace(/\s+/g, ''); break;
      case 'trailing': s = s.replace(/\s+$/, ''); break;
      case 'amount': s = s.replace(/\s+/g, ' ').replace(/ $/, ''); break;
      default: break;
    }
    if (o.ignoreCase) s = fold(s);
    return s;
  }

  // The compared form of a whole line. With normalizeLineEndings the ending
  // is left out entirely (so a missing final line break is not a change);
  // without it, the ending is part of the key.
  function lineKey(line, o) {
    var eol = eolOf(line);
    var key = transform(line.slice(0, line.length - eol.length), o);
    return o.normalizeLineEndings ? key : key + '\u0000' + eol;
  }

  // The compared form of one word piece from Intl.Segmenter.
  function pieceKey(piece, o) {
    if (piece === '\r\n' || piece === '\n' || piece === '\r') return o.normalizeLineEndings ? '\n' : piece;
    if (BLANK.test(piece)) {
      if (o.ignoreWhitespace === 'all' || o.ignoreWhitespace === 'amount') return ' ';
      return piece;
    }
    return transform(piece, o);
  }

  // ---------- Graphemes and words ----------

  var Segmenter = typeof Intl === 'object' && Intl && typeof Intl.Segmenter === 'function' ? Intl.Segmenter : null;
  var graphemeSegmenter = null;
  var wordSegmenter = null;

  // Fallback grapheme cluster: \r\n, a flag (two regional indicators), or a
  // base character with its marks, variation selectors, skin tones, tags
  // and zero-width-joined followers.
  var EXTEND = '[\\p{M}\\u200D\\uFE0E\\uFE0F\\u{1F3FB}-\\u{1F3FF}\\u{E0020}-\\u{E007F}]';
  var GRAPHEME_SRC = '\\r\\n|\\p{Regional_Indicator}{2}|[^]' + '(?:' + EXTEND + '*\\u200D[^]|' + EXTEND + ')*';
  var GRAPHEME_RE = new RegExp(GRAPHEME_SRC, 'gu');
  var WORD_RE = new RegExp('\\r\\n|[\\n\\r]|[^\\S\\r\\n]+|[\\p{L}\\p{N}_](?:[\\p{L}\\p{N}\\p{M}_]|[\'\u2019.](?=[\\p{L}\\p{N}]))*|' + GRAPHEME_SRC, 'gu');

  function graphemesFallback(s) {
    return s.match(GRAPHEME_RE) || [];
  }

  function wordsFallback(s) {
    return s.match(WORD_RE) || [];
  }

  // Splits into grapheme clusters (user-perceived characters).
  function graphemes(s) {
    if (!Segmenter) return graphemesFallback(s);
    if (!graphemeSegmenter) graphemeSegmenter = new Segmenter(undefined, { granularity: 'grapheme' });
    var out = [];
    var it = graphemeSegmenter.segment(s)[Symbol.iterator]();
    for (var r = it.next(); !r.done; r = it.next()) out.push(r.value.segment);
    return out;
  }

  // Splits into word pieces: words, runs of spaces, line breaks and single
  // punctuation marks or symbols each become their own piece.
  function words(s) {
    if (!Segmenter) return wordsFallback(s);
    if (!wordSegmenter) wordSegmenter = new Segmenter(undefined, { granularity: 'word' });
    var out = [];
    var it = wordSegmenter.segment(s)[Symbol.iterator]();
    for (var r = it.next(); !r.done; r = it.next()) out.push(r.value.segment);
    return out;
  }

  return {
    DEFAULTS: DEFAULTS,
    WHITESPACE_MODES: WHITESPACE_MODES.slice(),
    normalizeOptions: normalizeOptions,
    splitLines: splitLines,
    eolOf: eolOf,
    contentOf: contentOf,
    isBlank: isBlank,
    isTrivial: isTrivial,
    isPunctuation: isPunctuation,
    transform: transform,
    lineKey: lineKey,
    pieceKey: pieceKey,
    graphemes: graphemes,
    words: words,
    graphemesFallback: graphemesFallback,
    wordsFallback: wordsFallback,
    hasSegmenter: !!Segmenter
  };
}));
