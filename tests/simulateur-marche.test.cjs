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

test('scénario 7 : grappin un peu de côté, on le ferme sans bouger le mât : la tige ne bouge pas et la tête la lâche ; trop de côté, on dit de centrer', async () => {
  const { rb, foreuse, sys, R, evts, poser } = await monde(2), { THREE } = base, dits = [];
  sys.bus = { toast: m => dits.push(m), evt() {}, faute: c => evts.push(c) };
  const { t } = await module_('simulateur/js/i18n.js'), centre = o => rb.centreTige(o.obj, new THREE.Vector3());
  const pas = (s, fin = () => false) => { for (let i = 0; i < s * 30; i++) { sys.pas(1 / 30, { j: {}, mach: 0 }); const e = rb.majTiges(1 / 30, foreuse, true); sys.evenementsMachine(); if (e) evts.push(e); if (fin()) return true; } return false; };
  sys.pretDirect(); R.evts.push({ t: 'mode', mode: 'DIRECT' }); poser({ ...ATTENTE, epaule: 35, tele: 0 }); foreuse.remonter(true);
  // degrés de pivot à côté de l'axe : 0,8° et 1° font 3,5 et 4,4 cm ; à 1,4° (6,2 cm) les mâchoires butent. arrive : mât posé là, grappin ouvert
  const arriver = ds => {
    poser({ ...ATTENTE, epaule: 35, tele: 0 }); rb.mach = rb.machCible = 1; rb.appliquer(); assert.ok(pas(120, () => foreuse.etat === 'r_offre'), 'la tête présente une tige'); pas(1);
    // il avance jusqu'à toucher la tige, puis s'arrête juste avant
    const a = k => poser(Object.fromEntries(Object.keys(FOREUSE).map(j => [j, ATTENTE[j] + (FOREUSE[j] + (j === 'slew' ? ds : 0) - ATTENTE[j]) * k / 300])));
    let k = 0; while (k < 300 && !rb.collision()) a(++k); a(k - 1); assert.equal(rb.collision(), null);
    evts.length = dits.length = 0; return foreuse.tige;
  };
  const fermer = () => { R.pince = true; R.js2 = -1; pas(1.4); R.pince = false; R.js2 = 0; };
  const finir = o => { rb.tigeTenue = null; rb.tenuePar = null; o.cale = null; rb.ranger(o, { i: rb.cases.findIndex(c => !c.occupee), x: rb.cases[0].x, sens: 1 }); };
  for (const [ds, aimant] of [[0.8, 'bas'], [-1, 'haut']]) {
    const o = arriver(ds), c0 = centre(o); R.aimant = aimant;
    fermer(); assert.equal(rb.tenuePar, 'pince', ds + '°'); assert.ok(Math.abs(rb.flex) > 0.2, 'la pince a cédé pour se centrer');
    pas(1); assert.ok(centre(o).distanceTo(c0) < 0.002, ds + '° : la tige a bougé de ' + (centre(o).distanceTo(c0) * 100).toFixed(1) + ' cm');
    assert.ok(pas(5, () => evts.includes('liberee')), 'la tête lâche la tige : ' + evts); assert.ok(!evts.includes('arrachee'), evts.join());
    assert.ok(!dits.includes(t('t_r_centrer')), dits.join(' | ')); pas(2); assert.ok(Math.abs(rb.flex) < 1e-9, 'lâchée, la pince revient à sa place'); finir(o); R.aimant = 'bas'; for (const x of rb.nouvellesTiges(1)) foreuse.enfoncer(x);
  }
  // le mât bouge pendant que la tête tient la tige : toujours la faute
  let o = arriver(1); assert.ok(rb.priseSure(o), 'l’écran dit de fermer'); fermer(); assert.equal(rb.tigeTenue, o); R.js1 = { x: -0.6, y: 0, tw: 0 }; pas(1.5); R.js1 = { x: 0, y: 0, tw: 0 };
  assert.ok(evts.includes('arrachee'), evts.join()); pas(1); finir(o);
  // trop de côté : centrer d'abord ; fermé quand même, on dit d'ouvrir, de centrer, puis de fermer. Il n'y a pas de tiges voisines
  o = arriver(1.4); assert.equal(rb.priseSure(o), false); fermer(); assert.equal(rb.tigeTenue, null);
  assert.ok(dits.includes(t('t_r_centrer')) && !dits.includes(t('t_mach_bloquee')), dits.join(' | '));
});

test('scénario 7, aimant allumé : la tige présentée arrête le grappin ; l’aimant la colle manettes lâchées, elle ne suit pas le mât', async () => {
  const { rb, foreuse, sys, R, evts, poser } = await monde(1), { THREE } = base, dits = [];
  sys.bus = { toast: m => dits.push(m), evt() {}, faute: c => evts.push(c) }; const { t } = await module_('simulateur/js/i18n.js');
  const pas = (s, fin = () => false) => { for (let i = 0; i < s * 30; i++) { sys.pas(1 / 30, { j: {}, mach: 0 }); const e = rb.majTiges(1 / 30, foreuse, true); sys.evenementsMachine(); if (e) evts.push(e); if (fin()) return true; } return false; };
  sys.pretDirect(); poser({ ...ATTENTE, epaule: 35, tele: 0 }); foreuse.remonter(true); assert.ok(pas(120, () => foreuse.etat === 'r_offre'));
  poser(ATTENTE); rb.mach = rb.machCible = 1; R.aimant = 'haut'; R.evts.push({ t: 'mode', mode: 'LINEAIRE' }); pas(0.3);
  const o = foreuse.tige, c0 = rb.centreTige(o.obj, new THREE.Vector3()); evts.length = 0;
  // tout droit vers la tige ; l'opérateur lâche la manette 0,4 s après le message
  R.js3 = { x: 0.5, y: 0, tw: 0 }; assert.ok(pas(20, () => dits.some(m => m === t('t_contact_offerte') || m === t('t_saisie_aimant'))), 'le grappin arrive'); pas(0.4); R.js3 = { x: 0, y: 0, tw: 0 }; pas(1.2);
  assert.ok(rb.centreTige(o.obj, new THREE.Vector3()).distanceTo(c0) < 0.002, 'la tige n’a pas bougé'); assert.ok(!evts.includes('arrachee'), evts.join());
  assert.equal(rb.tenuePar, 'aimant', 'mât arrêté : l’aimant la colle');
  R.pince = true; R.js2 = -1; pas(1.4); R.pince = false; R.js2 = 0; assert.ok(pas(5, () => evts.includes('liberee')), evts.join()); R.aimant = 'bas';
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

test('tige échappée : elle finit au sol, hors de la foreuse et à portée du grappin, sans saut ni flottement', async () => {
  const { rb, foreuse, poser } = await monde(2), { THREE } = base;
  const niveau = (slew, plus = {}) => ({ slew, epaule: 20, tele: 0.3, poignet: -20, rot: 90, incl: 0, ...plus });
  const poses = { 'dans le mât': FOREUSE, 'au point ATTENTE': ATTENTE, 'entre les deux machines': niveau(60), 'au-dessus du porteur': niveau(60, { tele: 0.8 }),
    'devant la foreuse': niveau(90), 'en travers': niveau(90, { rot: 0 }), 'pivot 120°': niveau(120), 'pivot 30°': niveau(30), 'pivot -60°': niveau(-60), 'pivot -90°': niveau(-90) };
  for (const [nom, p] of Object.entries(poses)) {
    const cas = rb.tiges.find(x => x.nom === 'TIGE_10').cas;
    poser(p); const t = tenir(rb, 'TIGE_10'), centre = () => rb.centreTige(t.obj, new THREE.Vector3());
    rb.mach = rb.machCible = 1; assert.equal(rb.relacher(), 'chute', nom);
    let avant = centre(), n = 0, sortie = false; const pince = rb.pointsControle();
    while (t.etat === 'chute' && n++ < 180) {
      rb.majTiges(1 / 30, null, true);
      const c = centre(); assert.ok(Math.hypot(c.x - avant.x, c.z - avant.z) < 0.08, nom + ' : saut'); avant = c;
      // à aucun pas elle ne traverse la foreuse ni la pince : 2 cm au plus. Ses bouts sont plats : la dernière sphère s'arrête au bout, dont le centre reste dehors
      const a = rb.axeTige(t.obj, new THREE.Vector3()), long = Array.from({ length: 41 }, (_, i) => c.clone().addScaledVector(a, (i / 40 - 0.5) * 1.742));
      const touche = long.some(q => foreuse.touche(q, 0.0435, 'tige')) || [-0.9144, 0.9144].some(s => foreuse.touche(c.clone().addScaledVector(a, s), 0, 'tige')); if (!touche) sortie = true;   // une pose de l'essai commence contre le porteur
      assert.ok(!touche || !sortie && n < 15, nom + ' : elle traverse la foreuse, pas ' + n);
      for (const x of pince) { const d = x.p.clone().sub(c), k = Math.max(-0.9145, Math.min(0.9145, d.dot(a))); assert.ok(d.addScaledVector(a, -k).length() > x.r + 0.0435, nom + ' : elle traverse la pince, pas ' + n); }
    }
    assert.equal(t.etat, 'sol', nom + ' : au repos en moins de 6 s');
    const ax = rb.axeTige(t.obj, new THREE.Vector3());
    assert.ok(avant.y < 0.07 && Math.abs(ax.y) < 0.01, nom + ' : à plat au sol');
    for (const s of [-0.5, -0.25, 0, 0.25, 0.5]) assert.ok(!foreuse.touche(avant.clone().addScaledVector(ax, s * 1.829), 0.0635, 'tige'), nom + ' : dans la foreuse');
    assert.ok(rb.aPortee(t), nom + ' : hors de portée');
    rb.ranger(t, { i: cas, x: rb.cases[cas].x, sens: 1 });
  }
  // en travers du RodBot, un bout sur le socle, l'autre sur le bac : elle glisse tout de suite, sans va-et-vient
  const t = tenir(rb, 'TIGE_10'), o = t.obj; rb.mach = rb.machCible = 1; rb.relacher();
  o.position.set(0.14, 2.04, -0.2); o.quaternion.setFromUnitVectors(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0.81, -0.41, -0.41).normalize());
  let n = 0, remontees = 0;
  while (t.etat === 'chute' && n++ < 300) { const y = o.position.y; rb.majTiges(1 / 30, null, true); if (o.position.y > y + 0.05) remontees++; }
  assert.equal(t.etat, 'sol'); assert.ok(n < 75 && remontees <= 2, `va-et-vient : ${remontees} remontées en ${(n / 30).toFixed(1)} s`);
});

test('tiges échappées l’une après l’autre, câbles et flexibles au sol : aucune ne traverse la foreuse, la pince ni une tige au sol', async () => {
  const { rb, foreuse, poser } = await monde(2), { THREE } = base, V = THREE.Vector3, sol = [];
  rb.liaison = (await module_('simulateur/js/env.js')).construireLiaisons(new THREE.Scene());
  const long = u => { const c = rb.centreTige(u.obj, new V()), a = rb.axeTige(u.obj, new V()); return Array.from({ length: 37 }, (_, i) => c.clone().addScaledVector(a, (i / 36 - 0.5) * 1.74)); };   // bouts plats : la dernière sphère s'arrête au bout
  const ecart = (p, q) => Math.min(...p.map(x => Math.min(...q.map(y => x.distanceTo(y)))));
  for (const [nom, p] of [['au point ATTENTE', ATTENTE], ['dans le mât', FOREUSE], ['devant la pince de la foreuse', { slew: 90, epaule: 7.1, tele: 0.49, poignet: 35.5, rot: 90, incl: -19.4 }], ['encore au point ATTENTE', ATTENTE]]) {
    poser(p); const t = tenir(rb, 'TIGE_' + (10 + sol.length)), pince = rb.pointsControle().filter(x => x.quoi !== 'tige'); let n = 0;
    rb.mach = rb.machCible = 1; assert.equal(rb.relacher(), 'chute', nom);
    while (t.etat === 'chute' && n++ < 180) {
      rb.majTiges(1 / 30, null, true); const l = long(t), ici = `${nom}, pas ${n} : `;
      assert.ok(!l.some(q => foreuse.touche(q, 0.0435, 'tige')), ici + 'elle traverse la foreuse');
      for (const x of pince) assert.ok(ecart(l, [x.p]) > x.r + 0.0435, ici + 'elle traverse la pince');
      for (const u of sol) assert.ok(ecart(l, long(u)) > 2 * 0.0635 - 0.02, ici + 'elle traverse une tige au sol');
    }
    assert.equal(t.etat, 'sol', nom + ' : au repos en moins de 6 s'); assert.ok(rb.aPortee(t), nom + ' : à portée'); sol.push(t);
  }
});

test('tiges échappées en série : chacune posée en moins de 4 s, au sol ou dans le creux de deux autres, jamais empilées en l’air ni parties dans la galerie', async () => {
  const R2 = 2 * 0.0635;
  for (const [nom, p] of [['au point ATTENTE', ATTENTE], ['dans le mât', FOREUSE]]) {
    const { rb, poser } = await monde(2), { THREE } = base; rb.liaison = (await module_('simulateur/js/env.js')).construireLiaisons(new THREE.Scene());
    poser(p); const noms = rb.tiges.filter(t => t.etat === 'bac').map(t => t.obj.name).slice(0, 13), sol = []; assert.equal(noms.length, 13);
    for (const n of noms) {
      const t = tenir(rb, n), ici = `${nom}, tige ${sol.length + 1} : `; let k = 0;
      rb.mach = rb.machCible = 1; rb.relacher(); while (t.etat === 'chute' && k < 300) { rb.majTiges(1 / 30, null, true); k++; }
      const c = t.obj.position; assert.equal(t.etat, 'sol'); assert.ok(k < 120, ici + (k / 30).toFixed(1) + ' s');
      assert.ok(c.x > -2.6 && c.x < 0.3 && c.z > -1.5 && c.z < -0.8, ici + `partie à x ${c.x.toFixed(2)}, z ${c.z.toFixed(2)}`);
      const e = sol.map(u => Math.hypot(u.obj.position.y - c.y, u.obj.position.z - c.z)), dessous = sol.filter((u, i) => u.obj.position.y < c.y - 0.05 && e[i] < R2 + 0.007);
      assert.ok(Math.min(R2, ...e) > R2 - 0.003, ici + 'dans une autre'); assert.ok(c.y < 0.07 || (dessous.some(u => u.obj.position.z < c.z) && dessous.some(u => u.obj.position.z > c.z)), ici + `en l’air, à ${c.y.toFixed(2)} m`);
      assert.ok(sol.length > 9 || rb.aPortee(t), ici + 'hors de portée'); sol.push(t);
    }
  }
  // une tige du dessous s'en va : celle qu'elle portait retombe à sa place, sans saut, sans message ni faute de plus
  const { rb, poser } = await monde(2), sol = []; rb.liaison = (await module_('simulateur/js/env.js')).construireLiaisons(new base.THREE.Scene()); poser(ATTENTE);
  for (const n of rb.tiges.filter(t => t.etat === 'bac').map(t => t.obj.name).slice(0, 5)) { const t = tenir(rb, n); rb.mach = rb.machCible = 1; rb.relacher(); for (let k = 0; k < 120; k++) rb.majTiges(1 / 30, null, true); sol.push(t); }
  const haut = sol[4], bas = haut.portee[0].s, av = haut.obj.position.clone(); let saut = 0; assert.ok(av.y > 0.15); rb.evts.length = 0; bas.etat = 'main'; bas.obj.position.y = 9;
  for (let k = 0; k < 120; k++) { rb.majTiges(1 / 30, null, true); saut = Math.max(saut, av.distanceTo(haut.obj.position)); av.copy(haut.obj.position); }
  assert.equal(haut.etat, 'sol'); assert.ok(av.y < 0.07 && saut < 0.12, `hauteur ${av.y.toFixed(2)}, saut ${saut.toFixed(2)}`); assert.deepEqual(rb.evts.filter(e => e.t === 'pose'), [], 'personne ne l’a échappée');
});

test('scénario 9 lancé avec une tige tenue par l’aimant seul : les pannes d’arrêt d’urgence coupent l’aimant, elle tombe sans faute', async () => {
  const { PANNES } = await module_('simulateur/js/scenarios.js');
  for (const k of ['au_tele', 'au_chassis', 'au_leviers', 'batterie', 'cle', 'radio']) for (const par of ['aimant', 'pince']) {
    const { rb, sys, foreuse } = await monde(1), tige = tenir(rb, 'TIGE_10'); rb.tenuePar = par; rb.aimantOn = true;
    PANNES[k].poser({ sys, rb, foreuse, f: {} }); assert.equal(rb.aimantOn, false, k + ' : l’aimant est coupé');
    if (par === 'pince') { assert.ok(!tige.panne, k + ' : serrée, elle reste'); continue; }
    rb.evts.length = 0; rb.relacher(); for (let i = 0; i < 300 && tige.etat === 'chute'; i++) rb.majTiges(1 / 30, null, true);
    assert.notEqual(tige.etat, 'chute'); assert.ok(!rb.evts.some(e => e.t === 'pose'), k + ' : c’est la panne, pas une faute');
  }
  Object.assign(base.R, { au: false, cle: true });   // l'état de la télécommande est commun aux essais
});

test('scénario 7 : une tige tombée hors de portée ne bloque plus la fin ; à portée, il faut la ranger', async () => {
  const { rb, foreuse, sys } = await monde(1), { THREE } = base;
  const { SCENARIOS, Evaluation } = await module_('simulateur/js/scenarios.js'), { t } = await module_('simulateur/js/i18n.js');
  const dits = [], ctx = { f: {}, rb, sys, foreuse }, ev = new Evaluation(ctx, { toast: m => dits.push(m), mission() {}, majEtapes() {}, majFautes() {} });
  sys.bus = { toast: m => dits.push(m), evt: (n, d) => ev.evt(n, d), faute: c => ev.faute(c) };
  const s7 = SCENARIOS.find(s => s.id === 's7'), fin = s7.etapes.find(e => e.k === 'st_r_2');
  const tombee = (nom, x, z) => {
    const tige = tenir(rb, nom); rb.tigeTenue = null; rb.scene.attach(tige.obj);
    tige.obj.position.set(x, 0.0635, z); tige.obj.quaternion.identity(); tige.obj.updateMatrixWorld(true);
    tige.remontee = true; tige.etat = 'sol'; rb.evts.length = 0; rb.evts.push({ t: 'pose', ou: 'sol', chute: 1, tige }); sys.evenementsMachine();
    return tige;
  };
  ev.demarrer(s7); assert.ok(!ev.sc.libre, 'une tige à remonter : le scénario est noté');
  foreuse.train.pop(); assert.equal(foreuse.tigesTrou(), 0);   // la dernière tige est remontée : le trou se vide pendant le scénario
  ctx.f.rRangees = 1; dits.length = 0;
  const pres = tombee('TIGE_10', -1.2, -1.3);
  assert.equal(pres.remontee, true); assert.equal(fin.ok(ctx), false, 'à portée : elle se range');
  pres.etat = 'bac';
  const loin = tombee('TIGE_11', -4, 0);
  assert.ok(dits.includes(t('t_hors_portee')), dits.join(' | ')); assert.equal(fin.ok(ctx), true, 'hors de portée : le scénario peut finir');
  // aucune tige au bac et plus rien à ranger : on le dit une fois, au lieu d'attendre sans fin
  ctx.f.rRangees = 0; dits.length = 0; ev.pas(); ev.pas();
  assert.equal(dits.filter(m => m === t('t_r_plus')).length, 1);
  // le RodBot s'est approché et la reprend : elle compte de nouveau comme une tige remontée
  rb.prendre(loin, 'pince'); assert.equal(loin.remontee, true);
});

/** Manettes au neutre, puis s secondes de commande (js1, js3 : { x, y, tw }). */
function manette(sys, R, s, js1 = {}, js3 = {}) {
  R.js1 = { x: 0, y: 0, tw: 0, ...js1 }; R.js3 = { x: 0, y: 0, tw: 0, ...js3 }; R.js2 = 0;
  for (let i = 0; i < s * 30; i++) sys.pas(1 / 30, { j: {}, mach: 0 });
  R.js1 = { x: 0, y: 0, tw: 0 }; R.js3 = { x: 0, y: 0, tw: 0 };
}

test('contact dur : la tige s’arrête au même endroit à toutes les vitesses, sans traverser, et se dégage dans l’autre sens', async () => {
  const { rb, sys, R, evts, poser } = await monde();
  sys.pretDirect(); R.evts.push({ t: 'mode', mode: 'DIRECT' }); manette(sys, R, 0.2);
  tenir(rb, rb.tiges[0].nom);
  const essai = (depart, cmd, s, valve, k, recul = 1.5) => {
    sys.valves.epaule = valve; for (const x in rb.v) rb.v[x] = 0; poser(depart); manette(sys, R, 0.6);
    const n = evts.length; assert.equal(rb.collision(), null, 'départ libre');
    manette(sys, R, s, cmd); const arret = rb.j[k];
    assert.equal(rb.collision(), null, 'jamais dans l’obstacle'); assert.equal(evts.length, n + 1, 'une seule faute : ' + evts.slice(n)); assert.equal(rb.enMouvement, false, 'arrêtée');
    const aide = sys.blocage().k;
    manette(sys, R, recul, Object.fromEntries(Object.entries(cmd).map(([a, v]) => [a, -v]))); assert.ok(Math.abs(rb.j[k] - arret) > 0.8, 'dégagée : ' + rb.j[k]);
    assert.equal(sys.blocage(), null, 'dégagée : plus rien ne bloque');
    return { arret, faute: evts[n], aide };
  };
  // levage sous les conduites du toit : manette à fond, à peine poussée, puis limite de valve basse (8.5)
  const sous = { ...ATTENTE, epaule: 50 };
  const L = [[{ y: -1 }, 4, 100], [{ y: -0.17 }, 14, 100], [{ y: -1 }, 12, 15]].map(([c, s, v]) => essai(sous, c, s, v, 'epaule'));
  for (const x of L) { assert.equal(x.faute, 'f_services'); assert.equal(x.aide, 'q_contact_haut', '🆘 : descendre, pas monter'); assert.ok(Math.abs(x.arret - L[0].arret) < 0.1, 'arrêt à ' + x.arret + ' au lieu de ' + L[0].arret); }
  // pivotement contre la foreuse
  const cote = { slew: 45, epaule: 8, tele: 0.17, poignet: 30, rot: 90, incl: 0 };
  const P = [[{ x: -1 }, 4, 0.5], [{ x: -0.2 }, 12, 1.5]].map(([c, s, r]) => essai(cote, c, s, 100, 'slew', r));
  for (const x of P) { assert.equal(x.faute, 'f_foreuse'); assert.equal(x.aide, 'q_contact'); assert.ok(Math.abs(x.arret - P[0].arret) < 0.1, 'arrêt à ' + x.arret); }
});

test('conduites du toit : la tige tenue compte un contact quand elle les touche, par son corps ou par ses bouts plats, pas à 6 cm', async () => {
  const { rb, poser } = await monde(), { SERVICES } = await module_('simulateur/js/env.js'), { THREE } = base;
  tenir(rb, rb.tiges[0].nom);
  // air (m) entre la tige, cylindre à bouts plats, et la conduite la plus proche : points serrés sur sa surface
  const air = () => {
    const o = rb.tigeTenue.obj, c = rb.centreTige(o, new THREE.Vector3()), a = rb.axeTige(o, new THREE.Vector3()), u = new THREE.Vector3(a.y, -a.x, 0).normalize(), w = a.clone().cross(u); let m = 9;
    for (let i = 0; i <= 90; i++) for (let k = 0; k < 24; k++) { const p = c.clone().addScaledVector(a, (i / 90 - 0.5) * 1.8288).addScaledVector(u, 0.0635 * Math.cos(k * Math.PI / 12)).addScaledVector(w, 0.0635 * Math.sin(k * Math.PI / 12)); for (const s of SERVICES) m = Math.min(m, Math.hypot(p.y - s.a.y, p.z - s.a.z) - s.r); }
    return m;
  };
  // deux poses où un bout monte vers les conduites d'air et d'eau, une où le corps de la tige passe dessous
  for (const p of [{ slew: 34.47, tele: 0.42, poignet: 32.59, rot: -76.59, incl: 12.25 }, ATTENTE, { slew: 60, tele: 0.914, poignet: -20, rot: 90, incl: 0 }]) {
    let e = 45; poser({ ...p, epaule: e }); assert.equal(rb.collision(), null, 'départ libre');
    while (e < 71 && !rb.collision()) poser({ ...p, epaule: e += 0.05 });
    assert.equal(rb.collision(), 'f_services', JSON.stringify(p)); assert.ok(Math.abs(air()) < 0.005, `levage ${e.toFixed(2)} : ${(air() * 100).toFixed(1)} cm`);
  }
});

test('tiges au sol : jamais l’une dans l’autre, et le RodBot s’arrête avant d’en écraser une', async () => {
  const { rb, foreuse, sys, R, evts } = await monde();
  const { THREE } = base, messages = []; sys.bus.toast = m => messages.push(m);
  const pas = s => { for (let i = 0; i < s * 30; i++) { sys.pas(1 / 30, { j: {}, mach: 0 }); rb.majTiges(1 / 30, foreuse, true); sys.evenementsMachine(); } };
  const reserve = rb.tiges.filter(t => t.etat === 'bac');
  const lacher = (x, y, z, cap) => { const t = reserve.pop(); rb.cases[t.cas].occupee = null; t.cas = -1; rb.scene.attach(t.obj); t.obj.position.set(x, y, z); t.obj.quaternion.setFromEuler(new THREE.Euler(0, -cap, 0)); t.etat = 'chute'; t.chute = { v: 0, y0: y }; pas(3); assert.equal(t.etat, 'sol'); return t; };
  const bouts = t => { const c = rb.centreTige(t.obj, new THREE.Vector3()), a = rb.axeTige(t.obj, new THREE.Vector3()); return [-0.9144, 0.9144].map(k => c.clone().addScaledVector(a, k)); };
  const ecart = (s, t) => { const [a, b] = bouts(s), [c, d] = bouts(t); let m = 9; for (let i = 0; i <= 50; i++) for (let j = 0; j <= 50; j++) m = Math.min(m, a.clone().lerp(b, i / 50).distanceTo(c.clone().lerp(d, j / 50))); return m; };
  // trois tiges lâchées au même endroit, une en croix : côte à côte, couchées au sol
  const L = [lacher(-1.2, 0.8, 2, 0), lacher(-1.2, 0.8, 2, 0), lacher(-1.2, 0.8, 2, 0), lacher(-1.2, 0.8, 2, 1.4)];
  for (const [i, s] of L.entries()) { assert.ok(s.obj.position.y < 0.07, 'couchée au sol : ' + s.obj.position.y); for (const t of L.slice(i + 1)) assert.ok(ecart(s, t) >= 0.126, 'tiges confondues : ' + ecart(s, t)); }
  // une tige en travers de la route : la machine s'arrête devant, le dit, et peut reculer
  const t = lacher(-2.5, 0.5, -0.5, 1.3), p = t.obj.position.clone();
  sys.pretDirect(); rb.mach = rb.machCible = 1; rb.verins = [0, 0, 0, 0]; Object.assign(rb.j, { slew: 0, epaule: 3, tele: 0, poignet: -3, rot: 0, incl: 0 }); rb.appliquer();
  R.evts.push({ t: 'mode', mode: 'DEPLENT' }); pas(0.2); R.js2 = 1; pas(8); const x = rb.racine.position.x;
  assert.ok(x < -0.5 && x > -1.7, 'arrêtée devant la tige : ' + x); assert.equal(t.obj.position.distanceTo(p), 0);
  assert.ok(messages.some(m => /tige au sol/i.test(m)), 'message : ' + messages.slice(-3));
  R.js2 = -1; pas(2); R.js2 = 0; assert.ok(rb.racine.position.x > x + 0.3, 'elle peut reculer'); assert.ok(!evts.includes('f_mur'));
});

test('pose de transport (page 52) : grappin ouvert et vide ; une tige pendue à l’aimant seul est à ranger d’abord', async () => {
  const { rb, sys, poser } = await monde(0), dits = [];
  const { t } = await module_('simulateur/js/i18n.js');
  sys.pretDirect(); sys.bus.toast = m => dits.push(m);
  rb.mach = rb.machCible = 1; poser({ slew: 0, epaule: 3, tele: 0, poignet: -3, rot: 0, incl: 0 });
  assert.ok(sys.actif, 'RodBot prêt');
  assert.equal(sys.enPoseTransport(), true, 'grappin vide : la pose est bonne');
  tenir(rb, rb.tiges.find(x => x.etat === 'bac').nom); rb.tenuePar = 'aimant'; rb.mach = rb.machCible = 1;
  assert.equal(sys.enPoseTransport(), false, 'une tige à l’aimant : pas la pose de transport');
  assert.equal(sys.enPoseTransport(true), true, 'seule la tige est de trop');
  sys.choisirMode('DEPLENT');
  assert.equal(sys.mode, 'DEPLENT', 'le manuel ne refuse le mode que grappin fermé');
  assert.ok(dits.includes(t('t_ralenti_tige')), 'le message dit de ranger la tige : ' + dits.join(' | '));
});

test('scénario 6 : le RodBot ne se remet pas en marche tant que la personne est dans la zone (page 11)', async () => {
  const { rb, foreuse, sys } = await monde(2);
  const { SCENARIOS, Evaluation } = await module_('simulateur/js/scenarios.js');
  const ctx = { f: {}, rb, sys, foreuse }, ev = new Evaluation(ctx, { toast() {}, mission() {}, majEtapes() {}, majFautes() {} });
  const essai = suite => { ev.demarrer(SCENARIOS.find(s => s.id === 's6')); ctx.intrus = { dansZone: true }; ctx.f.arretPersonne = true; suite(); return ev.fautes.map(f => f.code); };
  assert.deepEqual(essai(() => ev.evt('rearm')), ['f_rearme_zone'], 'réarmé trop tôt');
  assert.deepEqual(essai(() => ev.evt('mode', 'DIRECT')), ['f_rearme_zone'], 'mode choisi trop tôt');
  assert.deepEqual(essai(() => { ev.evt('rearm'); sys.temps += 10; ev.evt('mode', 'DIRECT'); }), ['f_rearme_zone'], 'une faute, pas deux');
  assert.deepEqual(essai(() => ev.evt('mode', 'VEILLE')), [], 'VEILLE arrête : pas une faute');
  assert.deepEqual(essai(() => { ctx.intrus.dansZone = false; ev.evt('rearm'); ev.evt('mode', 'DIRECT'); }), [], 'personne sortie : aucune faute');
});

test('scénario 6 : la personne entre pendant que le mât bouge ; rester sans rien faire ne coche pas l’arrêt', () => {
  const main = require('node:fs').readFileSync(path.join(racine, 'simulateur/js/main.js'), 'utf8');
  const corps = main.match(/function majIntrus\(dt\) \{[\s\S]*?\n\}/)[0];
  // la personne marche en ligne droite vers la zone (rayon 3,4 m) ; `commande` : l'opérateur tient une manette
  const essai = (secondes, commande) => {
    const o = { x: 6, commande: false }, dits = [], fautes = [], ctx = { f: {} }, intrus = { etat: 'attend', t: 0 };
    const w = { position: o, allerVers(c, dt) { const d = c.x - o.x, p = Math.min(Math.abs(d), 1.2 * dt); o.x += Math.sign(d) * p; return Math.abs(c.x - o.x) < 0.05; } };
    const maj = new Function('intrus', 'travailleur', 'evalu', 'rb', 'ctx', 'bus', 'ui', 't', 'exposition', 'commandeDonnee', 'commandeBras', 'destinationIntrus', 'REPOS', 'DELAI_REACTION', corps + '; return majIntrus;')(
      intrus, w, { etapes: [{ k: 'st_lever' }], etat: [true] }, { tigeTenue: {} }, ctx, { faute: c => fautes.push(c) }, { toast: m => dits.push(m) }, k => k,
      p => ({ mat: p.x < 3.4 }), () => o.commande, () => o.commande, () => ({ x: 2 }), { x: 6 }, 2);
    for (let i = 0; i < secondes * 30; i++) { o.commande = commande(i / 30, intrus); maj(1 / 30); }
    return { etat: intrus.etat, f: ctx.f, dits, fautes };
  };
  const lit = essai(60, () => false);
  assert.equal(lit.etat, 'attend', 'manettes lâchées : personne n’entre'); assert.ok(!lit.f.arretPersonne, 'l’étape ne se coche pas seule');
  const bon = essai(30, (s, i) => !i.dansZone);
  assert.equal(bon.f.arretPersonne, true); assert.deepEqual(bon.fautes, []); assert.equal(bon.f.personneSortie, true, 'elle ressort ensuite');
  assert.deepEqual(essai(10, () => true).fautes, ['f_reaction'], 'on continue : réaction trop lente');
  const pause = essai(30, s => s < 2);
  assert.equal(pause.f.arretPersonne, true); assert.deepEqual(pause.dits, ['t_personne_arrete'], 'déjà arrêté : on le dit');
});

// La personne du scénario 6 et la vraie logique de main.js : son entrée, le délai de réaction et la faute « commandé avec une personne ».
async function intrusReel() {
  const main = require('node:fs').readFileSync(path.join(racine, 'simulateur/js/main.js'), 'utf8');
  const corps = [/\nfunction graceIntrus\(\) \{[\s\S]*?\n\}/, /\nfunction majIntrus\(dt\) \{[\s\S]*?\n\}/].map(r => (main.match(r) || [''])[0]).join('\n');
  const faute = main.match(/\n( {4}const grace = [^\n]*\n)?    if \(\(exp\.mat && commandeMat\(\)[^\n]*/)[0];
  const { Travailleur } = await module_('simulateur/js/travailleur.js');
  const w = Object.create(Travailleur.prototype);   // sa marche seule : le personnage 3D ne se charge pas sous node
  Object.assign(w, { racine: { position: { x: 6, y: 0, z: 0 }, rotation: { y: 0 } }, vitesse: 1.2, k: 1, cap: 0, veutMarcher: false });
  const o = { t: 0, commande: false, pas: 0, fautes: [], dits: [], intrus: { etat: 'attend', t: 0 }, ctx: { f: {} }, w };
  const pas = new Function('o', 'travailleur', 'evalu', 'rb', 'ctx', 'bus', 'ui', 't', 'exposition', 'commandeDonnee', 'commandeBras', 'commandeMat', 'chenillesTournent', 'destinationIntrus', 'REPOS', 'DELAI_REACTION',
    'let intrus = o.intrus;' + corps + '\nreturn dt => { intrus = o.intrus; majIntrus(dt); const exp = exposition(travailleur.position);' + faute + ' };')(
    o, w, { etapes: [{ k: 'st_lever' }], etat: [true] }, { tigeTenue: {} }, o.ctx, { faute: c => { if (!o.fautes.includes(c)) o.fautes.push(c); } }, { toast: m => o.dits.push(m) }, k => k,
    p => ({ mat: p.x < 3.4, chassis: false }), () => o.commande, () => o.commande, () => o.commande, () => false, () => ({ x: 2, z: 0 }), { x: 6, z: 0, cap: -Math.PI / 2 }, 2);
  o.avancer = (secondes, commande) => {
    for (let i = 0; i < Math.round(secondes * 30); i++) {
      o.t += 1 / 30; o.commande = commande(o); const x = w.position.x; pas(1 / 30); o.pas = Math.max(o.pas, Math.abs(w.position.x - x));
    }
    return o;
  };
  o.depuis = () => o.intrus.tEntree ? o.intrus.t - o.intrus.tEntree : 0;   // temps depuis son entrée dans la zone
  return o;
}
test('scénario 6 : s’arrêter un peu trop tard ne compte qu’une faute ; continuer ou recommander en compte une autre', async () => {
  const essai = async commande => (await intrusReel()).avancer(20, commande).fautes;
  assert.deepEqual(await essai(o => o.depuis() < 1.8), [], 'arrêté à temps');
  assert.deepEqual(await essai(o => o.depuis() < 2.2), ['f_reaction'], 'manettes lâchées 2,2 s après son entrée : une faute, pas deux');
  assert.deepEqual(await essai(o => o.depuis() < 3.5), ['f_reaction'], 'un peu plus tard : toujours une');
  assert.deepEqual(await essai(o => o.depuis() < 4.5), ['f_reaction', 'f_personne'], 'il a continué : une deuxième');
  assert.deepEqual(await essai(o => o.depuis() < 2.2 || (o.depuis() > 2.6 && o.depuis() < 2.8)), ['f_reaction', 'f_personne'], 'il recommande le mât pendant qu’elle est là : une deuxième');
  assert.deepEqual(await essai(o => o.depuis() < 1 || (o.depuis() > 3 && o.depuis() < 3.2)), ['f_personne'], 'arrêté à temps, puis mât recommandé');
});
test('scénario 6 recommencé pendant que la personne est dans la zone : elle en sort en marchant avant de pouvoir entrer de nouveau', async () => {
  const main = require('node:fs').readFileSync(path.join(racine, 'simulateur/js/main.js'), 'utf8');
  const lancer = main.match(/\nfunction lancerScenario\(sc\) \{[\s\S]*?\n\}/)[0];
  assert.ok(!/travailleur\.placer\(/.test(lancer), 'relancer ne la déplace pas d’un coup');
  assert.match(lancer, /travailleur\.rentre = \{ t: 0 \}/);
  const relance = o => { o.fautes.length = 0; o.dits.length = 0; o.pas = 0; o.intrus = { etat: 'attend', t: 0 }; for (const k in o.ctx.f) delete o.ctx.f[k]; o.w.rentre = { t: 0 }; };
  const o = (await intrusReel()).avancer(6, o => !o.intrus.dansZone);
  assert.ok(o.intrus.dansZone && o.w.position.x < 3.4, 'elle est dans la zone');
  relance(o); let entree = null, maison = false;
  o.avancer(12, () => { if (!o.w.rentre) maison = true; if (o.intrus.etat !== 'attend' && entree === null) entree = maison; return !!o.t && maison && !o.intrus.dansZone; });
  assert.ok(o.pas < 0.05, `elle marche, sans saut : ${(o.pas * 100).toFixed(1)} cm par image au plus`);
  assert.equal(entree, true, 'elle est rentrée chez elle avant d’entrer de nouveau');
  assert.deepEqual(o.fautes, [], 'aucune faute à qui attend');
  // commander le mât pendant qu'elle sort : 2 s pour s'arrêter, puis c'est une faute
  const p = (await intrusReel()).avancer(6, o => !o.intrus.dansZone); relance(p); p.avancer(1.2, () => true); assert.deepEqual(p.fautes, [], 'il lâche tout de suite');
  p.w.position.x = 2; relance(p); p.w.vitesse = 0.2; p.avancer(3, () => true); assert.deepEqual(p.fautes, ['f_personne'], 'il commande encore après 2 s');
});

test('scénario 6, mouvement inattendu (pages 45 et 58) : le mât bouge sans commande, seul l’arrêt d’urgence l’arrête, le temps est jugé', async () => {
  const { rb, foreuse, sys, R, poser } = await monde(2);
  const { SCENARIOS, Evaluation } = await module_('simulateur/js/scenarios.js');
  const ctx = { f: {}, rb, sys, foreuse }, ev = new Evaluation(ctx, { toast() {}, mission() {}, majEtapes() {}, majFautes() {}, resultat() {} });
  sys.bus = { toast() {}, evt: (n, d) => ev.evt(n, d), faute: c => ev.faute(c) };
  const jouer = s => { for (let i = 0; i < s * 30; i++) { sys.pas(1 / 30, { j: {}, mach: 0 }); ev.pas(); } };
  const debut = () => {
    ev.demarrer(SCENARIOS.find(s => s.id === 's6')); clearTimeout(ev.tFin);
    poser({ slew: 80, epaule: 40, tele: 0.2, poignet: 0, rot: 0, incl: 0 }); sys.choisirMode('DIRECT');
    ev.etat = ev.etapes.map(e => e.k !== 'st_inattendu');   // tige livrée : il ne reste que cette étape
  };
  assert.equal(SCENARIOS.find(s => s.id === 's6').etapes.at(-1).k, 'st_inattendu');
  // manette tenue : rien ne part tout seul ; manettes lâchées : le mât pivote sans commande
  debut(); manette(sys, R, 0, {}); R.js1 = { x: 0, y: -0.2, tw: 0 }; jouer(2); assert.equal(sys.derive, 0, 'pas pendant un geste');
  R.js1 = { x: 0, y: 0, tw: 0 }; jouer(1.2); assert.notEqual(sys.derive, 0);
  assert.equal(sys.blocage().k, 'q_inattendu', '🆘 dit l’arrêt d’urgence');
  let a = rb.j.slew; jouer(1); assert.ok(Math.abs(rb.j.slew - a) > 2, 'le mât pivote : ' + (rb.j.slew - a).toFixed(1) + '°');
  // changer de mode ou passer en VEILLE n'y fait rien
  sys.choisirMode('VEILLE'); a = rb.j.slew; jouer(0.5); assert.ok(Math.abs(rb.j.slew - a) > 1, 'VEILLE ne l’arrête pas');
  sys.arretUrgence('tele'); jouer(1); a = rb.j.slew; jouer(1);
  assert.equal(rb.j.slew, a, 'arrêt d’urgence : le mât ne bouge plus'); assert.ok(ev.etat.every(Boolean), 'étape faite');
  const b = ev.note(); assert.deepEqual(ev.fautes, []); assert.ok(b.reussi && b.bilan.v > 1 && b.bilan.v < 3, 'temps au bilan : ' + b.bilan.v); assert.deepEqual(b.bilan.p, [45, 42]);
  clearTimeout(ev.tFin);
  // trop tard : une faute, une seule, et l'étape attend toujours l'arrêt d'urgence
  debut(); jouer(12); assert.deepEqual(ev.fautes.map(f => f.code), ['f_inattendu']); assert.equal(ev.etat.at(-1), false);
  sys.arretUrgence('panneau'); jouer(0.2); assert.equal(ev.etat.at(-1), true); clearTimeout(ev.tFin);
  // le scénario suivant repart sans mouvement inattendu
  ev.demarrer(SCENARIOS.find(s => s.id === 's6')); assert.equal(sys.derive, 0); clearTimeout(ev.tFin);
});

test('scénario 7 relancé avec un trou vide : pas d’attente sans fin, la consigne mène à la livraison d’une tige', async () => {
  const { rb, foreuse, sys } = await monde(0), dits = [], missions = [];
  const { SCENARIOS, Evaluation } = await module_('simulateur/js/scenarios.js'), { t } = await module_('simulateur/js/i18n.js');
  const ev = new Evaluation({ f: {}, rb, sys, foreuse }, { toast: m => dits.push(m), mission: sc => missions.push(sc), majEtapes() {}, majFautes() {}, resultat() { assert.fail('pas de note'); } });
  const s7 = SCENARIOS.find(s => s.id === 's7');
  ev.demarrer(s7); ev.pas();
  assert.deepEqual(ev.etapes, [], 'aucune étape qui ne viendrait jamais');
  assert.equal(missions[0].desc, 't_trou_vide'); assert.equal(missions[0].vers, 's2'); assert.ok(SCENARIOS.some(s => s.id === missions[0].vers));
  assert.deepEqual(dits, [t('t_trou_vide')]); assert.match(t('t_trou_vide'), /scénario 2 ou 3/);
  assert.equal(foreuse.mode, 'forage', 'la foreuse prend la tige qu’on lui livre');
  // une tige livrée : le même scénario repart normalement
  for (const x of rb.nouvellesTiges(1)) foreuse.enfoncer(x);
  ev.demarrer(s7); assert.equal(ev.etapes.at(-1).k, 'st_r_2'); assert.equal(foreuse.mode, 'remontee'); assert.equal(s7.libre, undefined, 'le scénario d’origine n’est pas modifié');
  // 🆘 et la fenêtre de la mission disent la même chose
  const main = require('node:fs').readFileSync(path.join(racine, 'simulateur/js/main.js'), 'utf8');
  assert.match(main, /if \(sc && sc\.bloque\) return t\(sc\.bloque\);/); assert.match(main, /lancerScenario\(SCENARIOS\.find\(x => x\.id === sc\.vers\)\)/);
});

test('câbles et flexibles de liaison (pages 45 à 53) : 10 m, posés au sol, ils suivent le RodBot ; rouler dessus est une faute', async () => {
  const { rb, evts, sys } = await monde(0), { THREE } = base;
  const { construireLiaisons, traceLiaison, BARRIERES, FOREUSE, LIAISON } = await module_('simulateur/js/env.js');
  const L = construireLiaisons(new THREE.Scene()), [a, b] = [BARRIERES[1].a, BARRIERES[1].b];
  const barriere = p => { const dx = b[0] - a[0], dz = b[1] - a[1], k = Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.z - a[1]) * dz) / (dx * dx + dz * dz))); return Math.hypot(p.x - a[0] - dx * k, p.z - a[1] - dz * k); };
  let prec = null;
  for (let x = 0; x >= -5.31; x -= 0.05) {
    const P = traceLiaison({ x, z: 0, ry: 0 }), long = P.reduce((l, p, i) => i ? l + p.distanceTo(P[i - 1]) : 0, 0);
    // la réserve se vide quand le RodBot s'éloigne : la longueur ne change pas (au bout de la zone jaune, la liaison est presque tendue)
    assert.ok(x > -4.6 ? Math.abs(long - LIAISON.long) < 0.05 : long < 10.6, `longueur ${long.toFixed(2)} m à x = ${x.toFixed(2)}`);
    assert.ok(P.every(p => p.y >= LIAISON.r), 'jamais dans le sol');
    const sol = P.filter(p => p.y < 0.1);
    assert.ok(sol.every(p => barriere(p) > 0.25 && Math.hypot(p.x - FOREUSE.x, p.z - FOREUSE.z) > 0.7), 'loin de la barrière et du trou');
    if (prec) assert.ok(P.every((p, i) => p.distanceTo(prec[i]) < 0.2), 'aucun saut quand la machine roule (5 cm)');
    prec = P;
  }
  // RodBot sur ses chenilles : tout droit jusqu'à la zone jaune, aucune faute ; en travers des flexibles, une seule faute
  rb.liaison = L; sys.bus = { toast() {}, evt() {}, faute: c => evts.push(c) };
  const rouler = (s, g, d) => { for (let i = 0; i < s * 30; i++) { rb.rouler(1 / 30, g, d); sys.temps += 1 / 30; sys.evenementsMachine(); } };
  evts.length = 0; rouler(13, 0.42, 0.42); assert.ok(rb.racine.position.x < -5, 'x = ' + rb.racine.position.x.toFixed(2)); assert.deepEqual(evts, [], 'tout droit : aucune faute');
  rouler(6, -0.2, 0.2); assert.deepEqual(evts, ['f_liaison'], 'pivoté en travers : cap ' + rb.racine.rotation.y.toFixed(2));
  // une tige tombée ne se couche pas dans les flexibles
  rb.racine.position.set(0, 0, 0); rb.racine.rotation.y = 0; rb.appliquer();
  const tige = rb.tiges[0]; tige.obj.position.set(-2.2, 0.06, -1.2);
  const place = rb.placeAllee(tige); assert.equal(rb.solPris(tige, place.x, place.z, place.cap), false); assert.ok(place.x > -1.6, 'à côté des flexibles : x = ' + place.x);
});

test('foreuse : ni le pied du mât ni les tables ne s’enfoncent dans le sol de la galerie', async () => {
  const { THREE, construireForeuse } = await charger();
  globalThis.self ??= globalThis;
  for (const k of ['setPriority', 'setCache', 'setOptions']) THREE.Loader.prototype[k] ??= function () { return this; };   // le three de l'atelier 3D ne les a pas
  const { GLTFLoader } = await module_('simulateur/vendor/three-addons.min.js'), fs = require('node:fs');
  const loader = { load(url, ok, _p, ko) { const b = fs.readFileSync(url); new GLTFLoader().parse(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength), '', ok, ko); } };
  const fo = construireForeuse(new THREE.Scene(), null);
  await fo.charger(loader, path.join(racine, 'simulateur/assets/'), x => x);
  fo.groupe.updateMatrixWorld(true);
  const v = new THREE.Vector3(), bas = {};
  fo.groupe.traverse(o => {
    if (!o.isMesh || !/^(Cubex|Table)_/.test(o.name)) return;
    const a = o.geometry.attributes.position;
    for (let i = 0; i < a.count; i++) { v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld); if (v.y < -0.02) bas[o.name] = Math.min(bas[o.name] || 0, v.y); }
  });
  assert.deepEqual(bas, {}, 'sous le sol');
});

test('suite de la galerie côté bac : elle part du bout du chantier et s’éteint jusqu’au noir, sans bord net', async () => {
  const { THREE } = await charger(), { construireGalerie, GALERIE } = await module_('simulateur/js/env.js');
  const dessin = () => new Proxy({}, { get: (_t, k) => k === 'measureText' ? () => ({ width: 10 }) : () => ({ addColorStop() {} }), set: () => true });
  const el = () => ({ width: 1, height: 1, style: {}, getContext: dessin, addEventListener() {}, removeEventListener() {} });
  const avant = globalThis.document; globalThis.document = { createElement: el, createElementNS: el };
  const scene = new THREE.Scene();
  try { construireGalerie(scene, ''); } finally { if (avant) globalThis.document = avant; else delete globalThis.document; }
  scene.updateMatrixWorld(true);
  const bouts = scene.children.filter(o => o.name === 'SuiteGalerie'), v = new THREE.Vector3();
  assert.equal(bouts.length, 8, 'deux parois, toit, sol, treillis et trois services');
  for (const o of bouts) {
    const a = o.geometry.attributes.position, c = o.geometry.attributes.color; let x0 = 99, x1 = -99, clair = 0, bout = 0;
    for (let i = 0; i < a.count; i++) {
      v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x);
      if (v.x < GALERIE.x1 + 0.01) clair = Math.max(clair, c.getX(i));
    }
    for (let i = 0; i < a.count; i++) { v.fromBufferAttribute(a, i).applyMatrix4(o.matrixWorld); if (v.x > x1 - 1.5) bout = Math.max(bout, c.getX(i)); }
    assert.ok(Math.abs(x0 - GALERIE.x1) < 1e-3, `raccordée au chantier : ${x0}`);
    assert.ok(x1 > GALERIE.x1 + 12, `elle se perd au loin : ${x1}`);
    assert.ok(clair > 0.99 && bout < 0.01, `claire au raccord (${clair}), noire au bout (${bout})`);
  }
});

test('déblais au collet : gravier de moins de 5 mm, posé sur le sol, qui s’efface à son bord', async () => {
  const { THREE, construireForeuse } = await charger();
  const g = construireForeuse(new THREE.Scene(), null).groupe, grains = g.getObjectByName('DeblaisGrains'), m = new THREE.Matrix4(), s = new THREE.Vector3();
  const forme = grains.geometry.attributes.position; let cote = 0;   // plus grande longueur d'un grain de taille 1
  for (let i = 0; i < forme.count; i++) for (let k = 0; k < i; k++) cote = Math.max(cote, new THREE.Vector3().fromBufferAttribute(forme, i).distanceTo(s.fromBufferAttribute(forme, k)));
  for (let i = 0; i < grains.count; i++) { grains.getMatrixAt(i, m); s.setFromMatrixScale(m); assert.ok(cote * s.x < 0.005, `grain de ${(cote * s.x * 1000).toFixed(1)} mm`); }
  const tas = g.getObjectByName('Deblais').geometry.attributes, n = tas.position.count;
  for (let i = 0; i < n; i++) assert.ok(tas.position.getY(i) >= 0 && tas.position.getY(i) < 0.12, `tas posé sur le sol : ${tas.position.getY(i)}`);
  for (let i = n - 97; i < n; i++) assert.equal(tas.color.getW(i), 0, 'le bord se perd dans le sol');
});

test('boue du RodBot : sur les matières pleines, dans le repère de la machine, jamais sur les vitres ni les feux', async () => {
  const { THREE } = await charger(), { salirRodbot } = await module_('simulateur/js/env.js');
  const g = new THREE.Group(), piece = o => { const p = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial(o)); g.add(p); return p.material; };
  const tole = piece({ color: 0xa3231c }), vitre = piece({ transparent: true, opacity: 0.4 }), feu = piece({ emissive: 0xffffff, emissiveIntensity: 2 });
  const suivre = salirRodbot(g), S = THREE.ShaderLib.standard, sh = { uniforms: {}, vertexShader: S.vertexShader, fragmentShader: S.fragmentShader };
  tole.onBeforeCompile(sh);
  assert.match(sh.vertexShader, /vRel = \( uInvR \* modelMatrix \* pR \)\.xyz;/); assert.match(sh.fragmentShader, /float boue = smoothstep/);
  g.position.set(-3, 0, 0.2); g.rotation.y = 0.3; g.updateMatrixWorld(true); suivre();
  assert.ok(new THREE.Vector3(-3, 0, 0.2).applyMatrix4(sh.uniforms.uInvR.value).length() < 1e-9, 'le motif roule avec la machine');
  for (const m of [vitre, feu]) assert.doesNotMatch(m.customProgramCacheKey(), /rodbot-boue/);
});

test('arrêt d’urgence : il coupe l’aimant (autocollant du panneau, page 14) ; une tige non serrée tombe, une tige serrée reste', async () => {
  await charger();
  const { t } = await module_('simulateur/js/i18n.js'), { SCENARIOS, Evaluation, conseilDe } = await module_('simulateur/js/scenarios.js');
  const essai = async (quel, par) => {
    const { rb, foreuse, sys } = await monde(2), dits = [], ctx = { f: {}, rb, sys, foreuse };
    const ev = new Evaluation(ctx, { toast: m => dits.push(m), mission() {}, majEtapes() {}, majFautes() {} });
    ev.demarrer(SCENARIOS.find(s => s.id === 's6')); clearTimeout(ev.tFin);
    sys.bus = { toast: m => dits.push(m), evt: (n, d) => ev.evt(n, d), faute: c => ev.faute(c) };
    const tige = tenir(rb, rb.tiges.find(x => x.etat === 'bac').nom);
    if (par === 'aimant') { rb.mach = rb.machCible = 1; rb.tenuePar = 'aimant'; }
    rb.aimantOn = true; rb.j.epaule = 40; rb.j.slew = -60; rb.appliquer(); rb.evts.length = 0; dits.length = 0;
    const y = () => rb.centreTige(tige.obj).y, haut = y();
    if (quel === 'tele') sys.arretUrgence('tele'); else sys.auBouton(quel);
    for (let i = 0; i < 90; i++) { sys.pas(1 / 30, { j: {}, mach: 0 }); rb.majTiges(1 / 30, foreuse, false); sys.evenementsMachine(); }
    assert.equal(rb.aimantOn, false, quel + ' : aimant coupé');
    return { tenue: rb.tigeTenue === tige, etat: tige.etat, chute: haut - y(), fautes: ev.fautes, dits };
  };
  for (const quel of ['tele', 'panneau', 'chassis', 'leviers']) {
    const a = await essai(quel, 'aimant');
    assert.ok(!a.tenue && a.etat !== 'main' && a.chute > 0.5, quel + ' : la tige tombe et reste en bas : ' + a.chute.toFixed(2));
    assert.deepEqual(a.fautes.map(f => f.code), ['f_chute'], quel);
    assert.ok(a.dits.includes(t('t_au_aimant')), quel + ' : le message dit pourquoi');
    assert.deepEqual(conseilDe(a.fautes[0]), ['cs_chute_au', 14, 14], 'le bilan aussi');
    const p = await essai(quel, 'pince');
    assert.ok(p.tenue && p.etat === 'main' && Math.abs(p.chute) < 0.02 && !p.fautes.length, quel + ' : serrée, elle reste');
  }
  // scénario 6 : la tige est serrée avant de la lever et de pivoter, donc avant que la personne entre ; l'aide le dit aussi
  const k = SCENARIOS.find(s => s.id === 's6').etapes.map(e => e.k);
  assert.deepEqual(k.slice(1, 5), ['st_saisir', 'st_serrer', 'st_lever', 'st_arret_personne']);
  const main = require('node:fs').readFileSync(path.join(racine, 'simulateur/js/main.js'), 'utf8');
  assert.match(main, /L’arrêt d’urgence coupe l’aimant : une tige non serrée tombe\./); assert.match(main, /The e-stop cuts the magnet: a rod that is not clamped falls\./);
});

test('redémarrer avec une tige dans le grappin : l’étape et le réarmement disent de regarder le grappin, avec les mots de la formation', async () => {
  const { rb, sys, R } = await monde(2), { t } = await module_('simulateur/js/i18n.js'), dits = [], app = require('node:fs').readFileSync(path.join(racine, 'app.js'), 'utf8');
  sys.bus = { toast: m => dits.push(m), evt() {}, faute() {} };
  const redemarrer = () => { dits.length = 0; sys.arretUrgence('tele'); R.au = false; sys.teleOn = sys.appaire = true; sys.rearmement(); assert.ok(sys.securite && !sys.arret, 'réarmé'); return dits.includes(t('t_rearm_tige')); };
  sys.pretDirect();
  assert.equal(redemarrer(), false, 'grappin vide : rien à dire');
  tenir(rb, rb.tiges.find(x => x.etat === 'bac').nom);
  assert.equal(redemarrer(), true, 'tige serrée : on le dit');
  const [, fr, en] = require('node:fs').readFileSync(path.join(racine, 'simulateur/js/i18n.js'), 'utf8').match(/ st_redemarrer: \['([^']*)', '([^']*)'\]/);
  assert.match(fr, /^Regarder d’abord le grappin : une tige peut y être\./); assert.match(en, /^Look at the gripper first: a rod may be in it\./);
  // mêmes mots que la leçon 5.2 (app.js, DANGER)
  assert.ok(app.includes('Regarder d\'abord le grappin : une tige qui tombe peut tuer.') && app.includes('Look at the gripper first: a falling rod can kill.'));
});

test('bilan : le conseil est celui de la cause (pièce touchée, aimant coupé, paroi en DIRECT, en roulant), pas seulement du code de la faute', async () => {
  const { rb, foreuse, sys, R, poser } = await monde(2), { SCENARIOS, Evaluation, conseilDe } = await module_('simulateur/js/scenarios.js');
  const ctx = { f: {}, rb, sys, foreuse }, ev = new Evaluation(ctx, { toast() {}, mission() {}, majEtapes() {}, majFautes() {} });
  sys.bus = { toast() {}, evt: (n, d) => ev.evt(n, d), faute: c => ev.faute(c) };
  const conseil = (mode, prepare, js1 = {}, js3 = {}, s = 12) => {
    ev.demarrer(SCENARIOS.find(x => x.id === 's2')); clearTimeout(ev.tFin); sys.mode = mode; rb.contact = rb.touche = null; rb.coince = false; sys.fauteContact = null;
    for (const k in rb.v) rb.v[k] = 0;
    prepare(); sys.pas(1 / 30, { j: {}, mach: 0 });
    for (let i = 0; i < s * 10 && !ev.fautes.length; i++) { manette(sys, R, 0.1, js1, js3); for (let n = 0; n < 3; n++) rb.majTiges(1 / 30, foreuse, false); sys.evenementsMachine(); }
    assert.ok(ev.fautes.length, 'une faute'); const f = ev.fautes[0], c = conseilDe(f);
    return [f.code, c[0], c[1]];
  };
  rb.mach = rb.machCible = 1;
  // grappin vide descendu sur le châssis, à côté du bac
  assert.deepEqual(conseil('DIRECT', () => poser({ slew: 155, epaule: 20, tele: 0, poignet: -20, rot: 90, incl: 0 }), { y: 1 }), ['f_machine', 'cs_chassis', null]);
  // tige tournée, télescope rentré : la tourelle
  assert.deepEqual(conseil('DIRECT', () => { poser({ slew: 90, epaule: 40, tele: 0, poignet: -40, rot: 90, incl: 0 }); tenir(rb, 'TIGE_10'); }, {}, { tw: 1 }), ['f_machine', 'cs_tourelle', null]);
  // aimant coupé, mâchoires ouvertes
  assert.deepEqual(conseil('DIRECT', () => { poser({ slew: -60, epaule: 40, tele: 0.2, poignet: -40, rot: 90, incl: 0 }); rb.mach = rb.machCible = 1; rb.tenuePar = 'aimant'; rb.aimantOn = true; R.aimant = 'bas'; }), ['f_chute', 'cs_chute_aimant', 14]);
  // paroi touchée en pivotant, en DIRECT : pas un mot sur la TRAJECTOIRE
  assert.deepEqual(conseil('DIRECT', () => { rb.racine.position.x = -6.2; poser({ slew: 90, epaule: 30, tele: 0.8, poignet: -30, rot: 0, incl: 0 }); }, { x: -1 }), ['f_mur', 'cs_mur_direct', null]);
  // en reculant contre la foreuse : regarder le chemin (page 53)
  assert.deepEqual(conseil('DEPLENT', () => { rb.verins = [0, 0, 0, 0]; rb.racine.position.x = 0; rb.racine.rotation.y = 1.57; poser({ slew: 0, epaule: 3, tele: 0, poignet: -3, rot: 0, incl: 0 }); }, { y: -1 }, { y: -1 }), ['f_foreuse', 'cs_route', 53]);
});

test('scénario 7 : une tige lâchée sur les autres roule dans la place libre d’à côté ; elle est rangée, sans monter ni sauter', async () => {
  const { rb, sys } = await monde(0), { THREE } = base, R2 = 2 * rb.rayonTige, { t } = await module_('simulateur/js/i18n.js');
  const nom = z => rb.tiges.find(x => x.etat === 'bac' && Math.abs(rb.cases[x.cas].z - z) < 0.02 && rb.cases[x.cas].row === 1), a = nom(-0.459), b = nom(-0.328);
  // la 1re tige rapportée est au milieu du bac, là où le point PLATEAU 1 mène aussi la 2e
  rb.cases[a.cas].occupee = null; const ia = rb.cases.findIndex(c => c.row === 1 && Math.abs(c.z + 0.066) < 0.01); rb.ranger(a, { i: ia, x: rb.cases[ia].x, sens: 1 });
  const dos = z => Math.max(rb.cases[0].y, ...rb.cases.filter(c => c.occupee && Math.abs(c.z - z) < R2).map(c => c.y + Math.sqrt(R2 * R2 - (c.z - z) ** 2)));
  for (const z of [-0.4, -0.26, -0.18, -0.14, -0.1, -0.066, 0, 0.03, 0.13, 0.24, 0.3, 0.33]) {
    if (b.cas >= 0) { rb.cases[b.cas].occupee = null; b.cas = -1; }
    const o = b.obj; rb.scene.attach(o); o.position.copy(rb.caisse.localToWorld(new THREE.Vector3(rb.cases[0].x, dos(z), z))); o.quaternion.identity(); b.etat = 'chute'; b.chute = { v: 0, y0: o.position.y }; rb.evts.length = 0;
    let av = o.position.clone();
    for (let i = 0; i < 90 && b.etat === 'chute'; i++) {
      rb.majTiges(1 / 30, null, false); const c = rb.centreTige(o), l = rb.caisse.worldToLocal(c.clone());
      assert.ok(c.y < av.y + 0.004, `z ${z} : elle monte de ${c.y - av.y}`); assert.ok(Math.abs(c.z - av.z) < 0.02, `z ${z} : saut de côté`); av = c;
      for (const k of rb.cases) if (k.occupee && k.occupee !== o) assert.ok(Math.hypot(k.z - l.z, k.y - l.y) > R2 - 0.006, `z ${z} : dans une autre tige`);
    }
    const e = rb.evts.find(x => x.t === 'pose'); assert.equal(b.etat, 'bac', 'z ' + z); assert.equal(e.ou, 'bac'); assert.ok(e.chute < 0.15, 'rouler dans le creux n’est pas une chute');
  }
  // sans place à côté : le message dit de se décaler, pas « hors du bac », et ce n'est pas une faute
  const dits = [], fautes = []; sys.bus = { toast: m => dits.push(m), evt() {}, faute: c => fautes.push(c) };
  rb.evts.push({ t: 'pose', ou: 'machine', chute: 0.01, tige: b, surTiges: true }); sys.evenementsMachine();
  assert.ok(dits.includes(t('t_posee_tiges')), dits.join()); assert.deepEqual(fautes, []);
});

test('reprendre une tige tombée : la prise au sol ou sur le RodBot n’est pas une faute, la pousser vers le bas en reste une', async () => {
  const { rb, foreuse, sys, R, evts, poser } = await monde(2), { THREE } = base, dits = [];
  sys.pretDirect(); sys.bus = { toast: m => dits.push(m), evt() {}, faute: c => evts.push(c + (sys.cause ? ':' + sys.cause : '')) };
  const au = (c, h, rot) => rb.poseVers(new THREE.Vector3(c.x, c.y + h, c.z), 0, { rot, incl: 0 });
  /** La tige tombe de la pose p, puis le grappin ouvert vient se poser dessus en LINÉAIRE, aimant en marche. */
  const reprise = p => {
    sys.mode = 'DIRECT'; R.aimant = 'bas'; poser(p); const t = tenir(rb, 'TIGE_10'); rb.mach = rb.machCible = 1; rb.relacher();
    for (let i = 0; i < 180 && t.etat === 'chute'; i++) rb.majTiges(1 / 30, foreuse, false);
    const c = rb.centreTige(t.obj), ax = rb.axeTige(t.obj), piv = rb.axePivot(new THREE.Vector3());
    let rot = ((Math.atan2(-ax.z, ax.x) - Math.atan2(-(c.z - piv.z), c.x - piv.x)) * 180 / Math.PI + 90) % 180; if (rot > 90) rot -= 180;
    let h = 0.3; while (h > 0.1 && !au(c, h, rot)) h -= 0.05;
    for (const k in rb.v) rb.v[k] = 0; poser(au(c, h, rot)); rb.contact = rb.touche = null; rb.coince = false; rb.evts.length = evts.length = dits.length = 0;
    sys.mode = 'LINEAIRE'; R.aimant = 'haut';
    for (let i = 0; i < 80 && !rb.tigeTenue; i++) manette(sys, R, 0.1, { y: 0.35 });
    assert.ok(rb.tigeTenue === t, 'prise : ' + JSON.stringify([c, rot, h, rb.j, rb.contact, rb.touche, sys.mode, evts])); return { t, y: c.y, etat: t.repos && t.repos.code };
  };
  for (const [nom, p, code] of [['au sol', { slew: 130, epaule: 20, tele: 0.3, poignet: -20, rot: 90, incl: 0 }, 'f_sol'], ['sur le RodBot', { slew: -20, epaule: 24, tele: 0.3, poignet: -24, rot: 70, incl: 0 }, 'f_machine']]) {
    const a = reprise(p); assert.equal(a.etat, code, nom);
    manette(sys, R, 0.5, { y: 0.35 });   // l'apprenant lâche la manette une demi-seconde après la prise
    manette(sys, R, 4, { y: -0.5 });
    assert.ok(rb.centreTige(a.t.obj).y > a.y + 0.1, nom + ' : levée'); assert.deepEqual(evts, [], nom + ' : aucune faute'); assert.equal(a.t.repos, null, nom);
    // prise, puis poussée vers le bas pendant 3 s : une faute
    rb.tigeTenue = null; rb.tenuePar = null; const b = reprise(p); manette(sys, R, 3, { y: 0.5 });
    assert.deepEqual(evts.map(x => x.split(':')[0]), [code], nom + ' : poussée'); if (code === 'f_sol') assert.equal(evts[0], 'f_sol:ramasser');
    assert.ok(rb.centreTige(b.t.obj).y > b.y - 0.012, nom + ' : elle ne s’enfonce pas'); rb.tigeTenue = null; rb.tenuePar = null;
  }
  // levée puis redescendue au sol : la règle ordinaire
  const c = reprise({ slew: 130, epaule: 20, tele: 0.3, poignet: -20, rot: 90, incl: 0 }); manette(sys, R, 4, { y: -0.5 }); assert.deepEqual(evts, []);
  for (let i = 0; i < 80 && !evts.length; i++) manette(sys, R, 0.1, { y: 0.5 });
  assert.deepEqual(evts, ['f_sol'], 'reposée au sol par le mât'); assert.ok(c.t.repos === null);
});

// les textes de i18n.js, tels qu'écrits (français, anglais)
const textesSim = () => new Function('return ' + require('node:fs').readFileSync(path.join(racine, 'simulateur/js/i18n.js'), 'utf8').match(/const T = (\{[\s\S]*?\n\});/)[1])();

test('chemin et fin de tâche : le scénario 5 commence par regarder le chemin (p. 53), le 4 dit à quoi sert POINT 1 (p. 61) et de supprimer les points (p. 64)', async () => {
  const { sys } = await monde(2), { SCENARIOS } = await module_('simulateur/js/scenarios.js'), { LISTE_POINTS } = await module_('simulateur/js/controle.js'), T = textesSim();
  assert.match(T.s5_d[0], /^Avant de rouler, regardez tout le chemin.*signaleur \(manuel, page 53\).*35°.*28°.*\(page 9\)/);
  assert.match(T.s5_d[1], /^Before you crawl, look at the whole path.*spotter \(manual, page 49\).*35°.*28°.*\(page 9\)/);
  // même tableau, ligne suivante : 28° suffit pour rouler, pas pour travailler. Dit au moment de se remettre au poste.
  assert.match(T.st_stabs_bas[0], /manipuler des tiges : pente de 15° au plus \(page 9\)$/); assert.match(T.st_stabs_bas[1], /handle rods: 15° slope at most \(page 9\)$/);
  assert.match(T.s4_d[0], /POINT 1.*contourner \(page 61\)/); assert.match(T.s4_d[1], /POINT 1.*\(page 57\)/);
  const s4 = SCENARIOS.find(x => x.id === 's4');
  assert.equal(s4.bilan({ f: {} }), null, 'aucun point enregistré : rien à supprimer');
  assert.deepEqual(s4.bilan({ f: { ptForeuse: true } }), { cle: 'bi_points', page: 'cs_page', p: [64, 60] });
  // le geste donné par le bilan marche : réglage ouvert, le point en surbrillance, ENR. vers le bas (p. 60)
  sys.pretDirect(); sys.config = true;
  for (const p of ['FOREUSE', 'ATTENTE', 'LIMSUP', 'LIMINF']) { sys.points[p] = { j: { ...sys.rb.j }, y: 1 }; sys.sel = LISTE_POINTS.indexOf(p); sys.enregistrer(false); assert.ok(!sys.points[p], p + ' supprimé'); }
  // point ATTENTE : la consigne et les deux refus donnent la distance du manuel, environ 2 pieds vers INT. (p. 60 ; anglais, p. 57)
  for (const c of ['st_pt_attente', 't_ptr_pres', 't_ptr_loin']) { assert.match(T[c][0], /environ 60 cm \(2 pieds\) de FOREUSE/, c); assert.match(T[c][1], /about 60 cm \(2 feet\) from DRILL/, c); }
  for (const c of ['st_pt_attente', 't_ptr_pres']) { assert.match(T[c][0], /LINÉAIRE.*INT\./, c); assert.match(T[c][1], /LINEAR mode, move IN/, c); }
});

test('redémarrage manette tenue : rien ne bouge, un message dit de lâcher ; au neutre, tout repart (évaluation des risques, réf. 2.3 et 4.11)', async () => {
  const { rb, sys, R, poser } = await monde(2), { t } = await module_('simulateur/js/i18n.js'), { cibleBlocage } = await module_('simulateur/js/repere.js'), dits = [];
  sys.bus = { toast: m => dits.push(m), evt() {}, faute() {} };
  const pas = (s, js1 = {}) => { R.js1 = { x: 0, y: 0, tw: 0, ...js1 }; R.js3 = { x: 0, y: 0, tw: 0 }; for (let i = 0; i < s * 30; i++) sys.pas(1 / 30, { j: {}, mach: 0 }); };
  const redemarrer = js1 => { sys.arretUrgence('tele'); pas(1, js1); R.au = false; sys.teleOn = sys.appaire = true; sys.rearmement(); pas(3, js1); };
  sys.pretDirect(); poser({ slew: 40, epaule: 45, tele: 0.4, poignet: -45, rot: 0, incl: 0 });
  for (const mode of ['DIRECT', 'LINEAIRE', 'STABS']) {
    redemarrer({ x: 1 }); R.evts.push({ t: 'mode', mode }); dits.length = 0; sys.tIgnore = -9;
    const j0 = { ...rb.j }, v0 = [...rb.verins]; pas(2, { x: 1 });
    assert.equal(sys.mode, mode); assert.deepEqual(rb.j, j0, mode + ' : le mât ne bouge pas'); assert.deepEqual(rb.verins, v0, mode + ' : les stabilisateurs non plus');
    assert.ok(dits.includes(t('t_depart')), mode + ' : le message le dit'); assert.equal(sys.blocage().k, 'q_depart');
    assert.deepEqual(cibleBlocage('q_depart', {}), { cible: null, et: 'r_lacher' });
    pas(0.1); assert.equal(sys.blocage(), null, 'manettes au neutre');
    pas(1, { x: mode === 'STABS' ? -1 : 1 }); assert.ok(mode === 'STABS' ? rb.verins.some((v, i) => v !== v0[i]) : Math.abs(rb.j.slew - j0.slew) > 1, mode + ' : tout repart');
    pas(1);
  }
  // manettes lâchées pendant le redémarrage : aucun détour, aucun message
  redemarrer({}); R.evts.push({ t: 'mode', mode: 'DIRECT' }); dits.length = 0; const s0 = rb.j.slew; pas(1, { x: 1 });
  assert.ok(Math.abs(rb.j.slew - s0) > 1); assert.ok(!dits.includes(t('t_depart')));
});

test('avertisseur : il sonne au passage entre le mât et les chenilles, dans les deux sens, pas entre DIRECT et LINÉAIRE (évaluation des risques, réf. 4.10)', async () => {
  const { rb, sys, R } = await monde(2);
  R.klaxon = null; R.js1 = { x: 0, y: 0, tw: 0 }; R.js3 = { x: 0, y: 0, tw: 0 }; R.js2 = 0;
  const sonne = mode => { R.evts.push({ t: 'mode', mode }); let n = 0; for (let i = 0; i < 60; i++) { sys.pas(1 / 30, { j: {}, mach: 0 }); if (sys.klaxonActif) n++; } assert.equal(sys.mode, mode); assert.ok(!sys.klaxonActif, 'il se tait seul'); return n; };
  sys.pretDirect(); rb.mach = rb.machCible = 1;
  assert.deepEqual(['DIRECT', 'LINEAIRE', 'DIRECT'].map(sonne), [0, 0, 0]);
  assert.ok(sonne('DEPLENT') > 5, 'du mât aux chenilles'); assert.ok(sonne('LINEAIRE') > 5, 'des chenilles au mât');
  assert.equal(sonne('STABS'), 0); assert.ok(sonne('DEPLENT') > 5, 'ordre normal du déplacement : mât, STABS, puis chenilles'); assert.equal(sonne('VEILLE'), 0); assert.equal(sonne('DEPLENT'), 0);
});

test('bout du pivotement : le message dit de revenir dans l’autre sens ; le réglage n’est cité que pour une limite resserrée et en dépannage (p. 32)', async () => {
  const { sys, R, poser } = await monde(2), { t } = await module_('simulateur/js/i18n.js'), { BUTEES_USINE } = await module_('simulateur/js/controle.js'), dits = [];
  sys.bus = { toast: m => dits.push(m), evt() {}, faute() {} };
  sys.pretDirect(); R.evts.push({ t: 'mode', mode: 'DIRECT' }); manette(sys, R, 0.2);
  const bout = slew => { poser({ slew, epaule: 45, tele: 0.4, poignet: -45, rot: 0, incl: 0 }); for (const k in sys.rb.v) sys.rb.v[k] = 0; dits.length = 0; sys.tButeeSlew = null; for (let i = 0; i < 40 && !dits.length; i++) manette(sys, R, 0.1, { x: slew > 0 ? -1 : 1 }); for (let i = 0; i < 40 && !dits.length; i++) manette(sys, R, 0.1, { x: slew > 0 ? 1 : -1 }); return [...dits]; };
  assert.deepEqual(bout(145), [t('t_fin_slew')]); assert.deepEqual(bout(-145), [t('t_fin_slew')]);
  assert.match(t('t_fin_slew'), /Revenez dans l’autre sens/); assert.doesNotMatch(t('t_fin_slew'), /IHM|Étalonnage/);
  sys.aideCachee = true; assert.deepEqual(bout(145), [t('t_butee_slew')], 'scénario 9'); sys.aideCachee = false;
  sys.butees = [BUTEES_USINE[0] + 40, BUTEES_USINE[1] - 40]; assert.deepEqual(bout(105), [t('t_butee_slew')], 'limite resserrée');
});

test('tige livrée, grappin encore autour : pivoter coince, le message et 🆘 disent de reculer tout droit d’abord', async () => {
  const { rb, foreuse, sys } = await monde(2), { t } = await module_('simulateur/js/i18n.js'), dits = [];
  sys.bus = { toast: m => dits.push(m), evt() {}, faute() {} }; sys.pretDirect(); sys.mode = 'DIRECT';
  const contact = (quoi, etat) => { foreuse.etat = etat; rb.contact = quoi; rb.evts.push({ t: 'contact', quoi }); sys.tContact = -9; dits.length = 0; sys.evenementsMachine(); return [dits[0], (sys.blocage() || {}).k]; };
  for (const quoi of ['c_tiges', 'c_griffes']) assert.deepEqual(contact(quoi, 'degage'), [t('t_contact_degage'), 'q_contact_degage'], quoi);
  // ailleurs, rien ne change
  assert.deepEqual(contact('c_griffes', 'attente'), [t('t_contact_griffes'), 'q_contact']);
  assert.ok(contact('c_tiges', 'attente')[0].startsWith(t('t_contact_tiges')));
});

test('déplacement : le RodBot s’arrête dès que son flanc touche la foreuse, aussi entre deux coins, avec moins de 5 cm de recouvrement', async () => {
  const { rb, evts, poser } = await monde(false), { FOREUSE, V_RALENTI } = { ...await module_('simulateur/js/env.js'), ...await module_('simulateur/js/controle.js') }, r = rb.racine, C = FOREUSE.chassis;
  poser({ slew: 0, epaule: 0, tele: 0, poignet: 0, rot: 0, incl: 0 }); rb.verins = [0, 0, 0, 0];
  // recouvrement mesuré à part : points serrés sur le contour et dans le rectangle du RodBot, enfoncés dans le pied (disque) ou dans le châssis
  const enfonce = () => {
    const a = r.rotation.y, c = Math.cos(a), s = Math.sin(a); let m = 0;
    for (let i = -31; i <= 31; i++) for (let k = -16; k <= 16; k++) {
      const x = i * 0.05, z = k * 0.78 / 16, X = r.position.x + c * x + s * z, Z = r.position.z - s * x + c * z;
      m = Math.max(m, 0.45 - Math.hypot(X - FOREUSE.x, Z - FOREUSE.z), Math.min(X - C.x0, C.x1 - X, Z - C.z0, C.z1 - Z));
    }
    return m;
  };
  const depart = (x, z, a) => { r.position.x = x; r.position.z = z; r.rotation.y = a; rb.chenilles.g = rb.chenilles.d = 0; rb.appliquer(); rb.evts.length = 0; };
  const touche = () => rb.evts.some(e => e.t === 'faute' && e.code === 'f_foreuse');
  // devant la foreuse, au point de travail : rien ne touche
  depart(0, 0, 0); assert.equal(rb.heurtChassis(), null);
  // le constat : chenille gauche 1 s, les deux 4 s, puis la gauche encore ; avant, le flanc entrait de 24 cm dans le pied avant l'arrêt
  const v = V_RALENTI || 0.42;
  for (let i = 0; i < 12 * 30 && !touche(); i++) { rb.rouler(1 / 30, v, i > 30 && i < 150 ? v : 0); assert.ok(enfonce() < 0.05, `à ${(i / 30).toFixed(1)} s : ${(enfonce() * 100).toFixed(0)} cm`); }
  // conduite au hasard (suite fixe) : jamais plus de 5 cm, ni dans le pied, ni dans le châssis
  let g = 7, contacts = 0; const alea = () => (g = (g * 16807) % 2147483647) / 2147483647;
  for (let n = 0; n < 24; n++) {
    depart(0, 0, 0);
    for (let j = 0; j < 8; j++) { const vg = (alea() * 2 - 1) * v, vd = (alea() * 2 - 1) * v; for (let i = 0; i < 90; i++) rb.rouler(1 / 30, vg, vd); assert.ok(enfonce() < 0.05, `essai ${n} : ${(enfonce() * 100).toFixed(0)} cm`); }
    if (touche()) contacts++;
  }
  assert.ok(contacts > 0, 'la conduite au hasard touche la foreuse au moins une fois');
  assert.deepEqual(evts, []);
});

/** L'écran de résultat de main.js, sur une page simulée : son texte, balises retirées. */
async function ecranResultat(langue, ...args) {
  const main = require('node:fs').readFileSync(path.join(racine, 'simulateur/js/main.js'), 'utf8'), { conseilDe } = await module_('simulateur/js/scenarios.js'), T = textesSim();
  const code = main.match(/\nui\.detail = [^\n]*\n/)[0] + main.match(/\nui\.resultat = \(sc, r, fautes\) => \{[\s\S]*?\n\};\n/)[0], page = {}, $ = id => page[id] || (page[id] = {}), ui = { viderToasts() {}, fenetre() {} };
  new Function('ui', '$', 't', 'lang', 'conseilDe', 'fmt', 'decimale', code)(ui, $, k => T[k][langue === 'en' ? 1 : 0], () => langue, conseilDe, s => Math.round(s) + ' s', String);
  ui.resultat(...args); return page.resultat.innerHTML.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ');
}

test('tige portée par l’aimant seul (autocollant, page 14) : dit dès que le mât l’emporte, rappelé au bilan sans point en moins ; la lever pour fermer, rien', async () => {
  const { rb, foreuse, sys, R, poser } = await monde(2), { SCENARIOS, Evaluation, conseilDe } = await module_('simulateur/js/scenarios.js'), { t } = await module_('simulateur/js/i18n.js'), T = textesSim();
  const dits = [], ev = new Evaluation({ f: {}, rb, sys, foreuse }, { toast: m => dits.push(m), mission() {}, majEtapes() {}, majFautes() {} });
  sys.bus = { toast: m => dits.push(m), evt: (n, d) => ev.evt(n, d), faute: c => ev.faute(c) };
  const MSG = t('t_aimant_seul'), dit = () => dits.filter(m => m === MSG).length;
  /** Tige à l'aimant, mâchoires ouvertes, rien autour ; puis le geste. Rend le nombre de messages. */
  const essai = (mode, geste) => {
    ev.demarrer(SCENARIOS.find(s => s.id === 's2')); clearTimeout(ev.tFin); sys.mode = mode; sys.tAimantSeul = null; R.aimant = 'haut'; rb.aimantOn = true;
    rb.tigeTenue = null; poser({ slew: 60, epaule: 24, tele: 0.3, poignet: -24, rot: 90, incl: 0 }); for (const k in rb.v) rb.v[k] = 0; sys.surveillerAimant();
    tenir(rb, 'TIGE_10'); rb.mach = rb.machCible = 1; rb.tenuePar = 'aimant'; dits.length = 0; assert.equal(rb.collision(), null, 'départ libre'); manette(sys, R, 0.2); geste(); return dit();
  };
  for (const mode of ['DIRECT', 'LINEAIRE']) {
    const y = () => rb.centreTige(rb.tigeTenue.obj).y; let y0 = 0;
    assert.equal(essai(mode, () => { y0 = y(); while (y() < y0 + 0.45) manette(sys, R, 0.1, { y: -0.6 }); rb.machCible = 0; manette(sys, R, 2); manette(sys, R, 3, { x: 1 }); }), 0, mode + ' : levée pour dégager, fermée, puis pivotée');
    assert.equal(rb.tenuePar, 'pince'); assert.deepEqual(ev.rappels, []);
    assert.equal(essai(mode, () => manette(sys, R, 2, { x: 1 })), 1, mode + ' : pivotée à l’aimant seul');
    assert.equal(rb.tenuePar, 'aimant'); assert.deepEqual(ev.fautes, [], 'aucune faute'); assert.deepEqual(ev.rappels.map(r => r.code), ['o_aimant']);
    const n = ev.note(), sans = { ...ev.note(), rappels: [] }; assert.equal(n.score, Math.round(100 * n.faites / n.n), 'aucun point en moins'); assert.equal(n.critique, false);
    assert.deepEqual(conseilDe(n.rappels[0]), ['cs_chute_au', 14, 14]);
    for (const [i, l] of ['fr', 'en'].entries()) {
      const e = await ecranResultat(l, ev.sc, n, ev.fautes); for (const k of ['retenir', 'o_aimant', 'cs_chute_au', 'aucune_faute']) assert.ok(e.includes(T[k][i]), l + ' : ' + k + ' : ' + e);
      assert.ok(e.includes(l === 'fr' ? '(manuel, page 14)' : '(manual, page 14)')); assert.ok(!(await ecranResultat(l, ev.sc, sans, ev.fautes)).includes(T.retenir[i]), 'rien à retenir : pas de titre');
    }
  }
  // on continue : le message revient toutes les 6 s, le bilan ne le dit qu'une fois
  assert.equal(essai('DIRECT', () => manette(sys, R, 10, { x: 0.35 })), 2); assert.equal(ev.rappels.length, 1);
  // aimant éteint, tige perdue : rien ; sur les chenilles, la tige est à ranger (un autre message), rien de plus ici
  rb.tigeTenue = null; rb.tenuePar = null; sys.surveillerAimant(); assert.equal(sys.priseAimant, null);
  essai('DIRECT', () => {}); dits.length = 0; sys.roule = true; rb.enMouvement = true; rb.racine.position.x -= 1; rb.appliquer(); sys.surveillerAimant(); assert.equal(dit(), 0); assert.equal(sys.priseAimant, null);
  sys.roule = false; rb.racine.position.x += 1; rb.appliquer();
  for (const [x, page] of [[T.t_aimant_seul[0], '(manuel, page 14)'], [T.t_aimant_seul[1], '(manual, page 14)']]) assert.ok(x.includes(page));
});

test('opérateur dans la zone du mât sans avoir marché (le RodBot est revenu vers lui) : averti avant tout geste du mât, 🆘 et le repère mènent à « Se déplacer »', async () => {
  const { sys } = await monde(0), { SCENARIOS, CONSEILS } = await module_('simulateur/js/scenarios.js'), { cibleBlocage } = await module_('simulateur/js/repere.js');
  const main = require('node:fs').readFileSync(path.join(racine, 'simulateur/js/main.js'), 'utf8'), T = textesSim(), dits = [];
  const evalu = { debut: 0, sc: SCENARIOS.find(s => s.id === 's6'), etat: [], etapes: [] }, e = { intrus: null, marche: null, tSansRouler: 0, roule: true, place: 'dp_dans_zone', postes: [{ ici: false, cle: 'dp_r_mur' }, { ici: false, cle: null }] };
  const code = main.match(/\nconst modeBras = [\s\S]*?\nfunction surveillerPlace\(\) \{[\s\S]*?\n\}/)[0].replace('function surveillerPlace() {', 'return () => { const { intrus, marche, tSansRouler } = e;');
  const voir = new Function('e', 'sys', 'evalu', 'ui', 't', 'etatOp', 'chenillesTournent', 'postes', code)(e, sys, evalu, { toast: m => dits.push(m) }, k => k, () => e.place, () => e.roule, () => e.postes);
  const quoi = () => new Function('sys', 't', 'intrus', 'evalu', 'ctx', 'foreuse', 'rb', 'valvesLimitees', 'ETAT_GARDE', main.match(/\nfunction messageQuoi\(\) \{([\s\S]*?)\n\}\n/)[1])(sys, k => k, e.intrus, evalu, { f: {} }, {}, sys.rb, () => false, {});
  const pas = (o = {}) => { Object.assign(e, o); dits.length = 0; for (let i = 0; i < 5; i++) voir(); return dits.join(); };
  sys.pretDirect(); sys.mode = 'DEPLENT';
  assert.equal(pas(), '', 'il roule : rien'); assert.equal(pas({ roule: false, tSansRouler: 0.3 }), ''); assert.equal(sys.opDansZone, false);
  assert.equal(pas({ tSansRouler: 0.6 }), 'dp_dans_zone', 'arrêté : une fois'); assert.equal(sys.opDansZone, true);
  assert.equal(quoi(), 'q_op_zone'); assert.equal(sys.blocage().k, 'q_op_zone'); assert.deepEqual(cibleBlocage('q_op_zone', {}), { cible: '#btn-deplacer', et: 'r_eloigner' });
  sys.mode = 'STABS'; assert.equal(pas(), '', 'les stabilisateurs ne bougent pas le mât');
  sys.mode = 'DIRECT'; assert.equal(pas(), 'dp_dans_zone', 'le mât devient commandable : redit avant le premier geste'); sys.mode = 'LINEAIRE'; assert.equal(pas(), '');
  evalu.debut = 50; assert.equal(pas(), 'dp_dans_zone', 'scénario lancé ainsi');
  // en dépannage aussi ; ailleurs, plus rien
  sys.aideCachee = true; assert.equal(quoi(), 'q_op_zone'); sys.aideCachee = false;
  assert.equal(pas({ marche: {} }), ''); assert.equal(sys.opDansZone, false, 'il marche'); assert.equal(pas({ marche: null, place: null }), ''); assert.equal(sys.blocage(), null);
  // plus urgent : le mât qui part seul, une autre personne qui entre
  sys.derive = 1; assert.equal(pas({ place: 'dp_dans_zone' }), ''); assert.equal(quoi(), T.q_inattendu[0]); sys.derive = 0;
  assert.equal(pas({ intrus: { etat: 'entre' } }), ''); assert.equal(quoi(), 'q_personne');
  // aucune place joignable : il est averti, mais 🆘 garde l'étape au lieu d'envoyer vers des places toutes refusées
  assert.equal(pas({ intrus: null, postes: [{ ici: false, cle: 'dp_r_chemin' }] }), 'dp_dans_zone'); assert.equal(sys.opDansZone, false);
  // la page le lit à chaque pas ; le conseil de la faute dit de s'éloigner, avec le bouton
  assert.match(main, /\n  surveillerRoulage\(dt\);\n  surveillerPlace\(\);\n/);
  const [fr, en] = T[CONSEILS.f_op_zone[0]]; assert.match(fr, /éloignez-vous du mât.*🚶 Se déplacer/); assert.match(en, /clear of the arm.*🚶 Move/);
  for (const [k, i, b] of [['q_op_zone', 0, '🚶 Se déplacer'], ['q_op_zone', 1, '🚶 Move']]) assert.ok(T[k][i].includes(b) && T.dp_titre[i] === b, 'le nom du bouton');
});

test('scénario 5 : pose de transport et place derrière la machine, avant de rouler ; prises seulement à l’arrivée, elles sont à refaire, mêmes points', async () => {
  const { rb, foreuse, sys, poser } = await monde(0), { SCENARIOS, Evaluation, GRAVITE } = await module_('simulateur/js/scenarios.js'), T = textesSim();
  const TRANSPORT = { slew: 0, epaule: 3, tele: 0, poignet: -3, rot: 0, incl: 0 }, LEVE = { ...TRANSPORT, epaule: 45, tele: 0.8, poignet: -45 };
  let derriere = false; const dits = [], ctx = { f: {}, rb, sys, foreuse, derriere: () => derriere }, ev = new Evaluation(ctx, { toast: m => dits.push(m), mission() {}, majEtapes() {}, majFautes() {} });
  const etapes = () => Object.fromEntries(ev.etapes.map((e, i) => [e.k, ev.etat[i]])), pas = () => { for (let i = 0; i < 6; i++) ev.pas(); };
  const debut = (x, mat, place) => { rb.chenilles.g = rb.chenilles.d = 0; rb.racine.position.set(x, 0, 0); rb.racine.rotation.y = 0; rb.verins = [0, 0, 0, 0]; rb.mach = rb.machCible = 1; poser(mat); derriere = place; ev.demarrer(SCENARIOS.find(s => s.id === 's5')); clearTimeout(ev.tFin); dits.length = 0; pas(); };
  // la machine part, puis s'arrête en x ; pendant ce temps, l'opérateur et le mât ne bougent pas
  const rouler = x => { rb.chenilles.g = rb.chenilles.d = 0.4; pas(); rb.racine.position.x = x; pas(); rb.chenilles.g = rb.chenilles.d = 0; pas(); };
  const fin = () => { rb.verins = [1, 1, 1, 1]; pas(); clearTimeout(ev.tFin); return ev.note(); };
  // bien fait
  debut(0, TRANSPORT, true); rouler(-5.3); assert.ok(fin().reussi); assert.deepEqual(dits, []);
  // mât levé pendant tout le trajet, pose prise à l'arrivée : manquée, le reste compte et le scénario finit
  debut(0, LEVE, true); rouler(-5.3); poser(TRANSPORT); pas();
  assert.deepEqual(etapes(), { st_pose_transport: null, st_stabs_haut: true, st_derriere: true, st_deplacer: true, st_stabs_bas: false });
  assert.deepEqual(dits, [T.t_trop_tard[0].replace('{n}', 1)]);
  let n = fin(); assert.equal(n.score, 80); assert.equal(n.reussi, false); assert.deepEqual(n.manque.map(m => [m.k, m.passe]), [['st_pose_transport', 'trop_tard']]);
  for (const [i, l] of ['fr', 'en'].entries()) { const e = await ecranResultat(l, ev.sc, n, ev.fautes); assert.ok(e.includes(T.refaire[i]) && e.includes(T.st_pose_transport[i] + ' (' + T.trop_tard[i] + ')'), e); }
  // à côté de la machine, puis derrière à l'arrivée ; elle l'a dépassé en roulant : ce n'est pas lui qui est allé derrière
  debut(0, TRANSPORT, false); rouler(-5.3); derriere = true; pas(); assert.equal(etapes().st_derriere, null); assert.equal(fin().reussi, false);
  debut(0, TRANSPORT, false); rb.chenilles.g = rb.chenilles.d = 0.4; pas(); rb.racine.position.x = -5.3; derriere = true; pas(); assert.equal(etapes().st_derriere, false, 'en roulant : rien'); rb.chenilles.g = rb.chenilles.d = 0; pas(); assert.equal(etapes().st_derriere, null);
  // il se corrige en route, machine arrêtée avant la zone : les étapes comptent
  debut(0, LEVE, false); rouler(-2); poser(TRANSPORT); derriere = true; pas(); rouler(-5.3); assert.ok(fin().reussi); assert.deepEqual(dits, []);
  // retour au poste : la pose, sans l'étape « derrière »
  debut(-5.3, LEVE, false); assert.ok(!('st_derriere' in etapes())); rouler(0); assert.equal(etapes().st_pose_transport, null); assert.equal(etapes().st_deplacer_poste, true);
  assert.deepEqual([GRAVITE.f_pose, GRAVITE.f_a_cote], [['majeure', 10], ['majeure', 10]], 'poids inchangés');
});

test('à reprendre, même avec une bonne note : conduites du toit touchées, ou RodBot déplacé mât levé ; le bilan dit pourquoi, la page et quoi refaire', async () => {
  const { rb, foreuse, sys, R, poser } = await monde(0), { SCENARIOS, Evaluation, NOTES } = await module_('simulateur/js/scenarios.js'), { lire: progres } = await module_('simulateur/js/progres.js'), T = textesSim();
  const BAS = { slew: 0, epaule: 3, tele: 0, poignet: -3, rot: 0, incl: 0 }, dits = [], bilans = [], ctx = { f: {}, rb, sys, foreuse, derriere: () => true };
  const ev = new Evaluation(ctx, { toast: m => dits.push(m), mission() {}, majEtapes() {}, majFautes() {}, resultat: (...x) => bilans.push(x) });
  sys.bus = { toast: m => dits.push(m), evt: (n, d) => ev.evt(n, d), faute: c => ev.faute(c) };
  const debut = (id, mat) => {
    rb.chenilles.g = rb.chenilles.d = 0; rb.racine.position.set(0, 0, 0); rb.verins = [0, 0, 0, 0]; rb.mach = rb.machCible = 1; for (const k in rb.v) rb.v[k] = 0; poser(mat);
    sys.derive = 0; sys.fauteContact = null; ev.demarrer(SCENARIOS.find(s => s.id === id)); clearTimeout(ev.tFin); sys.pretDirect(); sys.mode = 'DIRECT'; manette(sys, R, 0.2); dits.length = 0;
  };
  const mode = m => { R.evts.push({ t: 'mode', mode: m }); manette(sys, R, 0.1); }, rouler = s => { mode('DEPLENT'); R.js2 = 1; for (let i = 0; i < s * 30; i++) sys.pas(1 / 30, { j: {}, mach: 0 }); R.js2 = 0; manette(sys, R, 0.2); };
  const fin = () => { ev.etat = ev.etat.map(() => true); return ev.note(); };   // toutes les étapes faites
  const ecrans = async (n, k, pages) => {
    for (const [i, l] of ['fr', 'en'].entries()) {
      const e = await ecranResultat(l, ev.sc, n, ev.fautes), page = l === 'fr' ? `(manuel, page ${pages[0]})` : `(manual, page ${pages[1]})`;
      assert.ok(e.includes(T.echoue[i]) && !e.includes('✅'), e); assert.ok(e.includes(`👉 ${T[k][i]} ${page}`), e); assert.ok(e.includes(T.a_reprendre[i]), e); assert.ok(e.includes(T.seuil[i]), e);
    }
  };
  // conduites du toit : le grappin monte dessous et les touche. Arrêté juste avant, rien ne compte.
  const SOUS = { slew: 90, epaule: 50, tele: 0.8, poignet: 30, rot: 0, incl: 0 };
  debut('s2', SOUS); manette(sys, R, 4, { y: -1 }); const arret = rb.j.epaule;
  debut('s2', SOUS); while (rb.j.epaule < arret - 4) manette(sys, R, 0.1, { y: -1 }); while (rb.j.epaule < arret - 0.8) manette(sys, R, 0.1, { y: -0.15 }); manette(sys, R, 1);
  assert.ok(rb.j.epaule < arret, 'arrêté avant'); assert.deepEqual([ev.fautes, dits], [[], []]); let n = fin(); assert.deepEqual([n.score, n.reussi, n.reprendre], [100, true, []]);
  debut('s2', SOUS); manette(sys, R, 4, { y: -1 }); assert.deepEqual(ev.fautes.map(f => [f.code, f.grav, f.pts]), [['f_services', 'majeure', 15]]); assert.ok(dits.includes('⚠️ ' + (await module_('simulateur/js/i18n.js')).t('f_services')), 'le contact est dit');
  n = fin(); assert.deepEqual([n.score, n.reussi, n.critique, n.manque.length], [85, false, false, 0]); await ecrans(n, 'res_services', [55, 52]);
  // l'historique et la progression suivent ; un autre essai réussi avec une note plus basse montre sa propre note
  localStorage.m = {}; ev.terminer(); assert.equal(bilans.pop()[1].reussi, false);
  assert.deepEqual(JSON.parse(localStorage.getItem('rodbot-sim-resultats')).map(x => [x.id, x.score, x.reussi]), [['s2', 85, false]]); assert.deepEqual(progres(NOTES).s2, { score: 85, reussi: false, essais: 1 });
  // le mât part seul et touche : ce n'est pas la faute de l'opérateur
  debut('s2', { slew: 20, epaule: 66, tele: 0.8, poignet: 30, rot: 0, incl: 0 }); let seul = false; sys.derive = 1; for (let i = 0; i < 12 * 30 && !seul; i++) { sys.pas(1 / 30, { j: {}, mach: 0 }); seul = rb.touche === 'f_services'; } manette(sys, R, 1); sys.derive = 0; manette(sys, R, 1);
  assert.ok(seul, 'il touche'); assert.deepEqual(ev.fautes, []); assert.equal(fin().reussi, true);
  // rouler mât levé, puis le baisser en route : toutes les étapes, 90 %, à reprendre. Le mode le dit avant le premier geste.
  const LEVE = '⚠️ Le mât est levé'; assert.ok(T.t_ralenti_leve[0].startsWith(LEVE));
  debut('s5', { ...BAS, epaule: 45, poignet: -45 }); mode('DEPLENT'); assert.equal(dits.filter(m => m.startsWith(LEVE)).length, 1); assert.deepEqual(ev.fautes, []); rouler(1);
  assert.ok(rb.racine.position.x < -0.1, 'il a roulé'); poser(BAS); rouler(1); assert.deepEqual(ev.fautes.map(f => [f.code, f.grav, f.pts]), [['f_pose', 'majeure', 10]]);
  n = fin(); assert.deepEqual([n.score, n.reussi, n.critique, n.manque.length], [90, false, false, 0]); await ecrans(n, 'res_mat_leve', [53, 49]);
  // pose de transport, à 5° près : jamais « levé », aucun message
  for (const epaule of [0, 3, 7.9]) { debut('s5', { ...BAS, epaule }); rouler(1); assert.deepEqual([ev.fautes, dits.filter(m => m.startsWith(LEVE))], [[], []], 'levage ' + epaule); assert.equal(fin().reussi, true); }
  // mât baissé, mais de travers : la pose manque (10 points), le mât n'est pas levé
  debut('s5', { ...BAS, slew: 20 }); rouler(1); n = fin(); assert.deepEqual([ev.fautes.length, n.score, n.reussi, n.reprendre], [1, 90, true, []]);
  // puis levé et reparti en moins de 4 s, avant même l'arrêt complet : la faute n'est comptée qu'une fois, mais c'est à reprendre
  debut('s5', { ...BAS, slew: 20 }); rouler(0.3); mode('DIRECT'); poser({ ...BAS, epaule: 30, poignet: -30 }); rouler(0.3); assert.ok(ev.duree - ev.fautes[0].s < 4, 'en moins de 4 s'); n = fin(); assert.deepEqual([ev.fautes.length, n.score, n.reussi], [1, 90, false]); await ecrans(n, 'res_mat_leve', [53, 49]);
  // un nouveau scénario repart sans reproche ; en pratique libre, rien n'est à reprendre
  debut('s2', SOUS); assert.equal(fin().reussi, true); debut('libre', SOUS); manette(sys, R, 4, { y: -1 }); assert.deepEqual(ev.fautes.map(f => [f.code, f.reprendre]), [['f_services', false]]);
});

test('scénario 6 : « redémarrer » se coche seulement après un vrai arrêt d’urgence ; manettes lâchées, l’étape est sans objet', async () => {
  const { rb, foreuse, sys } = await monde(2), { SCENARIOS, Evaluation } = await module_('simulateur/js/scenarios.js'), T = textesSim();
  const dits = [], ctx = { f: {}, rb, sys, foreuse }, ev = new Evaluation(ctx, { toast: m => dits.push(m), mission() {}, majEtapes() {}, majFautes() {} });
  // la personne vient, l'opérateur arrête, elle ressort ; ensuite seule l'étape « redémarrer » est regardée
  const debut = (arret, intrus) => {
    ev.demarrer(SCENARIOS.find(s => s.id === 's6')); clearTimeout(ev.tFin); dits.length = 0; const i = ev.etapes.findIndex(e => e.k === 'st_redemarrer');
    ctx.intrus = intrus; if (arret) { sys.arretUrgence('tele'); ev.evt('au', 'tele'); }
    ctx.f.arretPersonne = ctx.f.personneSortie = true; ctx.intrus.dansZone = false; ev.etat = ev.etat.map((x, j) => j < i); ev.pas(); return i;
  };
  let i = debut(false, { dansZone: true, etat: 'dans' });
  assert.equal(ev.etat[i], null, 'pas cochée'); assert.deepEqual(dits, [], 'aucun reproche');
  ev.etat = ev.etat.map((x, j) => (j === i ? null : true)); const n = ev.note();
  assert.deepEqual([n.score, n.reussi, n.manque.length, n.sans], [100, true, 0, ['sans_au']]);
  for (const [k, l] of ['fr', 'en'].entries()) { const e = await ecranResultat(l, ev.sc, n, []); assert.ok(e.includes(`${n.n - 1} / ${n.n} · 1 ${T.sans_au[k]}`), e); assert.ok(!e.includes(T.refaire[k]) && !/hors service|out of service/.test(e), e); }
  // arrêt d'urgence, la personne déjà dans la zone ou encore en marche vers elle : il faut réarmer
  for (const intrus of [{ dansZone: true, etat: 'dans' }, { dansZone: false, etat: 'entre' }]) {
    i = debut(true, intrus); assert.equal(ev.etat[i], false, 'pas encore réarmé'); assert.ok(!ev.passees.size);
    assert.ok(!sys.actif); sys.pretDirect(); assert.ok(sys.actif); ev.evt('veille'); ev.pas(); assert.equal(ev.etat[i], true, 'réarmé');
  }
});

test('grappin posé de travers sur les tiges du bac : chaque nouveau geste bloqué redonne le message ; au scénario 10, « levez d’abord le mât », et ce geste dégage', async () => {
  const { rb, foreuse, sys, R, poser } = await monde(2), { SCENARIOS, Evaluation } = await module_('simulateur/js/scenarios.js'), { t } = await module_('simulateur/js/i18n.js');
  const dits = [], ev = new Evaluation({ f: {}, rb, sys, foreuse }, { toast: m => dits.push(m), mission() {}, majEtapes() {}, majFautes() {} });
  sys.bus = { toast: m => dits.push(m), evt: (n, d) => ev.evt(n, d), faute: c => ev.faute(c) };
  for (const [id, msg] of [['s10', t('t_contact_lever')], ['s2', t('t_contact_griffes')]]) {
    ev.ctx.defautVoulu = 'aucun'; ev.demarrer(SCENARIOS.find(s => s.id === id)); clearTimeout(ev.tFin); sys.mode = 'DIRECT'; rb.mach = rb.machCible = 1;
    // le mât descend jusqu'aux tiges, grappin en travers, puis tout est lâché
    poser({ slew: 0, epaule: 12, tele: 0, poignet: -12, rot: 0, incl: 0 }); manette(sys, R, 8, { y: 0.5 }); manette(sys, R, 5);
    const essai = (tw, s) => { const n = dits.length, r = rb.j.rot; manette(sys, R, s, {}, { tw }); manette(sys, R, 5); return [Math.abs(rb.j.rot - r) > 0.5, dits.slice(n)]; };
    for (const tw of [0.6, -0.6, 0.6]) assert.deepEqual(essai(tw, 2), [false, [msg]], id + ' ' + tw);
    assert.deepEqual(essai(0.6, 12), [false, [msg]], id + ' : manette tenue 12 s, dit une fois');
    manette(sys, R, 2, { y: -0.5 }); manette(sys, R, 5); assert.deepEqual(essai(0.6, 2), [true, []], id + ' : mât levé, la rotation est libre');
    assert.deepEqual(ev.fautes, []);
  }
});

test('livraison (scénarios 2, 3, 4 et 6), bac vide : la consigne et 🆘 disent « aucune tige à livrer » et mènent au scénario 7 ; dernière tige perdue en route, on le dit aussi', async () => {
  const { rb, foreuse, sys } = await monde(2), dits = [], missions = [], T = textesSim();
  const { SCENARIOS, Evaluation } = await module_('simulateur/js/scenarios.js'), { t } = await module_('simulateur/js/i18n.js');
  const ev = new Evaluation({ f: {}, rb, sys, foreuse }, { toast: m => dits.push(m), mission: sc => missions.push(sc), majEtapes() {}, majFautes() {}, resultat() { assert.fail('pas de note'); } });
  const lancer = id => { dits.length = missions.length = 0; ev.demarrer(SCENARIOS.find(s => s.id === id)); clearTimeout(ev.tFin); ev.pas(); };
  // 🆘 : la vraie fonction de main.js ; la machine, elle, n'a rien à dire
  const main = require('node:fs').readFileSync(path.join(racine, 'simulateur/js/main.js'), 'utf8'), corps = main.match(/function messageQuoi\(\) \{([\s\S]*?)\n\}/)[1];
  const quoi = () => new Function('sys', 't', 'intrus', 'evalu', 'ctx', 'foreuse', 'rb', 'valvesLimitees', 'ETAT_GARDE', corps)({ blocage: () => null, modeCourant: () => '' }, t, null, ev, ev.ctx, foreuse, rb, () => false, {});
  const sortir = x => { rb.cases[x.cas].occupee = null; foreuse.enfoncer(x); }, [garde, ...autres] = rb.tiges.filter(x => x.etat === 'bac');
  autres.forEach(sortir);
  // une seule tige au bac : tout commence comme d'habitude
  for (const id of ['s2', 's3', 's4', 's6']) { lancer(id); assert.ok(ev.etapes.length > 5 && !ev.sc.bloque, id); assert.deepEqual(dits, [], id); }
  // elle tombe hors de portée : dit une fois, 🆘 le redit ; reprise ou remise au bac, on n'en parle plus
  lancer('s2'); const cas = garde.cas, etat = (e, dehors) => { garde.etat = e; garde.dehors = dehors; for (let i = 0; i < 5; i++) ev.pas(); };
  etat('chute'); assert.deepEqual(dits, [], 'elle tombe encore'); etat('sol', 'posee'); assert.deepEqual(dits, [], 'posée à portée : on la reprend');
  etat('sol', 'loin'); assert.deepEqual(dits, [t('t_bac_fin')]); assert.equal(quoi(), t('t_bac_fin')); assert.ok(!ev.sc.bloque && ev.etapes.length, 'la note reste possible');
  etat('bac'); assert.notEqual(quoi(), t('t_bac_fin'));
  // bac vide : aucune étape qui ne viendrait jamais, une tige hors de portée n'y change rien
  for (const dehors of [null, 'loin', 'echappee']) {
    if (dehors) etat('sol', dehors); else { sortir(garde); }
    for (const id of ['s2', 's3', 's4', 's6']) {
      lancer(id); assert.deepEqual(ev.etapes, [], id); assert.equal(missions[0].desc, 't_bac_vide'); assert.equal(missions[0].vers, 's7'); assert.deepEqual(dits, [t('t_bac_vide')]); assert.equal(quoi(), t('t_bac_vide'));
      assert.equal(SCENARIOS.find(s => s.id === id).libre, undefined, 'le scénario d’origine n’est pas modifié');
    }
  }
  assert.match(T.t_bac_vide[0], /^ℹ️ Aucune tige à livrer.*👉.*scénario 7/); assert.match(T.t_bac_vide[1], /^ℹ️ No rod to deliver.*👉.*scenario 7/); assert.ok(cas >= 0);
  // le scénario 7, lui, a de quoi faire
  lancer('s7'); assert.ok(ev.etapes.length > 0 && !ev.sc.bloque); assert.equal(foreuse.mode, 'remontee');
});

test('deux contacts de même nom en moins de 4 s, causes différentes : une faute, mais le bilan donne aussi le deuxième conseil, sans point en moins', async () => {
  await charger();
  const { Evaluation, conseilDe, GRAVITE } = await module_('simulateur/js/scenarios.js'), T = textesSim(), sys = { temps: 0, cause: null };
  const ev = new Evaluation({ f: {}, sys }, { toast() {}, mission() {}, majEtapes() {}, majFautes() {} }), sc = { id: 'x', titre: 's2', init() {}, etapes: [{ k: 'st_aimant', ok: () => false }] };
  const contact = (temps, cause) => { sys.temps = temps; sys.cause = cause; ev.faute('f_machine'); }, dire = () => { const n = ev.note(); return [n.score, ev.fautes.map(f => f.cause), n.rappels.map(r => r.cause)]; };
  const debut = () => { sys.temps = 0; ev.demarrer(sc); ev.etat = [true]; }, reste = 100 - GRAVITE.f_machine[1];
  const [un, deux] = ['tourelle', 'chassis'].map(cause => T[conseilDe({ code: 'f_machine', cause })[0]]); assert.notEqual(un[0], deux[0]);
  debut(); contact(1, 'tourelle'); contact(3, 'chassis'); contact(3.5, 'chassis'); assert.deepEqual(dire(), [reste, ['tourelle'], ['chassis']]);
  for (const [i, l] of ['fr', 'en'].entries()) { const e = await ecranResultat(l, sc, ev.note(), ev.fautes); assert.ok(e.indexOf(un[i]) < e.indexOf(T.retenir[i]) && e.indexOf(T.retenir[i]) < e.indexOf(deux[i]), e); assert.equal(e.split(deux[i]).length, 2); }
  debut(); contact(1, 'tourelle'); contact(3, 'tourelle'); assert.deepEqual(dire(), [reste, ['tourelle'], []], 'même cause : rien de plus');
  debut(); contact(1, 'tourelle'); contact(3, 'chassis'); contact(9, 'chassis'); assert.deepEqual(dire(), [reste - GRAVITE.f_machine[1], ['tourelle', 'chassis'], []], 'comptée plus tard : le conseil n’est pas redit');
});
