// Simulateur opérateur : cohérence de la version, des modules et des textes FR / EN.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const racine = path.join(__dirname, '..');
const lire = nom => fs.readFileSync(path.join(racine, nom), 'utf8');
const version = lire('app.js').match(/var APP_VERSION = '([^']+)'/)[1];
const html = lire('simulateur/index.html');
const modules = fs.readdirSync(path.join(racine, 'simulateur/js')).filter(f => f.endsWith('.js'));
const textes = () => {
  const src = lire('simulateur/js/i18n.js');
  return new Function('return ' + src.match(/const T = (\{[\s\S]*?\n\});/)[1])();
};

test('le simulateur porte la version de l’application', () => {
  const versions = [...html.matchAll(/\?v=([0-9.]+)/g)].map(m => m[1]).filter(v => v !== '187');
  assert.ok(versions.length >= modules.length + 1, 'modules et feuille de style versionnés');
  for (const v of versions) assert.equal(v, version);
});

test('la version affichée vient de la page, pas de l’adresse du module', () => {
  // hors ligne, le service worker peut servir la copie précachée de main.js, sans « ?v= »
  const main = lire('simulateur/js/main.js');
  assert.ok(!/import\.meta\.url\)\.searchParams/.test(main), 'la version ne se lit pas dans import.meta.url');
  assert.ok(html.includes('<script type="module" src="js/main.js?v=' + version + '">'), 'balise du module principal versionnée');
});

test('chaque module du simulateur passe par la carte d’importation', () => {
  const carte = JSON.parse(html.match(/<script type="importmap">([\s\S]*?)<\/script>/)[1]).imports;
  for (const f of modules) {
    if (f === 'main.js') { assert.ok(html.includes('js/main.js?v=' + version), 'main.js versionné'); continue; }
    assert.equal(carte['./js/' + f], './js/' + f + '?v=' + version, f);
  }
});

test('chaque texte du simulateur existe en français et en anglais', () => {
  const T = textes();
  for (const [cle, v] of Object.entries(T)) {
    assert.ok(Array.isArray(v) && v.length === 2 && v.every(x => typeof x === 'string'), cle);
    assert.equal(!!v[0], !!v[1], cle + ' : texte dans une seule langue');   // un texte vide (écran éteint) l’est dans les deux langues
  }
});

test('chaque clé de texte utilisée existe', () => {
  const cles = new Set(Object.keys(textes()));
  for (const m of html.matchAll(/data-t="([^"]+)"/g)) assert.ok(cles.has(m[1]), 'data-t ' + m[1]);
  for (const f of modules) {
    const src = lire('simulateur/js/' + f);
    for (const m of src.matchAll(/\bt\('([A-Za-z0-9_]+)'\)/g)) assert.ok(cles.has(m[1]), f + ' : ' + m[1]);
  }
  const sc = lire('simulateur/js/scenarios.js');
  for (const m of sc.matchAll(/\b(?:k|titre|desc): '([A-Za-z0-9_]+)'/g)) assert.ok(cles.has(m[1]), 'scénario : ' + m[1]);
  for (const m of sc.match(/export const GRAVITE = \{([\s\S]*?)\n\};/)[1].matchAll(/\b(f_[a-z_]+):/g)) assert.ok(cles.has(m[1]), 'faute : ' + m[1]);
});

test('aucun tiret long dans le simulateur', () => {
  for (const f of ['simulateur/index.html', 'simulateur/sim.css', ...modules.map(f => 'simulateur/js/' + f)]) {
    assert.ok(!/[—–]/.test(lire(f)), f);
  }
});

test('tout le code du simulateur est précaché pour le terrain', () => {
  const core = lire('sw.js').match(/const CORE = \[([\s\S]*?)\];/)[1];
  for (const f of ['index.html', 'sim.css', ...modules.map(f => 'js/' + f)]) assert.ok(core.includes("'./simulateur/" + f + "'"), f);
  // les fichiers lourds (modèles, textures) ne bloquent pas l'installation : ils sont gardés au premier chargement
  assert.ok(!/simulateur\/assets/.test(core), 'aucun fichier lourd dans la coquille');
});

test('le code QR du simulateur ouvre l’adresse publique, et marche hors ligne', () => {
  const URL_SIM = 'https://frankyray21.github.io/RodBot/simulateur/';
  // Le script de génération est la source de vérité du contenu encodé.
  assert.ok(lire('apk/scripts/generer-qr.py').includes(`URL_SIMULATEUR = "${URL_SIM}"`), 'le script du QR encode l’adresse du simulateur');
  for (const f of ['qr-simulateur-rodbot.svg', 'qr-simulateur-rodbot.png']) {
    assert.ok(fs.existsSync(path.join(racine, f)), f + ' doit exister');
    assert.ok(lire('sw.js').includes(`'./${f}'`), f + ' doit être précaché');
  }
  const svg = lire('qr-simulateur-rodbot.svg');
  assert.ok(svg.includes('class="segno"'), 'le SVG doit venir du générateur');
  // Version 5, correction Q : 37 modules + 4 de marge de chaque côté, 24 unités par module.
  assert.match(svg, /width="1080" height="1080"/, 'taille attendue du QR (45 modules × 24)');
  assert.ok(html.includes('id="btn-qr"') && html.includes('src="../qr-simulateur-rodbot.svg"'), 'bouton et image dans la page');
});
