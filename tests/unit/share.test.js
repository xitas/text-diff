'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const zlib = require('node:zlib');
const Share = require('../../assets/js/share.js');
const Settings = require('../../assets/js/settings.js');

const roundTrip = async (p) => Share.decode(await Share.encode(p));

test('round trips: Unicode, line endings, empty texts, names and options', async () => {
  const cases = [
    { a: 'caf\u00e9 \ud83d\udc4d\ud83c\udffd \u05e9\u05dc\u05d5\u05dd e\u0301\n', b: '\u65e5\u672c\u8a9e\r\nline two\rthree', nameA: 'old.txt', nameB: 'new notes.md', options: { ignoreCase: true, ignoreWhitespace: 'all' } },
    { a: '', b: '', nameA: '', nameB: '', options: {} },
    { a: '\r\n\r\n', b: '\n', options: { normalizeLineEndings: false } },
  ];
  for (const p of cases) {
    const back = await roundTrip(p);
    assert.deepEqual(back, { a: p.a, b: p.b, nameA: p.nameA || '', nameB: p.nameB || '', options: p.options });
  }
  // Only comparison options travel.
  const back = await roundTrip({ a: 'x', b: 'y', options: { ignoreCase: true, view: 'split', textFont: 'mono' } });
  assert.deepEqual(back.options, { ignoreCase: true });
  assert.deepEqual(Share.OPTION_KEYS, Object.keys(Settings.diffOptions(Settings.DEFAULTS || Settings.clean({}))));
});

test('the data is base64url, sits in the fragment, and compresses text', async () => {
  const text = 'The same sentence again and again. '.repeat(400);
  const data = await Share.encode({ a: text, b: text + 'more', options: {} });
  assert.match(data, /^[A-Za-z0-9_-]+$/);
  assert.ok(data.length < text.length / 10);
  // Over http(s): the page's own address, without query or fragment.
  assert.equal(Share.link('https://xitas.github.io/text-diff/?x=1#old', data), `https://xitas.github.io/text-diff/#s1=${data}`);
  assert.equal(Share.link('http://127.0.0.1:8173/text-diff/index.html#s1=old', data), `http://127.0.0.1:8173/text-diff/index.html#s1=${data}`);
  // From a file on disk: the public site, never the local path.
  assert.equal(Share.PUBLIC_URL, 'https://xitas.github.io/text-diff/');
  for (const href of ['file:///C:/Users/someone/text-diff/index.html', 'file:///home/someone/text-diff/index.html?x#y', '', 'about:blank']) {
    const url = Share.link(href, data);
    assert.equal(url, `https://xitas.github.io/text-diff/#s1=${data}`, href);
    assert.ok(!/file:|someone/.test(url));
  }
  assert.equal(Share.fromHash(`#s1=${data}`), data);
  assert.equal(Share.fromHash('#other'), null);
  assert.equal(Share.fromHash(''), null);
});

test('size: the limit for a whole link, before reading', async () => {
  assert.equal(Share.MAX_LINK, 32000);
  await assert.rejects(Share.decode('A'.repeat(32001)), (e) => e.reason === 'size');
  // Random text barely compresses: about 24,000 characters of it fit.
  const rnd = require('../helpers/random.js').rng(5);
  const random = (n) => Array.from({ length: n }, () => String.fromCharCode(33 + Math.floor(rnd() * 90))).join('');
  const fits = await Share.encode({ a: random(10000), b: random(10000), options: {} });
  assert.ok(fits.length < 32000, `${fits.length}`);
  assert.equal((await Share.decode(fits)).a.length, 10000);
  const tooLong = await Share.encode({ a: random(20000), b: random(20000), options: {} });
  assert.ok(tooLong.length > 32000);
  await assert.rejects(Share.decode(tooLong), (e) => e.reason === 'size');
});

// Builds link data by hand: version, CRC of the JSON, compressed bytes.
function raw(json, { version = 1, crc, body } = {}) {
  const bytes = Buffer.from(json, 'utf8');
  const packed = body || zlib.deflateRawSync(bytes);
  const head = Buffer.alloc(5);
  head[0] = version;
  head.writeUInt32BE(crc === undefined ? require('../../assets/js/zip.js').crc32(bytes) : crc, 1);
  return Buffer.concat([head, packed]).toString('base64url');
}

test('bad and tampered links are refused, never half-read', async () => {
  const good = await Share.encode({ a: 'one', b: 'two', options: {} });
  const flipped = Buffer.from(good, 'base64url');
  flipped[flipped.length - 2] ^= 0x01;
  const cases = [
    ['not+base64/url!', 'format'],
    ['abcde', 'format'],
    ['', 'format'],
    [good.slice(0, -3), null], // cut short: format or checksum
    [flipped.toString('base64url'), null],
    [raw('{"a":"x","b":"y","na":"","nb":"","o":{}}', { version: 2 }), 'format'],
    [raw('{"a":"x","b":"y","na":"","nb":"","o":{}}', { crc: 1234 }), 'checksum'],
    [raw('[1,2,3]'), 'content'],
    [raw('{"a":1,"b":"y","na":"","nb":"","o":{}}'), 'content'],
    [raw('{"a":"x","b":"y","na":"","nb":"","o":{"evil":true}}'), 'content'],
    [raw('{"a":"x","b":"y","na":"","nb":"","o":{"ignoreCase":{"x":1}}}'), 'content'],
    [raw(`{"a":"x","b":"y","na":"${'n'.repeat(300)}","nb":"","o":{}}`), 'content'],
    [raw('not json'), 'content'],
    [raw('', { body: Buffer.from([0xff, 0xff, 0xff]) }), 'format'],
  ];
  for (const [data, reason] of cases) {
    await assert.rejects(Share.decode(data), (e) => (reason ? e.reason === reason : ['format', 'checksum', 'content'].includes(e.reason)), `${reason}: ${data.slice(0, 30)}`);
  }
});

test('a decompression bomb stops at the size limit', async () => {
  // 50 MB of spaces compress to about 50 KB; cut to fit a link, the inflated
  // size still passes the limit long before the end.
  const bomb = zlib.deflateRawSync(Buffer.alloc(50 * 1024 * 1024, 0x20), { level: 9 });
  const data = raw('', { body: bomb.subarray(0, 23000), crc: 0 });
  assert.ok(data.length < 32000);
  await assert.rejects(Share.decode(data), (e) => e.reason === 'size');
});

test('random damage to a link never escapes as anything but a refusal', async () => {
  const good = await Share.encode({ a: 'Some original text\nwith lines\n', b: 'Some changed text\nwith lines\n', nameA: 'a.txt', nameB: 'b.txt', options: { ignoreCase: true } });
  const rnd = require('../helpers/random.js').rng(9);
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
  for (let i = 0; i < 200; i++) {
    const chars = [...good];
    for (let k = 0; k < 1 + Math.floor(rnd() * 3); k++) chars[Math.floor(rnd() * chars.length)] = alphabet[Math.floor(rnd() * alphabet.length)];
    const data = rnd() < 0.2 ? chars.join('').slice(0, Math.floor(rnd() * chars.length)) : chars.join('');
    try {
      const back = await Share.decode(data);
      // A change the checksum can't see would have to decode cleanly.
      assert.equal(typeof back.a, 'string');
    } catch (e) {
      assert.ok(['format', 'size', 'checksum', 'content'].includes(e.reason), e.message);
    }
  }
});
