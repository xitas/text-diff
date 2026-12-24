'use strict';
// Time to first result and scrolling smoothness for the benchmark inputs,
// in Playwright's own Chromium and Firefox, side by side view.
//
//   node tools/perf.js

const { chromium, firefox } = require('@playwright/test');
const { createServer, BASE } = require('./serve.js');
const B = require('../tests/helpers/bench-texts.js');
const { timeToFirstResult, scrollSmoothness } = require('../tests/helpers/perf-page.js');

const INPUTS = [
  ['50-page document', B.document50],
  ['10,000-line file, many changes', B.code10k],
  ['100,000-line file, few changes', B.large100k],
  ['two different 10,000-line texts', B.different10k],
];

(async () => {
  const server = createServer();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${server.address().port}${BASE}`;
  const rows = [];
  try {
    for (const [name, engine] of [['chromium', chromium], ['firefox', firefox]]) {
      const browser = await engine.launch();
      try {
        for (const [label, make] of INPUTS) {
          const page = await browser.newPage({ viewport: { width: 1280, height: 900 } });
          await page.goto(url);
          const { a, b } = make();
          const first = await timeToFirstResult(page, a, b);
          const s = await scrollSmoothness(page);
          rows.push([name, label, first.toFixed(0), s.avg.toFixed(1), s.p95.toFixed(1), s.worst.toFixed(1), String(s.slow), String(s.live)]);
          await page.close();
        }
      } finally {
        await browser.close();
      }
    }
  } finally {
    server.close();
  }
  const head = ['browser', 'input', 'first result ms', 'frame avg ms', 'frame p95 ms', 'worst ms', 'frames > 50 ms', 'rows in page'];
  const widths = head.map((h, i) => Math.max(h.length, ...rows.map((r) => r[i].length)));
  const line = (r) => r.map((c, i) => c.padEnd(widths[i])).join('  ');
  console.log(line(head));
  for (const r of rows) console.log(line(r));
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
