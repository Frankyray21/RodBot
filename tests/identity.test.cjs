const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '..', 'app.js'), 'utf8');
const plain = (value) => JSON.parse(JSON.stringify(value));
const flush = () => new Promise((resolve) => setImmediate(resolve));

function harness() {
  const storage = new Map();
  const timers = new Map();
  const requests = [];
  const events = {};
  let timerId = 0;
  let renderedSuggestions = 0;
  const localStorage = {
    get length() { return storage.size; },
    getItem(key) { return storage.get(key) ?? null; },
    setItem(key, value) { storage.set(key, String(value)); },
    removeItem(key) { storage.delete(key); },
    key(index) { return [...storage.keys()][index] ?? null; }
  };
  const document = {
    hidden: false, readyState: 'loading',
    addEventListener(name, callback) { events[name] = callback; },
    getElementById() { return null; },
    querySelectorAll() { return []; }
  };
  const context = vm.createContext({
    console, Date, localStorage, document, navigator: { onLine: true },
    window: { addEventListener() {}, scrollTo() {} },
    setTimeout(callback, ms) {
      const id = ++timerId;
      timers.set(id, { callback, ms });
      return id;
    },
    clearTimeout(id) { timers.delete(id); },
    fetch(url, options) {
      return new Promise((resolve, reject) => requests.push({
        url, options,
        resolve(data) { resolve({ json: async () => data }); },
        reject() { reject(new Error('Mock network failure')); }
      }));
    }
  });
  vm.runInContext(source, context, { filename: 'app.js' });
  vm.runInContext('fullRender=function(){}; softRender=function(){}; COMP=new Component({});', context);
  const app = context.COMP;
  app.renderSuggestionsUI = () => { renderedSuggestions += 1; };
  app.sigDataUrl = () => 'data:image/png;base64,mock-signature';
  return {
    app, context, storage, timers, requests, events, localStorage,
    get renderedSuggestions() { return renderedSuggestions; },
    runDelay(ms) {
      for (const [id, timer] of [...timers]) {
        if (timer.ms === ms) { timers.delete(id); timer.callback(); }
      }
    },
    identify(name = 'Alice', id = 'alice-id') {
      app.state.name = name;
      app.state.attEmpId = id;
    },
    answerModule() {
      Object.assign(app.state, {
        view: 'quiz', activeId: 2, openKey: '2-1', graded: true,
        qIdx: 4, qSel: 1, qChecked: true, qResults: [true, true, false, true, true],
        lastScore: 80, lastPassed: true, completed: { 2: { score: 80 } }, attempts: { 2: 80 }
      });
      app.sigStrokes = [[...Array(8)].map((_, i) => ({ x: i, y: i }))];
    }
  };
}

test('clearing identity resets the local assessment, signature, clocks and view', () => {
  const h = harness();
  h.identify(); h.answerModule();
  Object.assign(h.app.state, {
    mpage: 12, imgView: { src: 'photo' }, manualDetailKey: '2-1',
    attRemind: true, attDone: true, attLinked: true, attSending: true,
    attError: 'previous error', rrcInfoOpen: true, showInstallHelp: true,
    suiviHist: [{ name: 'Alice' }], suiviHistState: 'ok',
    qbFb: { '2-1': { vote: 'down' } }, qbCommentKey: '2-1', qbComment: 'private feedback'
  });
  h.app._attRemindAction = () => assert.fail('Old action must not be called');
  vm.runInContext('ptEnter(2,"quiz")', h.context);
  for (const key of ['rodbot_formation_v3', 'rodbot_prog_dirty', 'rodbot_prog_pull_t', 'rodbot_reprise_v1', 'rodbot_pt_page_0', 'rodbot_pt_quiz_7']) {
    h.storage.set(key, 'old');
  }
  for (const key of ['rodbot_lang', 'rodbot_tour_done', 'tms_progress', 'other-site']) h.storage.set(key, 'keep');
  h.app.clearIdentity();
  const state = plain(h.app.state);
  assert.equal(state.view, 'home');
  assert.equal(state.activeId, null);
  for (const key of ['name', 'attEmpId', 'attError', 'qbComment', 'suiviHistState']) assert.equal(state[key], '');
  for (const key of ['graded', 'qChecked', 'lastPassed', 'attDone', 'attLinked', 'attSending', 'attRemind', 'rrcInfoOpen', 'showInstallHelp']) assert.equal(state[key], false);
  for (const key of ['openKey', 'manualDetailKey', 'mpage', 'imgView', 'qSel', 'qbCommentKey', 'suiviHist']) assert.equal(state[key], null);
  for (const key of ['completed', 'attempts', 'answers', 'qbFb']) assert.deepEqual(state[key], {});
  assert.deepEqual(state.qResults, []);
  assert.equal(state.lastScore, 0);
  assert.equal(state.qIdx, 0);
  assert.deepEqual(plain(h.app.sigStrokes), []);
  assert.equal(h.app._attRemindAction, null);
  assert.deepEqual(plain(h.context.PT), { pid: null, page: null, quiz: null });
  h.runDelay(600);
  vm.runInContext('ptFlush()', h.context);
  assert.deepEqual([...h.storage.keys()].sort(), ['other-site', 'rodbot_lang', 'rodbot_tour_done', 'tms_progress']);
  assert.equal(h.requests.length, 0);
});

test('clearing identity cancels pending suggestions, history and progress timers', () => {
  const h = harness();
  h.identify(); h.answerModule();
  h.app.state.view = 'suivi';
  h.app.setName({ target: { value: 'Alice new' } });
  h.app.progPushSoon();
  h.app.clearIdentity();
  h.runDelay(250); h.runDelay(700); h.runDelay(4000);
  assert.equal(h.requests.length, 0);
});

test('stale suggestions cannot reappear after clearing and choosing the same name', async () => {
  const h = harness();
  h.identify();
  h.app.fetchEmpSuggestions('Alice'); h.runDelay(250);
  assert.equal(h.requests.length, 1);
  h.app.clearIdentity(); h.identify();
  h.requests[0].resolve({ ok: true, results: [{ name: 'Alice', id: 'alice-id' }] });
  await flush();
  assert.deepEqual(plain(h.app.state.attSug), []);
  assert.equal(h.renderedSuggestions, 0);
});

test('suggestions use only the latest query, including when the name is erased', async () => {
  const h = harness();
  h.app.setName({ target: { value: 'Alice' } }); h.runDelay(250);
  h.app.setName({ target: { value: 'Alina' } }); h.runDelay(250);
  h.requests[1].resolve({ ok: true, results: [{ name: 'Alina', id: 'alina-id' }] });
  await flush();
  h.requests[0].resolve({ ok: true, results: [{ name: 'Alice', id: 'alice-id' }] });
  await flush();
  assert.equal(h.app.state.attSug[0].name, 'Alina');
  h.app.fetchEmpSuggestions('Alina'); h.runDelay(250);
  h.app.setName({ target: { value: '' } });
  h.requests[2].resolve({ ok: true, results: [{ name: 'Alina', id: 'alina-id' }] });
  await flush();
  assert.deepEqual(plain(h.app.state.attSug), []);
});

test('« Mon suivi » : la suggestion de nom reste à l\'écran jusqu\'au toucher', async () => {
  const h = harness();
  let rendus = 0; h.context.__rendu = () => { rendus += 1; };
  vm.runInContext('fullRender=function(){ __rendu(); };', h.context);
  h.app.state.view = 'suivi';
  h.context.__nom = 'Alice';
  vm.runInContext('SOFT=true; COMP.setName({target:{value:__nom}}); SOFT=false;', h.context);
  h.runDelay(250);
  h.requests[0].resolve({ ok: true, results: [{ name: 'Alice Tremblay', id: 'alice-id' }] });
  await flush();
  h.runDelay(700);                                        // l'historique part en silence : le champ n'est pas recréé
  assert.match(h.requests[1].url, /\?hist=Alice$/);
  assert.equal(rendus, 0);
  h.requests[1].resolve({ ok: true, results: [], progress: null });
  await flush();
  assert.equal(rendus, 0, 'rien à montrer : aucun rendu, la suggestion reste');
  assert.equal(h.app.state.attSug.length, 1);
  h.app.pickSuggestion(h.app.state.attSug[0]);            // la toucher montre ses attestations
  h.requests.at(-1).resolve({ ok: true, results: [{ module: 'Module 3', date: '1 déc. 2026', score: '80 %' }], progress: null });
  await flush();
  assert.equal(h.app.state.suiviHist.length, 1);
  assert.deepEqual(plain(h.app.state.attSug), []);
});

test('stale progress pull cannot restore another session or write its pull timestamp', async () => {
  const h = harness();
  h.identify();
  h.app.progPullNow(true);
  h.app.clearIdentity(); h.identify('Bob', 'bob-id');
  h.requests[0].resolve({ ok: true, progress: { pq: { 2: { s: 100, done: true } } } });
  await flush();
  assert.deepEqual(plain(h.app.state.completed), {});
  assert.equal(h.storage.has('rodbot_prog_pull_t'), false);
});

test('current progress pull still merges scores without changing the backend contract', async () => {
  const h = harness();
  h.identify(); h.app.progPullNow(true);
  assert.match(h.requests[0].url, /\?progress=Alice$/);
  h.requests[0].resolve({ ok: true, progress: { pq: { 2: { s: 80, done: true } } } });
  await flush();
  assert.equal(h.app.state.completed[2].score, 80);
  assert.equal(h.storage.has('rodbot_prog_pull_t'), true);
});

test('old push success cannot clear the new identity pending marker', async () => {
  const h = harness();
  h.identify(); h.answerModule(); h.app.progPush();
  const payload = JSON.parse(h.requests[0].options.body);
  assert.deepEqual(payload, { type: 'progress', name: 'Alice', data: { v: 1, pq: { 2: { s: 80, done: true } } } });
  h.app.clearIdentity(); h.identify('Bob', 'bob-id'); h.storage.set('rodbot_prog_dirty', '1');
  h.requests[0].resolve({ ok: true });
  await flush();
  assert.equal(h.storage.get('rodbot_prog_dirty'), '1');
});

test('old push failure cannot recreate a cleared pending marker', async () => {
  const h = harness();
  h.identify(); h.answerModule(); h.app.progPush();
  h.app.clearIdentity(); h.requests[0].reject();
  await flush();
  assert.equal(h.storage.has('rodbot_prog_dirty'), false);
});

test('current push success and failure retain their original behavior', async () => {
  const h = harness();
  h.identify(); h.answerModule(); h.storage.set('rodbot_prog_dirty', '1');
  h.app.progPush(); h.requests[0].resolve({ ok: true }); await flush();
  assert.equal(h.storage.has('rodbot_prog_dirty'), false);
  h.app.progPush(); h.requests[1].reject(); await flush();
  assert.equal(h.storage.get('rodbot_prog_dirty'), '1');
});

test('old history success or failure cannot affect a new identity', async () => {
  for (const fail of [false, true]) {
    const h = harness(); h.identify(); h.app.fetchSuiviHist();
    h.app.clearIdentity(); h.identify('Bob', 'bob-id');
    if (fail) h.requests[0].reject();
    else h.requests[0].resolve({ ok: true, results: [{ name: 'Alice' }], progress: { pq: { 1: { s: 100, done: true } } } });
    await flush();
    assert.equal(h.app.state.suiviHist, null);
    assert.equal(h.app.state.suiviHistState, '');
    assert.deepEqual(plain(h.app.state.completed), {});
  }
});

test('current history still renders its response', async () => {
  const h = harness(); h.identify(); h.app.fetchSuiviHist();
  h.requests[0].resolve({ ok: true, results: [{ module: '02' }] }); await flush();
  assert.equal(h.app.state.suiviHistState, 'ok');
  assert.equal(h.app.state.suiviHist[0].module, '02');
});

test('old attestation success, refusal and error cannot clear the new signature or show a receipt', async () => {
  for (const outcome of ['success', 'refused', 'error']) {
    const h = harness(); h.identify(); h.answerModule();
    h.app.postAttestation({ module: '03', score: '80 %' });
    const payload = JSON.parse(h.requests[0].options.body);
    assert.equal(payload.name, 'Alice'); assert.equal(payload.employeeId, 'alice-id');
    assert.equal(payload.signature, 'data:image/png;base64,mock-signature');
    assert.equal(payload.module, '03'); assert.equal(payload.score, '80 %');
    h.app.clearIdentity(); h.identify('Bob', 'bob-id'); h.answerModule();
    if (outcome === 'error') h.requests[0].reject();
    else h.requests[0].resolve(outcome === 'success' ? { ok: true, linked: true } : { ok: false, error: 'Refused Alice' });
    await flush();
    assert.equal(h.app.state.attDone, false);
    assert.equal(h.app.state.attLinked, false);
    assert.equal(h.app.state.attError, '');
    assert.equal(h.app.sigStrokes[0].length, 8);
  }
});

test('current attestation response still records success and clears its signature', async () => {
  const h = harness(); h.identify(); h.answerModule();
  h.app.postAttestation({ module: '03', score: '80 %' });
  h.requests[0].resolve({ ok: true, linked: true }); await flush();
  assert.equal(h.app.state.attDone, true);
  assert.equal(h.app.state.attLinked, true);
  assert.equal(h.app.state.attSending, false);
  assert.deepEqual(plain(h.app.sigStrokes), []);
});

test('an attestation response from a previous screen cannot mark another module as sent', async () => {
  const h = harness(); h.identify(); h.answerModule();
  h.app.postAttestation({ module: '03', score: '80 %' });
  h.app.openModule(4);
  h.requests[0].resolve({ ok: true, linked: true }); await flush();
  assert.equal(h.app.state.activeId, 4);
  assert.equal(h.app.state.attDone, false);
});

test('name editing invalidates old requests and signature but preserves the anonymous quiz', async () => {
  const h = harness(); h.answerModule();
  h.app.setName({ target: { value: 'Alice' } });
  h.app.progPullNow(true);
  h.app.setName({ target: { value: 'Bob' } });
  h.requests[0].resolve({ ok: true, progress: { pq: { 1: { s: 100, done: true } } } }); await flush();
  assert.equal(h.app.state.name, 'Bob');
  assert.equal(h.app.state.lastScore, 80);
  assert.equal(h.app.state.completed[2].score, 80);
  assert.equal(h.app.state.completed[1], undefined);
  assert.deepEqual(plain(h.app.sigStrokes), []);
});

test('selecting an employee invalidates previous identity responses and starts a fresh pull', async () => {
  const h = harness(); h.identify(); h.answerModule(); h.app.progPullNow(true);
  h.app.pickSuggestion({ name: 'Bob', id: 'bob-id' });
  assert.equal(h.requests.length, 2);
  assert.match(h.requests[1].url, /\?progress=Bob$/);
  h.requests[0].resolve({ ok: true, progress: { pq: { 1: { s: 100, done: true } } } }); await flush();
  assert.equal(h.app.state.name, 'Bob');
  assert.equal(h.app.state.completed[1], undefined);
  assert.deepEqual(plain(h.app.sigStrokes), []);
});

/* ---------- Tablette partagée : veille et changement de personne ---------- */
const MIN = 60 * 1000;
const inscrire = (h) => { h.identify(); h.answerModule(); h.app.state.read = { '2-0': 1 }; h.app.persist(); };

test('après plus de 30 min de veille, on demande qui est là avant toute écriture au nom du précédent', () => {
  const h = harness(); inscrire(h);
  h.app._activite = Date.now() - 29 * MIN;
  assert.equal(h.app.verifierVeille(), false);
  h.app._activite = Date.now() - 31 * MIN;
  assert.equal(h.app.verifierVeille(), true);
  assert.equal(h.app.state.quiEst, 'retour');
  const q = h.app.renderVals().quiEst;
  assert.match(q.titre, /toujours Alice/);
  assert.equal(q.annuler, null);              // il faut répondre
  h.app.navBackOne(); assert.equal(h.app.state.quiEst, 'retour');
  // Recharger la page ne contourne pas la question : l'activité n'a pas été rafraîchie.
  h.storage.delete('rodbot_activite_v1'); h.app.noterActivite();
  assert.equal(h.storage.has('rodbot_activite_v1'), false);
});

/* Démarre la vraie page (bootRodbot) sans écran : minuteries et événements réels du fichier. */
function demarrer(h, donnees) {
  for (const [cle, valeur] of Object.entries(donnees)) h.storage.set(cle, valeur);
  const ecouteurs = {};
  Object.assign(h.context, {
    setInterval() {}, clearInterval() {},
    DOMParser: function () { this.parseFromString = () => ({ getElementById: () => ({}) }); }
  });
  h.context.window.addEventListener = (nom, cb) => { (ecouteurs[nom] ||= []).push(cb); };
  h.context.document.documentElement = { setAttribute() {} };
  h.context.document.getElementById = (id) => (id.startsWith('rb-template') ? { textContent: '' } : null);
  vm.runInContext('bootRodbot()', h.context);
  return { app: vm.runInContext('COMP', h.context), envoyer: (nom) => (ecouteurs[nom] || []).forEach((cb) => cb({})) };
}

test('écran allumé, 30 min sans toucher : la question est posée, rien n\'est effacé en silence', () => {
  for (const nom of ['', 'Nom Inconnu', 'Alice']) {
    const h = harness();
    const { app, envoyer } = demarrer(h, {
      rodbot_formation_v3: JSON.stringify({ name: nom, completed: { 2: { score: 80 } }, attempts: { 2: 80 }, read: { '2-0': 1, '2-1': 1 } })
    });
    if (nom === 'Alice') app.state.attEmpId = 'alice-id';
    envoyer('pointerdown');                          // dernier toucher avant la pause
    app._activite = Date.now() - 31 * MIN;           // 31 minutes passent, écran allumé
    h.runDelay(30 * MIN);
    assert.equal(app.state.quiEst, 'retour', `question posée (${nom || 'sans nom'})`);
    assert.deepEqual(plain(app.state.read), { '2-0': 1, '2-1': 1 });
    app.renderVals().quiEst.moi();                   // « Oui »
    assert.equal(app.state.quiEst, '');
    assert.equal(app.state.name, nom);
    assert.deepEqual(plain(app.state.completed), { 2: { score: 80 } });
    assert.deepEqual(plain(app.state.read), { '2-0': 1, '2-1': 1 });
    // Nouvelle pause, autre personne : « Non » remet tout à zéro.
    envoyer('pointerdown');
    app._activite = Date.now() - 31 * MIN;
    h.runDelay(30 * MIN);
    app.renderVals().quiEst.autre();
    assert.equal(app.state.name, '');
    assert.deepEqual(plain(app.state.completed), {});
    assert.deepEqual(plain(app.state.read), {});
  }
});

test('une heure de pratique dans l\'atelier 3D n\'est pas une veille : au retour, aucune question', () => {
  const h = harness();
  const { app, envoyer } = demarrer(h, { rodbot_formation_v3: JSON.stringify({ name: 'Alice', read: { '2-0': 1 } }) });
  envoyer('pointerdown');
  app._activite = Date.now() - 60 * MIN;                               // formation laissée ouverte il y a une heure
  h.storage.set('rodbot_activite_v1', String(Date.now() - 2 * MIN));   // l'atelier a noté le dernier toucher
  envoyer('pageshow');
  assert.equal(app.state.quiEst, '');
  app._activite = Date.now() - 60 * MIN;                               // et l'atelier laissé seul depuis 40 min : on demande
  h.storage.set('rodbot_activite_v1', String(Date.now() - 40 * MIN));
  envoyer('pageshow');
  assert.equal(app.state.quiEst, 'retour');
});

test('l\'atelier 3D, la vue éclatée et le simulateur notent l\'heure du dernier toucher, sauf après 30 min d\'absence', () => {
  for (const page of ['3d/index.html', '3d/eclate.html', 'simulateur/index.html']) {
    const html = readFileSync(join(__dirname, '..', page), 'utf8');
    const script = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes('rodbot_activite_v1'));
    assert.ok(script, page);
    const garde = new Map(), sur = {};
    vm.runInNewContext(script, {
      Date, window: { addEventListener: (nom, cb) => { sur[nom] = cb; } },
      localStorage: { getItem: (k) => garde.get(k) ?? null, setItem: (k, v) => garde.set(k, String(v)) }
    });
    sur.pointerdown();
    assert.equal(garde.size, 0, 'formation jamais ouverte ici : rien à noter');
    const vieille = String(Date.now() - 40 * MIN);
    garde.set('rodbot_activite_v1', vieille); sur.pointerdown();
    assert.equal(garde.get('rodbot_activite_v1'), vieille, 'après 40 min, un autre a pu prendre la tablette');
    garde.set('rodbot_activite_v1', String(Date.now() - 20 * MIN)); sur.wheel();
    assert.ok(Date.now() - Number(garde.get('rodbot_activite_v1')) < 5000, page);
  }
});

test('le titre de l\'onglet suit la langue', () => {
  const h = harness(); const pose = {};
  h.context.document.documentElement = { setAttribute(k, v) { pose[k] = v; } };
  h.app.setLang('en');
  assert.deepEqual([pose.lang, h.context.document.title], ['en', 'Operator training, RodBot LP']);
  h.app.setLang('fr');
  assert.deepEqual([pose.lang, h.context.document.title], ['fr', 'Formation opérateur, RodBot LP']);
});

test('quitter un quiz raté sans l\'enregistrer : on parle du résultat, pas d\'une réussite', () => {
  const h = harness(); h.answerModule(); h.app.state.lastPassed = false; h.app.state.lastScore = 0;
  h.app.state.attRemind = true;
  assert.equal(h.app.renderVals().attRemind.msg, 'Sinon, votre résultat ne sera pas au registre.');
});

test('la question de la veille ferme la visite guidée et dit la durée juste', () => {
  const h = harness(); inscrire(h);
  h.app._tourStep = 1; h.app._activite = Date.now() - 45 * MIN;
  assert.equal(h.app.verifierVeille(), true);
  assert.equal(h.app._tourStep, null);
  assert.match(h.app.renderVals().quiEst.texte, /plus de 30 minutes/);
  h.app.state.lang = 'en';
  assert.match(h.app.renderVals().quiEst.texte, /more than 30 minutes/);
});

test('« Oui, c\'est moi » : rien n\'est perdu ; « Non » : le suivant repart à zéro', () => {
  const h = harness(); inscrire(h);
  h.app._activite = Date.now() - 45 * MIN; h.app.verifierVeille();
  h.app.renderVals().quiEst.moi();
  assert.equal(h.app.state.quiEst, '');
  assert.equal(h.app.state.name, 'Alice');
  assert.deepEqual(plain(h.app.state.read), { '2-0': 1 });
  assert.equal(h.app.verifierVeille(), false);
  h.app._activite = Date.now() - 45 * MIN; h.app.verifierVeille();
  h.app.renderVals().quiEst.autre();
  assert.equal(h.app.state.name, '');
  assert.deepEqual(plain(h.app.state.completed), {});
  assert.deepEqual(plain(h.app.state.read), {});
  assert.equal(h.app.state.quiEst, '');
});

test('appareil jamais utilisé, ou aucune formation commencée : pas de question', () => {
  const h = harness();
  h.app._activite = Date.now() - 300 * MIN;
  assert.equal(h.app.verifierVeille(), false);
  inscrire(h); h.app._activite = 0;
  assert.equal(h.app.verifierVeille(), false);
});

test('un nom confirmé ou déjà sur une attestation ne s\'efface plus en écrivant par-dessus', async () => {
  const h = harness(); h.answerModule();
  h.app.setName({ target: { value: 'Alice' } });
  assert.equal(h.app.renderVals().nomLibre, true);
  h.app.postAttestation({ module: '03', score: '80 %' });
  h.requests.at(-1).resolve({ ok: true, linked: false }); await flush();
  assert.equal(h.app.renderVals().nomFixe, true);
  assert.equal(JSON.parse(h.storage.get('rodbot_formation_v3')).nomUtilise, true);
  const b = harness(); b.identify();
  const vals = b.app.renderVals();
  assert.equal(vals.nomFixe, true); assert.equal(vals.nomLibre, false);
  vals.clearIdentity();                       // « Pas vous ? » demande d'abord, n'efface rien
  assert.equal(b.app.state.name, 'Alice');
  assert.match(b.app.renderVals().quiEst.titre, /pas Alice/);
  b.app.navBackOne(); assert.equal(b.app.state.quiEst, '');
});

test('« corriger mon nom » garde le quiz fait ici et retire les modules du mauvais dossier', async () => {
  const h = harness(); h.answerModule();      // module 2 réussi, sans nom
  h.app.pickSuggestion({ name: 'Alicia', id: 'alicia-id' });
  h.requests.at(-1).resolve({ ok: true, progress: { pq: { 0: { s: 100, done: true }, 2: { s: 100, done: true } } } });
  await flush();
  assert.equal(h.app.state.completed[0].score, 100);
  h.app.corrigerNom();
  assert.equal(h.app.state.attEmpId, '');
  assert.deepEqual(plain(h.app.state.completed), { 2: { score: 80 } });
  assert.deepEqual(plain(h.app.state.attempts), { 2: 80 });
  assert.equal(h.storage.get('rodbot_prog_dirty'), '1');   // partira au bon nom
  h.app.pickSuggestion({ name: 'Alice', id: 'alice-id' });
  h.runDelay(4000);
  const envoi = h.requests.map((r) => r.options && JSON.parse(r.options.body)).filter(Boolean).at(-1);
  assert.deepEqual(envoi, { type: 'progress', name: 'Alice', data: { v: 1, pq: { 2: { s: 80, done: true } } } });
});

test('la signature du précédent ne passe jamais sur le PDF du suivant', async () => {
  const h = harness(); inscrire(h);
  h.app.postAttestation({ module: '03', score: '80 %' });
  h.requests.at(-1).resolve({ ok: true, linked: true }); await flush();
  assert.equal(h.app.sigPdfEmpty(), false);   // la même personne n'a pas à signer deux fois
  h.app.clearIdentity(); h.identify('Bob', 'bob-id');
  assert.equal(h.app.sigPdfEmpty(), true);
});
