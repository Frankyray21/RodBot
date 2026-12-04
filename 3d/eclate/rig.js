/* RodBot LP : articulations du modèle neuf (atelier 3D).
 * Les ensembles décrivent leurs articulations dans leurs métadonnées (userData) :
 *   joint / joints : { id, type: 'rot' | 'slide', pivot, axis, scale, drive, parent }
 *     pivot et axis dans le repère local du nœud qui les porte.
 *     rot : angle = valeur x scale (degrés). slide : déplacement = valeur x scale (mètres).
 *     map : [[valeur, quantité], ...] : table lue par interpolation à la place de la valeur
 *     (cinématique non linéaire, par exemple un axe dans une lumière), puis multipliée par scale.
 *     drive : canal qui pilote l'articulation (par défaut son id). Plusieurs articulations
 *     peuvent partager un canal (les deux mâchoires, les quatre stabilisateurs).
 *     parent : articulation porteuse (par défaut celle dont le nœud fait partie).
 *   rig : 'id' : le nœud suit l'articulation id (sinon il suit celle de son parent).
 *   cyl : { end, A, B, rod } : vérin. Le fût pivote autour de A pour viser B, qui suit
 *     l'articulation end ; le segment rod (kit.seg) coulisse pour garder la longueur.
 *   echain : { joint, n, L, xfe, xc, yl, R, z } sur la pièce d'une chaîne porte-câbles : ses maillons
 *     (segments « link », numérotés) sont replacés quand l'articulation coulissante joint avance ;
 *     le bout fixe est en xfe, la boucle (rayon R, centre en xc au repos) avance de la moitié.
 *   chainhose : { joint, x0, x1, yb, yt, xc, z, r } sur un segment de boyau qui passe dans la chaîne :
 *     son tube est recalculé (brin bas, boucle, brin haut) ; x0 est fixe, x1 suit l'articulation.
 * Au repos, toutes les articulations ont la rotation identité : leurs axes sont exprimés
 * dans le repère du monde, ce qui reste vrai dans le repère de leur articulation parente.
 * La vue éclatée n'utilise pas ce module : le rig réorganise l'arbre des nœuds.
 */
import * as THREE from 'three';

const DEG = Math.PI / 180;
/* Courses des canaux principaux (degrés, mètres, ou pour cent), comptées depuis la pose de repos du modèle
 * (flèche à l'horizontale, pince pendante, tige tenue en travers). Sources : pivotement 330° entre butées
 * (manuel opérateur 11.4.2) ; télescope 36 po (manuel de pièces) ; levage d'après un vérin de 8,5 po de course.
 * Poignet, rotation et inclinaison : estimations, à confirmer sur la machine. Le poignet monte assez pour tenir la tige
 * parallèle à un mât incliné à 62°, flèche à l'horizontale (manuel opérateur p. 59).
 * Rotation : actionneur rotatif à butées mécaniques (manuel opérateur p. 31, J5). Un tour complet est supposé : il en faut plus
 * de 220° pour prendre dans le même sens toutes les tiges du bac, et un plateau au sol peut être tourné autrement (11.6.4.1.1). */
export const COURSES = {
  turret: [-165, 165], arm: [-33, 71], tele: [0, 0.914], wrist: [-105, 75], tool: [-180, 180], tilt: [-20, 20],
  grip: [0, 100], jacks: [0, 100],
};
const isNode = (o) => o.userData && (o.userData.type === 'asm' || o.userData.type === 'part' || o.userData.type === 'seg');
const v3 = (a, d = [0, 0, 0]) => new THREE.Vector3(...(a || d));

/** Tube à géométrie réécrite à chaque pose : n points, repères transportés (pas de torsion). */
export function dynTube(n, radial, r) {
  const nv = n * (radial + 1), pos = new Float32Array(nv * 3), nor = new Float32Array(nv * 3), uv = new Float32Array(nv * 2), idx = [];
  for (let i = 0; i < n - 1; i++) for (let j = 0; j < radial; j++) { const a = i * (radial + 1) + j, b = a + radial + 1; idx.push(a, a + 1, b, b, a + 1, b + 1); }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); geo.setIndex(idx);
  const T = Array.from({ length: n }, () => new THREE.Vector3()), N = new THREE.Vector3(), B = new THREE.Vector3(), ax = new THREE.Vector3();
  function write(pts, radius = r) {
    for (let i = 0; i < n; i++) T[i].copy(pts[Math.min(n - 1, i + 1)]).sub(pts[Math.max(0, i - 1)]).normalize();
    if (Math.abs(T[0].y) > 0.9) N.set(1, 0, 0); else N.set(0, 1, 0);
    N.addScaledVector(T[0], -N.dot(T[0])).normalize();
    let len = 0;
    for (let i = 0; i < n; i++) {
      if (i > 0) {
        len += pts[i].distanceTo(pts[i - 1]);
        ax.crossVectors(T[i - 1], T[i]); const s = ax.length();
        if (s > 1e-7) N.applyAxisAngle(ax.divideScalar(s), Math.atan2(s, T[i - 1].dot(T[i])));
        N.addScaledVector(T[i], -N.dot(T[i])).normalize();
      }
      B.crossVectors(T[i], N);
      for (let j = 0; j <= radial; j++) {
        const a = j / radial * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), k = i * (radial + 1) + j;
        const nx = N.x * c + B.x * s, ny = N.y * c + B.y * s, nz = N.z * c + B.z * s;
        pos[3 * k] = pts[i].x + radius * nx; pos[3 * k + 1] = pts[i].y + radius * ny; pos[3 * k + 2] = pts[i].z + radius * nz;
        nor[3 * k] = nx; nor[3 * k + 1] = ny; nor[3 * k + 2] = nz;
        uv[2 * k] = len * 4; uv[2 * k + 1] = j / radial * Math.PI * 2 * radius * 4;
      }
    }
    geo.attributes.position.needsUpdate = true; geo.attributes.normal.needsUpdate = true; geo.attributes.uv.needsUpdate = true;
    geo.computeBoundingSphere();
  }
  return { geo, write };
}

export function buildRig(root) {
  root.updateMatrixWorld(true);
  const defs = new Map();      // id -> articulation
  const attach = [];           // [nœud, id] aux frontières d'articulation
  const cyls = [];
  const findSeg = (o, name) => { let hit = null; o.traverse(c => { if (!hit && c !== o && c.userData && c.userData.type === 'seg' && c.userData.seg === name) hit = c; }); return hit; };

  const walk = (o, cur) => {
    let mine = cur;
    const u = o.userData || {};
    if (isNode(o)) {
      const list = u.joints || (u.joint ? [u.joint] : []);
      let parent = u.rig || cur;
      for (const j of list) {
        const pivotW = o.localToWorld(v3(j.pivot));
        const axisW = v3(j.axis, [0, 1, 0]).transformDirection(o.matrixWorld);
        const prev = defs.get(j.id);
        const d = prev || { id: j.id, type: j.type || 'rot', pivotW, axisW, scale: j.scale ?? 1, map: j.map || null, drive: j.drive || j.id, parent: j.parent || parent || null, value: 0 };
        if (!prev) defs.set(j.id, d);
        parent = j.id;
      }
      if (u.rig) mine = u.rig; else if (list.length) mine = list[list.length - 1].id;
      if (u.cyl) {
        const id = 'cyl:' + (u.id || o.uuid);
        const A = o.localToWorld(v3(u.cyl.A)), B = o.localToWorld(v3(u.cyl.B));
        defs.set(id, { id, type: 'aim', pivotW: A, B0: B, end: u.cyl.end, parent: mine, rodName: u.cyl.rod || 'rod', node: o, value: 0 });
        mine = id;
      }
      if (mine !== cur) attach.push([o, mine]);
    }
    for (const c of o.children.slice()) walk(c, mine);
  };
  walk(root, null);

  // groupes d'articulation, parents d'abord
  const groups = new Map();
  const make = (id) => {
    if (groups.has(id)) return groups.get(id);
    const d = defs.get(id); if (!d) throw new Error('Articulation inconnue : ' + id);
    const parent = d.parent ? make(d.parent) : root;
    const g = new THREE.Group(); g.name = 'joint:' + id;
    parent.updateMatrixWorld(true);
    parent.add(g); g.position.copy(parent.worldToLocal(d.pivotW.clone()));
    g.updateMatrixWorld(true);
    d.group = g; d.rest = g.position.clone(); groups.set(id, g);
    return g;
  };
  for (const id of defs.keys()) make(id);
  for (const [o, id] of attach) groups.get(id).attach(o);
  root.updateMatrixWorld(true);

  // vérins : tige et point visé, au repos
  for (const d of defs.values()) {
    if (d.type !== 'aim') continue;
    const end = d.end ? groups.get(d.end) : root;
    if (!end) throw new Error('Articulation de bout de vérin inconnue : ' + d.end);
    d.endGroup = end; d.Bend = end.worldToLocal(d.B0.clone());
    d.dir0 = d.B0.clone().sub(d.pivotW); d.len0 = d.dir0.length(); d.dir0.normalize();
    d.rod = findSeg(d.node, d.rodName);
    if (d.rod) {
      d.rodRest = d.rod.position.clone();
      const inv = new THREE.Matrix4().copy(d.rod.parent.matrixWorld).invert();
      d.rodDir = d.dir0.clone().transformDirection(inv);
    }
    cyls.push(d);
  }

  // chaînes porte-câbles et boyaux qui y passent (coordonnées de repos, dans le repère de leur parent)
  const chains = [], chainHoses = [];
  root.traverse(o => {
    const u = o.userData || {};
    if (u.echain) {
      const links = [];
      o.traverse(c => { if (c.userData && c.userData.type === 'seg' && Number.isInteger(c.userData.link)) links[c.userData.link] = c; });
      chains.push({ ...u.echain, links, last: null });
    }
    if (u.chainhose) {
      const mesh = o.children.find(c => c.isMesh); if (!mesh) return;
      const tube = dynTube(21, 10, u.chainhose.r);
      mesh.geometry.dispose(); mesh.geometry = tube.geo; mesh.frustumCulled = false;
      chainHoses.push({ ...u.chainhose, tube, last: null, pts: Array.from({ length: 21 }, () => new THREE.Vector3()) });
    }
  });
  const slideOf = (id) => { const d = defs.get(id); return d ? amount(d) : 0; };
  function solveChains() {
    for (const c of chains) {
      const d = slideOf(c.joint); if (c.last !== null && Math.abs(d - c.last) < 1e-6) continue; c.last = d;
      const arc = Math.PI * c.R, xc = c.xc + d / 2, Llow = c.xfe - xc, yu = c.yl + 2 * c.R;
      for (let i = 0; i < c.links.length; i++) {
        const lk = c.links[i]; if (!lk) continue;
        let s = (i + 0.5) * c.L / c.n, x, y, a;
        if (s < Llow) { x = c.xfe - s; y = c.yl; a = Math.PI; }
        else if ((s -= Llow) < arc) { const ph = s / c.R; x = xc - c.R * Math.sin(ph); y = c.yl + c.R - c.R * Math.cos(ph); a = Math.PI - ph; }
        else { s -= arc; x = xc + s; y = yu; a = 0; }
        lk.position.set(x, y, c.z); lk.rotation.set(0, 0, a);
      }
    }
    for (const h of chainHoses) {
      const d = slideOf(h.joint); if (h.last !== null && Math.abs(d - h.last) < 1e-6) continue; h.last = d;
      const R = (h.yt - h.yb) / 2, yc = (h.yt + h.yb) / 2, xc = h.xc + d / 2, P = h.pts, n = P.length;
      P[0].set(h.x0, h.yb, h.z); P[1].set((h.x0 + xc) / 2, h.yb, h.z);
      for (let k = 0; k <= n - 5; k++) { const ph = k / (n - 5) * Math.PI; P[k + 2].set(xc - R * Math.sin(ph), yc - R * Math.cos(ph), h.z); }
      P[n - 2].set((xc + h.x1 + d) / 2, h.yt, h.z); P[n - 1].set(h.x1 + d, h.yt, h.z);
      h.tube.write(P);
    }
  }

  const byDrive = new Map();
  for (const d of defs.values()) if (d.type !== 'aim') { if (!byDrive.has(d.drive)) byDrive.set(d.drive, []); byDrive.get(d.drive).push(d); }
  const tmpA = new THREE.Vector3(), tmpB = new THREE.Vector3(), q = new THREE.Quaternion();

  function set(drive, value) {
    const list = byDrive.get(drive); if (!list) return false;
    for (const d of list) d.value = value;
    return true;
  }
  // quantité d'une articulation : sa valeur (ou sa table) multipliée par l'échelle
  const amount = (d) => {
    let v = d.value;
    if (d.map) {
      const t = d.map; let i = 1;
      while (i < t.length - 1 && v > t[i][0]) i++;
      const [x0, y0] = t[i - 1], [x1, y1] = t[i];
      v = y0 + (y1 - y0) * Math.min(1, Math.max(0, (v - x0) / (x1 - x0 || 1)));
    }
    return v * d.scale;
  };
  // une articulation rattachée à un autre parent (poste de l'opérateur du simulateur) : sa position de repos est relue dans ce parent.
  // À appeler au repos, avant toute pose, quand les deux repères ont la même orientation.
  function rebase(id) {
    const d = defs.get(id); if (!d || !d.group) return false;
    d.rest = d.group.position.clone(); return true;
  }
  // pilote une seule articulation par son id (les canaux partagés restent pilotés par set)
  function setJoint(id, value) {
    const d = defs.get(id); if (!d || d.type === 'aim') return false;
    d.value = value; return true;
  }
  // pose les articulations seulement : ni vérins, ni chaînes, ni matrices du monde (calculs rapides du simulateur)
  function pose() {
    for (const d of defs.values()) {
      if (d.type === 'rot') d.group.quaternion.setFromAxisAngle(d.axisW, amount(d) * DEG);
      else if (d.type === 'slide') d.group.position.copy(d.rest).addScaledVector(d.axisW, amount(d));
    }
  }
  // pose seulement les articulations nommées (commandes de la télécommande du simulateur, à chaque image) :
  // le reste du modèle garde la pose affichée
  function poseSeules(ids) {
    for (const id of ids) {
      const d = defs.get(id); if (!d || !d.group) continue;
      if (d.type === 'rot') d.group.quaternion.setFromAxisAngle(d.axisW, amount(d) * DEG);
      else if (d.type === 'slide') d.group.position.copy(d.rest).addScaledVector(d.axisW, amount(d));
    }
  }
  function update() {
    pose();
    root.updateMatrixWorld(true);
    solveChains();
    for (const d of cyls) {
      const g = d.group, par = g.parent;
      tmpB.copy(d.Bend); d.endGroup.localToWorld(tmpB); par.worldToLocal(tmpB);   // B dans le repère du parent
      tmpA.copy(tmpB).sub(g.position); const len = tmpA.length(); tmpA.normalize();
      g.quaternion.copy(q.setFromUnitVectors(d.dir0, tmpA));
      if (d.rod) d.rod.position.copy(d.rodRest).addScaledVector(d.rodDir, len - d.len0);
    }
    root.updateMatrixWorld(true);
  }
  return {
    set, setJoint, rebase, pose, poseSeules, update,
    group: (id) => defs.get(id)?.group || null,
    drives: () => [...byDrive.keys()],
    has: (drive) => byDrive.has(drive),
    get: (drive) => byDrive.get(drive)?.[0]?.value ?? 0,
    joints: () => [...defs.values()].map(d => ({ id: d.id, type: d.type, drive: d.drive, parent: d.parent })),
  };
}
