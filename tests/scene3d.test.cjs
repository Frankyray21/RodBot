const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');

/* On charge scene3d.js dans un faux « window » : le module ne touche au DOM
   qu'au moment du montage, donc la trajectoire de la camera est verifiable
   sans navigateur. C'est elle qui fait le tour, le zoom et la rotation. */
function charger() {
  const faux = { matchMedia: () => ({ matches: false, addEventListener() {} }) };
  const code = fs.readFileSync(path.join(__dirname, '..', 'scene3d.js'), 'utf8');
  new Function('window', 'document', 'navigator', code)(faux, { addEventListener() {} }, {});
  return faux.RBScene3D;
}
// L'orbite est un cadrage du moteur neuf : yaw, hauteur (pitch), recul en mètres
// et la part du recul de référence (pct). phi = angle depuis la verticale.
const lire = o => {
  assert.ok(o && [o.yaw, o.pitch, o.dist, o.pct].every(Number.isFinite) && o.target.length === 3, 'orbite mal formée : ' + JSON.stringify(o));
  return { theta: o.yaw, phi: 90 - o.pitch, dist: o.pct, metres: o.dist };
};

test('la scène 3D expose sa trajectoire de caméra', () => {
  const S = charger();
  assert.equal(typeof S.monter, 'function');
  assert.equal(typeof S._orbite, 'function');
});

/* Appareil sans 3D (WebGL absent ou bloqué) : le moteur ne se charge pas, l'accueil reste juste dans les deux langues. */
test('appareil sans 3D : sur l\'accueil, le texte de chargement part et le lien suit la langue (RA-F07)', async () => {
  const cree = [];
  const element = () => { const e = { style: {}, attrs: {}, enfants: [], hidden: false, textContent: '', classList: { add() {} }, setAttribute(k, v) { e.attrs[k] = String(v); }, addEventListener() {}, appendChild(x) { e.enfants.push(x); x.parentNode = e; } }; cree.push(e); return e; };
  const emplacement = element();
  const faux = { matchMedia: () => ({ matches: false, addEventListener() {} }), COMP: { state: { lang: 'fr' } } };
  const code = fs.readFileSync(path.join(__dirname, '..', 'scene3d.js'), 'utf8');
  // Sans IntersectionObserver, la scène se charge tout de suite ; dans ce banc, l'import du moteur échoue comme sans 3D.
  new Function('window', 'document', 'navigator', 'IntersectionObserver', code)(faux, { addEventListener() {}, createElement: element }, {}, undefined);
  const monter = () => faux.RBScene3D.monter({ querySelector: () => emplacement });
  const par = (nom) => cree.find((e) => e.className === nom);
  monter();
  assert.equal(par('rb-scene3d-etat').textContent, 'Chargement de la machine…');
  for (let i = 0; i < 20 && !par('rb-scene3d-btn').hidden; i++) await new Promise((ok) => setImmediate(ok));
  assert.equal(par('rb-scene3d-btn').hidden, true);
  assert.equal(par('rb-scene3d-etat').textContent, '');
  for (const [lang, texte] of [['en', 'Explore the machine in 3D ↗'], ['fr', 'Explorer la machine en 3D ↗']]) {
    faux.COMP.state.lang = lang; monter();
    assert.equal(par('rb-scene3d-lien').textContent, texte);
    assert.equal(par('rb-scene3d-lien').attrs.href, '3d/index.html?lang=' + lang);
    assert.equal(par('rb-scene3d-etat').textContent, '');
  }
});

test('appareil sans 3D : la vue éclatée le dit dans la bonne langue, et ses boutons FR et EN marchent (RA-F07)', () => {
  const code = fs.readFileSync(path.join(__dirname, '..', '3d', 'eclate', 'main.js'), 'utf8');
  // Le vrai début du module (textes, langue, création du rendu) et ses fonctions de langue, sur une page simulée.
  const debut = code.slice(code.indexOf('const $ = '), code.indexOf('renderer.setPixelRatio('));
  const fin = code.slice(code.indexOf('/* Langue */'), code.indexOf('/* ---------------- Boucle'));
  for (const [lang, message, autre, traduit] of [['fr', /^Le modèle 3D ne peut pas s'afficher\./, 'en', /^The 3D model cannot be displayed\./], ['en', /^The 3D model cannot be displayed\./, 'fr', /^Le modèle 3D ne peut pas s'afficher\./]]) {
    const titre = { dataset: { i18n: 'loading' }, textContent: 'Construction du modèle 3D' };
    const intro = { dataset: { i18n: 'intro' }, textContent: '' };
    const boutons = ['fr', 'en'].map((l) => ({ dataset: { lang: l }, setAttribute(k, v) { this[k] = v; }, addEventListener(_, f) { this.toucher = f; } }));
    const un = { '#loading strong': titre, '#loadBar': {}, '#loadTxt': {}, '#view': {}, '#c': { setAttribute() {} } };
    const doc = { documentElement: {}, querySelector: (s) => un[s], querySelectorAll: (s) => (s === '[data-i18n]' ? [titre, intro] : s === '[data-lang]' ? boutons : []) };
    const THREE = { WebGLRenderer: class { constructor() { throw new Error('Error creating WebGL context.'); } } };
    const jouer = new Function('THREE', 'document', 'location', 'localStorage', 'history', 'URLSearchParams', 'URL',
      debut + "\nthrow new Error('le module continue sans rendu');\n" + fin.replace('langues(applyLang);', ''));
    assert.throws(() => jouer(THREE, doc, { search: '?lang=' + lang, href: 'https://x.test/3d/eclate.html?lang=' + lang }, { getItem: () => null, setItem() {} }, { replaceState() {} }, URLSearchParams, URL), /WebGL context/);
    assert.match(titre.textContent, message);
    assert.equal(doc.documentElement.lang, lang);
    assert.ok(un['#loadBar'].hidden && un['#loadTxt'].hidden, 'plus de barre qui attend');
    assert.ok(intro.textContent.length > 10, 'le reste de la page est dans la langue choisie');
    boutons.find((b) => b.dataset.lang === autre).toucher();
    assert.match(titre.textContent, traduit);
    assert.equal(doc.documentElement.lang, autre);
  }
  assert.match(code, /load\(\)\.catch\(\(e\) => \{ console\.error\(e\); sansModele\(\); \}\)/, 'même message si le modèle ne se construit pas');
});

test('la caméra fait le tour complet de la machine', () => {
  const S = charger();
  const debut = lire(S._orbite(0));
  const quart = lire(S._orbite(S._TOUR_S / 4));
  const fin = lire(S._orbite(S._TOUR_S * 0.999));
  assert.equal(debut.theta, -180, 'départ derrière la machine');
  assert.ok(Math.abs(quart.theta - (-90)) < 0.1, 'quart de tour à -90 deg, obtenu ' + quart.theta);
  assert.ok(fin.theta > 179, 'tour presque bouclé, obtenu ' + fin.theta);
  // Le tour recommence : on repasse par le point de départ.
  assert.equal(lire(S._orbite(S._TOUR_S)).theta, -180);
});

test('la caméra se rapproche puis recule', () => {
  const S = charger();
  let mini = Infinity, maxi = -Infinity;
  for (let t = 0; t <= S._RESPIRE_S; t += 0.25) {
    const d = lire(S._orbite(t)).dist;
    if (d < mini) mini = d;
    if (d > maxi) maxi = d;
  }
  assert.ok(Math.abs(maxi - 96) < 0.2, 'recul maximal à 96 %, obtenu ' + maxi);
  assert.ok(Math.abs(mini - 70) < 0.2, 'approche maximale à 70 %, obtenu ' + mini);
  // Départ au plus loin, mi-parcours au plus près : c'est un aller-retour.
  assert.ok(lire(S._orbite(0)).dist > lire(S._orbite(S._RESPIRE_S / 2)).dist);
});

test('la hauteur de vue reste lisible, jamais au ras du sol ni à la verticale', () => {
  const S = charger();
  for (let t = 0; t < 600; t += 0.5) {
    const o = lire(S._orbite(t));
    assert.ok(o.phi >= 62 && o.phi <= 82, 'hauteur hors plage à t=' + t + ' : ' + o.phi);
    assert.ok(o.dist >= 69 && o.dist <= 97, 'distance hors plage à t=' + t + ' : ' + o.dist);
    assert.ok(o.theta >= -180 && o.theta <= 180, 'angle hors plage à t=' + t + ' : ' + o.theta);
  }
});

test('la scène est précachée et chargée par la page', () => {
  const lireF = n => fs.readFileSync(path.join(__dirname, '..', n), 'utf8');
  const version = lireF('app.js').match(/var APP_VERSION = '([^']+)'/)[1];
  const html = lireF('index.html'), sw = lireF('sw.js');
  assert.ok(html.includes('scene3d.js?v=' + version), 'scene3d.js versionné');
  assert.ok(sw.includes("'./scene3d.js'"), 'scene3d.js précaché');
  // Deux gabarits (FR et EN), et dans chacun DEUX emplacements : l'écran de
  // choix et la base de connaissances. Les deux vivent dans des sc-if
  // exclusifs, donc un seul existe à la fois et la scène, unique, s'y dépose.
  assert.equal((html.match(/data-rb-scene3d/g) || []).length, 4);
  assert.equal((html.match(/homeChoix/g) || []).length, 2, 'un écran de choix par langue');
  assert.equal((html.match(/homeSavoir/g) || []).length, 2, 'une base de connaissances par langue');
  assert.ok(sw.includes("'./3d/js/viewer-v6.js'"), 'moteur 3D précaché');
  // Le moteur est un module : la page d'accueil donne sa carte d'import à three.js.
  const carte = JSON.parse(html.match(/<script type="importmap">(.*?)<\/script>/)[1]).imports;
  assert.ok(fs.existsSync(path.join(__dirname, '..', carte.three)), 'three.js de la carte d\'import absent');
  assert.ok(html.indexOf('type="importmap"') < html.indexOf('scene3d.js?v='), 'carte d\'import avant les scripts');
});

/* Contrôle INVERSE du précache. Les tests qui relisent CORE et PRECACHE pour
   vérifier que chaque entrée existe restent verts quand on RETIRE une entrée.
   Ils ne voient donc pas le trou dangereux : un fichier que le code charge et
   que personne n'a listé. Ici on part du CODE et on remonte vers les listes. */
test('chaque asset cité par le code 3D existe sur disque', () => {
  const lire = n => fs.readFileSync(path.join(__dirname, '..', n), 'utf8');
  const racine = path.join(__dirname, '..');
  // 3d/js/viewer-v6.js : les URL sont relatives à 3d/js/
  const moteur = lire('3d/js/viewer-v6.js');
  const urls = [...moteur.matchAll(/new URL\('\.\.\/([^']+)'/g)].map(m => m[1]);
  assert.ok(urls.length >= 1, 'viewer-v6.js doit déclarer son éclairage');
  for (const u of urls) {
    const abs = path.join(racine, '3d', u);
    assert.ok(fs.existsSync(abs), '3d/' + u + ' est cité par viewer-v6.js mais absent du dépôt');
  }
  // scene3d.js : les chemins sont relatifs à la racine du site
  const scene = lire('scene3d.js');
  const chemins = [...scene.matchAll(/'(\.\/3d\/[^']+)'/g)].map(m => m[1]);
  assert.ok(chemins.length >= 3, 'scene3d.js doit citer au moins 3 chemins 3D');
  for (const c of chemins) {
    const abs = path.join(racine, c.replace(/^\.\//, ''));
    assert.ok(fs.existsSync(abs), c + ' est cité par scene3d.js mais absent du dépôt');
  }
});

/* Dix minutes après une mise en ligne, le navigateur garde encore les anciens fichiers : un module demandé sans numéro
   revenait de l'ancienne version, et le service worker l'écrivait dans la nouvelle coquille. Chaque page qui montre la
   machine en 3D nomme donc la version de tous ses modules (carte d'importation), comme le simulateur. */
test('accueil, atelier 3D et vue éclatée : chaque module est demandé avec la version de la page, une seule fois', () => {
  const lire = n => fs.readFileSync(path.join(__dirname, '..', n), 'utf8');
  const version = lire('app.js').match(/var APP_VERSION = '([^']+)'/)[1];
  const ensembles = lire('3d/eclate/asm/index.js').match(/\[([^\]]+)\]/)[1].match(/'([^']+)'/g).map(x => x.slice(1, -1));
  const sw = lire('sw.js');
  for (const [page, departs] of [['index.html', ['./3d/js/viewer-v6.js']], ['3d/index.html', ['./js/viewer-v6.js?v=', './js/hotspots-v41.js?v=', './js/tour.js?v=', './js/training-ui.js?v=']], ['3d/eclate.html', ['./eclate/main.js?v=']]]) {
    const html = lire(page), base = 'https://x.test/' + page;
    const carte = JSON.parse(html.match(/<script type="importmap">(.*?)<\/script>/)[1]).imports;
    const parAdresse = new Map(Object.entries(carte).filter(([k]) => k.startsWith('.')).map(([k, v]) => [new URL(k, base).href, new URL(v, base).href]));
    // Résolution comme le navigateur : nom exact ou préfixe de la carte, sinon l'adresse relative au module, que la carte peut remplacer.
    const resoudre = (spec, depuis) => {
      if (carte[spec] && !spec.startsWith('.')) return new URL(carte[spec], base).href;
      const prefixe = Object.keys(carte).find(c => c.endsWith('/') && spec.startsWith(c));
      if (prefixe) return new URL(carte[prefixe] + spec.slice(prefixe.length), base).href;
      const adresse = new URL(spec, depuis).href;
      return parAdresse.get(adresse) || adresse;
    };
    const source = page === 'index.html' ? lire('scene3d.js') : html, vus = new Map(), pile = [];
    for (const d of departs) { assert.ok(source.includes("'" + d) || source.includes('"' + d), page + ' : ' + d + ' introuvable'); pile.push(resoudre(d.endsWith('?v=') ? d + version : d, base)); }
    while (pile.length) {
      const adresse = pile.pop(), u = new URL(adresse), f = u.pathname.slice(1);
      if (vus.get(f) === adresse) continue;
      assert.ok(!vus.has(f), page + ' : ' + f + ' chargé deux fois (' + vus.get(f) + ' et ' + adresse + ')');
      vus.set(f, adresse);
      if (!f.startsWith('3d/vendor/')) assert.equal(u.search, '?v=' + version, page + ' : ' + f + ' demandé sans sa version');
      assert.ok(sw.includes("'./" + f + "'"), f + ' : absent de la coquille hors ligne');
      const code = lire(f);
      const specs = [...code.matchAll(/(?:^|[;\s}])(?:import|export)\s*(?:[\w*{}\s,$]+?\s*from\s*)?["']([^"']+)["']/g)].map(m => m[1]);
      if (/import\(`\.\/asm\/\$\{/.test(code)) specs.push(...ensembles.map(e => './asm/' + e + '.js'));
      for (const s of specs) pile.push(resoudre(s, adresse));
    }
    assert.ok(vus.has('3d/eclate/asm/crane.js') && vus.has('3d/vendor/three/three.module.min.js'), page + ' : relevé des imports incomplet');
    // Rien de trop dans la carte : une entrée oubliée après un renommage ne servirait plus à rien.
    for (const v of parAdresse.values()) assert.ok(vus.has(new URL(v).pathname.slice(1)), page + ' : entrée inutile ' + v);
  }
});

/* Centré, le titre rouge s'écrivait sur la machine rouge : 73 % de ses pixels sous 3:1 à 1280 px. */
test('atelier 3D : le titre part du bord gauche, sur la bande sombre, à toutes les largeurs (RA-G06)', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', '3d/css/training.css'), 'utf8');
  assert.match(css, /\.hero-content\{width:100%\}/);
  // Le voile reste foncé (90 % et plus) jusqu'au bout du titre : 45 % de la largeur, 42 % sur tablette où il tient sur deux lignes.
  const voiles = [...css.matchAll(/\.hero-scrim\{background:linear-gradient\(90deg,([^)]*)\)/g)].map(m => m[1]);
  assert.equal(voiles.length, 2);
  for (const [i, fin] of [[0, 45], [1, 42]]) {
    const arrets = [...voiles[i].matchAll(/#101419([0-9a-f]{2})? (\d+)%/g)].map(m => [m[1] ? parseInt(m[1], 16) / 255 : 1, +m[2]]);
    assert.ok(arrets.some(([, p]) => p === fin) && arrets.filter(([, p]) => p <= fin).every(([o]) => o >= .9), voiles[i]);
  }
  assert.match(css, /@media\(min-width:761px\) and \(max-width:1000px\)\{\.hero h1\{max-width:400px\}/);
});

test('les listes du service worker ne citent que des fichiers qui existent', () => {
  const sw = fs.readFileSync(path.join(__dirname, '..', 'sw.js'), 'utf8');
  const racine = path.join(__dirname, '..');
  const bloc = (nom) => {
    const m = sw.match(new RegExp('const ' + nom + ' = \\[([\\s\\S]*?)\\];'));
    assert.ok(m, nom + ' introuvable dans sw.js');
    return [...m[1].matchAll(/'\.\/([^']+)'/g)].map(x => x[1]);
  };
  const manquants = [];
  for (const nom of ['CORE', 'PRECACHE']) {
    for (const f of bloc(nom)) {
      const propre = f.split('?')[0];
      if (!propre) continue;
      if (!fs.existsSync(path.join(racine, propre))) manquants.push(nom + ' : ' + f);
    }
  }
  // CORE est installé par cache.addAll, qui est tout ou rien : une seule entrée
  // absente casse l'installation hors ligne de TOUTE l'application.
  assert.deepEqual(manquants, [], 'fichiers listés dans sw.js mais absents du dépôt');
});

test("l'ancien moteur 3D a bien disparu", () => {
  const racine = path.join(__dirname, '..');
  for (const mort of ['3d/js/viewer.js', '3d/js/hotspots.js', '3d/js/hero-embed.js',
                      '3d/assets/rodbot_hq.sog', '3d/assets/rodbot_mobile.sog',
                      '3d/assets/rodbot-v5.glb', '3d/assets/rodbot-v5-poster.jpg',
                      // réplique GLB V40 et son moteur model-viewer, remplacés en 1.133.0
                      '3d/js/viewer-v5.js', '3d/js/hero-v6.js', '3d/js/model-assets.js', '3d/js/hotspots-v40.js',
                      '3d/assets/rodbot-v40-bc6aeb52.glb', '3d/assets/rodbot-v40-poster.jpg',
                      '3d/vendor/model-viewer-4.3.1.min.js', '3d/vendor/draco']) {
    assert.equal(fs.existsSync(path.join(racine, mort)), false, mort + ' devrait être supprimé');
  }
  const sw = fs.readFileSync(path.join(racine, 'sw.js'), 'utf8');
  assert.ok(!sw.includes('cdn.jsdelivr.net'), "plus aucune origine CDN de code : le moteur 3D est local");
  // Seuls le personnage et la foreuse (Cubex 5200, modèle du livre de pièces) du simulateur restent des fichiers GLB
  // (téléchargés avec le contenu, voir sw.test.cjs). Le RodBot est du code.
  const glb = [...sw.matchAll(/'([^']+\.glb)'/g)].map(m => m[1]);
  assert.deepEqual(glb, ['./simulateur/assets/travailleur.glb', './simulateur/assets/cubex5200-v3.glb'], 'plus aucun modèle GLB de la machine à télécharger : le modèle est du code');
});
