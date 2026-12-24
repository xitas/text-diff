/* Docs: reads the text of Word (.docx) and OpenDocument (.odt) files, as
 * paragraphs in reading order. Pure: no DOM, runs in Node, in the Web
 * Worker and on the page. Nothing from a document is ever treated as
 * HTML: it is only text.
 *
 * kind(bytes) says what the bytes look like: 'zip' (maybe a document),
 * 'ole' (an old Office file, or a password-protected new one), or null.
 *
 * extract(bytes, limits) returns a Promise of
 *   { format: 'docx' | 'odt', label, paragraphs, text, pages, notes }
 * paragraphs: [{ text, kind: 'heading' | 'list' | 'table' | 'note' |
 *   'normal', level (heading or list level), marker (list or note mark,
 *   shown but not compared), table, row, cell (1-based, for table
 *   cells: one paragraph per cell, row by row), page (else 0), heading
 *   (index of the nearest heading at or before it, or -1) }.
 * Pages come from the markers of where pages broke when the file was last
 * laid out: Word's last-rendered page breaks (pageSource 'word') or
 * LibreOffice's soft page breaks ('libreoffice'); else from explicit page
 * breaks ('breaks'); with neither, page is 0 and pageSource ''.
 * text: the paragraphs one per line, which is what is compared.
 * pages: the number of pages the explicit breaks make, or 0 when the file
 * has none. notes: sentences for the file note (tracked changes read as
 * accepted, comments and headers left out).
 * Footnotes and endnotes come last, under a "Notes" heading.
 *
 * It rejects (with an Error carrying refused: true and a message that
 * follows the file name) old .doc and .xls files, password-protected
 * files, damaged archives, ZIP bombs and other kinds of ZIP files.
 * Exposes one global: Docs. */
(function (root, factory) {
  'use strict';
  var api;
  if (typeof module === 'object' && module.exports) {
    api = factory(require('./zip.js'), require('./xml.js'));
    module.exports = api;
  } else {
    api = factory(root.Zip, root.Xml);
    root.Docs = api;
  }
  api.factory = factory; // for building the Blob worker from loaded code
}(this, function (Zip, Xml) {
  'use strict';

  var child = Xml.child;
  var childrenNamed = Xml.childrenNamed;

  function refuse(message) {
    var e = new Error(message);
    e.refused = true;
    return e;
  }

  // ---------- What the bytes are ----------

  function startsWith(bytes, sig) {
    if (bytes.length < sig.length) return false;
    for (var i = 0; i < sig.length; i++) if (bytes[i] !== sig[i]) return false;
    return true;
  }

  function kind(bytes) {
    if (Zip.isZip(bytes)) return 'zip';
    if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) return 'ole';
    return null;
  }

  // Looks for a stream name (stored as UTF-16) in an old Office file.
  function hasUtf16(bytes, word) {
    var max = Math.min(bytes.length, 8 * 1024 * 1024) - word.length * 2;
    outer: for (var i = 0; i <= max; i++) {
      if (bytes[i] !== word.charCodeAt(0) || bytes[i + 1] !== 0) continue;
      for (var k = 1; k < word.length; k++) {
        if (bytes[i + 2 * k] !== word.charCodeAt(k) || bytes[i + 2 * k + 1] !== 0) continue outer;
      }
      return true;
    }
    return false;
  }

  function oleMessage(bytes) {
    if (hasUtf16(bytes, 'EncryptedPackage')) return 'is protected with a password. Remove the password in Word or LibreOffice, save it, and open it again';
    if (hasUtf16(bytes, 'WordDocument')) return 'is an old Word file (.doc). Save it as .docx in Word or LibreOffice and open it again';
    if (hasUtf16(bytes, 'Workbook') || hasUtf16(bytes, 'Book')) return 'is an Excel spreadsheet (.xls), which can\u2019t be compared here';
    return 'is an old Microsoft Office file, which can\u2019t be compared here. Save it as .docx and open it again';
  }

  function zipMessage(e) {
    if (e.reason === 'encrypted') return 'is protected with a password. Remove the password, save it, and open it again';
    return e.message;
  }

  // ---------- Shared ----------

  // The text of a paragraph, made fit for one line.
  function clean(s) {
    return s.replace(/[\r\n\u2028\u2029\u000b\u000c\u0085]+/g, ' ').replace(/^\s+|\s+$/g, '');
  }

  function attr(el, name) {
    return el ? el.attrs[name] : undefined;
  }

  // Path of a relationship target, relative to the folder of base.
  function joinPath(base, target) {
    if (target.charAt(0) === '/') return target.slice(1);
    var parts = base.split('/');
    parts.pop();
    target.split('/').forEach(function (p) {
      if (p === '..') parts.pop();
      else if (p && p !== '.') parts.push(p);
    });
    return parts.join('/');
  }

  var ROMAN = [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']];
  function roman(n) {
    var out = '';
    for (var i = 0; i < ROMAN.length; i++) while (n >= ROMAN[i][0] && n < 4000) { out += ROMAN[i][1]; n -= ROMAN[i][0]; }
    return out;
  }
  function letters(n) {
    var out = '';
    while (n > 0) { n--; out = String.fromCharCode(97 + (n % 26)) + out; n = Math.floor(n / 26); }
    return out;
  }
  // A list number in a format: 'decimal', 'lowerLetter', 'upperRoman'...
  // or the OpenDocument '1', 'a', 'A', 'i', 'I'.
  function formatNumber(n, fmt) {
    switch (fmt) {
      case 'lowerLetter': case 'a': return letters(n);
      case 'upperLetter': case 'A': return letters(n).toUpperCase();
      case 'lowerRoman': case 'i': return roman(n);
      case 'upperRoman': case 'I': return roman(n).toUpperCase();
      default: return String(n);
    }
  }

  // Adds locations: the nearest heading before each paragraph.
  function finish(format, label, paras, notes, flags) {
    var all = paras.slice();
    if (notes.length) {
      all.push({ text: 'Notes', kind: 'heading', level: 1, page: 0, synthetic: true });
      notes.forEach(function (n) { all.push(n); });
    }
    var heading = -1;
    var rendered = flags.rendered > 0;
    var pages = rendered ? flags.rendered + 1 : flags.breaks ? flags.breaks + 1 : 0;
    var out = [];
    for (var i = 0; i < all.length; i++) {
      var p = all[i];
      var q = {
        text: p.text, kind: p.kind || 'normal', level: p.level || 0, marker: p.marker || '',
        table: p.table || 0, row: p.row || 0, cell: p.cell || 0, page: pages ? (rendered ? p.rpage : p.page) || 0 : 0, heading: -1
      };
      if (q.kind === 'heading') heading = out.length;
      q.heading = heading;
      out.push(q);
    }
    var said = [];
    if (flags.tracked) said.push('Tracked changes were read as if all were accepted.');
    if (flags.comments) said.push('Comments are not compared.');
    if (flags.headers) said.push('Headers and footers are not compared.');
    return {
      format: format,
      label: label,
      paragraphs: out,
      text: out.map(function (x) { return x.text; }).join('\n') + (out.length ? '\n' : ''),
      pages: pages,
      pageSource: rendered ? flags.renderedSource : pages ? 'breaks' : '',
      notes: said
    };
  }

  // ---------- Word (.docx) ----------

  var SKIP_W = { 'w:pPr': 1, 'w:rPr': 1, 'w:sdtPr': 1, 'w:sectPr': 1, 'w:delText': 1, 'w:instrText': 1, 'w:delInstrText': 1, 'mc:Fallback': 1, 'w:fldData': 1 };

  function docx(zip) {
    var relsOf = function (part) {
      var path = joinPath(part, '_rels/' + part.split('/').pop() + '.rels');
      if (part === '') path = '_rels/.rels';
      if (!zip.has(path)) return Promise.resolve([]);
      return zip.readText(path).then(function (t) {
        return Xml.findAll(Xml.parse(t), 'pr:Relationship').map(function (r) {
          return { type: (r.attrs.Type || '').split('/').pop(), target: r.attrs.Target || '', external: r.attrs.TargetMode === 'External' };
        });
      });
    };
    var main;
    return relsOf('').then(function (rels) {
      var office = rels.filter(function (r) { return r.type === 'officeDocument'; })[0];
      main = office ? joinPath('', office.target) : 'word/document.xml';
      if (!zip.has(main)) {
        if (zip.has('xl/workbook.xml')) throw refuse('is an Excel workbook, which can\u2019t be compared here');
        if (zip.has('ppt/presentation.xml')) throw refuse('is a PowerPoint presentation, which can\u2019t be compared here');
        throw refuse('is a ZIP archive, not a Word or OpenDocument text file');
      }
      return relsOf(main);
    }).then(function (rels) {
      var parts = {};
      rels.forEach(function (r) {
        if (r.external) return;
        var path = joinPath(main, r.target);
        if (!zip.has(path)) return;
        (parts[r.type] = parts[r.type] || []).push(path);
      });
      var read = function (type) {
        var p = parts[type] && parts[type][0];
        return p ? zip.readText(p).then(Xml.parse) : Promise.resolve(null);
      };
      return Promise.all([zip.readText(main).then(Xml.parse), read('styles'), read('numbering'), read('footnotes'), read('endnotes')])
        .then(function (xs) {
          return readDocx(xs[0], xs[1], xs[2], xs[3], xs[4], {
            comments: !!parts.comments,
            headers: !!(parts.header || parts.footer)
          });
        });
    });
  }

  function docxStyles(stylesXml) {
    var styles = {};
    Xml.findAll(stylesXml, 'w:style').forEach(function (s) {
      var id = s.attrs['w:styleId'];
      if (!id) return;
      var ppr = child(s, 'w:pPr');
      var num = child(ppr, 'w:numPr');
      styles[id] = {
        name: (attr(child(s, 'w:name'), 'w:val') || '').toLowerCase(),
        basedOn: attr(child(s, 'w:basedOn'), 'w:val'),
        outline: attr(child(ppr, 'w:outlineLvl'), 'w:val'),
        numId: attr(child(num, 'w:numId'), 'w:val'),
        ilvl: attr(child(num, 'w:ilvl'), 'w:val'),
        breakBefore: onOff(child(ppr, 'w:pageBreakBefore'))
      };
    });
    return styles;
  }

  function onOff(el) {
    if (!el) return undefined;
    var v = el.attrs['w:val'];
    return v === undefined || (v !== '0' && v !== 'false' && v !== 'off');
  }

  // A style's value, looked up through the styles it is based on.
  function styleValue(styles, id, key) {
    for (var depth = 0; id && styles[id] && depth < 20; depth++) {
      var v = styles[id][key];
      if (v !== undefined) return v;
      id = styles[id].basedOn;
    }
    return undefined;
  }

  function headingLevel(styles, id, ppr) {
    var outline = attr(child(ppr, 'w:outlineLvl'), 'w:val');
    for (var depth = 0; id && styles[id] && depth < 20; depth++) {
      var name = styles[id].name;
      var m = /^heading (\d)$/.exec(name);
      if (m) return Number(m[1]);
      if (name === 'title') return 1;
      if (outline === undefined) outline = styles[id].outline;
      id = styles[id].basedOn;
    }
    var o = Number(outline);
    return outline !== undefined && o >= 0 && o < 9 ? o + 1 : 0;
  }

  function docxNumbering(numXml) {
    var abstract = {};
    var nums = {};
    if (!numXml) return { abstract: abstract, nums: nums };
    Xml.findAll(numXml, 'w:abstractNum').forEach(function (a) {
      var levels = {};
      childrenNamed(a, 'w:lvl').forEach(function (l) {
        levels[l.attrs['w:ilvl']] = {
          fmt: attr(child(l, 'w:numFmt'), 'w:val') || 'decimal',
          text: attr(child(l, 'w:lvlText'), 'w:val'),
          start: Number(attr(child(l, 'w:start'), 'w:val') || 1)
        };
      });
      abstract[a.attrs['w:abstractNumId']] = levels;
    });
    Xml.findAll(numXml, 'w:num').forEach(function (n) {
      nums[n.attrs['w:numId']] = attr(child(n, 'w:abstractNumId'), 'w:val');
    });
    return { abstract: abstract, nums: nums };
  }

  function readDocx(docXml, stylesXml, numXml, footXml, endXml, flags) {
    var styles = stylesXml ? docxStyles(stylesXml) : {};
    var numbering = docxNumbering(numXml);
    var counters = {};
    var paras = [];
    var page = 1;
    var rpage = 1; // by Word's last-rendered page markers
    var tables = 0;
    var noteRefs = [];
    var merge = ''; // text of a paragraph whose mark was deleted

    function listMarker(numId, ilvl) {
      var levels = numbering.abstract[numbering.nums[numId]] || {};
      var lvl = levels[ilvl] || { fmt: 'bullet' };
      if (lvl.fmt === 'bullet') return '\u2022';
      if (lvl.fmt === 'none') return '';
      var c = counters[numId] || (counters[numId] = []);
      c[ilvl] = (c[ilvl] === undefined ? (lvl.start || 1) - 1 : c[ilvl]) + 1;
      c.length = Number(ilvl) + 1; // deeper levels start again
      var text = lvl.text || '%' + (Number(ilvl) + 1) + '.';
      return text.replace(/%(\d)/g, function (m, d) {
        var k = Number(d) - 1;
        var lv = levels[k] || { fmt: 'decimal', start: 1 };
        var v = c[k] === undefined ? lv.start || 1 : c[k];
        return lv.fmt === 'bullet' ? '' : formatNumber(v, lv.fmt);
      });
    }

    // Collects the text in el (a paragraph or something in one).
    function inline(el, ctx) {
      var kids = el.children;
      for (var i = 0; i < kids.length; i++) {
        var c = kids[i];
        if (typeof c === 'string') continue;
        var n = c.name;
        if (SKIP_W[n]) continue;
        switch (n) {
          case 'w:t': ctx.text.push(c.children.join('')); break;
          case 'w:tab': ctx.text.push('\t'); break;
          case 'w:cr': ctx.text.push(' '); break;
          case 'w:noBreakHyphen': ctx.text.push('-'); break;
          case 'w:softHyphen': break;
          case 'w:lastRenderedPageBreak':
            if (ctx.text.join('').trim() === '') ctx.renderedBefore = true;
            else ctx.renderedAfter++;
            break;
          case 'w:br':
            if (c.attrs['w:type'] === 'page') {
              if (ctx.text.join('').trim() === '') ctx.breakBefore = true;
              else ctx.breakAfter = true;
            } else {
              ctx.text.push(' ');
            }
            break;
          case 'w:del': case 'w:moveFrom': flags.tracked = true; break;
          case 'w:ins': case 'w:moveTo': flags.tracked = true; inline(c, ctx); break;
          case 'w:footnoteReference': case 'w:endnoteReference':
            noteRefs.push((n === 'w:footnoteReference' ? 'f' : 'e') + c.attrs['w:id']);
            break;
          case 'w:commentReference': flags.comments = true; break;
          case 'w:txbxContent': ctx.boxes.push(c); break;
          case 'mc:AlternateContent': {
            var choice = child(c, 'mc:Choice');
            if (choice) inline(choice, ctx);
            break;
          }
          default: inline(c, ctx);
        }
      }
    }

    function paragraphText(p, ctx) {
      inline(p, ctx);
      return clean(ctx.text.join(''));
    }

    function paragraph(p, out, inCell) {
      var ppr = child(p, 'w:pPr');
      var styleId = attr(child(ppr, 'w:pStyle'), 'w:val');
      var ctx = { text: [], boxes: [], breakBefore: false, breakAfter: false, renderedBefore: false, renderedAfter: 0 };
      var text = paragraphText(p, ctx);
      if (ctx.renderedBefore && (paras.length || inCell)) { rpage++; flags.rendered++; }
      var startR = rpage;
      rpage += ctx.renderedAfter;
      flags.rendered += ctx.renderedAfter;
      if (!inCell) {
        var before = onOff(child(ppr, 'w:pageBreakBefore'));
        if (before === undefined) before = styleValue(styles, styleId, 'breakBefore');
        if ((before || ctx.breakBefore) && paras.length) { page++; flags.breaks++; }
      }
      // A deleted paragraph mark joins this paragraph to the next one.
      var markDeleted = !!child(child(ppr, 'w:rPr'), 'w:del');
      if (markDeleted) flags.tracked = true;
      if (merge) { text = clean(merge + ' ' + text); merge = ''; }
      if (markDeleted && !inCell) { merge = text; text = ''; }
      if (text) {
        var level = headingLevel(styles, styleId, ppr);
        var numPr = child(ppr, 'w:numPr');
        var numId = attr(child(numPr, 'w:numId'), 'w:val');
        var ilvl = attr(child(numPr, 'w:ilvl'), 'w:val');
        if (numId === undefined) { numId = styleValue(styles, styleId, 'numId'); ilvl = ilvl || styleValue(styles, styleId, 'ilvl'); }
        ilvl = ilvl || '0';
        if (inCell) out.push(text);
        else if (level) out.push({ text: text, kind: 'heading', level: level, page: page, rpage: startR });
        else if (numId && numId !== '0') out.push({ text: text, kind: 'list', level: Number(ilvl) + 1, marker: listMarker(numId, ilvl), page: page, rpage: startR });
        else out.push({ text: text, kind: 'normal', page: page, rpage: startR });
      }
      // Text boxes come right after the paragraph they belong to.
      ctx.boxes.forEach(function (box) { blocks(box, out, inCell); });
      if (!inCell) {
        var sect = child(ppr, 'w:sectPr');
        var type = attr(child(sect, 'w:type'), 'w:val');
        if (ctx.breakAfter || (sect && type !== 'continuous')) { page++; flags.breaks++; }
      }
    }

    function cellsOf(row) {
      var out = [];
      row.children.forEach(function (c) {
        if (typeof c === 'string') return;
        if (c.name === 'w:tc') out.push(c);
        else if (c.name === 'w:sdt' || c.name === 'w:customXml') cellsOf(child(c, 'w:sdtContent') || c).forEach(function (x) { out.push(x); });
      });
      return out;
    }

    function rowsOf(tbl) {
      var out = [];
      tbl.children.forEach(function (c) {
        if (typeof c === 'string') return;
        if (c.name === 'w:tr') out.push(c);
        else if (c.name === 'w:sdt' || c.name === 'w:customXml') rowsOf(child(c, 'w:sdtContent') || c).forEach(function (x) { out.push(x); });
      });
      return out;
    }

    function table(tbl, out, inCell) {
      if (inCell) { blocksOfTable(tbl, out); return; }
      var t = ++tables;
      rowsOf(tbl).forEach(function (tr, r) {
        cellsOf(tr).forEach(function (tc, c) {
          var texts = [];
          var startR = rpage;
          blocks(tc, texts, true);
          var text = clean(texts.join(' '));
          if (text) out.push({ text: text, kind: 'table', table: t, row: r + 1, cell: c + 1, page: page, rpage: startR });
        });
      });
    }

    // A table inside a table cell: its text joins the cell's.
    function blocksOfTable(tbl, out) {
      rowsOf(tbl).forEach(function (tr) {
        cellsOf(tr).forEach(function (tc) { blocks(tc, out, true); });
      });
    }

    function blocks(container, out, inCell) {
      if (!container) return;
      container.children.forEach(function (c) {
        if (typeof c === 'string') return;
        switch (c.name) {
          case 'w:p': paragraph(c, out, inCell); break;
          case 'w:tbl': table(c, out, inCell); break;
          case 'w:sdt': blocks(child(c, 'w:sdtContent'), out, inCell); break;
          case 'w:customXml': case 'w:ins': case 'w:moveTo': case 'w:sdtContent': blocks(c, out, inCell); break;
          case 'w:del': case 'w:moveFrom': flags.tracked = true; break;
          case 'mc:AlternateContent': blocks(child(c, 'mc:Choice'), out, inCell); break;
          default: break;
        }
      });
    }

    flags.breaks = 0;
    flags.rendered = 0;
    flags.renderedSource = 'word';
    var body = child(docXml, 'w:body');
    if (!body) throw refuse('is damaged (it has no document body)');
    blocks(body, paras, false);
    if (merge) paras.push({ text: merge, kind: 'normal', page: page, rpage: rpage });
    var renderedInBody = flags.rendered;

    // Footnotes and endnotes, in the order the text refers to them.
    var notes = [];
    var byId = {};
    [['f', footXml, 'w:footnote'], ['e', endXml, 'w:endnote']].forEach(function (x) {
      if (!x[1]) return;
      Xml.findAll(x[1], x[2]).forEach(function (n) {
        var type = n.attrs['w:type'];
        if (type && type !== 'normal') return;
        byId[x[0] + n.attrs['w:id']] = n;
      });
    });
    var seen = {};
    noteRefs.forEach(function (ref) {
      if (seen[ref] || !byId[ref]) return;
      seen[ref] = true;
      var texts = [];
      var saved = page;
      blocks(byId[ref], texts, true);
      page = saved;
      var text = clean(texts.join(' '));
      if (text) notes.push({ text: text, kind: 'note', marker: String(notes.length + 1) });
    });
    flags.rendered = renderedInBody; // markers in notes don't count
    return finish('docx', 'Word document', paras, notes, flags);
  }

  // ---------- OpenDocument (.odt) ----------

  function odt(zip) {
    var mime = zip.has('mimetype') ? zip.readText('mimetype') : Promise.resolve('');
    return mime.then(function (type) {
      type = type.trim();
      if (type && !/^application\/vnd\.oasis\.opendocument\.text(-template|-master)?$/.test(type)) {
        if (/spreadsheet/.test(type)) throw refuse('is an OpenDocument spreadsheet, which can\u2019t be compared here');
        if (/presentation/.test(type)) throw refuse('is an OpenDocument presentation, which can\u2019t be compared here');
        throw refuse('is an OpenDocument file that is not a text document');
      }
      var manifest = zip.has('META-INF/manifest.xml') ? zip.readText('META-INF/manifest.xml').then(Xml.parse) : Promise.resolve(null);
      return manifest;
    }).then(function (manifest) {
      if (manifest && Xml.findAll(manifest, 'manifest:encryption-data').length) {
        throw refuse('is protected with a password. Remove the password in LibreOffice, save it, and open it again');
      }
      if (!zip.has('content.xml')) throw refuse('is a ZIP archive, not a Word or OpenDocument text file');
      return Promise.all([
        zip.readText('content.xml').then(Xml.parse),
        zip.has('styles.xml') ? zip.readText('styles.xml').then(Xml.parse) : Promise.resolve(null)
      ]);
    }).then(function (xs) { return readOdt(xs[0], xs[1]); });
  }

  function odtStyles(xmls) {
    var paragraph = {};
    var lists = {};
    xmls.forEach(function (x) {
      if (!x) return;
      Xml.findAll(x, 'style:style').forEach(function (s) {
        var props = child(s, 'style:paragraph-properties');
        paragraph[s.attrs['style:name']] = {
          parent: s.attrs['style:parent-style-name'],
          breakBefore: attr(props, 'fo:break-before') === 'page' || !!s.attrs['style:master-page-name'],
          breakAfter: attr(props, 'fo:break-after') === 'page',
          list: s.attrs['style:list-style-name']
        };
      });
      Xml.findAll(x, 'text:list-style').forEach(function (ls) {
        var levels = {};
        ls.children.forEach(function (l) {
          if (typeof l === 'string') return;
          var lv = Number(l.attrs['text:level'] || 1);
          if (l.name === 'text:list-level-style-number') {
            levels[lv] = {
              fmt: l.attrs['style:num-format'] || '1', prefix: l.attrs['style:num-prefix'] || '',
              suffix: l.attrs['style:num-suffix'] || '', start: Number(l.attrs['text:start-value'] || 1)
            };
          } else if (l.name === 'text:list-level-style-bullet') {
            levels[lv] = { fmt: 'bullet' };
          }
        });
        lists[ls.attrs['style:name']] = levels;
      });
    });
    return { paragraph: paragraph, lists: lists };
  }

  function readOdt(contentXml, stylesXml) {
    var flags = { breaks: 0, rendered: 0, renderedSource: 'libreoffice' };
    var rpage = 1; // by LibreOffice's soft page breaks
    var st = odtStyles([stylesXml, child(contentXml, 'office:automatic-styles') ? contentXml : null]);
    var paras = [];
    var notes = [];
    var page = 1;
    var tables = 0;
    var counters = {};

    if (stylesXml) {
      Xml.findAll(stylesXml, 'style:master-page').forEach(function (mp) {
        ['style:header', 'style:footer'].forEach(function (h) {
          var el = child(mp, h);
          if (el && textOf(el).trim()) flags.headers = true;
        });
      });
    }

    function textOf(el) {
      var ctx = { text: [], boxes: [] };
      inline(el, ctx);
      return ctx.text.join('');
    }

    function styleFlag(name, key) {
      for (var depth = 0; name && st.paragraph[name] && depth < 20; depth++) {
        if (st.paragraph[name][key]) return true;
        name = st.paragraph[name].parent;
      }
      return false;
    }

    function inline(el, ctx) {
      el.children.forEach(function (c) {
        if (typeof c === 'string') { ctx.text.push(c.replace(/[ \t\r\n]+/g, ' ')); return; }
        switch (c.name) {
          case 'text:s': ctx.text.push(new Array(Math.min(Number(c.attrs['text:c'] || 1), 1000) + 1).join(' ')); break;
          case 'text:tab': ctx.text.push('\t'); break;
          case 'text:line-break': ctx.text.push(' '); break;
          case 'text:soft-page-break':
            if (ctx.text.join('').trim() === '') ctx.renderedBefore = true;
            else ctx.renderedAfter = (ctx.renderedAfter || 0) + 1;
            break;
          case 'text:change': case 'text:change-start': case 'text:change-end': break;
          case 'text:tracked-changes': flags.tracked = true; break;
          case 'office:annotation': case 'office:annotation-end': flags.comments = true; break;
          case 'text:note': {
            var body = child(c, 'text:note-body');
            var texts = [];
            // Soft page breaks inside a note don't move the main text.
            var savedR = rpage;
            var savedN = flags.rendered;
            blocks(body, texts, true, 0);
            rpage = savedR;
            flags.rendered = savedN;
            var t = clean(texts.join(' '));
            if (t) notes.push({ text: t, kind: 'note', marker: String(notes.length + 1) });
            break;
          }
          case 'draw:text-box': ctx.boxes.push(c); break;
          default: inline(c, ctx);
        }
      });
    }

    function paragraph(p, out, inCell, extra) {
      var style = p.attrs['text:style-name'];
      if (!inCell && styleFlag(style, 'breakBefore') && paras.length) { page++; flags.breaks++; }
      var ctx = { text: [], boxes: [] };
      inline(p, ctx);
      if (ctx.renderedBefore && (paras.length || inCell)) { rpage++; flags.rendered++; }
      var startR = rpage;
      rpage += ctx.renderedAfter || 0;
      flags.rendered += ctx.renderedAfter || 0;
      var text = clean(ctx.text.join(''));
      if (text) {
        if (inCell) out.push(text);
        else {
          var q = { text: text, kind: 'normal', page: page, rpage: startR };
          if (p.name === 'text:h') { q.kind = 'heading'; q.level = Number(p.attrs['text:outline-level'] || 1); }
          else if (extra) { q.kind = 'list'; q.level = extra.level; q.marker = extra.marker; }
          out.push(q);
        }
      }
      ctx.boxes.forEach(function (box) { blocks(box, out, inCell, 0); });
      if (!inCell && styleFlag(style, 'breakAfter')) { page++; flags.breaks++; }
    }

    function listMarker(styleName, level, key) {
      var levels = st.lists[styleName] || {};
      var lv = levels[level] || { fmt: 'bullet' };
      if (lv.fmt === 'bullet') return '\u2022';
      if (lv.fmt === '') return '';
      var c = counters[key] || (counters[key] = []);
      c[level] = (c[level] === undefined ? lv.start - 1 : c[level]) + 1;
      c.length = level + 1;
      return lv.prefix + formatNumber(c[level], lv.fmt) + lv.suffix;
    }

    var listCount = 0;
    function list(el, out, inCell, level, styleName, key) {
      styleName = el.attrs['text:style-name'] || styleName;
      if (level === 1 && el.attrs['text:continue-numbering'] !== 'true' && !el.attrs['text:continue-list']) key = 'l' + (++listCount);
      el.children.forEach(function (item) {
        if (typeof item === 'string') return;
        if (item.name !== 'text:list-item' && item.name !== 'text:list-header') return;
        var first = true;
        item.children.forEach(function (c) {
          if (typeof c === 'string') return;
          if (c.name === 'text:list') { list(c, out, inCell, level + 1, styleName, key); return; }
          if (c.name === 'text:p' || c.name === 'text:h') {
            var marker = first && item.name === 'text:list-item' ? listMarker(styleName, level, key) : '';
            first = false;
            paragraph(c, out, inCell, { level: level, marker: marker });
            return;
          }
          blocks({ children: [c] }, out, inCell, level);
        });
      });
    }

    function rowsOf(el, out) {
      el.children.forEach(function (c) {
        if (typeof c === 'string') return;
        if (c.name === 'table:table-row' || c.name === 'text:soft-page-break') out.push(c);
        else if (/^table:table-(header-rows|rows|row-group)$/.test(c.name)) rowsOf(c, out);
      });
      return out;
    }

    function table(tbl, out, inCell) {
      var t = inCell ? 0 : ++tables;
      var r = 0;
      rowsOf(tbl, []).forEach(function (tr) {
        if (tr.name === 'text:soft-page-break') { rpage++; flags.rendered++; return; }
        var rows = Math.min(Number(tr.attrs['table:number-rows-repeated'] || 1), 1000);
        r++;
        var c = 0;
        tr.children.forEach(function (tc) {
          if (typeof tc === 'string') return;
          if (tc.name !== 'table:table-cell' && tc.name !== 'table:covered-table-cell') return;
          var repeat = Math.min(Number(tc.attrs['table:number-columns-repeated'] || 1), 1000);
          c++;
          var texts = [];
          var startR = rpage;
          blocks(tc, texts, true, 0);
          var text = clean(texts.join(' '));
          if (text) {
            if (inCell) out.push(text);
            else out.push({ text: text, kind: 'table', table: t, row: r, cell: c, page: page, rpage: startR });
          }
          c += repeat - 1;
        });
        r += rows - 1;
      });
    }

    function blocks(container, out, inCell, level) {
      if (!container) return;
      container.children.forEach(function (c) {
        if (typeof c === 'string') return;
        switch (c.name) {
          case 'text:p': case 'text:h': paragraph(c, out, inCell); break;
          case 'text:list': list(c, out, inCell, (level || 0) + 1, null, null); break;
          case 'table:table': table(c, out, inCell); break;
          case 'text:tracked-changes': flags.tracked = true; break;
          case 'office:annotation': flags.comments = true; break;
          case 'text:soft-page-break': if (paras.length || inCell) { rpage++; flags.rendered++; } break;
          case 'text:section': case 'text:index-body': case 'text:table-of-content': case 'text:alphabetical-index':
          case 'text:illustration-index': case 'text:table-index': case 'text:object-index': case 'text:user-index':
          case 'text:bibliography': case 'draw:frame': case 'draw:text-box':
            blocks(c, out, inCell, level); break;
          default: break;
        }
      });
    }

    var body = child(child(contentXml, 'office:body'), 'office:text');
    if (!body) throw refuse('is damaged (it has no text)');
    blocks(body, paras, false, 0);
    return finish('odt', 'OpenDocument text', paras, notes, flags);
  }

  // ---------- Entry ----------

  function extract(bytes, limits) {
    return new Promise(function (resolve) {
      if (bytes.length > Zip.MAX_TOTAL) throw refuse('is larger than 200 MB, which is more than can be compared here');
      var k = kind(bytes);
      if (k === 'ole') throw refuse(oleMessage(bytes));
      if (k !== 'zip') throw refuse('is not a Word or OpenDocument file');
      var zip;
      try {
        zip = Zip.open(bytes, limits);
      } catch (e) {
        throw refuse(zipMessage(e));
      }
      var isOdt = zip.has('mimetype') || (zip.has('content.xml') && !zip.has('[Content_Types].xml'));
      resolve(isOdt ? odt(zip) : docx(zip));
    }).catch(function (e) {
      if (e && e.refused) throw e;
      if (e && e.reason) throw refuse(zipMessage(e));
      if (e && /^The XML is damaged/.test(e.message)) throw refuse('is damaged (' + e.message.replace(/^The XML is damaged: /, '') + ')');
      throw refuse('could not be read (' + (e && e.message || e) + ')');
    });
  }

  return { kind: kind, extract: extract };
}));
