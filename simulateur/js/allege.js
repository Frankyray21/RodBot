// Allègement du modèle pour l'affichage : moins d'appels de dessin, moins de sommets.
// Le modèle de la vue éclatée compte un mesh par pièce de la nomenclature et par matière (plus de 800),
// en triangles sans index. Ici, les meshes d'un même corps rigide et d'une même matière deviennent un seul mesh indexé.
//  - Corps rigide : les meshes qui ont le même plus proche ancêtre mobile. Les nœuds mobiles sont trouvés en
//    faisant jouer la machine (articulations, mâchoires, stabilisateurs, canaux du rig), sans liste de noms.
//  - Les gros corps (châssis, tourelle, flèche, pince) gardent leurs meshes, placés par la carte graphique.
//    Les petits corps (vérins, mâchoires, leviers, boutons) sont versés dans les meshes du gros corps qui les porte :
//    leurs sommets sont replacés par calcul quand ils bougent (suivreCorps, une fois par image).
//    Les petits corps identiques et nombreux (maillons de la chaîne porte-câbles) deviennent un mesh à instances.
//  - Jamais fusionnés : les tiges, les pièces dont la géométrie est réécrite (boyaux de la chaîne), les verres
//    des feux (matière clonée par feux()), les pièces transparentes, le poste de l'opérateur (hors de rb.racine).
//  - Dans chaque mesh fusionné, les triangles sont rangés par taille de pièce : grandes pièces, petites pièces
//    (boulons, raccords), pièces minuscules. Le niveau de qualité choisit ce qui projette une ombre et ce qui est dessiné.
import * as THREE from 'three';
import { mat as matiereKit, MATERIAL_KEYS } from '../../3d/eclate/kit.js';
import * as MACHINE from './machine.js';

/** Rayons englobants (m) : sous PETIT, une pièce ne projette pas d'ombre aux niveaux moyen et bas ; sous MINUSCULE, elle n'est pas dessinée au niveau bas. */
export const PETIT = 0.02, MINUSCULE = 0.008;
const GROS_CORPS = 12000;       // triangles : à partir de là, un corps garde ses propres meshes
const FAMILLE = 20000;          // triangles : des petits corps identiques qui pèsent autant ensemble passent en instances
const QUANT = 50000;            // soudure des positions à 0,02 mm pour trouver les pièces (composantes connexes)
const TRANCHE = 40;             // ms de calcul avant de rendre la main au navigateur

const ceder = () => new Promise(r => setTimeout(r, 0));
const _inv = new THREE.Matrix4(), _rel = new THREE.Matrix4(), _loc = new THREE.Matrix4(), _n3 = new THREE.Matrix3();

// Détail choisi par le niveau de qualité (voir qualite.js)
const DETAIL = { ombrePetits: true, minuscules: true };
const FUSIONS = [];             // meshes fusionnés
const SUIVIS = [];              // petits corps replacés par calcul : { chaine, ref, plages, instances }
// Passe d'ombre : seuls les triangles des grandes pièces sont dessinés quand les petites ne projettent pas d'ombre.
function avantOmbre(r, o, c, co, geo) { if (!DETAIL.ombrePetits) geo.setDrawRange(0, o.userData.fusion.iGrand); }
function apresOmbre(r, o, c, co, geo) { if (!DETAIL.ombrePetits) geo.setDrawRange(0, o.userData.fusion.iDessin); }

/** Règle le détail des meshes fusionnés. ombrePetits : les petites pièces projettent une ombre. minuscules : les pièces minuscules sont dessinées. */
export function reglerDetail({ ombrePetits = DETAIL.ombrePetits, minuscules = DETAIL.minuscules } = {}) {
  DETAIL.ombrePetits = !!ombrePetits; DETAIL.minuscules = !!minuscules;
  for (const m of FUSIONS) {
    const f = m.userData.fusion;
    f.iDessin = DETAIL.minuscules ? f.iTotal : f.iPetit;
    m.geometry.setDrawRange(0, f.iDessin);
    m.visible = f.iDessin > 0;
    m.castShadow = f.ombre && (DETAIL.ombrePetits ? f.iDessin > 0 : f.iGrand > 0);
  }
  return { ...DETAIL };
}
export const fusions = () => FUSIONS;
/** Inscrit un mesh déjà rangé par taille de pièce (modèle chargé, comme la Cubex) : f = { iGrand, iPetit, iTotal } (indices).
 *  Le niveau de qualité règle alors ses ombres et ses pièces minuscules comme celles du RodBot. */
export function inscrireFusion(mesh, f) {
  mesh.userData.fusion = { ...f, ombre: mesh.castShadow, iDessin: f.iTotal };
  mesh.onBeforeShadow = avantOmbre; mesh.onAfterShadow = apresOmbre;
  FUSIONS.push(mesh);
  const g = mesh.userData.fusion;
  g.iDessin = DETAIL.minuscules ? g.iTotal : g.iPetit;
  mesh.geometry.setDrawRange(0, g.iDessin);
  mesh.visible = g.iDessin > 0;
  mesh.castShadow = g.ombre && (DETAIL.ombrePetits ? g.iDessin > 0 : g.iGrand > 0);
}

// ---------- nœuds mobiles : on fait jouer la machine ----------
function releve(noeuds, a = new Float64Array(noeuds.length * 10)) {
  for (let i = 0; i < noeuds.length; i++) {
    const o = noeuds[i], p = o.position, q = o.quaternion, s = o.scale, k = i * 10;
    a[k] = p.x; a[k + 1] = p.y; a[k + 2] = p.z; a[k + 3] = q.x; a[k + 4] = q.y; a[k + 5] = q.z; a[k + 6] = q.w; a[k + 7] = s.x; a[k + 8] = s.y; a[k + 9] = s.z;
  }
  return a;
}
const aBouge = (o, ref, k) => {
  const p = o.position, q = o.quaternion, s = o.scale;
  return p.x !== ref[k] || p.y !== ref[k + 1] || p.z !== ref[k + 2] || q.x !== ref[k + 3] || q.y !== ref[k + 4] || q.z !== ref[k + 5] || q.w !== ref[k + 6]
    || s.x !== ref[k + 7] || s.y !== ref[k + 8] || s.z !== ref[k + 9];
};
/** Trouve les nœuds dont la place change et les meshes dont la géométrie est réécrite, puis remet l'état de départ exactement.
 *  canaux : joue aussi les canaux du rig que le simulateur ne pilote pas (leviers, boutons, porte du panneau).
 *  Retourne { mobiles: Set, souples: Set (meshes à géométrie réécrite), ecarts: nombre de nœuds remis en place à la main }. */
export function trouverMobiles(rb, { canaux = true } = {}) {
  const noeuds = [], meshes = [];
  rb.racine.traverse(o => { noeuds.push(o); if (o.isMesh) meshes.push(o); });
  const ref = releve(noeuds);
  const versions = meshes.map(m => { const p = m.geometry.attributes.position; return [m.geometry, p, p ? p.version : 0]; });
  const mobiles = new Set(), souples = new Set();
  const noter = () => {
    noeuds.forEach((o, i) => { if (aBouge(o, ref, i * 10)) mobiles.add(o); });
    meshes.forEach((m, i) => { const p = m.geometry.attributes.position, v = versions[i]; if (m.geometry !== v[0] || p !== v[1] || (p && p.version !== v[2])) souples.add(m); });
  };
  const poser = () => { rb.appliquer(true, true); rb.afficher(); noter(); };
  // état de départ
  const j0 = { ...rb.j }, mach0 = rb.mach, verins0 = rb.verins.slice(), sig0 = rb.signature;
  const LIM = MACHINE.LIMITES || {}, vMax = MACHINE.VERIN_MAX || 1.3;
  // valeurs extrêmes : toutes les butées basses, puis toutes les butées hautes
  for (const bout of [0, 1]) {
    for (const k of Object.keys(rb.j)) rb.j[k] = LIM[k] ? LIM[k][bout] : j0[k] + (bout ? 20 : -20);
    rb.mach = bout ? 0.5 : 1;
    for (let i = 0; i < rb.verins.length; i++) rb.verins[i] = bout ? vMax : 0;
    poser();
  }
  const rig = rb.rig, sauve = [];
  if (canaux && rig && rig.drives && rig.set && rig.get && rig.update) {
    for (const d of rig.drives()) { const v = rig.get(d); sauve.push([d, v]); rig.set(d, v + 1); }
    rig.update(); noter();
    for (const [d, v] of sauve) rig.set(d, v);
  }
  // retour à l'état de départ
  Object.assign(rb.j, j0); rb.mach = mach0; for (let i = 0; i < verins0.length; i++) rb.verins[i] = verins0[i];
  rb.appliquer(true, true); rb.afficher();
  if (sig0 === '') rb.signature = '';
  // vérification : chaque nœud a retrouvé sa place au bit près ; sinon on la lui rend
  let ecarts = 0; const ecartsNoms = [];
  noeuds.forEach((o, i) => {
    const k = i * 10;
    if (aBouge(o, ref, k)) {
      ecarts++; if (ecartsNoms.length < 5) ecartsNoms.push(o.name || o.type);
      o.position.set(ref[k], ref[k + 1], ref[k + 2]); o.quaternion.set(ref[k + 3], ref[k + 4], ref[k + 5], ref[k + 6]); o.scale.set(ref[k + 7], ref[k + 8], ref[k + 9]);
    }
  });
  rb.racine.updateMatrixWorld(true);
  return { mobiles, souples, ecarts, ecartsNoms };
}

// ---------- soudure et pièces d'une géométrie ----------
let TAB = new Int32Array(1 << 12);
function table(n) {
  let cap = 1 << 10; while (cap < n * 2) cap <<= 1;
  if (TAB.length < cap) TAB = new Int32Array(cap);
  TAB.fill(-1, 0, cap);
  return cap - 1;
}
const entiers = a => new Int32Array(a.buffer, a.byteOffset, a.length);
/** Analyse une géométrie (position, normale, uv ; avec ou sans index).
 *  Retourne { ids : sommet unique de chaque coin de triangle, premier : sommet d'origine de chaque sommet unique, nu, classes : classe de chaque triangle, nt, parClasse }.
 *  Classe 0 : grande pièce ; 1 : petite (rayon sous PETIT) ; 2 : minuscule (rayon sous MINUSCULE). ech : échelle du mesh dans son corps. */
function analyser(geo, ech) {
  const pos = geo.attributes.position.array, nor = geo.attributes.normal.array, uv = geo.attributes.uv.array;
  const nv = pos.length / 3;
  let ids, premier, nu;
  if (geo.index) {
    // déjà indexée : les sommets sont pris tels quels
    ids = geo.index.array; nu = nv; premier = null;
  } else {
    // soudure exacte : même position, même normale et mêmes UV au bit près
    const P = entiers(pos), N = entiers(nor), U = entiers(uv), mask = table(nv);
    ids = new Uint32Array(nv); premier = new Uint32Array(nv); nu = 0;
    for (let i = 0; i < nv; i++) {
      const i3 = 3 * i, i2 = 2 * i, a = P[i3], b = P[i3 + 1], c = P[i3 + 2], d = N[i3], e = N[i3 + 1], f = N[i3 + 2], g = U[i2], h = U[i2 + 1];
      let k = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791) ^ Math.imul(d, 2654435761) ^ Math.imul(e, 40503) ^ Math.imul(f, 668265263) ^ Math.imul(g, 374761393) ^ Math.imul(h, 3266489917)) & mask;
      for (;;) {
        const u = TAB[k];
        if (u < 0) { TAB[k] = nu; premier[nu] = i; ids[i] = nu++; break; }
        const j = premier[u], j3 = 3 * j, j2 = 2 * j;
        if (P[j3] === a && P[j3 + 1] === b && P[j3 + 2] === c && N[j3] === d && N[j3 + 1] === e && N[j3 + 2] === f && U[j2] === g && U[j2 + 1] === h) { ids[i] = u; break; }
        k = (k + 1) & mask;
      }
    }
  }
  const nt = ids.length / 3;
  // pièces : sommets soudés par position (quantifiée), puis triangles reliés par union
  const mask = table(nu), pid = new Uint32Array(nu), qx = new Int32Array(nu), qy = new Int32Array(nu), qz = new Int32Array(nu);
  let np = 0;
  for (let u = 0; u < nu; u++) {
    const i3 = 3 * (premier ? premier[u] : u), a = Math.round(pos[i3] * QUANT) | 0, b = Math.round(pos[i3 + 1] * QUANT) | 0, c = Math.round(pos[i3 + 2] * QUANT) | 0;
    let k = (Math.imul(a, 73856093) ^ Math.imul(b, 19349663) ^ Math.imul(c, 83492791)) & mask;
    for (;;) {
      const p = TAB[k];
      if (p < 0) { TAB[k] = np; qx[np] = a; qy[np] = b; qz[np] = c; pid[u] = np++; break; }
      if (qx[p] === a && qy[p] === b && qz[p] === c) { pid[u] = p; break; }
      k = (k + 1) & mask;
    }
  }
  const par = new Uint32Array(np); for (let i = 0; i < np; i++) par[i] = i;
  const racine = x => { while (par[x] !== x) { par[x] = par[par[x]]; x = par[x]; } return x; };
  for (let t = 0; t < ids.length; t += 3) {
    const a = racine(pid[ids[t]]), b = racine(pid[ids[t + 1]]); if (a !== b) par[b] = a;
    const c = racine(pid[ids[t + 2]]); if (c !== a) par[c] = a;
  }
  // boîte de chaque pièce (sur les positions soudées), puis sa classe
  const bo = new Float32Array(np * 6);
  for (let i = 0; i < np; i++) { const k = i * 6; bo[k] = bo[k + 1] = bo[k + 2] = Infinity; bo[k + 3] = bo[k + 4] = bo[k + 5] = -Infinity; }
  for (let p = 0; p < np; p++) {
    const k = racine(p) * 6, x = qx[p], y = qy[p], z = qz[p];
    if (x < bo[k]) bo[k] = x; if (y < bo[k + 1]) bo[k + 1] = y; if (z < bo[k + 2]) bo[k + 2] = z;
    if (x > bo[k + 3]) bo[k + 3] = x; if (y > bo[k + 4]) bo[k + 4] = y; if (z > bo[k + 5]) bo[k + 5] = z;
  }
  const cl = new Uint8Array(np), f = 0.5 * ech / QUANT;
  for (let p = 0; p < np; p++) {
    if (par[p] !== p) continue;
    const k = p * 6, r = f * Math.hypot(bo[k + 3] - bo[k], bo[k + 4] - bo[k + 1], bo[k + 5] - bo[k + 2]);
    cl[p] = r < MINUSCULE ? 2 : r < PETIT ? 1 : 0;
  }
  const classes = new Uint8Array(nt), parClasse = [0, 0, 0];
  for (let t = 0; t < nt; t++) { const c = cl[racine(pid[ids[3 * t]])]; classes[t] = c; parClasse[c]++; }
  return { ids, premier, nu, classes, nt, parClasse };
}
/** Empreinte du contenu d'une géométrie (positions et normales) : deux géométries identiques ont la même. */
function empreinte(geo) {
  let h = 2166136261 ^ geo.attributes.position.count;
  for (const a of [entiers(geo.attributes.position.array), entiers(geo.attributes.normal.array)]) for (let i = 0; i < a.length; i++) h = Math.imul(h ^ a[i], 16777619);
  return h >>> 0;
}

// ---------- écriture des sommets ----------
/** Écrit n sommets à partir du rang v0 : src (positions, normales) transformés par la matrice e. Agrandit la boîte bo. */
function ecrire(pos, nor, v0, sp, sn, n, M, bo, premier = null) {
  const e = M.elements, m = _n3.getNormalMatrix(M).elements;
  for (let u = 0; u < n; u++) {
    const i3 = 3 * (premier ? premier[u] : u), k = 3 * (v0 + u), x = sp[i3], y = sp[i3 + 1], z = sp[i3 + 2];
    const X = e[0] * x + e[4] * y + e[8] * z + e[12], Y = e[1] * x + e[5] * y + e[9] * z + e[13], Z = e[2] * x + e[6] * y + e[10] * z + e[14];
    pos[k] = X; pos[k + 1] = Y; pos[k + 2] = Z;
    if (X < bo[0]) bo[0] = X; if (Y < bo[1]) bo[1] = Y; if (Z < bo[2]) bo[2] = Z; if (X > bo[3]) bo[3] = X; if (Y > bo[4]) bo[4] = Y; if (Z > bo[5]) bo[5] = Z;
    const a = sn[i3], b = sn[i3 + 1], c = sn[i3 + 2];
    const nx = m[0] * a + m[3] * b + m[6] * c, ny = m[1] * a + m[4] * b + m[7] * c, nz = m[2] * a + m[5] * b + m[8] * c, l = Math.hypot(nx, ny, nz) || 1;
    nor[k] = nx / l; nor[k + 1] = ny / l; nor[k + 2] = nz / l;
  }
}
/** Place d'un petit corps dans le gros corps qui le porte : produit des matrices locales de la chaîne de nœuds. */
function placeDe(chaine, out) {
  out.identity();
  for (const o of chaine) out.multiply(_loc.compose(o.position, o.quaternion, o.scale));
  return out;
}
const boiteVers = (geo, bo) => { geo.boundingBox.min.set(bo[0], bo[1], bo[2]); geo.boundingBox.max.set(bo[3], bo[4], bo[5]); geo.boundingBox.getBoundingSphere(geo.boundingSphere); };

/** Replace les petits corps qui ont bougé dans le gros corps qui les porte. À appeler une fois par image, avant le rendu.
 *  Retourne le nombre de corps replacés. */
export function suivreCorps(force = false) {
  let n = 0;
  for (const s of SUIVIS) {
    let bouge = force;
    for (let i = 0; i < s.chaine.length && !bouge; i++) bouge = aBouge(s.chaine[i], s.ref, i * 10);
    if (!bouge) continue;
    releve(s.chaine, s.ref); placeDe(s.chaine, _rel); n++;
    for (const p of s.plages) {
      const a = p.geo.attributes, bo = p.geo.userData.boite;
      ecrire(a.position.array, a.normal.array, p.v0, p.base, p.baseN, p.n, _rel, bo);
      a.position.addUpdateRange(p.v0 * 3, p.n * 3); a.position.needsUpdate = true;
      a.normal.addUpdateRange(p.v0 * 3, p.n * 3); a.normal.needsUpdate = true;
      boiteVers(p.geo, bo);   // la boîte ne fait que grandir : elle couvre toutes les poses vues
    }
    for (const [mesh, i] of s.instances) { mesh.setMatrixAt(i, _rel); mesh.instanceMatrix.needsUpdate = true; mesh.userData.fusion.sphere = true; }
  }
  if (n) for (const m of FUSIONS) if (m.isInstancedMesh && m.userData.fusion.sphere) { m.userData.fusion.sphere = false; m.computeBoundingSphere(); }
  return n;
}

// ---------- fusion ----------
const idOrigine = m => { for (let p = m.userData.owner || m.parent; p; p = p.parent) if (p.userData && p.userData.id) return p.userData.id; return m.name || ''; };
const attributsSimples = g => {
  const a = g.attributes, noms = Object.keys(a);
  if (noms.length !== 3 || !a.position || !a.normal || !a.uv) return false;
  if (a.position.itemSize !== 3 || a.normal.itemSize !== 3 || a.uv.itemSize !== 2) return false;
  for (const k of noms) if (!(a[k].array instanceof Float32Array) || a[k].isInterleavedBufferAttribute) return false;
  if (g.groups && g.groups.length > 1) return false;
  return !Object.keys(g.morphAttributes || {}).length && !(g.drawRange.start > 0) && g.drawRange.count === Infinity;
};
let ORIGINAUX = null;
/** La matière vient-elle d'un clone (verre d'un feu, par exemple) ? Vrai si sa clé est celle d'une matière du modèle sans être cette matière. */
function estClone(m) {
  if (!ORIGINAUX) ORIGINAUX = new Set(MATERIAL_KEYS());
  const k = m.userData && m.userData.key;
  return !!k && ORIGINAUX.has(k) && matiereKit(k) !== m;
}
const triangles = g => (g.index ? g.index.count : g.attributes.position.count) / 3;

/** Fusionne les meshes de la machine par corps rigide et par matière.
 *  options : progres(part de 0 à 1) ; canaux (vrai : les canaux du rig non pilotés par le simulateur restent mobiles) ;
 *            mobiles : nœuds à tenir pour mobiles en plus (liste) ; garder : nœuds dont les meshes ne sont pas touchés (liste).
 *  Retourne des statistiques. À appeler après feux() : les verres des feux ont alors leur matière propre. */
export async function alleger(rb, { progres = null, canaux = true, mobiles: enPlus = null, garder = null } = {}) {
  const t0 = performance.now();
  const stats = { avant: 0, apres: 0, fusionnes: 0, laisses: {}, corps: 0, grosCorps: 0, suivis: 0, instances: 0, triangles: 0, sommetsAvant: 0, sommetsApres: 0, parClasse: [0, 0, 0], ms: {} };
  let dernier = performance.now();
  const souffler = async part => { if (performance.now() - dernier < TRANCHE) return; if (progres) progres(part); await ceder(); dernier = performance.now(); };

  // 1. nœuds mobiles
  const { mobiles, souples, ecarts, ecartsNoms } = trouverMobiles(rb, { canaux });
  for (const o of enPlus || rb.mobiles || []) mobiles.add(o);
  Object.assign(stats, { mobiles: mobiles.size, souples: souples.size, ecarts, ecartsNoms });
  stats.ms.mobiles = Math.round(performance.now() - t0);
  await souffler(0.02);

  // 2. tri des meshes : à chacun son corps (le plus proche ancêtre mobile)
  const exclus = new Set(rb.tiges.map(t => t.obj));
  for (const o of garder || rb.nonFusionnes || []) exclus.add(o);
  const retenus = [], poids = new Map(), laisser = pourquoi => { stats.laisses[pourquoi] = (stats.laisses[pourquoi] || 0) + 1; };
  const visite = (o, corps, cache) => {
    if (exclus.has(o)) { o.traverse(c => { if (c.isMesh) { stats.avant++; laisser('tige ou pièce gardée'); } }); return; }
    if (!o.visible) cache = true;
    if (o.isMesh) {
      stats.avant++;
      const m = o.material, g = o.geometry;
      if (cache) laisser('invisible');
      else if (mobiles.has(o) || o.children.length) laisser('mesh mobile ou porteur');
      else if (souples.has(o)) laisser('géométrie réécrite');
      else if (Array.isArray(m) || o.isSkinnedMesh || o.isInstancedMesh || o.isBatchedMesh) laisser('mesh particulier');
      else if (m.transparent) laisser('transparent');
      else if (estClone(m)) laisser('matière clonée (verre de feu)');
      else if (!attributsSimples(g)) laisser('attributs particuliers');
      else if (o.customDepthMaterial || o.customDistanceMaterial || o.renderOrder || o.layers.mask !== 1 || !o.frustumCulled) laisser('réglage particulier');
      else { retenus.push({ o, corps }); poids.set(corps, (poids.get(corps) || 0) + triangles(g)); }
      return;
    }
    const c2 = mobiles.has(o) ? o : corps;
    for (const c of o.children.slice()) visite(c, c2, cache);
  };
  rb.racine.updateMatrixWorld(true);
  visite(rb.racine, rb.racine, false);

  // 3. gros corps (leurs meshes sont placés par la carte graphique) et petits corps (versés dans le gros corps qui les porte)
  const gros = new Set([rb.racine]);
  for (const [c, n] of poids) if (n >= GROS_CORPS) gros.add(c);
  const porteurs = new Map();
  const porteurDe = c => {
    if (gros.has(c)) return c;
    let p = porteurs.get(c); if (p) return p;
    for (p = c.parent; p && !gros.has(p); p = p.parent);
    porteurs.set(c, p = p || rb.racine); return p;
  };
  const chaineDe = (c, porteur) => { const ch = []; for (let p = c; p && p !== porteur; p = p.parent) ch.unshift(p); return ch; };
  const suivis = new Map();   // petit corps -> { chaine, ref, plages, instances }
  const suiviDe = c => {
    let s = suivis.get(c);
    if (!s) { const chaine = chaineDe(c, porteurDe(c)); suivis.set(c, s = { corps: c, chaine, ref: releve(chaine), plages: [], instances: [] }); }
    return s;
  };
  // familles : petits corps identiques (même matière, même géométrie, même porteur), assez lourds ensemble pour passer en instances.
  // Les instances d'un mesh partagent un seul sens de triangles : la famille tient compte du sens de la chaîne de nœuds
  // du petit corps jusqu'à son porteur (négatif : miroir).
  const sensChaine = r => Math.sign(new THREE.Matrix4().multiplyMatrices(_inv.copy(r.porteur.matrixWorld).invert(), r.corps.matrixWorld).determinant());
  const familles = new Map();
  for (const r of retenus) {
    r.porteur = porteurDe(r.corps);
    r.cle = r.porteur.id + '|' + r.o.material.id + '|' + (r.o.castShadow ? 1 : 0) + (r.o.receiveShadow ? 1 : 0);
    if (r.corps === r.porteur) continue;
    // place du mesh dans son corps : produit des matrices locales (exact, identique pour des pièces identiques)
    r.rel = placeDe(chaineDe(r.o, r.corps), new THREE.Matrix4());
    r.sens = sensChaine(r);
    const k = r.cle + '|' + r.sens + '|' + empreinte(r.o.geometry) + '|' + r.rel.elements.map(x => Math.round(x * 1e5) / 1e5 + 0).join();
    let f = familles.get(k); if (!f) familles.set(k, f = []); f.push(r);
  }
  const groupes = new Map(), instancies = [];
  for (const f of familles.values()) {
    if (f.length < 4 || f.length * triangles(f[0].o.geometry) < FAMILLE) continue;
    f.sens = f[0].sens; instancies.push(f); for (const r of f) r.instance = true;
  }
  for (const r of retenus) {
    if (r.instance) continue;
    let gr = groupes.get(r.cle); if (!gr) groupes.set(r.cle, gr = { porteur: r.porteur, mat: r.o.material, ombre: r.o.castShadow, recoit: r.o.receiveShadow, src: [] });
    gr.src.push(r);
  }
  stats.ms.tri = Math.round(performance.now() - t0);

  // 4. fusion, groupe par groupe
  const aRetirer = [], nouveaux = [];
  let fait = 0; const total = retenus.length || 1;
  const maillage = (geo, matiere, n) => n ? new THREE.InstancedMesh(geo, matiere, n) : new THREE.Mesh(geo, matiere);
  // morceaux : une entrée par mesh d'origine { source (uuid), id (pièce de la nomenclature), v0, n (plage de sommets), instance }.
  // Le premier sommet d'un mesh d'origine devient le sommet v0 du mesh fusionné.
  const finir = (mesh, porteur, gr, ids, sources, parClasse, nt, nu, morceaux) => {
    mesh.name = 'fusion:' + (porteur.name || 'corps') + ':' + (gr.mat.name || gr.mat.type);
    mesh.receiveShadow = gr.recoit; mesh.castShadow = gr.ombre;
    mesh.userData.fusion = { ids: [...ids], sources, morceaux, ombre: gr.ombre, iGrand: parClasse[0] * 3, iPetit: (parClasse[0] + parClasse[1]) * 3, iTotal: nt * 3, iDessin: nt * 3 };
    mesh.onBeforeShadow = avantOmbre; mesh.onAfterShadow = apresOmbre;
    nouveaux.push([porteur, mesh]);
    stats.sommetsApres += nu; stats.triangles += nt * (mesh.isInstancedMesh ? mesh.count : 1); for (let c = 0; c < 3; c++) stats.parClasse[c] += parClasse[c] * (mesh.isInstancedMesh ? mesh.count : 1);
  };
  const geometrie = (pos, nor, uv, index, bo) => {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geo.setIndex(new THREE.BufferAttribute(index, 1));
    geo.boundingBox = new THREE.Box3(); geo.boundingSphere = new THREE.Sphere(); geo.userData.boite = bo; boiteVers(geo, bo);
    return geo;
  };
  const boiteVide = () => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const ecrireIndex = (index, cur, a, base, envers) => {
    const si = a.ids;
    for (let t = 0; t < a.nt; t++) {
      const c = a.classes[t], k = cur[c]; cur[c] = k + 3;
      index[k] = base + si[3 * t]; index[k + 1] = base + si[3 * t + (envers ? 2 : 1)]; index[k + 2] = base + si[3 * t + (envers ? 1 : 2)];
    }
  };
  const echelle = M => { const e = M.elements; return Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10])); };

  for (const gr of groupes.values()) {
    _inv.copy(gr.porteur.matrixWorld).invert();
    let nu = 0, nt = 0, mobile = false; const parClasse = [0, 0, 0];
    for (const r of gr.src) {
      // fixe dans le gros corps : placé une fois pour toutes ; petit corps : placé dans son corps, puis replacé quand il bouge
      const plein = new THREE.Matrix4().multiplyMatrices(_inv, r.o.matrixWorld);   // du mesh au porteur, chaîne comprise
      r.M = r.corps === gr.porteur ? plein : r.rel;
      r.envers = plein.determinant() < 0;   // pièce en miroir (dans le mesh ou dans la chaîne) : on retourne ses triangles
      r.a = analyser(r.o.geometry, echelle(plein));
      nu += r.a.nu; nt += r.a.nt; for (let c = 0; c < 3; c++) parClasse[c] += r.a.parClasse[c];
      stats.sommetsAvant += r.o.geometry.attributes.position.count;
      fait++; await souffler(0.05 + 0.9 * fait / total);
    }
    const pos = new Float32Array(nu * 3), nor = new Float32Array(nu * 3), uv = new Float32Array(nu * 2);
    const index = nu > 65535 ? new Uint32Array(nt * 3) : new Uint16Array(nt * 3);
    const cur = [0, parClasse[0] * 3, (parClasse[0] + parClasse[1]) * 3], bo = boiteVide(), ids = new Set(), morceaux = [];
    const geo = geometrie(pos, nor, uv, index, bo);
    let base = 0;
    for (const r of gr.src) {
      const a = r.a, g = r.o.geometry, sp = g.attributes.position.array, sn = g.attributes.normal.array, su = g.attributes.uv.array;
      if (r.corps === gr.porteur) ecrire(pos, nor, base, sp, sn, a.nu, r.M, bo, a.premier);
      else {
        // sommets gardés dans le repère du petit corps ; leur place dans le mesh est calculée par suivreCorps
        const b = new Float32Array(a.nu * 3), bn = new Float32Array(a.nu * 3), s = suiviDe(r.corps);
        ecrire(b, bn, 0, sp, sn, a.nu, r.M, boiteVide(), a.premier);
        s.plages.push({ geo, v0: base, n: a.nu, base: b, baseN: bn }); mobile = true;
      }
      for (let u = 0; u < a.nu; u++) { const i = a.premier ? a.premier[u] : u; uv[2 * (base + u)] = su[2 * i]; uv[2 * (base + u) + 1] = su[2 * i + 1]; }
      ecrireIndex(index, cur, a, base, r.envers);
      const id = idOrigine(r.o); morceaux.push({ source: r.o.uuid, id, v0: base, n: a.nu });
      base += a.nu; ids.add(id); aRetirer.push(r.o); r.a = null;
      await souffler(0.05 + 0.9 * fait / total);
    }
    boiteVers(geo, bo);   // boîte et sphère englobantes une fois tous les sommets écrits (élimination hors champ)
    if (mobile) { geo.attributes.position.setUsage(THREE.DynamicDrawUsage); geo.attributes.normal.setUsage(THREE.DynamicDrawUsage); }
    finir(maillage(geo, gr.mat, 0), gr.porteur, gr, ids, gr.src.length, parClasse, nt, nu, morceaux);
  }
  // familles en instances : une géométrie, une matrice par corps
  for (const f of instancies) {
    const r0 = f[0], g = r0.o.geometry, a = analyser(g, echelle(r0.rel)), bo = boiteVide();
    const pos = new Float32Array(a.nu * 3), nor = new Float32Array(a.nu * 3), uv = new Float32Array(a.nu * 2);
    const index = a.nu > 65535 ? new Uint32Array(a.nt * 3) : new Uint16Array(a.nt * 3);
    ecrire(pos, nor, 0, g.attributes.position.array, g.attributes.normal.array, a.nu, r0.rel, bo, a.premier);
    const su = g.attributes.uv.array;
    for (let u = 0; u < a.nu; u++) { const i = a.premier ? a.premier[u] : u; uv[2 * u] = su[2 * i]; uv[2 * u + 1] = su[2 * i + 1]; }
    ecrireIndex(index, [0, a.parClasse[0] * 3, (a.parClasse[0] + a.parClasse[1]) * 3], a, 0, r0.rel.determinant() * f.sens < 0);
    const mesh = maillage(geometrie(pos, nor, uv, index, bo), r0.o.material, f.length), ids = new Set(), morceaux = [];
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    f.forEach((r, i) => {
      suiviDe(r.corps).instances.push([mesh, i]); const id = idOrigine(r.o); ids.add(id); morceaux.push({ source: r.o.uuid, id, v0: 0, n: a.nu, instance: i });
      aRetirer.push(r.o); stats.sommetsAvant += r.o.geometry.attributes.position.count;
    });
    finir(mesh, r0.porteur, { mat: r0.o.material, ombre: r0.o.castShadow, recoit: r0.o.receiveShadow }, ids, f.length, a.parClasse, a.nt, a.nu, morceaux);
    stats.instances += f.length; fait += f.length; await souffler(0.05 + 0.9 * fait / total);
  }
  stats.ms.fusion = Math.round(performance.now() - t0);

  // 5. remplacement : les meshes d'origine sont retirés, leurs géométries libérées (sauf si un autre mesh s'en sert encore)
  const liberer = new Set();
  for (const o of aRetirer) { liberer.add(o.geometry); o.removeFromParent(); }
  let scene = rb.racine; while (scene.parent) scene = scene.parent;
  scene.traverse(o => { if (o.isMesh) liberer.delete(o.geometry); });
  for (const g of liberer) g.dispose();
  for (const [porteur, mesh] of nouveaux) { porteur.add(mesh); mesh.updateMatrixWorld(true); FUSIONS.push(mesh); }
  for (const s of suivis.values()) SUIVIS.push(s);
  suivreCorps(true);
  for (const m of FUSIONS) { m.geometry.attributes.position.clearUpdateRanges?.(); m.geometry.attributes.normal.clearUpdateRanges?.(); }   // maillages chargés : normales entrelacées
  reglerDetail();
  stats.fusionnes = aRetirer.length; stats.corps = poids.size; stats.grosCorps = [...poids.keys()].filter(c => gros.has(c)).length; stats.suivis = suivis.size;
  stats.apres = stats.avant - aRetirer.length + nouveaux.length;
  stats.ms.total = Math.round(performance.now() - t0);
  if (progres) progres(1);
  return stats;
}
