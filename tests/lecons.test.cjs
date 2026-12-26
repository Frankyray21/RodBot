const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { test } = require('node:test');

/* Leçons (ENRICH / ENRICH_EN dans app.js) : renvois au manuel et texte français affichés tels quels.
   Les champs `page` sont traduits à l'affichage (PAGE_MAP_EN) ; une page écrite DANS le texte ne
   l'est pas : la version anglaise doit donc citer la page du manuel anglais (82 pages). */
const src = fs.readFileSync(path.join(__dirname, '../app.js'), 'utf8');
const lignes = src.split('\n');
const contexte = vm.createContext({});
const ligne = debut => lignes.find(l => l.startsWith(debut));
vm.runInContext(['var PAGE_MAP_EN = ', 'var ENRICH = ', 'var ENRICH_EN = ', 'var FIGURES_REFAITES = ', 'function figureFichier(', 'function imageFrancaise('].map(ligne).join('\n'), contexte);
const i = lignes.indexOf(ligne('var ENRICH_EN = ')) + 1, f = lignes.findIndex(l => l.startsWith('var QUIZ2_EN'));
vm.runInContext(lignes.slice(i, f).join('\n'), contexte);
const { ENRICH, ENRICH_EN, PAGE_MAP_EN, FIGURES_REFAITES, figureFichier, imageFrancaise } = contexte;

const textes = (v, suivre = []) => {
  if (typeof v === 'string') suivre.push(v);
  else if (Array.isArray(v)) v.forEach(x => textes(x, suivre));
  else if (v && typeof v === 'object') for (const k of Object.keys(v)) if (!['t', 'w', 'src'].includes(k)) textes(v[k], suivre);
  return suivre;
};
/* Les repères courts, affichés en tête des leçons : une leçon par « module-leçon ». */
const reperes = (nom) => { const d = src.indexOf('var ' + nom + ' = ['), c = vm.createContext({}); vm.runInContext(src.slice(d, src.indexOf('\n];', d) + 3), c); return (cle) => { const [m, s] = cle.split('-'), g = c[nom][m][s]; return [...g.items, g.stop]; }; };
const pages = v => textes(v).flatMap(t => [...t.matchAll(/\b(?:p\.|page) ?(\d{1,2})(?:-(\d{1,2}))?/g)].flatMap(m => m[2] ? [+m[1], +m[2]] : [+m[1]]));

test('une page citée dans le texte anglais est celle du manuel anglais', () => {
  assert.deepEqual(Object.keys(ENRICH_EN).sort(), Object.keys(ENRICH).sort());
  let vues = 0;
  for (const cle of Object.keys(ENRICH)) {
    const fr = pages(ENRICH[cle].blocks), en = pages(ENRICH_EN[cle].blocks);
    assert.deepEqual(en, fr.map(p => PAGE_MAP_EN[p]), `leçon ${cle} : pages FR ${fr} et EN ${en}`);
    vues += fr.length;
  }
  assert.ok(vues >= 10, 'citations lues : ' + vues);
});

test('les textes français des leçons gardent leurs accents', () => {
  // Mots du manuel qui n'existent pas sans accent. Les « Notions liées » s'affichaient sans aucun accent.
  const fautes = /(?<![\p{L}])(?:arrets?|telecommande|securite|securitaire|systeme|operateur|depannage|demarrage|deplacement|reglages?|ecrans?|selecteurs?|electrique|telescope|vehicule|desengager|reinitialisation|caracteristiques|specifications|temoins|degres|cles?|role|procedure|parametres|barriere|capacites?|facade|icone|lineaire)(?![\p{L}])/iu;
  for (const [cle, lecon] of Object.entries(ENRICH)) for (const t of textes(lecon)) assert.doesNotMatch(t, fautes, `leçon ${cle}`);
  for (const lecon of Object.values(ENRICH)) for (const b of lecon.blocks) if (b.t === 'links')
    for (const l of b.items) assert.doesNotMatch(l.label, /(?:^| )a /, 'préposition « à » : ' + l.label);
});

test('la leçon des chenilles montre la chenille, pas les patins du télescope', () => {
  for (const source of [ENRICH, ENRICH_EN]) {
    assert.deepEqual(Array.from(source['7-6'].figures, x => x.page), [76]);
    assert.ok(Array.from(source['7-5'].figures, x => x.page).includes(75), 'la page 75 montre les patins du télescope');
  }
});

test('faits de sécurité vérifiés dans les deux manuels : les anciennes erreurs ne reviennent pas', () => {
  const app = lignes.filter((l) => !l.startsWith('var QUIZ2')).join('\n');
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  for (const [faux, pourquoi] of [
    [/zone morte (de 30° à l'|)avant|30° directement à l'avant|directly in front of the robotic|front dead zone/, 'zone morte : du côté opposé au bac (OM EN p.31, dessin OM FR p.54)'],
    [/from either side of the barrier/, 'barrière : opérateur et machine de chaque côté (OM EN p.42)'],
    [/L'arrière \(Back\)/, '« back » est le toit (OM EN p.59)'],
    [/clapet anti-retour|check-valve coil/, 'vérifier le connecteur de la valve d\'activation (OM EN p.63)'],
    [/batterie\*\* s'affiche en haut à droite|shown at the top right of the remote/, 'batterie en haut à gauche (OM EN p.41, dessin OM FR p.24)'],
    [/dans le puits|in the pit/, 'galerie (OM EN p.6)'],
    [/AUTO \/ TIP/, 'TRAJECTOIRE ou LINÉAIRE (OM EN p.64)'],
    [/sonne \*\*à chaque changement de mode|\*\*at every mode change/, 'klaxon entre déplacement et mât (évaluation des risques 4.10)']
  ]) assert.doesNotMatch(app, faux, pourquoi);
  assert.doesNotMatch(html, /vrai arrêt d.urgence|real emergency stop/, 'le champignon de l\'écran est simulé');
});

test('télécommande interactive : chaque repère est posé sur la commande qu’il nomme (OM p.21)', () => {
  const bloc = (debut, fin) => {
    const a = lignes.findIndex(l => l.trim() === debut), b = lignes.indexOf(fin, a);
    return vm.runInNewContext('[' + lignes.slice(a + 1, b).join('\n') + '\n]');
  };
  const fr = bloc('RRC_SPOTS = [', '  ];'), en = bloc('var RRC_SPOTS_EN = [', '];'), zones = bloc('RRC_ZONES = [', '  ];');
  assert.deepEqual([fr.length, en.length, zones.length], [25, 25, 25]);
  fr.forEach((r, k) => assert.deepEqual([en[k].x, en[k].y, en[k].page], [r.x, r.y, r.page], 'repère ' + (k + 1)));
  // Centre de l’étiquette sur la photo img/p21-0.png, en % (mesuré) : le repère doit la contenir.
  const etiquettes = { 15: [[18, 52.7], [16.4, 63]], 16: [[84.6, 61.4], [86.2, 73]], 17: [[14.7, 74.7]], 25: [[83.2, 50.6]],
    12: [[80.2, 75]], 22: [[73.5, 75]], 19: [[63.8, 36]], 18: [[38.6, 10]], 24: [[61.1, 10]], 4: [[50.1, 72.3]] };
  for (const [n, points] of Object.entries(etiquettes)) for (const [x, y] of points) {
    const r = fr[n - 1], [w, h] = zones[n - 1];
    assert.ok(Math.abs(x - r.x) <= w / 2 && Math.abs(y - r.y) <= h / 2, `repère ${n} « ${r.name} » à côté de sa commande`);
  }
  assert.match(fr[20].desc, /Toute la bascule est \*\*libre/); assert.match(en[20].desc, /whole toggle is \*\*free/);
  // LINÉAIRE : la manette gauche poussée fait descendre la tige (tableau FR p.22, EN p.22). La fiche le dit comme la leçon 7.2.
  assert.match(fr[1].desc, /\*\*LINÉAIRE\*\* : ##la pousser fait descendre la tige##\. La tirer vers soi la fait monter/);
  assert.match(en[1].desc, /\*\*LINEAR\*\*: ##push it and the rod goes down##\. Pull it toward you and it goes up/);
  // La bascule DÉP. LENTE / MÂT allume des feux : elle ne choisit pas le mode.
  assert.match(fr[11].desc, /feux/); assert.match(en[11].desc, /lights/i);
  assert.doesNotMatch(fr[11].desc + en[11].desc, /grand mode|major mode/);
  for (const k of [14, 15]) assert.doesNotMatch(fr[k].desc + en[k].desc, /au-dessus de l'écran|above the screen/);
});

test('les dangers que l’évaluation des risques confie à la formation sont enseignés', () => {
  // Réf. 4.9 (tige présente au démarrage), 7.2 (faisceau de flexibles trop tendu), 8.7 (bout de tige contre le toit),
  // 5.3 (rouler bras levé), 5.8 (frein avant de détacher), 8.3 et 8.4 (leviers et charge), 8.6 et 9.6 (deux personnes aux commandes),
  // 9.8 (nouvelle installation avec d'anciens points en mémoire).
  const dit = (cle, fr, en) => {
    assert.match(textes(ENRICH[cle].blocks).join('\n'), fr, 'leçon ' + cle);
    assert.match(textes(ENRICH_EN[cle].blocks).join('\n'), en, 'lesson ' + cle);
  };
  dit('5-2', /ne sait pas si une tige est dans le grappin/, /does not know if a rod is in the gripper/);
  dit('5-5', /surveiller le jeu des flexibles pendant le déplacement/, /watch the slack in the hoses while tramming/);
  dit('6-0', /Si un bout frappe le toit/, /If one end hits the back/);
  dit('5-5', /Bras levé, le RodBot peut accrocher les conduites et les câbles du plafond/, /With the arm raised, the RodBot can catch the pipes and cables overhead/);
  dit('7-7', /Remettre les deux bouchons de frein AVANT de détacher la machine/, /Put both brake plugs back BEFORE you unhitch the machine/);
  dit('6-4', /Nouvelle installation\*\* : supprimer les anciens points.*refaire les essais/, /New setup\*\*: delete the old points.*repeat the tests/);
  dit('5-4', /Personne sous la charge[\s\S]*grappin \*\*en vue\*\*[\s\S]*Une seule personne aux commandes/, /Nobody under the load[\s\S]*gripper \*\*in sight\*\*[\s\S]*Only one person at the controls/);
});

test('l’arrêt d’urgence lâche une tige tenue par l’aimant seul : dit en 4.7, en 7.1 et sur la fiche AIMANT (autocollant du panneau, OM p.14 ; évaluation 10.4)', () => {
  const dit = (t, cle) => textes(t[cle].blocks).join(' ').replace(/[*#]/g, '');
  for (const cle of ['3-6', '6-0']) {
    assert.match(dit(ENRICH, cle), /L'arrêt d'urgence coupe l'aimant.*fermer le grappin.*avant de/i, 'leçon ' + cle);
    assert.match(dit(ENRICH_EN, cle), /The emergency stop cuts the magnet.*close the gripper.*before you move/i, 'lesson ' + cle);
  }
  assert.match(src, /name:"Électroaimant[^}]*L'arrêt d'urgence coupe l'aimant## : une tige tenue par l'aimant seul tombe\. Fermer la pince avant/);
  assert.match(src, /name:"Electromagnet[^}]*The emergency stop cuts the magnet##: a rod held by the magnet alone falls\. Close the gripper before/);
  // Deux règles qui n'étaient que dans les repères courts, jamais affichés.
  assert.match(dit(ENRICH, '2-2'), /Ne jamais réarmer avant d'avoir trouvé la cause/); assert.match(dit(ENRICH_EN, '2-2'), /Never reset before you find the cause/);
  assert.match(dit(ENRICH, '6-0'), /Ne jamais manipuler une tige à la main/); assert.match(dit(ENRICH_EN, '6-0'), /Never handle a rod by hand/);
});

test('l’interrupteur AIMANT de la machine : la leçon 4.7 dit ce que les photos montrent, et que le manuel ne l’explique pas (OM FR p.16 et 49, EN p.16 et 46)', () => {
  const fr = textes(ENRICH['3-6'].blocks).join('\n'), en = textes(ENRICH_EN['3-6'].blocks).join('\n');
  assert.match(fr, /Un autre interrupteur \*\*AIMANT\*\* est sur la machine[\s\S]*\*\*ARRÊT\*\* et \*\*SOUS TENSION\*\*[\s\S]*Il ne dit pas quand s'en servir/);
  assert.match(en, /Another \*\*AIMANT\*\* \(magnet\) switch is on the machine[\s\S]*\*\*ARRÊT\*\* \(off\) and \*\*SOUS TENSION\*\* \(on\)[\s\S]*It does not say when to use it/);
  for (const T of [ENRICH, ENRICH_EN]) assert.ok(T['3-6'].blocks.at(-1).items.some(l => l.page === 49), 'lien vers la photo');
  assert.equal(PAGE_MAP_EN[49], 46);
});

test('chaque figure demandée par une leçon existe, en français et en anglais, et part dans la liste hors ligne', () => {
  const sw = fs.readFileSync(path.join(__dirname, '../sw.js'), 'utf8');
  let vues = 0;
  const la = (nom, cle) => {
    assert.ok(fs.existsSync(path.join(__dirname, '..', nom)), `leçon ${cle} : ${nom} absent`);
    assert.ok(sw.includes(`'./${nom}'`), `leçon ${cle} : ${nom} hors de la liste de sw.js`);
  };
  for (const [table, dossier] of [[ENRICH, 'img/fig/'], [ENRICH_EN, 'img/fig-en/']]) for (const [cle, l] of Object.entries(table)) for (const f of l.figures || []) {
    const nom = figureFichier(dossier, f.page);
    la(nom, cle); la(imageFrancaise(nom), cle);   // la française prend la place d'une anglaise absente
    vues++;
  }
  assert.ok(vues > 100, 'figures vues : ' + vues);
});

test('une figure refaite porte un nouveau nom : les tablettes gardent l’ancienne image sous l’ancien nom', () => {
  // Texte coupé à droite (p. 54), titre rogné (p. 22), étiquette « SLEW » absente (p. 31 en anglais).
  const tout = ['app.js', 'index.html', 'sw.js'].map(f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
  let vues = 0;
  for (const dossier of Object.keys(FIGURES_REFAITES)) for (const page of FIGURES_REFAITES[dossier]) {
    const nom = figureFichier(dossier, page), ancien = nom.replace('-2.jpg', '.jpg');
    assert.match(nom, /-2\.jpg$/); assert.ok(!fs.existsSync(path.join(__dirname, '..', ancien)) && !tout.includes(ancien), ancien);
    vues++;
  }
  assert.ok(vues >= 13, 'figures refaites : ' + vues);
  assert.equal(imageFrancaise('img/fig-en/p54.5.jpg'), 'img/fig/p54-2.jpg');
  assert.equal(imageFrancaise('img/manual-en/p42.jpg'), 'img/manual/p42.jpg');
  assert.equal(tout.split('img/directions-manettes-2.webp').length - 1, 4); assert.doesNotMatch(tout, /directions-manettes\.webp/);
});

test('leçon 4.8 : les mots anglais de l’écran et les étiquettes françaises de la télécommande sont traduits', () => {
  const mots = t => (t['3-7'].blocks.filter(b => b.t === 'specs').flatMap(b => b.rows)).map(r => r[0]).join(' | ');
  for (const m of ['Drill Point', 'Staging Point', 'Rack Point 1', 'Upper Limit', 'Lower Limit', 'Path', 'Slew', 'Hoist', 'Wrist', 'Tilt']) assert.ok(mots(ENRICH).includes(m), m);
  for (const m of ['COMMENCER', 'ATTENTE', 'DÉP. LENTE', 'STABS', 'PINCE', 'AIMANT', 'Staging Point']) assert.ok(mots(ENRICH_EN).includes(m), m);
});

test('en français, l’arrêt d’urgence, les manettes et la machine gardent un seul nom', () => {
  // « e-Stop » est donné une fois, entre parenthèses, à la première leçon. Les questions de quiz ne sont pas touchées ici.
  const dit = textes(Object.values(ENRICH)).join('\n');
  assert.equal((dit.match(/e-stop/gi) || []).length, 1); assert.match(dit, /arrêts d'urgence## \(e-Stop\)/);
  assert.doesNotMatch(dit, /joystick|RRC e-|(?<!« )Rod Handler/i);
  const d = src.indexOf('SIM_MODES = ['), modes = src.slice(d, src.indexOf('];', d));
  assert.doesNotMatch(modes, /e-stop|"TRAM"/i); assert.equal((modes.match(/id:"/g) || []).length, 7);
});

test('leçon 1.4 : la portée de 159 po ne cache pas les 180 po de la figure (OM FR p.8 et 54, EN p.8 et 51)', () => {
  assert.match(src, /\["Portée verticale max \(du sol, tige verticale\)","159 po"\],\["Haut de la zone de travail \(figure\)","180 po \(5 m\), et la tige dépasse au-dessus"\]/);
  assert.match(src, /\["Max vertical reach \(from ground, vertical rod\)","159 in"\],\["Top of the work area \(figure\)","180 in \(5 m\), and the rod sticks out above it"\]/);
});

test('IHM et OVERRIDE sont expliqués dès leur première apparition', () => {
  // Première leçon affichée qui dit IHM : la 2.4, pour trouver l'arrêt d'urgence du panneau (FR p.12).
  assert.match(src, /"Panneau basse tension","Juste sous l'écran tactile \(IHM\)"/); assert.match(src, /"Just below the touch screen \(HMI\)"/);
  const lus = (nom) => { const d = src.indexOf('var ' + nom + ' = ['), c = vm.createContext({}); vm.runInContext(src.slice(d, src.indexOf('\n];', d) + 3), c); return textes(c[nom]); };
  const premier = (t, mot) => t.find(x => x.includes(mot));
  const fr = lus('FIELD_GUIDES_FR'), en = lus('FIELD_GUIDES_EN');
  assert.match(premier(fr, 'IHM'), /écran du panneau \(IHM\)/); assert.match(premier(en, 'HMI'), /panel screen \(HMI\)/);
  assert.match(premier(fr, 'OVERRIDE'), /OVERRIDE \(neutraliser\)/);   // manuel p.32 : NEUTRALISER LES LIMITES D'ARTICULATION
});

test('les figures de sécurité montrent l’objet que la légende nomme (pages relues dans les deux manuels)', () => {
  const page = (t, cle) => t[cle].figures.map(f => f.page);
  // Leviers des chenilles : FR p.52, EN p.48. Bac et fourreaux à fourches : FR p.66, EN p.62.
  for (const [cle, p] of [['5-4', 52], ['6-6', 66]]) assert.deepEqual([page(ENRICH, cle)[0], page(ENRICH_EN, cle)[0]], [p, p], 'leçon ' + cle);
  // Pose de transport puis valve Hi/Lo : FR p.52 et 53, EN p.49 et 50.
  assert.deepEqual([...page(ENRICH, '5-5')], [52, 53]);
  assert.deepEqual([...page(ENRICH_EN, '5-5')].map(p => PAGE_MAP_EN[p]), [49, 50]);
  // ALARMES : la liste des défauts, pas la fenêtre de connexion. Flexibles : la prise de pression, pas le panneau.
  for (const [cle, p] of [['4-1', 28], ['4-2', 29], ['5-1', 49], ['5-3', 51]]) assert.deepEqual([page(ENRICH, cle)[0], page(ENRICH_EN, cle)[0]], [p, p], 'leçon ' + cle);
  // Pages de texte seulement : jamais montrées comme figure.
  for (const [t, cle, p] of [[ENRICH, '6-0', 55], [ENRICH, '6-5', 64], [ENRICH_EN, '6-5', 64], [ENRICH_EN, '5-0', 45]]) assert.ok(!page(t, cle).includes(p), `leçon ${cle} : page ${p}`);
  // Zone de travail (2.3, 7.5) : l'amplitude du mât, pas une page de titre ni les zones interdites du logiciel.
  for (const cle of ['1-2', '6-4']) assert.deepEqual([[...page(ENRICH, cle)], [...page(ENRICH_EN, cle)].map(p => PAGE_MAP_EN[p])], [[54], [51]], 'leçon ' + cle);
  // Diagnostics : les trois écrans (FR p.42 et 43, EN p.39 et 40). Mode LINÉAIRE : le dessin des trois directions.
  assert.deepEqual([[...page(ENRICH, '4-8')], [...page(ENRICH_EN, '4-8')].map(p => PAGE_MAP_EN[p])], [[42, 43], [39, 40]]);
  assert.deepEqual([page(ENRICH, '6-1')[0], PAGE_MAP_EN[page(ENRICH_EN, '6-1')[0]]], [57, 54]);
  // Amplitude du mât : EN p.51, pas la valve de la page 50.
  for (const cle of ['0-3', '5-6', '6-1']) assert.ok(page(ENRICH_EN, cle).map(p => PAGE_MAP_EN[p]).includes(51), 'lesson ' + cle);
});

test('les règles gardent la condition que le manuel leur donne', () => {
  const dit = (t, cle) => textes(t[cle].blocks).join(' ').replace(/[*#]/g, '');
  for (const [cle, fr, en, source] of [
    ['1-2', /(?:sait|savoir|connaît).*zone/i, /know.*(?:zone|area)/i, 'l’opérateur sait qui est dans la zone (FR p.11)'],
    ['1-2', /capots de sécurité quand le système est sous tension et en marche/, /covers while the system is powered and running/, 'capots : la condition entière (FR p.11)'],
    ['1-3', /marche seulement si le panneau est sur À DISTANCE/, /only works? .*REMOTE/, 'l’arrêt de la télécommande est sans effet en LOCAL (FR p.17)'],
    ['3-1', /ON.*voyant.*vert.*À DISTANCE/, /ON.*green.*REMOTE/, 'allumer d’abord, puis passer à distance (FR p.18)'],
    ['3-8', /LOCAL.*Rallumer la télécommande.*liaison radio.*À DISTANCE/, /LOCAL.*Turn the remote back on.*radio link.*REMOTE/, 'batterie changée : rallumer, vérifier la liaison, puis passer à distance (FR p.44)'],
    ['7-0', /Télécommande allumée après le sélecteur : l'allumer avant/, /Remote turned on after the selector: turn it on first/, 'passer à distance avant d’allumer arrête la machine (FR p.67)'],
    ['4-5', /deux cas/i, /two cases/i, 'contournement permis dans deux cas seulement (FR p.32)'],
    ['4-6', /1 La plus vive.*2 et 3 Moins vives/, /1 Most sensitive.*2 and 3 Less sensitive/, 'la courbe 1 est la plus sensible (EN p.33)'],
    ['6-1', /Étiquettes bleues, lettres blanches/, /Blue labels, white letters/, 'mode DIRECT : couleur vue sur la photo de la télécommande (FR p.21)'],
    ['3-6', /AUX : bascule libre/, /AUX: spare toggle/, 'AUX : toute la bascule est libre (FR p.21)'],
    ['4-6', /mode DIRECT/, /DIRECT/, 'limites de valve : mode DIRECT seulement (FR p.34)'],
    ['5-4', /Jamais pour rouler/, /Never to travel/, 'les leviers ne servent pas à rouler (FR p.51)'],
    ['5-4', /Condition : .*LOCAL/, /Condition: .*LOCAL/, 'leviers : seulement en LOCAL (FR p.50)'],
    ['6-2', /ATTENTE/, /STAGING/, 'le point ATTENTE est obligatoire (FR p.60)'],
    ['6-3', /obligatoires/i, /mandatory|required/i, 'limites obligatoires en TRAJECTOIRE (FR p.61)'],
    ['6-3', /ne voit ni les conduites ni le toit.*plus bas que les conduites, les câbles et le toit/, /sees neither the pipes nor the back.*lower than the pipes, the cables and the back/, 'le logiciel ne respecte que les deux plans réglés (FR p.29, 62 et 64)'],
    ['6-3', /LIMITE INFÉRIEURE.*ENR.*LIMITE SUPÉRIEURE.*enregistrer/, /LOWER LIMIT.*ENR.*UPPER LIMIT.*save/, 'choisir la limite à l’écran avant d’enregistrer (FR p.59 et 63)'],
    ['7-0', /imprévisible Appuyer d'abord sur l'arrêt d'urgence\.\s+Ensuite, chercher un codeur/, /unexpected ways Press the emergency stop first\.\s+Then look for/, 'le mât bouge seul : arrêter la machine avant de chercher la cause (FR p.45, EN p.42)'],
    ['6-1', /En LINÉAIRE, pousser la manette gauche : la tige descend\. La tirer vers soi : elle monte/, /In LINEAR, push the left joystick: the rod goes down\. Pull it toward you: it goes up/, 'LINÉAIRE : pousser la manette gauche = BAS (FR p.22 et 57, EN p.22)'],
    ['2-1', /LOCAL Les ordres[^|]*\sLes leviers manuels font encore bouger la machine\./, /LOCAL Commands[^|]*\sThe manual levers still move the machine\./, 'LOCAL n’est pas une machine arrêtée (FR p.50, EN p.47)'],
    ['3-5', /Éteint Panneau sur LOCAL\.\sLes leviers manuels font encore bouger la machine\./, /Off Panel on LOCAL\.\sThe manual levers still move the machine\./, 'voyant éteint : les leviers marchent encore (FR p.20 et 50, EN p.20 et 47)'],
    ['3-1', /bouton vert COMMENCER \(« ON » au manuel\)/, /green COMMENCER button \("ON" in the manual\)/, 'le bouton « ON » du manuel est marqué COMMENCER sur la télécommande (FR p.18 et 21)'],
    ['3-8', /Rallumer la télécommande : bouton vert COMMENCER \(« ON » au manuel\)/, /back on: green COMMENCER button \("ON" in the manual\)/, 'même bouton après la batterie (FR p.21 et 44)'],
    ['3-8', /Éteindre.*Remplacer la batterie.*Déverrouiller l'arrêt d'urgence en le tournant\. Rallumer/, /Turn the remote off.*Replace the battery.*Release the emergency stop by twisting it\. Turn the remote back on/, 'un champignon resté enfoncé empêche de rallumer (FR p.18, 49 et 67)'],
    ['6-5', /étiquette jaune MAG = PLATEAU/, /RIGHT = RACK POINT \(yellow label MAG\)\. LEFT = DRILL \(yellow label FOREUSE\)/, 'étiquettes jaunes de la manette droite (photo FR p.21)'],
    ['5-5', /Le klaxon sonne au passage entre le mât et le déplacement, pour prévenir le personnel/, /The horn sounds when you switch between the arm and tramming, to warn nearby personnel/, 'sens du klaxon : dit nulle part dans le manuel, demandé par l’évaluation des risques 4.10'],
    ['5-0', /Le mât bouge tout seul, sans commande \? Appuyer aussitôt sur l'arrêt d'urgence, puis chercher la cause/, /The arm moves by itself, with no command given\? Press the emergency stop at once, then look for the cause/, 'mouvement inattendu (FR p.45, EN p.42)'],
    ['6-4', /Personne ne doit être dans la zone de travail du mât/, /Nobody may be in the arm's work area/, 'empêcher le personnel d’entrer dans la zone (FR p.63, EN p.59)'],
    ['6-5', /^D'abord, faire sortir tout le monde de la zone du mât\..*jaune TRAJECTOIRE/s, /^First, clear everyone out of the arm's work area\..*yellow PATH button/s, 'la zone est vide avant de lancer le trajet (FR p.58 et 63, EN p.59)'],
    ['2-4', /forcer l'ouverture d'une valve à la main.*ne peut plus fermer une valve forcée/, /forced open by hand.*can no longer close a forced valve/, 'une valve forcée échappe au système de sécurité, qui la fermait (FR et EN p.16)'],
    ['7-6', /aucun entretien sur une machine sous tension\..*Accéder à la valve/, /no maintenance on a powered machine\..*Access the track adjustment valve/, 'hors tension avant tout entretien, chenilles comprises (FR p.71, EN p.66)'],
    ['5-1', /pompe qui fournit l'huile n'est pas incluse.*montée sur la foreuse mère/, /pump that supplies the oil is not included.*mounted on the parent drill/, '« opérateur » veut dire ici l’exploitant, pas la personne aux commandes : pompe non incluse (FR p.8 et 47)'],
    ['7-4', /Consulter MEDATech avant/, /before/i, 'produit de substitution : consulter d’abord (FR p.72)']
  ]) { assert.match(dit(ENRICH, cle), fr, `${cle} : ${source}`); assert.match(dit(ENRICH_EN, cle), en, `${cle} EN : ${source}`); }
});

test('aucun texte ne promet que le logiciel évite les collisions : il ne connaît que ses deux plans, le RodBot et la foreuse (FR p.29)', () => {
  const app = lignes.filter((l) => !l.startsWith('var QUIZ2')).join('\n');
  assert.doesNotMatch(app, /(?:éviter|évite|évitant) les collisions|avoid(?:s|ing)? collisions|trajectoire sans collision|collision-free path/i);
  assert.match(app, /Il évite seulement le RodBot, la foreuse et les deux limites réglées/); assert.match(app, /It only avoids the RodBot, the drill and the two limits you set/);
});

test('en français, la deuxième articulation du mât n’a qu’un nom : épaule', () => {
  // « Levage » désigne une charge soulevée. Il ne reste que là où la leçon traduit le mot du manuel ou de l'écran.
  const app = lignes.filter((l) => !/^var (QUIZ2|ENRICH|FIELD_GUIDES|MODULES)_?EN/.test(l) && !l.startsWith('var QUIZ2')).join('\n');
  assert.doesNotMatch(app, /pivotement et levage|Levage abaissé|J2 · (?!ÉPAULE|HOIST)/);
  assert.match(app, /J2 · ÉPAULE/);
  const atelier = fs.readFileSync(path.join(__dirname, '../3d/js/training-ui.js'), 'utf8');
  assert.doesNotMatch(atelier, /levage haut|Levage et pivotement/i);
});

test('en anglais, chaque articulation du mât porte le nom du dessin et des écrans (EN p.13, 30 et 35)', () => {
  const noms = ['Slew', 'Hoist', 'Telescope', 'Wrist', 'Rotate', 'Tilt'];
  const base = lignes.find((l) => l.includes('["J1 · SLEW"'));
  for (const [k, n] of noms.entries()) assert.ok(base.includes(`"J${k + 1} · ${n.toUpperCase()}"`), '3.1 : ' + n);
  for (const cle of ['4-3', '4-7']) {
    const t = ENRICH_EN[cle].blocks.find((b) => b.t === 'specs').rows.map((r) => r[0]);
    assert.deepEqual([...t], noms.map((n, k) => `J${k + 1}: ${n}`), 'leçon ' + cle);
  }
  assert.doesNotMatch(textes(Object.values(ENRICH_EN)).join('\n'), /slew joint \(wrist\)|rotary joint|articulation \(shoulder\)/i);
});

test('les petits mots justes : deux ajouts font deux puces (2.1), la colonne STATE (5.2), la télécommande penchée (fiche 13)', () => {
  for (const [T, dit] of [[ENRICH, /deux ajouts/], [ENRICH_EN, /two additions/]]) {
    const [p, ul] = T['1-0'].blocks; assert.match(p.text, dit); assert.equal(ul.items.length, 2);
  }
  assert.match(textes(ENRICH_EN['4-1'].figures).join(' '), /the STATE column/);
  assert.match(src, /name:"Interrupteur d'inclinaison[^}]*Télécommande penchée ou tombée/);
  assert.match(src, /name:"Tilt switch[^}]*Remote tilted or dropped/);
});

test('leçon 8.4 : la liste quotidienne compte l’interrupteur d’inclinaison, à vérifier au début de chaque quart (FR p.20, EN p.19)', () => {
  assert.match(src, /\["Test sans tige, mouvements normaux","Quotidienne"\],\["Interrupteur d'inclinaison de la télécommande \(leçon 4\.5\)","Quotidienne, au début de chaque quart"\]/);
  assert.match(src, /\["Test without rod, normal movements","Daily"\],\["Remote tilt switch \(lesson 4\.5\)","Daily, at the start of every shift"\]/);
  assert.match(textes(ENRICH['3-4'].blocks).join(' '), /À chaque début de quart/); assert.match(textes(ENRICH_EN['3-4'].blocks).join(' '), /At the start of every shift/);
  // Le repère, pour ceux qui ne lisent pas le tableau : il nomme aussi l'interrupteur (RA-C21).
  assert.match(reperes('FIELD_GUIDES_FR')('7-3')[0], /Chaque jour : flexibles, câbles, essai sans tige\. Chaque quart : interrupteur d'inclinaison/);
  assert.match(reperes('FIELD_GUIDES_EN')('7-3')[0], /Every day: hoses, cables, test without a rod\. Every shift: the tilt switch/);
});

test('associer sa télécommande, geste de chaque jour (4.2, 4.9, 6.3), n’est pas jumeler une télécommande de rechange (8.9 ; OM FR p.49 et 82, EN p.46 et 77)', () => {
  const dit = (T, cle) => textes(T[cle].blocks).join(' ').replace(/[*#]/g, '');
  for (const [T, geste, avant] of [
    [ENRICH, /un nouvel appui sur (?:COMMENCER|ce bouton) l'associe/, { '3-1': /passe au vert\..*l'associe au RodBot\..*sur À DISTANCE/, '3-8': /Rallumer la télécommande.*l'associe au RodBot\..*icône de liaison radio est revenue.*sur À DISTANCE/ }],
    [ENRICH_EN, /pressing (?:COMMENCER|that button) again pairs it/, { '3-1': /turns green\..*pairs it with the RodBot\..*to REMOTE/, '3-8': /Turn the remote back on.*pairs it with the RodBot\..*radio link icon is back.*to REMOTE/ }]
  ]) {
    for (const cle of ['3-1', '3-8', '5-2']) assert.match(dit(T, cle), geste, 'leçon ' + cle);
    for (const cle of Object.keys(avant)) assert.match(dit(T, cle), avant[cle], 'ordre des gestes, leçon ' + cle);
  }
  // 8.9 : le texte, le repère et la règle 🛑 parlent de la télécommande de rechange, et rappellent le geste de l'opérateur.
  const fr = reperes('FIELD_GUIDES_FR')('7-8'), en = reperes('FIELD_GUIDES_EN')('7-8');
  for (const t of [dit(ENRICH, '7-8'), fr[2], fr[3]]) assert.match(t, /jumeler une télécommande de rechange/i);
  for (const t of [dit(ENRICH_EN, '7-8'), en[2], en[3]]) assert.match(t, /pair(?:ing)? a replacement remote/i);
  assert.doesNotMatch([dit(ENRICH, '7-8'), ...fr].join(' '), /appairage/i); assert.match(fr[3], /appeler MEDATech/); assert.match(en[3], /call MEDATech/);
  assert.match(dit(ENRICH, '7-8'), /c'est vous qui associez la télécommande : un nouvel appui sur COMMENCER \(leçon 6\.3\)/);
  assert.match(dit(ENRICH_EN, '7-8'), /you pair the remote yourself: one more press on COMMENCER \(lesson 6\.3\)/);
});

test('leçon 2.3 : son titre annonce un tour avant de démarrer, son texte le décrit (FR p.11, 12 et 72)', () => {
  assert.match(src, /title:"Faire le tour avant de démarrer"/); assert.match(src, /title:"Walk around before starting"/);
  for (const [T, tour, arrets] of [[ENRICH, /^👉 Le tour/, [/personnel.*savoir qui est dans la zone/i, /flexibles.*fuites/i, /protections/i, /étiquettes/i, /alarmes.*Ne pas utiliser/i]],
    [ENRICH_EN, /^👉 The walk-around/, [/people/i, /hoses.*leaks/i, /guards/i, /labels/i, /alarms.*Do not operate/i]]]) {
    const b = T['1-2'].blocks, i = b.findIndex((x) => x.t === 'sub' && tour.test(x.text));
    assert.ok(i > 0 && b[i + 1].t === 'steps'); assert.equal(b[i + 1].items.length, arrets.length);
    arrets.forEach((r, k) => assert.match(b[i + 1].items[k].replace(/[*#]/g, ''), r, 'arrêt ' + (k + 1)));
    assert.equal(b[i - 1].w, 'danger', 'le danger des fuites se lit avant d’en chercher');
  }
});

test('chaque leçon qui dit d’appuyer sur le bouton bleu dit d’abord de vérifier que la zone est libre (évaluation des risques 4.11)', () => {
  const dit = (T, cle) => textes(T[cle].blocks).join(' ').replace(/[*#]/g, '');
  for (const [cle, fr, en] of [
    ['2-2', /Vérifier que la zone est libre avant d'appuyer sur le bouton bleu/, /Make sure the area is clear before you press the blue button/],                                    // 3.3 : la règle
    ['5-2', /vérifier que la zone est libre\. Puis appuyer sur le bouton bleu/, /make sure the area is clear\. Then press the blue button on the panel: safety reset/],                 // 6.3 : mise en marche
    ['5-4', /Vérifier que la zone est libre\. Appuyer sur le bouton de réarmement de sécurité/, /Make sure the area is clear\. Press the SAFETY RESET button/],                       // 6.5 : arrêt de protection
    ['7-0', /Avant d'appuyer sur le bouton bleu : trouver la cause et vérifier que la zone est libre/, /Before you press the blue button: find the cause and make sure the area is clear/] // 8.1 : dépannage
  ]) { assert.match(dit(ENRICH, cle), fr, 'leçon ' + cle); assert.match(dit(ENRICH_EN, cle), en, 'lesson ' + cle); }
  // Même règle à l'écran « Tout mouvement est interrompu » de la télécommande (Base de connaissances et Simulateurs).
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  for (const [bleu, regle] of [[/[^<>]*appuyez sur le bouton bleu[^<>]*/g, /Vérifiez que la zone est libre\. Puis appuyez/], [/[^<>]*press the blue SAFETY RESET[^<>]*/g, /Make sure the area is clear\. Then press/]]) {
    const vus = html.match(bleu) || []; assert.equal(vus.length, 2); for (const t of vus) assert.match(t, regle);
  }
});

test('en français, le bouton bleu du panneau n’a qu’un nom, celui de son étiquette : réarmement de sécurité (photo OM p.14)', () => {
  const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
  for (const [cle, lecon] of Object.entries(ENRICH)) for (const t of textes(lecon)) {
    // La leçon 3.3 donne une fois l'autre nom, celui du manuel p.15 et des questions M3Q1 à M3Q3.
    if (cle !== '2-2') assert.doesNotMatch(t, /réinitialisation de sécurité|remise de sécurité/i, 'leçon ' + cle);
    assert.doesNotMatch(t, /arrêt d'urgence[^.]*réinitialis/i, 'leçon ' + cle + ' : un champignon se déverrouille');
  }
  assert.match(textes(ENRICH['2-2']).join(' '), /RÉARMEMENT DE SÉCURITÉ.*réinitialisation de sécurité.*SAFETY RESET/);
  assert.doesNotMatch(html, /réinitialisation de sécurité/i);
});

test('dépannage : chaque panne dit quoi faire en phrases, sans flèche ni sigle (FR p.67 à 69, EN p.63 à 65)', () => {
  for (const [t, remise, codeurs] of [[ENRICH, /déverrouiller\.\nEnsuite, toujours : bouton bleu de réarmement de sécurité/, /codeur/], [ENRICH_EN, /reset it\.\nThen, always: SAFETY RESET/, /encoder/]]) {
    const pannes = t['7-0'].blocks.find((b) => b.t === 'specs').rows;
    assert.equal(pannes.length, 10);
    for (const [panne, geste] of pannes) assert.doesNotMatch(panne + geste, /→|·|\bRRC\b|e-stop/i, panne);
    assert.match(pannes[0][1], remise, 'les deux causes finissent par le bouton de sécurité du panneau');
    assert.equal(pannes.filter((p) => codeurs.test(p[1])).length, 4, 'les quatre pannes de codeur');
    const patins = textes(t['7-5'].blocks).join(' ');
    assert.match(patins, /3 (?:à|to) 6/); assert.match(patins, /contre-écrou|jam nut/);
  }
});

test('en français, le bac de la machine n’a qu’un nom : bac à tiges', () => {
  const dit = textes(Object.values(ENRICH)).join('\n').replace(/la figure dit « [^»]+ »/gi, '');
  assert.doesNotMatch(dit, /bac à tubes|râtelier|plateau à tiges/i);
});

test('une quantité devant une fraction de pouce s’écrit en lettres (« 2 3/8 in » se lit deux pouces trois huitièmes)', () => {
  for (const t of [ENRICH, ENRICH_EN]) assert.doesNotMatch(textes(Object.values(t)).join('\n'), /\d \d+\/\d+ ?(?:in|po|")/);
  assert.match(textes(Object.values(ENRICH_EN)).join('\n'), /two 3\/8 in bolts/);   // manuel anglais p.45 : « QTY 2 3/8" »
});

test('sur un téléphone, une ponctuation, une page ou une unité ne passe jamais seule à la ligne', () => {
  const bout = (nom) => { const d = src.indexOf('function ' + nom); return src.slice(d, src.indexOf('\n}\n', d) + 3); };
  const c = vm.createContext({});
  vm.runInContext(lignes.find((l) => l.startsWith('function esc(')) + '\n' + bout('insec') + bout('richHtml'), c);
  assert.equal(c.insec('sur « LOCAL » : 24 V, p. 12 (± 2 po) ?'), 'sur «\u00a0LOCAL\u00a0»\u00a0: 24\u00a0V, p.\u00a012 (±\u00a02\u00a0po)\u00a0?');
  assert.equal(c.insec('3 points, 30 secondes'), '3 points, 30 secondes');
  assert.match(c.richHtml('coupée : ##NON##'), /^coupée\u00a0: <strong/);
  // Les trois chemins du texte affiché passent par là : texte fixe, texte calculé, mise à jour douce.
  assert.equal(src.match(/createTextNode\(insec\(|nodeValue = insec\(/g).length, 3);
});

test('les leçons se lisent sans effort : phrases courtes, aucun tiret long, mêmes blocs en français et en anglais', () => {
  // Règle du projet : 15 mots environ. 18 au plus : une seule règle du manuel les atteint (2.3, capots).
  const longues = [];
  for (const [langue, T] of [['fr', ENRICH], ['en', ENRICH_EN]]) for (const [cle, lecon] of Object.entries(T)) for (const b of lecon.blocks) {
    if (b.t === 'links') continue;
    for (const t of textes(b)) {
      assert.doesNotMatch(t, /[—–]/, `${langue} ${cle} : tiret long`);
      for (const phrase of t.replace(/[*#]/g, '').split(/(?<=[.!?:;])\s+/)) {
        const mots = phrase.split(/\s+/).filter(m => /[\p{L}\d]/u.test(m)).length;
        if (mots > 18) longues.push(`${langue} ${cle} (${mots} mots) : ${phrase}`);
      }
    }
  }
  assert.deepEqual(longues, []);
  const forme = lecon => lecon.blocks.map(b => b.t + (b.w || '') + (b.items || b.rows || []).length).join(' ');
  for (const cle of Object.keys(ENRICH)) assert.equal(forme(ENRICH_EN[cle]), forme(ENRICH[cle]), 'leçon ' + cle);
});

test('la manette droite garde son nom et son sens : INTÉRIEUR à gauche, EXTÉRIEUR à droite, FOREUSE à gauche, PLATEAU à droite', () => {
  // Tableaux des manettes, p. 22 ; mode TRAJECTOIRE, p. 58. Un « levier » est un levier hydraulique, interdit en mode À DISTANCE.
  const dit = (T, cle) => textes([T[cle].blocks.filter(b => b.t !== 'links'), T[cle].figures]).join('\n');
  for (const cle of ['0-1', '6-5']) { assert.match(dit(ENRICH, cle), /bouton jaune[^.]*manette droite/i); assert.match(dit(ENRICH_EN, cle), /yellow button[^.]*right joystick/i); }
  assert.doesNotMatch(dit(ENRICH, '6-5').replace('(« levier droit » au quiz)', ''), /levier/); assert.doesNotMatch(dit(ENRICH_EN, '6-5').replace('("right lever" in the quiz)', ''), /lever/);
  assert.match(dit(ENRICH, '6-1'), /À gauche \(INTÉRIEUR\), la tige vient vers la base[^]*À droite \(EXTÉRIEUR\), elle s'éloigne/);
  assert.match(dit(ENRICH_EN, '6-1'), /Left \(IN\), the rod comes toward the base[^]*Right \(OUT\), it moves away/);
  assert.match(src, /name:"Manette droite \(JS3\)"[^\n]*à gauche, la tige vient vers la base\. À droite, elle s'éloigne\./);
  assert.match(src, /name:"Right joystick \(JS3\)"[^\n]*left, the rod comes toward the base\. Right, it moves away\./);
});
