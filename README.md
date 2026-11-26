# Bullseye Showdown

**Fléchettes 301 et 501, cible, doubles et checkout.**

Bullseye Showdown est un simulateur de fléchettes en 301 ou 501. Déplacez le viseur sur la cible, maintenez le clic ou le doigt pour charger la puissance, puis relâchez autour de 72% pour un tir droit. Chaque volée compte trois fléchettes ; les zones simple, double, triple, bulle extérieure et bullseye sont reconnues. Pour gagner, la dernière fléchette doit tomber dans un double ou dans la bulle centrale. Le jeu suit les scores, la moyenne sur trois fléchettes, l'historique des lancers et un guide des règles.

Joue ici : [games.hylst.fr/bullseye-showdown/](https://games.hylst.fr/bullseye-showdown/)

![Bullseye Showdown](public/og-image.png)

## Fonctionnalités

- Modes 301 et 501, deux joueurs sur le même écran.
- Visée à la souris ou au doigt, jauge de force et zone idéale à 72%.
- Zones simple, double, triple, bulle extérieure et bullseye.
- Règle de fermeture en double ou bulle centrale.
- Scores, moyenne sur trois fléchettes, historique et guide des règles.
- Sons synthétisés avec Web Audio.

## Technique

- React 19, TypeScript, Vite 7 et Tailwind CSS 4.
- Build en un fichier `index.html`.
- Cible SVG, aucune image externe.
- Aucune donnée locale, aucun compte, aucun cookie.

```bash
npm ci
npm run build
```

Le build sort dans `dist/`. Il se sert sous `/bullseye-showdown/`.

## Structure

```
src/App.tsx     cible, viseur, force, scores et règles
src/index.css   thème et animations
```

## Licence

AGPL-3.0-or-later. Voir `LICENSE`.

Jeu créé par Geoffroy (Hylst) avec l'aide d'une IA.
