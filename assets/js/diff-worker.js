/* The Web Worker that runs comparisons off the page, so typing and
 * scrolling never freeze. It loads the pure engine and answers the
 * messages described in jobs.js, and reads Word and OpenDocument files. */
/* global importScripts, Jobs, Docs */
'use strict';
importScripts('diff-text.js', 'diff-core.js', 'diff-inline.js', 'diff-moves.js', 'diff.js', 'jobs.js', 'xml.js', 'zip.js', 'docs.js');

// No network or storage from here on (this file's own policy may allow it).
Jobs.lockNetwork(self);

var onMessage = Jobs.serve(self.Diff, function (m) { self.postMessage(m); }, function (fn) { setTimeout(fn, 0); }, 50, Docs);
self.onmessage = function (e) { onMessage(e.data); };
self.postMessage({ type: 'ready' });
