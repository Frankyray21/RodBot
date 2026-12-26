/* Parcours de l'opérateur, écran par écran, avec le vrai app.js et sans navigateur :
   ce que les écrans disent (renderVals) et ce que font les boutons. */
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const lire = (f) => readFileSync(join(__dirname, '..', f), 'utf8');
const source = lire('app.js');

function harness({ lang = 'fr', donnees = {}, natif = false } = {}) {
  const storage = new Map(Object.entries({ rodbot_lang: lang, ...donnees }));
  const timers = new Map();
  const elements = { 'rb-annonce': { textContent: '' } };
  let id = 0;
  const context = vm.createContext({
    console, Date, navigator: { onLine: true },
    localStorage: {
      getItem: (k) => storage.get(k) ?? null,
      setItem: (k, v) => { storage.set(k, String(v)); },
      removeItem: (k) => { storage.delete(k); }
    },
    document: {
      hidden: false, readyState: 'loading', addEventListener() {},
      getElementById: (cle) => elements[cle] || null, querySelectorAll: () => [], querySelector: () => null
    },
    window: { addEventListener() {}, scrollTo() {}, ...(natif ? { Capacitor: { isNativePlatform: () => true } } : {}) },
    setTimeout(callback, ms) { timers.set(++id, { callback, ms }); return id; },
    clearTimeout(n) { timers.delete(n); },
    fetch: () => new Promise(() => {})
  });
  vm.runInContext(source, context, { filename: 'app.js' });
  vm.runInContext('fullRender=function(){}; softRender=function(){}; COMP=new Component({});', context);
  const classes = new Set();
  context.ROOT = { classList: { add: (c) => classes.add(c), remove: (c) => classes.delete(c) }, querySelector: () => null, querySelectorAll: () => [] };
  const app = context.COMP;
  return {
    app, context, storage, classes, elements,
    lireModule(i) { app.state.read = Object.fromEntries(app.M()[i].sections.map((_, s) => [i + '-' + s, 1])); app.state.activeId = i; },
    passer(ms) { for (const [n, t] of [...timers]) if (t.ms === ms) { timers.delete(n); t.callback(); } }
  };
}

test('la page du module annonce le vrai nombre de questions du quiz', () => {
  for (const lang of ['fr', 'en']) {
    const h = harness({ lang });
    for (let i = 0; i < h.app.M().length; i++) {
      h.lireModule(i); h.app.state.view = 'module';
      const annonce = h.app.renderVals().mod.quizLen;
      h.app.state.view = 'quiz';
      assert.equal(annonce, h.app.renderVals().quiz.total, `${lang} module ${i + 1}`);
    }
  }
});

test('avant l\'envoi, l\'attestation dit ce que le bouton va faire, jamais « envoyé »', () => {
  for (const [lang, attendu, interdit] of [['fr', /envoie/, /envoyé|gardé/], ['en', /sends/, /\bsent\b|kept/]]) {
    const h = harness({ lang });
    h.lireModule(2);
    Object.assign(h.app.state, { view: 'module', attempts: { 2: 80 } });
    const m = h.app.renderVals().modAtt;
    assert.equal(m.idle, true);
    assert.match(m.registryLine, attendu);
    assert.doesNotMatch(m.registryLine, interdit);
  }
});

test('mise à jour pendant une signature ou un texte : la recharge attend, puis se fait (RA-B16)', () => {
  const essai = (preparer) => {
    const h = harness();
    const e = { h, recharges: 0, cadre: true };
    h.context.location = { reload() { e.recharges++; } };
    h.context.sessionStorage = { setItem() {} };
    h.context.document.querySelector = (s) => (s === 'canvas.rb-sig' && e.cadre ? {} : null);
    h.lireModule(1);
    Object.assign(h.app.state, { view: 'quiz', graded: true });
    preparer(h);
    h.context.rechargerQuandLibre();
    return e;
  };
  const trait = () => [Array.from({ length: 12 }, (_, i) => ({ x: i, y: i }))];
  const secondes = (e, n) => { for (let i = 0; i < n; i++) e.h.passer(1000); return e.recharges; };
  // Rien en cours : tout de suite, comme avant. Un quiz commencé est repris après la recharge (rodbot_reprise_v1).
  assert.equal(essai(() => {}).recharges, 1);
  // Signature tracée : tant qu'elle n'est ni enregistrée ni abandonnée.
  let e = essai((h) => { h.app.sigStrokes = trait(); });
  assert.equal(secondes(e, 90), 0, 'signature effacée par la mise à jour');
  e.h.app.state.attSending = true; e.h.app._sigSent = e.h.app.sigStrokes; e.h.app.sigStrokes = [];
  assert.equal(secondes(e, 5), 0, 'envoi en cours');
  Object.assign(e.h.app.state, { attSending: false, attDone: true });
  assert.equal(secondes(e, 3), 1, 'enregistrée : une seule recharge');
  e = essai((h) => { h.app.sigStrokes = trait(); });
  e.cadre = false; e.h.app.state.view = 'home';
  assert.equal(secondes(e, 2), 1, 'écran quitté');
  // Signature tapée : aucun trait, mais la recharge l'effacerait autant.
  e = essai((h) => { h.app.state.name = 'Alice Tremblay'; h.app.sigTaper(); });
  assert.equal(secondes(e, 90), 0, 'signature tapée effacée par la mise à jour');
  e.h.app.sigClear();
  assert.equal(secondes(e, 2), 1, 'signature effacée par la personne');
  // Attestation finale enregistrée : son PDF a encore besoin de la signature.
  e = essai((h) => { Object.assign(h.app.state, { view: 'cert', attDone: true }); h.app._sigSent = trait(); });
  assert.equal(secondes(e, 60), 0, 'le PDF perdrait sa signature');
  e.h.app.state.view = 'home'; e.cadre = false;
  assert.equal(secondes(e, 2), 1);
  // Nom ou recherche en cours de frappe, puis avis sur une question.
  e = essai((h) => { h.context.document.activeElement = { tagName: 'INPUT' }; });
  assert.equal(secondes(e, 30), 0);
  e.h.context.document.activeElement = { tagName: 'BODY' };
  assert.equal(secondes(e, 2), 1);
  e = essai((h) => { Object.assign(h.app.state, { graded: false, qbCommentKey: '1-0', qbComment: 'pas clair' }); });
  assert.equal(secondes(e, 30), 0);
  e.h.app.state.qbCommentKey = null;
  assert.equal(secondes(e, 2), 1);
  assert.match(source, /addEventListener\('controllerchange', function \(\) \{\s*if \(!__hadController \|\| __reloaded\) return; __reloaded = true;\s*rechargerQuandLibre\(\);/);
});

test('carte « Hors ligne » : place qui manque, dite en clair avec quoi faire et un bouton (RA-F08)', async () => {
  for (const [lang, titre, quoi, bouton] of [
    ['fr', 'Pas assez de place sur l\'appareil', /environ 120 Mo\. Effacez des photos, des vidéos ou des applications\. Touchez ensuite « Réessayer »\./, 'Réessayer'],
    ['en', 'Not enough space on the device', /about 120 MB\. Delete photos, videos or apps\. Then tap "Try again"\./, 'Try again']]) {
    const h = harness({ lang });
    const carte = () => h.app.renderVals().dl;
    h.context.dlMaj({ type: 'PRECACHE_ETAT', prets: 67, total: 400, enCours: false, plein: true });
    assert.deepEqual([carte().titre, carte().bouton, carte().aFaire, carte().count, carte().picto], [titre, bouton, true, '67 / 400', '⚠️']);
    assert.match(carte().detail, quoi);
    // Sans réseau : pas de bouton, donc aucune phrase qui y renvoie.
    h.context.navigator.onLine = false;
    assert.equal(carte().aFaire, false);
    assert.equal(carte().titre, titre);
    assert.doesNotMatch(carte().detail, /Réessayer|Try again/);
    h.context.navigator.onLine = true;
    // « Réessayer » : le téléchargement repart. Le cas normal ne change pas.
    carte().relancer();
    assert.equal(carte().enCours, true);
    assert.equal(carte().aFaire, false);
    h.context.dlMaj({ prets: 70, total: 400, enCours: false });
    assert.equal(carte().titre, lang === 'fr' ? 'Contenu à télécharger' : 'Content to download');
    assert.equal(carte().bouton, lang === 'fr' ? 'Tout télécharger ↓' : 'Download everything ↓');
    h.context.dlMaj({ prets: 400, total: 400, enCours: false });
    assert.equal(carte().pret, true);
  }
  const html = lire('index.html');
  assert.equal(html.split('>{{ dl.bouton }}</button>').length - 1, 2);
});

test('en anglais, les textes d’installation n’ont pas de guillemets français', () => {
  const { app } = harness({ lang: 'en' }), dits = [];
  const prendre = (v) => { if (typeof v === 'string') dits.push(v); else if (Array.isArray(v)) v.forEach(prendre); else if (v && typeof v === 'object') Object.values(v).forEach(prendre); };
  prendre(app.renderVals().apk); prendre(app.renderVals().dl);
  assert.ok(dits.some((x) => /unknown sources/.test(x)) && dits.length > 20, 'textes lus : ' + dits.length);
  for (const x of dits) assert.doesNotMatch(x, /[«»]/, x);
});

test('installation refusée à la première visite : la carte offre de réessayer, et « Réessayer » redemande le service worker (RA-F08)', async () => {
  const h = harness();
  const vider = async () => { for (let i = 0; i < 4; i++) await new Promise((ok) => setImmediate(ok)); };
  const inscriptions = [], surEtat = [];
  const essai = { refuse: false };
  h.context.navigator.serviceWorker = {
    ready: new Promise(() => {}), getRegistration: async () => undefined,
    register: async (u) => { inscriptions.push(u); if (essai.refuse) throw new TypeError('réseau'); const w = { state: 'installing', addEventListener: (_, f) => surEtat.push([w, f]) }; return { active: null, installing: w }; }
  };
  const carte = () => h.app.renderVals().dl;
  h.context.dlDemander(); await vider();
  assert.deepEqual(inscriptions, ['sw.js']);
  assert.equal(carte().titre, 'Vérification du contenu…');
  const refuser = () => { const [w, f] = surEtat.pop(); w.state = 'redundant'; f(); };
  refuser();
  assert.deepEqual([carte().titre, carte().aFaire, carte().count], ['Contenu à télécharger', true, '…']);
  carte().relancer(); await vider();
  assert.equal(inscriptions.length, 2, 'le service worker est redemandé');
  assert.equal(carte().enCours, true);
  // Le motif arrive (place) : il n'est pas remplacé par le message général.
  h.context.dlMaj({ prets: 0, total: 400, enCours: false, plein: true });
  refuser();
  assert.equal(carte().titre, 'Pas assez de place sur l\'appareil');
  essai.refuse = true;
  carte().relancer(); await vider();
  assert.equal(carte().aFaire, true, 'inscription impossible : le bouton revient');
});

test('double toucher sur « Question suivante » : l\'écran attend une demi-seconde', () => {
  const h = harness();
  h.lireModule(1);
  h.app.state.view = 'quiz';
  h.app.quizPickOne(0);
  h.app.quizNext();
  assert.equal(h.app.state.qIdx, 1);
  assert.ok(h.classes.has('rb-repos'));
  h.passer(500);
  assert.ok(!h.classes.has('rb-repos'));
  assert.match(lire('interface.css'), /\.rb-repos\s*\{\s*pointer-events:\s*none/);
});

test('voyant ambre en anglais : aucun mot français', () => {
  const fr = harness().app.renderVals();
  assert.deepEqual([...fr.simModes].map((m) => m.name),
    ['VEILLE', 'RALENTI', 'STABILISATEURS', 'DIRECT', 'LINÉAIRE', 'TRAJECTOIRE', 'LOCAL']);
  const h = harness({ lang: 'en' });
  // Noms des modes dans les leçons anglaises et le manuel anglais (p.47 et 51).
  assert.deepEqual([...h.app.renderVals().simModes].map((m) => m.name),
    ['STANDBY', 'CRAWL', 'JACKS', 'DIRECT', 'LINEAR', 'PATH', 'LOCAL']);
  for (const m of h.app.renderVals().simModes) {
    m.pick();
    const v = h.app.renderVals();
    assert.equal(v.simModeName, m.name);
    assert.equal([...v.simModes].filter((x) => x.on).length, 1);
    const etats = m.name === 'LOCAL' ? ['LEVERS ACTIVE'] : ['OPEN', 'CLOSED'];
    assert.ok(etats.includes(v.valveTracks) && etats.includes(v.valveMast), m.name);
  }
});

test('voyant éteint, panneau en LOCAL : l’écran dit que les leviers bougent encore la machine, jamais « FERMÉE » (OM FR p.50, EN p.47)', () => {
  for (const [lang, texte, valve] of [['fr', /Les leviers manuels font encore bouger la machine.*NE FONCTIONNE PAS/, 'LEVIERS ACTIFS'], ['en', /The manual levers still move the machine.*DOES NOT WORK/, 'LEVERS ACTIVE']]) {
    const h = harness({ lang });
    [...h.app.renderVals().simModes].find((m) => m.name === 'LOCAL').pick();
    const v = h.app.renderVals();
    assert.match(v.simModeDesc, texte); assert.equal(v.beaconState, 'off');
    assert.deepEqual([v.valveTracks, v.valveMast], [valve, valve]);
  }
});

test('quiz au lecteur d\'écran : la réponse choisie et la rétroaction se lisent', () => {
  for (const [lang, bon, mauvais] of [['fr', /Bonne réponse/, /Réponse incorrecte/], ['en', /Correct answer/, /Incorrect answer/]]) {
    const h = harness({ lang });
    h.lireModule(1);
    h.app.state.view = 'quiz';
    const q = h.app.quizFor(1)[0];
    for (const [choix, dit] of [[q.correct, bon], [(q.correct + 1) % q.options.length, mauvais]]) {
      Object.assign(h.app.state, { qSel: null, qChecked: false });
      assert.deepEqual([...h.app.renderVals().quiz.options].map((o) => o.choisi), [...q.options].map(() => false));
      h.app.quizPickOne(choix);
      h.passer(80);
      assert.match(h.elements['rb-annonce'].textContent, dit);
      assert.ok(h.elements['rb-annonce'].textContent.includes(h.app.quizAnswerText(q)));
      assert.deepEqual([...h.app.renderVals().quiz.options].map((o) => o.choisi), [...q.options].map((_, i) => i === choix));
    }
  }
  const html = lire('index.html');
  assert.equal(html.split('onClick="{{ o.pick }}" aria-pressed="{{ o.choisi }}"').length - 1, 2);
  assert.match(html, /<div id="app"><\/div>\s*<div id="rb-annonce" class="sr-only" role="status" aria-live="polite"><\/div>/);
});

test('mémoire de l\'appareil pleine : l\'app le dit, puis se tait quand elle garde de nouveau', () => {
  for (const [lang, dit] of [['fr', /ne garde plus vos modules/], ['en', /no longer saves your modules/]]) {
    const h = harness({ lang });
    assert.equal(h.app.renderVals().nonGarde, '');
    const ecrire = h.context.localStorage.setItem;
    h.context.localStorage.setItem = () => { throw new Error('QuotaExceededError'); };
    h.app.setState({ read: { '0-0': 1 } }, () => h.app.persist());
    h.app.persist();
    h.passer(80);
    assert.match(h.app.renderVals().nonGarde, dit);
    assert.match(h.elements['rb-annonce'].textContent, dit);
    h.context.localStorage.setItem = ecrire;
    h.app.persist();
    assert.equal(h.app.renderVals().nonGarde, '');
    assert.deepEqual(JSON.parse(h.storage.get('rodbot_formation_v3')).read, { '0-0': 1 });
  }
  assert.equal(lire('index.html').split('class="rb-nongarde">{{ nonGarde }}<').length - 1, 2);
});

test('les chapitres du manuel se lisent en mots : « Chapitre 1 », « Chapitres 3 à 5 »', () => {
  for (const [lang, un, plusieurs, liens] of [['fr', 'Chapitre', 'Chapitres', / (à|et) /], ['en', 'Chapter', 'Chapters', / (to|and) /]]) {
    const { app } = harness({ lang });
    app.M().forEach((m) => {
      const nombres = m.chapters.match(/\d+(\.\d+)?/g);
      assert.ok(m.chapters.startsWith((nombres.length > 1 ? plusieurs : un) + ' '), m.chapters);
      if (nombres.length > 1) assert.match(m.chapters, liens);
      assert.ok(!/ : | · /.test(m.chapters), m.chapters);
    });
    assert.equal(app.M().map((m) => m.chapters.match(/\d+(\.\d+)?/g).join('-')).join(' '), '1 2 3-5 6-10 7-9 11.1-11.5 11.6-11.7 12-13');
  }
  assert.ok(!/CHAPITRES|CHAPTERS/.test(lire('index.html')), 'le mot vient du module, au singulier ou au pluriel');
});

/* La vraie recherche, dans les vraies leçons : rend les numéros de leçon, le meilleur résultat d'abord. */
const chercher = (lang) => { const { searchLessons, phrases } = require('../interface.js'), { app } = harness({ lang }), memo = {};
  const contenu = (mi, si) => (memo[mi + '-' + si] ||= phrases([...app.lessonPhrases(mi, si)]));
  return (mot) => searchLessons(app.M(), mot, (p) => p, contenu).map((r) => `${r.module + 1}.${r.lesson + 1}`); };

test('la recherche comprend « panne », « réarmer », « coincée », « JS 1 » et une phrase entière', () => {
  const fr = chercher('fr'), en = chercher('en');
  // Le premier résultat est la bonne leçon ; « panneau » ne passe pas avant le dépannage.
  for (const [mot, lecon] of [['panne', '8.1'], ['pannes', '8.1'], ['réarmer', '3.3'], ['remorquer', '8.8'], ['estop', '2.4'], ['e-stop', '2.4'], ['panneau', '3.4']]) assert.equal(fr(mot)[0], lecon, mot);
  assert.ok(!fr('panne').slice(0, 5).includes('3.4'));
  assert.ok(fr('coincée').includes('8.6'));
  assert.deepEqual(fr('JS 1'), fr('js1')); assert.ok(fr('JS 1').includes('4.7'));
  assert.ok(fr('quoi faire si le robot ne bouge plus').slice(0, 3).includes('8.1'), 'le guide de dépannage est en tête');
  assert.ok(!fr('eau').includes('3.4'), '« eau » n\'est pas « panneau », même dans un titre');
  for (const [mot, lecon] of [['breakdown', '8.1'], ['stuck', '8.6'], ['tow', '8.8'], ['reset', '3.3'], ['e-stop', '2.4']]) assert.equal(en(mot)[0], lecon, mot);
  assert.ok(en('my robot does not move').length > 0);
});

test('la recherche trouve les étiquettes de la vraie télécommande : MAG, PTS AUTO, COMMENCER (photo OM p.21)', () => {
  for (const lang of ['fr', 'en']) {
    const trouve = chercher(lang);
    assert.equal(trouve('MAG')[0], '7.6', lang); assert.equal(trouve('PTS AUTO')[0], '7.3', lang);
    for (const lecon of ['4.2', '4.9', '6.3']) assert.ok(trouve('COMMENCER').includes(lecon), lang + ' ' + lecon);
  }
});

test('la recherche comprend les mots de tous les jours : batterie morte, joystick, mot de passe, tige échappée, « ne répond plus »', () => {
  const fr = chercher('fr'), en = chercher('en');
  for (const [q, lecon] of [['batterie morte', '4.9'], ['la batterie est vide', '4.9'], ['batterie déchargée', '4.9'], ['recharger la batterie', '4.9'], ['joystick', '4.7'], ['la télécommande ne répond plus', '8.1'], ['mouvement non commandé', '6.1'],
    ['lever le mât', '3.1'], ['lever la machine', '8.8'], ['tige échappée', '7.1'], ['appairer', '4.2'], ['jumeler', '4.1']]) assert.equal(fr(q)[0], lecon, q);
  for (const [q, lecon] of [['dead battery', '4.9'], ['recharge', '4.9'], ['remote not responding', '8.1'], ['uncommanded movement', '6.1'], ['lift the arm', '3.1'], ['raise the mast', '3.1'],
    ['lifting the machine', '8.8'], ['dropped rod', '7.1'], ['rod stuck', '7.1'], ['status column', '5.2'], ['wait point', '7.3']]) assert.equal(en(q)[0], lecon, q);
  // La limite de pente (1.5) sort avec les mots du quiz et du terrain, pas seulement avec « grade ».
  for (const q of ['slope', 'ramp', 'grade', 'slope with full bin']) assert.ok(en(q).includes('1.5'), q); for (const q of ['pente', 'rampe', 'pente bac plein']) assert.ok(fr(q).slice(0, 2).includes('1.5'), q);
  assert.equal(en('ramp')[0], '1.5'); assert.equal(fr('rampe').at(-1), '6.2');   // « rampe » est aussi un réglage de technicien (6.2) : en dernier
  // Le mot de passe : les leçons qui disent à qui revient la connexion administrateur, et rien d'autre.
  assert.deepEqual(fr('mot de passe'), ['5.1', '5.6', '8.9']); assert.deepEqual(en('password'), ['5.1', '5.6', '8.9']);
  // Sans fausse piste : « enlever » n'est plus la première réponse à « lever », ni « corresponding » à « responding ».
  assert.notEqual(fr('lever')[0], '5.6'); assert.notEqual(en('the remote does not respond')[0], '5.4');
});

test('un mot mal écrit trouve quand même sa leçon ; un mot hors sujet ne trouve rien', () => {
  const fr = chercher('fr'), en = chercher('en');
  for (const [faute, mot] of [['télécomande', 'télécommande'], ['telecomende', 'télécommande'], ['grapin', 'grappin'], ['baterie', 'batterie'], ['hydrolique', 'hydraulique'], ['stabilizateur', 'stabilisateur'],
    ['pante', 'pente'], ['gyrofare', 'gyrophare'], ['boyeaux', 'boyau'], ['arret durgence', "arrêt d'urgence"], ['urjence', 'urgence']]) { assert.ok(fr(mot).length, mot); assert.deepEqual(fr(faute), fr(mot), faute); }
  for (const [faute, mot] of [['batery', 'battery'], ['hydrolic', 'hydraulic'], ['griper', 'gripper'], ['joystik', 'joystick'], ['emergancy stop', 'emergency stop']]) { assert.ok(en(mot).length, mot); assert.deepEqual(en(faute), en(mot), faute); }
  // « papier » n'est pas « panier », « superviseur » n'est pas « supérieur », « shirt » n'est pas « shift ».
  for (const mot of ['papier', 'superviseur', 'vapeur', 'électricien', 'caméra', 'casque', 'salaire', 'absence']) assert.deepEqual(fr(mot), [], mot);
  for (const mot of ['shirt', 'market', 'mountain', 'electrician', 'camera', 'helmet', 'supervisor']) assert.deepEqual(en(mot), [], mot);
});

test('les phrases de sécurité de la formation et du simulateur ouvrent la bonne leçon : mât qui bouge seul (6.1), personne dans la zone (7.5)', () => {
  const fr = chercher('fr'), en = chercher('en');
  for (const q of ['Le mât bouge tout seul ?', 'le bras bouge tout seul', 'la machine bouge toute seule']) assert.equal(fr(q)[0], '6.1', q);
  for (const q of ['The arm moves by itself?', 'the mast moves by itself']) assert.equal(en(q)[0], '6.1', q);
  for (const q of ['personne dans la zone', "quelqu'un dans la zone", 'travailleur dans la zone', 'gens dans la zone']) assert.equal(fr(q)[0], '7.5', q);
  for (const q of ['nobody in the zone', 'someone in the work area']) assert.equal(en(q)[0], '7.5', q);
  assert.ok(en('person in the zone').slice(0, 2).includes('7.5'));
  assert.ok(fr('quoi faire si le robot ne bouge plus').slice(0, 2).includes('8.1'), 'une machine qui ne bouge plus : le dépannage reste en tête');
});

test('« injection », « laver », « imprévisible » et « outrigger » trouvent leur leçon, même si elle emploie un mot voisin', () => {
  const fr = chercher('fr'), en = chercher('en');
  for (const [q, lecon] of [['injection', '2.3'], ['laver la machine', '8.2'], ['mouvement inattendu', '7.5'], ['mouvement inattendu', '8.1'], ['mouvement imprévisible', '8.1']]) assert.ok(fr(q).includes(lecon), q + ' → ' + fr(q));
  for (const [q, lecon] of [['oil injection', '2.3'], ['wash', '8.3'], ['unexpected movement', '8.1'], ['unpredictable', '8.1'], ['outriggers', '6.4']]) assert.ok(en(q).includes(lecon), q + ' → ' + en(q));
});

test('la recherche trouve les mots du terrain dans les vraies leçons, jamais dans les quiz', () => {
  const { searchLessons, phrases } = require('../interface.js');
  for (const [lang, mots] of [
    ['fr', ['pente', 'stabilisateur', 'aimant', 'huile', 'zone', 'fuite', 'klaxon', 'boyau', 'pince', 'pile']],
    ['en', ['tracks', 'stabilizer', 'hose', 'slope', 'leak', 'horn', 'magnet', 'boom']]
  ]) {
    const { app } = harness({ lang });
    const contenu = (mi, si) => phrases([...app.lessonPhrases(mi, si)]);
    for (const mot of mots) assert.ok(searchLessons(app.M(), mot, (p) => p, contenu).length > 0, `${lang} : ${mot}`);
    app.M().forEach((m, mi) => m.sections.forEach((_, si) => {
      const texte = [...app.lessonPhrases(mi, si)].join('\n');
      for (const q of app.quizFor(mi)) assert.ok(!texte.includes(q.text), `question du quiz dans la recherche : ${q.text}`);
    }));
  }
});

test('signature au clavier : le nom tapé signe, et le PDF le dit', () => {
  for (const [lang, mention, bouton, manque] of [
    ['fr', 'Signé au clavier : ', '⌨️ Je signe en tapant mon nom', 'Signature obligatoire : signez dans le cadre, ou choisissez « Je signe en tapant mon nom ».'],
    ['en', 'Signed by keyboard: ', '⌨️ I sign by typing my name', 'Signature required: sign in the box, or choose « I sign by typing my name ».']]) {
    const h = harness({ lang });
    const { app } = h, dit = () => { h.passer(80); return h.elements['rb-annonce'].textContent; };
    const window = {};
    new Function('window', lire('pdf.js'))(window);
    h.lireModule(2);
    Object.assign(app.state, { view: 'module', attempts: { 2: 80 } });
    assert.deepEqual([app.renderVals().sig.clavier, app.renderVals().sig.taperLabel], [true, bouton]);
    app.sigTaper();                                      // sans nom : refusé, et dit à voix haute
    assert.equal(app.sigEmpty(), true);
    assert.notEqual(app.state.attError, '');
    assert.equal(dit(), app.state.attError);
    app.state.name = 'Alice Tremblay';
    // Sans signature, le module, l'attestation finale et le PDF nomment tous le bouton, à l'écran et à voix haute.
    for (const [envoi, champ] of [[app.submitModuleAttestation, 'attError'], [app.submitAttestation, 'attError'], [app.downloadCertPdf, 'pdfError']]) {
      app.state[champ] = ''; envoi();
      assert.deepEqual([app.state[champ], dit()], [manque, manque]);
    }
    app.renderVals().sig.taper();
    assert.equal(app.sigEmpty(), false);
    assert.equal(app.state.attError, '');
    assert.equal(dit(), mention + 'Alice Tremblay');
    // Un doigt qui frôle le cadre n'efface pas le nom ; un vrai tracé le remplace.
    const ecoutes = {}, cadre = { width: 600, height: 200, setPointerCapture() {}, setAttribute(k, v) { this[k] = v; }, addEventListener: (t, f) => { ecoutes[t] = f; },
      getBoundingClientRect: () => ({ left: 0, top: 0, width: 300, height: 100 }), getContext: () => new Proxy({ measureText: () => ({ width: 0 }) }, { get: (c, k) => c[k] || (() => {}), set: () => true }) };
    app.sigWire(cadre);
    assert.equal(cadre['aria-label'], mention + 'Alice Tremblay');
    const tracer = (n) => { ecoutes.pointerdown({ preventDefault() {}, clientX: 1, clientY: 1 }); for (let i = 1; i < n; i++) ecoutes.pointermove({ preventDefault() {}, clientX: i, clientY: i }); ecoutes.pointerup(); };
    tracer(3);
    assert.equal(cadre['aria-label'], mention + 'Alice Tremblay');
    const pdf = Buffer.from(window.RodbotPdf.attestation(app.certPdfPayload())).toString('latin1');
    assert.ok(pdf.includes(app.sigMention().replace('é', '\\351')), 'mention sur le PDF');
    tracer(12);
    assert.deepEqual([app.sigStrokes.texte, app.sigEmpty()], [undefined, false]);
    app.sigClear();
    assert.equal(app.sigEmpty(), true);
    app.sigStrokes = [[{ x: 1, y: 1 }]];                 // un simple tapotement ne signe toujours pas
    assert.equal(app.sigEmpty(), true);
    // Enregistrée : le cadre garde la signature envoyée, celle du PDF, jusqu'à « Effacer ».
    app.sigTaper(); app._sigSent = app.sigStrokes; app.sigStrokes = []; app.state.attDone = true;
    app.sigPaint(cadre); assert.equal(cadre['aria-label'], mention + 'Alice Tremblay');
    app.sigClear(); app.sigPaint(cadre); assert.match(cadre['aria-label'], /vide|empty/); assert.equal(app.sigPdfEmpty(), true);
    // La personne suivante ne trouve ni signature ni nom, même dans la zone lue à voix haute.
    app.sigTaper(); dit();
    app._sigSent = app.sigStrokes; app.oublierPersonne();
    assert.deepEqual([app.sigPdfEmpty(), dit()], [true, '']);
  }
  assert.equal(lire('index.html').split('<sc-if value="{{ sig.clavier }}" hint-placeholder-val="{{ false }}"><button type="button" class="rb-sig-clavier" onClick="{{ sig.taper }}"').length - 1, 6);
});

test('attestation finale : le PDF porte la signature donnée dans ce cadre, jamais celle d’un module (RA-B19)', () => {
  for (const [lang, obligatoire, pourPdf] of [['fr', 'SIGNATURE (OBLIGATOIRE)', 'SIGNATURE (SEULEMENT POUR LE PDF)'], ['en', 'SIGNATURE (REQUIRED)', 'SIGNATURE (ONLY FOR THE PDF)']]) {
    const ouvrir = (donnees) => {
      const h = harness({ lang, donnees }), app = h.app, pdf = [];
      h.context.RodbotPdf = { attestation: (d) => d }; h.context.requestAnimationFrame = () => {};
      app.pdfSave = (d) => { pdf.push(d.strokes.texte || d.strokes); };
      app.sigDataUrl = () => 'data:image/png;base64,AAAA';
      app.state.completed = Object.fromEntries(app.M().map((_, i) => [i, { score: 100 }]));
      app.state.name = 'Alice Tremblay';
      return { h, app, pdf, telecharger: () => { const n = pdf.length; app.downloadCertPdf(); return pdf.length > n ? pdf.at(-1) : app.state.pdfError; }, sig: () => { const { label, etat } = app.renderVals().sig; return [label, etat]; } };
    };
    const signerModule = ({ h, app }, m) => {
      app.openModule(m); app.state.attempts = { [m]: 100 }; app.sigTaper(); app.sigStrokes.texte = 'module ' + m;
      h.context.navigator.onLine = false; app.submitModuleAttestation(); assert.equal(app.state.attDone, true);
    };
    let e = ouvrir(), { app } = e; const manque = app.sigManque();
    signerModule(e, 7);
    assert.deepEqual(e.sig(), ['SIGNATURE', 'rb-sig-figee'], 'envoyée : plus rien à effacer');
    app.ouvrirCert();
    assert.deepEqual(e.sig(), [obligatoire, '']);
    assert.equal(e.telecharger(), manque, 'signature du module 8 reprise sur un cadre vide');
    app.sigTaper(); assert.equal(e.telecharger(), 'Alice Tremblay');
    // Enregistrée : le cadre ne change plus, et sa signature reste pour le PDF, même après un détour.
    app.submitAttestation(); assert.equal(app.state.attDone, true);
    assert.deepEqual(e.sig(), ['SIGNATURE', 'rb-sig-figee']);
    const ecoutes = {}; app.sigPaint = () => {}; app.sigWire({ addEventListener: (t, f) => { ecoutes[t] = f; } });
    ecoutes.pointerdown({ preventDefault() { assert.fail('tracé par-dessus une signature envoyée'); } });
    app.goHome(); app.ouvrirCert(); assert.equal(e.telecharger(), 'Alice Tremblay');
    // De l'attestation finale à une leçon du module 8 : ni sa signature, ni son « enregistrée ».
    app.openLesson(7, 0); assert.deepEqual([app.state.attDone, app.sigEmpty()], [false, true]);
    // Un autre module signé ensuite, ou l'app rouverte : rien à refaire, mais le PDF demande une signature.
    signerModule(e, 2); app.ouvrirCert();
    for (const x of [e, ouvrir(Object.fromEntries(e.h.storage))]) {
      x.app.ouvrirCert(); assert.equal(x.app.state.attDone, true);
      assert.deepEqual(x.sig(), [pourPdf, '']); assert.equal(x.telecharger(), manque);
      x.app.sigTaper(); assert.equal(x.telecharger(), 'Alice Tremblay');
    }
    // Pendant l'envoi, « Effacer » ne peut pas vider ce qui part ; envoi refusé : le cadre redevient libre.
    e = ouvrir(); e.app.ouvrirCert(); e.app.sigTaper(); e.app.submitAttestation();
    assert.equal(e.app.state.attSending, true); assert.equal(e.sig()[1], 'rb-sig-figee');
    e.app.refuser('x', { attSending: false }); assert.deepEqual(e.sig(), [obligatoire, '']);
  }
  const html = lire('index.html');
  assert.equal(html.split('<div class="{{ sig.etat }}"').length - 1, 6, 'les six cadres');
  assert.match(lire('interface.css'), /\.rb-sig-figee button \{ visibility: hidden; \}/);
});

test('quiz recommencé : le nouveau résultat attend une nouvelle signature', () => {
  const h = harness(), app = h.app;
  h.lireModule(2); app.state.name = 'Alice Tremblay';
  const finir = () => { const quiz = app.quizFor(2); Object.assign(app.state, { view: 'quiz', graded: false, qIdx: quiz.length - 1, qResults: quiz.map(() => true) }); app.quizNext(); assert.equal(app.state.graded, true); };
  finir(); app.sigTaper(); app.retryQuiz(); finir();
  assert.equal(app.sigEmpty(), true, 'signature de l’essai d’avant, pas encore envoyée');
  app.sigTaper(); app._sigSent = app.sigStrokes; app.sigStrokes = []; app.state.attDone = true;
  app.retryQuiz(); finir();
  assert.deepEqual([app.sigPdfEmpty(), app.state.attDone], [true, false]);
});

test('l’attestation cite le manuel de sa langue : OM 10667 en français, OM 10631 en anglais, à l’écran comme dans le PDF (RA-D19)', () => {
  const html = lire('index.html');
  const milieu = html.indexOf('OPERATOR\'S MANUAL OM 10631');   // pied de l'accueil anglais : tout ce qui suit est en anglais
  assert.ok(milieu > 0);
  const ecran = { fr: html.slice(html.indexOf('</head>'), milieu), en: html.slice(milieu) };
  for (const [lang, om, autre] of [['fr', 'OM 10667', 'OM 10631'], ['en', 'OM 10631', 'OM 10667']]) {
    const { app } = harness({ lang });
    app.state.completed = Object.fromEntries(app.M().map((_, i) => [i, { score: 100 }]));
    Object.assign(app.state, { view: 'cert', name: 'Alice Tremblay' });
    const window = {};
    new Function('window', lire('pdf.js'))(window);
    const d = app.certPdfPayload();
    assert.equal(d.labels.ref, om + ' · R0 · BM260024');
    assert.ok(d.phrase.includes(om) && !JSON.stringify(d).includes(autre), lang);
    const pdf = Buffer.from(window.RodbotPdf.attestation(d)).toString('latin1');
    assert.ok(pdf.includes(om) && !pdf.includes(autre), 'PDF ' + lang);
    // Le même numéro sur l'attestation à l'écran, et aucun renvoi au manuel de l'autre langue dans cette moitié de la page.
    assert.ok(ecran[lang].includes(`>${om} · R0 · BM260024</div>`), 'écran ' + lang);
    if (lang === 'en') assert.ok(!ecran.en.includes(autre));
  }
});

test('attestation finale : des leçons lues sur un autre appareil ne deviennent pas « 0 lue »', () => {
  for (const [lang, ailleurs, note] of [['fr', 'ailleurs*', /autre appareil/], ['en', 'elsewhere*', /another device/]]) {
    const { app } = harness({ lang });
    const total = app.M().reduce((n, m) => n + m.sections.length, 0);
    app.state.completed = Object.fromEntries(app.M().map((_, i) => [i, { score: 100 }]));
    let d = app.certPdfPayload();                                   // tout vient du registre
    assert.ok([...d.modules].every((m) => m.lues === ailleurs && m.lecture === '*'));
    assert.doesNotMatch([...d.cles].map((c) => c.v).join('|'), /^0 \/|\|0 \/|\|0 s/);
    assert.match(d.notes[0], note);
    app.state.read = Object.fromEntries(app.M().flatMap((m, i) => m.sections.map((_, s) => [i + '-' + s, 1])));
    d = app.certPdfPayload();                                       // tout a été lu ici
    assert.equal(d.cles[2].v, total + ' / ' + total);
    assert.doesNotMatch(d.notes[0], note);
    app.state.view = 'cert';
    // La date à l'écran suit la langue, comme celle du PDF.
    assert.equal(app.renderVals().certDate, new Date().toLocaleDateString(lang === 'en' ? 'en-CA' : 'fr-FR', { day: 'numeric', month: 'long', year: 'numeric' }));
  }
});

test('page du manuel : lisible à l\'ouverture, se déplace et change de taille, au doigt et au clavier', () => {
  const h = harness();
  const zone = { clientWidth: 340, clientHeight: 520, scrollLeft: 0, scrollTop: 0, addEventListener() {} };
  let largeur = 640;                       // max(100%, 640px) sur un téléphone de 360 px
  const page = { style: { set width(v) { largeur = parseFloat(v); } }, getBoundingClientRect: () => ({ width: largeur, height: largeur * 22 / 17 }) };
  Object.defineProperty(zone, 'scrollWidth', { get: () => Math.max(zone.clientWidth, largeur + 20) });
  Object.defineProperty(zone, 'scrollHeight', { get: () => Math.max(zone.clientHeight, largeur * 22 / 17 + 20) });
  zone.querySelector = () => page;
  h.context.ROOT.querySelector = (s) => s === '[data-rb-manual-zone]' ? zone : null;

  h.app.openManual(22); h.app.cadrerManuel();
  assert.equal(h.app.renderVals().manual.w, 'max(100%, 640px)');
  assert.ok(12 * 640 / 612 >= 12, 'texte de 12 points lisible');
  assert.ok(zone.scrollLeft > 0, 'la marge blanche est passée');

  const touche = (key) => h.app.toucheManuel({ key });
  assert.equal(touche('ArrowDown'), true); assert.equal(zone.scrollTop, 90);
  assert.equal(touche('ArrowRight'), true, 'la page glisse d\'abord');
  h.app.renderVals().manual.plus();
  assert.equal(largeur, 896);
  assert.equal(h.app.renderVals().manual.w, '896px', 'la taille choisie survit à un nouveau rendu');
  for (let i = 0; i < 9; i++) touche('-');
  assert.equal(largeur, 320, '« − » s\'arrête quand toute la page est visible');
  zone.scrollLeft = 0;
  assert.equal(touche('ArrowRight'), false, 'plus rien à faire glisser : la flèche change de page');
  h.app.openManual(23);
  assert.equal(h.app.renderVals().manual.w, 'max(100%, 640px)', 'une autre figure s\'ouvre en taille lisible');

  const html = lire('index.html');
  assert.equal(html.split('data-rb-manual-zone').length - 1, 2);
  for (const b of ['{{ manual.plus }}', '{{ manual.moins }}']) assert.equal(html.split(b).length - 1, 2, b + ' en français et en anglais');
});

test('après un quiz, les questions ratées mènent à la leçon et à la page, sans donner la réponse', () => {
  for (const lang of ['fr', 'en']) {
    const h = harness({ lang });
    for (let i = 0; i < 8; i++) {
      h.lireModule(i);
      const quiz = h.app.quizFor(i);
      Object.assign(h.app.state, { view: 'quiz', graded: true, lastScore: 20, qResults: quiz.map((_, k) => k === 1) });
      const r = h.app.renderVals().result;
      assert.equal(r.aRelire, true);
      assert.equal(r.ratees.length, quiz.length - 1, `${lang} module ${i + 1}`);
      r.ratees.forEach((x) => {
        assert.match(x.lecon, lang === 'fr' ? /^Leçon \d\.\d+$/ : /^Lesson \d\.\d+$/);
        assert.ok(x.page >= 1 && x.page <= h.app.manualTotal());
        assert.deepEqual(Object.keys(x).sort(), ['aLecon', 'aPage', 'lecon', 'lire', 'ouvrir', 'page', 'texte'], 'ni réponse, ni rétroaction');
      });
      h.app.state.qResults = quiz.map(() => true); h.app.state.lastScore = 100;
      assert.equal(h.app.renderVals().result.aRelire, false);
    }
    // Page 60 (point FOREUSE) : la leçon des points de trajectoire. Page 12 : elle est dans le module 2.
    assert.deepEqual({ ...h.app.leconPour(6, 60) }, { mi: 6, si: 2, p: h.app.M()[6].sections[2].page });
    assert.equal(h.app.leconPour(2, 12).mi, 1);
  }
  const html = lire('index.html');
  assert.equal(html.split('{{ result.ratees }}').length - 1, 2);
});

/* Répond à tout le quiz affiché ; juste(q, i) dit s'il faut répondre juste à la question du module n° i. Rend ce qui était à l'écran. */
function repondre(app, juste) {
  const vus = [];
  for (let n = app.renderVals().quiz.total; n; n--) {
    const affichee = app.quizAffiche()[app.state.qIdx], ecran = app.renderVals().quiz, i = app.rangQuestion();
    vus.push({ i, type: affichee.type, texte: ecran.text, choix: [...ecran.options].map((o) => o.text), correct: JSON.parse(JSON.stringify(affichee.correct)) });
    const bon = juste(i);
    if (Array.isArray(affichee.correct)) { (bon ? affichee.correct : [...affichee.correct].reverse().slice(affichee.type === 'multi' ? 1 : 0)).forEach((k) => app.quizToggle(k)); app.quizCheck(); }
    else app.quizPickOne(bon ? affichee.correct : (affichee.correct + 1) % affichee.options.length);
    app.quizNext();
  }
  return vus;
}

test('quiz recommencé : mêmes questions, autre ordre, et la bonne réponse suit son choix', () => {
  for (const lang of ['fr', 'en']) for (let m = 0; m < 8; m++) {
    const h = harness({ lang }), { app } = h, banque = JSON.parse(JSON.stringify(app.quizFor(m)));
    h.lireModule(m); app.confirmQuiz();
    let avant = repondre(app, () => false);
    assert.deepEqual(avant.map((v) => v.i), [0, 1, 2, 3, 4], 'premier essai : ordre du module');
    assert.deepEqual(avant.map((v) => v.choix), banque.map((q) => q.options));
    for (let essai = 0; essai < 6; essai++) {
      app.retryQuiz();
      const ratee = essai % 5, vus = repondre(app, (i) => i !== ratee);
      assert.notDeepEqual(vus.map((v) => v.i), avant.map((v) => v.i), 'questions dans un autre ordre');
      vus.forEach((v) => {
        const q = banque[v.i], la = avant.find((x) => x.i === v.i), bonnes = (x) => [].concat(x.correct).map((k) => x.choix[k]);
        assert.equal(v.texte, q.text);
        assert.deepEqual([...v.choix].sort(), [...q.options].sort());
        assert.deepEqual(q.type === 'multi' ? bonnes(v).sort() : bonnes(v), q.type === 'multi' ? q.correct.map((k) => q.options[k]).sort() : [].concat(q.correct).map((k) => q.options[k]));
        if (q.type === 'vf') assert.deepEqual(v.choix, q.options);
        else if (q.type === 'order') assert.notDeepEqual(v.choix, bonnes(v), 'jamais déjà dans le bon ordre');
        else assert.notDeepEqual([...v.correct + ''].sort(), [...la.correct + ''].sort(), 'la bonne réponse a changé de place');
      });
      assert.deepEqual([...app.state.qResults].map((ok, i) => ok ? -1 : i).filter((i) => i >= 0), [ratee], 'résultats rangés dans l\'ordre du module');
      assert.equal(app.state.lastScore, 80);
      assert.match(app.renderVals().result.ratees[0].texte, new RegExp(banque[ratee].text.slice(0, 20).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')));
      avant = vus;
    }
  }
});

test('quiz recommencé : l\'app fermée au milieu reprend le même ordre, et un avis garde le numéro de la question', () => {
  const h = harness();
  h.lireModule(2); h.app.persist(); h.app.confirmQuiz();
  repondre(h.app, () => false); h.app.retryQuiz();
  const q = h.app.quizAffiche()[0]; h.app.quizPickOne(q.correct); h.app.quizNext();
  const ecran = (app) => JSON.stringify([app.renderVals().quiz.text, app.renderVals().quiz.options.map((o) => o.text), app.state.qResults]);
  h.context.navigator.onLine = false; h.app.quizFbUp();
  const avis = JSON.parse(h.storage.get('rodbot_outbox_v1')).at(-1).p;
  assert.equal(avis.question, 'M03 Q' + (h.app.rangQuestion() + 1));
  assert.equal(avis.questionText, h.app.renderVals().quiz.text);
  h.app.resumeFlush();
  const reprise = harness({ donnees: Object.fromEntries(h.storage) });
  assert.equal(reprise.app.state.view, 'quiz');
  assert.equal(ecran(reprise.app), ecran(h.app));
  // Un ordre qui ne va plus avec les questions (mise à jour) : le quiz repart du début.
  const rz = JSON.parse(h.storage.get('rodbot_reprise_v1')); rz.qOrdre.l[0].o = [0, 9];
  const abime = harness({ donnees: { ...Object.fromEntries(h.storage), rodbot_reprise_v1: JSON.stringify(rz) } });
  assert.deepEqual([abime.app.state.view, abime.app.state.qIdx, abime.app.state.qOrdre, abime.app.state.qResults.length], ['quiz', 0, null, 0]);
  // Quitté après une réponse, sans finir : l'ordre change aussi.
  const b = harness(); b.lireModule(4); b.app.confirmQuiz(); b.app.quizPickOne(0); b.app.backToModule(); b.app.confirmQuiz();
  assert.ok(b.app.state.qOrdre);
});

test('nom absent du registre : l\'écran le dit et laisse continuer', async () => {
  for (const [lang, attendu] of [['fr', /Nom pas trouvé au registre.*continuez/], ['en', /Name not found in the register.*continue/]]) {
    const h = harness({ lang });
    const boite = { enfants: [], set innerHTML(_) { this.enfants = []; }, appendChild(x) { this.enfants.push(x); } };
    Object.assign(h.context.document, {
      querySelectorAll: (s) => s === '.rb-name-sugg' ? [boite] : [],
      createElement: () => ({ style: {}, addEventListener() {} })
    });
    const repondre = async (texte, results) => {
      h.context.fetch = () => Promise.resolve({ json: async () => ({ ok: true, results }) });
      h.app.fetchEmpSuggestions(texte); h.passer(250);
      for (let i = 0; i < 4; i++) await new Promise((ok) => setImmediate(ok));
    };
    await repondre('Alise', []);
    assert.match(boite.enfants.map((x) => x.textContent).join(' '), attendu);
    await repondre('Alice', [{ id: 'a', name: 'Alice Tremblay' }]);
    assert.deepEqual(boite.enfants.map((x) => x.textContent), ['✓ Alice Tremblay']);
  }
});

test('suggestions de nom : redessinées après chaque rendu, et une liste coupée le dit', () => {
  for (const [lang, attendu] of [['fr', /Pas votre nom \? Écrivez aussi votre prénom/], ['en', /Not your name\? Type your first name too/]]) {
    const h = harness({ lang });
    const boite = { enfants: [], set innerHTML(_) { this.enfants = []; }, appendChild(x) { this.enfants.push(x); } };
    Object.assign(h.context.document, {
      querySelectorAll: (s) => s === '.rb-name-sugg' ? [boite] : [],
      createElement: () => ({ style: {}, addEventListener() {} })
    });
    vm.runInContext('TPL_ROOT={childNodes:[]};' + source.match(/function fullRender\(\) \{[\s\S]*?\n\}\n/)[0].replace('function fullRender', 'vraiRendu=function'), h.context);
    const apresRendu = (noms) => { h.app.state.attSug = noms.map((name) => ({ id: name, name })); boite.enfants = []; h.context.vraiRendu(); return boite.enfants.map((x) => x.textContent); };
    assert.deepEqual(apresRendu(['Alice Tremblay']), ['✓ Alice Tremblay']);
    const noms = Array.from({ length: 8 }, (_, i) => 'Tremblay ' + i), vus = apresRendu(noms);
    assert.equal(vus.length, 9);
    assert.match(vus[8], attendu);
    assert.deepEqual(apresRendu([]), []);
    // Deux employés du même nom : la liste les distingue et dit quoi faire en cas de doute.
    h.app.state.attSug = [{ id: 'a', name: 'Marc Roy', modules: 3 }, { id: 'b', name: 'Marc Roy', modules: 0 }];
    boite.enfants = []; h.context.vraiRendu();
    assert.deepEqual(boite.enfants.map((x) => x.textContent), lang === 'fr'
      ? ['✓ Marc Roy · 3 modules réussis', '✓ Marc Roy · aucun module réussi', 'ℹ️ Plusieurs employés portent ce nom. Un doute ? Demandez à votre gestionnaire.']
      : ['✓ Marc Roy · 3 modules passed', '✓ Marc Roy · no module passed', 'ℹ️ Several employees have this name. Not sure? Ask your manager.']);
  }
});

test('modules 4, 6, 7 et 8 : « Pratiquer » mène au simulateur et nomme de vrais scénarios', () => {
  const noms = lire('simulateur/js/i18n.js'), scenarios = lire('simulateur/js/scenarios.js');
  for (const lang of ['fr', 'en']) {
    const h = harness({ lang });
    for (let i = 0; i < 8; i++) for (const view of ['module', 'quiz']) {
      h.lireModule(i);
      Object.assign(h.app.state, { view, graded: view === 'quiz', lastScore: 40, qResults: [false, true, false, true, false] });
      const p = h.app.renderVals().pratique;
      if ([1, 2].includes(i)) continue; // l'exercice de l'atelier 3D : essai suivant
      assert.equal(p.montrer, [3, 5, 6, 7].includes(i), `${lang} ${view} module ${i + 1}`);
      assert.match(p.consigne + p.bouton, lang === 'fr' ? /simulateur/ : /simulator/);
      // Module 7 : le scénario le plus important pour la sécurité vient en premier (RA-C09).
      if (i === 6) assert.equal(p.scenarios[0].titre, lang === 'fr' ? '6. Personne dans la zone' : '6. Person in the zone');
      assert.equal(p.href, 'simulateur/index.html' + (lang === 'en' ? '?lang=en' : ''));
      const simu = p.scenarios.filter((s) => s.href.startsWith('simulateur/'));
      simu.forEach((s) => assert.ok(noms.includes(`'${s.titre}'`), 'scénario inconnu du simulateur : ' + s.titre));
      // Toucher un titre ouvre CE scénario, dans la langue affichée : le numéro du titre est celui de son identifiant (RA-C09).
      for (const s of simu) {
        const id = 's' + parseInt(s.titre, 10);
        assert.equal(s.href, `simulateur/index.html?scenario=${id}&lang=${lang}`);
        assert.ok(scenarios.includes(`id: '${id}', titre: '${id}'`), 'scénario absent du simulateur : ' + id);
        assert.match(noms, new RegExp(`\\b${id}: \\['${id.slice(1)}\\. `), 'titre et identifiant ne vont pas ensemble : ' + id);
      }
      // Module 4 : l'exercice des commandes radio, dans l'atelier 3D, en plus des scénarios.
      const reste = p.scenarios.filter((s) => !simu.includes(s));
      assert.deepEqual(Array.from(reste, (s) => [s.titre, s.href]), i === 3
        ? [[lang === 'fr' ? 'Atelier 3D : Repérer les commandes radio' : '3D workshop: Find the radio controls', `3d/index.html?exercise=radio-points&lang=${lang}`]] : []);
    }
  }
  const html = lire('index.html');
  for (const m of ['data-rb-pratique', '{{ pratique.consigne }}', '{{ pratique.bouton }}', '{{ pratique.href }}', '<a href="{{ p.href }}">{{ p.titre }}</a>']) assert.equal(html.split(m).length - 1, 4, m + ' : module et résultat, français et anglais');
});

test('modules 2 et 3 : « Pratiquer » mène à leur exercice de l’atelier 3D, dans la langue affichée (RA-C09)', () => {
  const atelier = lire('3d/js/training-ui.js') + lire('3d/js/i18n.js');
  for (const lang of ['fr', 'en']) for (const [i, exercice] of [[1, 'emergency-points'], [2, 'panel']]) for (const view of ['module', 'quiz']) {
    const h = harness({ lang });
    h.lireModule(i);
    Object.assign(h.app.state, { view, graded: view === 'quiz', lastScore: 40, qResults: [false, true, false, true, false] });
    const p = h.app.renderVals().pratique;
    assert.equal(p.montrer, true, `${lang} ${view} module ${i + 1}`);
    assert.equal(p.href, `3d/index.html?exercise=${exercice}&lang=${lang}`);
    assert.ok(atelier.includes(`id:'${exercice}'`), 'exercice absent de l’atelier : ' + exercice);
    assert.match(p.consigne + p.bouton, lang === 'fr' ? /atelier 3D/ : /3D workshop/);
    assert.equal(p.scenarios.length, 1);
    assert.equal(p.scenarios[0].href, p.href, 'toucher le titre ouvre le même exercice que le bouton');
    assert.ok(atelier.includes(p.scenarios[0].titre), 'titre inconnu de l’atelier : ' + p.scenarios[0].titre);
  }
});

test('module 4 : l’exercice des commandes radio porte le titre et l’identifiant de l’atelier 3D (RA-C09)', () => {
  const atelier = lire('3d/js/training-ui.js') + lire('3d/js/i18n.js');
  assert.ok(atelier.includes("id:'radio-points'"));
  for (const lang of ['fr', 'en']) {
    const h = harness({ lang });
    h.lireModule(3);
    h.app.state.view = 'module';
    const ex = h.app.renderVals().pratique.scenarios.at(-1);
    assert.ok(atelier.includes(ex.titre.split(': ')[1]), 'titre inconnu de l’atelier : ' + ex.titre);
  }
});

test('application Android : une version publiée plus récente s\'annonce en ligne, jamais hors ligne ni sur le site', async () => {
  const essai = async ({ natif = true, enLigne = true, titre, lang = 'fr' }) => {
    const h = harness({ natif, lang });
    let appels = 0;
    h.context.navigator.onLine = enLigne;
    h.context.fetch = async () => { appels++; return { ok: true, json: async () => ({ name: titre }) }; };
    h.app.chercherNouvelApk();
    for (let i = 0; i < 4; i++) await new Promise((ok) => setImmediate(ok));
    const v = h.app.renderVals();
    return { visible: v.apkNouvelle, texte: v.apkNouvelleMsg, lien: v.apkNouvelleUrl, appels };
  };
  const version = /APP_VERSION\s*=\s*["'](\d+)\.(\d+)\.(\d+)/.exec(source).slice(1).map(Number);
  const titre = (a, b, c) => `RodBot LP ${a}.${b}.${c} (APK Android)`;
  const [x, y, z] = version;
  const neuve = await essai({ titre: titre(x, y + 1, 0) });
  assert.equal(neuve.visible, true);
  assert.equal(neuve.texte, `Nouvelle version de l'application : ${x}.${y + 1}.0.`);
  assert.match(neuve.lien, /RodBot-LP\.apk$/);
  assert.match((await essai({ titre: titre(x, y + 1, 0), lang: 'en' })).texte, /^New version of the app/);
  assert.equal((await essai({ titre: titre(x, y, z) })).visible, false, 'même version');
  assert.equal((await essai({ titre: titre(x, Math.max(0, y - 1), 9) })).visible, false, 'version plus ancienne');
  assert.equal((await essai({ titre: 'sans numéro' })).visible, false);
  const horsLigne = await essai({ titre: titre(x + 1, 0, 0), enLigne: false });
  assert.deepEqual([horsLigne.visible, horsLigne.appels], [false, 0]);
  assert.equal((await essai({ titre: titre(x + 1, 0, 0), natif: false })).appels, 0, 'le site se met à jour tout seul');
  assert.match(lire('.github/workflows/android-apk.yml'), /--title "RodBot LP \$VERSION \(APK Android\)"/, 'le titre de la Release porte la version');
});

test('au réveil, le toucher qui fait apparaître « Êtes-vous toujours … ? » ne répond pas à la question', () => {
  const h = harness();
  Object.assign(h.app.state, { name: 'Alice', attEmpId: 'a', completed: { 0: { score: 90 } } });
  h.app._activite = Date.now() - 31 * 60000;
  assert.equal(h.app.verifierVeille(), true);
  assert.equal(h.app.state.quiEst, 'retour');
  assert.ok(h.classes.has('rb-repos'), 'les boutons attendent');
  h.passer(500);
  assert.equal(h.classes.has('rb-repos'), false);
});

/* Texte d'une leçon tel qu'affiché : un bloc par paragraphe, puce, étape ou ligne d'avertissement. */
const blocsLus = (lecon) => lecon.blocks.flatMap((b) => b.isP ? [b.text] : b.isWarn ? b.lines.map((l) => l.text) : b.isSteps ? b.steps.map((e) => e.text)
  : b.isUl ? b.items.flatMap((i) => i.hasSub ? [i.text, ...i.sub] : [i.text]) : []);
const leconsLues = (lang) => { const h = harness({ lang }), v = []; h.app.M().forEach((m, i) => { h.lireModule(i); h.app.state.view = 'module'; v.push(...h.app.renderVals().mod.sections); }); return v; };

test('une leçon ne dit pas deux fois la même consigne (moins de 3 % de mots répétés)', () => {
  // Deux phrases de deux blocs différents qui partagent les deux tiers de leurs mots : la seconde est comptée répétée.
  const vides = new Set('le la les de du des un une et ou en au aux dans par pour sur est sont avec sans ne pas plus se sa son ses ce cette ces il elle qui que tout tous toute toutes the of and to in on is are with from for its an'.split(' '));
  const mots = (t) => new Set(t.toLowerCase().replace(/[^\p{L}\p{N}°%-]+/gu, ' ').split(' ').filter((m) => m.length > 2 && !vides.has(m)).map((m) => m.slice(0, 6)));
  for (const lang of ['fr', 'en']) {
    let total = 0, repetes = 0; const pires = [];
    for (const lecon of leconsLues(lang)) {
      const blocs = blocsLus(lecon), vues = []; let ici = 0;
      blocs.forEach((bloc, i) => { for (const p of bloc.split(/(?<=[.!?;:])\s+/)) {
        const m = mots(p); total += p.split(/\s+/).length;
        if (m.size < 4) continue;
        if (vues.some((v) => v.i !== i && [...m].filter((x) => v.m.has(x)).length / Math.min(m.size, v.m.size) >= 0.66)) ici += p.split(/\s+/).length;
        vues.push({ i, m });
      } });
      repetes += ici; if (ici >= 25) pires.push(`${lecon.ref} : ${ici} mots`);
    }
    assert.ok(total > 3500, `${lang} : ${total} mots lus`);
    assert.ok(repetes / total < 0.03, `${lang} : ${repetes} mots répétés sur ${total}`);
    assert.deepEqual(pires, [], lang);
  }
});

test('les avertissements d’un même niveau tiennent dans une carte, une ligne par règle', () => {
  const [fr, en] = ['fr', 'en'].map(leconsLues);
  assert.equal(fr.length, 55);
  fr.forEach((lecon, i) => {
    const cartes = (l) => [...l.blocks].filter((b) => b.isWarn).map((b) => `${b.wIcon} ${b.lines.length}`);
    assert.deepEqual(cartes(en[i]), cartes(lecon), `leçon ${lecon.ref} : mêmes cartes en français et en anglais`);
    for (const b of lecon.blocks) if (b.isWarn) for (const l of b.lines) assert.ok(l.text && l.text.length > 8, `leçon ${lecon.ref} : ligne vide`);
  });
  assert.ok(fr.some((l) => l.blocks.some((b) => b.isWarn && b.lines.length > 2)), 'au moins une carte à plusieurs lignes');
});

/* RA-C14 : pour chaque question, la leçon proposée après une erreur et les mots de cette leçon qui portent la réponse. */
const A_RELIRE = [
  [['1.1', /relie aussi les arrêts d'urgence/, /also links the emergency stops/], ['1.2', /définit et enregistre les points/, /defines and saves the .*points/],
    ['1.4', /120 lb/, /120 lb/], ['1.4', /308 lb/, /308 lb/], ['1.5', /28°/, /28°/]],
  [['2.3', /capots de sécurité quand le système est sous tension/, /safety covers while the system is powered/], ['2.3', /bonne condition physique et mentale/, /good physical and mental condition/],
    ['2.4', /arrête aussitôt tout mouvement/, /immediately stops all machine movement/], ['2.3', /Résoudre tout dysfonctionnement/, /Resolve all malfunctions/],
    ['2.3', /C'est à l'opérateur de savoir qui est dans la zone/, /The operator must know who is in the work area/]],
  [['3.3', /déverrouiller le champignon rouge, puis appuyer de nouveau/, /release the red mushroom button, then press the blue button again/], ['3.2', /Aussi sur ce panneau.*Bouton de réarmement de sécurité/, /on this panel.*Safety reset button/i],
    ['3.3', /Au démarrage : appuyer sur ce bouton/, /At startup: press this button/], ['3.4', /LOCAL.*No Radio/, /LOCAL.*No Radio/], ['2.4', /Juste sous l'écran tactile/, /Just below the touch screen/]],
  [['4.2', /mettre d'abord le panneau sur LOCAL/, /set the panel to LOCAL first/], ['4.5', /tombée.*l'alimentation hydraulique est coupée/, /dropped.*hydraulic power is cut/],
    ['4.6', /Clignotant Mât en mode TRAJECTOIRE/, /Flashing Arm in PATH/], ['4.1', /clé .*Sans elle, la télécommande ne s'allume pas/, /key .*Without it, the remote does not turn on/],
    ['4.9', /réagit comme à un arrêt d'urgence/, /reacts as to an emergency stop/]],
  [['5.2', /Effacer TOUS les défauts, actifs ET inactifs/, /Clear ALL faults, active AND inactive/], ['5.3', /après une collision/, /after a collision/],
    ['5.5', /dès que l'opérateur quitte l'écran/, /as soon as the operator leaves the screen/], ['5.9', /S'inquiéter seulement si le défaut arrive dans son mode/, /Only worry if the fault happens in its own mode/],
    ['5.8', /saccad/, /jerk/]],
  [['6.3', /30 secondes.*bouton vert.*réarmement de sécurité/, /30 seconds.*green.*safety reset/i], ['6.4', /STABILISATEURS \(Jacks\) Les 4 vérins uniquement/, /JACKS \(stabilizers\) The 4 cylinders only/],
    ['6.7', /restent actifs : arrêt d'urgence, interrupteur d'inclinaison/, /stay active: emergency stop, tilt switch/], ['6.5', /mode LOCAL.*réarmement de sécurité/, /LOCAL mode.*SAFETY RESET/], ['6.1', /barrière/, /barrier/]],
  [['7.1', /en même temps.*bouton vert/i, /at the same time.*green/i], ['7.6', /revient au mode LINÉAIRE ou DIRECT/, /returns to the previous LINEAR or DIRECT/],
    ['7.5', /Fin de tâche : les supprimer/, /End of the task: delete them/], ['7.6', /GAUCHE = FOREUSE/, /LEFT = DRILL/], ['7.3', /tige par son centre/, /rod by its center/]],
  [['8.2', /cadenassage/, /lockout/], ['8.2', /énergie hydraulique.*Elle peut rester même hors tension/, /hydraulic energy.*It can remain even when powered off/],
    ['8.3', /ne jamais asperger.*codeurs rotatifs/, /never spray.*rotary encoders/], ['8.4', /Test sans tige, mouvements normaux Quotidienne/, /Test without rod, normal movements Daily/],
    ['8.8', /Fixer solidement la machine.*retirer le bouchon.*AVANT de détacher/, /fasten the machine.*remove the plug.*BEFORE you unhitch/]]
];
test('quiz raté : « À relire » mène à la leçon qui porte la réponse, pour les 40 questions, en français et en anglais', () => {
  for (const lang of ['fr', 'en']) {
    const h = harness({ lang }), app = h.app;
    const enrich = vm.runInContext(lang === 'fr' ? 'ENRICH' : 'ENRICH_EN', h.context);
    const lecon = (n) => {   // texte affiché de la leçon : tableau de base et blocs enrichis, sans les liens
      const [m, s] = n.split('.').map((x) => x - 1), t = [];
      const lireBlocs = (x) => { if (typeof x === 'string') t.push(x); else if (Array.isArray(x)) x.forEach(lireBlocs); else if (x && typeof x === 'object') for (const c of Object.keys(x)) if (c !== 't' && c !== 'w') lireBlocs(x[c]); };
      lireBlocs(app.M()[m].sections[s].blocks.filter((b) => b.t === 'specs')); lireBlocs(enrich[m + '-' + s].blocks.filter((b) => b.t !== 'links'));
      return t.join(' ').replace(/[*#]/g, '').replace(/\s+/g, ' ');
    };
    let vues = 0;
    for (let m = 0; m < 8; m++) {
      const liste = app.quizFor(m); app.state.activeId = m;
      app.state.qResults = liste.map(() => false);
      assert.deepEqual(Array.from(app.questionsRatees(), (r) => r.lecon.replace(/^\D+/, '')), A_RELIRE[m].map((x) => x[0]), `${lang} module ${m + 1}`);
      A_RELIRE[m].forEach(([n, fr, en], k) => { assert.match(lecon(n), lang === 'fr' ? fr : en, `${lang} M${m + 1}Q${k + 1} : la réponse est dans la leçon ${n}`); vues++; });
      // Questions affichées dans un autre ordre : chacune garde sa leçon.
      Array.from(liste).reverse().forEach((q, k) => assert.equal(Object.values(app.leconDe(m, { ...q })).map((x) => x + 1).join('.'), A_RELIRE[m][4 - k][0]));
    }
    assert.equal(vues, 40);
  }
});

test('en anglais, chaque renvoi ouvre la page qui porte le sujet : VEILLE 51, pose de transport 49, points supprimés en CRAWL 60, portée 51 (RA-A10)', () => {
  const h = harness({ lang: 'en' }), app = h.app;
  const liens = (cle) => vm.runInContext('ENRICH_EN', h.context)[cle].blocks.find((b) => b.t === 'links').items;
  const page = (cle, label) => { const l = liens(cle).find((x) => x.label === label); assert.ok(l, label); return app.mp(l.page); };
  assert.equal(page('3-5', 'CRAWL mode and setpoints'), 60);   // EN p.60 : « all setpoints will be deleted except for RACK POINT 1 »
  assert.equal(page('7-7', 'Transport arm pose'), 49);         // EN p.49 : « position the arm in the pose shown above »
  assert.equal(page('2-0', 'Arm range of motion'), 51);
  assert.equal(app.renderVals().pgPortee.n, 51);
  assert.doesNotMatch(source.replace(/^var QUIZ2.*$/gm, ''), /\bIDLE\b(?!_)/, 'aucun mode ne s’appelle IDLE dans le manuel anglais');
  // M6Q3 (mode VEILLE), écran du quiz et liste « À relire ». La question n'est pas touchée.
  h.lireModule(5); Object.assign(app.state, { view: 'quiz', qIdx: 2, qChecked: true, qSel: 0, qResults: [true, true, false, true, true] });
  assert.equal(app.pageQuiz(app.quizFor(5)[2]), 51);
  assert.equal(app.questionsRatees()[0].page, 51);
  const fr = harness().app; assert.equal(fr.pageQuiz(fr.quizFor(5)[2]), 54);
  // La figure du mât de la base de connaissances anglaise est celle du manuel anglais, gardée hors ligne (RA-A22).
  const html = lire('index.html'), anglais = html.slice(html.indexOf('id="rb-template-en"'));
  assert.match(anglais, /img\/fig-en\/p13\.jpg/); assert.doesNotMatch(anglais, /mat-annote/); assert.ok(lire('sw.js').includes("'./img/fig-en/p13.jpg'"));
});

/* Téléphone debout : avec un nom, l'en-tête collé prenait 151 px, le quart d'un petit écran. */
test('téléphone debout : la rangée du nom part au défilement, et les leçons se posent sous ce qui reste', () => {
  const h = harness(), css = lire('interface.css');
  const telephone = css.slice(css.indexOf('@media (max-width: 720px)'));
  const rangee = +telephone.match(/:has\(\.rb-worker-badge\) \{ grid-template-rows: (\d+)px/)[1];
  assert.equal(+telephone.match(/\.rb-topbar:has\(\.rb-worker-badge\) \{ top: -(\d+)px !important/)[1], rangee, 'ce qui dépasse en haut est la rangée du nom, juste elle');
  assert.doesNotMatch(css, /:root:has\(\.rb-worker-badge\) \{ --rb-sticky-height: 1/, 'même hauteur collée avec ou sans nom');
  const mesure = (position, top, hauteur) => { h.context.getComputedStyle = () => ({ position, top }); return h.context.enTeteCollant({ offsetHeight: hauteur }); };
  assert.equal(mesure('sticky', '-' + rangee + 'px', 108 + rangee), 108);
  assert.equal(mesure('sticky', '0px', 108), 108);
  assert.equal(mesure('sticky', 'auto', 116), 116);
  assert.equal(mesure('static', '-' + rangee + 'px', 152), 0, 'téléphone couché');
  assert.equal(h.context.enTeteCollant(null), 0);
});

/* Historique du navigateur. Des sauts rapprochés (deux « Retour », ou « Fermer » puis « Retour ») n'en font souvent
   qu'un, avec un seul avis ; séparés, chacun a le sien. */
function avecHistorique(h, { separes = false, avant = { pile: [null], ici: 0 } } = {}) {
  const pile = avant.pile, sauts = [], images = [], app = h.app, H = { pile, ici: avant.ici, sorti: false, defilement: [] };
  const hist = { get state() { return pile[H.ici]; }, pushState(s) { pile.length = H.ici + 1; pile.push(s); H.ici++; }, go(n) { sauts.push(n); } };
  Object.assign(h.context, { history: hist, requestAnimationFrame: (f) => images.push(f) }); h.context.window.history = hist;
  h.context.window.scrollTo = (x, y) => H.defilement.push(y);
  vm.runInContext('fullRender=function(){ COMP.syncHistory(); };', h.context);
  H.arrive = (retours = 0) => {
    if (retours) sauts.push(-retours);
    while (sauts.length && !H.sorti) {
      H.ici += separes ? sauts.shift() : sauts.splice(0).reduce((a, b) => a + b, 0);
      if (H.ici < 0) { H.sorti = true; return; }
      app.retourRecu({ state: pile[H.ici] });
      // Le navigateur remet l'ancienne place à la fin de chaque recul : avant l'image suivante, ou juste après.
      if (H.tard) images.splice(0).forEach((f) => f());
      H.defilement.push('ancienne place');
      while (images.length) images.shift()();
    }
    while (images.length) images.shift()();   // même niveau : aucun recul, les images passent quand même
  };
  return H;
}

test('d\'un écran à un autre : le haut de la page ou la leçon voulue, même après le recul de l\'historique ; un écran fermé garde sa place', () => {
  for (const tard of [false, true]) {
  const h = harness(), H = avecHistorique(h), app = h.app; H.tard = tard;
  const fin = (geste) => { H.defilement.length = 0; geste(); H.arrive(); return H.defilement.at(-1); };
  for (const aller of [app.goHome, app.goFormation, app.goSavoir, app.goHomeChoix]) { app.openModule(1); assert.equal(fin(aller), 0); assert.equal(app.state.view, 'home'); }
  // Après un quiz : le module suivant, l'attestation finale, « Mon suivi » et un autre module s'ouvrent en haut ; « À relire », sur sa leçon.
  app.ancrerLecon = (si) => H.defilement.push('leçon ' + si);
  for (const [aller, place, vue] of [[app.goToNextModule, 0, 'module'], [app.ouvrirCert, 0, 'cert'], [app.openSuivi, 0, 'suivi'], [() => app.openModule(4), 0, 'module'], [() => app.openLesson(1, 2), 'leçon 2', 'module'],
    [app.backToModule, 'ancienne place', 'module']]) {
    app.openModule(1); app.setState({ view: 'quiz', graded: true }); H.arrive();
    assert.deepEqual([fin(aller), app.state.view], [place, vue]);
  }
  // Le manuel fermé, la leçon reste où on la lisait : c'est le navigateur qui la remet en place.
  app.openModule(1); app.openManual(21); assert.equal(fin(app.closeManual), 'ancienne place');
  app.openManual(21); assert.equal(fin(() => { app.goHome(); app.openModule(1); app.openManual(21); app.closeManual(); }), 'ancienne place', 'une place voulue plus tôt ne revient pas');
  // « Pratique » du menu : la section, pas l'ancien défilement.
  const section = { getBoundingClientRect: () => ({ top: 4000 }) }; h.context.ROOT.querySelector = (s) => (s.includes('practice') ? section : null);
  Object.assign(h.context.window, { scrollY: 0, scrollTo: (o) => H.defilement.push(o.top) }); h.context.getComputedStyle = () => ({});
  assert.equal(fin(() => app.scrollHomeSection('practice')), 4000 - 16);
  }
});

test('« Retour » : un saut de deux écrans en ferme deux, et la page n\'est quittée que depuis l\'accueil', () => {
  const ouvrir = (h) => { h.app.openModule(1); h.app.openManual(21); };
  let h = harness(), H = avecHistorique(h);
  ouvrir(h); assert.equal(H.ici, 2);
  H.arrive(1); assert.equal(h.app.state.mpage, null); assert.equal(h.app.state.view, 'module');
  H.arrive(1); assert.equal(h.app.state.view, 'home'); assert.equal(H.ici, 0);
  ouvrir(h); H.arrive(2);
  assert.equal(h.app.state.view, 'home', 'module resté ouvert : le « Retour » suivant quittait la page');
  // « Fermer », puis « Retour » avant la fin du repli : les deux arrivent ensemble.
  ouvrir(h); h.app.closeManual(); H.arrive(1);
  assert.equal(h.app.state.view, 'home');
  // Résultat du quiz sans attestation : le rappel reste à l'écran, même pour un saut.
  h.lireModule(1); Object.assign(h.app.state, { view: 'quiz', graded: true, attDone: false }); h.app.setState({});
  assert.equal(H.ici, 2); H.arrive(2);
  assert.equal(h.app.state.attRemind, true); assert.equal(h.app.state.view, 'quiz'); assert.equal(H.ici, 2);

  // Parcours et base de connaissances : « Retour » revient à l'accueil, il ne quitte ni le site ni l'application.
  h = harness(); H = avecHistorique(h);
  for (const page of [h.app.goFormation, h.app.goSavoir]) {
    page(); const nom = h.app.state.home; assert.equal(H.ici, 1);
    ouvrir(h); assert.equal(H.ici, 3); H.arrive(2);
    assert.deepEqual([h.app.state.view, h.app.state.home, H.ici], ['home', nom, 1], 'du module à la page qui l\'a ouvert');
    H.arrive(1); assert.deepEqual([h.app.state.view, h.app.state.home, H.ici, H.sorti], ['home', 'choix', 0, false]);
  }
  h.app.goFormation(); H.arrive(); h.app.goSavoir(); H.arrive(); assert.equal(H.ici, 1, 'd\'une page à l\'autre par le menu : un seul « Retour » jusqu\'à l\'accueil');
  h.app.openModule(1); h.app.goHome(); H.arrive(); assert.equal(H.ici, 0);
  H.arrive(1); assert.ok(H.sorti);

  // Page rechargée dans un module (mise à jour, retour du simulateur) : ses entrées sont encore là. Aucun recul, qui ferait
  // perdre la place dans la page ; « Retour » repasse par le parcours, sans coup dans le vide. Le manuel, lui, ne se rouvre pas.
  for (const manuel of [false, true]) {
    h = harness(); H = avecHistorique(h); h.app.goFormation(); h.app.openModule(1); if (manuel) h.app.openManual(21); h.app.resumeFlush();
    assert.equal(H.ici, manuel ? 3 : 2);
    h = harness({ donnees: Object.fromEntries(h.storage) }); H = avecHistorique(h, { avant: H }); h.app.setState({}); H.arrive();
    assert.deepEqual([h.app.state.view, h.app.state.home, H.ici, H.defilement.length], ['module', 'formation', 2, manuel ? 1 : 0]);
    H.arrive(1); assert.deepEqual([h.app.state.view, h.app.state.home, H.ici], ['home', 'formation', 1]);
    H.arrive(1); assert.deepEqual([h.app.state.view, h.app.state.home, H.ici], ['home', 'choix', 0]);
    H.arrive(1); assert.ok(H.sorti);
  }

  // Deux fenêtres fermées coup sur coup : le second avis n'est pas un « Retour » de la personne.
  h = harness(); H = avecHistorique(h, { separes: true });
  ouvrir(h); h.app.openImg('x.jpg'); h.app.closeImg(); h.app.closeManual(); H.arrive();
  assert.equal(h.app.state.view, 'module'); assert.equal(H.ici, 1);

  // Toutes les suites de quatre gestes : tant qu'un écran est ouvert, l'historique a de quoi le fermer.
  const gestes = {
    module: (a) => a.openModule(1), manuel: (a) => a.openManual(21), image: (a) => a.openImg('x.jpg'), fermer: (a) => a.closeManual(),
    accueil: (a) => a.goHome(), parcours: (a) => a.goFormation(), quiz: (a) => a.setState({ view: 'quiz', activeId: 1, graded: true, attDone: false }),
    retour: (a, H) => H.arrive(1), saut: (a, H) => H.arrive(2), attendre: (a, H) => H.arrive()
  };
  const noms = Object.keys(gestes);
  h = harness();
  for (let k = 0; k < 2 * noms.length ** 4; k++) {
    const suite = Array.from({ length: 4 }, (_, i) => noms[Math.floor(k / 2 / noms.length ** i) % noms.length]);
    Object.assign(h.app.state, { view: 'home', home: 'choix', activeId: null, graded: false, mpage: null, imgView: null, attRemind: false });
    Object.assign(h.app, { _appDepth: 0, _suppressPop: 0, _attRemindShown: false });
    H = avecHistorique(h, { separes: k % 2 === 1 });
    for (const g of suite) {
      const ouverts = h.app.appDepth();
      gestes[g](h.app, H);
      if (H.sorti) { assert.ok(ouverts < (g === 'saut' ? 2 : 1), suite.join(', ') + ' : page quittée avec ' + ouverts + ' écran(s) ouvert(s)'); break; }
    }
    H.arrive();
    if (!H.sorti) assert.ok(H.ici >= h.app.appDepth(), suite.join(', ') + ' : ' + H.ici + ' entrée(s) pour ' + h.app.appDepth() + ' écran(s)');
  }
});

test('« Retour » qui laisse le même écran (visite fermée, question de veille, rappel) garde sa place dans la page', () => {
  for (const tard of [false, true]) for (const [ouvrir, attendu] of [
    [(a) => { a.goFormation(); a._tourStep = 1; }, 640],                                                    // visite, étape 2 : elle se ferme, le parcours reste
    [(a) => { a.openModule(1); a.setState({ quiEst: 'retour' }); }, 640],                                   // « Toujours … ? » par-dessus une leçon
    [(a) => a.setState({ view: 'quiz', activeId: 1, graded: true, attDone: false }), 640],                  // résultat pas enregistré : le rappel
    [(a) => a.openModule(1), 'ancienne place']]) {                                                          // module fermé : la place de l'écran d'avant
    const h = harness(), H = avecHistorique(h); H.tard = tard;
    ouvrir(h.app); H.arrive(); h.context.window.scrollY = 640;
    H.arrive(1); assert.equal(H.defilement.at(-1), attendu); assert.equal(H.sorti, false);
  }
});

test('« Retour » ferme la recherche, pas l’écran dessous ni l’app ; une leçon trouvée prend sa place', () => {
  for (const module of [false, true]) for (const fin of ['retour', '✕', 'leçon']) {
    const h = harness(), H = avecHistorique(h), app = h.app, avis = [], fenetre = () => h.elements['rb-search'];
    // Comme le navigateur : la fenêtre n'est plus ouverte tout de suite, l'avis « close » arrive après, et la retire.
    h.context.window.RBInterface = { openSearch() {
      const suivre = [() => { delete h.elements['rb-search']; }];
      h.elements['rb-search'] = { open: true, addEventListener: (_, f) => suivre.push(f), close() { this.open = false; avis.push(...suivre); } };
    } };
    if (module) app.openModule(1);
    app.renderVals().openSearch(); assert.equal(H.ici, 1);
    if (fin === 'retour') H.arrive(1); else { fenetre().close(); if (fin === 'leçon') app.openLesson(2, 1); }
    avis.splice(0).forEach((f) => f()); H.arrive();
    const attendu = fin === 'leçon' ? ['module', 2, 1] : module ? ['module', 1, 1] : ['home', null, 0];
    assert.deepEqual([app.state.view, app.state.activeId, H.ici, H.sorti, fenetre()], [...attendu, false, undefined], (module ? 'module, ' : 'accueil, ') + fin);
  }
});

test('en anglais, les grands mots en arrière-plan sont en anglais', () => {
  const html = lire('index.html'), en = html.slice(html.indexOf('id="rb-template-en"'));
  const mots = [...en.matchAll(/data-ghost="([^"]+)"/g)].map(m => m[1]);
  assert.ok(mots.length >= 9, 'mots lus : ' + mots.length);
  for (const mot of mots) assert.doesNotMatch(mot, /[À-ÿ]|^(Parcours|Pratique|Simulateurs|Attestation)$/, mot);
});

test('leçons, fiches et modes n’emploient que des mots écrits sur la machine : « grappin », jamais « effecteur »', () => {
  for (const [lang, interdit] of [['fr', /effecteur/i], ['en', /end effector|\bBASKET \d/i]]) {
    const { app } = harness({ lang });
    const lecons = app.M().flatMap((m, mi) => m.sections.flatMap((_, si) => [...app.lessonPhrases(mi, si)])).join('\n');
    const reste = [...app.spots(), ...app.simModesData()].map((x) => x.desc).join('\n');
    assert.ok(lecons.length > 20000 && reste.length > 3000, lang + ' : textes lus');
    assert.doesNotMatch(lecons, interdit); assert.doesNotMatch(reste, interdit);
  }
  // L'écran est en anglais : la leçon 1.2 donne son mot dans les deux langues.
  for (const lang of ['fr', 'en']) { const l = [...harness({ lang }).app.lessonPhrases(0, 1)].join('\n'); for (const mot of ['Direct Mode', 'Linear', 'Path']) assert.match(l, new RegExp('(l.écran :|on the screen:) ' + mot)); }
});

test('en tête de chacune des 55 leçons : trois lignes courtes et une règle 🛑, FR et EN, avant le texte du manuel', () => {
  const mots = (t) => t.split(/\s+/).filter((w) => /[\p{L}\d]/u.test(w)).length;
  const plat = (t) => ' ' + t.toLowerCase().replace(/[’']/g, ' ').replace(/[^\p{L}\d° ]/gu, ' ').replace(/\s+/g, ' ').trim() + ' ';
  const nombres = {};
  for (const lang of ['fr', 'en']) {
    const h = harness({ lang });
    let n = 0;
    nombres[lang] = [];
    h.app.M().forEach((mod, mi) => {
      Object.assign(h.app.state, { view: 'module', activeId: mi });
      const reponses = h.app.quizFor(mi).flatMap((q) => [].concat(q.correct).map((i) => (q.options || [])[i])).filter((r) => r && mots(r) > 4).map(plat);
      h.app.renderVals().mod.sections.forEach((s) => {
        const lignes = [...s.guideItems, s.guideStop], ici = `${lang} ${s.ref}`;
        n++;
        assert.ok(s.hasGuide && s.guideItems.length === 3 && s.guideStop, ici + ' : trois lignes et une règle');
        for (const t of lignes) {
          assert.ok(mots(t) <= 14, `${ici} : ${mots(t)} mots, « ${t} »`);
          assert.doesNotMatch(t, /[—–]|##|\*\*/, `${ici} : ${t}`);
          for (const r of reponses) assert.ok(!plat(t).includes(r.trim()), `${ici} recopie une réponse du quiz : ${t}`);
        }
        nombres[lang].push(lignes.join(' ').match(/\d+/g) || []);
      });
    });
    assert.equal(n, 55);
  }
  assert.deepEqual(nombres.fr, nombres.en, 'mêmes nombres, FR et EN');
  // Chaque bloc FR dit de quelles pages il vient (« ER » : l'évaluation des risques).
  const src = lire('app.js'), d = src.indexOf('var FIELD_GUIDES_FR = ['), c = vm.createContext({});
  vm.runInContext(src.slice(d, src.indexOf('\n];', d) + 3), c);
  for (const g of c.FIELD_GUIDES_FR.flat()) assert.ok(g.pages.length && g.pages.every((p) => p === 'ER' || (p >= 6 && p <= 87)), g.title);
  // Affiché avant le chronomètre et avant le texte, dans les deux gabarits.
  for (const gabarit of lire('index.html').split('id="rb-template').slice(1)) {
    const [a, b, e] = ['class="rb-field-guide"', 'class="rb-lesson-suivi"', 'class="rb-manual-details"'].map((x) => gabarit.indexOf(x));
    assert.ok(a > 0 && a < b && b < e, 'ordre du gabarit');
  }
});

test('les repères se taisent sur ce que personne n’a confirmé sur la machine', () => {
  // Sens des manettes en DIRECT, manettes des stabilisateurs, bouton jaune, geste d'ouverture du grappin (RA-A01, A07, A09, A17).
  for (const lang of ['fr', 'en']) {
    const { app } = harness({ lang });
    app.M().forEach((mod, mi) => mod.sections.forEach((_, si) => {
      const g = app.lessonGuide(mi, si);
      for (const t of [...g.items, g.stop]) assert.doesNotMatch(t, /jaune TRAJ|bouton jaune|yellow (PATH |TRAJ\w* )?button|JS[123]|vers le haut|toggle up|double/i, `${mi + 1}.${si + 1} : ${t}`);
    }));
  }
});

test('en français, le mât et le bac du RodBot gardent un seul nom, dans les leçons, les repères et l’accueil', () => {
  const { app } = harness(), dits = [];
  app.M().forEach((m, mi) => m.sections.forEach((s, si) => { const g = app.lessonGuide(mi, si); dits.push(s.title, ...app.lessonPhrases(mi, si), g.title, ...g.items, g.stop); }));
  app.renderVals().equip.forEach((p) => dits.push(p.tag, p.desc));
  const html = lire('index.html'); dits.push(...[...html.slice(html.indexOf('id="rb-template"'), html.indexOf('id="rb-template-en"')).matchAll(/<small>([^<{]+)</g)].map((x) => x[1]));
  assert.ok(dits.length > 900 && dits.includes('Le mât, le grappin, le bac à tiges, les stabilisateurs.'), 'textes lus : ' + dits.length);
  // « bras robotisé » reste une seule explication, entre parenthèses, à côté de « mât ».
  for (const t of dits) { assert.doesNotMatch(t.replace(/\*\*/g, '').replace(/\(bras robotisé\)/g, ''), /\bbras\b/i, t); assert.doesNotMatch(t, /\bpaniers?\b/i, t); }
});

test('en anglais, un seul mot par pièce, par mode et par point : ceux de la machine et du manuel (arm, tub, PATH, STAGING, RACK POINT, JACKS, CRAWL), hors quiz', () => {
  const h = harness({ lang: 'en' }), { app } = h, textes = [];
  const prendre = (v) => { if (typeof v === 'string') textes.push(v); else if (Array.isArray(v)) v.forEach(prendre); else if (v && typeof v === 'object') Object.keys(v).forEach((k) => k !== 'correct' && prendre(v[k])); };
  app.M().forEach((m, mi) => {
    [m.title, m.subtitle, m.short, m.intro].forEach(prendre);
    m.sections.forEach((s, si) => {
      const enrich = vm.runInContext('ENRICH_EN', h.context)[mi + '-' + si], g = app.lessonGuide(mi, si);
      [s.title, s.blocks, enrich.blocks, enrich.figures, g.title, g.items, g.stop].forEach(prendre);
    });
  });
  app.spots().forEach((s) => prendre([s.name, s.desc]));
  app.simModesData().forEach((m) => prendre([m.name, m.tag, m.desc]));
  app.renderVals().equip.forEach((p) => prendre([p.tag, p.desc]));
  const html = lire('index.html'), gabarit = html.slice(html.indexOf('id="rb-template-en"'));
  textes.push(gabarit.replace(/<!--[\s\S]*?-->/g, ' ').replace(/{{[^}]*}}/g, ' ').replace(/<[^>]*?(?:alt="([^"]*)")?[^>]*>/g, ' $1 '));
  // Les seuls anciens mots permis : le mât de la foreuse, et le renvoi au mot des questions (« … in the quiz »), tant qu'elles n'ont pas changé.
  // « Rack » : le point de la machine (RACK POINT), l'écran (Rack Positions) et les râteliers posés au sol, jamais le bac du RodBot (« rod tub » au manuel).
  const tout = textes.join('\n').replace(/drill mast/gi, 'drill').replace(/[^.\n(]*\b(in the quiz|The quiz says)\b[^.\n)]*/g, ' ')
    .replace(/RACK POINT|[Rr]ack [Pp]ositions|drills, rod racks and pallets|Second rack, on the ground|parallel to the rack\b/g, ' ');
  assert.ok(tout.length > 60000, 'textes lus : ' + tout.length);
  const compte = {};
  for (const re of [/\bmasts?\b|\btrajector(?:y|ies)\b|\bbasket \d|\bstabilizers mode|\bgrapple\b|\bend effector\b|\b(?:left|right) lever\b|\bbaskets?\b|\bbins?\b|\b(?:rod )?trays?\b|\bpipe tubs?\b|\bracks?\b/gi, /\b(?:WAIT|TRAM|TRAY|DECK)\b/g]) {
    for (const mot of tout.match(re) || []) compte[mot] = (compte[mot] || 0) + 1;
  }
  assert.deepEqual(compte, {});
  // Le mât de la foreuse garde son nom ; le bras du RodBot aussi.
  const dit = textes.join('\n');
  assert.doesNotMatch(dit, /drill arm|a arm\b/i); assert.match(dit, /Never stand under the arm or the gripper/); assert.ok((dit.match(/drill mast/gi) || []).length >= 4);
  // Le mot des questions trouve encore la leçon.
  const { searchLessons, phrases } = require('../interface.js'), contenu = (mi, si) => phrases([...app.lessonPhrases(mi, si)]);
  for (const mot of ['trajectory', 'mast', 'jacks', 'stabilizers']) assert.ok(searchLessons(app.M(), mot, (p) => p, contenu).length >= 3, mot);
  // Le quiz anglais garde ses anciens mots tant que François ne l'a pas relu : la recherche les comprend.
  assert.match(dit, /Tub capacity \("basket" in the quiz\)/); assert.match(dit, /Max grade, full tub \("bin" in the quiz\)/);
  const trouve = (q) => searchLessons(app.M(), q, (p) => p, contenu).map((r) => `${r.module + 1}.${r.lesson + 1}`);
  for (const mot of ['tub', 'rod tub', 'basket', 'bin', 'rack', 'tray', 'pipe tub']) assert.equal(trouve(mot)[0], '7.7', mot);
  assert.equal(trouve('RACK POINT')[0], '7.3');
  for (const [mot, lecon] of [['grapple', '7.1'], ['rocker', '7.1'], ['bin', '7.7'], ['right lever', '7.6'], ['shoulder', '3.1']])
    assert.ok(searchLessons(app.M(), mot, (p) => p, contenu).slice(0, 3).some((r) => `${r.module + 1}.${r.lesson + 1}` === lecon), mot);
});
