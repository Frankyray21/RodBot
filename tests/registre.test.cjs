/* Envois vers le registre : rien ne se perd (réseau coupé, muet, panne, fermeture),
   rien ne part deux fois, et la progression d'un appareil n'efface pas celle d'un autre.
   Airtable et le réseau sont simulés : aucun appel réel. */
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { test } = require('node:test');
const vm = require('node:vm');

const lire = (f) => readFileSync(join(__dirname, '..', f), 'utf8');
const plain = (v) => JSON.parse(JSON.stringify(v));
const flush = async () => { for (let i = 0; i < 4; i++) await new Promise((ok) => setImmediate(ok)); };

const EMP = 'rec' + 'E'.repeat(14);

/* ---------- Site (app.js) ---------- */
function site({ storage = new Map(), onLine = true, maintenant } = {}) {
  const requests = [], timers = new Map();
  let n = 0, horloge = maintenant || Date.now();
  class Horloge extends Date {
    constructor(...a) { if (a.length) super(...a); else super(horloge); }
    static now() { return horloge; }
  }
  const h = { storage, requests, plein: false, avancer(ms) { horloge += ms; } };
  const context = vm.createContext({
    console, Date: Horloge,
    localStorage: {
      get length() { return storage.size; },
      getItem: (k) => storage.get(k) ?? null,
      setItem(k, v) { if (h.plein) throw new Error('QuotaExceededError'); storage.set(k, String(v)); },
      removeItem: (k) => storage.delete(k),
      key: (i) => [...storage.keys()][i] ?? null
    },
    document: { hidden: false, readyState: 'loading', addEventListener() {}, getElementById: () => null, querySelectorAll: () => [] },
    navigator: { onLine },
    window: { addEventListener() {}, scrollTo() {} },
    setTimeout(fn, ms) { timers.set(++n, { fn, ms }); return n; },
    clearTimeout(id) { timers.delete(id); },
    fetch: (url, options) => new Promise((ok, ko) => requests.push({
      url, body: options && options.body ? JSON.parse(options.body) : null,
      repondre(data, status = 200) { ok({ status, ok: status < 300, json: async () => data }); },
      couper() { ko(new Error('réseau')); }
    }))
  });
  vm.runInContext(lire('app.js'), context, { filename: 'app.js' });
  vm.runInContext('fullRender=function(){}; softRender=function(){}; COMP=new Component({});', context);
  h.context = context; h.app = context.COMP;
  h.app.sigDataUrl = () => 'data:image/png;base64,AAAA';
  h.app.renderSuggestionsUI = () => {};
  h.file = () => JSON.parse(storage.get('rodbot_outbox_v1') || '[]');
  h.vider = () => vm.runInContext('obVider()', context);
  h.minuterie = (ms) => { for (const [id, t] of [...timers]) if (t.ms === ms) { timers.delete(id); t.fn(); } };
  h.signer = () => { h.app.sigStrokes = [[...Array(9)].map((_, i) => ({ x: i, y: i }))]; };
  h.resultat = (m = 2) => {
    Object.assign(h.app.state, { view: 'quiz', activeId: m, graded: true, lastScore: 80, lastPassed: true, name: 'Alice', attEmpId: 'a' });
    h.app.state.completed[m] = { score: 80 }; h.app.state.attempts[m] = 80;
    h.signer();
  };
  return h;
}

test('une panne du registre (502) garde l\'attestation et elle repart toute seule', async () => {
  const h = site(); h.resultat();
  h.app.postAttestation({ module: '03', score: '80 %' });
  h.requests[0].repondre({ ok: false, error: 'Airtable injoignable.' }, 502); await flush();
  assert.equal(h.app.state.attQueued, true);
  assert.equal(h.file().length, 1);
  const p = h.vider(); await flush();
  assert.equal(h.requests[1].body.reprise, true);
  assert.equal(h.requests[1].body.module, '03');
  h.requests[1].repondre({ ok: true }); await p;
  assert.equal(h.file().length, 0);
});

test('signature tapée : son image part avec l\'attestation, reste dans la file et repart avec la reprise', async () => {
  const h = site(); h.resultat(); h.app.sigClear(); h.app.sigTaper();
  const image = h.app.sigDataUrl();
  h.app.submitModuleAttestation();
  assert.equal(h.requests[0].body.signature, image);
  h.requests[0].repondre({ ok: false }, 503); await flush();
  assert.deepEqual([h.app.state.attQueued, h.file()[0].p.signature, h.app.sigForPdf().texte], [true, image, 'Alice']);
  const p = h.vider(); await flush();
  assert.deepEqual([h.requests[1].body.reprise, h.requests[1].body.signature], [true, image]);
  h.requests[1].repondre({ ok: true }); await p;
  assert.equal(h.file().length, 0);
});

test('app fermée pendant l\'envoi : l\'attestation est encore sur l\'appareil', async () => {
  const h = site(); h.resultat();
  h.app.postAttestation({ module: '03', score: '80 %' });
  assert.equal(h.file().length, 1);
  await h.vider();                              // réponse encore attendue : pas de double envoi
  assert.equal(h.requests.length, 1);
  h.app.resumeFlush();
  const apres = site({ storage: h.storage, maintenant: Date.now() + 60000 });
  assert.equal(apres.app.state.attDone, true);  // l'écran ne redemande pas l'attestation
  assert.equal(apres.app.state.attQueued, true);
  const p = apres.vider(); await flush();
  assert.equal(apres.requests.length, 1);
  apres.requests[0].repondre({ ok: true }); await p;
  assert.equal(apres.file().length, 0);
});

test('une attestation acceptée ou refusée quitte la file', async () => {
  for (const reponse of [{ ok: true, linked: true }, { ok: false, error: 'Nom manquant.' }]) {
    const h = site(); h.resultat();
    h.app.postAttestation({ module: '03', score: '80 %' });
    h.requests[0].repondre(reponse, reponse.ok ? 200 : 400); await flush();
    assert.equal(h.file().length, 0);
    assert.equal(h.app.state.attDone, reponse.ok);
    assert.equal(h.app.state.attError, reponse.error || '');
  }
});

test('un envoi en panne ne bloque pas les suivants et n\'est jamais abandonné', async () => {
  const storage = new Map([['rodbot_outbox_v1', JSON.stringify([
    { id: 'a', t: 1, n: 400, p: { module: 'A' } }, { id: 'b', t: 2, n: 0, p: { module: 'B' } }
  ])]]);
  const h = site({ storage });
  const p = h.vider(); await flush();
  h.requests[0].repondre({}, 502); await flush();
  assert.equal(h.requests[1].body.module, 'B');
  h.requests[1].repondre({ ok: true }); await p;
  assert.deepEqual(h.file().map((e) => e.id), ['a']);
});

test('mémoire pleine : le site ne prétend pas que l\'attestation est gardée', () => {
  const h = site({ onLine: false }); h.resultat(); h.plein = true;
  h.app.postAttestation({ module: '03', score: '80 %' });
  assert.equal(h.app.state.attDone, false);
  assert.match(h.app.state.attError, /pleine/);
  assert.equal(h.app.sigStrokes.length, 1);
});

test('retour au module pendant l\'envoi : le résultat s\'affiche, rien ne reste bloqué', async () => {
  const h = site(); h.resultat();
  h.app.postAttestation({ module: '03', score: '80 %' });
  h.app.backToModule();
  h.requests[0].repondre({ ok: true, linked: true }); await flush();
  assert.equal(h.app.state.attSending, false);
  assert.equal(h.app.state.attDone, true);
});

test('le module suivant n\'hérite ni du reçu ni de la signature du précédent', () => {
  for (const aller of [(a) => a.goToNextModule(), (a) => a.openLesson(3, 0)]) {
    const h = site(); h.resultat(2);
    h.app.ancrerLecon = () => {};
    vm.runInContext('ROOT={querySelector(){return null}}', h.context);
    h.app.state.attDone = true;
    aller(h.app);
    assert.equal(h.app.state.activeId, 3);
    assert.equal(h.app.state.attDone, false);
    assert.deepEqual(plain(h.app.sigStrokes), []);
  }
});

test('la date envoyée est celle de l\'appareil, pas la date UTC', () => {
  const tz = process.env.TZ; process.env.TZ = 'America/Toronto';
  try {
    const h = site({ onLine: false, maintenant: Date.UTC(2026, 11, 22, 1, 30) });   // le 21, 20 h 30 au Québec
    h.resultat(); h.app.postAttestation({ module: '03', score: '80 %' });
    assert.equal(h.file()[0].p.date, '2026-12-21');
  } finally { if (tz === undefined) delete process.env.TZ; else process.env.TZ = tz; }
});

test('« Pas vous ? » sous terre : la progression non envoyée part au nom de son auteur', () => {
  const h = site({ onLine: false }); h.resultat(); h.app.progPushSoon();
  h.app.clearIdentity();
  assert.deepEqual(h.file().map((e) => e.p), [{ type: 'progress', name: 'Alice', data: { v: 1, pq: { 2: { s: 80, done: true } } } }]);
  assert.equal(h.storage.has('rodbot_prog_dirty'), false);
  const b = site({ onLine: false }); b.resultat();   // déjà envoyée : rien à garder
  b.app.clearIdentity(); assert.equal(b.file().length, 0);
});

test('nom choisi après le quiz : la progression part quand même', async () => {
  const h = site(); h.resultat(); h.app.state.name = ''; h.app.state.attEmpId = '';
  h.app.progPushSoon(); h.minuterie(4000);
  assert.equal(h.requests.length, 0);
  h.app.pickSuggestion({ id: 'a', name: 'Alice' });
  h.minuterie(4000);
  const envoi = h.requests.find((r) => r.body && r.body.type === 'progress');
  assert.equal(envoi.body.name, 'Alice');
  envoi.repondre({ ok: false }, 502); await flush();
  assert.equal(h.storage.get('rodbot_prog_dirty'), '1');
});

test('un autre nom écrit par-dessus un employé confirmé : ses modules partent à son nom, pas au nouveau', () => {
  const h = site(); h.resultat(); h.app.progPushSoon();
  h.app.setName({ target: { value: 'Bob' } });
  h.app.pickSuggestion({ id: 'b', name: 'Bob' });
  h.minuterie(4000);
  assert.deepEqual(h.file().map((e) => e.p.name), ['Alice']);
  assert.equal(h.requests.some((r) => r.body && r.body.name === 'Bob'), false);
});

test('attestation partie en différé : l\'écran dit si elle est reliée, comme le registre l\'a répondu', async () => {
  for (const relie of [true, false]) {
    const h = site({ onLine: false }); h.resultat();
    vm.runInContext("obAjouter({ type: 'progress', name: 'Alice', data: {} })", h.context);
    h.app.submitModuleAttestation(); await flush();
    assert.equal(h.app.state.attQueued, true);
    h.context.navigator.onLine = true;
    const fini = h.vider(); await flush();
    // La progression d'abord : elle ne dit rien de l'attestation, toujours en attente.
    h.requests.at(-1).repondre({ ok: true }); await flush();
    assert.equal(h.app.state.attQueued, true);
    h.requests.at(-1).repondre({ ok: true, linked: relie }); await flush();
    h.app.apresEnvoiDiffere(await fini);
    assert.deepEqual([h.app.state.attQueued, h.app.state.attLinked], [false, relie]);
  }
});

test('attestation finale rouverte : « Déjà enregistrée le … », et une seule ligne part au registre', async () => {
  const h = site(); h.resultat();
  h.app.M().forEach((_, i) => { h.app.state.completed[i] = { score: 90 }; });
  const envois = () => h.requests.filter((r) => r.body && r.body.module === 'Formation complète (8/8)').length;
  h.app.ouvrirCert(); h.signer();
  assert.equal(h.app.renderVals().attest.idle, true);
  h.app.submitAttestation(); await flush();
  h.requests.at(-1).repondre({ ok: true, linked: true }); await flush();
  assert.match(h.app.renderVals().attest.doneMsg, /enregistrée au registre/);
  h.app.goHome(); h.app.ouvrirCert(); h.signer();
  const a = h.app.renderVals().attest;
  assert.equal(a.idle, false, 'le bouton n\'est plus offert');
  assert.match(a.doneMsg, /Déjà enregistrée le \d{1,2}(?:er)? \S+ \d{4}/);
  h.app.state.attDone = false; h.app.submitAttestation(); await flush();   // même nom touché de nouveau
  assert.equal(envois(), 1);
  // Un quiz refait, ou une autre personne : l'attestation est offerte de nouveau.
  Object.assign(h.app.state, { view: 'quiz', activeId: 2, graded: false, qIdx: h.app.quizFor(2).length - 1, qChecked: true, qResults: h.app.quizFor(2).map(() => true) });
  h.app.quizNext();
  assert.equal(h.app.certRemise(), null, 'quiz refait');
  h.app.noterCertRemise(); assert.ok(h.app.certRemise());
  h.app.pickSuggestion({ id: 'b', name: 'Bob' });
  assert.equal(h.app.certRemise(), null, 'autre personne');
  assert.equal(h.storage.has('rodbot_cert_remise'), false, 'rien ne reste de la personne d\'avant');
});

test('attestation finale rouverte plus tard : elle garde sa date de délivrance, à l\'écran et dans le PDF', async () => {
  const h = site({ maintenant: new Date(2026, 11, 22, 9, 5).getTime() }); h.resultat();
  h.app.M().forEach((_, i) => { h.app.state.completed[i] = { score: 90 }; });
  h.app.ouvrirCert();
  assert.equal(h.app.renderVals().certDate, '22 décembre 2026', 'pas encore enregistrée : la date du jour');
  h.signer(); h.app.submitAttestation(); await flush();
  h.requests.at(-1).repondre({ ok: true, linked: true }); await flush();
  const plusTard = site({ storage: h.storage, maintenant: new Date(2027, 2, 15, 12).getTime() });
  plusTard.app.ouvrirCert();
  const { date, heure, fileName } = plusTard.app.certPdfPayload();
  assert.deepEqual([plusTard.app.renderVals().certDate, date, heure, fileName], ['22 décembre 2026', '22 décembre 2026', '09 h 05', 'Attestation-RodBot-Alice-2026-12-22.pdf']);
  assert.match(plusTard.app.renderVals().attest.doneMsg, /Déjà enregistrée le 22 décembre 2026/);
  plusTard.storage.set('rodbot_cert_remise', JSON.stringify({ qui: plusTard.app.certQui(), date: '2026-12-22' }));   // notée par une version d'avant : heure inconnue
  assert.deepEqual([plusTard.app.certPdfPayload().date, plusTard.app.certPdfPayload().heure], ['22 décembre 2026', '']);
});

test('attestation finale déjà envoyée d\'un autre appareil : le registre le dit, elle n\'est pas offerte deux fois', async () => {
  const LIGNE = { module: 'Formation complète (8/8)', date: '2026-12-22', score: '90 %', quand: new Date(2026, 11, 22, 14, 7).toISOString() };
  const ouvrir = async (h, ligne = LIGNE) => {
    h.app.M().forEach((_, i) => { h.app.state.completed[i] = { score: 90 }; });
    h.app.ouvrirCert(); h.signer();
    h.requests.at(-1)?.repondre({ ok: true, results: [ligne], progress: null }); await flush();
    return h.app.renderVals();
  };
  const h = site({ maintenant: new Date(2027, 2, 15).getTime() }); h.resultat(); h.app.state.attEmpId = EMP;
  const v = await ouvrir(h);
  assert.equal(v.attest.idle, false);
  assert.match(v.attest.doneMsg, /Déjà enregistrée le 22 décembre 2026/);
  assert.deepEqual([v.certDate, h.app.certPdfPayload().heure], ['22 décembre 2026', '14 h 07']);
  // Un quiz refait ici depuis : une nouvelle attestation est permise. Envoyée d'ailleurs après : non.
  for (const [refait, offerte] of [[new Date(2026, 11, 22, 15), true], [new Date(2026, 11, 22, 9), false]]) {
    const b = site({ maintenant: refait.getTime() }); b.resultat(); b.app.state.attEmpId = EMP; b.app.noterQuizRefait();
    assert.equal((await ouvrir(b)).attest.idle, offerte);
  }
  // Nom tapé sans toucher sa fiche : une autre personne peut porter ce nom, on ne conclut rien.
  const c = site(); c.resultat(); c.app.state.attEmpId = '';
  assert.equal((await ouvrir(c)).attest.idle, true);
  assert.equal(c.requests.length, 0);
});

test('8 modules réussis : l\'accueil et le parcours disent que l\'attestation finale reste à enregistrer, puis sa date (RA-D22)', async () => {
  const NOEL = new Date(2026, 11, 22, 9, 5).getTime(), CERT = { module: 'Formation complète (8/8)', date: '2026-12-22', score: '90 %', quand: new Date(NOEL).toISOString() };
  const reussir = (h) => { h.app.M().forEach((_, i) => { h.app.state.completed[i] = { score: 90 }; }); };
  /* Ce que disent les deux pages : la même chose. */
  const dit = (h) => {
    const pages = [h.app.goHome, () => h.app.setState({ home: 'formation' })].map((aller) => { aller(); const { montrer, etat, titre, texte, bouton } = h.app.renderVals().finale; return [montrer, etat, titre + ' | ' + texte, bouton]; });
    assert.deepEqual(pages[0], pages[1]); return pages[0];
  };
  for (const [lang, reste, signer, date, garde, refait] of [
    ['fr', /attestation finale reste à enregistrer/, /Signer mon attestation finale/, /enregistrée \| Le 22 décembre 2026\./, /gardée sur l'appareil \| Signée le 22 décembre 2026\. Envoi automatique/, /enregistrée le 22 décembre 2026 \| Un quiz a été refait depuis/],
    ['en', /final certificate is not saved yet/, /Sign my final certificate/, /saved \| On December 22, 2026\./, /kept on the device \| Signed on December 22, 2026\. Sent automatically/, /saved on December 22, 2026 \| A quiz was retaken since/]]) {
    let h = site({ maintenant: NOEL }); h.app.state.lang = lang; h.resultat();
    assert.equal(dit(h)[0], false, 'un seul module réussi : rien');
    reussir(h);
    let [montrer, etat, mots, bouton] = dit(h);
    assert.deepEqual([montrer, etat], [true, '']); assert.match(mots, reste); assert.match(bouton, signer);
    h.app.renderVals().finale.ouvrir(); assert.equal(h.app.state.view, 'cert');
    h.signer(); h.app.submitAttestation(); await flush(); h.requests.at(-1).repondre({ ok: true, linked: true }); await flush();
    [montrer, etat, mots] = dit(h); assert.equal(etat, 'est-faite'); assert.match(mots, date); assert.doesNotMatch(mots, reste);
    // Quiz refait ensuite : elle est toujours au registre ; une nouvelle est permise.
    h.app.noterQuizRefait(); h.app.noterQuizRefait();
    [, etat, mots] = dit(h); assert.equal(etat, 'est-faite'); assert.match(mots, refait);
    h.app.ouvrirCert(); assert.equal(h.app.renderVals().attest.idle, true);
    // La personne suivante ne lit pas la date de celle d'avant.
    h.app.pickSuggestion({ id: 'b', name: 'Bob' }); reussir(h); assert.match(dit(h)[2], reste);

    // Sous terre : gardée sur l'appareil. Puis refusée par le registre : elle reste à enregistrer, même après un quiz refait.
    for (const encore of [false, true]) {
      h = site({ onLine: false, maintenant: NOEL }); h.app.state.lang = lang; h.resultat(); reussir(h);
      h.app.ouvrirCert(); h.signer(); h.app.submitAttestation(); await flush();
      if (encore) h.app.noterQuizRefait();
      assert.match(dit(h)[2], garde);
      const apres = site({ storage: h.storage, maintenant: NOEL }); apres.app.state.lang = lang; let rendus = 0;
      const rendre = apres.app.setState.bind(apres.app); apres.app.setState = (...x) => { rendus++; rendre(...x); };
      assert.match(dit(apres)[2], garde); rendus = 0;
      const fini = apres.vider(); await flush(); apres.requests[0].repondre({ ok: false, error: 'x' }, 400); apres.app.apresEnvoiDiffere(await fini);
      assert.equal(rendus, 1, 'l\'accueil est redessiné'); assert.match(dit(apres)[2], reste);
    }
  }
  // Nouvel appareil : les modules arrivent du registre, et l'accueil lui demande aussi la date de l'attestation finale.
  const h = site({ maintenant: NOEL + 9e9 }); Object.assign(h.app.state, { name: 'Alice', attEmpId: EMP });
  h.app.progPullNow(true);
  h.requests.at(-1).repondre({ ok: true, progress: { pq: Object.fromEntries(h.app.M().map((_, i) => [i, { s: 90, done: 1 }])) } }); await flush();
  assert.match(h.requests.at(-1).url, /\?hist=Alice/);
  h.requests.at(-1).repondre({ ok: true, results: [CERT] }); await flush();
  assert.match(dit(h)[2], /enregistrée \| Le 22 décembre 2026\./);
  // Les deux pages, en français et en anglais, montrent le bloc et son bouton.
  const html = lire('index.html');
  for (const b of ['{{ finale.montrer }}', '{{ finale.titre }}', '{{ finale.texte }}', 'onClick="{{ finale.ouvrir }}">{{ finale.bouton }}']) assert.equal(html.split(b).length - 1, 4, b);
  // Au parcours, le bloc passe avant le titre et ses boutons : visible sans défiler sur un téléphone.
  const tetes = [...html.matchAll(/data-rb-scroll-section="path"/g)].map((m) => html.slice(m.index)); assert.equal(tetes.length, 2);
  for (const t of tetes) assert.ok(t.indexOf('{{ finale.titre }}') < t.indexOf('class="rb-path-head"'));
});

test('attestation finale, réseau lent : quitter l\'écran pendant l\'envoi ne la perd pas, et ne la redemande pas', async () => {
  for (const [reponse, accueil] of [['reçue', /enregistrée \| Le /], ['coupée', /gardée sur l'appareil/], ['refusée', /reste à enregistrer/]]) for (const revenir of [false, true]) {
    const h = site(), ou = reponse + (revenir ? ', revenu' : ', parti'); h.resultat();
    h.app.M().forEach((_, i) => { h.app.state.completed[i] = { score: 90 }; });
    const dit = () => { h.app.goHome(); const f = h.app.renderVals().finale; return f.titre + ' | ' + f.texte; };
    h.app.ouvrirCert(); h.signer(); h.app.submitAttestation(); await flush();
    const envoi = h.requests.at(-1);
    assert.match(dit(), /envoi en cours/, ou);
    if (revenir) {
      h.app.ouvrirCert(); const v = h.app.renderVals();
      assert.deepEqual([v.attest.sending, v.sig.etat], [true, 'rb-sig-figee'], ou);
      h.app.submitAttestation(); await flush();
    }
    if (reponse === 'coupée') envoi.couper(); else envoi.repondre(reponse === 'reçue' ? { ok: true, linked: true } : { ok: false, error: 'Nom manquant.' }, reponse === 'reçue' ? 200 : 400);
    await flush();
    if (revenir) assert.deepEqual([h.app.renderVals().attest.done, h.app.sigPdfEmpty()], [reponse !== 'refusée', false], ou + ' : la signature reste pour le PDF, ou pour réessayer');
    assert.match(dit(), accueil, ou);
    assert.equal(h.requests.filter((r) => r.body && r.body.module === 'Formation complète (8/8)').length, 1, ou);
  }
});

test('attestation finale gardée hors ligne puis refusée : elle n\'est plus dite « déjà enregistrée »', async () => {
  const h = site({ onLine: false }); h.resultat();
  h.app.M().forEach((_, i) => { h.app.state.completed[i] = { score: 90 }; });
  h.app.ouvrirCert(); h.signer(); h.app.submitAttestation(); await flush();
  assert.equal(h.app.state.attQueued, true);
  const apres = site({ storage: h.storage });                        // app fermée, puis rouverte avec du réseau
  const fini = apres.vider(); await flush();
  apres.requests[0].repondre({ ok: false, error: 'Nom manquant.' }, 400); await fini;
  apres.app.ouvrirCert();
  assert.equal(apres.app.renderVals().attest.idle, true, 'le bouton est de nouveau offert');
  assert.equal(apres.app.certRemise(), null);
  // Écran resté ouvert : la signature revient dans le cadre, il suffit de renvoyer.
  const ici = site({ onLine: false }); ici.resultat(); ici.app.state.completed = h.app.state.completed;
  ici.app.ouvrirCert(); ici.signer(); ici.app.submitAttestation(); await flush();
  ici.context.navigator.onLine = true; const refus = ici.vider(); await flush();
  ici.requests.at(-1).repondre({ ok: false, error: 'Nom manquant.' }, 400); ici.app.apresEnvoiDiffere(await refus);
  assert.deepEqual([ici.app.renderVals().attest.idle, ici.app.sigEmpty()], [true, false]);
});

test('attestation d\'un module revenu du registre : « lues sur un autre appareil », jamais « 0 leçon, 0 s »', async () => {
  const h = site(); h.resultat(); h.app.state.completed = {}; h.app.state.attempts = {}; h.app.state.graded = false; h.app.state.view = 'module';
  h.app.progMerge({ pq: { 2: { s: 60, done: false } } });               // essayé ailleurs, pas encore réussi
  h.app.submitModuleAttestation(); await flush();
  const ailleurs = h.requests.at(-1).body;
  assert.match(ailleurs.modules, /03 : 60 % · leçons lues sur un autre appareil$/);
  assert.deepEqual([ailleurs.moduleTime, ailleurs.quizTime, ailleurs.moduleSeconds], ['', '', 0]);
  const b = site(); b.resultat();                                        // lu ici : le compte et les temps restent
  b.app.M()[2].sections.forEach((_, s) => { b.app.state.read['2-' + s] = 1; }); b.app.state.lms = { '2-0': 65000 };
  b.storage.set('rodbot_pt_page_2', '65000');
  b.app.submitModuleAttestation(); await flush();
  assert.match(b.requests.at(-1).body.modules, /03 : 80 % · (\d+)\/\1 leçons lues · lecture 1 min 5 s$/);
  assert.equal(b.requests.at(-1).body.moduleTime, '1 min 5 s');
});

test('deux employés du même nom : la fiche touchée part avec la progression, et sert à la relire', () => {
  const h = site(); h.resultat(); h.app.state.name = 'Marc Roy'; h.app.state.attEmpId = '';
  h.app.pickSuggestion({ id: EMP, name: 'Marc Roy' });
  assert.match(h.requests.at(-1).url, new RegExp('\\?progress=Marc%20Roy&id=' + EMP + '$'));
  h.app.progPush();
  assert.deepEqual([h.requests.at(-1).body.employeeId, h.requests.at(-1).body.name], [EMP, 'Marc Roy']);
  h.app.openSuivi();
  assert.match(h.requests.at(-1).url, new RegExp('\\?hist=Marc%20Roy&id=' + EMP + '$'));
  h.app.progPushSoon(); h.app.clearIdentity();                       // sous terre, au changement de personne : la file la garde aussi
  assert.equal(h.file().at(-1).p.employeeId, EMP);
});

/* ---------- Worker (worker/worker.js) ---------- */
const chargerWorker = () => import('data:text/javascript;base64,' + Buffer.from(lire('worker/worker.js')).toString('base64'));
async function worker(corps, airtable) {
  const appels = [], vrai = globalThis.fetch;
  globalThis.fetch = async (url, o = {}) => {
    const a = { url: decodeURIComponent(String(url)), methode: o.method || 'GET', corps: o.body ? JSON.parse(o.body) : null };
    appels.push(a);
    const [statut, data] = airtable(a);
    return new Response(JSON.stringify(data), { status: statut });
  };
  try {
    const { default: w } = await chargerWorker();
    const req = typeof corps === 'string' && corps[0] === '?' ? new Request('https://w.test/' + corps)
      : typeof corps === 'string' ? new Request('https://w.test/', { method: 'POST', body: corps })
      : new Request('https://w.test/', { method: 'POST', body: JSON.stringify(corps) });
    const r = await w.fetch(req, { AIRTABLE_TOKEN: 'essai' });
    return { statut: r.status, data: await r.json(), appels };
  } finally { globalThis.fetch = vrai; }
}
const ATTEST = { name: 'Élodie Roy', employeeId: EMP, module: '03 · X', score: '80 %', date: '2026-12-21', moduleSeconds: 320, quizSeconds: 130 };

test('Worker : la progression d\'un deuxième appareil n\'efface pas les modules déjà au dossier', async () => {
  const avant = { v: 1, pq: { 0: { s: 100, done: true }, 1: { s: 60, done: false } } };
  const r = await worker({ type: 'progress', name: 'Élodie Roy', data: { v: 1, pq: { 1: { s: 80, done: true } } } },
    (a) => a.methode === 'PATCH' ? [200, {}] : [200, { records: [{ id: EMP, fields: { 'Progression RodBot (web)': JSON.stringify(avant) } }] }]);
  const ecrit = JSON.parse(r.appels.find((a) => a.methode === 'PATCH').corps.fields['Progression RodBot (web)']);
  assert.deepEqual(ecrit.pq, { 0: { s: 100, done: true }, 1: { s: 80, done: true } });
  assert.equal(r.data.linked, true);
});

test('Worker : deux employés du même nom, chacun garde sa progression et ses attestations', async () => {
  const A = 'rec' + 'A'.repeat(14), B = 'rec' + 'B'.repeat(14);
  const fiches = { [A]: { Name: 'Marc Roy' }, [B]: { Name: 'Marc Roy' } };
  const attest = [['01', [A]], ['02', [B]], ['03', undefined]].map(([Module, lien]) => ({ id: Module, createdTime: '2026-12-22T15:00:00.000Z', fields: { Module, Date: '2026-12-22', 'Score global': '90 %', 'Employé': lien } }));
  const base = (a) => {
    if (a.methode === 'PATCH') { Object.assign(fiches[a.url.split('/').pop()], a.corps.fields); return [200, {}]; }
    return [200, { records: a.url.includes('tbla1k6GBJMr2afmH') ? attest : Object.entries(fiches).map(([id, fields]) => ({ id, fields })) }];
  };
  const envoyer = async (employeeId, pq) => (await worker({ type: 'progress', name: 'Marc Roy', employeeId, data: { v: 1, pq } }, base)).data.linked;
  const lireSur = async (q) => (await worker(q, base)).data;
  assert.equal(await envoyer(undefined, { 0: { s: 90, done: true } }), false, 'sans fiche touchée, on ne devine pas');
  assert.equal(await envoyer(A, { 0: { s: 90, done: true } }), true);
  assert.equal(await envoyer(B, { 1: { s: 100, done: true }, 2: { s: 60, done: false } }), true);
  assert.deepEqual((await lireSur('?progress=Marc%20Roy&id=' + A)).progress.pq, { 0: { s: 90, done: true } });
  assert.deepEqual(Object.keys((await lireSur('?progress=Marc%20Roy&id=' + B)).progress.pq), ['1', '2']);
  assert.equal((await lireSur('?progress=Marc%20Roy')).progress, null);
  for (const [id, module] of [[A, '01'], [B, '02']]) {
    const d = await lireSur('?hist=Marc%20Roy&id=' + id);
    assert.deepEqual(d.results, [{ module, date: '2026-12-22', score: '90 %', quand: '2026-12-22T15:00:00.000Z' }]);
  }
  assert.deepEqual((await lireSur('?q=marc%20roy')).results, [{ id: A, name: 'Marc Roy', modules: 1 }, { id: B, name: 'Marc Roy', modules: 1 }]);
  delete fiches[B];                                                  // plus d'homonyme : une attestation sans lien est la sienne
  assert.deepEqual((await lireSur('?hist=Marc%20Roy&id=' + A)).results.map((r) => r.module), ['01', '03']);
  assert.equal('modules' in (await lireSur('?q=marc%20roy')).results[0], false);
});

test('Worker : Airtable en panne n\'est jamais pris pour « nom inconnu »', async () => {
  const panne = () => [503, {}];
  assert.equal((await worker({ type: 'progress', name: 'Élodie Roy', data: { pq: { 0: { s: 80, done: true } } } }, panne)).statut, 502);
  assert.equal((await worker('?progress=Elodie%20Roy', panne)).statut, 502);
  assert.deepEqual((await worker('?progress=Elodie%20Roy', () => [200, { records: [] }])).data, { ok: true, progress: null });
});

test('Worker : un envoi repris déjà enregistré ne crée pas de doublon', async () => {
  const fiche = { Module: '03 · X', Date: '2026-12-21', 'Score global': '80 %', 'Secondes module': 320, 'Secondes quiz': 130 };
  const base = (a) => a.methode === 'POST' ? [200, { id: 'recNEUF' }] : [200, { records: [{ id: 'recDEJA', fields: fiche }] }];
  const r = await worker({ ...ATTEST, reprise: true }, base);
  assert.equal(r.data.id, 'recDEJA');
  assert.equal(r.appels.some((a) => a.methode === 'POST'), false);
  // autre tentative du même quiz, ou premier envoi : toujours enregistré
  assert.equal((await worker({ ...ATTEST, reprise: true, quizSeconds: 190 }, base)).data.id, 'recNEUF');
  assert.equal((await worker(ATTEST, base)).data.id, 'recNEUF');
  // vérification impossible : on enregistre plutôt que de perdre
  assert.equal((await worker({ ...ATTEST, reprise: true }, (a) => a.methode === 'POST' ? [200, { id: 'recNEUF' }] : [500, {}])).data.id, 'recNEUF');
});

test('Worker : fiche employé disparue, l\'attestation est enregistrée « À relier »', async () => {
  const r = await worker(ATTEST, (a) => a.corps.fields['Employé'] ? [422, { error: 'ROW_DOES_NOT_EXIST' }] : [200, { id: 'recOK' }]);
  assert.equal(r.statut, 200);
  assert.equal(r.data.linked, false);
  assert.equal(r.appels.at(-1).corps.fields.Statut, 'À relier');
});

test('Worker : un corps JSON qui n\'est pas une demande est refusé proprement, sans planter', async () => {
  for (const corps of ['null', '12', '"texte"', '[]', '{', '']) {
    const r = await worker(corps, () => assert.fail('aucun appel à Airtable'));
    assert.equal(r.statut, 400, corps);
    assert.equal(r.data.ok, false, corps);
  }
});

test('Worker : l\'annuaire suit toutes les pages d\'Airtable', async () => {
  const total = 1234;   // plus de 10 pages : l'ancienne limite coupait la liste à 1000 noms
  const pages = (a) => {
    const debut = Number((a.url.match(/&offset=(\d+)/) || [])[1] || 0), fin = Math.min(debut + 100, total);
    const records = Array.from({ length: fin - debut }, (_, i) => ({ id: 'rec' + (debut + i), fields: { Name: 'Employé ' + (debut + i) } }));
    return [200, { records, ...(fin < total ? { offset: String(fin) } : {}) }];
  };
  const r = await worker('?roster=1', pages);
  assert.equal(r.data.ok, true);
  assert.equal(r.data.results.length, total);
  assert.equal(r.data.results.at(-1).name, 'Employé 1233');
  assert.equal('incomplet' in r.data, false);
  // Liste sans fin : elle est rendue, mais annoncée incomplète, et sans dépasser 50 appels.
  const longue = await worker('?roster=1', () => [200, { records: [{ id: 'rec1', fields: { Name: 'Alice' } }], offset: 'suite' }]);
  assert.equal(longue.data.incomplet, true);
  assert.ok(longue.appels.length < 50);
});

test('Worker : une page de l\'annuaire refusée n\'est jamais une liste complète', async () => {
  const r = await worker('?roster=1', (a) => /&offset=/.test(a.url) ? [429, {}] : [200, { records: [{ id: 'rec1', fields: { Name: 'Alice' } }], offset: 'p2' }]);
  assert.equal(r.statut, 502);
  assert.equal(r.data.ok, false);
});

test('Worker : le détail d\'un refus d\'Airtable reste au journal, le navigateur ne le reçoit pas', async () => {
  const journal = [], vrai = console.error;
  console.error = (...a) => journal.push(a.join(' '));
  try {
    const refus = () => [403, { error: { type: 'INVALID_PERMISSIONS', message: 'champ secret appXYZ' } }];
    for (const corps of [ATTEST, { type: 'feedback', vote: 'up', question: 'M02 Q3' }]) {
      const r = await worker(corps, (a) => a.methode === 'POST' ? refus() : [200, { records: [] }]);
      assert.equal(r.statut, 502);
      assert.deepEqual(Object.keys(r.data).sort(), ['error', 'ok']);
      assert.doesNotMatch(JSON.stringify(r.data), /appXYZ|INVALID_PERMISSIONS/);
    }
    assert.equal(journal.length, 2);
    assert.match(journal[0], /403.*INVALID_PERMISSIONS/);
  } finally { console.error = vrai; }
});

/* Calcule une formule Airtable sur un nom, avec les seules fonctions dont le Worker se sert. */
function formuleSur(nom, formule) {
  const js = formule.split(/("[^"]*")/).map((m) => m[0] === '"' ? JSON.stringify(m.slice(1, -1))
    : m.replace(/\{[^}]+\}/g, 'NOM').replace(/&/g, '+').replace(/=/g, '===')).join('');
  return !!vm.runInNewContext(js, { NOM: nom, LOWER: (s) => s.toLowerCase(), TRIM: (s) => s.trim(), FIND: (a, b) => b.indexOf(a) + 1,
    SUBSTITUTE: (s, a, b) => s.split(a).join(b), AND: (...x) => x.every(Boolean), OR: (...x) => x.some(Boolean) });
}
const NOMS = ['Alice Tremblay', 'Jean-François Archambault-Desrochers', "Luc D'Amours", 'Élodie Côté', 'Martin Simon'];
const registre = (a) => {
  const formule = /filterByFormula=(.*?)&(?:maxRecords|sort)/.exec(a.url)[1];
  return [200, { records: NOMS.filter((n) => formuleSur(n, formule)).map((n) => ({ id: 'rec' + String(NOMS.indexOf(n)).repeat(14), fields: { Name: n, Nom: n } })) }];
};

test('Worker : un nom tapé sans trait d\'union, avec une apostrophe d\'iPad ou à l\'envers est trouvé', async () => {
  const attendu = { "D'Am": 2, 'D’Am': 2, 'Luc D’Amours': 2, damours: 2, 'Jean-Fr': 1, 'Jean Fr': 1, 'jean francois archambault': 1,
    'Archambault Desrochers': 1, cote: 3, 'Tremblay Alice': 0, 'Alice  Tremblay': 0, 'alice tremblay ': 0, Alise: null };
  for (const [frappe, i] of Object.entries(attendu)) {
    const r = await worker('?q=' + encodeURIComponent(frappe), registre);
    assert.deepEqual(r.data.results.map((x) => x.name), i === null ? [] : [NOMS[i]], frappe);
    assert.ok(encodeURI(r.appels[0].url).length < 15000, 'adresse trop longue pour Airtable');
  }
});

test('Worker : au registre, un point ou un trait d\'union entouré d\'espaces, ou deux espaces, ne cache pas la personne', async () => {
  const noms = ['J. Tremblay', 'St. Pierre, Marc', 'Marie - Eve Roy', 'Paul  Gagnon', 'Jean-Marc St-Onge Jr.', 'Bob O’Neil'];
  const seuls = (a) => {
    const formule = /filterByFormula=(.*?)&(?:maxRecords|sort)/.exec(a.url);
    if (!formule) return [200, { records: [] }];
    return [200, { records: noms.filter((n) => formuleSur(n, formule[1])).map((n) => ({ id: 'rec' + String(noms.indexOf(n)).repeat(14),
      fields: { Name: n, Nom: n, Module: '01', Date: '2026-12-22', 'Score global': '100 %',
        'Progression RodBot (web)': '{"v":1,"pq":{"0":{"s":100,"done":true}}}' } })) }];
  };
  for (const n of noms) for (const frappe of [n, n.toLowerCase(), n.replace(/\s+/g, ' ')]) {
    assert.equal((await worker('?progress=' + encodeURIComponent(frappe), seuls)).data.progress?.pq[0].s, 100, frappe);
    assert.equal((await worker('?hist=' + encodeURIComponent(frappe), seuls)).data.results.length, 1, frappe);
  }
  assert.equal((await worker('?progress=' + encodeURIComponent('Tremblay J.'), seuls)).data.progress, null, 'à l\'envers : une autre personne');
});

test('Worker : sans choix touché, seule une orthographe équivalente relie ; un nom à l\'envers ne relie jamais', async () => {
  const relie = async (name) => {
    let ecrit = null;
    await worker({ ...ATTEST, name, employeeId: '' }, (a) => {
      if (a.methode === 'GET') return a.url.includes('filterByFormula') ? registre(a) : [200, { records: [] }];
      ecrit = ecrit || a.corps; return [200, { id: 'rec' + 'A'.repeat(14), records: [{ id: 'rec' + 'A'.repeat(14) }] }];
    });
    return /rec1{14}|rec4{14}/.test(JSON.stringify(ecrit));
  };
  assert.equal(await relie('jean francois  archambault desrochers'), true);
  assert.equal(await relie('Martin Simon'), true);
  assert.equal(await relie('Simon Martin'), false, 'une autre personne');
});
