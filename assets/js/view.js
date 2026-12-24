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
      var sign = el('span', 'sign', entry.moveId ? '\u2195' : SIGNS[entry.kind]);
      sign.setAttribute('aria-hidden', 'true');
      target.appendChild(sign);
      var code = el('span', 'code');
      code.setAttribute('role', 'cell');
      var label = el('span', 'sr-only nocopy', win.Rows.label(entry) + '. ');
      code.appendChild(label);
      var text = el('span', 'text');
      addSegments(text, entry);
      code.appendChild(text);
      if (entry.moveId && entry.moveStart) {
        var m = state.layout.moves[entry.moveId];
        var other = entry.moveRole === 'from' ? m.to : m.from;
        var otherLine = otherLineNo(other, entry.moveRole === 'from' ? 'to' : 'from');
        var link = el('button', 'move-link nocopy', '\u2195 Moved ' + (entry.moveRole === 'from' ? 'to' : 'from') + ' line ' + otherLine);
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
      var e = 'left' in row ? (role === 'from' ? row.left : row.right) : row;
      return role === 'from' ? e.a : e.b;
    }

    function build(i) {
      var row = state.layout.rows[i];
      var e = el('div', 'row');
      e.setAttribute('role', 'row');
      e.setAttribute('aria-rowindex', String(i + 1));
      e.setAttribute('data-index', String(i));
      if (row.fold) {
        e.classList.add('fold-row');
        var b = el('button', 'fold nocopy', '\u22ef ' + row.count + ' unchanged line' + (row.count === 1 ? '' : 's'));
        b.type = 'button';
        b.setAttribute('data-key', row.key);
        b.setAttribute('aria-label', 'Show ' + row.count + ' unchanged line' + (row.count === 1 ? '' : 's'));
        var wrap = el('span', 'code');
        wrap.setAttribute('role', 'cell');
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
      e.style.top = offsets[i] + 'px';
      return e;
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
        // Heights moved rows: draw again for what is now on screen.
        schedule();
      }
      placeBox();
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
    function show(layout, result, detail, mode, keepRow, showWs) {
      var keepAt = 0;
      if (keepRow !== undefined && keepRow >= 0 && keepRow < n) keepAt = offsets[keepRow] - viewport.scrollTop;
      var digits = String(Math.max(9, lastLine(result))).length;
      state = { layout: layout, result: result, detail: detail, mode: mode, digits: digits, showWs: !!showWs };
      viewport.classList.toggle('show-ws', !!showWs);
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
    }

    // ---------- Events ----------

    viewport.addEventListener('scroll', schedule, { passive: true });
    if (win.ResizeObserver) {
      var lastWidth = viewport.clientWidth;
      new win.ResizeObserver(function () {
        if (!state || Math.abs(viewport.clientWidth - lastWidth) < 1) return;
        lastWidth = viewport.clientWidth;
        var top = find(offsets, n, viewport.scrollTop);
        show(state.layout, state.result, state.detail, state.mode, top, state.showWs);
      }).observe(viewport);
    }

    viewport.addEventListener('click', function (e) {
      var t = e.target.closest ? e.target.closest('button') : null;
      if (!t || !viewport.contains(t)) return;
      if (t.classList.contains('fold') && hooks.onFold) hooks.onFold(t.getAttribute('data-key'), Number(t.closest('.row').getAttribute('data-index')));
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
      selectionText: selectionText,
      stats: function () { return { rows: n, live: live.size, height: offsets[n] }; }
    };
  }

  return { create: create };
}(window));
