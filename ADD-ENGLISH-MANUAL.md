# Manuel anglais : en place / English manual: in place

Le manuel anglais (82 pages) est dans le dépôt. Il s'affiche dès que la langue du site est EN.
Il n'y a rien à ajouter. Cette page dit où il est, et comment le remplacer.

## Où il est

| Élément | Chemin | Numéro du fichier |
|---|---|---|
| PDF complet | `manual-en.pdf` (racine), lié par `MANUAL_EN` dans `app.js` | |
| Pages du visionneur | `img/manual-en/p01.jpg` à `p82.jpg` | page du manuel **anglais** |
| Figures des leçons | `img/fig-en/pNN.jpg` | page du manuel **français**, comme `img/fig/` |

Les leçons et les quiz citent la page du manuel français (87 pages). À l'affichage en anglais,
`PAGE_MAP_EN` (`app.js`) donne la page anglaise. L'atelier 3D a sa table : `PAGES_EN` dans
`3d/js/i18n.js`. Une page écrite dans le texte d'une leçon anglaise n'est pas convertie : il faut
écrire la page anglaise (`tests/lecons.test.cjs` le vérifie).

Image anglaise absente : le site montre l'image française du même numéro.

## Remplacer le manuel anglais (nouvelle révision)

1. Refaire les pages en JPG (1275 x 1650 pixels), puis les figures des leçons.
2. Mettre à jour `PAGE_MAP_EN`, `PAGES_EN` et les pages écrites dans les leçons anglaises.
3. ⚠️ Les tablettes gardent les images et les PDF (cache de contenu, nom stable). Un fichier qui
   change doit donc changer de nom, ici et dans la liste `PRECACHE` de `sw.js`. Pour une figure de
   leçon : ajouter `-2` au nom et le numéro à `FIGURES_REFAITES` (`app.js`).
4. Lancer `node --test tests/*.test.cjs`.

## In short

The English manual is already wired: `manual-en.pdf`, 82 page images in `img/manual-en/`, lesson
figures in `img/fig-en/`. To replace it, follow the four steps above. Tablets keep old images, so a
changed file needs a new name.
