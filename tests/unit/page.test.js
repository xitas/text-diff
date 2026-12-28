'use strict';
// Static checks of the page and its files: the policy, script loading,
// paths, storage keys and unsafe APIs.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Theme = require('../../assets/js/theme.js');
const { inlineScripts, withHashes } = require('../../tools/csp-hash.js');

const ROOT = path.join(__dirname, '..', '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const html = read('index.html');
const JS = fs.readdirSync(path.join(ROOT, 'assets', 'js')).filter((f) => f.endsWith('.js')).map((f) => 'assets/js/' + f);
const stripComments = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/.*$/gm, '$1');

function policy() {
  const m = /<meta http-equiv="Content-Security-Policy" content="([^"]+)">/.exec(html);
  assert.ok(m, 'CSP meta tag');
  const directives = {};
  for (const part of m[1].split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) directives[name] = values;
  }
  return directives;
}

test('the policy blocks all network access and plugins', () => {
  const p = policy();
  for (const d of ['connect-src', 'form-action', 'object-src', 'base-uri', 'frame-src', 'default-src']) {
    assert.deepEqual(p[d], ["'none'"], d);
  }
  for (const [d, values] of Object.entries(p)) {
    for (const v of values) {
      assert.ok(!/^(https?:|\*|'unsafe-inline'|'unsafe-eval')/.test(v), `${d} ${v}`);
      // blob: only lets the page start its own Blob worker.
      if (v === 'blob:') assert.equal(d, 'worker-src', `blob: only in worker-src, not ${d}`);
    }
  }
  assert.deepEqual(p['worker-src'], ["'self'", 'blob:']);
  // Only what the page uses: its own images, no data: URLs, no fonts
  // (default-src 'none' covers what isn't listed).
  assert.deepEqual(p['img-src'], ["'self'"]);
  assert.equal(p['font-src'], undefined);
  assert.deepEqual(Object.keys(p).sort(), ['base-uri', 'connect-src', 'default-src', 'form-action', 'frame-src', 'img-src', 'manifest-src', 'object-src', 'script-src', 'style-src', 'worker-src']);
  assert.ok(html.indexOf('Content-Security-Policy') < html.indexOf('<script'), 'policy comes before any script');
  assert.match(html, /<meta name="referrer" content="no-referrer">/);
});

test('the policy hash matches the one inline script', () => {
  assert.equal(inlineScripts(html).length, 1);
  assert.equal(withHashes(html), html, 'run node tools/csp-hash.js');
});

test('scripts are plain, local and loaded in order', () => {
  const srcs = [...html.matchAll(/<script\b([^>]*)>/g)].map((m) => m[1]).filter((a) => a.includes('src='));
  for (const attrs of srcs) assert.ok(!/type=|async|defer/.test(attrs), attrs);
  const order = srcs.map((a) => /src="([^"]+)"/.exec(a)[1]);
  assert.deepEqual(order, ['assets/js/settings.js', 'assets/js/text-files.js', 'assets/js/theme.js', 'assets/js/diff-text.js', 'assets/js/diff-core.js',
    'assets/js/diff-inline.js', 'assets/js/diff-moves.js', 'assets/js/diff.js', 'assets/js/xml.js', 'assets/js/zip.js', 'assets/js/docs.js', 'assets/js/pdf-text.js', 'assets/js/jobs.js', 'assets/js/patch.js', 'assets/js/invisible.js',
    'assets/js/rows.js', 'assets/js/outline.js', 'assets/js/merge.js', 'assets/js/share.js', 'assets/js/report.js',
    'assets/js/view.js', 'assets/js/editor.js', 'assets/js/runner.js', 'assets/js/sw-core.js', 'assets/js/app.js']);
});

test('every script is preloaded from the head, once, in the same order', () => {
  // Without it, browsers fetch the scripts one after another; on a slow
  // connection that made the app take 5 s instead of 1.5 s to start.
  const scripts = [...html.matchAll(/<script src="([^"]+)"><\/script>/g)].map((m) => m[1]);
  const preloads = [...html.matchAll(/<link rel="preload" as="script" href="([^"]+)">/g)].map((m) => m[1]);
  assert.deepEqual(preloads, scripts);
  // pdf.js and its character maps stay lazy: loaded only for a PDF.
  assert.ok(!html.includes('assets/vendor/'), 'nothing from assets/vendor is loaded or preloaded by the page');
  assert.ok(html.indexOf('rel="preload"') < html.indexOf('</head>'));
});

test('every referenced path is relative, local and exists with the exact case', () => {
  const refs = [...html.matchAll(/\b(?:src|href)="([^"]+)"/g)].map((m) => m[1]).filter((r) => !r.startsWith('#'));
  const css = read('assets/css/style.css');
  for (const m of css.matchAll(/url\(\s*['"]?([^'")]+)/g)) refs.push(path.posix.join('assets/css', m[1]));
  assert.ok(refs.length >= 5);
  for (const ref of refs) {
    assert.ok(!/^([a-z]+:|\/)/i.test(ref), `relative: ${ref}`);
    let dir = ROOT;
    for (const seg of ref.split('/')) {
      assert.ok(fs.readdirSync(dir).includes(seg), `exists with this case: ${ref}`);
      dir = path.join(dir, seg);
    }
  }
});

test('no outside URLs in the page, styles or scripts', () => {
  for (const f of ['index.html', 'assets/css/style.css', ...JS]) {
    const src = read(f).replace(/<meta name="description"[^>]*>/, '');
    // XML namespace names in the document reader are identifiers, never
    // fetched (and the policy would block it).
    const NAMESPACES = /^http:\/\/(schemas\.openxmlformats\.org|purl\.oclc\.org)$/;
    // Share links made from a file on disk point at the project's own
    // public address (written into links, never fetched).
    const urls = (src.match(/\b(?:https?:)?\/\/[a-z0-9.-]+\.[a-z]{2,}/gi) || [])
      .filter((u) => !(f === 'assets/js/xml.js' && NAMESPACES.test(u)))
      .filter((u) => !(f === 'assets/js/share.js' && u === 'https://xitas.github.io'));
    assert.deepEqual(urls, [], f);
  }
});

test('no inline handlers, inline styles or unsafe HTML APIs', () => {
  assert.ok(!/\son[a-z]+=/i.test(html), 'no inline event handlers');
  assert.ok(!/\sstyle=/i.test(html), 'no style attributes');
  for (const f of JS) {
    const src = stripComments(read(f));
    assert.ok(!/\.(innerHTML|outerHTML)\b|insertAdjacentHTML|document\.write|\beval\(|new Function\(/.test(src), f);
    // The page's own alert, confirm or prompt (an install event's .prompt() is fine).
    assert.ok(!/(^|[^.\w])(alert|confirm|prompt)\s*\(|window\.(alert|confirm|prompt)\b/.test(src), `${f}: no alert, confirm or prompt`);
  }
});

test('every storage key and database name has the text-diff. prefix', () => {
  const sources = [...JS.map(read), ...inlineScripts(html)];
  let keys = 0;
  for (const src of sources) {
    for (const m of src.matchAll(/\b(?:KEY\s*=|getItem\(|setItem\(|removeItem\(|indexedDB\.open\(|caches\.open\()\s*'([^']*)'/g)) {
      keys++;
      assert.ok(m[1].startsWith('text-diff.'), m[1]);
    }
  }
  assert.ok(keys >= 3, 'found the keys');
});

test('the page itself has no literal colors', () => {
  const attrs = [...html.matchAll(/\b(?:fill|stroke|color|bgcolor)="([^"]+)"/g)].map((m) => m[1]);
  for (const v of attrs) assert.ok(['none', 'currentColor'].includes(v), v);
});

// Runs the inline <head> script against a stub page.
function runInline({ stored, throws = false, dark, noMatchMedia = false }) {
  const attrs = {};
  const sandbox = {
    localStorage: {
      getItem(k) {
        if (throws) throw new Error('denied');
        return k === 'text-diff.theme' ? stored ?? null : null;
      },
    },
    document: { documentElement: { setAttribute: (k, v) => { attrs[k] = v; } } },
  };
  if (!noMatchMedia) sandbox.matchMedia = (q) => ({ matches: q === '(prefers-color-scheme: dark)' && dark });
  sandbox.window = sandbox;
  vm.runInNewContext(inlineScripts(html)[0], sandbox);
  return attrs;
}

test('the inline no-flash script agrees with Theme for every case', () => {
  const stores = [undefined, 'system', 'light', 'dark', 'Dark', 'junk', ''];
  for (const stored of stores) {
    for (const dark of [true, false]) {
      const attrs = runInline({ stored, dark });
      const choice = Theme.normalize(stored);
      assert.deepEqual(attrs, { 'data-theme': Theme.resolve(choice, dark), 'data-theme-pref': choice }, `${stored} ${dark}`);
    }
  }
  assert.equal(runInline({ throws: true, dark: true })['data-theme'], 'dark');
  assert.equal(runInline({ stored: 'system', noMatchMedia: true })['data-theme'], 'light');
});

test('pure scripts each expose one global, touch no DOM, and work loaded in page order', () => {
  const root = path.join(__dirname, '..', '..', 'assets', 'js');
  const files = [['settings.js', 'Settings'], ['text-files.js', 'TextFiles'], ['theme.js', 'Theme'], ['diff-text.js', 'DiffText'], ['diff-core.js', 'DiffCore'],
    ['diff-inline.js', 'DiffInline'], ['diff-moves.js', 'DiffMoves'], ['diff.js', 'Diff'], ['jobs.js', 'Jobs'], ['patch.js', 'Patch'], ['invisible.js', 'Invisible'], ['rows.js', 'Rows'], ['outline.js', 'Outline'], ['merge.js', 'Merge'], ['share.js', 'Share'], ['report.js', 'Report'],
    ['xml.js', 'Xml'], ['zip.js', 'Zip'], ['docs.js', 'Docs'], ['pdf-text.js', 'PdfText'], ['sw-core.js', 'SwCore']];
  // A sandbox like the page: no module system, no DOM, only Intl.
  const sandbox = vm.createContext({});
  const seen = [];
  for (const [file, name] of files) {
    vm.runInContext(fs.readFileSync(path.join(root, file), 'utf8'), sandbox, { filename: file });
    seen.push(name);
    assert.deepEqual(Object.keys(sandbox), seen, `${file} adds exactly ${name}`);
  }
  const res = vm.runInContext('Diff.compare("a\\nthe cat\\nb\\n", "a\\nthe dog\\nb\\n")', sandbox);
  assert.deepEqual(Array.from(res.ops, (op) => op.type), ['equal', 'changed', 'equal']);
  assert.equal(vm.runInContext('Diff.ready', sandbox), true);
});

// The same three icons as the other apps, drawn to the same visual weight.
const THEME_ICONS = {
  system: '<rect x="4" y="5" width="16" height="11" rx="2"/><path d="M8.5 20h7M12 16v4"/>',
  light: '<circle cx="12" cy="12" r="4.5"/><path d="M12 1.5V4M12 20v2.5M4.6 4.6l1.7 1.7M17.7 17.7l1.7 1.7M1.5 12H4M20 12h2.5M4.6 19.4l1.7-1.7M17.7 6.3l1.7-1.7"/>',
  dark: '<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
};

test('the theme switch has three icon buttons, with the icons all the apps use', () => {
  const buttons = [...html.matchAll(/<button type="button" data-theme-choice="(\w+)"[^>]*>\s*(<svg[\s\S]*?<\/svg>)/g)];
  assert.deepEqual(buttons.map((m) => m[1]), ['system', 'light', 'dark']);
  for (const [, choice, svg] of buttons) {
    assert.match(svg, /aria-hidden="true"/);
    assert.match(svg, /stroke-width="2"/);
    assert.equal(svg.replace(/^<svg[^>]*>|<\/svg>$/g, ''), THEME_ICONS[choice], `${choice} icon`);
  }
});
