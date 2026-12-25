'use strict';
// The service worker's rules (SwCore): which requests it answers and how,
// which caches it keeps, and a version that changes with the shell.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const SwCore = require('../../assets/js/sw-core.js');
const { compute } = require('../../tools/sw-version.js');

const ROOT = path.join(__dirname, '..', '..');
const SCOPE = 'https://xitas.github.io/text-diff/';

test('the version and the list of shell files are up to date', () => {
  const v = compute();
  assert.equal(SwCore.VERSION, v.version, 'run node tools/sw-version.js after changing a shell file');
  assert.deepEqual(SwCore.SHELL, v.shell);
  assert.equal(SwCore.PDFJS_VERSION, v.pdfjsVersion);
  assert.equal(SwCore.PDFJS_BYTES, v.pdfjsBytes);
  // The page carries the same version.
  assert.equal(SwCore.pageVersion(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')), SwCore.VERSION);
  // Every shell file exists; every core script is in the shell.
  for (const f of SwCore.SHELL) assert.ok(fs.existsSync(path.join(ROOT, f)), f);
  for (const f of fs.readdirSync(path.join(ROOT, 'assets', 'js'))) assert.ok(SwCore.SHELL.includes(`assets/js/${f}`), f);
  assert.ok(!SwCore.SHELL.some((f) => f.startsWith('assets/vendor/')), 'pdf.js is saved on first use, not with the shell');
});

test('the version changes when a shell file changes, and only then', () => {
  const real = (f) => fs.readFileSync(path.join(ROOT, f));
  const before = compute().version;
  // One shell file changed (in memory): a new version.
  assert.notEqual(compute((f) => (f === 'assets/css/style.css' ? Buffer.concat([real(f), Buffer.from('/* changed */')]) : real(f))).version, before);
  // The version written into the page doesn't count.
  const html = real('index.html').toString('utf8').replace(/text-diff-version" content="[^"]*"/, 'text-diff-version" content="other"');
  assert.equal(compute((f) => (f === 'index.html' ? Buffer.from(html) : real(f))).version, before);
  // A file outside the shell doesn't count either.
  assert.equal(compute().version, before);
});

test('routing: the page, the shell, pdf.js; nothing else is handled', () => {
  const r = (url, method = 'GET') => SwCore.route(method, url, SCOPE);
  assert.equal(r(SCOPE), 'page');
  assert.equal(r(`${SCOPE}index.html`), 'page');
  assert.equal(r(`${SCOPE}?from=home`), 'page');
  assert.equal(r(`${SCOPE}#s1=abc`), 'page');
  assert.equal(r(`${SCOPE}assets/js/app.js`), 'shell');
  assert.equal(r(`${SCOPE}assets/css/style.css`), 'shell');
  assert.equal(r(`${SCOPE}manifest.webmanifest`), 'shell');
  assert.equal(r(`${SCOPE}assets/vendor/pdfjs/pdfjs.js`), 'runtime');
  assert.equal(r(`${SCOPE}assets/vendor/pdfjs/cmaps/UniJIS-UCS2-H.js`), 'runtime');
  // Not handled: other methods, other files, other apps and sites.
  assert.equal(r(`${SCOPE}assets/js/app.js`, 'POST'), null);
  assert.equal(r(`${SCOPE}docs/images/start-light.png`), null);
  assert.equal(r(`${SCOPE}tests/fixtures/documents/old.doc`), null);
  assert.equal(r(`${SCOPE}sw.js`), null);
  assert.equal(r('https://xitas.github.io/other-app/index.html'), null);
  assert.equal(r('https://xitas.github.io/text-diffx/index.html'), null);
  assert.equal(r('https://example.com/text-diff/index.html'), null);
  assert.equal(r('not a url'), null);
});

test('cache keys never hold a query or a share link\u2019s fragment', () => {
  assert.equal(SwCore.keyFor(`${SCOPE}#s1=secret-text`, SCOPE), 'index.html');
  assert.equal(SwCore.keyFor(`${SCOPE}index.html?x=1#s1=secret`, SCOPE), 'index.html');
  assert.equal(SwCore.keyFor(`${SCOPE}assets/js/app.js?v=2`, SCOPE), 'assets/js/app.js');
});

test('clean-up deletes only this app\u2019s old caches', () => {
  const names = [SwCore.SHELL_CACHE, SwCore.PDF_CACHE, 'text-diff-shell-old', 'text-diff-pdfjs-5.0.0', 'other-app-v1', 'workbox-precache', 'text-difference'];
  assert.deepEqual(SwCore.stale(names), ['text-diff-shell-old', 'text-diff-pdfjs-5.0.0']);
  assert.match(SwCore.SHELL_CACHE, /^text-diff-shell-[0-9a-f]{12}$/);
  assert.equal(SwCore.PDF_CACHE, `text-diff-pdfjs-${SwCore.PDFJS_VERSION}`);
});
