'use strict';
// Keeps the Content-Security-Policy hash in index.html in step with its one
// inline script (the no-flash theme script in <head>).
//
//   node tools/csp-hash.js           update the hash in index.html
//   node tools/csp-hash.js --check   exit 1 if it is out of date

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const INDEX = path.join(__dirname, '..', 'index.html');

function inlineScripts(html) {
  const out = [];
  const re = /<script>([\s\S]*?)<\/script>/g;
  let m;
  while ((m = re.exec(html))) out.push(m[1]);
  return out;
}

function hashOf(source) {
  return "'sha256-" + crypto.createHash('sha256').update(source, 'utf8').digest('base64') + "'";
}

// Returns the HTML with the policy's script hashes replaced by the right ones.
function withHashes(html) {
  const hashes = inlineScripts(html).map(hashOf).join(' ');
  return html.replace(/(script-src 'self')( 'sha256-[A-Za-z0-9+/=]+')*/, `$1 ${hashes}`);
}

module.exports = { inlineScripts, hashOf, withHashes };

if (require.main === module) {
  const html = fs.readFileSync(INDEX, 'utf8');
  const next = withHashes(html);
  if (process.argv.includes('--check')) {
    if (next !== html) {
      console.error('The CSP hash in index.html is out of date: run node tools/csp-hash.js');
      process.exit(1);
    }
    console.log('CSP hash is up to date');
  } else {
    fs.writeFileSync(INDEX, next);
    console.log(next === html ? 'CSP hash already up to date' : 'Updated the CSP hash in index.html');
  }
}
