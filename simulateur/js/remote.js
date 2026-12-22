// Télécommande radio : écran tactile, clavier et manette de jeu USB.
// Produit un état unique R lu à chaque image par la logique du système.
import { t } from './i18n.js';

export const R = {
  js1: { x: 0, y: 0, tw: 0 }, js3: { x: 0, y: 0, tw: 0 }, js2: 0,
  pince: false, traj: false,
  aimant: 'bas', vitesse: 'haut', klaxon: null, aux: 'haut', trav: null, mat: null,
  pts: null, enr: null,
  au: false, cle: true, incline: false,
  modeTenu: null, modeTenuDepuis: 0,
  evts: [],
};
const ecran = { js1: { x: 0, y: 0, tw: 0 }, js3: { x: 0, y: 0, tw: 0 }, js2: 0, pince: false, traj: false, klaxon: null, pts: null, enr: null };
// Gestes faits sur la télécommande 3D (tactile3d.js) : mêmes champs, fusionnés avec l'écran à chaque pas (lireEntrees)
export const ecran3d = { js1: { x: 0, y: 0, tw: 0 }, js3: { x: 0, y: 0, tw: 0 }, js2: 0, pince: false, traj: false, klaxon: null, pts: null, enr: null };
// Interrupteurs : [élément à l'écran, champ de R, type]. Type : maintenu (2 positions), trois (second appui du même côté = centre),
// momentane (revient au centre au relâché). Partagé par la télécommande à l'écran et la télécommande 3D.
export const BASCULES = [['t-aimant', 'aimant', 'maintenu'], ['t-vitesse', 'vitesse', 'maintenu'], ['t-klaxon', 'klaxon', 'momentane'],
  ['t-aux', 'aux', 'maintenu'], ['t-trav', 'trav', 'trois'], ['t-mat', 'mat', 'trois'], ['t-pts', 'pts', 'momentane'], ['t-enr', 'enr', 'momentane']];
const clav = new Set();
let manette = null;

export function evt(e) { R.evts.push(e); }
// Messages courts (toasts) : branchés par l'interface
let annonce = () => {};
export function brancherMessages(f) { annonce = f; }
export const annoncer = m => annonce(m);

// Tout ce qui est tenu à l'écran revient au neutre si le doigt est perdu (appel, autre application, fenêtre quittée)
const remises = [];
export const surRemise = f => remises.push(f);
const ZONE_MORTE = 0.15;   // manettes à l'écran : plus large qu'à la manette de jeu (0,12)
export const morteDoigt = v => (Math.abs(v) < ZONE_MORTE ? 0 : Math.sign(v) * Math.min(1, (Math.abs(v) - ZONE_MORTE) / (1 - ZONE_MORTE)));
// Souris : seulement le bouton gauche (le clic droit ne commande rien). Toucher et stylet : tous les contacts.
const principal = e => e.pointerType !== 'mouse' || e.button === 0;
const capter = (el, e) => { try { el.setPointerCapture(e.pointerId); } catch (_) {} };

// Bouton qui agit dès l'appui : il répond même quand un autre doigt tient une manette (le navigateur
// ne produit alors aucun « click »). Au clavier (Espace ou Entrée sur le bouton), le click arrive sans pointeur.
export function appui(el, f) {
  el.addEventListener('pointerdown', e => { if (!principal(e)) return; e.preventDefault(); f(e); });
  el.addEventListener('click', e => { if (e.detail === 0) f(e); });
}

// Arrêt d'urgence à champignon (2.4, 6.3) : un appui l'enclenche tout de suite. Un second appui ne le relâche pas :
// pour le déverrouiller, on tient le champignon 1 s (sur la vraie télécommande, on le tourne).
// Au clavier ou par programme (click sans pointeur) : enfoncer, ou déverrouiller s'il l'est déjà.
export const AU_TENIR = 1000;
export function champignon(el, { enfonce, enfoncer, deverrouiller }) {
  let id = null, minut = null;
  const finir = dire => {
    if (minut) { clearTimeout(minut); minut = null; if (dire) annonce(t('t_au_tourner')); }
    id = null; el.classList.remove('tourne');
  };
  el.addEventListener('pointerdown', e => {
    if (!principal(e)) return;
    e.preventDefault();
    if (!enfonce()) { enfoncer(); return; }
    if (id !== null) return;
    id = e.pointerId; capter(el, e); el.classList.add('tourne');
    minut = setTimeout(() => { minut = null; deverrouiller(); finir(false); }, AU_TENIR);
  });
  el.addEventListener('pointerup', e => { if (e.pointerId === id) finir(true); });
  const annuler = e => { if (id !== null && (!e || e.pointerId === id)) finir(false); };
  el.addEventListener('pointercancel', annuler); el.addEventListener('lostpointercapture', annuler);
  el.addEventListener('click', e => { if (e.detail === 0) { if (enfonce()) deverrouiller(); else enfoncer(); } });
  remises.push(() => annuler());
}
export const au = {
  enfonce: () => R.au,
  enfoncer: () => { if (!R.au) { R.au = true; evt({ t: 'au' }); } },
  deverrouiller: () => { if (R.au) { R.au = false; evt({ t: 'au_reset' }); } },
};

// ---------- manettes à l'écran ----------
// Manette flottante : le point où le doigt se pose est le neutre. Zone morte sur chaque axe : un seul axe se commande facilement.
function manetteEcran(id) {
  const el = document.getElementById(id), zone = el.querySelector('.zone'), socle = el.querySelector('.socle'), pom = el.querySelector('.pommeau');
  let actif = null, ox = 0, oy = 0;
  const maj = ev => {
    const ray = Math.max(28, socle.getBoundingClientRect().width * 0.42);
    let x = (ev.clientX - ox) / ray, y = -(ev.clientY - oy) / ray; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    ecran[id].x = morteDoigt(x); ecran[id].y = morteDoigt(y);
  };
  const fin = e => { if (actif === null || (e && e.pointerId !== actif)) return; actif = null; ecran[id].x = 0; ecran[id].y = 0; el.classList.remove('tenu'); };
  zone.addEventListener('pointerdown', e => {
    if (!principal(e) || actif !== null) return;
    e.preventDefault(); actif = e.pointerId; capter(zone, e);
    ox = e.clientX; oy = e.clientY; ecran[id].x = 0; ecran[id].y = 0; el.classList.add('tenu');
  });
  zone.addEventListener('pointermove', e => { if (e.pointerId === actif) maj(e); });
  zone.addEventListener('pointerup', fin); zone.addEventListener('pointercancel', fin); zone.addEventListener('lostpointercapture', fin);
  remises.push(() => fin());
  el.querySelectorAll('[data-tw]').forEach(b => tenir(b, v => { ecran[id].tw = v ? +b.dataset.s : 0; }));
  return pom;
}
// Bouton tenu (PINCE, TRAJ, torsion, positions momentanées) : actif tant que le doigt reste posé
function tenir(el, f) {
  let id = null;
  const off = e => { if (id === null || (e && e.pointerId !== id)) return; id = null; el.classList.remove('appuye'); f(false, e); };
  el.addEventListener('pointerdown', e => {
    if (!principal(e) || id !== null) return;
    e.preventDefault(); id = e.pointerId; capter(el, e); el.classList.add('appuye'); f(true, e);
  });
  el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off); el.addEventListener('lostpointercapture', off);
  el.addEventListener('contextmenu', e => e.preventDefault());
  remises.push(() => off());
}
// Interrupteur à bascule : deux zones, haut et bas, d'au moins 44 px chacune.
// maintenu : 2 positions ; trois : un second appui du même côté le ramène au centre ; momentane : revient au centre au relâché.
function bascule(id, cle, type) {
  const el = document.getElementById(id);
  for (const [sel, p] of [['.b-h', 'haut'], ['.b-b', 'bas']]) {
    const b = el.querySelector(sel);
    if (type === 'momentane') tenir(b, v => { if (v) ecran[cle] = p; else if (ecran[cle] === p) ecran[cle] = null; });
    else appui(b, () => { R[cle] = type === 'trois' && R[cle] === p ? null : p; });
  }
  return el;
}

const MODES_TOUCHES = { Digit1: 'VEILLE', Digit2: 'DIRECT', Digit3: 'LINEAIRE', Digit4: 'DEPLENT', Digit5: 'STABS' };
// touches lues par la télécommande : leur action par défaut (défilement, recherche rapide...) est bloquée
const TOUCHES = new Set(['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyQ', 'KeyE', 'KeyI', 'KeyK', 'KeyJ', 'KeyL', 'KeyU', 'KeyO', 'KeyR', 'KeyF',
  'Space', 'KeyT', 'KeyH', 'KeyG', 'KeyX', 'KeyM', 'KeyV', 'Enter', 'NumpadEnter', 'PageUp', 'PageDown', 'Home', 'End', ...Object.keys(MODES_TOUCHES)]);
const DEFILER = new Set(['PageUp', 'PageDown', 'Home', 'End']);   // PTS AUTO et ENR ; dans une grande fenêtre, elles font défiler
const tenusClav = {};   // touches tenues : minuteries (réglage des points, déverrouillage de l'arrêt d'urgence)
const champ = el => !!el && (el.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName));
// élément qui s'active lui-même avec Espace ou Entrée (atteint avec Tab)
const activable = el => !!el && el !== document.body && !!el.matches && el.matches('button, a[href], summary, [role="button"]');

export function initTelecommande() {
  const p1 = manetteEcran('js1'), p3 = manetteEcran('js3');
  // palette JS2 (une seule direction). Son centre est le milieu de la palette : un appui sur OUVRIR (moitié haute) pousse
  // le levier vers le haut, un appui sur FERMER (moitié basse) le pousse vers le bas, sans avoir à glisser.
  const js2 = document.getElementById('js2'), pal = js2.querySelector('.pal-pom'); let a2 = null, o2 = 0;
  const m2 = e => { const r = js2.getBoundingClientRect(); ecran.js2 = morteDoigt(Math.max(-1, Math.min(1, -(e.clientY - o2) / Math.max(14, r.height * 0.25)))); };
  const f2 = e => { if (a2 === null || (e && e.pointerId !== a2)) return; a2 = null; ecran.js2 = 0; js2.classList.remove('tenu'); };
  js2.addEventListener('pointerdown', e => { if (!principal(e) || a2 !== null) return; e.preventDefault(); a2 = e.pointerId; capter(js2, e); const r = js2.getBoundingClientRect(); o2 = r.top + r.height / 2; m2(e); js2.classList.add('tenu'); });
  js2.addEventListener('pointermove', e => { if (e.pointerId === a2) m2(e); });
  js2.addEventListener('pointerup', f2); js2.addEventListener('pointercancel', f2); js2.addEventListener('lostpointercapture', f2);
  remises.push(() => f2());
  // PINCE à la souris : une seule souris ne peut pas tenir PINCE et pousser le levier en même temps. Relâché à la souris,
  // le bouton reste tenu 4 s (et tant que le levier OUVRIR/FERMER est tenu), le temps de pousser le levier.
  const bp = document.getElementById('b-pince'); let tPince = null;
  const finPince = () => { if (a2 !== null) { tPince = setTimeout(finPince, 300); return; } tPince = null; bp.classList.remove('maintenu'); ecran.pince = false; };
  tenir(bp, (v, e) => {
    clearTimeout(tPince); tPince = null; bp.classList.remove('maintenu');
    if (v || !e || e.pointerType !== 'mouse') { ecran.pince = v; return; }
    bp.classList.add('appuye', 'maintenu'); tPince = setTimeout(finPince, 4000);
  });
  remises.push(() => { clearTimeout(tPince); tPince = null; bp.classList.remove('maintenu'); ecran.pince = false; });
  tenir(document.getElementById('b-traj'), v => { ecran.traj = v; });
  const bascules = {};
  for (const [id, cle, type] of BASCULES) {
    const el = bascule(id, cle, type);
    bascules[id] = { el, cle, h: el.querySelector('.b-h'), b: el.querySelector('.b-b'), maintenu: type !== 'momentane' };
  }
  appui(document.getElementById('b-commencer'), () => evt({ t: 'commencer' }));
  champignon(document.getElementById('b-au'), au);
  appui(document.getElementById('b-cle'), () => { R.cle = !R.cle; evt({ t: 'cle' }); });
  appui(document.getElementById('b-incliner'), () => { R.incline = !R.incline; evt({ t: 'incline' }); });
  // batterie de rechange, prise au chargeur du coffret (10.1, 10.2)
  appui(document.getElementById('b-batterie'), () => evt({ t: 'batterie' }));
  // tiroir « Télécommande » (petit écran) : un geste l'ouvre, un geste le referme
  const tele = document.getElementById('tele'), tiroir = document.getElementById('b-tiroir');
  appui(tiroir, () => { const o = !tele.classList.contains('ouvert'); tele.classList.toggle('ouvert', o); tiroir.setAttribute('aria-expanded', String(o)); });
  // boutons de mode : appui court = choisir (au relâché, sur le bouton) ; tenu 3 s (DIRECT, LINÉAIRE) = réglage des points
  document.querySelectorAll('.lat[data-mode]').forEach(b => {
    const m = b.dataset.mode, reglage = m === 'DIRECT' || m === 'LINEAIRE';
    let id = null, minut = null, consomme = false;
    const finir = choisir => {
      clearTimeout(minut); minut = null; b.classList.remove('appuye');
      if (choisir && !consomme) evt({ t: 'mode', mode: m });
      id = null; if (R.modeTenu === m) R.modeTenu = null;
    };
    b.addEventListener('pointerdown', e => {
      if (!principal(e) || id !== null) return;
      e.preventDefault(); id = e.pointerId; capter(b, e); b.classList.add('appuye'); consomme = false;
      R.modeTenu = m; R.modeTenuDepuis = performance.now();
      if (reglage) minut = setTimeout(() => { minut = null; consomme = true; evt({ t: 'config', mode: m }); }, 3000);
    });
    b.addEventListener('pointerup', e => {
      if (e.pointerId !== id) return;
      // le doigt a glissé hors du bouton : rien n'est choisi
      const r = b.getBoundingClientRect(), marge = 12;
      finir(e.clientX >= r.left - marge && e.clientX <= r.right + marge && e.clientY >= r.top - marge && e.clientY <= r.bottom + marge);
    });
    const annuler = e => { if (id !== null && (!e || e.pointerId === id)) finir(false); };
    b.addEventListener('pointercancel', annuler); b.addEventListener('lostpointercapture', annuler);
    b.addEventListener('click', e => { if (e.detail === 0) evt({ t: 'mode', mode: m }); });
    remises.push(() => annuler());
  });
  // dernier geste au doigt (ou au stylet) plutôt qu'à la souris ou au clavier : les messages disent le geste au doigt
  addEventListener('pointerdown', e => { R.tactile = e.pointerType !== 'mouse'; }, true);
  addEventListener('keydown', e => { if (TOUCHES.has(e.code) && !champ(e.target)) R.tactile = false; }, true);
  // ni menu ni sélection au toucher long sur la télécommande
  tele.addEventListener('contextmenu', e => e.preventDefault());
  // Après un clic ou un toucher, un bouton ne garde pas le focus : Espace ou Entrée reviennent à la télécommande.
  // Dans une grande fenêtre (Commandes, Scénarios, résultat...), il passe à la fenêtre : le clavier continue de la faire défiler.
  document.addEventListener('click', e => {
    const b = e.target.closest && e.target.closest('button, a'); if (!b || !(e.detail > 0)) return;
    b.blur(); const f = b.closest('.fenetre.large'); if (f) f.focus({ preventScroll: true });
  }, true);

  // ---------- clavier ----------
  const lacherAU = () => { if (tenusClav.X) { clearTimeout(tenusClav.X); tenusClav.X = null; return true; } return false; };
  addEventListener('keydown', e => {
    // raccourcis du navigateur (Ctrl+R, Cmd+F, Alt+Tab...) : jamais lus comme des commandes
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    if (champ(e.target) || !TOUCHES.has(e.code)) return;
    // Espace et Entrée sur un bouton atteint avec Tab, ou dans une fenêtre ouverte : comportement normal de la page
    const f = document.activeElement;
    if ((e.code === 'Space' || e.code === 'Enter' || e.code === 'NumpadEnter') && (activable(f) || (f && f.closest && f.closest('.fenetre')))) return;
    // on lit une grande fenêtre : Page suivante, Page précédente, Début et Fin la font défiler, sans toucher aux points
    if (DEFILER.has(e.code) && f && f.closest && f.closest('.fenetre.large')) return;
    // Maj + touche M = « ? » sur un clavier AZERTY : c'est l'aide, pas l'aimant
    if (e.code === 'KeyM' && e.shiftKey) return;
    e.preventDefault();
    if (e.repeat) return;
    clav.add(e.code);
    if (e.code === 'Enter' || e.code === 'NumpadEnter') evt({ t: 'commencer' });
    if (e.code === 'KeyX') {
      if (!R.au) au.enfoncer();
      else if (!tenusClav.X) tenusClav.X = setTimeout(() => { tenusClav.X = null; au.deverrouiller(); }, AU_TENIR);
    }
    if (e.code === 'KeyM') R.aimant = R.aimant === 'haut' ? 'bas' : 'haut';
    if (e.code === 'KeyV') R.vitesse = R.vitesse === 'haut' ? 'bas' : 'haut';
    if (e.code === 'KeyG') evt({ t: 'gyro' });
    const m = MODES_TOUCHES[e.code];
    if (m) {
      const k = { consomme: false, minut: null };
      tenusClav[e.code] = k; R.modeTenu = m; R.modeTenuDepuis = performance.now();
      if (m === 'DIRECT' || m === 'LINEAIRE') k.minut = setTimeout(() => { k.minut = null; k.consomme = true; evt({ t: 'config', mode: m }); }, 3000);
    }
  });
  addEventListener('keyup', e => {
    clav.delete(e.code);
    if (e.code === 'KeyX' && lacherAU()) annonce(t('t_au_tourner'));
    const k = tenusClav[e.code], m = MODES_TOUCHES[e.code];
    // seulement si l'appui a été accepté (pas avec Ctrl, Cmd ou Alt)
    if (m && k) { clearTimeout(k.minut); delete tenusClav[e.code]; if (!k.consomme) evt({ t: 'mode', mode: m }); if (R.modeTenu === m) R.modeTenu = null; }
  });
  // Fenêtre quittée ou application en arrière-plan : plus aucune commande tenue
  const toutLacher = () => {
    clav.clear(); lacherAU();
    for (const c of Object.keys(MODES_TOUCHES)) { const k = tenusClav[c]; if (k) { clearTimeout(k.minut); delete tenusClav[c]; } }
    R.modeTenu = null; gpAu = null;
    remises.forEach(f => f());
  };
  addEventListener('blur', toutLacher);
  addEventListener('pagehide', toutLacher);
  document.addEventListener('visibilitychange', () => { if (document.hidden) toutLacher(); });

  // ---------- manette de jeu ----------
  // Seulement une manette « standard » : sur une autre, les axes et les boutons ne sont pas à la même place.
  addEventListener('gamepadconnected', e => {
    if (e.gamepad.mapping === 'standard') { manette = e.gamepad.index; evt({ t: 'manette' }); }
    else annonce('🎮 ' + t('t_manette_inconnue'));
  });
  addEventListener('gamepaddisconnected', e => { if (manette === e.gamepad.index) manette = null; gpPrec = {}; gpAu = null; });

  const pomTiroir = document.getElementById('tiroir-mode'), info = document.getElementById('manette-info');
  return { p1, p3, pal, bascules, info, tiroirMode: pomTiroir, au: document.getElementById('b-au'), cle: document.getElementById('b-cle'),
    pince: document.getElementById('b-pince'), traj: document.getElementById('b-traj'), voyant: document.getElementById('voyant-tele'),
    tele, incliner: document.getElementById('b-incliner'), modes: [...document.querySelectorAll('.lat[data-mode]')] };
}

const morte = v => (Math.abs(v) < 0.12 ? 0 : (v - Math.sign(v) * 0.12) / 0.88);
let gpPrec = {}, gpAu = null, gpInconnue = false;
// Combine écran, clavier et manette de jeu
export function lireEntrees() {
  const k = c => clav.has(c) ? 1 : 0;
  const s = { js1: { ...ecran.js1 }, js3: { ...ecran.js3 }, js2: ecran.js2, pince: ecran.pince, traj: ecran.traj, klaxon: ecran.klaxon, pts: ecran.pts, enr: ecran.enr };
  const fus = (a, b) => Math.abs(b) > Math.abs(a) ? b : a;
  // télécommande 3D
  const e3 = ecran3d;
  for (const j of ['js1', 'js3']) for (const a of ['x', 'y', 'tw']) s[j][a] = fus(s[j][a], e3[j][a]);
  s.js2 = fus(s.js2, e3.js2); s.pince = s.pince || e3.pince; s.traj = s.traj || e3.traj;
  s.klaxon = s.klaxon || e3.klaxon; s.pts = s.pts || e3.pts; s.enr = s.enr || e3.enr;
  s.js1.y = fus(s.js1.y, k('KeyW') - k('KeyS')); s.js1.x = fus(s.js1.x, k('KeyD') - k('KeyA')); s.js1.tw = fus(s.js1.tw, k('KeyE') - k('KeyQ'));
  s.js3.y = fus(s.js3.y, k('KeyI') - k('KeyK')); s.js3.x = fus(s.js3.x, k('KeyL') - k('KeyJ')); s.js3.tw = fus(s.js3.tw, k('KeyO') - k('KeyU'));
  s.js2 = fus(s.js2, k('KeyR') - k('KeyF'));
  s.pince = s.pince || !!k('Space'); s.traj = s.traj || !!k('KeyT');
  if (k('KeyH')) s.klaxon = 'haut';
  if (k('PageUp')) s.pts = 'haut'; if (k('PageDown')) s.pts = 'bas';
  if (k('Home')) s.enr = 'haut'; if (k('End')) s.enr = 'bas';
  const gps = navigator.getGamepads ? [...navigator.getGamepads()].filter(Boolean) : [];
  const gp = gps.find(g => g.index === manette && g.mapping === 'standard') || gps.find(g => g.mapping === 'standard') || null;
  // manette branchée mais non reconnue : elle est ignorée, et on le dit
  const inconnue = !gp && gps.length > 0;
  if (inconnue !== gpInconnue) {
    gpInconnue = inconnue;
    const el = document.getElementById('manette-info');
    if (el) { el.dataset.t = inconnue ? 't_manette_inconnue' : 'rien'; el.textContent = t(el.dataset.t); }
  }
  if (gp) {
    const a = gp.axes, b = i => gp.buttons[i] && (gp.buttons[i].pressed || gp.buttons[i].value > 0.5);
    s.js1.x = fus(s.js1.x, morte(a[0] || 0)); s.js1.y = fus(s.js1.y, -morte(a[1] || 0));
    s.js3.x = fus(s.js3.x, morte(a[2] || 0)); s.js3.y = fus(s.js3.y, -morte(a[3] || 0));
    s.js1.tw = fus(s.js1.tw, (b(5) ? 1 : 0) - (b(4) ? 1 : 0));
    s.js3.tw = fus(s.js3.tw, (b(7) ? 1 : 0) - (b(6) ? 1 : 0));
    s.js2 = fus(s.js2, (b(12) ? 1 : 0) - (b(13) ? 1 : 0));
    s.pince = s.pince || b(0); s.traj = s.traj || b(3);
    if (b(2)) s.klaxon = 'haut';
    const front = (i, f) => { const v = b(i); if (v && !gpPrec[i]) f(); gpPrec[i] = v; };
    // bouton B = arrêt d'urgence : un appui l'enclenche ; tenu 1 s, il le déverrouille
    const bAu = b(1);
    if (bAu && !gpPrec[1]) { if (!R.au) au.enfoncer(); else gpAu = performance.now(); }
    if (bAu && gpAu !== null && performance.now() - gpAu >= AU_TENIR) { gpAu = null; au.deverrouiller(); }
    if (!bAu && gpAu !== null) { gpAu = null; annonce(t('t_au_tourner')); }
    gpPrec[1] = bAu;
    front(9, () => evt({ t: 'commencer' }));
    front(8, () => evt({ t: 'mode', mode: 'VEILLE' }));
    front(14, () => evt({ t: 'mode', mode: 'DIRECT' }));
    front(15, () => evt({ t: 'mode', mode: 'LINEAIRE' }));
    front(10, () => { R.vitesse = R.vitesse === 'haut' ? 'bas' : 'haut'; });
    front(11, () => { R.aimant = R.aimant === 'haut' ? 'bas' : 'haut'; });
  }
  Object.assign(R, { js1: s.js1, js3: s.js3, js2: s.js2, pince: s.pince, traj: s.traj, klaxon: s.klaxon, pts: s.pts, enr: s.enr });
  return gp ? gp.id : null;
}

// ---------- affichage : position des pommeaux, bascules, voyants ----------
// Les attributs ne sont écrits que s'ils changent (appelé à chaque image).
const ecrire = (el, att, v) => { if (el.getAttribute(att) !== v) el.setAttribute(att, v); };
const NOMS_MODES = { DIRECT: 'DIRECT', LINEAIRE: 'LINÉAIRE', DEPLENT: 'DÉP. LENTE', STABS: 'STABS' };
export function dessinerTelecommande(els, etat) {
  const dep = (pom, j) => { pom.style.transform = `translate(${j.x * 34}%, ${-j.y * 34}%) rotate(${j.tw * 22}deg)`; };
  dep(els.p1, R.js1); dep(els.p3, R.js3);
  els.pal.style.transform = `translateY(${-R.js2 * 26}%)`;
  for (const id in els.bascules) {
    const o = els.bascules[id], v = R[o.cle];
    ecrire(o.el, 'data-pos', v || 'centre');
    if (o.maintenu) { ecrire(o.h, 'aria-pressed', String(v === 'haut')); ecrire(o.b, 'aria-pressed', String(v === 'bas')); }
    else { o.h.classList.toggle('appuye', v === 'haut'); o.b.classList.toggle('appuye', v === 'bas'); }
  }
  els.pince.classList.toggle('appuye', R.pince);
  els.traj.classList.toggle('appuye', R.traj);
  els.au.classList.toggle('enfonce', R.au); ecrire(els.au, 'aria-pressed', String(R.au));
  els.cle.classList.toggle('absente', !R.cle); ecrire(els.cle, 'aria-pressed', String(R.cle));
  const voy = 'voyant ' + (etat.voyant || ''); if (els.voyant.className !== voy) els.voyant.className = voy;
  for (const b of els.modes) { const on = etat.actif && etat.mode === b.dataset.mode; b.classList.toggle('actif', on); ecrire(b, 'aria-pressed', String(on)); }
  // tiroir fermé : le mode choisi reste visible sur la poignée
  // VEILLE : le mot de l'écran et des messages. ATTENTE est le bouton (et un point de la trajectoire), pas le mode.
  const nom = etat.actif && (etat.mode === 'VEILLE' ? t('m_VEILLE') : NOMS_MODES[etat.mode]) || '';
  if (els.tiroirMode.textContent !== nom) { els.tiroirMode.textContent = nom; els.tiroirMode.dataset.mode = etat.actif ? etat.mode : ''; }
  els.tele.classList.toggle('inclinee', R.incline);
  ecrire(els.incliner, 'aria-pressed', String(R.incline));
}
