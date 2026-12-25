'use strict';
// Checks the CI workflow's limits and that its Playwright image matches the
// installed version, without a YAML parser (plain line checks).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const yml = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'test.yml'), 'utf8');
const lock = JSON.parse(fs.readFileSync(path.join(ROOT, 'package-lock.json'), 'utf8'));

// Splits the jobs: section into { name: text }.
function jobs() {
  const body = yml.slice(yml.indexOf('\njobs:\n') + 7);
  const out = {};
  for (const part of body.split(/\n(?=  [a-z][a-z0-9-]*:\n)/)) {
    const m = /^ {2}([a-z][a-z0-9-]*):\n/.exec(part.replace(/^\n/, ''));
    if (m) out[m[1]] = part;
  }
  return out;
}

test('runs on every push and pull request', () => {
  assert.match(yml, /^on:\n {2}push:\n {2}pull_request:\n/m);
});

test('the Playwright image matches the installed version', () => {
  const installed = lock.packages['node_modules/@playwright/test'].version;
  const images = [...yml.matchAll(/mcr\.microsoft\.com\/playwright:v([0-9.]+)-/g)].map((m) => m[1]);
  assert.deepEqual(images, [installed, installed], 'the slow and browser jobs');
});

test('unit tests on Node 22 and 24; browsers in parallel jobs', () => {
  const j = jobs();
  assert.deepEqual(Object.keys(j), ['unit', 'slow', 'browser', 'audit']);
  assert.match(j.unit, /node: \[22, 24\]/);
  assert.match(j.unit, /run: npm test\n/);
  assert.match(j.slow, /run: npm run test:slow\n/);
  assert.match(j.browser, /browser: \[chromium, firefox, webkit\]/);
  assert.match(j.browser, /run: npm run test:browser:\$\{\{ matrix\.browser \}\}\n/);
  assert.match(j.browser, /- if: matrix\.browser == 'chromium'\n {8}run: npm run test:a11y\n/);
  // The optional native canvas of pdfjs-dist is never needed.
  for (const name of ['unit', 'slow', 'browser']) assert.match(j[name], /run: npm ci --omit=optional\n/);
});

test('an audit fails on high or critical advisories (the vendored pdf.js too)', () => {
  assert.match(jobs().audit, /run: npm audit --omit=optional --audit-level=high\n/);
});

test('every job is under 5 minutes and every step has its own limit', () => {
  for (const [name, job] of Object.entries(jobs())) {
    const jobLimit = /^ {4}timeout-minutes: (\d+)$/m.exec(job);
    assert.ok(jobLimit && Number(jobLimit[1]) <= 5, `${name} job limit`);
    const steps = job.slice(job.indexOf('\n    steps:\n')).split(/\n {6}- /).slice(1);
    assert.ok(steps.length >= 3, name);
    for (const step of steps) {
      const limit = /\n {8}timeout-minutes: (\d+)/.exec('\n' + step);
      assert.ok(limit && Number(limit[1]) <= 4, `${name}: step "${step.split('\n')[0]}" has a limit`);
    }
  }
});

test('actions run on Node 24 and failures keep a trace for 14 days', () => {
  const uses = [...yml.matchAll(/uses: (actions\/[a-z-]+)@v(\d+)/g)];
  assert.ok(uses.length >= 5);
  for (const [, name, major] of uses) assert.ok(Number(major) >= 7, `${name}@v${major} runs on Node 24`);
  const upload = jobs().browser;
  assert.match(upload, /if: failure\(\)\n {8}uses: actions\/upload-artifact@v\d+/);
  assert.match(upload, /path: test-results\//);
  assert.match(upload, /retention-days: 14/);
  const config = fs.readFileSync(path.join(ROOT, 'playwright.config.js'), 'utf8');
  assert.match(config, /trace: 'retain-on-failure'/);
  assert.match(config, /screenshot: 'only-on-failure'/);
});
