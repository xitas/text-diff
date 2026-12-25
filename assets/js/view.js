/* DiffView: draws a row layout from Rows into a scrolling viewport. Page
 * UI only; the layout itself comes from the pure Rows module.
 *
 * Virtual scrolling: only the rows on screen (plus a margin) exist in the
 * page. Every row is absolutely placed at its offset. Heights start as an
 * estimate from the text length and are replaced by the measured height
 * once a row has been drawn; when heights above the screen change, the
 * scroll position is moved by the same amount so nothing jumps.
 * Rows that hold the selection or the focus are never removed, so
 * selecting and keyboard use keep working while scrolling. Copying builds
 * plain text from the rows themselves, without numbers, signs or labels.
 *
 * Text is always set with textContent, never as HTML.
 * Exposes one global: DiffView. */
var DiffView = (function (win) {
  'use strict';

  var doc = win.document;
  var OVERSCAN = 600; // pixels drawn above and below the screen
  var SIGNS = { removed: '\u2212', added: '+', same: ' ', ignored: ' ' };
  // Characters Show whitespace marks. Zero-width joiners and variation
  // selectors are left alone: they hold emoji and some scripts together.
  var WS = /[ \t\u00a0\u1680\u2000-\u200b\u200e\u200f\u202a-\u202f\u205f-\u2064\u2066-\u2069\u3000\ufeff\u00ad\u180e]/g;

  function wsKind(ch) {
    if (ch === ' ') return 'space';
    if (ch === '\t') return 'tab';
    if (/[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/.test(ch)) return 'nbsp';
    return 'zw';
  }

  function el(tag, cls, text) {
    var e = doc.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined) e.textContent = text;
    return e;
  }

  // Finds the row index i with offsets[i] <= y < offsets[i + 1].
  function find(offsets, n, y) {
    var lo = 0;
    var hi = n;
    while (lo < hi) {
      var mid = (lo + hi) >> 1;
      if (offsets[mid + 1] <= y) lo = mid + 1; else hi = mid;
    }
    return Math.min(lo, Math.max(0, n - 1));
  }

  function create(viewport, hooks) {
    hooks = hooks || {};
    var canvas = el('div', 'diff-canvas');
    var box = el('div', 'current-box');
    box.setAttribute('aria-hidden', 'true');
    box.hidden = true;
    canvas.appendChild(box);
    viewport.appendChild(canvas);

    var state = null; // { layout, result, detail, mode }
    var n = 0;
    var heights = new Float64Array(0);
    var measured = new Uint8Array(0);
    var offsets = new Float64Array(1);
    var live = new Map(); // row index -> element
    var current = -1;
    var frame = 0;
    var metrics = { line: 21, base: 25, charWidth: 8.4, codeWidth: 600 };

    function measureMetrics() {
      var probe = el('div', 'row row-probe');
      var code = el('span', 'code', 'x'.repeat(40));
      probe.appendChild(code);
      canvas.appendChild(probe);
      var r = code.getBoundingClientRect();
      metrics.charWidth = r.width / 40 || metrics.charWidth;
      metrics.line = parseFloat(win.getComputedStyle(code).lineHeight) || metrics.line;
      metrics.base = probe.getBoundingClientRect().height || metrics.base;
      canvas.removeChild(probe);
      // Room for text: the viewport (or half of it side by side) minus the
      // line numbers, the sign and padding.
      var cw = metrics.charWidth;
      var nums = (state ? state.digits + 1 : 6) * cw;
      var split = state && state.mode === 'split';
      metrics.codeWidth = Math.max(80, split ? viewport.clientWidth / 2 - nums - 3 * cw - 16 : viewport.clientWidth - 2 * nums - 3 * cw - 16);
    }

    function textLength(row) {
      if (row.fold) return 0;
      if (row.redline) {
        var t = 0;
        for (var k = 0; k < row.entries.length; k++) t += row.entries[k].text.length + 40;
        return row.redline === 'move' && !state.shownMoves.has(row.moveId + row.role) ? 60 : t;
      }
      if ('left' in row) return Math.max(row.left ? row.left.text.length : 0, row.right ? row.right.text.length : 0);
      return row.text.length;
    }

    function estimate(i) {
      var perLine = Math.max(10, Math.floor(metrics.codeWidth / metrics.charWidth));
      var lines = Math.max(1, Math.ceil(textLength(state.layout.rows[i]) / perLine));
      return metrics.base + (lines - 1) * metrics.line;
    }

    function recomputeOffsets() {
      offsets[0] = 0;
      for (var i = 0; i < n; i++) offsets[i + 1] = offsets[i] + heights[i];
      canvas.style.height = offsets[n] + 'px';
    }

    // ---------- Building rows ----------

    // Adds text; with Show whitespace, each space, tab, special space or
    // invisible character goes in a span that keeps the character (so
    // copying is unchanged) and gets a gray symbol from the stylesheet.
    function addText(parent, text) {
      if (!state.showWs) { parent.appendChild(doc.createTextNode(text)); return; }
      WS.lastIndex = 0;
      var at = 0;
      for (var m = WS.exec(text); m; m = WS.exec(text)) {
        if (m.index > at) parent.appendChild(doc.createTextNode(text.slice(at, m.index)));
        parent.appendChild(el('span', 'ws ws-' + wsKind(m[0]), m[0]));
        at = m.index + 1;
      }
      if (at < text.length) parent.appendChild(doc.createTextNode(text.slice(at)));
    }

    function addSegments(code, entry) {
      var segs = win.Rows.segments(entry, state.result, state.detail);
      for (var s = 0; s < segs.length; s++) {
        var seg = segs[s];
        if (!seg.mark) { addText(code, seg.text); continue; }
        var mark = el(entry.side === 'a' ? 'del' : 'ins', 'word');
        addText(mark, seg.text);
        code.appendChild(mark);
      }
      if (state.showWs && entry.eol) {
        var end = el('span', 'ws-eol ws-' + (entry.eol === '\r\n' ? 'crlf' : entry.eol === '\r' ? 'cr' : 'lf'));
        end.setAttribute('aria-hidden', 'true');
        code.appendChild(end);
      }
    }

    function kindOf(entry) {
      if (entry.moveId) return 'moved';
      return entry.kind;
    }

    // The gutter number(s), sign, hidden label, text and move link of a line.
    function fillLine(target, entry, numbers) {
      var kind = kindOf(entry);
      for (var k = 0; k < numbers.length; k++) {
        var num = el('span', 'num', numbers[k] ? String(numbers[k]) : '');
        num.setAttribute('aria-hidden', 'true');
        target.appendChild(num);
      }
      var sign = el('span', 'sign', entry.moveId ? '\u2195\ufe0e' : SIGNS[entry.kind]);
      sign.setAttribute('aria-hidden', 'true');
      target.appendChild(sign);
      var code = el('span', 'code');
      code.setAttribute('role', 'cell');
      var label = el('span', 'sr-only nocopy', win.Rows.label(entry) + '. ');
      code.appendChild(label);
      var text = el('span', 'text');
      // Right-to-left lines (Arabic, Urdu, Hebrew) read right to left.
      text.setAttribute('dir', 'auto');
      addSegments(text, entry);
      code.appendChild(text);
      if (entry.pair && entry.side === 'b') { var kn = kindNote(entry); if (kn) code.appendChild(kn); }
      if (entry.moveId && entry.moveStart) {
        var m = state.layout.moves[entry.moveId];
        var other = entry.moveRole === 'from' ? m.to : m.from;
        var otherLine = otherLineNo(other, entry.moveRole === 'from' ? 'to' : 'from');
        var link = el('button', 'move-link nocopy', 'Moved ' + (entry.moveRole === 'from' ? 'to' : 'from') + ' line ' + otherLine);
        link.type = 'button';
        link.setAttribute('data-target', String(other));
        link.setAttribute('data-move', String(entry.moveId));
        code.appendChild(link);
      }
      target.appendChild(code);
      target.classList.add(kind);
      if (entry.pair) target.classList.add('pair');
    }

    function otherLineNo(rowIndex, role) {
      var row = state.layout.rows[rowIndex];
      if (!row) return '?';
      var e = row.redline ? row.entries[0] : 'left' in row ? (role === 'from' ? row.left : row.right) : row;
      return role === 'from' ? e.a : e.b;
    }

    // ---------- Redline rows ----------

    function plural(n, one, many) {
      return n + ' ' + (n === 1 ? one : many);
    }

    function showButton(cls, label) {
      var b = el('button', cls + ' nocopy', 'Show');
      b.type = 'button';
      b.setAttribute('aria-label', label);
      return b;
    }

    // The word changes of one changed line pair, in one flow.
    function addOpParts(parent, op, first) {
      var parts;
      if (state.detail === 'lines') {
        parts = [{ type: 'removed', a: op.a[0] }, { type: 'added', b: op.b[0] }];
      } else if (state.detail === 'chars') {
        win.Rows.segments(first, state.result, 'chars');
        parts = op.inlineChars;
      } else {
        parts = op.inline;
      }
      for (var i = 0; i < parts.length; i++) {
        var p = parts[i];
        var text = (p.type === 'removed' ? p.a : p.b).replace(/(\r\n|\r|\n)$/, '');
        if (!text) continue;
        if (p.type === 'equal' || p.ignored) { addText(parent, text); continue; }
        var mark = el(p.type === 'removed' ? 'del' : 'ins', 'word');
        addText(mark, text);
        parent.appendChild(mark);
      }
    }

    // A changed paragraph: its lines joined into one flow, with removed
    // words struck through and added words underlined.
    function addPairParts(parent, row) {
      for (var i = 0; i < row.entries.length; i++) {
        var e = row.entries[i];
        if (i > 0) parent.appendChild(doc.createTextNode(' '));
        if (e.pair) {
          addOpParts(parent, state.result.ops[e.op], e);
          if (row.entries[i + 1] && row.entries[i + 1].op === e.op) i++;
        } else if (e.kind === 'same') {
          addText(parent, e.text);
        } else {
          var mark = el(e.kind === 'removed' ? 'del' : 'ins', 'word');
          addText(mark, e.text);
          parent.appendChild(mark);
        }
      }
    }

    // A paragraph's lines as one line of text (one line keeps its indent).
    function joined(entries) {
      if (entries.length === 1) return entries[0].text;
      return entries.map(function (x) { return x.text.trim(); }).join(' ');
    }

    // The document paragraph behind a line (Document layout), or null.
    function metaOf(e) {
      var d = state.options.docs;
      if (!d || !e) return null;
      var list = e.side === 'a' ? d.a : d.b;
      var line = e.side === 'a' ? e.a : e.b;
      return list ? list[line - 1] || null : null;
    }

    // Shows a paragraph as its kind: a heading, a list item with its
    // marker, a table cell with where it sits, or a note. Puts the marker
    // or label before `before`; returns words to read out first.
    function dressParagraph(p, meta, before) {
      if (!meta) return '';
      var add = function (cls, text) {
        var x = el('span', cls + ' nocopy', text);
        x.setAttribute('dir', 'ltr');
        p.insertBefore(x, before);
        return x;
      };
      switch (meta.kind) {
        case 'heading':
          p.classList.add('doc-heading', 'doc-h' + Math.min(meta.level || 1, 4));
          return 'Heading level ' + (meta.level || 1) + '. ';
        case 'list':
          p.classList.add('doc-list', 'doc-lvl-' + Math.min(meta.level || 1, 4));
          if (meta.marker) add('doc-marker', meta.marker);
          return 'List item. ';
        case 'table':
          p.classList.add('doc-cell');
          add('doc-cell-label', 'Table, row ' + meta.row + ', cell ' + meta.cell);
          return '';
        case 'note':
          p.classList.add('doc-note');
          add('doc-marker', '[' + meta.marker + ']');
          return 'Note. ';
        default:
          return '';
      }
    }

    // A paragraph element: hidden label, kind, then text from fill(span).
    function paragraphEl(cls, label, meta, fill) {
      var p = el('p', cls);
      p.setAttribute('dir', 'auto');
      var sr = el('span', 'sr-only nocopy', '');
      // Labels have their own direction, so the text alone sets the
      // paragraph's (dir="auto" skips children with a dir of their own).
      sr.setAttribute('dir', 'ltr');
      p.appendChild(sr);
      var t = el('span', 'text');
      p.appendChild(t);
      var said = dressParagraph(p, meta, t);
      sr.textContent = label + '. ' + said;
      fill(t);
      return p;
    }

    // "Now a heading 2": a paragraph whose words stayed but kind changed.
    function kindNote(entry) {
      var op = entry && state.result.ops[entry.op];
      if (!op || !op.kindNote) return null;
      var n = el('span', 'kind-note nocopy', op.kindNote);
      n.setAttribute('dir', 'ltr');
      return n;
    }

    function firstWords(text) {
      var words = text.trim().split(/\s+/).slice(0, 6).join(' ');
      return words.length < text.trim().length ? words + '\u2026' : words;
    }

    function buildRedline(e, row, i) {
      e.classList.add('redline-row');
      var wrap = el('div', 'redline');
      wrap.setAttribute('role', 'cell');
      if (row.fold) {
        var f = el('div', 'redline-fold');
        f.appendChild(el('span', 'fold-label', plural(row.count, 'unchanged paragraph', 'unchanged paragraphs')));
        var b = showButton('fold', 'Show ' + plural(row.count, 'unchanged paragraph', 'unchanged paragraphs'));
        b.setAttribute('data-key', row.key);
        f.appendChild(b);
        wrap.appendChild(f);
      } else if (row.redline === 'para') {
        wrap.appendChild(paragraphEl('para', win.Rows.paragraphLabel('same', row.entries), metaOf(row.entries[0]),
          function (t) { addText(t, joined(row.entries)); }));
      } else if (row.redline === 'pair') {
        var newer = row.entries.filter(function (x) { return x.side === 'b'; })[0] || row.entries[0];
        var pairEl = paragraphEl('para', win.Rows.paragraphLabel('changed', row.entries), metaOf(newer),
          function (t) { addPairParts(t, row); });
        var note = kindNote(row.entries.filter(function (x) { return x.pair; })[0]);
        if (note) pairEl.appendChild(note);
        wrap.appendChild(pairEl);
        e.classList.add('pair');
      } else if (row.redline === 'block') {
        var box = el('div', 'box ' + row.kind);
        var sign = el('span', 'sign', row.kind === 'added' ? '+' : '\u2212');
        sign.setAttribute('aria-hidden', 'true');
        box.appendChild(sign);
        var body = el('div', 'box-body');
        row.paras.forEach(function (entries) {
          body.appendChild(paragraphEl('', win.Rows.paragraphLabel(row.kind, entries), metaOf(entries[0]),
            function (t) { addText(t, joined(entries)); }));
        });
        box.appendChild(body);
        wrap.appendChild(box);
        e.classList.add(row.kind);
      } else if (row.redline === 'move') {
        var bar = el('div', 'move-bar');
        var s2 = el('span', 'sign', '\u2195\ufe0e');
        s2.setAttribute('aria-hidden', 'true');
        bar.appendChild(s2);
        var m = state.layout.moves[row.moveId];
        var other = row.role === 'from' ? m.to : m.from;
        var line = otherLineNo(other, row.role === 'from' ? 'to' : 'from');
        // The quoted words keep their own direction inside the sentence.
        var moveText = el('span', 'move-text', '\u201c');
        moveText.appendChild(el('bdi', '', firstWords(row.entries[0].text)));
        moveText.appendChild(doc.createTextNode('\u201d ' + (row.role === 'to' ? 'moved here from line ' + line : 'moved to line ' + line)));
        bar.appendChild(moveText);
        var jump = el('button', 'move-link nocopy', row.role === 'to' ? 'Go to the old place' : 'Go to the new place');
        jump.type = 'button';
        jump.setAttribute('data-target', String(other));
        jump.setAttribute('data-move', String(row.moveId));
        bar.appendChild(jump);
        var key = row.moveId + row.role;
        var shown = state.shownMoves.has(key);
        var toggle = showButton('show-move', (shown ? 'Hide' : 'Show') + ' the moved paragraphs');
        toggle.textContent = shown ? 'Hide' : 'Show';
        toggle.setAttribute('data-move-key', key);
        toggle.setAttribute('aria-expanded', String(shown));
        bar.appendChild(toggle);
        if (shown) {
          var lines = el('div', 'moved-lines');
          row.entries.forEach(function (en) {
            var mp = el('p', 'para');
            mp.setAttribute('dir', 'auto');
            var mt = el('span', 'text');
            mp.appendChild(mt);
            dressParagraph(mp, metaOf(en), mt);
            addText(mt, en.text);
            lines.appendChild(mp);
          });
          bar.appendChild(lines);
        }
        wrap.appendChild(bar);
        e.classList.add('moved');
      }
      e.appendChild(wrap);
      if (row.change >= 0) e.setAttribute('data-change', String(row.change));
      e.style.top = offsets[i] + 'px';
      return e;
    }

    function build(i) {
      var row = state.layout.rows[i];
      var e = el('div', 'row');
      e.setAttribute('role', 'row');
      e.setAttribute('aria-rowindex', String(i + 1));
      e.setAttribute('data-index', String(i));
      if (row.redline || (row.fold && row.unit === 'paragraph')) return buildRedline(e, row, i);
      if (row.fold) {
        // One quiet row: "⋯ 42 unchanged lines · Show".
        e.classList.add('fold-row');
        var wrap = el('span', 'code');
        wrap.setAttribute('role', 'cell');
        wrap.appendChild(el('span', 'fold-label', '\u22ef ' + plural(row.count, 'unchanged line', 'unchanged lines')));
        var b = showButton('fold', 'Show ' + plural(row.count, 'unchanged line', 'unchanged lines'));
        b.setAttribute('data-key', row.key);
        wrap.appendChild(b);
        e.appendChild(wrap);
      } else if ('left' in row) {
        e.classList.add('split-row');
        var sides = [['left', row.left, 'a'], ['right', row.right, 'b']];
        for (var s = 0; s < 2; s++) {
          var cell = el('div', 'cell cell-' + sides[s][0]);
          if (!sides[s][1]) {
            cell.classList.add('filler');
            var empty = el('span', 'code');
            empty.setAttribute('role', 'cell');
            empty.appendChild(el('span', 'sr-only nocopy', 'No line on this side.'));
            cell.appendChild(empty);
          } else {
            fillLine(cell, sides[s][1], [sides[s][2] === 'a' ? sides[s][1].a : sides[s][1].b]);
          }
          e.appendChild(cell);
        }
      } else {
        e.classList.add('line-row');
        fillLine(e, row, [row.a, row.b]);
      }
      if (row.change >= 0) e.setAttribute('data-change', String(row.change));
      if (state.options.merge && row.change >= 0 && state.layout.changes[row.change].first === i) {
        e.insertBefore(mergeChoices(row.change), e.firstChild);
      }
      e.style.top = offsets[i] + 'px';
      return e;
    }

    // Merging: Keep original, Use changed, Use both, on a change's first row.
    var CHOICES = [['a', 'Keep original'], ['b', 'Use changed'], ['both', 'Use both']];
    function mergeChoices(change) {
      var m = state.options.merge;
      // A cell of its own in the row, holding a labelled group of buttons.
      var cell = el('div', 'merge-choices nocopy');
      cell.setAttribute('role', 'cell');
      var bar = el('div', 'merge-group');
      bar.setAttribute('role', 'group');
      bar.setAttribute('aria-label', 'Change ' + (change + 1));
      cell.appendChild(bar);
      var chosen = m.choice(change);
      if (!m.choosable(change)) {
        bar.appendChild(el('span', 'merge-state', 'Edited by hand, with the changes around it'));
        return cell;
      }
      CHOICES.forEach(function (c) {
        var b = el('button', 'merge-choice', c[1]);
        b.type = 'button';
        b.setAttribute('data-change', String(change));
        b.setAttribute('data-choice', c[0]);
        b.setAttribute('aria-pressed', String(chosen === c[0]));
        bar.appendChild(b);
      });
      bar.appendChild(el('span', 'merge-state', chosen === 'edited' ? 'Edited by hand' : chosen ? '' : 'Undecided'));
      return cell;
    }

    // Draws the rows on screen again (after a merge choice), keeping the
    // focus on the same button.
    function refresh() {
      if (!state) return;
      var f = doc.activeElement;
      var key = f && f.classList && f.classList.contains('merge-choice') ? [f.getAttribute('data-change'), f.getAttribute('data-choice')] : null;
      live.forEach(function (node) { node.remove(); });
      live.clear();
      draw();
      if (key) {
        var again = viewport.querySelector('.merge-choice[data-change="' + key[0] + '"][data-choice="' + key[1] + '"]');
        if (again) again.focus();
      }
    }

    // ---------- Drawing ----------

    // Rows that must stay: they hold the selection or the focus.
    function pinned() {
      var keep = new Set();
      var add = function (node) {
        var row = node && (node.nodeType === 1 ? node : node.parentElement);
        row = row && row.closest ? row.closest('.row') : null;
        if (row && canvas.contains(row)) keep.add(Number(row.getAttribute('data-index')));
      };
      var sel = win.getSelection ? win.getSelection() : null;
      if (sel && sel.rangeCount && !sel.isCollapsed) { add(sel.anchorNode); add(sel.focusNode); }
      add(doc.activeElement);
      return keep;
    }

    function draw() {
      frame = 0;
      if (!state || !n) return;
      var top = viewport.scrollTop;
      var bottom = top + viewport.clientHeight;
      var first = find(offsets, n, Math.max(0, top - OVERSCAN));
      var last = find(offsets, n, bottom + OVERSCAN);
      var keep = pinned();
      live.forEach(function (node, i) {
        if ((i < first || i > last) && !keep.has(i)) { node.remove(); live.delete(i); }
      });
      var added = [];
      for (var i = first; i <= last; i++) {
        if (live.has(i)) continue;
        var node = build(i);
        // Insert in row order, so selection runs top to bottom.
        var next = null;
        live.forEach(function (other, j) { if (j > i && (!next || j < Number(next.getAttribute('data-index')))) next = other; });
        canvas.insertBefore(node, next || box);
        live.set(i, node);
        added.push(i);
      }
      // Measure the new rows; keep the top visible row in place.
      var anchor = find(offsets, n, top);
      var anchorShift = top - offsets[anchor];
      var changed = false;
      for (var k = 0; k < added.length; k++) {
        var idx = added[k];
        var h = live.get(idx).offsetHeight;
        if (h && Math.abs(h - heights[idx]) > 0.5) { heights[idx] = h; changed = true; }
        measured[idx] = 1;
      }
      if (changed) {
        recomputeOffsets();
        live.forEach(function (node, j) { node.style.top = offsets[j] + 'px'; });
        var want = offsets[anchor] + anchorShift;
        if (Math.abs(want - viewport.scrollTop) > 0.5) viewport.scrollTop = want;
        placeBox();
        mapDirty = true;
        // Heights moved rows: draw again for what is now on screen.
        schedule();
      }
      placeBox();
      if (mapDirty) drawMap();
      else placeFrame();
    }

    function schedule() {
      if (!frame) frame = win.requestAnimationFrame(draw);
    }

    function placeBox() {
      if (current < 0 || !state || !state.layout.changes[current]) { box.hidden = true; return; }
      var c = state.layout.changes[current];
      box.hidden = false;
      box.style.top = offsets[c.first] + 'px';
      box.style.height = (offsets[c.last + 1] - offsets[c.first]) + 'px';
    }

    // ---------- Public ----------

    // Shows a layout. keepRow: a row index to keep at the same place on
    // screen (for redrawing after a fold opens or the detail changes).
    // options: { showWs, font ('mono' | 'proportional') }.
    function show(layout, result, detail, mode, keepRow, options) {
      options = options || {};
      var keepAt = 0;
      if (keepRow !== undefined && keepRow >= 0 && keepRow < n) keepAt = offsets[keepRow] - viewport.scrollTop;
      var digits = String(Math.max(9, lastLine(result))).length;
      var shownMoves = state && state.layout === layout ? state.shownMoves : new Set();
      state = { layout: layout, result: result, detail: detail, mode: mode, digits: digits, showWs: !!options.showWs,
        font: options.font || 'mono', shownMoves: shownMoves, kinds: win.Rows.changeKinds(layout), options: options };
      viewport.classList.toggle('show-ws', !!options.showWs);
      viewport.classList.toggle('font-proportional', state.font === 'proportional');
      viewport.classList.toggle('mode-redline', mode === 'redline');
      live.forEach(function (node) { node.remove(); });
      live.clear();
      n = layout.rows.length;
      viewport.setAttribute('aria-rowcount', String(n));
      viewport.classList.toggle('mode-split', mode === 'split');
      viewport.classList.toggle('mode-inline', mode !== 'split');
      viewport.style.setProperty('--num-chars', String(digits + 1));
      measureMetrics();
      heights = new Float64Array(n);
      measured = new Uint8Array(n);
      offsets = new Float64Array(n + 1);
      for (var i = 0; i < n; i++) heights[i] = estimate(i);
      recomputeOffsets();
      if (current >= layout.changes.length) current = -1;
      if (keepRow !== undefined && keepRow >= 0 && keepRow < n) viewport.scrollTop = offsets[keepRow] - keepAt;
      draw();
      drawMap();
    }

    function lastLine(result) {
      var a = 0;
      var b = 0;
      for (var k = 0; k < result.ops.length; k++) { a += result.ops[k].a.length; b += result.ops[k].b.length; }
      return Math.max(a, b);
    }

    // Scrolls so row i is near the top third of the screen, then draws it.
    function scrollToRow(i) {
      if (!state || i < 0 || i >= n) return;
      viewport.scrollTop = Math.max(0, offsets[i] - viewport.clientHeight / 4);
      draw();
      // Measuring may have moved it; settle once more.
      viewport.scrollTop = Math.max(0, offsets[i] - viewport.clientHeight / 4);
      draw();
    }

    function setCurrent(index, scroll) {
      current = index;
      if (scroll !== false && index >= 0 && state && state.layout.changes[index]) scrollToRow(state.layout.changes[index].first);
      live.forEach(function (node) {
        node.classList.toggle('current', index >= 0 && node.getAttribute('data-change') === String(index));
      });
      placeBox();
      // Bring the change into view in the page too, not only in the list.
      if (scroll !== false && !box.hidden && box.scrollIntoView) box.scrollIntoView({ block: 'nearest' });
    }

    function rowElement(i) {
      return live.get(i) || null;
    }

    function clear() {
      state = null;
      n = 0;
      current = -1;
      live.forEach(function (node) { node.remove(); });
      live.clear();
      canvas.style.height = '0px';
      box.hidden = true;
      if (map) map.hidden = true;
    }

    // ---------- Change map ----------
    // A slim strip beside the list with a mark per change, scaled to the
    // whole list (estimated heights until rows are drawn), and a frame
    // for the part on screen. Drawn on a canvas, so 100,000 lines cost the
    // same as 100.

    var map = hooks.map || null;
    var mapCanvas = map ? map.querySelector('canvas') : null;
    var mapFrame = map ? map.querySelector('.map-frame') : null;
    var mapDirty = false;
    var marks = [];

    function color(name) {
      return win.getComputedStyle(map).getPropertyValue(name).trim();
    }

    function drawMap() {
      mapDirty = false;
      if (!map) return;
      map.hidden = !state || !state.layout.changes.length;
      if (map.hidden) return;
      var h = map.clientHeight;
      var w = map.clientWidth;
      var ratio = win.devicePixelRatio || 1;
      mapCanvas.width = Math.max(1, Math.round(w * ratio));
      mapCanvas.height = Math.max(1, Math.round(h * ratio));
      var ctx = mapCanvas.getContext('2d');
      if (!ctx) return;
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      ctx.clearRect(0, 0, w, h);
      marks = win.Rows.mapMarks(state.layout.changes, state.kinds, offsets, h, 3);
      var fills = { added: color('--added-text'), removed: color('--removed-text'), changed: color('--map-changed') };
      for (var i = 0; i < marks.length; i++) {
        var m = marks[i];
        if (m.kind === 'moved') {
          ctx.strokeStyle = color('--move-border');
          ctx.lineWidth = 1;
          ctx.strokeRect(2.5, m.y + 0.5, w - 5, Math.max(2, m.h - 1));
        } else {
          ctx.fillStyle = fills[m.kind];
          ctx.fillRect(2, m.y, w - 4, m.h);
        }
      }
      placeFrame();
    }

    function placeFrame() {
      if (!map || map.hidden || !state) return;
      var total = offsets[n] || 1;
      var h = map.clientHeight;
      mapFrame.style.top = (viewport.scrollTop / total) * h + 'px';
      mapFrame.style.height = Math.max(6, Math.min(h, (viewport.clientHeight / total) * h)) + 'px';
    }

    if (map) {
      map.addEventListener('click', function (e) {
        if (!state) return;
        var y = e.clientY - map.getBoundingClientRect().top;
        // A mark under the pointer: go to that change.
        for (var i = 0; i < marks.length; i++) {
          if (y >= marks[i].y - 3 && y <= marks[i].y + marks[i].h + 3) {
            if (hooks.onMapChange) hooks.onMapChange(marks[i].change);
            return;
          }
        }
        var total = offsets[n] || 1;
        viewport.scrollTop = Math.max(0, (y / map.clientHeight) * total - viewport.clientHeight / 2);
      });
      // Colors follow the theme.
      new win.MutationObserver(function () { if (state) drawMap(); })
        .observe(doc.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
      if (win.ResizeObserver) new win.ResizeObserver(function () { if (state) drawMap(); }).observe(map);
      // A new display scale (zoom, or another screen) with the same CSS
      // size: draw again at the new resolution. The query matches only the
      // current scale, so it is set up again after each change.
      var watchScale = function () {
        if (!win.matchMedia) return;
        var query = win.matchMedia('(resolution: ' + (win.devicePixelRatio || 1) + 'dppx)');
        var changed = function () {
          if (query.removeEventListener) query.removeEventListener('change', changed);
          else if (query.removeListener) query.removeListener(changed);
          if (state) drawMap();
          watchScale();
        };
        if (query.addEventListener) query.addEventListener('change', changed);
        else if (query.addListener) query.addListener(changed);
      };
      watchScale();
    }

    // ---------- Events ----------

    viewport.addEventListener('scroll', schedule, { passive: true });
    if (win.ResizeObserver) {
      var lastWidth = viewport.clientWidth;
      new win.ResizeObserver(function () {
        if (!state || Math.abs(viewport.clientWidth - lastWidth) < 1) return;
        lastWidth = viewport.clientWidth;
        var top = find(offsets, n, viewport.scrollTop);
        show(state.layout, state.result, state.detail, state.mode, top, state.options);
      }).observe(viewport);
    }

    viewport.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('button') : null;
      if (!t || !viewport.contains(t)) return;
      if (t.classList.contains('merge-choice') && hooks.onMergeChoice) {
        hooks.onMergeChoice(Number(t.getAttribute('data-change')), t.getAttribute('data-choice'));
        return;
      }
      if (t.classList.contains('fold') && hooks.onFold) hooks.onFold(t.getAttribute('data-key'), Number(t.closest('.row').getAttribute('data-index')));
      if (t.classList.contains('show-move')) {
        var key = t.getAttribute('data-move-key');
        if (state.shownMoves.has(key)) state.shownMoves.delete(key); else state.shownMoves.add(key);
        var at = Number(t.closest('.row').getAttribute('data-index'));
        var old = live.get(at);
        live.delete(at);
        if (old) old.remove();
        draw();
        var again = live.get(at);
        var b2 = again && again.querySelector('.show-move');
        if (b2) b2.focus();
      }
      if (t.classList.contains('move-link')) {
        var target = Number(t.getAttribute('data-target'));
        var id = t.getAttribute('data-move');
        scrollToRow(target);
        var dest = live.get(target);
        var otherLink = dest && dest.querySelector('.move-link[data-move="' + id + '"]');
        if (otherLink) otherLink.focus();
        if (hooks.onMove) hooks.onMove(target);
      }
    });

    // Side by side: selecting in one column keeps the other column out.
    viewport.addEventListener('pointerdown', function (e) {
      var cell = e.target.closest ? e.target.closest('.cell') : null;
      if (cell) viewport.setAttribute('data-select-side', cell.classList.contains('cell-left') ? 'left' : 'right');
      else viewport.removeAttribute('data-select-side');
    });

    // The selected lines as plain text (no numbers, signs or labels), even
    // for rows scrolled out of the page; null when nothing here is selected.
    function selectionText() {
      var sel = win.getSelection();
      if (!state || !sel || !sel.rangeCount || sel.isCollapsed) return null;
      var range = sel.getRangeAt(0);
      var rowOf = function (node) {
        var x = node.nodeType === 1 ? node : node.parentElement;
        x = x && x.closest('.row');
        return x && canvas.contains(x) ? Number(x.getAttribute('data-index')) : -1;
      };
      var i0 = rowOf(range.startContainer);
      var i1 = rowOf(range.endContainer);
      if (i0 < 0 || i1 < 0) return null;
      var side = state.mode === 'split' ? (viewport.getAttribute('data-select-side') || 'left') : null;
      var out = [];
      for (var i = i0; i <= i1; i++) {
        var row = state.layout.rows[i];
        if (row.fold) continue;
        if (row.redline) {
          // Redline rows copy whole: the new text of each paragraph.
          // A changed paragraph copies as its new text.
          var keep = row.redline === 'pair' ? row.entries.filter(function (x) { return x.side === 'b' || x.kind === 'same'; }) : row.entries;
          out.push(keep.map(function (x) { return x.text; }).join('\n'));
          continue;
        }
        var entry = side ? row[side] : row;
        if (!entry) continue;
        var text = entry.text;
        var node = live.get(i);
        var textEl = node && (side ? node.querySelector('.cell-' + side + ' .text') : node.querySelector('.text'));
        if (textEl && (i === i0 || i === i1)) {
          var part = doc.createRange();
          part.selectNodeContents(textEl);
          if (i === i0 && textEl.contains(range.startContainer)) part.setStart(range.startContainer, range.startOffset);
          if (i === i1 && textEl.contains(range.endContainer)) part.setEnd(range.endContainer, range.endOffset);
          text = part.toString();
        }
        out.push(text);
      }
      return out.join('\n');
    }

    viewport.addEventListener('copy', function (e) {
      var text = selectionText();
      if (text === null || !e.clipboardData) return;
      e.clipboardData.setData('text/plain', text);
      e.preventDefault();
    });

    return {
      show: show,
      clear: clear,
      setCurrent: setCurrent,
      scrollToRow: scrollToRow,
      rowElement: rowElement,
      drawNow: draw,
      refresh: refresh,
      selectionText: selectionText,
      marks: function () { return marks.slice(); },
      offsets: function () { return offsets; },
      stats: function () { return { rows: n, live: live.size, height: offsets[n] }; }
    };
  }

  return { create: create };
}(window));
