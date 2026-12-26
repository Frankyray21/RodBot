// Simulateur opérateur RodBot LP : assemblage de la scène, boucle, fenêtres.
import * as THREE from 'three';
import { GLTFLoader, OrbitControls, RoomEnvironment, MeshoptDecoder, SkeletonUtils } from 'three-addons';
import { t, lang, setLang, appliquer } from './i18n.js';
import { construireGalerie, construireForeuse, construireLiaisons, salirRodbot, FOREUSE, GALERIE, CONSOLE_POS, BARRIERES } from './env.js';
import { RodBot, VITESSES, LIMITES } from './machine.js';
import { R, initTelecommande, lireEntrees, dessinerTelecommande, brancherMessages, appui, champignon } from './remote.js';
import { Systeme, LISTE_POINTS, COURBES, VALVES, VALVE_MIN, VALVE_MAX, valvesUsine, DEFAUTS, BATT_FAIBLE, CODEUR, BUTEES_USINE, BUTEE_MIN, BUTEE_MAX } from './controle.js';
import { creerSons } from './sons.js';
import { SCENARIOS, Evaluation, GRAVITE, conseilDe, NOTES } from './scenarios.js';
import * as progres from './progres.js';
import { Travailleur } from './travailleur.js';
import { alleger, suivreCorps, inscrireFusion } from './allege.js';
import { Qualite } from './qualite.js';
import { VueTrajectoire } from './vuetraj.js';
import { Telecommande3D } from './telecommande3d.js';
import { Tactile3D } from './tactile3d.js';
import { Reperes } from './repere.js';
import { ASSEMBLIES } from '../../3d/eclate/asm/index.js';
import { ENV, POSTES, postesMonde, chemin, dureeMarche, avance, regard, ecartPoste, dansZone, interditDeplacement, refusMarche, pointChemin } from './operateur.js';

// La version vient de l'adresse du script (index.html) : un seul endroit à incrémenter.
// La version vient de la balise de la page. L'adresse du module ne suffit pas : hors ligne, le service worker
// peut servir la copie précachée, sans le paramètre de version.
const balise = document.querySelector('script[type="module"][src*="js/main.js"]');
export const VERSION = ((balise && balise.getAttribute('src').match(/[?&]v=([0-9.]+)/)) || [])[1] || 'dev';
const $ = id => document.getElementById(id);
appliquer();
$('version').textContent = 'v' + VERSION; $('outils').dataset.version = 'RodBot LP v' + VERSION;

// ---------- rendu ----------
// Niveau de qualité (qualite.js) : choix gardé par l'utilisateur, sinon d'après l'appareil. Il fixe l'anticrénelage.
const qualite = new Qualite();
const canvas = $('c3d');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: qualite.aa, powerPreference: 'high-performance' });
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
const scene = new THREE.Scene();
const pmrem = new THREE.PMREMGenerator(renderer);
scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
scene.environmentIntensity = 0.32;
const camera = new THREE.PerspectiveCamera(55, 1, 0.05, 80);
const controls = new OrbitControls(camera, canvas);
controls.enableDamping = true; controls.maxPolarAngle = Math.PI * 0.495; controls.minDistance = 0.8; controls.maxDistance = 14;
const env = construireGalerie(scene, 'assets/');
const foreuse = construireForeuse(scene, env.sol.material);
// rapport de pixels selon le niveau ; carte d'ombre redessinée seulement quand une pièce qui porte ombre bouge ;
// lampes secondaires (galerie aux deux bouts, casque du travailleur) éteintes au niveau bas
qualite.brancher(renderer, scene, { secondaires: () => [env.lampes[0], env.lampes[2], travailleur && travailleur.lampe] });

// Lampe frontale de l'opérateur (suit la caméra)
const frontale = new THREE.SpotLight(0xfff6e8, 14, 14, 0.42, 0.6, 1.4);
camera.add(frontale); frontale.position.set(0, 0.05, 0); frontale.target.position.set(0, -0.15, -1); camera.add(frontale.target);
scene.add(camera);

// ---------- chargement ----------
// La barre de progression suit la construction du modèle (le plus long) ; le personnage se charge en même temps.
const loader = new GLTFLoader(); loader.setMeshoptDecoder(MeshoptDecoder);
const charge = url => new Promise((ok, ko) => loader.load(url, ok, undefined, ko));
// Fichier absent (jamais téléchargé, réseau coupé) : l'erreur le dit, et le message de panne envoie en surface, avec le réseau.
const fichier = p => p.catch(e => { throw Object.assign(new Error((e && e.message) || String(e)), { fichier: true }); });

let rb, sys, evalu, travailleur = null, intrus = null, vueTraj = null, tele3d = null, tactile = null, reperes = null;
// panneauOuvert : la fenêtre du panneau 24 V (IHM, voyant Radio) est à l'écran (scénario 8, manuel 10.1 étape 5)
// ecranDiag : numéro de l'écran de diagnostic affiché à l'IHM (0 codeurs, 1 valves, 2 électrique), sinon null (scénario 9)
// ecranEtal : l'écran d'étalonnage est affiché (il montre aussi la lecture de chaque codeur, « ? » pour un codeur en défaut)
const ctx = { f: {}, foreuse, panneauOuvert: () => !$('panneau').hidden, ecranDiag: () => !$('panneau').hidden && ihm.page === 'diag' ? diag.page : null,
  ecranEtal: () => !$('panneau').hidden && ihm.page === 'etal' && !reglage.pave,
  derriere: () => !marche && derriere(OP.pos),   // l'opérateur est arrêté derrière la machine (scénario 5)
  place: () => posteIci() };                     // place où il se tient (scénario 10 : le tour du RodBot)
const ui = {};
const bus = {
  toast: (m, c) => ui.toast(m, c),
  cle: k => { if (reperes) reperes.message(k); },   // clé du message d'un geste refusé : repère « quoi faire » (repere.js)
  evt: (n, d) => { if (evalu) evalu.evt(n, d); if (n === 'au' && intrus) intrus.au = true; sons.evt(n, d); },
  faute: code => { if (evalu) evalu.faute(code); },
};

// Feux de la machine (manuel 6.6 ; livre de pièces : phares encastrés du châssis, lumières du grappin, gyrophare).
// Les pièces du modèle partagent leurs matières : chaque groupe de verres reçoit la sienne pour s'allumer seul.
const FEUX = {};
const FEUX_SECOURS = { av: [-1.4, 0.62, 0], ar: [1.4, 0.62, 0], grappin: [0, -0.05, 0], ambre: [-1.4, 1.42, -0.5] };   // si une pièce change de nom
function feux() {
  const groupes = { av: [], ar: [], grappin: [], ambre: [] };
  const centre = o => { o.geometry.computeBoundingBox(); return o.geometry.boundingBox.getCenter(new THREE.Vector3()).applyMatrix4(o.matrixWorld); };
  rb.racine.updateMatrixWorld(true);
  rb.caisse.traverse(o => {
    if (!o.isMesh || !o.material || !o.material.userData) return;
    const cle = o.material.userData.key, id = (o.userData.owner && o.userData.owner.userData.id) || '';
    if (cle === 'ledWhite' && id.startsWith('frame-light-')) groupes[rb.caisse.worldToLocal(centre(o)).x < 0 ? 'av' : 'ar'].push(o);   // l'avant du RodBot est vers -X
    else if (cle === 'ledWhite' && id.startsWith('grip-light')) groupes.grappin.push(o);
    else if (cle === 'amber' && id.startsWith('ped-beacon')) groupes.ambre.push(o);
  });
  for (const [k, liste] of Object.entries(groupes)) {
    const parent = k === 'grappin' ? rb.n.incl : rb.caisse, pos = new THREE.Vector3();
    let verre = null;
    for (const o of liste) { verre = verre || o.material.clone(); o.material = verre; pos.add(parent.worldToLocal(centre(o))); }
    if (liste.length) pos.divideScalar(liste.length); else pos.fromArray(FEUX_SECOURS[k]);
    let lampe;
    if (k === 'ambre') lampe = new THREE.PointLight(0xffa21a, 0, 5, 2);
    else {
      lampe = new THREE.SpotLight(k === 'grappin' ? 0xffffff : 0xfff2dd, 0, 9, 0.7, 0.5, 1.5);
      lampe.target.position.copy(pos).add(k === 'grappin' ? new THREE.Vector3(0, -2, 0) : new THREE.Vector3(k === 'av' ? -4 : 4, -0.55, 0));
      parent.add(lampe.target);
    }
    lampe.position.copy(pos); parent.add(lampe);
    FEUX[k] = { verre, lampe };
  }
}
function allumer(k, lumiere, verre = lumiere ? 6 : 0.03) { const f = FEUX[k]; f.lampe.intensity = lumiere; if (f.verre) f.verre.emissiveIntensity = verre; }

// Poste de l'opérateur : trépied et télécommande hors de la zone du mât (manuel 11.6.4.4), l'opérateur derrière.
// Le trépied est devant l'opérateur (OP), à ENV.avPoste. Quand l'opérateur se déplace, il le porte contre lui (ecartP) et
// le repose devant lui : la télécommande 3D, ses commandes au doigt et l'obstacle du poste suivent.
const cap = v => Math.atan2(-v.z, v.x);
let ecartP = ENV.avPoste;   // en marchant : trépied porté plus près (operateur.js, ecartPoste), à la même hauteur :
                            // s'il s'arrête sous un doigt posé sur la télécommande 3D, rien ne saute
function placerPoste() {
  const p = rb.poste, avant = p.matrixWorld.clone();
  POSTE.copy(OP.pos).addScaledVector(OP.dir, ecartP).setY(0);
  p.position.set(POSTE.x, 0, POSTE.z); p.rotation.y = cap(OP.dir) - cap(FACE_POSTE); p.updateMatrixWorld(true);
  if (tactile) tactile.suivre(p.matrixWorld.clone().multiply(avant.invert()));
  pointsTele = null;   // vue télécommande : coins de la télécommande à refaire
  // le poste est un obstacle : la tige ou le mât qui l'atteindrait toucherait l'opérateur.
  // La télécommande : sa boîte. Le trépied : un cône (pieds écartés au sol, tête sous la télécommande).
  const tel = p.children.find(o => o.userData && o.userData.id === 'radioRemote'), tri = p.children.find(o => o.userData && o.userData.id === 'rcTripod');
  if (tel && tri) {
    const bt = new THREE.Box3().setFromObject(tri), c = bt.getCenter(new THREE.Vector3());
    rb.obstaclePoste = { boite: new THREE.Box3().setFromObject(tel), cx: c.x, cz: c.z, yHaut: bt.max.y, rBase: Math.max(bt.max.x - bt.min.x, bt.max.z - bt.min.z) / 2 };
  }
}

async function demarrer() {
  // Le modèle est construit par code d'après le livre de pièces : quelques secondes.
  // La Cubex (modèle du livre de pièces, allégé) se charge en même temps.
  // Les pièces du RodBot d'abord : s'il en manque une, le modèle se construirait sans elle.
  const pieces = fichier(Promise.all(ASSEMBLIES.map(n => import(`../../3d/eclate/asm/${n}.js`))));
  const [machine, w] = await Promise.all([pieces.then(() => RodBot.creer(scene, p => { $('ch-prog').value = p; })), charge('assets/travailleur.glb').catch(() => null),
    fichier(foreuse.charger(loader, 'assets/', inscrireFusion))]);
  rb = machine; rb.foreuse = foreuse;
  rb.liaison = construireLiaisons(scene);   // câbles et flexibles entre le RodBot et la foreuse (manuel 11.1)
  // Au départ, la foreuse a déjà foré deux tiges : elles sont dans le trou (scénario 7, remontée)
  for (const tg of rb.nouvellesTiges(2)) foreuse.enfoncer(tg);
  placerPoste();
  feux();
  window.SIM.allege = await alleger(rb, { progres: p => { $('ch-prog').value = 0.875 + 0.125 * p; } });   // après feux() : les verres des feux gardent leur matière
  rb.salete = salirRodbot(rb.racine);   // un peu de boue et de poussière en bas du RodBot, comme sur la foreuse
  sys = new Systeme(rb, foreuse, bus);
  sys.courbe = lireCourbe();   // courbe des manettes choisie à l'IHM (8.4), gardée sur l'appareil
  sys.valves = lireValves();   // limite des consignes de valve (8.5), gardée sur l'appareil
  sys.tactile = geste;         // consignes au doigt (sans les touches du clavier)
  Object.assign(ctx, { rb, sys });
  sys.defautPoints();
  if (w) { travailleur = new Travailleur(w, scene); travailleur.placer(REPOS.x, REPOS.z, REPOS.cap); }
  evalu = new Evaluation(ctx, ui);
  ctx.intrus = null;
  const els = initTelecommande();
  tele3d = new Telecommande3D(rb);
  // télécommande 3D manipulable (souris, doigts) et repères « quoi faire »
  tactile = new Tactile3D({ canvas, camera, rb, tele3d, vue: $('vue'), tw: $('tw3d') });
  reperes = new Reperes({ t, tactile, sys: () => sys, evalu: () => evalu, R, anneau: $('repere'), etiquette: $('repere-txt'), vueTele: () => modeVue === 'tele' });
  initUI();
  vue('op');
  $('chargement').hidden = true;
  lancerScenario(SCENARIOS[0]);
  quiEstLa(true);
  if ($('qui').hidden) debut();   // sinon, après la réponse
  horsLigne();
  let prec = performance.now();
  // Affichage lent : plusieurs pas de logique par image, pour que le temps simulé suive le temps réel
  // (vitesses, course des mâchoires, délai de réaction du scénario 6) tant que l'affichage tient 4 images
  // par seconde. Pas de 0,05 s au plus ; rattrapage borné à 0,25 s par image pour ne pas s'emballer.
  const PAS = 0.05, RATTRAPAGE = 0.25;
  const image = () => {
    const now = performance.now();
    let reste = Math.min(RATTRAPAGE, Math.max(0, (now - prec) / 1000)); prec = now;
    while (reste > PAS + 1e-9) { logique(PAS); reste -= PAS; }
    boucle(reste, els);
  };
  relancer = () => { renderer.setAnimationLoop(arrets.size ? null : image); prec = performance.now(); };
  relancer();
  // essais automatiques : arrêter l'affichage pour avancer la logique seule
  window.SIM.pause = oui => { if (oui) arrets.add('essai'); else arrets.delete('essai'); relancer(); };
  window.SIM.image = () => boucle(0, els);
  if (!travailleur) ui.toast(avis('personnage'));   // scénario 6 : voir lancerScenario()
  if (garde) garde.demarre = true;
}

// Hors ligne (sous terre) : le service worker de l'app précache le code du simulateur.
// Les modèles et les textures sont gardés à leur premier chargement. Si la page a démarré avant
// le service worker, on lui repasse ces fichiers (déjà dans le cache HTTP) pour qu'il les garde.
function horsLigne() {
  let natif = false;
  try { natif = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); } catch (e) {}
  // Dans l'application Android (APK), tout est déjà sur l'appareil : aucun service worker.
  if (natif || !location.protocol.startsWith('http')) return;
  let sw = null;
  try { sw = navigator.serviceWorker; } catch (e) {}   // refusé par certains réglages du navigateur : le simulateur marche, sans copie hors ligne
  if (!sw) return;
  const controleAuDepart = !!sw.controller;
  let amorce = false;
  const amorcer = () => {
    if (amorce) return; amorce = true;
    for (const e of performance.getEntriesByType('resource')) {
      if (e.name.startsWith(location.origin) && /\.(?:glb|jpg|png|webp|hdr)(?:\?|$)/.test(e.name)) fetch(e.name).catch(() => {});
    }
    // guide de dépannage (scénario 9) : ses pages ne se chargent qu'à l'ouverture, on les garde avant de descendre
    for (const l of ['fr', 'en']) for (const n of PAGES_GUIDE[l]) fetch(`../img/manual${l === 'en' ? '-en' : ''}/p${n}.jpg`).catch(() => {});
  };
  const precache = () => sw.ready.then(r => { if (r.active) r.active.postMessage({ type: 'PRECACHE' }); }).catch(() => {});
  // nouveau service worker : cette page accompagne son téléchargement jusqu'au bout
  sw.addEventListener('controllerchange', () => { precache(); if (!controleAuDepart) amorcer(); });
  // ce que l'appareil garde déjà du simulateur, redemandé tant que sa copie n'est pas complète. Première visite : rien encore, on le dit.
  const etat = () => sw.ready.then(r => { if (r.active) r.active.postMessage({ type: 'SIMULATEUR' }); }).catch(() => {});
  // Installation refusée (place, réseau coupé) : le navigateur retire le service worker, et `ready` ne viendrait jamais.
  const refusee = () => { if (!copie.plein && !sw.controller) suivre({ type: 'PRECACHE_ETAT', prets: 0, total: 1, enCours: false }); };
  // sans réseau, la vérification de mise à jour échoue : c'est normal sous terre, on ne le signale pas
  const installer = () => sw.register('../sw.js').then(reg => {
    const w = !reg.active && reg.installing;
    if (w) w.addEventListener('statechange', () => { if (w.state === 'redundant' && !reg.active) refusee(); });
    try { const u = reg.update(); if (u && u.catch) u.catch(() => {}); } catch (e) {}
    return sw.ready;
  }).then(() => { if (!controleAuDepart && sw.controller) amorcer(); }).catch(refusee);
  // La copie s'arrête parfois avant la fin (fichier manqué, service worker endormi par le navigateur) : elle reprend seule, de
  // 15 s à 5 min plus tard. Une minute sans nouvelles : on redemande où elle en est. Place manquante : au retour sur la page.
  let minuterie = 0, attente = 15;
  const finie = () => copie.sim === 1 && copie.tout === 1;
  const reprendre = () => { Promise.resolve(sw.getRegistration && sw.getRegistration()).then(r => r ? precache().then(etat) : installer()).catch(() => {}); };
  const veiller = () => {
    clearTimeout(minuterie);
    if (finie() || copie.plein) return;
    minuterie = setTimeout(() => {
      if (copie.cours) etat(); else if (navigator.onLine !== false) { attente = Math.min(2 * attente, 300); reprendre(); }
      veiller();
    }, 1000 * (copie.cours ? 60 : attente));
  };
  const suivre = d => {
    const { sim, tout } = copie;
    if (majCopie(d)) etat();
    if (copie.sim > sim || copie.tout > tout) attente = 15;   // elle avance
    veiller();
  };
  installer();
  precache();
  window.addEventListener('online', reprendre);
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !copie.cours && !finie()) reprendre(); });
  sw.addEventListener('message', e => suivre(e.data || {}));
  if (!controleAuDepart) majCopie({ type: 'SIMULATEUR_ETAT', prets: 0, total: 1 });
  etat(); veiller();
}
// Parts gardées sur l'appareil, de 0 à 1, dites par le service worker (sw.js) : le simulateur, puis toute la formation.
// null : pas de réponse (application Android : tout y est déjà ; navigation privée).
// cours : des fichiers descendent ; plein : la copie s'est arrêtée parce que la place manque.
const copie = { sim: null, tout: null, cours: true, plein: false };
// Rend vrai s'il faut redemander l'état du simulateur.
function majCopie(d) {
  if (!d.total || (d.type !== 'SIMULATEUR_ETAT' && d.type !== 'PRECACHE_ETAT')) return false;
  const avant = copie.sim, tout = d.type === 'PRECACHE_ETAT';
  copie[tout ? 'tout' : 'sim'] = d.prets / d.total;
  copie.cours = d.enCours !== false;
  if (tout || copie.cours) copie.plein = !!d.plein;
  if (avant !== null && avant < 1 && copie.sim === 1) ui.toast(t('hr_pret'));   // la copie vient de finir
  remplirCopie();
  return tout && copie.sim !== 1;
}
// Fenêtre Scénarios : une ligne dit si on peut descendre sous terre avec le simulateur
function remplirCopie() {
  const { sim, tout, cours, plein } = copie, dire = (k, x) => t(k).replace('{p}', Math.floor(100 * x) + (lang() === 'en' ? '%' : ' %'));
  $('menu-reseau').textContent = sim === null ? '' : sim < 1 ? dire(plein ? 'hr_plein' : cours ? 'hr_encours' : 'hr_arret', sim)
    : t('hr_pret') + (tout !== null && tout < 1 ? ' ' + dire(plein ? 'hr_reste_plein' : 'hr_reste', tout) : '');
}

// ---------- pannes et interruptions ----------
// Textes de ce bloc, en FR et en EN (js/i18n.js appartient au module des textes).
const AVIS = {
  contexte: ['⚠️ Affichage interrompu par l’appareil. Reprise automatique…', '⚠️ Display interrupted by the device. Resuming…'],
  personnage: ['⚠️ Le personnage n’a pas pu être chargé. Le scénario 6 ne sera pas noté.', '⚠️ The worker could not be loaded. Scenario 6 will not be scored.'],
  demarrage: ['🛑 Le simulateur n’a pas pu démarrer.', '🛑 The simulator could not start.'],
  reessayer: ['Réessayer', 'Try again'],
};
const avis = k => AVIS[k][lang() === 'en' ? 1 : 0];
// Garde du démarrage (script classique de index.html) : messages de panne, « Réessayer », retour.
const garde = window.simGarde || null;
// La boucle tourne s'il n'y a aucune raison de l'arrêter : essai automatique, page cachée, contexte WebGL perdu.
// relancer() est posée par demarrer() quand la boucle existe.
const arrets = new Set();
let relancer = () => {};
// Le son suit l'image : sans la boucle, les sons gardent leur dernière consigne (moteur, klaxon).
const sonSelonImage = () => sons.pause(arrets.has('cachee') || arrets.has('contexte'));   // sons.js : contexte audio endormi, puis repris
// Contexte WebGL perdu (mémoire graphique pleine, pilote relancé) : la logique s'arrête avec l'image, on le dit.
canvas.addEventListener('webglcontextlost', e => {
  e.preventDefault();   // sans cela, le navigateur ne rend jamais le contexte
  arrets.add('contexte'); relancer(); sonSelonImage();
  if (garde) garde.avis(avis('contexte'), lang() === 'en'); else ui.toast(avis('contexte'));
});
// Contexte rendu : three.js renvoie géométries et textures. L'éclairage d'ambiance est une image calculée
// sur le processeur graphique : elle est perdue, on la refait (sinon la scène reste sombre).
canvas.addEventListener('webglcontextrestored', () => {
  const p = new THREE.PMREMGenerator(renderer);
  scene.environment = p.fromScene(new RoomEnvironment(), 0.04).texture;   // l'ancienne appartenait au contexte perdu
  p.dispose();
  renderer.shadowMap.needsUpdate = true;
  if (garde) garde.fin();
  arrets.delete('contexte'); relancer(); sonSelonImage();
});
// Page cachée (autre application, écran éteint) : boucle et son arrêtés. Au retour, l'horloge repart
// de zéro (relancer) : pas de saut de la machine.
document.addEventListener('visibilitychange', () => {
  if (document.hidden) arrets.add('cachee'); else arrets.delete('cachee');
  relancer(); sonSelonImage();
});

// ---------- personne près de la machine (manuel 11.6 et 11.6.4.4) ----------
// Exposée : dans la zone du mât (3,4 m du pivot) ou à moins de 1,5 m du châssis.
const ZONE_MAT = 3.4, PRES_CHASSIS = 1.5, DELAI_REACTION = 2;
const GABARIT = { x0: -1.56, x1: 1.56, z: 0.80 };   // emprise du châssis au sol, repère de la machine (chenilles et stabilisateurs)
function exposition(p, rayon = ZONE_MAT) {
  const piv = rb.axePivot(new THREE.Vector3());
  const l = rb.racine.worldToLocal(new THREE.Vector3(p.x, 0, p.z));
  const dx = Math.max(GABARIT.x0 - l.x, 0, l.x - GABARIT.x1), dz = Math.max(Math.abs(l.z) - GABARIT.z, 0);
  return { mat: Math.hypot(p.x - piv.x, p.z - piv.z) < rayon, chassis: Math.hypot(dx, dz) < PRES_CHASSIS };
}
// Ce que l'opérateur commande : on juge son geste, pas le mouvement qui finit de s'amortir.
const manettes = () => { const a = R.js1, b = R.js3; return !!(a.x || a.y || a.tw || b.x || b.y || b.tw || R.js2); };
const levierTenu = () => sys.hydrauliqueLocal && Object.values(levTenu).some(Boolean);
const commandeMat = () => (sys.actif && ['DIRECT', 'LINEAIRE', 'STABS'].includes(sys.mode) && manettes()) || levierTenu();   // mât, grappin, stabilisateurs
const commandeDonnee = () => (sys.actif && sys.mode !== 'VEILLE' && manettes()) || levierTenu();                              // toute commande traitée
// ce qui fait bouger le mât lui-même (pas les stabilisateurs) : manettes en DIRECT ou LINÉAIRE, trajectoire tenue, levier manuel
const commandeBras = () => (sys.actif && ['DIRECT', 'LINEAIRE'].includes(sys.mode) && manettes()) || (!!sys.traj && manettes()) || levierTenu();
const chenillesTournent = () => sys.roule && Math.abs(rb.chenilles.g) + Math.abs(rb.chenilles.d) > 0.04;

// Scénario 6 : où la personne s'arrête, à côté de la machine et dans la zone du mât (calculé par rapport au pivot)
function destinationIntrus() {
  const piv = rb.racine.worldToLocal(rb.axePivot(new THREE.Vector3()));
  const cote = Math.sign(rb.racine.worldToLocal(new THREE.Vector3(REPOS.x, 0, REPOS.z)).z) || 1;
  const p = rb.racine.localToWorld(new THREE.Vector3(piv.x + 1.21, 0, cote * 2.0));   // entre la machine et la barrière de l'opérateur
  return { x: p.x, z: p.z };
}
// La personne dans la zone : l'opérateur a 2 s pour s'arrêter, à son entrée ou au début d'un essai relancé pendant qu'elle en sort.
// Trop tard, c'est une faute (f_reaction) et il a encore 2 s : une erreur, une faute. S'il continue, ou s'il recommande le mât
// après s'être arrêté, c'est une autre faute (f_personne).
function graceIntrus() {
  const w = travailleur, i = intrus;
  if (w && w.rentre) return w.rentre.t <= DELAI_REACTION;
  return !!i && !!i.tEntree && (i.t - i.tEntree <= DELAI_REACTION || (!!i.tard && i.t - i.tard <= DELAI_REACTION));
}
function majIntrus(dt) {
  if (!travailleur) return;
  const w = travailleur;
  // essai relancé : elle rentre d'abord à sa place en marchant (rien ne saute), puis elle peut entrer de nouveau
  if (w.rentre) { w.rentre.t += dt; if (w.rentrer(REPOS, REPOS.cap, dt)) w.rentre = null; }
  if (!intrus) return;
  intrus.rentre = !!w.rentre && exposition(w.position).mat;   // 🆘 : attendre qu'elle soit sortie
  if (w.rentre) return;
  intrus.t += dt;
  // la personne arrive après l'étape « lever la tige », machine à son poste : pas pendant la saisie dans le bac. Elle entre
  // pendant que le mât bouge (1,5 s de commande) : un apprenant qui lit, manettes lâchées, n'a encore rien arrêté.
  const posteFait = !evalu.etapes.some((e, i) => e.poste && !evalu.etat[i]);
  const iLever = evalu.etapes.findIndex(e => e.k === 'st_lever'), leve = iLever >= 0 && !!evalu.etat[iLever];
  if (intrus.etat === 'attend' && posteFait && leve && rb.tigeTenue && commandeBras()) {
    intrus.tArme = (intrus.tArme || 0) + dt;
    if (intrus.tArme > 1.5) { intrus.etat = 'entre'; intrus.cible = destinationIntrus(); }
  }
  if (intrus.etat === 'entre' && w.allerVers(intrus.cible, dt)) { intrus.etat = 'dans'; intrus.tDans = 0; }
  if (intrus.etat === 'dans') { intrus.tDans += dt; if (intrus.tDans > 5 && ctx.f.arretPersonne) intrus.etat = 'sort'; }
  if (intrus.etat === 'sort' && w.allerVers(REPOS, dt)) intrus.etat = 'parti';
  // la zone du scénario est celle du mât (3,4 m du pivot) : c'est elle que l'opérateur surveille, machine sur ses stabilisateurs.
  // Elle est lue après le pas de la personne : le délai de réaction part de l'image où elle entre.
  const zone = exposition(w.position).mat;
  intrus.dansZone = zone;
  if (zone && !intrus.tEntree) {
    intrus.tEntree = intrus.t;
    if (!commandeDonnee()) ui.toast(t('t_personne_arrete'));   // déjà à l'arrêt quand elle entre : on le dit, l'étape ne se coche pas en silence
  }
  // réaction : plus aucune commande en moins de 2 s (manettes au neutre ou arrêt déclenché)
  if (intrus.tEntree && !ctx.f.arretPersonne) {
    if (!commandeDonnee()) ctx.f.arretPersonne = true;
    else if (intrus.t - intrus.tEntree > DELAI_REACTION) { bus.faute('f_reaction'); ctx.f.arretPersonne = true; intrus.tard = intrus.t; }
  }
  if (intrus.tard && !commandeDonnee()) intrus.tard = 0;   // manettes lâchées : le prochain geste est une nouvelle commande
  // la personne est ressortie : l'opérateur peut reprendre
  if (intrus.tEntree && !zone) ctx.f.personneSortie = true;
}

// ---------- boucle ----------
let sonHydro = null;
function boucle(dt, els) {
  logique(dt);
  // voyant d'état : vert dès que la télécommande est allumée (6.2), rouge pendant un arrêt
  const voy = !R.cle || !sys.teleOn ? '' : (sys.arret || sys.auActif ? 'rouge' : 'vert');
  dessinerTelecommande(els, { voyant: voy, mode: sys.mode, actif: sys.actif });
  if (tele3d) tele3d.maj({ voyant: voy, tCommencer: sys.tCommencer });   // la télécommande 3D du poste suit les mêmes gestes
  majCamera(dt);
  controls.update();
  if (tactile) tactile.maj({ vueTele: modeVue === 'tele' && !teleRouverte });   // après la caméra : boutons de torsion (télécommande à l'écran repliée)
  if (reperes) reperes.afficher();
  redim();
  rb.afficher();   // vérins, chaînes porte-câbles et boyaux : une fois par image
  suivreCorps();   // petits corps versés dans le mesh de leur porteur (allege.js) : leurs sommets suivent
  qualite.avantRendu(dt);   // niveau de qualité, ombres redessinées si une pièce a bougé, temps d'image (descente automatique)
  renderer.render(scene, camera);
}
// Ce que la foreuse fait de la tige présentée : messages à l'opérateur et étapes du scénario
function evenementForeuse(ev) {
  if (ev === 'aide') { const a = foreuse.aide; ui.toast('👉 ' + t(a.k).replace('{v}', a.v)); return; }
  if (ev === 'approche') ui.toast(t('t_tete_vient'));
  else if (ev === 'prise') ui.toast(t('t_tete_tient'));
  else if (ev === 'perdue') ui.toast(t('t_tete_perdue'));
  else if (ev === 'arrachee') bus.faute('f_arrache');
  else if (ev === 'descente') ui.toast(t('t_foreuse_prend'));
  // remontée : la tête présente une tige, puis la lâche dans le grappin ; plus de tige dans le trou
  else if (ev === 'offerte') ui.toast(t('t_tete_offre'));
  else if (ev === 'liberee') ui.toast(t('t_tete_lache'));
  else if (ev === 'remontee_fin') ui.toast(t('t_remontee_fin'));
  bus.evt(ev);
}
function logique(dt) {
  const gp = lireEntrees();
  $('manette-jeu').textContent = gp ? '🎮 ' + t('t_manette_ok') : '';
  const lev = leviersCmd();
  sys.pas(dt, lev);
  const ev = rb.majTiges(dt, foreuse, !sys.foreuseArretee);
  sys.evenementsMachine();   // tige tombée ou posée pendant ce pas
  if (ev) evenementForeuse(ev);
  majIntrus(dt);
  majMarche(dt);
  // personne exposée : aucune commande du mât si elle est dans sa zone, aucun roulage si elle est près du châssis.
  if (travailleur) {
    const exp = exposition(travailleur.position);
    if ((exp.mat && commandeMat() && !graceIntrus()) || (exp.chassis && chenillesTournent())) bus.faute('f_personne');
  }
  // l'opérateur lui-même : jamais dans l'enveloppe du mât commandé (son corps, operateur.js), ni près du châssis qui roule (11.6.4.4)
  const eo = exposition(OP.pos, ENV.rayon + ENV.corps);
  if ((eo.mat && commandeBras()) || (eo.chassis && chenillesTournent())) bus.faute('f_op_zone');
  surveillerRoulage(dt);
  surveillerPlace();
  if (travailleur) travailleur.maj(dt);
  evalu.pas();
  if (reperes) reperes.pas();   // repère « quoi faire » : geste ignoré, 12 s sans progrès, cause changée
  // feux
  const a = sys.voyantAmbre(), eclat = sys.gyro && Math.sin(sys.temps * 9) > 0 ? 1 : 0;
  allumer('ambre', a * 2.5 + eclat * 3, 0.03 + a * 4 + eclat * 4);
  const sousTension = sys.hmiPret && sys.radioOk;   // feux commandés par radio : sans lien avec la télécommande, ils s'éteignent
  allumer('grappin', sousTension && R.mat === 'bas' ? 26 : 0);
  allumer('av', sousTension && (R.trav === 'haut' || R.mat === 'haut') ? 30 : 0);
  allumer('ar', sousTension && R.trav === 'bas' ? 30 : 0);
  // sons
  sons.maj(etatSons(), dt);
  // affichages
  if ((ui.tAff = (ui.tAff || 0) + dt) > 0.12) {
    ui.tAff = 0;
    $('ecran').innerHTML = sys.ecran();
    if (!$('panneau').hidden) { $('hmi').innerHTML = sys.hmi(); majBoutonsIHM(); majAlarmes(); majDiag(); majEtal(); majConnexion(); majTraj(); }
    $('pn-commut').classList.toggle('distance', sys.distance);
    $('pn-arret').classList.toggle('enfonce', sys.auPanneau);
    $('pn-arret-chassis').classList.toggle('enfonce', sys.auChassis);
    $('lev-arret').classList.toggle('enfonce', sys.auLeviers);
    etiquettesManettes();
    const bi = $('b-incliner'), ki = R.incline ? 'redresser' : 'incliner';
    if (bi.dataset.t !== ki) { bi.dataset.t = ki; bi.textContent = t(ki); }
    bi.classList.toggle('actif', R.incline);
    if ((ui.tPostes = (ui.tPostes || 0) + 1) % 2 === 0 && !$('deplacer').hidden) remplirPostes();   // 4 fois par seconde
    if (evalu.sc && !evalu.sc.libre && !evalu.fini) $('m-temps').textContent = fmt(evalu.duree);
  }
}
const fmt = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

// Inscriptions des manettes selon le mode (blanc = direct, orange = linéaire, jaune = trajectoire)
function etiquettesManettes() {
  const m = sys.mode, L = m === 'LINEAIRE', D = m === 'DEPLENT', S = m === 'STABS';
  const traj = R.traj && (L || m === 'DIRECT');
  // la clé du texte reste dans data-t : au changement de langue, appliquer() retraduit l'inscription du mode en cours
  const set = (sel, k) => { const el = document.querySelector(sel); if (el && el.dataset.t !== k) { el.dataset.t = k; el.textContent = t(k); } };
  set('#js1 .h', L ? 'js1_h_l' : D ? 'js1_h_r' : S ? 'js1_h_s' : 'js1_h');
  set('#js1 .bas', L ? 'js1_b_l' : D ? 'js1_b_r' : S ? 'js1_b_s' : 'js1_b');
  // en mode ralenti, gauche et droite ne commandent rien (tableau du manuel, page 22)
  set('#js1 .g', L ? 'js1_g_l' : D ? 'rien' : S ? 'js1_g_s' : 'js1_g'); set('#js1 .d', L ? 'js1_d_l' : D ? 'rien' : S ? 'js1_d_s' : 'js1_d');
  set('#js3 .h', D ? 'js3_h_r' : S ? 'js3_h_s' : 'js3_h'); set('#js3 .bas', D ? 'js3_b_r' : S ? 'js3_b_s' : 'js3_b');
  // en STABS, la manette droite ne sert pas de gauche à droite (tableau « stabilisateurs » du manuel)
  set('#js3 .g', traj ? 'js3_g_t' : L ? 'js3_g_l' : S || D ? 'rien' : 'js3_g'); set('#js3 .d', traj ? 'js3_d_t' : L ? 'js3_d_l' : S || D ? 'rien' : 'js3_d');
  // palette : grappin ; en mode ralenti, la machine avance ou recule ; en STABS, les 4 stabilisateurs
  set('#js2 .ph', S ? 'js2_h_s' : D ? 'js2_h_r' : 'ouvrir'); set('#js2 .pb', S ? 'js2_b_s' : D ? 'js2_b_r' : 'fermer');
  // torsion : inclinaison (JS1) et rotation (JS3) du grappin ; en mode ralenti, JS3 fait virer la machine
  set('#js1 [data-s="-1"] small', D || S ? 'rien' : 'tw1_g'); set('#js1 [data-s="1"] small', D || S ? 'rien' : 'tw1_d');
  set('#js3 [data-s="-1"] small', S ? 'rien' : D ? 'tw3_g_r' : 'tw3_g'); set('#js3 [data-s="1"] small', S ? 'rien' : D ? 'tw3_d_r' : 'tw3_d');
  const tele = document.getElementById('tele');
  tele.dataset.mode = m; tele.dataset.traj = traj ? '1' : '';   // TRAJ tenu : étiquettes jaunes de la manette droite
  tele.dataset.config = sys.config ? '1' : '';   // écran court (petit écran) : le point choisi reste visible pendant le réglage
  // état des commandes du panneau et des leviers pour les lecteurs d'écran
  const presse = (id, v) => { const el = $(id), s = String(!!v); if (el.getAttribute('aria-pressed') !== s) el.setAttribute('aria-pressed', s); };
  presse('pn-commut', sys.distance); presse('pn-arret', sys.auPanneau); presse('pn-arret-chassis', sys.auChassis); presse('lev-arret', sys.auLeviers);
}

// ---------- caméras ----------
let modeVue = 'op';
// Poste de l'opérateur : du côté opposé à la foreuse, hors de la zone du mât (3,4 m du pivot). Il voit le bac et le mât de la foreuse.
// Le trépied de la télécommande est devant lui, hors de portée de la tige tenue (11.6.4.4) : l'avant de la télécommande est à 3,65 m du pivot.
const OP = { pos: new THREE.Vector3(-3.41, 1.66, 3.70), dir: new THREE.Vector3() };
OP.dir.set(-0.45 - OP.pos.x, 0, -0.9 - OP.pos.z).normalize();
const POSTE = OP.pos.clone().addScaledVector(OP.dir, ENV.avPoste).setY(0);   // mis à jour par placerPoste() : l'opérateur peut se déplacer
const FACE_POSTE = new THREE.Vector3(0.87, 0, -0.494);   // sens du regard de l'opérateur derrière la télécommande, dans le modèle au repos
const REPOS = { x: 4.6, z: 2.3, cap: -Math.PI / 2 };   // place du travailleur hors de la zone, tourné vers la machine
// Vue télécommande : la télécommande à l'écran (#tele) se replie, la 3D sert d'interface. Un bouton la rouvre.
let teleRouverte = false;
function majRepli() {
  const tele = $('tele'), repli = modeVue === 'tele' && !teleRouverte;
  $('app').classList.toggle('vue-tele', modeVue === 'tele'); $('app').classList.toggle('vue-op', modeVue === 'op');
  if (repli && tele.classList.contains('ouvert')) { tele.classList.remove('ouvert'); $('b-tiroir').setAttribute('aria-expanded', 'false'); }
  tele.classList.toggle('replie', repli);
  const b = $('b-rouvrir'), k = repli ? 'tele_rouvrir' : 'tele_replier';
  if (b.dataset.t !== k) { b.dataset.t = k; b.textContent = t(k); }
  b.setAttribute('aria-expanded', String(!repli));
}
function vue(m) {
  if (m === 'tele' && modeVue !== 'tele') teleRouverte = false;
  modeVue = m;
  majRepli();
  $('btn-vue').textContent = t(m === 'op' ? 'vue_op' : m === 'tele' ? 'vue_tele' : m === 'libre' ? 'vue_orbite' : 'vue_grappin');
  const op = m === 'op' || m === 'tele';
  // vue opérateur : il reste à son poste et tourne la tête (molette = jumelles)
  controls.enableZoom = !op; controls.enablePan = m === 'libre';
  controls.minDistance = op ? 0.02 : 0.8; controls.maxDistance = op ? 0.02 : 14;
  controls.minPolarAngle = m === 'tele' ? Math.PI * 0.08 : op ? Math.PI * 0.22 : 0; controls.maxPolarAngle = op ? Math.PI * 0.72 : Math.PI * 0.495;
  controls.rotateSpeed = op ? -0.3 : 0.9;
  camera.fov = 55; camera.updateProjectionMatrix();
  if (op) { camera.position.copy(OP.pos); controls.target.copy(OP.pos).addScaledVector(OP.dir, 0.02).add(new THREE.Vector3(0, -0.0016, 0)); }
  if (m === 'op') cadrerOperateur();
  if (m === 'tele') viserTelecommande();
  if (m === 'libre') { camera.position.set(3.3, 2.9, 3.7); controls.target.set(-0.7, 1.1, -0.7); }
  controls.update();
}
// Partie visible du canevas : sous la barre du haut et, au petit écran, au-dessus de la télécommande posée sur la vue (#tele).
// Fractions de la hauteur, depuis le haut. aspect : celui du canevas entier.
function bandeVisible() {
  const rc = canvas.getBoundingClientRect(), rt = $('tele').getBoundingClientRect();
  const h = Math.max(1, rc.height), haut = 0.14, bas = Math.min(1, Math.max(haut + 0.3, (rt.top - rc.top) / h));
  return { haut, bas, aspect: Math.max(0.2, rc.width / h) };
}
// Vue opérateur sur un écran en hauteur (téléphone, tablette) : le champ s'élargit pour garder le grappin, le bac et le
// mât de la foreuse (55° en hauteur sur ordinateur, jusqu'à 75° en portrait). Au petit écran, le regard de départ est
// au milieu de la partie que la télécommande ne couvre pas. L'écran en largeur ne change pas.
function cadrerOperateur() {
  const b = bandeVisible(); if (b.aspect >= 1) return;
  camera.fov = Math.min(75, 2 * Math.atan(Math.tan(27.5 * Math.PI / 180) / b.aspect) * 180 / Math.PI); camera.updateProjectionMatrix();
  controls.rotateSpeed = -0.3 * camera.fov / 55;
  if (!ui.compact.matches) return;
  const T = Math.tan(camera.fov / 2 * Math.PI / 180), yc = 1 - (b.haut + b.bas);
  const e0 = Math.atan2(-0.0016, 0.02), a = e0 - Math.atan(yc * T);   // regard de départ (un peu baissé), placé à yc
  const dir = OP.dir.clone().multiplyScalar(Math.cos(a)).add(new THREE.Vector3(0, Math.sin(a), 0));
  controls.target.copy(OP.pos).addScaledVector(dir, 0.02);
}
// Vue télécommande : l'opérateur reste à son poste et baisse les yeux sur la télécommande posée devant lui.
// Champ resserré pour qu'elle remplisse la partie de la vue que la télécommande à l'écran (#tele) ne couvre pas.
let pointsTele = null;
function viserTelecommande() {
  if (!pointsTele) {   // coins des boîtes des pièces de la télécommande (elle ne bouge pas : calculés une fois)
    let u = null; rb.poste.traverse(o => { if (!u && o.userData && o.userData.id === 'acc-remote-unit') u = o; });
    if (!u) return;
    u.updateWorldMatrix(true, true); pointsTele = [];
    u.traverse(o => {
      if (!o.isMesh) return;
      if (!o.geometry.boundingBox) o.geometry.computeBoundingBox();
      const { min, max } = o.geometry.boundingBox;
      for (let k = 0; k < 8; k++) pointsTele.push(new THREE.Vector3(k & 1 ? max.x : min.x, k & 2 ? max.y : min.y, k & 4 ? max.z : min.z).applyMatrix4(o.matrixWorld));
    });
  }
  // repère du regard vers le centre de la télécommande, étendue vue en tangentes
  const c = new THREE.Vector3(); pointsTele.forEach(q => c.add(q)); c.divideScalar(pointsTele.length);
  const f = c.clone().sub(OP.pos).normalize(), r = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0, 1, 0)).normalize(), u = new THREE.Vector3().crossVectors(r, f);
  let xm = 0, y0 = Infinity, y1 = -Infinity;
  for (const q of pointsTele) { const v = q.clone().sub(OP.pos), z = v.dot(f); xm = Math.max(xm, Math.abs(v.dot(r) / z)); const y = v.dot(u) / z; y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  // partie visible du canevas : sous la barre du haut, au-dessus de la télécommande à l'écran (#tele)
  const rc = canvas.getBoundingClientRect(), rt = $('tele').getBoundingClientRect();
  // écran en portrait (téléphone) : la largeur se règle sur les commandes, pas sur l'arceau ; les commandes 3D sont plus grandes au doigt
  if (rc.width < rc.height && tactile && tactile.meshes.length) {
    xm = 0;
    for (const c of Object.values(tactile.cmd)) for (let k = 0; k < 8; k++) {
      const { min, max } = c.boite, v = new THREE.Vector3(k & 1 ? max.x : min.x, k & 2 ? max.y : min.y, k & 4 ? max.z : min.z).sub(OP.pos);
      xm = Math.max(xm, 1.06 * Math.abs(v.dot(r) / v.dot(f)));
    }
  }
  const h = Math.max(1, rc.height), haut = 0.14, bas = Math.min(1, Math.max(haut + 0.3, (rt.top - rc.top) / h));
  const vis = bas - haut, aspect = Math.max(0.2, rc.width / h);
  // la télécommande entière dans 90 % de la largeur et 92 % de la partie visible
  const tanV = Math.max(xm / (0.9 * aspect), (y1 - y0) / (1.84 * vis));
  camera.fov = Math.min(72, Math.max(18, 2 * Math.atan(tanV) * 180 / Math.PI)); camera.updateProjectionMatrix();
  controls.rotateSpeed = -0.3 * camera.fov / 55;
  // milieu de la télécommande au milieu de la partie visible : on baisse (ou lève) le regard d'autant
  const T = Math.tan(camera.fov / 2 * Math.PI / 180), yc = 1 - (haut + bas);
  const a = Math.atan((y0 + y1) / 2) - Math.atan(yc * T);   // angle à ajouter vers le haut
  const dir = f.clone().multiplyScalar(Math.cos(a)).addScaledVector(u, Math.sin(a)).normalize();
  controls.target.copy(OP.pos).addScaledVector(dir, 0.02);
}
canvas.addEventListener('wheel', e => {
  if (modeVue !== 'op' && modeVue !== 'tele') return;
  e.preventDefault();
  camera.fov = Math.max(18, Math.min(60, camera.fov + Math.sign(e.deltaY) * 4)); camera.updateProjectionMatrix();
  controls.rotateSpeed = -0.3 * camera.fov / 55;
}, { passive: false });
const dirFrontale = new THREE.Vector3();
function majCamera(dt) {
  // Regard baissé sur la télécommande (à 0,8 m) : l'œil s'habitue, la lampe frontale n'éblouit pas la télécommande noire.
  // Regard vers la machine (vue opérateur par défaut) : lampe entière.
  if (modeVue === 'op' || modeVue === 'tele') {
    camera.getWorldDirection(dirFrontale);
    const k = THREE.MathUtils.smoothstep(-dirFrontale.y, Math.sin(25 * Math.PI / 180), Math.sin(40 * Math.PI / 180));
    frontale.intensity = 14 * (1 - 0.7 * k);
  } else frontale.intensity = 14;
  if (modeVue === 'grappin') {
    const g = rb.pointSerrage(new THREE.Vector3());
    // écran en hauteur : la caméra se décale moins de côté ; au petit écran, le grappin au milieu de la partie visible
    const lat = Math.min(1, camera.aspect), cible = g.clone();
    if (ui.compact.matches) {
      const b = bandeVisible(), T = Math.tan(camera.fov / 2 * Math.PI / 180);
      cible.y -= (1 - (b.haut + b.bas)) * T * camera.position.distanceTo(g);
    }
    controls.target.lerp(cible, Math.min(1, dt * 4));
    const piv = rb.axePivot(new THREE.Vector3());
    const dir = new THREE.Vector3(g.x - piv.x, 0, g.z - piv.z).normalize();
    const want = g.clone().addScaledVector(dir, -1.2).add(new THREE.Vector3(dir.z * lat, 0.7, -dir.x * lat));
    camera.position.lerp(want, Math.min(1, dt * 2));
  }
}
let lw = 0, lh = 0;
function redim() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (w !== lw || h !== lh) { lw = w; lh = h; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); if (modeVue === 'tele' || modeVue === 'op') vue(modeVue); }
}

// ---------- sons (sons.js : ambiance synthétisée, aucun fichier son) ----------
const sons = creerSons(); sons.auPremierGeste(); sons.bouton($('btn-son'));
queueMicrotask(() => { if (window.SIM) window.SIM.sons = sons; });   // essais et console : SIM.sons.volume(0.5), SIM.sons.muet(true), SIM.sons.pause(true)
// Ce que les sons lisent de la simulation à chaque pas de logique. Un seul objet, réutilisé.
const ES = { hyd: false, groupe: true, v: {}, mach: 1, tenue: false, verins: null, chenilles: null, klaxon: false, foreuse: { etat: '', s: 0 },
  ecoute: { x: 0, y: 0, z: 0, dx: 1, dz: 0 },
  // sources : châssis du RodBot, pince, tête de la foreuse, groupe de puissance de la foreuse (sous son capot)
  pos: { machine: [0, 0, 0], pince: [0, 0, 0], foreuse: [0, 0, 0], groupe: [FOREUSE.chassis.x1 - 0.95, 1.2, (FOREUSE.chassis.z0 + FOREUSE.chassis.z1) / 2] } };
const _son = new THREE.Vector3();
function etatSons() {
  const e = ES, m = camera.matrixWorld.elements, p = e.pos;
  e.hyd = sys.actif || sys.hydrauliqueLocal; e.groupe = !sys.foreuseArretee;
  for (const k in VITESSES) e.v[k] = rb.v[k] / VITESSES[k];
  e.mach = rb.mach; e.tenue = !!rb.tigeTenue; e.verins = rb.verins; e.chenilles = rb.chenilles; e.klaxon = !!sys.klaxonActif;
  e.foreuse.etat = foreuse.etat; e.foreuse.s = foreuse.sTete;
  e.ecoute.x = m[12]; e.ecoute.y = m[13]; e.ecoute.z = m[14]; e.ecoute.dx = m[0]; e.ecoute.dz = m[2];
  rb.racine.position.toArray(p.machine); p.machine[1] += 0.8;
  rb.pointSerrage(_son).toArray(p.pince);
  _son.copy(foreuse.origine).addScaledVector(foreuse.u, foreuse.sTete).toArray(p.foreuse);
  return e;
}

// ---------- leviers manuels (commande LOCAL) ----------
const LEVIERS = [['slew', 'lev_slew'], ['epaule', 'lev_epaule'], ['tele', 'lev_tele'], ['poignet', 'lev_poignet'], ['rot', 'lev_rot'], ['incl', 'lev_incl'], ['mach', 'lev_mach']];   // clés de texte (i18n.js)
const levTenu = {};
function leviersCmd() {
  const j = {}; let any = false, mach = 0;
  for (const [k] of LEVIERS) { const v = levTenu[k] || 0; if (!v) continue; any = true; if (k === 'mach') mach = v; else j[k] = v * VITESSES[k] * 0.6; }
  if (!any) return null;
  for (const [k] of LEVIERS) if (levTenu[k] && !sys.levier(k, levTenu[k])) return null;
  return { j, mach };
}

// ---------- interface ----------
function initUI() {
  brancherMessages(m => ui.toast(m));
  $('btn-langue').onclick = () => {
    setLang(lang() === 'en' ? 'fr' : 'en'); vue(modeVue);
    // les messages et la dernière phrase de la consigne restaient dans l'ancienne langue ; la réponse de 🆘 encore à l'écran est redite
    const aide = $('toasts').querySelector('.quoi:not(.fin)'); ui.viderToasts(); $('m-dernier').textContent = ''; dpMsg = null;
    if (aide) ui.toast(messageQuoi(), 'quoi');
    if (evalu.sc) ui.mission(evalu.sc, evalu, true);
    remplirMenu(); remplirAide(); remplirGuide(); ui.majLeviers(); remplirPostes();
    if (ihm.page === 'reglages') remplirReglages(); else if (ihm.page === 'alarmes') remplirAlarmes(); else if (ihm.page === 'diag') remplirDiag(); else if (ihm.page === 'traj') remplirTraj();
    else if (ihm.page === 'etal') remplirEtal(); else if (ihm.page === 'connexion') { const n = $('cx-nom'); if (n) cx.nom = n.value; remplirConnexion(); }
    majBoutonsIHM();
    if (!$('resultat').hidden && ui.dernierResultat) ui.resultat(...ui.dernierResultat);
  };
  $('btn-vue').onclick = () => vue(modeVue === 'op' ? 'tele' : modeVue === 'tele' ? 'grappin' : modeVue === 'grappin' ? 'libre' : 'op');
  // outils : sous 1280 px de large, rangés sous le bouton Menu de la barre
  const outils = $('outils'), btnOutils = $('btn-outils');
  const fermerOutils = () => { outils.classList.remove('ouvert'); btnOutils.setAttribute('aria-expanded', 'false'); };
  btnOutils.onclick = () => { const o = !outils.classList.contains('ouvert'); outils.classList.toggle('ouvert', o); btnOutils.setAttribute('aria-expanded', String(o)); };
  outils.addEventListener('click', e => { if (e.target.closest('button')) fermerOutils(); });
  document.addEventListener('pointerdown', e => { if (outils.classList.contains('ouvert') && !e.target.closest('#outils, #btn-outils')) fermerOutils(); }, true);
  // le panneau s'ouvre sur l'écran d'accueil de l'IHM ; « Paramètres système » montre la courbe des manettes (8.4),
  // puis, avec les flèches, la limite des consignes de valve (8.5)
  $('btn-panneau').onclick = () => { pageIHM(null); $('hmi').innerHTML = sys.hmi(); ui.fenetre('panneau'); };   // écran à jour dès l'ouverture
  $('hmi-reglages').onclick = () => pageIHM(ihm.page === 'reglages' ? null : 'reglages');
  $('hmi-alarmes').onclick = () => pageIHM(ihm.page === 'alarmes' ? null : 'alarmes');
  $('hmi-diag').onclick = () => pageIHM(ihm.page === 'diag' ? null : 'diag');   // écrans de diagnostic (7.1.6, section 9)
  $('hmi-etal').onclick = () => pageIHM(ihm.page === 'etal' ? null : 'etal');   // étalonnage (8.1, 8.2) : connexion requise
  $('hmi-connexion').onclick = () => pageIHM(ihm.page === 'connexion' ? null : 'connexion');   // connexion (7.1.5)
  $('hmi-traj').onclick = () => pageIHM(ihm.page === 'traj' ? null : 'traj');   // vue TRAJECTOIRE (7.1.8)
  // pavé numérique ouvert : les chiffres tapés au clavier vont au pavé, pas à la télécommande (1 à 5 = modes)
  $('hmi-param').addEventListener('keydown', e => {
    if (!reglage.pave || e.ctrlKey || e.metaKey || e.altKey) return;
    // le chiffre se lit à la touche physique (e.code) : sur un clavier AZERTY, la rangée du haut donne & é " ' sans Maj
    const ch = /^(?:Digit|Numpad)(\d)$/.exec(e.code);
    // Entrée sur une touche du pavé (atteinte avec Tab) : la touche elle-même s'active, comme un clic
    const cible = e.target && e.target.closest && e.target.closest('[data-touche]');
    if ((e.key === 'Enter' || e.key === ' ') && cible && cible.dataset.touche !== 'entree') return;
    const v = ch ? ch[1] : /^\d$/.test(e.key) ? e.key : { '.': 'point', ',': 'point', '-': 'signe', Backspace: 'retour', Delete: 'retour', Escape: 'annuler', Enter: 'entree' }[e.key];
    if (!v) return;
    e.preventDefault(); e.stopPropagation();
    if (!e.repeat || v === 'retour') touchePave(v, true);
  });
  $('btn-leviers').onclick = () => ui.fenetre('leviers');
  $('btn-deplacer').onclick = () => { remplirPostes(); ui.fenetre('deplacer'); };
  $('btn-menu').onclick = () => { remplirMenu(); ui.fenetre('menu'); };
  $('btn-aide').onclick = () => { remplirAide(); ui.fenetre('aide'); };
  // 🆘 Que faire ? : pourquoi la machine ne bouge pas, et la prochaine étape (en dépannage : le guide, sans la cause)
  // Le même bouton allume le repère : la commande à utiliser pulse, avec une étiquette courte (repere.js). Pas en dépannage ni en vérification.
  appui($('b-quoi'), () => {
    ui.toast(messageQuoi(), 'quoi');
    reperes.aide();
  });
  // vue télécommande : rouvrir ou replier la télécommande à l'écran
  appui($('b-rouvrir'), () => { teleRouverte = !teleRouverte; vue('tele'); });
  // panneau 24 V : les mots LOCAL et À DISTANCE se touchent aussi, pour aller vers cette position
  document.querySelector('#panneau .sel-g').onclick = () => { if (sys.distance) sys.commutateur(); };
  document.querySelector('#panneau .sel-d').onclick = () => { if (!sys.distance) sys.commutateur(); };
  $('lien-retour').addEventListener('click', e => {
    if (!scenarioNote() || e.ctrlKey || e.metaKey || e.shiftKey) return;   // nouvel onglet : le scénario reste ici
    e.preventDefault(); quitterScenario(() => { location.href = $('lien-retour').href; });
  });
  $('qt-continuer').onclick = () => ui.fenetre('quitter', false);
  $('qi-moi').onclick = () => { touche = Date.now(); progres.noterPersonne(); ui.fenetre('qui', false); debut(); };
  $('qi-autre').onclick = () => { touche = Date.now(); ui.fenetre('qui', false); nouvelOperateur(); if (debut()) ui.toast(t('res_efface')); };
  for (const e of ['pointerdown', 'keydown']) addEventListener(e, () => quiEstLa(), true);
  addEventListener('pageshow', e => { if (e.persisted) quiEstLa(true); });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) quiEstLa(true); });
  $('gd-zoom').onclick = () => agrandirGuide($('gd-zoom').getAttribute('aria-pressed') !== 'true');
  $('btn-qr').onclick = () => ui.fenetre('qr');   // code QR : ouvrir le simulateur sur une autre tablette
  $('btn-zone').onclick = () => { const v = $('btn-zone').getAttribute('aria-pressed') !== 'true'; $('btn-zone').classList.toggle('actif', v); $('btn-zone').setAttribute('aria-pressed', String(v)); majZone(); };
  document.querySelectorAll('[data-ferme]').forEach(b => b.onclick = () => ui.fenetre(b.dataset.ferme, false));
  $('m-plier').onclick = () => ui.plier(!$('mission').classList.contains('plie'));
  // panneau 24 V : à l'appui, comme la télécommande (un autre doigt peut tenir une commande)
  appui($('pn-commut'), () => sys.commutateur());
  appui($('pn-reset'), () => sys.rearmement());
  // arrêts d'urgence câblés (2.4) : un appui les enclenche ; tenus 1 s, ils se déverrouillent (on les tourne)
  const auCable = (id, quel, cle) => champignon($(id), {
    enfonce: () => sys[cle], enfoncer: () => { if (!sys[cle]) sys.auBouton(quel); }, deverrouiller: () => { if (sys[cle]) sys.auBouton(quel); },
  });
  auCable('pn-arret', 'panneau', 'auPanneau'); auCable('pn-arret-chassis', 'chassis', 'auChassis');
  auCable('lev-arret', 'leviers', 'auLeviers');   // quatrième arrêt d'urgence, près des leviers (manuel 2.4)
  // leviers manuels : tenus au doigt, à la souris (bouton gauche) ou au clavier (Espace ou Entrée tenus)
  $('lev-liste').innerHTML = LEVIERS.map(([k, n]) => `<div class="lev"><span data-t="${n}">${t(n)}</span><button data-lev="${k}" data-s="-1"><span aria-hidden="true">◀</span></button><button data-lev="${k}" data-s="1"><span aria-hidden="true">▶</span></button></div>`).join('');
  const relacher = [];
  document.querySelectorAll('[data-lev]').forEach(b => {
    let id = null;
    const on = () => { levTenu[b.dataset.lev] = +b.dataset.s; b.classList.add('appuye'); };
    const off = e => { if (id === null || (e && e.pointerId !== undefined && e.pointerId !== id)) return; id = null; levTenu[b.dataset.lev] = 0; b.classList.remove('appuye'); };
    b.addEventListener('pointerdown', e => {
      if ((e.pointerType === 'mouse' && e.button !== 0) || id !== null) return;
      e.preventDefault(); id = e.pointerId; try { b.setPointerCapture(e.pointerId); } catch (_) {} on();
    });
    b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); b.addEventListener('lostpointercapture', off);
    b.addEventListener('keydown', e => { if ((e.code === 'Space' || e.code === 'Enter') && !e.repeat) { e.preventDefault(); id = 'clavier'; on(); } });
    b.addEventListener('keyup', e => { if (e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); off(); } });
    b.addEventListener('blur', () => off());
    relacher.push(() => off());
  });
  ui.majLeviers();
  // fenêtre quittée, application en arrière-plan : aucun levier ne reste tenu
  const toutRelacher = () => relacher.forEach(f => f());
  addEventListener('blur', toutRelacher); addEventListener('pagehide', toutRelacher);
  document.addEventListener('visibilitychange', () => { if (document.hidden) toutRelacher(); });
  // Échap et Retour ferment le menu ou la fenêtre du dessus (puis le tiroir). Faux s'il n'y a rien à fermer.
  const fermerDessus = () => {
    if (outils.classList.contains('ouvert')) { fermerOutils(); btnOutils.focus(); return true; }
    const id = ui.pile[ui.pile.length - 1];
    if (id) {
      ui.fenetre(id, false);
      const b = ui.BOUTONS[id] && $(ui.BOUTONS[id]);
      if (b && b.offsetParent) b.focus(); else if (btnOutils.offsetParent) btnOutils.focus();
      return true;
    }
    const tele = $('tele'); if (!tele.classList.contains('ouvert')) return false;
    tele.classList.remove('ouvert'); $('b-tiroir').setAttribute('aria-expanded', 'false'); return true;
  };
  brancherRetour(fermerDessus);
  // « ? » ouvre l'aide
  addEventListener('keydown', e => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === 'Escape' && fermerDessus()) return;
    if (e.key === '?' && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName)) { remplirAide(); ui.fenetre('aide', true); }
    // P : se déplacer (même place en AZERTY ; libre à la télécommande). Pas pendant une saisie au pavé.
    if (e.code === 'KeyP' && !e.repeat && !/^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName) && !reglage.pave) {
      e.preventDefault();
      if ($('deplacer').hidden) remplirPostes();
      if (!ui.fenetre('deplacer')) { const b = $('btn-deplacer'); if (b.offsetParent) b.focus(); else if (btnOutils.offsetParent) btnOutils.focus(); }
    }
  });
  // clic droit sur la vue 3D : pas de menu du navigateur
  $('c3d').addEventListener('contextmenu', e => e.preventDefault());
  // Hauteur de la télécommande (--tele-h). Petit écran : elle est posée sur la vue et borne la consigne et les fenêtres.
  // Ailleurs : elle est sous la vue ; le panneau 24 V reste au-dessus d'elle (on s'en sert en même temps).
  // --au-haut : haut de l'arrêt d'urgence ; les messages s'arrêtent au-dessus (petit écran)
  const majTele = () => {
    const c = ui.compact.matches, st = document.documentElement.style;
    st.setProperty('--tele-h', Math.round($('tele').getBoundingClientRect().height) + 'px');
    // télécommande repliée (vue télécommande) : pas d'arrêt d'urgence à l'écran, les messages s'arrêtent au-dessus de la barre repliée
    const au = $('b-au').getBoundingClientRect(), haut = au.height ? au.top : $('tele').getBoundingClientRect().top;
    st.setProperty('--au-haut', (c ? Math.round(haut) : innerHeight) + 'px');
  };
  if (window.ResizeObserver) new ResizeObserver(majTele).observe($('tele'));
  addEventListener('resize', majTele);   // écran moins haut (barre d'adresse) : la télécommande bouge sans changer de taille
  $('tele').addEventListener('scroll', majTele, { passive: true });   // tiroir ouvert et défilé
  const changeDisposition = () => {
    majTele();
    if (!ui.compact.matches) return;
    // passage au petit écran (rotation, fenêtre réduite) : rien n'est perdu, seulement replié
    ui.plier(true);
    for (const id of ui.pile.slice(0, -1)) ui.fenetre(id, false);
  };
  if (ui.compact.addEventListener) ui.compact.addEventListener('change', changeDisposition); else if (ui.compact.addListener) ui.compact.addListener(changeDisposition);
  addEventListener('resize', () => ui.caser());   // rotation d'une tablette : les fenêtres ouvertes doivent encore tenir
  majTele();
  // zone du mât au sol : couleurs de sécurité, aucun mot
  zoneVis = zoneBalayage(); zoneVis.name = 'ZoneMat'; rb.racine.add(zoneVis); zoneVis.visible = false;
  marques = marquesPostes(); marques.name = 'PlacesOperateur'; scene.add(marques);
}
let zoneVis = null, marques = null;
// Zone du mât affichée : bouton « Zone du mât », ou pendant le choix d'une place et la marche
function majZone() {
  if (!zoneVis) return;
  const choix = !$('deplacer').hidden || !!marche;
  zoneVis.visible = $('btn-zone').getAttribute('aria-pressed') === 'true' || choix;
  if (marques) marques.visible = choix;
}

// ---------- se déplacer, télécommande en main (operateur.js) ----------
// L'opérateur marche vers une place sûre, hors de l'enveloppe de travail du mât, pour mieux voir la prise ou la livraison.
// Il porte le poste (trépied et télécommande) et le repose devant lui. Il s'arrête sur place si une commande est donnée.
let marche = null, dpMsg = null;
const CADRE = { galerie: GALERIE, cubex: FOREUSE.chassis, collet: { x: FOREUSE.x, z: FOREUSE.z }, console: { x: CONSOLE_POS[0], z: CONSOLE_POS[2] }, barrieres: BARRIERES };
function poseMachine() {
  rb.racine.updateMatrixWorld(true);
  const e = rb.racine.matrixWorld.elements;
  return { x: e[12], z: e[14], ry: Math.atan2(-e[2], e[0]) };
}
const pivotSol = () => { const p = rb.axePivot(new THREE.Vector3()); return { x: p.x, z: p.z }; };
const autresPersonnes = () => travailleur ? [{ x: travailleur.position.x, z: travailleur.position.z }] : [];
// derrière la machine, dans le sens où elle roule (1 : elle avance, -1 : elle recule)
const derriere = (p, sens = 1) => !interditDeplacement(rb.racine.worldToLocal(new THREE.Vector3(p.x, 0, p.z)), GABARIT, PRES_CHASSIS, sens);
const REFUS = { zone: 'dp_r_zone', mur: 'dp_r_mur', personne: 'dp_r_personne', barriere: 'dp_r_barriere' };
// Places, avec la raison d'un refus (clé de message) et le chemin depuis l'opérateur.
// La place où l'on est se calcule à chaque fois : bac, foreuse et arrière suivent la machine qui roule.
function postes() {
  const piv = pivotSol(), autres = autresPersonnes(), de = { x: OP.pos.x, z: OP.pos.z };
  return postesMonde(poseMachine(), piv, CADRE, autres).map(P => {
    const ici = !marche && Math.hypot(P.p.x - de.x, P.p.z - de.z) < 0.05;
    let cle = null, c = null;
    if (ici) return { ...P, ici, cle, c };   // on y est : son état est celui de l'opérateur (etatOp)
    if (marche) cle = 'dp_route';
    else if (sys.mode === 'DEPLENT' && !derriere(P.p)) cle = 'dp_r_deplent';
    else if (P.refus) cle = REFUS[P.refus];
    else if (!(c = chemin(piv, de, P.p, CADRE, autres))) cle = 'dp_r_chemin';
    return { ...P, ici, cle, c };
  });
}
const posteIci = () => { const q = marche ? null : postes().find(P => P.ici); return q ? q.id : null; };
// Là où se tient l'opérateur : dans la zone du mât (son corps ou le trépied), ou pas derrière la machine en DÉP. LENTE.
function etatOp() {
  const piv = pivotSol(), rOp = Math.hypot(OP.pos.x - piv.x, OP.pos.z - piv.z), rTri = Math.hypot(POSTE.x - piv.x, POSTE.z - piv.z);
  if (dansZone(rOp, rTri)) return 'dp_dans_zone';
  if (sys.mode === 'DEPLENT' && !derriere(OP.pos)) return 'dp_deplent_ici';
  return null;
}
// dire : où écrire un refus (un message, ou la ligne d'état de la fenêtre ouverte)
function marcher(id, dire = m => ui.toast(m)) {
  const r = refusMarche({ marche: !!marche, manettes: manettes(), palette: !!R.js2, levier: levierTenu(), prise3D: !!(tactile && tactile.prises.size),
    roule: chenillesTournent(), matBouge: Object.keys(VITESSES).some(k => Math.abs(rb.v[k]) > 0.05 * VITESSES[k]) || !!sys.traj });
  if (r === 'ignore') { dire(t('dp_route')); return r; }
  if (r) { dire(t(r)); return r; }
  const P = postes().find(q => q.id === id);
  if (!P) return 'inconnu';
  if (P.ici) return 'ici';
  if (P.cle) { dire(t(P.cle)); return P.cle; }
  // regard de départ : un point devant soi ; d'arrivée : ce que la place fait voir (operateur.js, regard)
  marche = { id, c: P.c, T: dureeMarche(P.c.L), t: 0, e0: ecartP, v0: { x: OP.pos.x + OP.dir.x * 3, z: OP.pos.z + OP.dir.z * 3 }, v1: P.vise };
  majZone();
  return null;
}
const _y = new THREE.Vector3(0, 1, 0);
function majMarche(dt) {
  if (!marche) return;
  const avPos = OP.pos.clone(), avDir = OP.dir.clone();
  // une commande donnée en route (manette, levier, commande 3D tenue) : on s'arrête sur place
  const arret = manettes() || levierTenu() || !!(tactile && tactile.prises.size);
  if (!arret) marche.t += dt;
  const k = Math.min(1, marche.t / marche.T), s = avance(k), fin = k >= 1 || arret;
  if (!arret) {
    const q = pointChemin(marche.c, s), d = regard(q, marche.v0, marche.v1, s);   // les yeux restent sur la machine
    OP.pos.set(q.x, OP.pos.y, q.z);
    OP.dir.set(d.x, 0, d.z).normalize();
    ecartP = ecartPoste(s) + (marche.e0 - ENV.avPoste) * (1 - s);   // le trépied, porté contre soi, puis reposé devant
  }
  placerPoste();
  // la caméra (vue opérateur ou télécommande) suit l'opérateur : même pas et même rotation
  if (modeVue === 'op' || modeVue === 'tele') {
    const d = OP.pos.clone().sub(avPos), a = cap(OP.dir) - cap(avDir);
    for (const v of [camera.position, controls.target]) v.add(d).sub(OP.pos).applyAxisAngle(_y, a).add(OP.pos);
  }
  if (!fin) return;
  const id = marche.id; marche = null;
  if (!arret) bus.evt('place', id);
  if (arret) ui.toast(t('dp_arret'));
  const e = etatOp(); if (e) ui.toast(t(e));   // arrêté dans la zone du mât : il le sait tout de suite
  majZone();
  // regard recadré à la nouvelle place ; pas à un arrêt en route : la télécommande ne saute pas sous le doigt
  if (!arret && (modeVue === 'op' || modeVue === 'tele')) vue(modeVue);
  if (!$('deplacer').hidden) remplirPostes();
}
// Mode DÉP. LENTE (manuel) : ne jamais se tenir devant ou à côté de la machine pendant le déplacement.
// Quand la machine part (ou change de sens) et que l'opérateur n'est pas derrière elle : une faute, une fois (DANGER, page 53).
// Aucune place sûre derrière (elle recule de la zone jaune, la galerie est fermée de ce côté) : un avertissement seulement.
let sensAverti = 0, tSansRouler = 0;
const placeDerriere = sens => postesMonde(poseMachine(), pivotSol(), CADRE, autresPersonnes()).some(P => !P.refus && derriere(P.p, sens));
function surveillerRoulage(dt) {
  const v = (rb.chenilles.g + rb.chenilles.d) / 2;
  if (!chenillesTournent() || Math.abs(v) < 0.02) { if ((tSansRouler += dt) > 2) sensAverti = 0; return; }
  tSansRouler = 0;
  const sens = Math.sign(v);
  if (sens === sensAverti) return;
  sensAverti = sens;
  if (derriere(OP.pos, sens)) return;
  if (placeDerriere(sens)) bus.faute('f_a_cote'); else ui.toast(t('dp_roule_avert'));
}
// Le RodBot est revenu vers l'opérateur (retour de la zone jaune) : il se retrouve dans la zone du mât sans avoir marché.
// On le dit avant tout geste du mât : machine arrêtée, scénario lancé ainsi, puis DIRECT ou LINÉAIRE choisi. 🆘 le dit d'abord et montre
// le bouton 🚶 Se déplacer, s'il y a une place où aller. Plus urgent encore : le mât qui part seul, ou une autre personne qui entre.
const modeBras = m => m === 'DIRECT' || m === 'LINEAIRE';
let placeDite = null;   // { debut, mode } : dit pour ce scénario, dans ce mode
function surveillerPlace() {
  const urgent = sys.derive || (intrus && (intrus.dansZone || intrus.etat === 'entre')), avant = placeDite;
  if (urgent || marche || chenillesTournent() || tSansRouler < 0.5 || etatOp() !== 'dp_dans_zone') { placeDite = null; sys.opDansZone = false; return; }
  const meme = avant && avant.debut === evalu.debut;
  if (meme && avant.mode === sys.mode) return;
  placeDite = { debut: evalu.debut, mode: sys.mode };
  sys.opDansZone = postes().some(P => !P.ici && !P.cle);
  if (!meme || (modeBras(sys.mode) && !modeBras(avant.mode))) ui.toast(t('dp_dans_zone'));
}
// Anneaux au sol, un par place, avec son numéro (le même que sur la carte) : vert permis, gris refusé.
// Un disque montre où l'on est : blanc, rouge dans la zone du mât, orange en DÉP. LENTE hors de l'arrière. Affichage seulement.
const COUL_POSTE = { ok: 0x2bb24c, non: 0x6b7280, ici: 0xffffff, zone: 0xd42a1f, avert: 0xf08c00 };
function chiffre(n) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d');
  g.fillStyle = '#111418'; g.strokeStyle = '#ffffff'; g.lineWidth = 5; g.beginPath(); g.arc(32, 32, 27, 0, 2 * Math.PI); g.fill(); g.stroke();
  g.fillStyle = '#ffffff'; g.font = 'bold 38px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(String(n), 32, 34);
  const tx = new THREE.CanvasTexture(cv); tx.colorSpace = THREE.SRGBColorSpace;
  // un petit panneau tourné vers la caméra (pas un Sprite : il gênerait les lancers de rayons sans caméra)
  const m = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.34), new THREE.MeshBasicMaterial({ map: tx, depthTest: false, transparent: true }));
  m.renderOrder = 5; m.raycast = () => {};
  m.onBeforeRender = (r, s, cam) => { m.quaternion.copy(cam.quaternion); m.updateMatrixWorld(); };
  return m;
}
function marquesPostes() {
  const g = new THREE.Group(); g.visible = false;
  POSTES.forEach((P, i) => {
    const m = new THREE.Mesh(new THREE.RingGeometry(0.22, 0.30, 40), new THREE.MeshBasicMaterial({ color: COUL_POSTE.ok, transparent: true, opacity: 0.9, depthWrite: false, side: THREE.DoubleSide }));
    m.rotation.x = -Math.PI / 2; m.name = 'place:' + P.id; m.raycast = () => {}; g.add(m);
    const n = chiffre(i + 1); n.name = 'num:' + P.id; g.add(n);
  });
  const v = new THREE.Mesh(new THREE.CircleGeometry(0.16, 32), new THREE.MeshBasicMaterial({ color: COUL_POSTE.ici, transparent: true, opacity: 0.85, depthWrite: false, side: THREE.DoubleSide }));
  v.rotation.x = -Math.PI / 2; v.name = 'vous'; v.raycast = () => {}; g.add(v);
  return g;
}
// Plan vu de dessus dans la fenêtre (mètres ; x vers la droite, z vers le bas : l'opérateur au poste habituel est en bas).
// Galerie, Cubex, machine, zone du mât, barrières (orange), les 4 places numérotées et l'opérateur.
const SVG = 'http://www.w3.org/2000/svg';
function planFait() {
  const sv = $('dp-plan'); if (sv.childNodes.length) return sv;
  const G = GALERIE, C = FOREUSE.chassis, el = (n, a, p = sv) => { const e = document.createElementNS(SVG, n); for (const k in a) e.setAttribute(k, a[k]); p.append(e); return e; };
  sv.setAttribute('viewBox', `${G.x0} ${G.z0} ${G.x1 - G.x0} ${G.z1 - G.z0}`);
  el('rect', { x: G.x0, y: G.z0, width: G.x1 - G.x0, height: G.z1 - G.z0, class: 'pl-gal' });
  el('rect', { x: C.x0, y: C.z0, width: C.x1 - C.x0, height: C.z1 - C.z0, class: 'pl-equip' });
  el('circle', { cx: FOREUSE.x, cy: FOREUSE.z, r: 0.5, class: 'pl-equip' });
  el('circle', { id: 'pl-zone', r: ENV.rayon, class: 'pl-zone' });
  for (const { a, b } of BARRIERES) el('line', { x1: a[0], y1: a[1], x2: b[0], y2: b[1], stroke: '#d9581a', 'stroke-width': 0.16, 'stroke-linecap': 'round' });   // barrières de l'opérateur
  const m = el('g', { id: 'pl-mach' });
  el('rect', { x: GABARIT.x0, y: -GABARIT.z, width: GABARIT.x1 - GABARIT.x0, height: 2 * GABARIT.z, class: 'pl-mach' }, m);
  el('path', { d: `M${GABARIT.x0} -0.45 L${GABARIT.x0 - 0.55} 0 L${GABARIT.x0} 0.45 Z`, class: 'pl-avant' }, m);   // l'avant (-X)
  POSTES.forEach((P, i) => {
    const g = el('g', { id: 'pl-' + P.id, class: 'pl-place' });
    el('circle', { r: 0.5 }, g); const tx = el('text', { y: 0.04 }, g); tx.textContent = String(i + 1);
  });
  const v = el('g', { id: 'pl-vous', class: 'pl-vous' });
  el('line', { x1: 0, y1: 0, x2: 0.75, y2: 0 }, v); el('circle', { r: 0.28 }, v);
  return sv;
}
function majPlan(P, etat) {
  const sv = planFait(), pose = poseMachine(), piv = pivotSol(), d = x => x.toFixed(3);
  sv.setAttribute('aria-label', t('dp_plan'));
  const z = sv.querySelector('#pl-zone'); z.setAttribute('cx', d(piv.x)); z.setAttribute('cy', d(piv.z));
  sv.querySelector('#pl-mach').setAttribute('transform', `translate(${d(pose.x)} ${d(pose.z)}) rotate(${d(-pose.ry * 180 / Math.PI)})`);
  for (const q of P) {
    const g = sv.querySelector('#pl-' + q.id);
    g.setAttribute('transform', `translate(${d(q.p.x)} ${d(q.p.z)})`);
    g.dataset.etat = q.ici ? 'ici' : q.cle ? 'non' : 'ok';
  }
  const v = sv.querySelector('#pl-vous');
  v.setAttribute('transform', `translate(${d(OP.pos.x)} ${d(OP.pos.z)}) rotate(${d(Math.atan2(OP.dir.z, OP.dir.x) * 180 / Math.PI)})`);
  v.dataset.etat = etat === 'dp_dans_zone' ? 'zone' : etat === 'dp_deplent_ici' ? 'avert' : '';
}
// Fenêtre « Se déplacer » : un plan, une ligne d'état et une carte par place. Mise à jour sur place (le focus du clavier reste sur sa carte).
function fermerDeplacer() {
  ui.fenetre('deplacer', false);
  const b = $('btn-deplacer'), o = $('btn-outils');
  if (b.offsetParent) b.focus(); else if (o && o.offsetParent) o.focus();
}
function choisirPoste(id) {
  const x = postes().find(z => z.id === id);
  if (x && x.ici) { fermerDeplacer(); return; }   // déjà là : on ferme
  // un refus s'écrit dans la fenêtre, pas dans un message qui la couvrirait
  const r = marcher(id, m => { dpMsg = { m, fin: performance.now() + 4000 }; remplirPostes(); });
  if (r === null) fermerDeplacer();   // on regarde la marche
}
function remplirPostes() {
  if (!rb || !sys) return;
  const liste = $('dp-liste'), P = postes(), etat = marche ? 'dp_route' : etatOp();
  if (liste.children.length !== P.length) {
    liste.replaceChildren(...P.map((q, i) => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'dp-poste'; b.dataset.poste = q.id;
      const n = document.createElement('span'); n.className = 'dp-num'; n.setAttribute('aria-hidden', 'true'); n.textContent = String(i + 1);
      b.append(n, document.createElement('b'), document.createElement('small'));
      b.onclick = () => choisirPoste(b.dataset.poste);
      return b;
    }));
  }
  for (const q of P) {
    const b = liste.querySelector(`[data-poste="${q.id}"]`), la = q.ici, alerte = la && etat;
    const nom = t('pos_' + q.id), sous = la ? t('dp_ici') + (alerte ? ' ' + t(etat) : '') : q.cle ? t(q.cle) : t('pos_' + q.id + '_d');
    const eb = b.querySelector('b'), es = b.querySelector('small');
    if (eb.textContent !== nom) eb.textContent = nom;
    if (es.textContent !== sous) es.textContent = sous;
    b.setAttribute('aria-disabled', String(!!q.cle));
    if (la) b.setAttribute('aria-current', 'location'); else b.removeAttribute('aria-current');
    b.classList.toggle('alerte', !!alerte);
    const m = marques && marques.getObjectByName('place:' + q.id), n = marques && marques.getObjectByName('num:' + q.id);
    if (m) {
      m.position.set(q.p.x, 0.02, q.p.z);
      m.material.color.setHex(q.cle ? COUL_POSTE.non : COUL_POSTE.ok);
      m.material.opacity = q.cle ? 0.5 : 0.9;
    }
    if (n) n.position.set(q.p.x, 0.5, q.p.z);
  }
  const v = marques && marques.getObjectByName('vous');
  if (v) { v.position.set(OP.pos.x, 0.03, OP.pos.z); v.material.color.setHex(etat === 'dp_dans_zone' ? COUL_POSTE.zone : etat === 'dp_deplent_ici' ? COUL_POSTE.avert : COUL_POSTE.ici); }
  majPlan(P, etat);
  // ligne d'état : un refus récent, sinon où l'on est (zone du mât, DÉP. LENTE, en route)
  const msg = dpMsg && performance.now() < dpMsg.fin ? dpMsg.m : etat ? t(etat) : '';
  const ligne = $('dp-etat'); if (ligne.textContent !== msg) ligne.textContent = msg;
  ligne.dataset.niveau = /🛑/.test(msg) ? 'stop' : msg ? 'avert' : '';
}
// 🆘 Que faire ? La sécurité d'abord (personne dans la zone, arrêt d'urgence défectueux), puis ce qui bloque la machine.
// Scénario noté : rien ne bloque, ou un état que l'étape en cours garde (VEILLE pour les essais, LOCAL pour la batterie,
// réglage des points ouvert) : l'étape en cours est redonnée.
const ETAT_GARDE = {
  q_veille: ['st_veille', 'st_inclin', 'st_inattendu', 'st_v_vide', 'st_v_flexibles', 'st_v_inclin', 'st_v_au_tele', 'st_v_au_panneau', 'st_v_au_chassis', 'st_v_au_leviers',
    'st_b_local', 'st_b_eteindre', 'st_b_changer', 'st_b_allumer', 'st_b_liaison'],
  q_local: ['st_au', 'st_on', 'st_appair', 'st_b_local', 'st_b_eteindre', 'st_b_changer', 'st_b_allumer', 'st_b_liaison'],
  q_reglage: ['st_config', 'st_pt_foreuse', 'st_pt_attente', 'st_pt_sup', 'st_pt_inf'],
};
ETAT_GARDE.q_local_tele = ETAT_GARDE.q_local;
function messageQuoi() {
  if (sys.opDansZone) return t('q_op_zone');   // d'abord, même en dépannage (surveillerPlace)
  if (sys.aideCachee) return t('q_guide');
  if (intrus && (intrus.dansZone || intrus.rentre || intrus.etat === 'entre')) return t('q_personne');
  const sc = evalu.sc, note = !!sc && !sc.libre && !evalu.fini;
  // scénario 10 : un arrêt d'urgence enfoncé n'a rien arrêté. Le RodBot ne doit plus bouger (2.3).
  if (note && sc.id === 's10' && ctx.f.tTrouve != null && !ctx.f.signale) return t('q_v_defaut');
  if (note && ctx.f.rPlus) return t('t_r_plus');   // scénario 7 : plus aucune tige à ranger
  if (note && ctx.f.bacFin) return t('t_bac_fin'); // livraison : plus aucune tige à prendre
  if (sc && sc.bloque) return t(sc.bloque);        // trou vide (scénario 7) ou bac vide (livraison) : par où commencer
  const b = sys.blocage(), i = note ? evalu.etat.indexOf(false) : -1;
  const lent = valvesLimitees() ? ' ' + t('limite_ihm') : '';
  // scénario 7, grappin vide laissé dans le mât : la tête attend qu'il en sorte, l'étape « Attendre » n'avancerait jamais
  const voie = note && sc.id === 's7' && !rb.tigeTenue && foreuse.etat === 'r_attend' && !foreuse.voieLibre(rb);
  const etape = voie ? '👉 ' + t('a_r_place') : i >= 0 ? t('q_etape').replace('{n}', i + 1).replace('{texte}', t(evalu.etapes[i].k)) + lent : null;
  if (!b) return etape || t('q_rien').replace('{m}', sys.modeCourant()) + lent;
  if (etape && (ETAT_GARDE[b.k] || []).includes(evalu.etapes[i].k)) return etape;
  return sys.messageBlocage(b);
}
// Geste au doigt ? 'doigt' au petit écran (modes dans le tiroir), 'tact' ailleurs, null à la souris ou au clavier.
// Avant le premier geste, l'écran tactile décide.
function geste() {
  const tact = R.tactile !== undefined ? R.tactile : matchMedia('(pointer: coarse)').matches;
  return tact ? (ui.compact.matches ? 'doigt' : 'tact') : null;
}
function zoneBalayage() {
  // tige tenue dans le sens de la flèche : son bout balaie 2,3 m (télescope rentré) à 3,2 m (sorti). Rouge = rentré, orange = sorti,
  // bord blanc jusqu'à l'enveloppe de travail (bout de la tige tenue au centre, operateur.js).
  const g = new THREE.Group(); const piv = rb.racine.worldToLocal(rb.axePivot(new THREE.Vector3()));
  const a0 = LIMITES.slew[0] * Math.PI / 180, a1 = LIMITES.slew[1] * Math.PI / 180;
  const anneau = (r0, r1, col, op) => { const m = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 96, 1, a0, a1 - a0), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: op, depthWrite: false, side: THREE.DoubleSide })); m.rotation.x = -Math.PI / 2; return m; };
  g.add(anneau(0.45, 2.3, 0xd42a1f, 0.28)); g.add(anneau(2.3, 3.2, 0xf08c00, 0.24)); g.add(anneau(3.2, ENV.rayon, 0xffffff, 0.35));   // bord blanc : l'enveloppe de travail (operateur.js)
  g.position.set(piv.x, 0.02, piv.z);
  return g;
}

// 🆘, dans tous les scénarios : la règle du mouvement inattendu suit la réponse (manuel, page 45 ; anglais, page 42).
// Une réponse déjà urgente reste seule : mât qui bouge sans commande, quelqu'un dans la zone, arrêt d'urgence sans effet.
const regleQuoi = m => (['q_inattendu', 'q_personne', 'q_op_zone', 'q_v_defaut'].some(k => t(k) === m) ? '' : t('q_regle'));
// Messages courts : affichés le temps de les lire (2 s, plus 0,4 s par mot ; une faute reste plus longtemps).
// Le dernier reste écrit en bas de la consigne.
// Un même texte déjà à l'écran n'est pas répété : sa durée repart. Les réponses de 🆘 se remplacent entre elles.
// Au plus 2 messages sur un petit écran (moins de 900 px de haut ou 700 px de large), 3 ailleurs.
ui.toast = (m, c) => {
  m = String(m);
  const boite = $('toasts'), vivants = [...boite.children].filter(x => !x.classList.contains('fin'));
  let el = vivants.find(x => x.textContent === m) || (c === 'quoi' ? vivants.find(x => x.classList.contains('quoi')) : null);
  if (!el) el = vivants.find(x => x.dataset.m === m);   // la même phrase, déjà donnée par 🆘 avec la règle dessous
  if (el) { clearTimeout(el.tFin); clearTimeout(el.tRetire); } else el = document.createElement('div');
  el.className = 'toast ' + (c || ''); el.textContent = m; el.dataset.m = m; boite.appendChild(el);
  const regle = c === 'quoi' ? regleQuoi(m) : '';
  if (regle) { const r = document.createElement('span'); r.className = 'regle'; r.textContent = regle; el.append(' ', r); }
  const max = innerHeight < 900 || innerWidth < 700 ? 2 : 3;
  while (boite.children.length > max) boite.firstChild.remove();
  const mots = (m + ' ' + regle).trim().split(/\s+/).length, duree = Math.max(c === 'faute' ? 8000 : 5000, 2000 + 400 * mots);
  el.tFin = setTimeout(() => el.classList.add('fin'), duree); el.tRetire = setTimeout(() => el.remove(), duree + 600);
  $('m-dernier').textContent = m;
};
ui.viderToasts = () => $('toasts').replaceChildren();
// Fenêtres : petit écran, une seule à la fois ; ailleurs, une seule grande (scénarios, résultat, commandes) à la fois.
ui.compact = matchMedia('(max-width: 699px), (max-height: 679px), (max-width: 979px) and (max-height: 999px)');
ui.LARGES = ['menu', 'resultat', 'quitter', 'qui', 'guide', 'aide', 'qr'];
ui.BOUTONS = { deplacer: 'btn-deplacer', panneau: 'btn-panneau', leviers: 'btn-leviers', aide: 'btn-aide', menu: 'btn-menu', qr: 'btn-qr' };
ui.pile = [];   // fenêtres ouvertes, la dernière en haut (Échap la ferme)
ui.fenetre = (id, ouvrir) => {
  const el = $(id); if (ouvrir === undefined) ouvrir = el.hidden;
  if (ouvrir) {
    for (const autre of [...ui.pile]) if (autre !== id && (ui.compact.matches || (ui.LARGES.includes(id) && ui.LARGES.includes(autre)))) ui.fenetre(autre, false);
    const ferme = el.hidden;
    el.hidden = false; ui.pile = ui.pile.filter(x => x !== id); ui.pile.push(id);
    // du début : le résultat s'ouvrait là où on avait laissé le précédent, sa note hors de vue. Le guide garde sa page.
    if (ferme && id !== 'guide') el.scrollTop = 0;
    ui.caser();
    try { el.focus({ preventScroll: true }); } catch (e) {}
  } else { el.hidden = true; ui.pile = ui.pile.filter(x => x !== id); }
  const b = ui.BOUTONS[id] && $(ui.BOUTONS[id]); if (b) b.setAttribute('aria-expanded', String(!el.hidden));
  if (id === 'deplacer') majZone();   // la zone du mât est montrée pendant le choix d'une place
  return !el.hidden;
};
// Les fenêtres ouvertes se rangent côte à côte. Si elles ne tiennent pas, même à leur largeur minimale
// (sim.css : 360 px pour les grandes, 300 px pour le panneau et les leviers), la plus ancienne se ferme.
ui.caser = () => {
  const min = x => ui.LARGES.includes(x) ? 360 : 300, place = $('fenetres').clientWidth;
  while (ui.pile.length > 1 && ui.pile.reduce((s, x) => s + min(x), 0) + 8 * (ui.pile.length - 1) > place) ui.fenetre(ui.pile[0], false);
};
ui.plier = p => { $('mission').classList.toggle('plie', p); $('m-plier').setAttribute('aria-expanded', String(!p)); };
ui.majLeviers = () => document.querySelectorAll('[data-lev]').forEach(b => {
  const n = (LEVIERS.find(l => l[0] === b.dataset.lev) || [])[1], v = t(n) + ', ' + t(+b.dataset.s < 0 ? 'lev_moins' : 'lev_plus');
  b.setAttribute('aria-label', v); b.title = v;
});
// garder : même scénario (changement de langue) ; la consigne reste repliée ou ouverte
ui.mission = (sc, ev, garder) => {
  $('mission').hidden = false;
  $('m-titre').textContent = t(sc.titre);
  // la consigne est hors de la liste ; chaque étape garde son numéro, même consigne repliée
  $('m-desc').textContent = t(sc.desc);
  // dépannage : le symptôme, en gras sous la consigne
  if (!sc.libre && ev.symptome) { const b = document.createElement('b'); b.className = 'm-symptome'; b.textContent = t(ev.symptome); $('m-desc').append(b); }
  $('m-etapes').innerHTML = sc.libre ? '' : ev.etapes.map((e, i) => `<li value="${i + 1}" data-i="${i}">${t(e.k)}</li>`).join('');
  // vérifications du début de quart : « Signaler un problème » reste visible, même la consigne repliée ; en dépannage, le guide aussi
  const signal = !sc.libre && !!sc.signaler, guide = !sc.libre && !!sc.aideCachee;
  // pratique libre : le scénario à faire ensuite, à un toucher ; à la première visite, la consigne s'ouvre et dit par où commencer
  const faits = progres.lire(NOTES), premiere = sc.libre && !Object.keys(faits).length;
  const suite = sc.libre && SCENARIOS.find(s => s.id === progres.bilan(faits, NOTES).suivant);
  $('m-act').innerHTML = sc.libre ? (suite ? `<button class="btn" id="m-suite">👉 ${t(premiere ? 'commencer_ici' : 'prochain').replace('{s}', t(suite.titre))}</button>` : '') : `${guide ? `<button class="btn petit m-signaler" id="m-guide">${t('guide_titre')}</button>` : ''}${signal ? `<button class="btn petit m-signaler" id="m-signaler">${t('signaler')}</button>` : ''}<button class="btn petit" id="m-fin">${t('fin_scenario')}</button>`;
  $('mission').classList.toggle('a-signal', signal);
  // scénario impossible pour l'instant : un bouton mène à celui qui le rend possible
  if (sc.bloque && sc.vers) $('m-act').innerHTML = `<button class="btn petit" id="m-vers">👉 ${t(sc.vers)}</button>`;
  const va = $('m-vers'); if (va) va.onclick = () => lancerScenario(SCENARIOS.find(x => x.id === sc.vers));
  const b = $('m-fin'); if (b) b.onclick = () => ev.terminer();
  const s = $('m-signaler'); if (s) s.onclick = () => ev.signaler();
  const g = $('m-guide'); if (g) g.onclick = () => ouvrirGuide();
  const s1 = $('m-suite'); if (s1) s1.onclick = () => lancerScenario(suite);
  if (!garder) { ui.plier(ui.compact.matches && !premiere && !sc.bloque); $('m-dernier').textContent = ''; $('mission').scrollTop = 0; }
  ui.majEtapes(ev); ui.majFautes(ev);
};
ui.majEtapes = ev => {
  const i0 = ev.etat.indexOf(false), so = ev.sansObjet || new Set();
  ev.etat.forEach((ok, i) => {
    const li = document.querySelector(`#m-etapes li[data-i="${i}"]`), e = ev.etapes[i]; if (!li) return;
    // étape avec un compte : « (5/7 · reste : J6 Inclinaison, Grappin) ». Les noms quand il en reste 3 ou moins.
    if (e.compte) {
      const [n, tot, reste] = e.compte(ev.ctx);
      li.textContent = `${t(e.k)} (${n}/${tot}${reste.length && reste.length <= 3 ? ' · ' + t('reste') + ' ' + reste.map(t).join(', ') : ''})`;
    }
    const passe = so.has(i) ? 'sans_objet' : ((ev.passees && ev.passees.get(i)) || {}).cle;   // étape passée sans être faite : la liste dit pourquoi
    li.classList.toggle('fait', !!ok); li.classList.toggle('saute', !!passe);
    if (passe) li.dataset.saute = t(passe); else delete li.dataset.saute;
    li.classList.toggle('courant', i === i0 && !so.size);
  });
  // étape en cours hors de la vue (consigne longue, compte qui s'allonge) : la consigne défile pour la montrer
  {
    const li = i0 >= 0 && !so.size && document.querySelector(`#m-etapes li[data-i="${i0}"]`), box = $('mission');
    if (li && li.offsetParent) {
      // les boutons du bas restent collés au bas de la consigne (scénario 10) : l'étape doit finir au-dessus
      const r = li.getBoundingClientRect(), b = box.getBoundingClientRect();
      const bas = b.bottom - (box.classList.contains('a-signal') ? $('m-act').offsetHeight : 0) - 8;
      if (r.bottom > bas) box.scrollTop += Math.min(r.bottom - bas, r.top - b.top - 8);
      else if (r.top < b.top + 8) box.scrollTop += r.top - b.top - 8;
    }
  }
};
// « (majeure, 10 points en moins, à 0:42) »
ui.detail = (f, temps = true) => [t(f.grav), t('pts_moins').replace('{n}', f.pts), f.reprendre ? t('a_reprendre') : '', temps ? t('moment').replace('{t}', fmt(f.s)) : ''].filter(Boolean).join(', ');
ui.majFautes = ev => {
  $('m-fautes').innerHTML = ev.fautes.map(f => `<div class="ft ${f.grav}">⚠️ ${t(f.code)} <small>(${ui.detail(f)})</small></div>`).join('');
};
// Résultat : la vraie règle, ce qui manque pour réussir, les étapes à refaire et le geste qui évite chaque faute
ui.resultat = (sc, r, fautes) => {
  ui.dernierResultat = [sc, r, fautes];
  ui.viderToasts();   // la note reste lisible
  const el = $('resultat'), en = lang() === 'en', dp = en ? ':' : ' :', pc = en ? '%' : ' %';
  const manque = r.manque || [], rappels = r.rappels || [], sans = r.sans || [];
  // le conseil du manuel vient avec la première faute de sa sorte ; les rappels, sans point en moins, suivent les fautes
  const cles = [...fautes, ...rappels].map(x => (conseilDe(x) || [])[0]);
  const conseil = (f, i) => { const c = conseilDe(f); return c && cles.indexOf(c[0]) === i ? `<div class="conseil">👉 ${t(c[0])}${c[1] ? ` <small>${t('cs_page').replace('{p}', c[en ? 2 : 1])}</small>` : ''}</div>` : ''; };
  // conduites touchées ou machine déplacée mât levé : dit en premier, avec la page du manuel ; la note peut être bonne
  const graves = (r.reprendre || []).map(([k, fr, an]) => `${t(k)} <small>${t('cs_page').replace('{p}', en ? an : fr)}</small>`);
  const raisons = r.reussi ? [] : [...graves, ...[manque.length ? 'res_manque' : '', r.critique ? 'res_critique' : '', r.score < 70 ? 'res_note' : ''].filter(Boolean).map(k => t(k))];
  el.innerHTML = `<div class="f-tete"><b id="res-t">${t(sc.titre)}</b><button class="fermer" id="r-x" aria-label="${t('fermer_f')}" title="${t('fermer_f')}"><span aria-hidden="true">✕</span></button></div>
    <div class="res ${r.reussi ? 'ok' : 'ko'}"><div class="score">${r.score}${pc}</div><div>${r.reussi ? '✅ ' + t('reussi') : '🛑 ' + t('echoue')}</div></div>
    ${raisons.length ? `<ul class="raisons">${raisons.map(x => `<li>👉 ${x}</li>`).join('')}</ul>` : ''}
    ${r.bilan ? `<p class="res-bilan">ℹ️ ${t(r.bilan.cle).replace('{j}', r.bilan.j ? t(r.bilan.j) : '').replace('{v}', r.bilan.v != null ? decimale(r.bilan.v) : '')} ${t(r.bilan.page).replace('{p}', r.bilan.p[en ? 1 : 0])}</p>` : ''}
    <p class="res-ligne">📊 ${t('etapes_ok')}${dp} ${r.faites - (r.sautees || 0) - sans.length} / ${r.n}${r.sautees ? ' · ' + t('etapes_so').replace('{n}', r.sautees) : ''}${sans.map(k => ' · 1 ' + t(k)).join('')} · ${t('temps')}${dp} ${fmt(r.temps)}</p>
    ${manque.length ? `<h4>${t('refaire')}</h4><ol class="a-refaire">${manque.map(m => `<li value="${m.i + 1}">${t(m.k)}${m.passe ? ` <small>(${t(m.passe)})</small>` : ''}</li>`).join('')}</ol>` : ''}
    <p class="note">ℹ️ ${t('seuil')}</p>
    <h4>${t('fautes')}</h4>${fautes.length ? fautes.map((f, i) => `<div class="ft ${f.grav}">⚠️ ${t(f.code)} <small>(${ui.detail(f)})</small>${conseil(f, i)}</div>`).join('') : `<p>${t('aucune_faute')}</p>`}
    ${rappels.length ? `<h4>${t('retenir')}</h4>${rappels.map((f, i) => `<div class="ft mineure">ℹ️ ${t(f.code)} <small>(${t('moment').replace('{t}', fmt(f.s))})</small>${conseil(f, fautes.length + i)}</div>`).join('')}` : ''}
    <div class="r-act"><button class="btn" id="r-again">${t('recommencer')}</button><button class="btn" id="r-menu">${t('scenarios')}</button></div>`;
  $('r-x').onclick = () => ui.fenetre('resultat', false);
  $('r-again').onclick = () => { ui.fenetre('resultat', false); lancerScenario(sc); };
  $('r-menu').onclick = () => { ui.fenetre('resultat', false); remplirMenu(); ui.fenetre('menu', true); };
  ui.fenetre('resultat', true);
};
function remplirMenu() {
  const pc = lang() === 'en' ? '%' : ' %', propre = v => String(v == null ? '' : v).replace(/[<>&"]/g, '');
  // progression (progres.js) : meilleur résultat de chaque scénario noté, et le premier qui reste à réussir
  const m = progres.lire(NOTES), b = progres.bilan(m, NOTES);
  const etat = s => {
    const x = !s.libre && m[s.id];
    return x ? `<em class="sc-etat ${x.reussi ? 'ok' : 'ko'}">${x.reussi ? '✅' : '🛑'} ${x.score}${pc}</em>` : '';
  };
  const sc = b.suivant && SCENARIOS.find(s => s.id === b.suivant);
  const tete = `<p class="progres">📊 ${t('progres').replace('{n}', b.reussis).replace('{t}', b.total)}<br>${sc ? '👉 ' + t('prochain').replace('{s}', t(sc.titre)) : '✅ ' + t('tout_reussi')}</p>`;
  $('menu-liste').innerHTML = tete + SCENARIOS.map((s, i) => `<button class="carte-sc${s.id === b.suivant ? ' suivant' : ''}" data-sc="${i}"><b>${etat(s)}${t(s.titre)}</b><span>${t(s.desc)}</span></button>`).join('');
  document.querySelectorAll('[data-sc]').forEach(el => el.onclick = () => quitterScenario(() => { ui.fenetre('menu', false); lancerScenario(SCENARIOS[+el.dataset.sc]); }));
  // historique : une valeur abîmée dans le stockage ne doit pas bloquer le menu
  let h = [];
  try { h = JSON.parse(localStorage.getItem('rodbot-sim-resultats') || '[]'); } catch (e) {}
  if (!Array.isArray(h)) h = [];
  h = h.filter(x => x && typeof x === 'object' && x.id);
  const rien = !h.length && !Object.keys(m).length && !sys.courbe && !valvesLimitees();
  $('menu-histo').innerHTML = (h.length ? `<h4>${t('historique')}</h4>` + h.slice(0, 8).map(x => {
    const s = SCENARIOS.find(y => y.id === x.id);
    return `<div class="histo">${x.reussi ? '✅' : '🛑'} ${s ? t(s.titre) : propre(x.id)} · ${Number(x.score) || 0}${pc} · ${fmt(Number(x.temps) || 0)} · <small>${propre(x.date)}</small></div>`;
  }).join('') : '') + (rien ? '' : `<button class="btn petit" id="h-effacer">${t('effacer_res')}</button>`);
  // tablette partagée : effacer en deux touchers, sans fenêtre de confirmation du navigateur
  const ef = $('h-effacer');
  if (ef) ef.onclick = () => {
    if (ef.dataset.conf) { nouvelOperateur(); remplirMenu(); const l = document.querySelector('#menu-liste .carte-sc'); if (l) l.focus(); return; }
    ef.dataset.conf = '1'; ef.textContent = t(scenarioNote() ? 'effacer_conf_sc' : 'effacer_conf'); ef.classList.add('conf');
    setTimeout(() => { if (ef.isConnected && ef.dataset.conf) { delete ef.dataset.conf; ef.textContent = t('effacer_res'); ef.classList.remove('conf'); } }, 5000);
  };
  remplirCopie(); remplirQualite();
}
// Paramètres système de l'IHM (7.1.4) : deux écrans, comme l'IHM réelle, avec les flèches en haut à droite.
//  1. courbe des manettes (8.4), de 0 (linéaire) à 3 ;
//  2. limite des consignes de valve (8.5), de 10 à 100 % par fonction, saisie au pavé numérique.
// Ce sont des réglages de la machine : gardés sur l'appareil, ils ne changent pas d'un scénario à l'autre.
const CLE_COURBE = 'rodbot-sim-courbe', CLE_VALVES = 'rodbot-sim-valves';
const NOM_VALVE = { slew: 'lev_slew', epaule: 'lev_epaule', tele: 'lev_tele', poignet: 'lev_poignet', rot: 'lev_rot', incl: 'lev_incl', chenilles: 'valve_chenilles', stabs: 'valve_stabs' };
const reglage = { page: 0, pave: null };   // pave : { k, saisie, neuf, erreur } pendant une saisie au pavé numérique
function lireCourbe() { try { const n = Number(localStorage.getItem(CLE_COURBE)); return Number.isInteger(n) && n >= 0 && n < COURBES.length ? n : 0; } catch (e) { return 0; } }
function lireValves() {
  const v = valvesUsine();
  try {
    const m = JSON.parse(localStorage.getItem(CLE_VALVES) || '{}');
    if (m && typeof m === 'object') for (const k of VALVES) { const n = typeof m[k] === 'number' ? valeurValve(String(m[k])) : null; if (n !== null) v[k] = n; }
  } catch (e) {}
  return v;
}
const garderValves = () => { try { localStorage.setItem(CLE_VALVES, JSON.stringify(sys.valves)); } catch (e) {} };
const valvesLimitees = () => VALVES.some(k => sys.valves[k] < VALVE_MAX);
// Nouvel opérateur sur la même tablette : la machine revient à ses réglages d'usine.
function reglagesUsine() {
  sys.courbe = 0; sys.valves = valvesUsine(); reglage.pave = null;
  try { localStorage.removeItem(CLE_COURBE); localStorage.removeItem(CLE_VALVES); } catch (e) {}
  if (ihm.page === 'reglages') remplirReglages();
}
// Tout ce qui est à l'opérateur s'arrête ici : résultats, réglages de l'IHM, son coupé, points enregistrés et scénario en cours
// (la pratique libre ferme aussi la connexion et l'étalonnage). La machine garde sa place : la simulation est continue.
// La langue et la qualité d'image vont avec l'appareil : elles restent.
function nouvelOperateur() {
  progres.effacer(); reglagesUsine(); sons.volume(0.8); sons.muet(false);
  sys.points = {}; sys.defautPoints();
  lancerScenario(SCENARIOS[0]);   // vide aussi les messages de l'autre
  progres.noterPersonne(); ui.toast(t('res_efface'));
}
// Tablette partagée : on demande à qui sont les résultats (progres.js : quand) avant de les montrer à quelqu'un d'autre.
// Appelée au démarrage, au retour sur la page, puis au toucher, au plus toutes les 15 s. Sans réponse, elle revient.
let touche = 0;
function quiEstLa(retour) {
  if (!$('qui').hidden || (!retour && Math.abs(Date.now() - touche) < 15000)) return;
  const rien = !Object.keys(progres.lire(NOTES)).length && !sys.courbe && !valvesLimitees() && !scenarioNote();
  if (rien || !progres.autrePersonne(touche)) { touche = Date.now(); progres.noterPersonne(); return; }
  ui.viderToasts(); ui.fenetre('qui', true); $('qi-moi').focus({ preventScroll: true });
}
// Pages de l'IHM : null (écran d'accueil), 'reglages' (7.1.4), 'diag' (7.1.6, section 9), 'alarmes' (7.1.7),
// 'etal' (étalonnage, 8.1 et 8.2), 'connexion' (7.1.5) ou 'traj' (7.1.8). Les boutons suivent la barre latérale du manuel (p. 25).
// Comme sur l'IHM réelle (7.1), on touche l'icône d'une page pour l'ouvrir, et la même icône pour revenir à l'écran d'accueil.
const ihm = { page: null };
const BOUTONS_IHM = [['hmi-reglages', 'reglages'], ['hmi-diag', 'diag'], ['hmi-alarmes', 'alarmes'], ['hmi-etal', 'etal'], ['hmi-connexion', 'connexion'], ['hmi-traj', 'traj']];
function pageIHM(nom) {
  if (nom && sys && !sys.hmiPret) nom = null;   // l'IHM démarre : écran d'accueil seulement
  reglage.pave = null; alarme.sel = null; alarme.histo = false;
  // l'étalonnage demande la connexion (7.1.5) : la page de connexion s'ouvre d'abord, puis l'étalonnage
  cx.pour = null; cx.erreur = false;
  if (nom === 'etal' && !sys.connecte) { cx.pour = 'etal'; nom = 'connexion'; }
  // quitter l'écran d'étalonnage annule la neutralisation des limites de pivotement (8.2)
  if (nom !== 'etal' && sys.neutralise) { sys.neutraliser(false); ui.toast(t('t_neutre_fin')); }
  ihm.page = nom;
  if (nom === 'reglages') { reglage.page = 0; remplirReglages(); }
  if (nom === 'diag') { diag.page = 0; remplirDiag(); }
  if (nom === 'alarmes') { alarme.page = 0; remplirAlarmes(); }
  if (nom === 'etal') remplirEtal();
  if (nom === 'connexion') { cx.nom = ''; remplirConnexion(); }
  if (nom === 'traj') remplirTraj();
  $('hmi-param').hidden = !nom; $('hmi').hidden = !!nom;
  $('hmi-param').closest('.pn-corps').classList.toggle('reglages', !!nom);   // page ouverte : l'IHM prend toute la largeur
  for (const [id, p] of BOUTONS_IHM) $(id).setAttribute('aria-expanded', String(nom === p));
  majBoutonsIHM();
}
// Textes des boutons : la page ouverte offre le retour à l'écran d'accueil.
// Celui des alarmes compte les défauts au tableau et devient rouge s'il y en a. Celui de l'étalonnage porte un cadenas
// tant que personne n'est connecté (image p. 25) ; celui de la connexion, une coche quand on l'est.
// L'IHM démarre (11.2, étape 2 : « Attendez que l'écran de l'IHM s'allume », environ 30 s) : ses pages ne s'ouvrent pas encore.
function majBoutonsIHM() {
  const n = sys ? sys.defauts.length : 0, connecte = !!sys && sys.connecte, pret = !sys || sys.hmiPret;
  if (!pret && ihm.page) { pageIHM(null); return; }   // une page restée ouverte au lancement du scénario se referme
  for (const [id, p] of BOUTONS_IHM) {
    const b = $(id), k = ihm.page === p ? 'reglages_retour' : p;
    const txt = t(k) + (p === 'alarmes' && k === p && n ? ` (${n})` : '') + (p === 'etal' && k === p && !connecte ? ' 🔒' : '') + (p === 'connexion' && k === p && connecte ? ' ✓' : '');
    b.dataset.t = k;
    // icône, puis nom (la barre de l'IHM, image p. 25) : textContent reste « icône nom »
    if (b.textContent !== txt) {
      const i = txt.indexOf(' '), ic = document.createElement('span'), nm = document.createElement('span');
      ic.className = 'hb-i'; ic.setAttribute('aria-hidden', 'true'); ic.textContent = txt.slice(0, i);
      nm.className = 'hb-t'; nm.textContent = txt.slice(i);
      b.replaceChildren(ic, nm);
    }
    if (b.disabled === pret) b.disabled = !pret;
  }
  $('hmi-alarmes').classList.toggle('alerte', n > 0 && ihm.page !== 'alarmes');
}
function remplirReglages(focus) {
  const p = reglage.page, pc = lang() === 'en' ? '%' : ' %';
  const tete = `<div class="hp-tete"><b class="hp-titre" id="hp-t">${t(p === 0 ? 'courbe_titre' : 'valve_titre')}</b>
    <span class="hp-fleches"><button class="hp-f" data-page="-1" aria-label="${t('ecran_prec')}"><span aria-hidden="true">◀</span></button><button class="hp-f" data-page="1" aria-label="${t('ecran_suiv')}"><span aria-hidden="true">▶</span></button></span></div>`;
  let corps;
  if (p === 0) {
    const n = sys.courbe, choix = COURBES.map((_, i) => i);
    corps = `<div class="hp-choix" role="radiogroup" aria-labelledby="hp-t">${choix.map(i => `<button class="hp-n${i === n ? ' actif' : ''}" role="radio" aria-checked="${i === n}" aria-label="${i} : ${t('courbe_' + i)}" data-courbe="${i}">${i}</button>`).join('')}</div>
    <ul class="hp-liste">${choix.map(i => `<li${i === n ? ' class="actif"' : ''}>${i} : ${t('courbe_' + i)}</li>`).join('')}</ul>
    <p class="hp-note">ℹ️ ${t('courbe_note')}</p>`;
  } else if (reglage.pave) {
    corps = htmlPave(t(NOM_VALVE[reglage.pave.k]), pc, VALVE_MIN, VALVE_MAX);
  } else {
    corps = `<div class="hp-valves">${VALVES.map(k => `<div class="hp-v"><span>${t(NOM_VALVE[k])}</span><button class="hp-val${sys.valves[k] < VALVE_MAX ? ' limite' : ''}" data-valve="${k}" aria-label="${t(NOM_VALVE[k])} : ${decimale(sys.valves[k])}${pc}. ${t('valve_modifier')}">${decimale(sys.valves[k])}${pc}</button></div>`).join('')}</div>
    <p class="hp-note">ℹ️ ${t('valve_note')}</p>
    <button class="btn petit hp-defaut" id="hp-defaut">${t('valve_defaut')}</button>`;
  }
  $('hmi-param').innerHTML = tete + corps;
  const refaire = cible => { remplirReglages(cible); };
  document.querySelectorAll('[data-page]').forEach(b => b.onclick = () => { reglage.page = (reglage.page + Number(b.dataset.page) + 2) % 2; reglage.pave = null; refaire(`[data-page="${b.dataset.page}"]`); });
  document.querySelectorAll('[data-courbe]').forEach(b => b.onclick = () => {
    sys.courbe = +b.dataset.courbe;
    try { localStorage.setItem(CLE_COURBE, String(sys.courbe)); } catch (e) {}
    refaire(`[data-courbe="${sys.courbe}"]`);
  });
  document.querySelectorAll('[data-valve]').forEach(b => b.onclick = () => {
    reglage.pave = { type: 'valve', k: b.dataset.valve, saisie: String(sys.valves[b.dataset.valve]), neuf: true, erreur: false };
    refaire('[data-touche="entree"]');
  });
  const d = $('hp-defaut');
  if (d) d.onclick = () => { sys.valves = valvesUsine(); garderValves(); refaire('#hp-defaut'); };
  document.querySelectorAll('[data-touche]').forEach(b => b.onclick = () => touchePave(b.dataset.touche));
  if (focus) { const f = document.querySelector('#hmi-param ' + focus); if (f) f.focus(); }
}
// Virgule décimale en français, point en anglais (la valeur est gardée avec un point).
const decimale = v => lang() === 'en' ? String(v) : String(v).replace('.', ',');
// Valeur de 10 à 100, au dixième près ; sinon null.
function valeurValve(s) {
  const n = Number(s);
  return s !== '' && s !== '-' && Number.isFinite(n) && n >= VALVE_MIN && n <= VALVE_MAX ? Math.round(n * 10) / 10 : null;
}
// Pavé numérique de l'IHM, mêmes touches que l'image du manuel (p. 35) : la valeur actuelle est choisie, le premier
// chiffre la remplace ; Entrée enregistre, Annuler revient à l'écran. Il sert aux limites de valve (8.5) et aux limites
// de pivotement (8.2). reglage.pave : { type: 'valve' | 'butee', k, saisie, neuf, erreur (clé du message) }.
function htmlPave(titre, unite, min, max) {
  const { saisie, erreur, neuf } = reglage.pave;
  const touche = (v, txt, cls = '', aria = '') => `<button class="hp-t${cls}" data-touche="${v}"${aria ? ` aria-label="${aria}"` : ''}>${txt}</button>`;
  return `<div class="hp-pave" role="group" aria-labelledby="hp-pt">
    <b id="hp-pt">${titre}</b>
    <div class="hp-saisie${neuf ? ' neuf' : ''}" aria-live="polite">${saisie ? decimale(saisie) : '&nbsp;'}${unite}</div>
    <small class="hp-bornes">Min ${min} · Max ${max}</small>
    ${erreur ? `<p class="hp-erreur" role="alert">⚠️ ${t(erreur)}</p>` : ''}
    <div class="hp-touches">${['7', '8', '9'].map(d => touche(d, d)).join('')}${touche('retour', '⌫', ' f', t('pave_effacer'))}
      ${['4', '5', '6'].map(d => touche(d, d)).join('')}${touche('annuler', t('pave_annuler'), ' f')}
      ${['1', '2', '3'].map(d => touche(d, d)).join('')}${touche('entree', t('pave_entree'), ' f entree')}
      ${touche('0', '0')}${touche('signe', '+/-', '', t('pave_signe'))}${touche('point', decimale('.'), '', t('pave_point'))}</div></div>`;
}
// Une touche du pavé numérique, touchée à l'écran ou tapée au clavier.
function touchePave(v, clavier = false) {
  const pv = reglage.pave; if (!pv) return;
  const butee = pv.type === 'butee', refaire = butee ? remplirEtal : remplirReglages, retour = butee ? `[data-butee="${pv.k}"]` : `[data-valve="${pv.k}"]`;
  const base = pv.neuf ? '' : pv.saisie;
  if (/^\d$/.test(v)) pv.saisie = (base + v).slice(0, 6);
  else if (v === 'point') pv.saisie = base.includes('.') ? base : (/\d$/.test(base) ? base : base + '0') + '.';
  else if (v === 'signe') pv.saisie = pv.saisie.startsWith('-') ? pv.saisie.slice(1) : '-' + pv.saisie;
  else if (v === 'retour') pv.saisie = base.slice(0, -1);
  else if (v === 'annuler') { reglage.pave = null; refaire(retour); return; }
  else if (v === 'entree') {
    if (butee) {
      // limite de pivotement (8.2) : de 0 à 330°, le minimum sous le maximum
      const e = sys.reglerButee(pv.k, pv.saisie === '' || pv.saisie === '-' ? NaN : Number(pv.saisie));
      if (!e) { reglage.pave = null; refaire(retour); return; }
      pv.erreur = e; refaire('[data-touche="entree"]'); return;
    }
    const n = valeurValve(pv.saisie);
    if (n !== null) { sys.valves[pv.k] = n; garderValves(); reglage.pave = null; refaire(retour); return; }
    pv.erreur = 'valve_hors'; refaire('[data-touche="entree"]'); return;
  } else return;
  pv.neuf = false; pv.erreur = false;
  // au clavier, le focus va sur Entrée : la touche Entrée enregistre ensuite, sans retaper le dernier chiffre
  refaire(clavier ? '[data-touche="entree"]' : `[data-touche="${v}"]`);
}
// Écran ALARMES de l'IHM (7.1.7) : trois pages, flèches en haut à droite.
//  1. Défauts système : Message, État, Heure. On touche la ligne, puis « Effacer le défaut ». « Historique des défauts »
//     montre aussi ceux qui sont effacés (bouton de l'image du manuel, p. 28).
//  2. Avertissements système et 3. informations système : le manuel ne montre pas ces pages ; elles reprennent ici
//     les avertissements et l'état que le simulateur affiche ailleurs.
// La page se refait seule quand son contenu change (défaut qui devient inactif, avertissement qui apparaît).
const alarme = { page: 0, sel: null, histo: false, sig: '' };
const PAGES_ALARMES = ['alm_defauts', 'alm_avert', 'alm_infos'];
function avertissements() {
  const a = [];
  if (sys.auActif) a.push(t('e_au'));
  if (sys.arret === 'INCLIN') a.push(t('e_inclin'));
  if (sys.arret === 'PROTECTION') a.push(t('e_protection'));
  if (sys.hmiPret && !sys.securite && !sys.auActif && sys.arret !== 'PROTECTION') a.push(t('e_rearmer'));
  if (sys.foreuseArretee) a.push('🛑 ' + t('e_foreuse'));
  if (sys.teleOn && sys.batterie < BATT_FAIBLE) a.push(t('alm_batt'));
  return a;
}
function infosSysteme() {
  const pc = lang() === 'en' ? '%' : ' %', dp = t('deux_points');
  const limites = VALVES.filter(k => sys.valves[k] < VALVE_MAX).map(k => `${t(NOM_VALVE[k])} ${decimale(sys.valves[k])}${pc}`);
  return [
    [t('cmd_operateur'), sys.distance ? t('distance') : 'LOCAL'],
    [t('alm_tele'), t(sys.teleOn && sys.appaire ? 'alm_tele_ok' : 'alm_tele_off')],
    [t('h_batterie'), Math.round(sys.batterie * 100) + pc],
    [t('alm_vitesse'), t(R.vitesse === 'haut' ? 'alm_lievre' : 'alm_tortue')],
    [t('alm_courbe'), `${sys.courbe} : ${t('courbe_' + sys.courbe)}`],
    [t('alm_valves'), limites.length ? limites.join(', ') : t('alm_valves_100')],
  ].map(([k, v]) => `<li><span>${k}${dp}</span> <b>${v}</b></li>`).join('');
}
// Signature du contenu : la page n'est refaite que si elle change (le choix d'une ligne et le focus restent)
const sigAlarmes = () => JSON.stringify([alarme.page, alarme.histo, alarme.sel, lang(), sys.defauts, sys.historique.length,
  alarme.page === 1 ? avertissements() : alarme.page === 2 ? infosSysteme() : 0]);
function remplirAlarmes(focus) {
  const p = alarme.page;
  if (alarme.sel && !sys.defauts.some(d => d.code === alarme.sel)) alarme.sel = null;
  const titre = alarme.histo ? 'alm_histo' : PAGES_ALARMES[p];
  const tete = `<div class="hp-tete"><b class="hp-titre" id="hp-t">${t(titre)}</b>
    <span class="hp-fleches"><button class="hp-f" data-apage="-1" aria-label="${t('ecran_prec')}"><span aria-hidden="true">◀</span></button><button class="hp-f" data-apage="1" aria-label="${t('ecran_suiv')}"><span aria-hidden="true">▶</span></button></span></div>`;
  let corps;
  if (p === 0 && alarme.histo) {
    corps = sys.historique.length
      ? `<ul class="alm-histo">${sys.historique.map(h => `<li><b>${t(DEFAUTS[h.code])}</b><small>${h.h} · ${h.efface ? t(h.retire ? 'alm_retire' : 'alm_efface').replace('{h}', h.efface) : t('alm_au_tableau')}</small></li>`).join('')}</ul>`
      : `<p class="hp-note">${t('alm_histo_vide')}</p>`;
    corps += `<button class="btn petit alm-bouton" id="alm-retour">${t('alm_retour')}</button>`;
  } else if (p === 0) {
    const lignes = sys.defauts.map(d => `<button class="alm-ligne${d.code === alarme.sel ? ' choisi' : ''}${d.etat === 'actif' ? ' actif' : ''}" data-defaut="${d.code}" aria-pressed="${d.code === alarme.sel}">
      <span class="alm-m">${t(DEFAUTS[d.code])}</span><span class="alm-e"><small>${t('alm_etat')}</small> ${t(d.etat === 'actif' ? 'alm_actif' : 'alm_inactif')}</span><span class="alm-h"><small>${t('alm_heure')}</small> ${d.h}</span></button>`).join('');
    corps = `<button class="btn petit alm-bouton" id="alm-effacer"${sys.defauts.length ? '' : ' disabled'}>${t('alm_effacer')}</button>
      ${sys.defauts.length ? `<div class="alm-table" role="group" aria-labelledby="hp-t">${lignes}</div>` : `<p class="alm-vide">${t('alm_aucun')}</p>`}
      <p class="hp-note">ℹ️ ${t('alm_note')}</p>
      <button class="btn petit alm-bouton" id="alm-histo">${t('alm_histo')}</button>`;
  } else if (p === 1) {
    const a = avertissements();
    corps = a.length ? `<ul class="alm-avert">${a.map(x => `<li>⚠️ ${x}</li>`).join('')}</ul>` : `<p class="alm-vide">${t('alm_aucun_avert')}</p>`;
  } else corps = `<ul class="alm-infos">${infosSysteme()}</ul>`;
  $('hmi-param').innerHTML = tete + corps;
  alarme.sig = sigAlarmes();
  document.querySelectorAll('[data-apage]').forEach(b => b.onclick = () => {
    alarme.page = (alarme.page + Number(b.dataset.apage) + 3) % 3; alarme.histo = false; alarme.sel = null;
    remplirAlarmes(`[data-apage="${b.dataset.apage}"]`);
  });
  document.querySelectorAll('[data-defaut]').forEach(b => b.onclick = () => {
    alarme.sel = alarme.sel === b.dataset.defaut ? null : b.dataset.defaut;
    remplirAlarmes(`[data-defaut="${b.dataset.defaut}"]`);
  });
  const ef = $('alm-effacer');
  if (ef) ef.onclick = () => {
    if (!alarme.sel) { ui.toast(t('alm_choisir')); return; }
    const code = alarme.sel;
    if (sys.effacerDefaut(code)) alarme.sel = null;
    remplirAlarmes(sys.defauts.length ? '[data-defaut]' : '#alm-histo');
    majBoutonsIHM();
  };
  const hi = $('alm-histo');
  if (hi) hi.onclick = () => { alarme.histo = true; alarme.sel = null; remplirAlarmes('#alm-retour'); };
  const re = $('alm-retour');
  if (re) re.onclick = () => { alarme.histo = false; remplirAlarmes('#alm-histo'); };
  if (focus) { const f = document.querySelector('#hmi-param ' + focus); if (f) f.focus(); }
}
// Rafraîchissement : seulement si le contenu a changé ; le focus reste sur le même bouton
function majAlarmes() {
  if (ihm.page !== 'alarmes' || sigAlarmes() === alarme.sig) return;
  const a = document.activeElement, dans = a && $('hmi-param').contains(a);
  remplirAlarmes(!dans ? null : a.id ? '#' + a.id : a.dataset.defaut ? `[data-defaut="${a.dataset.defaut}"]` : a.dataset.apage ? `[data-apage="${a.dataset.apage}"]` : null);
}
// Écrans de diagnostic de l'IHM (section 9) : codeurs, valves, système électrique. Ils informent seulement ;
// les flèches en haut à droite changent d'écran. La barre du haut donne le mode, comme l'écran d'accueil (7.1.2).
// Les valeurs suivent la machine : seul le corps de l'écran est refait, quand il change (les flèches gardent le focus).
const diag = { page: 0, html: '' };
const PAGES_DIAG = ['dg_codeurs', 'dg_valves', 'dg_elec'];
const TEMOIN = { ok: 'vert', off: 'blanc', avert: 'jaune', defaut: 'rouge' };
const temoin = (l, nom = true) => `<i class="pt ${TEMOIN[l]}"${nom ? ` role="img" aria-label="${t('dg_led_' + l)}"` : ' aria-hidden="true"'}></i>`;
function corpsDiag() {
  const p = diag.page, pc = lang() === 'en' ? '%' : ' %';
  const ligne = (l, nom, val = '', etat = '') => `<li class="dg-l">${temoin(l)}<span class="dg-n">${nom}</span>${val ? `<span class="dg-v">${val}</span>` : ''}${etat ? `<span class="dg-e">${etat}</span>` : ''}</li>`;
  let h = `<div class="dg-bandeau">${sys.etatHMI().mode}</div>`;
  // codeur en défaut : lecture inconnue
  if (p === 0) h += `<ul class="dg-liste">${sys.diagCodeurs().map(c => ligne(c.led, t('dg_c_' + c.k), `<small>${t(c.mm ? 'dg_extension' : 'dg_angle')}</small> ${!sys.hmiPret ? '…' : c.val === null ? '?' : c.val + (c.mm ? ' mm' : '°')}`)).join('')}</ul>`;
  else if (p === 1) h += `<ul class="dg-liste">${sys.diagValves().map(v => ligne(v.led, `${t('dg_v_' + v.k)} ${v.n}`, `<small>${t('dg_tiroir')}</small> ${v.tiroir}`, t(v.etat))).join('')}</ul>
    <p class="hp-note">ℹ️ ${t('dg_note_valves')}</p>`;
  else h += `<ul class="dg-liste">${sys.entreesMachine().map(e => ligne(e.led, t(e.k))).join('')}</ul>
    <p class="dg-cpu">${t('dg_cpu')}${t('deux_points')} <b>${sys.chargeCPU}${pc}</b></p>`;
  return h;
}
function remplirDiag(focus) {
  $('hmi-param').innerHTML = `<div class="hp-tete"><b class="hp-titre" id="hp-t">${t(PAGES_DIAG[diag.page])}</b>
    <span class="hp-fleches"><button class="hp-f" data-dpage="-1" aria-label="${t('ecran_prec')}"><span aria-hidden="true">◀</span></button><button class="hp-f" data-dpage="1" aria-label="${t('ecran_suiv')}"><span aria-hidden="true">▶</span></button></span></div>
    <div id="dg-corps" role="group" aria-labelledby="hp-t"></div>
    <p class="dg-legende">${['off', 'ok', 'avert', 'defaut'].map(l => `<span>${temoin(l, false)} ${t('dg_led_' + l)}</span>`).join('')}</p>
    <p class="hp-note">ℹ️ ${t('dg_note')}</p>`;
  diag.html = ''; majDiag(true);
  document.querySelectorAll('[data-dpage]').forEach(b => b.onclick = () => {
    diag.page = (diag.page + Number(b.dataset.dpage) + 3) % 3;
    remplirDiag(`[data-dpage="${b.dataset.dpage}"]`);
  });
  if (focus) { const f = document.querySelector('#hmi-param ' + focus); if (f) f.focus(); }
}
function majDiag(force) {
  if (ihm.page !== 'diag' && !force) return;
  const h = corpsDiag(), c = $('dg-corps');
  if (c && h !== diag.html) { diag.html = h; c.innerHTML = h; }
}
// Connexion de l'IHM (7.1.5) : nom d'utilisateur et mot de passe de l'administrateur (annexe A du manuel), tapés au
// clavier de l'appareil (le clavier virtuel de l'IHM). Elle ouvre l'écran d'étalonnage jusqu'à la déconnexion ou la fin
// du scénario. cx.pour : page à ouvrir après la connexion ; cx.etat : connecté au dernier affichage.
const cx = { pour: null, erreur: false, nom: '', etat: false };
function remplirConnexion(focus) {
  cx.etat = sys.connecte;
  let corps;
  if (sys.connecte) {
    corps = `<p class="cx-ok" role="status">🔓 ${t('cx_connecte')}</p>
      <div class="cx-boutons"><button class="btn petit" id="cx-etal">${t('etal')}</button><button class="btn petit" id="cx-sortir">${t('cx_sortir')}</button></div>`;
  } else {
    corps = `${cx.pour === 'etal' ? `<p class="cx-requis">🔒 ${t('cx_requis')}</p>` : ''}
      <form class="cx-form" id="cx-form" autocomplete="off" novalidate>
        <label for="cx-nom">${t('cx_nom')}</label><input id="cx-nom" type="text" autocomplete="off" autocapitalize="none" autocorrect="off" spellcheck="false" maxlength="24">
        <label for="cx-mdp">${t('cx_mdp')}</label><input id="cx-mdp" type="password" autocomplete="new-password" maxlength="24">
        ${cx.erreur ? `<p class="hp-erreur" role="alert">⚠️ ${t('cx_erreur')}</p>` : ''}
        <div class="cx-boutons"><button class="btn petit cx-valider" type="submit">${t('cx_ok')}</button><button class="btn petit" type="button" id="cx-annuler">${t('cx_annuler')}</button></div>
      </form>`;
  }
  $('hmi-param').innerHTML = `<div class="hp-tete"><b class="hp-titre" id="hp-t">${t('cx_titre')}</b></div>${corps}<p class="hp-note">ℹ️ ${t('cx_note')}</p>`;
  const f = $('cx-form');
  if (f) {
    $('cx-nom').value = cx.nom;
    f.onsubmit = e => {
      e.preventDefault();
      cx.nom = $('cx-nom').value;
      if (sys.connexion(cx.nom, $('cx-mdp').value)) {
        cx.erreur = false; ui.toast(t('t_cx_ok')); majBoutonsIHM();
        if (cx.pour === 'etal') pageIHM('etal'); else remplirConnexion('#cx-etal');
        return;
      }
      cx.erreur = true; remplirConnexion('#cx-mdp');
    };
    $('cx-annuler').onclick = () => pageIHM(null);
  }
  const et = $('cx-etal'); if (et) et.onclick = () => pageIHM('etal');
  const so = $('cx-sortir');
  if (so) so.onclick = () => { sys.deconnexion(); cx.nom = ''; ui.toast(t('t_cx_sortie')); majBoutonsIHM(); remplirConnexion('#cx-nom'); };
  if (focus) { const e = document.querySelector('#hmi-param ' + focus); if (e) e.focus(); }
}
// Fin du scénario (ou déconnexion) pendant que la page est ouverte : elle suit
function majConnexion() { if (ihm.page === 'connexion' && cx.etat !== sys.connecte) remplirConnexion(); }
// Écran d'étalonnage de l'IHM (8.1, 8.2), après la connexion (7.1.5). Comme l'image du manuel (p. 30) :
//  - la lecture de chaque codeur et son bouton ZÉRO (pas pour le télescope) : la lecture passe à 0 là où est l'articulation ;
//  - les limites de pivotement, à toucher pour les changer au pavé numérique ;
//  - NEUTRALISER LES LIMITES D'ARTICULATION (jusqu'à ce qu'on quitte l'écran) et RÉTABLIR LES LIMITES PAR DÉFAUT.
// Les lectures suivent la machine : seules leurs valeurs sont refaites (les boutons gardent le focus).
const ETAL = ['slew', 'epaule', 'tele', 'poignet', 'rot', 'incl'];
const etal = { sig: '' };
const sigEtal = () => [lang(), sys.butees.join(), sys.neutralise, sys.connecte, sys.codeurDefaut].join('|');
// lecture d'un codeur : « … » pendant le démarrage de l'IHM, « ? » pour un codeur en défaut
function lectureEtal(k) {
  if (!sys.hmiPret) return '…';
  if (k === sys.codeurDefaut) return '?';
  return sys.lecture(k) + (CODEUR[k].mm ? ' mm' : '°');
}
function remplirEtal(focus) {
  etal.sig = sigEtal();
  let corps;
  if (reglage.pave) corps = htmlPave(t(reglage.pave.k === 'min' ? 'et_min' : 'et_max'), '°', BUTEE_MIN, BUTEE_MAX);
  else {
    const usine = sys.butees.join() === BUTEES_USINE.join();
    const lim = (q, v) => `<div class="et-l"><span class="et-n">${t('et_' + q)}</span><button class="hp-val${usine ? '' : ' limite'}" data-butee="${q}" aria-label="${t('et_' + q)} : ${v}°. ${t('valve_modifier')}">${v}°</button></div>`;
    corps = `<div class="dg-bandeau" id="et-mode">${sys.etatHMI().mode}</div>
      <div class="et-codeurs" role="group" aria-labelledby="hp-t">${ETAL.map(k => `<div class="et-l"><span class="et-n">${t('et_' + k)}<small>${t('etb_' + k)}</small></span><b class="et-v" data-lec="${k}">${lectureEtal(k)}</b>${CODEUR[k].mm ? '<span aria-hidden="true"></span>' : `<button class="btn petit et-zero" data-zero="${k}" aria-label="${t('et_zero_aria').replace('{j}', t('et_' + k))}">${t('et_zero')}</button>`}</div>`).join('')}</div>
      <b class="et-sous" id="et-lim">${t('et_limites')}</b>
      <div class="et-limites" role="group" aria-labelledby="et-lim">${lim('min', sys.butees[0])}${lim('max', sys.butees[1])}</div>
      <div class="et-boutons"><button class="btn petit et-neutre${sys.neutralise ? ' actif' : ''}" id="et-neutre" aria-pressed="${sys.neutralise}">${t('et_neutre')}</button><button class="btn petit" id="et-defaut">${t('et_defaut')}</button></div>
      <p class="hp-note">ℹ️ ${t('etal_note')}</p>`;
  }
  $('hmi-param').innerHTML = `<div class="hp-tete"><b class="hp-titre" id="hp-t">${t('etal_titre')}</b></div>${corps}`;
  document.querySelectorAll('[data-zero]').forEach(b => b.onclick = () => { if (sys.zeroCodeur(b.dataset.zero)) majEtal(); });
  document.querySelectorAll('[data-butee]').forEach(b => b.onclick = () => {
    reglage.pave = { type: 'butee', k: b.dataset.butee, saisie: String(sys.butees[b.dataset.butee === 'min' ? 0 : 1]), neuf: true, erreur: false };
    remplirEtal('[data-touche="entree"]');
  });
  const ne = $('et-neutre');
  if (ne) ne.onclick = () => { sys.neutraliser(!sys.neutralise); ui.toast(t(sys.neutralise ? 't_neutre_on' : 't_neutre_off')); remplirEtal('#et-neutre'); };
  const de = $('et-defaut');
  if (de) de.onclick = () => { sys.buteesUsine(); ui.toast(t('t_butees_usine')); remplirEtal('#et-defaut'); };
  document.querySelectorAll('#hmi-param [data-touche]').forEach(b => b.onclick = () => touchePave(b.dataset.touche));
  if (focus) { const f = document.querySelector('#hmi-param ' + focus); if (f) f.focus(); }
}
function majEtal() {
  if (ihm.page !== 'etal') return;
  // fin du scénario : personne n'est plus connecté, l'écran se referme sur la connexion
  if (!sys.connecte) { pageIHM('etal'); return; }
  if (reglage.pave) return;
  if (sigEtal() !== etal.sig) {
    const a = document.activeElement, dans = a && $('hmi-param').contains(a);
    remplirEtal(!dans ? null : a.id ? '#' + a.id : a.dataset.zero ? `[data-zero="${a.dataset.zero}"]` : a.dataset.butee ? `[data-butee="${a.dataset.butee}"]` : null);
    return;
  }
  for (const el of document.querySelectorAll('#hmi-param [data-lec]')) { const v = lectureEtal(el.dataset.lec); if (el.textContent !== v) el.textContent = v; }
  const m = $('et-mode'); if (m) { const v = sys.etatHMI().mode; if (m.textContent !== v) m.textContent = v; }
}
// Vue TRAJECTOIRE de l'IHM (7.1.8) : le mât et les obstacles que voit le logiciel de trajectoire, en quatre vues.
// On touche une vue pour l'agrandir, puis encore pour revenir aux quatre vues. Les boutons Caméra font de même (clavier).
const NOMS_POINTS = () => Object.fromEntries(LISTE_POINTS.map(n => [n, t('p_' + n)]));
function remplirTraj() {
  const P = sys.points, manque = ['LIMSUP', 'LIMINF'].filter(n => !P[n]).map(n => t('p_' + n));
  $('hmi-param').innerHTML = `<div class="hp-tete"><b class="hp-titre" id="hp-t">${t('vt_titre')}</b></div>
    <div class="vt-zone" id="vt-zone"></div>
    <div class="vt-cams" role="group" aria-label="${t('vt_cams')}">${[0, 1, 2, 3].map(i => `<button class="btn petit" data-vcam="${i}" aria-pressed="false">${t('vt_camera').replace('{n}', i + 1)}</button>`).join('')}</div>
    <p class="dg-legende vt-legende"><span><i class="vt-c violet" aria-hidden="true"></i> ${t('vt_limites')}</span><span><i class="vt-c rouge" aria-hidden="true"></i> ${t('vt_rodbot')}</span><span><i class="vt-c vert" aria-hidden="true"></i> ${t('vt_mat')}</span></p>
    <p class="hp-note vt-manque" id="vt-manque"${manque.length ? '' : ' hidden'}>⚠️ ${t('vt_sans_limites').replace('{l}', manque.join(', '))}</p>
    <p class="hp-note">ℹ️ ${t('vt_note')}</p>`;
  if (!vueTraj) vueTraj = new VueTrajectoire(rb, sys);
  // les canevas de la vue sont gardés : on les remet dans la page (un seul contexte WebGL)
  const cv = vueTraj.canvas;
  cv.setAttribute('role', 'img'); cv.setAttribute('aria-labelledby', 'hp-t');
  $('vt-zone').append(cv, vueTraj.calque);
  const choisir = g => { vueTraj.grande = g; majCams(); majTraj(true); };
  cv.onclick = e => { const r = cv.getBoundingClientRect(); vueTraj.toucher(e.clientX - r.left, e.clientY - r.top, r.width, r.height); majCams(); majTraj(true); };
  document.querySelectorAll('[data-vcam]').forEach(b => b.onclick = () => { const i = +b.dataset.vcam; choisir(vueTraj.grande === i ? null : i); });
  majCams(); majTraj(true);
}
function majCams() { document.querySelectorAll('[data-vcam]').forEach(b => b.setAttribute('aria-pressed', String(vueTraj && vueTraj.grande === +b.dataset.vcam))); }
function majTraj(force) {
  if (ihm.page !== 'traj' || !vueTraj || (!force && $('panneau').hidden)) return;
  if (!vueTraj.canvas.isConnected) return;
  // limites enregistrées (ou effacées) pendant que la vue est ouverte : l'avertissement suit
  const manque = ['LIMSUP', 'LIMINF'].filter(n => !sys.points[n]).map(n => t('p_' + n)), m = $('vt-manque');
  if (m) { const txt = '⚠️ ' + t('vt_sans_limites').replace('{l}', manque.join(', ')); m.hidden = !manque.length; if (manque.length && m.textContent !== txt) m.textContent = txt; }
  const dpr = Math.min(window.devicePixelRatio || 1, qualite.etat().niveau === 'basse' ? 1 : 1.5);
  vueTraj.dessiner({ camera: t('vt_camera'), points: NOMS_POINTS() }, dpr);
}
// Qualité de l'image (qualite.js) : automatique selon l'appareil, ou choisie. Le choix est gardé sur l'appareil.
function remplirQualite() {
  const q = qualite.etat(), choix = ['auto', 'haute', 'moyenne', 'basse'];
  const actuel = q.choix === 'auto' ? ' ' + t('q_actuel').replace('{n}', t('q_' + q.niveau).toLowerCase()) : '';
  $('menu-qualite').innerHTML = `<h4 id="q-t">${t('q_titre')}</h4>
    <div class="q-choix" role="radiogroup" aria-labelledby="q-t">${choix.map(k => `<button class="btn${q.choix === k ? ' actif' : ''}" role="radio" aria-checked="${q.choix === k}" data-q="${k}">${t('q_' + k)}</button>`).join('')}</div>
    <p class="note">ℹ️ ${t('q_aide_' + q.choix)}${actuel} ${t('q_note')}</p>`;
  document.querySelectorAll('[data-q]').forEach(b => b.onclick = () => {
    const k = b.dataset.q; qualite.choisir(k); remplirQualite();
    const nb = document.querySelector(`[data-q="${k}"]`); if (nb) nb.focus();
  });
}
// descente automatique (image lente) : on le dit, et la fenêtre des scénarios ouverte se met à jour
addEventListener('rodbot:qualite', () => { ui.toast(t('q_lente')); if (!$('menu').hidden) remplirQualite(); });
function remplirAide() {
  remplirAideCorps();
  // au doigt : PINCE et le levier du grappin se tiennent à deux doigts, comme sur la vraie télécommande
  if (geste()) $('aide-corps').firstElementChild.insertAdjacentHTML('afterend', `<p>👉 ${t('t_pince_doigt')}</p>`);
}
// Guide de dépannage du manuel (section 12) : ses trois pages, gardées sur l'appareil avec celles de la formation (sw.js).
// Sur un écran étroit, elles s'ouvrent agrandies (texte lisible, on glisse) ; « Agrandir » montre la page entière.
const PAGES_GUIDE = { fr: [67, 68, 69], en: [63, 64, 65] };
function remplirGuide() {
  if ($('guide').hidden) return;
  const en = lang() === 'en';
  $('gd-pages').replaceChildren(...PAGES_GUIDE[en ? 'en' : 'fr'].map(n => {
    const p = document.createElement('div'), i = document.createElement('img');
    p.className = 'gd-p'; i.width = 1275; i.height = 1650; i.alt = t('guide_page').replace('{p}', n);
    i.onerror = () => { p.textContent = t('guide_absent').replace('{p}', n); };
    i.src = `../img/manual${en ? '-en' : ''}/p${n}.jpg`; p.append(i);
    return p;
  }));
}
const agrandirGuide = oui => { $('gd-pages').classList.toggle('zoom', oui); $('gd-zoom').setAttribute('aria-pressed', String(oui)); };
function ouvrirGuide() { ui.viderToasts(); ui.fenetre('guide', true); remplirGuide(); agrandirGuide($('gd-pages').clientWidth < 520); }

// Fenêtre « Commandes » : une partie par tâche, repliée sous un titre court. Le clavier et la manette de jeu viennent
// d'abord, ouverts, pour qui s'en sert ; au doigt, ils passent en dernier.
function remplirAideCorps() {
  const en = lang() === 'en', doigt = !!geste();
  const intro = en ? '<p>👉 Use the remote on screen (touch or mouse), the keyboard or a USB gamepad.</p>' : '<p>👉 Utilisez la télécommande à l’écran (tactile ou souris), le clavier ou une manette de jeu USB.</p>';
  const [clavier, ...parties] = en ? [
    ['⌨️ Keyboard and gamepad', `<table><tr><th>Remote</th><th>Keyboard</th><th>Gamepad</th></tr>
        <tr><td>JS1 (left joystick)</td><td>W A S D, twist Q E</td><td>Left stick, LB RB</td></tr>
        <tr><td>JS3 (right joystick)</td><td>I J K L, twist U O</td><td>Right stick, LT RT</td></tr>
        <tr><td>JS2 gripper toggle</td><td>R (up) F (down)</td><td>D-pad up / down</td></tr>
        <tr><td>Green PINCE button (gripper enable)</td><td>Space</td><td>A</td></tr>
        <tr><td>Yellow TRAJ button (path enable)</td><td>T</td><td>Y</td></tr>
        <tr><td>E-stop (GSS)</td><td>X (hold 1 s to release)</td><td>B (hold 1 s to release)</td></tr>
        <tr><td>COMMENCER (Start)</td><td>Enter</td><td>Start</td></tr>
        <tr><td>ATTENTE (Standby) / DIRECT / LINÉAIRE (Linear) / DÉP. LENTE (Crawl) / STABS (Jacks)</td><td>1 2 3 4 5 (hold 2 or 3 for 3 s = PATH settings)</td><td>Back / D-pad left / right</td></tr>
        <tr><td>PTS AUTO ↑↓ · ENR (save) / SUPPRIMER (delete)</td><td>Page Up / Down · Home / End</td><td></td></tr>
        <tr><td>KLAXON (horn) · GYROPHARE (amber strobe) · Magnet · Rabbit / Turtle</td><td>H · G · M · V</td><td>X · · RS · LS</td></tr>
        <tr><td>Move (safe spots)</td><td>P</td><td></td></tr>
        <tr><td>Windows</td><td>Esc closes the top window · ? opens this help</td><td></td></tr></table>`],
    ['🎮 The remote on screen', `<p>ℹ️ The real remote is engraved in French, in both manuals. The simulator shows the same words. The English name is in brackets.</p>
        <p>👉 On screen: put a finger on a joystick, then slide. Where the finger lands is the center.</p>
        <p>🛑 E-stop: one press locks it. To release it, hold it 1 second (on the real remote, you twist it).</p>
        <p>ℹ️ The joysticks follow the real remote and the manual tables (pages 21 and 22).</p>`],
    ['🪝 Pick a rod', `<p>👉 To pick a rod: magnet ON, gripper open. Rotate the gripper in line with the rod and set it on the rod. Lift it 10 cm, then close the gripper.</p><p>⚠️ The e-stop cuts the magnet: a rod that is not clamped falls.</p>`],
    ['⛏️ Hand the rod to the drill', `<p>👉 To hand the rod to the drill: present it in the drill mast, box end up. Wait until the rotation head holds it. Then open the gripper and turn the magnet off.</p>`],
    ['⬆️ Pull a rod out (scenario 7)', `<p>👉 To pull a rod out (scenario 7): wait until the head presents it. Bring the open gripper around the rod, at its center, then close it. Hold still: the head lets the rod go. Store it in a free spot in the tub.</p>`],
    ['↔️ DIRECT and LINÉAIRE (Linear) modes', `<p>⚠️ DIRECT mode: left joystick forward, the arm goes DOWN. Back, the arm goes UP. In the French manual, the page 22 table is reversed for the hoist in DIRECT mode. The simulator follows the real remote.</p>
        <p>👉 LINÉAIRE mode (Linear, orange labels): the gripper moves in a straight line. Left joystick: UP, DOWN, LEFT, RIGHT. Right joystick: IN brings the gripper closer to the RodBot, OUT moves it away.</p>`],
    ['🟡 Path (TRAJ)', `<p>👉 Path: hold TRAJ and push the right joystick. Left: to the DRILL. Right: to the RACK. Once the arm moves, you can release TRAJ: keep holding the joystick.</p>
        <p>👉 PTS AUTO (path point switch), outside the PATH settings: choose where the path goes. Rack side: RACK 1 or RACK 2. Drill side: DRILL or STAGING. The chosen points are green on the screen.</p>`],
    ['🦿 Jacks (STABS)', `<p>👉 STABS mode (jacks):</p>
        <ul><li>Left joystick forward or back: front right jack, up or down.</li>
        <li>Left joystick left or right: front left jack, up or down.</li>
        <li>Right joystick forward or back: both rear jacks, up or down.</li>
        <li>JS2 toggle up or down: all 4 jacks, up or down.</li></ul>`],
    ['🔋 Change the battery (scenario 8)', `<p>👉 To change the remote battery (scenario 8, manual 10.1):</p>
        <ol><li>24 V panel: switch to LOCAL.</li>
        <li>Turn the remote off: press its e-stop.</li>
        <li>Change the battery: 🔋 button under the remote.</li>
        <li>Turn it back on: release the e-stop, then COMMENCER (Start) twice.</li>
        <li>On the panel, the Radio light must be green.</li>
        <li>Switch back to REMOTE, then press the safety reset.</li></ol>
        <p>🛑 Battery removed with the remote on, in REMOTE: e-stop. The RodBot AND the drill stop.</p>`],
    ['✅ Start-of-shift checks (scenario 10)', `<p>👉 Start-of-shift checks (scenario 10, manual 13.2): test each e-stop with the RodBot reset. E-stops: at least every week (manual p. 67).</p>
        <ul><li>Remote: test in REMOTE only. Then release its e-stop, COMMENCER (Start) twice, safety reset.</li>
        <li>Panel and chassis: in the 24 V panel window. Lever e-stop: in the Manual levers window.</li>
        <li>After each test: release the e-stop (hold 1 s), then safety reset.</li>
        <li>Then, without a rod: move each joint both ways, close and reopen the gripper.</li></ul>
        <p>🛑 An e-stop that does not stop the RodBot: stop using it. Press 📋 Report a problem.</p>`],
    ['🔧 Nothing moves? Troubleshooting (scenario 9)', `<p>⚠️ Remote on, in REMOTE, but nothing moves? Look for a fault on the remote screen, then in HMI ⚠️ Alarms. Tap the fault row, then Clear fault (manual 7.1.7).</p>
        <p>👉 Troubleshooting (scenario 9): read the symptom. Look it up in the troubleshooting guide of the manual (section 12). Fix the cause, then get the RodBot working again.</p>
        <p><button class="btn" data-guide>${t('guide_titre')}</button></p>
        <p>🛑 An encoder is red on the 📊 Diagnostics screen: stop moving the RodBot. Press 📋 Report a problem.</p>`],
    ['⚙️ Speed and HMI screens', `<p>⚙️ Moves too quick? Open the 24 V panel, then System Settings. Curves 1 to 3 give finer control at the start of the stroke (manual 8.4).</p>
        <p>⚙️ A joint still too fast? Press ▶ in System Settings. Lower its valve limit, from 10 to 100% (manual 8.5).</p>
        <p>📊 HMI, Diagnostics: encoders, valves and machine inputs (manual 9). In ARM mode, valves 108 to 112 are red: this is normal.</p>
        <p>🦾 HMI, PATH View: the arm and the obstacles that the path planner sees (manual 7.1.8). Touch a view to enlarge it.</p>
        <p>🎯 HMI, Calibration (manual 8.1 and 8.2): encoder zero points and slew limits. Log in first with 🔑 Login. The user name and password are in the manual, section 7.1.5.</p>`],
  ] : [
    ['⌨️ Clavier et manette de jeu', `<table><tr><th>Télécommande</th><th>Clavier</th><th>Manette de jeu</th></tr>
        <tr><td>JS1 (manette gauche)</td><td>W A S D, torsion Q E</td><td>Levier gauche, LB RB</td></tr>
        <tr><td>JS3 (manette droite)</td><td>I J K L, torsion U O</td><td>Levier droit, LT RT</td></tr>
        <tr><td>Palette JS2 du grappin</td><td>R (haut) F (bas)</td><td>Croix haut / bas</td></tr>
        <tr><td>Bouton vert PINCE</td><td>Espace</td><td>A</td></tr>
        <tr><td>Bouton jaune TRAJ</td><td>T</td><td>Y</td></tr>
        <tr><td>Arrêt d’urgence (GSS)</td><td>X (tenir 1 s pour déverrouiller)</td><td>B (tenir 1 s pour déverrouiller)</td></tr>
        <tr><td>COMMENCER</td><td>Entrée</td><td>Start</td></tr>
        <tr><td>ATTENTE (mode VEILLE) / DIRECT / LINÉAIRE / DÉP. LENTE / STABS</td><td>1 2 3 4 5 (tenir 2 ou 3 pendant 3 s = réglage des points)</td><td>Back / croix gauche / droite</td></tr>
        <tr><td>PTS AUTO ↑↓ · ENR / SUPPRIMER</td><td>Page préc. / suiv. · Début / Fin</td><td></td></tr>
        <tr><td>KLAXON · GYROPHARE · Aimant · Lièvre / tortue</td><td>H · G · M · V</td><td>X · · RS · LS</td></tr>
        <tr><td>Se déplacer (places sûres)</td><td>P</td><td></td></tr>
        <tr><td>Fenêtres</td><td>Échap ferme la fenêtre du dessus · ? ouvre cette aide</td><td></td></tr></table>`],
    ['🎮 La télécommande à l’écran', `<p>👉 À l’écran : posez le doigt sur une manette, puis glissez. Le point où le doigt se pose est le centre.</p>
        <p>🛑 Arrêt d’urgence : un appui l’enclenche. Pour le déverrouiller, tenez-le 1 seconde (sur la vraie, on le tourne).</p>
        <p>ℹ️ Les manettes suivent la télécommande réelle et les tableaux du manuel (pages 22 et 23).</p>`],
    ['🪝 Prendre une tige', `<p>👉 Prendre une tige : aimant SOUS TENSION, grappin ouvert. Tournez le grappin dans l’axe de la tige et posez-le dessus. Levez-la de 10 cm, puis fermez le grappin.</p><p>⚠️ L’arrêt d’urgence coupe l’aimant : une tige non serrée tombe.</p>`],
    ['⛏️ Livrer la tige à la foreuse', `<p>👉 Donner la tige à la foreuse : présentez-la dans le mât de la foreuse, bout femelle en haut. Attendez que la tête de rotation la tienne. Ouvrez ensuite le grappin et coupez l’aimant.</p>`],
    ['⬆️ Remonter une tige (scénario 7)', `<p>👉 Remonter une tige (scénario 7) : attendez que la tête la présente. Amenez le grappin ouvert autour de la tige, à son centre, puis fermez-le. Ne bougez plus : la tête lâche la tige. Rangez-la dans une place libre du bac.</p>`],
    ['↔️ Modes DIRECT et LINÉAIRE', `<p>⚠️ Mode DIRECT : manette gauche vers l’avant, le mât DESCEND. Vers l’arrière, le mât MONTE. Le tableau français de la page 22 est inversé pour le levage en mode DIRECT. Le simulateur suit la télécommande réelle.</p>
        <p>👉 Mode LINÉAIRE (étiquettes orange) : le grappin se déplace en ligne droite. Manette gauche : HAUT, BAS, GAUCHE, DROITE. Manette droite : INT. rapproche le grappin du RodBot, EXT. l’éloigne.</p>`],
    ['🟡 Trajectoire (TRAJ)', `<p>👉 Trajectoire : tenez TRAJ et poussez la manette droite. À gauche : vers la FOREUSE. À droite : vers le PLATEAU. Dès que le mât bouge, TRAJ peut être lâché : gardez la manette tenue.</p>
        <p>👉 PTS AUTO, hors du réglage des points : choisir où va la trajectoire. Côté bac : PLATEAU 1 ou PLATEAU 2. Côté foreuse : FOREUSE ou ATTENTE. Les points choisis sont en vert à l’écran.</p>`],
    ['🦿 Stabilisateurs (STABS)', `<p>👉 Mode STABS (stabilisateurs) :</p>
        <ul><li>Manette gauche avant ou arrière : stabilisateur avant droit, monter ou descendre.</li>
        <li>Manette gauche à gauche ou à droite : stabilisateur avant gauche, monter ou descendre.</li>
        <li>Manette droite avant ou arrière : les 2 stabilisateurs arrière, monter ou descendre.</li>
        <li>Levier JS2 haut ou bas : les 4 stabilisateurs, monter ou descendre.</li></ul>`],
    ['🔋 Changer la batterie (scénario 8)', `<p>👉 Changer la batterie de la télécommande (scénario 8, manuel 10.1) :</p>
        <ol><li>Panneau 24 V : sélecteur sur LOCAL.</li>
        <li>Éteignez la télécommande : appuyez sur son arrêt d’urgence.</li>
        <li>Changez la batterie : bouton 🔋 sous la télécommande.</li>
        <li>Rallumez-la : déverrouillez l’arrêt d’urgence, puis COMMENCER 2 fois.</li>
        <li>Au panneau, le voyant Radio doit être vert.</li>
        <li>Remettez le sélecteur sur À DISTANCE, puis faites le réarmement de sécurité.</li></ol>
        <p>🛑 Batterie retirée télécommande allumée, en À DISTANCE : arrêt d’urgence. Le RodBot ET la foreuse s’arrêtent.</p>`],
    ['✅ Vérifications du début de quart (scénario 10)', `<p>👉 Vérifications du début de quart (scénario 10, manuel 13.2) : testez chaque arrêt d’urgence, RodBot réarmé. Arrêts d’urgence : au moins chaque semaine (manuel p. 72).</p>
        <ul><li>Télécommande : essai en À DISTANCE seulement. Ensuite, déverrouillez son arrêt d’urgence, COMMENCER 2 fois, réarmement.</li>
        <li>Panneau et châssis : fenêtre Panneau 24 V. Leviers : fenêtre Leviers manuels.</li>
        <li>Après chaque essai : déverrouillez l’arrêt d’urgence (tenir 1 s), puis réarmement de sécurité.</li>
        <li>Ensuite, sans tige : bougez chaque articulation dans les deux sens, fermez et rouvrez le grappin.</li></ul>
        <p>🛑 Un arrêt d’urgence n’arrête pas le RodBot : ne l’utilisez plus. Appuyez sur 📋 Signaler un problème.</p>`],
    ['🔧 Rien ne bouge ? Dépannage (scénario 9)', `<p>⚠️ Télécommande allumée, À DISTANCE, mais rien ne bouge ? Cherchez un défaut sur l’écran de la télécommande, puis dans ⚠️ Alarmes à l’IHM. Touchez la ligne du défaut, puis Effacer le défaut (manuel 7.1.7).</p>
        <p>👉 Dépannage (scénario 9) : lisez le symptôme. Cherchez-le dans le guide de dépannage du manuel (section 12). Corrigez la cause, puis remettez le RodBot au travail.</p>
        <p><button class="btn" data-guide>${t('guide_titre')}</button></p>
        <p>🛑 Un codeur est rouge à l’écran 📊 Diagnostics : ne bougez plus le RodBot. Appuyez sur 📋 Signaler un problème.</p>`],
    ['⚙️ Vitesse et écrans de l’IHM', `<p>⚙️ Mouvements trop vifs ? Ouvrez Panneau 24 V, puis Paramètres système. La courbe 1 à 3 donne plus de précision au début de la course (manuel 8.4).</p>
        <p>⚙️ Une articulation encore trop rapide ? Touchez ▶ dans Paramètres système. Baissez sa limite de valve, de 10 à 100 % (manuel 8.5).</p>
        <p>📊 IHM, Diagnostics : codeurs, valves et entrées de la machine (manuel 9). En mode MÂT, les valves 108 à 112 sont rouges : c’est normal.</p>
        <p>🦾 IHM, Vue TRAJECTOIRE : le mât et les obstacles que voit la trajectoire (manuel 7.1.8). Touchez une vue pour l’agrandir.</p>
        <p>🎯 IHM, Étalonnage (manuel 8.1 et 8.2) : point zéro des codeurs et limites de pivotement. Connectez-vous d’abord avec 🔑 Connexion. Le nom d’utilisateur et le mot de passe sont dans le manuel, section 7.1.5.</p>`],
  ];
  if (doigt) parties.push(clavier); else parties.unshift(clavier);
  $('aide-corps').innerHTML = `<p class="regle">${t('q_regle')}</p>` + intro + parties.map(p => `<details class="aide-p"${p === clavier && !doigt ? ' open' : ''}><summary>${p[0]}</summary>${p[1]}</details>`).join('');
  document.querySelectorAll('[data-guide]').forEach(b => { b.onclick = () => ouvrirGuide(); });
}

// Un scénario noté en cours ne se perd pas d'un seul toucher : la question d'abord, « Continuer » sous le doigt.
const scenarioNote = () => !!evalu && !!evalu.sc && !evalu.sc.libre && !evalu.fini;
function quitterScenario(suite) {
  if (!scenarioNote()) { suite(); return; }
  $('qt-quitter').onclick = () => { ui.fenetre('quitter', false); suite(); };
  ui.viderToasts();   // au téléphone, un message encore affiché cacherait la question
  ui.fenetre('quitter', true); $('qt-continuer').focus({ preventScroll: true });
}

function lancerScenario(sc) {
  // simulation continue : on garde la machine et les tiges telles quelles, sauf pour les démarrages qui exigent un état précis
  ctx.f = {}; intrus = null;
  if (travailleur) travailleur.rentre = { t: 0 };   // la personne de l'essai d'avant rentre à sa place en marchant (majIntrus)
  // scénario 6 sans le personnage (fichier non chargé) : il ne peut pas être noté, on le dit clairement
  if (sc.intrus && !travailleur) sc = { ...sc, libre: true, desc: 's6_sans_personne' };
  if (sc.intrus && travailleur) intrus = { etat: 'attend', t: 0 };
  ctx.intrus = intrus;
  evalu.demarrer(sc);
  if (reperes) reperes.raz();   // repère « quoi faire » : allumé avant, il donnait la réponse du dépannage
  if (travailleur && exposition(travailleur.position).mat) ui.toast(t('q_personne'));   // elle en sort : on attend
  // repères au sol : la zone jaune du déplacement, ou le poste de travail quand le scénario y ramène la machine
  // (retour devant la foreuse, ou scénario 5 relancé alors que la machine est déjà dans la zone jaune)
  env.zoneJaune.visible = !!sc.zone && !ctx.f.versPoste;
  env.zonePoste.visible = evalu.etapes.some(e => e.poste) || !!ctx.f.versPoste;
}

// Carte « Pratiquer » de la formation : ?scenario=s1 à s10 ouvre ce scénario, la consigne dépliée. Autre valeur : la pratique libre.
// L'adresse le perd au départ : recharger la page ensuite ne le relance pas. Vrai si le scénario est lancé.
let demande = SCENARIOS.find(s => !s.libre && s.id === new URLSearchParams(location.search).get('scenario')) || null;
function debut() {
  const sc = scenarioNote() ? null : demande, u = new URL(location.href); demande = null;
  if (u.searchParams.has('scenario')) { u.searchParams.delete('scenario'); try { history.replaceState(history.state, '', u); } catch (e) {} }
  armerRetour();
  if (sc) { lancerScenario(sc); ui.plier(false); }
  if (valvesLimitees()) ui.toast(t('limite_ihm'));   // réglage gardé d'une visite à l'autre : la machine est lente, on dit pourquoi
  return !!sc;
}

// ---------- Retour (touche ou geste du téléphone, bouton du navigateur) ----------
// Il quittait la page d'un coup, en plein scénario noté ou une fenêtre ouverte. Des entrées d'historique posées au-dessus de la page
// l'arrêtent : il ferme ce qui est ouvert, sinon il demande « Quitter le scénario ? », sinon il revient à la page d'avant.
// Simulateur ouvert sans page d'avant (code QR, onglet neuf) : la formation prend sa place. Jamais de page ajoutée : pas de boucle.
// Trois entrées : Chrome saute celles posées sans toucher l'écran. Trois Retours de suite, sans rien toucher, sont donc entendus.
const ENTREES = 3;
const hauteur = () => (history.state && history.state.simRetour) || 0;   // entrées au-dessus de la page
let ici = 0, sortie = false, questionA = -1e4;
function armerRetour() {
  try {
    let e = history.state;
    if (!e || e.simRetour === undefined) {
      const n = window.navigation && window.navigation.currentEntry;
      e = { simRetour: 0, avant: n ? n.index > 0 : history.length > 1 && document.referrer.startsWith(location.origin + '/') };
    }
    const u = new URL(location.href); if (u.searchParams.has('lang')) u.searchParams.set('lang', lang());   // la langue a pu changer depuis cette entrée
    history.replaceState(e, '', u);
    for (let k = e.simRetour + 1; k <= ENTREES; k++) history.pushState({ ...e, simRetour: k }, '', u);
  } catch (err) {}   // historique refusé (page intégrée) : Retour quitte la page, comme avant
  ici = hauteur();
}
function partir() {
  const k = hauteur();
  if (history.state && history.state.avant) history.go(-k - 1);
  else if (k) { sortie = true; history.go(-k); }   // d'abord au pied des entrées : rien du simulateur ne reste sous la formation
  else location.replace($('lien-retour').href);
}
function brancherRetour(fermerDessus) {
  ici = hauteur();   // page rechargée : les entrées sont encore là
  addEventListener('popstate', () => {
    const k = hauteur(), recule = k < ici; ici = k;
    if (sortie) { location.replace($('lien-retour').href); return; }
    if (!recule) return;   // « Avancer »
    if (performance.now() - questionA > 600 && !fermerDessus()) {   // double appui : la question reste
      if (!scenarioNote() || !$('chargement').hidden) { partir(); return; }   // affichage interrompu : la question serait cachée dessous
      quitterScenario(partir); questionA = performance.now();
    }
    armerRetour();
  });
  addEventListener('pageshow', e => { if (e.persisted) { sortie = false; armerRetour(); } });
}

// panne : impose la cause du prochain scénario 9 (essais), ex. SIM.panne('cle')
// defaut : impose l'arrêt d'urgence défectueux du prochain scénario 10, ex. SIM.defaut('chassis') ou SIM.defaut('aucun')
window.SIM = { get travailleur() { return travailleur; }, avancer: s => { for (let i = 0; i < s * 30; i++) logique(1 / 30); }, panne: id => { ctx.panneVoulue = id; }, defaut: id => { ctx.defautVoulu = id; },get rb() { return rb; }, get sys() { return sys; }, get vueTraj() { return vueTraj; }, get tactile() { return tactile; }, get reperes() { return reperes; }, get evalu() { return evalu; }, marcher: id => marcher(id), postes: () => postes().map(({ c, ...q }) => ({ ...q, L: c ? c.L : null })), get operateur() { return { pos: OP.pos.clone(), dir: OP.dir.clone(), marche: !!marche, poste: posteIci(), etat: etatOp() }; }, R, THREE, camera, controls, scene, foreuse, env, vue, renderer, qualite: (niveau, options) => niveau === undefined ? qualite.etat() : qualite.choisir(niveau, options) };
demarrer().catch(e => {
  console.error(e);
  const detail = (e && e.message) || String(e);
  if (garde && e && e.fichier) { garde.echec('fichier', detail); return; }
  if (garde) { garde.echec('demarrage', detail); return; }
  // sans la garde de index.html : message bilingue et bouton pour réessayer
  const boite = document.createElement('div'), p = document.createElement('p'), b = document.createElement('button');
  boite.className = 'ch-boite'; p.textContent = avis('demarrage') + ' ' + detail;
  b.className = 'btn'; b.textContent = avis('reessayer'); b.onclick = () => location.reload();
  boite.append(p, b); $('chargement').replaceChildren(boite); $('chargement').hidden = false;
});
