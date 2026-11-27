# Éditeur de métadonnées vidéo

Un site qui affiche les informations cachées dans tes vidéos et permet de modifier le **titre**,
l'**auteur**, la **date de création**, le **copyright**, la **description** et le **commentaire**.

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
lit ses informations actuelles et pré-remplit un formulaire. Change les champs voulus, clique sur
« Appliquer les changements », puis télécharge la vidéo (`vacances.mp4` → `vacances-modifiee.mp4`).

- Seuls les champs changés sont écrits : toutes les autres informations du fichier sont gardées.
- Vider un champ retire cette information du fichier.
- « Toutes les informations du fichier » montre ce que contient la vidéo, avant puis après modification.

Le champ **« Nombre de copies de chaque vidéo »** (1 à 50) donne plusieurs copies identiques de
chaque vidéo, réunies dans un fichier ZIP (`vacances-modifiee-1.mp4`, `vacances-modifiee-2.mp4`…).
« Tout télécharger » met toutes les vidéos dans un seul ZIP (4 Go maximum).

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
- Selon le format, certains champs ne peuvent pas être enregistrés (par exemple dans les AVI) :
  le tableau des informations du fichier montre ce qui a vraiment été écrit.

## Organisation du code

| Fichier | Rôle |
|---|---|
| `public/index.html` | La page |
| `public/app.js` | Lecture et modification des métadonnées avec FFmpeg, affichage des résultats |
| `public/zip.js` | Création des fichiers ZIP dans le navigateur |
| `public/style.css` | Le design (clair et sombre) |
| `scripts/copier-ffmpeg.js` | Copie FFmpeg dans `public/vendor` (lancé par `npm install`) |
| `.github/workflows/mise-en-ligne.yml` | Mise en ligne automatique sur GitHub Pages |
| `server.js` | Petit serveur pour utiliser le site en local (`npm start`) |
