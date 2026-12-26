const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { test } = require('node:test');

/* L'atelier 3D s'affiche dans la langue de l'application. Le français est écrit dans la page et
   les modules ; l'anglais est dans 3d/js/i18n.js. Un texte affiché sans son jumeau anglais fait
   échouer ces essais : l'opérateur anglophone retomberait sur du français. */
const racine = path.join(__dirname, '..');
const lire = f => fs.readFileSync(path.join(racine, f), 'utf8');
const langue = require('../3d/js/i18n.js');
const page = lire('3d/index.html');
const exercices = lire('3d/js/training-ui.js');
const reperes = lire('3d/js/hotspots-v41.js');
const sansEntites = s => s.replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&[a-z]+;/g, '');
const chaine = s => s.replace(/\\u([0-9a-f]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16))).replace(/\\(['"])/g, '$1');

/* Mêmes mots dans les deux langues, ou réponses au clavier déjà bilingues. */
const NEUTRES = new Set(['RodBot', 'LP RodBot', 'Rod', 'Bot', 'Machines Roger International', '📷 Photo', 'FR', 'EN', 'Langue / Language', 'LOCAL', 'REMOTE']);
const jumeau = (fr, ou) => {
  const k = langue.cle(chaine(sansEntites(fr)));
  if (!/[a-zà-ÿ]{2}/i.test(k) || NEUTRES.has(k) || /^Version \d/.test(k)) return;
  assert.ok(Object.hasOwn(langue.EN, k), `${ou} : « ${k} » n'a pas d'anglais dans 3d/js/i18n.js`);
};
const textes = html => [...html.replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|svg)\b[\s\S]*?<\/\1>/g, '')
  .matchAll(/>([^<>]+)</g)].map(m => m[1]);
const noms = html => [...html.matchAll(/\s(?:aria-label|title|alt)="([^"$]+)"/g)].map(m => m[1]);

test('chaque texte écrit dans la page 3D a son anglais', () => {
  const corps = page.slice(page.indexOf('<body>'));
  const statique = corps.replace(/<script\b[\s\S]*?<\/script>/g, '');
  const vus = [...textes(statique), ...noms(statique), /<title>([^<]+)</.exec(page)[1]];
  assert.ok(vus.length > 80, 'la page est lue');
  for (const t of vus) jumeau(t, '3d/index.html');
});

test('les fiches, les photos, les vues et les messages ont leur anglais', () => {
  const bloc = (debut, fin) => { const i = page.indexOf(debut), f = page.indexOf(fin, i); assert.ok(i > 0 && f > i, debut); return page.slice(i, f); };
  const fiches = JSON.parse(bloc('[\n          {\n                "id": "bras"', ';\n\n    /* Langue choisie').trim());
  assert.equal(fiches.length, 11);
  for (const f of fiches) for (const t of [f.titre, f.resume, f.manuel.ref, f.kicker || 'Composant']) jumeau(t, 'fiche ' + f.id);
  const photos = bloc('const PHOTOS = {', 'const photobox =');
  const libelles = [...photos.matchAll(/(?:titre|label|alt|l): '((?:[^'\\]|\\.)*)'/g)].map(m => m[1]);
  assert.ok(libelles.length > 20);
  for (const t of libelles) jumeau(t, 'photo de la télécommande');
  const vues = [...bloc('const RAPIDES = [', '];').matchAll(/\['([^']+)', VUES/g)].map(m => m[1]);
  assert.equal(vues.length, 9);
  for (const t of vues) jumeau(t, 'vue rapide');
  // Tout ce qui passe par t(...) : textes entre apostrophes dans l'appel.
  const module_ = page.slice(page.indexOf('<script type="module">'));
  const appels = [...module_.matchAll(/\bt\(((?:[^()']|'(?:[^'\\]|\\.)*')*)[),{]/g)].flatMap(m => [...m[1].matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(x => x[1]));
  assert.ok(appels.length > 15, 'appels lus : ' + appels.length);
  for (const t of appels) if (!['hq', 'paused', 'complete', 'idle', 'playing'].includes(t)) jumeau(t, 'message');
  // Aucun texte français posé à la main, sans passer par t(...).
  for (const m of module_.matchAll(/(?:textContent|\.alt|\.title)\s*=\s*'([^']*[a-zé]{3}[^']*)'/g)) if (m[1] !== 'Version ') assert.fail('texte sans traduction : ' + m[1]);
});

test('en anglais, le bac à tiges a un seul nom dans l’atelier : celui du manuel, « rod tub »', () => {
  const dits = Object.values(langue.EN);
  assert.ok(dits.filter(x => /\btub\b/i.test(x)).length >= 3);
  for (const x of dits) assert.doesNotMatch(x, /\b(?:basket|bin|tray|rack)s?\b/i, x);
});

test('les repères et les exercices ont leur anglais', () => {
  const etiquettes = [...reperes.matchAll(/"label":"([^"]+)"/g)].map(m => m[1]);
  assert.ok(etiquettes.length > 35);
  langue.regler('en');
  try { for (const e of etiquettes) assert.notEqual(langue.repere(e), e, `repère « ${e} » resté en français`); }
  finally { langue.regler('fr'); }
  const donnees = exercices.slice(0, exercices.indexOf('/* Textes en français par défaut.'));
  const champs = [...donnees.matchAll(/(?:title|prompt|text):'((?:[^'\\]|\\.)*)'/g)].map(m => m[1]);
  assert.ok(champs.length >= 44, 'champs lus : ' + champs.length);
  for (const t of champs) jumeau(t, 'exercice');
  // Le bloc simPractice ne s'affiche plus : les six simulations de commandes ont été retirées.
  const gabarit = /container\.innerHTML = `([\s\S]*?)`;\n/.exec(exercices)[1];
  const pratique = gabarit.slice(gabarit.indexOf('<div id="simPractice">'), gabarit.indexOf('<div class="sim-discover-list"'));
  assert.ok(pratique.length > 1000);
  const visible = gabarit.replace(pratique, '').replace(/\$\{[\s\S]*?\.join\(''\)\}/, '');
  for (const t of [...textes(visible), ...noms(visible)]) jumeau(t, 'atelier');
  for (const m of exercices.matchAll(/\baction\('((?:[^'\\]|\\.)*)'/g)) jumeau(m[1], 'bouton');
  for (const m of exercices.matchAll(/(?:textContent|\.alt)\s*=\s*'([^']*[a-zé]{3}[^']*)'/g)) if (!/^Déverrouiller : /.test(m[1])) assert.fail('texte sans traduction : ' + m[1]);
});

test("l'anglais suit les règles de texte : pas de tiret long, pas de français, phrases courtes", () => {
  for (const [fr, en] of Object.entries(langue.EN)) {
    assert.equal(langue.cle(fr), fr, 'clé écrite comme elle est cherchée : ' + fr);
    assert.doesNotMatch(en, /[—–]/, en);
    assert.doesNotMatch(en, /\b(?:le|la|les|des|une|du|pour|avec|dans|sur|est)\b/i, en);
    if (/[a-z]{3}[.!?](?:\s|$)/.test(en)) for (const phrase of en.split(/(?<=[.!?])\s+/)) assert.ok(phrase.split(/\s+/).length <= 18, 'phrase trop longue : ' + phrase);
  }
});

test('les leviers des chenilles rappellent le danger du manuel (p. 52, EN p. 48)', () => {
  const carte = /'side-levers':\{title:'[^']*',text:'([^']*)',page:(\d+)\}/.exec(exercices);
  assert.match(carte[1], /Ne déplacez jamais le RodBot avec eux/);
  assert.equal(+carte[2], 52);
  langue.regler('en');
  try { assert.match(langue.t(carte[1]), /Never tram the RodBot with them/); assert.equal(langue.page(52), 48); } finally { langue.regler('fr'); }
});

test('chaque page citée ouvre la bonne page du manuel anglais', () => {
  const citees = new Set([...page.matchAll(/"page": (\d+)/g), ...exercices.matchAll(/\bpage:(\d+)/g)].map(m => +m[1]));
  assert.ok(citees.size >= 12);
  for (const p of citees) {
    const en = langue.PAGES_EN[p];
    assert.ok(en, 'page française ' + p + ' sans page anglaise');
    assert.ok(fs.existsSync(path.join(racine, 'img/manual-en/p' + String(en).padStart(2, '0') + '.jpg')), 'image de la page anglaise ' + en);
  }
  langue.regler('en');
  try { assert.equal(langue.page(55), 52); } finally { langue.regler('fr'); }
  assert.equal(langue.page(55), 55);
});

test("la langue vient de l'adresse, puis de l'application, et reste en français sinon", () => {
  const memoire = v => ({ getItem: () => v });
  assert.equal(langue.choisir('?lang=en', memoire('fr')), 'en');
  assert.equal(langue.choisir('?exercise=panel&lang=fr', memoire('en')), 'fr');
  assert.equal(langue.choisir('', memoire('en')), 'en');
  assert.equal(langue.choisir('', memoire(null)), 'fr');
  assert.equal(langue.choisir('', { getItem() { throw new Error('stockage bloqué'); } }), 'fr');
  // La vue éclatée lit la même clé : une seule langue pour tout le site.
  const eclate = lire('3d/eclate/main.js');
  assert.match(eclate, /get\('lang'\)/); assert.match(eclate, /getItem\('rodbot_lang'\)/); assert.match(eclate, /setItem\('rodbot_lang', lang\)/);
  assert.doesNotMatch(eclate, /eclate-lang/);
});

test("sans i18n.js, l'atelier marche quand même en français", () => {
  const debut = /const LANGUE = window\.RB3D \|\|[\s\S]*?const imageManuel = [^\n]+/.exec(page)[0];
  const c = require('node:vm').createContext({ window: {} });
  require('node:vm').runInContext(debut + "\nglobalThis.r = [t('{n} arrêts à découvrir', { n: 4 }), t('Repères'), pageManuel(55), imageManuel(55), LANGUE.repere('Bac à tiges')];", c);
  assert.deepEqual(Array.from(c.r), ['4 arrêts à découvrir', 'Repères', 55, '../img/manual/p55.jpg', 'Bac à tiges']);
});

test("la traduction est servie hors ligne et passe avant l'atelier", () => {
  assert.ok(lire('sw.js').includes("'./3d/js/i18n.js'"));
  assert.ok(page.indexOf('src="./js/i18n.js') < page.indexOf('<script type="module">'));
  // Cartes de l'accueil : la langue et la page suivent.
  const html = lire('index.html'), i = html.indexOf('id="rb-template-en"');
  const cartes = partie => [...partie.matchAll(/href="3d\/(?:index|eclate)\.html\?([^"]*)"/g)].map(m => m[1]);
  assert.ok(cartes(html.slice(0, i)).length >= 7 && cartes(html.slice(0, i)).every(q => /lang=fr$/.test(q)));
  assert.ok(cartes(html.slice(i)).length >= 7 && cartes(html.slice(i)).every(q => /lang=en$/.test(q)));
});

test('l’atelier annonce du repérage, et envoie au simulateur pour conduire', () => {
  const page = lire('3d/index.html');
  assert.doesNotMatch(page, /Pren(?:ds|ez) les commandes|Essa(?:ie|yez) les gestes|Simulations</);
  assert.match(page, /<a [^>]*href="\.\.\/simulateur\/index\.html" data-meme-langue>/);
});

test('l\'atelier 3D et la vue éclatée vouvoient, comme l\'application', () => {
  const affiches = [...Object.keys(langue.EN), ...textes(page), ...noms(page), ...[...page.matchAll(/content="([^"]+)"/g)].map(m => m[1]),
    ...textes(lire('3d/eclate.html')), ...noms(lire('3d/eclate.html')),
    ...[...(exercices + lire('3d/eclate/main.js')).matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(m => chaine(m[1])).filter(t => / /.test(t))];
  assert.ok(affiches.length > 400, 'textes lus : ' + affiches.length);
  const tutoie = /(?<![\p{L}’'-])(?:tu|toi|ton|ta|tes|te)(?![\p{L}’'-])|(?:^|[.!?:·>] |👉 )(?:touche|glisse|pince|repère|observe|vérifie|choisis|tourne|trouve|maintiens|essaie|prends|ouvre-le|ouvre le|ouvre et|recharge|réessaie|regarde|explore|appuie|relâche|consulte|découvre|active)(?![\p{L}])(?! :)/iu;
  for (const t of affiches) assert.doesNotMatch(t, tutoie, t);
});
