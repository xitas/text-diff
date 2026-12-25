/* Runner: runs comparisons in a Web Worker so the page never freezes, or
 * on the page itself, in short slices with a pause between them, when no
 * worker can start. Page side only; the jobs themselves are in jobs.js.
 *
 * Which runner, in order:
 * 1. a worker built from a Blob URL out of the engine already loaded on
 *    the page (the policy allows worker-src blob:). It inherits the page's
 *    policy, connect-src 'none' included, so it can never reach the
 *    network;
 * 2. a worker loaded from assets/js/diff-worker.js, if a Blob worker can't
 *    start. Such a worker follows its own response's policy (GitHub Pages
 *    sends none), so it takes away its own network access first;
 * 3. the page itself, in slices, if neither starts.
 * Word and OpenDocument files are read the same way (extract), and PDFs
 * in a worker of their own, in the same order.
 * Exposes one global: Runner. */
var Runner = (function (win) {
  'use strict';

  var WORKER_URL = 'assets/js/diff-worker.js';
  var PAGE_SLICE = 12; // ms of work per slice on the page
  var PAGE_PAUSE = 4; // ms of pause between slices, for painting and input
  // On the page, aligning the lines is one step that cannot pause, so its
  // time budget is short: the page stalls at most this long, and very large,
  // very different texts get the (marked) approximate result sooner. The
  // details that follow run in slices with the normal budget.
  var PAGE_ALIGN_BUDGET = 400;

  // onReply(message) gets progress, result and error messages for the
  // newest comparison only.
  function create(onReply) {
    var tracker = win.Jobs.tracker();
    var worker = null;
    var mode = 'none';
    var pending = null; // the newest request, to replay if the worker fails
    var pageServe = null;
    var kindIndex = 0; // which kind of worker started, to restart the same
    var extracts = {}; // document reads waiting for a reply, by xid
    var lastXid = 0;

    function pageMode() {
      if (worker) {
        worker.onerror = null;
        try { worker.terminate(); } catch (e) { /* already gone */ }
        worker = null;
      }
      mode = 'page';
      if (!pageServe) {
        // Before the first step, let the page paint its progress first.
        pageServe = win.Jobs.serve(win.Diff, deliver, function (fn, first) {
          if (first) win.requestAnimationFrame(function () { win.setTimeout(fn, 0); });
          else win.setTimeout(fn, PAGE_PAUSE);
        }, PAGE_SLICE);
      }
    }

    function blobUrl() {
      var src = win.Jobs.workerSource({
        DiffText: win.DiffText, DiffCore: win.DiffCore, DiffInline: win.DiffInline,
        DiffMoves: win.DiffMoves, Diff: win.Diff, Jobs: win.Jobs,
        Xml: win.Xml, Zip: win.Zip, Docs: win.Docs
      });
      return win.URL.createObjectURL(new win.Blob([src], { type: 'text/javascript' }));
    }

    var KINDS = ['blob-worker', 'worker'];

    // Starts the first kind of worker, from KINDS[from] on, that starts;
    // the page when none does.
    function startWorker(from) {
      if (typeof win.Worker !== 'function') { pageMode(); return; }
      for (var k = from || 0; k < KINDS.length; k++) {
        var url = null;
        try {
          if (KINDS[k] === 'worker') {
            worker = new win.Worker(WORKER_URL);
          } else {
            url = blobUrl();
            worker = new win.Worker(url);
          }
        } catch (e) {
          if (url) win.URL.revokeObjectURL(url);
          worker = null;
          continue;
        }
        wire(KINDS[k], k, url);
        return;
      }
      pageMode();
    }

    function wire(kind, k, url) {
      mode = kind;
      kindIndex = k;
      worker.onmessage = function (e) {
        // Once the worker has loaded, its Blob URL is no longer needed.
        if (url && e.data && e.data.type === 'ready') { win.URL.revokeObjectURL(url); url = null; }
        deliver(e.data);
      };
      // The script could not load or the worker broke: try the next kind,
      // then the page, and replay the comparison there.
      worker.onerror = function (e) {
        if (e && e.preventDefault) e.preventDefault();
        if (url) { win.URL.revokeObjectURL(url); url = null; }
        var replay = pending;
        worker.onerror = null;
        try { worker.terminate(); } catch (x) { /* already gone */ }
        worker = null;
        startWorker(k + 1);
        if (replay) send(replay);
        resendExtracts();
      };
    }

    // Document reads still waiting go to the new worker (or the page).
    function resendExtracts() {
      Object.keys(extracts).forEach(function (xid) { sendExtract(Number(xid)); });
    }

    function sendExtract(xid) {
      var job = extracts[xid];
      if (worker) { worker.postMessage({ type: 'extract', xid: xid, bytes: job.bytes }); return; }
      win.Docs.extract(job.bytes).then(function (doc) {
        deliver({ type: 'extracted', xid: xid, doc: doc });
      }, function (e) {
        deliver({ type: 'extract-error', xid: xid, message: String(e && e.message || e) });
      });
    }

    // Reads a Word or OpenDocument file: in the worker when there is one,
    // else on the page. Resolves with the document; rejects with an Error
    // whose message follows the file name.
    function extract(bytes) {
      return new Promise(function (resolve, reject) {
        var xid = ++lastXid;
        extracts[xid] = { bytes: bytes, resolve: resolve, reject: reject };
        sendExtract(xid);
      });
    }

    function deliver(m) {
      if (win.Jobs.isExtractReply(m)) {
        var job = extracts[m.xid];
        if (!job) return;
        delete extracts[m.xid];
        if (m.type === 'extracted') job.resolve(m.doc);
        else job.reject(new Error(m.message));
        return;
      }
      if (!tracker.accepts(m)) return;
      if (m.type === 'result' || m.type === 'error') {
        tracker.done(m.id);
        pending = null;
      }
      onReply(m);
    }

    function send(req) {
      if (worker) { worker.postMessage(req); return; }
      var options = Object.assign({}, req.options, { alignTimeBudgetMs: PAGE_ALIGN_BUDGET });
      pageServe(win.Jobs.request(req.id, req.a, req.b, options));
    }

    // Starts a comparison; any older one no longer counts.
    function run(a, b, options) {
      var id = tracker.next();
      pending = win.Jobs.request(id, a, b, options);
      send(pending);
      return id;
    }

    // Stops the running comparison. A worker is stopped outright and a
    // fresh one started, since it may be busy inside a long step.
    function cancel() {
      var id = tracker.current();
      tracker.cancel();
      pending = null;
      if (worker) {
        worker.onerror = null;
        worker.terminate();
        worker = null;
        startWorker(kindIndex);
        resendExtracts();
      } else if (pageServe) {
        pageServe({ type: 'cancel', id: id });
      }
    }

    startWorker(0);
    return {
      run: run,
      cancel: cancel,
      extract: extract,
      busy: function () { return tracker.current() !== 0; },
      mode: function () { return mode; }
    };
  }

  // ---------- PDFs ----------

  var PDFJS = 'assets/vendor/pdfjs/pdfjs.js';
  var CMAPS = 'assets/vendor/pdfjs/cmaps/';
  var PDF_WORKER = 'assets/js/pdf-worker.js';
  var PDF_KINDS = ['blob-worker', 'worker', 'page'];
  var pdfKind = 0; // the first kind worth trying (past ones the browser refuses outright)
  var scripts = {};

  // Loads a script of the page once (a plain script, allowed by the policy
  // from file:// too). Resolves when it has run.
  function loadScript(src) {
    if (!scripts[src]) {
      scripts[src] = new Promise(function (resolve, reject) {
        var el = win.document.createElement('script');
        el.src = src;
        el.onload = function () { resolve(); };
        el.onerror = function () { delete scripts[src]; el.remove(); reject(new Error('could not load ' + src)); };
        win.document.head.appendChild(el);
      });
    }
    return scripts[src];
  }

  // A character map, loaded only when a PDF asks for it.
  function loadCMap(name) {
    if (!/^[A-Za-z0-9-]{1,64}$/.test(name)) return Promise.reject(new Error('bad map name'));
    if (win.PdfjsFactory && win.PdfjsFactory.cmaps && win.PdfjsFactory.cmaps.indexOf(name) === -1) return Promise.reject(new Error('no such map'));
    return loadScript(CMAPS + name + '.js').then(function () {
      var b64 = win.PdfjsCMaps && win.PdfjsCMaps[name];
      if (typeof b64 !== 'string') throw new Error('map missing');
      var bin = win.atob(b64);
      var out = new Uint8Array(bin.length);
      for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
      return out;
    });
  }

  function blobPdfWorker() {
    return loadScript(PDFJS).then(function () {
      var src = [
        "'use strict';",
        'var PdfjsFactory = ' + win.PdfjsFactory.toString() + ';',
        'var PdfText = (' + win.PdfText.factory + ')();',
        'var Jobs = (' + win.Jobs.factory + ')();',
        'Jobs.lockNetwork(self);',
        'PdfText.serve(self, PdfjsFactory);'
      ].join('\n');
      return win.URL.createObjectURL(new win.Blob([src], { type: 'text/javascript' }));
    });
  }

  // Reads a PDF: in a worker of its own (a Blob worker built from the
  // scripts loaded here, which keeps the page's policy; else the file
  // worker, which locks itself away from the network), else on the page.
  // onProgress(done, total) after each page. Returns { promise, cancel,
  // mode() }; the promise rejects with refused: true or cancelled: true.
  function readPdf(bytes, onProgress) {
    var worker = null;
    var url = null;
    var stopped = false;
    var mode = PDF_KINDS[pdfKind];
    var settle = null;
    var promise = new Promise(function (resolve, reject) { settle = { resolve: resolve, reject: reject }; });
    var fail = function (message, refused, cancelled) {
      var e = new Error(message);
      e.refused = !!refused;
      e.cancelled = !!cancelled;
      settle.reject(e);
    };
    var stopWorker = function () {
      if (worker) { worker.onmessage = null; worker.onerror = null; worker.terminate(); worker = null; }
      if (url) { win.URL.revokeObjectURL(url); url = null; }
    };

    function start(k) {
      if (stopped) return;
      mode = PDF_KINDS[k];
      if (mode === 'page') { onPage(); return; }
      var made = mode === 'worker' ? Promise.resolve(PDF_WORKER) : blobPdfWorker();
      made.then(function (src) {
        if (stopped) return;
        if (mode === 'blob-worker') url = src;
        try {
          worker = new win.Worker(src);
        } catch (e) {
          stopWorker();
          pdfKind = Math.max(pdfKind, k + 1);
          start(k + 1);
          return;
        }
        var started = false;
        worker.onerror = function (e) {
          if (e && e.preventDefault) e.preventDefault();
          stopWorker();
          // A worker that never started (perhaps pdf.js couldn't load,
          // offline): try the next kind now, but a fresh worker next time.
          if (!started) start(k + 1); else fail('could not be read', true);
        };
        worker.onmessage = function (e) {
          var m = e.data || {};
          switch (m.type) {
            case 'pdf-ready':
              started = true;
              if (url) { win.URL.revokeObjectURL(url); url = null; }
              worker.postMessage({ type: 'read', bytes: bytes });
              break;
            case 'pdf-progress': if (onProgress) onProgress(m.done, m.total); break;
            case 'cmap-request':
              loadCMap(m.name).then(function (data) {
                if (worker) worker.postMessage({ type: 'cmap', name: m.name, data: data });
              }, function () {
                if (worker) worker.postMessage({ type: 'cmap', name: m.name, error: true });
              });
              break;
            case 'pdf': stopWorker(); settle.resolve(m.doc); break;
            case 'pdf-error': stopWorker(); fail(m.message, m.refused); break;
            default: break; // pdf.js's own worker messages
          }
        };
      }, function () {
        start(k + 1);
      });
    }

    function onPage() {
      Promise.all([loadScript(PDFJS)]).then(function () {
        return win.PdfText.extract(win.PdfjsFactory(), bytes, {
          progress: onProgress,
          cancelled: function () { return stopped; },
          cmap: loadCMap
        });
      }).then(function (doc) { settle.resolve(doc); }, function (e) {
        if (e && e.cancelled) return;
        // pdf.js itself could not load: offline, and not saved for it.
        if (e && /^could not load /.test(e.message)) {
          fail('can\u2019t be read offline yet. Go online once, or choose \u201cMake PDF reading available offline\u201d in the \u22ef menu, and open it again', true);
          return;
        }
        fail(String(e && e.message || e), true);
      });
    }

    start(pdfKind);
    return {
      promise: promise,
      mode: function () { return mode; },
      cancel: function () {
        if (stopped) return;
        stopped = true;
        stopWorker();
        fail('Reading the PDF was cancelled', false, true);
      }
    };
  }

  return { create: create, readPdf: readPdf, loadScript: loadScript };
}(window));
