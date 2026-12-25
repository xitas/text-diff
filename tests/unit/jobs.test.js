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

// Asks a worker sandbox to read a Word file and a refused one.
async function extractIn(sandbox, posted) {
  const docx = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'documents', 'features.docx'));
  const old = fs.readFileSync(path.join(__dirname, '..', 'fixtures', 'documents', 'old.doc'));
  const inRealm = (buf) => { const b = vm.runInContext(`new Uint8Array(${buf.length})`, sandbox); b.set(buf); return b; };
  sandbox.onmessage({ data: { type: 'extract', xid: 1, bytes: inRealm(docx) } });
  sandbox.onmessage({ data: { type: 'extract', xid: 2, bytes: inRealm(old) } });
  for (let i = 0; i < 200 && posted.filter((m) => m.xid).length < 2; i++) await new Promise((r) => setTimeout(r, 5));
  const ok = posted.find((m) => m.xid === 1);
  assert.equal(ok.type, 'extracted');
  assert.equal(ok.doc.paragraphs[0].text, 'Service agreement');
  const no = posted.find((m) => m.xid === 2);
  assert.equal(no.type, 'extract-error');
  assert.match(no.message, /old Word file/);
}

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
    TextDecoder,
    DecompressionStream,
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(dir, 'diff-worker.js'), 'utf8'), sandbox, { filename: 'diff-worker.js' });
  assert.equal(posted[0].type, 'ready');
  // It also reads documents.
  await extractIn(sandbox, posted);
  sandbox.onmessage({ data: { type: 'compare', id: 7, a: 'one\ntwo\n', b: 'one\n2\n', options: {} } });
  while (timers.length) timers.shift()();
  const result = posted.find((m) => m.type === 'result');
  assert.equal(result.id, 7);
  assert.equal(Array.from(result.result.ops, (op) => op.type).join(), 'equal,removed,added');
});

test('the Blob worker source, built from the loaded modules, serves the same results', async () => {
  const mods = {
    DiffText: require('../../assets/js/diff-text.js'),
    DiffCore: require('../../assets/js/diff-core.js'),
    DiffInline: require('../../assets/js/diff-inline.js'),
    DiffMoves: require('../../assets/js/diff-moves.js'),
    Diff,
    Jobs,
    Xml: require('../../assets/js/xml.js'),
    Zip: require('../../assets/js/zip.js'),
    Docs: require('../../assets/js/docs.js'),
  };
  const src = Jobs.workerSource(mods);
  const posted = [];
  const timers = [];
  const sandbox = { postMessage: (m) => posted.push(m), setTimeout: (fn) => timers.push(fn), Intl, TextDecoder, DecompressionStream };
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
  // (Their names appear only in the list lockNetwork takes away.)
  assert.ok(!/importScripts\s*\(|\bfetch\s*\(|new XMLHttpRequest/.test(src));
  await extractIn(sandbox, posted);
});

test('lockNetwork takes every network and storage route away from a worker, for good', () => {
  // A worker-like scope: some routes on the scope, some on its prototype.
  const proto = { fetch() {}, importScripts() {}, caches: {}, indexedDB: {} };
  const scope = Object.create(proto);
  Object.assign(scope, { XMLHttpRequest: function X() {}, WebSocket: function W() {}, EventSource: function E() {}, Worker: function V() {}, postMessage() {} });
  assert.deepEqual(Jobs.lockNetwork(scope), []);
  for (const name of Jobs.NETWORK) {
    assert.equal(scope[name], undefined, name);
    assert.ok(!Object.prototype.hasOwnProperty.call(proto, name), `${name} gone from the prototype too`);
    assert.throws(() => { 'use strict'; scope[name] = () => {}; }, TypeError, `${name} can't be put back`);
  }
  assert.equal(typeof scope.postMessage, 'function', 'messages still work');
  assert.deepEqual(Jobs.NETWORK, ['fetch', 'XMLHttpRequest', 'WebSocket', 'WebSocketStream', 'EventSource', 'WebTransport', 'importScripts', 'Worker', 'SharedWorker', 'caches', 'indexedDB']);
});

test('both worker files lock themselves before taking work', () => {
  const dir = path.join(__dirname, '..', '..', 'assets', 'js');
  for (const file of ['diff-worker.js', 'pdf-worker.js']) {
    const src = fs.readFileSync(path.join(dir, file), 'utf8');
    const lock = src.indexOf('Jobs.lockNetwork(self);');
    assert.ok(lock > src.indexOf('importScripts('), `${file}: after loading its scripts`);
    assert.ok(lock < Math.max(src.indexOf('Jobs.serve('), src.indexOf('PdfText.serve(')), `${file}: before taking work`);
  }
  // A Blob worker keeps the page's policy, and locks itself as well.
  assert.match(Jobs.workerSource({ DiffText: { factory() {} }, DiffCore: { factory() {} }, DiffInline: { factory() {} }, DiffMoves: { factory() {} }, Diff: { factory() {} }, Jobs: { factory() {} }, Xml: { factory() {} }, Zip: { factory() {} }, Docs: { factory() {} } }), /Jobs\.lockNetwork\(self\);\nvar onMessage = Jobs\.serve/);
});
