/* TextFiles: reads the bytes of a text file. Pure: no DOM, tested in Node.
 *
 * decode(bytes) returns either
 *   { ok: true, text, encoding, bom, unreadable, note }
 * or
 *   { ok: false, reason: 'binary' | 'too-large', message }.
 *
 * Encodings, in order:
 * - a UTF-8 byte order mark: UTF-8;
 * - a UTF-16 byte order mark (FF FE or FE FF): UTF-16 LE or BE;
 * - no mark but every other byte zero, like plain ASCII stored in UTF-16:
 *   UTF-16 without a byte order mark;
 * - valid UTF-8: UTF-8;
 * - otherwise Windows-1252, which reads every byte. One exception: a file
 *   that is clearly UTF-8 (at least as many valid multi-byte characters as
 *   broken bytes) is read as UTF-8 with the broken bytes counted, since
 *   Windows-1252 would garble every accented letter in it.
 * Nothing is replaced silently: `unreadable` counts characters that could
 * not be read (shown as U+FFFD), and `note` says so.
 *
 * Binary files (images, archives, programs, PDFs) are refused: known file
 * signatures, zero bytes outside UTF-16, or many control characters.
 * The byte order mark is not part of `text`; `bom` records it.
 * Exposes one global: TextFiles. */
(function (root, factory) {
  'use strict';
  var api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TextFiles = api;
}(this, function () {
  'use strict';

  var MAX_BYTES = 200 * 1024 * 1024;
  var SAMPLE = 64 * 1024; // bytes looked at to decide whether a file is binary

  // File signatures of common binary formats.
  var SIGNATURES = [
    [[0x89, 0x50, 0x4e, 0x47], 'a PNG image'],
    [[0xff, 0xd8, 0xff], 'a JPEG image'],
    [[0x47, 0x49, 0x46, 0x38], 'a GIF image'],
    [[0x52, 0x49, 0x46, 0x46], 'a RIFF file (image, sound or video)'],
    [[0x50, 0x4b, 0x03, 0x04], 'a ZIP archive (or a Word or OpenDocument file)'],
    [[0x50, 0x4b, 0x05, 0x06], 'a ZIP archive'],
    [[0x1f, 0x8b], 'a compressed (gzip) file'],
    [[0x42, 0x5a, 0x68], 'a compressed (bzip2) file'],
    [[0xfd, 0x37, 0x7a, 0x58, 0x5a, 0x00], 'a compressed (xz) file'],
    [[0x37, 0x7a, 0xbc, 0xaf, 0x27, 0x1c], 'a 7-Zip archive'],
    [[0x52, 0x61, 0x72, 0x21], 'a RAR archive'],
    [[0x25, 0x50, 0x44, 0x46, 0x2d], 'a PDF document'],
    [[0x7f, 0x45, 0x4c, 0x46], 'a program'],
    [[0x4d, 0x5a], 'a program'],
    [[0xcf, 0xfa, 0xed, 0xfe], 'a program'],
    [[0xca, 0xfe, 0xba, 0xbe], 'a program'],
    [[0x00, 0x61, 0x73, 0x6d], 'a WebAssembly program'],
    [[0xd0, 0xcf, 0x11, 0xe0], 'an old Microsoft Office file'],
    [[0x4f, 0x67, 0x67, 0x53], 'a sound or video file'],
    [[0x49, 0x44, 0x33], 'an MP3 sound file'],
    [[0x00, 0x00, 0x01, 0x00], 'an icon'],
    [[0x53, 0x51, 0x4c, 0x69, 0x74, 0x65], 'a database'],
  ];

  function startsWith(bytes, sig) {
    if (bytes.length < sig.length) return false;
    for (var i = 0; i < sig.length; i++) if (bytes[i] !== sig[i]) return false;
    return true;
  }

  function signatureOf(bytes) {
    for (var i = 0; i < SIGNATURES.length; i++) {
      if (startsWith(bytes, SIGNATURES[i][0])) return SIGNATURES[i][1];
    }
    // MP4/MOV/HEIC: "ftyp" at offset 4.
    if (bytes.length > 8 && bytes[4] === 0x66 && bytes[5] === 0x74 && bytes[6] === 0x79 && bytes[7] === 0x70) return 'a video or image file';
    return null;
  }

  // Likely UTF-16 without a byte order mark: zeros in every other byte.
  function utf16Guess(bytes) {
    var n = Math.min(bytes.length, SAMPLE) & ~1;
    if (n < 4) return null;
    var zeroEven = 0;
    var zeroOdd = 0;
    for (var i = 0; i < n; i += 2) {
      if (bytes[i] === 0) zeroEven++;
      if (bytes[i + 1] === 0) zeroOdd++;
    }
    var half = n / 2;
    if (zeroOdd > half * 0.9 && zeroEven < half * 0.1) return 'utf-16le';
    if (zeroEven > half * 0.9 && zeroOdd < half * 0.1) return 'utf-16be';
    return null;
  }

  // Zero bytes, or more than 1 in 10 control characters, mean binary.
  function looksBinary(bytes) {
    var n = Math.min(bytes.length, SAMPLE);
    var control = 0;
    for (var i = 0; i < n; i++) {
      var c = bytes[i];
      if (c === 0) return true;
      if (c < 0x20 && c !== 0x09 && c !== 0x0a && c !== 0x0d && c !== 0x0c && c !== 0x1b) control++;
    }
    return n > 0 && control / n > 0.1;
  }

  // Counts valid multi-byte UTF-8 sequences and bytes that are not.
  function utf8Stats(bytes) {
    var valid = 0;
    var broken = 0;
    var i = 0;
    var n = bytes.length;
    while (i < n) {
      var c = bytes[i];
      if (c < 0x80) { i++; continue; }
      var len = c >= 0xc2 && c <= 0xdf ? 2 : c >= 0xe0 && c <= 0xef ? 3 : c >= 0xf0 && c <= 0xf4 ? 4 : 0;
      var ok = len > 0 && i + len <= n;
      for (var k = 1; ok && k < len; k++) ok = (bytes[i + k] & 0xc0) === 0x80;
      if (ok && len === 3) {
        var c1 = bytes[i + 1];
        ok = !(c === 0xe0 && c1 < 0xa0) && !(c === 0xed && c1 > 0x9f); // overlong, surrogates
      }
      if (ok && len === 4) {
        var d1 = bytes[i + 1];
        ok = !(c === 0xf0 && d1 < 0x90) && !(c === 0xf4 && d1 > 0x8f);
      }
      if (ok) { valid++; i += len; } else { broken++; i++; }
    }
    return { valid: valid, broken: broken };
  }

  function countReplacement(text) {
    var n = 0;
    for (var i = text.indexOf('\ufffd'); i !== -1; i = text.indexOf('\ufffd', i + 1)) n++;
    return n;
  }

  function decodeWith(label, bytes, fatal) {
    return new TextDecoder(label, { fatal: !!fatal, ignoreBOM: true }).decode(bytes);
  }

  function result(text, encoding, bom, unreadable, note) {
    var notes = [];
    if (note) notes.push(note);
    if (unreadable) notes.push(unreadable + (unreadable === 1 ? ' character' : ' characters') + ' could not be read and ' + (unreadable === 1 ? 'is' : 'are') + ' shown as \ufffd.');
    return { ok: true, text: text, encoding: encoding, bom: bom, unreadable: unreadable, note: notes.join(' ') };
  }

  // Decodes a file's bytes (a Uint8Array).
  function decode(bytes) {
    if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes || []);
    if (bytes.length > MAX_BYTES) {
      return { ok: false, reason: 'too-large', message: 'is larger than 200 MB, which is more than can be compared here' };
    }
    // Byte order marks.
    if (startsWith(bytes, [0xef, 0xbb, 0xbf])) {
      var body = bytes.subarray(3);
      var t8 = decodeWith('utf-8', body, false);
      // Real U+FFFD characters in a file are rare; count against the fatal read.
      var bad8 = utf8Stats(body).broken;
      return result(t8, 'UTF-8', true, bad8, '');
    }
    if (startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff])) {
      var le = bytes[0] === 0xff;
      var t16 = decodeWith(le ? 'utf-16le' : 'utf-16be', bytes.subarray(2), false);
      var bad16 = countReplacement(t16) - countReplacement(safeFatal(le ? 'utf-16le' : 'utf-16be', bytes.subarray(2)));
      return result(t16, le ? 'UTF-16 LE' : 'UTF-16 BE', true, Math.max(0, bad16), '');
    }
    var sig = signatureOf(bytes);
    if (sig) return { ok: false, reason: 'binary', message: 'looks like ' + sig + ', not a text file' };
    var guess = utf16Guess(bytes);
    if (guess) {
      var tg = decodeWith(guess, bytes, false);
      return result(tg, guess === 'utf-16le' ? 'UTF-16 LE' : 'UTF-16 BE', false, 0,
        'Read as ' + (guess === 'utf-16le' ? 'UTF-16 LE' : 'UTF-16 BE') + ' without a byte order mark.');
    }
    if (looksBinary(bytes)) return { ok: false, reason: 'binary', message: 'looks like a binary file (an image, archive or program), not a text file' };
    try {
      return result(decodeWith('utf-8', bytes, true), 'UTF-8', false, 0, '');
    } catch (e) {
      var stats = utf8Stats(bytes);
      if (stats.valid > 0 && stats.valid >= stats.broken) {
        return result(decodeWith('utf-8', bytes, false), 'UTF-8', false, stats.broken,
          'Read as UTF-8, though some bytes are not valid UTF-8.');
      }
      return result(decodeWith('windows-1252', bytes, false), 'Windows-1252', false, 0,
        'Read as Windows-1252 because the file is not valid UTF-8.');
    }
  }

  // The fatal decode, or '' if it fails (for counting genuine U+FFFD).
  function safeFatal(label, bytes) {
    try { return decodeWith(label, bytes, true); } catch (e) { return ''; }
  }

  var LABELS = { 'UTF-8': 'utf-8', 'Windows-1252': 'windows-1252', 'UTF-16 LE': 'utf-16le', 'UTF-16 BE': 'utf-16be' };
  var ENCODINGS = Object.keys(LABELS);

  // Decodes the same bytes in a chosen encoding ("Reopen as"). A byte
  // order mark that matches the encoding is still left out of the text;
  // unreadable characters are still counted and noted.
  function decodeAs(bytes, encoding) {
    if (!(bytes instanceof Uint8Array)) bytes = new Uint8Array(bytes || []);
    var label = LABELS[encoding];
    if (!label) throw new Error('Unknown encoding: ' + encoding);
    var bom = false;
    var body = bytes;
    if (label === 'utf-8' && startsWith(bytes, [0xef, 0xbb, 0xbf])) { bom = true; body = bytes.subarray(3); }
    if (label === 'utf-16le' && startsWith(bytes, [0xff, 0xfe])) { bom = true; body = bytes.subarray(2); }
    if (label === 'utf-16be' && startsWith(bytes, [0xfe, 0xff])) { bom = true; body = bytes.subarray(2); }
    var text = decodeWith(label, body, false);
    var unreadable = 0;
    if (label === 'utf-8') unreadable = utf8Stats(body).broken;
    else if (label !== 'windows-1252') unreadable = Math.max(0, countReplacement(text) - countReplacement(safeFatal(label, body)));
    return result(text, encoding, bom, unreadable, 'Reopened as ' + encoding + '.');
  }

  // "12 KB", "3.4 MB": a file size for people.
  function formatSize(n) {
    if (n < 1000) return n + (n === 1 ? ' byte' : ' bytes');
    if (n < 1e6) return Math.round(n / 1000) + ' KB';
    if (n < 1e9) return (n / 1e6).toFixed(n < 1e7 ? 1 : 0) + ' MB';
    return (n / 1e9).toFixed(1) + ' GB';
  }

  return {
    decode: decode,
    decodeAs: decodeAs,
    ENCODINGS: ENCODINGS,
    formatSize: formatSize,
    MAX_BYTES: MAX_BYTES
  };
}));
