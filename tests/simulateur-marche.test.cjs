// Simulateur en marche, sans navigateur : le vrai modèle, la vraie foreuse et le vrai système de commande.
// Ici on fait jouer la machine et on regarde ce qu'elle fait (les autres essais lisent surtout le code).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');

const racine = path.join(__dirname, '..');
const module_ = f => import(pathToFileURL(path.join(racine, f)).href);

// Poses du mât qui présentent une tige, avant en haut, au point FOREUSE et 55 cm avant (point ATTENTE).
const FOREUSE = { slew: 90, epaule: 3.9566, tele: 0.63021, poignet: 38.0402, rot: 90, incl: -20 };
const ATTENTE = { slew: 90, epaule: 14.3292, tele: 0.16612, poignet: 29.7048, rot: 90, incl: -17.9661 };

let base = null;
async function charger() {
  if (base) return base;
  globalThis.localStorage = { m: {}, getItem(k) { return this.m[k] ?? null; }, setItem(k, v) { this.m[k] = String(v); }, removeItem(k) { delete this.m[k]; } };
  globalThis.window = globalThis;
  globalThis.location = { search: '', protocol: 'http:' };
  const { THREE } = await (await module_('outils/three-noeud.mjs')).charger();
  const { RodBot } = await module_('simulateur/js/machine.js');
  const { construireForeuse } = await module_('simulateur/js/env.js');
  const { Systeme } = await module_('simulateur/js/controle.js');
  const { R } = await module_('simulateur/js/remote.js');
  return (base = { THREE, RodBot, construireForeuse, Systeme, R });
}
/** Machine neuve, foreuse avec `trou` tiges déjà forées. */
async function monde(trou = 2) {
  const { THREE, RodBot, construireForeuse, Systeme, R } = await charger();
  const scene = new THREE.Scene(), rb = await RodBot.creer(scene), foreuse = construireForeuse(scene, null);
  rb.foreuse = foreuse;
  for (const t of rb.nouvellesTiges(trou)) foreuse.enfoncer(t);
  const evts = [], sys = new Systeme(rb, foreuse, { toast() {}, evt() {}, faute: c => evts.push(c) });
  const poser = j => { Object.assign(rb.j, j); rb.appliquer(); };
  const foreuseSeule = (s, fin = () => false) => {
    for (let i = 0; i < s * 30; i++) { const e = rb.majTiges(1 / 30, foreuse, true); if (e) evts.push(e); if (fin()) return true; }
    return false;
  };
  return { rb, foreuse, sys, R, evts, poser, foreuseSeule };
}

/** La tige `nom`, sortie de sa case, serrée par son centre dans le grappin. */
function tenir(rb, nom) {
  const { THREE } = base, tige = rb.tiges.find(x => x.nom === nom);
  if (tige.cas >= 0) rb.cases[tige.cas].occupee = null;
  rb.mach = rb.machCible = 0; rb.prendre(tige, 'pince', { decal: 0 }); tige.cale = null;
  tige.obj.position.set(0, -0.233, 0); tige.obj.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 0, 1));
  rb.appliquer();
  return tige;
}

test('scénario 4 : la tête remonte encore, le trajet vers FOREUSE dit d’attendre, puis part sans que le mât ait bougé', async () => {
  const { rb, foreuse, sys, poser } = await monde();
  sys.points.FOREUSE = { j: { ...FOREUSE } };
  sys.points.ATTENTE = { j: { ...ATTENTE } };
  sys.points.LIMSUP = { y: 3.2 };
  sys.points.LIMINF = { y: 0.3 };
  sys.destForeuse = 'FOREUSE';
  poser(ATTENTE);
  const haut = foreuse.sTete;
  assert.equal(foreuse.teteEnHaut, true, 'au départ, la tête est garée en haut');
  // fin de forage : la foreuse est revenue à « attente », la tête est encore en bas du mât
  foreuse.sTete = 0.75;
  assert.equal(foreuse.etat, 'attente');
  const cle = sys.clePlan('FOREUSE');
  const enRoute = sys.calculerPlan('FOREUSE');
  assert.equal(enRoute.refus, 't_traj_attendre', 'pas un reproche sur le point ATTENTE, qui est bon');
  foreuse.sTete = haut;
  assert.notEqual(sys.clePlan('FOREUSE'), cle, 'la tête arrivée en haut, le plan refusé est recalculé');
  const pret = sys.calculerPlan('FOREUSE');
  assert.equal(pret.refus, undefined);
  for (const k of Object.keys(FOREUSE)) assert.ok(Math.abs(pret.pts.at(-1)[k] - FOREUSE[k]) < 0.01, k);
});

test('scénario 7 : la tête ne reprend pas la dernière tige qu’elle vient de donner au grappin', async () => {
  const { rb, foreuse, evts, poser, foreuseSeule } = await monde(1);
  assert.equal(foreuse.tigesTrou(), 1);
  poser({ ...ATTENTE, epaule: 35, tele: 0 });
  foreuse.remonter(true);
  assert.ok(foreuseSeule(90, () => foreuse.etat === 'r_offre'), 'la tête présente la tige');
  const tige = foreuse.tige;
  poser(FOREUSE);
  rb.prendre(tige, 'pince');
  assert.equal(rb.tigeTenue, tige);
  assert.ok(foreuseSeule(20, () => evts.includes('liberee')), 'la tête lâche la tige');
  foreuseSeule(8);
  assert.equal(foreuse.etat, 'attente');
  assert.equal(foreuse.tige, null, 'la tête ne tient rien');
  assert.equal(rb.tigeTenue, tige);
  assert.ok(!evts.includes('arrachee') && !evts.includes('approche'), evts.join());
});

test('télécommande inclinée pendant l’appairage : 🆘 dit de la remettre à plat, pas de peser sur COMMENCER', async () => {
  const { sys, R } = await monde();
  sys.appaire = false; sys.teleOn = true; R.cle = true; R.au = false;
  for (const pret of [true, false]) {
    sys.hmiPret = pret;
    R.incline = true; assert.equal(sys.blocage().k, 'q_inclin_on', `IHM prête : ${pret}`);
    R.incline = false; assert.equal(sys.blocage().k, 'q_appairer', `IHM prête : ${pret}`);
  }
});

test('après la remontée (scénario 7), les scénarios sans tige à prendre ne font plus présenter de tige par la foreuse', async () => {
  const { rb, foreuse, sys, evts, poser, foreuseSeule } = await monde(2);
  const { SCENARIOS } = await module_('simulateur/js/scenarios.js');
  poser({ ...ATTENTE, epaule: 35, tele: 0 });
  for (const id of ['s5', 's8', 's9', 's10']) {
    foreuse.remonter(true);
    assert.ok(foreuseSeule(120, () => foreuse.etat === 'r_offre'), 'la tête présente une tige');
    evts.length = 0;
    const c = { rb, sys, foreuse, f: {}, panneVoulue: 'cle', defautVoulu: 'aucun' };
    SCENARIOS.find(s => s.id === id).init(c);
    foreuseSeule(60);
    assert.ok(!evts.includes('offerte'), id + ' : ' + evts.join());
    assert.equal(foreuse.etat, 'attente', id + ' : la tige est revissée, la tête est rangée');
    assert.equal(foreuse.tigesTrou(), 2, id + ' : aucune tige perdue');
  }
});

test('chronomètre et fautes : à l’horloge de la simulation, arrêtée quand la page est cachée', async t => {
  const { rb, foreuse, sys } = await monde(2);
  const { SCENARIOS, Evaluation } = await module_('simulateur/js/scenarios.js');
  const ev = new Evaluation({ f: {}, rb, sys, foreuse }, { toast() {}, mission() {}, majEtapes() {}, majFautes() {} });
  let reel = 1000; t.mock.method(performance, 'now', () => reel);
  sys.temps = 500;   // séance déjà commencée : un scénario repart de zéro
  ev.demarrer(SCENARIOS.find(s => s.id === 's1'));
  sys.temps += 30; reel += 30000;
  ev.faute('f_mur'); sys.temps += 2; ev.faute('f_mur');
  assert.equal(ev.fautes.length, 1, 'même contact : une seule faute en 4 s');
  reel += 600000;   // page cachée 10 minutes (appel, écran éteint) : la machine ne bouge pas, le temps non plus
  ev.faute('f_mur');
  assert.equal(ev.fautes.length, 1, 'la page cachée ne fait pas compter la même faute deux fois');
  assert.ok(Math.abs(ev.duree - 32) < 1e-6 && Math.abs(ev.note().temps - 32) < 1e-6, 'temps du résultat : ' + ev.note().temps);
  sys.temps += 4; ev.faute('f_mur');
  assert.deepEqual(ev.fautes.map(f => Math.round(f.s)), [30, 36], 'moment des fautes');
  // l'affichage lit la même horloge
  assert.match(require('node:fs').readFileSync(path.join(racine, 'simulateur/js/main.js'), 'utf8'), /\$\('m-temps'\)\.textContent = fmt\(evalu\.duree\);/);
});

test('la tête de la foreuse attend au lieu de traverser le grappin ou sa tige, en montant comme en descendant', async () => {
  const { rb, foreuse, evts, poser, foreuseSeule } = await monde(2);
  tenir(rb, 'TIGE_10'); poser(FOREUSE);
  // surveillé à chaque pas : la tête ne touche jamais la machine
  const sansContact = (s, fin = () => false) => foreuseSeule(s, () => { assert.equal(rb.collision(), null, 'contact, tête à ' + foreuse.sTete.toFixed(2)); return fin(); });
  // elle vient de forer : tête en bas ; la tige tenue est au-dessus d'elle, dans le mât, sans la toucher
  for (const p of [{ slew: 90, epaule: 24, tele: 0.4, poignet: -20, rot: 90, incl: 0 }, { slew: 90, epaule: 20, tele: 0.9, poignet: 20, rot: 90, incl: 0 }]) {
    foreuse.etat = 'attente'; foreuse.sTete = foreuse.tete.position.y = 0.48; foreuse.tAide = -99; evts.length = 0; poser(p);
    sansContact(8);
    assert.ok(foreuse.sTete < 0.5, 'la tête attend en bas : ' + foreuse.sTete.toFixed(2));
    assert.ok(evts.includes('aide') && foreuse.aide.k === 'a_tete_voie', 'on dit pourquoi : ' + evts.join());
    poser(ATTENTE);
    assert.ok(sansContact(6, () => foreuse.teteEnHaut), 'grappin écarté : la tête remonte');
  }
  // livraison, puis le grappin revient à côté du mât pendant le forage
  poser(FOREUSE); assert.ok(foreuseSeule(20, () => foreuse.etat === 'tient'), 'tige prise');
  rb.mach = rb.machCible = 1; rb.relacher(); assert.equal(foreuse.etat, 'degage');
  const aCote = { ...FOREUSE, slew: 100 };
  poser(aCote); sansContact(5); assert.equal(foreuse.etat, 'degage', 'le grappin est encore dans son chemin : elle ne descend pas');
  poser(ATTENTE); assert.ok(sansContact(20, () => foreuse.etat === 'forage' && foreuse.sTete < 2.2), 'forage');
  poser(aCote); evts.length = 0; const s = foreuse.sTete; sansContact(8);
  assert.ok(Math.abs(foreuse.sTete - s) < 1e-9 && evts.includes('aide'), 'le forage attend');
  poser(ATTENTE); assert.ok(sansContact(30, () => foreuse.etat === 'attente' && foreuse.teteEnHaut), 'le forage reprend et finit');
  assert.equal(foreuse.tigesTrou(), 3);
});
