/* Option « App Android (APK) » : carte de téléchargement, code QR, fenêtre
   d'explication. Ces tests protègent le lien de téléchargement (une adresse
   fausse donne un code QR qui ne mène nulle part) et la symétrie FR / EN. */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const racine = path.join(__dirname, '..');
const lire = (f) => fs.readFileSync(path.join(racine, f), 'utf8');
const APP = lire('app.js');
const HTML = lire('index.html');
const SW = lire('sw.js');

/* Adresse attendue : lien stable de la Release, remplacé à chaque version
   par GitHub Actions (.github/workflows/android-apk.yml). */
const URL_APK = 'https://github.com/Frankyray21/RodBot/releases/download/apk-latest/RodBot-LP.apk';

test("l'adresse de téléchargement de l'APK est celle publiée par GitHub Actions", () => {
  assert.ok(APP.includes(`var APK_URL = "${URL_APK}";`), 'APK_URL doit viser le lien stable');
  const wf = lire('.github/workflows/android-apk.yml');
  assert.ok(wf.includes('releases/download/apk-latest/RodBot-LP.apk'),
    'le workflow doit publier le fichier sous ce nom');
  assert.ok(wf.includes('RodBot-LP.apk#RodBot-LP.apk (lien stable)'),
    "le fichier au nom stable doit être envoyé dans la Release");
});

test('le code QR existe, est un vrai QR et vise la même adresse que le bouton', () => {
  for (const f of ['qr-apk-android.svg', 'qr-apk-android.png']) {
    assert.ok(fs.existsSync(path.join(racine, f)), f + ' doit exister');
  }
  // Le script de génération est la source de vérité du contenu encodé.
  const gen = lire('apk/scripts/generer-qr.py');
  assert.ok(gen.includes(`URL = "${URL_APK}"`), 'le script du QR doit encoder la même adresse');
  const svg = lire('qr-apk-android.svg');
  assert.ok(svg.includes('class="segno"'), 'le SVG doit venir du générateur');
  // Version 5 (80 caractères, correction M) : 37 modules + 4 de marge de chaque côté.
  assert.match(svg, /width="1080" height="1080"/, 'taille attendue du QR (45 modules × 24)');
});

test('le code QR et son image restent lisibles hors ligne', () => {
  for (const f of ['./qr-apk-android.svg', './qr-apk-android.png']) {
    assert.ok(SW.includes(`'${f}'`), f + ' doit être précaché par le service worker');
  }
});

test("la carte et la fenêtre de l'app Android sont dans les deux gabarits", () => {
  // Deux gabarits : rb-template (FR) et rb-template-en (EN).
  for (const marque of ['{{ apk.ouvert }}', '{{ apk.qr }}', '{{ apk.blocChemin }}', '{{ apk.blocSamsung }}',
                        '{{ apk.btnQr }}', '{{ apk.etapes }}',
                        '{{ apk.quoi1 }}', '{{ apk.reseau }}', '{{ apk.iosNote }}']) {
    assert.equal(HTML.split(marque).length - 1, 2, marque + ' doit apparaître en FR et en EN');
  }
  // La visibilité pilote la carte ET le bouton du menu, dans les deux langues.
  assert.equal(HTML.split('{{ apk.montrer }}').length - 1, 4, 'carte et bouton du menu, en FR et en EN');
  // Bouton de téléchargement : sur la carte ET dans la fenêtre, donc deux fois par langue.
  assert.equal(HTML.split('{{ apk.btnDl }}').length - 1, 4, 'carte et fenêtre, dans les deux langues');
  // Le même lien mène toujours au fichier : carte, fenêtre et adresse écrite en clair.
  assert.equal(HTML.split('{{ apk.url }}').length - 1, 6, 'carte, bouton de la fenêtre et adresse copiable');
  // La fenêtre se ferme au clic sur le fond et par le bouton.
  assert.equal(HTML.split('data-rb-dialog="apkqr"').length - 1, 2);
  assert.equal(HTML.split('{{ apk.close }}').length - 1, 4, 'fond + bouton, dans les deux langues');
});

test("l'app Android se ferme comme les autres fenêtres (retour, Échap)", () => {
  assert.ok(APP.includes('if(S.apkQr) d += 1;'), 'le bouton RETOUR doit fermer la fenêtre');
  assert.ok(APP.includes("if(S.apkQr){ this.setState({ apkQr:false }); return; }"),
    'navBackOne doit fermer la fenêtre avant de quitter');
  assert.ok(APP.includes("if(COMP.state.apkQr){ if(e.key==='Escape') COMP.closeApkQr(); return; }"),
    'la touche Échap doit fermer la fenêtre');
});

test("la carte est cachée dans l'application Android elle-même", () => {
  assert.ok(APP.includes('montrer:!IS_NATIVE,'),
    "inutile de proposer l'app quand on est déjà dedans");
});

test('les textes de la carte et de la fenêtre suivent les règles du site', () => {
  // Bloc base.apk = { ... } : extrait borné pour ne lire que ces textes.
  const debut = APP.indexOf('base.apk = {');
  assert.ok(debut > 0, 'bloc base.apk introuvable');
  const bloc = APP.slice(debut, APP.indexOf('\n    };', debut));
  assert.ok(!/[—–]/.test(bloc), 'jamais de tiret long (— ou –) dans les textes du site');
  // Chaque texte affiché reste court : les opérateurs lisent sur une tablette.
  for (const [, texte] of bloc.matchAll(/this\.tr\("([^"]+)"/g)) {
    const mots = texte.split(/\s+/).length;
    assert.ok(mots <= 16, `phrase trop longue (${mots} mots) : ${texte}`);
  }
});

test('les quatre étapes sont numérotées et jumelles FR / EN', () => {
  const debut = APP.indexOf('etapes:[');
  const bloc = APP.slice(debut, APP.indexOf('],', debut));
  const numeros = [...bloc.matchAll(/\{ n:"(\d)"/g)].map((m) => m[1]);
  assert.deepEqual(numeros, ['1', '2', '3', '4']);
  assert.equal([...bloc.matchAll(/this\.tr\(/g)].length, 4, 'chaque étape a sa version anglaise');
});

test("le menu du haut donne accès à l'app Android", () => {
  // Cinquième entrée de la barre de navigation, après « Rechercher ».
  assert.equal(HTML.split('class="rb-nav-apk"').length - 1, 2, 'un bouton par langue');
  for (const nav of HTML.match(/<nav class="rb-quick-nav"[\s\S]*?<\/nav>/g) || []) {
    assert.ok(nav.includes('rb-nav-apk'), 'le bouton doit être dans la barre de navigation');
    assert.ok(nav.indexOf('data-rb-search-trigger') < nav.indexOf('rb-nav-apk'),
      'il vient après « Rechercher »');
    assert.ok(nav.includes('{{ apk.open }}'), 'il ouvre la fenêtre du code QR');
    assert.ok(nav.includes('{{ apk.navTitre }}'), 'une infobulle dit ce que fait le bouton');
  }
  assert.ok(APP.includes('nav:this.tr("Android ↓","Android ↓"),'), 'libellé court et bilingue');
});

test("la barre de navigation garde des colonnes égales avec 4 ou 5 entrées", () => {
  const css = lire('interface.css');
  const bloc = css.slice(css.indexOf('.rb-quick-nav {'), css.indexOf('.rb-quick-nav button:hover'));
  assert.ok(/display: flex/.test(bloc), 'flex : la largeur suit le nombre de boutons');
  assert.ok(/flex: 1 1 0/.test(bloc), 'chaque bouton prend la même largeur');
  assert.ok(!/repeat\(4/.test(bloc), 'plus de grille figée à quatre colonnes');
  // Sur téléphone, cinq entrées tiennent grâce à un texte plus serré.
  assert.ok(css.includes('.rb-quick-nav:has(.rb-nav-apk) button'), 'règle téléphone pour cinq entrées');
  // Texte agrandi dans le téléphone : « Rechercher » s'écrivait sur ses voisins.
  const telephone = css.slice(css.indexOf('@media (max-width: 720px)'));
  assert.match(telephone, /\.rb-quick-nav button \{[^}]*min-width: max-content/, 'aucun mot plus large que son bouton');
  assert.match(telephone, /\.rb-quick-nav \{[^}]*overflow-x: auto/, 'sans place, la rangée glisse : l’en-tête garde sa hauteur');
});

test("la fenêtre dit quoi faire quand Android refuse l'installation", () => {
  // Cas vécu sur un Samsung : Play Protect éteint, mais le « Bloqueur automatique » bloque.
  assert.ok(APP.includes('Bloqueur automatique'), 'le blocage Samsung doit être nommé');
  assert.ok(APP.includes('Auto Blocker'), 'et sa version anglaise');
  assert.ok(APP.includes('Paramètres → Sécurité et confidentialité → Bloqueur automatique.'),
    'le chemin exact des réglages doit être donné');
  assert.ok(/Play Protect est éteint/.test(APP),
    'préciser que désactiver Play Protect ne suffit pas');
  assert.equal(HTML.split('{{ apk.blocTitre }}').length - 1, 2, 'affiché en FR et en EN');
  // Le bloc se lit avant l'avertissement réseau, plus bas dans la fenêtre.
  for (const f of HTML.match(/<div data-rb-dialog="apkqr"[\s\S]*?<\/sc-if>/g) || []) {
    assert.ok(f.indexOf('apk.blocTitre') < f.indexOf('apk.reseau'), 'le déblocage vient avant la note réseau');
  }
});

test("la bannière d'installation est en haut de l'accueil, dans les deux langues", () => {
  assert.equal(HTML.split('data-rb-pwa="banniere"').length - 1, 2, 'une bannière par langue');
  for (const m of ['{{ pwa.montrer }}', '{{ pwa.titre }}', '{{ pwa.texte }}',
                   '{{ pwa.bouton }}', '{{ pwa.installer }}', '{{ pwa.fermer }}']) {
    assert.equal(HTML.split(m).length - 1, 2, m + ' doit apparaître en FR et en EN');
  }
  // Elle se lit avant le premier écran, pas après.
  for (const vue of HTML.match(/<sc-if value="\{\{ isHome \}\}"[\s\S]{0,4000}/g) || []) {
    assert.ok(vue.indexOf('data-rb-pwa') < vue.indexOf('rb-home-hero'),
      'la bannière vient avant le premier écran');
  }
});

test("la bannière disparaît quand elle n'a plus lieu d'être", () => {
  // Déjà installée (plein écran), dans l'APK, ou fermée par l'opérateur.
  assert.ok(APP.includes('montrer:base.showInstall && !S.pwaFermee,'),
    'liée à showInstall, qui exclut le mode plein écran et l\'APK');
  assert.ok(APP.includes("localStorage.setItem('rodbot_pwa_ferme','1')"),
    'la fermeture est gardée sur l\'appareil');
  assert.ok(APP.includes("localStorage.getItem('rodbot_pwa_ferme')==='1'"),
    'et relue au démarrage suivant');
  assert.ok(APP.includes('installer:this.installApp'),
    'le bouton lance la vraie invite d\'installation du navigateur');
});

test("dans l'application, aucun lien interne ne vise un dossier (simulateur, atelier 3D)", () => {
  // Serveur local de Capacitor (html5mode, vrai par défaut) : une adresse dont le dernier segment
  // n'a pas de point reçoit l'index.html de la RACINE. « simulateur/ » ouvrait donc l'accueil,
  // sans styles ni scripts, et le simulateur restait inaccessible dans l'APK.
  const servi = (adresse) => {
    const p = new URL(adresse).pathname;
    const dernier = p.split('/').filter(Boolean).pop() || '';
    return p === '/' || dernier.includes('.');
  };
  const pages = ['index.html', '3d/index.html', '3d/eclate.html', '3d/atelier.html', '3d/replique.html', 'simulateur/index.html'];
  let n = 0;
  for (const page of pages) {
    for (const [, href] of lire(page).matchAll(/\shref="([^"]*)"/g)) {
      if (!href || /^(?:[a-z][a-z0-9+.-]*:|#|\{\{)/i.test(href)) continue;
      n++;
      const adresse = new URL(href.replace(/&amp;/g, '&'), 'https://localhost/' + page).href;
      assert.ok(servi(adresse), `${page} : « ${href} » vise un dossier ; écrire le fichier (…/index.html)`);
    }
  }
  // Liens écrits par le code de l'accueil.
  for (const [, href] of lire('scene3d.js').matchAll(/setAttribute\('href', '([^']*)'/g)) {
    n++;
    assert.ok(servi(new URL(href, 'https://localhost/index.html').href), 'scene3d.js : ' + href);
  }
  assert.ok(n >= 30, 'les liens des pages sont bien lus (' + n + ')');
  // Les quatre entrées du simulateur (haut de page et carte 3D, FR et EN) visent le fichier.
  assert.equal(HTML.split('href="simulateur/index.html"').length - 1, 2);
  assert.equal(HTML.split('href="simulateur/index.html?lang=en"').length - 1, 2);
});

test('« Retour » d’Android recule d’un écran dans l’app, et ne la quitte qu’à l’accueil', () => {
  // Capacitor ne gère pas « Retour » : l'APK quittait l'app depuis une leçon, un quiz ou une signature en cours.
  const java = lire('apk/android/app/src/main/java/io/github/frankyray21/rodbot/MainActivity.java');
  const code = java.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '').replace(/\s+/g, ' ');
  assert.ok(code.includes('import androidx.activity.OnBackPressedCallback;'));
  // Le pont, donc la page, existe avant l'enregistrement ; « true » : actif dès le départ.
  assert.match(code, /void onCreate\(Bundle (\w+)\) \{ super\.onCreate\(\1\); getOnBackPressedDispatcher\(\)\.addCallback\(this, new OnBackPressedCallback\(true\) \{/);
  // La page recule d'abord (popstate → retourRecu dans app.js) ; sans rien derrière, l'app quitte l'écran.
  assert.match(code, /void handleOnBackPressed\(\) \{ WebView page = getBridge\(\) == null \? null : getBridge\(\)\.getWebView\(\); if \(page != null && page\.canGoBack\(\)\) page\.goBack\(\); else moveTaskToBack\(true\); \}/);
  // Une app qui vise Android 16 ne reçoit plus onBackPressed() : la surcharger ne servirait à rien.
  assert.ok(+lire('apk/android/variables.gradle').match(/targetSdkVersion = (\d+)/)[1] >= 36);
  assert.doesNotMatch(code, /void onBackPressed\(/);
});

test('texte du téléphone à 200 % : rien ne sort de l’écran dans les leçons, ni « Installer maintenant », ni « Mon suivi » (RA-E07)', () => {
  // L'app Android suit la taille du texte du téléphone. Mesuré au navigateur, 360 et 800 px, lettres doublées : ces blocs dépassaient.
  // Aucun ne doit donc interdire le retour à la ligne, ni refuser de rétrécir (flex:none, ou min-width par défaut).
  const styles = (motif) => [...HTML.matchAll(motif)].map((m) => m[1]);
  const deux = (nom, motif, permis, interdit) => {
    const l = styles(motif); assert.equal(l.length, 2, nom + ' : en français et en anglais');
    for (const s of l) { if (permis) assert.match(s, permis, nom); if (interdit) assert.doesNotMatch(s, interdit, nom); }
  };
  deux('« Installer maintenant »', /<button onClick="\{\{ pwa\.installer \}\}" style="([^"]*)"/g, /min-width:0/, /flex:none|nowrap/);
  deux('étape d’une leçon', /<span sc-html="\{\{ st\.text \}\}" style="([^"]*)"/g, /min-width:0;overflow-wrap:anywhere/);
  deux('avertissement', /<div style="([^"]*)">\s*<span aria-hidden="true" style="[^"]*">\{\{ b\.wIcon \}\}/g, /flex-wrap:wrap/);
  deux('« Leçon lue »', /<button class="rb-lesson-mark"[^>]*? style="([^"]*)"/g, /max-width:112px;min-width:min-content/);
  // « Mon suivi » : l'état du module (« Non commencé ») passe sous le titre au lieu de l'écraser.
  deux('ligne de « Mon suivi »', /<button onClick="\{\{ r\.open \}\}" style="([^"]*)"/g, /flex-wrap:wrap/);
  deux('titre dans « Mon suivi »', /<span style="([^"]*)">\s*<span style="[^"]*">\{\{ r\.title \}\}/g, /flex:1 1 min-content/, /min-width:0/);
  // Page « Base de connaissances » : un seul bloc trop large y poussait toute la colonne hors de l'écran.
  assert.equal(styles(/<button onClick="\{\{ pg(?:Vision|Mat|Portee)\.open \}\}"[^>]*? style="((?:(?!nowrap)[^"])*)"/g).length, 6, '« Voir la page … du manuel »');
  assert.equal(styles(/<button onClick="\{\{ m\.pick \}\}"[^>]*? style="([^"]*flex-wrap:wrap[^"]*)"/g).length, 4, 'modes du voyant');
  assert.match(lire('interface.css'), /\.rb-3d-carte \{\s*display: flex; flex-wrap: wrap;/, 'cartes 3D');
  assert.match(lire('interface.css'), /\.rb-3d-txt \{ flex: 1 1 min-content; \}/, 'texte des cartes 3D');
  for (const [, r] of lire('interface.css').matchAll(/\.rb-3d-ic \{([^}]*)\}/g)) assert.doesNotMatch(r, /[; ]width:/, 'pictogramme posé sur les mots');
  assert.doesNotMatch(HTML, /<span style="[^"]*nowrap[^"]*">(?:&#8776; <strong data-rb-lesson-rest|\{\{ s\.estLabel \}\})/, 'temps de lecture');
  assert.match(lire('interface.css'), /\.rb-choix-nom \{[^}]*overflow-wrap: anywhere/, 'titres des deux cartes de l’accueil');
});
