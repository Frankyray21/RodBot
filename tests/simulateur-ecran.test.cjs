// Simulateur opérateur, l'écran : démarrage en une seule version, réglages, menu, fenêtres et textes au doigt.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const racine = path.join(__dirname, '..');
const lire = nom => fs.readFileSync(path.join(racine, nom), 'utf8');
const html = lire('simulateur/index.html');
const version = lire('app.js').match(/var APP_VERSION = '([^']+)'/)[1];

// ---------- Démarrage : tous les modules dans la même version (garde de simulateur/index.html) ----------
// Horloge simulée : les essais ne dépendent pas de la charge de la machine.
const vider = async () => { for (let i = 0; i < 4; i++) await new Promise(ok => setImmediate(ok)); };

/** Exécute la garde du démarrage dans une page simulée. o : { controle, caches: {version: page gardée}, enregistrement, storage, adresse } */
async function garde(o = {}) {
  const script = html.match(/<div id="chargement">[\s\S]*?<script>([\s\S]*?)<\/script>/)[1];
  const lances = [], ecrits = [], ecouteurs = { page: {}, sw: {} }, elements = {};
  const el = (props = {}) => ({ hidden: false, textContent: '', style: {}, value: 0, addEventListener() {}, remove() { this.retire = true; }, after(n) { lances.push({ css: n.href }); }, ...props });
  const gabarit = id => {
    const brut = html.match(new RegExp('<template id="' + id + '">([\\s\\S]*?)</template>'))[1];
    const type = brut.match(/type="(\w+)"/)[1], src = (brut.match(/ src="([^"]+)"/) || [])[1] || null, texte = brut.match(/<script[^>]*>([\s\S]*?)<\/script>/)[1];
    return el({ innerHTML: brut, content: { querySelector: () => ({ type, textContent: texte, getAttribute: n => (n === 'src' ? src : null) }) } });
  };
  elements.carte = gabarit('carte'); elements.lanceur = gabarit('lanceur');
  elements['ch-panne'] = el({ hidden: true });
  const titre = el(), libelle = el();
  elements.chargement = el({ querySelector: s => (s.includes('data-t') ? libelle : titre) });
  const css = el({ href: 'sim.css?v=' + version, getAttribute: () => 'sim.css?v=' + version, cloneNode: () => el() });
  const document = {
    getElementById: id => elements[id] || (elements[id] = el()),
    createElement: () => el({ noModule: false, getContext: () => (o.sans3D ? null : {}) }),
    querySelector: () => css,
    body: { appendChild: n => lances.push({ type: n.type, src: n.src, texte: n.textContent }) },
    open() {}, close() {}, write: t => ecrits.push(t),
  };
  const recharges = [];
  const location = { search: '', href: 'https://exemple.test/RodBot/simulateur/', reload: () => recharges.push(1) };
  const gardes = o.caches || {}, PRE = 'rodbot-formation-v';
  const caches = {
    keys: async () => Object.keys(gardes).map(v => PRE + v).concat('rodbot-assets-v1'),
    match: async (url, { cacheName }) => {
      const p = gardes[cacheName.slice(PRE.length)];
      if (p === undefined || p === null) return undefined;   // null : installation interrompue (cache vide)
      return { text: async () => (url.endsWith('index.html') ? p : 'module') };
    },
  };
  const serviceWorker = { controller: o.controle === false ? null : {}, addEventListener: (n, f) => { ecouteurs.sw[n] = f; }, getRegistration: async () => o.enregistrement || {} };
  const window = { HTMLScriptElement: null };
  const minuteries = new Map(); let maintenant = 0, numero = 0;
  const f = new Function('window', 'document', 'location', 'localStorage', 'navigator', 'caches', 'performance', 'addEventListener', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', script);
  window.caches = caches;
  f(window, document, location, { getItem: k => (o.storage || {})[k] || null }, { serviceWorker }, caches, { getEntriesByType: () => [] },
    (n, cb) => { ecouteurs.page[n] = cb; }, () => 1, () => {},
    (cb, ms) => { minuteries.set(++numero, { quand: maintenant + ms, cb }); return numero; }, id => minuteries.delete(id));
  ecouteurs.page.DOMContentLoaded(); await vider();
  return { lances, ecrits, recharges, gardes, libelle, window, taille: elements['ch-taille'], ecran: elements, erreur: message => ecouteurs.page.error({ target: window, message }),
    change: async () => { ecouteurs.sw.controllerchange(); await vider(); },
    // le temps passe : chaque minuterie échue est lancée dans l'ordre
    passer: async ms => {
      for (const fin = maintenant + ms; ;) {
        const suite = [...minuteries].filter(([, m]) => m.quand <= fin).sort((a, b) => a[1].quand - b[1].quand)[0];
        if (!suite) { maintenant = fin; break; }
        minuteries.delete(suite[0]); maintenant = suite[1].quand; suite[1].cb(); await vider();
      }
    },
    versions: () => [...new Set(lances.flatMap(l => [...((l.src || '') + (l.texte || '') + (l.css || '')).matchAll(/\?v=(\d+\.\d+\.\d+)/g)].map(m => m[1])))] };
}
const pageDe = v => `<script type="module" src="js/main.js?v=${v}"></script>`;

test('démarrage : sans service worker, ou appareil déjà à cette version, les modules partent tout de suite', async () => {
  for (const o of [{ controle: false, caches: { '1.0.0': pageDe('1.0.0') } }, { caches: { [version]: pageDe(version) } }, { caches: {} }]) {
    const g = await garde(o);
    assert.deepEqual(g.versions(), [version]);
    assert.deepEqual(g.lances.map(l => l.type), ['importmap', 'module'], 'la carte avant le module');
  }
  // la version suivante est en train de s'installer (cache encore vide, puis complet) : rien n'attend
  for (const suite of [null, pageDe('99.0.0')]) {
    const g = await garde({ caches: { [version]: pageDe(version), '99.0.0': suite } });
    assert.deepEqual(g.versions(), [version]);
  }
});

test('démarrage après une mise à jour : la nouvelle version entière dès que le service worker a changé', async () => {
  let g;
  const reg = { installing: null, update: async () => { reg.installing = { state: 'installing', addEventListener() {} }; return reg; } };
  g = await garde({ caches: { '1.0.0': pageDe(version) }, enregistrement: reg });
  await g.passer(10000);
  assert.deepEqual(g.lances, [], 'rien ne part pendant la mise à jour');
  assert.match(g.libelle.textContent, /Mise à jour/);
  delete g.gardes['1.0.0']; g.gardes[version] = pageDe(version); await g.change();
  assert.deepEqual(g.versions(), [version]);
  assert.ok(g.lances.some(l => l.css), 'feuille de style redemandée');
  await g.passer(60000); assert.equal(g.lances.filter(l => l.type === 'module').length, 1, 'un seul démarrage');
});

test('démarrage après une mise à jour, réseau faible ou coupé : tout dans la version de l’appareil, jamais un mélange', async () => {
  // [état de la mise à jour, attente avant de démarrer quand même]
  const cas = {
    coupe: [{ update: async () => { throw new TypeError('réseau'); } }, 0],
    muet: [{ update: () => new Promise(() => {}) }, 4000],
    rien: [{ update: async function () { return this; } }, 0],
    lent: [{ installing: { state: 'installing', addEventListener() {} } }, 15000],
    rate: [{ installing: { state: 'redundant', addEventListener: (n, f) => queueMicrotask(f) } }, 0],
  };
  for (const [nom, [enregistrement, attente]] of Object.entries(cas)) {
    // l'ancien service worker a déjà remplacé sa page par la nouvelle : les modules, eux, sont tous à l'ancienne version
    let g = await garde({ caches: { '1.0.0': pageDe(version) }, enregistrement });
    if (attente) { await g.passer(attente - 1); assert.deepEqual(g.lances, [], nom + ' : on attend encore'); await g.passer(1); }
    assert.deepEqual(g.versions(), ['1.0.0'], nom);
    assert.equal(g.lances.filter(l => l.type === 'module').length, 1, nom + ' : un seul démarrage');
    // l'appareil a encore sa page : c'est elle qui s'affiche
    g = await garde({ caches: { '1.0.0': pageDe('1.0.0') }, enregistrement }); await g.passer(attente);
    assert.deepEqual(g.ecrits, [pageDe('1.0.0')], nom);
    assert.deepEqual(g.lances, [], nom);
  }
  // page plus ancienne que l'appareil (copie du navigateur) : celle de l'appareil
  const g = await garde({ caches: { '99.0.0': pageDe('99.0.0') } });
  assert.deepEqual(g.ecrits, [pageDe('99.0.0')]);
});

test('démarrage : les copies de cette version partent pendant le chargement, la page se recharge ; jamais pendant l’usage', async () => {
  const g = await garde({ caches: { [version]: pageDe(version) } });
  await g.change(); assert.equal(g.recharges.length, 0, 'ses copies sont là');
  delete g.gardes[version]; g.gardes['99.0.0'] = pageDe('99.0.0'); await g.change();
  assert.equal(g.recharges.length, 1);
  g.window.simGarde.demarre = true; await g.change();
  assert.equal(g.recharges.length, 1, 'le simulateur tourne : on n’y touche pas');
});

test('le service worker change avant d’effacer l’ancienne copie : la nouvelle version part tout de suite, jamais un mélange', async () => {
  // Ordre du navigateur : « controllerchange », puis « activate », qui efface l'ancienne coquille.
  const reg = { installing: null, update: async () => { reg.installing = { state: 'installing', addEventListener() {} }; return reg; } };
  let g = await garde({ caches: { '1.0.0': pageDe(version) }, enregistrement: reg });
  g.gardes[version] = pageDe(version); await g.change();
  assert.deepEqual(g.versions(), [version], 'sans attendre 4 s de plus');
  assert.equal(g.lances.filter(l => l.type === 'module').length, 1);
  // Installation finie juste après l'abandon : l'ancienne version se charge, ses copies vont partir. La page se recharge.
  g = await garde({ caches: { '1.0.0': pageDe(version) }, enregistrement: { installing: { state: 'installing', addEventListener() {} } } });
  await g.passer(15000); assert.deepEqual(g.versions(), ['1.0.0']);
  g.gardes[version] = pageDe(version); await g.change();
  assert.equal(g.recharges.length, 1, 'rechargée avant que ses modules se mêlent aux nouveaux');
  // Une version encore plus récente que cette page est arrivée : c'est sa page qui s'affiche.
  g = await garde({ caches: { '1.0.0': pageDe(version) }, enregistrement: { installing: { state: 'installing', addEventListener() {} } } });
  g.gardes['99.0.0'] = pageDe('99.0.0'); await g.change();
  assert.deepEqual(g.ecrits, [pageDe('99.0.0')]); assert.deepEqual(g.lances, []);
});

test('les modules partagés avec la vue éclatée sont demandés dans la version du simulateur', () => {
  const carte = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
  const ensembles = lire('3d/eclate/asm/index.js').match(/\[([^\]]+)\]/)[1].match(/'([^']+)'/g).map(x => 'asm/' + x.slice(1, -1) + '.js');
  for (const f of ['model.js', 'kit.js', 'rig.js', 'layout.js', 'asm/index.js', ...ensembles]) {
    assert.equal(carte['../3d/eclate/' + f], '../3d/eclate/' + f + '?v=' + version, f);
  }
});

test('fichier absent (foreuse, pièce du RodBot) : « Réessayez en surface, avec le réseau », pas une panne du simulateur', async () => {
  const main = lire('simulateur/js/main.js');
  const fichier = new Function('return ' + main.match(/const fichier = (p => [^\n]*);\n/)[1])();
  await assert.rejects(fichier(Promise.reject(new Error('404'))), e => e.fichier === true && e.message === '404');
  assert.equal(await fichier(Promise.resolve(3)), 3);
  assert.ok(main.includes("fichier(foreuse.charger(loader, 'assets/', inscrireFusion))"), 'modèle de la foreuse');
  assert.ok(main.includes('fichier(Promise.all(ASSEMBLIES.map(n => import(`../../3d/eclate/asm/${n}.js`))))'), 'pièces du RodBot');
  assert.ok(main.includes('pieces.then(() => RodBot.creer('), 'le modèle se construit avec toutes ses pièces');
  // la panne : le bon message, une seule fois
  const panne = main.slice(main.indexOf('demarrer().catch(')).match(/\.catch\((e => \{[\s\S]*?\n\})\);/)[1];
  for (const [e, attendu] of [[{ message: '404', fichier: true }, 'fichier'], [new Error('autre'), 'demarrage']]) {
    const vus = [];
    new Function('garde', 'console', 'return ' + panne)({ echec: k => vus.push(k) }, { error() {} })(e);
    assert.deepEqual(vus, [attendu]);
  }
});

const main = lire('simulateur/js/main.js');
const T = new Function('return ' + lire('simulateur/js/i18n.js').match(/const T = (\{[\s\S]*?\n\});/)[1])();

test('tablette partagée : « Effacer mes résultats (nouvel opérateur) » remet aussi les réglages d’usine de l’IHM', () => {
  const corps = main.match(/\nfunction reglagesUsine\(\) \{([\s\S]*?)\n\}\n/)[1];
  const sys = { courbe: 3, valves: { slew: 10, tele: 100 } }, partis = [], reglage = { pave: {} };
  let refait = 0;
  new Function('sys', 'valvesUsine', 'reglage', 'localStorage', 'CLE_COURBE', 'CLE_VALVES', 'ihm', 'remplirReglages', corps)(
    sys, () => ({ slew: 100, tele: 100 }), reglage, { removeItem: k => partis.push(k) }, 'courbe', 'valves', { page: 'reglages' }, () => { refait++; });
  assert.deepEqual([sys.courbe, sys.valves, reglage.pave, partis, refait], [0, { slew: 100, tele: 100 }, null, ['courbe', 'valves'], 1]);
  assert.match(main, /progres\.effacer\(\); reglagesUsine\(\);/);
  assert.match(main, /const rien = [^\n]*!sys\.courbe && !valvesLimitees\(\);/, 'le bouton paraît aussi pour un seul réglage changé');
  // sinon, au démarrage et avec 🆘, l'opérateur apprend pourquoi la machine est lente et comment la remettre
  assert.match(main, /if \(valvesLimitees\(\)\) ui\.toast\(t\('limite_ihm'\)\);/);
  assert.match(main.match(/function messageQuoi\(\) \{([\s\S]*?)\n\}/)[1], /const lent = valvesLimitees\(\) \? ' ' \+ t\('limite_ihm'\) : '';/);
  T.limite_ihm.forEach((s, i) => { for (const k of ['panneau', 'reglages', 'valve_defaut']) assert.ok(s.includes(T[k][i]), T[k][i] + ' : le nom du bouton'); });
});

test('chargement et panne dans la langue de l’opérateur : même clé que le reste du site', async () => {
  const cle = lire('simulateur/js/i18n.js').match(/localStorage\.setItem\('([^']+)', LANG\)/)[1];
  const g = await garde({ controle: false, storage: { [cle]: 'en' } });
  assert.equal(g.libelle.textContent, 'Loading the machine…');
  assert.equal((await garde({ controle: false, storage: { [cle]: 'fr' } })).libelle.textContent, 'Chargement de la machine…');
});

test('scénario noté en cours : ◀ ou une carte de scénario pose une question ; rien de tel en pratique libre', () => {
  const corps = main.match(/\nconst scenarioNote = [\s\S]*?\nfunction quitterScenario\(suite\) \{[\s\S]*?\n\}\n/)[0];
  const el = {}, $ = id => el[id] || (el[id] = { focus() { this.vise = true; } }), ouvertes = [];
  const quitter = evalu => new Function('evalu', '$', 'ui', corps + 'return quitterScenario;')(evalu, $, { fenetre: (id, o) => ouvertes.push([id, o]), viderToasts() { vides++; } });
  let parti = 0, vides = 0;
  for (const evalu of [null, { sc: { libre: true }, fini: false }, { sc: { id: 's2' }, fini: true }]) quitter(evalu)(() => { parti++; });
  assert.deepEqual([parti, ouvertes.length], [3, 0], 'pratique libre, scénario fini : aucune question');
  quitter({ sc: { id: 's2' }, fini: false })(() => { parti++; });
  assert.deepEqual([parti, ouvertes], [3, [['quitter', true]]], 'la question, sans rien perdre');
  assert.equal(vides, 1, 'aucun message ne cache la question');
  assert.ok(el['qt-continuer'].vise, '« Continuer » sous le doigt et sous Entrée');
  el['qt-quitter'].onclick(); assert.equal(parti, 4);
  assert.match(main, /el\.onclick = \(\) => quitterScenario\(\(\) => \{ ui\.fenetre\('menu', false\); lancerScenario\(/, 'cartes du menu');
  assert.match(main, /\$\('lien-retour'\)\.addEventListener\('click', e => \{[\s\S]*?e\.preventDefault\(\); quitterScenario\(/, '◀ Formation');
  assert.match(html, /<section id="quitter"[^>]*role="alertdialog"/);
});

test('« À faire ensuite » : les vérifications du début de quart juste après la mise en marche, puis l’ordre des numéros', async () => {
  const P = await import(require('node:url').pathToFileURL(path.join(racine, 'simulateur/js/progres.js')).href);
  const ids = ['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9', 's10'], m = {}, ordre = [];
  for (let s; (s = P.bilan(m, ids).suivant);) { ordre.push(s); P.noter(m, s, 100, true); }
  assert.deepEqual(ordre, ['s1', 's10', 's2', 's3', 's4', 's5', 's6', 's7', 's8', 's9']);
});

test('première visite : la consigne s’ouvre, au téléphone aussi, avec un bouton vers le scénario 1', () => {
  const corps = main.match(/\nui\.mission = \(sc, ev, garder\) => \{([\s\S]*?)\n\};\n/)[1];
  const jouer = (sc, faits, petit = true) => {
    const el = {}, $ = id => (id in el || !/^m-(suite|fin|signaler)$/.test(id) ? el[id] || (el[id] = { classList: { toggle() {} }, append() {} }) : (el['m-act'].innerHTML || '').includes(`id="${id}"`) ? (el[id] = {}) : null);
    const vus = { plie: null, lance: null }, ui = { compact: { matches: petit }, plier: p => { vus.plie = p; }, majEtapes() {}, majFautes() {} };
    new Function('sc', 'ev', 'garder', '$', 'ui', 't', 'progres', 'NOTES', 'SCENARIOS', 'lancerScenario', corps)(sc, { etapes: [] }, false, $, ui, k => k + (k === 'commencer_ici' || k === 'prochain' ? ' {s}' : ''),
      { lire: () => faits, bilan: () => ({ suivant: Object.keys(faits).length ? 's2' : 's1' }) }, ['s1', 's2'], [{ id: 's1', titre: 'Un' }, { id: 's2', titre: 'Deux' }], s => { vus.lance = s.id; });
    if (el['m-suite'] && el['m-suite'].onclick) el['m-suite'].onclick();
    return { ...vus, act: el['m-act'].innerHTML };
  };
  let r = jouer({ libre: true, titre: 's_libre' }, {});
  assert.equal(r.plie, false, 'ouverte au téléphone'); assert.match(r.act, /commencer_ici Un/); assert.equal(r.lance, 's1');
  r = jouer({ libre: true, titre: 's_libre' }, { s1: { reussi: true } });
  assert.equal(r.plie, true, 'déjà venu : repliée au téléphone'); assert.match(r.act, /prochain Deux/); assert.equal(r.lance, 's2');
  r = jouer({ titre: 'Un' }, {});
  assert.equal(r.plie, true); assert.doesNotMatch(r.act, /m-suite/); assert.match(r.act, /m-fin/);
  for (const s of T.commencer_ici) assert.ok(s.includes('{s}'));
});

test('fenêtre Commandes : une partie par tâche, repliée ; au doigt, le clavier passe en dernier ; FR et EN jumelles', () => {
  const corps = main.match(/\nfunction remplirAideCorps\(\) \{([\s\S]*?)\n\}\n/)[1];
  const lireAide = (langue, tact) => {
    const el = {};
    new Function('lang', 'geste', '$', 't', 'document', corps)(() => langue, () => tact, () => el, k => T[k][langue === 'en' ? 1 : 0], { querySelectorAll: () => [] });
    return [...el.innerHTML.matchAll(/<details class="aide-p"( open)?><summary>([^<]+)<\/summary>([\s\S]*?)<\/details>/g)].map(m => ({ ouvert: !!m[1], titre: m[2], corps: m[3] }));
  };
  const mots = s => s.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(m => /[\p{L}\p{N}]/u.test(m)).length;
  for (const langue of ['fr', 'en']) {
    const doigt = lireAide(langue, 'doigt'), souris = lireAide(langue, null);
    assert.equal(doigt.length, 12); assert.ok(doigt.every(p => !p.ouvert), 'au doigt, tout est replié');
    assert.match(doigt.at(-1).corps, /<table>/); assert.ok(doigt.slice(0, -1).every(p => !p.corps.includes('<table>')), 'clavier en dernier');
    assert.match(souris[0].corps, /<table>/); assert.ok(souris[0].ouvert && souris.slice(1).every(p => !p.ouvert), 'à la souris : le clavier d’abord');
    for (const p of doigt) { assert.ok(mots(p.titre) <= 9, p.titre); assert.ok(mots(p.corps) <= 145, p.titre + ' : ' + mots(p.corps) + ' mots'); }
  }
  const forme = l => lireAide(l, 'doigt').map(p => (p.corps.match(/<(p|li|tr)>/g) || []).filter(x => x !== '<p>').length);
  assert.deepEqual(forme('fr'), forme('en'), 'mêmes listes et mêmes lignes');
});

test('scénario 9 : le guide de dépannage du manuel s’ouvre dans la page, hors ligne aussi, et 🆘 le nomme', () => {
  const pages = new Function('return ' + main.match(/const PAGES_GUIDE = (\{[^\n]*\});/)[1])();
  assert.deepEqual(pages, { fr: [67, 68, 69], en: [63, 64, 65] }, 'section 12 des deux manuels');
  const sw = lire('sw.js'), contenu = sw.match(/const PRECACHE = \[([\s\S]*?)\n\]/)[1];
  for (const [l, d] of [['fr', 'manual'], ['en', 'manual-en']]) for (const n of pages[l]) {
    assert.ok(fs.existsSync(path.join(racine, `img/${d}/p${n}.jpg`)), d + ' ' + n);
    assert.ok(contenu.includes(`'./img/${d}/p${n}.jpg'`), d + ' ' + n + ' : téléchargée avec le contenu');
  }
  // le bouton : dans la consigne du scénario 9 (visible repliée), et dans la partie « Dépannage » des Commandes
  assert.match(main, /guide = !sc\.libre && !!sc\.aideCachee;/);
  assert.match(lire('simulateur/js/scenarios.js'), /id: 's9'[^\n]*aideCachee: true/);
  assert.match(main, /<button class="btn petit m-signaler" id="m-guide">\$\{t\('guide_titre'\)\}<\/button>/);
  assert.equal(main.split('data-guide>').length - 1, 2, 'Commandes, FR et EN');
  // la fenêtre ne touche ni au scénario ni à la machine
  assert.doesNotMatch(main.match(/\nfunction ouvrirGuide\(\) \{([^\n]*)\}/)[1] + main.match(/\nfunction remplirGuide\(\) \{([\s\S]*?)\n\}/)[1], /evalu|sys\.|lancerScenario/);
  for (const i of [0, 1]) assert.ok(T.q_guide[i].includes(T.guide_titre[i]), 'le nom du bouton');
});

test('scénario 7 : grappin vide laissé dans le mât, 🆘 dit de l’éloigner au lieu de répéter « Attendre »', () => {
  const corps = main.match(/\nfunction messageQuoi\(\) \{([\s\S]*?)\n\}\n/)[1];
  const dire = ({ libre = false, etat = 'r_attend', tenue = null, bloc = null, id = 's7' }) => new Function('sys', 't', 'intrus', 'evalu', 'ctx', 'foreuse', 'rb', 'valvesLimitees', 'ETAT_GARDE', corps)(
    { blocage: () => bloc, modeCourant: () => 'DIRECT', messageBlocage: b => b.k }, k => k, null, { sc: { id }, fini: false, etat: [true, false], etapes: [{ k: 'st_mode_travail' }, { k: 'st_r_attendre' }] }, { f: {} },
    { etat, voieLibre: () => libre }, { tigeTenue: tenue }, () => false, {});
  assert.equal(dire({}), '👉 a_r_place');
  assert.equal(dire({ libre: true }), 'q_etape', 'la tête peut descendre : on attend'); assert.equal(dire({ etat: 'r_visse' }), 'q_etape');
  assert.equal(dire({ tenue: {} }), 'q_etape', 'tige en main : l’étape dit quoi en faire'); assert.equal(dire({ id: 's2' }), 'q_etape');
  assert.equal(dire({ bloc: { k: 'q_local' } }), 'q_local', 'un RodBot arrêté passe avant');
});

test('grappin sur la tige offerte par la tête : « fermez le grappin », jamais « aimant » ; sur les tiges du bac, l’aimant', () => {
  const source = lire('simulateur/js/controle.js'), corps = source.match(/case 'contact':\n([\s\S]*?)\n        case 'faute'/)[1], pres = source.match(/\n  offertePres\(d = 1\) \{([\s\S]*?)\n  \}\n/)[1];
  const jouer = ({ offerte = true, d = 0.1, mach = 1, tenue = null, aimant = false, quoi = 'c_tiges', sansTige = false, sure = true }) => {
    const dit = [], vec = x => ({ distanceTo: () => x }), T3 = { Vector3: class {} };
    const sys = { sansTige, bus: { evt() {} }, temps: 10, tContact: 0, toast: (k, s = '') => dit.push(k + s), offertePres(m = 1) { return new Function('d', 'THREE', pres).call(this, m, T3); },
      rb: { tigeTenue: tenue, aimantOn: aimant, mach, tiges: [{ etat: 'bac' }, { etat: 'foreuse', offerte, obj: {} }], centreTige: () => vec(d), pointSerrage: v => v, priseSure: () => sure } };
    new Function('e', 't', 'THREE', 'switch (1) { case 1: {' + corps.replace(/\n\s*break;\s*$/, '') + '} }').call(sys, { quoi }, k => k, T3);
    return dit.join('|');
  };
  assert.equal(jouer({}), 't_contact_offerte');
  // trop de côté pour que les mâchoires la prennent : centrer d'abord. Jamais « une tige voisine » : la foreuse n'en présente qu'une
  for (const quoi of ['c_tiges', 'c_griffes']) assert.equal(jouer({ quoi, sure: false }), 't_contact_decentre', quoi);
  assert.ok(/centrez-le, puis fermez-le/.test(T.t_contact_decentre[0]) && /center it, then close it/.test(T.t_contact_decentre[1]));
  assert.equal(jouer({ mach: 0 }), 't_r_centrer', 'grappin fermé : ouvrir, centrer, fermer ; jamais l’aimant');
  assert.ok(/Ouvrez.*centrez.*fermez/.test(T.t_r_centrer[0]) && /Open.*center.*close/.test(T.t_r_centrer[1]));
  assert.equal(jouer({ d: 3 }), 't_contact_tiges t_aimant_conseil', 'dans le bac'); assert.equal(jouer({ offerte: false }), 't_contact_tiges t_aimant_conseil');
  assert.equal(jouer({ d: 3, aimant: true }), 't_contact_tiges'); assert.equal(jouer({ quoi: 'c_griffes', d: 3 }), 't_contact_griffes', 'dans le bac');
  assert.match(T.t_contact_offerte[0], /PINCE \+ levier vers le bas/); assert.match(T.t_contact_offerte[1], /PINCE \+ lever down/);
  // scénario 10, essai sans tige : ni aimant ni « centrez », seulement lever le mât ; ailleurs, monter d'abord, puis l'axe et le centre
  for (const quoi of ['c_tiges', 'c_griffes']) assert.equal(jouer({ d: 3, sansTige: true, quoi }), 't_contact_lever', quoi);
  assert.equal(jouer({ d: 3, sansTige: true, tenue: {} }), 't_contact_tiges', 'une tige est tenue');
  assert.match(T.t_contact_lever[0], /👉 Levez d’abord le mât/); assert.match(T.t_contact_lever[1], /👉 Raise the arm first/);
  assert.match(T.t_contact_griffes[0], /👉 Montez un peu\..*d’aplomb, dans l’axe.*centrez/); assert.match(T.t_contact_griffes[1], /👉 Go up a little\..*[Ll]evel.*line it up.*center/);
});

test('au doigt, aucun message ne cite une touche du clavier', () => {
  // seuls gardent des touches : la ligne « Clavier » (cachée au doigt, .clav) et les deux textes qui ont une version au doigt
  const permis = new Set(['clavier', 't_veille', 'q_veille']), touche = [/\btouches? (?:[A-Z0-9?]\b|Entrée|Espace|Échap)|barre d.espace/, /\bkeys? [A-Z0-9?]\b|\b(?:Enter|Space|Escape|Esc) key|space ?bar|\bpress \?/i];
  for (const k in T) if (!permis.has(k)) for (const i of [0, 1]) assert.doesNotMatch(T[k][i], touche[i], k);
  for (const k of permis) assert.ok(touche.some((r, i) => r.test(T[k][i])), k + ' : la règle le voit');
  for (const k of ['t_veille', 'q_veille']) for (const v of ['doigt', 'tact']) for (const i of [0, 1]) assert.doesNotMatch(T[k + '_' + v][i], touche[i], k + '_' + v);
  assert.match(lire('simulateur/sim.css'), /@media \(pointer: coarse\) \{ \.clav \{ display: none; \} \}/);
});

test('téléphone debout, vue opérateur : un fond plein cache la télécommande 3D et prend le toucher', () => {
  const css = lire('simulateur/sim.css');
  assert.match(main, /classList\.toggle\('vue-op', modeVue === 'op'\)/);
  const debout = css.match(/@media \(orientation: portrait\) \{([\s\S]*?)\n  \}\n/)[1];
  const regle = debout.match(/#app\.vue-op #tele \{([^}]*)\}/)[1];
  assert.match(regle, /background: #[0-9a-f]{6};/, 'fond plein'); assert.match(regle, /pointer-events: auto;/);
  // 🆘 : une commande 3D couverte n'a pas d'anneau, la commande de l'écran pulse
  assert.match(lire('simulateur/js/repere.js'), /if \(h === this\.tactile\.canvas\) p3 = q;/);
});

test('télécommande et panneau 24 V : 12 px au moins partout, 13 px pour les directions des manettes', () => {
  const css = lire('simulateur/sim.css').replace(/\/\*[\s\S]*?\*\//g, '');
  const vars = n => [...css.matchAll(new RegExp('--' + n + ': ([0-9.]+)px', 'g'))].map(m => +m[1]);
  for (const n of ['fs-et', 'fs-cote']) { assert.ok(vars(n).length); assert.ok(vars(n).every(v => v >= 13), n + ' ' + vars(n)); }
  for (const n of ['fs-bas', 'fs-ins']) { assert.ok(vars(n).length); assert.ok(vars(n).every(v => v >= 12), n + ' ' + vars(n)); }
  // toute taille écrite en px dans une règle de la télécommande ou du panneau
  for (const [, sel, corps] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (!/#tele|#panneau|\.(lat|cle|tiroir|champi|rearm|pommeau|torsion|bascule|palette|ecran|ec-|rond|et|sel-|hmi|hb-)\b/.test(sel)) continue;
    for (const [, v] of corps.matchAll(/font-size: ([0-9.]+)px/g)) assert.ok(+v >= 12, sel.trim() + ' : ' + v + ' px');
  }
});

test('barre du haut : aucun titre coupé ; au téléphone debout, le numéro de version se lit au bas du menu', () => {
  const css = lire('simulateur/sim.css');
  assert.match(css, /@media \(max-width: 479px\) \{\n  #barre \.titre > \* \{ display: none; \}\n  #outils\[data-version\]::after \{ content: attr\(data-version\);/);
  assert.match(css, /@media \(max-width: 779px\) \{ #barre \.essai \{ display: none; \} \}/);
  assert.match(main, /\$\('outils'\)\.dataset\.version = 'RodBot LP v' \+ VERSION;/);
  // mots longs dans un bouton étroit : ils se coupent là où il faut (trait d'union conditionnel), le texte lu reste le même
  for (const k of ['tiroir', 'rearm', 'incliner']) assert.ok(T[k][0].includes('\u00AD'), k);
});

test('service worker refusé par le navigateur : le simulateur démarre quand même, sans copie hors ligne', () => {
  const corps = main.match(/\nfunction horsLigne\(\) \{([\s\S]*?)\n\}\n/)[1];
  const jouer = navigateur => new Function('window', 'navigator', 'location', 'performance', 'fetch', 'document', 'copie', 'majCopie', 'setTimeout', 'clearTimeout', corps)({ addEventListener() {} }, navigateur, { protocol: 'https:', origin: 'https://x' }, { getEntriesByType: () => [] }, async () => {},
    { addEventListener() {} }, {}, () => false, () => 0, () => {});
  assert.doesNotThrow(() => jouer({ get serviceWorker() { throw new Error('refusé'); } })); assert.doesNotThrow(() => jouer({}));
  const dits = [], pret = Promise.resolve({ active: { postMessage: m => dits.push(m.type) } });
  let change; jouer({ serviceWorker: { controller: {}, ready: pret, addEventListener(nom, f) { if (nom === 'controllerchange') change = f; }, register: async u => { dits.push(u); return { update: async () => {} }; } } });
  // la page accompagne le téléchargement du contenu : à son ouverture, et quand une mise à jour prend la main
  const demandes = () => dits.filter(x => x === 'PRECACHE').length;
  assert.deepEqual(dits, ['../sw.js']); return pret.then(() => {}).then(() => { assert.equal(demandes(), 1); change(); return pret.then(() => {}); }).then(() => assert.equal(demandes(), 2));
});

test('grappin vide contre la foreuse, le socle, le bac ou la tourelle : le conseil parle du grappin, jamais d’une tige', () => {
  const ctl = lire('simulateur/js/controle.js');
  const vides = new Function('return ' + ctl.match(/const TOUCHE_VIDE = (\[[^\]]*\]);/)[1])();
  const corps = ctl.match(/\n      this\.fauteContact1\(faute\);\n([\s\S]*?)\n    \}\n/)[1];
  // une pièce touchée pendant 6 s, à 30 pas par seconde : les messages donnés
  const toucher = (piece, tige) => {
    const dit = [], s = { temps: 100, toast: k => dit.push(k) }, faute = piece === 'foreuse' ? 'f_foreuse' : 'f_machine';
    const pas = new Function('faute', 'rb', 'TOUCHE_VIDE', corps);
    for (let i = 0; i < 180; i++, s.temps += 1 / 30) pas.call(s, faute, { tigeTenue: tige, pieceFaute: piece === 'foreuse' ? null : piece }, vides);
    return dit;
  };
  const pieces = new Set([...lire('simulateur/js/machine.js').matchAll(/dur\('([a-z]+)'\)/g)].map(m => m[1]).concat('foreuse'));
  assert.ok(pieces.size >= 6, [...pieces].join());
  for (const p of pieces) {
    assert.deepEqual(toucher(p, {}), Array(2).fill('t_touche_' + p), p + ' : tige en main, le conseil habituel, toutes les 4 s');
    const dit = toucher(p, null); assert.equal(dit.length, 2, p + ' : un seul message à la fois'); assert.equal(dit[0], dit[1]);
    for (const [i, tige] of [[0, /\btiges?\b/i], [1, /\brods?\b/i]]) {
      const x = T[dit[0]][i]; assert.ok(x.startsWith('👉 '), x);
      if (p !== 'tiges') assert.doesNotMatch(x, tige, x);   // « tiges » : la flèche touche celles du bac, elles sont bien là
    }
  }
  // la tête travaille : on s'éloigne, comme le dit aussi le conseil de la foreuse qui suit
  assert.match(T.t_touche_foreuse_vide[0], /Éloignez/); assert.match(T.a_tete_voie[0], /^Éloignez le grappin/);
  assert.match(T.t_touche_foreuse_vide[1], /Move it away/); assert.match(T.a_tete_voie[1], /^Move the gripper away/);
});

test('clavier dans une grande fenêtre : Page suivante, Début et Fin la font défiler, sans toucher aux points', () => {
  const rem = lire('simulateur/js/remote.js');
  const [TOUCHES, DEFILER] = new Function('MODES_TOUCHES', rem.match(/const TOUCHES = new Set\(\[[\s\S]*?\]\);/)[0] + rem.match(/const DEFILER = [^;]*;/)[0] + 'return [TOUCHES, DEFILER];')({});
  const corps = rem.match(/addEventListener\('keydown', e => \{\n    \/\/ raccourcis du navigateur([\s\S]*?)\n  \}\);\n  addEventListener\('keyup'/)[1].replace(/^[^\n]*/, '');
  // code tapé, fenêtre où se trouve le focus -> la commande est donnée à la machine, ou la touche est laissée à la page
  const taper = (code, fenetre) => {
    const clav = new Set(); let bloque = false;
    new Function('e', 'document', 'TOUCHES', 'DEFILER', 'champ', 'activable', 'clav', 'evt', 'R', 'MODES_TOUCHES', corps)(
      { code, target: {}, preventDefault() { bloque = true; } }, { activeElement: { closest: s => (fenetre && fenetre.includes(s) ? {} : null) } }, TOUCHES, DEFILER, () => false, () => false, clav, () => {}, {}, {});
    assert.equal(bloque, clav.has(code)); return bloque ? 'machine' : 'page';
  };
  for (const code of ['PageUp', 'PageDown', 'Home', 'End']) {
    assert.equal(taper(code, ['.fenetre', '.fenetre.large']), 'page', code + ' dans Commandes, Scénarios ou résultat');
    assert.equal(taper(code, null), 'machine', code + ' : PTS AUTO et ENR');
    assert.equal(taper(code, ['.fenetre']), 'machine', code + ' : panneau 24 V ouvert à côté de la télécommande');
  }
  assert.equal(taper('KeyW', ['.fenetre', '.fenetre.large']), 'machine');
  // un clic de souris sur un bouton de la fenêtre ne rend pas le clavier à la machine
  assert.match(rem, /b\.blur\(\); const f = b\.closest\('\.fenetre\.large'\); if \(f\) f\.focus\(\{ preventScroll: true \}\);/);
  for (const id of ['menu', 'resultat', 'aide', 'guide']) assert.match(html, new RegExp('<section id="' + id + '" class="fenetre large"[^>]*tabindex="-1"'));
});

test('🆘, dans tous les scénarios : la règle du mouvement inattendu suit chaque réponse, avec sa page', () => {
  assert.match(T.q_regle[0], /^🛑 Le mât bouge tout seul \? Arrêt d’urgence, tout de suite \(manuel, page 45\)\.$/);
  assert.match(T.q_regle[1], /^🛑 The arm moves by itself\? E-stop, right away \(manual, page 42\)\.$/);
  const code = main.match(/\nconst regleQuoi = [^\n]*;\n/)[0] + main.match(/\nui\.toast = \(m, c\) => \{[\s\S]*?\n\};\n/)[0];
  // page simulée : les messages affichés, le dernier en bas
  const jouer = suite => {
    const el = () => { const e = { enfants: [], dataset: {}, className: '', classList: { contains: c => e.className.split(' ').includes(c), add() {} }, append(...x) { e.enfants.push(...x.filter(y => y !== ' ')); },
      set textContent(v) { e.propre = v; e.enfants = []; }, get textContent() { return [e.propre, ...e.enfants.map(x => x.textContent)].join(' '); }, remove() { boite.children = boite.children.filter(x => x !== e); } }; return e; };
    const boite = { children: [], appendChild(x) { boite.children = boite.children.filter(y => y !== x).concat(x); }, get firstChild() { return boite.children[0]; } }, dernier = {}, durees = [], ui = {};
    new Function('ui', 't', '$', 'document', 'innerHeight', 'innerWidth', 'setTimeout', 'clearTimeout', code)(ui, k => T[k][0], id => (id === 'toasts' ? boite : dernier), { createElement: el }, 740, 360, (f, ms) => { durees.push(ms); return 1; }, () => {});
    for (const [m, c] of suite) ui.toast(m, c);
    return { textes: boite.children.map(x => x.textContent), dernier: dernier.textContent, durees };
  };
  const r = jouer([[T.q_guide[0], 'quoi']]);
  assert.deepEqual(r.textes, [T.q_guide[0] + ' ' + T.q_regle[0]]); assert.equal(r.dernier, T.q_guide[0], 'la consigne garde la réponse seule');
  assert.ok(r.durees[0] > jouer([[T.q_guide[0]]]).durees[0], 'plus de temps pour lire');
  // une réponse déjà urgente reste seule ; un message ordinaire n'a pas la règle
  for (const k of ['q_inattendu', 'q_personne', 'q_v_defaut']) assert.deepEqual(jouer([[T[k][0], 'quoi']]).textes, [T[k][0]], k);
  assert.deepEqual(jouer([[T.t_veille[0]]]).textes, [T.t_veille[0]]);
  // les réponses de 🆘 se remplacent ; le même message donné ensuite par un geste ignoré n'est pas répété
  assert.equal(jouer([[T.q_guide[0], 'quoi'], [T.q_rien[0], 'quoi']]).textes.length, 1);
  assert.deepEqual(jouer([[T.q_veille_doigt[0], 'quoi'], [T.q_veille_doigt[0]]]).textes, [T.q_veille_doigt[0]]);
  // elle ouvre aussi la fenêtre Commandes, hors des parties repliées
  assert.match(main, /\$\('aide-corps'\)\.innerHTML = `<p class="regle">\$\{t\('q_regle'\)\}<\/p>` \+ intro \+/);
});

test('poignée du tiroir : le mode porte le nom que donne l’écran de la télécommande, VEILLE et jamais ATTENTE', () => {
  const rem = lire('simulateur/js/remote.js');
  const noms = new Function('return ' + rem.match(/const NOMS_MODES = (\{[^\n]*\});/)[1])();
  const nom = new Function('etat', 't', 'NOMS_MODES', 'return ' + rem.match(/\n  const nom = ([^\n]*);\n/)[1]);
  for (const i of [0, 1]) {
    const dire = (mode, actif = true) => nom({ actif, mode }, k => T[k][i], noms);
    assert.equal(dire('VEILLE'), T.m_VEILLE[i]); assert.equal(dire('VEILLE', false), '', 'télécommande éteinte : aucun mode');
    for (const m of ['DIRECT', 'LINEAIRE', 'STABS', 'DEPLENT']) assert.ok(dire(m), m);
  }
  assert.ok(!T.m_VEILLE.concat(Object.values(noms)).includes('ATTENTE'), 'ATTENTE : le bouton et le point de la trajectoire');
  // le bouton gravé garde son nom ; la fenêtre Commandes et le lecteur d'écran font le lien, FR et EN
  assert.match(html, /data-mode="VEILLE" data-ta="al_attente" aria-pressed="false">ATTENTE</);
  assert.match(T.al_attente[0], /^ATTENTE : mode VEILLE$/); assert.match(T.al_attente[1], /^ATTENTE: STANDBY mode$/);
  assert.match(main, /<td>ATTENTE \(mode VEILLE\) \//); assert.match(main, /<td>ATTENTE \(Standby\) \//);
});

test('tablette partagée : on demande à qui sont les résultats si le nom change dans la formation, ou après 30 min sans toucher', async () => {
  const P = await import(require('node:url').pathToFileURL(path.join(racine, 'simulateur/js/progres.js')).href);
  const mem = {}, s = { getItem: k => (k in mem ? mem[k] : null), setItem: (k, v) => { mem[k] = String(v); }, removeItem: k => { delete mem[k]; } };
  const min = 60000, t0 = 1e12, autre = (min_, touche = 0) => P.autrePersonne(touche, s, t0 + min_ * min);
  const nom = (name, attEmpId = '') => { mem.rodbot_formation_v3 = JSON.stringify({ name, attEmpId, completed: { 0: true } }); };
  assert.equal(autre(0), true, 'résultats d’avant cette version : on ne sait pas à qui ils sont');
  nom('Essai Un', 'recA'); const fiche = mem.rodbot_formation_v3; P.noterPersonne(s, t0);
  assert.deepEqual([autre(29), autre(31)], [false, true], 'même personne ; appareil laissé 31 min');
  assert.equal(autre(45, t0 + 40 * min), false, 'la page a été touchée il y a 5 min, stockage refusé ou non');
  mem.rodbot_activite_v1 = String(t0 + 20 * min);
  assert.deepEqual([autre(45), autre(51)], [false, true], 'la formation vient de servir : elle a déjà demandé qui est là');
  // la même personne : nom corrigé, puis nom confirmé par le registre
  nom('Essai Hun', 'recA'); assert.equal(autre(1), false);
  nom(' essai un'); assert.equal(autre(1), false);
  // une autre personne : tout de suite, même si l'appareil n'a pas dormi
  nom('Essai Deux', 'recB'); assert.equal(autre(1), true);
  delete mem.rodbot_formation_v3; assert.equal(autre(1), true, '« Pas vous ? » : repartie à zéro dans la formation');
  // joué sans nom, puis nom donné pour l'attestation : la même personne
  P.noterPersonne(s, t0); nom('Essai Trois'); assert.equal(autre(1), false);
  mem.rodbot_formation_v3 = fiche; P.noterPersonne(s, t0); assert.equal(mem.rodbot_formation_v3, fiche, 'le dossier de la formation n’est jamais modifié');
  for (const abime of ['{abîmé', '[]', '3', 'null']) { mem[P.QUI] = abime; mem.rodbot_formation_v3 = abime; assert.doesNotThrow(() => P.autrePersonne(0, s)); }
  // même durée que la formation
  assert.equal(P.VEILLE, new Function('window', 'return ' + lire('app.js').match(/function veilleMs\(\)\{ return ([^;]*); \}/)[1])({}));
});

test('tablette partagée : la question revient tant qu’elle est sans réponse ; rien ne s’efface sans elle', () => {
  const corps = main.match(/\nlet touche = 0;\nfunction quiEstLa\(retour\) \{[\s\S]*?\n\}\n/)[0];
  let maintenant = 1e12, resultats = { s1: {} }, autre = true, note = 0;
  const el = {}, $ = id => el[id] || (el[id] = { hidden: true, focus() { this.vise = true; } }), sys = { courbe: 0 }, etat = { lent: false, enCours: false };
  const ui = { viderToasts() {}, fenetre: (id, o) => { $(id).hidden = !o; } };
  const quiEstLa = new Function('$', 'ui', 'sys', 'progres', 'NOTES', 'valvesLimitees', 'scenarioNote', 'Date', corps + 'return quiEstLa;')(
    $, ui, sys, { lire: () => resultats, autrePersonne: () => autre, noterPersonne: () => { note++; } }, ['s1'], () => etat.lent, () => etat.enCours, { now: () => maintenant });
  quiEstLa(true); assert.equal($('qui').hidden, false, 'au démarrage : la question'); assert.ok($('qi-moi').vise, '« Oui, je continue » sous le doigt'); assert.equal(note, 0);
  ui.fenetre('qui', false); quiEstLa(); assert.equal($('qui').hidden, false, 'fermée sans réponse : elle revient au toucher suivant');
  // la même personne : aucune question, et l'appareil le note au plus toutes les 15 s
  ui.fenetre('qui', false); autre = false; quiEstLa(); assert.deepEqual([$('qui').hidden, note], [true, 1]);
  autre = true; maintenant += 14000; quiEstLa(); assert.equal($('qui').hidden, true); maintenant += 2000; quiEstLa(); assert.equal($('qui').hidden, false);
  // rien de personnel sur l'appareil : rien à demander ; un seul réglage ou un scénario en cours suffit
  const poser = () => { ui.fenetre('qui', false); quiEstLa(true); return !$('qui').hidden; };
  resultats = {}; assert.equal(poser(), false); sys.courbe = 2; assert.equal(poser(), true); sys.courbe = 0;
  etat.lent = true; assert.equal(poser(), true); etat.lent = false; etat.enCours = true; assert.equal(poser(), true);
  // branchée : démarrage, retour sur la page, toucher et clavier ; aucune croix, deux réponses
  assert.match(main, /\n  quiEstLa\(true\);\n/); assert.match(main, /if \(e\.persisted\) quiEstLa\(true\);/); assert.match(main, /if \(!document\.hidden\) quiEstLa\(true\);/);
  assert.match(main, /for \(const e of \['pointerdown', 'keydown'\]\) addEventListener\(e, \(\) => quiEstLa\(\), true\);/);
  const boite = html.match(/<section id="qui"[\s\S]*?<\/section>/)[0];
  assert.doesNotMatch(html, /<section id="\w+" class="fenetre[^>]*>(?:(?!<\/section>)[\s\S])*<section/, 'aucune fenêtre dans une autre : elle resterait cachée avec elle');
  assert.match(boite, /role="alertdialog"/); assert.deepEqual([...boite.matchAll(/<button[^>]* id="([^"]+)"/g)].map(m => m[1]), ['qi-moi', 'qi-autre']);
});

test('tablette partagée : « tout effacer » arrête aussi le scénario, le son coupé, les points et la connexion de l’autre', () => {
  const corps = main.match(/\nfunction nouvelOperateur\(\) \{([\s\S]*?)\n\}\n/)[1], fait = [];
  const sys = { points: { PLATEAU1: 1, PLATEAU2: 2 }, defautPoints() { this.points.PLATEAU1 = 'usine'; } }, libre = { id: 'libre', libre: true };
  new Function('progres', 'reglagesUsine', 'sons', 'sys', 'lancerScenario', 'SCENARIOS', 'ui', 't', corps)(
    { effacer: () => fait.push('résultats'), noterPersonne: () => fait.push('noté') }, () => fait.push('réglages'),
    { volume: v => fait.push('volume ' + v), muet: m => fait.push('muet ' + m) }, sys, s => fait.push(s.id), [libre], { toast: m => fait.push(m) }, k => k);
  assert.deepEqual(fait, ['résultats', 'réglages', 'volume 0.8', 'muet false', 'libre', 'noté', 'res_efface'], 'le message vient en dernier : le départ du scénario vide les autres');
  assert.deepEqual(sys.points, { PLATEAU1: 'usine' });
  // la pratique libre remet la machine étalonnée, personne connecté
  assert.match(lire('simulateur/js/scenarios.js'), /id: 'libre'[^\n]*init: c => \{ c\.sys\.pretDirect\(\); \}/);
  assert.match(lire('simulateur/js/controle.js').match(/\n  pretDirect\(\) \{\n    this\.remiseAZero\(\);/)[0], /remiseAZero/);
  // chaque clé gardée sur l'appareil : effacée, remise, ou gardée exprès (langue, qualité d'image, qui joue)
  const cles = new Set(), modules = fs.readdirSync(path.join(racine, 'simulateur/js'), { withFileTypes: true }).filter(f => f.isFile() && /^[^.].*\.js$/.test(f.name));   // un outil peut y laisser un dossier caché
  for (const { name: f } of modules) for (const m of lire('simulateur/js/' + f).matchAll(/'(rodbot[-_][a-z0-9_-]+)'/g)) cles.add(m[1]);
  assert.deepEqual([...cles].filter(k => !/^rodbot-formation-/.test(k)).sort(), ['rodbot-sim-courbe', 'rodbot-sim-meilleurs', 'rodbot-sim-qualite', 'rodbot-sim-qui', 'rodbot-sim-resultats', 'rodbot-sim-son', 'rodbot-sim-valves', 'rodbot_activite_v1', 'rodbot_formation_v3', 'rodbot_lang'],
    'nouvelle clé : dire ici si elle est à la personne (nouvelOperateur) ou à l’appareil');
  // rien ne s'efface sans le dire : le second toucher prévient que le scénario s'arrête, le message dit ce qui est parti
  assert.match(main, /t\(scenarioNote\(\) \? 'effacer_conf_sc' : 'effacer_conf'\)/);
  assert.match(T.effacer_conf_sc[0], /scénario en cours/); assert.match(T.effacer_conf_sc[1], /scenario in progress/);
  assert.match(T.res_efface[0], /résultats, réglages, points/); assert.match(T.res_efface[1], /results, settings, points/);
});

test('première visite : le poids à télécharger est annoncé avant, et c’est le vrai', async () => {
  const [fr, en] = new Function('return ' + html.match(/\n        taille: (\[[^\n]*\]),/)[1])();
  const g = await garde({ controle: false });
  assert.deepEqual([g.taille.textContent, g.taille.hidden], [fr, false]);
  assert.equal((await garde({ controle: false, storage: { rodbot_lang: 'en' } })).taille.textContent, en);
  assert.equal((await garde({ caches: { [version]: 'js/main.js?v=' + version + '"' } })).taille, undefined, 'déjà venu : rien à annoncer');
  assert.match(html, /<small id="ch-taille" hidden><\/small>/);
  // le nombre suit les fichiers : coquille et contenu gardés par sw.js, chacun compté une fois
  const sw = lire('sw.js'), listes = new Function('self', sw.slice(0, sw.indexOf('/* Télécharge tout ce qui manque')) + ';return CORE.concat(PRECACHE);')({ location: { href: 'https://exemple.test/RodBot/sw.js' } });
  const mo = [...new Set(listes)].reduce((n, u) => n + fs.statSync(path.join(racine, u.endsWith('/') ? u + 'index.html' : u)).size, 0) / 1e6;
  for (const x of [fr, en]) { const dit = Number(x.match(/(\d+) M[oB]/)[1]); assert.ok(Math.abs(dit - mo) < 0.05 * mo, dit + ' annoncés, ' + mo.toFixed(1) + ' Mo en vrai'); }
});

// La vraie fonction horsLigne() de main.js, devant un service worker simulé et une horloge simulée.
async function copieReelle(o = {}) {
  const corps = main.match(/\nfunction horsLigne\(\) \{([\s\S]*?)\n\}\n/)[1], suite = main.match(/\nconst copie = \{[\s\S]*?\nfunction remplirCopie\(\) \{[\s\S]*?\n\}\n/)[0];
  const ligne = { textContent: '' }, dits = [], envois = [], ecoute = {}, minuteries = new Map(); let maintenant = 0, numero = 0;
  const r = { ligne, dits, envois, i: o.i || 0, reseau: true, inscriptions: 0 };
  const travail = { addEventListener: (n, f) => { travail.dit = f; } }, reg = o.refus ? { active: null, installing: travail } : { active: { postMessage: m => envois.push(m.type) } };
  r.refuser = async () => { r.enregistre = null; travail.state = 'redundant'; travail.dit(); await vider(); };
  r.enregistre = reg;
  const sw = { controller: o.controle ? {} : null, ready: o.refus ? new Promise(() => {}) : Promise.resolve(reg), addEventListener: (n, f) => { ecoute[n] = f; }, getRegistration: async () => r.enregistre, register: async () => { r.inscriptions++; r.enregistre = reg; return reg; } };
  const document = { hidden: false, addEventListener: (n, f) => { ecoute[n] = f; } };
  new Function('window', 'navigator', 'location', 'performance', 'fetch', 'document', '$', 'ui', 't', 'lang', 'setTimeout', 'clearTimeout', 'PAGES_GUIDE', suite + '(() => {' + corps + '\n})();')(
    { addEventListener: (n, f) => { ecoute[n] = f; } }, { serviceWorker: sw, get onLine() { return r.reseau; } }, { protocol: 'https:', origin: 'https://x' }, { getEntriesByType: () => [] }, async () => {}, document,
    () => ligne, { toast: m => dits.push(m) }, k => T[k][r.i], () => ['fr', 'en'][r.i], (cb, ms) => { minuteries.set(++numero, { quand: maintenant + ms, cb }); return numero; }, id => minuteries.delete(id), { fr: [], en: [] });
  await vider();
  r.recevoir = async (type, prets, total, enCours, plein) => { ecoute.message({ data: { type, prets, total, enCours, plein } }); await vider(); return ligne.textContent; };
  r.passer = async ms => {
    for (const fin = maintenant + ms; ;) {
      const suivante = [...minuteries].filter(([, m]) => m.quand <= fin).sort((a, b) => a[1].quand - b[1].quand)[0];
      if (!suivante) { maintenant = fin; return; }
      minuteries.delete(suivante[0]); maintenant = suivante[1].quand; suivante[1].cb(); await vider();
    }
  };
  r.revenir = async () => { ecoute.visibilitychange(); await vider(); };
  r.demandes = () => envois.splice(0).filter(x => x === 'PRECACHE').length;
  r.enAttente = () => minuteries.size;
  return r;
}
test('appareil sans 3D : le message clair seul, sans ligne technique en anglais dessous ; une autre panne la garde', async () => {
  const technique = 'Uncaught Error: THREE.WebGLRenderer: Error creating WebGL context.';
  for (const langue of ['fr', 'en']) for (const sans3D of [true, false]) {
    const g = await garde({ sans3D, storage: { rodbot_lang: langue } }); g.erreur(technique);
    assert.equal(g.ecran['ch-panne'].hidden, false); assert.equal(/WebGL/.test(g.ecran['ch-message'].textContent), sans3D);
    assert.equal(g.ecran['ch-detail'].textContent, sans3D ? '' : technique);
  }
});
test('copie sans réseau arrêtée : la place manque, on dit quoi faire ; un fichier manque, elle reprend seule', async () => {
  for (const i of [0, 1]) {
    // appareil plein
    let r = await copieReelle({ i }); r.demandes();
    assert.match(r.ligne.textContent, i ? /^📥 .* 0%\. Keep the page open\.$/ : /^📥 .* 0 %\. Gardez la page ouverte\.$/);
    await r.recevoir('PRECACHE_ETAT', 40, 400, true); await r.recevoir('SIMULATEUR_ETAT', 16, 18, true);
    assert.match(r.ligne.textContent, i ? /88%\. Keep the page open/ : /88 %\. Gardez la page ouverte/, 'des fichiers descendent');
    await r.recevoir('PRECACHE_ETAT', 330, 400, false, true); await r.recevoir('SIMULATEUR_ETAT', 16, 18, false);
    assert.equal(r.ligne.textContent, T.hr_plein[i].replace('{p}', i ? '88%' : '88 %'));
    assert.match(r.ligne.textContent, i ? /not enough space on the device.*Delete photos.*open this page again/ : /pas assez de place sur l’appareil.*Effacez des photos.*Rouvrez ensuite cette page/); assert.doesNotMatch(r.ligne.textContent, /Gardez|Keep the page/);
    r.demandes(); await r.passer(20 * 60000); assert.equal(r.demandes(), 0, 'plein : elle ne redescend pas en vain'); assert.equal(r.enAttente(), 0);
    await r.revenir(); assert.equal(r.demandes(), 1, 'retour sur la page, place faite : elle reprend');
    await r.recevoir('PRECACHE_ETAT', 330, 400, true); await r.recevoir('SIMULATEUR_ETAT', 16, 18, true); assert.match(r.ligne.textContent, /📥 .*88/, 'elle descend de nouveau');
    // simulateur complet, le reste ne tient pas
    await r.recevoir('SIMULATEUR_ETAT', 18, 18, true); assert.equal(await r.recevoir('PRECACHE_ETAT', 360, 400, false, true), T.hr_pret[i] + ' ' + T.hr_reste_plein[i].replace('{p}', i ? '90%' : '90 %'));
    // un fichier manqué : la ligne le dit, la copie reprend seule, de moins en moins souvent, jamais sans réseau
    r = await copieReelle({ i }); await r.recevoir('PRECACHE_ETAT', 399, 400, false); await r.recevoir('SIMULATEUR_ETAT', 17, 18, false); r.demandes();
    assert.equal(r.ligne.textContent, T.hr_arret[i].replace('{p}', i ? '94%' : '94 %'));
    await r.passer(16000); assert.equal(r.demandes(), 1, 'reprise après 15 s');
    r.reseau = false; await r.passer(20 * 60000); assert.equal(r.demandes(), 0, 'sans réseau : rien'); r.reseau = true;
    await r.passer(30 * 60000); const n = r.demandes(); assert.ok(n >= 5 && n <= 12, n + ' essais en 30 min');
    await r.recevoir('PRECACHE_ETAT', 400, 400, false); await r.recevoir('SIMULATEUR_ETAT', 18, 18, false);
    assert.equal(r.ligne.textContent, T.hr_pret[i]); assert.deepEqual(r.dits, [T.hr_pret[i]]); r.demandes(); await r.passer(20 * 60000); assert.equal(r.demandes() + r.enAttente(), 0, 'finie : plus rien à demander');
  }
  // service worker endormi en plein travail : après une minute de silence, on redemande où elle en est, puis elle reprend
  let r = await copieReelle({ controle: true }); await r.recevoir('PRECACHE_ETAT', 100, 400, true); await r.recevoir('SIMULATEUR_ETAT', 6, 18, true); r.envois.length = 0;
  await r.passer(61000); assert.deepEqual(r.envois, ['SIMULATEUR']); assert.match(await r.recevoir('SIMULATEUR_ETAT', 6, 18, false), /arrêtée à 33 %/); r.demandes(); await r.passer(16000); assert.equal(r.demandes(), 1);
  // première visite, réseau coupé pendant l'installation : le navigateur retire le service worker ; la page l'installe de nouveau
  r = await copieReelle({ refus: true }); assert.equal(r.inscriptions, 1); await r.refuser(); assert.match(r.ligne.textContent, /arrêtée à 0 %/); await r.passer(16000); assert.equal(r.inscriptions, 2);
});

test('copie sans réseau : la fenêtre Scénarios dit où elle en est, et un message dit quand elle est finie', () => {
  const corps = main.match(/\nconst copie = \{[\s\S]*?\nfunction remplirCopie\(\) \{[\s\S]*?\n\}\n/)[0];
  const jouer = (messages, i = 0) => {
    const dits = [], lus = [], ligne = {}, redemande = [];
    const majCopie = new Function('$', 'ui', 't', 'lang', corps + 'return majCopie;')(() => ligne, { toast: m => dits.push(m) }, k => T[k][i], () => ['fr', 'en'][i]);
    for (const [type, prets, total] of messages) { redemande.push(majCopie({ type, prets, total })); lus.push(ligne.textContent); }
    return { dits, lus, redemande };
  };
  const S = n => ['SIMULATEUR_ETAT', n, 18], P = n => ['PRECACHE_ETAT', n, 400];
  let r = jouer([['SIMULATEUR_ETAT', 0, 1], S(5), P(40), S(18), P(200), P(400), S(18)]);
  assert.deepEqual(r.lus, ['📥 Copie pour l’usage sans réseau : 0 %. Gardez la page ouverte.', '📥 Copie pour l’usage sans réseau : 27 %. Gardez la page ouverte.', '📥 Copie pour l’usage sans réseau : 27 %. Gardez la page ouverte.',
    T.hr_pret[0] + ' 📥 Le reste de la formation : 10 %.', T.hr_pret[0] + ' 📥 Le reste de la formation : 50 %.', T.hr_pret[0], T.hr_pret[0]]);
  assert.deepEqual(r.dits, [T.hr_pret[0]], 'un seul message, à la fin de la copie');
  assert.deepEqual(r.redemande, [false, false, true, false, false, false, false], 'redemandé pendant le téléchargement, jusqu’à la fin de la copie');
  assert.match(main.match(/\nfunction horsLigne\(\) \{([\s\S]*?)\n\}\n/)[1], /if \(!controleAuDepart\) majCopie\(\{ type: 'SIMULATEUR_ETAT', prets: 0, total: 1 \}\);/, 'première visite : 0 % tout de suite, sans attendre le service worker');
  r = jouer([S(18), P(400)], 1); assert.deepEqual([r.dits, r.lus[1]], [[], T.hr_pret[1]], 'visites suivantes : la ligne seule');
  assert.deepEqual(jouer([[undefined, 1, 2], ['ETAT'], ['SIMULATEUR_ETAT', 0, 0]]).lus, [undefined, undefined, undefined], 'message étranger ignoré');
  // la ligne ne parle que de l'appareil : « prêt » pourrait se lire comme « vous êtes prêt »
  for (const k of ['hr_encours', 'hr_pret', 'hr_reste', 'hr_arret', 'hr_plein', 'hr_reste_plein']) { assert.doesNotMatch(T[k][0], /prêt/i); assert.doesNotMatch(T[k][1], /ready/i); }
  assert.match(html, /<p class="note" id="menu-reseau"><\/p>/); assert.match(main, /remplirCopie\(\); remplirQualite\(\);\n\}/, 'aussi au changement de langue');
  // les pages du guide (scénario 9) sont gardées dès la première visite, avec les modèles et les textures
  assert.match(main.match(/const amorcer = \(\) => \{([\s\S]*?)\n  \};/)[1], /for \(const n of PAGES_GUIDE\[l\]\) fetch\(/);
});

test('IHM, historique, connexion : aucune petite ligne sous 12 px, aucune cible sous 44 px', () => {
  const css = lire('simulateur/sim.css').replace(/\/\*[\s\S]*?\*\//g, ''), regles = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map(([, sel, corps]) => [sel.trim(), corps]);
  assert.match(css, /\nsmall \{ font-size: max\(12px, [.\d]+em\); \}/);
  for (const [sel, corps] of regles) if (/\bsmall\b/.test(sel)) for (const [, v] of corps.matchAll(/font-size: ([0-9.]+)px/g)) assert.ok(+v >= 12, sel + ' : ' + v + ' px');
  for (const cible of ['.hp-val', '.hp-n', '.hp-f', '.et-zero', '.vt-cams .btn', '.cx-form input', '.fermer']) {
    const h = regles.filter(([sel]) => sel.split(',').some(x => x.trim() === cible || x.trim().endsWith(' ' + cible))).flatMap(([, c]) => [...c.matchAll(/(?:^|[ ;])(?:min-)?height: ([0-9.]+)px/g)].map(m => +m[1]));
    assert.ok(h.length && h.every(v => v >= 44), cible + ' : ' + h);
  }
});

test('téléphone couché : les fenêtres prennent la hauteur, dans la moitié gauche ; l’arrêt d’urgence commence au milieu', () => {
  const css = lire('simulateur/sim.css'), couche = css.match(/\n  @media \(orientation: landscape\) \{([\s\S]*?)\n  \}\n/)[1];
  // la rangée des ronds : deux colonnes de même largeur aux bords, quatre colonnes égales au milieu ; « au » est la première de la moitié droite
  assert.match(couche, /grid-template-columns: var\(--jw\) repeat\(4, minmax\(0, 1fr\)\) var\(--jw\);/);
  const bas = [...couche.matchAll(/"([^"]*\bau\b[^"]*)"/g)].map(m => m[1].split(' ')).filter(l => l.includes('j1'));
  assert.equal(bas.length, 2, 'tiroir fermé et ouvert'); for (const l of bas) assert.deepEqual([l.length, l.indexOf('au'), l.indexOf('pince') > 3, l.indexOf('j3') > 3], [6, 3, true, true]);
  const f = css.match(/@media \(orientation: landscape\) and \(max-height: 479px\) \{\n    #fenetres > \.fenetre:not\(([^)]*)\) \{([^}]*)\}/);
  assert.deepEqual(f[1].split(', '), ['#resultat', '#guide', '#deplacer'], 'celles-là prennent déjà tout l’écran');
  assert.match(f[2], /width: calc\(50% - 10px\); max-height: 100%; margin-right: auto;/);
  // écran très court, debout : une question garde ses deux boutons entiers
  assert.match(css, /\n  #quitter\.fenetre, #qui\.fenetre \{ max-height: 100%; \}/);
});

test('une fenêtre s’ouvre du début : la note du résultat est en vue, même après avoir défilé la dernière fois', () => {
  const corps = main.match(/\nui\.fenetre = \(id, ouvrir\) => \{[\s\S]*?\n\};\n/)[0], el = {};
  const $ = id => el[id] || (el[id] = { hidden: true, scrollTop: 0, focus() {}, setAttribute() {} });
  const ui = { pile: [], LARGES: ['menu', 'resultat', 'guide'], compact: { matches: true }, BOUTONS: {}, caser() {} };
  new Function('ui', '$', 'majZone', corps)(ui, $, () => {});
  for (const [id, reste] of [['resultat', 0], ['menu', 0], ['guide', 700]]) {
    ui.fenetre(id, true); $(id).scrollTop = 700; ui.fenetre(id, true); assert.equal($(id).scrollTop, 700, id + ' : déjà ouverte, elle ne saute pas');
    ui.fenetre(id, false); ui.fenetre(id, true); assert.equal($(id).scrollTop, reste, id);
  }
});

test('repère jaune de 🆘 : jamais par-dessus le résultat, les scénarios ou une question ; il revient quand la fenêtre se ferme', async () => {
  const { Reperes } = await import(require('node:url').pathToFileURL(path.join(racine, 'simulateur/js/repere.js')).href), classes = new Set();
  const f = Object.fromEntries(['resultat', 'menu', 'quitter', 'qui'].map(id => [id, { hidden: true }]));
  const bouton = { getBoundingClientRect: () => ({ left: 700, top: 980, right: 780, bottom: 1024, width: 80, height: 44 }), closest: () => null, classList: { add: c => classes.add(c), remove: c => classes.delete(c) } };
  const o = { t: k => k, sys: () => ({ blocage: () => ({ k: 'q_veille' }) }), evalu: () => null, R: {}, anneau: { hidden: true, style: {} }, etiquette: { hidden: true, textContent: '', offsetWidth: 170, offsetHeight: 34, style: {} } };
  const r = new Reperes(o); r.actif = { source: 'blocage', cle: 'q_veille', t0: 0 };
  Object.assign(globalThis, { document: { getElementById: id => f[id] || null, querySelector: () => bouton }, innerWidth: 800, innerHeight: 1280 });
  try {
    r.afficher(); assert.deepEqual([o.etiquette.hidden, o.etiquette.textContent, classes.size], [false, 'r_direct', 1]);
    for (const id in f) {
      f[id].hidden = false; r.afficher(); assert.deepEqual([o.etiquette.hidden, o.anneau.hidden, classes.size], [true, true, 0], id);
      f[id].hidden = true; r.afficher(); assert.deepEqual([o.etiquette.hidden, classes.size], [false, 1], id + ' fermée');
    }
  } finally { for (const k of ['document', 'innerWidth', 'innerHeight']) delete globalThis[k]; }
});

test('repère jaune : éteint au dépannage (9) et aux vérifications (10), même s’il était allumé avant ; remis à zéro à chaque lancement', async () => {
  const { Reperes, DELAI_AUTO } = await import(require('node:url').pathToFileURL(path.join(racine, 'simulateur/js/repere.js')).href);
  globalThis.document = { getElementById: () => null };
  try {
    let cause = 'q_veille', sc = { id: 'libre', libre: true };
    const sys = { temps: 0, aideCachee: false, tOuvre: 0, blocage: () => (cause ? { k: cause } : null), batterie: 1, teleOn: true, appaire: true, distance: true, arret: null, mode: 'VEILLE' };
    const r = new Reperes({ t: k => k, sys: () => sys, evalu: () => ({ sc }), R: { cle: true, au: false }, vueTele: () => false }), passer = s => { for (let i = 0; i < s * 30; i++) { sys.temps += 1 / 30; r.pas(); } };
    for (const [id, cachee] of [['s9', true], ['s10', false]]) for (const k of ['q_allumer', 'q_au', 'q_au_tele', 'q_inclin', 'q_batt', 'q_cle', 'q_rearmer', 'q_veille', 'q_defaut']) {
      Object.assign(sys, { aideCachee: false }); sc = { id: 'libre', libre: true }; cause = 'q_veille'; passer(DELAI_AUTO + 1);
      assert.equal(r.cible().et, 'r_direct', 'pratique libre : le repère aide');
      sc = { id }; sys.aideCachee = cachee; cause = k; passer(1 / 30); assert.equal(r.cible(), null, id + ', ' + k + ' : le repère donnait la réponse');
      sys.tIgnore = sys.temps; passer(DELAI_AUTO + 1); r.message('t_cle'); r.aide(); assert.equal(r.cible(), null, id + ', ' + k + ' : il ne se rallume pas');
    }
    // lancement : rien ne reste du scénario d'avant, les 12 s repartent de zéro
    Object.assign(sys, { aideCachee: false }); sc = { id: 's1' }; cause = 'q_veille'; r.raz(); passer(DELAI_AUTO - 1); assert.equal(r.cible(), null); passer(2); assert.equal(r.cible().et, 'r_direct');
    r.raz(); assert.equal(r.cible(), null);
  } finally { delete globalThis.document; }
  assert.match(main, /\n  evalu\.demarrer\(sc\);\n  if \(reperes\) reperes\.raz\(\);/, 'lancerScenario remet le repère à zéro');
});

test('repère jaune : l’étiquette ne se pose jamais sur une fenêtre ouverte, sauf celle de la commande à toucher', async () => {
  const { Reperes } = await import(require('node:url').pathToFileURL(path.join(racine, 'simulateur/js/repere.js')).href);
  // toutes les fenêtres de la page sont connues du repère
  const connues = [...lire('simulateur/js/repere.js').matchAll(/const (?:A_LIRE|AUTRES) = \[([^\]]*)\]/g)].flatMap(m => m[1].match(/[a-z]+/g));
  assert.deepEqual(connues.sort(), [...html.matchAll(/<section id="([a-z]+)" class="fenetre /g)].map(m => m[1]).sort());
  const rect = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top }), classes = new Set();
  const f = Object.fromEntries(['aide', 'guide', 'qr', 'deplacer', 'panneau', 'leviers'].map(id => [id, { hidden: true, getBoundingClientRect: () => rect(8, 57, 352, 357) }]));
  const tele = { getBoundingClientRect: () => rect(0, 366, 360, 740) }, bouton = (r, dans = {}) => ({ getBoundingClientRect: () => r, closest: q => dans[q] || null, classList: { add: c => classes.add(c), remove: c => classes.delete(c) } });
  const page = { '#pn-reset': bouton(rect(40, 200, 200, 244), { '.fenetre': f.panneau }) }, direct = bouton(rect(100, 380, 180, 424), { '#tele': tele });
  let cause = 'q_veille';
  const o = { t: k => k, sys: () => ({ temps: 0, blocage: () => ({ k: cause }), distance: true }), evalu: () => null, R: { cle: true }, anneau: { hidden: true, style: {} }, etiquette: { hidden: true, textContent: '', style: {}, get offsetWidth() { return this.hidden ? 0 : 170; }, get offsetHeight() { return this.hidden ? 0 : 34; } } };
  const r = new Reperes(o); r.actif = { source: 'blocage', cle: cause, t0: 0 };
  Object.assign(globalThis, { document: { getElementById: id => f[id] || null, querySelector: q => page[q] || direct }, innerWidth: 360, innerHeight: 740 });
  try {
    r.afficher(); assert.deepEqual([o.etiquette.hidden, o.etiquette.style.top, classes.size], [false, '322px', 1]);
    for (const id in f) {
      f[id].hidden = false; r.afficher(); r.afficher(); assert.deepEqual([o.etiquette.hidden, classes.size], [true, 1], id + ' : étiquette cachée, la commande pulse toujours');
      f[id].hidden = true; r.afficher(); assert.deepEqual([o.etiquette.hidden, o.etiquette.style.top], [false, '322px'], id + ' fermée');
    }
    // la commande est dans la fenêtre : l'étiquette reste près d'elle
    cause = 'q_rearmer'; r.actif = { source: 'blocage', cle: cause, t0: 0 }; f.panneau.hidden = false; r.afficher(); assert.deepEqual([r.cible().cible, o.etiquette.hidden, o.etiquette.style.top], ['#pn-reset', false, '156px']);
  } finally { for (const k of ['document', 'innerWidth', 'innerHeight']) delete globalThis[k]; }
  // sa largeur ne dépend plus de sa place : collée au bord droit, elle se pliait sur trois lignes
  assert.match(lire('simulateur/sim.css'), /#repere-txt \{[^}]*width: max-content;/);
});

test('anglais : le bac à tiges du RodBot est le « tub » du manuel, LINÉAIRE est traduit dans chaque message', () => {
  const aide = main.slice(main.indexOf("['🎮 The remote on screen'"), main.indexOf('Press 📋 Report a problem.'));   // les fenêtres d'aide anglaises de main.js
  for (const [k, v] of [...Object.entries(T), ['aide', ['', aide]]]) {
    if (typeof v[1] !== 'string') continue;
    // RACK, RACK 1 et RACK 2 : les points de trajectoire de l'écran, tels que le manuel les écrit
    assert.doesNotMatch(v[1], /\bracks?\b|\bRack\b(?! side: RACK 1)|[Pp]ipe tub/, k);
    for (const x of v[1].matchAll(/LINÉAIRE(.{0,24})/g)) assert.match(x[1], /^(?: \([Ll]inear\)|, linear,|: arm linear mode| mode \(Linear)/, k);
  }
  assert.equal(T.t_rangee[1], 'Rod stored in the tub.');
});
test('scénario 10 : les quatre arrêts d’urgence restent, et la consigne dit « au moins chaque semaine », avec la page du manuel', () => {
  const PAGES_VERIF = new Function('return ' + lire('simulateur/js/scenarios.js').match(/PAGES_VERIF = (\{[^}]*\})/)[1])();   // [manuel FR, manuel EN]
  assert.match(T.s10_d[0], new RegExp('4 arrêts d’urgence.*au moins chaque semaine \\(manuel p\\. ' + PAGES_VERIF.ok[0] + '\\)')); assert.match(T.s10_d[1], new RegExp('4 e-stops.*at least every week \\(manual p\\. ' + PAGES_VERIF.ok[1] + '\\)'));
  assert.equal((main.match(/Arrêts d’urgence : au moins chaque semaine \(manuel p\. 72\)|E-stops: at least every week \(manual p\. 67\)/g) || []).length, 2, 'l’aide aussi, FR et EN');
});

test('repère jaune : jamais sur le Menu ☰ ouvert d’un petit téléphone, sauf si la commande y est ; il revient à la fermeture', async () => {
  const { Reperes } = await import(require('node:url').pathToFileURL(path.join(racine, 'simulateur/js/repere.js')).href);
  const rect = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top });
  // écran, Menu ouvert, bouton DIRECT, haut de la télécommande : l'étiquette tombe sur le Menu (sauf au dernier, plus haut)
  for (const [l, h, m, b, tele, dessus] of [[320, 568, [8, 54, 312, 273], [100, 300, 180, 344], 290, true], [360, 560, [8, 54, 352, 286], [100, 310, 190, 354], 300, true], [640, 360, [300, 54, 632, 230], [500, 130, 580, 174], 120, true], [390, 844, [8, 54, 382, 286], [100, 500, 190, 544], 480, false]]) {
    const classes = new Set(['ouvert']), pulse = new Set(), outils = { getBoundingClientRect: () => rect(...m), classList: { contains: c => classes.has(c) } };
    const direct = { getBoundingClientRect: () => rect(...b), closest: q => (q === '#tele' ? { getBoundingClientRect: () => rect(0, tele, l, h) } : null), classList: { add: c => pulse.add(c), remove: c => pulse.delete(c) } };
    const etiquette = { hidden: true, textContent: '', style: {}, get offsetWidth() { return this.hidden ? 0 : 150; }, get offsetHeight() { return this.hidden ? 0 : 34; } };
    const r = new Reperes({ t: k => k, sys: () => ({ temps: 0, blocage: () => ({ k: 'q_veille' }) }), evalu: () => null, R: {}, anneau: { hidden: true, style: {} }, etiquette });
    r.actif = { source: 'blocage', cle: 'q_veille', t0: 0 };
    Object.assign(globalThis, { document: { getElementById: id => (id === 'outils' ? outils : null), querySelector: () => direct }, innerWidth: l, innerHeight: h });
    try {
      r.afficher(); r.afficher(); assert.deepEqual([etiquette.hidden, pulse.size], [dessus, 1], l + ' × ' + h + ' : Menu ouvert, la commande pulse toujours');
      classes.clear(); r.afficher(); assert.equal(etiquette.hidden, false, l + ' × ' + h + ' : Menu fermé, elle revient');
    } finally { for (const k of ['document', 'innerWidth', 'innerHeight']) delete globalThis[k]; }
  }
});

test('carte « Pratiquer » : ?scenario=s1 à s10 lance ce scénario une seule fois, consigne dépliée ; autre valeur, la pratique libre', () => {
  const liste = [...lire('simulateur/js/scenarios.js').matchAll(/ id: '(libre|s\d+)', titre:/g)].map(m => ({ id: m[1], libre: m[1] === 'libre' })); assert.equal(liste.length, 11);
  const corps = main.match(/\nlet demande = [\s\S]*?\nfunction debut\(\) \{[\s\S]*?\n\}\n/)[0];
  const ouvrir = (recherche, { note = false, valves = false } = {}) => {
    const j = [], location = { href: 'https://x.ca/RodBot/simulateur/index.html' + recherche, get search() { return new URL(this.href).search; } };
    const history = { state: { a: 1 }, replaceState: (e, _, u) => { assert.deepEqual(e, { a: 1 }, 'l’état de l’historique reste'); location.href = String(u); } };
    const debut = new Function('SCENARIOS', 'location', 'history', 'lancerScenario', 'scenarioNote', 'ui', 'valvesLimitees', 't', 'armerRetour', corps + 'return debut;')(
      liste, location, history, sc => j.push(sc.id), () => note, { plier: p => j.push('plier ' + p), toast: k => j.push(k) }, () => valves, k => k, () => assert.ok(!/scenario/.test(location.search), 'les entrées de Retour gardent l’adresse nettoyée'));
    return { j, debut, location };
  };
  for (let i = 1; i <= 10; i++) for (const lang of ['fr', 'en']) {
    const { j, debut, location } = ouvrir(`?scenario=s${i}&lang=${lang}`);
    assert.equal(location.search, `?scenario=s${i}&lang=${lang}`, 'le lien reste entier tant que le scénario n’est pas lancé (mise à jour, question « qui »)');
    assert.equal(debut(), true); assert.deepEqual(j, ['s' + i, 'plier false']); assert.equal(location.search, '?lang=' + lang, 'recharger la page ne le relance pas');
    assert.equal(debut(), false); assert.equal(j.length, 2, 'réponse à « qui » plus tard : rien ne repart');
  }
  for (const r of ['', '?lang=en', '?scenario=', '?scenario=s11', '?scenario=S6', '?scenario=libre', '?scenario=s0&lang=fr', '?scenario=%F0%9F']) {
    const { j, debut, location } = ouvrir(r); assert.equal(debut(), false, r); assert.deepEqual(j, [], r); assert.ok(!/scenario/.test(location.search), r);
  }
  // scénario noté déjà en cours : il ne se perd pas ; réglage lent : toujours dit, après le lancement (qui vide les messages)
  assert.deepEqual([ouvrir('?scenario=s6', { note: true })].map(o => [o.debut(), o.j.length]), [[false, 0]]);
  const lent = ouvrir('?scenario=s2', { valves: true }); lent.debut(); assert.deepEqual(lent.j, ['s2', 'plier false', 'limite_ihm']);
  // au démarrage, ou après la réponse à « Est-ce encore vous ? »
  assert.match(main, /\n  lancerScenario\(SCENARIOS\[0\]\);\n  quiEstLa\(true\);\n  if \(\$\('qui'\)\.hidden\) debut\(\);/);
  assert.match(main, /\$\('qi-moi'\)\.onclick = \(\) => \{[^\n]*ui\.fenetre\('qui', false\); debut\(\); \};/);
  assert.match(main, /\$\('qi-autre'\)\.onclick = \(\) => \{[^\n]*nouvelOperateur\(\); if \(debut\(\)\) ui\.toast\(t\('res_efface'\)\); \};/);
});

test('Retour (touche, geste, navigateur) : ferme la fenêtre, sinon demande « Quitter le scénario ? », sinon ramène à la formation, sans boucle', () => {
  const corps = main.match(/\nconst ENTREES = \d+;\n[\s\S]*?\nfunction brancherRetour\(fermerDessus\) \{[\s\S]*?\n\}\n/)[0];
  // historique d'un navigateur : la liste des entrées, les pages (doc) et l'événement popstate dans la même page
  const monde = ({ avant = ['app'], api = true, refuse = false, etat = null, note = false } = {}) => {
    const m = { voile: true /* caché */, liste: [...avant.map(doc => ({ doc })), { doc: 'sim', state: etat, url: 'https://x.ca/RodBot/simulateur/index.html?lang=fr' }], i: avant.length, note, langue: 'fr', fenetres: [], question: null, t: 0, ecoute: {} };
    const cour = () => m.liste[m.i];
    m.aller = d => { const j = m.i + d; if (j < 0 || j >= m.liste.length) { if (j < 0) m.sorti = true; return; } m.i = j; if (cour().doc === 'sim' && m.ecoute.popstate) m.ecoute.popstate(); };
    const history = { get state() { return cour().state || null; }, get length() { return m.liste.length; }, go: d => m.aller(d),
      replaceState: (e, _, u) => { if (refuse) throw new Error('refusé'); Object.assign(cour(), { state: e, url: String(u) }); },
      pushState: (e, _, u) => { if (refuse) throw new Error('refusé'); m.liste.length = m.i + 1; m.liste.push({ doc: 'sim', state: e, url: String(u) }); m.i++; } };
    const location = { get href() { return cour().url; }, origin: 'https://x.ca', replace: u => { m.liste[m.i] = { doc: u }; } };
    const quitter = suite => { m.fenetres.push('quitter'); m.question = () => { m.fenetres.pop(); suite(); }; };
    const f = new Function('history', 'location', 'window', 'document', 'lang', '$', 'scenarioNote', 'quitterScenario', 'addEventListener', 'performance', corps + 'return { armerRetour, brancherRetour };')(
      history, location, api ? { navigation: { currentEntry: { index: avant.length } } } : {}, { referrer: avant.length ? 'https://x.ca/RodBot/' : '' }, () => m.langue, id => (id === 'chargement' ? { hidden: m.voile } : { href: 'formation' }), () => m.note, quitter, (n, g) => { m.ecoute[n] = g; }, { now: () => m.t });
    f.brancherRetour(() => { if (!m.fenetres.length) return false; m.fenetres.pop(); return true; });
    m.demarrer = () => f.armerRetour(); m.retour = (dt = 2000) => { m.t += dt; m.aller(-1); }; m.page = () => cour().doc; m.adresse = () => cour().url;
    return m;
  };
  for (const api of [true, false]) {
    // scénario noté : la question, la page reste ; double appui : la question ne disparaît pas ; Retour ensuite la ferme (« Continuer »)
    let m = monde({ api, note: true }); m.demarrer(); m.retour(); assert.deepEqual([m.page(), m.fenetres], ['sim', ['quitter']]);
    m.retour(200); assert.deepEqual([m.page(), m.fenetres], ['sim', ['quitter']], 'double appui'); m.retour(); assert.deepEqual([m.page(), m.fenetres], ['sim', []]);
    m.retour(); assert.deepEqual(m.fenetres, ['quitter']); m.question(); assert.deepEqual([m.page(), m.i], ['app', 0], '« Quitter » : la page d’où l’on vient');
    // fenêtre ouverte : elle se ferme, dix fois de suite s'il le faut ; puis, en pratique libre, la formation
    m = monde({ api }); m.demarrer(); for (let i = 0; i < 10; i++) { m.fenetres.push('menu'); m.retour(); assert.deepEqual([m.page(), m.fenetres], ['sim', []]); }
    assert.equal(m.liste.length, 5, 'l’historique ne grossit pas'); m.retour(); assert.deepEqual([m.page(), m.i], ['app', 0]);
    // ouvert par un code QR, sans page d'avant : la formation prend la place du simulateur, puis Retour quitte. Pas de boucle.
    m = monde({ api, avant: [] }); m.demarrer(); m.retour(); assert.deepEqual([m.page(), m.i], ['formation', 0]); m.retour(); assert.ok(m.sorti);
  }
  // page rechargée au-dessus des entrées, question « qui » encore ouverte (rien n'est armé) : le premier Retour compte
  let m = monde({ avant: ['app', 'sim', 'sim', 'sim'], etat: { simRetour: 3, avant: true } }); m.liste.slice(1, 4).forEach((e, k) => { e.state = { simRetour: k, avant: true }; e.url = m.adresse(); });
  m.fenetres.push('qui'); m.retour(); assert.deepEqual([m.page(), m.fenetres], ['sim', []]); m.retour(); assert.deepEqual([m.page(), m.i], ['app', 0]);
  // langue changée : l'entrée retrouvée par Retour la garde aussi, un rechargement ne revient pas au français
  m = monde(); m.demarrer(); m.langue = 'en'; m.fenetres.push('aide'); m.retour(); assert.match(m.adresse(), /lang=en$/);
  // « Avancer » ne ferme rien ; page revenue de la mémoire du navigateur : armée de nouveau
  m = monde(); m.demarrer(); m.aller(-1); m.liste.length && (m.i = 1); m.ecoute.pageshow({ persisted: true }); assert.equal(m.i, 4); m.fenetres.push('menu'); m.ecoute.popstate(); assert.deepEqual(m.fenetres, ['menu']);
  // affichage 3D interrompu, le voile cache la page : Retour s'en va, la question resterait dessous
  m = monde({ note: true }); m.demarrer(); m.voile = false; m.retour(); assert.deepEqual([m.page(), m.fenetres], ['app', []]);
  // historique refusé (page intégrée) : rien ne casse, Retour quitte la page comme avant
  m = monde({ refuse: true }); m.demarrer(); m.retour(); assert.equal(m.page(), 'app');
  // branché au départ, avec le même geste qu'Échap
  assert.match(main, /\n  brancherRetour\(fermerDessus\);\n/); assert.match(main, /if \(e\.key === 'Escape' && fermerDessus\(\)\) return;/);
  assert.match(main.match(/\nfunction debut\(\) \{[\s\S]*?\n\}\n/)[0], /\n  armerRetour\(\);\n/);
});

test('téléphone debout : le menu ☰ s’arrête au-dessus de l’arrêt d’urgence, l’étiquette jaune du menu aussi', async () => {
  const css = lire('simulateur/sim.css');
  const debout = css.match(/@media \(max-width: 699px\) and \(orientation: portrait\) \{\n  \.outils \{([^}]*)\}\n  \.outils\.ouvert \{ display: grid; \}/);
  assert.ok(debout, 'deux colonnes sur un téléphone debout'); assert.match(debout[1], /grid-template-columns: 1fr 1fr;/);
  assert.match(debout[1], /max-height: max\(96px, calc\(var\(--au-haut, 100vh\) - var\(--haut\) - 12px\)\);/, 'borné par le haut du champignon');
  assert.match(css, /\n  \.outils \{[^}]*overflow: auto; touch-action: pan-y;/, 'plus haut que cela, il défile');
  // le haut du champignon est mesuré de nouveau quand l'écran change de hauteur
  assert.match(main, /\n  addEventListener\('resize', majTele\);/);
  // l'étiquette d'une ligne du menu : sous le menu s'il y a de la place, jamais sur le champignon. La ligne pulse toujours.
  const { Reperes } = await import(require('node:url').pathToFileURL(path.join(racine, 'simulateur/js/repere.js')).href);
  const rect = (left, top, right, bottom) => ({ left, top, right, bottom, width: right - left, height: bottom - top }), el = r => ({ getBoundingClientRect: () => rect(...r) });
  for (const [l, h, menu, au, cachee] of [[320, 568, [8, 54, 312, 273], [168, 283, 230, 345], true], [375, 667, [19, 54, 367, 286], [203, 382, 265, 444], false], [360, 740, [8, 54, 352, 286], [0, 0, 0, 0], false]]) {
    const classes = new Set(), outils = el(menu), ligne = { ...el([l / 2, 60, l - 20, 104]), closest: q => (q.startsWith('#outils') ? outils : null), classList: { add: c => classes.add(c), remove: c => classes.delete(c) } };
    const etiquette = { hidden: true, textContent: '', style: {}, get offsetWidth() { return this.hidden ? 0 : 200; }, get offsetHeight() { return this.hidden ? 0 : 34; } };
    const r = new Reperes({ t: k => k, sys: () => ({ temps: 0, blocage: () => ({ k: 'q_rearmer' }) }), evalu: () => null, R: {}, anneau: { hidden: true, style: {} }, etiquette });
    r.actif = { source: 'blocage', cle: 'q_rearmer', t0: 0 };
    Object.assign(globalThis, { document: { getElementById: id => (id === 'b-au' ? el(au) : null), querySelector: q => (q === '#btn-panneau' ? ligne : null) }, innerWidth: l, innerHeight: h });
    try { r.afficher(); r.afficher(); } finally { for (const k of ['document', 'innerWidth', 'innerHeight']) delete globalThis[k]; }
    assert.deepEqual([etiquette.hidden, etiquette.style.top, classes.size], [cachee, menu[3] + 8 + 'px', 1], l + ' × ' + h);
  }
});

test('langue changée : aucun message ni « dernier message » ne reste dans l’ancienne ; la réponse de 🆘 à l’écran est redite', () => {
  const corps = main.match(/\$\('btn-langue'\)\.onclick = \(\) => \{\n([\s\S]*?)\n  \};/)[1];
  const jouer = classes => {
    const j = [], el = {}, toasts = { liste: classes.map(c => ({ c, langue: 'fr' })), querySelector: q => { assert.equal(q, '.quoi:not(.fin)'); return toasts.liste.find(x => x.c === 'quoi') || null; } };
    const $ = id => (id === 'toasts' ? toasts : el[id] ||= { textContent: 'phrase en français' });
    const m = { langue: 'fr' }, rien = () => {}, ui = { viderToasts: () => { toasts.liste.length = 0; }, toast: (texte, c) => { toasts.liste.push({ c, langue: texte }); $('m-dernier').textContent = texte; }, mission: () => j.push('mission'), majLeviers: rien, compact: {} };
    // le reste de la fonction (fenêtres à refaire) n'est pas l'objet de cet essai
    const debut = corps.slice(0, corps.indexOf('remplirMenu();'));
    const dpMsg = new Function('$', 'ui', 'setLang', 'lang', 'vue', 'modeVue', 'messageQuoi', 'evalu', 'let dpMsg = { m: "phrase en français" };' + debut + 'return dpMsg;')(
      $, ui, l => { m.langue = l; }, () => m.langue, rien, 'op', () => m.langue, { sc: { id: 's6' } });
    return { toasts: toasts.liste, dernier: $('m-dernier').textContent, dpMsg, j };
  };
  assert.deepEqual(jouer(['', 'alerte']), { toasts: [], dernier: '', dpMsg: null, j: ['mission'] });
  assert.deepEqual(jouer(['', 'quoi']), { toasts: [{ c: 'quoi', langue: 'en' }], dernier: 'en', dpMsg: null, j: ['mission'] });
  assert.deepEqual(jouer([]), { toasts: [], dernier: '', dpMsg: null, j: ['mission'] });
});
