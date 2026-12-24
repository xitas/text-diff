'use strict';
// The vendored pdf.js: exactly what tools/vendor-pdfjs.js makes from the
// pinned pdfjs-dist, a classic script with no module syntax left, its
// license kept, and one small script per character map.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { build } = require('../../tools/vendor-pdfjs.js');

const ROOT = path.join(__dirname, '..', '..');
const DIR = path.join(ROOT, 'assets', 'vendor', 'pdfjs');

test('the vendored files are what tools/vendor-pdfjs.js makes from the pinned version', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
  const { version, files } = build();
  assert.equal(pkg.devDependencies['pdfjs-dist'], version, 'pdfjs-dist is pinned to an exact version');
  const committed = [...fs.readdirSync(DIR).filter((f) => f !== 'cmaps'), ...fs.readdirSync(path.join(DIR, 'cmaps')).map((f) => `cmaps/${f}`)].sort();
  assert.deepEqual(committed, Object.keys(files).sort());
  for (const [name, text] of Object.entries(files)) {
    assert.ok(fs.readFileSync(path.join(DIR, name), 'utf8') === text, `${name} is out of date: run node tools/vendor-pdfjs.js`);
  }
});

test('pdfjs.js is one classic script exposing PdfjsFactory, with its license', () => {
  const src = fs.readFileSync(path.join(DIR, 'pdfjs.js'), 'utf8');
  new vm.Script(src); // throws on module syntax
  assert.ok(!/\bimport\.meta\b|globalThis\.pdfjsWorker/.test(src));
  assert.match(src, /^\/\* pdf\.js \d+\.\d+\.\d+ \(legacy build\)/);
  assert.match(src, /\nvar PdfjsFactory = function PdfjsFactory\(\) \{\n/);
  assert.match(fs.readFileSync(path.join(DIR, 'LICENSE'), 'utf8'), /Apache License\s+Version 2\.0/);
});

test('each character map is its own small script, listed in PdfjsFactory.cmaps', () => {
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(DIR, 'pdfjs.js'), 'utf8').replace(/^var PdfjsFactory = function PdfjsFactory\(\) \{[\s\S]*?\n\};\n/m, 'var PdfjsFactory = {};\n'), sandbox);
  const names = sandbox.PdfjsFactory.cmaps;
  assert.ok(names.length > 150);
  const files = fs.readdirSync(path.join(DIR, 'cmaps'));
  assert.deepEqual(files.map((f) => f.replace(/\.js$/, '')).sort(), [...names].sort());
  for (const f of files) assert.ok(fs.statSync(path.join(DIR, 'cmaps', f)).size < 100 * 1024, `${f} is small`);
  // A map adds itself to the one global PdfjsCMaps and nothing else.
  const box = { self: null };
  box.self = box;
  vm.createContext(box);
  vm.runInContext(fs.readFileSync(path.join(DIR, 'cmaps', 'UniJIS-UCS2-H.js'), 'utf8'), box);
  assert.deepEqual(Object.keys(box).sort(), ['PdfjsCMaps', 'self']);
  assert.ok(Buffer.from(box.PdfjsCMaps['UniJIS-UCS2-H'], 'base64').length > 1000);
});
