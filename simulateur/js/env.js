// Galerie souterraine, foreuse (cible des tiges) et éclairage.
import * as THREE from 'three';

export const GALERIE = { x0: -9, x1: 9, z0: -3.6, z1: 3.6, h: 4.3 };
// Services au toit (manuel 11.6 : câbles, conduites d'eau et d'air, ventilation)
export const SERVICES = [
  { a: new THREE.Vector3(-9, 3.72, 2.55), b: new THREE.Vector3(9, 3.72, 2.55), r: 0.33 },   // ventilation
  { a: new THREE.Vector3(-9, 3.95, -1.6), b: new THREE.Vector3(9, 3.95, -1.6), r: 0.06 },   // air
  { a: new THREE.Vector3(-9, 3.95, -1.35), b: new THREE.Vector3(9, 3.95, -1.35), r: 0.035 }, // eau
];
// Foreuse : mât vertical et présentateur de tiges (position de la tige livrée)
export const FOREUSE = { x: -0.81, z: -2.3, haut: 1.55 };

function tex(loader, url, srgb, rep) {
  const t = loader.load(url);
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
  const msol = new THREE.Mesh(gsol, sol); msol.rotation.x = -Math.PI / 2; msol.position.set((G.x0 + G.x1) / 2, 0, 0); msol.receiveShadow = true;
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
  const front = paroi(D, G.h + 0.6, 50, 40, mR2, 0.3); front.rotation.y = Math.PI / 2; front.position.set(G.x0, G.h / 2 - 0.1, 0); scene.add(front);
  const toit = paroi(W, D, 120, 50, roc(), 0.25); toit.rotation.x = Math.PI / 2; toit.position.set((G.x0 + G.x1) / 2, G.h, 0); scene.add(toit);
  // Treillis drapé et boulons à plaque au toit
  const tre = new THREE.Mesh(new THREE.PlaneGeometry(W, D), new THREE.MeshStandardMaterial({ map: treillisTexture(), transparent: true, alphaTest: 0.4, metalness: 0.6, roughness: 0.6, side: THREE.DoubleSide }));
  tre.rotation.x = Math.PI / 2; tre.position.set((G.x0 + G.x1) / 2, G.h - 0.16, 0); scene.add(tre);
  const plaque = new THREE.MeshStandardMaterial({ color: 0x6d6a66, metalness: 0.7, roughness: 0.55 });
  const pg = new THREE.BoxGeometry(0.15, 0.012, 0.15);
  for (let x = G.x0 + 0.8; x < G.x1; x += 1.25) for (let z = -2.4; z <= 2.4; z += 1.2) { const b = new THREE.Mesh(pg, plaque); b.position.set(x, G.h - 0.17, z + ((x * 3) % 0.3)); scene.add(b); }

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
  for (let x = G.x0 + 1; x < G.x1; x += 2.5) { const ch = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.42), mAir); ch.position.set(x, 4.08, 2.55); scene.add(ch); }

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

  return { sol: msol, zoneJaune: zone, princ, lampes };
}

// Foreuse simplifiée : mât vertical avec présentateur de tiges et trou au sol.
// Sert de cible pour la tige (point FOREUSE du manuel, 11.6.4.1.3).
export function construireForeuse(scene) {
  const F = FOREUSE;
  const g = new THREE.Group(); g.position.set(F.x, 0, F.z); scene.add(g);
  const acier = new THREE.MeshStandardMaterial({ color: 0x2b2d30, metalness: 0.8, roughness: 0.45 });
  const peint = new THREE.MeshStandardMaterial({ color: 0xb8261d, metalness: 0.35, roughness: 0.5 });
  const jaune = new THREE.MeshStandardMaterial({ color: 0xd8a810, metalness: 0.3, roughness: 0.55 });
  // poutre du mât (derrière la tige) et glissières
  const mat = new THREE.Mesh(new THREE.BoxGeometry(0.34, 4.1, 0.22), peint); mat.position.set(0, 2.05, -0.42); mat.castShadow = true; g.add(mat);
  for (const s of [-1, 1]) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.05, 4.1, 0.08), acier); r.position.set(s * 0.15, 2.05, -0.27); g.add(r); }
  // tête de rotation en haut
  const tete = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.45, 0.5), peint); tete.position.set(0, 3.75, -0.12); tete.castShadow = true; g.add(tete);
  // table / centreur au sol et collet du trou
  const table = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.36, 0.22, 32), acier); table.position.set(0, 0.11, 0); table.castShadow = true; g.add(table);
  const trou = new THREE.Mesh(new THREE.CircleGeometry(0.085, 24), new THREE.MeshBasicMaterial({ color: 0x000000 })); trou.rotation.x = -Math.PI / 2; trou.position.y = 0.222; g.add(trou);
  // présentateur : berceau à deux V qui reçoit la tige à plat, puis pivote pour la mettre dans l'axe du mât
  const berceau = new THREE.Group(); berceau.position.set(0, F.haut, 0); g.add(berceau);
  const vGeo = new THREE.BoxGeometry(0.06, 0.05, 0.2);
  for (const x of [-0.55, 0.55]) {
    for (const s of [-1, 1]) { const v = new THREE.Mesh(vGeo, jaune); v.position.set(x, -0.04, s * 0.07); v.rotation.x = s * 0.6; v.castShadow = true; berceau.add(v); }
    const pied = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.06, 0.12), jaune); pied.position.set(x, -0.1, 0); berceau.add(pied);
  }
  const poutre = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.07, 0.07), acier); poutre.position.set(0, -0.14, 0); poutre.castShadow = true; berceau.add(poutre);
  const pivotP = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, 0.3, 20), acier); pivotP.rotation.x = Math.PI / 2; pivotP.position.set(0, F.haut, -0.18); g.add(pivotP);
  const bras = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.12, 0.24), jaune); bras.position.set(0, F.haut, -0.32); g.add(bras);
  const cible = new THREE.Vector3(F.x, F.haut, F.z);
  return { groupe: g, cible, berceau };
}
