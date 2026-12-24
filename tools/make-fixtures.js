'use strict';
// Writes the document fixtures (Word, OpenDocument and refused files) to
// tests/fixtures/documents. The bytes are deterministic; a unit test checks
// that the committed files match what this script makes.
//
//   node tools/make-fixtures.js

const fs = require('node:fs');
const path = require('node:path');
const { fixtures } = require('../tests/helpers/doc-samples.js');

const OUT = path.join(__dirname, '..', 'tests', 'fixtures', 'documents');
fs.mkdirSync(OUT, { recursive: true });
for (const [name, bytes] of Object.entries(fixtures())) {
  fs.writeFileSync(path.join(OUT, name), bytes);
  console.log(`${name}  ${bytes.length} bytes`);
}
