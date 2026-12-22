const assert = require('node:assert/strict');
const fs = require('node:fs');
const { readFileSync } = fs;
const path = require('node:path');
const { join } = path;
const { test } = require('node:test');
const vm = require('node:vm');

const source = readFileSync(join(__dirname, '..', 'sw.js'), 'utf8');
const BASE = 'https://example.github.io/RodBot/';
const CURRENT = source.match(/const CACHE = '([^']+)'/)[1];
const ASSETS = 'rodbot-assets-v1';

// Le modèle 3D est du code depuis la 1.133.0 (3d/eclate) : seul son éclairage reste
// un fichier à télécharger. Son nom vient du moteur (3d/js/viewer-v6.js), pas d'un
// littéral recopié : un nom inventé a longtemps rendu ce test muet.
const VIEWER_SRC = readFileSync(join(__dirname, '..', '3d', 'js', 'viewer-v6.js'), 'utf8');
const SCENE_SRC = readFileSync(join(__dirname, '..', 'scene3d.js'), 'utf8');
const ECLAIRAGE = (() => {
  const m = VIEWER_SRC.match(/ENV_URL = new URL\('\.\.\/assets\/([^']+)'/);
  assert.ok(m, 'éclairage introuvable dans viewer-v6.js');
  return '3d/assets/' + m[1];
})();

function harness() {
  const handlers = {};
  const stores = new Map();
  const network = new Map();
  const deleted = [];
  const precached = [];
  const modesInstallation = [];
  const networkCalls = [];
  let claimed = false;
  let skipped = false;
  let storageFails = false;
  // Réseau muet (sous terre) : la requête part et n'obtient jamais de réponse, sauf liberer().
  let muet = null;
  let enAttente = [];
  // Place qui reste sur l'appareil, en fichiers : au-delà, le navigateur refuse l'écriture (QuotaExceededError).
  let place = Infinity;
  const occuper = () => { if (place <= 0) throw Object.assign(new Error('Quota exceeded.'), { name: 'QuotaExceededError' }); place -= 1; };
  // Écriture du cache retenue jusqu'à liberer l'écriture (premier chargement d'un gros fichier).
  let ecritureRetenue = null;
  // Horloge du service worker (minuteries et Date.now), avancée à la main par les essais.
  let maintenant = Date.UTC(2026, 11, 3);
  const minuteries = new Map();
  let numero = 0;
  const fauxSetTimeout = (fn, ms = 0, ...a) => { numero += 1; minuteries.set(numero, { quand: maintenant + ms, fn, a }); return numero; };
  const fauxClearTimeout = (id) => { minuteries.delete(id); };
  class FausseDate extends Date { static now() { return maintenant; } }
  const vider = async () => { for (let i = 0; i < 6; i++) await new Promise((ok) => setImmediate(ok)); };
  const keyOf = (key) => new URL(typeof key === 'string' ? key : key.url, BASE).href;
  const getStore = (name) => {
    if (!stores.has(name)) stores.set(name, new Map());
    return stores.get(name);
  };
  const caches = {
    async open(name) {
      if (storageFails) throw new Error('Storage unavailable');
      const store = getStore(name);
      return {
        async match(key, options) {
          let response = store.get(keyOf(key));
          if (!response && options?.ignoreSearch) {
            const clean = (value) => { const url = new URL(value); url.search = ''; return url.href; };
            const entry = [...store].find(([stored]) => clean(stored) === clean(keyOf(key)));
            response = entry?.[1];
          }
          return response?.clone();
        },
        async put(key, response) {
          const copie = response.clone();
          if (ecritureRetenue) await ecritureRetenue.promesse;
          occuper();
          store.set(keyOf(key), copie);
        },
        async keys() { return [...store.keys()].map((url) => ({ url })); },
        async delete(key) { return store.delete(keyOf(key)); },
        async addAll(keys) {
          for (const key of keys) {
            occuper();
            precached.push(keyOf(key));
            if (typeof key !== 'string') modesInstallation.push(key.cache);
            const nom = typeof key === 'string' ? key : './' + keyOf(key).slice(BASE.length);
            store.set(keyOf(key), new Response(`core:${nom}`));
          }
        }
      };
    },
    async keys() { return [...stores.keys()]; },
    async delete(name) { deleted.push(name); return stores.delete(name); },
    async match() { throw new Error('Cross-cache lookup is forbidden'); }
  };
  const messages = [];
  const page = { postMessage(m) { messages.push(m); } };
  const self = {
    location: new URL('sw.js', BASE),
    clients: { async claim() { claimed = true; }, async matchAll() { return [page]; } },
    async skipWaiting() { skipped = true; },
    addEventListener(name, handler) { handlers[name] = handler; }
  };
  vm.runInNewContext(source, {
    self, caches, URL, Response, Request, AbortController,
    Date: FausseDate, setTimeout: fauxSetTimeout, clearTimeout: fauxClearTimeout,
    fetch: (request, options) => {
      const key = keyOf(request);
      networkCalls.push(key);
      if (muet === true || (muet && muet.has(key))) {
        return new Promise((ok, ko) => {
          enAttente.push({ key, ok });
          const signal = options && options.signal;
          if (signal) signal.addEventListener('abort', () => ko(new Error('Aborted')));
        });
      }
      const response = network.get(key);
      if (!response) return Promise.reject(new Error('Offline'));
      return Promise.resolve(response.clone());
    }
  }, { filename: 'sw.js' });
  return {
    stores, network, deleted, precached, networkCalls, messages, modesInstallation,
    get claimed() { return claimed; },
    get skipped() { return skipped; },
    get enAttente() { return enAttente.map((r) => r.key); },
    failStorage() { storageFails = true; },
    limiterPlace(fichiers) { place = fichiers; },
    versionEnPlace() { self.registration = { active: {} }; },
    seed(cache, path, body, options) {
      getStore(cache).set(keyOf(path), new Response(body, options));
    },
    // true : tout le réseau est muet ; une liste d'adresses : seulement elles ; null : réseau normal.
    rendreMuet(quoi) { muet = quoi === true || quoi === null ? quoi : new Set(quoi.map(keyOf)); },
    // Le réseau répond enfin aux requêtes restées en attente pour cette adresse.
    liberer(path, response) {
      const key = keyOf(path);
      for (const r of enAttente.filter((x) => x.key === key)) r.ok(response.clone());
      enAttente = enAttente.filter((x) => x.key !== key);
    },
    retenirEcritures() { let ok; ecritureRetenue = { promesse: new Promise((r) => { ok = r; }) }; ecritureRetenue.ok = ok; },
    libererEcritures() { const r = ecritureRetenue; ecritureRetenue = null; if (r) r.ok(); },
    // Fait passer le temps du service worker : chaque minuterie échue est lancée dans l'ordre.
    async avancer(ms) {
      const fin = maintenant + ms;
      await vider();
      for (;;) {
        let suivante = null;
        for (const [id, m] of minuteries) if (m.quand <= fin && (!suivante || m.quand < suivante[1].quand)) suivante = [id, m];
        if (!suivante) break;
        minuteries.delete(suivante[0]);
        maintenant = suivante[1].quand;
        suivante[1].fn(...suivante[1].a);
        await vider();
      }
      maintenant = fin;
      await vider();
    },
    vider,
    // pages : une page ouverte accompagne le téléchargement du contenu (message PRECACHE), qui n'est pas attaché à l'activation.
    async lifecycle(name, { pages = true } = {}) {
      const promises = [];
      handlers[name]({ waitUntil(value) { promises.push(value); } });
      if (name === 'activate' && pages) promises.push(this.message({ type: 'PRECACHE' }));
      await Promise.all(promises);
    },
    async message(data, source) {
      const promises = [];
      handlers.message({ data, source, waitUntil(value) { promises.push(value); } });
      await Promise.all(promises);
    },
    // fond : attendre aussi le travail laissé en arrière-plan (écriture du cache). Faux pour un réseau muet.
    async request(path, { mode = 'cors', method = 'GET', headers = {}, fond = true } = {}) {
      let promise;
      const travaux = [];
      handlers.fetch({
        request: { url: keyOf(path), mode, method, headers: new Headers(headers) },
        respondWith(value) { promise = value; },
        waitUntil(value) { travaux.push(value); }
      });
      const reponse = promise ? await promise : undefined;
      if (fond) await Promise.all(travaux);
      return reponse;
    }
  };
}

test('installation precaches the new stylesheet and activates', async () => {
  const h = harness();
  await h.lifecycle('install');
  assert.ok(h.precached.includes(BASE + 'interface.css'));
  assert.ok(h.precached.includes(BASE + 'interface.js'));
  assert.ok(h.precached.includes(BASE + 'app.js'));
  assert.equal(h.skipped, true);
});

test('activation deletes only old RodBot caches', async () => {
  const h = harness();
  for (const name of [CURRENT, ASSETS, 'rodbot-formation-v1.59.1', 'tms-v2.08', 'forage-v1', 'rodbot-model-3d']) {
    h.seed(name, './index.html', name);
  }
  await h.lifecycle('activate');
  assert.deepEqual(h.deleted, ['rodbot-formation-v1.59.1']);
  assert.equal(h.claimed, true);
  assert.equal(h.stores.size, 5);
});

test('3d controls and animations load offline immediately after installation', async () => {
  const h = harness();
  await h.lifecycle('install');
  for (const file of ['3d/css/viewer.css', '3d/css/training.css', '3d/js/viewer-v6.js', '3d/js/motion.js', '3d/js/tour.js', '3d/js/hotspots-v41.js', '3d/js/training-ui.js', '3d/js/simulation-state.js', '3d/eclate/model.js', '3d/eclate/rig.js', '3d/eclate/kit.js', '3d/vendor/three/three.module.min.js', '3d/vendor/three/addons/controls/OrbitControls.js']) {
    assert.ok(h.precached.includes(BASE + file), `${file} must be precached`);
    const response = await h.request(`${file}?v=1.61.0`);
    assert.equal(await response.text(), `core:./${file}`);
  }
});

test('versioned scripts, styles and manifest use their own precached resource offline', async () => {
  const h = harness();
  for (const file of ['app.js', 'interface.js', 'styles.css', 'interface.css', 'manifest.webmanifest']) {
    h.seed(CURRENT, file, `content:${file}`);
    const response = await h.request(`${file}?v=1.41.0`);
    assert.equal(await response.text(), `content:${file}`);
  }
});

test('offline scripts and styles never receive HTML or an older cache', async () => {
  const h = harness();
  h.seed(CURRENT, 'index.html', '<html>home</html>');
  h.seed('rodbot-formation-v1.40.0', 'app.js', 'old script');
  for (const file of ['app.js?v=1.41.0', 'interface.js?v=1.41.0', 'interface.css?v=1.41.0']) {
    const response = await h.request(file);
    assert.equal(response.type, 'error');
    assert.equal(response.status, 0);
  }
});

test('both home URLs fall back to their precached home offline', async () => {
  const h = harness();
  h.seed(CURRENT, 'index.html', 'home');
  for (const file of ['./', 'index.html?release=1.41.0']) {
    const response = await h.request(file, { mode: 'navigate' });
    assert.equal(await response.text(), 'home');
  }
});

test('3d and other pages preserve their own cached document', async () => {
  const h = harness();
  h.seed(CURRENT, 'index.html', 'home');
  h.seed(CURRENT, '3d/index.html', '3d scene');
  h.network.set(BASE + '3d/', new Response('new scene'));
  assert.equal(await (await h.request('3d/', { mode: 'navigate' })).text(), 'new scene');
  h.network.clear();
  assert.equal(await (await h.request('3d/', { mode: 'navigate' })).text(), 'new scene');
  assert.equal(await (await h.request('./', { mode: 'navigate' })).text(), 'home');
  for (const file of ['3d/other.html', 'missing.html']) {
    assert.equal((await h.request(file, { mode: 'navigate' })).type, 'error');
  }
});

test('successful versioned network responses update the canonical shell entry', async () => {
  const h = harness();
  h.seed(CURRENT, 'app.js', 'precache');
  h.network.set(BASE + 'app.js?v=1.41.0', new Response('fresh script'));
  assert.equal(await (await h.request('app.js?v=1.41.0')).text(), 'fresh script');
  h.network.clear();
  assert.equal(await (await h.request('app.js?v=other')).text(), 'fresh script');
});

test('HTTP errors never overwrite good shell entries or cache assets', async () => {
  const h = harness();
  h.seed(CURRENT, 'app.js', 'good script');
  h.network.set(BASE + 'app.js?v=1.41.0', new Response('failed', { status: 503 }));
  h.network.set(BASE + 'img/missing.jpg', new Response('missing', { status: 404 }));
  // Serveur en panne : la copie de l'appareil sert la page (l'erreur, elle, n'aide personne).
  assert.equal(await (await h.request('app.js?v=1.41.0')).text(), 'good script');
  assert.equal((await h.request('img/missing.jpg')).status, 404);
  h.network.clear();
  assert.equal(await (await h.request('app.js?v=1.41.0')).text(), 'good script');
  assert.equal((await h.request('img/missing.jpg')).type, 'error');
});

test('hébergeur en panne (5xx) : l\'app s\'ouvre depuis l\'appareil ; sans copie, l\'erreur reste visible', async () => {
  const h = harness();
  h.seed(CURRENT, 'index.html', 'accueil gardé');
  h.seed(CURRENT, '3d/index.html', 'atelier gardé');
  h.seed(CURRENT, 'app.js', 'code gardé');
  for (const status of [500, 502, 503, 504, 429]) {
    for (const [url, attendu] of [['./', 'accueil gardé'], ['3d/', 'atelier gardé']]) {
      h.network.set(BASE + url.replace('./', ''), new Response('panne', { status }));
      assert.equal(await (await h.request(url, { mode: 'navigate' })).text(), attendu, status + ' ' + url);
    }
    h.network.set(BASE + 'app.js', new Response('panne', { status }));
    assert.equal(await (await h.request('app.js')).text(), 'code gardé');
    h.network.set(BASE + 'autre.html', new Response('panne', { status }));
    assert.equal((await h.request('autre.html', { mode: 'navigate' })).status, status);
  }
  // Une page retirée du site (404) n'est pas une panne : la réponse du serveur est gardée.
  h.network.set(BASE + 'app.js', new Response('absent', { status: 404 }));
  assert.equal((await h.request('app.js')).status, 404);
  h.network.clear();
  assert.equal(await (await h.request('./', { mode: 'navigate' })).text(), 'accueil gardé');
});

test('partial PDF responses are returned but not stored as a whole document', async () => {
  const h = harness();
  h.network.set(BASE + 'manual.pdf', new Response('partial', { status: 206 }));
  assert.equal((await h.request('manual.pdf')).status, 206);
  h.network.clear();
  assert.equal((await h.request('manual.pdf')).type, 'error');
});

test('asset lookup stays within the stable RodBot content cache', async () => {
  const h = harness();
  h.seed('other-site', 'img/photo.jpg', 'foreign cached photo');
  h.network.set(BASE + 'img/photo.jpg', new Response('RodBot photo'));
  assert.equal(await (await h.request('img/photo.jpg')).text(), 'RodBot photo');
  h.network.clear();
  assert.equal(await (await h.request('img/photo.jpg')).text(), 'RodBot photo');
  assert.equal(h.networkCalls.length, 1);
  assert.equal(h.stores.get(ASSETS).has(BASE + 'img/photo.jpg'), true);
});

test('POST, external origins and other GitHub projects are not intercepted', async () => {
  const h = harness();
  assert.equal(await h.request('submit', { method: 'POST' }), undefined);
  assert.equal(await h.request('https://worker.example/submit'), undefined);
  assert.equal(await h.request('https://example.github.io/TMS/app.js'), undefined);
  assert.equal(await h.request('https://example.github.io/RodBot-other/app.js'), undefined);
  assert.equal(h.networkCalls.length, 0);
});

test('storage failure does not discard a successful network response', async () => {
  const h = harness();
  h.failStorage();
  for (const file of ['app.js?v=1.41.0', 'img/photo.jpg']) {
    h.network.set(BASE + file, new Response(`network:${file}`));
    assert.equal(await (await h.request(file)).text(), `network:${file}`);
  }
});

test('3d entry and viewer scripts work offline immediately after core installation', async () => {
  const h = harness();
  await h.lifecycle('install');
  for (const path of ['3d/', '3d/index.html?embedded=1', '3d/index.html?exercise=panel&lang=fr', '3d/index.html?lang=en']) {
    assert.equal(await (await h.request(path, { mode: 'navigate' })).text(), 'core:./3d/index.html');
  }
  assert.equal(await (await h.request('3d/js/viewer-v6.js?v=1.70.0')).text(), 'core:./3d/js/viewer-v6.js');
  assert.equal((await h.request('3d/js/missing.js')).type, 'error');
});

test('vue éclatée : les liens de l\'accueil (?lang=fr, ?lang=en) s\'ouvrent sous terre, sans visite préalable', async () => {
  const accueil = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
  const liens = [...accueil.matchAll(/href="((?:3d|simulateur)\/[^"#]*)"/g)].map(m => m[1]);
  assert.ok(liens.includes('3d/eclate.html?lang=fr') && liens.includes('3d/eclate.html?lang=en'));
  const h = harness();
  await h.lifecycle('install');
  for (const lien of new Set([...liens, '3d/eclate.html', '3d/atelier.html?lang=fr'])) {
    const r = await h.request(lien, { mode: 'navigate' });
    assert.notEqual(r.type, 'error', lien + ' : page introuvable hors ligne');
    const page = lien.replace(/[?].*/, '').replace(/\/$/, '/index.html');
    assert.equal(await r.text(), 'core:./' + page);
  }
});

test('replica language URLs share their own visited document offline', async () => {
  const h = harness();
  h.seed(CURRENT, 'index.html', 'training home');
  assert.equal((await h.request('3d/replique.html?lang=fr', { mode: 'navigate' })).type, 'error');
  h.network.set(BASE + '3d/replique.html?lang=en', new Response('replica document'));
  assert.equal(await (await h.request('3d/replique.html?lang=en', { mode: 'navigate' })).text(), 'replica document');
  h.network.clear();
  for (const path of ['3d/replique.html', '3d/replique.html?lang=fr', '3d/replique.html?lang=en']) {
    assert.equal(await (await h.request(path, { mode: 'navigate' })).text(), 'replica document');
  }
});

test('le modèle neuf est du code précaché ; son éclairage est gardé sur l\'appareil', async () => {
  const h = harness();
  // L'accueil et l'atelier utilisent le même éclairage : un seul téléchargement.
  assert.ok(SCENE_SRC.includes('./' + ECLAIRAGE), 'scene3d.js doit citer ' + ECLAIRAGE);
  // Chaque ensemble du modèle est dans la coquille : l'atelier marche sous terre dès l'installation.
  const ensembles = readFileSync(join(__dirname, '..', '3d/eclate/asm/index.js'), 'utf8').match(/\[([^\]]+)\]/)[1].match(/'([^']+)'/g).map(x => x.slice(1, -1));
  assert.ok(ensembles.length >= 7);
  await h.lifecycle('install');
  for (const f of ['3d/eclate/asm/index.js', ...ensembles.map(e => `3d/eclate/asm/${e}.js`)]) assert.ok(h.precached.includes(BASE + f), f + ' doit être précaché');
  h.network.set(BASE + ECLAIRAGE, new Response('asset:' + ECLAIRAGE));
  await h.lifecycle('activate');
  assert.equal(h.networkCalls.includes(BASE + ECLAIRAGE), true, 'éclairage téléchargé d\'office');
  assert.equal(h.stores.get(ASSETS).has(BASE + ECLAIRAGE), true, 'éclairage gardé');
  // Une nouvelle version du code ne le retélécharge pas.
  h.network.clear();
  await h.lifecycle('activate');
  assert.equal(await (await h.request(ECLAIRAGE)).text(), 'asset:' + ECLAIRAGE);
  assert.equal(h.networkCalls.filter((url) => url === BASE + ECLAIRAGE).length, 1);
});

test("l'ancien modèle GLB, son affiche et son décodeur quittent l'appareil à l'activation", async () => {
  const h = harness();
  const vieux = ['3d/assets/rodbot-v40-bc6aeb52.glb', '3d/assets/rodbot-v40-poster.jpg', '3d/vendor/draco/draco_decoder.wasm'];
  for (const f of vieux) h.seed(ASSETS, f, 'ancien');
  h.seed(ASSETS, 'manuel-operateur.pdf', 'saved manual');
  h.seed(ASSETS, ECLAIRAGE, 'hdr');
  await h.lifecycle('activate');
  for (const f of vieux) assert.equal(h.stores.get(ASSETS).has(BASE + f), false, f + ' doit être supprimé');
  assert.equal(h.stores.get(ASSETS).has(BASE + 'manuel-operateur.pdf'), true, 'le contenu de formation reste');
  assert.equal(h.stores.get(ASSETS).has(BASE + ECLAIRAGE), true, "l'éclairage reste");
});

test('stable assets survive activation and are not downloaded again', async () => {
  const h = harness();
  h.seed(ASSETS, 'manuel-operateur.pdf', 'saved manual');
  await h.lifecycle('activate');
  assert.equal(await (await h.request('manuel-operateur.pdf?v=1.60.0')).text(), 'saved manual');
  assert.equal(h.networkCalls.includes(BASE + 'manuel-operateur.pdf'), false);
});

test('complete precache continues after errors and PRECACHE messages retry missing files', async () => {
  const h = harness();
  h.network.set(BASE + 'manuel-operateur.pdf', new Response('FR manual'));
  await h.lifecycle('activate');
  assert.equal(await (await h.request('manuel-operateur.pdf')).text(), 'FR manual');
  h.network.set(BASE + 'manual-en.pdf', new Response('EN manual'));
  await h.message({ type: 'PRECACHE' });
  assert.equal(await (await h.request('manual-en.pdf')).text(), 'EN manual');
  assert.equal(h.networkCalls.filter((url) => url === BASE + 'manuel-operateur.pdf').length, 1);
  assert.equal(h.networkCalls.filter((url) => url === BASE + 'manual-en.pdf').length, 2);
});

test('offline video range requests use the complete stable cached resource', async () => {
  const h = harness();
  h.seed(ASSETS, ECLAIRAGE, '0123456789', { headers: { 'Content-Type': 'application/octet-stream' } });
  const response = await h.request(ECLAIRAGE, { headers: { Range: 'bytes=2-5' } });
  assert.equal(response.status, 206);
  assert.equal(await response.text(), '2345');
  assert.equal(response.headers.get('Content-Range'), 'bytes 2-5/10');
  assert.equal(response.headers.get('Content-Type'), 'application/octet-stream');
  assert.equal(h.networkCalls.length, 0);
});

test('les polices sont locales et précachées ; aucune origine externe n\'est interceptée', async () => {
  const h = harness();
  // Depuis 1.88.0 : plus de Google Fonts. La feuille est dans la coquille,
  // les fichiers woff2 dans le contenu stable.
  assert.ok(source.includes("'./fonts/fonts.css'"), 'fonts.css doit être dans CORE');
  assert.ok(!source.includes('fonts.googleapis.com'), 'plus aucune police Google');
  const woff2 = fs.readdirSync(path.join(__dirname, '..', 'fonts')).filter((f) => f.endsWith('.woff2'));
  assert.ok(woff2.length >= 28, 'au moins 28 fichiers woff2 (Heebo, Barlow, Barlow Condensed ; latin + latin-ext)');
  for (const f of woff2) assert.ok(source.includes("'./fonts/" + f + "'"), f + ' doit être précaché');
  await h.lifecycle('install');
  assert.ok(h.precached.includes(BASE + 'fonts/fonts.css'));
  // Rien d'externe : ni Google, ni CDN, ni le Worker des attestations, ni un autre site du domaine.
  assert.equal(await h.request('https://fonts.googleapis.com/css2?family=Heebo&display=swap'), undefined);
  assert.equal(await h.request('https://fonts.gstatic.com/s/heebo/v1/font.woff2'), undefined);
  assert.equal(await h.request('https://cdn.jsdelivr.net/npm/playcanvas/build/playcanvas.mjs'), undefined);
  assert.equal(await h.request('https://attestations-rodbot.frankyray-21.workers.dev?q=Alice'), undefined);
  assert.equal(await h.request('https://example.github.io/TMS/app.js'), undefined);
});

test('le téléchargement annonce son avancement aux pages et ETAT répond au demandeur', async () => {
  const h = harness();
  const hdr = ECLAIRAGE;
  // Trois fichiers seulement sont joignables : le reste échoue, le compteur reste honnête.
  h.network.set(BASE + 'manuel-operateur.pdf', new Response('FR manual'));
  h.network.set(BASE + 'manual-en.pdf', new Response('EN manual'));
  h.network.set(BASE + hdr, new Response('hdr'));
  await h.message({ type: 'PRECACHE' });
  const etats = h.messages.filter((m) => m.type === 'PRECACHE_ETAT');
  assert.ok(etats.length >= 2, 'au moins un message de début et un de fin');
  const premier = etats[0], dernier = etats[etats.length - 1];
  assert.equal(premier.prets, 0);
  assert.equal(premier.enCours, true);
  assert.equal(dernier.prets, 3);
  assert.equal(dernier.enCours, false);
  assert.ok(dernier.total > 300, 'tout le contenu est compté');
  // ETAT répond au demandeur (e.source) avec le même compteur.
  const recu = [];
  await h.message({ type: 'ETAT' }, { postMessage(m) { recu.push(m); } });
  assert.equal(recu.length, 1);
  assert.equal(recu[0].prets, 3);
  assert.equal(recu[0].total, dernier.total);
  // L'éclairage 3D est servi depuis le cache, sans nouvelle descente.
  assert.equal(await (await h.request(hdr)).text(), 'hdr');
  assert.equal(h.networkCalls.filter((u) => u === BASE + hdr).length, 1);
});

test('appareil presque plein : le téléchargement s\'arrête, le dit, et repart quand la place revient (RA-F08)', async () => {
  const h = harness();
  const contexte = vm.createContext({ self: { addEventListener() {}, location: { href: BASE + 'sw.js', origin: new URL(BASE).origin } }, URL, caches: {} });
  vm.runInContext(source + '\n;globalThis.__liste = PRECACHE;', contexte);
  for (const url of contexte.__liste) h.network.set(new URL(url, BASE).href, new Response('contenu'));
  h.limiterPlace(67);
  await h.message({ type: 'PRECACHE' });
  let dernier = h.messages.filter((m) => m.type === 'PRECACHE_ETAT').pop();
  assert.equal(dernier.plein, true);
  assert.equal(dernier.enCours, false);
  assert.equal(dernier.prets, 67, 'ce qui est entré est compté');
  assert.ok(h.networkCalls.length <= 70, 'les fichiers suivants ne descendent pas pour rien : ' + h.networkCalls.length);
  // « Réessayer » avec de la place : il finit, et ne parle plus de place.
  h.limiterPlace(Infinity);
  await h.message({ type: 'PRECACHE' });
  dernier = h.messages.filter((m) => m.type === 'PRECACHE_ETAT').pop();
  assert.equal(dernier.prets, dernier.total);
  assert.ok(!dernier.plein);
});

test('appareil plein dès la première visite : la page l\'apprend ; pendant une mise à jour, l\'ancienne version reste et rien n\'est dit (RA-F08)', async () => {
  const h = harness();
  h.limiterPlace(10);
  await assert.rejects(h.lifecycle('install'), { name: 'QuotaExceededError' });
  assert.equal(h.skipped, false);
  const dit = h.messages.filter((m) => m.type === 'PRECACHE_ETAT');
  assert.equal(dit.length, 1);
  assert.deepEqual([dit[0].plein, dit[0].enCours, dit[0].prets], [true, false, 0]);
  assert.ok(dit[0].total > 300);
  const maj = harness();
  maj.versionEnPlace(); maj.limiterPlace(10);
  await assert.rejects(maj.lifecycle('install'), { name: 'QuotaExceededError' });
  assert.equal(maj.messages.length, 0);
});

test('le téléchargement par défaut ne contient plus que l\'éclairage du modèle 3D', () => {
  // Sous terre, l'atelier 3D doit marcher comme le reste : rien à demander.
  const declared = source.match(/const MODELE_3D = \[([^\]]+)\]/)[1];
  const declaredFiles = [...declared.matchAll(/'([^']+)'/g)].map(match => match[1]);
  assert.deepEqual(declaredFiles, ['./' + ECLAIRAGE], 'aucun modèle GLB dans le téléchargement actif');
  assert.ok(require('node:fs').existsSync(join(__dirname, '..', ECLAIRAGE)), 'éclairage présent dans le dépôt');
  assert.ok(/\.concat\(POLICES\)\.concat\(MODELE_3D\)[.;]/.test(source), 'et ajouté à la liste téléchargée par défaut');
  assert.ok(!/OPTIONNEL|listeContenu|toutDemande/.test(source), 'plus de contenu optionnel ni de demande séparée');
});

test('le simulateur opérateur démarre hors ligne dès l\'installation, en français et en anglais', async () => {
  const h = harness();
  await h.lifecycle('install');
  const racine = join(__dirname, '..');
  const code = ['simulateur/index.html', 'simulateur/sim.css']
    .concat(fs.readdirSync(join(racine, 'simulateur', 'js')).filter((f) => f.endsWith('.js')).map((f) => 'simulateur/js/' + f))
    .concat(fs.readdirSync(join(racine, 'simulateur', 'vendor')).filter((f) => f.endsWith('.js')).map((f) => 'simulateur/vendor/' + f));
  assert.ok(code.length >= 12, 'le code du simulateur est listé');
  for (const file of code) {
    assert.ok(h.precached.includes(BASE + file), `${file} must be precached`);
    if (file.endsWith('index.html')) continue;
    assert.equal(await (await h.request(`${file}?v=9.9.9`)).text(), `core:./${file}`);
  }
  // « simulateur/index.html… » : adresses des liens de l'accueil (dans l'APK, une adresse de dossier sert l'accueil).
  // « Pratiquer » ouvre un scénario précis (?scenario=) : la même page, hors ligne aussi.
  for (const page of ['simulateur/', 'simulateur/?lang=en', 'simulateur/index.html', 'simulateur/index.html?lang=en', 'simulateur/index.html?scenario=s6&lang=fr', 'simulateur/index.html?scenario=s10&lang=en']) {
    assert.equal(await (await h.request(page, { mode: 'navigate' })).text(), 'core:./simulateur/index.html');
  }
  // un module absent ne reçoit jamais la page à la place du script
  assert.equal((await h.request('simulateur/js/absent.js')).type, 'error');
});

test('simulateur : la page, le style et les modules d\'une autre version sont servis sans remplacer les copies d\'ici', async () => {
  const h = harness();
  await h.lifecycle('install');
  const page = (v) => `<script type="module" src="js/main.js?v=${v}"></script>`;
  // nouvelle version publiée, l'ancien service worker répond encore : l'appareil garde sa version entière
  h.network.set(BASE + 'simulateur/', new Response(page('99.0.0')));
  h.network.set(BASE + 'simulateur/sim.css?v=99.0.0', new Response('nouveau style'));
  assert.equal(await (await h.request('simulateur/', { mode: 'navigate' })).text(), page('99.0.0'));
  assert.equal(await (await h.request('simulateur/sim.css?v=99.0.0')).text(), 'nouveau style');
  h.network.clear();
  assert.equal(await (await h.request('simulateur/', { mode: 'navigate' })).text(), 'core:./simulateur/index.html');
  assert.equal(await (await h.request(`simulateur/sim.css?v=${VERSION}`)).text(), 'core:./simulateur/sim.css');
  // la page de cette version est gardée ; le moteur 3D (?v=187, sans rapport avec la version) aussi
  h.network.set(BASE + 'simulateur/', new Response(page(VERSION)));
  h.network.set(BASE + 'simulateur/vendor/three.module.min.js?v=187', new Response('moteur'));
  await h.request('simulateur/', { mode: 'navigate' });
  await h.request('simulateur/vendor/three.module.min.js?v=187');
  h.network.clear();
  assert.equal(await (await h.request('simulateur/?lang=en', { mode: 'navigate' })).text(), page(VERSION));
  assert.equal(await (await h.request('simulateur/vendor/three.module.min.js?v=187')).text(), 'moteur');
});

test('atelier 3D et vue éclatée : la page d\'une autre version est servie, jamais gardée avec les modules d\'ici', async () => {
  const h = harness();
  await h.lifecycle('install');
  for (const [page, marque] of [['3d/index.html', 'css/styles.css?v='], ['3d/eclate.html', './eclate/main.js?v=']]) {
    assert.ok(readFileSync(join(__dirname, '..', page), 'utf8').includes(marque + VERSION), page + ' : repère de version introuvable');
    h.network.set(BASE + page + '?lang=fr', new Response(`neuve ${marque}9.9.9`));
    assert.equal(await (await h.request(page + '?lang=fr', { mode: 'navigate' })).text(), `neuve ${marque}9.9.9`);
    h.network.clear();
    assert.equal(await (await h.request(page + '?lang=en', { mode: 'navigate' })).text(), 'core:./' + page, page + ' : la copie d\'ici reste');
    // La page de cette version, elle, rafraîchit la copie.
    h.network.set(BASE + page, new Response(`ici ${marque}${VERSION}`));
    await h.request(page, { mode: 'navigate' });
    h.network.clear();
    assert.equal(await (await h.request(page, { mode: 'navigate' })).text(), `ici ${marque}${VERSION}`);
  }
});

test('mise à jour coupée en route : l\'appareil garde l\'ancienne version entière, jamais une page neuve avec un vieux app.js', async () => {
  const h = harness();
  await h.lifecycle('install');
  const page = (v) => `<link href="styles.css?v=${v}"><script src="app.js?v=${v}"></script>`;
  h.seed(CURRENT, 'index.html', page(VERSION));
  // La nouvelle version est publiée ; la page et app.js arrivent, puis le réseau tombe avant interface.js.
  h.network.set(BASE, new Response(page('99.0.0')));
  h.network.set(BASE + 'app.js?v=99.0.0', new Response('app neuf'));
  assert.equal(await (await h.request('./', { mode: 'navigate' })).text(), page('99.0.0'));
  assert.equal(await (await h.request('app.js?v=99.0.0')).text(), 'app neuf');
  h.network.clear();
  // Rouverte sous terre : page, code et style de la même version, celle d'ici.
  assert.equal(await (await h.request('./', { mode: 'navigate' })).text(), page(VERSION));
  for (const f of ['app.js', 'interface.js', 'styles.css']) assert.equal(await (await h.request(`${f}?v=${VERSION}`)).text(), 'core:./' + f);
  // La page de cette version, elle, se rafraîchit comme avant.
  h.network.set(BASE, new Response(page(VERSION) + '<!-- corrigée -->'));
  await h.request('./', { mode: 'navigate' });
  h.network.clear();
  assert.match(await (await h.request('./', { mode: 'navigate' })).text(), /corrigée/);
});

test('page et app.js de versions différentes : la page se recharge une seule fois, puis continue', () => {
  const html = readFileSync(join(__dirname, '..', 'index.html'), 'utf8');
  const fin = html.slice(html.lastIndexOf('<script src="app.js'));
  const garde = fin.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(garde, 'la garde suit app.js');
  const memoire = new Map(); let recharges = 0;
  const ouvrir = (version) => vm.runInNewContext(garde[1], {
    window: { APP_VERSION: version }, location: { reload() { recharges += 1; } },
    document: { querySelector: () => ({ getAttribute: () => 'app.js?v=9.9.9' }) },
    sessionStorage: { getItem: (k) => memoire.get(k) ?? null, setItem: (k, v) => memoire.set(k, String(v)), removeItem: (k) => memoire.delete(k) }
  });
  ouvrir('9.9.9'); assert.equal(recharges, 0);
  ouvrir('9.9.8'); assert.equal(recharges, 1);
  ouvrir('9.9.8'); assert.equal(recharges, 1, 'jamais en boucle');
  ouvrir('9.9.9'); ouvrir(undefined); assert.equal(recharges, 2, 'app.js pas arrivé : une recharge aussi');
});

test('les modèles et textures du simulateur sont gardés à leur premier chargement', async () => {
  const h = harness();
  await h.lifecycle('install');
  h.network.set(BASE + 'simulateur/assets/travailleur.glb', new Response('travailleur'));
  assert.equal(await (await h.request('simulateur/assets/travailleur.glb')).text(), 'travailleur');
  h.network.clear();
  assert.equal(await (await h.request('simulateur/assets/travailleur.glb')).text(), 'travailleur');
  assert.ok(h.stores.get(ASSETS).has(BASE + 'simulateur/assets/travailleur.glb'), 'gardé dans le cache de contenu stable');
});

/* ---------- Sous terre : réseau muet, démarrage rapide, contenu du simulateur ---------- */
const VERSION = CURRENT.slice(CURRENT.lastIndexOf('-v') + 2);

test('la coquille est installée depuis le serveur, jamais depuis le cache HTTP du navigateur', async () => {
  // Les fichiers ?v= de cette version sortent ensuite du cache sans réseau : ils doivent être les bons.
  const h = harness();
  await h.lifecycle('install');
  assert.ok(h.modesInstallation.length > 50, 'toute la coquille');
  assert.ok(h.modesInstallation.every((m) => m === 'reload'), 'cache: reload pour chaque fichier');
});

test('les fichiers ?v= de cette version sortent du cache sans attendre le réseau', async () => {
  const h = harness();
  await h.lifecycle('install');
  for (const f of ['app.js', 'styles.css', 'simulateur/js/main.js', 'simulateur/js/machine.js', 'simulateur/sim.css']) {
    h.network.set(BASE + f + '?v=' + VERSION, new Response('réseau'));
    assert.equal(await (await h.request(f + '?v=' + VERSION)).text(), 'core:./' + f);
  }
  assert.equal(h.networkCalls.length, 0, 'aucune requête réseau');
  // Une autre version (page plus récente que ce service worker) passe par le réseau d'abord.
  h.network.set(BASE + 'app.js?v=9.9.9', new Response('nouvelle version'));
  assert.equal(await (await h.request('app.js?v=9.9.9')).text(), 'nouvelle version');
  // Fichier de cette version absent de la coquille : le réseau, et il est gardé.
  h.network.set(BASE + 'absent.js?v=' + VERSION, new Response('absent'));
  assert.equal(await (await h.request('absent.js?v=' + VERSION)).text(), 'absent');
  h.network.clear();
  assert.equal(await (await h.request('absent.js?v=' + VERSION)).text(), 'absent');
});

test('réseau muet : la page sort du cache après 3 s, puis le code sans attendre ; le réseau la rafraîchit ensuite', async () => {
  const h = harness();
  await h.lifecycle('install');
  h.rendreMuet(true);
  let servie = null;
  h.request('simulateur/index.html?lang=en', { mode: 'navigate', fond: false }).then((r) => { servie = r; });
  await h.avancer(2900);
  assert.equal(servie, null, 'le réseau a sa chance pendant 3 s');
  await h.avancer(200);
  assert.ok(servie, 'passé 3 s, la copie locale');
  assert.equal(await servie.text(), 'core:./simulateur/index.html');
  // Le réseau est tenu pour muet : le code non versionné (modèle de la machine) sort du cache tout de suite.
  for (const f of ['3d/eclate/model.js', '3d/eclate/asm/crane.js', '3d/vendor/three/addons/utils/BufferGeometryUtils.js', 'simulateur/vendor/three.module.min.js?v=187']) {
    let r = null;
    h.request(f, { fond: false }).then((x) => { r = x; });
    await h.vider();
    assert.ok(r, f + ' sans attente');
    assert.equal(await r.text(), 'core:./' + f.split('?')[0]);
  }
  // La page demandée au réseau arrive enfin : elle remplace la copie pour la prochaine fois.
  h.liberer('simulateur/index.html?lang=en', new Response('page fraîche'));
  await h.vider();
  assert.equal(await h.stores.get(CURRENT).get(BASE + 'simulateur/index.html').clone().text(), 'page fraîche');
  // Trente secondes plus tard, le réseau a de nouveau sa chance.
  await h.avancer(30000);
  h.rendreMuet(null);
  h.network.set(BASE + '3d/eclate/model.js', new Response('modèle du réseau'));
  assert.equal(await (await h.request('3d/eclate/model.js')).text(), 'modèle du réseau');
});

test('réseau lent mais vivant : une réponse en moins de 3 s passe avant la copie locale', async () => {
  const h = harness();
  await h.lifecycle('install');
  h.rendreMuet(['3d/index.html?lang=fr']);
  let servie = null;
  h.request('3d/index.html?lang=fr', { mode: 'navigate', fond: false }).then((r) => { servie = r; });
  await h.avancer(2500);
  h.liberer('3d/index.html?lang=fr', new Response('atelier du réseau'));
  await h.vider();
  assert.equal(await servie.text(), 'atelier du réseau');
  // Aucun silence constaté : le code non versionné passe toujours par le réseau d'abord.
  h.network.set(BASE + '3d/eclate/model.js', new Response('modèle du réseau'));
  assert.equal(await (await h.request('3d/eclate/model.js')).text(), 'modèle du réseau');
});

test('réseau muet : un contenu absent du cache n\'attend pas plus de 10 s ; un contenu gardé sort tout de suite', async () => {
  const h = harness();
  await h.lifecycle('install');
  h.seed(ASSETS, 'simulateur/assets/tex/sol_orm_1k.jpg', 'texture');
  h.rendreMuet(true);
  const page = h.request('simulateur/index.html', { mode: 'navigate', fond: false });
  await h.avancer(3000);
  await page;
  let tex = null;
  h.request('simulateur/assets/tex/sol_orm_1k.jpg', { fond: false }).then((r) => { tex = r; });
  await h.vider();
  assert.equal(await tex.text(), 'texture');
  let glb = null;
  h.request('simulateur/assets/travailleur.glb', { fond: false }).then((r) => { glb = r; });
  await h.avancer(9000);
  assert.equal(glb, null);
  await h.avancer(1500);
  assert.equal(glb.type, 'error', 'le simulateur démarre sans le personnage plutôt que d\'attendre toujours');
  // Le téléchargement continue : s'il aboutit, le fichier est gardé pour la prochaine fois.
  h.liberer('simulateur/assets/travailleur.glb', new Response('personnage'));
  await h.vider();
  assert.ok(h.stores.get(ASSETS).has(BASE + 'simulateur/assets/travailleur.glb'));
});

test('premier chargement : la page reçoit le fichier sans attendre la fin de l\'écriture du cache', async () => {
  const h = harness();
  const glb = 'simulateur/assets/travailleur.glb';
  h.network.set(BASE + glb, new Response('personnage'));
  h.retenirEcritures();
  let r1 = null;
  h.request(glb, { fond: false }).then((r) => { r1 = r; });
  await h.vider();
  assert.ok(r1, 'réponse rendue pendant l\'écriture du cache');
  assert.equal(await r1.text(), 'personnage');
  assert.equal(h.stores.get(ASSETS).has(BASE + glb), false, 'écriture pas encore finie');
  // Un deuxième demandeur pendant l'écriture partage le même téléchargement.
  assert.equal(await (await h.request(glb, { fond: false })).text(), 'personnage');
  h.libererEcritures();
  await h.vider();
  assert.ok(h.stores.get(ASSETS).has(BASE + glb), 'gardé une fois l\'écriture finie');
  assert.equal(await (await h.request(glb)).text(), 'personnage');
  assert.equal(h.networkCalls.filter((u) => u === BASE + glb).length, 1, 'un seul téléchargement');
});

test('téléchargement de fond : un fichier muet est abandonné après 30 s et l\'avancement se termine', async () => {
  const h = harness();
  h.network.set(BASE + 'manual-en.pdf', new Response('EN manual'));
  h.rendreMuet(['manuel-operateur.pdf']);
  let fini = false;
  h.message({ type: 'PRECACHE' }).then(() => { fini = true; });
  await h.avancer(29000);
  assert.equal(fini, false, 'le lot attend encore le fichier muet');
  await h.avancer(2000);
  assert.equal(fini, true, 'abandonné après 30 s : le téléchargement se termine');
  const dernier = h.messages.filter((m) => m.type === 'PRECACHE_ETAT').pop();
  assert.equal(dernier.enCours, false);
  assert.equal(dernier.prets, 1, 'seul le manuel anglais est arrivé');
  // Repris au passage suivant, quand le réseau répond.
  h.rendreMuet(null);
  h.network.set(BASE + 'manuel-operateur.pdf', new Response('FR manual'));
  await h.message({ type: 'PRECACHE' });
  assert.equal(h.messages.filter((m) => m.type === 'PRECACHE_ETAT').pop().prets, 2);
});

test("réseau lent ou muet : l'activation n'attend pas le téléchargement du contenu, sinon aucune page ne s'ouvre", async () => {
  // Le navigateur retient l'ouverture de toute page du site tant que l'activation n'est pas finie.
  const h = harness();
  h.rendreMuet(true);
  let active = false, complet = false;
  h.lifecycle('activate', { pages: false }).then(() => { active = true; });
  await h.vider();
  assert.equal(h.claimed, true);
  assert.equal(active, true, 'activation finie, le contenu est encore en route');
  assert.ok(h.enAttente.length > 0, "le téléchargement est parti dès l'activation");
  // La page ouverte l'accompagne : même téléchargement, suivi jusqu'au bout.
  const demandes = h.networkCalls.length;
  h.message({ type: 'PRECACHE' }).then(() => { complet = true; });
  await h.vider();
  assert.equal(complet, false, 'le message de la page garde le service worker en vie');
  assert.equal(h.networkCalls.length, demandes, 'aucun second téléchargement');
});

test('la taille annoncée avant le téléchargement est la vraie, dans l\'app et dans le README', () => {
  const contexte = vm.createContext({ self: { addEventListener() {}, location: { href: BASE + 'sw.js', origin: new URL(BASE).origin } }, URL, caches: {} });
  vm.runInContext(source + '\n;globalThis.__tout = [...CORE, ...PRECACHE];', contexte);
  const fichiers = new Set([...contexte.__tout].map((u) => decodeURI(new URL(u, BASE).pathname.replace('/RodBot/', '')).replace(/(^|\/)$/, '$1index.html')));
  const mo = [...fichiers].reduce((t, f) => t + fs.statSync(join(__dirname, '..', f)).size, 0) / 1e6;
  const dite = Number(readFileSync(join(__dirname, '..', 'app.js'), 'utf8').match(/var DL_TAILLE = "(\d+) Mo"/)[1]);
  assert.ok(Math.abs(dite - mo) <= 6, `annoncé ${dite} Mo, mesuré ${mo.toFixed(1)} Mo`);
  assert.match(readFileSync(join(__dirname, '..', 'README.md'), 'utf8'), new RegExp('environ ' + dite + ' Mo au total'));
});

test('le personnage et les textures du simulateur sont téléchargés avec le contenu (« Prêt pour le terrain »)', async () => {
  const racine = join(__dirname, '..');
  const lourds = [];
  const lister = (d) => {
    for (const n of fs.readdirSync(join(racine, d))) {
      const f = d + '/' + n;
      if (fs.statSync(join(racine, f)).isDirectory()) lister(f); else lourds.push(f);
    }
  };
  lister('simulateur/assets');
  assert.ok(lourds.length >= 7, 'personnage et six textures');
  const h = harness();
  for (const f of lourds) h.network.set(BASE + f, new Response('lourd:' + f));
  await h.lifecycle('activate');
  for (const f of lourds) assert.ok(h.stores.get(ASSETS).has(BASE + f), f + ' téléchargé avec le contenu de formation');
  const recu = [];
  await h.message({ type: 'ETAT' }, { postMessage(m) { recu.push(m); } });
  assert.equal(recu[0].prets, lourds.length, 'comptés dans « Prêt pour le terrain »');
  // Jamais dans la coquille : ils ne bloquent pas l'installation.
  await h.lifecycle('install');
  for (const f of lourds) assert.ok(!h.precached.includes(BASE + f), f + ' hors de la coquille');
});

test('l\'ancien modèle GLB du simulateur quitte le dépôt et les appareils', async () => {
  assert.ok(!fs.existsSync(join(__dirname, '..', 'simulateur/assets/rodbot-v7-sim.glb')), 'plus chargé : retiré du dépôt');
  assert.ok(!source.includes('rodbot-v7-sim'), 'plus cité par le service worker');
  const h = harness();
  h.seed(ASSETS, 'simulateur/assets/rodbot-v7-sim.glb', 'ancien modèle');
  h.seed(ASSETS, 'simulateur/assets/travailleur.glb', 'personnage');
  await h.lifecycle('activate');
  assert.equal(h.stores.get(ASSETS).has(BASE + 'simulateur/assets/rodbot-v7-sim.glb'), false, 'retiré du cache de l\'appareil');
  assert.equal(h.stores.get(ASSETS).has(BASE + 'simulateur/assets/travailleur.glb'), true, 'le personnage reste');
});

test('le simulateur seul : SIMULATEUR répond au demandeur, avec ses modèles, ses textures et les pages de son guide', async () => {
  const racine = join(__dirname, '..');
  const lister = (d) => fs.readdirSync(join(racine, d), { withFileTypes: true }).flatMap((n) => (n.isDirectory() ? lister(d + '/' + n.name) : [d + '/' + n.name]));
  // les pages ouvertes par « Guide de dépannage » (scénario 9), dites par main.js
  const pages = new Function('return ' + readFileSync(join(racine, 'simulateur/js/main.js'), 'utf8').match(/const PAGES_GUIDE = (\{[^\n]*\});/)[1])();
  const liste = lister('simulateur/assets').concat(pages.fr.map((n) => `img/manual/p${n}.jpg`), pages.en.map((n) => `img/manual-en/p${n}.jpg`));
  const h = harness(), recu = [], demandeur = { postMessage(m) { recu.push({ ...m }); } };
  await h.message({ type: 'SIMULATEUR' }, demandeur);
  h.seed(ASSETS, 'img/manual/p01.jpg', 'reste de la formation');
  for (const f of liste.slice(1)) h.seed(ASSETS, f, 'gardé');
  await h.message({ type: 'SIMULATEUR' }, demandeur);
  h.seed(ASSETS, liste[0], 'gardé');
  await h.message({ type: 'SIMULATEUR' }, demandeur);
  assert.deepEqual(recu, [0, liste.length - 1, liste.length].map((prets) => ({ type: 'SIMULATEUR_ETAT', prets, total: liste.length, enCours: false })));
  assert.equal(h.messages.length, 0, 'rien aux autres pages');
  assert.equal(h.networkCalls.length, 0, 'une question ne télécharge rien');
});
