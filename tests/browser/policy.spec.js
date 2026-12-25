'use strict';
// What can differ between the server and file://: loading, the policy and
// storage. Each runs both ways.
const http = require('node:http');
const { test, expect } = require('@playwright/test');
const { FILE_URL, watch, waitForStored } = require('./helpers.js');

// A trap server: any request that really leaves the page lands here.
let trap;
let trapHits = 0;
test.beforeAll(async () => {
  trap = http.createServer((req, res) => { trapHits++; res.writeHead(200, { 'Access-Control-Allow-Origin': '*' }); res.end('x'); });
  await new Promise((r) => trap.listen(0, '127.0.0.1', r));
});
test.afterAll(() => trap.close());

const WAYS = [['server', './'], ['file://', FILE_URL]];

for (const [way, url] of WAYS) {
  test.describe(`from ${way}`, () => {
    test('loads all four scripts with no console errors and no outside requests', async ({ page, baseURL }) => {
      const seen = watch(page);
      await page.goto(url);
      await expect(page.getByRole('button', { name: 'Compare' })).toBeVisible();
      expect(await page.evaluate(() => [typeof Settings, typeof Theme, typeof Diff, typeof App])).toEqual(['object', 'object', 'object', 'object']);
      // The manifest (for installing) is linked only when served.
      expect(await page.locator('link[rel="manifest"]').count()).toBe(way === 'server' ? 1 : 0);
      await page.getByRole('button', { name: 'Light theme' }).click();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await page.getByRole('button', { name: 'Compare' }).click();
      await expect(page.locator('#empty')).toHaveText('Results will appear here.');
      await page.locator('#text-a').fill('one\n');
      await page.locator('#text-b').fill('two\n');
      await page.getByRole('button', { name: 'Compare' }).click();
      await expect(page.locator('#summary')).toHaveText('1 added \u00b7 1 removed');
      // File URLs compare without case: Windows drive letters vary (E: / e:).
      const local = way === 'server' ? baseURL : FILE_URL.replace(/index\.html$/, '').toLowerCase();
      const norm = (r) => (way === 'server' ? r : r.toLowerCase());
      // blob: URLs are the page's own (the Blob worker), not outside requests.
      expect(seen.requests.filter((r) => !norm(r).startsWith(local) && !r.startsWith('blob:'))).toEqual([]);
      // Firefox reports no request events for file: loads.
      if (way === 'server') expect(seen.requests.length).toBeGreaterThanOrEqual(6);
      expect(seen.errors).toEqual([]);
    });

    test('the policy is enforced: no network, no injected scripts', async ({ page, browserName }) => {
      const finished = [];
      page.on('requestfinished', (r) => finished.push(r.url()));
      await page.goto(url);
      const trapURL = `http://127.0.0.1:${trap.address().port}/`;
      const before = trapHits;
      await page.evaluate(() => {
        window.__violations = [];
        document.addEventListener('securitypolicyviolation', (e) => window.__violations.push(e.effectiveDirective));
      });
      const outcome = await page.evaluate(async (trapURL) => {
        const tries = {};
        for (const [name, target] of [['remote', 'https://example.com/'], ['loopback', trapURL], ['same', location.href]]) {
          try { await fetch(target); tries[name] = 'allowed'; } catch { tries[name] = 'blocked'; }
        }
        try {
          const x = new XMLHttpRequest();
          x.open('GET', trapURL);
          x.send();
          await new Promise((r) => { x.onloadend = r; });
          tries.xhr = x.status === 0 ? 'blocked' : 'allowed';
        } catch { tries.xhr = 'blocked'; }
        const s = document.createElement('script');
        s.textContent = 'window.__injected = true;';
        document.head.appendChild(s);
        tries.inline = window.__injected ? 'allowed' : 'blocked';
        return tries;
      }, trapURL);
      // Firefox does not apply connect-src to file: URLs, so from file:// a
      // page there can still read local files. Nothing can leave the device:
      // every network request is still blocked.
      if (browserName === 'firefox' && way === 'file://') {
        test.info().annotations.push({ type: 'browser difference', description: 'Firefox allows file: fetches from file://' });
        delete outcome.same;
      } else {
        expect(outcome.same).toBe('blocked');
      }
      expect(outcome).toMatchObject({ remote: 'blocked', loopback: 'blocked', xhr: 'blocked', inline: 'blocked' });
      await expect.poll(() => page.evaluate(() => window.__violations)).toEqual(
        expect.arrayContaining(['connect-src', 'script-src-elem']));
      // Nothing actually left the page.
      expect(trapHits - before).toBe(0);
      expect(finished.filter((r) => !r.startsWith('blob:') && !r.startsWith(url === FILE_URL ? 'file:' : 'http://127.0.0.1:' + new URL(page.url()).port))).toEqual([]);
    });

    test('a Blob worker keeps the policy: it cannot make network requests', async ({ page }) => {
      await page.goto(url);
      const trapURL = `http://127.0.0.1:${trap.address().port}/`;
      const before = trapHits;
      const outcome = await page.evaluate((target) => new Promise((resolve) => {
        const src = `fetch(${JSON.stringify(target)}).then(() => postMessage('fetched'), () => postMessage('blocked'));`;
        const w = new Worker(URL.createObjectURL(new Blob([src], { type: 'text/javascript' })));
        w.onmessage = (e) => resolve(e.data);
        w.onerror = () => resolve('worker failed');
      }), trapURL);
      expect(outcome).toBe('blocked');
      expect(trapHits - before).toBe(0);
    });

    test('only settings are stored, under the text-diff. prefix', async ({ page }) => {
      await page.goto(url);
      await page.getByRole('textbox', { name: 'Original text' }).fill('private words');
      await page.getByRole('button', { name: 'Dark theme' }).click();
      await waitForStored(page, 'text-diff.theme', 'dark');
      await page.reload();
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      const stored = await page.evaluate(() => ({ local: { ...localStorage }, session: { ...sessionStorage } }));
      expect(stored).toEqual({ local: { 'text-diff.theme': 'dark' }, session: {} });
    });
  });
}
