// RodBot LP : articulations, vérins, grappin, tiges et collisions.
// Les noms de nœuds viennent du modèle v7 (CTRL_*), recalé sur le manuel OM 10667.
import * as THREE from 'three';
import { BufferGeometryUtils } from 'three-addons';
import { GALERIE, SERVICES, FOREUSE } from './env.js';

const D2R = Math.PI / 180;
// Butées (degrés, mètres). Pivotement ±165° (manuel 11.4.2 : 330° entre butées) ;
// télescope 36 po (livre de pièces) ; les autres sont estimées.
export const LIMITES = { slew: [-165, 165], epaule: [-17, 45], tele: [0, 0.914], poignet: [-105, 60], rot: [-95, 95], incl: [-40, 40] };
// Vitesses maximales en mode rapide (lièvre). Le mode lent (tortue) = 50 %.
export const VITESSES = { slew: 16, epaule: 8, tele: 0.18, poignet: 22, rot: 40, incl: 18 };
export const JOINTS = ['slew', 'epaule', 'tele', 'poignet', 'rot', 'incl'];
const AXE_TELE = new THREE.Vector3(0.837, 0.368, 0).normalize();
const VY = new THREE.Vector3(0, 1, 0), VZ = new THREE.Vector3(0, 0, 1), VX = new THREE.Vector3(1, 0, 0);
const OUV = 0.21; // ouverture des mâchoires (rad)
const RAYON_TIGE = 0.0635;
// Pose de transport (manuel 11.4.1) : pivot parallèle au châssis, levage en bas, télescope rentré, poignet vers le bas, grappin ouvert
export const POSE_TRANSPORT = { slew: 0, epaule: -17, tele: 0, poignet: 20, rot: 0, incl: 0 };

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();

function angleZ(q) { return 2 * Math.atan2(q[2], q[3]); }

export class RodBot {
  constructor(gltf, scene) {
    this.scene = scene;
    this.racine = new THREE.Group(); this.racine.name = 'RodBot';
    this.racine.add(gltf.scene); scene.add(this.racine);
    const N = n => { const o = gltf.scene.getObjectByName(n); if (!o) console.warn('nœud absent', n); return o; };
    this.n = {
      turret: N('CTRL_TURRET_Z'), epaule: N('CTRL_SHOULDER_Y'), tele: N('CTRL_TELESCOPE_X'), poignet: N('CTRL_WRIST_Y'),
      rot: N('CTRL_GRIPPER_Z'), incl: N('CTRL_INCLINAISON_Z'), mg: N('CTRL_JAW_LEFT_X'), md: N('CTRL_JAW_RIGHT_X'),
      hb: [N('HYD_LIFT_BASE'), N('HYD_LIFT_BASE_2')], hr: [N('HYD_LIFT_ROD'), N('HYD_LIFT_ROD_2')],
      verins: ['CTRL_JACK_AVG', 'CTRL_JACK_AVD', 'CTRL_JACK_ARG', 'CTRL_JACK_ARD'].map(N),
      bac: N('BAC_TIGES_35'),
    };
    // Normales recalculées (le modèle web est livré sans normales pour être léger)
    gltf.scene.traverse(o => {
      if (o.isMesh) {
        if (!o.geometry.attributes.normal) {
          const tri = o.geometry.index ? o.geometry.index.count / 3 : o.geometry.attributes.position.count / 3;
          if (tri < 90000) o.geometry = BufferGeometryUtils.toCreasedNormals(o.geometry, 35 * D2R);
          else o.geometry.computeVertexNormals();
        }
        o.castShadow = true; o.receiveShadow = true;
        if (o.material && o.material.map) o.material.map.anisotropy = 8;
      }
    });
    // Table du vérin de levage : angle d'épaule -> angle du fût et extension de la tige (tirée des animations du modèle)
    this.tableHyd = [];
    for (const clip of gltf.animations) {
      if (!/J2_|Pose_transport/.test(clip.name)) continue;
      const tr = n => clip.tracks.find(t => t.name.startsWith(n + '.'));
      const tE = tr('CTRL_SHOULDER_Y'), tB = tr('HYD_LIFT_BASE'), tS = tr('HYD_LIFT_ROD');
      if (!tE || !tB || !tS) continue;
      for (let i = 0; i < tE.times.length; i++) {
        const t = tE.times[i];
        const ib = tB.times.indexOf(t), is = tS.times.indexOf(t);
        if (ib < 0 || is < 0) continue;
        this.tableHyd.push([angleZ(tE.values.slice(i * 4, i * 4 + 4)), angleZ(tB.values.slice(ib * 4, ib * 4 + 4)), tS.values[is * 3 + 1]]);
      }
    }
    this.tableHyd.sort((a, b) => a[0] - b[0]);
    this.tableHyd = this.tableHyd.filter((r, i, a) => i === 0 || r[0] - a[i - 1][0] > 1e-4);
    // Géométrie du bras (repère tourelle, plan vertical du mât)
    this.Sp = this.n.epaule.position.clone();
    this.T0 = this.n.poignet.position.clone();
    // Centre de serrage : milieu des mâchoires, dans le repère d'inclinaison
    this.racine.updateMatrixWorld(true);
    const b = new THREE.Box3().expandByObject(this.n.mg).union(new THREE.Box3().expandByObject(this.n.md));
    const c = b.getCenter(new THREE.Vector3());
    this.centrePince = new THREE.Object3D(); this.centrePince.name = 'CentreSerrage';
    this.n.incl.add(this.centrePince);
    this.centrePince.position.copy(this.n.incl.worldToLocal(c.clone()));
    this.centrePince.position.y += (b.max.y - b.min.y) * 0.12;
    this.basPince = b.min.y;
    // État des articulations
    this.j = { slew: 0, epaule: 3, tele: 0, poignet: -3, rot: 0, incl: 0 };
    this.v = { slew: 0, epaule: 0, tele: 0, poignet: 0, rot: 0, incl: 0 };
    this.mach = 0; this.machCible = 0;   // 0 = fermé, 1 = ouvert
    this.verins = [1, 1, 1, 1];          // 1 = sorti (appui au sol)
    this.vVerins = [0, 0, 0, 0];
    this.chenilles = { g: 0, d: 0 };
    this.depl = 0;                        // distance parcourue (m)
    this.enMouvement = false;
    this.tigeTenue = null; this.tenuePar = null;
    this.initTiges();
    this.appliquer();
  }

  initTiges() {
    this.tiges = []; this.cases = [];
    const enfants = [...this.n.bac.children].filter(o => /^TIGE_/.test(o.name)).sort((a, b) => a.name.localeCompare(b.name));
    const bb = new THREE.Box3();
    enfants.forEach((o, i) => {
      this.cases.push({ pos: o.position.clone(), quat: o.quaternion.clone(), occupee: o });
      this.tiges.push({ obj: o, etat: 'bac', cas: i, nom: o.name });
    });
    // longueur réelle de la tige (axe X local)
    const o = enfants[0]; const q = o.quaternion.clone(); o.quaternion.identity(); o.updateMatrixWorld(true);
    bb.setFromObject(o); this.longTige = bb.max.x - bb.min.x; this.decalTige = (bb.max.x + bb.min.x) / 2 - o.getWorldPosition(_v).x;
    o.quaternion.copy(q); o.updateMatrixWorld(true);
  }

  // ---------- cinématique ----------
  appliquer() {
    const n = this.n, j = this.j;
    n.turret.quaternion.setFromAxisAngle(VY, j.slew * D2R);
    n.epaule.quaternion.setFromAxisAngle(VZ, j.epaule * D2R);
    n.tele.position.copy(AXE_TELE).multiplyScalar(j.tele);
    n.poignet.quaternion.setFromAxisAngle(VZ, j.poignet * D2R);
    n.rot.quaternion.setFromAxisAngle(VY, j.rot * D2R);
    n.incl.quaternion.setFromAxisAngle(VZ, j.incl * D2R);
    n.mg.quaternion.setFromAxisAngle(VX, -OUV * this.mach);
    n.md.quaternion.setFromAxisAngle(VX, OUV * this.mach);
    const [th, s] = this.hyd(j.epaule * D2R);
    for (let i = 0; i < 2; i++) { n.hb[i].quaternion.setFromAxisAngle(VZ, th); n.hr[i].scale.y = s; }
    n.verins.forEach((v, i) => { v.position.y = 0.267 * (1 - this.verins[i]); });
    this.racine.updateMatrixWorld(true);
  }
  hyd(phi) {
    const T = this.tableHyd; if (!T.length) return [-1.04, 1.03];
    if (phi <= T[0][0]) return [T[0][1] + (phi - T[0][0]) * 0.9, T[0][2]];
    for (let i = 1; i < T.length; i++) if (phi <= T[i][0]) {
      const a = T[i - 1], b = T[i], k = (phi - a[0]) / (b[0] - a[0]);
      return [a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k];
    }
    const L = T[T.length - 1]; return [L[1] + (phi - L[0]) * 0.9, L[2]];
  }
  pointSerrage(out = new THREE.Vector3()) { return this.centrePince.getWorldPosition(out); }
  axePince(out = new THREE.Vector3()) { return out.set(1, 0, 0).applyQuaternion(this.n.incl.getWorldQuaternion(_q)).normalize(); }
  // Pivot du mât au sol (axe de pivotement), en coordonnées monde
  axePivot(out = new THREE.Vector3()) { this.n.turret.getWorldPosition(out); return out; }

  // Point du poignet dans le plan du mât (repère tourelle) pour (phi, d)
  poignetPlan(phi, d) {
    const ax = this.T0.x + AXE_TELE.x * d, ay = this.T0.y + AXE_TELE.y * d;
    const c = Math.cos(phi), s = Math.sin(phi);
    return [this.Sp.x + c * ax - s * ay, this.Sp.y + s * ax + c * ay];
  }

  // Commande LINÉAIRE : vitesses radiale et verticale (m/s) -> vitesses épaule et télescope.
  // L'assiette absolue du grappin est gardée : le poignet compense l'épaule.
  ikVitesse(vr, vy) {
    const phi = this.j.epaule * D2R, d = this.j.tele;
    const ax = this.T0.x + AXE_TELE.x * d, ay = this.T0.y + AXE_TELE.y * d;
    const c = Math.cos(phi), s = Math.sin(phi);
    const J11 = -s * ax - c * ay, J21 = c * ax - s * ay; // d/dphi
    const J12 = c * AXE_TELE.x - s * AXE_TELE.y, J22 = s * AXE_TELE.x + c * AXE_TELE.y; // d/dd
    const det = J11 * J22 - J12 * J21; if (Math.abs(det) < 1e-6) return { epaule: 0, tele: 0 };
    const dphi = (J22 * vr - J12 * vy) / det, dd = (-J21 * vr + J11 * vy) / det;
    return { epaule: dphi / D2R, tele: dd };
  }

  // Pose qui amène le centre de serrage sur un point monde, assiette du grappin donnée (degrés, 0 = horizontale)
  poseVers(cible, assiette = 0, garder = {}) {
    const sauve = { ...this.j };
    const piv = this.axePivot(new THREE.Vector3());
    const loc = this.racine.worldToLocal(cible.clone());
    const pl = this.racine.worldToLocal(piv.clone());
    const slew = Math.atan2(-(loc.z - pl.z), loc.x - pl.x) / D2R;
    const j = { ...this.j, ...garder, slew };
    // décalage poignet -> centre de serrage, mesuré dans le plan pour cette assiette
    this.j = { ...j, epaule: 0, tele: 0, poignet: assiette }; this.appliquer();
    const pW = this.n.poignet.getWorldPosition(new THREE.Vector3()), pG = this.pointSerrage(new THREE.Vector3());
    const inv = new THREE.Matrix4().copy(this.n.turret.matrixWorld).invert();
    pW.applyMatrix4(inv); pG.applyMatrix4(inv);
    const off = [pG.x - pW.x, pG.y - pW.y];
    const tLoc = cible.clone().applyMatrix4(inv);
    const W = [tLoc.x - off[0], tLoc.y - off[1]];
    const rx = W[0] - this.Sp.x, ry = W[1] - this.Sp.y, R2 = rx * rx + ry * ry;
    // |T0 + d u|^2 = R2
    const b = 2 * (this.T0.x * AXE_TELE.x + this.T0.y * AXE_TELE.y), cc = this.T0.lengthSq() - R2;
    const disc = b * b - 4 * cc;
    this.j = sauve; this.appliquer();
    if (disc < 0) return null;
    const d = (-b + Math.sqrt(disc)) / 2;
    if (d < -0.001 || d > LIMITES.tele[1] + 0.001) return null;
    const ax = this.T0.x + AXE_TELE.x * d, ay = this.T0.y + AXE_TELE.y * d;
    const phi = Math.atan2(ry, rx) - Math.atan2(ay, ax);
    const ep = phi / D2R;
    if (ep < LIMITES.epaule[0] - 0.01 || ep > LIMITES.epaule[1] + 0.01) return null;
    const po = assiette - ep;
    if (po < LIMITES.poignet[0] || po > LIMITES.poignet[1]) return null;
    return { ...j, epaule: ep, tele: Math.max(0, d), poignet: po };
  }

  // ---------- pas de simulation ----------
  // cmd : vitesses cibles par articulation (unités/s) ; retourne la faute de collision éventuelle
  pas(dt, cmd, controle) {
    const avant = { ...this.j };
    let bouge = false;
    for (const k of JOINTS) {
      const cible = cmd[k] || 0;
      const tau = cible === 0 ? 0.12 : 0.22; // réponse hydraulique (montée plus douce que l'arrêt)
      this.v[k] += (cible - this.v[k]) * Math.min(1, dt / tau);
      if (Math.abs(this.v[k]) < 1e-4 && cible === 0) this.v[k] = 0;
      let x = this.j[k] + this.v[k] * dt;
      const [a, b] = LIMITES[k];
      if (x < a) { x = a; this.v[k] = 0; } else if (x > b) { x = b; this.v[k] = 0; }
      if (x !== this.j[k]) bouge = true;
      this.j[k] = x;
    }
    // mâchoires (1 s pour la course complète)
    const dm = this.machCible - this.mach;
    if (Math.abs(dm) > 1e-3) { this.mach += Math.sign(dm) * Math.min(Math.abs(dm), dt / 1.0); bouge = true; }
    // vérins (stabilisateurs) : course 10,5 po en environ 4 s
    for (let i = 0; i < 4; i++) {
      if (this.vVerins[i]) { const x = Math.min(1, Math.max(0, this.verins[i] + this.vVerins[i] * dt / 4)); if (x !== this.verins[i]) { this.verins[i] = x; bouge = true; } }
    }
    this.appliquer();
    const faute = this.collision(controle);
    if (faute) {
      this.j = avant; for (const k of JOINTS) this.v[k] = 0; this.appliquer();
    }
    this.enMouvement = bouge && !faute;
    return faute;
  }

  // Déplacement sur chenilles (mode ralenti) : vg, vd en m/s
  rouler(dt, vg, vd) {
    const tau = 0.35;
    this.chenilles.g += (vg - this.chenilles.g) * Math.min(1, dt / tau);
    this.chenilles.d += (vd - this.chenilles.d) * Math.min(1, dt / tau);
    const v = (this.chenilles.g + this.chenilles.d) / 2, w = (this.chenilles.d - this.chenilles.g) / 1.17; // voie 46 po
    if (Math.abs(v) < 1e-4 && Math.abs(w) < 1e-4) return false;
    const r = this.racine; const ang = r.rotation.y;
    // l'avant du RodBot est vers -X local
    const dx = -Math.cos(ang) * v * dt, dz = Math.sin(ang) * v * dt;
    const nx = r.position.x + dx, nz = r.position.z + dz;
    // rester dans la galerie (gabarit approximatif)
    if (nz > GALERIE.z0 + 1.0 && nz < GALERIE.z1 - 1.0 && nx > GALERIE.x0 + 1.7 && nx < GALERIE.x1 - 1.7) { r.position.x = nx; r.position.z = nz; }
    r.rotation.y += w * dt;
    this.depl += Math.abs(v * dt) + Math.abs(w * dt) * 0.6;
    r.updateMatrixWorld(true);
    return true;
  }

  // ---------- collisions ----------
  pointsControle() {
    const pts = [];
    const sh = this.n.epaule.getWorldPosition(new THREE.Vector3());
    const wr = this.n.poignet.getWorldPosition(new THREE.Vector3());
    for (let k = 0.35; k <= 1.001; k += 0.13) pts.push({ p: sh.clone().lerp(wr, k), quoi: 'mat' });
    const g = this.pointSerrage(new THREE.Vector3());
    pts.push({ p: g, quoi: 'pince' });
    const bas = g.clone().add(new THREE.Vector3(0, -0.06, 0)); pts.push({ p: bas, quoi: 'pince' });
    if (this.tigeTenue) {
      const t = this.tigeTenue.obj; const c = this.centreTige(t), ax = this.axeTige(t);
      for (const s of [-0.5, -0.25, 0.25, 0.5]) pts.push({ p: c.clone().addScaledVector(ax, s * this.longTige), quoi: 'tige' });
    }
    return pts;
  }
  collision(controle) {
    const inv = _m.copy(this.racine.matrixWorld).invert();
    const pivot = this.racine.worldToLocal(this.axePivot(new THREE.Vector3()));
    for (const { p, quoi } of this.pointsControle()) {
      const r = (quoi === 'tige') ? RAYON_TIGE : 0.05;
      if (p.y < r + 0.01) return 'f_sol';
      if (p.z < GALERIE.z0 + 0.22 || p.z > GALERIE.z1 - 0.22 || p.x < GALERIE.x0 + 0.25) return 'f_mur';
      if (p.y > GALERIE.h - 0.2) return 'f_mur';
      for (const s of SERVICES) { if (distSeg(p, s.a, s.b) < s.r + r) return 'f_services'; }
      // foreuse : poutre du mât et table
      const lx = p.x - FOREUSE.x, lz = p.z - FOREUSE.z;
      if (Math.abs(lx) < 0.2 + r && lz > -0.55 - r && lz < -0.3 + r && p.y < 4.1) return 'f_foreuse';
      if (Math.hypot(lx, lz) < 0.36 + r && p.y < 0.22 + r) return 'f_foreuse';
      if (Math.abs(lx) < 0.3 && lz > -0.3 && lz < 0.1 && p.y > 3.5 && p.y < 4.0) return 'f_foreuse';
      // RodBot lui même : châssis, flancs du bac, socle du mât (boîtes mesurées sur le modèle)
      const l = p.clone().applyMatrix4(inv);
      if (quoi !== 'mat') {
        if (l.x > -1.9 && l.x < 1.5 && Math.abs(l.z) < 0.86 + r && l.y < 0.95 + r) return 'f_machine';
        if (l.x > -0.62 - r && l.x < 1.53 + r && Math.abs(l.z) > 0.5 - r && Math.abs(l.z) < 0.6 + r && l.y < 1.66 + r) return 'f_machine';
        if (Math.hypot(l.x - pivot.x, l.z - pivot.z) < 0.27 + r && l.y < 1.96) return 'f_machine';
        // bac : une tige tenue ne descend pas dans les tiges rangées
        if (quoi === 'tige' && l.x > -0.5 && l.x < 1.42 && Math.abs(l.z) < 0.5 && l.y < this.hautBac(l.z) + 0.02) return 'f_machine';
      }
    }
    return null;
  }
  hautBac(z) {
    let h = 1.05;
    for (const c of this.cases) if (c.occupee && Math.abs(c.pos.z - z) < 0.12) h = Math.max(h, c.pos.y + RAYON_TIGE);
    return h;
  }

  // ---------- tiges ----------
  centreTige(o, out = new THREE.Vector3()) { o.getWorldPosition(out); return out.addScaledVector(this.axeTige(o), this.decalTige); }
  axeTige(o, out = new THREE.Vector3()) { return out.set(1, 0, 0).applyQuaternion(o.getWorldQuaternion(_q)).normalize(); }

  // Tige saisissable au centre de serrage. Retourne {tige, decal} ou null.
  chercherTige(tolRayon = 0.045) {
    const g = this.pointSerrage(new THREE.Vector3()), axP = this.axePince(new THREE.Vector3());
    let best = null;
    for (const t of this.tiges) {
      if (t.etat === 'trou' || t.etat === 'descente' || t === this.tigeTenue) continue;
      if (t.etat === 'bac' && !this.libreDessus(t)) continue;
      const c = this.centreTige(t.obj), ax = this.axeTige(t.obj);
      const d = _v.copy(g).sub(c); const along = d.dot(ax);
      if (Math.abs(along) > this.longTige / 2 - 0.12) continue;
      const perp = d.addScaledVector(ax, -along).length();
      if (perp > tolRayon) continue;
      if (Math.abs(ax.dot(axP)) < Math.cos(14 * D2R)) continue;
      if (!best || perp < best.perp) best = { tige: t, decal: Math.abs(along), perp };
    }
    return best;
  }
  libreDessus(t) {
    const c = this.cases[t.cas];
    return !this.cases.some(o => o.occupee && o !== c && Math.abs(o.pos.z - c.pos.z) < 0.07 && o.pos.y > c.pos.y + 0.05);
  }
  prendre(t, par) {
    if (t.etat === 'bac') this.cases[t.cas].occupee = null;
    t.etat = 'main'; this.tigeTenue = t; this.tenuePar = par;
    this.n.incl.attach(t.obj);
  }
  // Relâcher : placer dans la foreuse, ranger dans le bac, ou chute
  relacher(foreuse) {
    const t = this.tigeTenue; if (!t) return null;
    this.tigeTenue = null; this.tenuePar = null;
    const c = this.centreTige(t.obj), ax = this.axeTige(t.obj);
    // 1. présentateur de la foreuse : tige à plat dans le berceau, alignée, centrée à ±10 cm
    const bc = foreuse.berceau;
    if (!foreuse.tige && bc.rotation.z === 0 && Math.abs(ax.y) < Math.sin(10 * D2R) && Math.abs(ax.x) > Math.cos(12 * D2R) &&
        Math.hypot(c.x - foreuse.cible.x, c.z - foreuse.cible.z) < 0.1 && Math.abs(c.y - foreuse.cible.y) < 0.12) {
      bc.attach(t.obj);
      t.obj.quaternion.identity();
      t.obj.position.set(-this.decalTige, 0, 0);
      t.etat = 'presentee'; foreuse.tige = t; foreuse.tPose = 0;
      return 'foreuse';
    }
    // 2. case libre du bac : tige horizontale, à ±6 cm de la case
    const loc = this.racine.worldToLocal(c.clone());
    const axL = ax.clone().transformDirection(_m.copy(this.racine.matrixWorld).invert());
    if (Math.abs(axL.x) > Math.cos(10 * D2R)) {
      let best = null;
      this.cases.forEach((cs, i) => {
        if (cs.occupee) return;
        const d = Math.hypot(cs.pos.y - loc.y, cs.pos.z - loc.z) + Math.abs(cs.pos.x + this.decalTige - loc.x) * 0.25;
        const soutenue = !this.cases.some(o => !o.occupee && Math.abs(o.pos.z - cs.pos.z) < 0.07 && o.pos.y < cs.pos.y - 0.05);
        if (soutenue && d < 0.09 && (!best || d < best.d)) best = { i, d };
      });
      if (best) {
        const cs = this.cases[best.i]; this.n.bac.attach(t.obj);
        t.obj.position.copy(cs.pos); t.obj.quaternion.copy(cs.quat);
        cs.occupee = t.obj; t.cas = best.i; t.etat = 'bac';
        return 'bac';
      }
    }
    // 3. sinon : la tige tombe
    this.scene.attach(t.obj); t.etat = 'chute'; t.chute = { v: 0, t: 0, q0: t.obj.quaternion.clone(), y0: t.obj.position.y };
    return 'chute';
  }

  // Animations continues des tiges (chute, descente dans le trou)
  majTiges(dt, foreuse, actif) {
    for (const t of this.tiges) {
      if (t.etat === 'chute') {
        const o = t.obj; t.chute.v += 9.81 * dt; o.position.y -= t.chute.v * dt;
        // finit à plat sur le sol
        const ax = this.axeTige(o); const plat = new THREE.Vector3(ax.x, 0, ax.z);
        if (plat.lengthSq() < 1e-4) plat.set(1, 0, 0); plat.normalize();
        const qf = new THREE.Quaternion().setFromUnitVectors(VX, plat);
        const k = Math.min(1, (t.chute.t += dt) / 0.7);
        o.quaternion.slerp(qf, k * 0.35);
        const cy = this.centreTige(o).y;
        if (cy <= RAYON_TIGE + 0.005 && k >= 1) { o.quaternion.copy(qf); o.position.y += RAYON_TIGE - this.centreTige(o).y; t.etat = 'sol'; }
        else if (cy < RAYON_TIGE) { o.position.y += RAYON_TIGE - cy; t.chute.v *= 0.3; }
      }
    }
    // Foreuse : une fois la tige posée et le mât dégagé, le présentateur pivote la tige dans l'axe du mât,
    // puis la foreuse la descend dans le trou. Le berceau revient ensuite à plat, vide.
    const ft = foreuse.tige, bc = foreuse.berceau;
    if (ft && ft.etat === 'presentee' && actif) {
      const g = this.pointSerrage(new THREE.Vector3());
      if (g.distanceTo(foreuse.cible) > 0.7 && !this.tigeTenue) foreuse.tPose += dt; else foreuse.tPose = 0;
      if (foreuse.tPose > 1.5) { ft.etat = 'bascule'; return 'descente'; }
    }
    if (ft && ft.etat === 'bascule' && actif) {
      bc.rotation.z = Math.min(Math.PI / 2, bc.rotation.z + dt * 0.6);
      if (bc.rotation.z >= Math.PI / 2) { foreuse.groupe.attach(ft.obj); ft.etat = 'descente'; ft.y0 = ft.obj.position.y; }
    }
    if (ft && ft.etat === 'descente' && actif) {
      ft.obj.position.y -= dt * 0.35;
      if (ft.obj.position.y < ft.y0 - (FOREUSE.haut + this.longTige / 2 + 0.3)) { ft.etat = 'trou'; foreuse.tige = null; foreuse.livrees = (foreuse.livrees || 0) + 1; return 'trou'; }
    }
    if (!foreuse.tige && bc.rotation.z > 0 && actif) bc.rotation.z = Math.max(0, bc.rotation.z - dt * 0.6);
    return null;
  }
}

function distSeg(p, a, b) {
  _v.copy(b).sub(a); const l2 = _v.lengthSq();
  const t = Math.max(0, Math.min(1, _w.copy(p).sub(a).dot(_v) / l2));
  return _w.copy(a).addScaledVector(_v, t).distanceTo(p);
}
