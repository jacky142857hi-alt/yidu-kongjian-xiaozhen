// Local dev server: serves public/ and mounts the same API handler as Vercel.
// Usage: npm install && npm start  -> http://localhost:3000
const http = require('http'); const fs = require('fs'); const path = require('path');
const handler = require('./api/app');
const PORT = process.env.PORT || 3000;
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const server = http.createServer(async (req, res) => {
  if (req.url.startsWith('/api/')) { // adapt Node http req to the handler's expectations
    req.body = undefined; return handler(req, res);
  }
  let p = req.url.split('?')[0]; if (p === '/') p = '/index.html';
  const file = path.join(__dirname, 'public', decodeURIComponent(p));
  if (!file.startsWith(path.join(__dirname, 'public'))) { res.statusCode = 403; return res.end('forbidden'); }
  if (!fs.existsSync(file) || fs.statSync(file).isDirectory()) { res.statusCode = 404; return res.end('not found'); }
  res.setHeader('Content-Type', MIME[path.extname(file)] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
server.listen(PORT, () => console.log('一度空间·科创小镇 standalone running at http://localhost:' + PORT));
