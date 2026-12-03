// Simulateur opérateur RodBot LP : assemblage de la scène, boucle, fenêtres.
import * as THREE from 'three';
import { GLTFLoader, OrbitControls, RoomEnvironment, MeshoptDecoder, SkeletonUtils } from 'three-addons';
import { t, lang, setLang, appliquer } from './i18n.js';
import { construireGalerie, construireForeuse, FOREUSE } from './env.js';
import { RodBot, JOINTS, VITESSES } from './machine.js';
import { R, initTelecommande, lireEntrees, dessinerTelecommande } from './remote.js';
import { Systeme, LISTE_POINTS } from './controle.js';
import { SCENARIOS, Evaluation, GRAVITE } from './scenarios.js';
import { Travailleur } from './travailleur.js';

// La version vient de l'adresse du script (index.html) : un seul endroit à incrémenter.
// La version vient de la balise de la page. L'adresse du module ne suffit pas : hors ligne, le service worker
// peut servir la copie précachée, sans le paramètre de version.
const balise = document.querySelector('script[type="module"][src*="js/main.js"]');
export const VERSION = ((balise && balise.getAttribute('src').match(/[?&]v=([0-9.]+)/)) || [])[1] || 'dev';
const $ = id => document.getElementById(id);
appliquer();
$('version').textContent = 'v' + VERSION;

// ---------- rendu ----------
const canvas = $('c3d');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, 2));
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
const foreuse = construireForeuse(scene);

// Lampe frontale de l'opérateur (suit la caméra)
const frontale = new THREE.SpotLight(0xfff6e8, 14, 14, 0.42, 0.6, 1.4);
camera.add(frontale); frontale.position.set(0, 0.05, 0); frontale.target.position.set(0, -0.15, -1); camera.add(frontale.target);
scene.add(camera);

// ---------- chargement ----------
const mgr = new THREE.LoadingManager();
mgr.onProgress = (u, a, b) => { $('ch-prog').value = a / b; };
const loader = new GLTFLoader(mgr); loader.setMeshoptDecoder(MeshoptDecoder);
const charge = url => new Promise((ok, ko) => loader.load(url, ok, ev => { if (ev.total) $('ch-prog').value = ev.loaded / ev.total; }, ko));

let rb, sys, evalu, travailleur = null, intrus = null;
const ctx = { f: {}, foreuse };
const ui = {};
const bus = {
  toast: (m, c) => ui.toast(m, c),
  evt: (n, d) => { if (evalu) evalu.evt(n, d); if (n === 'au' && intrus) intrus.au = true; },
  faute: code => { if (evalu) evalu.faute(code); },
};

// feux de la machine (manuel 6.6, livre de pièces : feux de travail du grappin)
let ambre = null, ambreLum, feuxGrappin, feuxAv, feuxAr;
function feux() {
  rb.racine.traverse(o => {
    if (o.isMesh && o.material && /Gyrophare/.test(o.material.name)) { o.material = o.material.clone(); ambre = o.material; }
  });
  ambreLum = new THREE.PointLight(0xffa21a, 0, 5, 2); ambreLum.position.set(-1.09, 1.75, -0.33); rb.racine.add(ambreLum);
  const spot = (c, i) => { const s = new THREE.SpotLight(c, i, 9, 0.7, 0.5, 1.5); return s; };
  feuxGrappin = spot(0xffffff, 0); feuxGrappin.position.set(-0.73, -0.05, 0); rb.n.incl.add(feuxGrappin); feuxGrappin.target.position.set(-0.73, -2, 0); rb.n.incl.add(feuxGrappin.target);
  feuxAv = spot(0xfff2dd, 0); feuxAv.position.set(-1.5, 1.2, 0); rb.racine.add(feuxAv); feuxAv.target.position.set(-5, 0, 0); rb.racine.add(feuxAv.target);
  feuxAr = spot(0xfff2dd, 0); feuxAr.position.set(1.5, 1.2, 0); rb.racine.add(feuxAr); feuxAr.target.position.set(5, 0, 0); rb.racine.add(feuxAr.target);
}

async function demarrer() {
  const [g, w] = await Promise.all([charge('assets/rodbot-v7-sim.glb'), charge('assets/travailleur.glb').catch(() => null)]);
  rb = new RodBot(g, scene);
  // Poste de l'opérateur : la télécommande sur son trépied reste hors de la zone du mât (manuel 11.6.4.4)
  const poste = rb.racine.getObjectByName('PROP_REMOTE_STATION');
  if (poste) { scene.attach(poste); poste.position.set(POSTE.x, 0, POSTE.z); poste.rotation.set(0, Math.atan2(-OP.dir.x, -OP.dir.z), 0); poste.updateMatrixWorld(true); }
  feux();
  sys = new Systeme(rb, foreuse, bus);
  Object.assign(ctx, { rb, sys });
  sys.defautPoints();
  if (w) { travailleur = new Travailleur(w, scene); travailleur.placer(REPOS.x, REPOS.z, -Math.PI / 2); }
  evalu = new Evaluation(ctx, ui);
  ctx.intrus = null;
  const els = initTelecommande();
  initUI();
  vue('op');
  $('chargement').hidden = true;
  lancerScenario(SCENARIOS[0]);
  horsLigne();
  let prec = performance.now();
  const image = () => { const now = performance.now(); const dt = Math.min(0.05, (now - prec) / 1000); prec = now; boucle(dt, els); };
  renderer.setAnimationLoop(image);
  // essais automatiques : arrêter l'affichage pour avancer la logique seule
  window.SIM.pause = oui => { renderer.setAnimationLoop(oui ? null : image); if (!oui) prec = performance.now(); };
  window.SIM.image = () => boucle(0, els);
}

// Hors ligne (sous terre) : le service worker de l'app précache le code du simulateur.
// Les modèles et les textures sont gardés à leur premier chargement. Si la page a démarré avant
// le service worker, on lui repasse ces fichiers (déjà dans le cache HTTP) pour qu'il les garde.
function horsLigne() {
  let natif = false;
  try { natif = !!(window.Capacitor && window.Capacitor.isNativePlatform && window.Capacitor.isNativePlatform()); } catch (e) {}
  // Dans l'application Android (APK), tout est déjà sur l'appareil : aucun service worker.
  if (natif || !('serviceWorker' in navigator) || !location.protocol.startsWith('http')) return;
  const sw = navigator.serviceWorker, controleAuDepart = !!sw.controller;
  let amorce = false;
  const amorcer = () => {
    if (amorce) return; amorce = true;
    for (const e of performance.getEntriesByType('resource')) {
      if (e.name.startsWith(location.origin) && /\.(?:glb|jpg|png|webp|hdr)(?:\?|$)/.test(e.name)) fetch(e.name).catch(() => {});
    }
  };
  const precache = () => sw.ready.then(r => { if (r.active) r.active.postMessage({ type: 'PRECACHE' }); }).catch(() => {});
  sw.addEventListener('controllerchange', () => { if (!controleAuDepart) amorcer(); });
  sw.register('../sw.js').then(reg => { try { reg.update(); } catch (e) {} return sw.ready; })
    .then(() => { if (!controleAuDepart && sw.controller) amorcer(); }).catch(() => {});
  precache();
  window.addEventListener('online', precache);
}

// ---------- personne près de la machine (manuel 11.6 et 11.6.4.4) ----------
// Exposée : dans la zone du mât (3,4 m du pivot) ou à moins de 1,5 m du châssis.
const ZONE_MAT = 3.4, PRES_CHASSIS = 1.5, DELAI_REACTION = 2;
const GABARIT = { x0: -1.9, x1: 1.5, z: 0.86 };   // emprise du châssis au sol, repère de la machine (à recaler si le modèle change)
function exposition(p) {
  const piv = rb.axePivot(new THREE.Vector3());
  const l = rb.racine.worldToLocal(new THREE.Vector3(p.x, 0, p.z));
  const dx = Math.max(GABARIT.x0 - l.x, 0, l.x - GABARIT.x1), dz = Math.max(Math.abs(l.z) - GABARIT.z, 0);
  return { mat: Math.hypot(p.x - piv.x, p.z - piv.z) < ZONE_MAT, chassis: Math.hypot(dx, dz) < PRES_CHASSIS };
}
// Ce que l'opérateur commande : on juge son geste, pas le mouvement qui finit de s'amortir.
const manettes = () => { const a = R.js1, b = R.js3; return !!(a.x || a.y || a.tw || b.x || b.y || b.tw || R.js2); };
const levierTenu = () => sys.hydrauliqueLocal && Object.values(levTenu).some(Boolean);
const commandeMat = () => (sys.actif && ['DIRECT', 'LINEAIRE', 'STABS'].includes(sys.mode) && manettes()) || levierTenu();   // mât, grappin, stabilisateurs
const commandeDonnee = () => (sys.actif && sys.mode !== 'VEILLE' && manettes()) || levierTenu();                              // toute commande traitée
const chenillesTournent = () => sys.roule && Math.abs(rb.chenilles.g) + Math.abs(rb.chenilles.d) > 0.04;

// Scénario 6 : où la personne s'arrête, à côté de la machine et dans la zone du mât (calculé par rapport au pivot)
function destinationIntrus() {
  const piv = rb.racine.worldToLocal(rb.axePivot(new THREE.Vector3()));
  const cote = Math.sign(rb.racine.worldToLocal(new THREE.Vector3(REPOS.x, 0, REPOS.z)).z) || 1;
  const p = rb.racine.localToWorld(new THREE.Vector3(piv.x + 1.21, 0, cote * 2.2));
  return { x: p.x, z: p.z };
}
function majIntrus(dt) {
  if (!intrus || !travailleur) return;
  const w = travailleur;
  intrus.t += dt;
  // la personne arrive 2,5 s après la saisie d'une tige, machine à son poste
  const posteFait = !evalu.etapes.some((e, i) => e.poste && !evalu.etat[i]);
  if (intrus.etat === 'attend' && posteFait && ctx.f.saisieBac && rb.tigeTenue) {
    intrus.tArme = (intrus.tArme || 0) + dt;
    if (intrus.tArme > 2.5) { intrus.etat = 'entre'; intrus.cible = destinationIntrus(); }
  }
  if (intrus.etat === 'entre' && w.allerVers(intrus.cible, dt)) { intrus.etat = 'dans'; intrus.tDans = 0; }
  if (intrus.etat === 'dans') { intrus.tDans += dt; if (intrus.tDans > 5 && ctx.f.arretPersonne) intrus.etat = 'sort'; }
  if (intrus.etat === 'sort' && w.allerVers(REPOS, dt)) intrus.etat = 'parti';
  // la zone du scénario est celle du mât (3,4 m du pivot) : c'est elle que l'opérateur surveille, machine sur ses stabilisateurs.
  // Elle est lue après le pas de la personne : le délai de réaction part de l'image où elle entre.
  const zone = exposition(w.position).mat;
  intrus.dansZone = zone;
  if (zone && !intrus.tEntree) intrus.tEntree = intrus.t;
  // réaction : plus aucune commande en moins de 2 s (manettes au neutre ou arrêt déclenché)
  if (intrus.tEntree && !ctx.f.arretPersonne) {
    if (!commandeDonnee()) ctx.f.arretPersonne = true;
    else if (intrus.t - intrus.tEntree > DELAI_REACTION) { bus.faute('f_reaction'); ctx.f.arretPersonne = true; }
  }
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
  majCamera(dt);
  controls.update();
  redim();
  renderer.render(scene, camera);
}
function logique(dt) {
  const gp = lireEntrees();
  $('manette-jeu').textContent = gp ? '🎮 ' + t('t_manette_ok') : '';
  const lev = leviersCmd();
  sys.pas(dt, lev);
  const ev = rb.majTiges(dt, foreuse, !sys.foreuseArretee);
  if (ev === 'descente') { ui.toast(t('t_foreuse_prend')); bus.evt('descente'); }
  if (ev === 'trou') { bus.evt('trou'); }
  majIntrus(dt);
  // personne exposée : aucune commande du mât si elle est dans sa zone, aucun roulage si elle est près du châssis.
  // Scénario 6 : l'opérateur a 2 s pour réagir à son entrée.
  if (travailleur) {
    const exp = exposition(travailleur.position);
    const grace = !!(intrus && intrus.tEntree && intrus.t - intrus.tEntree < DELAI_REACTION);
    if ((exp.mat && commandeMat() && !grace) || (exp.chassis && chenillesTournent())) bus.faute('f_personne');
  }
  if (travailleur) travailleur.maj(dt);
  evalu.pas();
  // feux
  const a = sys.voyantAmbre();
  if (ambre) { ambre.emissive = ambre.emissive || new THREE.Color(); ambre.emissive.setRGB(1, 0.55, 0.05); ambre.emissiveIntensity = a * 4; }
  ambreLum.intensity = a * 2.5 + (sys.gyro ? (Math.sin(sys.temps * 9) > 0 ? 3 : 0) : 0);
  const sousTension = sys.hmiPret && sys.radioOk;   // feux commandés par radio : sans lien avec la télécommande, ils s'éteignent
  feuxGrappin.intensity = sousTension && R.mat === 'bas' ? 26 : 0;
  feuxAv.intensity = sousTension && (R.trav === 'haut' || R.mat === 'haut') ? 30 : 0;
  feuxAr.intensity = sousTension && R.trav === 'bas' ? 30 : 0;
  // sons
  son(rb.enMouvement || sys.roule, sys.klaxonActif);
  // affichages
  if ((ui.tAff = (ui.tAff || 0) + dt) > 0.12) {
    ui.tAff = 0;
    $('ecran').innerHTML = sys.ecran();
    if (!$('panneau').hidden) $('hmi').innerHTML = sys.hmi();
    $('pn-commut').classList.toggle('distance', sys.distance);
    $('pn-arret').classList.toggle('enfonce', sys.auPanneau);
    $('pn-arret-chassis').classList.toggle('enfonce', sys.auChassis);
    $('lev-arret').classList.toggle('enfonce', sys.auLeviers);
    etiquettesManettes();
    const bi = $('b-incliner'), ki = R.incline ? 'redresser' : 'incliner';
    if (bi.dataset.t !== ki) { bi.dataset.t = ki; bi.textContent = t(ki); }
    bi.classList.toggle('actif', R.incline);
    if (evalu.sc && !evalu.sc.libre && !evalu.fini) $('m-temps').textContent = fmt((performance.now() - evalu.debut) / 1000);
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
  set('#js1 .g', L ? 'js1_g_l' : S ? 'js1_g_s' : 'js1_g'); set('#js1 .d', L ? 'js1_d_l' : S ? 'js1_d_s' : 'js1_d');
  set('#js3 .h', D ? 'js3_h_r' : S ? 'js3_h_s' : 'js3_h'); set('#js3 .bas', D ? 'js3_b_r' : S ? 'js3_b_s' : 'js3_b');
  // en STABS, la manette droite ne sert pas de gauche à droite (tableau « stabilisateurs » du manuel)
  set('#js3 .g', traj ? 'js3_g_t' : L ? 'js3_g_l' : S ? 'rien' : 'js3_g'); set('#js3 .d', traj ? 'js3_d_t' : L ? 'js3_d_l' : S ? 'rien' : 'js3_d');
  set('#js2 .ph', S ? 'js2_h_s' : 'ouvrir'); set('#js2 .pb', S ? 'js2_b_s' : 'fermer');
  document.getElementById('tele').dataset.mode = traj ? 'TRAJ' : m;
}

// ---------- caméras ----------
let modeVue = 'op';
// Poste de l'opérateur : trépied juste hors de la zone du mât (3,4 m du pivot), l'opérateur derrière
const POSTE = new THREE.Vector3(-3.2, 0, 2.4);
const REPOS = { x: 4.6, z: 2.3 };   // place du travailleur hors de la zone
const OP = { pos: new THREE.Vector3(), dir: new THREE.Vector3(-0.5 - POSTE.x, 0, -0.9 - POSTE.z).normalize() };
OP.pos.copy(POSTE).addScaledVector(OP.dir, -0.6).setY(1.66);
function vue(m) {
  modeVue = m;
  $('btn-vue').textContent = t(m === 'op' ? 'vue_op' : m === 'libre' ? 'vue_orbite' : 'vue_grappin');
  const op = m === 'op';
  // vue opérateur : il reste à son poste et tourne la tête (molette = jumelles)
  controls.enableZoom = !op; controls.enablePan = m === 'libre';
  controls.minDistance = op ? 0.02 : 0.8; controls.maxDistance = op ? 0.02 : 14;
  controls.minPolarAngle = op ? Math.PI * 0.22 : 0; controls.maxPolarAngle = op ? Math.PI * 0.72 : Math.PI * 0.495;
  controls.rotateSpeed = op ? -0.3 : 0.9;
  camera.fov = 55; camera.updateProjectionMatrix();
  if (op) { camera.position.copy(OP.pos); controls.target.copy(OP.pos).addScaledVector(OP.dir, 0.02).add(new THREE.Vector3(0, -0.0016, 0)); }
  if (m === 'libre') { camera.position.set(4.2, 3.4, 5.2); controls.target.set(0, 1.2, -0.5); }
  controls.update();
}
canvas.addEventListener('wheel', e => {
  if (modeVue !== 'op') return;
  e.preventDefault();
  camera.fov = Math.max(18, Math.min(60, camera.fov + Math.sign(e.deltaY) * 4)); camera.updateProjectionMatrix();
  controls.rotateSpeed = -0.3 * camera.fov / 55;
}, { passive: false });
function majCamera(dt) {
  if (modeVue === 'grappin') {
    const g = rb.pointSerrage(new THREE.Vector3());
    controls.target.lerp(g, Math.min(1, dt * 4));
    const piv = rb.axePivot(new THREE.Vector3());
    const dir = new THREE.Vector3(g.x - piv.x, 0, g.z - piv.z).normalize();
    const want = g.clone().addScaledVector(dir, -1.2).add(new THREE.Vector3(dir.z * 1.0, 0.7, -dir.x * 1.0));
    camera.position.lerp(want, Math.min(1, dt * 2));
  }
}
let lw = 0, lh = 0;
function redim() {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  if (w !== lw || h !== lh) { lw = w; lh = h; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
}

// ---------- sons (synthèse : moteur hydraulique, klaxon) ----------
let audio = null;
function son(hydro, klaxon) {
  if (!audio) return;
  const t0 = audio.ctx.currentTime;
  audio.hydro.gain.setTargetAtTime(hydro ? 0.06 : 0.0, t0, 0.15);
  audio.klax.gain.setTargetAtTime(klaxon ? 0.12 : 0, t0, 0.02);
}
function initAudio() {
  if (audio) return;
  try {
    const c = new AudioContext();
    const mk = (f, type) => { const o = c.createOscillator(); o.type = type; o.frequency.value = f; const g = c.createGain(); g.gain.value = 0; o.connect(g).connect(c.destination); o.start(); return g; };
    const h = mk(58, 'sawtooth'); const filt = c.createBiquadFilter(); filt.type = 'lowpass'; filt.frequency.value = 300;
    audio = { ctx: c, hydro: h, klax: mk(410, 'square') };
  } catch (e) {}
}
addEventListener('pointerdown', initAudio, { once: true }); addEventListener('keydown', initAudio, { once: true });

// ---------- leviers manuels (commande LOCAL) ----------
const LEVIERS = [['slew', 'J1 Pivotement / Slew'], ['epaule', 'J2 Levage / Boom'], ['tele', 'J3 Télescope'], ['poignet', 'J4 Poignet / Wrist'], ['rot', 'J5 Rotation'], ['incl', 'J6 Inclinaison / Tilt'], ['mach', 'Grappin / Gripper']];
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
  $('btn-langue').onclick = () => { setLang(lang() === 'en' ? 'fr' : 'en'); vue(modeVue); if (evalu.sc) ui.mission(evalu.sc, evalu); remplirMenu(); remplirAide(); };
  $('btn-vue').onclick = () => vue(modeVue === 'op' ? 'grappin' : modeVue === 'grappin' ? 'libre' : 'op');
  const ouvrir = id => { const el = $(id); el.hidden = !el.hidden; };
  $('btn-panneau').onclick = () => ouvrir('panneau');
  $('btn-leviers').onclick = () => ouvrir('leviers');
  $('btn-menu').onclick = () => { remplirMenu(); ouvrir('menu'); };
  $('btn-aide').onclick = () => { remplirAide(); ouvrir('aide'); };
  $('btn-zone').onclick = () => { zoneVis.visible = !zoneVis.visible; $('btn-zone').classList.toggle('actif', zoneVis.visible); };
  document.querySelectorAll('[data-ferme]').forEach(b => b.onclick = () => { $(b.dataset.ferme).hidden = true; });
  $('pn-commut').onclick = () => sys.commutateur();
  $('pn-reset').onclick = () => sys.rearmement();
  $('pn-arret').onclick = () => sys.auBouton('panneau');
  $('pn-arret-chassis').onclick = () => sys.auBouton('chassis');
  $('lev-arret').onclick = () => sys.auBouton('leviers');   // quatrième arrêt d'urgence, près des leviers (manuel 2.4)
  $('lev-liste').innerHTML = LEVIERS.map(([k, n]) => `<div class="lev"><span>${n}</span><button data-lev="${k}" data-s="-1">◀</button><button data-lev="${k}" data-s="1">▶</button></div>`).join('');
  document.querySelectorAll('[data-lev]').forEach(b => {
    const on = e => { e.preventDefault(); b.setPointerCapture(e.pointerId); levTenu[b.dataset.lev] = +b.dataset.s; b.classList.add('appuye'); };
    const off = () => { levTenu[b.dataset.lev] = 0; b.classList.remove('appuye'); };
    b.addEventListener('pointerdown', on); b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off);
  });
  addEventListener('keydown', e => { if (e.key === '?') { remplirAide(); ouvrir('aide'); } });
  // zone du mât au sol : couleurs de sécurité, aucun mot
  zoneVis = zoneBalayage(); rb.racine.add(zoneVis); zoneVis.visible = false;
}
let zoneVis = null;
function zoneBalayage() {
  // portée 1,9 m (rentré) à 3,0 m (sorti), ±165° : rouge = rentré, orange = sorti, bord rayé
  const g = new THREE.Group(); const piv = rb.racine.worldToLocal(rb.axePivot(new THREE.Vector3()));
  const a0 = -165 * Math.PI / 180, a1 = 165 * Math.PI / 180;
  const anneau = (r0, r1, col, op) => { const m = new THREE.Mesh(new THREE.RingGeometry(r0, r1, 96, 1, a0 + Math.PI / 2 * 0, a1 - a0), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: op, depthWrite: false, side: THREE.DoubleSide })); m.rotation.x = -Math.PI / 2; m.rotation.z = 0; return m; };
  g.add(anneau(0.45, 1.9, 0xd42a1f, 0.28)); g.add(anneau(1.9, 3.05, 0xf08c00, 0.24)); g.add(anneau(3.05, 3.4, 0xffffff, 0.35));
  g.position.set(piv.x, 0.02, piv.z);
  return g;
}

ui.toast = (m, c) => {
  const el = document.createElement('div'); el.className = 'toast ' + (c || ''); el.textContent = m; $('toasts').appendChild(el);
  while ($('toasts').children.length > 4) $('toasts').firstChild.remove();
  setTimeout(() => el.classList.add('fin'), 3600); setTimeout(() => el.remove(), 4200);
};
ui.mission = (sc, ev) => {
  $('mission').hidden = false;
  $('m-titre').textContent = t(sc.titre);
  // la consigne est hors de la liste : la première étape porte le numéro 1
  $('m-desc').textContent = t(sc.desc);
  $('m-etapes').innerHTML = sc.libre ? '' : ev.etapes.map((e, i) => `<li data-i="${i}">${t(e.k)}</li>`).join('') + `<li class="fin"><button class="btn petit" id="m-fin">${t('fin_scenario')}</button></li>`;
  const b = $('m-fin'); if (b) b.onclick = () => ev.terminer();
  ui.majEtapes(ev); ui.majFautes(ev);
};
ui.majEtapes = ev => {
  const i0 = ev.etat.indexOf(false);
  ev.etat.forEach((ok, i) => { const li = document.querySelector(`#m-etapes li[data-i="${i}"]`); if (li) { li.classList.toggle('fait', ok); li.classList.toggle('courant', i === i0); } });
};
ui.majFautes = ev => {
  $('m-fautes').innerHTML = ev.fautes.map(f => `<div class="ft ${f.grav}">⚠️ ${t(f.code)} <small>(${t(f.grav)}, -${f.pts})</small></div>`).join('');
};
ui.resultat = (sc, r, fautes) => {
  const el = $('resultat'); el.hidden = false;
  el.innerHTML = `<div class="f-tete"><b>${t(sc.titre)}</b><button class="fermer" id="r-x">✕</button></div>
    <div class="res ${r.reussi ? 'ok' : 'ko'}"><div class="score">${r.score} %</div><div>${r.reussi ? '✅ ' + t('reussi') : '🛑 ' + t('echoue')}</div></div>
    <p>📊 ${t('etapes_ok')} : ${r.faites} / ${r.n} · ${t('temps')} : ${fmt(r.temps)}</p>
    <p class="note">${t('seuil')}</p>
    <h4>${t('fautes')}</h4>${fautes.length ? fautes.map(f => `<div class="ft ${f.grav}">⚠️ ${t(f.code)} <small>(${t(f.grav)}, -${f.pts}, ${fmt(f.s)})</small></div>`).join('') : `<p>${t('aucune_faute')}</p>`}
    <div class="r-act"><button class="btn" id="r-again">${t('recommencer')}</button><button class="btn" id="r-menu">${t('scenarios')}</button></div>`;
  $('r-x').onclick = () => { el.hidden = true; };
  $('r-again').onclick = () => { el.hidden = true; lancerScenario(sc); };
  $('r-menu').onclick = () => { el.hidden = true; remplirMenu(); $('menu').hidden = false; };
};
function remplirMenu() {
  $('menu-liste').innerHTML = SCENARIOS.map((s, i) => `<button class="carte-sc" data-sc="${i}"><b>${t(s.titre)}</b><span>${t(s.desc)}</span></button>`).join('');
  document.querySelectorAll('[data-sc]').forEach(b => b.onclick = () => { $('menu').hidden = true; lancerScenario(SCENARIOS[+b.dataset.sc]); });
  let h = []; try { h = JSON.parse(localStorage.getItem('rodbot-sim-resultats') || '[]'); } catch (e) {}
  $('menu-histo').innerHTML = h.length ? `<h4>${t('historique')}</h4>` + h.slice(0, 8).map(x => { const s = SCENARIOS.find(y => y.id === x.id); return `<div class="histo">${x.reussi ? '✅' : '🛑'} ${s ? t(s.titre) : x.id} · ${x.score} % · ${fmt(x.temps)} · <small>${x.date}</small></div>`; }).join('') : '';
}
function remplirAide() {
  const en = lang() === 'en';
  $('aide-corps').innerHTML = en ? `
  <p>👉 Use the remote on screen (touch or mouse), the keyboard or a USB gamepad.</p>
  <table><tr><th>Remote</th><th>Keyboard</th><th>Gamepad</th></tr>
  <tr><td>JS1 (left joystick)</td><td>W A S D, twist Q E</td><td>Left stick, LB RB</td></tr>
  <tr><td>JS3 (right joystick)</td><td>I J K L, twist U O</td><td>Right stick, LT RT</td></tr>
  <tr><td>JS2 gripper lever</td><td>R (up) F (down)</td><td>D-pad up/down</td></tr>
  <tr><td>Green GRIPPER button</td><td>Space</td><td>A</td></tr>
  <tr><td>Yellow PATH button</td><td>T</td><td>Y</td></tr>
  <tr><td>E-stop</td><td>X</td><td>B</td></tr>
  <tr><td>START</td><td>Enter</td><td>Start</td></tr>
  <tr><td>STANDBY / DIRECT / LINEAR / SLOW TRAVEL / STABS</td><td>1 2 3 4 5 (hold 2 or 3 for 3 s = point setup)</td><td>Back / D-pad left / right</td></tr>
  <tr><td>PTS AUTO ↑↓ · ENR / DELETE</td><td>Page Up/Down · Home / End</td><td></td></tr>
  <tr><td>Horn · Beacon · Magnet · Rabbit/Turtle</td><td>H · G · M · V</td><td>X · · RS · LS</td></tr></table>
  <p>ℹ️ The joysticks follow the real remote and the manual tables (pages 21 and 22).</p>
  <p>⚠️ DIRECT mode: left joystick forward, the boom goes DOWN. Back, the boom goes UP. In the French manual, the page 22 table is reversed for the boom in DIRECT mode. The simulator follows the real remote.</p>
  <p>👉 STABS mode (stabilizers):</p>
  <ul><li>Left joystick forward or back: front right stabilizer, up or down.</li>
  <li>Left joystick left or right: front left stabilizer, up or down.</li>
  <li>Right joystick forward or back: both rear stabilizers, up or down.</li>
  <li>Lever JS2 up or down: all 4 stabilizers, up or down.</li></ul>
  <p>👉 PTS AUTO, outside point setup: choose where the path goes. Rack side: RACK 1 or RACK 2. Drill side: DRILL or STANDBY PT. The chosen points are green on the screen.</p>` : `
  <p>👉 Utilisez la télécommande à l’écran (tactile ou souris), le clavier ou une manette de jeu USB.</p>
  <table><tr><th>Télécommande</th><th>Clavier</th><th>Manette de jeu</th></tr>
  <tr><td>JS1 (manette gauche)</td><td>W A S D, rotation Q E</td><td>Stick gauche, LB RB</td></tr>
  <tr><td>JS3 (manette droite)</td><td>I J K L, rotation U O</td><td>Stick droit, LT RT</td></tr>
  <tr><td>Levier JS2 du grappin</td><td>R (haut) F (bas)</td><td>Croix haut/bas</td></tr>
  <tr><td>Bouton vert PINCE</td><td>Espace</td><td>A</td></tr>
  <tr><td>Bouton jaune TRAJ</td><td>T</td><td>Y</td></tr>
  <tr><td>Arrêt d’urgence</td><td>X</td><td>B</td></tr>
  <tr><td>COMMENCER</td><td>Entrée</td><td>Start</td></tr>
  <tr><td>ATTENTE / DIRECT / LINÉAIRE / DÉP. LENTE / STABS</td><td>1 2 3 4 5 (tenir 2 ou 3 pendant 3 s = réglage des points)</td><td>Back / croix gauche / droite</td></tr>
  <tr><td>PTS AUTO ↑↓ · ENR / SUPPRIMER</td><td>Page préc./suiv. · Début / Fin</td><td></td></tr>
  <tr><td>Klaxon · Gyrophare · Aimant · Lièvre/Tortue</td><td>H · G · M · V</td><td>X · · RS · LS</td></tr></table>
  <p>ℹ️ Les manettes suivent la télécommande réelle et les tableaux du manuel (pages 22 et 23).</p>
  <p>⚠️ Mode DIRECT : manette gauche vers l’avant, le mât DESCEND. Vers l’arrière, le mât MONTE. Le tableau français de la page 22 est inversé pour le levage en mode DIRECT. Le simulateur suit la télécommande réelle.</p>
  <p>👉 Mode STABS (stabilisateurs) :</p>
  <ul><li>Manette gauche avant ou arrière : stabilisateur avant droit, monter ou descendre.</li>
  <li>Manette gauche à gauche ou à droite : stabilisateur avant gauche, monter ou descendre.</li>
  <li>Manette droite avant ou arrière : les 2 stabilisateurs arrière, monter ou descendre.</li>
  <li>Levier JS2 haut ou bas : les 4 stabilisateurs, monter ou descendre.</li></ul>
  <p>👉 PTS AUTO, hors du réglage des points : choisir où va la trajectoire. Côté bac : PLATEAU 1 ou PLATEAU 2. Côté foreuse : FOREUSE ou ATTENTE. Les points choisis sont en vert à l’écran.</p>`;
}

function lancerScenario(sc) {
  // simulation continue : on garde la machine et les tiges telles quelles, sauf pour les démarrages qui exigent un état précis
  ctx.f = {}; intrus = null;
  if (travailleur) travailleur.placer(REPOS.x, REPOS.z, -Math.PI / 2);
  // scénario 6 sans le personnage (fichier non chargé) : il ne peut pas être noté, on le dit clairement
  if (sc.intrus && !travailleur) sc = { ...sc, libre: true, desc: 's6_sans_personne' };
  if (sc.intrus && travailleur) intrus = { etat: 'attend', t: 0 };
  ctx.intrus = intrus;
  env.zoneJaune.visible = !!sc.zone;
  evalu.demarrer(sc);
  // repère au sol du poste de travail : montré quand le scénario commence par le retour devant la foreuse
  env.zonePoste.visible = evalu.etapes.some(e => e.poste);
}

window.SIM = { get travailleur() { return travailleur; }, avancer: s => { for (let i = 0; i < s * 30; i++) logique(1 / 30); }, get rb() { return rb; }, get sys() { return sys; }, get evalu() { return evalu; }, R, THREE, camera, controls, scene, foreuse, vue };
demarrer().catch(e => { console.error(e); $('chargement').innerHTML = '<div class="ch-boite">Erreur : ' + e.message + '</div>'; });
