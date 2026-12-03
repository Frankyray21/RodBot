// Export Unreal : le GLB articulé d'un sous-ensemble du modèle (grue et boyaux) a la structure attendue,
// et le lecteur glTF de three.js y retrouve les poses du rig (option --verifier de l'outil).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const racine = path.join(__dirname, '..');
const dossier = fs.mkdtempSync(path.join(os.tmpdir(), 'rodbot-export-'));
test.after(() => fs.rmSync(dossier, { recursive: true, force: true }));

// un seul export pour tous les essais (environ 1,5 s)
const sortie = spawnSync(process.execPath, [path.join(racine, 'outils/export-unreal.mjs'),
  '--ensembles', 'crane,hoses', '--verifier', '--silence', '--sortie', dossier, '--nom', 'essai'], { encoding: 'utf8', timeout: 120000 });

/** Lecteur GLB minimal, indépendant de outils/glb.mjs. */
function lireGLB(fichier) {
  const b = fs.readFileSync(fichier);
  assert.equal(b.readUInt32LE(0), 0x46546C67, 'en-tête « glTF »');
  assert.equal(b.readUInt32LE(4), 2, 'version 2');
  assert.equal(b.readUInt32LE(8), b.length, 'longueur annoncée');
  const lj = b.readUInt32LE(12);
  assert.equal(b.readUInt32LE(16), 0x4E4F534A, 'bloc JSON en premier');
  const lb = b.readUInt32LE(20 + lj);
  assert.equal(b.readUInt32LE(24 + lj), 0x004E4942, 'bloc binaire en second');
  assert.equal(28 + lj + lb, b.length, 'deux blocs, rien après');
  return { json: JSON.parse(b.toString('utf8', 20, 20 + lj)), bin: b.subarray(28 + lj, 28 + lj + lb) };
}
const glb = () => lireGLB(path.join(dossier, 'essai.glb'));
const fiche = () => JSON.parse(fs.readFileSync(path.join(dossier, 'essai.json'), 'utf8'));
const octets = (J, i) => { const a = J.accessors[i], v = J.bufferViews[a.bufferView]; return { a, debut: (v.byteOffset || 0) + (a.byteOffset || 0) }; };

test('l’export se termine sans erreur et écrit le GLB et sa fiche', () => {
  assert.equal(sortie.error, undefined);
  assert.equal(sortie.status, 0, sortie.stderr || sortie.stdout);
  assert.equal(sortie.stderr.trim(), '');
  assert.ok(fs.existsSync(path.join(dossier, 'essai.glb')));
  assert.ok(fs.existsSync(path.join(dossier, 'essai.json')));
});

test('le fichier est un GLB 2.0 à une seule armature, sans échelle', () => {
  const { json: J, bin } = glb();
  assert.equal(J.asset.version, '2.0');
  assert.equal(J.buffers.length, 1);
  assert.equal(J.buffers[0].byteLength, bin.length);
  assert.equal(J.skins.length, 1);
  assert.equal(J.meshes.length, 1);
  const peau = J.skins[0], noms = peau.joints.map(j => J.nodes[j].name);
  assert.equal(J.nodes[peau.skeleton].name, 'rodbot');
  assert.equal(new Set(noms.map(n => n.toLowerCase())).size, noms.length, 'noms d’os uniques');
  for (const n of noms) assert.match(n, /^[A-Za-z0-9_]+$/);
  for (const n of ['turret', 'arm', 'tele', 'cyl_crane_lift_1', 'cyl_crane_lift_1_rod', 'cyl_crane_lift_2_rod', 'cyl_crane_tele_rod',
    'chaine_00', 'chaine_28', 'chaine_brin_bas', 'chaine_boucle', 'chaine_brin_haut']) assert.ok(noms.includes(n), 'os ' + n);
  assert.equal(noms.filter(n => /^chaine_\d\d$/.test(n)).length, 29, 'un os par maillon de la chaîne');
  for (const n of J.nodes) { assert.equal(n.scale, undefined, 'aucune échelle : ' + n.name); assert.equal(n.matrix, undefined); }
  // chaque os a pour parent un os, sauf la racine ; le maillage est à part, au premier niveau
  const parent = new Map(); J.nodes.forEach((n, i) => (n.children || []).forEach(c => parent.set(c, i)));
  for (const j of peau.joints) if (j !== peau.skeleton) assert.ok(peau.joints.includes(parent.get(j)), J.nodes[j].name);
  const maillage = J.nodes.findIndex(n => n.mesh === 0);
  assert.equal(J.nodes[maillage].skin, 0);
  assert.deepEqual([...J.scenes[J.scene].nodes].sort((a, b) => a - b), [peau.skeleton, maillage].sort((a, b) => a - b));
  assert.equal(J.accessors[peau.inverseBindMatrices].count, peau.joints.length);
});

test('une primitive par matériau, chaque sommet lié à un seul os', () => {
  const { json: J, bin } = glb();
  const prims = J.meshes[0].primitives, nomsMat = J.materials.map(m => m.name);
  assert.equal(prims.length, J.materials.length);
  assert.deepEqual(prims.map(p => p.material), J.materials.map((_, i) => i));
  assert.equal(new Set(nomsMat).size, nomsMat.length, 'noms de matériaux uniques');
  for (const n of ['red', 'zinc', 'hose']) assert.ok(nomsMat.includes(n), 'matériau ' + n);
  for (const m of J.materials) { assert.equal(m.pbrMetallicRoughness.baseColorFactor.length, 4); assert.equal(m.pbrMetallicRoughness.baseColorTexture, undefined); }
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  let sommets = 0, triangles = 0;
  for (const p of prims) {
    assert.deepEqual(Object.keys(p.attributes).sort(), ['JOINTS_0', 'NORMAL', 'POSITION', 'TEXCOORD_0', 'WEIGHTS_0']);
    const pos = J.accessors[p.attributes.POSITION], n = pos.count;
    for (const k of Object.keys(p.attributes)) assert.equal(J.accessors[p.attributes[k]].count, n);
    for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], pos.min[c]); max[c] = Math.max(max[c], pos.max[c]); }
    assert.equal(J.accessors[p.attributes.JOINTS_0].componentType, 5121, 'os en octets (256 os ou moins)');
    assert.equal(J.accessors[p.indices].componentType, 5125, 'indices sur 32 bits');
    assert.equal(J.accessors[p.indices].count % 3, 0);
    const os4 = octets(J, p.attributes.JOINTS_0), poids = octets(J, p.attributes.WEIGHTS_0);
    for (let i = 0; i < n; i++) {
      assert.ok(bin[os4.debut + 4 * i] < J.skins[0].joints.length);
      if (bin.readFloatLE(poids.debut + 16 * i) !== 1 || bin.readFloatLE(poids.debut + 16 * i + 4) !== 0) assert.fail('poids différent de [1, 0, 0, 0]');
    }
    sommets += n; triangles += J.accessors[p.indices].count / 3;
  }
  // mètres, Y vers le haut : la grue fait entre 1 et 5 m de long et monte à 2 m environ
  assert.ok(max[0] - min[0] > 1 && max[0] - min[0] < 5, 'longueur en mètres');
  assert.ok(max[1] > 1.5 && max[1] < 3, 'hauteur en mètres');
  const f = fiche();
  assert.equal(f.statistiques.sommets, sommets);
  assert.equal(f.statistiques.triangles, triangles);
});

test('une action par canal : balayage à 30 images par seconde, sans échelle', () => {
  const { json: J, bin } = glb(), f = fiche();
  const durees = { turret: 20, arm: 8, tele: 6 };
  assert.deepEqual(J.animations.map(a => a.name), Object.keys(durees));
  for (const an of J.animations) {
    const t = J.accessors[an.samplers[0].input];
    assert.equal(t.count, durees[an.name] * 30 + 1, an.name);
    assert.equal(t.min[0], 0);
    assert.ok(Math.abs(t.max[0] - durees[an.name]) < 1e-6);
    for (const c of an.channels) {
      assert.ok(J.skins[0].joints.includes(c.target.node));
      assert.ok(c.target.path === 'translation' || c.target.path === 'rotation', c.target.path);
      assert.equal(J.accessors[an.samplers[c.sampler].output].count, t.count);
      if (c.target.path !== 'rotation') continue;
      // quaternions unitaires et continus : aucun saut de signe, à partir de la rotation de repos de l'os
      const debut = octets(J, an.samplers[c.sampler].output).debut;
      let prec = J.nodes[c.target.node].rotation || [0, 0, 0, 1];
      for (let i = 0; i < t.count; i++) {
        const q = [0, 1, 2, 3].map(k => bin.readFloatLE(debut + 16 * i + 4 * k));
        if (Math.abs(Math.hypot(...q) - 1) > 1e-5) assert.fail(`quaternion non unitaire : ${an.name}, ${J.nodes[c.target.node].name}, image ${i}`);
        if (q[0] * prec[0] + q[1] * prec[1] + q[2] * prec[2] + q[3] * prec[3] < 0) assert.fail(`saut de signe : ${an.name}, ${J.nodes[c.target.node].name}, image ${i}`);
        prec = q;
      }
    }
    const fa = f.actions.find(a => a.nom === an.name);
    assert.equal(fa.imagesParSeconde, 30);
    assert.equal(fa.duree, durees[an.name]);
    assert.deepEqual([fa.de, fa.a], f.courses[fa.canal]);
    const cibles = new Set(an.channels.map(c => J.nodes[c.target.node].name));
    assert.deepEqual([...cibles].sort(), [...fa.os].sort());
  }
  const parNom = Object.fromEntries(f.actions.map(a => [a.nom, a.os]));
  assert.deepEqual(parNom.turret, ['turret']);
  assert.ok(parNom.arm.includes('arm') && parNom.arm.includes('cyl_crane_lift_1') && parNom.arm.includes('cyl_crane_lift_1_rod'));
  assert.ok(parNom.tele.includes('tele') && parNom.tele.includes('chaine_boucle') && parNom.tele.includes('chaine_14'));
});

test('la fiche donne les os, la vérification et les limites connues', () => {
  const { json: J } = glb(), f = fiche();
  assert.equal(f.fichier, 'essai.glb');
  assert.equal(f.statistiques.os, J.skins[0].joints.length);
  assert.deepEqual(f.os.map(b => b.nom), J.skins[0].joints.map(j => J.nodes[j].name));
  assert.equal(f.os[0].parent, null);
  assert.equal(f.os.find(b => b.nom === 'cyl_crane_lift_1_rod').parent, 'cyl_crane_lift_1');
  assert.equal(f.os.find(b => b.nom === 'tele').parent, 'arm');
  // preuve de bout en bout : lecteur glTF de three.js contre le rig, écart sous 1 mm (5 mm sur les boyaux de la chaîne)
  assert.ok(f.verification.echantillons > 500);
  assert.ok(f.verification.ecartMaxMm < 1, 'écart ' + f.verification.ecartMaxMm + ' mm');
  assert.ok(f.verification.ecartMaxBoyauxMm < 5);
  assert.equal(f.boyauxChaine.length, 8);
  for (const b of f.boyauxChaine) assert.ok(b.ecartLineaireMm < 1, 'boyau ' + b.piece);
  assert.ok(f.limites.some(l => /texture/i.test(l)));
  assert.ok(f.limites.some(l => /hose-mast/.test(l)));
});
