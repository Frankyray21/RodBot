// Vue TRAJECTOIRE de l'IHM (manuel 7.1.8, p. 28 et 29) : modèle 3D en temps réel du mât et des obstacles, tel que le
// logiciel de planification de trajectoire les voit. Objets montrés (image de la p. 29) : LIMITE SUPÉRIEURE et LIMITE
// INFÉRIEURE (plans violets), RodBot et bac à tiges (boîte rouge), mât de forage (boîte verte), et le mât du RodBot (rouge).
// Le mât suit les lectures des codeurs (section 9) : un codeur en défaut ne suit plus son articulation.
// Quatre caméras dans un seul canevas : un seul contexte WebGL de plus, créé à la première ouverture de la vue.
import * as THREE from 'three';
import { FOREUSE } from './env.js';

const D2R = Math.PI / 180;
// RodBot et bac en rouge ; le mât du RodBot d'un rouge plus vif, pour le voir sur la machine ; foreuse verte ; limites violettes
const COUL = { rouge: 0xb81818, mat: 0xff4a24, matFonce: 0xd83214, vert: 0x2fcf52, violet: 0x9446e0 };
const POINTS_VUS = ['PLATEAU1', 'PLATEAU2', 'ATTENTE', 'FOREUSE', 'POINT1', 'POINT2'];

// Cadres des vues dans le canevas (pixels, origine en haut à gauche) : quatre vues égales, ou une vue agrandie en haut
// et les trois autres en petit dessous (image du bas de la p. 29).
export function cadresVues(w, h, grande) {
  const e = 2;   // filet entre les vues
  if (grande == null) {
    const lw = (w - e) / 2, lh = (h - e) / 2;
    return [0, 1, 2, 3].map(i => ({ i, x: (i % 2) * (lw + e), y: Math.floor(i / 2) * (lh + e), w: lw, h: lh }));
  }
  const hb = Math.round(h * 0.28), ht = h - hb - e, autres = [0, 1, 2, 3].filter(i => i !== grande), lw = (w - 2 * e) / 3;
  return [{ i: grande, x: 0, y: 0, w, h: ht }, ...autres.map((i, k) => ({ i, x: k * (lw + e), y: ht + e, w: lw, h: hb }))];
}

// Pièce du mât entre deux points : une boîte de section l, couchée de a vers b
const _d = new THREE.Vector3(), _q = new THREE.Quaternion(), _y = new THREE.Vector3(0, 1, 0);
function placer(o, a, b, l) {
  _d.subVectors(b, a); const n = _d.length();
  o.visible = n > 0.005; if (!o.visible) return;
  o.position.addVectors(a, b).multiplyScalar(0.5);
  o.quaternion.setFromUnitVectors(_y, _d.divideScalar(n));
  o.scale.set(l, n, l);
}

export class VueTrajectoire {
  constructor(rb, sys) {
    this.rb = rb; this.sys = sys;
    this.renderer = null; this.scene = null; this.grande = null;
    // les deux canevas sont gardés d'une ouverture à l'autre : un seul contexte WebGL pour toute la séance
    this.canvas = document.createElement('canvas'); this.canvas.className = 'vt-3d'; this.canvas.id = 'vt-3d';
    this.calque = document.createElement('canvas'); this.calque.className = 'vt-calque'; this.calque.setAttribute('aria-hidden', 'true');
    this.cams = [0, 1, 2, 3].map(() => new THREE.PerspectiveCamera(55, 1, 0.1, 60));
    this.pose = null;      // derniers points du mât dessinés (essais)
    this.ptsCle = ''; this.ptsMonde = [];
  }

  // ---------- scène : construite une fois ----------
  construire() {
    const s = this.scene = new THREE.Scene();
    s.background = new THREE.Color(0x000000);
    s.add(new THREE.HemisphereLight(0xffffff, 0x404050, 2.2));
    const sol = new THREE.DirectionalLight(0xffffff, 1.5); sol.position.set(3, 6, 4); s.add(sol);
    const mat = c => new THREE.MeshLambertMaterial({ color: c });
    const cube = new THREE.BoxGeometry(1, 1, 1);
    // RodBot et bac à tiges : la boîte qui contient la machine, sans le mât (repère de la caisse)
    this.corps = new THREE.Mesh(cube, mat(COUL.rouge)); this.corps.matrixAutoUpdate = false; s.add(this.corps);
    this.boiteCorps = this.mesurerCorps();
    // mât du RodBot : tourelle, flèche avec télescope, poignet, rotation, pince
    this.pieces = ['tourelle', 'fleche', 'poignet', 'rot', 'pince'].map((nom, i) => {
      const o = new THREE.Mesh(cube, mat(i % 2 ? COUL.matFonce : COUL.mat)); o.name = nom; s.add(o); return o;
    });
    this.machoire = new THREE.Mesh(cube, mat(COUL.mat)); s.add(this.machoire);
    // mât de forage : la poutre du mât de la foreuse, avec une marge (env.js : 0,30 × 0,24 m, de 0,34 à 3,98 m)
    const F = FOREUSE, mf = new THREE.Mesh(cube, mat(COUL.vert));
    const g = new THREE.Group(); g.position.set(F.x, 0, F.z); g.rotation.x = -(90 - F.angle) * D2R; s.add(g);
    mf.position.set(0, (0.34 + 3.98) / 2, -0.36); mf.scale.set(0.6, 3.64, 0.5); g.add(mf);
    // limites SUPÉRIEURE et INFÉRIEURE : plans horizontaux, vus par transparence
    const plan = new THREE.PlaneGeometry(14, 14).rotateX(-Math.PI / 2);
    const mp = () => new THREE.MeshBasicMaterial({ color: COUL.violet, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false });
    this.limSup = new THREE.Mesh(plan, mp()); this.limInf = new THREE.Mesh(plan, mp()); s.add(this.limSup, this.limInf);
    // points enregistrés : petits repères (rouge X, vert Y, bleu Z), comme sur l'image de la p. 29
    this.reperes = POINTS_VUS.map(() => { const a = new THREE.AxesHelper(0.28); a.visible = false; s.add(a); return a; });
  }
  // Boîte de la machine dans le repère de sa caisse : toutes les pièces, sauf le mât et les tiges du bac
  mesurerCorps() {
    const rb = this.rb, caisse = rb.caisse, exclus = new Set([rb.n.turret, rb.bac]);
    caisse.updateWorldMatrix(true, true);
    const inv = new THREE.Matrix4().copy(caisse.matrixWorld).invert(), m = new THREE.Matrix4(), b = new THREE.Box3(), c = new THREE.Vector3();
    const visiter = o => {
      if (exclus.has(o)) return;
      if (o.isMesh && o.geometry && o.visible) {
        if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
        const g = o.geometry.boundingBox; m.multiplyMatrices(inv, o.matrixWorld);
        for (let k = 0; k < 8; k++) b.expandByPoint(c.set(k & 1 ? g.max.x : g.min.x, k & 2 ? g.max.y : g.min.y, k & 4 ? g.max.z : g.min.z).applyMatrix4(m));
      }
      for (const e of o.children) visiter(e);
    };
    visiter(caisse);
    return b;
  }

  // ---------- pose du mât selon les codeurs ----------
  // Le mât est dessiné là où les codeurs le lisent (sys.jLu) : un point zéro décalé (8.1) le montre ailleurs que le vrai
  // mât, un codeur en défaut (scénario 9) garde son articulation à la dernière lecture (sys.jGele).
  // Rend les points du mât et l'orientation de la pince.
  lirePose() {
    const rb = this.rb, sys = this.sys;
    const lire = () => ({ p: [rb.n.turret, rb.n.epaule, rb.n.poignet, rb.n.rot, rb.n.incl, rb.centrePince].map(o => o.getWorldPosition(new THREE.Vector3())), q: rb.n.incl.getWorldQuaternion(new THREE.Quaternion()) });
    return sys.avecPoseLue ? sys.avecPoseLue(lire) : lire();
  }
  // Repères des points enregistrés : la pince à chaque point (calculés quand les points ou la machine changent)
  lirePoints() {
    // la caisse s'incline sur ses stabilisateurs sans que la racine bouge : sa matrice fait aussi partie de la clé
    const rb = this.rb, P = this.sys.points, e = rb.caisse.matrixWorld.elements;
    const cle = JSON.stringify(POINTS_VUS.map(n => P[n] && P[n].j)) + e.map(x => x.toFixed(3)).join();
    if (cle === this.ptsCle) return this.ptsMonde;
    this.ptsCle = cle;
    const sauve = rb.j;
    this.ptsMonde = POINTS_VUS.map(n => {
      if (!P[n] || !P[n].j) return null;
      rb.j = { ...P[n].j }; rb.appliquer();
      return { nom: n, p: rb.centrePince.getWorldPosition(new THREE.Vector3()), q: rb.n.incl.getWorldQuaternion(new THREE.Quaternion()) };
    });
    rb.j = sauve; rb.appliquer();
    return this.ptsMonde;
  }

  // ---------- caméras : autour de la zone de travail, entre le RodBot et la foreuse ----------
  // Elles restent entre les deux limites, comme sur l'image de la p. 29 : la limite supérieure en haut, l'inférieure en bas.
  placerCameras() {
    const rb = this.rb, P = this.sys.points, T = rb.axePivot(new THREE.Vector3()), F = FOREUSE;
    const D = new THREE.Vector3(F.x, F.sTable * Math.sin(F.angle * D2R), F.z - F.sTable * Math.cos(F.angle * D2R));
    const C = T.clone().add(D).multiplyScalar(0.5); C.y = 0.9;
    let hc = 2.1;
    if (P.LIMSUP && P.LIMINF) hc = Math.min(Math.max((P.LIMSUP.y + P.LIMINF.y) / 2 + 0.6, P.LIMINF.y + 0.3), P.LIMSUP.y - 0.25);
    else if (P.LIMSUP) hc = Math.min(hc, P.LIMSUP.y - 0.25);
    // u : de la tourelle vers la foreuse ; ax : de la tourelle vers l'autre bout de la machine (le long du bac), au sol
    const u = new THREE.Vector3(D.x - T.x, 0, D.z - T.z).normalize();
    const ctr = this.boiteCorps.getCenter(new THREE.Vector3()).applyMatrix4(rb.caisse.matrixWorld);
    const ax = new THREE.Vector3(ctr.x - T.x, 0, ctr.z - T.z); ax.addScaledVector(u, -ax.dot(u)).normalize();
    const vise = C.clone(), viseT = T.clone().setY(C.y), viseD = D.clone().setY(C.y + 0.5);
    const cams = [
      [C.clone().addScaledVector(ax, -4.0).addScaledVector(u, 0.4), vise],               // 1 : bout de la tourelle, de côté
      [D.clone().addScaledVector(u, 2.2).addScaledVector(ax, -1.6), viseT],              // 2 : derrière le mât de forage
      [C.clone().addScaledVector(u, -3.6).addScaledVector(ax, -2.4), vise],              // 3 : côté opposé à la foreuse, de 3/4
      [T.clone().addScaledVector(ax, 2.6).addScaledVector(u, -0.6), viseD],              // 4 : au-dessus du bac, vers la foreuse
    ];
    this.cams.forEach((c, i) => { c.position.copy(cams[i][0]); c.position.y = hc; c.up.set(0, 1, 0); c.lookAt(cams[i][1]); });
  }

  // ---------- image ----------
  // canevas : vues 3D ; calque : canevas 2D par-dessus (noms des caméras et des points) ; noms : textes traduits
  dessiner(noms, dpr = 1) {
    const canvas = this.canvas, calque = this.calque;
    if (!this.renderer) {
      this.renderer = new THREE.WebGLRenderer({ canvas, antialias: false, alpha: false, preserveDrawingBuffer: true, powerPreference: 'low-power' });
      this.construire();
    }
    const r = this.renderer, w = canvas.clientWidth, h = canvas.clientHeight;
    if (!w || !h) return;
    const W = Math.round(w * dpr), H = Math.round(h * dpr);
    if (canvas.width !== W || canvas.height !== H) { r.setPixelRatio(1); r.setSize(W, H, false); }
    if (calque.width !== W || calque.height !== H) { calque.width = W; calque.height = H; }
    const rb = this.rb, sys = this.sys, P = sys.points;
    // RodBot et bac : la boîte suit la caisse (déplacement lent, stabilisateurs)
    const b = this.boiteCorps, ctr = b.getCenter(new THREE.Vector3()), dim = b.getSize(new THREE.Vector3());
    this.corps.matrix.copy(rb.caisse.matrixWorld).multiply(new THREE.Matrix4().compose(ctr, new THREE.Quaternion(), dim));
    // mât selon les codeurs
    const lu = this.lirePose(), p = this.pose = lu.p, L = [0.4, 0.2, 0.14, 0.12, 0.1];
    for (let i = 0; i < 5; i++) placer(this.pieces[i], p[i], p[i + 1], L[i]);
    this.machoire.position.copy(p[5]); this.machoire.quaternion.copy(lu.q); this.machoire.scale.set(0.12, 0.1, 0.5);
    // limites : montrées dès qu'elles sont enregistrées
    this.limSup.visible = !!P.LIMSUP; this.limInf.visible = !!P.LIMINF;
    const T = rb.axePivot(new THREE.Vector3());
    if (P.LIMSUP) this.limSup.position.set(T.x, P.LIMSUP.y, T.z);
    if (P.LIMINF) this.limInf.position.set(T.x, P.LIMINF.y, T.z);
    const pts = this.lirePoints();
    pts.forEach((q, i) => { const a = this.reperes[i]; a.visible = !!q; if (q) { a.position.copy(q.p); a.quaternion.copy(q.q); } });
    this.placerCameras();
    // quatre vues
    const cadres = this.cadres = cadresVues(W, H, this.grande);
    r.setScissorTest(true);
    r.setClearColor(0x202020); r.setViewport(0, 0, W, H); r.setScissor(0, 0, W, H); r.clear();
    for (const c of cadres) {
      const cam = this.cams[c.i], y = H - c.y - c.h;
      cam.aspect = c.w / c.h; cam.updateProjectionMatrix();
      r.setViewport(c.x, y, c.w, c.h); r.setScissor(c.x, y, c.w, c.h);
      r.render(this.scene, cam);
    }
    r.setScissorTest(false);
    // calque : nom de chaque caméra, noms des points
    const g = calque.getContext('2d'); g.clearRect(0, 0, W, H);
    const fs = Math.max(10, Math.round(11 * dpr)), v = new THREE.Vector3();
    g.textBaseline = 'top';
    for (const c of cadres) {
      g.font = `600 ${fs}px system-ui, sans-serif`;
      const nom = noms.camera.replace('{n}', c.i + 1), tw = g.measureText(nom).width;
      g.fillStyle = 'rgba(0,0,0,0.7)'; g.fillRect(c.x + 3, c.y + 3, tw + 8, fs + 6);
      g.fillStyle = '#fff'; g.fillText(nom, c.x + 7, c.y + 6);
      if (c.h < 110 * dpr) continue;   // petites vues : pas de noms de points (on agrandit la vue pour les lire)
      const fp = Math.round(fs * 0.9), pris = [];
      g.font = `${fp}px system-ui, sans-serif`;
      for (const q of pts) {
        if (!q) continue;
        v.copy(q.p).project(this.cams[c.i]);
        if (v.z > 1 || Math.abs(v.x) > 1 || Math.abs(v.y) > 1) continue;
        const nom = noms.points[q.nom] || q.nom, lw = g.measureText(nom).width;
        const x = Math.min(c.x + (v.x + 1) / 2 * c.w + 4, c.x + c.w - lw - 2);
        let y = c.y + (1 - v.y) / 2 * c.h + 2;
        // deux points voisins : le second nom descend d'une ligne, sans se chevaucher
        for (let k = 0; k < 4 && pris.some(r => x < r[0] + r[2] && r[0] < x + lw && y < r[1] + fp + 2 && r[1] < y + fp + 2); k++) y += fp + 2;
        pris.push([x, y, lw]);
        g.fillStyle = 'rgba(0,0,0,0.55)'; g.fillRect(x - 2, y - 1, lw + 4, fp + 3);
        g.fillStyle = '#ffe27a'; g.fillText(nom, x, y);
      }
    }
  }
  // Vue touchée (coordonnées CSS dans le canevas) : agrandir, ou revenir aux quatre vues si elle l'est déjà
  toucher(x, y, w, h) {
    const c = cadresVues(w, h, this.grande).find(c => x >= c.x && x <= c.x + c.w && y >= c.y && y <= c.y + c.h);
    if (!c) return this.grande;
    this.grande = this.grande === c.i ? null : c.i;
    return this.grande;
  }
}
