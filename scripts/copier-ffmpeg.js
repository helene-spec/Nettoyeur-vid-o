// Copie FFmpeg (version navigateur) dans public/vendor, pour que le site soit autonome :
// aucun fichier n'est chargé depuis un autre site.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const racine = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const vendor = path.join(racine, 'public', 'vendor');
const copies = [
  ['node_modules/@ffmpeg/ffmpeg/dist/esm', 'ffmpeg'],
  ['node_modules/@ffmpeg/core/dist/esm', 'core'],
];

fs.rmSync(vendor, { recursive: true, force: true });
for (const [source, dest] of copies) {
  const de = path.join(racine, source);
  if (!fs.existsSync(de)) {
    console.error(`Introuvable : ${source}. Lance « npm install ».`);
    process.exit(1);
  }
  fs.cpSync(de, path.join(vendor, dest), {
    recursive: true,
    filter: (f) => !f.endsWith('.d.ts') && !f.endsWith('.d.mts'),
  });
}
console.log('FFmpeg copié dans public/vendor');
