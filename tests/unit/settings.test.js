'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Settings = require('../../assets/js/settings.js');
const fuzz = require('../slow/settings-fuzz.js');

function memoryStorage(initial = {}) {
  const m = new Map(Object.entries(initial));
  return {
    map: m,
    getItem: (k) => (m.has(k) ? m.get(k) : null),
    setItem: (k, v) => m.set(k, String(v)),
  };
}

test('the storage key has the shared-origin prefix', () => {
  assert.ok(Settings.KEY.startsWith('text-diff.'));
});

test('defaults are valid and returned fresh each time', () => {
  const a = Settings.defaults();
  for (const name of Object.keys(a)) assert.ok(Settings.isValid(name, a[name]), name);
  a.view = 'nope';
  assert.equal(Settings.defaults().view, 'split');
});

test('the schema has exactly the engine options and the view settings', () => {
  assert.deepEqual(Object.keys(Settings.defaults()).sort(), ['contextLines', 'detail', 'ignoreBlankLines', 'ignoreCase',
    'ignoreWhitespace', 'normalizeLineEndings', 'normalizeUnicode', 'showWhitespace', 'textFont', 'view']);
  // The engine's defaults agree with the stored defaults.
  const engine = require('../../assets/js/diff-text.js').DEFAULTS;
  const d = Settings.diffOptions(Settings.defaults());
  for (const k of Object.keys(d)) assert.equal(d[k], engine[k], k);
  assert.deepEqual(Object.keys(d).sort(), ['ignoreBlankLines', 'ignoreCase', 'ignoreWhitespace', 'normalizeLineEndings', 'normalizeUnicode']);
});

test('old placeholder names are dropped', () => {
  const storage = memoryStorage({ 'text-diff.settings': JSON.stringify({ granularity: 'char', view: 'unified', ignoreWhitespace: true, contextLines: 7 }) });
  assert.deepEqual(Settings.load(storage), Settings.defaults());
  Settings.save(storage, Settings.load(storage));
  assert.ok(!('granularity' in JSON.parse(storage.map.get('text-diff.settings'))));
});

test('settings round trip through storage', () => {
  const storage = memoryStorage();
  const wanted = {
    ignoreWhitespace: 'amount', ignoreCase: true, ignoreBlankLines: true, normalizeLineEndings: false,
    normalizeUnicode: false, view: 'redline', detail: 'chars', contextLines: 10, showWhitespace: true, textFont: 'mono',
  };
  assert.deepEqual(Settings.save(storage, wanted), wanted);
  assert.deepEqual(JSON.parse(storage.map.get('text-diff.settings')), wanted);
  assert.deepEqual(Settings.load(storage), wanted);
});

test('bad values fall back to defaults one by one', () => {
  const d = Settings.defaults();
  const out = Settings.clean({
    detail: 'WORDS', view: 'inline', ignoreCase: 'true', ignoreWhitespace: true,
    normalizeUnicode: 0, contextLines: 2.5, extra: 'x', text: 'secret document',
  });
  assert.deepEqual(out, { ...d, view: 'inline' });
  for (const contextLines of [-1, 1, 4, 20, NaN, Infinity, '3', null]) {
    assert.equal(Settings.clean({ contextLines }).contextLines, d.contextLines, String(contextLines));
  }
  for (const n of [0, 3, 5, 10]) assert.equal(Settings.clean({ contextLines: n }).contextLines, n);
  assert.ok(Object.is(Settings.clean({ contextLines: -0 }).contextLines, 0), '-0 is stored as 0');
  for (const w of ['none', 'all', 'trailing', 'amount']) assert.equal(Settings.clean({ ignoreWhitespace: w }).ignoreWhitespace, w);
});

test('non-objects and hostile objects give the defaults', () => {
  const d = Settings.defaults();
  for (const input of [null, undefined, 0, 'view', [], ['unified'], () => {}]) {
    assert.deepEqual(Settings.clean(input), d);
  }
  const inherited = Object.create({ view: 'inline' });
  assert.deepEqual(Settings.clean(inherited), d, 'inherited values are ignored');
  const throwing = { get view() { throw new Error('boom'); } };
  assert.deepEqual(Settings.clean(throwing), d);
  const polluted = Settings.clean(JSON.parse('{"__proto__":{"x":1},"view":"inline"}'));
  assert.equal(polluted.view, 'inline');
  assert.equal(({}).x, undefined);
});

test('damaged, oversized or unreadable storage gives the defaults', () => {
  const d = Settings.defaults();
  for (const raw of ['{', 'null', '"split"', '[1]', '{"view":"unified"' , 'x'.repeat(10001)]) {
    assert.deepEqual(Settings.load(memoryStorage({ 'text-diff.settings': raw })), d, raw.slice(0, 20));
  }
  const broken = { getItem() { throw new Error('denied'); }, setItem() { throw new Error('full'); } };
  assert.deepEqual(Settings.load(broken), d);
  assert.deepEqual(Settings.load(null), d);
  assert.equal(Settings.save(broken, d), null);
});

test('quick fuzz sample (the full run is in test:slow)', () => {
  fuzz.run(300, 12345);
});

test('text font: monospace by default, proportional in Redline, until chosen', () => {
  const d = Settings.defaults();
  assert.equal(d.textFont, 'auto');
  for (const view of ['split', 'inline', 'changes']) assert.equal(Settings.fontFor(d, view), 'mono', view);
  assert.equal(Settings.fontFor(d, 'redline'), 'proportional');
  assert.equal(Settings.fontFor({ ...d, textFont: 'mono' }, 'redline'), 'mono');
  assert.equal(Settings.fontFor({ ...d, textFont: 'proportional' }, 'split'), 'proportional');
  assert.equal(Settings.fontFor({ ...d, textFont: 'serif' }, 'redline'), 'proportional', 'a bad value is the default');
});

test('the active options in words', () => {
  assert.equal(Settings.describe(Settings.defaults()).text, 'Comparing exactly \u00b7 line endings and Unicode forms treated the same');
  const s = { ...Settings.defaults(), ignoreWhitespace: 'trailing', ignoreCase: true, normalizeUnicode: false };
  assert.deepEqual(Settings.describe(s), {
    ignored: ['trailing spaces', 'case'], same: ['line endings'],
    text: 'Ignoring trailing spaces, case \u00b7 line endings treated the same',
  });
  assert.equal(Settings.describe({ ...Settings.defaults(), normalizeLineEndings: false, normalizeUnicode: false }).text, 'Comparing exactly');
});
