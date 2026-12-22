// Galerie souterraine, foreuse (le RodBot livre les tiges dans son mât) et éclairage.
import * as THREE from 'three';
import { G, m } from '../../3d/eclate/kit.js';
import { buildRodAlone, ROD_DIM } from '../../3d/eclate/asm/accessories.js';

// Chantier de forage : assez large pour le RodBot et la foreuse côte à côte, et pour le poste de l'opérateur.
export const GALERIE = { x0: -9, x1: 9, z0: -4.8, z1: 4.3, h: 4.3 };
// Services au toit (manuel 11.6 : câbles, conduites d'eau et d'air, ventilation)
export const SERVICES = [
  { a: new THREE.Vector3(-9, 3.72, 3.1), b: new THREE.Vector3(9, 3.72, 3.1), r: 0.33 },     // ventilation
  { a: new THREE.Vector3(-9, 3.95, -1.6), b: new THREE.Vector3(9, 3.95, -1.6), r: 0.06 },   // air
  { a: new THREE.Vector3(-9, 3.95, -1.35), b: new THREE.Vector3(9, 3.95, -1.35), r: 0.035 }, // eau
];
// Barrières entre l'opérateur et la machine (manuel 11, page 45 : « une barrière sépare l'opérateur du LP Rodbot et de la
// foreuse »). Le manuel ne donne ni modèle ni distance : barrières de chantier simples, posées à demeure, sans aucun mot.
// La 1re longe les places du côté de l'opérateur, la 2e protège la place côté foreuse. Bouts [x, z] ; h : hauteur ; e : demi-épaisseur.
export const BARRIERE = { h: 1.0, e: 0.04 };
export const BARRIERES = [
  { a: [-4.95, 2.58], b: [4.2, 2.58] },
  { a: [-3.75, -1.78], b: [-2.87, -3.34] },
];
/* Foreuse : Cubex MRI 5200 (modèle du livre de pièces, site pieces-3d), à côté du RodBot. Elle fore en éventail :
 * son actionneur rotatif roule le mât de 28°, qui se trouve incliné à 62° sur l'horizontale, penché du côté opposé au
 * RodBot (manuel de l'opérateur p. 59, « vue latérale »). L'avance d'extension pose le pied du mât au sol.
 * Le plan du mât contient l'axe de pivotement du RodBot : flèche à 90°, la tige tenue dans le sens de la flèche
 * se présente parallèle au mât quand le poignet la relève. s = distance le long de l'axe du train de tiges, depuis le sol.
 * Cotes de la Cubex : assets/cubex5200.json (export scripts/export-cubex-rodbot.mjs du dépôt pieces-3d). */
export const FOREUSE = {
  x: -1.20, z: -1.95,     // collet du trou
  angle: 62,              // inclinaison du mât sur l'horizontale, il penche du côté opposé au RodBot
  sTable: 0.45,           // dessus des tables (fermées, elles retiennent le train de tiges)
  sHaut: 0.48,            // bout du train de tiges : les tables tiennent les méplats de la tige du haut, juste sous son bout
  sJeu: 0.06,             // une tige présentée a son bout mâle 6 cm au-dessus du train de tiges
  sParc: 2.46,            // bout du saver sub, tête de rotation en haut de sa course (le chariot touche le haut du mât)
  tolLat: 0.04, tolAngle: 4, // tige acceptée si son bout du haut est à 4 cm de l'axe au plus, et à 4° du mât
  // porteur (boîte, repère du monde) ; pont : dessus du châssis, où une tige qui tombe s'arrête
  chassis: { x0: -0.64, x1: 4.53, z0: -3.69, z1: -1.91, h: 2.17, pont: 0.95 },
};
// Repère du mât (« Mat ») : x le long de la galerie (côté porteur), y le long du train de tiges, z vers le RodBot.
// Boîtes des pièces de la Cubex dans ce repère (m). Tête : origine au bout du saver sub.
const CUBEX = {
  url: 'cubex5200-v3.glb',
  // Pièces fixes du mât, par tranches le long du train de tiges : pied, poutre, actionneur rotatif et support.
  // Relevées par rayons sur le modèle 3D, côté RodBot. Une seule boîte serait trop large en haut et trop courte
  // autour de l'actionneur. Au-dessus de 2,3 m, le chariot (tête garée) couvre aussi les glissières.
  mat: [
    { x0: 0.284, x1: 0.826, y0: 0, y1: 0.5, z: 0.423 },     // pied et vérin d'extension
    { x0: 0.38, x1: 0.826, y0: 0.5, y1: 1.0, z: 0.26 },     // poutre
    { x0: 0.38, x1: 0.53, y0: 1.0, y1: 1.58, z: 0.27 },     // poutre
    { x0: 0.53, x1: 1.25, y0: 1.0, y1: 1.58, z: 0.45 },     // actionneur rotatif
    { x0: 0.45, x1: 0.8, y0: 1.58, y1: 1.86, z: 0.31 },     // poutre et support
    { x0: 0.45, x1: 0.8, y0: 1.86, y1: 2.04, z: 0.34 },
    { x0: 0.8, x1: 0.98, y0: 1.58, y1: 2.04, z: 0.21 },
    { x0: 0.98, x1: 1.27, y0: 1.58, y1: 1.9, z: 0.43 },     // support du mât
    { x0: 0.98, x1: 1.27, y0: 1.9, y1: 2.04, z: 0.27 },
    { x0: 0.98, x1: 1.2, y0: 2.04, y1: 2.2, z: 0.33 },
    { x0: 0.98, x1: 1.2, y0: 2.2, y1: 2.3, z: 0.22 },
    { x0: 0.38, x1: 0.75, y0: 2.04, y1: 3.45, z: 0.29 },    // poutre, haut
  ],
  // Porteur (repère du monde, z0 -3.69 de FOREUSE.chassis) : bord côté RodBot (z1) selon la hauteur (y1) et la position
  // le long de la galerie, relevé par rayons sur le modèle, hors volume du mât (tranches ci-dessus). FOREUSE.chassis
  // l'englobe, mais son bord n'est juste que sous 0,75 m (chenilles, tablier) : plus haut, l'avant de la Cubex recule.
  porteur: [
    { x0: -0.64, x1: 4.53, y1: 0.75, z1: -1.91 },   // chenilles et tablier
    { x0: 1.0, x1: 4.53, y1: 1.9, z1: -1.91 },      // caisse
    { x0: 3.0, x1: 4.53, y1: 2.17, z1: -2.15 },     // caisse, haut, arrière
    { x0: 0.0, x1: 1.0, y1: 1.0, z1: -2.05 },       // avant, bas
    { x0: -0.64, x1: 0.0, y1: 1.3, z1: -2.6 },      // sous l'actionneur du mât
    { x0: 0.0, x1: 0.56, y1: 1.3, z1: -2.24 },      // avant, milieu
    { x0: 0.56, x1: 1.0, y1: 1.3, z1: -2.11 },
    { x0: 0.0, x1: 0.4, y1: 1.36, z1: -2.32 },      // avant, haut, à côté du support du mât
    { x0: 0.0, x1: 0.25, y1: 1.62, z1: -2.45 },
    { x0: 0.65, x1: 1.0, y1: 1.9, z1: -2.11 },      // avant, haut, côté caisse
  ],
  tables: { x0: -0.215, x1: 0.502, y0: 0.05, y1: 0.45, z: 0.358 },          // tables fermées
  ouverture: 0.42,                                                          // rad : tables ouvertes (24°) : mât roulé de 28°, la moitié côté sol ne doit pas entrer dans le sol
  tete: { x0: -0.226, x1: 0.263, y0: 0, y1: 0.86, z: 0.25 },                // tête (F18) et saver sub
  chariot: { x0: 0.15, x1: 0.655, y0: -0.066, y1: 0.884, z: 0.304 },        // plaque du chariot (F16), sur la poutre
  charnieres: [[0.46, 0.42, 0.2], [0.46, 0.42, -0.2]],
  // Console IP67 sur son tabouret (manuel, vue générale) : posée entre la Cubex et le mur, câblée au porteur
  console: { pos: [1.7, 0, -4.1], prise: [0.266, 0.428, -0.242], porteur: [2.535, 1.12, -3.401] },                      // tables G (côté RodBot) et D
};
// Place de la console (repère du monde) : l'opérateur qui se déplace en reste éloigné (operateur.js)
export const CONSOLE_POS = CUBEX.console.pos;
const D2R = Math.PI / 180, lerp = (a, b, k) => a + (b - a) * k;
const F_U = new THREE.Vector3(0, Math.sin(FOREUSE.angle * D2R), -Math.cos(FOREUSE.angle * D2R));   // le long du mât, vers le haut
const F_N = new THREE.Vector3(0, Math.cos(FOREUSE.angle * D2R), Math.sin(FOREUSE.angle * D2R));    // face d'avance, vers le RodBot
const F_O = new THREE.Vector3(FOREUSE.x, 0, FOREUSE.z);

// Chaque image n'est chargée et envoyée au processeur graphique qu'une fois (cache par adresse). Une texture qui la reprend
// (autre répétition, autre usage) partage sa source : chacune garde sa répétition. L'anisotropie est bornée par qualite.js.
const IMAGES = new Map();
function tex(loader, url, srgb, rep) {
  let e = IMAGES.get(url), t;
  if (!e) {
    e = { copies: [] };
    t = e.tex = loader.load(url, () => { for (const c of e.copies) c.needsUpdate = true; e.copies = null; });
    IMAGES.set(url, e);
  } else {
    t = new THREE.Texture(); t.source = e.tex.source;
    if (e.copies) e.copies.push(t); else t.needsUpdate = true;   // image déjà chargée
  }
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep[0], rep[1]);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function bruit(x, y, z) {
  return Math.sin(x * 1.7 + Math.sin(z * 0.9)) * 0.5 + Math.sin(z * 2.3 + y * 1.1) * 0.3 + Math.sin(x * 4.1 + z * 3.7) * 0.12 + Math.sin(y * 3.3 + x * 0.6) * 0.18;
}

// Plan subdivisé déformé vers l'extérieur (roc irrégulier)
function paroi(w, h, sx, sy, mat, amp) {
  const g = new THREE.PlaneGeometry(w, h, sx, sy);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i);
    const bord = Math.min(1, (h / 2 - Math.abs(y)) / 0.6 + 0.25);
    p.setZ(i, -bruit(x * 0.8, y * 0.9, x * 0.3 + y) * amp * bord);
  }
  g.computeVertexNormals();
  const m = new THREE.Mesh(g, mat); m.receiveShadow = true; m.castShadow = false;
  return m;
}

function treillisTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const x = c.getContext('2d'); x.clearRect(0, 0, 256, 256);
  x.strokeStyle = '#9a9a92'; x.lineWidth = 5;
  for (let i = 0; i <= 256; i += 64) { x.beginPath(); x.moveTo(i, 0); x.lineTo(i, 256); x.stroke(); x.beginPath(); x.moveTo(0, i); x.lineTo(256, i); x.stroke(); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(18, 7); t.colorSpace = THREE.SRGBColorSpace; return t;
}

// Suite de la galerie au-delà du chantier (x > GALERIE.x1) : mêmes parois, qui s'assombrissent jusqu'au noir du fond.
// Rien ne s'y passe : la zone de travail, les collisions et les places de l'opérateur restent celles de GALERIE.
const SUITE = 13;
// Même matière, éteinte par la couleur de sommet : la lumière renvoyée aussi (reflets d'ambiance), sinon le bout se verrait
function assombrir(mat) {
  const m = mat.clone(); m.vertexColors = true;
  m.onBeforeCompile = sh => { sh.fragmentShader = sh.fragmentShader.replace('#include <opaque_fragment>', 'outgoingLight *= vColor.r;\n#include <opaque_fragment>'); };
  m.customProgramCacheKey = () => 'suite-galerie';
  return m;
}
/** Prolonge un plan de `paroi()` ou du sol : l0, largeur du plan d'origine ; sens, côté de x1 dans son repère ; relief(x, y) : son déplacement. */
function suite(h, sx, sy, mat, l0, sens, relief) {
  const g = new THREE.PlaneGeometry(SUITE, h, sx, sy), p = g.attributes.position, uv = g.attributes.uv, c = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i) + sens * (l0 + SUITE) / 2, y = p.getY(i), loin = Math.max(0, Math.abs(x) - l0 / 2) / (SUITE * 0.85);
    p.setXYZ(i, x, y, relief(x, y)); uv.setX(i, x / l0 + 0.5);   // même pas d'image que le plan d'origine, sans couture
    c.fill(Math.pow(Math.max(0, 1 - loin), 1.6), i * 3, i * 3 + 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.computeVertexNormals();
  const o = new THREE.Mesh(g, assombrir(mat)); o.name = 'SuiteGalerie'; o.raycast = () => {}; return o;
}

/** Barrières de chantier (BARRIERES) : deux lisses rayées orange et blanc sur des pieds, un peu de boue en bas. Trois maillages en tout. */
function construireBarrieres(scene) {
  const H = BARRIERE.h, LISSE = 0.15, PAS = 1.5;
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 32;
  const x = cv.getContext('2d'); x.fillStyle = '#d9d6cf'; x.fillRect(0, 0, 256, 32);
  x.fillStyle = '#d9581a'; for (let i = -32; i < 288; i += 64) { x.beginPath(); x.moveTo(i, 32); x.lineTo(i + 32, 32); x.lineTo(i + 64, 0); x.lineTo(i + 32, 0); x.fill(); }
  const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace;
  const lisses = [], poteaux = [], pieds = [], m = new THREE.Matrix4(), q = new THREE.Quaternion(), un = new THREE.Vector3(1, 1, 1);
  for (const { a, b } of BARRIERES) {
    const L = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.round(L / PAS)), l = L / n, ux = (b[0] - a[0]) / L, uz = (b[1] - a[1]) / L;
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.atan2(-uz, ux));
    for (let i = 0; i < n; i++) for (const y of [H - LISSE / 2, H * 0.55]) lisses.push(m.compose(new THREE.Vector3(a[0] + ux * l * (i + 0.5), y, a[1] + uz * l * (i + 0.5)), q, new THREE.Vector3(l - 0.03, 1, 1)).clone());
    for (let i = 0; i <= n; i++) {
      const s = Math.min(L - 0.06, Math.max(0.06, i * l)), p = new THREE.Vector3(a[0] + ux * s, 0, a[1] + uz * s);
      poteaux.push(m.compose(p.clone().setY(H / 2), q, un).clone()); pieds.push(m.compose(p.clone().setY(0.03), q, un).clone());
    }
  }
  const serie = (geo, mat, M, nom) => { const o = new THREE.InstancedMesh(geo, mat, M.length); M.forEach((k, i) => o.setMatrixAt(i, k)); o.name = nom; o.castShadow = o.receiveShadow = true; o.raycast = () => {}; scene.add(o); return o; };
  return [serie(new THREE.BoxGeometry(1, LISSE, 0.025), new THREE.MeshStandardMaterial({ map: tx, roughness: 0.65 }), lisses, 'BarriereLisses'),
    serie(new THREE.CylinderGeometry(0.02, 0.02, H, 10), new THREE.MeshStandardMaterial({ color: 0x55585c, metalness: 0.4, roughness: 0.6 }), poteaux, 'BarrierePoteaux'),
    serie(new THREE.BoxGeometry(0.1, 0.06, 0.28), new THREE.MeshStandardMaterial({ color: 0x2b2926, roughness: 1 }), pieds, 'BarrierePieds')];
}

export function construireGalerie(scene, base) {
  const L = new THREE.TextureLoader();
  const G = GALERIE, W = G.x1 - G.x0, D = G.z1 - G.z0;
  // Sol : boue grise et roche concassée
  const sol = new THREE.MeshStandardMaterial({
    map: tex(L, base + 'tex/sol_couleur_1k.jpg', true, [6, 3]),
    normalMap: tex(L, base + 'tex/sol_normale_1k.jpg', false, [6, 3]),
    roughnessMap: tex(L, base + 'tex/sol_orm_1k.jpg', false, [6, 3]),
    aoMap: tex(L, base + 'tex/sol_orm_1k.jpg', false, [6, 3]),
    color: 0x8d8a85, roughness: 1, metalness: 0,
  });
  sol.normalScale.set(1.3, 1.3);
  const gsol = new THREE.PlaneGeometry(W, D, 64, 32);
  const ps = gsol.attributes.position;
  for (let i = 0; i < ps.count; i++) { const x = ps.getX(i), y = ps.getY(i); ps.setZ(i, Math.max(0, (Math.abs(y) - D / 2 + 0.7)) * 0.25 + bruit(x * 2, y * 2, 0) * 0.004); }
  gsol.computeVertexNormals();
  const zMil = (G.z0 + G.z1) / 2;
  const msol = new THREE.Mesh(gsol, sol); msol.rotation.x = -Math.PI / 2; msol.position.set((G.x0 + G.x1) / 2, 0, zMil); msol.receiveShadow = true;
  scene.add(msol);

  const roc = () => new THREE.MeshStandardMaterial({
    map: tex(L, base + 'tex/roc_mega_couleur_1k.jpg', true, [5, 1.6]),
    normalMap: tex(L, base + 'tex/roc_mega_normale_1k.jpg', false, [5, 1.6]),
    roughnessMap: tex(L, base + 'tex/roc_mega_ord_1k.jpg', false, [5, 1.6]),
    aoMap: tex(L, base + 'tex/roc_mega_ord_1k.jpg', false, [5, 1.6]),
    color: 0x9a948a, roughness: 1, metalness: 0,
  });
  const mR = roc();
  const murN = paroi(W, G.h + 0.6, 120, 40, mR, 0.22); murN.position.set((G.x0 + G.x1) / 2, G.h / 2 - 0.1, G.z0); scene.add(murN);
  const murS = paroi(W, G.h + 0.6, 120, 40, mR, 0.22); murS.rotation.y = Math.PI; murS.position.set((G.x0 + G.x1) / 2, G.h / 2 - 0.1, G.z1); scene.add(murS);
  const mR2 = roc(); mR2.map.repeat.set(2, 1.6); mR2.normalMap.repeat.set(2, 1.6); mR2.roughnessMap.repeat.set(2, 1.6); mR2.aoMap.repeat.set(2, 1.6);
  const front = paroi(D, G.h + 0.6, 50, 40, mR2, 0.3); front.rotation.y = Math.PI / 2; front.position.set(G.x0, G.h / 2 - 0.1, zMil); scene.add(front);
  const toit = paroi(W, D, 120, 50, roc(), 0.25); toit.rotation.x = Math.PI / 2; toit.position.set((G.x0 + G.x1) / 2, G.h, zMil); scene.add(toit);
  // Treillis drapé et boulons à plaque au toit
  const tre = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ map: treillisTexture(), transparent: true, alphaTest: 0.4, metalness: 0.6, roughness: 0.6, side: THREE.DoubleSide }));
  tre.rotation.x = Math.PI / 2; tre.position.set((G.x0 + G.x1) / 2, G.h - 0.16, zMil); scene.add(tre);
  const plaque = new THREE.MeshStandardMaterial({ color: 0x6d6a66, metalness: 0.7, roughness: 0.55 });
  const pg = new THREE.BoxGeometry(0.15, 0.012, 0.15);
  for (let x = G.x0 + 0.8; x < G.x1; x += 1.25) for (let z = G.z0 + 1.0; z <= G.z1 - 0.9; z += 1.2) { const b = new THREE.Mesh(pg, plaque); b.position.set(x, G.h - 0.17, z + ((x * 3) % 0.3)); scene.add(b); }

  // Services au toit : ventilation jaune, air noir, eau
  const mVent = new THREE.MeshStandardMaterial({ color: 0xc9a227, roughness: 0.7 });
  const mAir = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.5, metalness: 0.3 });
  const mEau = new THREE.MeshStandardMaterial({ color: 0x2c5d8a, roughness: 0.5, metalness: 0.3 });
  SERVICES.forEach((s, i) => {
    const l = s.a.distanceTo(s.b);
    const c = new THREE.Mesh(new THREE.CylinderGeometry(s.r, s.r, l, i === 0 ? 32 : 14, i === 0 ? 40 : 1), [mVent, mAir, mEau][i]);
    if (i === 0) { const p = c.geometry.attributes.position; for (let k = 0; k < p.count; k++) { const y = p.getY(k); const f = 1 + 0.035 * Math.sin(y * 9); p.setX(k, p.getX(k) * f); p.setZ(k, p.getZ(k) * f); } c.geometry.computeVertexNormals(); }
    c.rotation.z = Math.PI / 2; c.position.copy(s.a).add(s.b).multiplyScalar(0.5); c.castShadow = true; scene.add(c);
  });
  // Chaînes de suspension de la ventilation
  for (let x = G.x0 + 1; x < G.x1; x += 2.5) { const ch = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.42), mAir); ch.position.set(x, 4.08, SERVICES[0].a.z); scene.add(ch); }

  // Éclairage : très sombre, lampes de galerie et feux de la machine
  scene.background = new THREE.Color(0x07080a);
  scene.fog = new THREE.FogExp2(0x0a0b0d, 0.045);
  scene.add(new THREE.HemisphereLight(0x8e96a3, 0x2a2622, 0.35));
  const lampes = [];
  for (const x of [-6, 0, 6]) {
    const tube = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.05, 0.08), new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff4e0, emissiveIntensity: 2.2 }));
    tube.position.set(x, 3.85, 0.6); scene.add(tube);
    const l = new THREE.PointLight(0xffeedd, 9, 11, 1.6); l.position.set(x, 3.7, 0.6); scene.add(l); lampes.push(l);
  }
  const princ = new THREE.SpotLight(0xfff1dc, 60, 16, 0.95, 0.5, 1.5);
  princ.position.set(-1.5, 3.9, 1.2); princ.target.position.set(0.3, 0, -0.8);
  princ.castShadow = true; princ.shadow.mapSize.set(2048, 2048); princ.shadow.bias = -0.0004; princ.shadow.normalBias = 0.02;
  princ.shadow.camera.near = 0.5; princ.shadow.camera.far = 14;
  scene.add(princ, princ.target);

  // Zone jaune pour le déplacement (scénario 5) : hachures, aucun mot
  const zc = document.createElement('canvas'); zc.width = 512; zc.height = 256;
  const zx = zc.getContext('2d'); zx.fillStyle = '#e6b800'; zx.fillRect(0, 0, 512, 256); zx.clearRect(28, 28, 456, 200);
  zx.save(); zx.beginPath(); zx.rect(0, 0, 512, 256); zx.rect(28, 28, 456, 200); zx.clip('evenodd');
  zx.fillStyle = '#111'; for (let i = -256; i < 768; i += 56) { zx.beginPath(); zx.moveTo(i, 0); zx.lineTo(i + 28, 0); zx.lineTo(i - 228, 256); zx.lineTo(i - 256, 256); zx.fill(); }
  zx.restore();
  const zt = new THREE.CanvasTexture(zc); zt.colorSpace = THREE.SRGBColorSpace;
  const zone = new THREE.Mesh(new THREE.PlaneGeometry(3.4, 1.8), new THREE.MeshStandardMaterial({ map: zt, transparent: true, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 }));
  zone.rotation.x = -Math.PI / 2; zone.position.set(-5.3, 0.012, -0.5); zone.receiveShadow = true; zone.visible = false; scene.add(zone);

  // Repère du poste de travail devant la foreuse (retour après un déplacement) : cadre rayé, aucun mot.
  // Les chevrons montrent l'avant de la machine (vers -X).
  const pc = document.createElement('canvas'); pc.width = 512; pc.height = 298;
  const px = pc.getContext('2d'); px.fillStyle = '#e6b800'; px.fillRect(0, 0, 512, 298); px.clearRect(24, 24, 464, 250);
  px.save(); px.beginPath(); px.rect(0, 0, 512, 298); px.rect(24, 24, 464, 250); px.clip('evenodd');
  px.fillStyle = '#111'; for (let i = -298; i < 810; i += 56) { px.beginPath(); px.moveTo(i, 0); px.lineTo(i + 28, 0); px.lineTo(i - 270, 298); px.lineTo(i - 298, 298); px.fill(); }
  px.restore();
  px.strokeStyle = '#e6b800'; px.lineWidth = 16; px.lineJoin = 'miter'; px.globalAlpha = 0.85;
  for (const x of [150, 230, 310]) { px.beginPath(); px.moveTo(x + 46, 92); px.lineTo(x, 149); px.lineTo(x + 46, 206); px.stroke(); }
  const pt = new THREE.CanvasTexture(pc); pt.colorSpace = THREE.SRGBColorSpace;
  const poste = new THREE.Mesh(new THREE.PlaneGeometry(4.3, 2.5), new THREE.MeshStandardMaterial({ map: pt, transparent: true, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2 }));
  poste.name = 'zonePoste'; poste.rotation.x = -Math.PI / 2; poste.position.set(-0.2, 0.012, 0); poste.receiveShadow = true; poste.visible = false; scene.add(poste);

  // Suite de la galerie, côté bac : le bout du chantier ne finit plus par un bord net sur du noir
  const relief = (hp, amp) => (x, y) => -bruit(x * 0.8, y * 0.9, x * 0.3 + y) * amp * Math.min(1, (hp / 2 - Math.abs(y)) / 0.6 + 0.25), hm = G.h + 0.6;
  for (const [o, h, sx, sy, sens, r] of [[murN, hm, 50, 24, 1, relief(hm, 0.22)], [murS, hm, 50, 24, -1, relief(hm, 0.22)], [toit, D, 50, 30, 1, relief(D, 0.25)],
    [msol, D, 40, 24, 1, (x, y) => Math.max(0, Math.abs(y) - D / 2 + 0.7) * 0.25 + bruit(x * 2, y * 2, 0) * 0.004], [tre, D, 20, 1, 1, () => 0]]) {
    const s = suite(h, sx, sy, o.material, W, sens, r); s.position.copy(o.position); s.quaternion.copy(o.quaternion); s.receiveShadow = false; scene.add(s);
  }
  SERVICES.forEach((s, i) => {
    const g = new THREE.CylinderGeometry(s.r, s.r, SUITE, i === 0 ? 32 : 14, i === 0 ? 30 : 8), p = g.attributes.position, c = new Float32Array(p.count * 3);
    for (let k = 0; k < p.count; k++) {
      const y = p.getY(k), f = i === 0 ? 1 + 0.035 * Math.sin((-W / 2 - SUITE / 2 + y) * 9) : 1;   // mêmes plis que la gaine du chantier
      p.setX(k, p.getX(k) * f); p.setZ(k, p.getZ(k) * f); c.fill(Math.pow(Math.max(0, 1 - (SUITE / 2 - y) / (SUITE * 0.85)), 1.6), k * 3, k * 3 + 3);
    }
    g.setAttribute('color', new THREE.BufferAttribute(c, 3)); g.computeVertexNormals();
    const o = new THREE.Mesh(g, assombrir([mVent, mAir, mEau][i])); o.rotation.z = Math.PI / 2; o.position.set(G.x1 + SUITE / 2, s.a.y, s.a.z); o.name = 'SuiteGalerie'; o.raycast = () => {}; scene.add(o);
  });

  const barrieres = construireBarrieres(scene);
  return { sol: msol, zoneJaune: zone, zonePoste: poste, princ, lampes, barrieres };
}

/* ------------------------------------------------------------------ */
/* Foreuse                                                             */
/* ------------------------------------------------------------------ */
const VX = new THREE.Vector3(1, 0, 0), VY = new THREE.Vector3(0, 1, 0), VZ = new THREE.Vector3(0, 0, 1), _q = new THREE.Quaternion();
/* Cubex MRI 5200 : porteur et mât (immobiles), tête de rotation qui coule le long du mât, saver sub qui tourne,
 * tables qui s'ouvrent pendant le forage. Le modèle se charge à part (charger) ; la logique est prête avant.
 * Repère du mât : Y le long du train de tiges (s), Z vers le RodBot (face d'avance), X le long de la galerie. */
// ---------------------------------------------------------------- usure de la Cubex
// Foreuse en service sous terre : boue grise séchée en bas (épaisse sur les chenilles et le pied du mât),
// éclaboussures plus haut, poussière de roc sur les dessus, crasse en taches. Calculé dans le shader à partir
// de la position dans la galerie (sol en y = 0) : aucune texture à charger, rien d'ajouté à la scène.
const USURE_PROFIL = {
  glass: 0, lamp: 0, tag: 0.35, chrome: 0.25, ceramic: 0.4,
  rubber: 1.25, yellow: 1.15, urethane: 1.1, hose: 0.8, braid: 0.8,
};
const USURE_PARS = /* glsl */`
varying vec3 vMonde;
varying vec3 vLoc;
uniform float uSale;
uniform vec3 uMatO, uMatU;
float usH( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
float usN( vec3 x ) {
  vec3 i = floor( x ), f = fract( x ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( usH( i ), usH( i + vec3( 1, 0, 0 ) ), f.x ), mix( usH( i + vec3( 0, 1, 0 ) ), usH( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
              mix( mix( usH( i + vec3( 0, 0, 1 ) ), usH( i + vec3( 1, 0, 1 ) ), f.x ), mix( usH( i + vec3( 0, 1, 1 ) ), usH( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}`;
const USURE_FRAG = /* glsl */`
{
  vec3 nM = normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );
  float dessus = clamp( nM.y, 0.0, 1.0 );
  // pièces mobiles (tête, broche, tables) : motif attaché à la pièce, pas à la galerie (la saleté la suit)
#ifdef CUBEX_MOBILE
  vec3 pU = vLoc + vec3( 5.3, 1.1, 2.7 );
#else
  vec3 pU = vMonde;
#endif
  float n1 = usN( pU * 3.1 ), n2 = usN( pU * 11.0 + 7.3 ), n3 = usN( pU * 37.0 + 3.1 );
  float y = vMonde.y;
#ifdef CUBEX_MOBILE
  y = ( vLoc.y + 0.42 ) * 0.883;   // hauteur au bas de sa course (tables : toujours là ; tête : quand elle descend au collet)
#endif
  // boue : couche du bas, bord irrégulier, plus haute sur les faces tournées vers le bas (projections)
  float boue = smoothstep( 0.1, 0.0, y - 0.38 + ( n1 - 0.5 ) * 0.34 + ( n3 - 0.5 ) * 0.06 );
  float ecl = smoothstep( 0.74, 0.86, n2 * 0.8 + n3 * 0.2 ) * smoothstep( 1.3, 0.3, y ) * 0.7;
  float poussiere = dessus * smoothstep( 0.3, 0.75, n1 * 0.7 + n3 * 0.3 ) * 0.6;
#ifdef CUBEX_MOBILE
  poussiere = 0.0;   // le dessus d'une pièce qui tourne ou pivote change : pas de poussière posée
#endif
  float m = min( max( boue, ecl ) * uSale, 1.0 );
  float d = min( poussiere * uSale, 1.0 ) * ( 1.0 - m );
  vec3 cBoue = mix( vec3( 0.032, 0.029, 0.025 ), vec3( 0.075, 0.07, 0.062 ), clamp( n3 * n2 * 1.8, 0.0, 1.0 ) );
  float crasse = mix( 0.7, 1.0, smoothstep( 0.2, 0.8, n1 * 0.6 + n2 * 0.4 ) );
  // peinture délavée (farineuse) et crasse en taches
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( dot( diffuseColor.rgb, vec3( 0.3, 0.59, 0.11 ) ) ), 0.14 * min( uSale, 1.0 ) );
  diffuseColor.rgb *= mix( 1.0, crasse, min( uSale, 1.0 ) );
  // graisse et huile du mât (glissières, chariot, tête, tables) : coulées le long du mât, brun-noir et luisantes
  vec3 dM = vMonde - uMatO; float sM = dot( dM, uMatU ); vec3 lM = dM - sM * uMatU;
  float zoneM = ( 1.0 - smoothstep( 0.8, 0.98, length( lM ) ) ) * step( -0.1, sM ) * ( 1.0 - step( 3.45, sM ) );
  float coulee = usN( lM * 14.0 + uMatU * sM * 1.2 ) * 0.65 + usN( lM * 5.0 + 1.7 ) * 0.35;   // peu de variation le long du mât : la tête monte et descend sans que les coulées glissent
#ifdef CUBEX_MOBILE
  zoneM = 1.0; coulee = usN( pU * vec3( 14.0, 1.2, 14.0 ) ) * 0.65 + usN( pU * 5.0 + 1.7 ) * 0.35;
#endif
  float gr = zoneM * smoothstep( 0.42, 0.62, coulee ) * min( uSale, 1.0 ) * 0.92;
  diffuseColor.rgb = mix( diffuseColor.rgb, diffuseColor.rgb * 0.18 + vec3( 0.022, 0.015, 0.008 ), gr );
  roughnessFactor = mix( roughnessFactor, 0.28, gr );
  diffuseColor.rgb = mix( diffuseColor.rgb, cBoue, m );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.09, 0.086, 0.08 ), d );
  roughnessFactor = mix( roughnessFactor, 1.0, max( m, d ) );
  metalnessFactor *= 1.0 - max( m, d );
}`;
/** Salit un matériau de la Cubex (une fois par matériau, partagé par ses maillages). */
function salir(mat, mobile = false) {
  if (!mat || mat.userData.sale !== undefined) return;
  const cle = (mat.name || '').replace(/_\d+$/, '');
  const f = USURE_PROFIL[cle] ?? 1;
  mat.userData.sale = f;
  if (cle === 'lamp') { mat.emissive.set(0xfff1d0); mat.emissiveIntensity = 2.2; }   // phares de travail allumés
  if (f <= 0) return;
  mat.onBeforeCompile = sh => {
    sh.uniforms.uSale = { value: f };
    sh.uniforms.uMatO = { value: F_O }; sh.uniforms.uMatU = { value: F_U };
    if (mobile) sh.defines = { ...sh.defines, CUBEX_MOBILE: '' };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vMonde;\nvarying vec3 vLoc;')
      .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvMonde = ( modelMatrix * vec4( transformed, 1.0 ) ).xyz;\nvLoc = transformed;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + USURE_PARS)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + USURE_FRAG);
  };
  mat.customProgramCacheKey = () => (mobile ? 'cubex-usure-mobile' : 'cubex-usure');
  mat.needsUpdate = true;
}

// RodBot : même chantier que la foreuse. Un peu de boue sur les chenilles, les stabilisateurs et le bas du châssis, un peu de
// poussière sur le châssis. Machine neuve : ni rouille ni usure. Le motif est lu dans le repère de la machine : il roule avec elle.
// Il s'arrête sous le bac (0,66 m) : le grappin, les tiges et la télécommande n'en prennent jamais.
const BOUE_PARS = USURE_PARS.replace(/varying vec3 vMonde;[\s\S]*?uMatU;\n/, 'varying vec3 vRel;\n');
const BOUE_FRAG = /* glsl */`
if ( abs( vRel.x ) < 1.75 && abs( vRel.z ) < 1.05 && vRel.y < 0.72 ) {
  vec3 nR = normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz );
  float n1 = usN( vRel * 3.1 + 4.7 ), n2 = usN( vRel * 11.0 + 7.3 ), n3 = usN( vRel * 37.0 + 3.1 );
  float bord = smoothstep( 1.75, 1.62, abs( vRel.x ) ) * smoothstep( 1.05, 0.96, abs( vRel.z ) );
  float boue = smoothstep( 0.1, 0.0, vRel.y - 0.25 + ( n1 - 0.5 ) * 0.34 + ( n3 - 0.5 ) * 0.06 );
  float ecl = smoothstep( 0.74, 0.86, n2 * 0.8 + n3 * 0.2 ) * smoothstep( 0.66, 0.3, vRel.y ) * 0.7;
  float m = max( boue * 0.9, ecl ) * bord;
  float d = clamp( nR.y, 0.0, 1.0 ) * smoothstep( 0.3, 0.75, n1 * 0.7 + n3 * 0.3 ) * smoothstep( 0.72, 0.66, vRel.y ) * 0.5 * bord * ( 1.0 - m );
  diffuseColor.rgb = mix( diffuseColor.rgb, mix( vec3( 0.036, 0.032, 0.027 ), vec3( 0.085, 0.078, 0.067 ), clamp( n3 * n2 * 1.8, 0.0, 1.0 ) ), m );
  diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.10, 0.094, 0.086 ), d );
  roughnessFactor = mix( roughnessFactor, 1.0, max( m, d ) );
  metalnessFactor *= 1.0 - max( m, d );
}`;
/** Salit le bas du RodBot (racine). Rend la fonction à appeler quand la machine a bougé. */
export function salirRodbot(racine) {
  const inv = { value: new THREE.Matrix4() }, vus = new Set();
  racine.traverse(o => {
    for (const mat of o.isMesh ? [].concat(o.material) : []) {
      // vitres, écrans, feux et étiquettes découpées gardent leur matière
      if (vus.has(mat) || !mat.isMeshStandardMaterial || mat.transparent || mat.userData.sale !== undefined || (mat.emissive && mat.emissive.getHex() && mat.emissiveIntensity > 0)) continue;
      vus.add(mat); const cle = mat.customProgramCacheKey(), avant = mat.onBeforeCompile;
      mat.onBeforeCompile = (sh, r) => {
        avant.call(mat, sh, r); sh.uniforms.uInvR = inv;
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform mat4 uInvR;\nvarying vec3 vRel;')
          .replace('#include <project_vertex>', '#include <project_vertex>\nvec4 pR = vec4( transformed, 1.0 );\n#ifdef USE_INSTANCING\npR = instanceMatrix * pR;\n#endif\nvRel = ( uInvR * modelMatrix * pR ).xyz;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + BOUE_PARS).replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + BOUE_FRAG);
      };
      mat.customProgramCacheKey = () => 'rodbot-boue|' + cle; mat.needsUpdate = true;
    }
  });
  return () => { inv.value.copy(racine.matrixWorld).invert(); };
}

// Déblais d'un forage ITH : petit gravier de moins de 5 mm, avec un peu de boue. Image dessinée une fois, la même à chaque
// chargement : 512 points pour 40 cm, grains de 1,8 à 4,8 mm. Le relief sort des mêmes grains.
const GRAVIER = 0.40;
function imagesGravier() {
  const N = 512, C = [0, 1].map(() => { const c = document.createElement('canvas'); c.width = c.height = N; return c; }), [x, y] = C.map(c => c.getContext('2d'));
  x.fillStyle = '#2f2b25'; x.fillRect(0, 0, N, N); y.fillStyle = '#202020'; y.fillRect(0, 0, N, N);
  let g = 7; const al = () => (g = g * 16807 % 2147483647) / 2147483647;
  const grain = (c, u, v, a, b, r, t) => { c.fillStyle = t; for (const du of [-N, 0, N]) for (const dv of [-N, 0, N]) { if (u + du < -6 || u + du > N + 6 || v + dv < -6 || v + dv > N + 6) continue; c.beginPath(); c.ellipse(u + du, v + dv, a, b, r, 0, Math.PI * 2); c.fill(); } };
  for (let i = 0; i < 11000; i++) {
    const u = al() * N, v = al() * N, a = 1.15 + al() * 1.85, b = a * (0.55 + al() * 0.45), r = al() * Math.PI, l = 46 + al() * 62, k = al() < 0.25 ? 0.9 : 1;
    const gris = m => `rgb(${l * m | 0},${l * m * 0.97 * k | 0},${l * m * 0.91 * k | 0})`;
    grain(x, u + 0.7, v + 0.8, a, b, r, 'rgba(24,21,17,0.55)'); grain(x, u, v, a, b, r, gris(1)); grain(x, u - a * 0.25, v - b * 0.3, a * 0.5, b * 0.45, r, gris(1.22));
    const h = 110 + al() * 130 | 0; grain(y, u, v, a, b, r, `rgb(${h},${h},${h})`);
  }
  return C.map((c, i) => { const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (!i) t.colorSpace = THREE.SRGBColorSpace; return t; });
}
function matiereDeblais() {
  const [map, bumpMap] = imagesGravier();
  return new THREE.MeshStandardMaterial({ map, bumpMap, bumpScale: 1.6, vertexColors: true, transparent: true, roughness: 0.96, metalness: 0, envMapIntensity: 0.35 });
}
/** Anneau de déblais autour du trou (repère : collet à l'origine, sol en y = 0). Couleur de sommet : gravier, plaques de boue plus
 *  sombres ; transparence : le tas se perd dans le sol, sans bord de nappe. */
function tasDeblais() {
  const NA = 96, NR = 14, R0 = 0.15, R1 = 0.72;
  const pos = [], uv = [], idx = [], col = [];
  for (let j = 0; j <= NR; j++) for (let i = 0; i <= NA; i++) {
    const a = i / NA * Math.PI * 2, t = j / NR;
    const bos = bruit(Math.cos(a) * 5, Math.sin(a) * 5, t * 3);           // contour irrégulier
    const r = (R0 + (R1 - R0) * t) * (1 + (t > 0 ? 0.12 * bos : 0));
    const x = Math.cos(a) * r, z = Math.sin(a) * r * 1.25;
    const h = 0.095 * Math.pow(1 - t, 1.5) + (t > 0 && t < 1 ? 0.008 * bruit(x * 23, z * 23, a) * (1 - t) : 0) + 0.006;
    const boue = Math.min(1, Math.max(0, (bruit(x * 7 + 3, a * 2, z * 7) + 0.1) * 1.6)) * (1 - 0.35 * t);
    pos.push(x, h, z); uv.push(x / GRAVIER, -z / GRAVIER); col.push(1 - 0.50 * boue, 1 - 0.55 * boue, 1 - 0.62 * boue, t === 1 ? 0 : 1 - THREE.MathUtils.smoothstep(t + 0.12 * bruit(x * 17, z * 13, 2), 0.62, 0.98));
  }
  for (let j = 0; j < NR; j++) for (let i = 0; i < NA; i++) {
    const a = j * (NA + 1) + i, b = a + NA + 1;
    idx.push(a, a + 1, b, a + 1, b + 1, b);   // normales vers le haut
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 4));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/** Grains épars au bord du tas (moins de 5 mm) : il finit en gravier qui s'éclaircit, pas en bord de nappe. */
function grainsDeblais() {
  const n = 1400, o = new THREE.InstancedMesh(new THREE.TetrahedronGeometry(1), new THREE.MeshStandardMaterial({ color: 0x57534b, roughness: 1 }), n), m = new THREE.Matrix4(), q = new THREE.Quaternion(), e = new THREE.Euler(), c = new THREE.Color();
  let g = 11; const al = () => (g = g * 16807 % 2147483647) / 2147483647;
  for (let i = 0; i < n; i++) {
    const a = al() * Math.PI * 2, d = 0.6 + 0.42 * al() * al(), r = 0.0010 + al() * 0.0012;   // rayon du grain : 1,0 à 2,2 mm
    o.setMatrixAt(i, m.compose(new THREE.Vector3(Math.cos(a) * d, 0.004 + r * 0.4, Math.sin(a) * d * 1.25), q.setFromEuler(e.set(al() * 6, al() * 6, al() * 6)), new THREE.Vector3(r, r, r)));
    o.setColorAt(i, c.setScalar(0.65 + al() * 0.6));
  }
  o.name = 'DeblaisGrains'; o.receiveShadow = true; o.raycast = () => {};
  return o;
}

// Le pied du mât et la demi-table arrière du modèle descendent 10 cm sous le sol de la galerie. Leur bas est ramené à fleur du
// sol en resserrant peu à peu leurs 45 derniers centimètres : rien n'est coupé, et rien ne bouge au-dessus de 35 cm.
const PIED = { x0: -0.80, x1: -0.36, z0: -2.55, z1: -1.65 };   // pied du mât (repère du monde)
const SOUS_SOL = { bas: -0.104, haut: 0.35, sol: -0.012 };
function poserAuSol(racine, zone = null) {
  const v = new THREE.Vector3(), inv = new THREE.Matrix4(), { bas, haut, sol } = SOUS_SOL;
  racine.traverse(o => {
    if (!o.isMesh || !/^(Cubex|Table)_/.test(o.name) || (zone && !o.name.startsWith('Cubex_'))) return;
    const a = o.geometry.attributes.position; let touche = false; inv.copy(o.matrixWorld).invert();
    for (let i = 0; i < a.count; i++) {
      v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld);
      if (v.y >= haut || (zone && (v.x < zone.x0 || v.x > zone.x1 || v.z < zone.z0 || v.z > zone.z1))) continue;
      v.y = sol + (Math.max(v.y, bas) - bas) * (haut - sol) / (haut - bas);
      v.applyMatrix4(inv); a.setXYZ(i, v.x, v.y, v.z); touche = true;
    }
    if (touche) { a.needsUpdate = true; o.geometry.computeBoundingSphere(); o.geometry.computeBoundingBox(); }
  });
}

/* ------------------------------------------------------------------ */
/* Câbles et flexibles de liaison (manuel 11.1, pages 45 à 48)         */
/* ------------------------------------------------------------------ */
// Le RodBot n'a pas de source d'énergie : un ensemble de 4 flexibles hydrauliques gainés (278232) et un ensemble électrique sous
// gaine spirale (24 V et arrêt d'urgence), longs de 10 m, le relient à la foreuse. Ils partent du bloc à l'avant du socle et du
// dessous du panneau 24 V, descendent du côté de la foreuse, hors du passage des chenilles ; la réserve est posée au sol, en S,
// derrière le pied du mât. Le RodBot qui avance tire dessus : le S se vide. La cloison et le boîtier (cotes page 46) sont fixés
// à l'avant du porteur. Le manuel ne donne ni leur place sur la foreuse ni le trajet au sol : choix du simulateur.
export const LIAISON = { long: 10, r: 0.046, rElec: 0.02, cloison: [0.045, 0.70, -3.31], boitier: [-0.09, 0.66, -3.03] };
const N_LIAISON = 150, P_MAX = 1.6;
const S_X = -1.55, S_Z = [-2.82, -3.24, -3.66], S_R = 0.21, S_A = [-2.28, -2.45], S_B = [-0.78, -3.42];   // le S : milieu, passes, rayon des virages ; réserve vidée : droite de S_A à S_B
// Axe des flexibles pour une machine en M { x, z, ry } ; p : longueur des passes du S (0 : réserve vidée)
function axeLiaison(M, p) {
  const c = Math.cos(M.ry), s = Math.sin(M.ry), y = LIAISON.r + 0.003, B = LIAISON.cloison, v = (a, b, d) => new THREE.Vector3(a, b, d);
  const m = (a, b, d) => v(M.x + a * c + d * s, b, M.z - a * s + d * c);
  // le S : trois passes et deux virages, ramenés vers la ligne droite quand la réserve se vide
  const h = p / 2, q = Math.min(1, p / 0.6), virage = (x, z, sens) => [45, 0, -45].map(a => [x + sens * S_R * Math.cos(a * D2R), z + S_R * Math.sin(a * D2R)]);
  const plis = [[S_X - h - 0.14, S_Z[0] + 0.45], [S_X - h, S_Z[0]], [S_X + h, S_Z[0]], ...virage(S_X + h, S_Z[0] - S_R, 1), [S_X + h, S_Z[1]], [S_X - h, S_Z[1]],
    ...virage(S_X - h, S_Z[1] - S_R, -1), [S_X - h, S_Z[2]], [S_X + h, S_Z[2]]]
    .map(([x, z], i, t) => { const k = i / (t.length - 1); return v(lerp(lerp(S_A[0], S_B[0], k), x, q), y, lerp(lerp(S_A[1], S_B[1], k), z, q)); });
  // RodBot parti vers l'avant : les flexibles longent son passage, puis contournent le bout de la 2e barrière
  const g = m(-2.24, y, -1.06), w = Math.min(1, Math.max(0, (-2.7 - g.x) / 1.2)), d = m(-2.23, y, -1.36).lerp(v(g.x + 0.22, y, g.z - 0.24), w);
  const k = d.clone().lerp(plis[0], 0.5).lerp(v(Math.max(g.x + 0.7, -3.5), y, -1.45), w);
  return [m(-1.505, 0.719, 0.01), m(-1.70, 0.714, 0), m(-1.92, 0.62, -0.10), m(-2.08, 0.42, -0.34), m(-2.18, 0.19, -0.68), g, d, k, ...plis,
    v(-0.36, 0.13, B[2] - 0.16), v(-0.30, 0.40, B[2] - 0.04), v(-0.23, 0.61, B[2]), v(-0.10, B[1], B[2]), v(B[0] - 0.02, B[1], B[2])];
}
const courbe = pts => new THREE.CatmullRomCurve3(pts, false, 'centripetal');
const longueur = pts => { const P = courbe(pts).getPoints(90); let l = 0; for (let i = 1; i < P.length; i++) l += P[i].distanceTo(P[i - 1]); return l; };
/** Points régulièrement espacés de l'axe des flexibles (repère du monde), réserve comprise : 10 m tant que le RodBot est à portée. */
export function traceLiaison(M) {
  let a = 0, b = P_MAX;
  if (longueur(axeLiaison(M, 0)) < LIAISON.long) for (let i = 0; i < 12; i++) { const k = (a + b) / 2; if (longueur(axeLiaison(M, k)) < LIAISON.long) a = k; else b = k; }
  const P = courbe(axeLiaison(M, a)).getSpacedPoints(N_LIAISON);
  for (const p of P) p.y = Math.max(p.y, LIAISON.r + 0.003);   // posés sur le sol, jamais dedans
  return P;
}
/** Gaine électrique : elle part du panneau 24 V, rejoint les flexibles et les longe jusqu'au boîtier. */
function traceElec(M, P) {
  const c = Math.cos(M.ry), s = Math.sin(M.ry), m = (a, b, d) => new THREE.Vector3(M.x + a * c + d * s, b, M.z - a * s + d * c), B = LIAISON.boitier;
  const suite = [], y = LIAISON.rElec + 0.003;
  let i0 = P.findIndex(p => p.y < 0.2), i1 = P.length - 1; while (P[i1].y > 0.06) i1--;
  for (let i = i0; i <= i1; i += 3) {
    const t = P[Math.min(P.length - 1, i + 1)].clone().sub(P[Math.max(0, i - 1)]), l = Math.hypot(t.x, t.z) || 1;
    suite.push(new THREE.Vector3(P[i].x - t.z / l * 0.08, Math.max(y, P[i].y - LIAISON.r + LIAISON.rElec), P[i].z + t.x / l * 0.08));
  }
  return courbe([m(-1.26, 0.77, -0.625), m(-1.28, 0.66, -0.64), m(-1.50, 0.46, -0.80), m(-1.90, 0.26, -0.92), ...suite,
    new THREE.Vector3(-0.22, 0.2, B[2] + 0.02), new THREE.Vector3(B[0], 0.42, B[2]), new THREE.Vector3(B[0], B[1] - 0.12, B[2])]).getSpacedPoints(N_LIAISON)
    .map(p => { p.y = Math.max(p.y, y); return p; });
}
// Gaine : tube dont les sommets sont recalculés en place quand le RodBot roule (aucune géométrie recréée)
function gaine(r, nr, mat, nom) {
  const n = N_LIAISON + 1, g = new THREE.BufferGeometry(), pos = new Float32Array(n * nr * 3), nor = new Float32Array(n * nr * 3), idx = [];
  for (let i = 0; i < n - 1; i++) for (let k = 0; k < nr; k++) { const a = i * nr + k, b = i * nr + (k + 1) % nr; idx.push(a, a + nr, b, b, a + nr, b + nr); }
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3)); g.setIndex(idx);
  const o = new THREE.Mesh(g, mat); o.name = nom; o.castShadow = o.receiveShadow = true; o.frustumCulled = false; o.raycast = () => {};
  const T = new THREE.Vector3(), U = new THREE.Vector3(), W = new THREE.Vector3();
  o.tracer = P => {
    U.set(0, 0, 1);
    for (let i = 0; i < n; i++) {
      T.copy(P[Math.min(n - 1, i + 1)]).sub(P[Math.max(0, i - 1)]).normalize();
      U.addScaledVector(T, -U.dot(T)); if (U.lengthSq() < 1e-6) U.set(T.y, -T.x, 0); U.normalize(); W.crossVectors(T, U);
      for (let k = 0; k < nr; k++) {
        const a = k / nr * Math.PI * 2, x = Math.cos(a), z = Math.sin(a), j = (i * nr + k) * 3, p = P[i];
        nor[j] = U.x * x + W.x * z; nor[j + 1] = U.y * x + W.y * z; nor[j + 2] = U.z * x + W.z * z;
        pos[j] = p.x + nor[j] * r; pos[j + 1] = p.y + nor[j + 1] * r; pos[j + 2] = p.z + nor[j + 2] * r;
      }
    }
    g.attributes.position.needsUpdate = g.attributes.normal.needsUpdate = true;
  };
  return o;
}
/** Liaisons entre le RodBot et la foreuse. suivre(M) : retrace si la machine a bougé. sousChenille(M, C) : une chenille est-elle dessus ? */
export function construireLiaisons(scene) {
  const noir = new THREE.MeshStandardMaterial({ color: 0x17181a, roughness: 0.82 }), gris = new THREE.MeshStandardMaterial({ color: 0x8b8f92, roughness: 0.55, metalness: 0.25 });
  const flex = gaine(LIAISON.r, 10, noir, 'LiaisonHydraulique'), elec = gaine(LIAISON.rElec, 7, noir, 'LiaisonElectrique');
  const C = LIAISON.cloison, B = LIAISON.boitier;
  const plaque = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.2, 0.2), new THREE.MeshStandardMaterial({ color: 0xa3231c, roughness: 0.6 })); plaque.position.set(C[0] + 0.006, C[1], C[2]);
  const raccords = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.024, 0.024, 0.09, 12).rotateZ(Math.PI / 2), gris, 4), m4 = new THREE.Matrix4();
  [[0.045, 0.045], [0.045, -0.045], [-0.045, 0.045], [-0.045, -0.045]].forEach(([y, z], i) => raccords.setMatrixAt(i, m4.makeTranslation(C[0] - 0.045, C[1] + y, C[2] + z)));
  // boîtier de raccordement : 13 1/2 x 10 x 8 11/16 po (page 46)
  const boite = new THREE.Mesh(new THREE.BoxGeometry(0.221, 0.254, 0.343), gris); boite.position.set(B[0], B[1], B[2]);
  const fixes = [plaque, raccords, boite]; for (const o of fixes) { o.castShadow = o.receiveShadow = true; o.raycast = () => {}; }
  scene.add(flex, elec, ...fixes);
  let cle = '', P = null;
  return { flex, elec, fixes, get points() { return P; },
    suivre(M) {
      const k = [M.x, M.z, M.ry].map(a => a.toFixed(4)).join(); if (k === cle) return; cle = k;
      P = traceLiaison(M); flex.tracer(P); elec.tracer(traceElec(M, P));
    },
    /** Une tige couchée au sol de a à b (demi-diamètre R) toucherait-elle les flexibles ? */
    coupe(M, a, b, R) {
      this.suivre(M); const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz, d = R + LIAISON.r + 0.02;
      return P.some(p => { if (p.y > 0.2) return false; const k = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / l2)); return Math.hypot(p.x - a.x - dx * k, p.z - a.z - dz * k) < d; });
    },
    sousChenille(M, C) {
      this.suivre(M); const c = Math.cos(M.ry), s = Math.sin(M.ry), r = LIAISON.r;
      return P.some(p => { if (p.y > 0.2) return false; const a = p.x - M.x, b = p.z - M.z; return Math.abs(a * c - b * s) < C.x + r && Math.abs(Math.abs(a * s + b * c) - C.z) < C.demi + r; });
    } };
}

/** Câble de la console : de sa prise, il descend au sol, longe le porteur et remonte à la prise du porteur. */
function cableConsole(cons) {
  const C = CUBEX.console, a = new THREE.Vector3().fromArray(C.prise).add(cons.position), b = new THREE.Vector3().fromArray(C.porteur);
  const pts = [a, new THREE.Vector3(a.x + 0.02, 0.12, a.z + 0.06), new THREE.Vector3(a.x + 0.1, 0.012, a.z + 0.2),
    new THREE.Vector3((a.x + b.x) / 2 + 0.1, 0.012, -3.86), new THREE.Vector3(b.x - 0.08, 0.02, -3.8),
    new THREE.Vector3(b.x - 0.02, 0.5, -3.78), new THREE.Vector3(b.x, b.y - 0.12, -3.74), b];
  const m = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false, 'centripetal'), 60, 0.008, 6, false),
    new THREE.MeshStandardMaterial({ color: 0x111214, roughness: 0.7 }));
  m.castShadow = true; m.receiveShadow = true; m.name = 'CableConsole';
  cons.parent.add(m);
}

export function construireForeuse(scene, solMat) {
  const F = FOREUSE, L = ROD_DIM.L, C = F.chassis, K = CUBEX;
  const groupe = new THREE.Group(); groupe.name = 'Foreuse'; scene.add(groupe);
  const mt = new THREE.Group(); mt.name = 'Mat'; mt.position.copy(F_O); mt.rotation.x = -(90 - F.angle) * D2R; groupe.add(mt);
  const ombre = o => { o.traverse(c => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; } }); return o; };
  const tete = new THREE.Group(); tete.name = 'TeteRotation'; tete.position.set(0, F.sParc, 0); mt.add(tete);
  const broche = new THREE.Group(); broche.name = 'Broche'; tete.add(broche);
  const tables = [new THREE.Group(), new THREE.Group()];   // moitiés G (côté RodBot) et D, sur leurs charnières
  tables.forEach((g, i) => { g.name = i ? 'Table_D' : 'Table_G'; mt.add(g); });
  let ouvert = 0;   // ouverture des tables, 0 à 1

  // --- trou : collet et déblais de forage ITH (petit gravier, un peu de boue) ---
  const deblais = new THREE.Mesh(tasDeblais(), solMat ? matiereDeblais() : new THREE.MeshStandardMaterial({ color: 0x55524d, roughness: 1 }));
  deblais.name = 'Deblais'; deblais.position.set(F.x, 0, F.z); deblais.receiveShadow = true; groupe.add(deblais);
  const grains = grainsDeblais(); grains.position.copy(deblais.position); groupe.add(grains);
  const collet = new THREE.Mesh(new THREE.CircleGeometry(0.16, 28), new THREE.MeshBasicMaterial({ color: 0x050505 }));
  collet.rotation.x = -Math.PI / 2; collet.scale.y = 1.25; collet.position.set(F.x, 0.093, F.z); groupe.add(collet);

  // --- boyaux de la tête de rotation (modèle pieces-3d « tête → platine ») : du dessus du moteur de rotation, ils
  // montent le long du mât puis redescendent à la platine du mât ; ils suivent le chariot et pendent sous leur poids.
  const BOY = { r: 0.011, long: 2.1, tete: [[0.226, 0.2125], [0.226, 0.1875], [0.226, 0.1375], [0.226, 0.1125]],
    platine: [[0.61, 1.59], [0.57, 1.59], [0.61, 1.63], [0.57, 1.63]], zPlatine: 0.192, hTete: 0.86 };
  const matBoy = new THREE.MeshStandardMaterial({ color: 0x0d0e10, roughness: 0.62, metalness: 0 });
  const boyaux = BOY.tete.map(() => { const b = new THREE.Mesh(new THREE.BufferGeometry(), matBoy); b.castShadow = true; mt.add(b); return b; });
  const BAS = new THREE.Vector3(0, -Math.cos((90 - F.angle) * D2R), -Math.sin((90 - F.angle) * D2R));   // gravité dans le repère du mât
  const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3(), p3 = new THREE.Vector3();
  let boyauxA = null;
  function majBoyaux() {
    const cle = tete.position.x.toFixed(3) + tete.position.y.toFixed(3) + tete.position.z.toFixed(3);
    if (cle === boyauxA) return;
    boyauxA = cle;
    boyaux.forEach((b, i) => {
      p0.set(tete.position.x + BOY.tete[i][0], tete.position.y + BOY.hTete, tete.position.z + BOY.tete[i][1]);
      p3.set(BOY.platine[i][0], BOY.platine[i][1], BOY.zPlatine);
      const dist = p0.distanceTo(p3), mou = Math.max(0.05, BOY.long - dist);   // longueur en trop : la boucle pend
      p1.copy(p0).add(new THREE.Vector3(0, 0.25 + mou * 0.25, 0.04 * i)).addScaledVector(BAS, mou * 0.35);
      p2.copy(p3).add(new THREE.Vector3(0, 0, 0.22 + mou * 0.12)).addScaledVector(BAS, mou * 0.45);
      b.geometry.dispose();
      b.geometry = new THREE.TubeGeometry(new THREE.CubicBezierCurve3(p0, p1, p2, p3), 24, BOY.r, 6, false);
    });
  }
  majBoyaux();

  // --- train de tiges : la tige du haut, tenue par les tables, a son bout femelle juste au-dessus d'elles ---
  const amorce = buildRodAlone(); mt.add(amorce); amorce.position.set(0, F.sHaut - L / 2, 0); amorce.rotation.set(0, 0, Math.PI / 2); ombre(amorce);

  // projecteur de travail sous le bord avant du toit de la Cubex, vers le pied du mât
  const proj = new THREE.SpotLight(0xfff3df, 22, 9, 0.7, 0.6, 1.4); proj.position.set(C.x0 + 0.5, 1.95, (C.z0 + C.z1) / 2 + 0.3);
  proj.target.position.set(F.x, 0.9, F.z - 0.5); groupe.add(proj, proj.target);

  const y1 = Math.max(...K.mat.map(b => b.y1));
  groupe.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(mt.matrixWorld).invert();
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _e = new THREE.Vector3();
  const PIN = ROD_DIM.pin;        // longueur du bout mâle fileté
  const PRISE = 0.06;             // longueur de broche qui entre dans le bout femelle
  // sens de la tête dans les états où elle attend que le RodBot sorte de son chemin : 1 elle monte, -1 elle descend
  const SENS_TETE = { accoste: -1, serrage: -1, forage: -1, devisse: 1, r_visse: -1, r_tire: 1, r_casse: 1, r_monte: 1 };
  return {
    // train : objets du train de tiges, du bas (amorce) vers le haut ; fiches : la tige (du RodBot) de chaque objet, sauf l'amorce
    groupe, mat: mt, tete, broche, tables, amorce, train: [amorce], fiches: new Map(), tige: null, livrees: 0,
    etat: 'attente', sTete: F.sParc, tAxe: 0, t: 0, reste: 0, s0: 0, ref: new THREE.Vector3(),
    temps: 0, tImmobile: 0, tAide: -99, aide: null,
    // travail de la foreuse (manuel 1 : forage et remontée). 'forage' : la tête prend les tiges présentées.
    // 'remontee' : la tête remonte le train de tiges, une tige à la fois, et la présente au RodBot.
    mode: 'forage',
    // rendue : la tige que la tête vient de donner au grappin. Trou vide, la foreuse revient au forage : elle ne reprend pas
    // cette tige tant que le RodBot ne l'a pas sortie du mât.
    rendue: null,
    origine: F_O, u: F_U, n: F_N,
    // centre visé pour une tige présentée : son bout mâle 6 cm au-dessus du train de tiges
    cible: F_O.clone().addScaledVector(F_U, F.sHaut + F.sJeu + L / 2),
    /** Écart d'une tige (centre c, axe ax vers son bout femelle, repère du monde) à l'axe du train de tiges.
     *  lat : écart du centre ; latHaut : écart du bout du haut, celui que la broche prend ; sens : 1 si le bout femelle est en haut. */
    ecart(c, ax) {
      const d = _a.copy(c).sub(F_O), s = d.dot(F_U), lat = d.addScaledVector(F_U, -s).length();
      const cos = ax.dot(F_U), sens = cos >= 0 ? 1 : -1, angle = Math.acos(Math.min(1, Math.abs(cos))) / D2R;
      const h = _a.copy(c).addScaledVector(ax, sens * L / 2).sub(F_O), latHaut = h.addScaledVector(F_U, -h.dot(F_U)).length();
      const bas = s - L / 2 - F.sHaut, haut = F.sParc - 0.02 - (s + L / 2);
      return { s, lat, latHaut, angle, bas, haut, sens, ok: sens > 0 && latHaut <= F.tolLat && angle <= F.tolAngle && bas >= 0.015 && haut >= 0 };
    },
    /** Pourquoi la tête ne prend pas une tige présentée avec l'écart e : { k, v } pour le message, ou null si elle est bien placée. */
    raison(e) {
      return e.sens < 0 ? { k: 'a_envers' }
        : e.angle > F.tolAngle ? { k: 'a_angle', v: Math.ceil(e.angle) }
        : e.latHaut > F.tolLat ? { k: 'a_lat', v: Math.ceil(e.latHaut * 100) }
        : e.bas < 0.015 ? { k: 'a_bas', v: Math.max(1, Math.round((F.sJeu - e.bas) * 100)) }
        : e.haut < 0 ? { k: 'a_haut', v: Math.max(1, Math.round((0.03 - e.haut) * 100)) } : null;
    },
    /** Écart de la tige que le RodBot tient, ou null. */
    ecartTenue(rb) { const t = rb.tigeTenue; return t ? this.ecart(rb.centreTige(t.obj, _b), rb.axeTige(t.obj, _c)) : null; },
    /** Distance d'un point à l'axe du train de tiges. */
    distAxe(p) { const d = _a.copy(p).sub(F_O); return d.addScaledVector(F_U, -d.dot(F_U)).length(); },
    /** Le point p (monde), de rayon r, touche-t-il la foreuse ? quoi : 'mat', 'pince', 'griffe' ou 'tige' (tige tenue par le RodBot :
     *  sphères le long de la tige, la dernière s'arrête au bout plat). */
    touche(p, r, quoi) {
      for (const b of K.porteur) if (p.x > b.x0 - r && p.x < b.x1 + r && p.z > C.z0 - r && p.z < b.z1 + r && p.y < b.y1 + r) return true;   // porteur
      const l = _a.copy(p).applyMatrix4(inv);
      if (l.y < -0.3 || l.y > y1 + 0.3 + r) return false;
      const dans = (b, y0, y1) => l.x > b.x0 - r && l.x < b.x1 + r && l.y > y0 - r && l.y < y1 + r && Math.abs(l.z) < b.z + r;
      // poutre du mât, glissières, vérin d'avance, pied
      for (const b of K.mat) if (dans(b, b.y0, b.y1)) return true;
      // tête de rotation et chariot ; le bout de la tige présentée va sous la tête, et le saver sub y entre
      if (dans(K.tete, this.sTete + K.tete.y0 + (quoi === 'tige' ? 0.14 : 0), this.sTete + K.tete.y1)) return true;
      if (dans(K.chariot, this.sTete + K.chariot.y0, this.sTete + K.chariot.y1)) return true;
      // tables fermées (ouvertes, elles s'écartent du train de tiges)
      if (ouvert < 0.05 && dans(K.tables, K.tables.y0, K.tables.y1)) return true;
      // train de tiges qui dépasse de la table (la tige que la tête tient est un obstacle du RodBot, comme les tiges du bac)
      if (l.y < F.sHaut + r && Math.hypot(l.x, l.z) < ROD_DIM.R + (quoi === 'tige' ? 0.6 * r : r)) return true;
      return false;
    },
    allerTete(s, dt, v = 0.55) {
      const d = s - this.sTete, pas = v * dt;
      if (Math.abs(d) <= pas) { this.sTete = s; tete.position.y = s; return true; }
      this.sTete += Math.sign(d) * pas; tete.position.y = this.sTete; return false;
    },
    /** Le chariot de la tête a un peu de jeu : la broche suit le bout de la tige (x, z dans le repère du mât). */
    deporter(x, z, k) { tete.position.x += (x - tete.position.x) * k; tete.position.z += (z - tete.position.z) * k; },
    /** Le RodBot relâche la tige t. Rend 'foreuse' (livraison : la tête la tient, la pince peut s'ouvrir),
     *  'tete' (remontée : la broche est encore vissée dans la tige, la tête la garde) ou false. */
    recevoir(t) {
      if (this.etat === 'tient') { mt.attach(t.obj); t.etat = 'foreuse'; this.tige = t; this.etat = 'degage'; this.t = 0; return 'foreuse'; }
      if ((this.etat === 'r_tenue' || this.etat === 'r_lache') && t === this.tige) { this.reprendre(t); return 'tete'; }
      return false;
    },
    /** Remontée : la tête garde la tige que le grappin n'a pas emportée ; elle la remet dans l'axe et la présente de nouveau. */
    reprendre(t) { mt.attach(t.obj); t.etat = 'foreuse'; t.offerte = true; this.etat = 'r_offre'; this.t = 0; },
    /** Remontée : la tête a lâché la tige (ou le grappin l'a arrachée). Le RodBot la tient seul ; elle se cale dans les mâchoires. */
    lacher(rb) {
      const tg = this.tige; tg.offerte = false; this.tige = null; this.rendue = this.mode === 'remontee' ? tg : null; this.etat = 'r_attend'; this.t = 0; this.tImmobile = 0;
      if (rb.tigeTenue === tg) rb.caler(tg, rb.tenuePar === 'pince');
    },
    /** Choisit le travail de la foreuse. La remontée commence quand la tête a fini son travail en cours ;
     *  si le forage reprend pendant qu'elle présente une tige, elle la revisse sur le train de tiges. */
    remonter(oui) { this.mode = oui ? 'remontee' : 'forage'; if (!oui) this.rendue = null; },
    /** La tête est-elle garée en haut du mât, hors du chemin d'une tige présentée ? (elle y remonte environ 3 s après le forage) */
    get teteEnHaut() { return this.sTete > F.sParc - 1e-3; },
    /** Nombre de tiges du bac dans le trou (l'amorce n'en est pas une). */
    tigesTrou() { return this.train.length - 1; },
    /** Tige déjà forée au départ : elle est en haut du train de tiges, les autres descendent d'une longueur. */
    enfoncer(t) {
      for (const o of this.train) o.position.y -= L - PIN;
      mt.attach(t.obj); t.obj.position.set(0, F.sHaut - L / 2, 0); t.obj.rotation.set(0, 0, Math.PI / 2); ombre(t.obj);
      t.etat = 'trou'; t.cas = -1; this.train.push(t.obj); this.fiches.set(t.obj, t);
    },
    /** Le RodBot (mât, pince, tige tenue) est-il hors du couloir de la tête, de la tige du haut du train jusqu'au haut du mât ?
     *  Même boîte que la tête dans touche(), avec 4 cm d'air. Le grappin peut attendre au point ATTENTE.
     *  sens : 1, seulement ce qui est au-dessus de la tête (elle monte) ; -1, seulement ce qui est dessous (elle descend). */
    voieLibre(rb, sens = 0) {
      const milieu = this.sTete + (K.tete.y0 + K.tete.y1) / 2;
      for (const { p, r } of rb.pointsControle()) {
        const l = _a.copy(p).applyMatrix4(inv), m = r + 0.04;
        if ((l.y - milieu) * sens < 0) continue;
        if (l.x > K.tete.x0 - m && l.x < K.chariot.x1 + m && Math.abs(l.z) < K.chariot.z + m && l.y > F.sHaut - PRISE - m && l.y < F.sParc + K.chariot.y1 + m) return false;
      }
      return true;
    },
    /** Charge le modèle de la Cubex (base : dossier des fichiers lourds). inscrire(mesh) : le niveau de qualité règle ses ombres
     *  et ses pièces minuscules (allege.js). Rend une promesse. */
    charger(loader, base, inscrire) {
      return new Promise((ok, ko) => loader.load(base + K.url, gltf => {
        const n = nom => gltf.scene.getObjectByName(nom);
        // pièces mobiles : leurs propres matériaux (motif attaché à la pièce) ; le reste, le motif de la galerie
        const mobiles = new Map();
        for (const nom of ['TeteRotation', 'Broche', 'Table_G', 'Table_D']) n(nom)?.traverse(o => {
          if (!o.isMesh) return;
          if (!mobiles.has(o.material)) { const c = o.material.clone(); delete c.userData.sale; salir(c, true); mobiles.set(o.material, c); }
          o.material = mobiles.get(o.material);
        });
        gltf.scene.traverse(o => { if (o.isMesh) salir(o.material); });   // seulement les pièces de la Cubex (pas les tiges du RodBot)
        const verser = (src, dest) => { if (!src) throw new Error('Cubex : ' + dest.name + ' absent'); for (const c of [...src.children]) dest.add(c); };
        verser(n('Cubex'), groupe); verser(n('TeteRotation'), tete); verser(n('Broche'), broche);
        const cons = new THREE.Group(); cons.name = 'Console'; cons.position.fromArray(K.console.pos); groupe.add(cons);
        verser(n('Console'), cons);
        cableConsole(cons);
        verser(n('Table_G'), tables[0]); verser(n('Table_D'), tables[1]);
        tables.forEach((g, i) => g.position.fromArray(K.charnieres[i]));
        groupe.updateMatrixWorld(true);
        poserAuSol(tables[1]); poserAuSol(groupe, PIED);
        for (const g of [groupe]) g.traverse(o => {
          if (!o.isMesh || o === deblais || o === grains || o === collet) return;
          o.castShadow = true; o.receiveShadow = true;
          const f = o.userData.fusion;
          if (f && inscrire) inscrire(o, f);
        });
        groupe.updateMatrixWorld(true);
        ok(this);
      }, undefined, ko));
    },
    /** Tables : ouvertes pendant que le train de tiges descend ou remonte, fermées sur la tige du haut le reste du temps. */
    majTables(dt) {
      const but = this.etat === 'forage' || this.etat === 'r_tire' ? 1 : 0;
      if (ouvert === but) return;
      ouvert = but > ouvert ? Math.min(1, ouvert + dt / 1.2) : Math.max(0, ouvert - dt / 1.2);
      tables[0].rotation.y = ouvert * K.ouverture; tables[1].rotation.y = -ouvert * K.ouverture;
    },
    get tablesOuvertes() { return ouvert; },
    /** Un pas de la foreuse. actif = faux : arrêt d'urgence, la foreuse est arrêtée aussi. Retourne un événement ou null :
     *  'approche', 'prise', 'perdue', 'arrachee', 'descente', 'trou', 'aide' (this.aide = { k, v }). */
    maj(dt, rb, actif) {
      if (!actif) return null;
      this.temps += dt;
      this.majTables(dt); majBoyaux();
      let ev = null;
      const t = rb.tigeTenue, e = t ? this.ecartTenue(rb) : null;
      // le mât, le grappin ou sa tige est dans le chemin de la tête : elle s'arrête et attend, on dit quoi faire (toutes les 6 s)
      const gene = () => {
        if (rb.enMouvement) { this.tImmobile = 0; return null; }
        this.tImmobile += dt;
        if (this.tImmobile <= 1.5 || this.temps - this.tAide <= 6) return null;
        this.tAide = this.temps; this.aide = { k: 'a_tete_voie' }; return 'aide';
      };
      if (SENS_TETE[this.etat] && !this.voieLibre(rb, SENS_TETE[this.etat])) return gene();
      switch (this.etat) {
        case 'attente': {
          const monte = this.teteEnHaut || this.voieLibre(rb, 1);
          if (monte) this.allerTete(F.sParc, dt, 0.8);
          this.deporter(0, 0, Math.min(1, dt * 4));
          // remontée : la tête va chercher la tige du haut du train. Trou vide : elle prend la tige présentée, comme au forage.
          if (this.mode === 'remontee' && this.train.length > 1) { this.etat = 'r_attend'; this.t = 0; this.tImmobile = 0; this.tAxe = 0; break; }
          if (this.rendue) {
            if (t === this.rendue && !this.voieLibre(rb)) { this.tAxe = 0; this.tImmobile = 0; break; }
            this.rendue = null;
          }
          if (!monte) { this.tAxe = 0; ev = gene(); break; }   // tige laissée au-dessus de la tête : elle ne remonte pas à travers
          const pret = e && e.ok && rb.tenuePar === 'pince' && !rb.enMouvement;
          if (pret) { this.tAxe += dt; if (this.tAxe > 0.8) { this.etat = 'approche'; ev = 'approche'; } } else this.tAxe = 0;
          // aide : la tige est près du mât, immobile, mais la tête ne vient pas. On dit pourquoi, au plus toutes les 6 s.
          if (!pret && e && e.lat < 0.7 && e.s > 0.5 && e.s < 3.6 && !rb.enMouvement) {
            this.tImmobile += dt;
            if (this.tImmobile > 1.5 && this.temps - this.tAide > 6) {
              this.tAide = this.temps;
              // une tige mal placée d'abord : fermer le grappin ne sert à rien tant qu'elle n'est pas dans l'axe
              this.aide = this.raison(e) || { k: 'a_machoires' };
              ev = 'aide';
            }
          } else this.tImmobile = 0;
          break;
        }
        case 'approche': {
          if (!e || !e.ok || rb.tenuePar !== 'pince') { this.etat = 'attente'; this.tAxe = 0; ev = 'perdue'; break; }
          // la broche vient au-dessus du bout femelle de la tige
          const haut = mt.worldToLocal(_e.copy(rb.centreTige(t.obj, _b)).addScaledVector(rb.axeTige(t.obj, _c), L / 2));
          this.deporter(haut.x, haut.z, Math.min(1, dt * 3));
          if (this.allerTete(haut.y, dt)) { this.etat = 'vissage'; this.t = 0; this.s0 = this.sTete; this.ref.copy(rb.centreTige(t.obj, _b)); }
          break;
        }
        case 'vissage': case 'tient': {
          // la broche est dans la tige : la tige ne doit plus bouger
          if (!t) { this.etat = 'attente'; this.tAxe = 0; ev = 'perdue'; break; }
          if (rb.centreTige(t.obj, _b).distanceTo(this.ref) > 0.015) { this.etat = 'attente'; this.tAxe = 0; ev = 'arrachee'; break; }
          if (this.etat === 'vissage') {
            broche.rotateOnAxis(VY, 5 * dt); this.t += dt;
            this.sTete = this.s0 - PRISE * Math.min(1, this.t / 1.2); tete.position.y = this.sTete;
            if (this.t >= 1.2) { this.etat = 'tient'; ev = 'prise'; this.tImmobile = 0; }
          } else if (rb.mach > 0.9 && rb.tenuePar === 'aimant') {
            // la tête tient la tige, les mâchoires sont ouvertes, mais l'aimant la retient encore : on le dit
            this.tImmobile += dt;
            if (this.tImmobile > 1.5 && this.temps - this.tAide > 6) { this.tAide = this.temps; this.aide = { k: 'a_aimant' }; ev = 'aide'; }
          }
          break;
        }
        case 'degage': {
          // la tête tient la tige ; elle attend que la pince s'écarte du mât, hors de son chemin
          if (this.distAxe(rb.pointSerrage(_b)) > 0.45 && this.voieLibre(rb)) { this.t += dt; if (this.t > 0.6) { this.etat = 'accoste'; ev = 'descente'; } } else this.t = 0;
          break;
        }
        case 'accoste': {
          // la tige se centre sur l'axe, puis descend jusqu'au train de tiges
          const o = this.tige.obj, k = Math.min(1, dt * 6), cible = F.sHaut + L / 2;
          o.position.x += (0 - o.position.x) * k; o.position.z += (0 - o.position.z) * k; this.deporter(0, 0, k);
          const axe = _a.set(1, 0, 0).applyQuaternion(o.quaternion);
          o.quaternion.premultiply(_q.setFromUnitVectors(axe, _c.copy(axe).lerp(VY, k).normalize()));
          o.position.y = Math.max(cible, o.position.y - 0.3 * dt);
          this.sTete = o.position.y + L / 2 - PRISE; tete.position.y = this.sTete;
          if (o.position.y <= cible + 1e-6 && Math.hypot(o.position.x, o.position.z) < 0.002 && axe.y > 0.99999) {
            o.position.x = 0; o.position.z = 0; tete.position.x = 0; tete.position.z = 0; this.etat = 'serrage'; this.t = 0;
          }
          break;
        }
        case 'serrage': {
          // le bout mâle se visse dans le train de tiges, que la table retient : la tige tourne et descend de la longueur du filet
          const o = this.tige.obj; this.t += dt;
          broche.rotateOnAxis(VY, 5 * dt); o.rotateOnAxis(VX, 5 * dt);
          o.position.y = F.sHaut + L / 2 - PIN * Math.min(1, this.t / 1.4);
          this.sTete = o.position.y + L / 2 - PRISE; tete.position.y = this.sTete;
          if (this.t >= 1.4) { this.etat = 'forage'; this.reste = L - PIN; }
          break;
        }
        case 'forage': {
          if (ouvert < 1) break;   // les tables s'ouvrent d'abord
          const ds = Math.min(this.reste, 0.24 * dt); this.reste -= ds;
          for (const o of this.train) { o.position.y -= ds; o.rotateOnAxis(VX, 4 * dt); }
          this.tige.obj.position.y -= ds; this.tige.obj.rotateOnAxis(VX, 4 * dt);
          this.sTete -= ds; tete.position.y = this.sTete; broche.rotateOnAxis(VY, 4 * dt);
          if (this.reste <= 1e-6) {
            this.tige.etat = 'trou'; this.train.push(this.tige.obj); this.fiches.set(this.tige.obj, this.tige);
            this.tige = null; this.livrees++; this.etat = 'devisse'; this.t = 0; ev = 'trou';
          }
          break;
        }
        case 'devisse': {
          // les tables se referment sur la tige du haut et retiennent le train de tiges : la broche se dévisse et remonte
          if (ouvert > 0) break;
          broche.rotateOnAxis(VY, -5 * dt); this.t += dt;
          this.sTete += PRISE * dt; tete.position.y = this.sTete;
          if (this.t >= 1.0) { this.etat = 'attente'; this.tAxe = 0; }
          break;
        }
        // ---------- remontée : une tige à la fois, du trou vers le grappin du RodBot ----------
        case 'r_attend': {
          // la tête monte en haut du mât, puis attend que le grappin et sa tige soient hors de son chemin
          const enHaut = (this.teteEnHaut || this.voieLibre(rb, 1)) && this.allerTete(F.sParc, dt, 0.8); this.deporter(0, 0, Math.min(1, dt * 4));
          if (this.mode !== 'remontee' || this.train.length < 2) {
            // plus de tige dans le trou : la remontée est finie, la foreuse revient au forage
            if (this.mode === 'remontee') { this.mode = 'forage'; ev = 'remontee_fin'; }
            this.etat = 'attente'; this.tAxe = 0; break;
          }
          const libre = this.voieLibre(rb);
          if (enHaut && libre) { this.t += dt; this.tImmobile = 0; if (this.t > 0.6) { this.etat = 'r_descend'; this.t = 0; } break; }
          this.t = 0;
          // le grappin reste immobile dans le mât : on dit pourquoi la tête ne descend pas, au plus toutes les 6 s
          // (pas pendant que l'opérateur l'en sort)
          if (!libre && !rb.enMouvement) {
            this.tImmobile += dt;
            if (this.tImmobile > 3 && this.temps - this.tAide > 6) { this.tAide = this.temps; this.aide = { k: 'a_r_place' }; ev = 'aide'; }
          } else this.tImmobile = 0;
          break;
        }
        case 'r_descend': {
          if (this.mode !== 'remontee') { this.etat = 'attente'; this.tAxe = 0; break; }
          // le grappin revient dans le mât : la tête remonte et attend qu'il en sorte
          if (!this.voieLibre(rb)) { this.etat = 'r_attend'; this.t = 0; break; }
          this.deporter(0, 0, Math.min(1, dt * 4));
          if (this.allerTete(F.sHaut, dt)) {
            const tg = this.fiches.get(this.train[this.train.length - 1]);
            if (!tg) { this.etat = 'attente'; this.tAxe = 0; break; }
            this.tige = tg; tg.etat = 'foreuse'; this.etat = 'r_visse'; this.t = 0; this.s0 = this.sTete;
          }
          break;
        }
        case 'r_visse': {
          // la broche se visse dans le bout femelle de la tige du haut
          broche.rotateOnAxis(VY, 5 * dt); this.t += dt;
          this.sTete = this.s0 - PRISE * Math.min(1, this.t / 1.2); tete.position.y = this.sTete;
          if (this.t >= 1.2) { this.etat = 'r_tire'; this.reste = L - PIN; }
          break;
        }
        case 'r_tire': {
          if (ouvert < 1) break;   // les tables s'ouvrent d'abord
          // la tête remonte tout le train de tiges d'une longueur, en tournant lentement
          const ds = Math.min(this.reste, 0.3 * dt); this.reste -= ds;
          for (const o of this.train) { o.position.y += ds; o.rotateOnAxis(VX, 2 * dt); }
          this.sTete += ds; tete.position.y = this.sTete; broche.rotateOnAxis(VY, 2 * dt);
          if (this.reste <= 1e-6) { this.etat = 'r_casse'; this.t = 0; this.s0 = this.tige.obj.position.y; }
          break;
        }
        case 'r_casse': {
          // les tables se referment sur la tige suivante : la broche tourne à l'envers, le joint casse et la tige du haut se dévisse
          if (ouvert > 0) break;
          const o = this.tige.obj; this.t += dt;
          broche.rotateOnAxis(VY, -5 * dt); o.rotateOnAxis(VX, -5 * dt);
          o.position.y = this.s0 + PIN * Math.min(1, this.t / 1.4);
          this.sTete = o.position.y + L / 2 - PRISE; tete.position.y = this.sTete;
          if (this.t >= 1.4) { this.train.pop(); this.fiches.delete(o); this.etat = 'r_monte'; }
          break;
        }
        case 'r_monte': {
          // la tête lève la tige libre jusqu'à la place où le RodBot présente une tige à livrer
          const o = this.tige.obj, haut = F.sHaut + F.sJeu + L / 2;
          o.position.y = Math.min(haut, o.position.y + 0.25 * dt);
          this.sTete = o.position.y + L / 2 - PRISE; tete.position.y = this.sTete;
          if (o.position.y >= haut - 1e-6) { this.tige.offerte = true; this.etat = 'r_offre'; this.t = 0; ev = 'offerte'; }
          break;
        }
        case 'r_offre': {
          // la tête présente la tige et attend que le grappin la prenne
          const tg = this.tige, o = tg.obj;
          if (rb.tigeTenue === tg) { this.etat = 'r_tenue'; this.t = 0; this.tImmobile = 0; this.ref.copy(rb.centreTige(o, _b)); break; }
          // le forage reprend : la tête redescend la tige et la revisse sur le train de tiges
          if (this.mode !== 'remontee') { tg.offerte = false; this.etat = 'accoste'; break; }
          // tige rendue par le grappin : elle revient dans l'axe, à sa place
          const k = Math.min(1, dt * 6), haut = F.sHaut + F.sJeu + L / 2;
          o.position.x += (0 - o.position.x) * k; o.position.z += (0 - o.position.z) * k; this.deporter(0, 0, k);
          const axe = _a.set(1, 0, 0).applyQuaternion(o.quaternion);
          o.quaternion.premultiply(_q.setFromUnitVectors(axe, _c.copy(axe).lerp(VY, k).normalize()));
          o.position.y += (haut - o.position.y) * k;
          this.sTete = o.position.y + L / 2 - PRISE; tete.position.y = this.sTete;
          break;
        }
        case 'r_tenue': case 'r_lache': {
          // le grappin tient la tige que la tête tient encore : elle ne doit pas bouger
          const tg = this.tige;
          if (rb.tigeTenue !== tg) { this.reprendre(tg); break; }
          if (rb.centreTige(tg.obj, _b).distanceTo(this.ref) > 0.015) { this.lacher(rb); ev = 'arrachee'; break; }
          if (this.etat === 'r_tenue') {
            // la tête lâche la tige quand les mâchoires la serrent et que le mât ne bouge plus
            const serree = rb.tenuePar === 'pince';
            if (serree && !rb.enMouvement) { this.t += dt; if (this.t > 0.5) { this.etat = 'r_lache'; this.t = 0; } } else this.t = 0;
            if (!serree) {
              this.tImmobile += dt;
              if (this.tImmobile > 1.5 && this.temps - this.tAide > 6) { this.tAide = this.temps; this.aide = { k: 'a_r_machoires' }; ev = 'aide'; }
            }
          } else {
            // la broche se dévisse de la tige et remonte
            broche.rotateOnAxis(VY, -5 * dt); this.t += dt; this.sTete += PRISE * dt; tete.position.y = this.sTete;
            if (this.t >= 1.0) { this.lacher(rb); ev = 'liberee'; }
          }
          break;
        }
      }
      return ev;
    },
  };
}
