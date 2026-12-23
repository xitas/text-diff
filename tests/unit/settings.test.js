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

test('settings round trip through storage', () => {
  const storage = memoryStorage();
  const wanted = { granularity: 'line', view: 'unified', ignoreCase: true, ignoreWhitespace: true, contextLines: 0 };
  assert.deepEqual(Settings.save(storage, wanted), wanted);
  assert.deepEqual(JSON.parse(storage.map.get('text-diff.settings')), wanted);
  assert.deepEqual(Settings.load(storage), wanted);
});

test('bad values fall back to defaults one by one', () => {
  const d = Settings.defaults();
  const out = Settings.clean({
    granularity: 'WORD', view: 'unified', ignoreCase: 'true', ignoreWhitespace: 1,
    contextLines: 2.5, extra: 'x', text: 'secret document',
  });
  assert.deepEqual(out, { ...d, view: 'unified' });
  for (const contextLines of [-1, 21, NaN, Infinity, '3', null]) {
    assert.equal(Settings.clean({ contextLines }).contextLines, d.contextLines, String(contextLines));
  }
  assert.equal(Settings.clean({ contextLines: 20 }).contextLines, 20);
  assert.ok(Object.is(Settings.clean({ contextLines: -0 }).contextLines, 0), '-0 is stored as 0');
});

test('non-objects and hostile objects give the defaults', () => {
  const d = Settings.defaults();
  for (const input of [null, undefined, 0, 'view', [], ['unified'], () => {}]) {
    assert.deepEqual(Settings.clean(input), d);
  }
  const inherited = Object.create({ view: 'unified' });
  assert.deepEqual(Settings.clean(inherited), d, 'inherited values are ignored');
  const throwing = { get view() { throw new Error('boom'); } };
  assert.deepEqual(Settings.clean(throwing), d);
  const polluted = Settings.clean(JSON.parse('{"__proto__":{"x":1},"view":"unified"}'));
  assert.equal(polluted.view, 'unified');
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
