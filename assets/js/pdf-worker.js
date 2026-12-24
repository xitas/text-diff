/* The Web Worker that reads PDFs off the page: it loads the vendored
 * pdf.js and PdfText, and answers the messages described in pdf-text.js
 * (PdfText.serve). pdf.js runs its own worker code in this same thread. */
/* global importScripts, PdfText, PdfjsFactory */
'use strict';
importScripts('../vendor/pdfjs/pdfjs.js', 'pdf-text.js');
PdfText.serve(self, PdfjsFactory);
