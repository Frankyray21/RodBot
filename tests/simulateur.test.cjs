// Simulateur opérateur : cohérence de la version, des modules et des textes FR / EN.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const racine = path.join(__dirname, '..');
const lire = nom => fs.readFileSync(path.join(racine, nom), 'utf8');
const version = lire('app.js').match(/var APP_VERSION = '([^']+)'/)[1];
const html = lire('simulateur/index.html');
const modules = fs.readdirSync(path.join(racine, 'simulateur/js')).filter(f => f.endsWith('.js'));
const textes = () => {
  const src = lire('simulateur/js/i18n.js');
  return new Function('return ' + src.match(/const T = (\{[\s\S]*?\n\});/)[1])();
};

test('le simulateur porte la version de l’application', () => {
  const versions = [...html.matchAll(/\?v=([0-9.]+)/g)].map(m => m[1]).filter(v => v !== '187');
  assert.ok(versions.length >= modules.length + 1, 'modules et feuille de style versionnés');
  for (const v of versions) assert.equal(v, version);
});

test('la version affichée vient de la page, pas de l’adresse du module', () => {
  // hors ligne, le service worker peut servir la copie précachée de main.js, sans « ?v= »
  const main = lire('simulateur/js/main.js');
  assert.ok(!/import\.meta\.url\)\.searchParams/.test(main), 'la version ne se lit pas dans import.meta.url');
  assert.ok(html.includes('<script type="module" src="js/main.js?v=' + version + '">'), 'balise du module principal versionnée');
});

test('chaque module du simulateur passe par la carte d’importation', () => {
  const carte = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
  for (const f of modules) {
    if (f === 'main.js') { assert.ok(html.includes('js/main.js?v=' + version), 'main.js versionné'); continue; }
    assert.equal(carte['./js/' + f], './js/' + f + '?v=' + version, f);
  }
});

test('chaque texte du simulateur existe en français et en anglais', () => {
  const T = textes();
  for (const [cle, v] of Object.entries(T)) {
    assert.ok(Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'string'), cle);
    assert.equal(!!v[0], !!v[1], cle + ' : texte dans une seule langue');   // un texte vide (écran éteint) l’est dans les deux langues
  }
});

test('chaque clé de texte utilisée existe', () => {
  const cles = new Set(Object.keys(textes()));
  for (const m of html.matchAll(/data-t="([^"]+)"/g)) assert.ok(cles.has(m[1]), 'data-t ' + m[1]);
  for (const f of modules) {
    const src = lire('simulateur/js/' + f);
    for (const m of src.matchAll(/\bt\('([A-Za-z0-9_]+)'\)/g)) assert.ok(cles.has(m[1]), f + ' : ' + m[1]);
  }
  const sc = lire('simulateur/js/scenarios.js');
  for (const m of sc.matchAll(/\b(?:k|titre|desc): '([A-Za-z0-9_]+)'/g)) assert.ok(cles.has(m[1]), 'scénario : ' + m[1]);
  for (const m of sc.match(/export const GRAVITE = \{([\s\S]*?)\n\};/)[1].matchAll(/\b(f_[a-z_]+):/g)) assert.ok(cles.has(m[1]), 'faute : ' + m[1]);
});

test('chaque message, aide, étape et faute écrite dans le code existe', () => {
  // les messages passent aussi par toast() et les aides par { k: 'a_...' } : on cherche toutes les clés entre apostrophes
  const cles = new Set(Object.keys(textes()));
  const completees = new Set(['t_touche_', 't_hors_mode_']);   // clés complétées à l'exécution
  for (const f of modules.filter(f => f !== 'i18n.js')) {
    for (const m of lire('simulateur/js/' + f).matchAll(/'((?:t|a|st|f)_[A-Za-z0-9_]+)'/g)) {
      if (!completees.has(m[1])) assert.ok(cles.has(m[1]), f + ' : ' + m[1]);
    }
  }
});

test('chaque panne du dépannage a son symptôme, sa cause et sa page du guide (section 12)', () => {
  const cles = new Set(Object.keys(textes()));
  const bloc = lire('simulateur/js/scenarios.js').match(/export const PANNES = \{([\s\S]*?)\n\};/)[1];
  const pannes = [...bloc.matchAll(/^\s+([a-z_]+): \{ sy: '([a-z_]+)', p: \[(\d+), (\d+)\]/gm)];
  assert.ok(pannes.length >= 13, 'pannes : ' + pannes.length);
  for (const [, id, sy, fr, en] of pannes) {
    assert.ok(cles.has(sy), id + ' : ' + sy);
    assert.ok(cles.has('pn_' + id), 'pn_' + id);
    // guide de dépannage : pages 67 à 69 du manuel français, 63 à 65 du manuel anglais
    assert.ok([67, 68, 69].includes(+fr) && [63, 64, 65].includes(+en), id + ' : pages ' + fr + ', ' + en);
  }
  for (const k of cles) if (k.startsWith('pn_') && k !== 'pn_page') assert.ok(pannes.some(p => 'pn_' + p[1] === k), 'cause sans panne : ' + k);
});

test('vérifications du début de quart : chaque arrêt d’urgence a son essai, son nom et son défaut (2.4, 13.2)', () => {
  const cles = new Set(Object.keys(textes()));
  const sc = lire('simulateur/js/scenarios.js');
  const arrets = JSON.parse(sc.match(/export const ARRETS = (\[[^\]]*\]);/)[1].replace(/'/g, '"'));
  assert.deepEqual(arrets, ['tele', 'panneau', 'chassis', 'leviers'], 'les quatre arrêts d’urgence du manuel (2.4)');
  for (const q of arrets) for (const k of ['st_v_au_' + q, 'au_' + q, 'dv_' + q]) assert.ok(cles.has(k), k);
  for (const k of ['dv_aucun', 'dv_page', 'dv_page_ok', 'signaler', 'sans_objet', 'reste']) assert.ok(cles.has(k), k);
  // pages [FR, EN] : 2.3, ne pas utiliser un RodBot qui ne marche pas bien ; tableau des inspections régulières (13.2)
  assert.ok(/export const PAGES_VERIF = \{ defaut: \[12, 11\], ok: \[72, 67\] \}/.test(sc), 'pages du manuel');
  // chaque quart (6.5, page 20) : l'interrupteur d'inclinaison ; chaque jour (13.2, page 72) : flexibles, conduites et câbles, avant « prêt pour le quart »
  const s10 = sc.match(/id: 's10'[\s\S]*?\n  \},/)[0], rang = k => s10.indexOf("k: '" + k + "'"), T = textes();
  for (const k of ['st_v_flexibles', 'st_v_inclin']) assert.ok(rang(k) > 0 && rang(k) < rang('st_v_pret') && cles.has(k), k);
  assert.ok(/flexibles/.test(T.st_v_flexibles[0]) && /câbles/.test(T.st_v_flexibles[0]) && /hoses/.test(T.st_v_flexibles[1]) && /cables/.test(T.st_v_flexibles[1]));
  assert.ok(T.st_v_inclin[0].includes('page 20') && T.st_v_inclin[1].includes('page 19'));
  assert.match(lire('simulateur/js/main.js'), /if \(!arret\) bus\.evt\('place', id\);/);
  // les mouvements testés sans tige : les six articulations, puis le grappin
  const mouv = sc.match(/export const MOUVEMENTS = \{([^}]*)\}/)[1];
  for (const k of ['slew', 'epaule', 'tele', 'poignet', 'rot', 'incl']) assert.ok(new RegExp('\\b' + k + ': ').test(mouv), k);
  // l'arrêt d'urgence défectueux ne coupe rien : ni le circuit câblé, ni la télécommande
  const ctl = lire('simulateur/js/controle.js');
  assert.ok(/get auCable\(\) \{[^\n]*d !== 'panneau'[^\n]*d !== 'chassis'[^\n]*d !== 'leviers'/.test(ctl), 'circuit câblé');
  assert.ok(/get auActif\(\) \{[^\n]*this\.auDefaut !== 'tele'/.test(ctl), 'télécommande');
  // l'entretien le répare avant le scénario suivant
  assert.ok(/remiseAZero\(\) \{[\s\S]*?this\.auDefaut = null;/.test(ctl), 'défaut réparé au scénario suivant');
});

test('courbe des manettes (8.4) : 0 linéaire, 1 à 3 plus douces, même vitesse à fond, sur chaque axe', () => {
  const ctl = lire('simulateur/js/controle.js');
  const courbes = JSON.parse(ctl.match(/export const COURBES = (\[[^\]]*\]);/)[1]);
  assert.equal(courbes.length, 4, 'quatre courbes, de 0 à 3, comme l’écran de l’IHM');
  assert.equal(courbes[0], 1, 'courbe 0 : linéaire');
  for (let i = 1; i < courbes.length; i++) assert.ok(courbes[i] > courbes[i - 1], 'chaque niveau plus doux que le précédent');
  const f = new Function('return ' + ctl.match(/export const courbeManette = ([^;]*);/)[1].replace(/COURBES/g, JSON.stringify(courbes)))();
  for (let n = 0; n < 4; n++) {
    assert.equal(f(1, n), 1); assert.equal(f(-1, n), -1); assert.equal(f(0, n), 0);
    assert.ok(Math.abs(f(0.5, n) + f(-0.5, n)) < 1e-12, 'symétrique');
  }
  assert.ok(f(0.5, 2) < f(0.5, 1) && f(0.5, 1) < f(0.5, 0), 'plus doux au début de la course');
  // les six axes des deux manettes passent par la courbe, en DIRECT comme en LINÉAIRE
  const manuel = ctl.match(/\n  manuel\(m, cmd, f\) \{([\s\S]*?)\n  \}\n/)[1];
  for (const a of ['R.js1.x', 'R.js1.y', 'R.js1.tw', 'R.js3.x', 'R.js3.y', 'R.js3.tw']) {
    assert.ok(manuel.includes('c(' + a + ')'), a + ' passe par la courbe');
    assert.equal(manuel.split(a).length - 1, 1, a + ' n’est lu qu’une fois');
  }
  // réglage de la machine : la remise à zéro d'un scénario ne le change pas ; textes des quatre niveaux
  const remise = ctl.match(/\n  remiseAZero\(\) \{([\s\S]*?)\n  \}\n/);
  assert.ok(remise && !/this\.courbe\b/.test(remise[1]), 'courbe gardée d’un scénario à l’autre');
  const cles = new Set(Object.keys(textes()));
  for (const k of ['reglages', 'reglages_retour', 'courbe_titre', 'courbe_note', 'courbe_0', 'courbe_1', 'courbe_2', 'courbe_3']) assert.ok(cles.has(k), k);
  const main = lire('simulateur/js/main.js');
  assert.ok(/sys\.courbe = lireCourbe\(\);/.test(main), 'courbe relue au démarrage');
});

test('limite des consignes de valve (8.5) : 8 fonctions de l’écran, 10 à 100 %, DIRECT, chenilles et stabilisateurs', () => {
  const ctl = lire('simulateur/js/controle.js');
  // les huit fonctions de l'écran du manuel (p. 35) : six articulations, Crawl et Jacks
  assert.match(ctl, /export const VALVES = \[\.\.\.JOINTS, 'chenilles', 'stabs'\];/);
  const joints = lire('simulateur/js/machine.js').match(/export const JOINTS = (\[[^\]]*\])/)[1].replace(/'/g, '"');
  assert.equal(JSON.parse(joints).length, 6, 'six articulations');
  assert.match(ctl, /export const VALVE_MIN = 10, VALVE_MAX = 100;/, 'de 10 à 100 % (manuel 8.5)');
  assert.match(ctl, /this\.valves = valvesUsine\(\);/, 'valeurs d’usine au départ');
  const remise = ctl.match(/\n  remiseAZero\(\) \{([\s\S]*?)\n  \}\n/);
  assert.ok(remise && !/this\.valves\b/.test(remise[1]), 'réglage de la machine : gardé d’un scénario à l’autre');
  // DIRECT seulement pour les articulations (8.5) : la limite est appliquée avant le LINÉAIRE
  const manuel = ctl.match(/\n  manuel\(m, cmd, f\) \{([\s\S]*?)\n  \}\n/)[1];
  const iLim = manuel.indexOf('cmd[k] *= this.valves[k] / 100'), iLin = manuel.indexOf('LINÉAIRE (11.6.3)');
  assert.ok(iLim > 0 && iLin > iLim, 'limite dans la branche DIRECT, pas en LINÉAIRE');
  assert.match(ctl, /this\.valves\.chenilles \/ 100/, 'chenilles (déplacement lent)');
  assert.match(ctl, /this\.valves\.stabs \/ 100/, 'stabilisateurs');
  // écran de l'IHM : textes FR / EN, pavé numérique, valeurs gardées sur l'appareil et relues au démarrage
  const cles = new Set(Object.keys(textes()));
  for (const k of ['ecran_prec', 'ecran_suiv', 'valve_titre', 'valve_chenilles', 'valve_stabs', 'valve_modifier', 'valve_note', 'valve_defaut', 'valve_hors', 'pave_effacer', 'pave_annuler', 'pave_entree', 'pave_signe', 'pave_point']) assert.ok(cles.has(k), k);
  const main = lire('simulateur/js/main.js');
  assert.ok(/sys\.valves = lireValves\(\);/.test(main), 'limites relues au démarrage');
  for (const k of ['retour', 'annuler', 'entree', 'signe', 'point']) assert.ok(main.includes(`touche('${k}'`), 'touche ' + k);
  // valeurs acceptées : 10 à 100, au dixième près
  const src = main.match(/function valeurValve\(s\) \{([\s\S]*?)\n\}/)[1];
  const f = new Function('VALVE_MIN', 'VALVE_MAX', 's', src), valeur = s => f(10, 100, s);
  assert.equal(valeur('60'), 60); assert.equal(valeur('10'), 10); assert.equal(valeur('100'), 100); assert.equal(valeur('55.55'), 55.6);
  for (const s of ['', '-', '9', '5', '101', '150', '-50', '1e3', 'abc']) assert.equal(valeur(s), null, 'refusé : ' + s);
});

test('écran ALARMES (7.1.7) : défaut des leviers manuels en À DISTANCE, à effacer avant de reprendre', () => {
  const ctl = lire('simulateur/js/controle.js'), main = lire('simulateur/js/main.js'), cles = new Set(Object.keys(textes()));
  // un seul défaut produit, celui de l'exemple du manuel (p. 28) : bloc de valves du mât, levier manuel en À DISTANCE (11.4)
  assert.match(ctl, /export const DEFAUTS = \{ '107RBFC': 'df_107' \};/);
  assert.ok(cles.has('df_107'), 'message du défaut');
  const levier = ctl.match(/\n  levier\(k, s\) \{([\s\S]*?)\n  \}\n/)[1];
  assert.ok(/this\.arret = 'PROTECTION'[\s\S]*this\.ajouterDefaut\('107RBFC'\)/.test(levier), 'arrêt de protection et défaut ensemble');
  // actif tant que l'arrêt de protection dure ; ensuite inactif, mais il bloque encore la télécommande
  assert.match(ctl, /causeActive\(code\) \{ return code === '107RBFC' && this\.arret === 'PROTECTION'; \}/);
  assert.match(ctl, /get actif\(\) \{[^\n]*&& !this\.defauts\.length; \}/, 'actif ou inactif, un défaut bloque');
  assert.match(ctl, /this\.majDefauts\(\);/, 'états mis à jour à chaque pas');
  const effacer = ctl.match(/\n  effacerDefaut\(code\) \{([\s\S]*?)\n  \}\n/)[1];
  assert.ok(/if \(this\.causeActive\(code\)\) \{ this\.toast\('t_defaut_actif'\); return false; \}/.test(effacer), 'effacement refusé tant que la cause est là');
  // tableau vidé au scénario suivant, historique gardé
  const remise = ctl.match(/\n  remiseAZero\(\) \{([\s\S]*?)\n  \}\n/)[1];
  assert.ok(/this\.defauts = \[\];/.test(remise) && !/this\.historique =/.test(remise), 'tableau vidé, historique gardé');
  // les défauts encore ouverts sont fermés dans l'historique (retirés au changement de scénario), pas effacés de la liste
  assert.match(remise, /this\.fermerHistorique\(null, true\); this\.defauts = \[\];/);
  const fermer = new Function('horodatage', 'return function (code, retire = false) {' + ctl.match(/\n  fermerHistorique\(code, retire = false\) \{([\s\S]*?)\n  \}\n/)[1] + '}')(() => '10:00');
  const hs = { historique: [{ code: 'a' }, { code: 'b' }, { code: 'c', efface: '09:00' }] };
  fermer.call(hs, 'a'); assert.deepEqual(hs.historique[0], { code: 'a', efface: '10:00' });
  fermer.call(hs, null, true); assert.deepEqual(hs.historique[1], { code: 'b', efface: '10:00', retire: true }); assert.equal(hs.historique[2].efface, '09:00', 'déjà fermé : inchangé');
  // écran de l'IHM : trois pages, « Effacer le défaut », « Historique des défauts », télécommande et IHM avertissent
  for (const k of ['alarmes', 'alm_defauts', 'alm_avert', 'alm_infos', 'alm_actif', 'alm_inactif', 'alm_effacer', 'alm_histo', 'alm_retour', 'alm_choisir', 'alm_note',
    'e_defaut', 'h_defaut', 'e_defaut_tele', 't_defaut_effacer', 't_defaut_actif', 't_defaut_efface', 't_defauts_vides']) assert.ok(cles.has(k), k);
  assert.match(main, /const PAGES_ALARMES = \['alm_defauts', 'alm_avert', 'alm_infos'\];/);
  assert.ok(main.includes("id=\"alm-effacer\"") && main.includes("id=\"alm-histo\""), 'boutons de l’image du manuel');
  assert.ok(lire('simulateur/index.html').includes('id="hmi-alarmes"'), 'bouton Alarmes sous l’IHM');
  // dépannage : la panne « défaut » du scénario 9 renvoie à la ligne « Il y a une défaillance dans le système » (p. 68)
  assert.match(lire('simulateur/js/scenarios.js'), /defaut: \{ sy: 'sy_commande', p: \[68, 63\], poser: c => \{ c\.sys\.ajouterDefaut\('107RBFC'\);/);
});

test('écrans de diagnostic (section 9) : codeurs depuis leur point zéro, 12 valves et verrouillage, entrées de la machine', () => {
  const ctl = lire('simulateur/js/controle.js'), main = lire('simulateur/js/main.js'), cles = new Set(Object.keys(textes()));
  // courses de la machine (machine.js les prend dans rig.js)
  const C = new Function('return ' + lire('3d/eclate/rig.js').match(/export const COURSES = (\{[\s\S]*?\});/)[1])();
  const LIMITES = { slew: C.turret, epaule: C.arm, tele: C.tele, poignet: C.wrist, rot: C.tool, incl: C.tilt };
  const CODEURS = new Function('LIMITES', 'return ' + ctl.match(/export const CODEURS = (\[[\s\S]*?\]);/)[1])(LIMITES);
  const lecture = new Function('return ' + ctl.match(/export const lectureCodeur = ([^\n]*);\n/)[1])();
  const cod = Object.fromEntries(CODEURS.map(c => [c.k, c])), lire1 = (k, x) => lecture(cod[k], x);
  assert.deepEqual(CODEURS.map(c => c.k), ['slew', 'epaule', 'tele', 'poignet', 'rot', 'incl'], 'les six codeurs de l’écran, dans l’ordre');
  // points zéro (8.1) : J1 butée antihoraire (axe vertical : un angle positif tourne dans le sens antihoraire, vu de haut),
  // J2 position haute maximale, J3 rentré, J4 position basse maximale
  assert.equal(lire1('slew', LIMITES.slew[1]), 0); assert.equal(lire1('slew', LIMITES.slew[1] - 1), 1);
  assert.equal(lire1('slew', LIMITES.slew[0]), 330, '330° entre les butées (8.2)');
  assert.equal(lire1('epaule', LIMITES.epaule[1]), 0); assert.equal(lire1('epaule', LIMITES.epaule[0]), LIMITES.epaule[1] - LIMITES.epaule[0]);
  assert.equal(lire1('tele', 0), 0); assert.equal(lire1('tele', 0.462), 462, 'télescope en mm');
  assert.equal(lire1('poignet', LIMITES.poignet[0]), 0); assert.equal(lire1('rot', LIMITES.rot[1]), 0); assert.equal(lire1('incl', LIMITES.incl[0]), 0);
  for (const c of CODEURS.filter(c => !c.mm)) for (let x = LIMITES[c.k][0]; x <= LIMITES[c.k][1]; x += 0.7) {
    const v = lecture(c, x); assert.ok(Number.isInteger(v) && v >= 0 && v <= 359, c.k + ' : ' + v);
  }
  // valves 101 à 112 : bloc du mât (101 à 107) et bloc du mode ralenti et des stabilisateurs (108 à 112, 8.3)
  const VALVES_DIAG = new Function('return ' + ctl.match(/export const VALVES_DIAG = (\[[\s\S]*?\]\.map\([^\n]*\));/)[1])();
  assert.deepEqual(VALVES_DIAG.map(v => v.n), [101, 102, 103, 104, 105, 106, 107, 108, 109, 110, 111, 112]);
  assert.deepEqual(VALVES_DIAG.map(v => v.bloc).join(), 'mat,mat,mat,mat,mat,mat,mat,ralenti,ralenti,ralenti,ralenti,ralenti');
  for (const v of VALVES_DIAG) assert.ok(cles.has('dg_v_' + v.k), 'dg_v_' + v.k);
  // verrouillage (section 9) : hors de son mode, un bloc perd la communication ; défaut 107RBFC : valves du mât en défaut
  const JOINTS = ['slew', 'epaule', 'tele', 'poignet', 'rot', 'incl'], VITESSES = { slew: 16, epaule: 8, tele: 0.18, poignet: 22, rot: 40, incl: 14 };
  const corps = ctl.match(/\n  diagValves\(\) \{([\s\S]*?)\n  \}\n/)[1];
  const diagValves = new Function('VALVES_DIAG', 'JOINTS', 'VITESSES', corps);
  const etat = (o = {}) => {
    const s = { hmiPret: true, securite: true, blocActif: null, defauts: [], cmd: {}, vChen: { g: 0, d: 0 }, rb: { mach: 1, machCible: 1, vVerins: [0, 0, 0, 0] }, ...o };
    return Object.fromEntries(diagValves.call(s, VALVES_DIAG, JOINTS, VITESSES).map(v => [v.n, v]));
  };
  let d = etat({ blocActif: 'mat', cmd: { slew: 8 } });
  for (let n = 101; n <= 107; n++) assert.deepEqual([d[n].led, d[n].etat], ['ok', 'dg_s_actif'], 'mât : ' + n);
  for (let n = 108; n <= 112; n++) assert.deepEqual([d[n].led, d[n].etat], ['defaut', 'dg_s_comm'], 'mât : ' + n);
  assert.equal(d[101].tiroir, 50, 'tiroir de pivotement à demi-course');
  d = etat({ blocActif: 'ralenti', vChen: { g: -1, d: 0.5 }, rb: { mach: 1, machCible: 1, vVerins: [0, 0.3, 0, 0] } });
  for (let n = 101; n <= 107; n++) assert.deepEqual([d[n].led, d[n].etat, d[n].tiroir], ['defaut', 'dg_s_comm', 0], 'ralenti : ' + n);
  assert.deepEqual([d[109].tiroir, d[108].tiroir, d[110].tiroir], [-100, 50, 30], 'chenilles gauche et droite, stabilisateur avant droit');
  d = etat();
  for (let n = 101; n <= 112; n++) assert.deepEqual([d[n].led, d[n].etat], ['ok', n === 107 ? 'dg_s_actif' : 'dg_s_init'], 'VEILLE : ' + n + ' (image p. 42)');
  d = etat({ cmd: { epaule: -4 } });
  assert.equal(d[102].tiroir, -50, 'LOCAL : un levier manuel déplace le tiroir');
  d = etat({ blocActif: null, securite: false, defauts: [{ code: '107RBFC', etat: 'inactif' }] });
  for (let n = 101; n <= 107; n++) assert.deepEqual([d[n].led, d[n].etat], ['defaut', 'dg_s_defaut'], 'défaut du bloc du mât : ' + n);
  for (let n = 108; n <= 112; n++) assert.deepEqual([d[n].led, d[n].etat], ['off', 'dg_s_hors'], 'circuit de sécurité ouvert : ' + n);
  // entrées de la machine : les dix lignes de l'image du manuel (p. 43), puis la charge du processeur
  const entrees = ctl.match(/\n  entreesMachine\(\) \{([\s\S]*?)\n  \}\n/)[1];
  const ent = [...entrees.matchAll(/e\('(dg_e_[a-z0-9_]+)'/g)].map(m => m[1]);
  assert.deepEqual(ent, ['dg_e_relais', 'dg_e_ppu', 'dg_e_canal1', 'dg_e_canal2', 'dg_e_canal3', 'dg_e_canal4', 'dg_e_local', 'dg_e_aimant', 'dg_e_iso_chen', 'dg_e_iso_mat']);
  assert.match(entrees, /e\('dg_e_relais', p && this\.securite\)/, 'relais de sécurité : circuit de sécurité');
  assert.match(entrees, /e\('dg_e_local', p && !this\.distance\)/, 'interrupteur LOCAL');
  // IHM : bouton Diagnostics entre Réglages et Alarmes (barre latérale du manuel), trois écrans, flèches, barre du mode
  const h = lire('simulateur/index.html');
  assert.ok(h.indexOf('id="hmi-reglages"') < h.indexOf('id="hmi-diag"') && h.indexOf('id="hmi-diag"') < h.indexOf('id="hmi-alarmes"'), 'ordre des boutons');
  assert.match(main, /const PAGES_DIAG = \['dg_codeurs', 'dg_valves', 'dg_elec'\];/);
  assert.match(main, /sys\.etatHMI\(\)\.mode/, 'barre du mode');
  assert.match(ctl, /\n  hmi\(\) \{\n    const \{ lien, etat, mode, consigne, defaut \} = this\.etatHMI\(\)/, 'même mode que l’écran d’accueil');
  for (const k of ['diag', 'dg_codeurs', 'dg_valves', 'dg_elec', 'dg_tiroir', 'dg_angle', 'dg_extension', 'dg_note', 'dg_note_valves', 'dg_cpu', 'dg_s_init', 'dg_s_actif', 'dg_s_comm', 'dg_s_defaut', 'dg_s_hors',
    'dg_led_off', 'dg_led_ok', 'dg_led_avert', 'dg_led_defaut', ...ent, ...CODEURS.map(c => 'dg_c_' + c.k)]) assert.ok(cles.has(k), k);
});

test('panne « codeur » (dépannage, p. 68) : DIRECT marche, ni LINÉAIRE ni TRAJECTOIRE ; codeur rouge à l’IHM ; on le signale', () => {
  const ctl = lire('simulateur/js/controle.js'), sc = lire('simulateur/js/scenarios.js'), main = lire('simulateur/js/main.js'), cles = new Set(Object.keys(textes()));
  // un des six codeurs du mât, au hasard ; l'entretien le répare avant le scénario suivant (comme un arrêt d'urgence défectueux)
  // la vue TRAJECTOIRE garde l'articulation du codeur en défaut à sa dernière lecture (jGele)
  assert.match(sc, /codeur: \{ sy: 'sy_codeur', p: \[68, 64\], poser: c => \{ const k = JOINTS\[Math\.floor\(Math\.random\(\) \* JOINTS\.length\)\]; c\.sys\.codeurDefaut = k; c\.sys\.jGele = c\.rb\.j\[k\]; \}, ok: c => !!c\.f\.signale \}/);
  assert.match(sc, /import \{ HAUT_BAC, JOINTS \} from '\.\/machine\.js';/);
  assert.match(ctl.match(/\n  remiseAZero\([^)]*\) \{([\s\S]*?)\n  \}\n/)[1], /this\.codeurDefaut = null;/, 'réparé avant le scénario suivant');
  // LINÉAIRE et TRAJECTOIRE ne bougent pas le mât (trajet annulé) ; DIRECT passe par la commande manuelle
  assert.match(ctl, /else if \(this\.codeurDefaut && \(m === 'LINEAIRE' \|\| this\.traj \|\| \(R\.traj && Math\.abs\(R\.js3\.x\) > 0\.5\)\)\) \{ this\.traj = null; this\.aideGeste\('t_codeur_rien'\); \}\n\s+else if \(this\.traj/);
  // écran des codeurs : le codeur en défaut est rouge, sa lecture inconnue ; les autres restent lus
  const C = new Function('return ' + lire('3d/eclate/rig.js').match(/export const COURSES = (\{[\s\S]*?\});/)[1])();
  const LIMITES = { slew: C.turret, epaule: C.arm, tele: C.tele, poignet: C.wrist, rot: C.tool, incl: C.tilt };
  const CODEURS = new Function('LIMITES', 'return ' + ctl.match(/export const CODEURS = (\[[\s\S]*?\]);/)[1])(LIMITES);
  const lecture = new Function('return ' + ctl.match(/export const lectureCodeur = ([^\n]*);\n/)[1])();
  const diagCodeurs = new Function('CODEURS', ctl.match(/\n  diagCodeurs\(\) \{([\s\S]*?)\n  \}\n/)[1]);
  // lecture de l'IHM : depuis le point zéro de chaque codeur (8.1)
  const cod = Object.fromEntries(CODEURS.map(c => [c.k, c]));
  const lectureSys = new Function('CODEUR', 'lectureCodeur', 'return function (k) { ' + ctl.match(/\n  lecture\(k\) \{ ([^\n]*) \}\n/)[1] + ' }')(cod, lecture);
  const zeros = Object.fromEntries(CODEURS.filter(c => !c.mm).map(c => [c.k, c.zero]));
  const j = { slew: 0, epaule: 0, tele: 0.2, poignet: 0, rot: 0, incl: 0 };
  let d = diagCodeurs.call({ hmiPret: true, codeurDefaut: 'rot', rb: { j }, zeros, lecture: lectureSys }, CODEURS);
  assert.deepEqual(d.map(c => c.led), ['ok', 'ok', 'ok', 'ok', 'defaut', 'ok']);
  assert.equal(d[4].val, null); assert.equal(d[2].val, 200); assert.equal(d[0].val, 165, 'J1 au centre : 165° de sa butée antihoraire');
  d = diagCodeurs.call({ hmiPret: false, codeurDefaut: 'rot', rb: { j }, zeros, lecture: lectureSys }, CODEURS);
  assert.ok(d.every(c => c.led === 'off'), 'IHM qui démarre : tout éteint');
  assert.match(main, /c\.val === null \? '\?'/, 'lecture inconnue : « ? »');
  // voyant du système de l'IHM (7.1.3) rouge ; écran de la télécommande : « ? » pour l'articulation en défaut
  assert.match(ctl, /if \(this\.codeurDefaut && this\.hmiPret\) etat = 'rouge';\n    return \{ lien, etat, mode, consigne, defaut \};/);
  assert.match(ctl, /const jv = \(k, v\) => k === this\.codeurDefaut \? '\?' : v;/);
  // scénario 9 : « Signaler un problème » accepté seulement pour un codeur en défaut déjà vu à l'écran des codeurs
  const s9 = sc.slice(sc.indexOf("id: 's9'"), sc.indexOf("id: 's10'"));
  const signaler = new Function('return ' + s9.match(/signaler: (c => \{[^\n]*\}),\n/)[1])();
  assert.equal(signaler({ f: { panne: 'cle', tVu: 3 } }), false, 'une autre cause se corrige sur place');
  assert.equal(signaler({ f: { panne: 'codeur' } }), false, 'pas encore regardé à l’IHM');
  const c0 = { f: { panne: 'codeur', tVu: 3 } };
  assert.equal(signaler(c0), true); assert.equal(c0.f.signale, true);
  assert.match(s9, /rien: 't_d_rien', arreter: signale, suivre: suivreDepannage,/);
  assert.match(sc, /function suivreDepannage\(c, ev\) \{\n  suivreCodeur\(c, ev\);/);
  // signalé : « remettre au travail » et « bouger le mât » deviennent sans objet (jamais cochés avec un codeur en défaut)
  assert.match(s9, /\{ k: 'st_d_marche', ok: c => auTravail\(c\) && !c\.sys\.codeurDefaut && zerosJustes\(c\) \}/);
  assert.match(s9, /\{ k: 'st_d_bouger', ok: c => auTravail\(c\) && !c\.sys\.codeurDefaut && c\.rb\.enMouvement \}/);
  // vu = écran des codeurs affiché ; ensuite, bouger le RodBot est une faute (2.3), une seule fois, après 2 s pour lâcher
  const GRACE = +sc.match(/const GRACE_CODEUR = ([\d.]+);/)[1];
  const codeurVu = new Function('return ' + sc.match(/const codeurVu = (c => [^;\n]*);/)[1])();
  const suivre = new Function('GRACE_CODEUR', 'codeurVu', 'return ' + sc.match(/function suivreCodeur\(c, ev\) \{[\s\S]*?\n\}/)[0])(GRACE, codeurVu);
  // le codeur se voit aussi à l'écran d'étalonnage (guide p. 68), une fois connecté
  assert.equal(codeurVu({ ecranEtal: () => true, sys: { connecte: true } }), true);
  assert.equal(codeurVu({ ecranEtal: () => true, sys: { connecte: false } }), false);
  assert.match(main, /ecranEtal: \(\) => !\$\('panneau'\)\.hidden && ihm\.page === 'etal' && !reglage\.pave/);
  const fautes = [], ev = { faute: k => fautes.push(k) };
  let ecran = null;
  const c = { f: {}, sys: { codeurDefaut: 'slew', temps: 10, roule: false }, rb: { enMouvement: true }, ecranDiag: () => ecran };
  suivre(c, ev); ecran = 1; suivre(c, ev);
  assert.equal(c.f.tVu, undefined, 'écran des valves : pas encore vu');
  ecran = 0; suivre(c, ev); assert.equal(c.f.tVu, 10);
  c.sys.temps = 10 + GRACE - 0.5; suivre(c, ev); assert.deepEqual(fautes, [], 'le temps de lâcher les manettes');
  c.sys.temps = 10 + GRACE + 0.5; suivre(c, ev); suivre(c, ev); assert.deepEqual(fautes, ['f_c_defaut'], 'une seule faute');
  const c2 = { f: { tVu: 1, signale: true }, sys: { codeurDefaut: 'slew', temps: 20, roule: true }, rb: { enMouvement: true }, ecranDiag: () => 0 };
  suivre(c2, ev); assert.equal(fautes.length, 1, 'signalé : plus de faute');
  assert.deepEqual(new Function('return ' + sc.match(/f_c_defaut: (\[[^\]]*\])/)[1])(), ['majeure', 10]);
  assert.match(main, /ecranDiag: \(\) => !\$\('panneau'\)\.hidden && ihm\.page === 'diag' \? diag\.page : null/);
  for (const k of ['sy_codeur', 'pn_codeur', 't_d_rien', 't_codeur_rien', 'f_c_defaut']) assert.ok(cles.has(k), k);
});

test('vue TRAJECTOIRE de l’IHM (7.1.8) : quatre vues, une agrandie au toucher, objets de la p. 29, mât selon les codeurs', () => {
  const vt = lire('simulateur/js/vuetraj.js'), main = lire('simulateur/js/main.js'), h = lire('simulateur/index.html'), cles = new Set(Object.keys(textes()));
  // cadres : quatre vues égales ; une vue agrandie en haut et les trois autres dessous (image du bas de la p. 29)
  const cadresVues = new Function('return ' + vt.match(/export function cadresVues\(w, h, grande\) \{[\s\S]*?\n\}/)[0].replace('export ', ''))();
  const quatre = cadresVues(800, 500, null);
  assert.deepEqual(quatre.map(c => c.i), [0, 1, 2, 3]);
  assert.ok(quatre.every(c => Math.abs(c.w - 399) < 1e-9 && Math.abs(c.h - 249) < 1e-9), 'quatre vues égales');
  for (let g = 0; g < 4; g++) {
    const c = cadresVues(800, 500, g);
    assert.equal(c[0].i, g, 'la vue agrandie est en haut');
    assert.deepEqual(c.map(x => x.i).sort(), [0, 1, 2, 3], 'les quatre caméras restent visibles');
    assert.ok(c[0].w === 800 && c[0].h > 2 * c[1].h, 'grande vue sur toute la largeur');
    assert.ok(c.slice(1).every(x => x.y > c[0].y + c[0].h && x.x + x.w <= 800 + 1e-9), 'petites vues dessous');
  }
  // toucher : agrandir la vue touchée ; toucher la grande vue ramène aux quatre vues
  const toucher = new Function('cadresVues', 'return function ' + vt.match(/\n  toucher\(x, y, w, h\) \{[\s\S]*?\n  \}/)[0].trim())(cadresVues);
  const v = { grande: null };
  assert.equal(toucher.call(v, 600, 400, 800, 500), 3, 'vue 4 (en bas à droite) agrandie');
  assert.equal(toucher.call(v, 100, 100, 800, 500), null, 'la grande vue touchée : retour aux quatre vues');
  // objets vus par le logiciel de trajectoire (p. 29) ; mât du RodBot selon les codeurs, articulation en défaut gelée
  for (const k of ['this.limSup', 'this.limInf', 'this.corps', 'COUL.vert', 'AxesHelper']) assert.ok(vt.includes(k), k);
  const ctl = lire('simulateur/js/controle.js');
  assert.match(vt, /return sys\.avecPoseLue \? sys\.avecPoseLue\(lire\) : lire\(\);/, 'le mât est dessiné sur la pose lue');
  assert.match(ctl, /l\[k\] = \(k === this\.codeurDefaut \? this\.jGele : j\[k\]\) \+ this\.ecartCodeur\(k\);/, 'codeur en défaut : dernière lecture');
  assert.match(vt, /this\.limSup\.visible = !!P\.LIMSUP; this\.limInf\.visible = !!P\.LIMINF;/, 'limites montrées une fois enregistrées');
  assert.match(vt, /exclus = new Set\(\[rb\.n\.turret, rb\.bac\]\)/, 'la boîte du RodBot ne contient ni le mât ni les tiges du bac');
  // IHM : quatrième bouton, après Alarmes (la Vue TRAJECTOIRE est la dernière icône de la barre du manuel)
  assert.ok(h.indexOf('id="hmi-alarmes"') < h.indexOf('id="hmi-traj"'), 'ordre des boutons');
  assert.match(main, /\['hmi-traj', 'traj'\]\];/);
  assert.match(main, /majDiag\(\); majEtal\(\); majConnexion\(\); majTraj\(\); \}/, 'mise à jour avec l’IHM, panneau ouvert seulement');
  for (const k of ['traj', 'vt_titre', 'vt_camera', 'vt_cams', 'vt_limites', 'vt_rodbot', 'vt_mat', 'vt_sans_limites', 'vt_note']) assert.ok(cles.has(k), k);
});

test('connexion et étalonnage de l’IHM (7.1.5, 8.1, 8.2) : identifiants du manuel, point zéro, limites de pivotement', () => {
  const ctl = lire('simulateur/js/controle.js'), main = lire('simulateur/js/main.js'), mach = lire('simulateur/js/machine.js'), h = lire('simulateur/index.html');
  const cles = new Set(Object.keys(textes()));
  const methode = (nom, params = '') => ctl.match(new RegExp('\\n  ' + nom + '\\(' + params + '\\) \\{([\\s\\S]*?)\\n  \\}\\n'))[1];
  // barre latérale de l'IHM (image p. 25) : Réglages, Diagnostics, Alarmes, Étalonnage, Connexion, Vue TRAJECTOIRE
  const ordre = ['hmi-reglages', 'hmi-diag', 'hmi-alarmes', 'hmi-etal', 'hmi-connexion', 'hmi-traj'].map(id => h.indexOf('id="' + id + '"'));
  assert.ok(ordre.every((x, i) => x > 0 && (i === 0 || x > ordre[i - 1])), 'ordre des boutons : ' + ordre);
  assert.match(main, /const BOUTONS_IHM = \[\['hmi-reglages', 'reglages'\], \['hmi-diag', 'diag'\], \['hmi-alarmes', 'alarmes'\], \['hmi-etal', 'etal'\], \['hmi-connexion', 'connexion'\], \['hmi-traj', 'traj'\]\];/);
  // identifiants de l'administrateur (7.1.5, annexe A) ; le nom ne tient pas compte des majuscules
  const ADMIN = new Function('return ' + ctl.match(/const ADMIN = (\{[^}]*\});/)[1])();
  assert.deepEqual(ADMIN, { nom: 'opt', mdp: 'qwer' });
  const connexion = new Function('ADMIN', 'return function (nom, mdp) {' + methode('connexion', 'nom, mdp') + '}')(ADMIN);
  const evts = [], s = { bus: { evt: n => evts.push(n) }, connecte: false, hmiPret: true };
  assert.equal(connexion.call({ ...s, hmiPret: false }, 'opt', 'qwer'), false, 'IHM pas encore démarrée');
  for (const [n, m] of [['opt', 'QWER'], ['admin', 'qwer'], ['', '']]) { assert.equal(connexion.call(s, n, m), false, n + '/' + m); assert.equal(s.connecte, false); }
  assert.equal(connexion.call(s, ' Opt', 'qwer'), true); assert.equal(s.connecte, true); assert.deepEqual(evts, ['connexion']);
  // l'étalonnage demande la connexion : la page de connexion s'ouvre d'abord ; quitter l'écran annule la neutralisation (8.2)
  assert.match(main, /if \(nom === 'etal' && !sys\.connecte\) \{ cx\.pour = 'etal'; nom = 'connexion'; \}/);
  assert.match(main, /if \(nom !== 'etal' && sys\.neutralise\) \{ sys\.neutraliser\(false\);/);
  // chaque scénario commence étalonné, limites d'usine, personne connecté
  assert.match(methode('remiseAZero'), /this\.connecte = false; this\.zeros = zerosUsine\(\); this\.butees = \[\.\.\.BUTEES_USINE\]; this\.neutralise = false;/);
  // limites de pivotement (8.2) : 10° et 320° d'usine, saisies de 0 à 330°, le minimum sous le maximum
  assert.match(ctl, /export const BUTEES_USINE = \[10, 320\], BUTEE_MIN = 0, BUTEE_MAX = 330;/);
  const C = new Function('return ' + lire('3d/eclate/rig.js').match(/export const COURSES = (\{[\s\S]*?\});/)[1])();
  const LIMITES = { slew: C.turret, epaule: C.arm, tele: C.tele, poignet: C.wrist, rot: C.tool, incl: C.tilt };
  const CODEURS = new Function('LIMITES', 'return ' + ctl.match(/export const CODEURS = (\[[\s\S]*?\]);/)[1])(LIMITES);
  const CODEUR = Object.fromEntries(CODEURS.map(c => [c.k, c])), zerosUsine = () => Object.fromEntries(CODEURS.filter(c => !c.mm).map(c => [c.k, c.zero]));
  const reglerButee = new Function('BUTEE_MIN', 'BUTEE_MAX', 'return function (quoi, v) {' + methode('reglerButee', 'quoi, v') + '}')(0, 330);
  const b = { connecte: true, hmiPret: true, butees: [10, 320], bus: { evt() {} } };
  assert.equal(reglerButee.call(b, 'min', 20.4), null); assert.deepEqual(b.butees, [20, 320]);
  assert.equal(reglerButee.call(b, 'min', 320), 'etal_ordre'); assert.equal(reglerButee.call(b, 'max', 331), 'etal_hors');
  assert.equal(reglerButee.call(b, 'max', NaN), 'etal_hors'); assert.equal(reglerButee.call({ ...b, connecte: false }, 'max', 300), 'etal_verrou'); assert.equal(reglerButee.call({ ...b, hmiPret: false }, 'max', 300), 'etal_verrou');
  assert.deepEqual(b.butees, [20, 320], 'valeurs refusées : rien ne change');
  // en position vraie : J1 lit 0° à sa butée antihoraire (+165°) ; 10° et 320° = 10° avant chaque butée mécanique
  const buteesSlew = new Function('CODEUR', 'return function () {' + methode('buteesSlew') + '}')(CODEUR);
  const ecartAngle = new Function('return ' + ctl.match(/export const ecartAngle = (d => [^;\n]*);/)[1])();
  const e = { neutralise: false, codeurDefaut: null, zeros: zerosUsine(), butees: [10, 320] };
  e.ecartCodeur = function (k) { const c = CODEUR[k]; return c && !c.mm ? ecartAngle(c.zero - this.zeros[k]) : 0; };
  assert.deepEqual(buteesSlew.call(e), [-155, 155]);
  assert.equal(buteesSlew.call({ ...e, neutralise: true }), null, 'neutralisées : jusqu’aux butées mécaniques');
  assert.equal(buteesSlew.call({ ...e, codeurDefaut: 'slew' }), null, 'sans lecture de J1, pas de limite logicielle');
  assert.deepEqual(buteesSlew.call({ ...e, zeros: { ...e.zeros, slew: 145 } }), [-175, 135], 'point zéro décalé : limites décalées');
  const horsButees = new Function('CODEUR', 'return function (jl) {' + methode('horsButees', 'jl') + '}')(CODEUR);
  assert.equal(horsButees.call(e, { slew: 150 }), false); assert.equal(horsButees.call(e, { slew: 158 }), true);
  assert.equal(horsButees.call({ ...e, neutralise: true }, { slew: 158 }), false);
  // lecture des codeurs (8.1) : un point zéro décalé décale la pose lue ; la pose vraie se retrouve
  const JOINTS = ['slew', 'epaule', 'tele', 'poignet', 'rot', 'incl'];
  const sys = { rb: { j: { slew: 20, epaule: 10, tele: 0.3, poignet: -20, rot: 5, incl: 0 } }, zeros: { ...zerosUsine(), slew: 160 }, codeurDefaut: null };
  assert.equal(ecartAngle(360), 0, 'J5 : ses deux butées lisent pareil'); assert.equal(ecartAngle(-12), -12); assert.equal(ecartAngle(350), -10);
  sys.ecartCodeur = k => { const c = CODEUR[k]; return c && !c.mm ? ecartAngle(c.zero - sys.zeros[k]) : 0; };
  assert.match(ctl, /ecartCodeur\(k\) \{ const c = CODEUR\[k\]; return c && !c\.mm \? ecartAngle\(c\.zero - this\.zeros\[k\]\) : 0; \}/);
  const jLu = new Function('JOINTS', 'return function () {' + methode('jLu') + '}')(JOINTS);
  const vraiDe = new Function('JOINTS', 'return function (jl) {' + ctl.match(/\n  vraiDe\(jl\) \{ ([^\n]*) \}\n/)[1] + '}')(JOINTS);
  const l = jLu.call(sys);
  assert.equal(l.slew, 25, 'J1 lu 5° plus loin'); assert.equal(l.epaule, 10);
  assert.deepEqual(vraiDe.call(sys, l), sys.rb.j);
  // bouton ZÉRO : connecté, IHM prête ; pas pour le télescope ; un codeur en défaut ne se répare pas ainsi
  const zero = new Function('CODEUR', 'ZERO_TOL', 't', 'ecartAngle', 'return function (k) {' + methode('zeroCodeur', 'k') + '}')(CODEUR, 2, k => k, ecartAngle);
  const z = { hmiPret: true, connecte: true, codeurDefaut: null, rb: { j: { slew: 140, epaule: LIMITES.epaule[1] } }, zeros: zerosUsine(), msgs: [], ev: [] };
  z.toast = k => z.msgs.push(k); z.bus = { toast: m => z.msgs.push(m), evt: (n, d) => z.ev.push(d) };
  assert.equal(zero.call({ ...z, connecte: false }, 'slew'), false); assert.equal(zero.call(z, 'tele'), false);
  assert.equal(zero.call(z, 'epaule'), true); assert.deepEqual(z.ev.pop(), { k: 'epaule', loin: false }, 'à sa butée');
  assert.equal(zero.call(z, 'slew'), true); assert.equal(z.zeros.slew, 140); assert.deepEqual(z.ev.pop(), { k: 'slew', loin: true }, 'loin de sa butée');
  assert.equal(zero.call({ ...z, codeurDefaut: 'rot' }, 'rot'), false);
  assert.equal(zero.call({ ...z, rb: { j: { rot: LIMITES.rot[0] } } }, 'rot'), true);
  assert.deepEqual(z.ev.pop(), { k: 'rot', loin: false }, 'J5 à son autre butée : un tour plus loin, même lecture');
  // machine : les limites arrêtent le pivotement commandé à distance (pas les leviers manuels) ; un mât au-delà peut revenir
  assert.match(mach, /const bs = controle && controle\.actif && controle\.buteesSlew \? controle\.buteesSlew\(\) : null;/);
  assert.match(mach, /const a2 = Math\.max\(a, Math\.min\(bs\[0\], avant\.slew\)\), b2 = Math\.min\(b, Math\.max\(bs\[1\], avant\.slew\)\);/);
  // le contrôleur travaille sur la pose lue : points, trajets planifiés et suivis, ligne droite ; trajet vers un point hors limites refusé
  assert.match(methode('enregistrer', 'enr'), /else this\.points\[nom\] = \{ j: this\.jLu\(\) \};/);
  assert.match(methode('planifier', 'dir'), /return this\.avecPoseLue\(\(\) => \{/);
  assert.match(ctl, /const J = this\.lectureExacte \? rb\.j : this\.jLu\(\);/);
  assert.match(ctl, /const k = this\.avecPoseLue\(\(\) => this\.rb\.ikVitesse\(vr, vy\)\);/);
  assert.match(ctl, /if \(buts\.some\(b => this\.horsButees\(b\)\)\) return \{ refus: 't_traj_butee' \};/);
  // la télécommande montre les mêmes lectures de codeurs que l'IHM (un point zéro décalé s'y voit aussi)
  assert.match(ctl, /const lu = k => this\.lecture\(k\), deg = k => jv\(k, lu\(k\) \+ '°'\)/);
  assert.match(ctl, /J1 \$\{deg\('slew'\)\} · J2 \$\{deg\('epaule'\)\} · J3 \$\{jv\('tele', \(lu\('tele'\) \/ 25\.4\)/);
  // écran d'étalonnage : six lectures, ZÉRO pour toutes sauf le télescope (image p. 30)
  assert.match(main, /const ETAL = \['slew', 'epaule', 'tele', 'poignet', 'rot', 'incl'\];/);
  assert.match(main, /CODEUR\[k\]\.mm \? '<span aria-hidden="true"><\/span>' : `<button class="btn petit et-zero" data-zero="\$\{k\}"/);
  for (const k of ['etal', 'connexion', 'cx_titre', 'cx_nom', 'cx_mdp', 'cx_ok', 'cx_annuler', 'cx_erreur', 'cx_requis', 'cx_connecte', 'cx_sortir', 'cx_note',
    'etal_titre', 'et_zero', 'et_zero_aria', 'et_limites', 'et_min', 'et_max', 'et_neutre', 'et_defaut', 'etal_note', 'etal_verrou', 'etal_hors', 'etal_ordre',
    ...JOINTS.map(k => 'et_' + k), 't_butee_slew', 't_traj_butee', 't_zero_ok', 't_zero_loin', 't_zero_defaut', 't_neutre_on', 't_neutre_off', 't_neutre_fin', 't_butees_usine', 't_cx_ok', 't_cx_sortie']) assert.ok(cles.has(k), k);
});

test('dépannage, guide p. 69 : limites de pivotement trop serrées, codeur glissé sur son arbre, corrigés à l’IHM', () => {
  const sc = lire('simulateur/js/scenarios.js'), main = lire('simulateur/js/main.js'), T = textes();
  assert.match(sc, /butees: \{ sy: 'sy_pivot', p: \[69, 64\], poser: c => \{ c\.sys\.butees = \[\.\.\.BUTEES_SERREES\]; \}, ok: c => c\.sys\.butees\[0\] <= BUTEES_USINE\[0\] && c\.sys\.butees\[1\] >= BUTEES_USINE\[1\] \}/);
  assert.match(sc, /zero: \{ sy: 'sy_zero', p: \[69, 65\], poser: glisserCodeur, ok: c => CODEURS\.every\(d => Math\.abs\(c\.sys\.ecartCodeur\(d\.k\)\) <= ZERO_TOL\) \}/);
  // limites serrées : le départ (J1 lu 165°) reste dedans, la foreuse (flèche à 90° : J1 lu 75° ou 255°) non
  const BUTEES_SERREES = JSON.parse(sc.match(/export const BUTEES_SERREES = (\[[^\]]*\]);/)[1]);
  assert.ok(BUTEES_SERREES[0] < 165 && BUTEES_SERREES[1] > 165 && BUTEES_SERREES[0] > 75 && BUTEES_SERREES[1] < 255, BUTEES_SERREES);
  // codeur glissé : un des cinq qui ont un ZÉRO, décalé au-delà de la tolérance du ZÉRO ; les autres restent étalonnés
  const GLISSE = JSON.parse(sc.match(/export const GLISSE = (\[[^\]]*\]);/)[1]);
  assert.ok(GLISSE[0] > 2 && GLISSE[1] <= 20, GLISSE);
  const C = new Function('return ' + lire('3d/eclate/rig.js').match(/export const COURSES = (\{[\s\S]*?\});/)[1])();
  const LIMITES = { slew: C.turret, epaule: C.arm, tele: C.tele, poignet: C.wrist, rot: C.tool, incl: C.tilt };
  const CODEURS = new Function('LIMITES', 'return ' + lire('simulateur/js/controle.js').match(/export const CODEURS = (\[[\s\S]*?\]);/)[1])(LIMITES);
  const CODEUR = Object.fromEntries(CODEURS.map(c => [c.k, c])), zerosUsine = () => Object.fromEntries(CODEURS.filter(c => !c.mm).map(c => [c.k, c.zero]));
  const glisser = new Function('CODEURS', 'CODEUR', 'GLISSE', 'return ' + sc.match(/function glisserCodeur\(c\) \{[\s\S]*?\n\}/)[0])(CODEURS, CODEUR, GLISSE);
  const vus = new Set();
  for (let i = 0; i < 300; i++) {
    const c = { sys: { zeros: zerosUsine() }, f: {} };
    glisser(c);
    const k = c.f.glisse, d = c.sys.zeros[k] - CODEUR[k].zero;
    assert.ok(CODEUR[k] && !CODEUR[k].mm && Math.abs(d) >= GLISSE[0] && Math.abs(d) <= GLISSE[1], k + ' ' + d);
    for (const x of Object.keys(c.sys.zeros)) if (x !== k) assert.equal(c.sys.zeros[x], CODEUR[x].zero);
    vus.add(k + (d > 0 ? '+' : '-'));
  }
  assert.equal(vus.size, 10, 'cinq codeurs, deux sens : ' + [...vus]);
  // au résultat : la cause nomme l'articulation du codeur glissé
  assert.match(sc, /j: c\.f\.glisse \? 'et_' \+ c\.f\.glisse : null/);
  assert.match(main, /t\(r\.bilan\.cle\)\.replace\('\{j\}', r\.bilan\.j \? t\(r\.bilan\.j\) : ''\)/);
  assert.ok(T.pn_zero.every(s => s.includes('{j}')));
  // le guide (page 69) fait d'abord regarder la fixation du codeur ; un codeur abîmé ou desserré se signale
  assert.match(T.pn_zero[0], /D’abord.*fixation.*Signalez-le.*Ensuite.*point zéro/); assert.match(T.pn_zero[1], /First.*attachment.*Report it.*Then.*zero point/);
  // écran d'étalonnage : la butée de point zéro de chaque articulation (image p. 31)
  assert.match(main, /<span class="et-n">\$\{t\('et_' \+ k\)\}<small>\$\{t\('etb_' \+ k\)\}<\/small><\/span>/);
  for (const k of ['sy_pivot', 'sy_zero', 'pn_butees', 'pn_zero', ...Object.keys(LIMITES).map(k => 'etb_' + k)]) assert.ok(T[k] && T[k].length === 2, k);
});

test('progression de l’apprenant : meilleur résultat par scénario, reprise de l’historique, effacement', async () => {
  const P = await import(require('node:url').pathToFileURL(path.join(racine, 'simulateur/js/progres.js')).href);
  const mem = {};
  const s = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
  const ids = ['s1', 's2', 's3'];
  // historique d'avant la 1.147.0 (le plus récent d'abord) : repris, sauf les scénarios inconnus
  mem[P.HISTO] = JSON.stringify([{ id: 's2', score: 40, reussi: false }, { id: 's1', score: 90, reussi: true }, { id: 'zz', score: 100, reussi: true }, 'abîmé']);
  assert.deepEqual(P.lire(ids, s), { s1: { score: 90, reussi: true, essais: 1 }, s2: { score: 40, reussi: false, essais: 1 } });
  // la meilleure note reste ; une réussite reste acquise ; chaque essai compte une fois
  P.garder('s2', 85, true, ids, s);
  P.garder('s2', 60, false, ids, s);
  assert.equal(P.garder('libre', 100, true, ids, s), null, 'le mode libre n’est pas noté');
  const m = P.lire(ids, s);
  assert.deepEqual(m.s2, { score: 85, reussi: true, essais: 3 });
  assert.deepEqual(P.bilan(m, ids), { reussis: 2, total: 3, suivant: 's3' });
  // une bonne note « À reprendre » (conduites touchées, mât levé) ne passe pour la note d'une réussite ni avant, ni après
  const n = {}; P.noter(n, 's1', 90, false); assert.deepEqual(n.s1, { score: 90, reussi: false, essais: 1 });
  P.noter(n, 's1', 75, true); assert.deepEqual(n.s1, { score: 75, reussi: true, essais: 2 }); P.noter(n, 's1', 95, false); assert.deepEqual(n.s1, { score: 75, reussi: true, essais: 3 });
  P.noter(n, 's1', 80, true); assert.deepEqual(n.s1, { score: 80, reussi: true, essais: 4 });
  assert.deepEqual(P.bilan(P.noter({ ...m }, 's3', 100, true), ids).suivant, null, 'tout réussi');
  // une valeur abîmée dans le stockage ne bloque pas le menu
  mem[P.CLE] = '{abîmé';
  assert.doesNotThrow(() => P.lire(ids, s));
  mem[P.CLE] = JSON.stringify({ s1: { score: 'x', reussi: 1, essais: -4 }, s9: { score: 100 } });
  assert.deepEqual(P.lire(ids, s), { s1: { score: 0, reussi: true, essais: 1 } });
  // nouvel opérateur : tout repart de zéro
  P.effacer(s);
  assert.deepEqual(P.lire(ids, s), {});
  assert.ok(!(P.HISTO in mem) && !(P.CLE in mem));
  // le scénario noté au résultat, et la liste des scénarios notés vient du menu
  const sc = lire('simulateur/js/scenarios.js');
  assert.ok(/if \(!this\.sc\.libre\) garder\(this\.sc\.id, r\.score, r\.reussi, NOTES\);[\s\S]*?localStorage\.setItem\('rodbot-sim-resultats'/.test(sc), 'meilleur résultat gardé avant l’historique');
  assert.ok(/export const NOTES = SCENARIOS\.filter\(s => !s\.libre\)/.test(sc), 'scénarios notés');
});

test('chaque état de la foreuse a son pas, au forage comme à la remontée', () => {
  const src = lire('simulateur/js/env.js');
  const pas = new Set([...src.matchAll(/case '([a-z_]+)'/g)].map(m => m[1]));
  for (const m of src.matchAll(/this\.etat = '([a-z_]+)'/g)) assert.ok(pas.has(m[1]), 'état sans pas : ' + m[1]);
  for (const e of ['r_attend', 'r_descend', 'r_visse', 'r_tire', 'r_casse', 'r_monte', 'r_offre', 'r_tenue', 'r_lache']) assert.ok(pas.has(e), e);
  // le scénario 7 met la foreuse en remontée ; les scénarios de livraison la remettent au forage
  const sc = lire('simulateur/js/scenarios.js');
  assert.ok(/id: 's7'[\s\S]*?remonter\(true\)/.test(sc), 'scénario 7 en remontée');
  assert.ok(/const forage = c => \{[^}]*remonter\(false\)/.test(sc), 'livraison au forage');
});

test('aucun tiret long dans le simulateur', () => {
  for (const f of ['simulateur/index.html', 'simulateur/sim.css', ...modules.map(f => 'simulateur/js/' + f)]) {
    assert.ok(!/[—–]/.test(lire(f)), f);
  }
});

test('tout le code du simulateur est précaché pour le terrain', () => {
  const core = lire('sw.js').match(/const CORE = \[([\s\S]*?)\];/)[1];
  for (const f of ['index.html', 'sim.css', ...modules.map(f => 'js/' + f)]) assert.ok(core.includes("'./simulateur/" + f + "'"), f);
  // les fichiers lourds (modèles, textures) ne bloquent pas l'installation : ils sont gardés au premier chargement
  assert.ok(!/simulateur\/assets/.test(core), 'aucun fichier lourd dans la coquille');
});

test('le code QR du simulateur ouvre l’adresse publique, et marche hors ligne', () => {
  const URL_SIM = 'https://frankyray21.github.io/RodBot/simulateur/';
  // Le script de génération est la source de vérité du contenu encodé.
  assert.ok(lire('apk/scripts/generer-qr.py').includes(`URL_SIMULATEUR = "${URL_SIM}"`), 'le script du QR encode l’adresse du simulateur');
  for (const f of ['qr-simulateur-rodbot.svg', 'qr-simulateur-rodbot.png']) {
    assert.ok(fs.existsSync(path.join(racine, f)), f + ' doit exister');
    assert.ok(lire('sw.js').includes(`'./${f}'`), f + ' doit être précaché');
  }
  const svg = lire('qr-simulateur-rodbot.svg');
  assert.ok(svg.includes('class="segno"'), 'le SVG doit venir du générateur');
  // Version 5, correction Q : 37 modules + 4 de marge de chaque côté, 24 unités par module.
  assert.match(svg, /width="1080" height="1080"/, 'taille attendue du QR (45 modules × 24)');
  assert.ok(html.includes('id="btn-qr"') && html.includes('src="../qr-simulateur-rodbot.svg"'), 'bouton et image dans la page');
});

// ---------- Robustesse : hors ligne, pannes visibles, vitesse de la simulation ----------
const sw = lire('sw.js');
const listeSw = nom => [...sw.match(new RegExp('const ' + nom + ' = \\[([\\s\\S]*?)\\];'))[1].matchAll(/'\.\/([^']+)'/g)].map(m => m[1]);

test('chaque fichier demandé par le simulateur est servi hors ligne (coquille ou contenu téléchargé)', () => {
  const carte = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
  // Résolution comme le navigateur : clé exacte de la carte, préfixe « …/ », ou adresse relative au module
  // (elle-même remplacée si la carte la cite, ex. ./js/i18n.js -> ?v=).
  const resoudre = (spec, depuis) => {
    let cible = null;
    if (carte[spec]) cible = path.posix.join('simulateur', carte[spec]);
    else {
      const k = Object.keys(carte).find(c => c.endsWith('/') && spec.startsWith(c));
      if (k) cible = path.posix.join('simulateur', carte[k] + spec.slice(k.length));
    }
    if (!cible && spec.startsWith('.')) {
      cible = path.posix.join(path.posix.dirname(depuis), spec);
      const k = Object.keys(carte).find(c => c.startsWith('.') && path.posix.join('simulateur', c) === cible);
      if (k) cible = path.posix.join('simulateur', carte[k]);
    }
    assert.ok(cible, depuis + ' : spécificateur inconnu ' + spec);
    return cible.split('?')[0];
  };
  const ensembles = lire('3d/eclate/asm/index.js').match(/\[([^\]]+)\]/)[1].match(/'([^']+)'/g).map(x => x.slice(1, -1));
  const vus = new Set(), pile = ['simulateur/js/main.js'];
  while (pile.length) {
    const f = pile.pop();
    if (vus.has(f)) continue;
    vus.add(f);
    assert.ok(fs.existsSync(path.join(racine, f)), f + ' est demandé mais absent du dépôt');
    const src = lire(f);
    const specs = [...src.matchAll(/(?:^|[;\s}])(?:import|export)\s*(?:[\w*{}\s,$]+?\s*from\s*)?["']([^"']+)["']/g),
                   ...src.matchAll(/\bimport\(\s*["']([^"']+)["']\s*\)/g)].map(m => m[1]);
    // model.js charge chaque ensemble par import(`./asm/${…}.js`)
    if (/import\(`\.\/asm\/\$\{/.test(src)) specs.push(...ensembles.map(e => './asm/' + e + '.js'));
    for (const s of specs) pile.push(resoudre(s, f));
  }
  const core = new Set(listeSw('CORE'));
  for (const f of vus) assert.ok(core.has(f), f + ' : module du simulateur absent de CORE (sw.js)');
  for (const f of ['3d/eclate/model.js', '3d/eclate/kit.js', '3d/eclate/asm/crane.js', '3d/vendor/three/addons/utils/BufferGeometryUtils.js']) {
    assert.ok(vus.has(f), f + ' : le relevé des imports doit le trouver');
  }
  // Fichiers lourds cités par le code : présents, et téléchargés avec le contenu (« Prêt pour le terrain »).
  const lourds = new Set();
  for (const f of [...vus].filter(f => f.startsWith('simulateur/js/'))) {
    for (const m of lire(f).matchAll(/'((?:assets\/)?tex\/[^']+\.jpg|assets\/[^']+\.(?:glb|jpg|png|webp|hdr))'/g)) {
      lourds.add('simulateur/' + (m[1].startsWith('assets/') ? m[1] : 'assets/' + m[1]));
    }
  }
  assert.ok(lourds.size >= 7, 'personnage et textures de la galerie');
  const contenu = new Set(listeSw('SIMULATEUR'));
  assert.ok(sw.includes('.concat(SIMULATEUR)'), 'liste du simulateur ajoutée au contenu téléchargé');
  for (const f of lourds) {
    assert.ok(fs.existsSync(path.join(racine, f)), f + ' absent du dépôt');
    assert.ok(contenu.has(f), f + ' : à télécharger avec le contenu (SIMULATEUR dans sw.js)');
    assert.ok(!core.has(f), f + ' : jamais dans CORE');
  }
});

test('vue éclatée : on ne sonde pas le dossier du manuel, absent du site (erreur 404 à chaque visite)', () => {
  const src = lire('3d/eclate/main.js');
  assert.ok(!/fetch\(`\$\{MANUAL_DIR\}/.test(src), 'pas de sonde');
  assert.equal(/const manualOK = true;/.test(src), fs.existsSync(path.join(racine, '3d/eclate/manuel')), 'le bouton du manuel suit le dossier');
});

test('le démarrage est gardé : message clair, « Réessayer » et retour, en français et en anglais', () => {
  const bloc = html.match(/<div id="chargement">[\s\S]*?<\/script>/);
  assert.ok(bloc, 'le voile de chargement est suivi de son script');
  const script = bloc[0].match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(script, 'script classique (sans type="module") : il tourne même si le module principal ne se charge pas');
  const T = new Function('return ' + script[1].match(/var T = (\{[\s\S]*?\n\s*\});/)[1])();
  for (const k of ['chargement', 'ancien', 'webgl', 'fichier', 'demarrage', 'bloque', 'reessayer', 'retour']) {
    assert.ok(Array.isArray(T[k]) && T[k].length === 2 && T[k][0] && T[k][1] && T[k][0] !== T[k][1], k + ' : FR et EN');
  }
  const main = lire('simulateur/js/main.js');
  const AVIS = new Function('return ' + main.match(/const AVIS = (\{[\s\S]*?\n\});/)[1])();
  // Phrases courtes pour l'opérateur.
  for (const [k, v] of [...Object.entries(T), ...Object.entries(AVIS)]) {
    for (const texte of v) for (const phrase of texte.split(/[.!?…]\s+/)) {
      assert.ok(phrase.split(/\s+/).filter(Boolean).length <= 15, k + ' : phrase trop longue : ' + phrase);
    }
  }
  assert.ok(/\$\('ch-reessayer'\)\.onclick = function \(\) \{ location\.reload\(\); \}/.test(script[1]), '« Réessayer » recharge la page');
  assert.ok(/<a class="btn-lien" id="ch-retour" href="\.\.\/index\.html">/.test(bloc[0]), 'retour visible même sous le voile, adresse de fichier (APK)');
  assert.ok(script[1].includes("addEventListener('error'"), 'fichier introuvable et erreur de démarrage écoutés');
  // main.js passe par la même garde : erreur de démarrage, affichage interrompu.
  assert.ok(main.includes("garde.echec('demarrage', detail)"), 'demarrer() en échec : message et Réessayer');
  assert.ok(main.includes('garde.demarre = true'), 'la garde sait quand le simulateur tourne');
});

test('la simulation suit le temps réel quand l’affichage est lent (jusqu’à 4 images par seconde)', () => {
  const main = lire('simulateur/js/main.js');
  // La fonction image() de demarrer(), exécutée seule : on note les pas de logique et le pas de l'image.
  const corps = main.match(/  const PAS = [\s\S]*?\n    boucle\(reste, els\);\n  \};\n/);
  assert.ok(corps, 'fonction image() introuvable dans demarrer()');
  let maintenant = 0;
  const pas = [];
  const image = new Function('performance', 'logique', 'boucle', 'els', 'let prec = performance.now();\n' + corps[0] + '\nreturn image;')(
    { now: () => maintenant }, dt => pas.push(['logique', dt]), dt => pas.push(['image', dt]), null);
  const cadence = (ips, n) => {
    pas.length = 0;
    for (let i = 0; i < n; i++) { maintenant += 1000 / ips; image(); }
    const simule = pas.reduce((s, [, dt]) => s + dt, 0);
    return { simule, reel: n / ips, max: Math.max(...pas.map(([, dt]) => dt)), images: pas.filter(([k]) => k === 'image').length };
  };
  for (const ips of [60, 20, 10, 4]) {
    const r = cadence(ips, ips * 3);
    assert.ok(Math.abs(r.simule - r.reel) < 1e-6, `${ips} images/s : ${r.simule.toFixed(3)} s simulées pour ${r.reel} s réelles`);
    assert.ok(r.max <= 0.05 + 1e-9, 'aucun pas de plus de 0,05 s');
    assert.equal(r.images, ips * 3, 'une seule image dessinée par tour');
  }
  // En dessous de 4 images par seconde, le rattrapage reste borné à 0,25 s par image (pas d'emballement).
  const lent = cadence(1, 3);
  assert.ok(Math.abs(lent.simule - 0.75) < 1e-6, 'une image par seconde : 0,25 s simulée par image');
  // Retour d'une page cachée ou d'une longue pause : jamais plus de 0,25 s d'un coup.
  pas.length = 0; maintenant += 60000; image();
  assert.ok(pas.reduce((s, [, dt]) => s + dt, 0) <= 0.25 + 1e-9);
});

test('affichage interrompu et page cachée : la boucle s’arrête, le message le dit, tout reprend', () => {
  const main = lire('simulateur/js/main.js');
  const bloc = main.slice(main.indexOf('// ---------- pannes et interruptions'), main.indexOf('// ---------- personne près de la machine'));
  assert.ok(/addEventListener\('webglcontextlost', e => \{\n  e\.preventDefault\(\);/.test(bloc), 'perte du contexte : preventDefault, sinon il ne revient jamais');
  assert.ok(/arrets\.add\('contexte'\); relancer\(\);/.test(bloc), 'la logique s’arrête avec l’image');
  assert.ok(/addEventListener\('webglcontextrestored'[\s\S]*?scene\.environment = p\.fromScene\(new RoomEnvironment\(\)/.test(bloc), 'éclairage d’ambiance refait au retour du contexte');
  assert.ok(/const sonSelonImage = \(\) => sons\.pause\(arrets\.has\('cachee'\) \|\| arrets\.has\('contexte'\)\)/.test(bloc), 'le son suit l’image');
  assert.ok(/addEventListener\('visibilitychange'[\s\S]*?sonSelonImage\(\);\n\}\);/.test(bloc), 'page cachée : son coupé');
  assert.ok(/addEventListener\('webglcontextlost'[^\n]*\n[^\n]*\n[^\n]*sonSelonImage\(\);/.test(bloc), 'affichage interrompu : son coupé');
  // Les essais automatiques gardent la même commande.
  assert.ok(main.includes("window.SIM.pause = oui => { if (oui) arrets.add('essai'); else arrets.delete('essai'); relancer(); };"));
});

test('🆘 Que faire ? : la cause du blocage et la prochaine étape, sans la solution en dépannage', () => {
  const ctl = lire('simulateur/js/controle.js'), main = lire('simulateur/js/main.js'), sc = lire('simulateur/js/scenarios.js'), h = lire('simulateur/index.html');
  const T = textes(), cles = new Set(Object.keys(T));
  const corps = nom => ctl.match(new RegExp('\\n  ' + nom + '\\(\\) \\{([\\s\\S]*?)\\n  \\}\\n'))[1];
  const R = { cle: true, au: false, incline: false };
  const blocage = new Function('HMI_DEMARRAGE', 'R', 't', 'return function () {' + corps('blocage') + '}')(30, R, k => k);
  const pret = { hmiPret: true, tHmi: 30, auCable: false, auActif: false, distance: true, teleOn: true, appaire: true, batterie: 1, securite: true, arret: null, demarrage: 0, defauts: [], mode: 'DIRECT', attendNeutre: false, config: false, codeurDefaut: null,
    rb: { coince: false, contact: null, tigeTenue: null, tiges: [] }, butee: null, livraison: false };
  const k = (o = {}) => { const b = blocage.call({ ...pret, ...o }); return b && b.k; };
  assert.equal(k(), null, 'rien ne bloque');
  assert.equal(k({ mode: 'VEILLE' }), 'q_veille');
  assert.equal(k({ hmiPret: false, tHmi: 12 }), 'q_hmi'); assert.deepEqual(blocage.call({ ...pret, hmiPret: false, tHmi: 12 }).p, { n: 18 });
  assert.equal(k({ distance: false }), 'q_local'); assert.equal(k({ distance: false, teleOn: false }), 'q_local_tele');
  assert.equal(k({ teleOn: false, securite: false, arret: 'AU' }), 'q_allumer', 'télécommande d’abord, réarmement ensuite');
  assert.equal(k({ teleOn: false, batterie: 0 }), 'q_batt');
  assert.equal(k({ appaire: false }), 'q_appairer');
  assert.equal(k({ auCable: true, auChassis: true, securite: false, arret: 'AU' }), 'q_au'); assert.deepEqual(blocage.call({ ...pret, auCable: true, auChassis: true }).p, { ou: 'q_ou_chassis' });
  assert.equal(k({ securite: false, arret: 'AU' }), 'q_rearmer');
  assert.equal(k({ arret: 'PROTECTION', securite: false }), 'q_protection');
  assert.equal(k({ arret: 'INCLIN' }), 'q_inclin');
  assert.equal(k({ demarrage: 1 }), 'q_demarrage'); assert.equal(k({ defauts: [{}] }), 'q_defaut');
  assert.equal(k({ attendNeutre: true }), 'q_neutre'); assert.equal(k({ config: true }), 'q_reglage');
  // chaque clé rendue existe, FR et EN, avec sa prochaine étape 👉 ; jamais de tiret long
  const rendues = [...corps('blocage').matchAll(/'(q_[a-z_]+)'/g)].map(m => m[1]);
  for (const q of new Set([...rendues, 'q_btn', 'q_titre', 'q_rien', 'q_guide'])) {
    assert.ok(cles.has(q), q);
    for (const txt of T[q]) assert.ok(!/[—–]/.test(txt), q + ' : tiret long');
    if (!q.startsWith('q_ou_') && !['q_btn', 'q_titre', 'q_guide'].includes(q)) assert.ok(T[q].every(x => x.includes('👉')), q + ' : prochaine étape');
  }
  // gestes ignorés : le même message ; en dépannage (scénario 9), la solution n'est pas donnée
  assert.match(ctl, /\} else this\.aideBlocage\(\);/);
  assert.match(ctl, /if \(this\.distance \|\| this\.teleOn\) this\.aideBlocage\(\);/);
  assert.match(sc, /id: 's9', titre: 's9', desc: 's9_d', aideCachee: true,/);
  assert.match(sc, /this\.ctx\.sys\.aideCachee = !!sc\.aideCachee;/);
  assert.match(main, /if \(sys\.aideCachee\) return t\('q_guide'\);/);
  assert.match(main, /appui\(\$\('b-quoi'\), \(\) => \{\n    ui\.toast\(messageQuoi\(\), 'quoi'\);/);
  assert.ok(h.includes('id="b-quoi" data-t="q_btn"'));
});

test('limite des consignes de valve (8.5) : dans tous les modes du mât ; PINCE tenu à la souris', () => {
  const ctl = lire('simulateur/js/controle.js'), rem = lire('simulateur/js/remote.js'), main = lire('simulateur/js/main.js');
  assert.match(ctl, /vMaxValve\(k\) \{ return VITESSES\[k\] \* Math\.max\(0\.01, this\.valves\[k\] \/ 100\); \}/);
  assert.match(ctl, /const l = Math\.abs\(b\[k\] - tr\.de\[k\]\) \/ this\.vMaxValve\(k\);/, 'TRAJECTOIRE : durée du tronçon');
  assert.match(ctl, /const vm = this\.vMaxValve\(k\); cmd\[k\] = Math\.max\(-vm, Math\.min\(vm, v\)\);/, 'TRAJECTOIRE : plafond');
  assert.match(ctl, /for \(const a of \['slew', 'incl', 'rot', 'poignet'\]\) cmd\[a\] \*= this\.valves\[a\] \/ 100;/, 'LINÉAIRE');
  assert.match(ctl, /V\.epaule \* f \* lv \/ Math\.max\(1e-6, Math\.abs\(k\.epaule\)\), V\.tele \* f \* lt \//, 'LINÉAIRE : ligne droite gardée');
  // PINCE : relâché à la souris, il reste tenu 4 s et tant que le levier est tenu
  assert.match(rem, /bp\.classList\.add\('appuye', 'maintenu'\); tPince = setTimeout\(finPince, 4000\);/);
  assert.match(rem, /const finPince = \(\) => \{ if \(a2 !== null\)/);
  // pavé : chiffre lu à la touche physique (AZERTY)
  assert.match(main, /const ch = \/\^\(\?:Digit\|Numpad\)\(\\d\)\$\/\.exec\(e\.code\);/);
});

test('repère « quoi faire » : chaque cause de blocage montre LA commande à utiliser, avec une étiquette courte FR et EN', async () => {
  const { pathToFileURL } = require('node:url');
  const M = await import(pathToFileURL(path.join(racine, 'simulateur/js/repere.js')).href);
  const T = textes(), ctl = lire('simulateur/js/controle.js'), tac = lire('simulateur/js/tactile3d.js');
  const e0 = { batterie: 0.8, cle: true, au: false, incline: false, teleOn: true, appaire: true, distance: true, arret: null,
    auPanneau: false, auChassis: false, auLeviers: false, panneau: false, leviers: false, mode: 'VEILLE' };
  const c = (k, o = {}) => { const r = M.cibleBlocage(k, { ...e0, ...o }); return r && r.cible; };
  // table demandée
  assert.equal(c('q_veille'), 'mode:DIRECT'); assert.equal(c('q_reglage'), 'mode:DIRECT');
  assert.equal(c('q_allumer'), 'commencer'); assert.equal(c('q_appairer'), 'commencer');
  assert.equal(c('q_au_tele'), 'au'); assert.equal(c('q_au'), 'au', 'arrêt de la télécommande : le champignon 3D');
  assert.equal(c('q_local_tele', { teleOn: false, appaire: false, au: true }), 'au', 'arrêt enfoncé : le tourner d’abord');
  assert.equal(c('q_local_tele', { teleOn: false, appaire: false }), 'commencer', 'relâché : COMMENCER');
  assert.equal(c('q_cle'), '#b-cle'); assert.equal(c('q_batt'), '#b-batterie');
  assert.equal(c('q_local_tele', { teleOn: false, batterie: 0 }), '#b-batterie');
  for (const k of ['q_local', 'q_rearmer', 'q_protection', 'q_defaut']) assert.equal(c(k, { distance: k !== 'q_local' }), '#btn-panneau', k + ' : ouvrir le panneau');
  assert.equal(c('q_local', { distance: false, panneau: true }), '#pn-commut');
  assert.equal(c('q_local', { distance: false, panneau: true, arret: 'PROTECTION' }), '#pn-reset', 'arrêt de protection : réarmer en LOCAL');
  assert.equal(c('q_protection', { panneau: true }), '#pn-commut'); assert.equal(c('q_rearmer', { panneau: true }), '#pn-reset');
  assert.equal(c('q_defaut', { panneau: true }), '#hmi-alarmes');
  assert.equal(c('q_au', { auPanneau: true, panneau: true }), '#pn-arret'); assert.equal(c('q_au', { auChassis: true, panneau: true }), '#pn-arret-chassis');
  assert.equal(c('q_au', { auLeviers: true }), '#btn-leviers'); assert.equal(c('q_au', { auLeviers: true, leviers: true }), '#lev-arret');
  assert.equal(c('q_neutre'), 'js3'); assert.equal(c('q_inclin_on'), '#b-incliner');
  assert.equal(c('q_hmi'), null, 'on attend : rien à toucher'); assert.equal(M.cibleBlocage('q_hmi', e0).et, 'r_attendre');
  assert.equal(M.CIBLE_MESSAGE.t_pince_vert.cible, 'pince'); assert.equal(M.CIBLE_MESSAGE.t_ouvrir_1s.cible, 'pince');
  // chaque cause rendue par blocage() a sa cible ; chaque message lié existe
  const rendues = [...ctl.match(/\n  blocage\(\) \{([\s\S]*?)\n  \}\n/)[1].matchAll(/'(q_[a-z_]+)'/g)].map(m => m[1]).filter(k => !k.startsWith('q_ou_'));
  for (const k of new Set(rendues)) assert.ok(M.cibleBlocage(k, e0), k + ' : sans repère');
  for (const k of Object.keys(M.CIBLE_MESSAGE)) assert.ok(T[k], k + ' : message inconnu');
  // étapes de scénario : seulement des étapes qui existent
  const src = lire('simulateur/js/repere.js');
  for (const m of src.match(/export function cibleEtape[\s\S]*?\n\}/)[0].matchAll(/case '(st_[a-z_0-9]+)'/g)) assert.ok(T[m[1]], m[1]);
  // étiquettes : FR et EN, 👉 puis 2 à 5 mots, jamais de tiret long
  const ets = new Set([...src.matchAll(/'(r_[a-z_0-9]+)'/g)].map(m => m[1]));
  assert.ok(ets.size >= 15);
  for (const k of ets) {
    assert.ok(T[k], k + ' : texte absent');
    for (const s of T[k]) {
      assert.ok(s.startsWith('👉 '), k + ' : 👉'); assert.ok(!/[—–]/.test(s), k + ' : tiret long');
      const n = s.slice(2).trim().split(/\s+/).filter(w => /[\p{L}\d]/u.test(w)).length; assert.ok(n >= 2 && n <= 5, k + ' : ' + n + ' mots : ' + s);
    }
  }
  // cibles : commandes de la télécommande 3D (tactile3d.js) ou boutons de la page
  const cibles = new Set([...src.matchAll(/C\('([^']+)'/g)].map(m => m[1]));
  for (const x of cibles) {
    if (x.startsWith('#')) assert.ok(html.includes('id="' + x.slice(1) + '"'), x + ' : bouton absent de la page');
    else { assert.ok(M.HTML_DE_3D[x], x + ' : sans équivalent à l’écran'); assert.ok(/^(js[123]|au|pince|traj|commencer|mode:[A-Z]+|tgl:[a-z]+)$/.test(x), x); }
  }
  for (const s of Object.values(M.HTML_DE_3D)) assert.ok(html.includes(s.match(/#([a-z0-9-]+)|data-mode="([A-Z]+)"/).slice(1).filter(Boolean).map(v => /^[A-Z]/.test(v) ? 'data-mode="' + v + '"' : 'id="' + v + '"')[0]), s);
  // pas de repère qui donnerait la réponse : dépannage (s9) et vérifications (s10)
  assert.equal(M.autoPermis({ id: 's9' }, true), false); assert.equal(M.autoPermis({ id: 's10' }, false), false);
  assert.equal(M.autoPermis({ id: 's1' }, false), true); assert.equal(M.aidePermise({ id: 's10' }, false), false);
  assert.equal(M.DELAI_AUTO, 12);
  assert.match(tac, /commandeDe\(id\)/);
});

test('repère « quoi faire » : il suit la panne d’une étape à l’autre, et ne déplace aucune commande', async () => {
  const { pathToFileURL } = require('node:url');
  const M = await import(pathToFileURL(path.join(racine, 'simulateur/js/repere.js')).href);
  // faux système : blocage() rend la cause courante ; document réduit à getElementById (fenêtres fermées)
  globalThis.document = { getElementById: () => null };
  let cause = 'q_au_tele';
  const sys = { temps: 0, aideCachee: false, tOuvre: 0, blocage: () => cause ? { k: cause } : null, batterie: 1, teleOn: false, appaire: false, distance: true, arret: null, mode: 'VEILLE' };
  const R = { cle: true, au: true, incline: false, pince: false };
  const r = new M.Reperes({ t: k => k, sys: () => sys, evalu: () => ({ sc: { id: 's1' } }), R, vueTele: () => false });
  r.pas(); r.aide(); assert.equal(r.cible().cible, 'au');
  // champignon relâché : le repère passe à COMMENCER, puis à DIRECT, sans nouvel appui sur Aide
  cause = 'q_allumer'; sys.temps += 0.1; r.pas(); assert.equal(r.cible().cible, 'commencer');
  cause = 'q_veille'; sys.temps += 0.1; r.pas(); assert.equal(r.cible().cible, 'mode:DIRECT');
  cause = null; sys.temps += 0.1; r.pas(); assert.equal(r.actif, null, 'plus rien ne bloque : éteint');
  // geste refusé pendant un blocage (COMMENCER sans clé) : le repère montre la cause
  cause = 'q_cle'; r.message('t_cle'); assert.equal(r.cible().cible, '#b-cle');
  // palette sans PINCE : éteint dès que PINCE est tenu
  cause = null; r.pas(); r.message('t_pince_vert'); assert.equal(r.cible().cible, 'pince');
  R.pince = true; sys.temps += 0.1; r.pas(); assert.equal(r.actif, null);
  delete globalThis.document;
  // le contour ne change pas la position de la commande (le socle des manettes est en position absolue)
  const css = lire('simulateur/sim.css'), regle = css.match(/\.repere-pulse \{[^}]*\}/)[0];
  assert.ok(!/position|z-index/.test(regle), regle);
  // barre du haut sous 400 px : ☰ seul pour le Menu
  assert.match(css, /@media \(max-width: 399px\) \{\n  #btn-outils \[data-t\] \{ position: absolute;/);
});

test('télécommande 3D manipulable, bouton 🆘 Aide et repère : branchés sur le même état que la télécommande à l’écran', () => {
  const main = lire('simulateur/js/main.js'), rem = lire('simulateur/js/remote.js'), tac = lire('simulateur/js/tactile3d.js'), ctl = lire('simulateur/js/controle.js'), css = lire('simulateur/sim.css');
  const T = textes();
  // même état : ecran3d fusionné dans R à chaque pas, mêmes événements, mêmes interrupteurs
  assert.match(rem, /export const ecran3d = \{/);
  assert.match(rem, /for \(const j of \['js1', 'js3'\]\) for \(const a of \['x', 'y', 'tw'\]\) s\[j\]\[a\] = fus\(s\[j\]\[a\], e3\[j\]\[a\]\);/);
  assert.match(rem, /for \(const \[id, cle, type\] of BASCULES\)/, 'interrupteurs : une seule table');
  assert.match(tac, /import \{ R, ecran3d, evt, au, AU_TENIR, morteDoigt, BASCULES, annoncer, surRemise \} from '\.\/remote\.js';/);
  assert.match(tac, /evt\(\{ t: 'commencer' \}\)/); assert.match(tac, /evt\(\{ t: 'mode', mode: p\.mode \}\)/);
  assert.match(tac, /au\.enfoncer\(\)/); assert.match(tac, /au\.deverrouiller\(\)/);
  // la caméra ne bouge pas quand une commande est prise (capture sur le parent du canevas)
  assert.match(tac, /vue\.addEventListener\('pointerdown', e => \{[\s\S]*?e\.stopPropagation\(\); e\.preventDefault\(\);/);
  assert.match(main, /tactile = new Tactile3D\(\{ canvas, camera, rb, tele3d, vue: \$\('vue'\), tw: \$\('tw3d'\) \}\);/);
  // bouton Aide : le message de 🆘, puis le repère ; dans la barre du haut, toujours visible
  assert.match(main, /ui\.toast\(messageQuoi\(\), 'quoi'\);\n    reperes\.aide\(\);/);
  assert.ok(/<header id="barre">[\s\S]*id="b-quoi"[\s\S]*<\/header>/.test(html), '🆘 Aide dans la barre');
  assert.deepEqual(T.q_btn, ['🆘 Aide', '🆘 Help']);
  // repère : geste refusé (clé du message), pas de logique, affichage
  assert.match(ctl, /toast\(k, suffixe = ''\) \{ this\.bus\.toast\(t\(k\) \+ suffixe\); if \(this\.bus\.cle\) this\.bus\.cle\(k\); \}/);
  assert.match(main, /cle: k => \{ if \(reperes\) reperes\.message\(k\); \}/);
  assert.match(main, /if \(reperes\) reperes\.pas\(\);/); assert.match(main, /if \(reperes\) reperes\.afficher\(\);/);
  for (const id of ['repere', 'repere-txt', 'tw3d', 'b-rouvrir']) assert.ok(html.includes('id="' + id + '"'), id);
  // vue télécommande : télécommande à l'écran repliée, un bouton la rouvre
  assert.match(main, /tele\.classList\.toggle\('replie', repli\);/);
  assert.match(css, /#tele\.replie \.tele-corps \{ display: none; \}/);
  for (const k of ['tele_rouvrir', 'tele_replier']) assert.ok(T[k] && T[k].every(Boolean), k);
  // mouvement réduit : repère sans animation
  assert.match(css, /@media \(prefers-reduced-motion: reduce\) \{[\s\S]*#repere \{ transform: none; opacity: 1; \}/);
});

test('🆘 Que faire ? (rapports des apprenants) : sécurité d’abord, télécommande pendant le démarrage de l’IHM, contact, butée, tige échappée, étape en cours', () => {
  const ctl = lire('simulateur/js/controle.js'), main = lire('simulateur/js/main.js'), T = textes();
  const corps = nom => ctl.match(new RegExp('\\n  ' + nom + '\\(\\) \\{([\\s\\S]*?)\\n  \\}\\n'))[1];
  const R = { cle: true, au: false, incline: false };
  const blocage = new Function('HMI_DEMARRAGE', 'R', 't', 'return function () {' + corps('blocage') + '}')(30, R, k => k);
  const pret = { hmiPret: true, tHmi: 30, auCable: false, auActif: false, distance: true, teleOn: true, appaire: true, batterie: 1, securite: true, arret: null, demarrage: 0, defauts: [], mode: 'DIRECT', attendNeutre: false, config: false, codeurDefaut: null,
    rb: { coince: false, contact: null, tigeTenue: null, tiges: [] }, butee: null, livraison: false };
  const b = (o = {}) => blocage.call({ ...pret, ...o });
  // scénario 1 au départ : IHM qui démarre, champignon enfoncé, panneau en LOCAL. On prépare la télécommande, on n'attend pas.
  R.au = true;
  assert.deepEqual(b({ hmiPret: false, tHmi: 5, distance: false, teleOn: false, appaire: false }), { k: 'q_au_tele', p: { n: 25 }, hmi: true });
  R.au = false;
  assert.equal(b({ hmiPret: false, tHmi: 5, teleOn: false, appaire: false }).k, 'q_allumer');
  assert.equal(b({ hmiPret: false, tHmi: 5, appaire: false }).k, 'q_appairer');
  assert.deepEqual(b({ hmiPret: false, tHmi: 5 }), { k: 'q_hmi', p: { n: 25 } }, 'rien d’autre à faire : attendre');
  assert.match(ctl, /return b\.hmi \? m \+ ' ' \+ t\('q_hmi_encore'\)\.replace\('\{n\}', b\.p\.n\) : m;/);
  // le réarmement pendant le démarrage de l'IHM le dit
  assert.match(corps('rearmement'), /if \(!this\.hmiPret\) \{ this\.bus\.toast\(t\('t_rearm_hmi'\)/);
  // contact, butée du mode LINÉAIRE, tige échappée pendant une livraison
  assert.equal(b({ rb: { ...pret.rb, coince: true } }).k, 'q_contact');
  assert.equal(b({ rb: { ...pret.rb, contact: 'c_griffes' } }).k, 'q_contact');
  assert.equal(b({ rb: { ...pret.rb, contact: 'c_tiges' } }), null, 'grappin posé sur les tiges pour la prise : normal');
  assert.equal(b({ mode: 'LINEAIRE', butee: 'tele' }).k, 'q_butee_tele');
  assert.equal(b({ mode: 'LINEAIRE', butee: 'levage' }).k, 'q_butee_levage');
  assert.equal(b({ mode: 'DIRECT', butee: 'tele' }), null, 'la butée ne compte qu’en LINÉAIRE');
  assert.equal(b({ livraison: true, rb: { ...pret.rb, tiges: [{ etat: 'sol' }] } }).k, 'q_tige_sol');
  assert.equal(b({ livraison: false, rb: { ...pret.rb, tiges: [{ etat: 'sol' }] } }), null);
  // posée en douceur, à portée : 🆘 demande la même chose que le message, et ne dit pas « échappée »
  const dehors = (d, etat = 'sol') => b({ livraison: true, rb: { ...pret.rb, tiges: [{ etat, dehors: d }] } });
  assert.equal(dehors('posee').k, 'q_tige_posee'); assert.equal(dehors('posee', 'pose').k, 'q_tige_posee');
  assert.equal(dehors('loin').k, 'q_tige_loin'); assert.equal(dehors('echappee').k, 'q_tige_sol');
  const geste = k => T[k][0].slice(T[k][0].indexOf('Reprenez-la'));
  assert.equal(geste('q_tige_posee'), geste('t_posee'), 'même consigne, mot pour mot');
  assert.deepEqual(['q_tige_posee', 'q_tige_loin', 't_posee', 't_hors_portee'].filter(k => /échapp|dropped/i.test(T[k].join())), [], '« échappée » : une tige lâchée de haut');
  for (const k of ['q_contact', 'q_butee_tele', 'q_butee_tele_max', 'q_butee_levage', 'q_tige_sol', 'q_tige_posee', 'q_tige_loin', 'q_personne', 'q_v_defaut', 'q_etape', 't_butee_tele', 't_butee_levage', 't_touche_foreuse', 't_contact_griffes', 't_touche_socle']) {
    assert.ok(T[k], k); for (const x of T[k]) { assert.ok(x.includes('👉'), k + ' : geste 👉'); assert.ok(!/[—–]/.test(x), k); }
  }
  assert.ok(!T.q_rien[0].includes('Mode {m}'), '« Mode MODE RALENTI » évité');
  // 🆘 dans la page : personne dans la zone, puis arrêt d'urgence défectueux (scénario 10), avant ce qui bloque la machine
  const mq = main.match(/function messageQuoi\(\) \{([\s\S]*?)\n\}/)[1];
  const ordre = ['q_guide', 'q_personne', 'q_v_defaut', 'sys.blocage()'].map(x => mq.indexOf(x));
  assert.ok(ordre.every((x, i) => x >= 0 && (i === 0 || x > ordre[i - 1])), 'ordre : ' + ordre);
  assert.match(mq, /if \(!b\) return etape \|\| t\('q_rien'\)/);
  // scénario 8 : panneau en LOCAL pendant le changement de batterie, c'est l'étape qui est redonnée
  const garde = new Function('return ' + main.match(/const ETAT_GARDE = (\{[\s\S]*?\n\});/)[1])();
  for (const k of ['st_b_local', 'st_b_eteindre', 'st_b_changer', 'st_b_allumer', 'st_b_liaison']) assert.ok(garde.q_local.includes(k), k);
  assert.ok(garde.q_reglage.includes('st_pt_attente') && !garde.q_reglage.includes('st_fermer_reglage'));
  assert.ok(!garde.q_veille.includes('st_direct'));
  // au doigt : VEILLE sans les touches du clavier
  assert.ok(!T.q_veille_doigt[0].includes('touches') && T.q_veille_doigt[0].includes('Télécommande'));
  assert.match(ctl, /cleTactile\(k\) \{ const v = \(k === 't_veille' \|\| k === 'q_veille'\)/);
});

test('une collision compte une faute par contact, jusqu’à ce que la pièce soit dégagée (0,5 s simulée)', () => {
  const ctl = lire('simulateur/js/controle.js');
  const f1 = new Function('return function (code) {' + ctl.match(/\n  fauteContact1\(code\) \{([\s\S]*?)\n  \}\n/)[1] + '}')();
  const fautes = [], s = { temps: 0, fauteContact: null, causeContact: () => null, faute: k => fautes.push(k) };
  const fin = () => { if (s.fauteContact && s.temps - s.tFauteContact >= 0.5) s.fauteContact = null; };
  for (let i = 0; i < 600; i++) { s.temps = i / 30; f1.call(s, 'f_foreuse'); fin(); }   // 20 s contre la foreuse
  assert.deepEqual(fautes, ['f_foreuse']);
  s.temps += 0.6; fin(); f1.call(s, 'f_foreuse');
  assert.deepEqual(fautes, ['f_foreuse', 'f_foreuse'], 'dégagée puis touchée de nouveau');
  assert.match(ctl, /if \(this\.fauteContact && this\.temps - this\.tFauteContact >= 0\.5\) this\.fauteContact = null;/);
  assert.match(ctl, /case 'faute': this\.fauteContact1\(e\.code\); break;/);
  assert.match(ctl, /else if \(faute === 'f_foreuse' && this\.temps - \(this\.tPiece \|\| -9\) > 4\) \{ this\.tPiece = this\.temps; this\.toast\('t_touche_foreuse'\); \}/);
});

test('scénarios : 2e tige rangée dans le bac, points zéro justes, zone jaune, personne après le levage, rappel d’éloigner', () => {
  const sc = lire('simulateur/js/scenarios.js'), main = lire('simulateur/js/main.js'), T = textes();
  assert.match(sc, /k: 'st_r_2', ok: c => [^\n]*&& !c\.rb\.tiges\.some\(x => x\.remontee && x\.etat !== 'bac'\)\) \}/);
  assert.match(sc, /const zerosJustes = c => CODEURS\.every\(d => Math\.abs\(c\.sys\.ecartCodeur\(d\.k\)\) <= ZERO_TOL\);/);
  // zone jaune : un RodBot qui avance tout droit depuis son poste (z = 0) s'arrête dans le dessin
  const Z = new Function('return ' + sc.match(/export const ZONE_JAUNE = (\{[^\n]*\});/)[1])();
  const dansZone = new Function('ZONE_JAUNE', 'return ' + sc.match(/export function dansZone\(c\) \{[\s\S]*?\n\}/)[0].replace('export ', ''))(Z);
  const rb = (x, z, a = 0) => ({ rb: { racine: { position: { x, z }, rotation: { y: a } } } });
  assert.equal(dansZone(rb(-5.3, 0)), true); assert.equal(dansZone(rb(-6.2, -0.4)), true);
  assert.equal(dansZone(rb(-3.4, 0)), false); assert.equal(dansZone(rb(-5.3, 0.3)), false); assert.equal(dansZone(rb(-5.3, 0, 0.5)), false);
  // scénario 6 : la personne entre après l'étape « lever », pas pendant la saisie
  assert.match(main, /const iLever = evalu\.etapes\.findIndex\(e => e\.k === 'st_lever'\), leve = iLever >= 0 && !!evalu\.etat\[iLever\];/);
  assert.match(sc, /else if \(this\.ctx\.sys\.temps - this\.tDegage > 6\) \{ this\.tDegage = this\.ctx\.sys\.temps; this\.ui\.toast\(t\('t_eloigner'\)\); \}/);
  assert.ok(T.st_degager[0].includes('50 cm'));
  // noms gravés en français, traduction entre parenthèses, dans les consignes anglaises
  for (const k of ['st_mode_travail', 'st_fermer_reglage', 'st_d_marche']) assert.ok(T[k][1].includes('LINÉAIRE (linear)'), k);
  assert.ok(!Object.values(T).some(v => v[1].includes('PATH settings')), 'un seul nom : Point settings');
  // scénario 4 : ATTENTE et LIMITE SUP essayées par le planificateur à l'enregistrement ; point refusé ⚠ à l'écran
  assert.match(sc, /sys\.verifierLiaisons\(\) === 't_traj_col_fin'\) \{ f\.ptAttente = false; this\.refuserPoint\(d, 't_ptr_col'\); \}/);
  assert.match(sc, /sys\.verifierLiaisons\(\) === 't_traj_sup'\) k = 't_sup_basse';/);
  // pendant le forage, la tête et sa tige ne sont pas où le trajet les trouvera : aucun refus (régression du scénario 4)
  assert.match(lire('simulateur/js/controle.js'), /verifierLiaisons\(\) \{[\s\S]{0,400}this\.foreuse\.etat !== 'attente'\) return null;/);
  assert.match(sc, /if \(!k && sup\.y < SOUS_CONDUITES - MARGE_PORTAGE\) k = 't_sup_portage';/);
  assert.match(lire('simulateur/js/controle.js'), /\$\{refuse \? '⚠' : fait \? '☑' : '☐'\}/);
});

test('écran de résultat : chaque faute a le geste qui l’évite, court, en FR et EN, avec la page du manuel', () => {
  const T = textes(), sc = lire('simulateur/js/scenarios.js'), main = lire('simulateur/js/main.js');
  const G = new Function('return ' + sc.match(/export const GRAVITE = (\{[\s\S]*?\n\});/)[1])();
  const C = new Function('return ' + sc.match(/export const CONSEILS = (\{[\s\S]*?\n\});/)[1])();
  // chaque faute a son conseil ; « faute:cause » est celui d'une cause précise
  assert.deepEqual(Object.keys(C).filter(k => !k.includes(':')).sort(), Object.keys(G).sort());
  for (const k of Object.keys(C)) assert.ok(G[k.split(':')[0]], k + ' : faute inconnue');
  // aucune page du manuel ne donne le geste pour celles-ci : le conseil n'en invente pas
  const sansPage = ['f_stabs_sol', 'f_arrache', 'f_tige_posee', 'f_mur', 'f_toit', 'f_machine:chassis', 'f_machine:socle', 'f_machine:tourelle', 'f_foreuse:vide', 'f_sol:ramasser'];
  assert.deepEqual(Object.keys(C).filter(k => C[k][1] === null).sort(), sansPage.sort());
  const mots = s => s.split(/\s+/).filter(m => /[\p{L}\p{N}]/u.test(m)).length;
  for (const [code, [cle, fr, en]] of Object.entries(C)) {
    assert.ok(T[cle] && T[cle].length === 2, code);
    T[cle].forEach((v, i) => assert.ok(v && mots(v) <= 15, `${cle} [${i}] : ${mots(v)} mots`));
    if (sansPage.includes(code)) assert.equal(en, null, code + ' : pas de page inventée');
    else assert.ok(Number.isInteger(fr) && fr >= 1 && fr <= 87 && Number.isInteger(en) && en >= 1 && en <= 82, code + ' : pages');
  }
  assert.ok(T.cs_page.every(v => v.includes('{p}')));
  assert.match(main, /\$\{fautes\.length \? fautes\.map\(\(f, i\) => `[^`]*\$\{conseil\(f, i\)\}<\/div>`\)/);
  assert.match(main, /\$\{c\[1\] \? ` <small>\$\{t\('cs_page'\)\.replace\('\{p\}', c\[en \? 2 : 1\]\)\}<\/small>` : ''\}/);
  // petit écran : le scénario est fini, le résultat passe sur la télécommande au lieu de se lire dans une bande de 260 px
  const css = lire('simulateur/sim.css'), borne = css.indexOf('  .fenetre { max-height: max(96px'), res = css.indexOf('  #resultat.fenetre { max-height: 100%; }');
  assert.ok(borne > 0 && res > borne, 'résultat sur toute la hauteur');
});

test('messages, fenêtres et commandes au doigt (téléphone et tablette)', () => {
  const main = lire('simulateur/js/main.js'), css = lire('simulateur/sim.css'), rem = lire('simulateur/js/remote.js');
  // un même message n'est pas répété ; 2 au plus sur un petit écran, 3 ailleurs ; vidés au départ d'un scénario et au résultat
  assert.match(main, /let el = vivants\.find\(x => x\.textContent === m\) \|\| \(c === 'quoi' \? vivants\.find\(x => x\.classList\.contains\('quoi'\)\) : null\);/);
  assert.match(main, /const max = innerHeight < 900 \|\| innerWidth < 700 \? 2 : 3;/);
  assert.match(main, /ui\.viderToasts\(\);   \/\/ la note reste lisible/);
  assert.match(lire('simulateur/js/scenarios.js'), /if \(this\.ui\.viderToasts\) this\.ui\.viderToasts\(\);/);
  assert.ok(css.includes('body:has(#resultat:not([hidden])) #toasts { display: none; }'));
  // 🆘 reste visible tiroir fermé ; une fenêtre ne couvre pas la télécommande
  assert.ok(css.includes('#tele:not(.ouvert) .tele-pied > :not(#b-quoi) { display: none; }'));
  assert.ok(css.includes('.fenetre { max-height: max(96px, calc(100% - var(--tele-h, 0px))); }'));
  // palette : un appui sur OUVRIR ou FERMER suffit (centre au milieu de la palette)
  assert.match(rem, /const r = js2\.getBoundingClientRect\(\); o2 = r\.top \+ r\.height \/ 2; m2\(e\);/);
  assert.match(rem, /addEventListener\('pointerdown', e => \{ R\.tactile = e\.pointerType !== 'mouse'; \}, true\);/);
  // LOCAL et À DISTANCE se touchent ; caméra opérateur élargie sur un écran en hauteur
  assert.match(main, /document\.querySelector\('#panneau \.sel-d'\)\.onclick = \(\) => \{ if \(!sys\.distance\) sys\.commutateur\(\); \};/);
  assert.match(main, /camera\.fov = Math\.min\(75, 2 \* Math\.atan\(Math\.tan\(27\.5 \* Math\.PI \/ 180\) \/ b\.aspect\) \* 180 \/ Math\.PI\);/);
});

// ---------- 🚶 Se déplacer : places sûres hors de l'enveloppe du mât (operateur.js) ----------
const operateur = () => import(require('node:url').pathToFileURL(path.join(racine, 'simulateur/js/operateur.js')).href);
// cadre relu dans env.js (galerie, porteur de la Cubex, collet, console)
const cadreEnv = () => {
  const env = lire('simulateur/js/env.js'), obj = re => new Function('return ' + env.match(re)[1])();
  const g = obj(/export const GALERIE = (\{[^}]*\})/), c = obj(/chassis: (\{[^}]*\})/), x = +env.match(/x: (-?[\d.]+), z: -?[\d.]+,\s+\/\/ collet/)[1], z = +env.match(/x: -?[\d.]+, z: (-?[\d.]+),\s+\/\/ collet/)[1];
  const cons = env.match(/console: \{ pos: \[(-?[\d.]+), 0, (-?[\d.]+)\]/);
  const barrieres = new Function('return ' + env.match(/export const BARRIERES = (\[[\s\S]*?\n\]);/)[1])();
  return { galerie: g, cubex: c, collet: { x, z }, console: { x: +cons[1], z: +cons[2] }, barrieres };
};
const POSE0 = { x: 0, z: 0, ry: 0 }, PIVOT0 = { x: -1.2, z: 0 };

test('se déplacer : 4 places, textes FR et EN courts, sans tiret long', async () => {
  const O = await operateur(), T = textes();
  assert.deepEqual(O.POSTES.map(p => p.id), ['habituel', 'bac', 'foreuse', 'arriere']);
  const cles = ['b_deplacer', 'dp_titre', 'dp_aide', 'dp_ici', 'dp_neutre', 'dp_levier', 'dp_bouge', 'dp_roule', 'dp_r_deplent', 'dp_r_zone', 'dp_r_mur', 'dp_r_personne', 'dp_r_chemin',
    'dp_arret', 'dp_route', 'dp_dans_zone', 'dp_deplent_ici', 'dp_roule_avert', 'dp_plan', 'dp_l_vous', 'dp_l_ok', 'dp_l_non', 'dp_l_zone', 'f_op_zone'];
  for (const p of O.POSTES) cles.push('pos_' + p.id, 'pos_' + p.id + '_d');
  for (const k of cles) {
    assert.ok(T[k], k + ' : texte absent');
    for (const s of T[k]) { assert.ok(!/[—–]/.test(s), k + ' : tiret long'); assert.ok(s.trim().split(/\s+/).length <= 15, k + ' : trop long'); }
  }
});

test('se déplacer : le poste habituel reste celui d’aujourd’hui', async () => {
  const O = await operateur(), main = lire('simulateur/js/main.js');
  assert.match(main, /const OP = \{ pos: new THREE\.Vector3\(-3\.41, 1\.66, 3\.70\), dir: new THREE\.Vector3\(\) \};/);
  assert.match(main, /OP\.dir\.set\(-0\.45 - OP\.pos\.x, 0, -0\.9 - OP\.pos\.z\)\.normalize\(\);/);
  const h = O.postesMonde(POSE0, PIVOT0, cadreEnv(), []).find(p => p.id === 'habituel');
  assert.deepEqual([h.p.x, h.p.z], [-3.41, 3.70]);
  const n = Math.hypot(-0.45 + 3.41, -0.9 - 3.70);
  assert.ok(Math.abs(h.dir.x - (-0.45 + 3.41) / n) < 1e-12 && Math.abs(h.dir.z - (-0.9 - 3.70) / n) < 1e-12);
});

test('se déplacer : chaque place est hors de l’enveloppe du mât, dans la galerie, hors de la Cubex et de la console', async () => {
  const O = await operateur(), C = cadreEnv();
  assert.ok(O.ENV.rayon >= 3.725, 'portée mesurée : bout de la tige tenue au centre à 3,725 m du pivot');
  assert.ok(O.ENV.rayon > 119 * 0.0254, 'au-delà des 119 po du manuel');
  assert.ok(O.ENV.op >= O.ENV.rayon + O.ENV.corps, 'à sa place, le corps est hors de l’enveloppe');
  assert.ok(O.ENV.chemin >= O.ENV.rayon, 'en marchant, le centre du corps est hors de l’enveloppe');
  for (const P of O.postesMonde(POSE0, PIVOT0, C, [{ x: 4.6, z: 2.3 }])) {
    assert.equal(P.refus, null, P.id);
    assert.ok(P.rOp >= O.ENV.op, P.id + ' : opérateur à ' + P.rOp);
    assert.ok(P.rTri >= O.ENV.rayon, P.id + ' : trépied à ' + P.rTri);
    assert.ok(!O.dansZone(P.rOp, P.rTri), P.id + ' : pas dans la zone');
    assert.ok(P.p.z < C.galerie.z1 - O.ENV.paroi && P.p.z > C.galerie.z0 + O.ENV.paroi, P.id + ' : loin de la roche');
    for (const q of [P.p, P.tri]) {
      assert.ok(q.x > C.galerie.x0 + 0.3 && q.x < C.galerie.x1 - 0.3 && q.z > C.galerie.z0 + 0.3 && q.z < C.galerie.z1 - 0.3, P.id + ' : dans la galerie');
      assert.ok(!(q.x > C.cubex.x0 - 0.3 && q.x < C.cubex.x1 + 0.3 && q.z > C.cubex.z0 - 0.3 && q.z < C.cubex.z1 + 0.3), P.id + ' : hors de la Cubex');
      assert.ok(Math.hypot(q.x - C.collet.x, q.z - C.collet.z) > 1.2 && Math.hypot(q.x - C.console.x, q.z - C.console.z) > 0.7, P.id + ' : loin du mât de la foreuse et de la console');
    }
  }
});

test('se déplacer : chaque chemin reste hors de l’enveloppe, à 1,3 m/s (1,5 à 9 s), les yeux sur la machine', async () => {
  const O = await operateur(), C = cadreEnv(), P = O.postesMonde(POSE0, PIVOT0, C, []);
  for (const a of P) for (const b of P) {
    if (a === b) continue;
    const c = O.chemin(PIVOT0, a.p, b.p, C, [{ x: 4.6, z: 2.3 }]);
    assert.ok(c, a.id + ' → ' + b.id + ' : aucun chemin');
    for (const q of c.pts) {
      assert.ok(Math.hypot(q.x - PIVOT0.x, q.z - PIVOT0.z) >= O.ENV.chemin - 1e-9, a.id + ' → ' + b.id + ' : trop près du pivot');
      assert.equal(O.obstacle(q, O.ENV.corps, C, []), null, a.id + ' → ' + b.id + ' : paroi ou équipement');
    }
    const d = O.dureeMarche(c.L); assert.ok(d >= 1.5 && d <= 9 && c.L / d <= 1.75, a.id + ' → ' + b.id + ' : ' + c.L.toFixed(1) + ' m en ' + d.toFixed(1) + ' s');
    const fin = O.pointChemin(c, 1); assert.ok(Math.hypot(fin.x - b.p.x, fin.z - b.p.z) < 1e-9);
    // regard : part de la direction de départ, arrive sur celle de la place, vers la machine (jamais le dos au pivot)
    const r0 = O.regard(a.p, a.vise, b.vise, 0), r1 = O.regard(b.p, a.vise, b.vise, 1);
    assert.ok(Math.hypot(r0.x - a.dir.x, r0.z - a.dir.z) < 1e-9 && Math.hypot(r1.x - b.dir.x, r1.z - b.dir.z) < 1e-9);
    for (let i = 0; i <= 50; i++) { const s = i / 50, q = O.pointChemin(c, s), r = O.regard(q, a.vise, b.vise, s);
      assert.ok(r.x * (PIVOT0.x - q.x) + r.z * (PIVOT0.z - q.z) > 0, a.id + ' → ' + b.id + ' : regard vers la machine'); }
  }
});

test('se déplacer : une barrière sépare l’opérateur du RodBot et de la foreuse à chaque place offerte (page 45)', async () => {
  const O = await operateur(), C = cadreEnv(), main = lire('simulateur/js/main.js'), env = lire('simulateur/js/env.js'), T = textes();
  assert.ok(C.barrieres.length >= 2);
  for (const [pose, piv] of [[POSE0, PIVOT0], [{ x: -5.3, z: -0.5, ry: 0 }, { x: -6.5, z: -0.5 }]]) {
    const offertes = O.postesMonde(pose, piv, C, []).filter(P => !P.refus);
    assert.ok(offertes.length >= 3);
    for (const P of offertes) for (const q of [pose, piv, C.collet]) for (const o of [P.p, P.tri]) assert.ok(O.separe(o, q, C.barrieres), P.id + ' : aucune barrière vers ' + JSON.stringify(q));
    for (const P of offertes) for (const b of C.barrieres) assert.ok(O.distBarriere(P.tri, b) >= 0.4, P.id + ' : trépied sur la barrière');
  }
  // sans barrière devant elle, la place n'est pas offerte
  const sans = O.postesMonde(POSE0, PIVOT0, { ...C, barrieres: [C.barrieres[0]] }, []);
  assert.equal(sans.find(P => P.id === 'foreuse').refus, 'barriere'); assert.equal(sans.find(P => P.id === 'habituel').refus, null);
  // le RodBot va à la zone jaune (châssis : 0,80 m de chaque côté) sans toucher une barrière
  for (let x = 0; x >= -5.3; x -= 0.1) for (const z of [0.8, -0.8, -1.3]) for (const b of C.barrieres) assert.ok(O.distBarriere({ x: x - 1.56, z }, b) > 0.2, 'barrière sur la route du RodBot');
  // dans la scène (aucun mot dessus), sur le plan, dans les textes avec la page, et obstacle pour le mât et le châssis
  assert.match(env, /const barrieres = construireBarrieres\(scene\);/); assert.ok(!/fillText/.test(env.match(/function construireBarrieres[\s\S]*?\n\}/)[0]));
  assert.match(main, /barrieres: BARRIERES \};/); assert.match(main, /for \(const \{ a, b \} of BARRIERES\) el\('line'/);
  assert.ok(T.dp_aide[0].includes('barrière') && T.dp_aide[0].includes('page 45') && T.dp_aide[1].includes('barrier') && T.dp_aide[1].includes('page 42'));
  assert.ok(T.dp_r_barriere && T.f_poste[0].includes('barrière'));
  assert.match(lire('simulateur/js/machine.js'), /if \(contreBarriere\(p, r\)\) return 'f_poste';/);
});

test('se déplacer : machine dans la zone jaune, la place côté foreuse est refusée (paroi)', async () => {
  const O = await operateur(), C = cadreEnv(), pose = { x: -5.3, z: -0.5, ry: 0 };
  const P = O.postesMonde(pose, O.versMonde(pose, { x: -1.2, z: 0 }), C, []);
  assert.equal(P.find(p => p.id === 'foreuse').refus, 'mur');
  for (const p of P) if (p.id !== 'foreuse') assert.equal(p.refus, null, p.id);
});

test('se déplacer : mode DÉP. LENTE, seulement derrière la machine ; refus si une commande est donnée', async () => {
  const O = await operateur(), main = lire('simulateur/js/main.js');
  const gab = new Function('return ' + main.match(/const GABARIT = (\{[^}]*\})/)[1])(), pres = +main.match(/PRES_CHASSIS = ([\d.]+)/)[1];
  const permis = O.postesMonde(POSE0, PIVOT0, cadreEnv(), []).filter(p => !O.interditDeplacement(O.versLocal(POSE0, p.p), gab, pres)).map(p => p.id);
  assert.deepEqual(permis, ['arriere']);
  const e0 = { marche: false, manettes: false, palette: false, levier: false, prise3D: false, roule: false, matBouge: false };
  assert.equal(O.refusMarche(e0), null);
  for (const k of ['manettes', 'palette', 'prise3D']) assert.equal(O.refusMarche({ ...e0, [k]: true }), 'dp_neutre', k);
  assert.equal(O.refusMarche({ ...e0, levier: true }), 'dp_levier');
  // machine qui recule : derrière elle, c'est devant (-X)
  assert.equal(O.interditDeplacement({ x: -3.5, z: 0 }, gab, pres, -1), false);
  assert.equal(O.interditDeplacement({ x: 3.5, z: 0 }, gab, pres, -1), true);
  assert.equal(O.refusMarche({ ...e0, roule: true }), 'dp_roule');
  assert.equal(O.refusMarche({ ...e0, matBouge: true }), 'dp_bouge');
  assert.equal(O.refusMarche({ ...e0, marche: true, manettes: true }), 'ignore');
});

test('se déplacer : bouton, fenêtre, touche P, faute et suivi de la télécommande 3D', () => {
  const main = lire('simulateur/js/main.js'), rem = lire('simulateur/js/remote.js'), tac = lire('simulateur/js/tactile3d.js'), sc = lire('simulateur/js/scenarios.js'), T = textes();
  assert.ok(!/'KeyP'/.test(rem.match(/const TOUCHES = new Set\(\[([\s\S]*?)\]\);/)[1]), 'P est libre à la télécommande');
  assert.match(main, /e\.code === 'KeyP'/);
  assert.match(html, /<button class="btn" id="btn-deplacer" aria-expanded="false" aria-controls="deplacer" data-ta="b_deplacer">/);
  assert.match(html, /<svg id="dp-plan"[^>]*role="img"/); assert.match(html, /<p id="dp-etat" class="dp-etat" role="status"/);
  assert.ok(html.indexOf('id="btn-deplacer"') < html.indexOf('id="btn-panneau"'), 'premier des outils');
  assert.match(html, /<section id="deplacer" class="fenetre outil" role="dialog" aria-labelledby="dp-t"/);
  assert.match(main, /ui\.BOUTONS = \{ deplacer: 'btn-deplacer'/);
  assert.match(sc, /f_op_zone: \['critique', 30\]/); assert.ok(T.f_op_zone);
  assert.match(main, /bus\.faute\('f_op_zone'\)/);
  const aide = main.match(/function remplirAideCorps\(\) \{[\s\S]*?\n\}/)[0];
  assert.equal((aide.match(/<td>P<\/td>/g) || []).length, 2, 'ligne P dans l’aide FR et EN');
  assert.match(tac, /\n  suivre\(m\) \{/);
  assert.match(main, /tactile\.suivre\(/);
});

test('se déplacer : place où l’on est recalculée, zone du mât de l’opérateur, arrêt en route, avertissement DÉP. LENTE', async () => {
  const O = await operateur(), main = lire('simulateur/js/main.js');
  // pas de place mémorisée : bac, foreuse et arrière suivent la machine qui roule
  assert.ok(!/let marche = null, ici/.test(main));
  assert.match(main, /const ici = !marche && Math\.hypot\(P\.p\.x - de\.x, P\.p\.z - de\.z\) < 0\.05;/);
  // faute de l'opérateur : son corps dans l'enveloppe, mât commandé (pas les stabilisateurs)
  assert.match(main, /const eo = exposition\(OP\.pos, ENV\.rayon \+ ENV\.corps\);/);
  assert.match(main, /if \(\(eo\.mat && commandeBras\(\)\) \|\| \(eo\.chassis && chenillesTournent\(\)\)\) bus\.faute\('f_op_zone'\);/);
  assert.ok(!/'STABS'/.test(main.match(/const commandeBras = [^\n]*/)[0]));
  // une commande 3D tenue arrête aussi la marche
  assert.match(main, /const arret = manettes\(\) \|\| levierTenu\(\) \|\| !!\(tactile && tactile\.prises\.size\);/);
  // la machine part, opérateur devant ou à côté : une faute (DANGER, page 53) dès qu'une place sûre existe derrière elle
  assert.match(main, /if \(derriere\(OP\.pos, sens\)\) return;\n  if \(placeDerriere\(sens\)\) bus\.faute\('f_a_cote'\); else ui\.toast\(t\('dp_roule_avert'\)\);/);
  // zone dessinée jusqu'à l'enveloppe
  assert.match(main, /anneau\(3\.2, ENV\.rayon, 0xffffff, 0\.35\)/);
  // dansZone : le corps ou le trépied
  assert.equal(O.dansZone(O.ENV.rayon + O.ENV.corps - 0.01), true);
  assert.equal(O.dansZone(O.ENV.rayon + O.ENV.corps + 0.01, O.ENV.rayon + 0.01), false);
  assert.equal(O.dansZone(4.3, O.ENV.rayon - 0.01), true);
  // marche : départ et arrivée en douceur, sans saut
  assert.equal(O.avance(0), 0); assert.equal(O.avance(1), 1);
  for (let i = 1; i <= 100; i++) assert.ok(O.avance(i / 100) >= O.avance((i - 1) / 100) && O.avance(i / 100) - O.avance((i - 1) / 100) < 0.0126);
  assert.equal(O.ecartPoste(0), O.ENV.avPoste); assert.ok(Math.abs(O.ecartPoste(1) - O.ENV.avPoste) < 1e-12);
});
