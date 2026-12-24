'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const Jobs = require('../../assets/js/jobs.js');
const Diff = require('../../assets/js/diff.js');
const { rng } = require('../helpers/random.js');
const { text, mutate, check } = require('../helpers/texts.js');

test('request and reply messages are checked', () => {
  const r = Jobs.request(3, 'a', 'b', { ignoreCase: true });
  assert.deepEqual(r, { type: 'compare', id: 3, a: 'a', b: 'b', options: { ignoreCase: true } });
  assert.ok(Jobs.isRequest(r));
  assert.ok(Jobs.isRequest({ type: 'cancel', id: 3 }));
  for (const bad of [null, 'compare', {}, { type: 'compare', id: '3', a: '', b: '' }, { type: 'compare', id: 1, a: 1, b: '' }, { type: 'eval', id: 1 }]) {
    assert.equal(Jobs.isRequest(bad), false, JSON.stringify(bad));
  }
  assert.ok(Jobs.isReply({ type: 'ready' }));
  assert.ok(Jobs.isReply({ type: 'result', id: 1, result: {} }));
  assert.equal(Jobs.isReply({ type: 'result' }), false);
  assert.equal(Jobs.isReply({ type: 'other', id: 1 }), false);
});

test('ids: the newest comparison wins, and cancel drops it', () => {
  const t = Jobs.tracker();
  const one = t.next();
  const two = t.next();
  assert.ok(two > one);
  assert.equal(t.accepts({ type: 'result', id: one }), false, 'an older result is ignored');
  assert.equal(t.accepts({ type: 'progress', id: two }), true);
  assert.equal(t.accepts({ type: 'ready' }), false);
  t.cancel();
  assert.equal(t.accepts({ type: 'result', id: two }), false, 'a cancelled result is ignored');
  const three = t.next();
  t.done(three);
  assert.equal(t.accepts({ type: 'result', id: three }), false, 'a finished id takes nothing more');
});

// A scheduler that runs tasks only when asked, to control interleaving.
function manual() {
  const queue = [];
  return { schedule: (fn) => queue.push(fn), run: () => { while (queue.length) queue.shift()(); }, one: () => queue.shift()(), get size() { return queue.length; } };
}

test('serve answers with progress and a result that passes the main check', () => {
  const r = rng(3);
  const a = text(r, 400);
  const b = mutate(r, a, 40);
  const sent = [];
  const s = manual();
  const onMessage = Jobs.serve(Diff, (m) => sent.push(m), s.schedule, 0);
  onMessage(Jobs.request(1, a, b, {}));
  s.run();
  assert.deepEqual(sent[0], { type: 'progress', id: 1, phase: 'lines', done: 0, total: 0 });
  assert.ok(sent.some((m) => m.type === 'progress' && m.phase === 'details'));
  const last = sent[sent.length - 1];
  assert.equal(last.type, 'result');
  assert.equal(last.id, 1);
  check(a, b, last.result);
});

test('serve drops an older job when a newer one arrives, and stops on cancel', () => {
  const r = rng(4);
  const a = text(r, 300);
  const b = mutate(r, a, 30);
  const sent = [];
  const s = manual();
  const onMessage = Jobs.serve(Diff, (m) => sent.push(m), s.schedule, 0);
  onMessage(Jobs.request(1, a, b, {}));
  s.one(); // job 1 starts and does its first slice
  onMessage(Jobs.request(2, 'x\n', 'y\n', {}));
  s.run();
  const results = sent.filter((m) => m.type === 'result');
  assert.deepEqual(results.map((m) => m.id), [2], 'only the newer job finishes');
  sent.length = 0;
  onMessage(Jobs.request(3, a, b, {}));
  onMessage({ type: 'cancel', id: 3 });
  s.run();
  assert.equal(sent.filter((m) => m.type === 'result').length, 0);
  onMessage({ type: 'nonsense' });
  assert.equal(s.size, 0, 'bad messages are ignored');
});

test('serve reports errors instead of throwing', () => {
  const sent = [];
  const s = manual();
  const broken = { start() { throw new Error('boom'); } };
  Jobs.serve(broken, (m) => sent.push(m), s.schedule, 10)(Jobs.request(5, 'a', 'b'));
  s.run();
  assert.deepEqual(sent[sent.length - 1], { type: 'error', id: 5, message: 'boom' });
});

test('the worker script loads the engine and answers like serve', async () => {
  const dir = path.join(__dirname, '..', '..', 'assets', 'js');
  const posted = [];
  const timers = [];
  const sandbox = {
    postMessage: (m) => posted.push(m),
    setTimeout: (fn) => timers.push(fn),
    importScripts: (...files) => {
      for (const f of files) vm.runInContext(fs.readFileSync(path.join(dir, f), 'utf8'), sandbox, { filename: f });
    },
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(dir, 'diff-worker.js'), 'utf8'), sandbox, { filename: 'diff-worker.js' });
  assert.equal(posted[0].type, 'ready');
  sandbox.onmessage({ data: { type: 'compare', id: 7, a: 'one\ntwo\n', b: 'one\n2\n', options: {} } });
  while (timers.length) timers.shift()();
  const result = posted.find((m) => m.type === 'result');
  assert.equal(result.id, 7);
  assert.equal(Array.from(result.result.ops, (op) => op.type).join(), 'equal,removed,added');
});

test('the Blob worker source, built from the loaded modules, serves the same results', () => {
  const mods = {
    DiffText: require('../../assets/js/diff-text.js'),
    DiffCore: require('../../assets/js/diff-core.js'),
    DiffInline: require('../../assets/js/diff-inline.js'),
    DiffMoves: require('../../assets/js/diff-moves.js'),
    Diff,
    Jobs,
  };
  const src = Jobs.workerSource(mods);
  const posted = [];
  const timers = [];
  const sandbox = { postMessage: (m) => posted.push(m), setTimeout: (fn) => timers.push(fn), Intl, TextDecoder };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(src, sandbox, { filename: 'blob-worker.js' });
  assert.equal(posted[0].type, 'ready');
  const r = rng(8);
  const a = text(r, 120);
  const b = mutate(r, a, 12);
  sandbox.onmessage({ data: { type: 'compare', id: 4, a, b, options: {} } });
  while (timers.length) timers.shift()();
  const result = posted.find((m) => m.type === 'result');
  assert.equal(result.id, 4);
  check(a, b, result.result);
  assert.deepEqual(JSON.parse(JSON.stringify(result.result.stats)), Diff.compare(a, b).stats);
  // It fetches nothing and loads no scripts: no importScripts in it.
  assert.ok(!/importScripts|fetch\(|XMLHttpRequest/.test(src));
});
