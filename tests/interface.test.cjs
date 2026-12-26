const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { searchLessons, phrases, normalize } = require('../interface.js');

const modules = [
  { title: 'Commandes', short: 'Télécommande', sections: [
    { title: 'Arrêt et sécurité', page: 18, content: 'Texte non indexé' },
    { title: 'Les freins', page: 20 }
  ], quiz: [{ question: 'Question secrète', options: ['Réponse secrète'] }] },
  { title: 'Entretien', sections: [{ title: 'Inspection quotidienne', page: 62 }] }
];

test('la recherche ignore accents, casse et ponctuation', () => {
  assert.equal(normalize(' TÉLÉCOMMANDE : arrêt! '), 'telecommande arret');
  assert.equal(searchLessons(modules, 'TELECOMMANDE arrêt')[0].lesson, 0);
  assert.equal(searchLessons(modules, 'telecommande').length, 2);
});

test('tous les mots doivent correspondre à la même leçon', () => {
  assert.equal(searchLessons(modules, 'freins commandes').length, 1);
  assert.deepEqual(searchLessons(modules, 'freins inspection'), []);
});

test('les titres et pages sont indexés, jamais les questions ni réponses', () => {
  assert.equal(searchLessons(modules, 'page 18')[0].title, 'Arrêt et sécurité');
  for (const query of ['secrète', 'question', 'réponse', 'non indexé', 'undefined']) {
    assert.deepEqual(searchLessons(modules, query), []);
  }
});

test('une recherche vide ou sans résultat retourne une liste vide', () => {
  for (const query of ['', '   ', '!!!', 'inexistant']) assert.deepEqual(searchLessons(modules, query), []);
});

test('les pages affichées suivent le manuel traduit', () => {
  const en = [{ title: 'Controls', sections: [{ title: 'Emergency stop', page: 18 }] }];
  assert.deepEqual(searchLessons(en, 'page 21', page => page + 3), [
    { module: 0, lesson: 0, title: 'Emergency stop', moduleTitle: 'Controls', page: 21 }
  ]);
  assert.deepEqual(searchLessons(en, 'page 18', page => page + 3), []);
});

test('le texte des leçons est cherché aussi, après les titres, avec la phrase trouvée', () => {
  const textes = { '0-0': ['Pente maximale : 10°', 'Le panneau est à droite.'], '0-1': ['Vérifiez les freins et les flexibles.'], '1-0': ['Une fuite d’eau se signale.', 'Les freins'] };
  const contenu = (mi, si) => phrases(textes[mi + '-' + si]);
  const cherche = (mot) => searchLessons(modules, mot, null, contenu).map((r) => [r.module + '-' + r.lesson, r.extrait]);
  assert.deepEqual(cherche('pentes'), [['0-0', 'Pente maximale : 10°']]);
  assert.deepEqual(cherche('freins'), [['0-1', undefined], ['1-0', 'Les freins']]);   // le titre d'abord
  assert.deepEqual(cherche('eau'), [['1-0', 'Une fuite d’eau se signale.']]);          // pas « panneau »
  assert.deepEqual(cherche('boyau'), [['0-1', 'Vérifiez les freins et les flexibles.']]);
  assert.deepEqual(cherche('page 10'), []);                                            // un numéro de page n'est pas une pente
  assert.deepEqual(cherche('secrète'), []);
});

test('la phrase montrée est celle qui contient le plus de mots cherchés ; à égalité, la leçon la plus juste passe devant', () => {
  const textes = { '0-0': ['Le bras lève une tige.', 'La machine roule.'], '0-1': ['Une barrière protège la machine.', 'Le mât bouge tout seul, sans commande ?'], '1-0': [] };
  const contenu = (mi, si) => phrases(textes[mi + '-' + si]);
  const cherche = (mot) => searchLessons(modules, mot, null, contenu).map((r) => [r.module + '-' + r.lesson, r.extrait]);
  assert.deepEqual(cherche('la machine bouge toute seule'), [['0-1', 'Le mât bouge tout seul, sans commande ?']]);
  assert.deepEqual(cherche('le bras bouge'), [['0-1', 'Le mât bouge tout seul, sans commande ?']]);   // « bras » garde son s
  assert.deepEqual(cherche('mât machine')[0], ['0-1', 'Le mât bouge tout seul, sans commande ?']);    // « mât » en toutes lettres avant « bras »
});

test('à égalité, la leçon qui a tous les mots dans la même phrase passe devant', () => {
  const textes = { '0-0': ['Personne sous la charge.', 'La zone est libre.'], '0-1': ['Personne dans la zone du mât.'], '1-0': ['La zone.', 'Personne.'] };
  const contenu = (mi, si) => phrases(textes[mi + '-' + si]);
  assert.deepEqual(searchLessons(modules, 'personne dans la zone', null, contenu).map((r) => r.module + '-' + r.lesson), ['0-1', '0-0', '1-0']);
});

test('les résultats ne modifient pas les modules', () => {
  const before = JSON.stringify(modules);
  searchLessons(modules, 'arret');
  assert.equal(JSON.stringify(modules), before);
});

test('les ressources d’interface et la version sont cohérentes', () => {
  const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8');
  const version = read('app.js').match(/var APP_VERSION = '([^']+)'/)[1];
  const html = read('index.html'), sw = read('sw.js');
  // styles.css a gardé longtemps le même numéro : dix minutes après une mise en ligne, l'ancien style habillait la page neuve.
  for (const file of ['app.js', 'pdf.js', 'interface.js', 'interface.css', 'styles.css', 'fonts/fonts.css']) {
    assert.ok(html.includes(file + '?v=' + version), file + ' versionné');
    assert.ok(sw.includes("'./" + file + "'"), file + ' précaché');
  }
  assert.ok(sw.includes('rodbot-formation-v' + version));
});

/* Chaque toucher redessine toute la page : son fondu d'arrivée rejouait à chaque fois, et l'écran clignotait. */
test('même écran redessiné après un toucher : pas de nouveau fondu ; un nouvel écran garde le sien', () => {
  const { beforeRender } = require('../interface.js');
  const classes = new Set(), app = { contains: () => false, classList: { toggle: (c, oui) => (oui ? classes.add(c) : classes.delete(c)) } };
  const state = { view: 'module', activeId: 1, lang: 'fr', home: 'formation', qIdx: 0, graded: false };
  const sansFondu = (patch) => { Object.assign(state, patch); beforeRender(app, { state }); return classes.has('rb-meme-ecran'); };
  globalThis.document = { activeElement: null };
  try {
    assert.equal(sansFondu({}), false, 'première arrivée');
    for (const toucher of [{ openKey: '1-2' }, { mpage: 21 }, { mpage: 22 }, { mpage: null }, { attName: 'Al' }]) assert.equal(sansFondu(toucher), true, JSON.stringify(toucher));
    for (const ecran of [{ view: 'quiz' }, { qIdx: 1 }, { graded: true }, { view: 'module', graded: false }, { activeId: 2 }, { view: 'home' }, { home: 'choix' }, { lang: 'en' }]) {
      assert.equal(sansFondu(ecran), false, JSON.stringify(ecran));
      assert.equal(sansFondu({ qSel: 1 }), true, 'toucher après ' + JSON.stringify(ecran));
    }
  } finally { delete globalThis.document; }
  // La règle couvre tous les fondus du gabarit ; une fenêtre garde celui de son ouverture, jamais aux touchers suivants.
  const read = name => fs.readFileSync(path.join(__dirname, '..', name), 'utf8'), css = read('interface.css');
  assert.match(css, /#app\.rb-meme-ecran \[style\*="rbFade"\]:not\(\[data-rb-dialog\]\), #app\.rb-meme-ecran \.rb-stagger > \*,\s*#app \.rb-deja, #app \.rb-deja \[style\*="rbPop"\] \{ animation-delay: -1s !important; \}/);
  // Une seconde suffit à finir chacun de ces fondus.
  for (const [, duree] of read('index.html').matchAll(/animation:rb(?:Fade|Pop) ([\d.]+)s/g)) assert.ok(+duree < 1, duree);
  assert.match(read('styles.css'), /\.rb-stagger>\*\{animation:rbRise \.55s/);
  assert.match(read('interface.js'), /if \(nextType === modalType\) dialog\.classList\.add\('rb-deja'\)/);
});

/* « Enregistrer mon attestation » disparaît une fois touché : au clavier, Tab repartait du haut de la page. */
test('attestation enregistrée : le foyer va au résultat, à côté de la suite ; un autre bouton disparu rend le titre', () => {
  const { beforeRender, afterRender } = require('../interface.js');
  const vus = [], cible = (nom) => ({ focus: () => vus.push(nom) }), resultat = cible('résultat'), titre = cible('titre');
  const app = { contains: () => true, classList: { toggle() {} }, querySelectorAll: () => [], querySelector: (s) => (s === '[data-rb-suite]' ? resultat : s === 'main h1, main' ? titre : null) };
  const c = { state: { view: 'module', activeId: 1, lang: 'fr' } };
  try {
    for (const dansLeBloc of [true, true, false]) {
      globalThis.document = { activeElement: { getAttribute: () => '7:', classList: { contains: () => false }, closest: (s) => (dansLeBloc && s === '[data-rb-suite]' ? {} : null) }, querySelector: () => null, querySelectorAll: () => [] };
      beforeRender(app, c); afterRender(app, c);
    }
  } finally { delete globalThis.document; }
  assert.deepEqual(vus.slice(-2), ['résultat', 'titre']);
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.equal((html.match(/<div data-rb-suite tabindex="-1">\s*<sc-if value="\{\{ (?:modAtt|attest)\.idle \}\}"/g) || []).length, 6, 'module, quiz et attestation finale, FR et EN');
});

/* Le navigateur annonce un lien interne comme un « Retour » : « Aller au contenu » fermait le module ouvert. */
test('« Aller au contenu » déplace le foyer sans toucher à l\'historique', () => {
  const vm = require('node:vm'), ecoutes = {}, gestes = [];
  const contenu = { scrollIntoView: () => gestes.push('vu'), focus: () => gestes.push('foyer') };
  const document = { addEventListener: (type, f) => { ecoutes[type] = f; }, getElementById: (id) => (id === 'rb-main' ? contenu : null) };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'interface.js'), 'utf8'), { window: {}, document });
  const clic = (selecteur) => { let retenu = false; ecoutes.click({ target: { closest: (s) => (s === selecteur ? {} : null) }, preventDefault: () => { retenu = true; } }); return retenu; };
  assert.equal(clic('.rb-skip'), true); assert.deepEqual(gestes, ['vu', 'foyer']);
  assert.equal(clic('.rb-manual-link'), false, 'les autres liens s’ouvrent'); assert.equal(gestes.length, 2);
  const liens = [...fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8').matchAll(/<a[^>]*href="#[^"]*"[^>]*>/g)].map((m) => m[0]);
  assert.ok(liens.length && liens.every((l) => l.includes('rb-skip')), 'autre lien interne : il fermerait l’écran');
});

test('le générateur PDF est chargé avant app.js', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(html.indexOf('pdf.js?v=') < html.indexOf('src="app.js?v='),
            'pdf.js doit être défini avant app.js');
});

test("l'attestation PDF se fabrique sans réseau et se lit", () => {
  const sandbox = { window: {} };
  const code = fs.readFileSync(path.join(__dirname, '..', 'pdf.js'), 'utf8');
  new Function('window', code)(sandbox.window);
  const P = sandbox.window.RodbotPdf;
  assert.equal(typeof P.attestation, 'function');
  const bytes = P.attestation({
    name: 'Éric Côté', date: '11 septembre 2026', heure: '08 h 12',
    phrase: 'a suivi et validé la formation.',
    cles: [{ k: 'SCORE GLOBAL', v: '88 %', rouge: true }],
    modules: [{ num: '01', title: 'Connaître le RodBot', score: '100 %', passed: true,
                lues: '5/5', allRead: true, lecture: '4 min', quiz: '2 min' }],
    totaux: { score: '88 %', lues: '5/5', lecture: '4 min', quiz: '2 min' },
    strokes: [[{ x: 10, y: 10 }, { x: 300, y: 120 }]],
    notes: ['Seuil de réussite : 70 % par module.'],
    labels: { titre: 'ATTESTATION DE FORMATION' }
  });
  assert.ok(bytes instanceof Uint8Array);
  const txt = Buffer.from(bytes).toString('latin1');
  assert.ok(txt.startsWith('%PDF-1.4'), 'en-tête PDF');
  assert.ok(txt.trimEnd().endsWith('%%EOF'), 'fin de fichier PDF');
  // La table xref doit pointer sur de vrais objets, sinon le lecteur refuse.
  const startxref = Number(txt.match(/startxref\s+(\d+)/)[1]);
  assert.ok(txt.slice(startxref, startxref + 4) === 'xref', 'startxref juste');
  const lignes = txt.slice(startxref).split('\n');
  const nb = Number(lignes[1].split(' ')[1]);
  for (let i = 1; i < nb; i++) {
    const pos = Number(lignes[2 + i].slice(0, 10));
    assert.equal(txt.slice(pos, pos + String(i).length + 6), i + ' 0 obj', 'objet ' + i + ' bien placé');
  }
  // Les accents passent en WinAnsi, jamais en octets bruts.
  assert.ok(txt.includes('\\311ric C\\364t\\351'), 'accents encodés en WinAnsi');
  assert.ok(!/[\u0080-\uffff]/.test(txt.slice(0, startxref)), 'le corps reste en ASCII');
});

test("l'attestation PDF écrit tous les noms, sans « ? », sans coupure et sans code interne", () => {
  const sandbox = { window: {} };
  new Function('window', fs.readFileSync(path.join(__dirname, '..', 'pdf.js'), 'utf8'))(sandbox.window);
  const P = sandbox.window.RodbotPdf;
  const BORD = 595.28 - 46;
  // Chaque morceau de texte : police, taille, position x et contenu tel que le lecteur l'affiche.
  const textes = (name) => {
    const txt = Buffer.from(P.attestation({ name, employeeId: 'recABCDEFGHIJKLMN', phrase: 'a suivi la formation.', labels: {} })).toString('latin1');
    assert.ok(!txt.includes('recABCDEFGHIJKLMN'), 'le code interne du registre ne sort pas sur le PDF');
    return [...txt.matchAll(/BT \/(F[12]) ([\d.]+) Tf .*? 1 0 0 1 ([\d.]+) [\d.]+ Tm \((.*?)\) Tj ET/g)].map((m) => ({
      gras: m[1] === 'F2', taille: +m[2], x: +m[3],
      dit: m[4].replace(/\\([0-7]{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))).replace(/\\(.)/g, '$1')
    }));
  };
  const cas = [
    ['Łukasz Żółć', 'Lukasz Zólc'], ['Đỗ Thị Hằng', 'Do Thi Hang'], ['Šćepan Čović', 'Šcepan Covic'],
    ['E\u0301ric Co\u0302te\u0301', 'Éric Côté'], ['Éric Côté', 'Éric Côté'], ['Ștefan O’Brien', 'Stefan O’Brien'],
    ['ᒥᔅᑎᓯᓃ Awashish', 'Mistisinii Awashish'], ['Jean ᐙᐸᓂ-ᒥᔅᑕ', 'Jean Waapani-Mista']
  ];
  for (const [nom, attendu] of cas) {
    const lus = textes(nom).map((t) => t.dit.replace(/\x8a/g, 'Š').replace(/\x92/g, '’'));
    assert.equal(lus.filter((t) => t === attendu).length, 2, nom + ' : ' + JSON.stringify(lus.slice(0, 6)));
  }
  for (const nom of [
    'Marie-Alexandrine Charbonneau-Desrosiers de la Bruyère-Montpetit III',
    'Jean-Christophe-Maximilien-Alexandre-Emmanuel-Barthélemy-Desrochers-Villeneuve', 'Li Bo'
  ]) {
    const lignes = textes(nom).filter((t) => t.dit && nom.includes(t.dit));
    for (const t of lignes) assert.ok(t.x + P._larg(t.dit, t.taille, t.gras) <= BORD + 0.5, 'dépasse la page : ' + t.dit);
    const grand = lignes.filter((t) => t.gras).map((t) => t.dit).join(' ');
    assert.equal(grand, nom, 'nom complet en titre');
    assert.equal(lignes.filter((t) => !t.gras).map((t) => t.dit).join(' '), nom, 'nom complet sous la signature');
  }
});

test('avant le quiz, les deux boutons restent au bas de la fenêtre, hors du texte qui défile (FR et EN)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(__dirname, '..', 'interface.css'), 'utf8');
  const fenetres = html.split('data-rb-dialog="prequiz"').slice(1);
  assert.equal(fenetres.length, 2);
  for (const f of fenetres) {
    const corps = f.indexOf('class="rb-prequiz-corps"'), pied = f.indexOf('class="rb-prequiz-boutons"'), fin = f.indexOf('</sc-if>', pied);
    assert.ok(corps > 0 && pied > corps, 'le corps qui défile, puis le pied');
    assert.ok(!/<button/.test(f.slice(corps, pied)), 'aucun bouton dans la partie qui défile');
    assert.equal((f.slice(pied).split('</div>\n      </div>')[0].match(/<button/g) || []).length, 2, 'les deux boutons dans le pied');
    assert.ok(fin > pied);
  }
  assert.match(css, /\.rb-prequiz \{[^}]*flex-direction: column[^}]*overflow: hidden/);
  assert.match(css, /\.rb-prequiz-corps \{[^}]*overflow: auto/);
  assert.match(css, /\.rb-prequiz-boutons \{[^}]*flex: none/);
});

test('textes gris : assez foncés pour être lus sous terre', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  // Contraste d'un texte presque noir à demi transparent sur fond pâle : illisible sous 55 %.
  const pales = [...html.matchAll(/[;"\s]color:\s*rgba\(29,\s*30,\s*27,\s*(0?\.\d+)\)/g)].filter((m) => Number(m[1]) < 0.55);
  assert.deepEqual(pales.map((m) => m[0]), []);
  const lum = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)).reduce((t, v, i) => t + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contraste = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };
  // Rouge des mots-clés dans une leçon et gris des petits titres, sur le fond crème des encadrés.
  const rouge = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8').match(/##\(\[\^#\]\+\)##\/g, '<strong style="color:(#[0-9A-F]{6})/)[1];
  for (const c of [rouge, '#666560']) assert.ok(contraste(c, '#EFEEE9') >= 4.5, c + ' : ' + contraste(c, '#EFEEE9').toFixed(2));
  // Vert des bonnes nouvelles (« Bonne réponse », « Module validé », « Reprise ») : du texte sur vert pâle, posé sur le fond crème.
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  const surCreme = (teinte, part) => '#' + [1, 3, 5].map((i) => Math.round(teinte[(i - 1) / 2] * part + parseInt('#FAF9F5'.slice(i, i + 2), 16) * (1 - part)).toString(16).padStart(2, '0')).join('');
  const verts = [app.match(/bg:ok\?"rgba\(62,156,90,(\.\d+)\)"[^\n]*fg:ok\?"(#[0-9A-F]{6})"/).slice(1)];
  for (const m of html.matchAll(/style="([^"]*background:rgba\(62,156,90,(\.\d+)\)[^"]*)"/g)) { const c = /(?:^|;)color:(#[0-9A-F]{6})/.exec(m[1]); if (c) verts.push([m[2], c[1]]); }
  for (const m of html.matchAll(/color:(#[0-9A-F]{6})">\{\{ preQuiz\.pretTitre \}\}/g)) verts.push(['.1', m[1]]);
  assert.ok(verts.length >= 9, 'verts lus : ' + verts.length);
  for (const [part, c] of verts) { const fond = surCreme([62, 156, 90], Number(part)); assert.ok(contraste(c, fond) >= 4.5, `${c} sur ${fond} : ${contraste(c, fond).toFixed(2)}`); }
});

test('champ du nom : 44 px de haut au moins, sur les quatre écrans qui le montrent (RA-D03)', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8'), css = fs.readFileSync(path.join(__dirname, '..', 'interface.css'), 'utf8');
  assert.equal(html.split('<input value="{{ traineeName }}"').length - 1, 8);
  assert.equal((html.match(/<input value="\{\{ traineeName \}\}"[^>]* list="rb-emp-list"/g) || []).length, 8, 'même repère partout');
  assert.ok(Number(/#app input\[list="rb-emp-list"\] \{[^}]*min-height: (\d+)px/.exec(css)[1]) >= 44);
});

/* Choix du nom au clavier : la puce touchée disparaît avec le foyer. Sans relais, Tab repartait du haut de la page. */
test('après le choix du nom, le foyer reste à côté du nom retenu (RA-D20)', () => {
  const vm = require('node:vm');
  for (const [lieu, depuis] of [['puce', true], ['ailleurs', false]]) for (const vue of ['quiz', 'suivi']) {
    const stock = new Map([['rodbot_lang', 'fr']]);
    const pasVous = { foyer: 0, focus(o) { this.foyer += 1; this.options = o; } };
    const actif = { closest: (s) => (lieu === 'puce' && s === '.rb-name-sugg' ? {} : null) };
    const contexte = vm.createContext({
      console, Date, navigator: { onLine: false },
      localStorage: { getItem: (k) => stock.get(k) ?? null, setItem: (k, v) => stock.set(k, String(v)), removeItem: (k) => stock.delete(k) },
      document: { hidden: false, readyState: 'loading', activeElement: actif, addEventListener() {}, getElementById: () => null, querySelectorAll: () => [], querySelector: (s) => (s === '.rb-nom-fixe button' ? pasVous : null) },
      window: { addEventListener() {}, scrollTo() {} }, setTimeout: () => 1, clearTimeout() {}, fetch: () => new Promise(() => {})
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8'), contexte, { filename: 'app.js' });
    // Le vrai rendu efface la puce : le foyer ne peut être posé qu'après lui.
    let rendus = 0; contexte.rendu = () => { rendus += 1; contexte.document.activeElement = null; if (rendus === 1) assert.equal(pasVous.foyer, 0, 'foyer posé avant le rendu'); };
    vm.runInContext('fullRender=function(){ rendu(); }; softRender=function(){}; COMP=new Component({});', contexte);
    contexte.COMP.state.view = vue;
    contexte.COMP.pickSuggestion({ id: 'recAAAAAAAAAAAAAA', name: 'Alice Tremblay' });
    assert.ok(rendus >= 1);
    assert.equal(contexte.COMP.nomFixe(), true, 'le nom retenu et « Pas vous ? » sont à l’écran');
    assert.equal(pasVous.foyer, depuis ? 1 : 0, `${vue} depuis ${lieu}`);
    if (depuis) assert.equal(pasVous.options.preventScroll, true);
  }
});

test("le bouton de fin de leçon ne se confond plus avec l'état « lue »", () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const VERT = '#2F7D48';
  for (const [action, fait] of [["J'ai lu cette leçon", '✓ Leçon lue'], ['I have read this lesson', '✓ Lesson read']]) {
    const i = html.indexOf('>' + action + '</button>');
    assert.ok(i > 0, 'bouton introuvable : ' + action);
    const bouton = html.slice(html.lastIndexOf('<button', i), i);
    // Le vert est réservé à l'état atteint. L'action reste en rouge, la
    // couleur de « ce qu'il reste à faire » partout ailleurs dans l'app.
    assert.ok(!bouton.includes(VERT), 'le bouton d’action ne doit plus être vert : ' + action);
    assert.ok(bouton.includes('#141413'), 'le bouton d’action est noir, la couleur neutre du site : ' + action);
    // Et il ne doit pas porter de coche : une coche sur un bouton non touché
    // se lit comme « déjà fait ».
    assert.ok(!bouton.includes('✓'), 'pas de coche sur le bouton d’action : ' + action);
    // Le bandeau qui suit, lui, reste vert avec sa coche.
    const j = html.indexOf(fait);
    assert.ok(j > 0, 'bandeau introuvable : ' + fait);
    const bandeau = html.slice(html.lastIndexOf('<div', j), j);
    assert.ok(bandeau.includes(VERT), 'le bandeau « lue » doit rester vert : ' + fait);
  }
});

test('les figures du manuel dans les leçons sont des miniatures cliquables', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const blocs = html.split('<sc-if value="{{ b.isImg }}"').slice(1);
  assert.equal(blocs.length, 2, 'un bloc figure par langue');
  for (const b of blocs) {
    const fig = b.slice(0, b.indexOf('</sc-if>'));
    // Hauteur bornée : une page entière déroulée mangeait tout l'écran.
    assert.match(fig, /height:clamp\(170px,30vh,260px\)/);
    assert.match(fig, /object-fit:contain/, 'la page entière doit rester visible, sans rognage');
    // Cliquable, et on le dit.
    assert.match(fig, /onClick="\{\{ b\.openPage \}\}"/);
    assert.match(fig, /cursor:zoom-in/);
    assert.match(fig, /🔍/, 'une pastille annonce que la figure s’agrandit');
  }
});

test("toute ouverture de leçon passe par le même ancrage", () => {
  const app = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
  assert.match(app, /ancrerSous\(trouver, doux\)/, "un seul point d’ancrage");
  assert.match(app, /ancrerLecon\(si, doux\)/);
  // La hauteur collante est lue dans la feuille de style : elle change sur
  // téléphone et quand le bandeau employé est affiché.
  assert.match(app, /--rb-sticky-height/);
  // Les trois chemins qui ouvrent une leçon l'appellent.
  for (const [nom, motif] of [
    ['gotoLesson', /gotoLesson = \(si\)=>\{[\s\S]*?ancrerLecon\(si, true\)/],
    ['openLesson', /openLesson = \(mi,si\)=>\{[\s\S]*?ancrerLecon\(si, false\)/],
    ['toggleSection', /toggleSection = \(key\)=> this\.setState\([\s\S]*?ancrerLecon\(Number/]
  ]) assert.match(app, motif, nom + ' doit ancrer la leçon');
  // Replier une leçon ne doit PAS déplacer l'opérateur.
  assert.match(app, /if\(this\.state\.openKey===key\) this\.ancrerLecon/,
    'on n’ancre qu’à l’ouverture, jamais à la fermeture');
  // Plus de décalage codé en dur : c'était la source du mauvais placement.
  assert.ok(!/window\.scrollY-70/.test(app), 'plus de marge de 70 px en dur');
});

test('les deux boutons de confirmation de lecture partagent le même format', () => {
  const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  // Celui du bas de leçon et celui d'avant le quiz disent la même chose :
  // « j'ai lu ». Ils doivent donc se ressembler, et ne ressembler ni au vert
  // « déjà fait » ni au rouge « danger ».
  const prequiz = [...html.matchAll(/<button onClick="\{\{ preQuiz\.go \}\}"[\s\S]{0,900}?<\/button>/g)].map(m => m[0]);
  assert.equal(prequiz.length, 2, 'un bouton par langue');
  for (const b of prequiz) {
    assert.ok(b.includes('background:#141413'), 'le bouton d’avant-quiz est noir comme celui de la leçon');
    assert.ok(!b.includes('#2F7D48'), 'jamais vert');
    assert.ok(!b.includes('M4.5 12.5l5 5L19.5 7'), 'pas de coche avant d’avoir touché');
    assert.match(b, /border:2px solid rgba\(255,255,255,\.9\)/, 'une case vide, comme au bas de la leçon');
    assert.ok(b.includes('M9 5.5l7 6.5-7 6.5'), 'le chevron reste : ce bouton mène ailleurs');
  }
});

test('texte agrandi au téléphone : rien ne pousse le texte hors de l’écran, ni sous un voisin', () => {
  const css = fs.readFileSync(path.join(__dirname, '..', 'interface.css'), 'utf8'), html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const telephone = css.slice(css.indexOf('@media (max-width: 720px)'));
  // En-tête du module : « TÉLÉCOMMANDE » élargissait sa colonne, et l’introduction partait à droite.
  assert.equal(html.split('class="rb-mod-tete"').length - 1, 2, 'un en-tête par langue');
  assert.match(telephone, /\.rb-mod-tete \{ flex-wrap: wrap; \}/, 'le numéro passe au-dessus du titre');
  assert.match(telephone, /\.rb-mod-tete > div \{ min-width: min-content; \}/);
  assert.match(telephone, /\.rb-mod-tete > div > \* \{ max-width: calc\(100vw - 56px\) !important; overflow-wrap: break-word; \}/, 'jamais plus large que l’écran');
  assert.match(telephone, /\.rb-brand-title \{[^}]*white-space: normal !important/, '« RODBOT LP » va à la ligne au lieu de passer sous « FR »');
  assert.doesNotMatch(html, /white-space:nowrap[^>]*>\{\{ (mod\.dureeLabel|s\.progLabel)/, '« Durée estimée » et « Progression de la leçon » vont à la ligne');
});
