/* Report: one self-contained HTML file of a comparison, to save, share or
 * print. Pure: no DOM; it builds a string, escaping every text.
 *
 * html(model) -> the file's text. model: {
 *   nameA, nameB (shown names), date (text), summary (text), options
 *   (text), counters (Rows.counters), view ('split' | 'inline' |
 *   'changes' | 'redline'), layout (Rows.layout of that view), result,
 *   detail ('lines' | 'words' | 'chars'), docs ({ a, b } paragraphs or
 *   null), theme ('dark' | 'light'), scope (text, e.g. "Changes only, with
 *   3 lines of context") }
 *
 * The file has no scripts and its own Content-Security-Policy (nothing
 * may load; styles are inline), uses the page's colors with + and − signs
 * and strikethrough and underline (so it reads in print and in grayscale),
 * prints in the light colors, and keeps each change together on a page.
 * Exposes one global: Report. */
(function (root, factory) {
  'use strict';
  var api;
  if (typeof module === 'object' && module.exports) {
    api = factory(require('./rows.js'));
    module.exports = api;
  } else {
    api = factory(root.Rows);
    root.Report = api;
  }
}(this, function (Rows) {
  'use strict';

  // The page's colors (assets/css/style.css; a unit test keeps them equal).
  var PALETTES = {
    dark: {
      bg: '#1c1c1c', panel: '#272727', text: '#e8e8e8', 'text-muted': '#ababab', line: '#2c2c2c',
      'added-bg': '#1f3324', 'added-text': '#a6dcb0', 'added-word-bg': '#2c5636',
      'removed-bg': '#3b2323', 'removed-text': '#f0b3b3', 'removed-word-bg': '#6a3131',
      'moved-bg': '#2a2a2a', 'move-border': '#9a9a9a', hatch: '#2e2e2e'
    },
    light: {
      bg: '#f2f2f2', panel: '#ffffff', text: '#222222', 'text-muted': '#595959', line: '#dddddd',
      'added-bg': '#e2f0e4', 'added-text': '#1d5a2a', 'added-word-bg': '#b5dcbc',
      'removed-bg': '#f7e1e1', 'removed-text': '#8f2323', 'removed-word-bg': '#ecbaba',
      'moved-bg': '#ececec', 'move-border': '#6e6e6e', hatch: '#dedede'
    }
  };

  var SIGNS = { removed: '\u2212', added: '+', same: ' ', ignored: ' ' };
  var MOVED = '\u2195\ufe0e';

  function esc(s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function vars(p) {
    return Object.keys(p).map(function (k) { return '--' + k + ':' + p[k] + ';'; }).join('');
  }

  var EOL = /(\r\n|\r|\n)$/;

  // A line's text, with changed words marked.
  function lineText(e, result, detail) {
    return Rows.segments(e, result, detail).map(function (s) {
      if (!s.mark) return esc(s.text);
      return e.side === 'a' ? '<del>' + esc(s.text) + '</del>' : '<ins>' + esc(s.text) + '</ins>';
    }).join('');
  }

  // A changed paragraph in Redline: one flow of removed and added words.
  function pairText(row, result, detail) {
    var out = [];
    for (var i = 0; i < row.entries.length; i++) {
      var e = row.entries[i];
      if (e.pair) {
        var op = result.ops[e.op];
        var parts = detail === 'lines' ? [{ type: 'removed', a: op.a[0] }, { type: 'added', b: op.b[0] }]
          : detail === 'chars' ? (Rows.segments(e, result, 'chars'), op.inlineChars) : op.inline;
        out.push(parts.map(function (p) {
          var t = (p.type === 'removed' ? p.a : p.b).replace(EOL, '');
          if (!t) return '';
          if (p.type === 'equal' || p.ignored) return esc(t);
          return p.type === 'removed' ? '<del>' + esc(t) + '</del>' : '<ins>' + esc(t) + '</ins>';
        }).join(''));
        if (row.entries[i + 1] && row.entries[i + 1].op === e.op) i++;
      } else if (e.kind === 'same') {
        out.push(esc(e.text));
      } else {
        out.push((e.kind === 'removed' ? '<del>' : '<ins>') + esc(e.text) + (e.kind === 'removed' ? '</del>' : '</ins>'));
      }
    }
    return out.join(' ');
  }

  function metaOf(docs, e) {
    if (!docs || !e) return null;
    var list = e.side === 'a' ? docs.a : docs.b;
    return list ? list[(e.side === 'a' ? e.a : e.b) - 1] || null : null;
  }

  // A document paragraph's kind: heading, list marker, table cell label.
  function dress(meta) {
    if (!meta) return { cls: '', before: '' };
    switch (meta.kind) {
      case 'heading': return { cls: ' h h' + Math.min(meta.level || 1, 4), before: '' };
      case 'list': return { cls: ' li', before: meta.marker ? '<span class="mark">' + esc(meta.marker) + '</span> ' : '' };
      case 'table': return { cls: '', before: '<span class="cell-label">Table, row ' + meta.row + ', cell ' + meta.cell + '</span>' };
      case 'note': return { cls: '', before: '<span class="mark">[' + esc(meta.marker) + ']</span> ' };
      default: return { cls: '', before: '' };
    }
  }

  function kindNote(result, e) {
    var op = e && result.ops[e.op];
    return op && op.kindNote ? ' <span class="kind-note">' + esc(op.kindNote) + '</span>' : '';
  }

  function plural(n, one, many) {
    return n + ' ' + (n === 1 ? one : many);
  }

  function signCell(e) {
    return e.moveId ? MOVED : SIGNS[e.kind];
  }

  function lineClass(e) {
    return e.moveId ? 'moved' : e.kind;
  }

  // Rows grouped so that each change stays together: [{ change, rows }].
  function groups(layout) {
    var out = [];
    layout.rows.forEach(function (row) {
      var c = row.change >= 0 ? row.change : -1;
      var last = out[out.length - 1];
      if (last && last.change === c && c >= 0) last.rows.push(row);
      else out.push({ change: c, rows: [row] });
    });
    return out;
  }

  function foldRow(row, cols) {
    var what = row.unit === 'paragraph' ? plural(row.count, 'unchanged paragraph', 'unchanged paragraphs') : plural(row.count, 'unchanged line', 'unchanged lines');
    return cols ? '<tr class="fold"><td colspan="' + cols + '">\u22ef ' + what + '</td></tr>' : '<p class="fold">\u22ef ' + what + '</p>';
  }

  function moveNote(e, layout) {
    if (!e.moveId || !e.moveStart) return '';
    var m = layout.moves[e.moveId];
    var other = layout.rows[e.moveRole === 'from' ? m.to : m.from];
    var oe = other && (other.redline ? other.entries[0] : 'left' in other ? (e.moveRole === 'from' ? other.right : other.left) : other);
    var line = oe ? (e.moveRole === 'from' ? oe.b : oe.a) : '?';
    return ' <span class="note">' + (e.moveRole === 'from' ? 'moved to line ' : 'moved from line ') + line + '</span>';
  }

  function splitTable(m) {
    var html = ['<table class="lines split"><colgroup><col class="n"><col class="s"><col><col class="n"><col class="s"><col></colgroup>'];
    groups(m.layout).forEach(function (g) {
      html.push('<tbody' + (g.change >= 0 ? ' class="change"' : '') + '>');
      g.rows.forEach(function (row) {
        if (row.fold) { html.push(foldRow(row, 6)); return; }
        var cell = function (e, side) {
          if (!e) return '<td class="n"></td><td class="s"></td><td class="filler"></td>';
          return '<td class="n">' + (side === 'a' ? e.a : e.b) + '</td><td class="s ' + lineClass(e) + '">' + signCell(e) + '</td><td class="t ' + lineClass(e) + '" dir="auto">' +
            lineText(e, m.result, m.detail) + moveNote(e, m.layout) + kindNote(m.result, e) + '</td>';
        };
        html.push('<tr>' + cell(row.left, 'a') + cell(row.right, 'b') + '</tr>');
      });
      html.push('</tbody>');
    });
    html.push('</table>');
    return html.join('');
  }

  function inlineTable(m) {
    var html = ['<table class="lines inline"><colgroup><col class="n"><col class="n"><col class="s"><col></colgroup>'];
    groups(m.layout).forEach(function (g) {
      html.push('<tbody' + (g.change >= 0 ? ' class="change"' : '') + '>');
      g.rows.forEach(function (e) {
        if (e.fold) { html.push(foldRow(e, 4)); return; }
        html.push('<tr><td class="n">' + (e.a || '') + '</td><td class="n">' + (e.b || '') + '</td><td class="s ' + lineClass(e) + '">' + signCell(e) +
          '</td><td class="t ' + lineClass(e) + '" dir="auto">' + lineText(e, m.result, m.detail) + moveNote(e, m.layout) + kindNote(m.result, e) + '</td></tr>');
      });
      html.push('</tbody>');
    });
    html.push('</table>');
    return html.join('');
  }

  function joined(entries) {
    return entries.length === 1 ? entries[0].text : entries.map(function (x) { return x.text.trim(); }).join(' ');
  }

  function redline(m) {
    var html = ['<div class="redline">'];
    groups(m.layout).forEach(function (g) {
      html.push(g.change >= 0 ? '<div class="change">' : '<div>');
      g.rows.forEach(function (row) {
        if (row.fold) { html.push(foldRow(row, 0)); return; }
        var para = function (cls, meta, body, extra) {
          var d = dress(meta);
          return '<p class="' + (cls + d.cls).trim() + '" dir="auto">' + d.before + body + (extra || '') + '</p>';
        };
        if (row.redline === 'para') {
          html.push(para('', metaOf(m.docs, row.entries[0]), esc(joined(row.entries))));
        } else if (row.redline === 'pair') {
          var newer = row.entries.filter(function (x) { return x.side === 'b'; })[0] || row.entries[0];
          var noteE = row.entries.filter(function (x) { return x.pair; })[0];
          html.push(para('pair', metaOf(m.docs, newer), pairText(row, m.result, m.detail), kindNote(m.result, noteE)));
        } else if (row.redline === 'block') {
          html.push('<div class="box ' + row.kind + '"><span class="sign">' + (row.kind === 'added' ? '+' : '\u2212') + '</span><div>');
          row.paras.forEach(function (entries) { html.push(para('', metaOf(m.docs, entries[0]), esc(joined(entries)))); });
          html.push('</div></div>');
        } else if (row.redline === 'move') {
          var mv = m.layout.moves[row.moveId];
          var other = m.layout.rows[row.role === 'from' ? mv.to : mv.from];
          var oe = other && other.entries ? other.entries[0] : null;
          var line = oe ? (row.role === 'from' ? oe.b : oe.a) : '?';
          html.push('<div class="move-bar"><span class="sign">' + MOVED + '</span> ' + (row.role === 'to' ? 'Moved here from line ' + line : 'Moved to line ' + line) +
            '<div class="moved">' + row.entries.map(function (e) { return '<p dir="auto">' + esc(e.text) + '</p>'; }).join('') + '</div></div>');
        }
      });
      html.push('</div>');
    });
    html.push('</div>');
    return html.join('');
  }

  function css(theme) {
    var on = PALETTES[theme === 'light' ? 'light' : 'dark'];
    return [
      ':root{' + vars(on) + 'color-scheme:' + (theme === 'light' ? 'light' : 'dark') + ';}',
      '@media print{:root{' + vars(PALETTES.light) + 'color-scheme:light;}}',
      'body{margin:0;padding:2rem;background:var(--bg);color:var(--text);font:15px/1.5 system-ui,-apple-system,"Segoe UI",sans-serif;}',
      'header{margin-bottom:1.25rem;}h1{margin:0 0 .25rem;font-size:1.375rem;}',
      '.meta,.note,.fold,.cell-label,.kind-note{color:var(--text-muted);}',
      '.meta{margin:.125rem 0;font-size:.875rem;}',
      '.counts{display:flex;gap:1rem;margin:.75rem 0;font-weight:600;}.counts .added{color:var(--added-text);}.counts .removed{color:var(--removed-text);}',
      'table.lines{width:100%;border-collapse:collapse;table-layout:fixed;font:13px/1.5 ui-monospace,"Cascadia Mono",Consolas,Menlo,monospace;}',
      'col.n{width:3.5em;}col.s{width:1.5em;}td{padding:0 .25rem;vertical-align:top;white-space:pre-wrap;overflow-wrap:anywhere;}',
      'td.n{color:var(--text-muted);text-align:right;}td.s{font-weight:700;}',
      'td.removed,td.s.removed{background:var(--removed-bg);}td.s.removed{color:var(--removed-text);}',
      'td.added,td.s.added{background:var(--added-bg);}td.s.added{color:var(--added-text);}',
      'td.moved{background:var(--moved-bg);box-shadow:inset 3px 0 0 var(--move-border);}',
      'td.filler{background:repeating-linear-gradient(135deg,var(--hatch) 0 2px,var(--bg) 2px 9px);}',
      'del{background:var(--removed-word-bg);color:inherit;text-decoration:line-through;}',
      'ins{background:var(--added-word-bg);color:inherit;text-decoration:underline;text-underline-offset:.15em;}',
      'tr.fold td{padding:.25rem;text-align:center;font-family:system-ui,sans-serif;}',
      '.redline{max-width:44rem;margin:0 auto;}.redline p{margin:.5rem 0;}',
      '.redline .box{display:flex;gap:.5rem;margin:.5rem 0;padding:.5rem .75rem;border-radius:.5rem;}',
      '.box.added{background:var(--added-bg);}.box.removed{background:var(--removed-bg);}',
      '.box.added .sign{color:var(--added-text);}.box.removed .sign{color:var(--removed-text);}.box p{margin:0;}',
      '.move-bar{margin:.5rem 0;padding:.5rem .75rem;background:var(--moved-bg);border-left:3px solid var(--move-border);border-radius:.375rem;}',
      '.moved p{margin:.25rem 0 0;color:var(--text-muted);}',
      'p.fold{text-align:center;}.h{font-weight:600;}.h1{font-size:1.375rem;}.h2{font-size:1.1875rem;}.h3{font-size:1.0625rem;}',
      '.cell-label{display:block;font-size:.75rem;}.mark{color:var(--text-muted);}.kind-note{font-size:.8125rem;font-style:italic;}',
      '@media print{body{padding:0;font-size:11pt;}tbody.change,div.change{break-inside:avoid;}h1{break-after:avoid;}}'
    ].join('\n');
  }

  function html(m) {
    var counts = m.counters.map(function (c) {
      return '<span class="' + c.kind + '" title="' + esc(c.label) + '">' + esc(c.text) + '<span class="sr"> (' + esc(c.label) + ')</span></span>';
    }).join('');
    var body = m.view === 'redline' ? redline(m) : m.view === 'split' ? splitTable(m) : inlineTable(m);
    var title = 'Comparison of ' + m.nameA + ' and ' + m.nameB;
    return [
      '<!DOCTYPE html>',
      '<html lang="en">',
      '<head>',
      '<meta charset="utf-8">',
      '<meta http-equiv="Content-Security-Policy" content="default-src \'none\'; style-src \'unsafe-inline\'; img-src data:; base-uri \'none\'; form-action \'none\'">',
      '<meta name="referrer" content="no-referrer">',
      '<meta name="viewport" content="width=device-width, initial-scale=1">',
      '<title>' + esc(title) + '</title>',
      '<style>' + css(m.theme) + '.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);}</style>',
      '</head>',
      '<body>',
      '<header>',
      '<h1>' + esc(title) + '</h1>',
      '<p class="meta">Original: ' + esc(m.nameA) + ' \u00b7 Changed: ' + esc(m.nameB) + '</p>',
      '<p class="meta">Made with Text Diff on ' + esc(m.date) + ' \u00b7 ' + esc(m.scope) + '</p>',
      '<p class="meta">' + esc(m.options) + '</p>',
      '<p class="counts">' + (counts || '<span>' + esc(m.summary) + '</span>') + '</p>',
      '<p class="meta">' + esc(m.summary) + '</p>',
      '</header>',
      '<main>' + body + '</main>',
      '</body>',
      '</html>',
      ''
    ].join('\n');
  }

  return { html: html, PALETTES: PALETTES, escape: esc };
}));
