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
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
    { name: 'firefox', use: { ...devices['Desktop Firefox'] } },
  ],
  webServer: {
    command: `node tools/serve.js ${PORT}`,
    url: `http://127.0.0.1:${PORT}/text-diff/`,
    reuseExistingServer: !CI,
    timeout: 20000,
  },
});
