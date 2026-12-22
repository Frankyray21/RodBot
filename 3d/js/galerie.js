/* Galerie sous terre autour de la machine (accueil et atelier 3D).
   Légère : deux images déjà servies au simulateur (roc et sol), un tunnel construit par code, et un éclairage calculé
   une fois à la construction (couleurs des sommets) : aucune lampe de plus pour le processeur graphique.
   Les parois se voient seulement de l'intérieur : la caméra fait le tour de la machine sans être bouchée.
   Rien ne traîne au sol ni contre les murs. */
import * as THREE from 'three';

const TEX = new URL('../../simulateur/assets/tex/', import.meta.url).href;
export const TUNNEL = { x: 16, z0: -4.8, z1: 4.3, h: 4.3 };   // largeur et hauteur de la galerie du simulateur
export const FOND = 0x000000;                                 // le noir au bout de la galerie : les parois s'y perdent sans bord visible
const LAMPES = [-12, -6, 0, 6, 12].map((x) => new THREE.Vector3(x, TUNNEL.h - 0.5, -0.2));

/* Bruit de valeur à quatre échelles, entre 0 et 1 : relief du roc. */
const hach = (x, y, z) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
function bruit(x, y, z) {
  let t = 0, a = 0.5;
  for (let o = 0; o < 4; o++, a *= 0.5, x *= 2.1, y *= 2.1, z *= 2.1) {
    const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z), f = (v) => v * v * (3 - 2 * v), u = f(x - i), v = f(y - j), w = f(z - k);
    const l = (p, q, r) => p + (q - p) * r, c = (d, e, g) => hach(i + d, j + e, k + g);
    t += a * l(l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v), l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v), w);
  }
  return t / 0.9375;
}
/* Grille nu × nv : place(i, j) -> [x, y, z], uv(i, j) -> [u, v] */
function nappe(nu, nv, place, uv) {
  const p = [], t = [], ix = [];
  for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) { p.push(...place(i, j)); t.push(...uv(i, j)); }
  for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) { const a = i * (nv + 1) + j, b = a + nv + 1; ix.push(a, a + 1, b, b, a + 1, b + 1); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(p, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(t, 2));
  g.setIndex(ix); g.computeVertexNormals();
  return g;
}
/* Matériau qui s'efface là où la condition (GLSL) est vraie ; vLieu : position dans la galerie. */
function effacer(mat, condition) {
  mat.onBeforeCompile = (sh) => {
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vLieu;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvLieu = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vLieu;')
      .replace('#include <clipping_planes_fragment>', `#include <clipping_planes_fragment>\n  if ( ${condition} ) discard;`);
  };
  mat.customProgramCacheKey = () => condition;   // sinon le roc et le sol partageraient le même programme
}
/* Lumière des lampes sur chaque sommet ; la galerie se perd dans le noir à ses deux bouts. */
function eclairer(g, force) {
  const p = g.attributes.position, n = g.attributes.normal, c = new Float32Array(p.count * 3), d = new THREE.Vector3(), P = new THREE.Vector3(), N = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    P.fromBufferAttribute(p, i); N.fromBufferAttribute(n, i);
    let l = 0.1;
    for (const L of LAMPES) { d.copy(L).sub(P); const r = d.length(); l += Math.max(0, d.dot(N) / r * 0.85 + 0.15) * 4.2 / (r * r + 2.2); }
    const bout = 1 - THREE.MathUtils.smoothstep(Math.abs(P.x), 7.5, TUNNEL.x - 0.4), bord = Math.min(TUNNEL.z1 - P.z, P.z - TUNNEL.z0),
      pied = (0.62 + 0.38 * THREE.MathUtils.smoothstep(bord + P.y, 0.1, 1.1)) * (1 - THREE.MathUtils.smoothstep(-bord, 1, 5.5));
    l *= force * bout * pied;
    c[3 * i] = l; c[3 * i + 1] = l * 0.95; c[3 * i + 2] = l * 0.87;
  }
  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.deleteAttribute('normal');
  return g;
}

/** Construit la galerie. rendu() est appelé quand une image arrive. pret : promesse tenue même si une image manque. */
export function construireGalerie(rendu = () => {}) {
  const T = TUNNEL, groupe = new THREE.Group(), jeter = [], attentes = [];
  groupe.name = 'galerie';
  const L = new THREE.TextureLoader();
  // avant l'image (ou si elle manque) : la teinte moyenne du roc ou du sol
  const image = (nom, mat, teinte) => {
    mat.color.set(teinte);
    attentes.push(new Promise((ok) => {
      const t = L.load(TEX + nom, () => { mat.map = t; mat.color.set(0xffffff); mat.needsUpdate = true; rendu(); ok(true); }, undefined, () => ok(false));
      t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; jeter.push(t);
    }));
  };
  const poser = (g, m) => { const o = new THREE.Mesh(g, m); groupe.add(o); jeter.push(g, m); return o; };
  const cuit = (o = {}) => new THREE.MeshBasicMaterial({ vertexColors: true, ...o });

  // Coupe de la galerie : murs droits, épaules rondes, toit un peu cintré ; le roc est repoussé vers l'extérieur
  const coupe = new THREE.Path(); coupe.moveTo(T.z1, -0.05); coupe.lineTo(T.z1, T.h - 1.3);
  coupe.quadraticCurveTo(T.z1, T.h - 0.1, T.z1 - 1.5, T.h); coupe.quadraticCurveTo((T.z0 + T.z1) / 2, T.h + 0.25, T.z0 + 1.5, T.h);
  coupe.quadraticCurveTo(T.z0, T.h - 0.1, T.z0, T.h - 1.3); coupe.lineTo(T.z0, -0.05);
  const NU = 200, NV = 84, pts = coupe.getSpacedPoints(NV), long = coupe.getLength(), pas = 2 * T.x / NU;
  const dehors = pts.map((q, j) => { const a = pts[Math.max(0, j - 1)], b = pts[Math.min(NV, j + 1)], l = Math.hypot(b.x - a.x, b.y - a.y); return [(b.y - a.y) / l, -(b.x - a.x) / l]; });
  const roc = (i, j) => {
    const x = -T.x + i * pas, q = pts[j], n = dehors[j], b = bruit(x * 0.9 + 40, q.x * 0.9 + 40, q.y * 0.9 + 40), e = 0.55 * Math.max(0, b - 0.32) * Math.min(1, 0.35 + q.y);
    return [x, q.y + n[1] * e, q.x + n[0] * e];
  };
  const mRoc = cuit(), gRoc = nappe(NU, NV, roc, (i, j) => [(-T.x + i * pas) / 3.6, j / NV * long / 3.1]);
  // Caméra passée derrière une paroi (ou au-dessus du toit) : cette paroi s'efface en entier. Sans cela, ses bosses
  // vues en rasant laissent un trait clair dans le noir.
  effacer(mRoc, `( cameraPosition.z > ${T.z1.toFixed(2)} && vLieu.z > ${(T.z1 - 1.5).toFixed(2)} ) || ( cameraPosition.z < ${T.z0.toFixed(2)} && vLieu.z < ${(T.z0 + 1.5).toFixed(2)} ) || ( cameraPosition.y > ${T.h.toFixed(2)} && vLieu.y > ${(T.h - 1.3).toFixed(2)} )`);
  poser(eclairer(gRoc, 1.55), mRoc); image('roc_mega_couleur_1k.jpg', mRoc, 0x6b655c);

  // Sol : plat sous la machine, ailleurs un peu creusé, jamais plus haut que zéro. Il continue derrière les parois et s'y perd
  // dans le noir : on n'en voit la suite que du côté où la caméra est sortie.
  const mSol = cuit(), DEHORS = 6, l = T.z1 - T.z0 + 2 * DEHORS, sx = (i) => -T.x + i * T.x / 60, sz = (j) => T.z0 - DEHORS + l * j / 80;
  effacer(mSol, `( vLieu.z > ${(T.z1 + 0.4).toFixed(2)} && cameraPosition.z < ${T.z1.toFixed(2)} ) || ( vLieu.z < ${(T.z0 - 0.4).toFixed(2)} && cameraPosition.z > ${T.z0.toFixed(2)} )`);
  poser(eclairer(nappe(120, 80, (i, j) => {
    const x = sx(i), z = sz(j), loin = THREE.MathUtils.smoothstep(Math.hypot(x * 0.55, z), 1.8, 3.6);
    return [x, -0.07 * loin * bruit(x * 0.8 + 90, 3, z * 0.8 + 90), z];
  }, (i, j) => [sx(i) / 3, sz(j) / 3]), 3.2), mSol); image('sol_couleur_1k.jpg', mSol, 0x7a756d);

  // Lampes de galerie au toit : seule la lampe est claire, sans faisceau
  const gL = new THREE.PlaneGeometry(1.25, 0.12), mL = new THREE.MeshBasicMaterial({ color: new THREE.Color(1.9, 1.75, 1.5) });
  for (const p of LAMPES.slice(1, 4)) { const o = poser(gL, mL); o.rotation.x = Math.PI / 2; o.position.copy(p).setY(T.h); }

  // Ombre douce sous le châssis : la machine reste posée au sol même sans ombres portées (téléphones)
  const W = 96, H = 64, px = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const X = Math.abs((x + 0.5) / W - 0.5) * 4.4, Z = Math.abs((y + 0.5) / H - 0.5) * 3, d = Math.hypot(Math.max(0, X - 1.05), Math.max(0, Z - 0.5));
    px[4 * (y * W + x) + 3] = 190 * (1 - THREE.MathUtils.smoothstep(d, 0, 0.75));
  }
  const tO = new THREE.DataTexture(px, W, H); tO.magFilter = tO.minFilter = THREE.LinearFilter; tO.needsUpdate = true; jeter.push(tO);
  const ombre = poser(new THREE.PlaneGeometry(4.4, 3), new THREE.MeshBasicMaterial({ map: tO, transparent: true, depthWrite: false }));
  ombre.rotation.x = -Math.PI / 2; ombre.position.y = 0.004;

  return { groupe, pret: Promise.all(attentes), detruire() { groupe.removeFromParent(); for (const o of jeter) o.dispose(); } };
}
