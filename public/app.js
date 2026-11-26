// Nettoyeur vidéo : tout se passe dans le navigateur avec FFmpeg (version WebAssembly).
// Les vidéos ne sont jamais envoyées : elles sont lues sur place, nettoyées, puis proposées au téléchargement.
import { FFmpeg } from './vendor/ffmpeg/index.js';
import { creerZip } from './zip.js?v=dev';

const EXTENSIONS = ['mp4', 'mov', 'm4v', '3gp', 'mkv', 'webm', 'avi'];
const FASTSTART = ['mp4', 'mov', 'm4v', '3gp'];
const TAILLE_MAX = 1.5 * 1024 ** 3;

// Étiquettes écrites par les logiciels eux-mêmes, qui ne disent rien sur la personne
const INOFFENSIVES = new Set(['handler_name', 'vendor_id', 'duration', 'major_brand', 'minor_version', 'compatible_brands']);
const VALEURS_INOFFENSIVES = /^(VideoHandler|SoundHandler|SubtitleHandler|\[0\]\[0\]\[0\]\[0\]|Lavf)$/;

// Noms lisibles des métadonnées les plus courantes
const NOMS = [
  [/location|gps|iso6709/i, 'Position GPS'],
  [/(^|\.)make$/i, 'Marque'],
  [/(^|\.)model$/i, 'Modèle'],
  [/creation_?time|creationdate|(^|\.)date$/i, 'Date'],
  [/encoder|software|encoded_by/i, 'Logiciel'],
  [/^title$|\.title$/i, 'Titre'],
  [/comment|description/i, 'Commentaire'],
  [/artist|author|copyright/i, 'Auteur'],
];
const nomLisible = (cle) => NOMS.find(([re]) => re.test(cle))?.[1] || cle;

const $ = (id) => document.getElementById(id);
const depot = $('depot');
const liste = $('liste');
const etat = $('etat');
const modele = $('modele-video');

// ---------- FFmpeg ----------
let ffmpeg = null;
let chargement = null;
let journal = [];

function chargerFFmpeg() {
  if (!chargement) {
    ffmpeg = new FFmpeg();
    ffmpeg.on('log', ({ message }) => journal.push(message));
    chargement = ffmpeg
      .load({
        coreURL: new URL('./vendor/core/ffmpeg-core.js', import.meta.url).href,
        wasmURL: new URL('./vendor/core/ffmpeg-core.wasm', import.meta.url).href,
      })
      .then(() => ffmpeg.createDir('/entree'))
      .catch((err) => {
        chargement = null;
        throw err;
      });
  }
  return chargement;
}

// Après une erreur grave (mémoire pleine…), on repart d'un FFmpeg neuf
function redemarrerFFmpeg() {
  try { ffmpeg?.terminate(); } catch { /* déjà arrêté */ }
  ffmpeg = null;
  chargement = null;
}

async function executer(args) {
  journal = [];
  const code = await ffmpeg.exec(args);
  return { code, sortie: journal.join('\n') };
}

// Lit les métadonnées affichées par « ffmpeg -i » : [{ ou, cle, valeur }]
function analyserMetadonnees(texte) {
  if (/Invalid data found|moov atom not found|could not find codec|EBML header parsing failed/i.test(texte)) {
    throw new Error('Fichier illisible : la vidéo est abîmée ou son format est inconnu.');
  }
  const out = [];
  let ou = null;
  let dansBloc = false;
  let indentBloc = 0;
  for (const ligne of texte.split(/\r?\n/)) {
    const indent = ligne.match(/^ */)[0].length;
    const piste = ligne.match(/^\s*Stream #\d+:(\d+)[^:]*: (\w+)/);
    if (/^Input #/.test(ligne)) { ou = 'Fichier'; dansBloc = false; continue; }
    if (piste) {
      const type = { Video: 'Image', Audio: 'Son', Subtitle: 'Sous-titres', Data: 'Données' }[piste[2]] || piste[2];
      ou = `${type} (piste ${Number(piste[1]) + 1})`;
      dansBloc = false;
      continue;
    }
    if (/^\s*Metadata:\s*$/.test(ligne)) { dansBloc = true; indentBloc = indent; continue; }
    if (!dansBloc) continue;
    const m = ligne.match(/^\s*([^:]+?)\s*:\s?(.*)$/);
    if (indent <= indentBloc || !m) { dansBloc = false; continue; }
    if (INOFFENSIVES.has(m[1].toLowerCase()) || VALEURS_INOFFENSIVES.test(m[2].trim())) continue;
    out.push({ ou, cle: m[1], valeur: m[2] });
  }
  return out;
}

async function lireMetadonnees(chemin) {
  const { sortie } = await executer(['-hide_banner', '-nostdin', '-i', chemin]);
  return analyserMetadonnees(sortie);
}

// Nettoie un fichier et renvoie { avant, reste, blob }
async function nettoyer(fichier, ext) {
  await chargerFFmpeg();
  await ffmpeg.mount('WORKERFS', { files: [fichier] }, '/entree');
  const entree = `/entree/${fichier.name}`;
  const sortie = `/propre.${ext}`;
  try {
    const avant = await lireMetadonnees(entree);
    const { code, sortie: log } = await executer([
      '-hide_banner', '-nostdin', '-y', '-i', entree,
      // Image, son et sous-titres seulement : pas de pistes de données (GPS des iPhone),
      // de chapitres, de pièces jointes ni d'image de couverture.
      '-map', '0:V', '-map', '0:a?', '-map', '0:s?',
      '-map_metadata', '-1', '-map_chapters', '-1',
      '-c', 'copy',
      '-fflags', '+bitexact', '-flags:v', '+bitexact', '-flags:a', '+bitexact',
      ...(FASTSTART.includes(ext) ? ['-movflags', '+faststart'] : []),
      sortie,
    ]);
    if (code !== 0) {
      console.error(log);
      throw new Error('Le nettoyage a échoué : cette vidéo utilise peut-être un format particulier.');
    }
    const reste = await lireMetadonnees(sortie);
    const donnees = await ffmpeg.readFile(sortie);
    return { avant, reste, blob: new Blob([donnees], { type: fichier.type || `video/${ext === 'mov' ? 'quicktime' : ext}` }) };
  } finally {
    await ffmpeg.deleteFile(sortie).catch(() => {});
    await ffmpeg.unmount('/entree').catch(() => {});
  }
}

// ---------- Interface ----------
const taille = (o) => (o >= 1024 ** 3 ? `${(o / 1024 ** 3).toFixed(1)} Go` : o >= 1024 ** 2 ? `${(o / 1024 ** 2).toFixed(1)} Mo` : `${Math.max(1, Math.round(o / 1024))} Ko`);
const extension = (nom) => nom.includes('.') ? nom.split('.').pop().toLowerCase() : '';
const nomPropre = (nom, numero = 0) => nom.replace(/(\.[^.]+)?$/, (ext) => `-propre${numero ? `-${numero}` : ''}${ext}`);
const sansExtension = (nom) => nom.replace(/\.[^.]+$/, '');

// ---------- Nombre de copies ----------
const champCopies = $('copies');
const nbCopies = () => Math.min(50, Math.max(1, Math.round(Number(champCopies.value)) || 1));

function majCopies() {
  const n = nbCopies();
  $('copies-aide').textContent = n === 1
    ? 'Une seule copie nettoyée par vidéo.'
    : `${n} copies nettoyées de chaque vidéo, réunies dans un fichier ZIP (vacances-propre-1.mp4, vacances-propre-2.mp4…).`;
  for (const el of elements) if (el.blob) majLien(el);
  majBoutons();
}
champCopies.addEventListener('input', majCopies);
champCopies.addEventListener('change', () => { champCopies.value = nbCopies(); majCopies(); });
$('moins').addEventListener('click', () => { champCopies.value = nbCopies() - 1; majCopies(); });
$('plus').addEventListener('click', () => { champCopies.value = nbCopies() + 1; majCopies(); });

// Les copies d'une vidéo (ou de plusieurs) : [{ nom, blob }]
function copies(els) {
  const n = nbCopies();
  const pris = new Set();
  const out = [];
  for (const el of els) {
    for (let i = 1; i <= n; i++) {
      let nom = nomPropre(el.nom, n > 1 ? i : 0);
      for (let k = 2; pris.has(nom.toLowerCase()); k++) nom = nomPropre(`${sansExtension(el.nom)} (${k})${el.nom.slice(sansExtension(el.nom).length)}`, n > 1 ? i : 0);
      pris.add(nom.toLowerCase());
      out.push({ nom, blob: el.blob });
    }
  }
  return out;
}

function enregistrer(blob, nom) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = nom;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

async function telechargerZip(els, nomZip, bouton) {
  const texte = bouton.textContent;
  bouton.textContent = 'Préparation du ZIP…';
  bouton.setAttribute('aria-disabled', 'true');
  try {
    enregistrer(await creerZip(copies(els)), nomZip);
  } catch (err) {
    console.error(err);
    afficherEtat(err.message === 'trop_gros'
      ? 'Le ZIP dépasserait 4 Go : baisse le nombre de copies ou télécharge les vidéos une par une.'
      : 'Impossible de préparer le ZIP. Réessaie.', true);
  } finally {
    bouton.textContent = texte;
    bouton.removeAttribute('aria-disabled');
  }
}

// Bouton « Télécharger » d'une vidéo : lien direct pour une copie, ZIP au-delà
function majLien(el) {
  const lien = el.querySelector('.bouton');
  const n = nbCopies();
  lien.href = el.url;
  lien.download = nomPropre(el.nom);
  lien.textContent = n === 1 ? 'Télécharger' : `Télécharger ${n} copies`;
  lien.hidden = false;
}

const elements = new Set();
let file = Promise.resolve();

function afficherEtat(texte, erreur = false) {
  etat.hidden = !texte;
  etat.textContent = texte || '';
  etat.classList.toggle('erreur', erreur);
}

function majBoutons() {
  const prets = [...elements].filter((e) => e.url);
  const bouton = $('tout-telecharger');
  bouton.hidden = prets.length < 2;
  if (!bouton.hasAttribute('aria-disabled')) {
    const n = nbCopies();
    bouton.textContent = n === 1 ? 'Tout télécharger (ZIP)' : `Tout télécharger · ${prets.length * n} fichiers (ZIP)`;
  }
  $('liste-zone').hidden = elements.size === 0;
}

function pastille(el, texte, classe = '') {
  const p = el.querySelector('.pastille');
  p.textContent = texte;
  p.className = `pastille ${classe}`;
}

function remplirTableau(el, avant, reste) {
  const details = el.querySelector('.video-meta');
  const corps = details.querySelector('tbody');
  corps.replaceChildren();
  const restants = new Set(reste.map((m) => `${m.ou}|${m.cle}`));
  for (const m of avant) {
    const tr = document.createElement('tr');
    const garde = restants.has(`${m.ou}|${m.cle}`);
    for (const texte of [m.ou, nomLisible(m.cle), m.valeur]) {
      const td = document.createElement('td');
      if (texte === m.valeur && !garde) {
        const s = document.createElement('s');
        s.textContent = texte;
        td.append(s);
      } else td.textContent = texte;
      tr.append(td);
    }
    tr.title = m.cle;
    corps.append(tr);
  }
  const gps = avant.some((m) => nomLisible(m.cle) === 'Position GPS');
  details.querySelector('summary').textContent =
    `${avant.length} information${avant.length > 1 ? 's' : ''} retirée${avant.length > 1 ? 's' : ''}${gps ? ', dont la position GPS' : ''} — voir le détail`;
  details.hidden = avant.length === 0;
}

function ajouter(fichier) {
  const el = modele.content.firstElementChild.cloneNode(true);
  el.querySelector('.video-nom').textContent = fichier.name;
  el.querySelector('.video-detail').textContent = taille(fichier.size);
  liste.append(el);
  elements.add(el);
  majBoutons();

  const ext = extension(fichier.name);
  if (!EXTENSIONS.includes(ext)) {
    pastille(el, 'Format non pris en charge', 'erreur');
    return;
  }
  if (fichier.size > TAILLE_MAX) {
    pastille(el, 'Trop lourde', 'erreur');
    const a = el.querySelector('.video-alerte');
    a.textContent = `Le navigateur ne peut pas traiter plus de ${taille(TAILLE_MAX)} par vidéo.`;
    a.hidden = false;
    return;
  }
  pastille(el, 'En attente');

  // Une vidéo à la fois : on les met dans une file
  file = file.then(async () => {
    if (!el.isConnected) return;
    pastille(el, chargement ? 'Nettoyage…' : 'Préparation…', 'encours');
    try {
      const { avant, reste, blob } = await nettoyer(fichier, ext);
      if (!el.isConnected) return;
      el.blob = blob;
      el.nom = fichier.name;
      el.url = URL.createObjectURL(blob);
      const lien = el.querySelector('.bouton');
      lien.addEventListener('click', (e) => {
        if (nbCopies() === 1) return;
        e.preventDefault();
        if (lien.hasAttribute('aria-disabled')) return;
        telechargerZip([el], `${sansExtension(el.nom)}-propre.zip`, lien);
      });
      majLien(el);
      el.querySelector('.video-detail').textContent =
        `${taille(fichier.size)} → ${taille(blob.size)} · ${avant.length ? 'nettoyée' : 'il n\'y avait rien à retirer'}`;
      remplirTableau(el, avant, reste);
      if (reste.length) {
        pastille(el, 'Partiellement nettoyée', 'erreur');
        const a = el.querySelector('.video-alerte');
        a.textContent = `Attention : ${reste.length} information(s) n'ont pas pu être retirées (non barrées dans le détail).`;
        a.hidden = false;
      } else pastille(el, 'Nettoyée', 'ok');
      afficherEtat('');
    } catch (err) {
      console.error(err);
      const memoire = /memory|OOM|abort|terminate/i.test(String(err?.message || err));
      if (memoire || !(err instanceof Error) || !/^(Fichier illisible|Le nettoyage)/.test(err.message)) redemarrerFFmpeg();
      pastille(el, 'Échec', 'erreur');
      const a = el.querySelector('.video-alerte');
      a.textContent = memoire
        ? 'Pas assez de mémoire pour cette vidéo. Ferme d\'autres onglets ou essaie sur un ordinateur.'
        : err?.message?.startsWith('Fichier illisible') || err?.message?.startsWith('Le nettoyage')
          ? err.message
          : 'Une erreur est survenue. Recharge la page et réessaie.';
      a.hidden = false;
    }
    majBoutons();
  });
}

function recevoir(fichiers) {
  const liste = [...fichiers];
  if (!liste.length) return;
  if (!chargement) afficherEtat('Préparation de l\'outil (une trentaine de Mo à charger la première fois)…');
  chargerFFmpeg().then(() => afficherEtat(''), () => afficherEtat('Impossible de charger l\'outil. Vérifie ta connexion puis recharge la page.', true));
  liste.forEach(ajouter);
}

// Choix par le bouton ou par glisser-déposer
$('choix').addEventListener('change', (e) => {
  recevoir(e.target.files);
  e.target.value = '';
});
for (const type of ['dragenter', 'dragover']) {
  depot.addEventListener(type, (e) => { e.preventDefault(); depot.classList.add('survol'); });
}
for (const type of ['dragleave', 'drop']) {
  depot.addEventListener(type, () => depot.classList.remove('survol'));
}
// Une vidéo déposée n'importe où dans la page (zone comprise) est prise en compte,
// au lieu d'être ouverte dans l'onglet par le navigateur
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault();
  recevoir(e.dataTransfer.files);
});

// Tout dans un seul ZIP : les navigateurs bloquent souvent plusieurs téléchargements d'affilée
$('tout-telecharger').addEventListener('click', (e) => {
  const bouton = e.currentTarget;
  if (bouton.hasAttribute('aria-disabled')) return;
  telechargerZip([...elements].filter((el) => el.blob), 'videos-propres.zip', bouton);
});

$('vider').addEventListener('click', () => {
  for (const el of elements) {
    if (el.url) URL.revokeObjectURL(el.url);
    el.remove();
  }
  elements.clear();
  majBoutons();
});
