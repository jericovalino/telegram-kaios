/* Zero-dependency static server for local development of the KaiOS app.
 * Usage: node apps/kaios/serve.js [port]   (default 8080)
 * Then open http://localhost:8080 in a browser sized to 240x320.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

const root = __dirname;
const port = Number(process.argv[2] || 8080);

const MIME = {
  '.html': 'text/html',
  '.css': 'text/css',
  '.js': 'application/javascript',
  '.json': 'application/json',
  '.webapp': 'application/x-web-app-manifest+json',
  '.png': 'image/png',
  '.svg': 'image/svg+xml'
};

http
  .createServer((req, res) => {
    const urlPath = decodeURIComponent(req.url.split('?')[0]);
    let filePath = path.normalize(path.join(root, urlPath === '/' ? 'index.html' : urlPath));
    if (!filePath.startsWith(root)) {
      res.writeHead(403).end();
      return;
    }
    fs.readFile(filePath, (err, data) => {
      if (err) {
        res.writeHead(404).end('Not found');
        return;
      }
      res.writeHead(200, {
        'Content-Type': MIME[path.extname(filePath)] || 'application/octet-stream'
      });
      res.end(data);
    });
  })
  .listen(port, () => {
    console.log('KaiOS app dev server: http://localhost:' + port);
    console.log('Tip: use a 240x320 viewport. Keys: arrows, Enter, Esc=Back, [ = SoftLeft, ] = SoftRight');
  });
