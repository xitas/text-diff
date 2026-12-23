'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { createServer, resolvePath } = require('../../tools/serve.js');

// A tiny site in a temp folder, so the test doesn't depend on the real page.
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'text-diff-serve-'));
fs.mkdirSync(path.join(root, 'assets', 'css'), { recursive: true });
fs.mkdirSync(path.join(root, 'node_modules'));
fs.writeFileSync(path.join(root, 'index.html'), '<!DOCTYPE html><title>t</title>');
fs.writeFileSync(path.join(root, 'assets', 'css', 'style.css'), 'body{}');
fs.writeFileSync(path.join(root, '.env'), 'SECRET=1');
fs.writeFileSync(path.join(root, 'node_modules', 'x.js'), '1');

let server;
let base;
test.before(async () => {
  server = createServer(root);
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
test.after(() => {
  server.close();
  fs.rmSync(root, { recursive: true, force: true });
});

// Raw requests: fetch would normalize paths like /%2e%2e/ before sending.
const get = (p, method = 'GET') => new Promise((resolve, reject) => {
  const req = http.request(base + '/', { method, path: p }, (res) => {
    res.resume();
    res.on('end', () => resolve({ status: res.statusCode, headers: { get: (h) => res.headers[h] } }));
  });
  req.on('error', reject);
  req.end();
});

test('serves the site under /text-diff/ with the right types', async () => {
  let r = await get('/text-diff/');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/html/);
  r = await get('/text-diff/assets/css/style.css?v=1');
  assert.equal(r.status, 200);
  assert.match(r.headers.get('content-type'), /^text\/css/);
});

test('redirects the root and directories to a trailing slash', async () => {
  for (const [from, to] of [['/', '/text-diff/'], ['/text-diff', '/text-diff/'], ['/text-diff/assets', '/text-diff/assets/']]) {
    const r = await get(from);
    assert.equal(r.status, 301, from);
    assert.equal(r.headers.get('location'), to, from);
  }
});

test('rejects wrong-case paths like GitHub Pages', async () => {
  for (const p of ['/Text-Diff/', '/text-diff/Index.html', '/text-diff/assets/CSS/style.css', '/text-diff/assets/css/Style.css']) {
    assert.equal((await get(p)).status, 404, p);
  }
});

test('never serves dotfiles, ignored folders or anything outside the root', async () => {
  for (const p of ['/text-diff/.env', '/text-diff/node_modules/x.js', '/text-diff/%2e%2e/', '/text-diff/assets/%2e%2e/%2e%2e/etc/passwd', '/text-diff/..%5c..%5cwindows', '/text-diff/%00', '/text-diff/%E0%A4%A', '/other/']) {
    assert.equal((await get(p)).status, 404, p);
  }
  assert.equal(resolvePath(root, '/text-diff/../../x'), null);
});

test('only GET and HEAD are allowed', async () => {
  assert.equal((await get('/text-diff/', 'POST')).status, 405);
  assert.equal((await get('/text-diff/', 'HEAD')).status, 200);
});
