/* Invisible: finds differences between two texts that can't be seen, and
 * says exactly what they are, with counts and line numbers. Pure: no DOM.
 *
 * Whole texts: line endings (\r\n, \n or \r) and texts that mix them, and
 * a byte order mark on only one side.
 * Line by line: the two texts are lined up by a key that ignores every
 * invisible difference (line endings, trailing and repeated whitespace,
 * tabs, special spaces, invisible characters, Unicode form, look-alike
 * letters). For each pair of lines lined up this way whose text still
 * differs, the reasons are named: trailing spaces, tabs versus spaces,
 * no-break and other special spaces, zero-width and other invisible
 * characters, Unicode normalization, and look-alike letters from other
 * alphabets (a Latin a and a Cyrillic а).
 *
 * find(textA, textB, { bomA, bomB }) returns [{ kind, text }].
 * Exposes one global: Invisible. */
(function (root, factory) {
  'use strict';
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./diff-text.js'), require('./diff-core.js'));
  else root.Invisible = factory(root.DiffText, root.DiffCore);
}(this, function (T, C) {
  'use strict';

  var MAX_LISTED = 8;

  // Invisible characters, with names people can look up.
  var INVISIBLE_NAMES = {
    0x200b: 'zero width space', 0x200c: 'zero width non-joiner', 0x200d: 'zero width joiner',
    0x2060: 'word joiner', 0xfeff: 'zero width no-break space (byte order mark)', 0x00ad: 'soft hyphen',
    0x180e: 'Mongolian vowel separator', 0x200e: 'left-to-right mark', 0x200f: 'right-to-left mark',
    0x202a: 'left-to-right embedding', 0x202b: 'right-to-left embedding', 0x202c: 'pop directional formatting',
    0x202d: 'left-to-right override', 0x202e: 'right-to-left override', 0x2066: 'left-to-right isolate',
    0x2067: 'right-to-left isolate', 0x2068: 'first strong isolate', 0x2069: 'pop directional isolate',
    0x2061: 'function application', 0x2062: 'invisible times', 0x2063: 'invisible separator', 0x2064: 'invisible plus',
    0x034f: 'combining grapheme joiner', 0x115f: 'Hangul choseong filler', 0x3164: 'Hangul filler'
  };
  var INVISIBLE = /[\u200b-\u200f\u2060-\u2064\ufeff\u00ad\u180e\u202a-\u202e\u2066-\u2069\u034f\u115f\u3164]/g;
  // Spaces other than the plain one and the tab.
  var SPECIAL_SPACE = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/g;
  var SPACE_NAMES = { 0xa0: 'no-break space', 0x202f: 'narrow no-break space', 0x3000: 'ideographic space', 0x2009: 'thin space', 0x2002: 'en space', 0x2003: 'em space' };

  // Look-alike letters from other alphabets, and the Latin letter they
  // pass for.
  var CONFUSABLE = {};
  var pairs = [
    // Cyrillic
    ['а', 'a'], ['е', 'e'], ['о', 'o'], ['р', 'p'], ['с', 'c'], ['у', 'y'], ['х', 'x'], ['і', 'i'], ['ј', 'j'],
    ['ѕ', 's'], ['ԁ', 'd'], ['ԛ', 'q'], ['ԝ', 'w'], ['һ', 'h'], ['ӏ', 'l'], ['ү', 'y'],
    ['А', 'A'], ['В', 'B'], ['Е', 'E'], ['К', 'K'], ['М', 'M'], ['Н', 'H'], ['О', 'O'], ['Р', 'P'], ['С', 'C'],
    ['Т', 'T'], ['Х', 'X'], ['У', 'Y'], ['І', 'I'], ['Ј', 'J'], ['Ѕ', 'S'],
    // Greek
    ['Α', 'A'], ['Β', 'B'], ['Ε', 'E'], ['Ζ', 'Z'], ['Η', 'H'], ['Ι', 'I'], ['Κ', 'K'], ['Μ', 'M'], ['Ν', 'N'],
    ['Ο', 'O'], ['Ρ', 'P'], ['Τ', 'T'], ['Υ', 'Y'], ['Χ', 'X'], ['ο', 'o'], ['ν', 'v'], ['ι', 'i'], ['α', 'a']
  ];
  for (var p = 0; p < pairs.length; p++) CONFUSABLE[pairs[p][0]] = pairs[p][1];

  function scriptOf(ch) {
    var c = ch.codePointAt(0);
    if (c >= 0x0400 && c <= 0x052f) return 'Cyrillic';
    if (c >= 0x0370 && c <= 0x03ff) return 'Greek';
    if (c >= 0xff01 && c <= 0xff5e) return 'fullwidth';
    return 'Latin';
  }

  function hex(c) {
    return 'U+' + c.toString(16).toUpperCase().padStart(4, '0');
  }

  // The form two look-alike strings share: other alphabets' look-alikes and
  // fullwidth letters become Latin.
  function skeleton(s) {
    var out = '';
    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      var c = ch.charCodeAt(0);
      if (CONFUSABLE[ch]) out += CONFUSABLE[ch];
      else if (c >= 0xff01 && c <= 0xff5e) out += String.fromCharCode(c - 0xfee0);
      else out += ch;
    }
    return out;
  }

  function stripInvisible(s) { return s.replace(INVISIBLE, ''); }

  // Visible content only: no invisibles, spaces made plain and single.
  function squash(s) {
    return stripInvisible(s).replace(SPECIAL_SPACE, ' ').replace(/[ \t]+/g, ' ').trim();
  }

  // The key lines are lined up by: blind to every invisible difference.
  function deepKey(line) {
    return skeleton(squash(T.contentOf(line)).normalize('NFC'));
  }

  function count(s, re) {
    var m = s.match(re);
    return m ? m.length : 0;
  }

  function listLines(nums) {
    var shown = nums.slice(0, MAX_LISTED);
    var text = shown.length === 1 ? 'line ' + shown[0] : 'lines ' + shown.slice(0, -1).join(', ') + ' and ' + shown[shown.length - 1];
    if (nums.length > MAX_LISTED) text = 'lines ' + shown.join(', ') + ' and ' + (nums.length - MAX_LISTED) + ' more';
    return text;
  }

  // "on 2 lines (lines 3 and 8)", or with separate numbers for each text.
  function where(found) {
    var n = found.length;
    var as = found.map(function (f) { return f[0]; });
    var bs = found.map(function (f) { return f[1]; });
    var same = as.every(function (x, i) { return x === bs[i]; });
    var head = 'on ' + n + (n === 1 ? ' line' : ' lines');
    return same ? head + ' (' + listLines(as) + ')' : head + ' (original ' + listLines(as) + '; changed ' + listLines(bs) + ')';
  }

  var STYLE_NAMES = { '\r\n': '\\r\\n (Windows)', '\n': '\\n (Unix)', '\r': '\\r (old Mac)' };

  // Line-ending counts and the line numbers of each style.
  function endings(lines) {
    var styles = { '\r\n': [], '\n': [], '\r': [] };
    for (var i = 0; i < lines.length; i++) {
      var e = T.eolOf(lines[i]);
      if (e) styles[e].push(i + 1);
    }
    return styles;
  }

  function used(styles) {
    return Object.keys(styles).filter(function (k) { return styles[k].length; })
      .sort(function (x, y) { return styles[y].length - styles[x].length; });
  }

  function endingNotes(la, lb) {
    var notes = [];
    var sa = endings(la);
    var sb = endings(lb);
    var ua = used(sa);
    var ub = used(sb);
    if (ua.length && ub.length && ua[0] !== ub[0]) {
      notes.push({ kind: 'line-endings', text: 'Line endings differ: the original uses ' + STYLE_NAMES[ua[0]] + ' on ' + sa[ua[0]].length +
        (sa[ua[0]].length === 1 ? ' line' : ' lines') + ', the changed text uses ' + STYLE_NAMES[ub[0]] + ' on ' + sb[ub[0]].length +
        (sb[ub[0]].length === 1 ? ' line' : ' lines') + '.' });
    }
    [['A', sa, ua], ['B', sb, ub]].forEach(function (t) {
      if (t[2].length < 2) return;
      var parts = t[2].map(function (k) { return t[1][k].length + ' ' + STYLE_NAMES[k]; });
      var minority = [];
      for (var k = 1; k < t[2].length; k++) minority = minority.concat(t[1][t[2][k]]);
      minority.sort(function (x, y) { return x - y; });
      notes.push({ kind: 'mixed-endings', text: 'Text ' + t[0] + ' mixes line endings: ' + parts.join(' and ') + ' (the less common on ' + listLines(minority) + ').' });
    });
    return notes;
  }

  function names(chars, table) {
    var seen = [];
    for (var i = 0; i < chars.length; i++) {
      var c = chars[i].charCodeAt(0);
      var label = (table[c] || 'invisible character') + ' (' + hex(c) + ')';
      if (seen.indexOf(label) === -1) seen.push(label);
    }
    return seen.join(', ');
  }

  // find(textA, textB, { bomA, bomB }) -> [{ kind, text }]
  function find(textA, textB, options) {
    options = options || {};
    var notes = [];
    var a = String(textA);
    var b = String(textB);
    var bomA = !!options.bomA || a.charCodeAt(0) === 0xfeff;
    var bomB = !!options.bomB || b.charCodeAt(0) === 0xfeff;
    if (a.charCodeAt(0) === 0xfeff) a = a.slice(1);
    if (b.charCodeAt(0) === 0xfeff) b = b.slice(1);
    if (bomA !== bomB) {
      notes.push({ kind: 'bom', text: 'A byte order mark (an invisible mark at the very start) is only in the ' + (bomA ? 'original' : 'changed text') + '.' });
    }
    var la = T.splitLines(a);
    var lb = T.splitLines(b);
    notes = notes.concat(endingNotes(la, lb));

    // Line up lines by their deep key and look at pairs that still differ.
    var dict = new Map();
    var runs = C.align(C.intern(la.map(deepKey), dict), C.intern(lb.map(deepKey), dict), C.context(), 'readable');
    var found = { trailing: [], tabs: [], spaces: [], invisible: [], normalization: [], lookalike: [] };
    var invisibleChars = '';
    var spaceChars = '';
    var lookalikes = [];
    for (var r = 0; r < runs.length; r += 3) {
      for (var k = 0; k < runs[r + 2]; k++) {
        var i = runs[r] + k;
        var j = runs[r + 1] + k;
        var x = T.contentOf(la[i]);
        var y = T.contentOf(lb[j]);
        if (x === y) continue;
        var at = [i + 1, j + 1];
        var tx = x.match(/[ \t\u00a0]*$/)[0];
        var ty = y.match(/[ \t\u00a0]*$/)[0];
        if (tx !== ty) found.trailing.push(at);
        var bodyX = x.slice(0, x.length - tx.length);
        var bodyY = y.slice(0, y.length - ty.length);
        if (count(bodyX, /\t/g) !== count(bodyY, /\t/g)) found.tabs.push(at);
        if (count(x, SPECIAL_SPACE) !== count(y, SPECIAL_SPACE) || (x.match(SPECIAL_SPACE) || []).join('') !== (y.match(SPECIAL_SPACE) || []).join('')) {
          found.spaces.push(at);
          spaceChars += (x.match(SPECIAL_SPACE) || []).join('') + (y.match(SPECIAL_SPACE) || []).join('');
        }
        var ix = (x.match(INVISIBLE) || []).join('');
        var iy = (y.match(INVISIBLE) || []).join('');
        if (ix !== iy) { found.invisible.push(at); invisibleChars += ix + iy; }
        var sx = squash(x);
        var sy = squash(y);
        if (sx !== sy && sx.normalize('NFC') === sy.normalize('NFC')) found.normalization.push(at);
        var nx = sx.normalize('NFC');
        var ny = sy.normalize('NFC');
        if (nx !== ny && nx.length === ny.length) {
          var any = false;
          for (var c = 0; c < nx.length; c++) {
            if (nx[c] === ny[c]) continue;
            var lx = skeleton(nx[c]);
            if (lx !== skeleton(ny[c])) continue;
            any = true;
            var label = scriptOf(nx[c]) + ' ' + nx[c] + ' (' + hex(nx.charCodeAt(c)) + ') and ' + scriptOf(ny[c]) + ' ' + ny[c] + ' (' + hex(ny.charCodeAt(c)) + ')';
            if (lookalikes.indexOf(label) === -1) lookalikes.push(label);
          }
          if (any) found.lookalike.push(at);
        }
      }
    }
    if (found.trailing.length) notes.push({ kind: 'trailing', text: 'Trailing spaces differ ' + where(found.trailing) + '.' });
    if (found.tabs.length) notes.push({ kind: 'tabs', text: 'Tabs and spaces differ ' + where(found.tabs) + '.' });
    if (found.spaces.length) notes.push({ kind: 'spaces', text: 'Special spaces differ ' + where(found.spaces) + ': ' + names(spaceChars, SPACE_NAMES) + '.' });
    if (found.invisible.length) notes.push({ kind: 'invisible', text: 'Invisible characters differ ' + where(found.invisible) + ': ' + names(invisibleChars, INVISIBLE_NAMES) + '.' });
    if (found.normalization.length) {
      notes.push({ kind: 'normalization', text: 'Unicode normalization differs ' + where(found.normalization) +
        ': the same letters are stored as one character in one text and as a letter plus accent in the other.' });
    }
    if (found.lookalike.length) {
      notes.push({ kind: 'lookalike', text: 'Look-alike letters from different alphabets ' + where(found.lookalike) + ': ' +
        lookalikes.slice(0, 4).join('; ') + (lookalikes.length > 4 ? '; and ' + (lookalikes.length - 4) + ' more' : '') + '.' });
    }
    return notes;
  }

  return { find: find, skeleton: skeleton };
}));
