# Outils (Node, hors du site)

Scripts de travail. Ils ne sont pas chargés par le site. Aucune dépendance, aucun `npm install` :
Node 22 ou plus récent suffit.

| Fichier | Rôle |
| --- | --- |
| `three-noeud.mjs` | Charge le modèle 3D du site (`3d/eclate`) et son rig dans Node, sans navigateur. |
| `export-unreal.mjs` | Exporte le RodBot articulé en GLB pour Unreal Engine. |
| `glb.mjs` | Écriture, relecture et contrôle d'un fichier GLB. |

## Export pour Unreal

```
node outils/export-unreal.mjs --verifier
```

Durée : environ 7 secondes. Le dossier `export-unreal/` (ignoré par git) reçoit :

- `rodbot-articule.glb` : le modèle, environ 83 Mo ;
- `rodbot-articule.json` : la fiche (os et parents, actions, bornes, matériaux, statistiques, limites).

### Options

| Option | Effet |
| --- | --- |
| `--sortie <dossier>` | Dossier de sortie. Défaut : `export-unreal/`. |
| `--verifier` | Relit le fichier avec le lecteur glTF de three.js, rejoue chaque action et compare au rig. |
| `--leger` | Retire les petites pièces métalliques (visserie, raccords). Fichiers `rodbot-articule-leger.*`. |
| `--seuil <mm>` | Taille sous laquelle une petite pièce est retirée en mode léger. Défaut : 25. |
| `--materiaux-simples` | Couleur, métal, rugosité et émission seulement, sans extension glTF. Les verres sortent en transparence simple. |
| `--etiquettes-separees` | Un matériau par étiquette, au lieu d'un matériau par couleur voisine. |
| `--ensembles a,b` | N'exporte que ces ensembles (`frame`, `pedestal`, `crane`, `gripper`, `electrical`, `accessories`, `hoses`). |
| `--sans a,b` | Retire ces nœuds du modèle, par identifiant. Exemple : `--sans rods` pour les tiges du bac. |
| `--nom <base>` | Nom des fichiers, sans extension. |
| `--silence` | N'affiche que les erreurs. |

Mode léger, triangles restants selon le seuil : 25 mm = 1,28 million ; 40 mm = 1,14 ; 60 mm = 1,03 ;
100 mm = 0,93 (modèle complet : 1,39 million). Les commandes (leviers, boutons, télécommande), les
voyants et les étiquettes ne sont jamais retirés.

### Contenu du GLB

- glTF 2.0 binaire. Mètres. Y vers le haut. Origine au sol, sous le centre de la machine.
  X = longueur (socle et tourelle à -X, bac à tiges à +X). Z = largeur.
- Un seul maillage (`RodBot_LP`), une primitive par matériau, sommets soudés, normales et UV.
- Une seule armature. Os racine `rodbot` à l'origine. Chaque sommet est lié à un seul os (poids 1).
- Pose de liaison = pose de repos : flèche horizontale, télescope rentré, mâchoires fermées,
  stabilisateurs rentrés.
- Aucune échelle sur les os, ni au repos ni dans les actions.
- Sont exclus : les articles livrés à part (`KIT_ITEMS` de `3d/eclate/model.js`).

Os principaux : `turret`, `arm`, `tele`, `wrist`, `tool`, `tilt`, `jaw1`, `jaw2`, `jack1` à `jack4`.
Vérins : `cyl_crane_lift_1` (corps) et `cyl_crane_lift_1_rod` (tige), de même pour `cyl_crane_lift_2`,
`cyl_crane_tele`, `cyl_grip_tiltcyl`. Tiges des vérins de pince : `grip_cyl1_rod`, `grip_cyl2_rod`.
Chaîne porte-câbles : `chaine_00` à `chaine_28`. Boyaux dans la chaîne : `chaine_brin_bas`,
`chaine_boucle`, `chaine_brin_haut`. Leviers, boutons et porte : `ctl_*`, `btn_*`, `acc_*`.

### Actions

Une action par canal, cuite à 30 images par seconde. C'est un balayage linéaire : le temps est
proportionnel à la valeur du canal. Pour poser un canal à une valeur, lire l'action au temps
`durée x (valeur - de) / (à - de)`.

| Action | Canal | Unité | Durée |
| --- | --- | --- | --- |
| `turret` | pivotement de la tourelle | degrés | 20 s |
| `arm` | levage de la flèche | degrés | 8 s |
| `tele` | sortie du télescope | mètres | 6 s |
| `wrist` | poignet de la pince | degrés | 6 s |
| `tool` | rotation de la pince | degrés | 6 s |
| `tilt` | inclinaison de la pince | degrés | 4 s |
| `grip` | mâchoires, de fermées à ouvertes | pour cent | 2 s |
| `jacks` | les quatre stabilisateurs, de rentrés à sortis | pour cent | 5 s |
| `jack1` à `jack4` | un stabilisateur seul | pour cent | 5 s |

Les bornes ne sont pas écrites ici : elles viennent de `COURSES` (`3d/eclate/rig.js`) et peuvent changer.
La fiche JSON donne, pour chaque action, les valeurs exportées (`de`, `a`, `unite`, `duree`, `images`).
Chaque action ne contient que les os qu'elle déplace (translation et rotation). Les actions ne se
chevauchent pas, sauf `jacks` et `jack1` à `jack4`. Les rotations sont des quaternions continus,
sans saut de signe, à partir de la pose de repos.

### Contrôles

- À chaque export : contrôle de structure du fichier écrit (bornes, min et max, peau, actions).
- Avec `--verifier` : le lecteur glTF et le mélangeur d'animation de three.js rejouent chaque action,
  sur les images et entre les images. Les sommets déformés sont comparés au rig du site pour la même
  valeur de canal. Écart maximal mesuré : 0,011 mm (0,11 mm sur les boyaux de la chaîne).
  Le code de sortie vaut 1 si un écart dépasse 1 mm (5 mm sur les boyaux de la chaîne), ou si la
  vérification ne peut pas se faire. Les fichiers sont quand même écrits, et la fiche note le résultat.
- Essai rapide : `node --test tests/export-unreal.test.cjs`.

### Limites connues

- Aucune texture : couleurs unies. Les étiquettes et les écrans sortent à la couleur dominante de
  leur dessin, sans texte ni pictogramme.
- Le relief des peintures (normales, variations de rugosité) n'est pas exporté.
- Les boyaux du mât (`hose-mast`, liés à la tourelle) ne suivent pas le levage de la flèche.
- Les bouts de boyaux de la pince ne fléchissent pas avec le poignet. Un solveur de boyaux souples
  viendra plus tard.
- Les leviers, les boutons et la porte ont leur os, mais pas d'action cuite.
