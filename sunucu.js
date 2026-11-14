// Basit yerel sunucu (bağımlılık yok, Node yeterli)
// Çalıştır:  node sunucu.js   ->  http://localhost:8080
const http = require('http');
const fs = require('fs');
const path = require('path');

const KOK = __dirname;
const PORT = process.env.PORT || 8080;

const TIPLER = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

http.createServer((req, res) => {
  let istekYolu = decodeURIComponent((req.url || '/').split('?')[0]);
  if (istekYolu === '/') istekYolu = '/index.html';

  const tam = path.normalize(path.join(KOK, istekYolu));
  if (!tam.startsWith(KOK)) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('Yasak');
  }

  fs.readFile(tam, (err, veri) => {
    if (err) {
      res.writeHead(404, { 'Content-Type': 'text/html; charset=utf-8' });
      return res.end(`<body style="font-family:sans-serif;padding:24px">
        <h2>404 - Dosya bulunamadı</h2>
        <p><code>${istekYolu}</code></p>
        <p>Bu sayfayı henüz oluşturmadın. <a href="/">Ana sayfaya dön</a></p>
      </body>`);
    }
    res.writeHead(200, {
      'Content-Type': TIPLER[path.extname(tam).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'no-cache'
    });
    res.end(veri);
  });
}).listen(PORT, () => {
  console.log(`Sunucu hazır: http://localhost:${PORT}`);
});
