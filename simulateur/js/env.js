// Galerie souterraine, foreuse (le RodBot livre les tiges dans son mât) et éclairage.
import * as THREE from 'three';
import { G, m, grp, mat, rubberTrack } from '../../3d/eclate/kit.js';
import { buildRodAlone, ROD_DIM } from '../../3d/eclate/asm/accessories.js';

// Chantier de forage : assez large pour le RodBot et la foreuse côte à côte, et pour le poste de l'opérateur.
export const GALERIE = { x0: -9, x1: 9, z0: -4.8, z1: 4.3, h: 4.3 };
// Services au toit (manuel 11.6 : câbles, conduites d'eau et d'air, ventilation)
export const SERVICES = [
  { a: new THREE.Vector3(-9, 3.72, 3.1), b: new THREE.Vector3(9, 3.72, 3.1), r: 0.33 },     // ventilation
  { a: new THREE.Vector3(-9, 3.95, -1.6), b: new THREE.Vector3(9, 3.95, -1.6), r: 0.06 },   // air
  { a: new THREE.Vector3(-9, 3.95, -1.35), b: new THREE.Vector3(9, 3.95, -1.35), r: 0.035 }, // eau
];
/* Foreuse sur chenilles à côté du RodBot, mât incliné (manuel de l'opérateur p. 59, « vue latérale »).
 * Le plan du mât contient l'axe de pivotement du RodBot : flèche à 90°, la tige tenue dans le sens de la flèche
 * se présente parallèle au mât quand le poignet la relève. s = distance le long de l'axe du train de tiges, depuis le sol. */
export const FOREUSE = {
  x: -1.20, z: -1.95,     // collet du trou
  angle: 62,              // inclinaison du mât sur l'horizontale, il penche du côté opposé au RodBot
  sTable: 0.42,           // dessus de la table de retenue
  sHaut: 0.52,            // bout du train de tiges, dans la table
  sParc: 3.45,            // bout de la broche, tête de rotation en haut du mât
  tolLat: 0.04, tolAngle: 4, // tige acceptée si son bout du haut est à 4 cm de l'axe au plus, et à 4° du mât
  chassis: { x0: -0.8, x1: 3.05, z0: -4.3, z1: -2.5, h: 2.25 },
};
const D2R = Math.PI / 180;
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

  return { sol: msol, zoneJaune: zone, zonePoste: poste, princ, lampes };
}

/* ------------------------------------------------------------------ */
/* Foreuse                                                             */
/* ------------------------------------------------------------------ */
const VX = new THREE.Vector3(1, 0, 0), VY = new THREE.Vector3(0, 1, 0), VZ = new THREE.Vector3(0, 0, 1), _q = new THREE.Quaternion();
/* Foreuse générique sur chenilles, d'après la silhouette de la p. 59 du manuel : porteur, bras, mât incliné,
 * tête de rotation qui coulisse, table de retenue au pied. Repère du mât : Y le long du train de tiges (s),
 * Z vers le RodBot (face d'avance), X le long de la galerie. */
export function construireForeuse(scene) {
  const F = FOREUSE, L = ROD_DIM.L, C = F.chassis;
  const groupe = new THREE.Group(); groupe.name = 'Foreuse'; scene.add(groupe);
  const mt = new THREE.Group(); mt.name = 'Mat'; mt.position.copy(F_O); mt.rotation.x = -(90 - F.angle) * D2R; groupe.add(mt);
  const ombre = o => { o.traverse(c => { if (c.isMesh) { c.castShadow = true; c.receiveShadow = true; } }); return o; };

  // --- mât : poutre, glissières, vérin d'avance, pied ---
  const zb = -0.36, y0 = 0.34, y1 = 3.98, hb = y1 - y0, yc = (y0 + y1) / 2;
  const mast = grp([
    m(G.box(0.30, hb, 0.24, 0.012), 'grey', { p: [0, yc, zb] }),
    m(G.box(0.34, 0.10, 0.28, 0.01), 'grey', { p: [0, y1 + 0.03, zb] }),
    m(G.box(0.34, 0.12, 0.28, 0.01), 'grey', { p: [0, y0 + 0.02, zb] }),
    ...[-1, 1].map(sx => m(G.box(0.045, hb - 0.10, 0.03, 0.004), 'steel', { p: [sx * 0.125, yc, zb + 0.135] })),
    m(G.cyl(0.045, hb - 0.9, 24), 'black', { p: [0, yc + 0.2, zb - 0.165] }),                     // vérin d'avance
    m(G.cyl(0.026, 0.75, 20), 'chrome', { p: [0, y0 + 0.50, zb - 0.165] }),
    ...[0.9, 1.7, 2.5, 3.3].map(y => m(G.box(0.36, 0.05, 0.06, 0.006), 'black', { p: [0, y, zb - 0.14] })),
    m(G.cyl(0.05, 0.42, 20), 'steel', { p: [0, y0 - 0.18, zb] }),                                  // béquille du pied
  ]);
  mt.add(ombre(mast));
  const patin = m(G.box(0.36, 0.035, 0.30, 0.008), 'steel', { p: [F.x, 0.018, F.z + zb / Math.sin(F.angle * D2R) + 0.02] });
  groupe.add(ombre(patin));

  // --- table de retenue (centreur) : la tige en place dépasse de la table ---
  const table = grp([
    m(G.tube(0.21, 0.072, 0.07, 40), 'black', { p: [0, F.sTable - 0.035, 0] }),
    m(G.tube(0.105, 0.068, 0.05, 32), 'machined', { p: [0, F.sTable + 0.012, 0] }),
    m(G.box(0.30, 0.07, 0.20, 0.008), 'black', { p: [0, F.sTable - 0.035, -0.23] }),
    ...[-1, 1].map(sx => m(G.box(0.05, 0.05, 0.14, 0.006), 'yellow', { p: [sx * 0.15, F.sTable + 0.02, 0.02] })),
  ]);
  mt.add(ombre(table));

  // --- tête de rotation : chariot sur les glissières, réducteur, moteur, broche ---
  const tete = new THREE.Group(); tete.name = 'TeteRotation'; tete.position.set(0, F.sParc, 0); mt.add(tete);
  const broche = grp([
    m(G.cyl(0.048, 0.16, 24), 'machined', { p: [0, 0.08, 0] }),
    m(G.cyl(0.062, 0.035, 24), 'machined', { p: [0, 0.155, 0] }),
    m(G.box(0.02, 0.06, 0.106, 0.002), 'blackOxide', { p: [0, 0.10, 0] }),                         // méplats : la rotation se voit
  ]);
  tete.add(ombre(broche));
  tete.add(ombre(grp([
    m(G.box(0.36, 0.34, 0.30, 0.02), 'yellow', { p: [0, 0.345, -0.02] }),
    m(G.box(0.40, 0.44, 0.05, 0.008), 'black', { p: [0, 0.34, zb + 0.175] }),                      // chariot
    m(G.cyl(0.075, 0.24, 28), 'black', { p: [0, 0.635, 0.03] }),                                   // moteur hydraulique
    m(G.cyl(0.03, 0.10, 16), 'zincClear', { p: [0.10, 0.60, 0.03], r: [0, 0, 90] }),
    m(G.box(0.10, 0.06, 0.10, 0.006), 'zincClear', { p: [-0.13, 0.52, -0.02] }),
  ])));

  // --- porteur sur chenilles le long de la galerie, tourelle avant et bras qui porte le mât ---
  const zp = (C.z0 + C.z1) / 2, wp = C.z1 - C.z0, xp = (C.x0 + C.x1) / 2, lp = C.x1 - C.x0;
  const porteur = new THREE.Group(); porteur.name = 'Porteur'; groupe.add(porteur);
  const chen = rubberTrack({ length: lp - 0.25, height: 0.62, width: 0.36, thick: 0.04, pitch: 0.14, lug: 0.03 });
  for (const sz of [-1, 1]) porteur.add(m(chen, 'blackOxide', { p: [xp, 0.31, zp + sz * (wp / 2 - 0.19)] }));
  porteur.add(m(G.box(lp - 0.5, 0.34, wp - 0.80, 0.02), 'black', { p: [xp, 0.47, zp] }));
  porteur.add(m(G.box(lp - 0.2, 0.10, wp - 0.05, 0.02), 'yellow', { p: [xp, 0.70, zp] }));           // tablier
  porteur.add(m(G.box(1.55, 0.95, wp - 0.20, 0.05), 'yellow', { p: [C.x1 - 0.95, 1.225, zp] }));     // capot du groupe de puissance
  porteur.add(m(G.box(0.9, 0.04, wp - 0.5, 0.01), 'black', { p: [C.x1 - 0.95, 1.72, zp] }));
  porteur.add(m(G.box(0.75, 0.70, 0.62, 0.04), 'grey', { p: [C.x0 + 1.45, 1.10, zp - 0.42] }));      // réservoir hydraulique
  porteur.add(m(G.box(0.55, 0.50, 0.40, 0.03), 'black', { p: [C.x0 + 1.40, 1.00, zp + 0.52] }));     // pupitre
  porteur.add(m(G.box(0.50, 0.03, 0.34, 0.006), 'blackOxide', { p: [C.x0 + 1.40, 1.27, zp + 0.52], r: [0, 0, 18] }));
  const tour = new THREE.Vector3(C.x0 + 0.42, 1.55, zp);
  porteur.add(m(G.box(0.55, 1.45, 0.60, 0.03), 'yellow', { p: [tour.x, 1.42, tour.z] }));
  mt.updateMatrixWorld(true);
  const ancre = mt.localToWorld(new THREE.Vector3(0, 2.25, zb - 0.12));
  const bras = (a, b, w, mk) => {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), l = A.distanceTo(B);
    const g = grp([m(G.box(w, l, w, 0.012), mk, { p: [0, l / 2, 0] })]);
    g.position.copy(A); g.quaternion.setFromUnitVectors(VY, B.sub(A).normalize()); return g;
  };
  porteur.add(bras([tour.x - 0.05, 1.95, tour.z], [ancre.x + 0.02, ancre.y, ancre.z], 0.20, 'yellow'));
  porteur.add(bras([tour.x - 0.05, 1.05, tour.z + 0.1], [ancre.x + 0.02, ancre.y - 0.75, ancre.z + 0.42], 0.09, 'black'));
  porteur.add(bras([tour.x - 0.05, 1.05, tour.z + 0.1], [ancre.x + 0.02, ancre.y - 0.42, ancre.z + 0.235], 0.05, 'chrome'));
  ombre(porteur);
  // boyaux du porteur vers le haut du mât
  const boyau = (pts, r) => m(G.sweep(pts, r, { radial: 8 }), 'hose');
  const hautMat = mt.localToWorld(new THREE.Vector3(0, y1 - 0.05, zb - 0.16));
  groupe.add(boyau([[tour.x, 2.12, tour.z + 0.2], [tour.x - 0.2, 2.5, tour.z + 0.05], [hautMat.x + 0.1, hautMat.y - 0.6, hautMat.z - 0.05], [hautMat.x + 0.05, hautMat.y, hautMat.z]], 0.022));
  groupe.add(boyau([[tour.x, 2.12, tour.z + 0.1], [tour.x - 0.22, 2.42, tour.z - 0.05], [hautMat.x + 0.14, hautMat.y - 0.7, hautMat.z - 0.1], [hautMat.x + 0.1, hautMat.y, hautMat.z - 0.03]], 0.018));

  // --- trou : collet et déblais de forage (boue grise, roche concassée) ---
  const deblais = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.62, 0.11, 28, 1, true), new THREE.MeshStandardMaterial({ color: 0x77736d, roughness: 1 }));
  deblais.position.set(F.x, 0.055, F.z); deblais.scale.z = 1.25; deblais.receiveShadow = true; groupe.add(deblais);
  const collet = new THREE.Mesh(new THREE.CircleGeometry(0.16, 28), new THREE.MeshBasicMaterial({ color: 0x050505 }));
  collet.rotation.x = -Math.PI / 2; collet.scale.y = 1.25; collet.position.set(F.x, 0.108, F.z); groupe.add(collet);

  // --- train de tiges : la tige en place dépasse de la table (bout femelle en haut) ---
  const amorce = buildRodAlone(); mt.add(amorce); amorce.position.set(0, F.sHaut - L / 2, 0); amorce.rotation.set(0, 0, Math.PI / 2); ombre(amorce);

  // projecteur de travail de la foreuse, vers le pied du mât
  const proj = new THREE.SpotLight(0xfff3df, 55, 9, 0.75, 0.6, 1.4); proj.position.set(tour.x - 0.1, 2.35, tour.z + 0.32);
  proj.target.position.set(F.x, 1.2, F.z - 0.6); groupe.add(proj, proj.target);
  groupe.add(m(G.box(0.14, 0.10, 0.06, 0.01), 'ledWhite', { p: [tour.x - 0.1, 2.33, tour.z + 0.33] }));

  groupe.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(mt.matrixWorld).invert();
  const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _e = new THREE.Vector3();
  const PIN = ROD_DIM.pin;        // longueur du bout mâle fileté
  const PRISE = 0.06;             // longueur de broche qui entre dans le bout femelle
  return {
    // train : objets du train de tiges, du bas (amorce) vers le haut ; fiches : la tige (du RodBot) de chaque objet, sauf l'amorce
    groupe, mat: mt, tete, broche, amorce, train: [amorce], fiches: new Map(), tige: null, livrees: 0,
    etat: 'attente', sTete: F.sParc, tAxe: 0, t: 0, reste: 0, s0: 0, ref: new THREE.Vector3(),
    temps: 0, tImmobile: 0, tAide: -99, aide: null,
    // travail de la foreuse (manuel 1 : forage et remontée). 'forage' : la tête prend les tiges présentées.
    // 'remontee' : la tête remonte le train de tiges, une tige à la fois, et la présente au RodBot.
    mode: 'forage',
    origine: F_O, u: F_U, n: F_N,
    // centre visé pour une tige présentée : son bout mâle 10 cm au-dessus du train de tiges
    cible: F_O.clone().addScaledVector(F_U, F.sHaut + 0.10 + L / 2),
    /** Écart d'une tige (centre c, axe ax vers son bout femelle, repère du monde) à l'axe du train de tiges.
     *  lat : écart du centre ; latHaut : écart du bout du haut, celui que la broche prend ; sens : 1 si le bout femelle est en haut. */
    ecart(c, ax) {
      const d = _a.copy(c).sub(F_O), s = d.dot(F_U), lat = d.addScaledVector(F_U, -s).length();
      const cos = ax.dot(F_U), sens = cos >= 0 ? 1 : -1, angle = Math.acos(Math.min(1, Math.abs(cos))) / D2R;
      const h = _a.copy(c).addScaledVector(ax, sens * L / 2).sub(F_O), latHaut = h.addScaledVector(F_U, -h.dot(F_U)).length();
      const bas = s - L / 2 - F.sHaut, haut = F.sParc - 0.08 - (s + L / 2);
      return { s, lat, latHaut, angle, bas, haut, sens, ok: sens > 0 && latHaut <= F.tolLat && angle <= F.tolAngle && bas >= 0.015 && haut >= 0 };
    },
    /** Pourquoi la tête ne prend pas une tige présentée avec l'écart e : { k, v } pour le message, ou null si elle est bien placée. */
    raison(e) {
      return e.sens < 0 ? { k: 'a_envers' }
        : e.angle > F.tolAngle ? { k: 'a_angle', v: Math.ceil(e.angle) }
        : e.latHaut > F.tolLat ? { k: 'a_lat', v: Math.ceil(e.latHaut * 100) }
        : e.bas < 0.015 ? { k: 'a_bas', v: Math.max(1, Math.round((0.05 - e.bas) * 100)) }
        : e.haut < 0 ? { k: 'a_haut', v: Math.max(1, Math.round((0.03 - e.haut) * 100)) } : null;
    },
    /** Écart de la tige que le RodBot tient, ou null. */
    ecartTenue(rb) { const t = rb.tigeTenue; return t ? this.ecart(rb.centreTige(t.obj, _b), rb.axeTige(t.obj, _c)) : null; },
    /** Distance d'un point à l'axe du train de tiges. */
    distAxe(p) { const d = _a.copy(p).sub(F_O); return d.addScaledVector(F_U, -d.dot(F_U)).length(); },
    /** Le point p (monde), de rayon r, touche-t-il la foreuse ? quoi : 'mat', 'pince', 'griffe' ou 'tige' (tige tenue par le RodBot :
     *  sphères le long de la tige, la dernière s'arrête au bout plat). */
    touche(p, r, quoi) {
      if (p.x > C.x0 - r && p.x < C.x1 + r && p.z > C.z0 - r && p.z < C.z1 + r && p.y < C.h + r) return true;   // porteur
      const l = _a.copy(p).applyMatrix4(inv);
      if (l.y < -0.3 || l.y > y1 + 0.3 + r) return false;
      // poutre du mât et vérin d'avance
      if (Math.abs(l.x) < 0.17 + r && l.y > y0 - 0.2 && l.y < y1 + 0.08 + r && l.z < zb + 0.14 + r && l.z > zb - 0.24 - r) return true;
      // tête de rotation et chariot ; le bout de la tige présentée va sous la broche, et la broche y entre
      const ht = l.y - this.sTete;
      if (Math.abs(l.x) < 0.19 + r && ht > (quoi === 'tige' ? 0.14 - r : -r) && ht < 0.78 + r && l.z > zb && l.z < 0.14 + r) return true;
      // table de retenue
      if (l.y < F.sTable + 0.04 + r && l.y > F.sTable - 0.08 - r && Math.hypot(l.x, l.z) < 0.215 + r) return true;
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
      const tg = this.tige; tg.offerte = false; this.tige = null; this.etat = 'r_attend'; this.t = 0; this.tImmobile = 0;
      if (rb.tigeTenue === tg) rb.caler(tg, rb.tenuePar === 'pince');
    },
    /** Choisit le travail de la foreuse. La remontée commence quand la tête a fini son travail en cours ;
     *  si le forage reprend pendant qu'elle présente une tige, elle la revisse sur le train de tiges. */
    remonter(oui) { this.mode = oui ? 'remontee' : 'forage'; },
    /** Nombre de tiges du bac dans le trou (l'amorce n'en est pas une). */
    tigesTrou() { return this.train.length - 1; },
    /** Tige déjà forée au départ : elle est en haut du train de tiges, les autres descendent d'une longueur. */
    enfoncer(t) {
      for (const o of this.train) o.position.y -= L - PIN;
      mt.attach(t.obj); t.obj.position.set(0, F.sHaut - L / 2, 0); t.obj.rotation.set(0, 0, Math.PI / 2); ombre(t.obj);
      t.etat = 'trou'; t.cas = -1; this.train.push(t.obj); this.fiches.set(t.obj, t);
    },
    /** Le RodBot (mât, pince, tige tenue) est-il hors du couloir de la tête, de la tige du haut du train jusqu'au haut du mât ?
     *  Même boîte que la tête dans touche(), avec 4 cm d'air. Le grappin peut attendre au point ATTENTE. */
    voieLibre(rb) {
      for (const { p, r } of rb.pointsControle()) {
        const l = _a.copy(p).applyMatrix4(inv), m = r + 0.04;
        if (Math.abs(l.x) < 0.19 + m && l.z > zb - m && l.z < 0.14 + m && l.y > F.sHaut - PRISE - m && l.y < F.sParc + 0.78 + m) return false;
      }
      return true;
    },
    /** Un pas de la foreuse. actif = faux : arrêt d'urgence, la foreuse est arrêtée aussi. Retourne un événement ou null :
     *  'approche', 'prise', 'perdue', 'arrachee', 'descente', 'trou', 'aide' (this.aide = { k, v }). */
    maj(dt, rb, actif) {
      if (!actif) return null;
      this.temps += dt;
      let ev = null;
      const t = rb.tigeTenue, e = t ? this.ecartTenue(rb) : null;
      switch (this.etat) {
        case 'attente': {
          this.allerTete(F.sParc, dt, 0.8); this.deporter(0, 0, Math.min(1, dt * 4));
          // remontée : la tête va chercher la tige du haut du train. Trou vide : elle prend la tige présentée, comme au forage.
          if (this.mode === 'remontee' && this.train.length > 1) { this.etat = 'r_attend'; this.t = 0; this.tImmobile = 0; this.tAxe = 0; break; }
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
          // la tête tient la tige ; elle attend que la pince s'écarte du mât
          if (this.distAxe(rb.pointSerrage(_b)) > 0.45) { this.t += dt; if (this.t > 0.6) { this.etat = 'accoste'; ev = 'descente'; } } else this.t = 0;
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
          // la table retient le train de tiges : la broche se dévisse et remonte
          broche.rotateOnAxis(VY, -5 * dt); this.t += dt;
          this.sTete += PRISE * dt; tete.position.y = this.sTete;
          if (this.t >= 1.0) { this.etat = 'attente'; this.tAxe = 0; }
          break;
        }
        // ---------- remontée : une tige à la fois, du trou vers le grappin du RodBot ----------
        case 'r_attend': {
          // la tête monte en haut du mât, puis attend que le grappin et sa tige soient hors de son chemin
          const enHaut = this.allerTete(F.sParc, dt, 0.8); this.deporter(0, 0, Math.min(1, dt * 4));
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
          // la tête remonte tout le train de tiges d'une longueur, en tournant lentement
          const ds = Math.min(this.reste, 0.3 * dt); this.reste -= ds;
          for (const o of this.train) { o.position.y += ds; o.rotateOnAxis(VX, 2 * dt); }
          this.sTete += ds; tete.position.y = this.sTete; broche.rotateOnAxis(VY, 2 * dt);
          if (this.reste <= 1e-6) { this.etat = 'r_casse'; this.t = 0; this.s0 = this.tige.obj.position.y; }
          break;
        }
        case 'r_casse': {
          // la table retient la tige suivante : la broche tourne à l'envers, le joint casse et la tige du haut se dévisse
          const o = this.tige.obj; this.t += dt;
          broche.rotateOnAxis(VY, -5 * dt); o.rotateOnAxis(VX, -5 * dt);
          o.position.y = this.s0 + PIN * Math.min(1, this.t / 1.4);
          this.sTete = o.position.y + L / 2 - PRISE; tete.position.y = this.sTete;
          if (this.t >= 1.4) { this.train.pop(); this.fiches.delete(o); this.etat = 'r_monte'; }
          break;
        }
        case 'r_monte': {
          // la tête lève la tige libre jusqu'à la place où le RodBot présente une tige à livrer
          const o = this.tige.obj, haut = F.sHaut + 0.10 + L / 2;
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
          const k = Math.min(1, dt * 6), haut = F.sHaut + 0.10 + L / 2;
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
