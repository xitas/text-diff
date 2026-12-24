'use strict';
// Generated-input fuzzing for Settings. The full run is in test:slow;
// npm test runs a quick sample with the same code.
const assert = require('node:assert/strict');
const Settings = require('../../assets/js/settings.js');

// Small deterministic PRNG so failures can be replayed from the seed.
function rng(seed) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const NAMES = Object.keys(Settings.SCHEMA).concat(['__proto__', 'constructor', 'theme', '', 'toString']);
const ODD = [null, undefined, NaN, Infinity, -Infinity, -0, 0, 1, 2.5, -1, 3, 5, 10, 21, 1e300, '', '3', 'none', 'all',
  'trailing', 'amount', 'split', 'inline', 'changes', 'unified', 'lines', 'words', 'chars', 'WORDS', ' words', true, false,
  'true', [], {}, ['words'], { valueOf: () => 3 }, 3n, 'redline', 'auto', 'mono', 'proportional'];

function value(r, depth) {
  const k = Math.floor(r() * 8);
  if (k < 4 || depth > 2) return ODD[Math.floor(r() * ODD.length)];
  if (k === 4) return Math.floor(r() * 40) - 10;
  if (k === 5) return String.fromCharCode(Math.floor(r() * 0xffff)).repeat(Math.floor(r() * 4));
  if (k === 6) return [value(r, depth + 1), value(r, depth + 1)];
  return object(r, depth + 1);
}

function object(r, depth = 0) {
  const o = {};
  const n = Math.floor(r() * 7);
  for (let i = 0; i < n; i++) {
    const name = NAMES[Math.floor(r() * NAMES.length)];
    Object.defineProperty(o, name, { value: value(r, depth), enumerable: true, configurable: true, writable: true });
  }
  return o;
}

function checkClean(out) {
  assert.deepEqual(Object.keys(out).sort(), Object.keys(Settings.SCHEMA).sort());
  for (const name of Object.keys(out)) assert.ok(Settings.isValid(name, out[name]), name);
  assert.equal(Object.getPrototypeOf(out), Object.prototype);
}

function memoryStorage() {
  const m = new Map();
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)) };
}

function run(iterations, seed = 1) {
  const r = rng(seed);
  for (let i = 0; i < iterations; i++) {
    const input = r() < 0.2 ? value(r, 0) : object(r);
    const out = Settings.clean(input);
    checkClean(out);
    // Values that were valid survive; everything else is the default.
    for (const name of Object.keys(Settings.SCHEMA)) {
      const own = input && typeof input === 'object' && !Array.isArray(input) && Object.prototype.hasOwnProperty.call(input, name);
      let expected = own && Settings.isValid(name, input[name]) ? input[name] : Settings.SCHEMA[name].default;
      if (Object.is(expected, -0)) expected = 0;
      assert.equal(out[name], expected, `${name} (seed ${seed}, iteration ${i})`);
    }
    // Round trip through storage, including damaged stored text.
    const storage = memoryStorage();
    assert.deepEqual(Settings.load(storage), Settings.defaults());
    Settings.save(storage, input);
    assert.deepEqual(Settings.load(storage), out);
    let raw;
    try { raw = JSON.stringify(input); } catch { raw = String(r()); }
    if (typeof raw === 'string') {
      const cut = raw.slice(0, Math.floor(r() * raw.length));
      storage.setItem(Settings.KEY, cut);
      checkClean(Settings.load(storage));
    }
  }
}

module.exports = { run };
