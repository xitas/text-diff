/* The service worker: makes the app work offline, over https (or
 * localhost) only; a page opened as a file never registers it. What it
 * caches and how it answers is in assets/js/sw-core.js (SwCore).
 *
 * - On install it saves the app's own files (the shell); it then waits:
 *   the page shows "A new version is ready · Reload" and only the person
 *   reloads (the page sends 'skip-waiting').
 * - On activate it deletes this app's old caches ("text-diff-..." only).
 * - index.html: from the network when it belongs to this worker's files,
 *   else (offline, or a newer page) the saved copy. Shell files: saved
 *   copy first. pdf.js and its maps: saved on first use. Nothing else is
 *   handled or saved: other methods, folders and sites go to the network
 *   as usual.
 * Messages: 'skip-waiting'; 'cache-pdf' (save pdf.js now; replies with
 * its size); 'pdf-status' (is it saved?); 'version'. */
/* global importScripts, SwCore */
'use strict';
importScripts('assets/js/sw-core.js');

var REVISION = 'r1'; // changes only to tell versions apart in tests

self.addEventListener('install', function (e) {
  e.waitUntil(caches.open(SwCore.SHELL_CACHE).then(function (cache) {
    return cache.addAll(SwCore.SHELL.map(function (p) { return new Request(p, { cache: 'reload' }); }));
  }));
});

self.addEventListener('activate', function (e) {
  e.waitUntil(caches.keys().then(function (names) {
    return Promise.all(SwCore.stale(names).map(function (n) { return caches.delete(n); }));
  }).then(function () { return self.clients.claim(); }));
});

function fromCache(cacheName, key) {
  return caches.open(cacheName).then(function (c) { return c.match(key); });
}

self.addEventListener('fetch', function (e) {
  var req = e.request;
  var scope = self.registration.scope;
  var kind = SwCore.route(req.method, req.url, scope);
  if (!kind) return;
  var key = SwCore.keyFor(req.url, scope);
  if (kind === 'page') {
    // The network's page only when it was made for this worker's files:
    // a newer page with older scripts would not work together.
    e.respondWith(fetch(req).then(function (res) {
      if (!res.ok) return res;
      return res.clone().text().then(function (html) {
        if (SwCore.pageVersion(html) === SwCore.VERSION) return res;
        return fromCache(SwCore.SHELL_CACHE, key).then(function (hit) { return hit || res; });
      });
    }, function () {
      return fromCache(SwCore.SHELL_CACHE, key).then(function (hit) { return hit || Response.error(); });
    }));
    return;
  }
  if (kind === 'shell') {
    e.respondWith(fromCache(SwCore.SHELL_CACHE, key).then(function (hit) { return hit || fetch(req); }));
    return;
  }
  // pdf.js and its maps: saved the first time they are used.
  e.respondWith(caches.open(SwCore.PDF_CACHE).then(function (cache) {
    return cache.match(key).then(function (hit) {
      if (hit) return hit;
      return fetch(req).then(function (res) {
        if (res.ok) cache.put(key, res.clone());
        return res;
      });
    });
  }));
});

self.addEventListener('message', function (e) {
  var m = e.data || {};
  var reply = function (data) { if (e.ports && e.ports[0]) e.ports[0].postMessage(data); };
  if (m.type === 'skip-waiting') { self.skipWaiting(); return; }
  if (m.type === 'version') { reply({ version: SwCore.VERSION, revision: REVISION }); return; }
  if (m.type === 'pdf-status') {
    e.waitUntil(fromCache(SwCore.PDF_CACHE, SwCore.PDFJS).then(function (hit) { reply({ saved: !!hit }); }));
    return;
  }
  if (m.type === 'cache-pdf') {
    e.waitUntil(caches.open(SwCore.PDF_CACHE).then(function (cache) {
      return fetch(SwCore.PDFJS, { cache: 'reload' }).then(function (res) {
        if (!res.ok) throw new Error('not found');
        return res.clone().blob().then(function (b) {
          return cache.put(SwCore.PDFJS, res).then(function () { reply({ ok: true, bytes: b.size }); });
        });
      });
    }).catch(function () { reply({ ok: false }); }));
  }
});
