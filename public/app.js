// Éditeur de métadonnées vidéo : tout se passe dans le navigateur avec FFmpeg (version WebAssembly).
// Les vidéos ne sont jamais envoyées : elles sont lues sur place, modifiées, puis proposées au téléchargement.
import { FFmpeg } from './vendor/ffmpeg/index.js';
import { creerZip } from './zip.js?v=dev';

const EXTENSIONS = ['mp4', 'mov', 'm4v', '3gp', 'mkv', 'webm', 'avi'];
const FASTSTART = ['mp4', 'mov', 'm4v', '3gp'];
const TAILLE_MAX = 1.5 * 1024 ** 3;

// Étiquettes techniques écrites par les logiciels : on ne les affiche pas
const TECHNIQUES = new Set(['handler_name', 'vendor_id', 'duration', 'major_brand', 'minor_version', 'compatible_brands']);
const VALEURS_TECHNIQUES = /^(VideoHandler|SoundHandler|SubtitleHandler|\[0\]\[0\]\[0\]\[0\])$/;

// Champs modifiables : nom du champ dans la page → étiquette FFmpeg (et noms équivalents à la lecture)
const CHAMPS = [
  { id: 'title', cles: ['title'] },
  { id: 'artist', cles: ['artist', 'author'] },
  { id: 'creation_time', cles: ['creation_time', 'date'] },
  { id: 'copyright', cles: ['copyright'] },
  { id: 'description', cles: ['description', 'desc'] },
  { id: 'comment', cles: ['comment'] },
];

// Noms lisibles des métadonnées les plus courantes
const NOMS = [
  [/location|gps|iso6709/i, 'Position GPS'],
  [/(^|\.)make$/i, 'Marque'],
  [/(^|\.)model$/i, 'Modèle'],
  [/creation_?time|creationdate|(^|\.)date$/i, 'Date'],
  [/encoder|software|encoded_by/i, 'Logiciel'],
  [/^title$|\.title$/i, 'Titre'],
  [/^(artist|author)$/i, 'Auteur'],
  [/^copyright$/i, 'Copyright'],
  [/^(description|desc)$/i, 'Description'],
  [/^comment$/i, 'Commentaire'],
];
const nomLisible = (cle) => NOMS.find(([re]) => re.test(cle))?.[1] || cle;

const $ = (id) => document.getElementById(id);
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

class ErreurVideo extends Error {}

// Lit les métadonnées affichées par « ffmpeg -i » : [{ ou, fichier, cle, valeur }]
function analyserMetadonnees(texte) {
  if (/Invalid data found|moov atom not found|could not find codec|EBML header parsing failed/i.test(texte)) {
    throw new ErreurVideo('Fichier illisible : la vidéo est abîmée ou son format est inconnu.');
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
    if (TECHNIQUES.has(m[1].toLowerCase()) || VALEURS_TECHNIQUES.test(m[2].trim())) continue;
    out.push({ ou, fichier: ou === 'Fichier', cle: m[1], valeur: m[2] });
  }
  return out;
}

async function lireMetadonnees(chemin) {
  const { sortie } = await executer(['-hide_banner', '-nostdin', '-i', chemin]);
  return analyserMetadonnees(sortie);
}

// Donne accès au fichier choisi à FFmpeg le temps d'une opération (sans le copier en mémoire)
async function avecFichier(fichier, action) {
  await chargerFFmpeg();
  await ffmpeg.mount('WORKERFS', { files: [fichier] }, '/entree');
  try {
    return await action(`/entree/${fichier.name}`);
  } finally {
    await ffmpeg.unmount('/entree').catch(() => {});
  }
}

const analyser = (fichier) => avecFichier(fichier, lireMetadonnees);

// Écrit une copie de la vidéo avec les métadonnées modifiées. `changements` : { cle: valeur }
// (valeur vide = l'information est retirée). Tout le reste est gardé tel quel.
async function modifier(fichier, ext, changements) {
  return avecFichier(fichier, async (entree) => {
    const sortie = `/modifiee.${ext}`;
    const options = Object.entries(changements).flatMap(([cle, valeur]) => ['-metadata', `${cle}=${valeur}`]);
    const essai = (pistes) => executer([
      '-hide_banner', '-nostdin', '-y', '-i', entree,
      ...pistes,
      '-map_metadata', '0',
      '-c', 'copy',
      ...options,
      ...(FASTSTART.includes(ext) ? ['-movflags', '+faststart+use_metadata_tags'] : []),
      sortie,
    ]);
    try {
      // Toutes les pistes ; si le format refuse certaines pistes annexes, on garde image, son et sous-titres
      let { code, sortie: log } = await essai(['-map', '0']);
      if (code !== 0) ({ code, sortie: log } = await essai(['-map', '0:V', '-map', '0:a?', '-map', '0:s?']));
      if (code !== 0) {
        console.error(log);
        throw new ErreurVideo('La modification a échoué : cette vidéo utilise peut-être un format particulier.');
      }
      const meta = await lireMetadonnees(sortie);
      const donnees = await ffmpeg.readFile(sortie);
      return { meta, blob: new Blob([donnees], { type: fichier.type || `video/${ext === 'mov' ? 'quicktime' : ext}` }) };
    } finally {
      await ffmpeg.deleteFile(sortie).catch(() => {});
    }
  });
}

// ---------- Outils ----------
const taille = (o) => (o >= 1024 ** 3 ? `${(o / 1024 ** 3).toFixed(1)} Go` : o >= 1024 ** 2 ? `${(o / 1024 ** 2).toFixed(1)} Mo` : `${Math.max(1, Math.round(o / 1024))} Ko`);
const extension = (nom) => nom.includes('.') ? nom.split('.').pop().toLowerCase() : '';
const nomModifie = (nom, numero = 0) => nom.replace(/(\.[^.]+)?$/, (ext) => `-modifiee${numero ? `-${numero}` : ''}${ext}`);
const sansExtension = (nom) => nom.replace(/\.[^.]+$/, '');

// Dates : FFmpeg utilise l'heure universelle (2026-11-01T10:00:00.000000Z), le champ de la page l'heure locale
function versChampDate(valeur) {
  const d = new Date(valeur);
  if (!valeur || Number.isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
const depuisChampDate = (valeur) => (valeur ? new Date(valeur).toISOString().replace(/\.\d{3}Z$/, '.000000Z') : '');

// Une file d'attente : FFmpeg traite une vidéo à la fois
let file = Promise.resolve();
const enFile = (tache) => (file = file.then(tache, tache));

// ---------- Nombre de copies ----------
const elements = new Set();
const champCopies = $('copies');
const nbCopies = () => Math.min(50, Math.max(1, Math.round(Number(champCopies.value)) || 1));

function majCopies() {
  const n = nbCopies();
  $('copies-aide').textContent = n === 1
    ? 'Une seule copie par vidéo.'
    : `${n} copies identiques de chaque vidéo, réunies dans un fichier ZIP (vacances-modifiee-1.mp4, vacances-modifiee-2.mp4…).`;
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
      let nom = nomModifie(el.nom, n > 1 ? i : 0);
      for (let k = 2; pris.has(nom.toLowerCase()); k++) nom = nomModifie(`${sansExtension(el.nom)} (${k})${el.nom.slice(sansExtension(el.nom).length)}`, n > 1 ? i : 0);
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

// ---------- Interface ----------
function afficherEtat(texte, erreur = false) {
  etat.hidden = !texte;
  etat.textContent = texte || '';
  etat.classList.toggle('erreur', erreur);
}

function majBoutons() {
  const prets = [...elements].filter((e) => e.blob);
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

function alerte(el, texte) {
  const a = el.querySelector('.video-alerte');
  a.textContent = texte || '';
  a.hidden = !texte;
}

// Bouton « Télécharger » d'une vidéo : lien direct pour une copie, ZIP au-delà
function majLien(el) {
  const lien = el.querySelector('.bouton');
  const n = nbCopies();
  lien.href = el.url;
  lien.download = nomModifie(el.nom);
  lien.textContent = n === 1 ? 'Télécharger' : `Télécharger ${n} copies`;
  lien.hidden = false;
}

// Tableau de toutes les informations du fichier
function remplirTableau(el, meta) {
  const details = el.querySelector('.video-meta');
  const corps = details.querySelector('tbody');
  corps.replaceChildren();
  for (const m of meta) {
    const tr = document.createElement('tr');
    for (const texte of [m.ou, nomLisible(m.cle), m.valeur]) {
      const td = document.createElement('td');
      td.textContent = texte;
      tr.append(td);
    }
    tr.title = m.cle;
    corps.append(tr);
  }
  details.querySelector('summary').textContent = meta.length
    ? `Toutes les informations du fichier (${meta.length})`
    : 'Le fichier ne contient aucune information';
  details.hidden = false;
}

// Remplit le formulaire avec les valeurs actuelles du fichier
function remplirFormulaire(el, meta) {
  const valeurs = {};
  for (const { id, cles } of CHAMPS) {
    const trouve = meta.find((m) => m.fichier && cles.includes(m.cle.toLowerCase()));
    valeurs[id] = trouve ? trouve.valeur : '';
  }
  el.origine = valeurs;
  const form = el.querySelector('.video-form');
  for (const { id } of CHAMPS) {
    const champ = form.elements[id];
    champ.value = id === 'creation_time' ? versChampDate(valeurs[id]) : valeurs[id];
  }
  form.hidden = false;
}

// Seuls les champs changés par rapport au fichier d'origine sont écrits
function changementsDe(el) {
  const form = el.querySelector('.video-form');
  const out = {};
  for (const { id } of CHAMPS) {
    const brut = form.elements[id].value.trim();
    const valeur = id === 'creation_time' ? depuisChampDate(brut) : brut;
    const avant = id === 'creation_time' ? depuisChampDate(versChampDate(el.origine[id])) : el.origine[id];
    if (valeur !== avant) out[id] = valeur;
  }
  return out;
}

function erreurVersTexte(el, err) {
  console.error(err);
  const memoire = /memory|OOM|abort|terminate/i.test(String(err?.message || err));
  if (!(err instanceof ErreurVideo)) redemarrerFFmpeg();
  pastille(el, 'Échec', 'erreur');
  alerte(el, memoire
    ? 'Pas assez de mémoire pour cette vidéo. Ferme d\'autres onglets ou essaie sur un ordinateur.'
    : err instanceof ErreurVideo ? err.message : 'Une erreur est survenue. Recharge la page et réessaie.');
}

function ajouter(fichier) {
  const el = modele.content.firstElementChild.cloneNode(true);
  el.nom = fichier.name;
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
    alerte(el, `Le navigateur ne peut pas traiter plus de ${taille(TAILLE_MAX)} par vidéo.`);
    return;
  }
  pastille(el, 'En attente');

  // 1. Lecture des informations actuelles
  enFile(async () => {
    if (!el.isConnected) return;
    pastille(el, 'Lecture…', 'encours');
    try {
      const meta = await analyser(fichier);
      remplirTableau(el, meta);
      remplirFormulaire(el, meta);
      pastille(el, 'À modifier');
    } catch (err) {
      erreurVersTexte(el, err);
    }
  });

  // 2. Enregistrement des changements
  const form = el.querySelector('.video-form');
  const bouton = form.querySelector('button[type="submit"]');
  form.addEventListener('input', () => {
    if (el.blob) pastille(el, 'Changements non appliqués');
  });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (bouton.disabled) return;
    const changements = changementsDe(el);
    bouton.disabled = true;
    alerte(el, '');
    pastille(el, 'Enregistrement…', 'encours');
    enFile(async () => {
      try {
        const { meta, blob } = await modifier(fichier, ext, changements);
        if (!el.isConnected) return;
        if (el.url) URL.revokeObjectURL(el.url);
        el.blob = blob;
        el.url = URL.createObjectURL(blob);
        majLien(el);
        remplirTableau(el, meta);
        const n = Object.keys(changements).length;
        el.querySelector('.video-detail').textContent =
          `${taille(fichier.size)} · ${n ? `${n} information${n > 1 ? 's' : ''} modifiée${n > 1 ? 's' : ''}` : 'aucun changement'}`;
        pastille(el, 'Prête', 'ok');
      } catch (err) {
        erreurVersTexte(el, err);
      } finally {
        bouton.disabled = false;
        majBoutons();
      }
    });
  });

  el.querySelector('.bouton').addEventListener('click', (e) => {
    if (nbCopies() === 1) return;
    e.preventDefault();
    const lien = e.currentTarget;
    if (lien.hasAttribute('aria-disabled')) return;
    telechargerZip([el], `${sansExtension(el.nom)}-modifiee.zip`, lien);
  });
}

function recevoir(fichiers) {
  const choisis = [...fichiers];
  if (!choisis.length) return;
  if (!chargement) afficherEtat('Préparation de l\'outil (une trentaine de Mo à charger la première fois)…');
  chargerFFmpeg().then(() => afficherEtat(''), () => afficherEtat('Impossible de charger l\'outil. Vérifie ta connexion puis recharge la page.', true));
  choisis.forEach(ajouter);
}

// Choix par le bouton ou par glisser-déposer
const depot = $('depot');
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
  telechargerZip([...elements].filter((el) => el.blob), 'videos-modifiees.zip', bouton);
});

$('vider').addEventListener('click', () => {
  for (const el of elements) {
    if (el.url) URL.revokeObjectURL(el.url);
    el.remove();
  }
  elements.clear();
  majBoutons();
});
