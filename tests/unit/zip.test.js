'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const Zip = require('../../assets/js/zip.js');
const { zip } = require('../helpers/zip-write.js');

const reason = (r) => (e) => e.reason === r;

test('reads stored and deflated entries, and lists them', async () => {
  const bytes = zip([{ name: 'a.txt', data: 'stored text', store: true }, { name: 'dir/b.xml', data: '<b>'.repeat(500) }]);
  const z = Zip.open(new Uint8Array(bytes));
  assert.deepEqual(z.names, ['a.txt', 'dir/b.xml']);
  assert.ok(z.has('dir/b.xml') && !z.has('c'));
  assert.equal(await z.readText('a.txt'), 'stored text');
  assert.equal(await z.readText('dir/b.xml'), '<b>'.repeat(500));
  await assert.rejects(z.read('c'), reason('broken'));
});

test('damaged archives are refused as broken', async () => {
  const good = zip([{ name: 'a.txt', data: 'hello hello hello' }]);
  assert.throws(() => Zip.open(new Uint8Array(good.subarray(0, 20))), reason('broken'));
  assert.throws(() => Zip.open(new Uint8Array(Buffer.from('not a zip at all, not even close'))), reason('broken'));
  // A checksum that does not match.
  const bad = Buffer.from(good);
  bad[30 + 5 + 2] ^= 0xff; // a byte of the compressed data
  await assert.rejects(Zip.open(new Uint8Array(bad)).read('a.txt'), reason('broken'));
  // The directory points past the data.
  const off = Buffer.from(good);
  off.writeUInt32LE(9999, off.length - 22 + 16);
  assert.throws(() => Zip.open(new Uint8Array(off)), reason('broken'));
});

test('password-protected entries are refused', () => {
  const bytes = zip([{ name: 'a.txt', data: 'x', flags: 1 }]);
  assert.throws(() => Zip.open(new Uint8Array(bytes)), reason('encrypted'));
});

test('ZIP bombs: too many entries, too much declared, and lying sizes', async () => {
  const many = zip(Array.from({ length: 30 }, (_, i) => ({ name: `f${i}`, data: 'x', store: true })));
  assert.throws(() => Zip.open(new Uint8Array(many), { maxEntries: 20 }), reason('too-many'));
  assert.equal(Zip.open(new Uint8Array(many), { maxEntries: 30 }).names.length, 30);
  // Declared sizes add up past the limit: refused before inflating.
  const declared = zip([{ name: 'a', data: 'x', lieSize: 600 }, { name: 'b', data: 'y', lieSize: 600 }]);
  assert.throws(() => Zip.open(new Uint8Array(declared), { maxTotal: 1000 }), reason('too-large'));
  // Claims 100 bytes, unpacks to 1 MB: stopped while inflating.
  const liar = zip([{ name: 'a', data: Buffer.alloc(1 << 20), lieSize: 100 }]);
  await assert.rejects(Zip.open(new Uint8Array(liar)).read('a'), reason('too-large'));
  // Honest entries that together pass the total limit.
  const two = zip([{ name: 'a', data: Buffer.alloc(800) }, { name: 'b', data: Buffer.alloc(800) }]);
  assert.throws(() => Zip.open(new Uint8Array(two), { maxTotal: 1000 }), reason('too-large'));
});

test('random damage never hangs or escapes as anything but a ZipError', async () => {
  const good = zip([{ name: 'word/document.xml', data: '<w:p>hello</w:p>'.repeat(50) }, { name: 'x', data: 'stored', store: true }]);
  let seed = 3;
  const rnd = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  for (let i = 0; i < 300; i++) {
    const b = Buffer.from(good);
    for (let k = 0; k < 4; k++) b[Math.floor(rnd() * b.length)] = Math.floor(rnd() * 256);
    try {
      const z = Zip.open(new Uint8Array(b));
      for (const n of z.names) await z.read(n).catch((e) => assert.ok(e.reason, e.message));
    } catch (e) {
      assert.ok(e.reason, e.message);
    }
  }
});
