/* RodBot LP : écriture, relecture et contrôle d'un fichier glTF binaire (GLB 2.0).
 * Aucune dépendance. Utilisé par export-unreal.mjs.
 */
import fs from 'node:fs';

export const GL = { BYTE: 5120, UBYTE: 5121, SHORT: 5122, USHORT: 5123, UINT: 5125, FLOAT: 5126, TABLEAU: 34962, INDICES: 34963 };
const NB = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 };
const TAILLE = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 };
const CLASSE = { 5120: Int8Array, 5121: Uint8Array, 5122: Int16Array, 5123: Uint16Array, 5125: Uint32Array, 5126: Float32Array };
const typeDe = (a) => {
  for (const [k, C] of Object.entries(CLASSE)) if (a instanceof C) return +k;
  throw new Error('Tableau typé non pris en charge');
};

export class EcrivainGLB {
  constructor(generateur = 'RodBot LP') {
    this.json = {
      asset: { version: '2.0', generator: generateur }, scene: 0, scenes: [{ nodes: [] }],
      nodes: [], meshes: [], materials: [], skins: [], animations: [], accessors: [], bufferViews: [], buffers: [{ byteLength: 0 }],
    };
    this.blocs = []; this.taille = 0;
  }
  /** Ajoute un tableau typé au tampon binaire (aligné sur 4 octets) et renvoie l'indice de son accesseur.
   *  type : 'SCALAR' | 'VEC2' | 'VEC3' | 'VEC4' | 'MAT4'. cible : GL.TABLEAU (sommets) ou GL.INDICES. */
  accesseur(tableau, type, { cible = null, bornes = false, normalise = false } = {}) {
    const comp = typeDe(tableau), n = NB[type];
    if (!n || tableau.length % n) throw new Error(`Accesseur ${type} : longueur ${tableau.length} invalide`);
    const reste = this.taille % 4;
    if (reste) { this.blocs.push(new Uint8Array(4 - reste)); this.taille += 4 - reste; }
    const octets = new Uint8Array(tableau.buffer, tableau.byteOffset, tableau.byteLength);
    const vue = { buffer: 0, byteOffset: this.taille, byteLength: octets.byteLength };
    if (cible) vue.target = cible;
    this.blocs.push(octets); this.taille += octets.byteLength;
    this.json.bufferViews.push(vue);
    const acc = { bufferView: this.json.bufferViews.length - 1, componentType: comp, count: tableau.length / n, type };
    if (normalise) acc.normalized = true;
    if (bornes) {
      const min = new Array(n).fill(Infinity), max = new Array(n).fill(-Infinity);
      for (let i = 0; i < tableau.length; i++) { const k = i % n, v = tableau[i]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
      acc.min = min; acc.max = max;
    }
    this.json.accessors.push(acc);
    return this.json.accessors.length - 1;
  }
  /** Écrit le fichier (par blocs : le tampon peut dépasser 100 Mo). Renvoie la taille en octets. */
  ecrire(chemin) {
    const json = this.json;
    for (const k of Object.keys(json)) if (Array.isArray(json[k]) && !json[k].length) delete json[k];   // glTF interdit les tableaux vides
    const finBin = (4 - this.taille % 4) % 4;
    json.buffers[0].byteLength = this.taille + finBin;
    let texte = Buffer.from(JSON.stringify(json), 'utf8');
    const finJson = (4 - texte.length % 4) % 4;
    if (finJson) texte = Buffer.concat([texte, Buffer.alloc(finJson, 0x20)]);
    const total = 12 + 8 + texte.length + 8 + this.taille + finBin;
    const tete = Buffer.alloc(20);
    tete.writeUInt32LE(0x46546C67, 0); tete.writeUInt32LE(2, 4); tete.writeUInt32LE(total, 8);
    tete.writeUInt32LE(texte.length, 12); tete.writeUInt32LE(0x4E4F534A, 16);
    const teteBin = Buffer.alloc(8);
    teteBin.writeUInt32LE(this.taille + finBin, 0); teteBin.writeUInt32LE(0x004E4942, 4);
    const f = fs.openSync(chemin, 'w');
    try {
      fs.writeSync(f, tete); fs.writeSync(f, texte); fs.writeSync(f, teteBin);
      for (const b of this.blocs) fs.writeSync(f, b);
      if (finBin) fs.writeSync(f, Buffer.alloc(finBin));
    } finally { fs.closeSync(f); }
    return total;
  }
}

/** Relit un GLB : renvoie { json, bin } (bin : Uint8Array du bloc binaire). */
export function lireGLB(tampon) {
  const b = Buffer.isBuffer(tampon) ? tampon : Buffer.from(tampon);
  if (b.length < 20 || b.readUInt32LE(0) !== 0x46546C67) throw new Error('GLB : en-tête « glTF » absent');
  if (b.readUInt32LE(4) !== 2) throw new Error('GLB : version ' + b.readUInt32LE(4) + ' (attendu 2)');
  const total = b.readUInt32LE(8);
  if (total !== b.length) throw new Error(`GLB : longueur annoncée ${total}, fichier de ${b.length} octets`);
  let p = 12, json = null, bin = null;
  while (p + 8 <= b.length) {
    const lon = b.readUInt32LE(p), type = b.readUInt32LE(p + 4); p += 8;
    if (type === 0x4E4F534A) json = JSON.parse(b.toString('utf8', p, p + lon));
    else if (type === 0x004E4942) bin = new Uint8Array(b.buffer, b.byteOffset + p, lon);
    p += lon;
  }
  if (!json) throw new Error('GLB : bloc JSON absent');
  return { json, bin };
}

/** Données d'un accesseur, en tableau typé (copie si le décalage n'est pas aligné). */
export function lireAccesseur(json, bin, i) {
  const a = json.accessors[i], v = json.bufferViews[a.bufferView], C = CLASSE[a.componentType], n = NB[a.type] * a.count;
  const debut = bin.byteOffset + (v.byteOffset || 0) + (a.byteOffset || 0);
  if (debut % C.BYTES_PER_ELEMENT === 0) return new C(bin.buffer, debut, n);
  return new C(bin.buffer.slice(debut, debut + n * C.BYTES_PER_ELEMENT));
}

/** Contrôle de structure. Renvoie { erreurs: [...], resume: {...} }. */
export function verifierGLB(json, bin) {
  const E = [], err = (m) => { if (E.length < 60) E.push(m); };
  const A = json.accessors || [], V = json.bufferViews || [], N = json.nodes || [];
  if (!json.asset || json.asset.version !== '2.0') err('asset.version doit valoir "2.0"');
  if (!json.buffers || json.buffers.length !== 1) err('un seul tampon attendu');
  else if (json.buffers[0].byteLength !== bin.byteLength) err(`tampon : ${json.buffers[0].byteLength} octets annoncés, ${bin.byteLength} lus`);
  V.forEach((v, i) => { if ((v.byteOffset || 0) + v.byteLength > bin.byteLength) err(`vue ${i} hors du tampon`); if ((v.byteOffset || 0) % 4) err(`vue ${i} non alignée sur 4 octets`); });
  A.forEach((a, i) => {
    const v = V[a.bufferView]; if (!v) return err(`accesseur ${i} sans vue`);
    const besoin = a.count * NB[a.type] * TAILLE[a.componentType];
    if ((a.byteOffset || 0) + besoin > v.byteLength) err(`accesseur ${i} plus grand que sa vue`);
  });
  const lire = (i) => lireAccesseur(json, bin, i);
  let sommets = 0, triangles = 0;
  const nbOs = json.skins && json.skins[0] ? json.skins[0].joints.length : 0;
  (json.meshes || []).forEach((m, mi) => m.primitives.forEach((p, pi) => {
    const ou = `maillage ${mi}, primitive ${pi}`, at = p.attributes;
    for (const k of ['POSITION', 'NORMAL', 'TEXCOORD_0', 'JOINTS_0', 'WEIGHTS_0']) if (at[k] === undefined) err(`${ou} : attribut ${k} absent`);
    if (at.POSITION === undefined) return;
    const pos = A[at.POSITION], n = pos.count; sommets += n;
    for (const k of Object.keys(at)) if (A[at[k]].count !== n) err(`${ou} : ${k} compte ${A[at[k]].count} valeurs pour ${n} sommets`);
    if (!pos.min || !pos.max) err(`${ou} : POSITION sans min/max`);
    else {
      const d = lire(at.POSITION), mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
      for (let i = 0; i < d.length; i++) { const v = d[i], k = i % 3; if (!Number.isFinite(v)) { err(`${ou} : position non finie`); break; } if (v < mn[k]) mn[k] = v; if (v > mx[k]) mx[k] = v; }
      for (let k = 0; k < 3; k++) if (Math.abs(mn[k] - pos.min[k]) > 1e-6 || Math.abs(mx[k] - pos.max[k]) > 1e-6) err(`${ou} : min/max de POSITION faux`);
    }
    if (at.NORMAL !== undefined) {
      const d = lire(at.NORMAL); let mauvais = 0;
      for (let i = 0; i < d.length; i += 3) { const l = Math.hypot(d[i], d[i + 1], d[i + 2]); if (!(Math.abs(l - 1) < 1e-3)) mauvais++; }
      if (mauvais) err(`${ou} : ${mauvais} normales non unitaires`);
    }
    if (at.JOINTS_0 !== undefined) {
      const d = lire(at.JOINTS_0); let mx = 0; for (let i = 0; i < d.length; i++) if (d[i] > mx) mx = d[i];
      if (mx >= nbOs) err(`${ou} : indice d'os ${mx} pour ${nbOs} os`);
    }
    if (at.WEIGHTS_0 !== undefined) {
      const d = lire(at.WEIGHTS_0), norme = A[at.WEIGHTS_0].normalized ? (A[at.WEIGHTS_0].componentType === GL.UBYTE ? 255 : 65535) : 1; let mauvais = 0;
      for (let i = 0; i < d.length; i += 4) if (Math.abs((d[i] + d[i + 1] + d[i + 2] + d[i + 3]) / norme - 1) > 1e-4) mauvais++;
      if (mauvais) err(`${ou} : ${mauvais} sommets dont les poids ne font pas 1`);
    }
    if (p.indices === undefined) err(`${ou} : indices absents`);
    else {
      const d = lire(p.indices); let mx = 0; for (let i = 0; i < d.length; i++) if (d[i] > mx) mx = d[i];
      if (mx >= n) err(`${ou} : indice ${mx} pour ${n} sommets`);
      if (d.length % 3) err(`${ou} : nombre d'indices non multiple de 3`);
      triangles += d.length / 3;
    }
    if (p.material === undefined || !(json.materials || [])[p.material]) err(`${ou} : matériau absent`);
  }));
  // armature : un seul squelette, tous les os descendent de la racine, noms ASCII uniques
  const parent = new Array(N.length).fill(-1);
  N.forEach((n, i) => (n.children || []).forEach(c => { if (parent[c] !== -1) err(`nœud ${c} : deux parents`); parent[c] = i; }));
  const peau = (json.skins || [])[0];
  if (!peau) err('armature (skin) absente');
  else {
    if ((json.skins || []).length !== 1) err('une seule armature attendue');
    const noms = new Set(), dans = new Set(peau.joints);
    for (const j of peau.joints) {
      const nom = N[j].name || '';
      if (!/^[A-Za-z0-9_]+$/.test(nom)) err(`os « ${nom} » : nom non ASCII`);
      if (noms.has(nom)) err(`os « ${nom} » en double`); noms.add(nom);
      if (j !== peau.skeleton && !dans.has(parent[j])) err(`os « ${nom} » : son parent n'est pas un os`);
      if (N[j].scale && N[j].scale.some(s => Math.abs(s - 1) > 1e-6)) err(`os « ${nom} » : échelle différente de 1`);
      if (N[j].rotation && Math.abs(Math.hypot(...N[j].rotation) - 1) > 1e-5) err(`os « ${nom} » : rotation non unitaire`);
    }
    if (peau.skeleton === undefined || parent[peau.skeleton] !== -1) err('la racine de l\'armature doit être un nœud de premier niveau');
    if (A[peau.inverseBindMatrices].count !== peau.joints.length) err('matrices de liaison : compte différent du nombre d\'os');
  }
  const dansPeau = new Set(peau ? peau.joints : []);
  (json.animations || []).forEach((an) => {
    if (!/^[A-Za-z0-9_]+$/.test(an.name || '')) err(`action « ${an.name} » : nom non ASCII`);
    an.samplers.forEach((s, si) => {
      const t = lire(s.input), o = A[s.output];
      for (let i = 1; i < t.length; i++) if (!(t[i] > t[i - 1])) { err(`action ${an.name}, piste ${si} : temps non croissants`); break; }
      if (o.count !== t.length) err(`action ${an.name}, piste ${si} : ${o.count} valeurs pour ${t.length} temps`);
      if (!A[s.input].min || !A[s.input].max) err(`action ${an.name}, piste ${si} : temps sans min/max`);
    });
    an.channels.forEach((c) => {
      if (!dansPeau.has(c.target.node)) err(`action ${an.name} : piste sur un nœud qui n'est pas un os`);
      if (c.target.path === 'scale') err(`action ${an.name} : échelle animée`);
      const o = A[an.samplers[c.sampler].output];
      if (c.target.path === 'rotation') {
        if (o.type !== 'VEC4') err(`action ${an.name} : rotation qui n'est pas un quaternion`);
        const d = lire(an.samplers[c.sampler].output);
        for (let i = 0; i < d.length; i += 4) {
          if (Math.abs(Math.hypot(d[i], d[i + 1], d[i + 2], d[i + 3]) - 1) > 1e-4) { err(`action ${an.name} : quaternion non unitaire`); break; }
          if (i && d[i] * d[i - 4] + d[i + 1] * d[i - 3] + d[i + 2] * d[i - 2] + d[i + 3] * d[i - 1] < 0) { err(`action ${an.name} : saut de signe d'un quaternion`); break; }
        }
      }
    });
  });
  return { erreurs: E, resume: { sommets, triangles, os: nbOs, actions: (json.animations || []).map(a => a.name), materiaux: (json.materials || []).length } };
}
