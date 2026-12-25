'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// SHA-256 of PolyForm-Noncommercial-1.0.0.md at tag 1.0.0 of
// github.com/polyformproject/polyform-licenses.
const POLYFORM_SHA256 = 'c0ea4a896d2c8c394b29f9427589996db826cd501c512279ff0ed3ef48fabbe5';

test('LICENSE is the unmodified PolyForm Noncommercial 1.0.0 with a notice', () => {
  const text = read('LICENSE');
  const m = /^Required Notice: Copyright \(c\) 2026 (\S.*)\n\n/.exec(text);
  assert.ok(m, 'LICENSE starts with the Required Notice line');
  const body = text.slice(m[0].length);
  assert.ok(body.startsWith('# PolyForm Noncommercial License 1.0.0\n'));
  const hash = crypto.createHash('sha256').update(body).digest('hex');
  assert.equal(hash, POLYFORM_SHA256, 'license body matches the official text byte for byte');
});

test('package.json is private, licensed and has test-only dev dependencies', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.private, true);
  assert.equal(pkg.license, 'PolyForm-Noncommercial-1.0.0');
  assert.equal(pkg.dependencies, undefined, 'no runtime dependencies');
  // Playwright for the browser tests, axe-core for the accessibility test,
  // jsdiff as an independent check of the engine, and pdfjs-dist as the
  // source of the vendored pdf.js (checked by the vendor test and npm audit;
  // the page never loads it from here).
  assert.deepEqual(Object.keys(pkg.devDependencies).sort(), ['@playwright/test', 'axe-core', 'diff', 'pdfjs-dist']);
  for (const v of Object.values(pkg.devDependencies)) assert.match(v, /^\d+\.\d+\.\d+$/, 'pinned exactly');
  for (const s of ['test', 'test:slow', 'test:browser', 'test:browser:chromium', 'test:browser:firefox', 'test:browser:webkit', 'test:a11y']) assert.ok(pkg.scripts[s], s);
});

test('README explains the license and contributing in plain words', () => {
  const readme = read('README.md');
  assert.match(readme, /^## License$/m);
  assert.match(readme, /non-commercial use/);
  assert.match(readme, /Commercial use needs permission/);
  assert.match(readme, /GitHub issue/);
  assert.match(readme, /^## Contributing$/m);
  assert.ok(readme.includes("Bug reports and ideas are welcome as issues. Pull requests aren't accepted at the moment."));
});

test('README images exist, have alt text and stay small', () => {
  const readme = read('README.md');
  const images = [...readme.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)];
  assert.ok(images.length > 0);
  for (const [, alt, src] of images) {
    assert.ok(alt.trim().length > 10, `alt text for ${src}`);
    assert.match(src, /^docs\/images\/[a-z0-9-]+\.png$/);
    const size = fs.statSync(path.join(ROOT, src)).size;
    assert.ok(size < 300 * 1024, `${src} is ${Math.round(size / 1024)} KB`);
  }
});

// The banned phrase is open + source; this file spells it only as a regex.
// Text files the project ships or keeps in git (ignored paths skipped).
function projectFiles() {
  const skip = new Set(['.git', 'node_modules', 'scratch', 'screenshots', 'test-results', '.claude', 'CLAUDE.md', 'package-lock.json']);
  const out = [];
  (function walk(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (skip.has(e.name)) continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.(js|html|css|md|json|ya?ml|txt)$|^(LICENSE|\.gitignore|\.gitattributes)$/.test(e.name)) out.push(p);
    }
  })(ROOT);
  return out;
}

test('no file uses the banned "open" + "source" wording', () => {
  const files = projectFiles();
  assert.ok(files.length > 3);
  const bad = files.filter((f) => /open[\s_-]*source/i.test(fs.readFileSync(f, 'utf8')));
  assert.deepEqual(bad.map((f) => path.relative(ROOT, f)), []);
});

test('the version is 1.0.0 or later, the same in package.json, the page and the changelog', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.match(pkg.version, /^\d+\.\d+\.\d+$/);
  assert.ok(Number(pkg.version.split('.')[0]) >= 1);
  assert.match(read('index.html'), new RegExp(`<p class="note app-version" id="app-version">Text Diff ${pkg.version.replace(/\./g, '\\.')}</p>`));
  assert.match(read('CHANGELOG.md'), new RegExp(`^## ${pkg.version.replace(/\./g, '\\.')} \u2014 \\d{4}-\\d{2}-\\d{2}$`, 'm'));
});
