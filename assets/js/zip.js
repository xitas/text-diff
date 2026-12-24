/* Zip: reads entries from a ZIP archive (Word and OpenDocument files are
 * ZIP archives). Pure: no DOM; inflating uses DecompressionStream
 * ('deflate-raw'), which browsers, Web Workers and Node all have.
 *
 * open(bytes, limits) reads the directory at once and returns
 *   { names: [...], has(name), read(name) -> Promise<Uint8Array>,
 *     readText(name) -> Promise<string> }
 * or throws a ZipError. limits: { maxEntries (10,000), maxTotal (200 MB,
 * the uncompressed size of everything read) }.
 *
 * Damaged or hostile archives never crash or hang: the directory is
 * checked against the file's size, declared sizes are added up before
 * anything is inflated, and while inflating the real size is counted
 * and the work stops as soon as it passes the declared size or the
 * total limit (a ZIP bomb). Every entry's checksum is checked.
 *
 * ZipError: an Error with reason 'broken' | 'encrypted' | 'too-large' |
 * 'too-many' | 'unsupported'.
 * Exposes one global: Zip. */
(function (root, factory) {
  'use strict';
  var api = factory();
  api.factory = factory; // for building the Blob worker from loaded code
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Zip = api;
}(this, function () {
  'use strict';

  var MAX_ENTRIES = 10000;
  var MAX_TOTAL = 200 * 1024 * 1024;

  function ZipError(reason, message) {
    var e = new Error(message);
    e.reason = reason;
    return e;
  }

  var CRC_TABLE = (function () {
    var t = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
      t[n] = c >>> 0;
    }
    return t;
  }());

  function crc32(bytes) {
    var c = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  }

  function isZip(bytes) {
    return bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && (bytes[2] === 3 || bytes[2] === 5) && (bytes[3] === 4 || bytes[3] === 6);
  }

  // The End of Central Directory record: the last 22 bytes, or up to 64 KB
  // earlier when the archive has a comment.
  function findEnd(bytes) {
    var stop = Math.max(0, bytes.length - 22 - 0xffff);
    for (var i = bytes.length - 22; i >= stop; i--) {
      if (bytes[i] === 0x50 && bytes[i + 1] === 0x4b && bytes[i + 2] === 5 && bytes[i + 3] === 6) return i;
    }
    return -1;
  }

  var decoder = null;
  function utf8(bytes) {
    decoder = decoder || new TextDecoder('utf-8');
    return decoder.decode(bytes);
  }

  function open(bytes, limits) {
    limits = limits || {};
    var maxEntries = limits.maxEntries || MAX_ENTRIES;
    var maxTotal = limits.maxTotal || MAX_TOTAL;
    var dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    var end = findEnd(bytes);
    if (end < 0) throw ZipError('broken', 'is damaged (its list of contents is missing)');
    var count = dv.getUint16(end + 10, true);
    var dirSize = dv.getUint32(end + 12, true);
    var dirStart = dv.getUint32(end + 16, true);
    if (count === 0xffff || dirStart === 0xffffffff) throw ZipError('unsupported', 'is a very large (ZIP64) archive, which is not supported');
    if (count > maxEntries) throw ZipError('too-many', 'holds more than ' + maxEntries.toLocaleString('en') + ' parts');
    if (dirStart + dirSize > end) throw ZipError('broken', 'is damaged (its list of contents is out of place)');
    var entries = {};
    var names = [];
    var declared = 0;
    var p = dirStart;
    for (var k = 0; k < count; k++) {
      if (p + 46 > end || dv.getUint32(p, true) !== 0x02014b50) throw ZipError('broken', 'is damaged (its list of contents is broken)');
      var flags = dv.getUint16(p + 8, true);
      var method = dv.getUint16(p + 10, true);
      var crc = dv.getUint32(p + 16, true);
      var csize = dv.getUint32(p + 20, true);
      var usize = dv.getUint32(p + 24, true);
      var nlen = dv.getUint16(p + 28, true);
      var xlen = dv.getUint16(p + 30, true);
      var clen = dv.getUint16(p + 32, true);
      var offset = dv.getUint32(p + 42, true);
      if (p + 46 + nlen > end) throw ZipError('broken', 'is damaged (its list of contents is broken)');
      var name = utf8(bytes.subarray(p + 46, p + 46 + nlen));
      p += 46 + nlen + xlen + clen;
      if (flags & 1) throw ZipError('encrypted', 'is protected with a password');
      if (csize === 0xffffffff || usize === 0xffffffff || offset === 0xffffffff) throw ZipError('unsupported', 'is a very large (ZIP64) archive, which is not supported');
      if (name.endsWith('/')) continue;
      declared += usize;
      if (declared > maxTotal) throw ZipError('too-large', 'would unpack to more than ' + Math.round(maxTotal / 1048576) + ' MB');
      if (!entries[name]) {
        entries[name] = { method: method, crc: crc, csize: csize, usize: usize, offset: offset };
        names.push(name);
      }
    }
    var used = 0;

    function dataOf(e) {
      var o = e.offset;
      if (o + 30 > bytes.length || dv.getUint32(o, true) !== 0x04034b50) throw ZipError('broken', 'is damaged (a part is missing)');
      var start = o + 30 + dv.getUint16(o + 26, true) + dv.getUint16(o + 28, true);
      if (start + e.csize > bytes.length) throw ZipError('broken', 'is damaged (a part is cut short)');
      return bytes.subarray(start, start + e.csize);
    }

    function read(name) {
      return new Promise(function (resolve) {
        var e = entries[name];
        if (!e) throw ZipError('broken', 'is missing a part (' + name + ')');
        var data = dataOf(e);
        // The budget for this entry: its declared size, and what is left.
        var limit = Math.min(e.usize, maxTotal - used);
        var check = function (out) {
          if (out.length !== e.usize || crc32(out) !== e.crc) throw ZipError('broken', 'is damaged (a part fails its check)');
          used += out.length;
          return out;
        };
        if (e.method === 0) { resolve(check(data.slice())); return; }
        if (e.method !== 8) throw ZipError('unsupported', 'uses a kind of compression that is not supported');
        resolve(inflate(data, limit).then(check));
      });
    }

    return {
      names: names,
      has: function (name) { return Object.prototype.hasOwnProperty.call(entries, name); },
      read: read,
      readText: function (name) { return read(name).then(utf8); }
    };
  }

  // Inflates raw deflate data, stopping as soon as the output passes limit.
  function inflate(data, limit) {
    var ds = new DecompressionStream('deflate-raw');
    var writer = ds.writable.getWriter();
    writer.write(data).catch(function () { /* reported by the reader */ });
    writer.close().catch(function () { /* reported by the reader */ });
    var reader = ds.readable.getReader();
    var chunks = [];
    var total = 0;
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) return join(chunks, total);
        total += r.value.length;
        if (total > limit) {
          reader.cancel().catch(function () { /* stopping anyway */ });
          throw ZipError('too-large', 'unpacks to more than it says (a ZIP bomb?)');
        }
        chunks.push(r.value);
        return pump();
      }, function (err) {
        if (err && err.reason) throw err;
        throw ZipError('broken', 'is damaged (a part cannot be unpacked)');
      });
    }
    return pump();
  }

  function join(chunks, total) {
    var out = new Uint8Array(total);
    var at = 0;
    for (var i = 0; i < chunks.length; i++) { out.set(chunks[i], at); at += chunks[i].length; }
    return out;
  }

  return { open: open, isZip: isZip, crc32: crc32, MAX_ENTRIES: MAX_ENTRIES, MAX_TOTAL: MAX_TOTAL };
}));
