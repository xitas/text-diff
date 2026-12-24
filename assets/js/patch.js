/* Patch: writes a unified diff (.patch) of two texts. Pure: no DOM.
 *
 * The patch always describes the real texts: they are compared exactly,
 * whatever the view's options hide. Lines are split at \n only, as git and
 * patch do, so a \r before the \n (or anywhere else) is part of the line
 * and line endings come out as they were. A last line without a line break
 * is followed by "\ No newline at end of file".
 *
 * Headers: "--- a/<name>" and "+++ b/<name>" for files (the a/ and b/
 * prefixes let git apply and patch -p1 find the file), or "--- a" and
 * "+++ b" for typed texts. Hunks carry `context` unchanged lines around
 * each change; changes closer than twice that share a hunk.
 * Exposes one global: Patch. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./diff-core.js'));
  else root.Patch = factory(root.DiffCore);
}(this, function (C) {
  'use strict';

  var NO_NEWLINE = '\\ No newline at end of file\n';

  // Lines as git sees them: each ends with \n, except maybe the last.
  function splitLines(text) {
    var out = [];
    var start = 0;
    for (var i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', start)) {
      out.push(text.slice(start, i + 1));
      start = i + 1;
    }
    if (start < text.length) out.push(text.slice(start));
    return out;
  }

  // A header name: no line breaks or tabs, which would break the format.
  function cleanName(name) {
    return String(name).replace(/[\r\n\t]+/g, ' ').trim();
  }

  function header(name, prefix) {
    var n = name ? cleanName(name) : '';
    return n ? prefix + '/' + n : prefix;
  }

  // "start,count" as unified diff writes it: 1-based start, count omitted
  // when it is 1, and for an empty range the line before it.
  function range(start, count) {
    if (count === 0) return start + ',0';
    if (count === 1) return String(start + 1);
    return (start + 1) + ',' + count;
  }

  function line(prefix, text) {
    return text.charCodeAt(text.length - 1) === 10 ? prefix + text : prefix + text + '\n' + NO_NEWLINE;
  }

  // The changed stretches between matched runs: [{ a0, a1, b0, b1 }].
  function gapsOf(runs, n, m) {
    var gaps = [];
    var pa = 0;
    var pb = 0;
    for (var r = 0; r <= runs.length; r += 3) {
      var ai = r < runs.length ? runs[r] : n;
      var bj = r < runs.length ? runs[r + 1] : m;
      if (ai > pa || bj > pb) gaps.push({ a0: pa, a1: ai, b0: pb, b1: bj });
      if (r < runs.length) { pa = ai + runs[r + 2]; pb = bj + runs[r + 2]; }
    }
    return gaps;
  }

  // options: { nameA, nameB, context (default 3) }. Returns '' when the
  // texts are identical.
  function unified(textA, textB, options) {
    options = options || {};
    var context = typeof options.context === 'number' && options.context >= 0 ? Math.floor(options.context) : 3;
    var a = splitLines(String(textA));
    var b = splitLines(String(textB));
    var dict = new Map();
    var aIds = C.intern(a, dict);
    var bIds = C.intern(b, dict);
    // A generous budget: if it runs out the patch is larger, never wrong.
    var runs = C.align(aIds, bIds, C.context({ workBudget: 2e8, timeBudgetMs: 20000 }), 'readable');
    var gaps = gapsOf(runs, a.length, b.length);
    if (!gaps.length) return '';
    var out = ['--- ' + header(options.nameA, 'a') + '\n', '+++ ' + header(options.nameB, 'b') + '\n'];
    var g = 0;
    while (g < gaps.length) {
      // Gather the gaps that share this hunk.
      var first = g;
      while (g + 1 < gaps.length && gaps[g + 1].a0 - gaps[g].a1 <= 2 * context) g++;
      var last = g;
      g++;
      var aFrom = Math.max(0, gaps[first].a0 - context);
      var aTo = Math.min(a.length, gaps[last].a1 + context);
      var bFrom = gaps[first].b0 - (gaps[first].a0 - aFrom);
      var bTo = gaps[last].b1 + (aTo - gaps[last].a1);
      var body = [];
      var i = aFrom;
      for (var k = first; k <= last; k++) {
        var gap = gaps[k];
        for (; i < gap.a0; i++) body.push(line(' ', a[i]));
        for (i = gap.a0; i < gap.a1; i++) body.push(line('-', a[i]));
        for (var j = gap.b0; j < gap.b1; j++) body.push(line('+', b[j]));
        i = gap.a1;
      }
      for (; i < aTo; i++) body.push(line(' ', a[i]));
      out.push('@@ -' + range(aFrom, aTo - aFrom) + ' +' + range(bFrom, bTo - bFrom) + ' @@\n');
      for (var x = 0; x < body.length; x++) out.push(body[x]);
    }
    return out.join('');
  }

  return {
    unified: unified,
    splitLines: splitLines
  };
}));
