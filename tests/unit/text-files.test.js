'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const F = require('../../assets/js/text-files.js');

const bytes = (...parts) => {
  const out = [];
  for (const p of parts) {
    if (typeof p === 'string') out.push(...Buffer.from(p, 'utf8'));
    else out.push(...p);
  }
  return Uint8Array.from(out);
};
const utf16 = (s, le) => {
  const b = Buffer.from(s, 'utf16le');
  if (!le) b.swap16();
  return Uint8Array.from(b);
};

test('UTF-8 without and with a byte order mark', () => {
  const plain = F.decode(bytes('Grüße, 👍🏽\r\n'));
  assert.deepEqual([plain.ok, plain.text, plain.encoding, plain.bom, plain.unreadable, plain.note], [true, 'Grüße, 👍🏽\r\n', 'UTF-8', false, 0, '']);
  const bom = F.decode(bytes([0xef, 0xbb, 0xbf], 'café'));
  assert.deepEqual([bom.text, bom.encoding, bom.bom], ['café', 'UTF-8', true]);
  assert.equal(F.decode(bytes([0xef, 0xbb, 0xbf])).text, '');
});

test('UTF-16 with a byte order mark, both byte orders', () => {
  const s = 'Grüße 👍 \u4e2d\u6587\n';
  const le = F.decode(Uint8Array.from([0xff, 0xfe, ...utf16(s, true)]));
  assert.deepEqual([le.text, le.encoding, le.bom, le.unreadable], [s, 'UTF-16 LE', true, 0]);
  const be = F.decode(Uint8Array.from([0xfe, 0xff, ...utf16(s, false)]));
  assert.deepEqual([be.text, be.encoding, be.bom], [s, 'UTF-16 BE', true]);
});

test('UTF-16 without a byte order mark is recognized, with a note', () => {
  const r = F.decode(utf16('plain ascii text\r\nline two\r\n', true));
  assert.equal(r.ok, true);
  assert.equal(r.encoding, 'UTF-16 LE');
  assert.equal(r.text, 'plain ascii text\r\nline two\r\n');
  assert.match(r.note, /without a byte order mark/);
  assert.equal(F.decode(utf16('hello there world', false)).encoding, 'UTF-16 BE');
});

test('broken UTF-16 is counted, never hidden', () => {
  // A lone high surrogate, then an odd trailing byte.
  const r = F.decode(Uint8Array.from([0xff, 0xfe, 0x41, 0x00, 0x00, 0xd8, 0x42, 0x00, 0x43]));
  assert.equal(r.ok, true);
  assert.equal(r.unreadable, 2);
  assert.match(r.note, /2 characters could not be read/);
});

test('not valid UTF-8: Windows-1252 with a note', () => {
  // "café – “quoted”" in Windows-1252.
  const r = F.decode(Uint8Array.from([0x63, 0x61, 0x66, 0xe9, 0x20, 0x96, 0x20, 0x93, 0x71, 0x94, 0x0a]));
  assert.deepEqual([r.ok, r.text, r.encoding, r.unreadable], [true, 'café \u2013 \u201cq\u201d\n', 'Windows-1252', 0]);
  assert.equal(r.note, 'Read as Windows-1252 because the file is not valid UTF-8.');
  // Every byte reads in Windows-1252, so nothing is unreadable.
  const all = Uint8Array.from({ length: 224 }, (_, i) => i + 32);
  const w = F.decode(all);
  assert.equal(w.encoding, 'Windows-1252');
  assert.equal(w.text.length, 224);
  assert.ok(!w.text.includes('\ufffd'));
});

test('clearly UTF-8 with a few broken bytes: UTF-8, broken bytes counted', () => {
  const r = F.decode(bytes('Grüße aus Köln, schöne Tage ', [0xff], ' und ', [0xc3], '\n'));
  assert.equal(r.encoding, 'UTF-8');
  assert.equal(r.unreadable, 2);
  assert.match(r.note, /Read as UTF-8, though some bytes are not valid UTF-8\. 2 characters could not be read and are shown as \ufffd\./);
  assert.equal((r.text.match(/\ufffd/g) || []).length, 2);
  // Overlong and surrogate encodings are broken bytes too.
  assert.equal(F.decode(bytes('ok é ü ', [0xc0, 0xaf])).encoding, 'UTF-8');
  assert.equal(F.decode(bytes('ok é ', [0xc0, 0xaf])).encoding, 'Windows-1252', 'more broken than valid');
  assert.equal(F.decode(bytes([0xed, 0xa0, 0x80])).encoding, 'Windows-1252');
});

test('binary files are refused', () => {
  const cases = [
    [[0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0], /PNG image/],
    [[0xff, 0xd8, 0xff, 0xe0, 1, 2, 3], /JPEG image/],
    [[0x50, 0x4b, 0x03, 0x04, 20, 0], /ZIP archive/],
    [[0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37], /PDF document/],
    [[0x7f, 0x45, 0x4c, 0x46, 2, 1, 1], /program/],
    [[0x4d, 0x5a, 0x90, 0x00, 3], /program/],
    [[0x1f, 0x8b, 8, 0], /gzip/],
    [[0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32], /video/],
  ];
  for (const [b, why] of cases) {
    const r = F.decode(Uint8Array.from(b));
    assert.equal(r.ok, false, String(why));
    assert.equal(r.reason, 'binary');
    assert.match(r.message, why);
  }
  // Zero bytes in an unknown format, or many control characters.
  assert.equal(F.decode(bytes('text', [0, 1, 2], 'more')).reason, 'binary');
  assert.equal(F.decode(Uint8Array.from({ length: 200 }, (_, i) => (i % 3 ? 0x41 : 0x02))).reason, 'binary');
  // A few control characters (escape codes, form feeds) are still text.
  assert.equal(F.decode(bytes('log \x1b[31mred\x1b[0m\fpage\n')).ok, true);
});

test('empty files and size limits', () => {
  assert.deepEqual([F.decode(new Uint8Array(0)).ok, F.decode(new Uint8Array(0)).text], [true, '']);
  // An array over the limit is refused without being decoded.
  const fake = new Uint8Array(1);
  Object.defineProperty(fake, 'length', { value: F.MAX_BYTES + 1 });
  assert.equal(F.decode(fake).reason, 'too-large');
});

test('sizes for people', () => {
  assert.equal(F.formatSize(1), '1 byte');
  assert.equal(F.formatSize(999), '999 bytes');
  assert.equal(F.formatSize(12345), '12 KB');
  assert.equal(F.formatSize(3456789), '3.5 MB');
  assert.equal(F.formatSize(45678901), '46 MB');
});

test('random bytes never throw and either decode or are refused', () => {
  let seed = 7;
  const r = () => ((seed = (seed * 1103515245 + 12345) >>> 0) / 4294967296);
  for (let t = 0; t < 500; t++) {
    const b = Uint8Array.from({ length: Math.floor(r() * 300) }, () => Math.floor(r() * 256));
    const out = F.decode(b);
    assert.ok(out.ok ? typeof out.text === 'string' : out.reason === 'binary');
  }
});

test('reopening the same bytes in a chosen encoding', () => {
  const b = Uint8Array.from([0x63, 0x61, 0x66, 0xc3, 0xa9, 0x0a]); // "café\n" in UTF-8
  assert.deepEqual(F.ENCODINGS, ['UTF-8', 'Windows-1252', 'UTF-16 LE', 'UTF-16 BE']);
  const w = F.decodeAs(b, 'Windows-1252');
  assert.deepEqual([w.text, w.encoding, w.unreadable, w.note], ['caf\u00c3\u00a9\n', 'Windows-1252', 0, 'Reopened as Windows-1252.']);
  const u = F.decodeAs(b, 'UTF-8');
  assert.deepEqual([u.text, u.unreadable], ['caf\u00e9\n', 0]);
  // Windows-1252 bytes reopened as UTF-8: the broken byte is counted.
  const bad = F.decodeAs(Uint8Array.from([0x63, 0x61, 0x66, 0xe9, 0x0a]), 'UTF-8');
  assert.deepEqual([bad.text, bad.unreadable], ['caf\ufffd\n', 1]);
  assert.match(bad.note, /^Reopened as UTF-8\. 1 character could not be read/);
  // UTF-16 both ways, with and without a matching byte order mark.
  const le = Uint8Array.from([0xff, 0xfe, 0x68, 0x00, 0x69, 0x00]);
  assert.deepEqual([F.decodeAs(le, 'UTF-16 LE').text, F.decodeAs(le, 'UTF-16 LE').bom], ['hi', true]);
  assert.equal(F.decodeAs(Uint8Array.from([0x00, 0x68, 0x00, 0x69]), 'UTF-16 BE').text, 'hi');
  assert.equal(F.decodeAs(Uint8Array.from([0x68, 0x00, 0x69]), 'UTF-16 LE').unreadable, 1, 'an odd byte left over');
  assert.throws(() => F.decodeAs(b, 'EBCDIC'), /Unknown encoding/);
});
