/* PdfText: the text of a PDF as paragraphs in reading order, from the text
 * runs pdf.js finds and where they sit on the page. Pure: no DOM; pdf.js
 * itself (PdfjsFactory) is passed in, so this runs in the Web Worker, on
 * the page and in Node.
 *
 * extract(lib, bytes, hooks) returns a Promise of a document shaped like
 * Docs.extract's ({ format: 'pdf', label, paragraphs, text, pages,
 * pagesExact: true, notes }), or rejects with an Error carrying refused:
 * true (password-protected, damaged, scanned, unreadable maps) or
 * cancelled: true. hooks: { progress(done, total), cancelled() -> bool,
 * cmap(name) -> Promise<Uint8Array> }.
 *
 * paragraphs(pages) is the layout step on its own, for tests: pages are
 * [{ width, height, items: [{ str, x, y (baseline, from the top), w, size,
 * dir }] }]. It
 * - groups runs into lines, splitting a line at a wide gap (a column
 *   gutter), and finds two-column pages;
 * - drops page headers and footers that repeat on most pages, and page
 *   numbers;
 * - puts right-to-left lines (Arabic, Urdu, Hebrew) into logical order,
 *   with presentation-form letters turned back into normal letters;
 * - joins lines into paragraphs, mending words hyphenated at a line end,
 *   and joins a paragraph that runs on to the next page or column;
 * - marks headings (larger text) and list items (with their marker).
 * Exposes one global: PdfText. */
(function (root, factory) {
  'use strict';
  var api = factory();
  api.factory = factory; // for building the Blob worker from loaded code
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.PdfText = api;
}(this, function () {
  'use strict';

  var RTL = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc]/;
  var LTR = /[A-Za-z0-9\u00c0-\u024f\u0370-\u03ff\u0400-\u052f\u0660-\u0669\u06f0-\u06f9\u0900-\u0dff\u0e00-\u0eff\u1100-\u11ff\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uff10-\uff5a]/;
  var CJK = /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af\uff00-\uffef\u3000-\u303f]/;
  var PRESENTATION = /[\ufb50-\ufdff\ufe70-\ufeff]/g;
  var MIRROR = { '(': ')', ')': '(', '[': ']', ']': '[', '{': '}', '}': '{', '<': '>', '>': '<', '\u00ab': '\u00bb', '\u00bb': '\u00ab' };
  var TERMINAL = /[.!?:;\u3002\uff01\uff1f\u06d4\u061f"\u201d'\u2019)\]]$/;
  var BULLET = /^([\u2022\u25e6\u25aa\u25ab\u2023\u2043\u25cf\u25cb\u25a0\u25a1\u2013\u2014\-*\u00b7])\s+/;
  var NUMBERED = /^(\(?(?:\d{1,3}|[a-zA-Z]|[ivxIVX]{1,5})[.)])\s+/;
  var PAGE_NUMBER = /^[\s\-\u2013\u2014[(]*(?:(?:page|p\.?|seite|p\u00e1gina|pagina)\s*)?(?:\d{1,4}|[ivxlcdm]{1,7})(?:\s*(?:of|\/|von|de|di)\s*\d{1,4})?[\s\-\u2013\u2014\])]*$/i;

  // ---------- Text helpers ----------

  // Arabic presentation forms (the shaped letters some PDFs store) back
  // to the normal letters, so they compare equal to typed text.
  function normalizeArabic(s) {
    return s.replace(PRESENTATION, function (c) { return c.normalize('NFKC'); });
  }

  function dirOf(s) {
    var r = 0;
    var l = 0;
    for (var i = 0; i < s.length; i++) {
      var c = s[i];
      if (RTL.test(c)) r++;
      else if (LTR.test(c)) l++;
    }
    return r > l ? 'rtl' : r || l ? 'ltr' : 'neutral';
  }

  function classOf(s) {
    if (RTL.test(s)) return 'R';
    if (LTR.test(s)) return 'L';
    return 'N';
  }

  function mirror(s) {
    var out = '';
    for (var i = 0; i < s.length; i++) out += MIRROR[s[i]] || s[i];
    return out;
  }

  function reverseChars(s) {
    return Array.from(s).reverse().join('');
  }

  // Runs in visual order (left to right on the page) to logical text. Each
  // run's own text is already logical. In a right-to-left line the runs are
  // reversed, except that left-to-right stretches (Latin words, numbers)
  // keep their order; in a left-to-right line, only right-to-left
  // stretches are reversed. Neutral brackets inside reversed stretches are
  // mirrored.
  function logicalOrder(runs, base) {
    var units = [];
    var i = 0;
    var keep = base === 'rtl' ? 'L' : 'R';
    while (i < runs.length) {
      var c = runs[i].cls;
      if (c === keep) {
        // The stretch of the other direction: from here to the last run of
        // that direction before a run of the base direction.
        var end = i;
        for (var j = i + 1; j < runs.length && runs[j].cls !== (keep === 'L' ? 'R' : 'L'); j++) if (runs[j].cls === keep) end = j;
        units.push({ runs: runs.slice(i, end + 1), stretch: true });
        i = end + 1;
      } else {
        units.push({ runs: [runs[i]], stretch: false });
        i++;
      }
    }
    var text = function (u, flip) {
      var rs = flip ? u.runs.slice().reverse() : u.runs;
      return rs.map(function (r) { return flip && r.cls === 'N' ? mirror(r.str) : r.str; }).join('');
    };
    if (base === 'rtl') {
      return units.reverse().map(function (u) { return u.stretch ? text(u, false) : (u.runs[0].cls === 'N' ? mirror(u.runs[0].str) : u.runs[0].str); }).join('');
    }
    return units.map(function (u) { return text(u, u.stretch); }).join('');
  }

  // ---------- Lines ----------

  function percentile(xs, q) {
    if (!xs.length) return 0;
    var s = xs.slice().sort(function (a, b) { return a - b; });
    return s[Math.floor((s.length - 1) * q)];
  }

  // Text runs into line segments: { text, x0, x1, y, size, dir }. A line
  // that mixes both directions takes the page's main direction as its
  // base: a line can't tell on its own.
  function segmentsOf(page) {
    var items = [];
    page.items.forEach(function (it) {
      if (!it.str) return;
      var str = it.str;
      // A right-to-left run that pdf.js left in visual order.
      if (it.dir === 'ltr' && RTL.test(str) && !LTR.test(str)) str = reverseChars(str);
      str = normalizeArabic(str);
      items.push({ str: str, x: it.x, y: it.y, w: Math.max(0, it.w), size: Math.max(1, it.size || 1) });
    });
    items.sort(function (a, b) { return a.y - b.y || a.x - b.x; });
    var lines = [];
    var line = null;
    items.forEach(function (it) {
      if (line && Math.abs(it.y - line.y) <= 0.4 * Math.min(it.size, line.size)) {
        line.items.push(it);
        if (it.str.trim()) line.size = Math.max(line.size, it.size);
      } else {
        line = { y: it.y, size: it.size, items: [it] };
        lines.push(line);
      }
    });
    var out = [];
    lines.forEach(function (ln) {
      ln.items.sort(function (a, b) { return a.x - b.x; });
      var seg = null;
      var prev = null;
      ln.items.forEach(function (it) {
        var gap = prev ? it.x - (prev.x + prev.w) : 0;
        if (!seg || gap > Math.max(3 * ln.size, 24)) {
          seg = { runs: [], x0: it.x, x1: it.x + it.w, y: ln.y, size: ln.size };
          out.push(seg);
        } else if (gap > 0.15 * Math.min(it.size, prev.size) && !/\s$/.test(prev.str) && !/^\s/.test(it.str)) {
          seg.runs.push({ str: ' ', cls: 'N' });
        }
        seg.runs.push({ str: it.str, cls: classOf(it.str) });
        seg.x0 = Math.min(seg.x0, it.x);
        seg.x1 = Math.max(seg.x1, it.x + it.w);
        prev = it;
      });
    });
    var pageDir = dirOf(out.map(function (s) { return s.runs.map(function (r) { return r.str; }).join(''); }).join(' '));
    out.forEach(function (s) {
      var visual = s.runs.map(function (r) { return r.str; }).join('');
      s.dir = dirOf(visual);
      if (RTL.test(visual) && LTR.test(visual) && pageDir !== 'neutral') s.dir = pageDir;
      s.text = logicalOrder(s.runs, s.dir === 'rtl' ? 'rtl' : 'ltr').replace(/\s+/g, ' ').trim();
      delete s.runs;
    });
    return out.filter(function (s) { return s.text; });
  }

  // ---------- Headers, footers and page numbers ----------

  // The top and bottom margins, where running headers and footers sit.
  function zoneOf(seg, page) {
    var h = page.height || 792;
    return seg.y < 0.08 * h ? 'top' : seg.y > 0.92 * h ? 'bottom' : '';
  }

  // The size of most of the text.
  function bodySize(pages) {
    var sizes = {};
    pages.forEach(function (p) {
      p.segments.forEach(function (s) { sizes[s.size.toFixed(1)] = (sizes[s.size.toFixed(1)] || 0) + s.text.length; });
    });
    var body = 0;
    var most = -1;
    Object.keys(sizes).forEach(function (k) { if (sizes[k] > most) { most = sizes[k]; body = Number(k); } });
    return body;
  }

  function keyOf(text) {
    return text.toLowerCase().replace(/\d+/g, '#').replace(/\s+/g, ' ');
  }

  // Drops page numbers, and headers and footers repeated on most pages.
  // Larger text (a heading at the top of each page) is never dropped.
  function dropFurniture(pages, body) {
    var counts = {};
    var small = function (s) { return s.size <= body * 1.05; };
    pages.forEach(function (p) {
      var seen = {};
      p.segments.forEach(function (s) {
        var z = zoneOf(s, p);
        if (!z || !small(s)) return;
        var k = z + '|' + keyOf(s.text);
        if (!seen[k]) { seen[k] = true; counts[k] = (counts[k] || 0) + 1; }
      });
    });
    var need = Math.max(2, Math.ceil(pages.length / 2));
    var dropped = 0;
    pages.forEach(function (p) {
      p.segments = p.segments.filter(function (s) {
        var z = zoneOf(s, p);
        if (!z || !small(s)) return true;
        if (PAGE_NUMBER.test(s.text) || counts[z + '|' + keyOf(s.text)] >= need) { dropped++; return false; }
        return true;
      });
    });
    return dropped;
  }

  // ---------- Columns and reading order ----------

  // The x of a gutter between two columns, or null.
  function gutterOf(segs, width) {
    if (segs.length < 8) return null;
    var w = width || 612;
    var best = null;
    for (var x = 0.25 * w; x <= 0.75 * w; x += 2) {
      var cross = 0;
      var left = 0;
      var right = 0;
      for (var i = 0; i < segs.length; i++) {
        var s = segs[i];
        if (s.x1 <= x) left++;
        else if (s.x0 >= x) right++;
        else cross++;
      }
      if (cross <= 0.15 * segs.length && left >= 0.2 * segs.length && right >= 0.2 * segs.length) {
        if (!best || cross < best.cross) best = { x: x, cross: cross };
      }
    }
    return best ? best.x : null;
  }

  // Segments in reading order, each with the column it sits in.
  function readingOrder(page) {
    var segs = page.segments.slice().sort(function (a, b) { return a.y - b.y || a.x0 - b.x0; });
    var g = gutterOf(segs, page.width);
    if (g === null) {
      segs.forEach(function (s) { s.col = 0; });
      return segs;
    }
    var out = [];
    var left = [];
    var right = [];
    var flush = function () {
      left.forEach(function (s) { s.col = 1; out.push(s); });
      right.forEach(function (s) { s.col = 2; out.push(s); });
      left = [];
      right = [];
    };
    segs.forEach(function (s) {
      if (s.x1 <= g) left.push(s);
      else if (s.x0 >= g) right.push(s);
      else { flush(); s.col = 0; out.push(s); }
    });
    flush();
    return out;
  }

  // ---------- Paragraphs ----------

  function joinText(a, b) {
    if (/[A-Za-z\u00c0-\u024f]-$/.test(a) && /^[a-z\u00df-\u00ff]/.test(b)) return a.slice(0, -1) + b;
    if (/\u00ad$/.test(a)) return a.slice(0, -1) + b;
    if (CJK.test(a.slice(-1)) && CJK.test(b[0])) return a + b;
    return a + ' ' + b;
  }

  function listStart(text) {
    var m = BULLET.exec(text) || NUMBERED.exec(text);
    return m ? { marker: m[1], text: text.slice(m[0].length) } : null;
  }

  // Does b carry on the paragraph a ended, across a page or column?
  function continues(a, b) {
    if (a.kind !== 'normal' || b.list) return false;
    if (Math.abs(a.size - b.size) > 0.15 * a.size) return false;
    if (TERMINAL.test(a.text)) return false;
    return /^[a-z\u00df-\u00ff]/.test(b.text) || /-$/.test(a.text);
  }

  function paragraphs(pages) {
    var all = pages.map(function (p, i) { return { width: p.width, height: p.height, number: i + 1, segments: segmentsOf(p) }; });
    var dropped = dropFurniture(all, bodySize(all));
    var out = [];
    var sizes = {};
    // The usual distance between lines, over the whole document.
    var gaps = [];
    all.forEach(function (page) {
      page.order = readingOrder(page);
      for (var i = 1; i < page.order.length; i++) {
        var a = page.order[i - 1];
        var b = page.order[i];
        var d = b.y - a.y;
        if (b.col === a.col && d > 0 && Math.abs(a.size - b.size) <= 0.15 * a.size) gaps.push(d / a.size);
      }
    });
    // In units of the text size; most gaps are between lines of a
    // paragraph, so a low percentile is the line distance.
    var pitch = gaps.length >= 4 ? Math.max(percentile(gaps, 0.3), 1) : 1.25;
    all.forEach(function (page) {
      var order = page.order;
      var cur = null;
      var prev = null;
      order.forEach(function (s, k) {
        var item = listStart(s.text);
        var fresh = !cur || item;
        if (cur && !fresh) {
          var gap = s.y - prev.y;
          var sameCol = s.col === prev.col;
          var colW = (page.width || 612) / (s.col ? 2 : 1);
          if (Math.abs(s.size - prev.size) > 0.15 * prev.size) fresh = true;
          else if (sameCol && gap > Math.max(1.35 * pitch, 1.2) * prev.size) fresh = true;
          else if (!sameCol || gap <= 0) fresh = !continues(cur, { text: s.text, size: s.size });
          else if (s.dir !== 'rtl' && !cur.list && s.x0 - prev.x0 > 1.2 * s.size) fresh = true;
          else if (s.dir === 'rtl' && !cur.list && prev.x1 - s.x1 > 1.2 * s.size) fresh = true;
          else if (TERMINAL.test(prev.text) && (s.dir === 'rtl' ? prev.x0 - Math.min(prev.x0, s.x0) : Math.max(prev.x1, s.x1) - prev.x1) > Math.max(0.15 * colW, 4 * s.size)) fresh = true;
        }
        if (fresh) {
          // A paragraph may run on from the end of the previous page.
          var last = out[out.length - 1];
          if (k === 0 && last && !item && continues(last, { text: s.text, size: s.size })) {
            last.text = joinText(last.text, s.text);
            cur = last;
          } else {
            cur = { text: item ? item.text : s.text, size: s.size, page: page.number, kind: 'normal', list: !!item, marker: item ? item.marker : '' };
            out.push(cur);
          }
        } else {
          cur.text = joinText(cur.text, s.text);
        }
        sizes[s.size.toFixed(1)] = (sizes[s.size.toFixed(1)] || 0) + s.text.length;
        prev = s;
      });
    });
    // Headings: short paragraphs in larger type than the body text.
    var body = 0;
    var most = -1;
    Object.keys(sizes).forEach(function (k) { if (sizes[k] > most) { most = sizes[k]; body = Number(k); } });
    var headingSizes = [];
    out.forEach(function (p) {
      // Larger type wins over a list marker: "1. Services" in a heading.
      p.heading = p.size >= body * 1.15 && p.text.length <= 200;
      if (p.heading && p.list) { p.text = p.marker + ' ' + p.text; p.list = false; p.marker = ''; }
      if (p.heading && headingSizes.indexOf(p.size.toFixed(1)) === -1) headingSizes.push(p.size.toFixed(1));
    });
    headingSizes.sort(function (a, b) { return b - a; });
    var heading = -1;
    var result = out.map(function (p, i) {
      var kind = p.heading ? 'heading' : p.list ? 'list' : 'normal';
      if (kind === 'heading') heading = i;
      return {
        text: p.text, kind: kind, level: kind === 'heading' ? Math.min(headingSizes.indexOf(p.size.toFixed(1)) + 1, 4) : kind === 'list' ? 1 : 0,
        marker: p.marker, table: 0, row: 0, cell: 0, page: p.page, heading: kind === 'heading' ? i : heading
      };
    });
    return { paragraphs: result, dropped: dropped };
  }

  // ---------- Reading a PDF with pdf.js ----------

  function refuse(message) {
    var e = new Error(message);
    e.refused = true;
    return e;
  }

  function isPdf(bytes) {
    var n = Math.min(bytes.length - 4, 1024);
    for (var i = 0; i < n; i++) {
      if (bytes[i] === 0x25 && bytes[i + 1] === 0x50 && bytes[i + 2] === 0x44 && bytes[i + 3] === 0x46 && bytes[i + 4] === 0x2d) return true;
    }
    return false;
  }

  // pdf.js asks for character maps through this, never by fetching.
  function mapsFrom(hooks, state) {
    return function BinaryData() {
      this.fetch = function (req) {
        var name = String(req && req.filename || '').replace(/\.bcmap$/, '');
        if (req.kind !== 'cMapUrl' || !/^[A-Za-z0-9-]{1,64}$/.test(name) || !hooks.cmap) {
          if (req.kind === 'cMapUrl') state.mapFailed = true;
          return Promise.reject(new Error('not available'));
        }
        return hooks.cmap(name).then(function (data) {
          return data;
        }, function (e) {
          state.mapFailed = true;
          throw e;
        });
      };
    };
  }

  function extract(lib, bytes, hooks) {
    hooks = hooks || {};
    var state = { mapFailed: false };
    var task = null;
    var cancelled = function () {
      if (hooks.cancelled && hooks.cancelled()) {
        var e = new Error('Reading the PDF was cancelled');
        e.cancelled = true;
        throw e;
      }
    };
    return Promise.resolve().then(function () {
      if (!isPdf(bytes)) throw refuse('is not a PDF file');
      task = lib.getDocument({
        data: bytes.slice(),
        isEvalSupported: false,
        enableXfa: false,
        enableScripting: false,
        useWorkerFetch: false,
        BinaryDataFactory: mapsFrom(hooks, state),
        cMapUrl: 'cmaps/',
        cMapPacked: true,
        disableFontFace: true,
        useSystemFonts: false,
        isOffscreenCanvasSupported: false,
        isImageDecoderSupported: false,
        useWasm: false,
        disableAutoFetch: true,
        disableStream: true,
        disableRange: true,
        stopAtErrors: false,
        verbosity: 0
      });
      return task.promise.then(null, function (e) {
        var name = e && e.name;
        if (name === 'PasswordException') throw refuse('is protected with a password. Remove the password, save it, and open it again');
        if (name === 'InvalidPDFException') throw refuse('is damaged (it is not a valid PDF)');
        throw refuse('could not be read (' + (e && e.message || e) + ')');
      });
    }).then(function (pdf) {
      var total = pdf.numPages;
      var pages = [];
      var next = function (n) {
        cancelled();
        if (hooks.progress) hooks.progress(n - 1, total);
        if (n > total) return pages;
        return pdf.getPage(n).then(function (page) {
          var vp = page.getViewport({ scale: 1 });
          return page.getTextContent({ includeMarkedContent: false }).then(function (tc) {
            pages.push(fromTextContent(tc, vp, lib.Util));
            page.cleanup();
            return next(n + 1);
          });
        });
      };
      return next(1);
    }).then(function (pages) {
      var chars = 0;
      pages.forEach(function (p) { p.items.forEach(function (it) { chars += it.str.replace(/\s+/g, '').length; }); });
      if (state.mapFailed) throw refuse('uses a character map that could not be loaded. This PDF\u2019s text can\u2019t be read');
      if (!chars) throw refuse('has no text to compare; scanned pages aren\u2019t supported');
      var laid = paragraphs(pages);
      var paras = laid.paragraphs;
      var notes = ['Page numbers are the PDF\u2019s own pages.'];
      if (laid.dropped) notes.push('Repeated page headers, footers and page numbers are left out.');
      return {
        format: 'pdf',
        label: 'PDF document',
        paragraphs: paras,
        text: paras.map(function (x) { return x.text; }).join('\n') + (paras.length ? '\n' : ''),
        pages: pages.length,
        pagesExact: true,
        pageSource: 'pdf',
        notes: notes
      };
    }).then(function (result) {
      if (task) task.destroy();
      return result;
    }, function (e) {
      if (task) task.destroy();
      if (e && (e.refused || e.cancelled)) throw e;
      throw refuse('is damaged or could not be read');
    });
  }

  // pdf.js text content to { width, height, items } in page space (from
  // the top left, y down), whatever the page's rotation.
  function fromTextContent(tc, vp, Util) {
    var items = [];
    tc.items.forEach(function (it) {
      if (typeof it.str !== 'string' || !it.transform) return;
      var t = Util.transform(vp.transform, it.transform);
      items.push({ str: it.str, x: t[4], y: t[5], w: it.width * vp.scale, size: Math.hypot(t[2], t[3]), dir: it.dir });
    });
    return { width: vp.width, height: vp.height, items: items };
  }

  // Serves PDF reads inside a Web Worker (the file worker and the Blob
  // worker share it). scope: the worker's self. Factory: PdfjsFactory.
  // Messages in:  { type: 'read', bytes }, { type: 'cmap', name, data | error }
  // Messages out: { type: 'pdf-progress', done, total }, { type: 'pdf', doc },
  //               { type: 'pdf-error', message, refused },
  //               { type: 'cmap-request', name }
  // pdf.js's own worker code also listens on the scope; it ignores these.
  function serve(scope, Factory) {
    var lib = null;
    var waits = {};
    scope.addEventListener('message', function (e) {
      var m = e.data;
      if (!m || typeof m !== 'object') return;
      if (m.type === 'cmap' && waits[m.name]) {
        var w = waits[m.name];
        delete waits[m.name];
        if (m.data) w.resolve(m.data);
        else w.reject(new Error('not available'));
        return;
      }
      if (m.type !== 'read' || !ArrayBuffer.isView(m.bytes)) return;
      lib = lib || Factory();
      extract(lib, m.bytes, {
        progress: function (done, total) { scope.postMessage({ type: 'pdf-progress', done: done, total: total }); },
        cmap: function (name) {
          return new Promise(function (resolve, reject) {
            waits[name] = { resolve: resolve, reject: reject };
            scope.postMessage({ type: 'cmap-request', name: name });
          });
        }
      }).then(function (doc) {
        scope.postMessage({ type: 'pdf', doc: doc });
      }, function (err) {
        scope.postMessage({ type: 'pdf-error', message: String(err && err.message || err), refused: !!(err && err.refused) });
      });
    });
    scope.postMessage({ type: 'pdf-ready' });
  }

  return {
    serve: serve,
    extract: extract,
    paragraphs: paragraphs,
    isPdf: isPdf,
    normalizeArabic: normalizeArabic,
    logicalOrder: logicalOrder,
    fromTextContent: fromTextContent
  };
}));
