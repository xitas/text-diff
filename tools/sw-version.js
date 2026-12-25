'use strict';
// Writes the service worker's list of shell files and its version (a hash
// of those files) into assets/js/sw-core.js, and the same version into
// index.html's <meta name="text-diff-version">, so the worker can tell a
// page made for its own files. Run it after changing any shell file; a unit
// test fails until you do.
//
//   node tools/sw-version.js

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..');
const CORE = 'assets/js/sw-core.js';

// The app's own files: the page, its styles and scripts, the icons and the
// manifest. pdf.js (assets/vendor) is saved on first use instead.
function shellFiles() {
  const js = fs.readdirSync(path.join(ROOT, 'assets', 'js')).filter((f) => f.endsWith('.js')).sort().map((f) => `assets/js/${f}`);
  const icons = fs.readdirSync(path.join(ROOT, 'assets', 'icons')).filter((f) => f !== 'icon.svg').sort().map((f) => `assets/icons/${f}`);
  return ['index.html', 'manifest.webmanifest', 'assets/css/style.css', ...js, ...icons];
}

// The text that counts for the version: the version itself left out.
function normalize(name, text) {
  if (name === 'index.html') return text.replace(/(<meta name="text-diff-version" content=")[^"]*(">)/, '$1$2');
  if (name === CORE) return text.replace(/\/\/ Written by tools\/sw-version\.js[\s\S]*?\/\/ End of what tools\/sw-version\.js writes\./, '');
  return text;
}

// read(name) gives a file's bytes (tests pass their own, to change one).
function compute(read = (f) => fs.readFileSync(path.join(ROOT, f))) {
  const files = shellFiles();
  const hash = crypto.createHash('sha256');
  for (const f of files) {
    const bytes = read(f);
    hash.update(f).update('\0');
    hash.update(/\.(js|css|html|webmanifest|svg)$/.test(f) ? normalize(f, bytes.toString('utf8')) : bytes).update('\0');
  }
  const pdfjs = fs.readFileSync(path.join(ROOT, 'assets', 'vendor', 'pdfjs', 'pdfjs.js'));
  const pdfjsVersion = /^\/\* pdf\.js (\d+\.\d+\.\d+)/.exec(pdfjs.toString('utf8'))[1];
  return { version: hash.digest('hex').slice(0, 12), shell: files, pdfjsVersion, pdfjsBytes: pdfjs.length };
}

function block(v) {
  return [
    '// Written by tools/sw-version.js: do not edit by hand.',
    `  var VERSION = '${v.version}';`,
    `  var SHELL = ${JSON.stringify(v.shell, null, 2).replace(/\n/g, '\n  ').replace(/"/g, "'")};`,
    `  var PDFJS_VERSION = '${v.pdfjsVersion}';`,
    `  var PDFJS_BYTES = ${v.pdfjsBytes};`,
    '  // End of what tools/sw-version.js writes.',
  ].join('\n');
}

function write() {
  const v = compute();
  const corePath = path.join(ROOT, CORE);
  const core = fs.readFileSync(corePath, 'utf8')
    .replace(/\/\/ Written by tools\/sw-version\.js[\s\S]*?\/\/ End of what tools\/sw-version\.js writes\./, block(v));
  fs.writeFileSync(corePath, core);
  const htmlPath = path.join(ROOT, 'index.html');
  fs.writeFileSync(htmlPath, fs.readFileSync(htmlPath, 'utf8').replace(/(<meta name="text-diff-version" content=")[^"]*(">)/, `$1${v.version}$2`));
  return v;
}

if (require.main === module) {
  const v = write();
  console.log(`shell version ${v.version}: ${v.shell.length} files; pdf.js ${v.pdfjsVersion}, ${v.pdfjsBytes} bytes`);
}

module.exports = { compute, shellFiles, block };
