/* Merge: builds a merged text from a comparison, one decision per change.
 * Pure: no DOM.
 *
 * create(result) -> a merge. The merged text is a list of pieces:
 * unchanged runs (which take the changed text's lines) and one piece per
 * change (the blocks of changed lines, as the views count them). A change
 * starts undecided, showing the original; then
 *   choose(i, 'a' | 'b' | 'both')   keep the original, use the changed
 *                                   text, or use both (original first)
 *   chooseAll('a' | 'b')            every change not edited by hand
 *   edit(text)                      a hand edit of the whole merged text
 *   undo(), redo()
 * Hand edits go to the piece they fall in; an edit across pieces joins
 * them into one piece edited by hand. Choices elsewhere never touch them.
 * The two ends of a moved block are linked: choosing at one end chooses
 * at the other (use changed moves it, keep original leaves it, both keeps
 * a copy in each place).
 *
 * The merged text uses \n inside; finish(text, { eol, finalNewline }) gives
 * the file's line endings, and encode(text, encoding, bom) its bytes.
 * Exposes one global: Merge. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Merge = api;
}(this, function () {
  'use strict';

  var EOL = /(\r\n|\r|\n)$/;
  var HISTORY = 200;

  function lines(raw) {
    var out = '';
    for (var i = 0; i < raw.length; i++) out += raw[i].replace(EOL, '') + '\n';
    return out;
  }

  // Blocks of ops: runs of changes, and runs of unchanged lines (as Rows).
  function blocksOf(ops) {
    var out = [];
    var cur = null;
    for (var k = 0; k < ops.length; k++) {
      var isChange = ops[k].type !== 'equal' && !ops[k].ignored;
      if (!cur || cur.change !== isChange) {
        cur = { change: isChange, ops: [] };
        out.push(cur);
      }
      cur.ops.push(ops[k]);
    }
    return out;
  }

  function create(result) {
    var blocks = [];
    var pieces = [];
    blocksOf(result.ops).forEach(function (blk) {
      if (!blk.change) {
        // Unchanged lines follow the changed text (ignored blank lines too).
        var text = '';
        blk.ops.forEach(function (op) { text += lines(op.b); });
        pieces.push({ blocks: [], text: text });
        return;
      }
      var a = [];
      var b = [];
      var moves = {};
      blk.ops.forEach(function (op) {
        a = a.concat(op.a);
        b = b.concat(op.b);
        moves[op.moveId || 0] = true;
      });
      var ids = Object.keys(moves);
      var move = ids.length === 1 && ids[0] !== '0' ? Number(ids[0]) : 0;
      blocks.push({ a: lines(a), b: lines(b), choice: null, move: move, piece: pieces.length });
      pieces.push({ blocks: [blocks.length - 1], text: lines(a) });
    });

    var undoStack = [];
    var redoStack = [];
    var lastWasEdit = false;
    var edits = 0; // hand edits made (undone ones not counted)

    function snapshot() {
      return {
        pieces: pieces.map(function (p) { return { blocks: p.blocks.slice(), text: p.text }; }),
        choices: blocks.map(function (b) { return [b.choice, b.piece]; }),
        edits: edits
      };
    }
    function restore(s) {
      pieces = s.pieces.map(function (p) { return { blocks: p.blocks.slice(), text: p.text }; });
      s.choices.forEach(function (c, i) { blocks[i].choice = c[0]; blocks[i].piece = c[1]; });
      edits = s.edits;
    }
    function record(isEdit) {
      if (isEdit && lastWasEdit) return; // a run of typing is one step
      undoStack.push(snapshot());
      if (undoStack.length > HISTORY) undoStack.shift();
      redoStack = [];
      lastWasEdit = isEdit;
    }

    function textFor(b, choice) {
      return choice === 'a' ? b.a : choice === 'b' ? b.b : choice === 'both' ? b.a + b.b : b.a;
    }

    // Can this change still be chosen? Not when a hand edit joined it to
    // other pieces.
    function choosable(i) {
      var b = blocks[i];
      return !!b && pieces[b.piece].blocks.length === 1;
    }

    function set(i, choice) {
      var b = blocks[i];
      b.choice = choice;
      pieces[b.piece].text = textFor(b, choice);
    }

    function partner(i) {
      var m = blocks[i].move;
      if (!m) return -1;
      for (var k = 0; k < blocks.length; k++) if (k !== i && blocks[k].move === m) return k;
      return -1;
    }

    function choose(i, choice) {
      if (!choosable(i) || ['a', 'b', 'both'].indexOf(choice) === -1) return false;
      record(false);
      set(i, choice);
      var p = partner(i);
      if (p >= 0 && choosable(p)) set(p, choice);
      return true;
    }

    function chooseAll(choice) {
      record(false);
      for (var i = 0; i < blocks.length; i++) if (choosable(i) && blocks[i].choice !== 'edited') set(i, choice);
    }

    function text() {
      var out = '';
      for (var i = 0; i < pieces.length; i++) out += pieces[i].text;
      return out;
    }

    // A hand edit: the changed stretch goes to the piece (or pieces) it
    // falls in.
    function edit(next) {
      var old = text();
      if (next === old) return;
      var p = 0;
      var max = Math.min(old.length, next.length);
      while (p < max && old.charCodeAt(p) === next.charCodeAt(p)) p++;
      var s = 0;
      while (s < max - p && old.charCodeAt(old.length - 1 - s) === next.charCodeAt(next.length - 1 - s)) s++;
      var oldEnd = old.length - s;
      var inserted = next.slice(p, next.length - s);
      record(true);
      edits++;
      // Which pieces the stretch [p, oldEnd) touches.
      var first = -1;
      var last = -1;
      var at = 0;
      var starts = [];
      for (var i = 0; i < pieces.length; i++) {
        starts.push(at);
        var end = at + pieces[i].text.length;
        var touches = oldEnd > p ? at < oldEnd && end > p : p >= at && p < end;
        if (touches) { if (first < 0) first = i; last = i; }
        at = end;
      }
      if (first < 0) { first = last = pieces.length - 1; } // at the very end
      if (first < 0) { pieces.push({ blocks: [], text: next }); return; }
      var from = starts[first];
      var joined = '';
      var ids = [];
      for (var k = first; k <= last; k++) { joined += pieces[k].text; ids = ids.concat(pieces[k].blocks); }
      var piece = { blocks: ids, text: joined.slice(0, p - from) + inserted + joined.slice(oldEnd - from) };
      pieces.splice(first, last - first + 1, piece);
      // Re-number the pieces of every change.
      pieces.forEach(function (pc, n) { pc.blocks.forEach(function (bi) { blocks[bi].piece = n; }); });
      ids.forEach(function (bi) { blocks[bi].choice = 'edited'; });
    }

    function undo() {
      if (!undoStack.length) return false;
      redoStack.push(snapshot());
      restore(undoStack.pop());
      lastWasEdit = false;
      return true;
    }

    function redo() {
      if (!redoStack.length) return false;
      undoStack.push(snapshot());
      restore(redoStack.pop());
      lastWasEdit = false;
      return true;
    }

    return {
      total: blocks.length,
      text: text,
      choose: choose,
      chooseAll: chooseAll,
      edit: edit,
      undo: undo,
      redo: redo,
      canUndo: function () { return undoStack.length > 0; },
      canRedo: function () { return redoStack.length > 0; },
      choice: function (i) { return blocks[i] ? blocks[i].choice : null; },
      choosable: choosable,
      decided: function () { return blocks.filter(function (b) { return b.choice !== null; }).length; },
      edited: function () { return edits > 0; },
      changed: function () { return undoStack.length > 0; }
    };
  }

  // The text a file would hold: its line ending, and its final newline.
  function finish(text, opts) {
    var t = text;
    if (opts && opts.finalNewline === false && /\n$/.test(t)) t = t.slice(0, -1);
    var eol = opts && opts.eol || '\n';
    return eol === '\n' ? t : t.replace(/\n/g, eol);
  }

  // The line ending most of a text uses ('\n' when it has none).
  function eolOf(text) {
    var crlf = (text.match(/\r\n/g) || []).length;
    var cr = (text.match(/\r(?!\n)/g) || []).length;
    var lf = (text.match(/(^|[^\r])\n/g) || []).length;
    if (crlf >= lf && crlf >= cr && crlf > 0) return '\r\n';
    if (cr > lf) return '\r';
    return '\n';
  }

  var CP1252 = {
    0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88,
    0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93,
    0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b,
    0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f
  };

  // Bytes in an encoding: { bytes, lost } (characters Windows-1252 can't
  // hold become '?', and are counted).
  function encode(text, encoding, bom) {
    var out = [];
    var lost = 0;
    var i;
    if (encoding === 'UTF-16 LE' || encoding === 'UTF-16 BE') {
      var le = encoding === 'UTF-16 LE';
      if (bom) out.push(le ? 0xff : 0xfe, le ? 0xfe : 0xff);
      for (i = 0; i < text.length; i++) {
        var u = text.charCodeAt(i);
        if (le) out.push(u & 0xff, u >> 8); else out.push(u >> 8, u & 0xff);
      }
      return { bytes: new Uint8Array(out), lost: 0 };
    }
    if (encoding === 'Windows-1252') {
      for (i = 0; i < text.length; i++) {
        var c = text.codePointAt(i);
        if (c > 0xffff) i++;
        if (c < 0x80 || (c >= 0xa0 && c <= 0xff)) out.push(c);
        else if (CP1252[c]) out.push(CP1252[c]);
        else { out.push(0x3f); lost++; }
      }
      return { bytes: new Uint8Array(out), lost: lost };
    }
    var utf8 = new TextEncoder().encode(text);
    if (!bom) return { bytes: utf8, lost: 0 };
    var withBom = new Uint8Array(utf8.length + 3);
    withBom.set([0xef, 0xbb, 0xbf]);
    withBom.set(utf8, 3);
    return { bytes: withBom, lost: 0 };
  }

  return { create: create, finish: finish, encode: encode, eolOf: eolOf };
}));
