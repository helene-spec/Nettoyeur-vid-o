// Petit serveur pour utiliser le site sur ton ordinateur : npm start, puis http://localhost:8080
// (le site est fait de simples fichiers : en ligne, n'importe quel hébergement statique convient).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PUBLIC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const PORT = Number(process.env.PORT) || 8080;
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
};

http.createServer((req, res) => {
  let chemin;
  try {
    chemin = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  } catch {
    res.writeHead(400).end();
    return;
  }
  if (chemin.endsWith('/')) chemin += 'index.html';
  const fichier = path.join(PUBLIC, path.normalize(chemin));
  if (!fichier.startsWith(PUBLIC + path.sep) || !fs.existsSync(fichier) || !fs.statSync(fichier).isFile()) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Introuvable');
    return;
  }
  res.writeHead(200, {
    'Content-Type': TYPES[path.extname(fichier).toLowerCase()] || 'application/octet-stream',
    'X-Content-Type-Options': 'nosniff',
  });
  fs.createReadStream(fichier).pipe(res);
}).listen(PORT, () => {
  console.log(`Nettoyeur vidéo : http://localhost:${PORT}`);
});
