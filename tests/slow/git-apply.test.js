'use strict';
// The key patch test: real git apply, on many random pairs (CRLF, missing
// final newlines, empty files, Unicode), turns the first text into exactly
// the second. Plus a fuzz test of the patch writer with a strict applier.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const Patch = require('../../assets/js/patch.js');
const { applyPatch } = require('../helpers/apply-patch.js');
const { rng, pick, int } = require('../helpers/random.js');
const { text, mutate } = require('../helpers/texts.js');

const GIT = ['-c', 'core.autocrlf=false', '-c', 'core.safecrlf=false', '-c', 'core.whitespace=-trailing-space,-space-before-tab,-indent-with-non-tab,-cr-at-eol'];

function gitApply(dir, patchFile, extra = []) {
  execFileSync('git', [...GIT, 'apply', '--whitespace=nowarn', ...extra, patchFile], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'] });
}

// A random pair covering the edge cases.
function pair(r, i) {
  const kind = i % 10;
  let a;
  if (kind === 0) a = '';
  else a = text(r, int(r, 1, 60), { mixed: r() < 0.3, eol: r() < 0.3 ? '\r\n' : undefined });
  let b = kind === 1 ? '' : mutate(r, a, int(r, 1, 12));
  if (r() < 0.2) b = b.replace(/\r?\n$/, ''); // drop the final newline
  if (r() < 0.1) b += pick(r, ['👍🏽', 'caf\u00e9', 'cafe\u0301', '\u4e2d\u6587', '\u0430']);
  return { a, b };
}

function tempDir() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'text-diff-git-'));
}

test('git apply turns text A into text B for 600 random pairs (one patch of many files)', { timeout: 120000 }, () => {
  const r = rng(2026);
  const dir = tempDir();
  try {
    const cases = [];
    let all = '';
    for (let i = 0; i < 600; i++) {
      const { a, b } = pair(r, i);
      if (a === b) continue;
      const name = `case-${i}.txt`;
      fs.writeFileSync(path.join(dir, name), a, 'utf8');
      all += Patch.unified(a, b, { nameA: name, nameB: name, context: pick(r, [3, 5, 10]) });
      cases.push({ name, a, b });
    }
    fs.writeFileSync(path.join(dir, 'all.patch'), all, 'utf8');
    gitApply(dir, 'all.patch');
    for (const c of cases) {
      const got = fs.existsSync(path.join(dir, c.name)) ? fs.readFileSync(path.join(dir, c.name), 'utf8') : '';
      assert.equal(got, c.b, `${c.name}: ${JSON.stringify(c)}`);
    }
    assert.ok(cases.length > 500);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('git apply with typed-text headers (a and b), zero context, and empty files', { timeout: 120000 }, () => {
  const r = rng(7);
  const special = [
    ['', 'new file\ncontent\n'],
    ['only line', ''],
    ['', 'no newline'],
    ['x\r\ny\r\n', 'x\r\nY\r\n'],
    ['a\nb', 'a\nb\n'],
    ['caf\u00e9\n', 'cafe\u0301\n'],
  ];
  for (let i = 0; i < 40; i++) special.push([pair(r, i + 2).a, pair(r, i + 2).b]);
  for (const [a, b] of special) {
    if (a === b) continue;
    for (const context of [3, 0]) {
      const dir = tempDir();
      try {
        // Typed texts: "--- a" / "+++ b"; git patches the file named b.
        fs.writeFileSync(path.join(dir, 'b'), a, 'utf8');
        fs.writeFileSync(path.join(dir, 'p.patch'), Patch.unified(a, b, { context }), 'utf8');
        gitApply(dir, 'p.patch', context === 0 ? ['--unidiff-zero'] : []);
        const got = fs.existsSync(path.join(dir, 'b')) ? fs.readFileSync(path.join(dir, 'b'), 'utf8') : '';
        assert.equal(got, b, JSON.stringify({ a, b, context }));
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  }
});

test('fuzz: 20,000 random pairs apply exactly with a strict applier', { timeout: 120000 }, () => {
  const r = rng(99);
  for (let i = 0; i < 20000; i++) {
    const { a, b } = pair(r, i);
    const context = pick(r, [0, 3, 5, 10]);
    const p = Patch.unified(a, b, { context });
    if (a === b) { assert.equal(p, ''); continue; }
    assert.equal(applyPatch(a, p), b, `case ${i}`);
  }
});
