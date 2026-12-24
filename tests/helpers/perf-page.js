'use strict';
// Measurements that run inside the page (passed to page.evaluate).

// Loads both texts the way a paste does (large ones stay out of the text
// boxes), compares, and returns the milliseconds until the first rows have
// been painted.
async function timeToFirstResult(page, a, b) {
  await page.evaluate(([x, y]) => {
    App.setText('a', x);
    App.setText('b', y);
  }, [a, b]);
  return page.evaluate(async () => {
    const t0 = performance.now();
    document.getElementById('compare').click();
    // Large texts are compared in the worker: wait for the drawn result.
    await new Promise((resolve, reject) => {
      const check = () => {
        if (document.querySelector('#diff .row') && !App.busy()) requestAnimationFrame(() => resolve());
        else if (performance.now() - t0 > 60000) reject(new Error('no rows drawn'));
        else requestAnimationFrame(check);
      };
      check();
    });
    return performance.now() - t0;
  });
}

// Scrolls the results by `step` pixels every frame for `frames` frames and
// returns frame times: average, 95th percentile, worst, and how many frames
// took longer than 50 ms (visible stutter).
async function scrollSmoothness(page, frames = 120, step = 400) {
  return page.evaluate(async ([n, px]) => {
    const view = document.getElementById('diff');
    view.scrollTop = 0;
    await new Promise((r) => requestAnimationFrame(r));
    const times = [];
    let last = performance.now();
    for (let i = 0; i < n; i++) {
      view.scrollTop += px;
      await new Promise((r) => requestAnimationFrame(r));
      const t = performance.now();
      times.push(t - last);
      last = t;
    }
    const sorted = times.slice().sort((x, y) => x - y);
    const live = view.querySelectorAll('.row').length;
    return {
      avg: times.reduce((s, x) => s + x, 0) / times.length,
      p95: sorted[Math.floor(sorted.length * 0.95)],
      worst: sorted[sorted.length - 1],
      slow: times.filter((x) => x > 50).length,
      live,
    };
  }, [frames, step]);
}

module.exports = { timeToFirstResult, scrollSmoothness };
