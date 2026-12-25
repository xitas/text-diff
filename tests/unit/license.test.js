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

// Every path the README points at: Markdown links and images, and the
// href, src and srcset of its HTML. Outside addresses and #anchors aside.
function readmePaths(readme) {
  const found = [
    ...[...readme.matchAll(/!?\[[^\]]*\]\(([^)\s]+)\)/g)].map((m) => m[1]),
    ...[...readme.matchAll(/\b(?:href|src|srcset)="([^"]+)"/g)].map((m) => m[1]),
  ];
  return found.filter((p) => !/^(https?:|mailto:|#)/.test(p));
}

test('README links and image paths exist', () => {
  const paths = readmePaths(read('README.md'));
  assert.ok(paths.length > 10);
  for (const p of paths) {
    assert.ok(!p.startsWith('/') && !p.includes('\\'), `${p} is relative, with forward slashes`);
    assert.ok(fs.existsSync(path.join(ROOT, p.replace(/#.*$/, ''))), `${p} exists`);
  }
  // Case-correct, as on GitHub Pages: each part matches a real name.
  for (const p of paths) {
    let dir = ROOT;
    for (const part of p.replace(/#.*$/, '').replace(/\/$/, '').split('/')) {
      assert.ok(fs.readdirSync(dir).includes(part), `${p}: ${part} with this case`);
      dir = path.join(dir, part);
    }
  }
});

test('README pictures live in media/, have alt text and stay small', () => {
  const readme = read('README.md');
  const images = readmePaths(readme).filter((p) => /\.(png|gif|svg|jpe?g)$/.test(p));
  assert.ok(images.includes('media/hero-light.png') && images.includes('media/hero-dark.png'));
  assert.ok(images.includes('media/demo.gif'));
  for (const src of images) {
    if (src.startsWith('assets/icons/')) continue; // the app icon in the header
    assert.match(src, /^media\/[a-z0-9-]+\.(png|gif)$/);
  }
  // Every <img> has alt text; every picture of the app says what it shows
  // (the icon is decorative, and badges are named by their short labels).
  for (const [tag] of readme.matchAll(/<img\b[^>]*>/g)) {
    const alt = /\balt="([^"]*)"/.exec(tag);
    assert.ok(alt, `alt on ${tag}`);
    if (/src="media\//.test(tag)) assert.ok(alt[1].length > 20, `alt text on ${tag}`);
  }
  for (const [, alt, src] of readme.matchAll(/!\[([^\]]*)\]\(([^)]+)\)/g)) assert.ok(alt.length > 20, `alt text for ${src}`);
  // Each file in media/: PNGs under 300 KB, the demo GIF under 2 MB and at most 720 px wide.
  const files = fs.readdirSync(path.join(ROOT, 'media'));
  assert.ok(!fs.existsSync(path.join(ROOT, 'docs', 'images')), 'README images moved to media/');
  for (const f of files) {
    const bytes = fs.readFileSync(path.join(ROOT, 'media', f));
    if (f.endsWith('.gif')) {
      assert.ok(bytes.length < 2 * 1024 * 1024, `${f} is ${(bytes.length / 1024 / 1024).toFixed(2)} MB`);
      assert.ok(bytes.readUInt16LE(6) <= 720, `${f} is ${bytes.readUInt16LE(6)} px wide`);
    } else {
      assert.match(f, /\.png$/);
      assert.ok(bytes.length < 300 * 1024, `${f} is ${Math.round(bytes.length / 1024)} KB`);
    }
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
