'use strict';
// Local static server that mimics GitHub Pages for this project:
// the site lives under /text-diff/, paths are case-sensitive even on
// Windows, directories serve index.html, and nothing outside the repo
// (or any dotfile, node_modules or test output) is ever served.
//
//   node tools/serve.js [port]      default port 8173, or $PORT

const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');

const BASE = '/text-diff/';
const ROOT = path.join(__dirname, '..');
const HIDDEN = new Set(['node_modules', 'scratch', 'screenshots', 'test-results', 'CLAUDE.md']);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
  '.pdf': 'application/pdf',
  '.wasm': 'application/wasm',
};

// Returns the absolute file path for a URL path, or null when it must 404.
// Each segment must exist with exactly this case, as on GitHub Pages.
function resolvePath(root, urlPath) {
  if (typeof urlPath !== 'string' || !urlPath.startsWith(BASE)) return null;
  let rel;
  try {
    rel = decodeURIComponent(urlPath.slice(BASE.length));
  } catch {
    return null;
  }
  if (rel.includes('\0') || rel.includes('\\')) return null;
  const segments = rel.split('/');
  if (segments[segments.length - 1] === '') segments[segments.length - 1] = 'index.html';
  let current = root;
  for (const seg of segments) {
    if (seg === '' || seg === '.' || seg === '..' || seg.startsWith('.') || HIDDEN.has(seg)) return null;
    let names;
    try {
      names = fs.readdirSync(current);
    } catch {
      return null;
    }
    if (!names.includes(seg)) return null;
    current = path.join(current, seg);
  }
  let stat;
  try {
    stat = fs.statSync(current);
  } catch {
    return null;
  }
  return stat.isFile() ? current : stat.isDirectory() ? { dir: current } : null;
}

function createServer(root = ROOT) {
  return http.createServer((req, res) => {
    const send = (code, body, headers = {}) => {
      res.writeHead(code, { 'Content-Type': 'text/plain; charset=utf-8', ...headers });
      res.end(req.method === 'HEAD' ? undefined : body);
    };
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(405, 'Method not allowed\n', { Allow: 'GET, HEAD' });
    const urlPath = (req.url || '').split(/[?#]/)[0];
    if (urlPath === '/' || urlPath === BASE.slice(0, -1)) return send(301, '', { Location: BASE });
    const found = resolvePath(root, urlPath);
    if (!found) return send(404, 'Not found\n');
    if (typeof found === 'object') return send(301, '', { Location: urlPath + '/' });
    const type = TYPES[path.extname(found).toLowerCase()] || 'application/octet-stream';
    fs.readFile(found, (err, data) => {
      if (err) return send(404, 'Not found\n');
      // Test hook: with the cookie text-diff-test-sw=<revision>, sw.js comes
      // with that revision, so a browser test sees a new version of the
      // service worker through the browser's own update check.
      const rev = /(?:^|;\s*)text-diff-test-sw=([a-z0-9]+)/.exec(req.headers.cookie || '');
      if (rev && urlPath === `${BASE}sw.js`) data = Buffer.from(data.toString('utf8').replace("var REVISION = 'r1';", `var REVISION = '${rev[1]}';`));
      send(200, data, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    });
  });
}

module.exports = { createServer, resolvePath, BASE };

if (require.main === module) {
  const port = Number(process.argv[2] || process.env.PORT || 8173);
  createServer().listen(port, '127.0.0.1', () => {
    console.log(`Serving on http://127.0.0.1:${port}${BASE}`);
  });
}
