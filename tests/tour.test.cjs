const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');

const source = readFileSync(join(__dirname, '..', '3d', 'js', 'tour.js'), 'utf8');
const modulePromise = import(`data:text/javascript;base64,${Buffer.from(source).toString('base64')}`);
const flush = async () => { await Promise.resolve(); await Promise.resolve(); };

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

async function harness(t, options = {}) {
  const { createTour } = await modulePromise;
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const visits = [];
  const states = [];
  const tour = createTour({
    count: () => 3,
    dwell: 6000,
    onChange: (state) => states.push(state),
    visit: async (index) => { visits.push(index); return true; },
    ...options
  });
  t.after(() => tour.destroy());
  return { tour, visits, states };
}

test('visits each step, waits after arrival, and completes after the last dwell', async (t) => {
  const first = deferred();
  const calls = [];
  const { tour } = await harness(t, {
    count: () => 2,
    visit: (index) => { calls.push(index); return calls.length === 1 ? first.promise : true; }
  });
  assert.deepEqual(tour.getState(), { status: 'idle', index: 0, total: 2 });
  tour.start();
  t.mock.timers.tick(30000);
  await flush();
  assert.deepEqual(calls, [0], 'flight time does not consume the reading time');
  first.resolve(true);
  await flush();
  t.mock.timers.tick(5999);
  assert.deepEqual(calls, [0]);
  t.mock.timers.tick(1);
  await flush();
  assert.deepEqual(calls, [0, 1]);
  t.mock.timers.tick(6000);
  assert.deepEqual(tour.getState(), { status: 'complete', index: 1, total: 2 });
  t.mock.timers.tick(60000);
  assert.deepEqual(calls, [0, 1]);
});

test('stop/start ignores the old flight even when it resolves after the new flight', async (t) => {
  const flights = [];
  const { tour } = await harness(t, {
    visit: (index) => { const flight = deferred(); flights.push({ index, ...flight }); return flight.promise; }
  });
  tour.start(2);
  tour.stop();
  tour.start();
  assert.deepEqual(flights.map((flight) => flight.index), [2, 0]);
  flights[1].resolve(true);
  await flush();
  t.mock.timers.tick(1000);
  flights[0].resolve(true);
  await flush();
  t.mock.timers.tick(5000);
  assert.deepEqual(flights.map((flight) => flight.index), [2, 0, 1]);
  t.mock.timers.tick(1000);
  assert.deepEqual(flights.map((flight) => flight.index), [2, 0, 1], 'old flight cannot schedule another advance');
});

test('stop/start cancels a pending reading timer and restarts at zero', async (t) => {
  const { tour, visits } = await harness(t);
  tour.start(1);
  await flush();
  t.mock.timers.tick(5999);
  tour.stop();
  assert.deepEqual(tour.getState(), { status: 'idle', index: 0, total: 3 });
  tour.start();
  await flush();
  t.mock.timers.tick(1);
  assert.deepEqual(visits, [1, 0]);
  t.mock.timers.tick(5999);
  assert.deepEqual(visits, [1, 0, 1]);
});

test('pause during a flight blocks advancement and resume revisits the same step', async (t) => {
  const flights = [];
  const { tour } = await harness(t, {
    visit: (index) => { const flight = deferred(); flights.push({ index, ...flight }); return flight.promise; }
  });
  tour.start(1);
  tour.pause();
  flights[0].resolve(true);
  await flush();
  t.mock.timers.tick(60000);
  assert.deepEqual(tour.getState(), { status: 'paused', index: 1, total: 3 });
  assert.equal(flights.length, 1);
  tour.resume();
  assert.deepEqual(flights.map((flight) => flight.index), [1, 1]);
  flights[1].resolve(true);
  await flush();
  t.mock.timers.tick(5999);
  assert.equal(flights.length, 2);
  t.mock.timers.tick(1);
  assert.deepEqual(flights.map((flight) => flight.index), [1, 1, 2]);
});

test('pause during reading cancels the old timer and gives a full dwell after resuming', async (t) => {
  const { tour, visits } = await harness(t);
  tour.start();
  await flush();
  t.mock.timers.tick(5000);
  tour.pause();
  t.mock.timers.tick(20000);
  assert.deepEqual(visits, [0]);
  tour.resume();
  await flush();
  t.mock.timers.tick(5999);
  assert.deepEqual(visits, [0, 0]);
  t.mock.timers.tick(1);
  assert.deepEqual(visits, [0, 0, 1]);
});

test('next and previous preserve playing or paused and invalidate pending visits', async (t) => {
  const oldFlight = deferred();
  const calls = [];
  const { tour } = await harness(t, {
    visit: (index) => { calls.push(index); return calls.length === 1 ? oldFlight.promise : true; }
  });
  tour.start();
  tour.next();
  await flush();
  oldFlight.resolve(false);
  await flush();
  assert.deepEqual(tour.getState(), { status: 'playing', index: 1, total: 3 });
  tour.previous();
  await flush();
  assert.deepEqual(tour.getState(), { status: 'playing', index: 0, total: 3 });
  tour.pause();
  tour.next();
  await flush();
  assert.deepEqual(tour.getState(), { status: 'paused', index: 1, total: 3 });
  tour.previous();
  await flush();
  t.mock.timers.tick(60000);
  assert.deepEqual(tour.getState(), { status: 'paused', index: 0, total: 3 });
  assert.deepEqual(calls, [0, 1, 0, 1, 0]);
});

test('a cancelled or rejected active flight pauses without advancing', async (t) => {
  let rejectVisit = false;
  const { tour } = await harness(t, {
    visit: async () => { if (rejectVisit) throw new Error('camera unavailable'); return false; }
  });
  tour.start();
  await flush();
  assert.equal(tour.getState().status, 'paused');
  rejectVisit = true;
  tour.resume();
  await flush();
  t.mock.timers.tick(60000);
  assert.deepEqual(tour.getState(), { status: 'paused', index: 0, total: 3 });
});

test('an empty tour completes without a camera call and explicit start indices are bounded', async (t) => {
  let length = 0;
  const { tour, visits } = await harness(t, { count: () => length });
  tour.start();
  assert.deepEqual(tour.getState(), { status: 'complete', index: 0, total: 0 });
  assert.deepEqual(visits, []);
  length = 2;
  tour.start(50);
  assert.deepEqual(tour.getState(), { status: 'playing', index: 1, total: 2 });
  tour.start(-4);
  assert.deepEqual(visits, [1, 0]);
});

test('destroy prevents later async work and calls from restarting the tour', async (t) => {
  const flight = deferred();
  const { tour, states } = await harness(t, { visit: () => flight.promise });
  tour.start();
  tour.destroy();
  const notifications = states.length;
  flight.resolve(true);
  await flush();
  t.mock.timers.tick(60000);
  tour.start();
  tour.resume();
  tour.next();
  tour.previous();
  tour.stop();
  assert.equal(states.length, notifications);
  assert.deepEqual(tour.getState(), { status: 'idle', index: 0, total: 3 });
});

test('onChange may synchronously stop a start before any camera visit begins', async (t) => {
  const { createTour } = await modulePromise;
  let calls = 0;
  const tour = createTour({
    count: () => 2,
    visit: async () => { calls++; return true; },
    onChange: (state) => { if (state.status === 'playing') tour.stop(); }
  });
  t.after(() => tour.destroy());
  tour.start();
  await flush();
  assert.equal(calls, 0);
  assert.equal(tour.getState().status, 'idle');
});

/* ---------- Visite guidée de l'app (app.js) ----------
   Le vrai app.js, sans navigateur : « Retour » et ce que dit la carte. */
function app({ lang = 'fr' } = {}) {
  const vm = require('node:vm');
  const storage = new Map([['rodbot_lang', lang]]), noeuds = {}, sauts = [], pile = [null];
  const noeud = () => ({ style: {}, setAttribute() {}, focus() {}, offsetHeight: 200, set innerHTML(t) { this.texte = t; for (const [, id] of t.matchAll(/id="([\w-]+)"/g)) noeuds[id] = noeud(); }, get parentNode() { return { removeChild: (n) => { delete noeuds[n.id]; } }; } });
  const N = { ici: 0, sorti: false };
  const historique = { get state() { return pile[N.ici]; }, pushState(s) { pile.length = N.ici + 1; pile.push(s); N.ici++; }, go(n) { sauts.push(n); } };
  const context = vm.createContext({
    console, Date, navigator: { onLine: true }, history: historique, requestAnimationFrame: (f) => f(),
    localStorage: { getItem: (k) => storage.get(k) ?? null, setItem: (k, v) => { storage.set(k, String(v)); }, removeItem: (k) => { storage.delete(k); } },
    document: {
      hidden: false, readyState: 'loading', addEventListener() {}, getElementById: (id) => noeuds[id] || null, querySelectorAll: () => [], querySelector: () => null,
      createElement: noeud, body: { appendChild: (n) => { noeuds[n.id] = n; } }
    },
    window: { addEventListener() {}, removeEventListener() {}, scrollTo() {}, scrollY: 0, innerHeight: 740, history: historique },
    setTimeout: () => 0, clearTimeout() {}, fetch: () => new Promise(() => {})
  });
  vm.runInContext(readFileSync(join(__dirname, '..', 'app.js'), 'utf8'), context, { filename: 'app.js' });
  vm.runInContext('fullRender=function(){ COMP.syncHistory(); }; softRender=function(){}; COMP=new Component({});', context);
  const a = context.COMP;
  /* Le navigateur exécute les reculs demandés par l'app, puis ceux de la personne. */
  N.arrive = (retours = 0) => {
    if (retours) sauts.push(-retours);
    while (sauts.length && !N.sorti) { N.ici += sauts.shift(); if (N.ici < 0) { N.sorti = true; return; } a.retourRecu({ state: pile[N.ici] }); }
  };
  return { a, N, context, storage, etape: () => a._tourStep ?? null, carte: () => noeuds['rb-tour'] && noeuds['rb-tour'].texte, ecran: () => [a.state.view, a.state.home] };
}

test('visite guidée : « Retour » la ferme à toutes les étapes, et ne quitte l’app qu’ensuite', () => {
  // Ouverte de l'accueil, du parcours, d'un module ou de « Mon suivi », puis avancée de 0 à 6 étapes.
  const depuis = [() => {}, (a) => a.goFormation(), (a) => a.openModule(1), (a) => { a.goFormation(); a.openModule(1); }, (a) => a.openSuivi()];
  for (const ouvrir of depuis) for (let n = 0; n < 7; n++) for (const attendre of [true, false]) {
    const { a, N, etape, carte, ecran } = app();
    ouvrir(a); N.arrive(); a.tourReplay(); if (attendre) N.arrive();
    for (let i = 0; i < n; i++) { a.tourNext(); if (attendre) N.arrive(); }
    N.arrive();
    const ou = `${depuis.indexOf(ouvrir)}, étape ${n + 1}`;
    assert.equal(etape(), n, ou); assert.ok(carte(), ou);
    N.arrive(1);
    assert.deepEqual([etape(), carte(), N.sorti, ecran()], [null, undefined, false, ['home', n >= 1 && n <= 4 ? 'formation' : 'choix']], ou);
    N.arrive(1); if (n >= 1 && n <= 4) { assert.deepEqual([N.sorti, ecran()], [false, ['home', 'choix']], ou); N.arrive(1); }
    assert.equal(N.sorti, true, ou + ' : aucun « Retour » dans le vide');
  }
  // « Passer » et « Terminer » : le « Retour » d'après n'est pas mangé.
  for (const n of [0, 6]) {
    const { a, N, etape, storage } = app();
    a.tourReplay(); for (let i = 0; i < n; i++) { a.tourNext(); N.arrive(); }
    n ? a.tourNext() : a.tourSkip(); N.arrive();
    assert.deepEqual([etape(), N.ici, N.sorti, storage.get('rodbot_tour_done')], [null, 0, false, '1']);
    N.arrive(1); assert.ok(N.sorti);
  }
});

test('à l’accueil, « Retour » ferme « Pas vous ? » ; la question de veille, elle, attend une réponse', () => {
  let { a, N, ecran } = app();
  Object.assign(a.state, { name: 'Alice Tremblay', nomUtilise: true });
  a.changerNom(); N.arrive(1);
  assert.deepEqual([a.state.quiEst, a.state.name, N.sorti], ['', 'Alice Tremblay', false]);
  a.setState({ quiEst: 'retour' }); N.arrive(1); N.arrive(1);
  assert.deepEqual([a.state.quiEst, N.sorti], ['retour', false], 'question contournée, ou app quittée');
  a.garderIdentite(); N.arrive(); assert.equal(N.ici, 0);
  // Visite ouverte au réveil : la question prend sa place, une seule entrée.
  a.tourReplay(); a._activite = 1; a.hasLocalProgress = () => true; a.reposEcran = () => {};
  assert.equal(a.verifierVeille(), true); N.arrive();
  assert.deepEqual([a.state.quiEst, a._tourStep, N.ici], ['retour', null, 1]);
  // « C'est moi, je corrige mon nom » à l'accueil : « Mon suivi » s'ouvre, et reste ouvert.
  let b = app(); b.context.ROOT = { querySelector: () => null, querySelectorAll: () => [], classList: { add() {}, remove() {} } };
  Object.assign(b.a.state, { name: 'Alice Tremblay', nomUtilise: true });
  b.a.changerNom(); b.a.corrigerNom(); b.N.arrive();
  assert.deepEqual([b.ecran()[0], b.N.ici], ['suivi', 1]);
  b.N.arrive(1); assert.deepEqual([b.ecran(), b.N.sorti], [['home', 'choix'], false]);
});

test('visite guidée, étape 5 : toucher son nom, signer, puis enregistrer', () => {
  for (const [lang, ordre, bouton] of [
    ['fr', /Touchez votre nom<\/strong> dans la liste\..*Signez<\/strong> dans le cadre\..*« Enregistrer mon attestation »/, 'Enregistrer mon attestation'],
    ['en', /Tap your name<\/strong> in the list\..*Sign<\/strong> in the box\..*“Save my certificate”/, 'Save my certificate']]) {
    const { a, carte } = app({ lang });
    a.tourReplay(); for (let i = 0; i < 4; i++) a.tourNext();
    assert.match(carte(), ordre);
    assert.doesNotMatch(carte(), /est enregistré|is saved/, 'le nom touché n’enregistre rien');
    a.tourSkip(); a.openModule(1); a.state.attempts = { 1: 80 };
    assert.equal(a.renderVals().modAtt.btnLabel.replace(/\W+$/, ''), bouton, 'le bouton porte ces mots');
  }
});
