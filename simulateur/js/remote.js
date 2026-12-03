// Télécommande radio : écran tactile, clavier et manette de jeu USB.
// Produit un état unique R lu à chaque image par la logique du système.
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
const clav = new Set();
let manette = null;

function evt(e) { R.evts.push(e); }

// ---------- manettes à l'écran ----------
function manetteEcran(id) {
  const el = document.getElementById(id); const socle = el.querySelector('.socle'), pom = el.querySelector('.pommeau');
  let actif = null;
  const maj = (ev) => {
    const r = socle.getBoundingClientRect(); const cx = r.left + r.width / 2, cy = r.top + r.height / 2, ray = r.width * 0.42;
    let x = (ev.clientX - cx) / ray, y = -(ev.clientY - cy) / ray; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    ecran[id].x = x; ecran[id].y = y;
  };
  socle.addEventListener('pointerdown', e => { actif = e.pointerId; socle.setPointerCapture(e.pointerId); maj(e); e.preventDefault(); });
  socle.addEventListener('pointermove', e => { if (e.pointerId === actif) maj(e); });
  const fin = e => { if (e.pointerId === actif) { actif = null; ecran[id].x = 0; ecran[id].y = 0; } };
  socle.addEventListener('pointerup', fin); socle.addEventListener('pointercancel', fin);
  el.querySelectorAll('[data-tw]').forEach(b => tenir(b, v => { ecran[id].tw = v ? +b.dataset.s : 0; }));
  return pom;
}
function tenir(el, f) {
  const on = e => { e.preventDefault(); el.setPointerCapture && el.setPointerCapture(e.pointerId); el.classList.add('appuye'); f(true); };
  const off = () => { el.classList.remove('appuye'); f(false); };
  el.addEventListener('pointerdown', on); el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off); el.addEventListener('lostpointercapture', off);
  el.addEventListener('contextmenu', e => e.preventDefault());
}
// Bascule : clic moitié haute / moitié basse. Maintenue (3 positions) ou momentanée.
function bascule(id, cle, momentanee, troisPos) {
  const el = document.getElementById(id); const b = el.querySelector('button');
  if (el.dataset.haut && !el.querySelector('.lbl-h')) { el.insertAdjacentHTML('afterbegin', `<span class="lbl-h">${el.dataset.haut || ''}</span>`); el.insertAdjacentHTML('beforeend', `<span class="lbl-b">${el.dataset.bas || ''}</span>`); }
  const pos = e => { const r = b.getBoundingClientRect(); return (e.clientY < r.top + r.height / 2) ? 'haut' : 'bas'; };
  b.addEventListener('pointerdown', e => {
    e.preventDefault(); const p = pos(e);
    if (momentanee) { b.setPointerCapture(e.pointerId); ecran[cle] = p; }
    else if (troisPos) R[cle] = (R[cle] === p) ? null : p;
    else R[cle] = p;
  });
  if (momentanee) { const off = () => { ecran[cle] = null; }; b.addEventListener('pointerup', off); b.addEventListener('pointercancel', off); }
  return el;
}

export function initTelecommande() {
  const p1 = manetteEcran('js1'), p3 = manetteEcran('js3');
  // palette JS2 (une seule direction)
  const js2 = document.getElementById('js2'), pal = js2.querySelector('.pal-pom'); let a2 = null;
  const m2 = e => { const r = js2.getBoundingClientRect(); ecran.js2 = Math.max(-1, Math.min(1, -(e.clientY - (r.top + r.height / 2)) / (r.height * 0.38))); };
  js2.addEventListener('pointerdown', e => { a2 = e.pointerId; js2.setPointerCapture(e.pointerId); m2(e); e.preventDefault(); });
  js2.addEventListener('pointermove', e => { if (e.pointerId === a2) m2(e); });
  const f2 = e => { if (e.pointerId === a2) { a2 = null; ecran.js2 = 0; } };
  js2.addEventListener('pointerup', f2); js2.addEventListener('pointercancel', f2);
  tenir(document.getElementById('b-pince'), v => { ecran.pince = v; });
  tenir(document.getElementById('b-traj'), v => { ecran.traj = v; });
  bascule('t-aimant', 'aimant'); bascule('t-vitesse', 'vitesse'); bascule('t-klaxon', 'klaxon', true);
  bascule('t-aux', 'aux'); bascule('t-trav', 'trav', false, true); bascule('t-mat', 'mat', false, true);
  bascule('t-pts', 'pts', true); bascule('t-enr', 'enr', true);
  document.getElementById('b-commencer').addEventListener('click', () => evt({ t: 'commencer' }));
  document.getElementById('b-au').addEventListener('click', () => { if (!R.au) { R.au = true; evt({ t: 'au' }); } else { R.au = false; evt({ t: 'au_reset' }); } });
  document.getElementById('b-cle').addEventListener('click', () => { R.cle = !R.cle; evt({ t: 'cle' }); });
  document.getElementById('b-incliner').addEventListener('click', () => { R.incline = !R.incline; evt({ t: 'incline' }); });
  // boutons de mode : appui court = choisir ; tenu 3 s (DIRECT, LINÉAIRE) = réglage des points
  document.querySelectorAll('[data-mode]').forEach(b => {
    let minuterie = null, consomme = false;
    b.addEventListener('pointerdown', e => {
      e.preventDefault(); b.classList.add('appuye'); consomme = false; R.modeTenu = b.dataset.mode; R.modeTenuDepuis = performance.now();
      if (b.dataset.mode === 'DIRECT' || b.dataset.mode === 'LINEAIRE') minuterie = setTimeout(() => { consomme = true; evt({ t: 'config', mode: b.dataset.mode }); }, 3000);
    });
    const fin = () => { b.classList.remove('appuye'); clearTimeout(minuterie); if (R.modeTenu && !consomme) evt({ t: 'mode', mode: b.dataset.mode }); R.modeTenu = null; };
    b.addEventListener('pointerup', fin); b.addEventListener('pointerleave', () => { if (R.modeTenu === b.dataset.mode) { b.classList.remove('appuye'); clearTimeout(minuterie); R.modeTenu = null; } });
  });
  // Après un clic ou un toucher, le bouton ne garde pas le focus : sinon Espace ou Entrée le recliquerait (ex. l'arrêt d'urgence).
  document.addEventListener('click', e => { const b = e.target.closest && e.target.closest('button, a'); if (b && e.detail > 0) b.blur(); }, true);
  // clavier
  const modesTouches = { Digit1: 'VEILLE', Digit2: 'DIRECT', Digit3: 'LINEAIRE', Digit4: 'DEPLENT', Digit5: 'STABS' };
  const tenusClav = {};
  addEventListener('keydown', e => {
    if (e.target.tagName === 'INPUT') return;
    // Espace et Entrée pilotent la télécommande. Un bouton de menu atteint avec Tab garde son comportement normal.
    const f = document.activeElement;
    if (f && f !== document.body && (e.code === 'Space' || e.code === 'Enter')) {
      if (!f.closest('#tele')) return;
      e.preventDefault(); f.blur();
    }
    if (e.repeat) return;
    clav.add(e.code);
    if (e.code === 'Enter') evt({ t: 'commencer' });
    if (e.code === 'KeyX') document.getElementById('b-au').click();
    if (e.code === 'KeyM') R.aimant = R.aimant === 'haut' ? 'bas' : 'haut';
    if (e.code === 'KeyV') R.vitesse = R.vitesse === 'haut' ? 'bas' : 'haut';
    if (e.code === 'KeyG') evt({ t: 'gyro' });
    if (modesTouches[e.code]) { const m = modesTouches[e.code]; tenusClav[e.code] = performance.now(); R.modeTenu = m; R.modeTenuDepuis = performance.now();
      if (m === 'DIRECT' || m === 'LINEAIRE') tenusClav[e.code + 't'] = setTimeout(() => { tenusClav[e.code + 'c'] = true; evt({ t: 'config', mode: m }); }, 3000); }
    if (['KeyW', 'KeyS', 'KeyA', 'KeyD', 'KeyI', 'KeyK', 'KeyJ', 'KeyL', 'Space', 'KeyT', 'KeyR', 'KeyF'].includes(e.code)) e.preventDefault();
  });
  addEventListener('keyup', e => {
    clav.delete(e.code);
    if (modesTouches[e.code]) { clearTimeout(tenusClav[e.code + 't']); if (!tenusClav[e.code + 'c']) evt({ t: 'mode', mode: modesTouches[e.code] }); tenusClav[e.code + 'c'] = false; R.modeTenu = null; }
  });
  addEventListener('blur', () => clav.clear());
  addEventListener('gamepadconnected', e => { manette = e.gamepad.index; evt({ t: 'manette' }); });
  addEventListener('gamepaddisconnected', () => { manette = null; });
  return { p1, p3, pal };
}

const morte = v => (Math.abs(v) < 0.12 ? 0 : (v - Math.sign(v) * 0.12) / 0.88);
let gpPrec = {};
// Combine écran, clavier et manette de jeu
export function lireEntrees() {
  const k = c => clav.has(c) ? 1 : 0;
  const s = { js1: { ...ecran.js1 }, js3: { ...ecran.js3 }, js2: ecran.js2, pince: ecran.pince, traj: ecran.traj, klaxon: ecran.klaxon, pts: ecran.pts, enr: ecran.enr };
  const fus = (a, b) => Math.abs(b) > Math.abs(a) ? b : a;
  s.js1.y = fus(s.js1.y, k('KeyW') - k('KeyS')); s.js1.x = fus(s.js1.x, k('KeyD') - k('KeyA')); s.js1.tw = fus(s.js1.tw, k('KeyE') - k('KeyQ'));
  s.js3.y = fus(s.js3.y, k('KeyI') - k('KeyK')); s.js3.x = fus(s.js3.x, k('KeyL') - k('KeyJ')); s.js3.tw = fus(s.js3.tw, k('KeyO') - k('KeyU'));
  s.js2 = fus(s.js2, k('KeyR') - k('KeyF'));
  s.pince = s.pince || !!k('Space'); s.traj = s.traj || !!k('KeyT');
  if (k('KeyH')) s.klaxon = 'haut';
  if (k('PageUp')) s.pts = 'haut'; if (k('PageDown')) s.pts = 'bas';
  if (k('Home')) s.enr = 'haut'; if (k('End')) s.enr = 'bas';
  const gps = navigator.getGamepads ? navigator.getGamepads() : [];
  const gp = manette != null ? gps[manette] : [...gps].find(g => g);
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
    front(1, () => document.getElementById('b-au').click());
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

// Affichage : position des pommeaux, bascules, voyants
export function dessinerTelecommande(els, etat) {
  const dep = (pom, j) => { pom.style.transform = `translate(${j.x * 34}%, ${-j.y * 34}%) rotate(${j.tw * 22}deg)`; };
  dep(els.p1, R.js1); dep(els.p3, R.js3);
  els.pal.style.transform = `translateY(${-R.js2 * 26}%)`;
  const pos = (id, v) => { const el = document.getElementById(id); el.dataset.pos = v || 'centre'; };
  pos('t-aimant', R.aimant); pos('t-vitesse', R.vitesse); pos('t-klaxon', R.klaxon); pos('t-aux', R.aux); pos('t-trav', R.trav); pos('t-mat', R.mat);
  pos('t-pts', R.pts); pos('t-enr', R.enr);
  document.getElementById('b-pince').classList.toggle('appuye', R.pince);
  document.getElementById('b-traj').classList.toggle('appuye', R.traj);
  document.getElementById('b-au').classList.toggle('enfonce', R.au);
  document.getElementById('b-cle').classList.toggle('absente', !R.cle);
  document.getElementById('voyant-tele').className = 'voyant ' + (etat.voyant || '');
  document.querySelectorAll('.lat[data-mode]').forEach(b => b.classList.toggle('actif', etat.mode === b.dataset.mode && etat.actif));
  document.getElementById('tele').classList.toggle('inclinee', R.incline);
}
