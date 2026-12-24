'use strict';
// Vendors pdf.js from the pinned pdfjs-dist dev dependency into
// assets/vendor/pdfjs, as plain (non-module) scripts the page can load from
// file:// under its Content-Security-Policy:
//
// - pdfjs.js: the legacy build (pdf.min.mjs and pdf.worker.min.mjs) in one
//   classic script exposing one global, PdfjsFactory: a function returning
//   the library. Three mechanical edits, nothing else:
//     1. the final `export {...}` of the library becomes a `return {...}`
//        (and the worker's is dropped);
//     2. `import.meta.url` (only used by Node code and the optional
//        image decoders) becomes "";
//     3. `globalThis.pdfjsWorker` becomes a variable inside the function,
//        so pdf.js runs its worker code in the same thread (inside our own
//        worker) and adds no global.
//   PdfjsFactory.version and PdfjsFactory.cmaps (the map names) are added.
// - cmaps/<name>.js: each character map (for Chinese, Japanese and Korean
//   PDFs) as its own small script, loaded only when a PDF needs it. It adds
//   the map, base64-encoded, to the one global PdfjsCMaps.
// - LICENSE: pdf.js's Apache-2.0 license.
//
// To update pdf.js: npm install --save-dev --save-exact pdfjs-dist@<version>,
// then run node tools/vendor-pdfjs.js and the tests.

const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const PKG = path.join(ROOT, 'node_modules', 'pdfjs-dist');
const OUT = path.join(ROOT, 'assets', 'vendor', 'pdfjs');

function convert(lib, worker) {
  const exp = /export\{([^}]*)\};?\s*(\/\/# sourceMappingURL=\S*)?\s*$/;
  const m = exp.exec(lib);
  if (!m) throw new Error('pdf.min.mjs: no export list at the end');
  const pairs = m[1].split(',').map((s) => s.trim().split(/\s+as\s+/)).map(([local, name]) => `${JSON.stringify(name || local)}:${local}`);
  lib = lib.replace(exp, `return{${pairs.join(',')}};`);
  if (!exp.test(worker)) throw new Error('pdf.worker.min.mjs: no export list at the end');
  worker = worker.replace(exp, '');
  const swap = (s, a, b) => s.split(a).join(b);
  lib = swap(swap(lib, 'import.meta.url', '""'), 'globalThis.pdfjsWorker', 'pdfjsWorker');
  worker = swap(swap(worker, 'import.meta.url', '""'), 'globalThis.pdfjsWorker', 'pdfjsWorker');
  for (const [name, src] of [['library', lib], ['worker', worker]]) {
    if (/\bimport\.meta\b|^\s*(import|export)\s[^(]/m.test(src)) throw new Error(`${name}: module syntax left after converting`);
  }
  return { lib, worker };
}

function build() {
  const version = JSON.parse(fs.readFileSync(path.join(PKG, 'package.json'), 'utf8')).version;
  const dir = path.join(PKG, 'legacy', 'build');
  const { lib, worker } = convert(fs.readFileSync(path.join(dir, 'pdf.min.mjs'), 'utf8'), fs.readFileSync(path.join(dir, 'pdf.worker.min.mjs'), 'utf8'));
  const cmaps = fs.readdirSync(path.join(PKG, 'cmaps')).filter((f) => f.endsWith('.bcmap')).sort();
  const names = cmaps.map((f) => f.slice(0, -6));
  const files = {};
  files['pdfjs.js'] = [
    `/* pdf.js ${version} (legacy build), https://github.com/mozilla/pdf.js`,
    ' * Licensed under the Apache License 2.0: see LICENSE in this folder.',
    ' * Converted to one classic script by tools/vendor-pdfjs.js (three',
    ' * mechanical edits, listed there). Do not edit by hand. */',
    'var PdfjsFactory = function PdfjsFactory() {',
    '"use strict";',
    'var pdfjsWorker;',
    worker,
    'return (function () {',
    lib,
    '})();',
    '};',
    `PdfjsFactory.version = ${JSON.stringify(version)};`,
    `PdfjsFactory.cmaps = ${JSON.stringify(names)};`,
    '',
  ].join('\n');
  for (const f of cmaps) {
    const name = f.slice(0, -6);
    const data = fs.readFileSync(path.join(PKG, 'cmaps', f)).toString('base64');
    files[`cmaps/${name}.js`] = `/* pdf.js ${version} character map ${name} (Apache-2.0: see ../LICENSE). Made by tools/vendor-pdfjs.js. */\n` +
      `(self.PdfjsCMaps = self.PdfjsCMaps || {})[${JSON.stringify(name)}] = ${JSON.stringify(data)};\n`;
  }
  files.LICENSE = fs.readFileSync(path.join(PKG, 'LICENSE'), 'utf8');
  return { version, files };
}

if (require.main === module) {
  const { version, files } = build();
  fs.rmSync(OUT, { recursive: true, force: true });
  fs.mkdirSync(path.join(OUT, 'cmaps'), { recursive: true });
  let total = 0;
  for (const [name, text] of Object.entries(files)) {
    fs.writeFileSync(path.join(OUT, name), text);
    total += Buffer.byteLength(text);
  }
  console.log(`pdf.js ${version}: ${Object.keys(files).length} files, ${(total / 1048576).toFixed(2)} MB in ${path.relative(ROOT, OUT)}`);
}

module.exports = { build, convert };
