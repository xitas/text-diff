/* Share: puts a text comparison into a link, and reads it back. Pure: no
 * DOM; compresses with CompressionStream ('deflate-raw'), which browsers
 * and Node have.
 *
 * The link's fragment (#s1=...) holds both texts, the file names and the
 * comparison options. Browsers never send the fragment to a server, and
 * nothing is stored anywhere: the text is inside the link.
 *
 * Bytes before base64url: version (1), CRC-32 of the JSON (4, big-endian),
 * then the JSON, compressed.
 *
 * encode({ a, b, nameA, nameB, options }) -> Promise of the fragment's data
 * link(pageHref, data) -> the link: on the page's address over http(s)
 *   (without query or fragment), on PUBLIC_URL from a file on disk.
 * decode(data) -> Promise of { a, b, nameA, nameB, options }, or rejects
 *   with an Error whose reason is 'format' | 'size' | 'checksum' | 'content'.
 * Reading is strict: only the base64url alphabet, sizes checked before
 * and while inflating (a decompression bomb stops at MAX_JSON), the
 * checksum, and every field's type.
 * Exposes one global: Share. */
(function (root, factory) {
  'use strict';
  var api;
  if (typeof module === 'object' && module.exports) {
    api = factory(require('./zip.js'));
    module.exports = api;
  } else {
    api = factory(root.Zip);
    root.Share = api;
  }
}(this, function (Zip) {
  'use strict';

  var VERSION = 1;
  // Where links point when the page isn't served over http(s), so a link
  // made from a file on disk never holds its local path.
  var PUBLIC_URL = 'https://xitas.github.io/text-diff/';
  var PREFIX = 's1=';
  var MAX_LINK = 32000; // characters in a whole link
  var MAX_JSON = 2 * 1024 * 1024; // bytes after inflating
  var OPTION_KEYS = ['ignoreWhitespace', 'ignoreCase', 'ignoreBlankLines', 'normalizeLineEndings', 'normalizeUnicode'];

  function fail(reason, message) {
    var e = new Error(message || 'This shared link is damaged or incomplete.');
    e.reason = reason;
    return e;
  }

  // Bytes through a (de)compression stream; stops past `limit` bytes out.
  function pipe(stream, bytes, limit) {
    var writer = stream.writable.getWriter();
    writer.write(bytes).catch(function () { /* reported by the reader */ });
    writer.close().catch(function () { /* reported by the reader */ });
    var reader = stream.readable.getReader();
    var chunks = [];
    var total = 0;
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) {
          var out = new Uint8Array(total);
          var at = 0;
          chunks.forEach(function (c) { out.set(c, at); at += c.length; });
          return out;
        }
        total += r.value.length;
        if (limit && total > limit) {
          reader.cancel().catch(function () { /* stopping anyway */ });
          throw fail('size');
        }
        chunks.push(r.value);
        return pump();
      }, function () { throw fail('format'); });
    }
    return pump();
  }

  function toBase64url(bytes) {
    var bin = '';
    for (var i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }

  function fromBase64url(s) {
    if (!/^[A-Za-z0-9_-]*$/.test(s) || s.length % 4 === 1) throw fail('format');
    var b64 = s.replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    var bin;
    try { bin = atob(b64); } catch (e) { throw fail('format'); }
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function encode(payload) {
    var json = JSON.stringify({
      a: String(payload.a), b: String(payload.b),
      na: payload.nameA || '', nb: payload.nameB || '',
      o: pick(payload.options || {})
    });
    var bytes = new TextEncoder().encode(json);
    return pipe(new CompressionStream('deflate-raw'), bytes, 0).then(function (packed) {
      var out = new Uint8Array(5 + packed.length);
      var crc = Zip.crc32(bytes);
      out[0] = VERSION;
      out[1] = crc >>> 24; out[2] = (crc >>> 16) & 0xff; out[3] = (crc >>> 8) & 0xff; out[4] = crc & 0xff;
      out.set(packed, 5);
      return toBase64url(out);
    });
  }

  function pick(options) {
    var out = {};
    OPTION_KEYS.forEach(function (k) { if (k in options) out[k] = options[k]; });
    return out;
  }

  function decode(data) {
    return Promise.resolve().then(function () {
      if (typeof data !== 'string' || data.length > MAX_LINK) throw fail('size');
      var bytes = fromBase64url(data);
      if (bytes.length < 6) throw fail('format');
      if (bytes[0] !== VERSION) throw fail('format', 'This shared link was made by a newer version of Text Diff.');
      var crc = ((bytes[1] << 24) | (bytes[2] << 16) | (bytes[3] << 8) | bytes[4]) >>> 0;
      return pipe(new DecompressionStream('deflate-raw'), bytes.subarray(5), MAX_JSON).then(function (json) {
        if (Zip.crc32(json) !== crc) throw fail('checksum');
        var obj;
        try { obj = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(json)); } catch (e) { throw fail('content'); }
        if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw fail('content');
        if (typeof obj.a !== 'string' || typeof obj.b !== 'string') throw fail('content');
        if (typeof obj.na !== 'string' || typeof obj.nb !== 'string' || obj.na.length > 255 || obj.nb.length > 255) throw fail('content');
        if (!obj.o || typeof obj.o !== 'object' || Array.isArray(obj.o)) throw fail('content');
        var options = {};
        Object.keys(obj.o).forEach(function (k) {
          if (OPTION_KEYS.indexOf(k) === -1) throw fail('content');
          var v = obj.o[k];
          if (typeof v !== 'string' && typeof v !== 'boolean') throw fail('content');
          options[k] = v;
        });
        return { a: obj.a, b: obj.b, nameA: obj.na, nameB: obj.nb, options: options };
      });
    });
  }

  // The data of a link's fragment ('#s1=...'), or null if it isn't one.
  function fromHash(hash) {
    if (typeof hash !== 'string' || hash.indexOf('#' + PREFIX) !== 0) return null;
    return hash.slice(1 + PREFIX.length);
  }

  // The address a link is built on: the page's own over http(s), without
  // query or fragment; the public site otherwise (file://).
  function base(href) {
    var h = String(href || '');
    if (!/^https?:\/\//i.test(h)) return PUBLIC_URL;
    return h.replace(/[?#].*$/, '');
  }

  function link(href, data) {
    return base(href) + '#' + PREFIX + data;
  }

  return { encode: encode, decode: decode, fromHash: fromHash, link: link, base: base, PUBLIC_URL: PUBLIC_URL, MAX_LINK: MAX_LINK, MAX_JSON: MAX_JSON, OPTION_KEYS: OPTION_KEYS };
}));
