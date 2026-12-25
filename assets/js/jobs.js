/* Jobs: comparison jobs and the messages between the page and the worker.
 * Pure: no DOM; scheduling and posting are passed in, so the same code
 * runs inside the Web Worker and, as the fallback, on the page.
 *
 * Messages to the runner:   { type: 'compare', id, a, b, options }
 *                           { type: 'cancel', id }
 *                           { type: 'extract', xid, bytes }
 * Messages from the runner: { type: 'ready' }
 *                           { type: 'progress', id, phase, done, total }
 *                           { type: 'result', id, result }
 *                           { type: 'error', id, message }
 *                           { type: 'extracted', xid, doc }
 *                           { type: 'extract-error', xid, message }
 *
 * 'extract' reads a Word or OpenDocument file (Docs.extract); its replies
 * carry the request's own xid and don't take part in "newest wins".
 *
 * Every comparison has an id; only replies for the newest id are used, so
 * a newer comparison always wins over an older one still running.
 * Exposes one global: Jobs. */
(function (root, factory) {
  'use strict';
  var api = factory();
  api.factory = factory; // for building the Blob worker from loaded code
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Jobs = api;
}(this, function () {
  'use strict';

  var REPLIES = ['ready', 'progress', 'result', 'error'];
  var EXTRACT_REPLIES = ['extracted', 'extract-error'];

  function request(id, a, b, options) {
    return { type: 'compare', id: id, a: a, b: b, options: options || {} };
  }

  function isRequest(m) {
    if (!m || typeof m !== 'object') return false;
    if (m.type === 'cancel') return typeof m.id === 'number';
    if (m.type === 'extract') return typeof m.xid === 'number' && ArrayBuffer.isView(m.bytes);
    return m.type === 'compare' && typeof m.id === 'number' && typeof m.a === 'string' && typeof m.b === 'string';
  }

  function isExtractReply(m) {
    return !!m && typeof m === 'object' && EXTRACT_REPLIES.indexOf(m.type) !== -1 && typeof m.xid === 'number';
  }

  function isReply(m) {
    return !!m && typeof m === 'object' && REPLIES.indexOf(m.type) !== -1 && (m.type === 'ready' || typeof m.id === 'number');
  }

  // Hands out ids and says which replies still count.
  function tracker() {
    var last = 0;
    var live = 0; // the id that counts, or 0 when none
    return {
      next: function () { last += 1; live = last; return last; },
      current: function () { return live; },
      cancel: function () { live = 0; },
      done: function (id) { if (id === live) live = 0; },
      accepts: function (m) { return isReply(m) && m.type !== 'ready' && m.id === live && live !== 0; }
    };
  }

  // Answers requests. Diff: the engine; Docs: the document reader (for
  // 'extract'; may be left out). post(message): sends a reply.
  // schedule(fn, first): runs fn soon, after letting other work happen;
  // first is true before the job's first step. sliceMs:
  // how long each slice of work may take before yielding.
  // Returns onMessage(message).
  function serve(Diff, post, schedule, sliceMs, Docs) {
    var current = 0;
    function run(m) {
      current = m.id;
      var id = m.id;
      var job;
      post({ type: 'progress', id: id, phase: 'lines', done: 0, total: 0 });
      // Aligning the lines happens in one go; the details follow in slices.
      schedule(function () {
        if (current !== id) return;
        try {
          job = Diff.start(m.a, m.b, m.options);
        } catch (e) {
          fail(id, e);
          return;
        }
        step();
      }, true);
      function step() {
        if (current !== id) return; // a newer job or a cancel took over
        var s;
        try {
          s = job.next(sliceMs);
        } catch (e) {
          fail(id, e);
          return;
        }
        if (s.done) {
          current = 0;
          post({ type: 'result', id: id, result: s.result });
          return;
        }
        post({ type: 'progress', id: id, phase: 'details', done: s.progress.done, total: s.progress.total });
        schedule(step);
      }
    }
    function fail(id, e) {
      if (current === id) current = 0;
      post({ type: 'error', id: id, message: String(e && e.message || e) });
    }
    function extract(m) {
      var done = function (doc) { post({ type: 'extracted', xid: m.xid, doc: doc }); };
      var failed = function (e) { post({ type: 'extract-error', xid: m.xid, message: String(e && e.message || e) }); };
      if (!Docs) { failed(new Error('could not be read here')); return; }
      Docs.extract(m.bytes).then(done, failed);
    }
    return function onMessage(m) {
      if (!isRequest(m)) return;
      if (m.type === 'extract') { extract(m); return; }
      if (m.type === 'cancel') { if (m.id === current) current = 0; return; }
      run(m);
    };
  }

  // The code of a worker built from modules already loaded on the page,
  // for a Blob URL worker where no script can be fetched (Chromium from
  // file://). m: { DiffText, DiffCore, DiffInline, DiffMoves, Diff, Jobs },
  // each with its .factory, and Xml, Zip and Docs for reading documents.
  // It serves exactly like diff-worker.js.
  function workerSource(m) {
    return [
      "'use strict';",
      'var Xml = (' + m.Xml.factory + ')();',
      'var Zip = (' + m.Zip.factory + ')();',
      'var Docs = (' + m.Docs.factory + ')(Zip, Xml);',
      'var DiffText = (' + m.DiffText.factory + ')();',
      'var DiffCore = (' + m.DiffCore.factory + ')();',
      'var DiffInline = (' + m.DiffInline.factory + ')(DiffText, DiffCore);',
      'var DiffMoves = (' + m.DiffMoves.factory + ')(DiffText);',
      'var Diff = (' + m.Diff.factory + ')(DiffText, DiffCore, DiffInline, DiffMoves);',
      'var Jobs = (' + m.Jobs.factory + ')();',
      'Jobs.lockNetwork(self);',
      'var onMessage = Jobs.serve(Diff, function (msg) { self.postMessage(msg); }, function (fn) { setTimeout(fn, 0); }, 50, Docs);',
      'self.onmessage = function (e) { onMessage(e.data); };',
      "self.postMessage({ type: 'ready' });"
    ].join('\n');
  }

  // Everything a worker could reach the network (or storage) with.
  var NETWORK = ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport',
    'importScripts', 'Worker', 'SharedWorker', 'caches', 'indexedDB'];

  // Takes them away from a worker before it accepts any work: a worker
  // loaded from a file follows its own response's policy (GitHub Pages
  // sends none), not the page's connect-src 'none'. Each is deleted
  // wherever it lives (the scope or its prototypes) and left as undefined,
  // fixed so it can't be put back. Returns the names still usable (none).
  function lockNetwork(scope) {
    NETWORK.forEach(function (name) {
      for (var o = scope; o; o = Object.getPrototypeOf(o)) {
        if (Object.prototype.hasOwnProperty.call(o, name)) {
          try { delete o[name]; } catch (e) { /* fixed below */ }
        }
      }
      try { Object.defineProperty(scope, name, { value: undefined, writable: false, configurable: false }); } catch (e) { /* already fixed */ }
    });
    return NETWORK.filter(function (name) { return scope[name] !== undefined; });
  }

  return {
    lockNetwork: lockNetwork,
    NETWORK: NETWORK,
    workerSource: workerSource,
    request: request,
    isRequest: isRequest,
    isReply: isReply,
    isExtractReply: isExtractReply,
    tracker: tracker,
    serve: serve
  };
}));
