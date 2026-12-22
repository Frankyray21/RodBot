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
    ['STANDBY', 'CRAWL', 'STABILIZERS', 'DIRECT', 'LINEAR', 'TRAJECTORY', 'LOCAL']);
  for (const m of h.app.renderVals().simModes) {
    m.pick();
    const v = h.app.renderVals();
    assert.equal(v.simModeName, m.name);
    assert.equal([...v.simModes].filter((x) => x.on).length, 1);
    assert.ok(['OPEN', 'CLOSED'].includes(v.valveTracks) && ['OPEN', 'CLOSED'].includes(v.valveMast));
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

test('la recherche comprend « panne », « réarmer », « coincée », « JS 1 » et une phrase entière', () => {
  const { searchLessons, phrases } = require('../interface.js');
  const chercher = (lang) => { const { app } = harness({ lang }), memo = {};
    const contenu = (mi, si) => (memo[mi + '-' + si] ||= phrases([...app.lessonPhrases(mi, si)]));
    return (mot) => searchLessons(app.M(), mot, (p) => p, contenu).map((r) => `${r.module + 1}.${r.lesson + 1}`); };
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
  for (const [lang, mention] of [['fr', 'Signé au clavier'], ['en', 'Signed by keyboard']]) {
    const h = harness({ lang });
    const { app } = h;
    const window = {};
    new Function('window', lire('pdf.js'))(window);
    h.lireModule(2);
    Object.assign(app.state, { view: 'module', attempts: { 2: 80 } });
    app.sigTaper();                                      // sans nom : refusé
    assert.equal(app.sigEmpty(), true);
    assert.notEqual(app.state.attError, '');
    app.state.name = 'Alice Tremblay';
    app.renderVals().sig.taper();
    assert.equal(app.sigEmpty(), false);
    assert.equal(app.state.attError, '');
    h.passer(80);
    assert.equal(h.elements['rb-annonce'].textContent, mention + ' : Alice Tremblay');
    const pdf = Buffer.from(window.RodbotPdf.attestation(app.certPdfPayload())).toString('latin1');
    assert.ok(pdf.includes(mention.replace('é', '\\351')), 'mention sur le PDF');
    app.sigClear();
    assert.equal(app.sigEmpty(), true);
    app.sigStrokes = [[{ x: 1, y: 1 }]];                 // un simple tapotement ne signe toujours pas
    assert.equal(app.sigEmpty(), true);
  }
  assert.equal(lire('index.html').split('class="rb-sig-clavier" onClick="{{ sig.taper }}"').length - 1, 6);
  // bouton éteint tant que le propriétaire n'a pas accepté cette signature au registre
  assert.equal(lire('index.html').split('<sc-if value="{{ sig.clavier }}" hint-placeholder-val="{{ false }}"><button type="button" class="rb-sig-clavier"').length - 1, 6);
  assert.match(source, /var SIGNATURE_CLAVIER = false;/);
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
  const noms = lire('simulateur/js/i18n.js');
  for (const lang of ['fr', 'en']) {
    const h = harness({ lang });
    for (let i = 0; i < 8; i++) for (const view of ['module', 'quiz']) {
      h.lireModule(i);
      Object.assign(h.app.state, { view, graded: view === 'quiz', lastScore: 40, qResults: [false, true, false, true, false] });
      const p = h.app.renderVals().pratique;
      assert.equal(p.montrer, [3, 5, 6, 7].includes(i), `${lang} ${view} module ${i + 1}`);
      assert.equal(p.href, 'simulateur/index.html' + (lang === 'en' ? '?lang=en' : ''));
      p.scenarios.forEach((s) => assert.ok(noms.includes(`'${s.titre}'`), 'scénario inconnu du simulateur : ' + s.titre));
    }
  }
  assert.equal(lire('index.html').split('data-rb-pratique').length - 1, 4, 'module et résultat, français et anglais');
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
