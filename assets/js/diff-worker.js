/* The Web Worker that runs comparisons off the page, so typing and
 * scrolling never freeze. It loads the pure engine and answers the
 * messages described in jobs.js. */
/* global importScripts, Jobs */
'use strict';
importScripts('diff-text.js', 'diff-core.js', 'diff-inline.js', 'diff-moves.js', 'diff.js', 'jobs.js');

var onMessage = Jobs.serve(self.Diff, function (m) { self.postMessage(m); }, function (fn) { setTimeout(fn, 0); }, 50);
self.onmessage = function (e) { onMessage(e.data); };
self.postMessage({ type: 'ready' });
