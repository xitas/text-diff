'use strict';
const test = require('node:test');
const { run } = require('./settings-fuzz.js');

test('Settings survive 200,000 generated inputs', { timeout: 120000 }, () => {
  for (let seed = 1; seed <= 4; seed++) run(50000, seed);
});
