'use strict';
// The vendored pdf.js (assets/vendor/pdfjs/pdfjs.js), loaded once in Node
// the way the page loads it: as a classic script. Its Node-only warnings
// about rendering (which is never used) are kept quiet. cmap(name) loads a
// vendored character map like the page does.
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const DIR = path.join(__dirname, '..', '..', 'assets', 'vendor', 'pdfjs');
let lib = null;

function pdfjs() {
  if (lib) return lib;
  const keep = [console.log, console.warn];
  console.log = () => {};
  console.warn = () => {};
  try {
    vm.runInThisContext(fs.readFileSync(path.join(DIR, 'pdfjs.js'), 'utf8'), { filename: 'pdfjs.js' });
    lib = globalThis.PdfjsFactory();
  } finally {
    [console.log, console.warn] = keep;
  }
  return lib;
}

const loaded = [];
function cmap(name) {
  globalThis.self = globalThis.self || globalThis;
  if (!globalThis.PdfjsFactory.cmaps.includes(name)) return Promise.reject(new Error('no such map'));
  vm.runInThisContext(fs.readFileSync(path.join(DIR, 'cmaps', `${name}.js`), 'utf8'));
  loaded.push(name);
  return Promise.resolve(new Uint8Array(Buffer.from(globalThis.PdfjsCMaps[name], 'base64')));
}

module.exports = { pdfjs, cmap, loaded };
