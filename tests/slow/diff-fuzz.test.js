'use strict';
const test = require('node:test');
const { run } = require('./diff-fuzz.js');

test('the diff engine survives 20,000 random pairs with every check holding', { timeout: 120000 }, () => {
  for (let seed = 1; seed <= 4; seed++) run(5000, seed);
});
