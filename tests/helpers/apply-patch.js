'use strict';
// A strict unified-diff applier for fast unit tests (real git apply runs
// in test:slow). Every context and removed line must match exactly at the
// line numbers the hunk header gives; anything else throws.

function splitLines(text) {
  return text.split(/(?<=\n)/).filter((x) => x !== '');
}

function applyPatch(original, patch) {
  const src = splitLines(original);
  const lines = patch.split('\n');
  if (lines[lines.length - 1] === '') lines.pop();
  let i = 0;
  if (!/^--- /.test(lines[i++] || '') || !/^\+\+\+ /.test(lines[i++] || '')) throw new Error('missing headers');
  const out = [];
  let pos = 0; // next unread line of the original
  while (i < lines.length) {
    const m = /^@@ -(\d+)(?:,(\d+))? \+(\d+)(?:,(\d+))? @@$/.exec(lines[i++]);
    if (!m) throw new Error(`bad hunk header: ${lines[i - 1]}`);
    const oldStart = Number(m[1]);
    const oldCount = m[2] === undefined ? 1 : Number(m[2]);
    const newCount = m[4] === undefined ? 1 : Number(m[4]);
    const at = oldCount === 0 ? oldStart : oldStart - 1;
    if (at < pos) throw new Error('hunks overlap or go backwards');
    while (pos < at) out.push(src[pos++]);
    let seenOld = 0;
    let seenNew = 0;
    // Each entry: [kind, text with its \n]; "\ No newline" removes the \n.
    const body = [];
    while (i < lines.length && !lines[i].startsWith('@@')) {
      const l = lines[i++];
      if (l === '\\ No newline at end of file') {
        const last = body[body.length - 1];
        if (!last) throw new Error('no-newline marker without a line');
        last[1] = last[1].slice(0, -1);
        continue;
      }
      body.push([l[0], l.slice(1) + '\n']);
    }
    for (const [kind, textLine] of body) {
      if (kind === ' ' || kind === '-') {
        if (src[pos] !== textLine) throw new Error(`line ${pos + 1} does not match: ${JSON.stringify(src[pos])} vs ${JSON.stringify(textLine)}`);
        pos++;
        seenOld++;
        if (kind === ' ') { out.push(textLine); seenNew++; }
      } else if (kind === '+') {
        out.push(textLine);
        seenNew++;
      } else {
        throw new Error(`bad line kind ${JSON.stringify(kind)}`);
      }
    }
    if (seenOld !== oldCount || seenNew !== newCount) throw new Error('hunk counts do not match its header');
  }
  while (pos < src.length) out.push(src[pos++]);
  return out.join('');
}

module.exports = { applyPatch };
