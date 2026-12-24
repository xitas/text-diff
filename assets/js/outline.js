/* Outline: what the Document layout's sidebar shows. Pure: no DOM.
 *
 * summary(result, pages) -> { added, removed, changed, moved, bar, percent,
 *   percentText, pagesText }
 *   bar: [{ kind, share }] (shares of all paragraphs, adding up to at most
 *   1); percent: how much of the text changed, by characters (moved text
 *   is not counted); pagesText: "Changes on 4 of 31 pages" when every
 *   paragraph's page is known (pages.exact), else ''.
 *
 * changes(layout, metaA, metaB) -> [{ index, kind, location, label, side }]
 *   one per change of the layout, in order. metaA / metaB: the
 *   paragraphs of each side's document (Docs), or null for typed text.
 *   location: "Page 3" when the document has page numbers, else the
 *   nearest heading before the change, "Start", "Notes", or "Line 12"
 *   for typed text. label: the heading's text when the change is a
 *   heading, else the first words of the changed paragraph. side: the
 *   side ('a' or 'b') the location was read from.
 * kindChanges(result, metaA, metaB): paragraphs with the same words but a
 * new kind (now a heading, no longer a list item) become changed pairs,
 * with a note (op.kindNote) to show beside them.
 * Exposes one global: Outline. */
(function (root, factory) {
  'use strict';
  var api;
  if (typeof module === 'object' && module.exports) {
    api = factory(require('./rows.js'));
    module.exports = api;
  } else {
    api = factory(root.Rows);
    root.Outline = api;
  }
}(this, function (Rows) {
  'use strict';

  var EOL = /(\r\n|\r|\n)$/;
  var LABEL_WORDS = 6;
  var LOCATION_CHARS = 40;

  function len(line) {
    return line.replace(EOL, '').length;
  }

  function summary(result, pages) {
    var s = result.stats;
    var changedChars = 0;
    var totalChars = 0;
    for (var k = 0; k < result.ops.length; k++) {
      var op = result.ops[k];
      var i;
      for (i = 0; i < op.a.length; i++) totalChars += len(op.a[i]);
      for (i = 0; i < op.b.length; i++) totalChars += len(op.b[i]);
      if (op.ignored || op.type === 'equal' || op.moveId) continue;
      if (op.type === 'changed' && op.inline) {
        for (i = 0; i < op.inline.length; i++) {
          var p = op.inline[i];
          if (p.ignored) continue;
          if (p.type === 'removed') changedChars += len(p.a);
          else if (p.type === 'added') changedChars += len(p.b);
        }
        continue;
      }
      for (i = 0; i < op.a.length; i++) changedChars += len(op.a[i]);
      for (i = 0; i < op.b.length; i++) changedChars += len(op.b[i]);
    }
    var percent = totalChars ? (100 * changedChars) / totalChars : 0;
    var total = s.equal + s.removed + s.added + s.changed + s.moved;
    var bar = [];
    [['added', s.added], ['removed', s.removed], ['changed', s.changed], ['moved', s.moved]].forEach(function (x) {
      if (x[1] && total) bar.push({ kind: x[0], share: x[1] / total });
    });
    var percentText = percent === 0 ? 'No text changed'
      : percent < 1 ? 'Less than 1% of the text changed'
        : Math.round(percent) + '% of the text changed';
    var pagesText = '';
    if (pages && pages.exact && pages.total) {
      pagesText = 'Changes on ' + pages.changed + ' of ' + pages.total + (pages.total === 1 ? ' page' : ' pages');
    }
    return {
      added: s.added, removed: s.removed, changed: s.changed, moved: s.moves,
      bar: bar, percent: percent, percentText: percentText, pagesText: pagesText
    };
  }

  function entriesOf(row) {
    if (row.fold) return [];
    if (row.redline) return row.entries;
    if ('left' in row) return [row.left, row.right].filter(Boolean);
    return [row];
  }

  function shorten(text, max) {
    var t = text.trim();
    return t.length > max ? t.slice(0, max - 1).replace(/\s+\S*$/, '') + '\u2026' : t;
  }

  function firstWords(text) {
    var words = text.trim().split(/\s+/);
    var out = words.slice(0, LABEL_WORDS).join(' ');
    return words.length > LABEL_WORDS ? out + '\u2026' : out;
  }

  // Where a paragraph is: its page, or the heading it comes under.
  function locate(meta, line) {
    if (!meta) return 'Line ' + line;
    var p = meta[line - 1];
    if (!p) return 'Line ' + line;
    if (p.page) return 'Page ' + p.page;
    if (p.kind === 'note') return 'Notes';
    if (p.heading < 0) return 'Start';
    return shorten(meta[p.heading].text, LOCATION_CHARS);
  }

  function changes(layout, metaA, metaB) {
    var kinds = Rows.changeKinds(layout);
    var out = [];
    for (var c = 0; c < layout.changes.length; c++) {
      var range = layout.changes[c];
      var first = null;
      var firstB = null;
      for (var i = range.first; i <= range.last && !firstB; i++) {
        var es = entriesOf(layout.rows[i]);
        for (var j = 0; j < es.length; j++) {
          var e = es[j];
          if (e.kind === 'same') continue;
          if (!first) first = e;
          if (e.side === 'b' && !firstB) firstB = e;
        }
      }
      // The new text says where the change is, unless only old text changed.
      var e2 = firstB || first;
      var item = { index: c, kind: kinds[c], location: '', label: '', side: '' };
      if (e2) {
        item.side = e2.side;
        var meta = e2.side === 'b' ? metaB : metaA;
        var line = e2.side === 'b' ? e2.b : e2.a;
        item.location = locate(meta, line);
        var p = meta && meta[line - 1];
        item.label = p && p.kind === 'heading' ? shorten(p.text, LOCATION_CHARS) : firstWords(e2.text) || 'Empty line';
      }
      out.push(item);
    }
    return out;
  }

  // The pages with a change on them, for "Changes on 4 of 31 pages".
  function changedPages(items, total) {
    var seen = {};
    var count = 0;
    items.forEach(function (it) {
      var m = /^Page (\d+)$/.exec(it.location);
      if (m && !seen[m[1]]) { seen[m[1]] = true; count++; }
    });
    return { exact: true, total: total, changed: count };
  }

  // What a paragraph's change of kind is called, or '' when its kind (and
  // heading or list level) is the same.
  function kindNote(a, b) {
    if (!a || !b) return '';
    var level = function (p) { return p.kind === 'heading' || p.kind === 'list' ? p.level || 1 : 0; };
    if (a.kind === b.kind && level(a) === level(b)) return '';
    if (b.kind === 'heading') return 'Now a heading ' + level(b);
    if (b.kind === 'list' && a.kind === 'list') return 'Now at list level ' + level(b);
    if (b.kind === 'list') return 'Now a list item';
    if (a.kind === 'heading') return 'No longer a heading';
    if (a.kind === 'list') return 'No longer a list item';
    if (b.kind === 'table') return 'Now a table cell';
    if (a.kind === 'table') return 'No longer a table cell';
    if (b.kind === 'note') return 'Now a note';
    return 'No longer a note';
  }

  // Paragraphs whose words are the same but whose kind changed (a normal
  // paragraph that became a heading) become changed pairs with a note
  // (op.kindNote), counted as changed. Returns a new result.
  function kindChanges(result, metaA, metaB) {
    if (!metaA || !metaB) return result;
    var ops = [];
    var found = 0;
    result.ops.forEach(function (op) {
      if (op.type !== 'equal' || op.ignored) { ops.push(op); return; }
      var from = 0;
      for (var i = 0; i < op.a.length; i++) {
        var note = kindNote(metaA[op.aStart + i], metaB[op.bStart + i]);
        if (!note) continue;
        if (i > from) ops.push({ type: 'equal', a: op.a.slice(from, i), b: op.b.slice(from, i), aStart: op.aStart + from, bStart: op.bStart + from });
        ops.push({ type: 'changed', a: [op.a[i]], b: [op.b[i]], aStart: op.aStart + i, bStart: op.bStart + i,
          inline: [{ type: 'equal', a: op.a[i], b: op.b[i] }], kindNote: note });
        found++;
        from = i + 1;
      }
      if (from === 0) ops.push(op);
      else if (from < op.a.length) ops.push({ type: 'equal', a: op.a.slice(from), b: op.b.slice(from), aStart: op.aStart + from, bStart: op.bStart + from });
    });
    if (!found) return result;
    var out = Object.assign({}, result, { ops: ops, stats: Object.assign({}, result.stats) });
    out.stats.equal -= found;
    out.stats.changed += found;
    return out;
  }

  return { summary: summary, changes: changes, changedPages: changedPages, kindNote: kindNote, kindChanges: kindChanges };
}));
