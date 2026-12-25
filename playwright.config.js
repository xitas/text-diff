'use strict';
const { defineConfig, devices } = require('@playwright/test');

const PORT = Number(process.env.PORT || 8173);
const CI = !!process.env.CI;

module.exports = defineConfig({
  testDir: 'tests/browser',
  outputDir: 'test-results',
  fullyParallel: true,
  forbidOnly: CI,
  retries: 0,
  workers: CI ? 2 : undefined,
  timeout: 30000,
  expect: { timeout: 5000 },
  globalTimeout: 4 * 60 * 1000,
  reporter: CI ? [['list'], ['github']] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}/text-diff/`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    // The full suite in Chromium and Firefox; WebKit (Safari's engine) runs
    // a small smoke suite of its own, and only that.
    { name: 'chromium', use: { ...devices['Desktop Chrome'] }, testIgnore: /smoke\.spec\.js/ },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] }, testIgnore: /smoke\.spec\.js/ },
    { name: 'webkit', use: { ...devices['Desktop Safari'] }, testMatch: /smoke\.spec\.js/ },
  ],
  webServer: {
    command: `node tools/serve.js ${PORT}`,
    url: `http://127.0.0.1:${PORT}/text-diff/`,
    reuseExistingServer: !CI,
    timeout: 20000,
  },
});
