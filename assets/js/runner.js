/* Runner: runs comparisons in a Web Worker so the page never freezes, or
 * on the page itself, in short slices with a pause between them, when no
 * worker can start. Page side only; the jobs themselves are in jobs.js.
 *
 * Which runner, in order:
 * 1. a worker loaded from assets/js/diff-worker.js: over http(s), as on
 *    GitHub Pages, and in Firefox from file://;
 * 2. a worker built from a Blob URL out of the engine already loaded on
 *    the page (the policy allows worker-src blob:), where the file worker
 *    can't start: Chromium from file://. It keeps the page's policy, so it
 *    can't make network requests either;
 * 3. the page itself, in slices, if neither starts.
 * Word and OpenDocument files are read the same way (extract), in the
 * worker when there is one.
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

    var KINDS = ['worker', 'blob-worker'];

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

  return { create: create };
}(window));
