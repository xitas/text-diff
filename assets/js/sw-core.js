/* SwCore: what the service worker (sw.js) caches and how it answers.
 * Pure: no DOM and no caches here, so it is tested in Node; the page also
 * reads its constants.
 *
 * - SHELL: the app's own files (relative to the app's folder), saved when
 *   the worker installs, in the cache SHELL_CACHE. VERSION is a hash of
 *   those files, written by tools/sw-version.js (a unit test checks it):
 *   any change to the shell makes a new version and a new cache.
 * - pdf.js and its character maps are saved on first use, or when asked
 *   ("Make PDF reading available offline"), in PDF_CACHE.
 * - route(method, url, scope): 'page' (index.html: network first, with
 *   the cached copy offline), 'shell' (cache first), 'runtime' (pdf.js:
 *   cache first, saved on first use), or null: not handled (other methods,
 *   other folders and sites, anything else), so nothing else is cached.
 * - stale(names): caches to delete: old ones of this app only (names
 *   starting "text-diff-"), never another app's on the same site.
 * Exposes one global: SwCore. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.SwCore = api;
}(this, function () {
  'use strict';

  // Written by tools/sw-version.js: do not edit by hand.
  var VERSION = 'c97bf9fc07f2';
  var SHELL = [
    'index.html',
    'manifest.webmanifest',
    'assets/css/style.css',
    'assets/js/app.js',
    'assets/js/diff-core.js',
    'assets/js/diff-inline.js',
    'assets/js/diff-moves.js',
    'assets/js/diff-text.js',
    'assets/js/diff-worker.js',
    'assets/js/diff.js',
    'assets/js/docs.js',
    'assets/js/editor.js',
    'assets/js/invisible.js',
    'assets/js/jobs.js',
    'assets/js/merge.js',
    'assets/js/outline.js',
    'assets/js/patch.js',
    'assets/js/pdf-text.js',
    'assets/js/pdf-worker.js',
    'assets/js/report.js',
    'assets/js/rows.js',
    'assets/js/runner.js',
    'assets/js/settings.js',
    'assets/js/share.js',
    'assets/js/sw-core.js',
    'assets/js/text-files.js',
    'assets/js/theme.js',
    'assets/js/view.js',
    'assets/js/xml.js',
    'assets/js/zip.js',
    'assets/icons/apple-touch-icon.png',
    'assets/icons/favicon-32.png',
    'assets/icons/favicon.svg',
    'assets/icons/icon-192.png',
    'assets/icons/icon-512.png',
    'assets/icons/icon-maskable-512.png'
  ];
  var PDFJS_VERSION = '6.5.438';
  var PDFJS_BYTES = 1868787;
  // End of what tools/sw-version.js writes.

  var PREFIX = 'text-diff-';
  var SHELL_CACHE = PREFIX + 'shell-' + VERSION;
  var PDF_CACHE = PREFIX + 'pdfjs-' + PDFJS_VERSION;
  var PDFJS = 'assets/vendor/pdfjs/pdfjs.js';
  var PAGE = 'index.html';

  // A request's path inside the app's folder, or null when it is outside.
  function inScope(url, scope) {
    var u;
    var s;
    try { u = new URL(url); s = new URL(scope); } catch (e) { return null; }
    if (u.origin !== s.origin || u.pathname.indexOf(s.pathname) !== 0) return null;
    return u.pathname.slice(s.pathname.length);
  }

  function route(method, url, scope) {
    if (method !== 'GET') return null;
    var rel = inScope(url, scope);
    if (rel === null) return null;
    if (rel === '' || rel === PAGE) return 'page';
    if (SHELL.indexOf(rel) !== -1) return 'shell';
    if (rel.indexOf('assets/vendor/pdfjs/') === 0) return 'runtime';
    return null;
  }

  // The cache key: the path alone, never a query or a fragment (so a share
  // link's #s1=..., which browsers don't send anyway, is never stored).
  function keyFor(url, scope) {
    var rel = inScope(url, scope);
    if (rel === null) return null;
    return rel === '' ? PAGE : rel;
  }

  function stale(names) {
    return names.filter(function (n) {
      return n.indexOf(PREFIX) === 0 && n !== SHELL_CACHE && n !== PDF_CACHE;
    });
  }

  // The version a page was made for (its <meta name="text-diff-version">).
  function pageVersion(html) {
    var m = /<meta name="text-diff-version" content="([^"]*)">/.exec(html);
    return m ? m[1] : '';
  }

  return {
    VERSION: VERSION,
    SHELL: SHELL,
    PDFJS_VERSION: PDFJS_VERSION,
    PDFJS_BYTES: PDFJS_BYTES,
    PREFIX: PREFIX,
    SHELL_CACHE: SHELL_CACHE,
    PDF_CACHE: PDF_CACHE,
    PDFJS: PDFJS,
    PAGE: PAGE,
    route: route,
    keyFor: keyFor,
    stale: stale,
    pageVersion: pageVersion
  };
}));
