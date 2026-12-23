'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Theme = require('../../assets/js/theme.js');

test('the key has the shared-origin prefix', () => {
  assert.equal(Theme.KEY, 'text-diff.theme');
});

test('normalize keeps the three choices and maps anything else to system', () => {
  for (const c of ['system', 'light', 'dark']) assert.equal(Theme.normalize(c), c);
  for (const bad of [null, undefined, '', 'Dark', ' light', 'auto', 1, {}, ['dark']]) {
    assert.equal(Theme.normalize(bad), 'system', String(bad));
  }
});

test('resolve follows the system only for the system choice', () => {
  assert.equal(Theme.resolve('system', true), 'dark');
  assert.equal(Theme.resolve('system', false), 'light');
  assert.equal(Theme.resolve('light', true), 'light');
  assert.equal(Theme.resolve('dark', false), 'dark');
  assert.equal(Theme.resolve('junk', true), 'dark');
});

test('read and write never throw', () => {
  const m = new Map();
  const storage = { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => m.set(k, v) };
  assert.equal(Theme.read(storage), 'system');
  assert.equal(Theme.write(storage, 'dark'), true);
  assert.equal(m.get('text-diff.theme'), 'dark');
  assert.equal(Theme.read(storage), 'dark');
  Theme.write(storage, '<b>bad</b>');
  assert.equal(m.get('text-diff.theme'), 'system');
  const broken = { getItem() { throw new Error('x'); }, setItem() { throw new Error('x'); } };
  assert.equal(Theme.read(broken), 'system');
  assert.equal(Theme.read(null), 'system');
  assert.equal(Theme.write(broken, 'dark'), false);
});
