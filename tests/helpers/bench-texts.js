'use strict';
// Generators for the benchmark inputs (deterministic from a seed).
const { rng, int, pick } = require('./random.js');

function vocabulary(r, n) {
  const letters = 'abcdefghijklmnopqrstuvwxyzéèàüöß';
  const out = [];
  for (let i = 0; i < n; i++) {
    let w = '';
    const len = int(r, 2, 10);
    for (let k = 0; k < len; k++) w += letters[Math.floor(r() * letters.length)];
    out.push(w);
  }
  return out;
}

function sentence(r, vocab, words) {
  const w = [];
  for (let i = 0; i < words; i++) w.push(pick(r, vocab));
  w[0] = w[0][0].toUpperCase() + w[0].slice(1);
  return w.join(' ') + pick(r, ['.', '.', '.', '!', '?']);
}

// About 2,000 paragraphs and 25,000 words, one paragraph per line, with
// scattered edits: words changed, typos, paragraphs added and removed, and
// a block of paragraphs moved.
function document50(seed = 1) {
  const r = rng(seed);
  const vocab = vocabulary(r, 3000);
  const paras = [];
  for (let i = 0; i < 2000; i++) paras.push(sentence(r, vocab, int(r, 6, 19)));
  const a = paras.join('\n') + '\n';
  const b = paras.slice();
  for (let e = 0; e < 80; e++) {
    const at = int(r, 0, b.length - 1);
    const kind = e % 4;
    if (kind === 0) {
      const w = b[at].split(' ');
      w[int(r, 0, w.length - 1)] = pick(r, vocab);
      b[at] = w.join(' ');
    } else if (kind === 1) {
      const i = int(r, 0, b[at].length - 2);
      b[at] = b[at].slice(0, i) + 'x' + b[at].slice(i + 1);
    } else if (kind === 2) {
      b.splice(at, 0, sentence(r, vocab, int(r, 6, 19)));
    } else {
      b.splice(at, 1);
    }
  }
  const block = b.splice(300, 4);
  b.splice(1500, 0, ...block);
  const words = a.split(/\s+/).filter(Boolean).length;
  return { a, b: b.join('\n') + '\n', words, paragraphs: paras.length };
}

// A 10,000-line code-like file with many small changes.
function code10k(seed = 2) {
  const r = rng(seed);
  const lines = [];
  for (let i = 0; i < 10000; i++) {
    const kind = i % 7;
    if (kind === 6) lines.push('}');
    else if (kind === 5) lines.push('');
    else lines.push(`${'  '.repeat(int(r, 0, 3))}const v${i} = compute(v${int(r, 0, i)}, "${pick(r, ['a', 'b', 'c'])}${i}");`);
  }
  const a = lines.join('\n') + '\n';
  const b = lines.slice();
  for (let e = 0; e < 1200; e++) {
    const at = int(r, 0, b.length - 1);
    const kind = int(r, 0, 9);
    if (kind < 7) b[at] = b[at].replace(/compute/, 'calc').replace(/"(.)/, '"z');
    else if (kind === 7) b.splice(at, 0, `  log(${at});`);
    else if (kind === 8) b.splice(at, 1);
    else b[at] = b[at] + ' // note';
  }
  return { a, b: b.join('\n') + '\n' };
}

// A 100,000-line file with a few changes.
function large100k(seed = 3) {
  const r = rng(seed);
  const lines = [];
  for (let i = 0; i < 100000; i++) lines.push(`row ${i}: ${int(r, 0, 1e9)} ${pick(r, ['alpha', 'beta', 'gamma'])}`);
  const a = lines.join('\n') + '\n';
  const b = lines.slice();
  for (let e = 0; e < 10; e++) {
    const at = int(r, 0, b.length - 1);
    if (e % 3 === 0) b.splice(at, 0, 'inserted line ' + e);
    else if (e % 3 === 1) b.splice(at, 1);
    else b[at] = b[at] + ' changed';
  }
  return { a, b: b.join('\n') + '\n' };
}

// Two completely different 10,000-line texts.
function different10k(seed = 4) {
  const r = rng(seed);
  const make = (tag) => {
    const out = [];
    for (let i = 0; i < 10000; i++) out.push(`${tag} ${i} ${int(r, 0, 1e9)} ${int(r, 0, 1e9)}`);
    return out.join('\n') + '\n';
  };
  return { a: make('left'), b: make('right') };
}

// Two very different 10,000-line texts that still share their trivial
// lines (blank lines and braces): too costly to align exactly, so the
// engine falls back and marks the result approximate.
function differentShared10k(seed = 5) {
  const r = rng(seed);
  const make = (tag) => {
    const out = [];
    for (let i = 0; i < 10000; i++) {
      out.push(i % 4 === 3 ? pick(r, ['', '}', '{']) : `${tag} ${i} ${int(r, 0, 1e9)}`);
    }
    return out.join('\n') + '\n';
  };
  return { a: make('left'), b: make('right') };
}

module.exports = { document50, code10k, large100k, different10k, differentShared10k };
