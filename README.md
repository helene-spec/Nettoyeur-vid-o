# Nettoyeur vidéo

Un site qui retire les métadonnées de tes vidéos avant de les partager : **position GPS**, marque et
modèle du téléphone, date de tournage, titre, commentaires, logiciel utilisé, pistes de données
cachées (les iPhone y rangent la position).

**Les vidéos ne quittent jamais l'appareil** : elles sont traitées dans le navigateur grâce à FFmpeg
(version WebAssembly). Le site n'a pas de serveur à faire tourner : ce sont de simples fichiers.

L'image et le son ne sont **pas réencodés** : aucune perte de qualité, c'est rapide, et
l'orientation de la vidéo (portrait) est conservée.

## Utiliser le site sur ton ordinateur

Il faut **Node.js 20 ou plus récent**. Dans ce dossier, la première fois :

```powershell
npm install
```

Puis :

```powershell
npm start
```

Ouvre ensuite http://localhost:8080 et dépose tes vidéos dans la page. Pour chaque vidéo, le site
montre ce qu'il a retiré (« voir le détail ») et propose la copie nettoyée au téléchargement
(`vacances.mp4` → `vacances-propre.mp4`).

Le champ **« Nombre de copies de chaque vidéo »** (1 à 50) permet d'obtenir plusieurs copies
nettoyées de chaque vidéo : elles sont alors réunies dans un fichier ZIP (`vacances-propre-1.mp4`,
`vacances-propre-2.mp4`…). « Tout télécharger » met toutes les vidéos dans un seul ZIP (4 Go maximum).

## Mise en ligne

Le site est publié gratuitement avec GitHub Pages : https://helene-spec.github.io/Nettoyeur-vid-o/

À chaque envoi sur la branche `main`, GitHub installe FFmpeg et remet le site en ligne tout seul
(fichier `.github/workflows/mise-en-ligne.yml`, onglet « Actions » du dépôt pour suivre).

Pour l'héberger ailleurs : lance `npm install` (FFmpeg est copié dans `public/vendor`, environ
32 Mo), puis mets tout le dossier `public` sur n'importe quel hébergement de site statique.

Le site ne charge rien depuis d'autres sites et n'envoie aucune donnée.

## Limites

- Jusqu'à environ **1,5 Go par vidéo** (limite de mémoire du navigateur ; plus bas sur téléphone).
- Formats : MP4, MOV, M4V, 3GP, MKV, WebM, AVI. La copie garde le même format.
- Ce qui se voit ou s'entend *dans* la vidéo (un panneau de rue, une voix) n'est évidemment pas retiré.
- Le numéro de version du logiciel qui a compressé la vidéo peut rester à l'intérieur du flux
  d'image ou de son lui-même : le retirer obligerait à réencoder la vidéo.

## Organisation du code

| Fichier | Rôle |
|---|---|
| `public/index.html` | La page |
| `public/app.js` | Lecture et nettoyage des vidéos avec FFmpeg, affichage des résultats |
| `public/zip.js` | Création des fichiers ZIP dans le navigateur |
| `public/style.css` | Le design (clair et sombre) |
| `scripts/copier-ffmpeg.js` | Copie FFmpeg dans `public/vendor` (lancé par `npm install`) |
| `.github/workflows/mise-en-ligne.yml` | Mise en ligne automatique sur GitHub Pages |
| `server.js` | Petit serveur pour utiliser le site en local (`npm start`) |
