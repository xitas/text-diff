/* The Web Worker that reads PDFs off the page: it loads the vendored
 * pdf.js and PdfText, and answers the messages described in pdf-text.js
 * (PdfText.serve). pdf.js runs its own worker code in this same thread. */
/* global importScripts, PdfText, PdfjsFactory, Jobs */
'use strict';
importScripts('../vendor/pdfjs/pdfjs.js', 'pdf-text.js', 'jobs.js');
// No network or storage from here on (this file's own policy may allow it).
Jobs.lockNetwork(self);
PdfText.serve(self, PdfjsFactory);
