'use strict';
// The web app manifest and the page's theme colors: relative to the app's
// own folder, matching the page's colors, with icons that exist.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const manifest = JSON.parse(read('manifest.webmanifest'));
const css = read('assets/css/style.css');
const html = read('index.html');
const bg = (theme) => {
  const i = css.indexOf(`:root[data-theme="${theme}"]`);
  return /--bg:\s*([^;]+);/.exec(css.slice(i, css.indexOf('}', i)))[1].trim();
};

test('name, scope and start: relative, so other apps on xitas.github.io are never touched', () => {
  assert.equal(manifest.name, 'Text Diff');
  assert.equal(manifest.short_name, 'Text Diff');
  assert.ok(manifest.description.length > 20);
  for (const k of ['id', 'start_url', 'scope']) assert.equal(manifest[k], './', k);
  assert.equal(manifest.display, 'standalone');
  // Resolved against the manifest's address, ./ is /text-diff/.
  assert.equal(new URL(manifest.scope, 'https://xitas.github.io/text-diff/manifest.webmanifest').href, 'https://xitas.github.io/text-diff/');
});

test('colors match the page: the manifest\u2019s dark, the theme-color metas both', () => {
  assert.equal(manifest.background_color, bg('dark'));
  assert.equal(manifest.theme_color, bg('dark'));
  const metas = [...html.matchAll(/<meta name="theme-color" media="\(prefers-color-scheme: (light|dark)\)" content="([^"]+)" data-bg="([^"]+)">/g)];
  assert.deepEqual(metas.map((m) => [m[1], m[2], m[3]]), [['light', bg('light'), bg('light')], ['dark', bg('dark'), bg('dark')]]);
});

test('icons exist with the sizes they claim, including a maskable one', () => {
  for (const icon of manifest.icons) {
    const bytes = fs.readFileSync(path.join(ROOT, icon.src));
    assert.equal(`${bytes.readUInt32BE(16)}x${bytes.readUInt32BE(20)}`, icon.sizes, icon.src);
    assert.equal(icon.type, 'image/png');
  }
  assert.deepEqual(manifest.icons.map((i) => i.purpose), ['any', 'any', 'maskable']);
});

test('file handlers: texts, code, Word, OpenDocument and PDF open in the app', () => {
  const [handler] = manifest.file_handlers;
  assert.equal(handler.action, './');
  const exts = Object.values(handler.accept).flat();
  for (const e of ['.txt', '.md', '.csv', '.json', '.log', '.js', '.py', '.docx', '.odt', '.pdf']) assert.ok(exts.includes(e), e);
  for (const e of exts) assert.match(e, /^\.[a-z0-9]+$/);
});
