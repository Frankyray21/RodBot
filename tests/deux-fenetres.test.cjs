/* App installée et onglet ouverts ensemble : deux fois le vrai app.js, une seule mémoire. */
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '..', 'app.js'), 'utf8');
const CLE = 'rodbot_formation_v3';
const plain = (v) => JSON.parse(JSON.stringify(v));

function appareil() {
  const m = new Map(), etat = { bloquee: false };
  const localStorage = {
    get length() { return m.size; }, key: (i) => [...m.keys()][i] ?? null,
    getItem(k) { if (etat.bloquee) throw new Error('mémoire bloquée'); return m.get(k) ?? null; },
    setItem(k, v) { if (etat.bloquee) throw new Error('mémoire bloquée'); m.set(k, String(v)); },
    removeItem: (k) => { m.delete(k); }
  };
  const ouvrir = () => {
    const context = vm.createContext({
      console, Date, localStorage, navigator: { onLine: false },
      document: { hidden: false, readyState: 'loading', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [], querySelector: () => null },
      window: { addEventListener() {}, scrollTo() {} }, setTimeout: () => 0, clearTimeout() {}, fetch: () => new Promise(() => {})
    });
    vm.runInContext(source, context, { filename: 'app.js' });
    vm.runInContext('fullRender=function(){}; softRender=function(){}; COMP=new Component({});', context);
    return context.COMP;
  };
  return { m, etat, ouvrir, gardee: () => JSON.parse(m.get(CLE) || 'null') };
}
/* Toutes les leçons lues, puis le module réussi. */
function reussir(app, i) {
  app.M()[i].sections.forEach((_, s) => { app.state.read = { ...app.state.read, [i + '-' + s]: 1 }; });
  app.state.completed = { ...app.state.completed, [i]: { score: 100 } };
  app.state.attempts = { ...app.state.attempts, [i]: 100 };
  app.persist();
}

test('deux fenêtres : aucune n\'efface les modules, les leçons ni les temps gardés par l\'autre', () => {
  const t = appareil(), A = t.ouvrir();
  A.state.lms = { '0-0': 10000 }; reussir(A, 0);
  const B = t.ouvrir();
  reussir(B, 1); reussir(B, 2);
  B.state.lms['0-0'] += 20000; B.persist();
  A.state.lms['0-0'] += 5000;
  A.goHome(); A.openModule(4); A.persist();               // une page ouverte dans la fenêtre oubliée
  assert.deepEqual(Object.keys(t.gardee().completed), ['0', '1', '2']);
  assert.equal(Object.keys(t.gardee().read).length, [0, 1, 2].reduce((n, i) => n + A.M()[i].sections.length, 0));
  assert.equal(t.gardee().lms['0-0'], 35000);
  assert.deepEqual(Object.keys(A.state.completed), ['0', '1', '2'], 'la fenêtre A montre aussi les modules faits dans B');
  A.state.attempts = { ...A.state.attempts, 5: 40 }; A.persist();
  B.state.attempts = { ...B.state.attempts, 5: 60 }; B.persist();
  assert.equal(t.gardee().attempts[5], 60, 'le meilleur essai reste');
});

test('deux fenêtres : une autre personne dans l\'une, l\'autre n\'écrit plus au nom de la précédente', () => {
  const t = appareil(), A = t.ouvrir();
  Object.assign(A.state, { name: 'Alice', attEmpId: 'a' }); reussir(A, 0);
  const B = t.ouvrir();
  assert.equal(B.state.name, 'Alice');
  A.openModule(0); A.resumeFlush();
  B.clearIdentity();
  Object.assign(B.state, { name: 'Bob', attEmpId: 'b' }); reussir(B, 3);
  A.state.lms['0-0'] = 9000; A.persist(); A.resumeFlush();
  assert.deepEqual([A.state.name, A.state.view, Object.keys(A.state.completed)], ['Bob', 'home', ['3']]);
  assert.deepEqual([t.gardee().name, Object.keys(t.gardee().completed), t.gardee().lms], ['Bob', ['3'], {}]);
  assert.equal(t.m.has('rodbot_reprise_v1'), false);
});

test('deux fenêtres : un nom confirmé l\'emporte sur un nom en train d\'être écrit', () => {
  const t = appareil(), A = t.ouvrir(), B = t.ouvrir();
  Object.assign(B.state, { name: 'Alice Tremblay', attEmpId: 'a' }); reussir(B, 0);
  A.setName({ target: { value: 'Bo' } });
  assert.deepEqual([A.state.name, A.state.attEmpId, t.gardee().name], ['Alice Tremblay', 'a', 'Alice Tremblay']);
  B.corrigerNom();                                        // « C'est moi, je corrige mon nom » : même personne
  A.persist();
  assert.deepEqual([A.state.attEmpId, Object.keys(A.state.completed)], ['', ['0']]);
});

test('deux fenêtres : une fenêtre à l\'accueil laisse la reprise du quiz de l\'autre', () => {
  const t = appareil(), A = t.ouvrir(), B = t.ouvrir();
  reussir(B, 0); B.openModule(0); B.resumeFlush();
  const reprise = t.m.get('rodbot_reprise_v1');
  A.goHome(); A.resumeFlush();
  assert.equal(t.m.get('rodbot_reprise_v1'), reprise);
  B.goHome(); B.resumeFlush();
  assert.equal(t.m.has('rodbot_reprise_v1'), false);
});

test('mémoire illisible : rien de ce qui est à l\'écran ne se perd', () => {
  const t = appareil(), A = t.ouvrir();
  reussir(A, 0);
  t.etat.bloquee = true; A.persist();
  assert.deepEqual([Object.keys(A.state.completed), A.state.nonGarde], [['0'], true]);
  t.etat.bloquee = false; t.m.set(CLE, 'abîmé'); A.persist();
  assert.deepEqual([plain(A.state.completed), A.state.nonGarde, Object.keys(t.gardee().completed)], [{ 0: { score: 100 } }, false, ['0']]);
});
