'use strict';
// A pair with every kind of change: a moved block, a changed line with a
// typo, removed and added lines, a long line that wraps, and unchanged runs
// long enough to fold.
const L = (...x) => x.map((l) => l + '\n').join('');
const FN = ['function total(items) {', '  let sum = 0;', '  for (const x of items) sum += x;', '  return sum;', '}'];
const BODY = Array.from({ length: 30 }, (_, i) => `unchanged line number ${i + 1}`);
const LONG = 'This long paragraph keeps going so that it has to wrap onto several lines in the narrow phone layout '.repeat(3).trim();
const SAMPLE = {
  a: L('Title', ...FN, ...BODY.slice(0, 15), 'I recieve the mail every day', 'old line', LONG, ...BODY.slice(15)),
  b: L('Title', ...BODY.slice(0, 15), 'I receive the post every day', 'new line one', 'new line two', LONG + ' Added.', ...BODY.slice(15), ...FN),
};

module.exports = { SAMPLE, LONG };
