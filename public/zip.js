// Fabrique un fichier ZIP dans le navigateur, sans compression (les vidéos sont déjà compressées).
// Les vidéos ne sont pas recopiées en mémoire : le ZIP final référence les fichiers existants.

const TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

// Empreinte CRC-32 d'un fichier, lue par morceaux
const empreintes = new WeakMap();
export async function crc32(blob) {
  if (empreintes.has(blob)) return empreintes.get(blob);
  let crc = 0xffffffff;
  const lecteur = blob.stream().getReader();
  for (;;) {
    const { done, value } = await lecteur.read();
    if (done) break;
    for (let i = 0; i < value.length; i++) crc = TABLE[(crc ^ value[i]) & 0xff] ^ (crc >>> 8);
  }
  const res = (crc ^ 0xffffffff) >>> 0;
  empreintes.set(blob, res);
  return res;
}

export const LIMITE_ZIP = 0xffffffff; // 4 Go : au-delà, il faudrait le format ZIP64

function dateDos(d) {
  return {
    heure: (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1),
    jour: ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

// fichiers : [{ nom, blob }] → Blob du ZIP
export async function creerZip(fichiers) {
  const total = fichiers.reduce((s, f) => s + f.blob.size + 100 + f.nom.length * 3, 0);
  if (total >= LIMITE_ZIP) throw new Error('trop_gros');
  const { heure, jour } = dateDos(new Date());
  const enc = new TextEncoder();
  const parts = [];
  const central = [];
  let position = 0;
  for (const { nom, blob } of fichiers) {
    const n = enc.encode(nom);
    const crc = await crc32(blob);
    const entete = new DataView(new ArrayBuffer(30));
    entete.setUint32(0, 0x04034b50, true);
    entete.setUint16(4, 20, true);
    entete.setUint16(6, 0x0800, true); // noms en UTF-8
    entete.setUint16(8, 0, true); // sans compression
    entete.setUint16(10, heure, true);
    entete.setUint16(12, jour, true);
    entete.setUint32(14, crc, true);
    entete.setUint32(18, blob.size, true);
    entete.setUint32(22, blob.size, true);
    entete.setUint16(26, n.length, true);
    parts.push(entete, n, blob);

    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true);
    c.setUint16(4, 20, true);
    c.setUint16(6, 20, true);
    c.setUint16(8, 0x0800, true);
    c.setUint16(10, 0, true);
    c.setUint16(12, heure, true);
    c.setUint16(14, jour, true);
    c.setUint32(16, crc, true);
    c.setUint32(20, blob.size, true);
    c.setUint32(24, blob.size, true);
    c.setUint16(28, n.length, true);
    c.setUint32(42, position, true);
    central.push(c, n);
    position += 30 + n.length + blob.size;
  }
  const tailleCentral = central.reduce((s, p) => s + p.byteLength, 0);
  const fin = new DataView(new ArrayBuffer(22));
  fin.setUint32(0, 0x06054b50, true);
  fin.setUint16(8, fichiers.length, true);
  fin.setUint16(10, fichiers.length, true);
  fin.setUint32(12, tailleCentral, true);
  fin.setUint32(16, position, true);
  return new Blob([...parts, ...central, fin], { type: 'application/zip' });
}
