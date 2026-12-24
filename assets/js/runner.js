/* Runner: runs comparisons in a Web Worker so the page never freezes, or
 * on the page itself, in short slices with a pause between them, when no
 * worker can start. Page side only; the jobs themselves are in jobs.js.
 *
 * Which runner: the worker is loaded from assets/js/diff-worker.js. That
 * works over http(s), as on GitHub Pages, and in Firefox from file://.
 * Chromium refuses workers from file://, and a worker built from a Blob
 * URL would need "blob:" in the page's worker-src policy, so there the
 * comparison runs on the page in slices instead.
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

    function startWorker() {
      if (typeof win.Worker !== 'function') { pageMode(); return; }
      try {
        worker = new win.Worker(WORKER_URL);
      } catch (e) {
        pageMode();
        return;
      }
      mode = 'worker';
      worker.onmessage = function (e) { deliver(e.data); };
      // The script could not load or the worker broke: carry on on the page.
      worker.onerror = function (e) {
        if (e && e.preventDefault) e.preventDefault();
        var replay = pending;
        pageMode();
        if (replay) send(replay);
      };
    }

    function deliver(m) {
      if (!tracker.accepts(m)) return;
      if (m.type === 'result' || m.type === 'error') {
        tracker.done(m.id);
        pending = null;
      }
      onReply(m);
    }

    function send(req) {
      if (mode === 'worker') { worker.postMessage(req); return; }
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
      if (mode === 'worker') {
        worker.onerror = null;
        worker.terminate();
        worker = null;
        startWorker();
      } else if (pageServe) {
        pageServe({ type: 'cancel', id: id });
      }
    }

    startWorker();
    return {
      run: run,
      cancel: cancel,
      busy: function () { return tracker.current() !== 0; },
      mode: function () { return mode; }
    };
  }

  return { create: create };
}(window));
