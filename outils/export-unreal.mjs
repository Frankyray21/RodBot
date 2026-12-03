#!/usr/bin/env node
/* RodBot LP : export du modèle 3D articulé vers Unreal Engine (GLB à une seule armature).
 *
 *   node outils/export-unreal.mjs [--sortie dossier] [--leger] [--seuil mm] [--verifier]
 *
 * Le modèle est celui du site (3d/eclate, construit par code d'après le manuel de pièces PM10654).
 * Le fichier produit contient :
 *  - un maillage unique, une primitive par matériau, sommets soudés, liés rigidement (poids 1) à un os ;
 *  - une armature : un os par articulation du rig (tourelle, flèche, télescope, poignet, pince, mâchoires,
 *    stabilisateurs, vérins et leurs tiges, maillons de la chaîne porte-câbles, leviers et boutons) ;
 *  - une action par canal, cuite à 30 images par seconde : balayage linéaire de la borne basse à la borne
 *    haute (le temps est proportionnel à la valeur du canal).
 * Unités : mètres, Y vers le haut, origine au sol sous le centre de la machine, X = longueur (socle à -X).
 * Aucune dépendance : Node 22 ou plus récent. Voir outils/README.md.
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { register } from 'node:module';
import { pathToFileURL } from 'node:url';
import { charger, RACINE } from './three-noeud.mjs';
import { EcrivainGLB, GL, lireGLB, verifierGLB } from './glb.mjs';

/* ------------------------------------------------------------------ */
/* Options                                                             */
/* ------------------------------------------------------------------ */
const ARGS = process.argv.slice(2);
const a = (nom) => ARGS.includes(nom);
const val = (nom, defaut) => { const i = ARGS.indexOf(nom); return i >= 0 ? ARGS[i + 1] : defaut; };
{
  const SIMPLES = ['--aide', '-h', '--help', '--leger', '--verifier', '--materiaux-simples', '--etiquettes-separees', '--silence'];
  const A_VALEUR = ['--sortie', '--seuil', '--ensembles', '--sans', '--nom'];
  for (let i = 0; i < ARGS.length; i++) {
    if (SIMPLES.includes(ARGS[i])) continue;
    if (!A_VALEUR.includes(ARGS[i])) { console.error(`Option inconnue : ${ARGS[i]} (voir --aide)`); process.exit(2); }
    if (ARGS[i + 1] === undefined || ARGS[i + 1].startsWith('--')) { console.error(`Option ${ARGS[i]} : valeur manquante (voir --aide)`); process.exit(2); }
    i++;
  }
}
if (a('--aide') || a('-h') || a('--help')) {
  console.log(`Export du RodBot articulé pour Unreal (GLB)
  --sortie <dossier>   dossier de sortie (défaut : export-unreal/)
  --leger              retire les petites pièces métalliques (visserie, raccords, graisseurs) pour alléger l'import ;
                       les commandes, les voyants, les boutons et les étiquettes sont gardés
  --seuil <mm>         plus grande dimension sous laquelle une petite pièce est retirée en mode léger (défaut : 25)
  --verifier           recharge le fichier avec un vrai lecteur glTF, rejoue les actions et compare au rig
  --materiaux-simples  n'écrit que couleur, métal, rugosité et émission (sans les extensions de vernis et de
                       transmission ; les verres sortent en transparence simple)
  --etiquettes-separees  un matériau par étiquette (par défaut : regroupées par couleur voisine)
  --ensembles a,b      n'exporte que ces ensembles du modèle (essais)
  --sans a,b           retire ces nœuds du modèle, par identifiant (exemple : rods pour les tiges du bac)
  --nom <base>         nom des fichiers sans extension (défaut : rodbot-articule, ou rodbot-articule-leger)
  --silence            n'affiche que les erreurs`);
  process.exit(0);
}
const LEGER = a('--leger');
const SEUIL = Number(val('--seuil', 25)) / 1000;
const VERIFIER = a('--verifier');
const SIMPLE = a('--materiaux-simples');
const SEPAREES = a('--etiquettes-separees');
const SILENCE = a('--silence');
const liste = (nom) => (a(nom) ? val(nom, '').split(',').map(s => s.trim()).filter(Boolean) : null);
const ENSEMBLES = liste('--ensembles'), SANS = liste('--sans') || [];
const SORTIE = path.resolve(val('--sortie', path.join(RACINE, 'export-unreal')));
const NOM = val('--nom', LEGER ? 'rodbot-articule-leger' : 'rodbot-articule');
if (!(SEUIL > 0)) { console.error('--seuil : valeur en millimètres attendue'); process.exit(2); }
if (!/^[A-Za-z0-9_.-]+$/.test(NOM)) { console.error('--nom : lettres, chiffres, tiret, point et soulignement seulement'); process.exit(2); }

const IPS = 30;
/* Actions cuites : canal du rig, durée du balayage (s), unité. Les bornes viennent de COURSES (3d/eclate/rig.js). */
const ACTIONS = [
  { nom: 'turret', duree: 20, unite: 'deg', fr: 'Pivotement de la tourelle (J1)' },
  { nom: 'arm', duree: 8, unite: 'deg', fr: 'Levage de la flèche (J2)' },
  { nom: 'tele', duree: 6, unite: 'm', fr: 'Sortie du télescope (J3)' },
  { nom: 'wrist', duree: 6, unite: 'deg', fr: 'Poignet (J4)' },
  { nom: 'tool', duree: 6, unite: 'deg', fr: 'Rotation de la pince (J5)' },
  { nom: 'tilt', duree: 4, unite: 'deg', fr: 'Inclinaison de la pince (J6)' },
  { nom: 'grip', duree: 2, unite: '%', fr: 'Mâchoires (0 = fermées, 100 = ouvertes)' },
  { nom: 'jacks', duree: 5, unite: '%', fr: 'Les quatre stabilisateurs (0 = rentrés, 100 = au sol)' },
  ...[1, 2, 3, 4].map(n => ({ nom: 'jack' + n, canal: 'jacks', articulation: 'jack' + n, duree: 5, unite: '%', fr: `Stabilisateur ${n} seul` })),
];

const T0 = Date.now();
const dire = (m) => { if (!SILENCE) console.log(`[${((Date.now() - T0) / 1000).toFixed(1).padStart(5)} s] ${m}`); };
const ascii = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '') || 'x';

/* ------------------------------------------------------------------ */
/* Faux « document » : des canvas sans pixels qui retiennent leur couleur dominante                    */
/* Dans Node, les textures dessinées (étiquettes, écrans) n'ont pas de pixels. Pour les exporter en couleur
 * unie, chaque canvas tient une grille grossière des aplats reçus (fillRect, tracé puis fill), dans l'ordre
 * du dessin ; canvas.fond donne la couleur qui couvre le plus de cases (couleur CSS, ou liste des couleurs
 * d'un dégradé), ou null si rien ne couvre 30 % du canvas. Traits et textes sont ignorés.
 * À poser avant charger(), qui garde le « document » déjà présent. */
/* ------------------------------------------------------------------ */
function toileTemoin() {
  const N = 24, TOUR = 2 * Math.PI;
  const c = { width: 300, height: 150, style: {}, toDataURL: () => '', faux: true };
  let etat = { fillStyle: '#000000', globalAlpha: 1, globalCompositeOperation: 'source-over' }, repere = 0;   // repère modifié : on ne sait plus où tombe le dessin
  const pile = [], couleurs = [];
  let grille = null, chemin = [];
  const pinceau = () => {
    if (repere || etat.globalAlpha < 0.5 || etat.globalCompositeOperation !== 'source-over') return -1;
    const f = etat.fillStyle, v = typeof f === 'string' ? f : (f && Array.isArray(f.arrets) && f.arrets.length ? f.arrets.join('|') : null);
    if (v === null) return -1;
    const i = couleurs.indexOf(v);
    return (i < 0 ? couleurs.push(v) - 1 : i) + 1;
  };
  const peindre = (x0, y0, x1, y1, valeur, dedans = null) => {
    if (valeur < 0) return;
    grille ||= new Uint16Array(N * N);
    for (let j = 0; j < N; j++) {
      const y = (j + 0.5) * c.height / N; if (y < y0 || y > y1) continue;
      for (let i = 0; i < N; i++) { const x = (i + 0.5) * c.width / N; if (x >= x0 && x <= x1 && (!dedans || dedans(x, y))) grille[j * N + i] = valeur; }
    }
  };
  const point = (x, y) => { if (!chemin.length) chemin.push([]); chemin[chemin.length - 1].push([x, y]); };
  const arc = (x, y, rx, ry, a0, a1, inverse) => {
    let d = a1 - a0;
    if (!inverse) d = d >= TOUR ? TOUR : ((d % TOUR) + TOUR) % TOUR; else d = d <= -TOUR ? -TOUR : -((((-d) % TOUR) + TOUR) % TOUR);
    const n = Math.max(1, Math.ceil(Math.abs(d) / (Math.PI / 8)));
    for (let i = 0; i <= n; i++) { const a = a0 + d * i / n; point(x + rx * Math.cos(a), y + ry * Math.sin(a)); }
  };
  const dansChemin = (x, y) => {   // règle pair-impair, tous sous-tracés confondus
    let dedans = false;
    for (const s of chemin) for (let i = 0, j = s.length - 1; i < s.length; j = i++) {
      const xi = s[i][0], yi = s[i][1], xj = s[j][0], yj = s[j][1];
      if ((yi > y) !== (yj > y) && x < (xj - xi) * (y - yi) / (yj - yi) + xi) dedans = !dedans;
    }
    return dedans;
  };
  const degrade = () => ({ arrets: [], addColorStop(_, couleur) { this.arrets.push(couleur); } });
  const image = (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(4 * w * h) });
  const rectangle = (x, y, w, h) => [Math.min(x, x + w), Math.min(y, y + h), Math.max(x, x + w), Math.max(y, y + h)];
  const M = {
    fillRect: (x, y, w, h) => peindre(...rectangle(x, y, w, h), pinceau()),
    clearRect: (x, y, w, h) => peindre(...rectangle(x, y, w, h), repere ? -1 : 0),
    beginPath: () => { chemin = []; },
    moveTo: (x, y) => { chemin.push([[x, y]]); }, lineTo: point, closePath: () => {},
    arcTo: (x1, y1) => point(x1, y1),                               // coin vif à la place de l'arrondi
    quadraticCurveTo: (a, b, x, y) => point(x, y), bezierCurveTo: (a, b, d, e, x, y) => point(x, y),
    arc: (x, y, r, a0 = 0, a1 = TOUR, inverse = false) => arc(x, y, r, r, a0, a1, inverse),
    ellipse: (x, y, rx, ry, rot, a0 = 0, a1 = TOUR, inverse = false) => arc(x, y, rx, ry, a0, a1, inverse),
    rect: (x, y, w, h) => { chemin.push([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]); },
    roundRect: (x, y, w, h) => { chemin.push([[x, y], [x + w, y], [x + w, y + h], [x, y + h]]); },
    fill: () => {
      const b = [Infinity, Infinity, -Infinity, -Infinity];
      for (const s of chemin) for (const [x, y] of s) { if (x < b[0]) b[0] = x; if (y < b[1]) b[1] = y; if (x > b[2]) b[2] = x; if (y > b[3]) b[3] = y; }
      if (b[0] < b[2] && b[1] < b[3]) peindre(...b, pinceau(), dansChemin);
    },
    save: () => { pile.push([{ ...etat }, repere]); }, restore: () => { if (pile.length) [etat, repere] = pile.pop(); },
    translate: () => { repere = 1; }, rotate: () => { repere = 1; }, scale: () => { repere = 1; }, transform: () => { repere = 1; },
    setTransform: (a, b, d, e, f, g) => { repere = (a === 1 && b === 0 && d === 0 && e === 1 && f === 0 && g === 0) ? 0 : 1; },
    resetTransform: () => { repere = 0; },
    createImageData: (w, h) => image(w, h), getImageData: (x, y, w, h) => image(w, h),
    measureText: (t) => ({ width: String(t).length * 8 }),
    createLinearGradient: degrade, createRadialGradient: degrade, createConicGradient: degrade, createPattern: () => null,
  };
  const rien = () => {};
  const ctx = new Proxy({}, { get: (_, cle) => (cle === 'canvas' ? c : cle in M ? M[cle] : cle in etat ? etat[cle] : rien), set: (_, cle, v) => { etat[cle] = v; return true; } });
  c.getContext = () => ctx;
  Object.defineProperty(c, 'fond', { get() {
    if (!grille) return null;
    const compte = new Uint16Array(couleurs.length + 1); let meilleur = 0;
    for (const k of grille) if (k && ++compte[k] > compte[meilleur]) meilleur = k;
    if (!meilleur || compte[meilleur] < 0.3 * N * N) return null;
    const v = couleurs[meilleur - 1];
    return v.includes('|') ? v.split('|') : v;
  } });
  return c;
}
if (typeof globalThis.document === 'undefined') globalThis.document = { createElement: (nom) => (nom === 'canvas' ? toileTemoin() : { style: {} }) };

/* ------------------------------------------------------------------ */
/* Modèle et rig                                                       */
/* ------------------------------------------------------------------ */
const { THREE, buildModel, buildRig, KIT_ITEMS } = await charger();
const { COURSES } = await import(pathToFileURL(path.join(RACINE, '3d/eclate/rig.js')).href);

const construit = await buildModel(ENSEMBLES ? { only: ENSEMBLES } : {});
if (construit.missing.length) { console.error('Ensembles en échec : ' + construit.missing.join(', ')); process.exit(1); }
const root = construit.root;
// articles livrés à part (posés au sol dans la vue éclatée) et nœuds de l'option --sans : hors de l'export
const exclus = [];
{
  const hors = new Set([...KIT_ITEMS, ...SANS]), retires = [];
  root.traverse(o => { if (o.userData && hors.has(o.userData.id)) retires.push(o); });
  for (const o of retires) if (o.parent) { o.parent.remove(o); exclus.push(o.userData.id); }
  const inconnus = SANS.filter(id => !exclus.includes(id));
  if (inconnus.length) { console.error('--sans : identifiant introuvable dans le modèle : ' + inconnus.join(', ')); process.exit(2); }
}
const rig = buildRig(root);
dire(`modèle construit : ${construit.stats.parts} pièces, ${Math.round(construit.stats.tris)} triangles`);

const defs = new Map(rig.joints().map(j => [j.id, j]));
const canauxPrincipaux = Object.keys(COURSES).filter(c => rig.has(c));
const autresCanaux = rig.drives().filter(d => !(d in COURSES));

/* ------------------------------------------------------------------ */
/* Boyaux de la chaîne porte-câbles : os d'aide                         */
/* Le rig réécrit leur tube à chaque pose (brin bas, boucle, brin haut). Chaque anneau du tube se translate
 * de k x d le long de la flèche (d = sortie du télescope ; k = 0, 1/4, 1/2, 3/4 ou 1). Les anneaux à k = 0
 * restent sur l'os de la flèche, ceux à k = 1 suivent l'os du télescope, les autres suivent un os d'aide. */
/* ------------------------------------------------------------------ */
const boyaux = [];
root.traverse(o => {
  const u = o.userData || {};
  if (!u.chainhose) return;
  const mesh = o.children.find(c => c.isMesh);
  if (mesh) boyaux.push({ seg: o, mesh, def: u.chainhose });
});
const aides = [];   // { noeud, groupe, k, boyau, anneau, repos (dans le groupe), anneauRepos (dans le groupe) }
let majAides = () => {};
const _v = new THREE.Vector3();
function centresAnneaux(b) {
  const p = b.mesh.geometry.attributes.position.array, pas = b.parAnneau, n = b.anneaux, c = new Float64Array(n * 3);
  for (let i = 0; i < n; i++) {
    let x = 0, y = 0, z = 0;
    for (let j = 0; j < pas - 1; j++) { const k = 3 * (i * pas + j); x += p[k]; y += p[k + 1]; z += p[k + 2]; }
    c[3 * i] = x / (pas - 1); c[3 * i + 1] = y / (pas - 1); c[3 * i + 2] = z / (pas - 1);
  }
  return c;
}
function poserBrut(canaux = {}, articulations = {}) {
  for (const d of rig.drives()) rig.set(d, canaux[d] ?? 0);
  for (const [id, v] of Object.entries(articulations)) rig.setJoint(id, v);
  rig.update();
}
function preparerBoyaux() {
  if (!boyaux.length) return;
  poserBrut(); root.updateMatrixWorld(true);
  const avert = [], nomDe = (b) => b.seg.parent?.userData?.id || b.seg.userData?.id || '?';
  for (const b of boyaux) {
    const g = b.mesh.geometry, p = g.attributes.position.array;
    // taille d'un anneau : le dernier sommet de l'anneau reprend le premier
    let pas = 0;
    for (let m = 2; m < 64 && !pas; m++) if (Math.hypot(p[3 * m] - p[0], p[3 * m + 1] - p[1], p[3 * m + 2] - p[2]) < 1e-9) pas = m + 1;
    b.parAnneau = pas; b.anneaux = pas ? g.attributes.position.count / pas : 0;
    b.groupeFin = rig.group(b.def.joint);                           // l'articulation qui tire le bout mobile (le télescope)
    const canal = defs.get(b.def.joint)?.drive;
    b.canal = canal; b.ok = !!(pas && Number.isInteger(b.anneaux) && b.groupeFin && canal && COURSES[canal]);
    b.ecartK = 0; b.ecartLineaire = 0;
    if (!b.ok) { avert.push(`boyau ${nomDe(b)} : tube non reconnu, lié d'un bloc à son os`); continue; }
    let grp = b.seg; while (grp && !(grp.name || '').startsWith('joint:')) grp = grp.parent;
    b.groupe = grp || root;
    b.p0 = Float64Array.from(p); b.c0 = centresAnneaux(b);
    b.fin0 = new THREE.Vector3().setFromMatrixPosition(b.groupeFin.matrixWorld);
    b.versLocal = new THREE.Matrix3().setFromMatrix4(new THREE.Matrix4().copy(b.mesh.matrixWorld).invert());
  }
  // déplacement du bout mobile dans le repère du tube, pour la pose courante
  const deplacement = (b) => { root.updateMatrixWorld(true); return _v.setFromMatrixPosition(b.groupeFin.matrixWorld).sub(b.fin0).applyMatrix3(b.versLocal).clone(); };
  const parCanal = new Map();
  for (const b of boyaux) if (b.ok) { if (!parCanal.has(b.canal)) parCanal.set(b.canal, []); parCanal.get(b.canal).push(b); }
  for (const [canal, liste] of parCanal) {
    const [mn, mx] = COURSES[canal], haut = Math.abs(mx) >= Math.abs(mn) ? mx : mn;
    // 1) pleine course : coefficient k de chaque anneau = déplacement de son centre / déplacement du bout mobile
    poserBrut({ [canal]: haut });
    for (const b of liste) {
      const D = deplacement(b), L2 = D.lengthSq(), c = centresAnneaux(b);
      b.k = new Float64Array(b.anneaux);
      for (let i = 0; i < b.anneaux; i++) {
        const ex = c[3 * i] - b.c0[3 * i], ey = c[3 * i + 1] - b.c0[3 * i + 1], ez = c[3 * i + 2] - b.c0[3 * i + 2];
        const k = L2 > 1e-12 ? Math.round(4 * (ex * D.x + ey * D.y + ez * D.z) / L2) / 4 : 0;
        b.k[i] = k; if (k < 0 || k > 1) b.ok = false;
        b.ecartK = Math.max(b.ecartK, Math.hypot(ex - k * D.x, ey - k * D.y, ez - k * D.z));
      }
    }
    // 2) échantillonnage : à huit valeurs du canal, chaque sommet doit s'être déplacé de k x (déplacement du bout mobile)
    for (let q = 1; q <= 8; q++) {
      poserBrut({ [canal]: haut * q / 8 });
      for (const b of liste) {
        const D = deplacement(b), p = b.mesh.geometry.attributes.position.array, pas = b.parAnneau;
        for (let i = 0; i < b.anneaux; i++) for (let j = 0; j < pas; j++) {
          const v = 3 * (i * pas + j), k = b.k[i];
          b.ecartLineaire = Math.max(b.ecartLineaire, Math.hypot(p[v] - b.p0[v] - k * D.x, p[v + 1] - b.p0[v + 1] - k * D.y, p[v + 2] - b.p0[v + 2] - k * D.z));
        }
      }
    }
    poserBrut(); root.updateMatrixWorld(true);
    for (const b of liste) {
      if (b.ok && b.ecartK <= 5e-4 && b.ecartLineaire <= 1e-3) continue;
      b.ok = false;
      avert.push(`boyau ${nomDe(b)} : déplacement non linéaire (${(b.ecartK * 1000).toFixed(2)} mm aux centres, ${(b.ecartLineaire * 1000).toFixed(2)} mm aux sommets), lié d'un bloc à son os`);
    }
    // os d'aide partagés par tous les boyaux d'une même chaîne
    const NOMS = { 0.25: 'chaine_brin_bas', 0.5: 'chaine_boucle', 0.75: 'chaine_brin_haut' };
    for (const b of liste) {
      if (!b.ok) continue;
      b.groupe.updateMatrixWorld(true);
      const versGroupe = new THREE.Matrix4().copy(b.groupe.matrixWorld).invert().multiply(b.mesh.matrixWorld);
      for (const k of [0.25, 0.5, 0.75]) {
        if (aides.some(x => x.groupe === b.groupe && x.k === k && x.canal === canal)) continue;
        const idx = []; for (let i = 0; i < b.anneaux; i++) if (b.k[i] === k) idx.push(i);
        if (!idx.length) continue;
        const centre = new THREE.Vector3();
        for (const i of idx) centre.add(_v.set(b.c0[3 * i], b.c0[3 * i + 1], b.c0[3 * i + 2]));
        centre.divideScalar(idx.length).applyMatrix4(versGroupe);
        const anneau = idx[idx.length >> 1], deja = aides.filter(x => x.k === k).length;
        const noeud = new THREE.Object3D(); noeud.name = NOMS[k] + (deja ? '_' + (deja + 1) : '');
        noeud.userData.os = noeud.name; noeud.position.copy(centre); b.groupe.add(noeud);
        aides.push({ noeud, groupe: b.groupe, k, canal, boyau: b, anneau, versGroupe, repos: centre.clone(),
          anneauRepos: new THREE.Vector3(b.c0[3 * anneau], b.c0[3 * anneau + 1], b.c0[3 * anneau + 2]).applyMatrix4(versGroupe) });
      }
    }
  }
  // chaque os d'aide suit le centre d'un anneau témoin de son boyau
  majAides = () => {
    for (const x of aides) {
      const p = x.boyau.mesh.geometry.attributes.position.array, pas = x.boyau.parAnneau; let cx = 0, cy = 0, cz = 0;
      for (let j = 0; j < pas - 1; j++) { const k = 3 * (x.anneau * pas + j); cx += p[k]; cy += p[k + 1]; cz += p[k + 2]; }
      _v.set(cx / (pas - 1), cy / (pas - 1), cz / (pas - 1)).applyMatrix4(x.versGroupe);
      x.noeud.position.copy(x.repos).add(_v).sub(x.anneauRepos);
    }
  };
  for (const m of avert) console.warn('⚠ ' + m);
  const bons = boyaux.filter(b => b.ok);
  if (bons.length) dire(`${bons.length} boyaux dans la chaîne porte-câbles : déplacement linéaire vérifié sur 8 valeurs, écart max ${(Math.max(...bons.map(b => b.ecartLineaire)) * 1000).toFixed(3)} mm`);
}
preparerBoyaux();
function poser(canaux = {}, articulations = {}) {
  poserBrut(canaux, articulations); majAides(); root.updateMatrixWorld(true);
}

/* ------------------------------------------------------------------ */
/* Os : toute articulation du rig, plus tout nœud dont la matrice locale change                         */
/* ------------------------------------------------------------------ */
const tous = []; root.traverse(o => tous.push(o));
poser();
const repos = new Map(tous.map(o => [o, Float64Array.from(o.matrix.elements)]));
const porteurs = new Set();
const relever = () => {
  for (const o of tous) {
    if (porteurs.has(o) || o === root) continue;
    const r = repos.get(o), e = o.matrix.elements;
    for (let i = 0; i < 16; i++) if (Math.abs(e[i] - r[i]) > 1e-7) { porteurs.add(o); break; }
  }
};
for (const c of canauxPrincipaux) { const [mn, mx] = COURSES[c]; for (const v of [mn, (mn + mx) / 2, mx]) if (v !== 0) { poser({ [c]: v }); relever(); } }
for (const c of autresCanaux) for (const v of [-1, 1]) { poser({ [c]: v }); relever(); }
for (const j of defs.values()) if (j.type !== 'aim' && j.drive !== j.id && COURSES[j.drive]) { poser({}, { [j.id]: COURSES[j.drive][1] }); relever(); }
// toutes les articulations du rig et tous les maillons des chaînes, même immobiles sur les courses essayées
for (const o of tous) { const u = o.userData || {}; if ((o.name || '').startsWith('joint:') || (u.type === 'seg' && Number.isInteger(u.link))) porteurs.add(o); }
poser();

const os = [{ nom: 'rodbot', noeud: null, parent: -1, source: 'racine', type: 'racine' }];
const indiceOs = new Map();
const nomsPris = new Set(['rodbot']);   // en minuscules : les noms d'Unreal ne distinguent pas la casse
const osDe = (o) => { for (let p = o; p; p = p.parent) if (indiceOs.has(p)) return indiceOs.get(p); return 0; };
(function parcourir(o) {
  if (porteurs.has(o)) {
    const parent = osDe(o.parent), u = o.userData || {};
    let nom, type = 'segment', source = o.name, canal = null;
    if (u.os) { nom = u.os; type = 'aide'; }
    else if ((o.name || '').startsWith('joint:')) {
      const id = o.name.slice(6), d = defs.get(id);
      nom = ascii(id); type = d ? (d.type === 'rot' ? 'rotation' : d.type === 'slide' ? 'coulisse' : 'visee') : 'articulation'; canal = d && d.type !== 'aim' ? d.drive : null;
    } else if (u.type === 'seg' && Number.isInteger(u.link)) { nom = 'chaine_' + String(u.link).padStart(2, '0'); type = 'maillon'; }
    else if (u.type === 'seg') nom = `${parent ? os[parent].nom : ascii(u.id || 'piece')}_${ascii(u.seg || 'segment')}`;
    else nom = ascii(u.id || o.name || 'os');
    let unique = nom; for (let n = 2; nomsPris.has(unique.toLowerCase()); n++) unique = `${nom}_${n}`;
    nomsPris.add(unique.toLowerCase());
    indiceOs.set(o, os.length);
    os.push({ nom: unique, noeud: o, parent, source, type, canal });
  }
  for (const c of o.children) parcourir(c);
})(root);

const IDENT = new THREE.Matrix4();
const mondeOs = (b) => (b.noeud ? b.noeud.matrixWorld : IDENT);
for (const b of os) {
  b.monde0 = mondeOs(b).clone();
  const p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3(); b.monde0.decompose(p, q, s);
  if (Math.abs(s.x - 1) > 1e-6 || Math.abs(s.y - 1) > 1e-6 || Math.abs(s.z - 1) > 1e-6) { console.error(`Os ${b.nom} : échelle ${s.toArray().map(x => x.toFixed(4))} (attendu 1)`); process.exit(1); }
}
const _m = new THREE.Matrix4(), _p = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3();
/** Transformation locale d'un os (par rapport à son os parent) dans la pose courante. */
function localeOs(b, t, r) {
  if (b.parent < 0) { t.set(0, 0, 0); r.set(0, 0, 0, 1); return; }
  _m.copy(mondeOs(os[b.parent])).invert().multiply(mondeOs(b)).decompose(t, r, _s);
}
for (const b of os) {
  b.t0 = new THREE.Vector3(); b.r0 = new THREE.Quaternion(); localeOs(b, b.t0, b.r0);
  // rotation de repos nulle, au bruit de calcul près : identité exacte (elle n'est alors pas écrite dans le fichier)
  if (b.r0.x * b.r0.x + b.r0.y * b.r0.y + b.r0.z * b.r0.z < 1e-24) b.r0.set(0, 0, 0, 1);
}
dire(`${os.length} os (${os.filter(b => b.type === 'aide').length} os d'aide pour les boyaux de la chaîne)`);

/* ------------------------------------------------------------------ */
/* Matériaux                                                           */
/* ------------------------------------------------------------------ */
const lots = new Map();        // signature -> lot
const lotDuMateriau = new Map();
const nomsLots = new Set(), groupesEtiquettes = [];   // noms en minuscules, comme pour les os
const ignores = { decoupes: 0, invisibles: 0 };
/** Couleur de fond d'une toile (moyenne des couleurs d'un dégradé), en linéaire ; null si elle n'a pas de fond plein. */
function fondDe(img) {
  if (!img || !img.faux || img.fond == null) return null;
  const somme = new THREE.Color(0, 0, 0), k = new THREE.Color(); let n = 0;
  for (const css of Array.isArray(img.fond) ? img.fond : [img.fond]) {
    if (typeof css !== 'string' || !/^(#[0-9a-f]{3,8}|rgb|hsl|[a-z]+$)/i.test(css.trim())) continue;
    k.setRGB(-1, -1, -1).setStyle(css.trim());
    if (k.r < 0) continue;                                         // couleur non reconnue
    somme.add(k); n++;
  }
  return n ? somme.multiplyScalar(1 / n) : null;
}
function decrire(m) {
  const cle = (m.userData && m.userData.key) || m.name || 'materiau';
  const img = m.map && m.map.image, toile = !!(img && img.faux), fond = toile ? fondDe(img) : null;
  if (toile && m.alphaTest > 0 && !fond) return null;              // autocollant découpé : rien à montrer sans sa texture
  const c = m.color ? m.color.clone() : new THREE.Color(1, 1, 1);
  if (fond) c.multiply(fond);
  const em = new THREE.Color(0, 0, 0);
  if (m.emissive && m.emissiveIntensity > 0) {
    em.copy(m.emissive).multiplyScalar(m.emissiveIntensity);
    if (m.emissiveMap && m.emissiveMap.image && m.emissiveMap.image.faux) em.multiply(fondDe(m.emissiveMap.image) || new THREE.Color(0, 0, 0));
  }
  const emissif = em.r + em.g + em.b > 1e-4;
  const nom = ascii(cle);
  return {
    nom, cle, toile, etiquette: toile && !emissif,
    couleur: [c.r, c.g, c.b], opacite: m.transparent ? (m.opacity ?? 1) : 1,
    metal: m.metalness ?? 0, rugosite: m.roughness ?? 1,
    emission: [em.r, em.g, em.b],
    vernis: m.clearcoat || 0, vernisRugosite: m.clearcoatRoughness || 0,
    transmission: m.transmission || 0, ior: m.ior ?? 1.5,
    doubleFace: m.side === THREE.DoubleSide,
  };
}
function lotDe(m) {
  if (lotDuMateriau.has(m)) return lotDuMateriau.get(m);
  const d = decrire(m); let lot = null;
  if (d && d.etiquette && !SEPAREES) {
    // étiquettes sans texture : un matériau par couleur voisine (16/255 au plus d'écart par composante sRGB),
    // pour garder un nombre de matériaux raisonnable dans Unreal
    const octets = (c) => { const h = new THREE.Color(...c).getHex(); return [h >> 16, (h >> 8) & 255, h & 255]; };
    const o = octets(d.couleur);
    lot = groupesEtiquettes.find(g => g.opacite === d.opacite && g.doubleFace === d.doubleFace && g.octets.every((x, i) => Math.abs(x - o[i]) <= 16));
    if (!lot) {
      const base = 'etiquette_' + new THREE.Color(...d.couleur).getHexString(); let nom = base;
      for (let n = 2; nomsLots.has(nom.toLowerCase()); n++) nom = `${base}_${n}`;
      nomsLots.add(nom.toLowerCase());
      lot = { ...d, nom, octets: o, cles: new Set(), entrees: [], triangles: 0 };
      groupesEtiquettes.push(lot); lots.set('etiquette:' + nom, lot);
    }
    lot.cles.add(d.cle);
  } else if (d) {
    const r = (x) => Math.round(x * 1000) / 1000;
    const sig = JSON.stringify([d.nom, d.couleur.map(r), r(d.opacite), r(d.metal), r(d.rugosite), d.emission.map(r), r(d.vernis), r(d.vernisRugosite), r(d.transmission), r(d.ior), d.doubleFace]);
    lot = lots.get(sig);
    if (!lot) {
      let nom = d.nom; for (let n = 2; nomsLots.has(nom.toLowerCase()); n++) nom = `${d.nom}_${n}`;
      nomsLots.add(nom.toLowerCase());
      lot = { ...d, nom, cles: new Set(), entrees: [], triangles: 0 };
      lots.set(sig, lot);
    }
    lot.cles.add(d.cle);
  }
  lotDuMateriau.set(m, lot);
  return lot;
}

/* ------------------------------------------------------------------ */
/* Maillages : rattachement aux os                                      */
/* ------------------------------------------------------------------ */
const entrees = [];
root.traverse(o => {
  if (!o.isMesh || !o.geometry || !o.geometry.attributes.position) return;
  for (let p = o; p; p = p.parent) if (!p.visible) { ignores.invisibles++; return; }
  const P = o.geometry.attributes.position;
  if (P.isInterleavedBufferAttribute || P.itemSize !== 3) throw new Error('Attribut de position non pris en charge : ' + o.name);
  if (Array.isArray(o.material) || (o.geometry.groups && o.geometry.groups.length > 1)) throw new Error('Maillage à plusieurs matériaux non pris en charge : ' + o.name);
  const lot = lotDe(o.material);
  if (!lot) { ignores.decoupes++; return; }
  const e = { mesh: o, lot, os: osDe(o), osAnneaux: null, parAnneau: 0, garde: null, triangles: o.geometry.index ? o.geometry.index.count / 3 : P.count / 3 };
  const b = boyaux.find(x => x.mesh === o);
  if (b && b.ok) {
    e.parAnneau = b.parAnneau; e.osAnneaux = new Uint16Array(b.anneaux);
    const osFin = osDe(rig.group(b.def.joint));
    for (let i = 0; i < b.anneaux; i++) {
      const k = b.k[i];
      if (k === 0) e.osAnneaux[i] = e.os;
      else if (k === 1) e.osAnneaux[i] = osFin;
      else e.osAnneaux[i] = indiceOs.get(aides.find(x => x.groupe === b.groupe && x.k === k && x.canal === b.canal).noeud);
    }
  }
  entrees.push(e); lot.entrees.push(e);
});

/* ------------------------------------------------------------------ */
/* Mode léger : retirer les petites pièces métalliques (visserie, raccords, graisseurs)                 */
/* Les meshes du modèle sont fusionnés par matériau dans chaque pièce. On les redécoupe en morceaux
 * (triangles qui partagent des sommets), on regroupe les petits morceaux qui se touchent (tête, rondelle
 * et écrou d'une même vis) et on retire les groupes dont la plus grande dimension est sous le seuil.
 * Sont gardés :
 *  - un petit morceau qui touche un morceau moyen de la même pièce (une tête sur sa vis longue, une borne
 *    sur son relais) ;
 *  - un groupe qui n'est pas surtout en métal (boutons, voyants, étiquettes, capuchons, joints) ;
 *  - tout ce qui est lié à un os de commande (leviers, boutons, porte : articulations ctl, btn et acc). */
/* ------------------------------------------------------------------ */
function souderPositions(p, n) {
  let cap = 1; while (cap < n * 2) cap <<= 1;
  const table = new Int32Array(cap).fill(-1), masque = cap - 1, id = new Uint32Array(n), rep = new Uint32Array(n); let nb = 0;
  for (let i = 0; i < n; i++) {
    const x = Math.round(p[3 * i] * 1e5), y = Math.round(p[3 * i + 1] * 1e5), z = Math.round(p[3 * i + 2] * 1e5);
    let h = Math.imul(x, 73856093) ^ Math.imul(y, 19349663) ^ Math.imul(z, 83492791); h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12;
    let c = h & masque;
    for (;;) {
      const j = table[c];
      if (j === -1) { table[c] = nb; rep[nb] = i; id[i] = nb++; break; }
      const k = rep[j];
      if (Math.round(p[3 * k] * 1e5) === x && Math.round(p[3 * k + 1] * 1e5) === y && Math.round(p[3 * k + 2] * 1e5) === z) { id[i] = j; break; }
      c = (c + 1) & masque;
    }
  }
  return { id, nb };
}
const statsLeger = { morceaux: 0, retires: 0, triangles: 0, groupesNonMetalliquesGardes: 0 };
function allegerNoeud(liste) {
  const M = [];   // morceaux : { e, bbox [6], dim }
  for (const e of liste) {
    if (e.osAnneaux) continue;
    const g = e.mesh.geometry, p = g.attributes.position.array, n = g.attributes.position.count, I = g.index ? g.index.array : null, nt = e.triangles;
    const { id, nb } = souderPositions(p, n);
    const pere = new Uint32Array(nb); for (let i = 0; i < nb; i++) pere[i] = i;
    const trouver = (x) => { while (pere[x] !== x) { pere[x] = pere[pere[x]]; x = pere[x]; } return x; };
    for (let t = 0; t < nt; t++) {
      const i0 = id[I ? I[3 * t] : 3 * t], i1 = id[I ? I[3 * t + 1] : 3 * t + 1], i2 = id[I ? I[3 * t + 2] : 3 * t + 2];
      const r0 = trouver(i0), r1 = trouver(i1); if (r0 !== r1) pere[r1] = r0;
      const r2 = trouver(i2), r = trouver(i0); if (r2 !== r) pere[r2] = r;
    }
    const num = new Int32Array(nb).fill(-1), debut = M.length;
    e.morceau = new Int32Array(nt);
    for (let t = 0; t < nt; t++) {
      const r = trouver(id[I ? I[3 * t] : 3 * t]);
      if (num[r] < 0) { num[r] = M.length; M.push({ e, b: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], tri: 0 }); }
      const m = M[num[r]]; m.tri++; e.morceau[t] = num[r] - debut;
      for (let k = 0; k < 3; k++) {
        const v = I ? I[3 * t + k] : 3 * t + k;
        for (let c = 0; c < 3; c++) { const x = p[3 * v + c]; if (x < m.b[c]) m.b[c] = x; if (x > m.b[c + 3]) m.b[c + 3] = x; }
      }
    }
    e.debutMorceaux = debut;
  }
  for (const m of M) m.dim = Math.max(m.b[3] - m.b[0], m.b[4] - m.b[1], m.b[5] - m.b[2]);
  statsLeger.morceaux += M.length;
  const TOL = 0.0003, MOYEN = 4 * SEUIL;
  const touche = (a, b) => a[0] <= b[3] + TOL && b[0] <= a[3] + TOL && a[1] <= b[4] + TOL && b[1] <= a[4] + TOL && a[2] <= b[5] + TOL && b[2] <= a[5] + TOL;
  const ordre = M.map((_, i) => i).filter(i => M[i].dim < MOYEN).sort((i, j) => M[i].b[0] - M[j].b[0]);
  const pere = new Int32Array(M.length); for (let i = 0; i < M.length; i++) pere[i] = i;
  const trouver = (x) => { while (pere[x] !== x) { pere[x] = pere[pere[x]]; x = pere[x]; } return x; };
  const protege = new Uint8Array(M.length);
  for (let u = 0; u < ordre.length; u++) {
    const i = ordre[u], A = M[i];
    for (let w = u + 1; w < ordre.length; w++) {
      const j = ordre[w], B = M[j];
      if (B.b[0] > A.b[3] + TOL) break;
      if (!touche(A.b, B.b)) continue;
      const pa = A.dim < SEUIL, pb = B.dim < SEUIL;
      if (pa && pb) { const ra = trouver(i), rb = trouver(j); if (ra !== rb) pere[rb] = ra; }
      else if (pa) protege[i] = 1; else if (pb) protege[j] = 1;
    }
  }
  const groupes = new Map();
  for (let i = 0; i < M.length; i++) {
    if (M[i].dim >= SEUIL) continue;
    const r = trouver(i); let g = groupes.get(r);
    if (!g) groupes.set(r, g = { b: [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity], membres: [], protege: false });
    g.membres.push(i); if (protege[i]) g.protege = true;
    for (let c = 0; c < 3; c++) { if (M[i].b[c] < g.b[c]) g.b[c] = M[i].b[c]; if (M[i].b[c + 3] > g.b[c + 3]) g.b[c + 3] = M[i].b[c + 3]; }
  }
  const retire = new Uint8Array(M.length);
  for (const g of groupes.values()) {
    if (g.protege || Math.max(g.b[3] - g.b[0], g.b[4] - g.b[1], g.b[5] - g.b[2]) >= SEUIL) continue;
    let metal = 0, total = 0;
    for (const i of g.membres) { total += M[i].tri; if (M[i].e.lot.metal >= 0.5) metal += M[i].tri; }
    if (2 * metal <= total) { statsLeger.groupesNonMetalliquesGardes++; continue; }
    for (const i of g.membres) { retire[i] = 1; statsLeger.retires++; statsLeger.triangles += M[i].tri; }
  }
  for (const e of liste) {
    if (!e.morceau) continue;
    let reste = 0; e.garde = new Uint8Array(e.triangles);
    for (let t = 0; t < e.triangles; t++) if (!retire[e.debutMorceaux + e.morceau[t]]) { e.garde[t] = 1; reste++; }
    e.morceau = null; e.trianglesGardes = reste;
  }
}
if (LEGER) {
  // os de commande : articulations ctl, btn et acc du rig, et leurs descendants
  const commande = os.map(() => false);
  os.forEach((b, i) => { commande[i] = /^joint:(ctl|btn|acc):/.test(b.source || '') || (b.parent >= 0 && commande[b.parent]); });
  const parNoeud = new Map();
  for (const e of entrees) { if (commande[e.os]) continue; const k = e.mesh.parent; if (!parNoeud.has(k)) parNoeud.set(k, []); parNoeud.get(k).push(e); }
  for (const liste of parNoeud.values()) allegerNoeud(liste);
  dire(`mode léger (seuil ${(SEUIL * 1000).toFixed(0)} mm) : ${statsLeger.retires} morceaux retirés sur ${statsLeger.morceaux}, ${statsLeger.triangles} triangles en moins`);
}

/* ------------------------------------------------------------------ */
/* Soudure des sommets, par matériau                                    */
/* ------------------------------------------------------------------ */
class Soudeur {
  constructor(max) {
    this.pos = new Float32Array(max * 3); this.nor = new Float32Array(max * 3); this.uv = new Float32Array(max * 2); this.os = new Uint16Array(max);
    let cap = 16; while (cap < max * 2) cap <<= 1;
    this.table = new Int32Array(cap).fill(-1); this.masque = cap - 1; this.n = 0;
  }
  ajouter(px, py, pz, nx, ny, nz, u, v, o) {
    px = Math.fround(px); py = Math.fround(py); pz = Math.fround(pz); nx = Math.fround(nx); ny = Math.fround(ny); nz = Math.fround(nz); u = Math.fround(u); v = Math.fround(v);
    const a = Math.round(px * 1e5), b = Math.round(py * 1e5), c = Math.round(pz * 1e5), d = Math.round(nx * 1e3), e = Math.round(ny * 1e3), f = Math.round(nz * 1e3), g = Math.round(u * 4096), h = Math.round(v * 4096);
    let k = Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791) ^ Math.imul(d, 0x27d4eb2d) ^ Math.imul(e, 0x165667b1) ^ Math.imul(f, 0x9e3779b1) ^ Math.imul(g, 0x85ebca6b) ^ Math.imul(h, 0xc2b2ae35) ^ Math.imul(o + 1, 0x2545f491);
    k ^= k >>> 15; k = Math.imul(k, 0x2c1b3c6d); k ^= k >>> 12;
    const P = this.pos, N = this.nor, U = this.uv, O = this.os, T = this.table, masque = this.masque;
    let s = k & masque;
    for (;;) {
      const j = T[s];
      if (j === -1) break;
      if (O[j] === o && Math.round(P[3 * j] * 1e5) === a && Math.round(P[3 * j + 1] * 1e5) === b && Math.round(P[3 * j + 2] * 1e5) === c &&
          Math.round(N[3 * j] * 1e3) === d && Math.round(N[3 * j + 1] * 1e3) === e && Math.round(N[3 * j + 2] * 1e3) === f &&
          Math.round(U[2 * j] * 4096) === g && Math.round(U[2 * j + 1] * 4096) === h) return j;
      s = (s + 1) & masque;
    }
    const j = this.n++;
    T[s] = j; P[3 * j] = px; P[3 * j + 1] = py; P[3 * j + 2] = pz; N[3 * j] = nx; N[3 * j + 1] = ny; N[3 * j + 2] = nz; U[2 * j] = u; U[2 * j + 1] = v; O[j] = o;
    return j;
  }
}

poser();
const echantillons = [];   // { lot, sortie, mesh, sommet, boyau } pour la vérification de bout en bout
const stats = { trianglesSource: 0, triangles: 0, degeneres: 0, coins: 0, sommets: 0 };
const listeLots = [...lots.values()].filter(l => l.entrees.length);
const normale = new THREE.Matrix3();
for (const lot of listeLots) {
  let coins = 0;
  for (const e of lot.entrees) coins += 3 * (e.garde ? e.trianglesGardes : e.triangles);
  const S = new Soudeur(Math.max(coins, 1)), idx = new Uint32Array(coins), debutEch = echantillons.length; let ni = 0;
  for (const e of lot.entrees) {
    const g = e.mesh.geometry, pa = g.attributes.position.array, na = g.attributes.normal ? g.attributes.normal.array : null, ua = g.attributes.uv ? g.attributes.uv.array : null;
    const ia = g.index ? g.index.array : null, nt = e.triangles, w = e.mesh.matrixWorld.elements;
    const nm = normale.getNormalMatrix(e.mesh.matrixWorld).elements, miroir = e.mesh.matrixWorld.determinant() < 0;
    const pasEch = e.osAnneaux ? 5 : Math.max(1, Math.floor(nt / 8)), P = S.pos;
    let du = false;   // un échantillon est dû : il sera pris sur le prochain triangle gardé
    stats.trianglesSource += nt;
    for (let t = 0; t < nt; t++) {
      if (t % pasEch === 0) du = true;
      if (e.garde && !e.garde[t]) continue;
      let i0 = 0, i1 = 0, i2 = 0, v0 = 0;
      for (let k = 0; k < 3; k++) {
        const v = ia ? ia[3 * t + k] : 3 * t + k;
        const x = pa[3 * v], y = pa[3 * v + 1], z = pa[3 * v + 2];
        const wx = w[0] * x + w[4] * y + w[8] * z + w[12], wy = w[1] * x + w[5] * y + w[9] * z + w[13], wz = w[2] * x + w[6] * y + w[10] * z + w[14];
        let nx = 0, ny = 1, nz = 0;
        if (na) {
          const p = na[3 * v], q = na[3 * v + 1], r = na[3 * v + 2];
          nx = nm[0] * p + nm[3] * q + nm[6] * r; ny = nm[1] * p + nm[4] * q + nm[7] * r; nz = nm[2] * p + nm[5] * q + nm[8] * r;
          const l = Math.hypot(nx, ny, nz); if (l > 1e-12) { nx /= l; ny /= l; nz /= l; } else { nx = 0; ny = 1; nz = 0; }
        }
        const o = e.osAnneaux ? e.osAnneaux[Math.floor(v / e.parAnneau)] : e.os;
        const j = S.ajouter(wx, wy, wz, nx, ny, nz, ua ? ua[2 * v] : 0, ua ? 1 - ua[2 * v + 1] : 0, o);   // V renversé : origine en haut à gauche dans glTF
        if (k === 0) { i0 = j; v0 = v; } else if (k === 1) i1 = j; else i2 = j;
      }
      // triangles dégénérés : deux coins soudés, ou aire nulle (sous un millionième de mm2)
      if (i0 === i1 || i1 === i2 || i0 === i2) { stats.degeneres++; continue; }
      const ax = P[3 * i1] - P[3 * i0], ay = P[3 * i1 + 1] - P[3 * i0 + 1], az = P[3 * i1 + 2] - P[3 * i0 + 2], bx = P[3 * i2] - P[3 * i0], by = P[3 * i2 + 1] - P[3 * i0 + 1], bz = P[3 * i2 + 2] - P[3 * i0 + 2];
      const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
      if (cx * cx + cy * cy + cz * cz < 4e-24) { stats.degeneres++; continue; }
      idx[ni++] = i0; if (miroir) { idx[ni++] = i2; idx[ni++] = i1; } else { idx[ni++] = i1; idx[ni++] = i2; }
      if (du) { du = false; echantillons.push({ lot, sortie: i0, mesh: e.mesh, sommet: v0, boyau: !!e.osAnneaux }); }
    }
  }
  // retirer les sommets que seuls des triangles dégénérés utilisaient
  let n = S.n;
  {
    const vu = new Uint8Array(S.n); for (let i = 0; i < ni; i++) vu[idx[i]] = 1;
    const rang = new Uint32Array(S.n); n = 0;
    for (let j = 0; j < S.n; j++) {
      if (!vu[j]) continue;
      if (n !== j) { for (let c = 0; c < 3; c++) { S.pos[3 * n + c] = S.pos[3 * j + c]; S.nor[3 * n + c] = S.nor[3 * j + c]; } S.uv[2 * n] = S.uv[2 * j]; S.uv[2 * n + 1] = S.uv[2 * j + 1]; S.os[n] = S.os[j]; }
      rang[j] = n++;
    }
    if (n !== S.n) {
      for (let i = 0; i < ni; i++) idx[i] = rang[idx[i]];
      for (let i = debutEch; i < echantillons.length; i++) echantillons[i].sortie = rang[echantillons[i].sortie];
    }
  }
  lot.n = n; lot.pos = S.pos.subarray(0, 3 * n); lot.nor = S.nor.subarray(0, 3 * n); lot.uv = S.uv.subarray(0, 2 * n); lot.os = S.os.subarray(0, n);
  lot.idx = idx.subarray(0, ni); lot.triangles = ni / 3;
  stats.coins += coins; stats.sommets += n; stats.triangles += lot.triangles;
}
const lotsUtiles = listeLots.filter(l => l.triangles > 0);
dire(`${stats.triangles} triangles, ${stats.sommets} sommets soudés (${stats.coins} avant soudure), ${lotsUtiles.length} matériaux`);

/* ------------------------------------------------------------------ */
/* Actions cuites                                                       */
/* ------------------------------------------------------------------ */
const actions = [];
const SEUIL_T = 1e-6, SEUIL_R = 1e-10;   // un micromètre ; 1 - cos(angle / 2), soit 0,0016 degré
for (const A of ACTIONS) {
  const canal = A.canal || A.nom;
  if (!rig.has(canal) || !COURSES[canal]) continue;
  if (A.articulation && !defs.has(A.articulation)) continue;
  const [de, vers] = COURSES[canal], n = Math.round(A.duree * IPS) + 1;
  const temps = new Float32Array(n), T = os.map(() => new Float32Array(3 * n)), R = os.map(() => new Float32Array(4 * n));
  const t = new THREE.Vector3(), r = new THREE.Quaternion(), prec = os.map(b => b.r0.clone());   // signe des quaternions : continu depuis la pose de repos
  // écart maximal à la pose de repos, mesuré en double précision avant l'arrondi des clés en simple précision
  const ecartT = new Float64Array(os.length), ecartR = new Float64Array(os.length);
  for (let f = 0; f < n; f++) {
    const v = de + (vers - de) * f / (n - 1);
    temps[f] = f / IPS;
    if (A.articulation) poser({}, { [A.articulation]: v }); else poser({ [canal]: v });
    for (let i = 0; i < os.length; i++) {
      const b = os[i];
      localeOs(b, t, r);
      if (b.parent >= 0 && (Math.abs(_s.x - 1) > 1e-6 || Math.abs(_s.y - 1) > 1e-6 || Math.abs(_s.z - 1) > 1e-6)) { console.error(`Action ${A.nom} : l'os ${b.nom} prend une échelle (${_s.toArray().map(x => x.toFixed(5))}) ; l'export ne gère que translation et rotation`); process.exit(1); }
      ecartT[i] = Math.max(ecartT[i], t.distanceTo(b.t0)); ecartR[i] = Math.max(ecartR[i], 1 - Math.abs(r.dot(b.r0)));
      if (prec[i].dot(r) < 0) r.set(-r.x, -r.y, -r.z, -r.w);
      prec[i].copy(r);
      T[i][3 * f] = t.x; T[i][3 * f + 1] = t.y; T[i][3 * f + 2] = t.z;
      R[i][4 * f] = r.x; R[i][4 * f + 1] = r.y; R[i][4 * f + 2] = r.z; R[i][4 * f + 3] = r.w;
    }
  }
  // un os qui bouge reçoit ses deux pistes (translation et rotation), même si une seule varie : l'importateur n'a
  // rien à deviner. Les autres os gardent la pose de liaison.
  const pistes = [], mobiles = [];
  for (let i = 0; i < os.length; i++) {
    if (!(ecartT[i] > SEUIL_T || ecartR[i] > SEUIL_R)) continue;
    mobiles.push(i);
    pistes.push({ os: i, chemin: 'translation', valeurs: T[i] }, { os: i, chemin: 'rotation', valeurs: R[i] });
  }
  actions.push({ ...A, canal, de, vers, images: n, temps, pistes, mobiles });
}
poser();
dire(`${actions.length} actions cuites à ${IPS} images par seconde`);

/* ------------------------------------------------------------------ */
/* Écriture du GLB                                                      */
/* ------------------------------------------------------------------ */
const glb = new EcrivainGLB('RodBot LP, outils/export-unreal.mjs');
const J = glb.json;
const arr = (v, n = 6) => v.map(x => +x.toFixed(n));
for (const b of os) {
  const n = { name: b.nom };
  if (b.t0.lengthSq() > 0) n.translation = b.t0.toArray();
  if (b.r0.x !== 0 || b.r0.y !== 0 || b.r0.z !== 0) { const q = b.r0.clone().normalize(); n.rotation = [q.x, q.y, q.z, q.w]; }
  J.nodes.push(n);
}
os.forEach((b, i) => { if (b.parent >= 0) (J.nodes[b.parent].children ||= []).push(i); });
const extensions = new Set();
for (const lot of lotsUtiles) {
  // sans l'extension de transmission (--materiaux-simples), un verre ou une lentille sort en transparence simple
  const alpha = SIMPLE && lot.transmission > 0 ? Math.min(lot.opacite, Math.max(0.08, 1 - lot.transmission)) : lot.opacite;
  const m = {
    name: lot.nom,
    pbrMetallicRoughness: { baseColorFactor: arr([...lot.couleur, alpha]), metallicFactor: +lot.metal.toFixed(4), roughnessFactor: +lot.rugosite.toFixed(4) },
  };
  const e = lot.emission, emax = Math.max(...e);
  if (emax > 1e-4) {
    m.emissiveFactor = arr(emax > 1 ? e.map(x => x / emax) : e);
    if (emax > 1 && !SIMPLE) { (m.extensions ||= {}).KHR_materials_emissive_strength = { emissiveStrength: +emax.toFixed(4) }; extensions.add('KHR_materials_emissive_strength'); }
  }
  if (alpha < 1) m.alphaMode = 'BLEND';
  if (lot.doubleFace) m.doubleSided = true;
  if (!SIMPLE) {
    if (lot.vernis > 0) { (m.extensions ||= {}).KHR_materials_clearcoat = { clearcoatFactor: +lot.vernis.toFixed(4), clearcoatRoughnessFactor: +lot.vernisRugosite.toFixed(4) }; extensions.add('KHR_materials_clearcoat'); }
    if (lot.transmission > 0) {
      (m.extensions ||= {}).KHR_materials_transmission = { transmissionFactor: +lot.transmission.toFixed(4) }; extensions.add('KHR_materials_transmission');
      if (Math.abs(lot.ior - 1.5) > 1e-3) { m.extensions.KHR_materials_ior = { ior: +lot.ior.toFixed(4) }; extensions.add('KHR_materials_ior'); }
    }
  }
  J.materials.push(m);
}
if (extensions.size) J.extensionsUsed = [...extensions].sort();
const OS8 = os.length <= 256;
const primitives = lotsUtiles.map((lot, i) => {
  const n = lot.n, liaisons = OS8 ? new Uint8Array(4 * n) : new Uint16Array(4 * n), poids = new Float32Array(4 * n);
  for (let k = 0; k < n; k++) { liaisons[4 * k] = lot.os[k]; poids[4 * k] = 1; }
  return {
    attributes: {
      POSITION: glb.accesseur(lot.pos, 'VEC3', { cible: GL.TABLEAU, bornes: true }),
      NORMAL: glb.accesseur(lot.nor, 'VEC3', { cible: GL.TABLEAU }),
      TEXCOORD_0: glb.accesseur(lot.uv, 'VEC2', { cible: GL.TABLEAU }),
      JOINTS_0: glb.accesseur(liaisons, 'VEC4', { cible: GL.TABLEAU }),
      WEIGHTS_0: glb.accesseur(poids, 'VEC4', { cible: GL.TABLEAU }),
    },
    indices: glb.accesseur(lot.idx, 'SCALAR', { cible: GL.INDICES }),
    material: i, mode: 4,
  };
});
J.meshes.push({ name: 'RodBot_LP', primitives });
const inverses = new Float32Array(16 * os.length);
os.forEach((b, i) => inverses.set(_m.copy(b.monde0).invert().elements, 16 * i));
J.skins.push({ name: 'RodBot_LP_armature', joints: os.map((_, i) => i), skeleton: 0, inverseBindMatrices: glb.accesseur(inverses, 'MAT4') });
J.nodes.push({ name: 'RodBot_LP', mesh: 0, skin: 0 });   // nom distinct de l'os racine « rodbot », même sans tenir compte de la casse
J.scenes[0].nodes = [0, os.length];
J.scenes[0].name = 'RodBot_LP';
for (const A of actions) {
  const entree = glb.accesseur(A.temps, 'SCALAR', { bornes: true });
  const an = { name: A.nom, samplers: [], channels: [] };
  for (const p of A.pistes) {
    an.samplers.push({ input: entree, output: glb.accesseur(p.valeurs, p.chemin === 'rotation' ? 'VEC4' : 'VEC3'), interpolation: 'LINEAR' });
    an.channels.push({ sampler: an.samplers.length - 1, target: { node: p.os, path: p.chemin } });
  }
  if (an.channels.length) J.animations.push(an);
}
fs.mkdirSync(SORTIE, { recursive: true });
const fichier = path.join(SORTIE, NOM + '.glb');
const octets = glb.ecrire(fichier);
dire(`écrit : ${fichier} (${(octets / 1048576).toFixed(1)} Mo)`);

/* ------------------------------------------------------------------ */
/* Contrôle du fichier écrit                                            */
/* ------------------------------------------------------------------ */
const relu = lireGLB(fs.readFileSync(fichier));
const controle = verifierGLB(relu.json, relu.bin);
if (controle.erreurs.length) { console.error('Contrôle du GLB : ' + controle.erreurs.length + ' erreur(s)\n - ' + controle.erreurs.join('\n - ')); process.exitCode = 1; }
else dire(`contrôle de structure réussi : ${controle.resume.sommets} sommets, ${controle.resume.triangles} triangles, ${controle.resume.os} os, ${controle.resume.actions.length} actions`);

/* ------------------------------------------------------------------ */
/* Vérification de bout en bout : lecteur glTF de three.js contre le rig */
/* ------------------------------------------------------------------ */
let preuve = null, T3Revision = '', erreurPreuve = null;
if (VERIFIER) try {
  // Lecteur indépendant du modèle : le GLTFLoader et l'AnimationMixer du simulateur (three r187, alors que le
  // modèle est construit ici avec le three de 3d/vendor). Le lot d'addons importe « three » : on le dirige vers
  // le three du même dossier.
  const VENDEUR = pathToFileURL(path.join(RACINE, 'simulateur/vendor') + path.sep).href;
  register('data:text/javascript,' + encodeURIComponent(`const V = ${JSON.stringify(VENDEUR)};
export async function resolve(s, c, suivant) {
  if (s === 'three' && c.parentURL && c.parentURL.startsWith(V)) return { url: V + 'three.module.min.js', shortCircuit: true };
  return suivant(s, c);
}`), import.meta.url);
  const T3 = await import(VENDEUR + 'three.module.min.js');
  T3Revision = T3.REVISION;
  const { GLTFLoader } = await import(VENDEUR + 'three-addons.min.js');
  const d = fs.readFileSync(fichier);
  const gltf = await new Promise((ok, ko) => new GLTFLoader().parse(d.buffer.slice(d.byteOffset, d.byteOffset + d.byteLength), '', ok, ko));
  const peaux = []; gltf.scene.traverse(o => { if (o.isSkinnedMesh) peaux.push(o); });
  if (peaux.length !== lotsUtiles.length) throw new Error(`Vérification : ${peaux.length} maillages lus pour ${lotsUtiles.length} matériaux`);
  peaux.forEach((p, i) => { if (p.geometry.attributes.position.count !== lotsUtiles[i].n || p.material.name !== lotsUtiles[i].nom) throw new Error('Vérification : ordre des primitives inattendu (' + p.material.name + ')'); });
  const rang = new Map(lotsUtiles.map((l, i) => [l, i]));
  const lu = new T3.Vector3(), attendu = new THREE.Vector3();
  const mesurer = () => {
    gltf.scene.updateMatrixWorld(true);
    let max = 0, maxBoyau = 0, somme = 0;
    for (const s of echantillons) {
      const peau = peaux[rang.get(s.lot)];
      peau.getVertexPosition(s.sortie, lu).applyMatrix4(peau.matrixWorld);
      attendu.fromBufferAttribute(s.mesh.geometry.attributes.position, s.sommet).applyMatrix4(s.mesh.matrixWorld);
      const e = Math.hypot(lu.x - attendu.x, lu.y - attendu.y, lu.z - attendu.z); somme += e;
      if (s.boyau) { if (e > maxBoyau) maxBoyau = e; } else if (e > max) max = e;
    }
    return { max, maxBoyau, moyenne: somme / Math.max(1, echantillons.length) };
  };
  poser();
  const auRepos = mesurer();
  // normales et UV au repos : le fichier doit redonner ceux du modèle (normales dans le repère monde, V renversé)
  let ecartNormale = 0, ecartUV = 0;
  {
    const nm = new THREE.Matrix3(), n = new THREE.Vector3();
    for (const s of echantillons) {
      const g = s.mesh.geometry.attributes, G = peaux[rang.get(s.lot)].geometry.attributes, j = s.sortie;
      if (g.normal) {
        n.fromBufferAttribute(g.normal, s.sommet).applyMatrix3(nm.getNormalMatrix(s.mesh.matrixWorld)).normalize();
        ecartNormale = Math.max(ecartNormale, Math.acos(Math.min(1, n.x * G.normal.getX(j) + n.y * G.normal.getY(j) + n.z * G.normal.getZ(j))) * 180 / Math.PI);
      }
      if (g.uv) ecartUV = Math.max(ecartUV, Math.abs(g.uv.getX(s.sommet) - G.uv.getX(j)), Math.abs(1 - g.uv.getY(s.sommet) - G.uv.getY(j)));
    }
  }
  preuve = { echantillons: echantillons.length, boyaux: echantillons.filter(s => s.boyau).length, repos: auRepos, ecartNormale, ecartUV, actions: [] };
  for (const A of actions) {
    const clip = gltf.animations.find(c => c.name === A.nom);
    if (!clip) { preuve.actions.push({ nom: A.nom, absente: true }); continue; }
    const mixer = new T3.AnimationMixer(gltf.scene), act = mixer.clipAction(clip); act.play();
    const duree = (A.images - 1) / IPS, bilan = { nom: A.nom, pistes: clip.tracks.length, duree: clip.duration, surImage: 0, entreImages: 0, boyauxSurImage: 0, boyauxEntreImages: 0 };
    const instants = [0, 0.1, 0.25, 0.5, 0.75, 0.9, 1].map(k => ({ t: Math.round(k * (A.images - 1)) / IPS, cle: true }))
      .concat([0.13, 0.37, 0.61, 0.87].map(k => ({ t: (Math.floor(k * (A.images - 2)) + 0.5) / IPS, cle: false })));
    for (const { t, cle } of instants) {
      act.time = t; mixer.update(0);   // pose exacte à l'instant t (sans bouclage à la dernière image)
      const v = A.de + (A.vers - A.de) * t / duree;
      if (A.articulation) poser({}, { [A.articulation]: v }); else poser({ [A.canal]: v });
      const m = mesurer();
      if (cle) { bilan.surImage = Math.max(bilan.surImage, m.max); bilan.boyauxSurImage = Math.max(bilan.boyauxSurImage, m.maxBoyau); }
      else { bilan.entreImages = Math.max(bilan.entreImages, m.max); bilan.boyauxEntreImages = Math.max(bilan.boyauxEntreImages, m.maxBoyau); }
    }
    mixer.stopAllAction(); mixer.uncacheRoot(gltf.scene);
    preuve.actions.push(bilan);
  }
  // Os sans action cuite (leviers, boutons, porte) : chaque canal du rig est essayé seul ; les os du fichier sont
  // posés à la main comme ceux du rig, puis les sommets sont comparés. Cela prouve leurs liaisons.
  const osLus = peaux[0].skeleton.bones;
  if (osLus.length !== os.length || osLus.some((b, i) => b.name !== os[i].nom)) throw new Error('Vérification : os du fichier dans un ordre inattendu');
  const tl = new THREE.Vector3(), rl = new THREE.Quaternion();
  const recopier = () => os.forEach((b, i) => { localeOs(b, tl, rl); osLus[i].position.set(tl.x, tl.y, tl.z); osLus[i].quaternion.set(rl.x, rl.y, rl.z, rl.w); });
  preuve.commandes = { canaux: autresCanaux.length, ecart: 0 };
  for (const c of autresCanaux) for (const v of [-1, 1]) { poser({ [c]: v }); recopier(); const m = mesurer(); preuve.commandes.ecart = Math.max(preuve.commandes.ecart, m.max, m.maxBoyau); }
  poser(); recopier();
  preuve.reposApres = mesurer();
  const mm = (x) => (x * 1000).toFixed(4);
  dire(`vérification de bout en bout sur ${preuve.echantillons} sommets (dont ${preuve.boyaux} sur les boyaux de la chaîne) :`);
  if (!SILENCE) {
    console.log(`          repos : écart max ${mm(auRepos.max)} mm (boyaux ${mm(auRepos.maxBoyau)} mm), normales ${ecartNormale.toFixed(3)} degré, UV ${ecartUV.toFixed(5)}`);
    for (const b of preuve.actions) console.log(`          ${b.nom.padEnd(7)} ${String(b.pistes).padStart(3)} pistes, ${b.duree.toFixed(2)} s : sur image ${mm(b.surImage)} mm, entre images ${mm(b.entreImages)} mm ; boyaux ${mm(b.boyauxSurImage)} / ${mm(b.boyauxEntreImages)} mm`);
  }
  if (!SILENCE) console.log(`          commandes sans action (${preuve.commandes.canaux} canaux, os posés à la main) : ${mm(preuve.commandes.ecart)} mm`);
  const pire = Math.max(auRepos.max, preuve.reposApres.max, preuve.commandes.ecart, ...preuve.actions.map(b => Math.max(b.surImage || 0, b.entreImages || 0)));
  const pireBoyau = Math.max(auRepos.maxBoyau, ...preuve.actions.map(b => Math.max(b.boyauxSurImage || 0, b.boyauxEntreImages || 0)));
  preuve.ecartMax = pire; preuve.ecartMaxBoyaux = pireBoyau;
  if (pire > 1e-3 || pireBoyau > 5e-3 || ecartNormale > 1 || ecartUV > 1e-3 || preuve.actions.some(b => b.absente)) { console.error(`Vérification en échec : écart ${mm(pire)} mm (boyaux ${mm(pireBoyau)} mm), normales ${ecartNormale.toFixed(3)} degré, UV ${ecartUV.toFixed(5)}${preuve.actions.some(b => b.absente) ? ', action absente du fichier' : ''}`); process.exitCode = 1; }
  else dire(`vérification réussie : écart max ${mm(pire)} mm, boyaux de la chaîne ${mm(pireBoyau)} mm`);
} catch (e) {
  // la vérification n'a pas pu aller au bout : le GLB est écrit, la fiche note l'erreur, le code de sortie vaut 1
  preuve = null; erreurPreuve = String((e && e.message) || e);
  console.error('Vérification impossible : ' + ((e && e.stack) || e));
  process.exitCode = 1;
  poser();
}

/* ------------------------------------------------------------------ */
/* Fiche JSON                                                           */
/* ------------------------------------------------------------------ */
let version = null, commit = null;
try { version = (fs.readFileSync(path.join(RACINE, 'app.js'), 'utf8').match(/APP_VERSION\s*=\s*'([^']+)'/) || [])[1] || null; } catch (e) {}
try { commit = execFileSync('git', ['-C', RACINE, 'rev-parse', '--short', 'HEAD'], { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch (e) {}
const boite = new THREE.Box3();
for (const lot of lotsUtiles) for (let i = 0; i < lot.pos.length; i += 3) boite.expandByPoint(_p.set(lot.pos[i], lot.pos[i + 1], lot.pos[i + 2]));
const fiche = {
  fichier: NOM + '.glb',
  modele: 'Borterra RodBot LP, modèle construit par code (3d/eclate) d\'après le manuel de pièces PM10654',
  versionSite: version, commit, options: { leger: LEGER, seuilMm: LEGER ? SEUIL * 1000 : null, ensembles: ENSEMBLES, materiauxSimples: SIMPLE, etiquettesSeparees: SEPAREES, sans: SANS },
  exclus: [...new Set(exclus)],
  repere: 'glTF 2.0 binaire. Mètres. Y vers le haut. Origine au sol sous le centre de la machine. X = longueur (socle et tourelle à -X, bac à tiges à +X). Z = largeur (panneau 24 V à -Z, leviers latéraux du socle à +Z). La télécommande est sur son trépied, à côté de la machine (x = -2,3 ; z = +1,4).',
  maillage: 'Un seul maillage (RodBot_LP), une primitive par matériau, sommets soudés, liés à un seul os (poids 1). TEXCOORD_0 suit la convention glTF (origine en haut à gauche : V = 1 - V du modèle du site).',
  pose: 'Pose de repos = pose de liaison : flèche à l\'horizontale, télescope rentré, pince pendante, tige tenue en travers (axe Z), mâchoires fermées, stabilisateurs rentrés.',
  statistiques: {
    os: os.length, triangles: stats.triangles, sommets: stats.sommets, materiaux: lotsUtiles.length, actions: actions.length, octets,
    trianglesDuModele: stats.trianglesSource, trianglesDegeneresRetires: stats.degeneres, autocollantsDecoupesIgnores: ignores.decoupes, maillagesInvisiblesIgnores: ignores.invisibles,
    allege: LEGER ? { seuilMm: SEUIL * 1000, morceauxRetires: statsLeger.retires, trianglesRetires: statsLeger.triangles, groupesNonMetalliquesGardes: statsLeger.groupesNonMetalliquesGardes } : null,
    boite: { min: arr(boite.min.toArray(), 4), max: arr(boite.max.toArray(), 4) },
  },
  os: os.map((b, i) => ({
    nom: b.nom, parent: b.parent >= 0 ? os[b.parent].nom : null, type: b.type, canal: b.canal || undefined, source: b.source,
    position: arr(_p.setFromMatrixPosition(b.monde0).toArray(), 5), sommets: 0, indice: i,
  })),
  actions: actions.map(A => ({
    nom: A.nom, description: A.fr, canal: A.canal, articulation: A.articulation || undefined, de: A.de, a: A.vers, unite: A.unite,
    duree: (A.images - 1) / IPS, imagesParSeconde: IPS, images: A.images, valeurAuTemps: 'valeur = de + (a - de) x temps / duree',
    os: A.mobiles.map(i => os[i].nom),
  })),
  boyauxChaine: boyaux.map(b => ({
    piece: b.seg.parent?.userData?.id || b.seg.userData?.id || null, anneaux: b.anneaux, sommetsParAnneau: b.parAnneau,
    lie: b.ok ? 'par anneau (os de la flèche, os d\'aide, os du télescope)' : 'd\'un bloc à son os',
    coefficients: b.k ? [...b.k] : null, ecartLineaireMm: +(b.ecartLineaire * 1000).toFixed(4),
  })),
  courses: Object.fromEntries(Object.entries(COURSES).filter(([c]) => rig.has(c))),
  materiaux: lotsUtiles.map(l => ({
    nom: l.nom, cles: [...l.cles], triangles: l.triangles, sommets: l.n,
    couleurLineaire: arr(l.couleur, 4), couleurHex: '#' + new THREE.Color(...l.couleur).getHexString(), opacite: l.opacite, metal: l.metal, rugosite: l.rugosite,
    emission: Math.max(...l.emission) > 1e-4 ? arr(l.emission, 4) : undefined, vernis: l.vernis || undefined, transmission: l.transmission || undefined,
    etiquetteSansTexture: l.toile || undefined,
  })),
  verification: preuve ? {
    lecteur: 'GLTFLoader et AnimationMixer de three r' + T3Revision + ' (simulateur/vendor), comparés au rig du site pose par pose',
    echantillons: preuve.echantillons, ecartMaxMm: +(preuve.ecartMax * 1000).toFixed(4), ecartMaxBoyauxMm: +(preuve.ecartMaxBoyaux * 1000).toFixed(4),
    ecartNormalesDeg: +preuve.ecartNormale.toFixed(3), ecartUV: +preuve.ecartUV.toFixed(5),
    commandesSansAction: { canaux: preuve.commandes.canaux, ecartMaxMm: +(preuve.commandes.ecart * 1000).toFixed(4) },
    actions: preuve.actions.map(b => ({ nom: b.nom, pistes: b.pistes, surImageMm: +((b.surImage || 0) * 1000).toFixed(4), entreImagesMm: +((b.entreImages || 0) * 1000).toFixed(4), boyauxMm: +(Math.max(b.boyauxSurImage || 0, b.boyauxEntreImages || 0) * 1000).toFixed(4) })),
  } : (erreurPreuve ? { erreur: erreurPreuve } : null),
  limites: [
    'Aucune texture : couleurs unies. Les étiquettes et les écrans dessinés (canvas) sortent à la couleur dominante de leur dessin, sans texte ni pictogramme, regroupés par couleur voisine (matériaux etiquette_xxxxxx ; --etiquettes-separees en fait un matériau par étiquette). Un autocollant découpé sans aplat dominant n\'est pas exporté.',
    'Le relief des peintures et des caoutchoucs (normales, variations de rugosité) n\'est pas exporté : valeurs unies de métal et de rugosité.',
    'Les boyaux du mât (ensemble hose-mast, liés à la tourelle) ne suivent pas le levage de la flèche.',
    'Les bouts de boyaux de la pince ne fléchissent pas avec le poignet, la rotation et l\'inclinaison. Un solveur de boyaux souples viendra plus tard.',
    'Les boyaux qui passent dans la chaîne porte-câbles suivent trois os d\'aide (chaine_brin_bas, chaine_boucle, chaine_brin_haut) : mouvement exact à moins d\'un millimètre.',
    'Les leviers, les boutons et la porte (os ctl_*, btn_*, acc_*) ont leur os mais pas d\'action cuite.',
    'Courses du poignet, de la rotation et de l\'inclinaison : estimations, à confirmer sur la machine.',
  ],
};
{
  const compte = new Uint32Array(os.length);
  for (const lot of lotsUtiles) for (let k = 0; k < lot.n; k++) compte[lot.os[k]]++;
  fiche.os.forEach((b, i) => { b.sommets = compte[i]; });
}
fs.writeFileSync(path.join(SORTIE, NOM + '.json'), JSON.stringify(fiche, null, 1));
dire(`fiche : ${path.join(SORTIE, NOM + '.json')}`);
if (!SILENCE) console.log(`\nRésultat : ${stats.triangles} triangles, ${stats.sommets} sommets soudés, ${os.length} os, ${actions.length} actions, ${lotsUtiles.length} matériaux, ${(octets / 1048576).toFixed(1)} Mo`);
if (process.exitCode) console.error('Fichiers écrits, mais un contrôle a échoué : voir les messages plus haut.');
