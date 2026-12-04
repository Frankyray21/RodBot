// Télécommande 3D manipulable, à la souris et au doigt, dans toutes les vues où elle se voit.
// Un toucher sur la vue lance un rayon sur la télécommande 3D. S'il vise une commande, elle est prise
// (la caméra ne bouge pas) ; sinon, la caméra tourne comme avant. Plusieurs doigts à la fois : une prise par doigt.
// Tout passe par le même état que la télécommande à l'écran (remote.js : R, ecran3d, evt) : la logique ne change pas.
//
// Gestes :
// - manettes JS1 et JS3 : saisir le pommeau et glisser (comme les manettes à l'écran : le point de départ est le centre) ;
//   relâcher les ramène au centre. Torsion : deux boutons ↺ et ↻ à côté de chaque pommeau, en vue télécommande
//   (un glisser sur le pommeau l'incline toujours : pas de geste caché).
// - palette JS2 : glisser vers le haut (OUVRIR) ou vers le bas (FERMER).
// - interrupteurs : toucher au-dessus ou au-dessous du levier (maintenus, à trois positions ou momentanés, comme à l'écran).
// - TRAJ, PINCE, COMMENCER, boutons de mode : tenus tant que le doigt reste. PINCE relâché à la souris reste tenu 4 s.
// - arrêt d'urgence : un appui l'enfonce ; enfoncé, on le tient 1 s ou on glisse en rond dessus pour le relâcher (on le tourne).
import * as THREE from 'three';
import { R, ecran3d, evt, au, AU_TENIR, morteDoigt, BASCULES, annoncer, surRemise } from './remote.js';
import { MODES } from './telecommande3d.js';
import { t } from './i18n.js';

const TYPE_BASCULE = Object.fromEntries(BASCULES.map(([, cle, type]) => [cle, type]));
// articulation de la télécommande 3D -> commande
function commandeDe(id) {
  if (/^ctl:js1/.test(id)) return 'js1';
  if (/^ctl:js3/.test(id)) return 'js3';
  if (id === 'ctl:js2') return 'js2';
  if (id === 'btn:u2') return 'au';
  if (id === 'btn:grip') return 'pince';
  if (id === 'btn:traj') return 'traj';
  if (id === 'btn:start') return 'commencer';
  if (MODES[id]) return 'mode:' + MODES[id];
  if (id.startsWith('tgl:')) return id;
  return null;
}
const genre = k => (k === 'js1' || k === 'js3' ? 'manette' : k === 'js2' ? 'palette' : k === 'au' ? 'au' : k.startsWith('tgl:') ? 'bascule' : k.startsWith('mode:') ? 'mode' : k === 'commencer' ? 'commencer' : 'tenu');
// marge (m, autour de la commande) dans laquelle un toucher à côté d'une commande la prend quand même
const TOLERANCE = { manette: 0.012, palette: 0.01, au: 0.008, bascule: 0.008, mode: 0.01, commencer: 0.01, tenu: 0.008 };
const COULEUR = new THREE.Color('#58b7ff');
const PINCE_SOURIS = 4000;   // ms : PINCE relâché à la souris reste tenu (comme à l'écran)

export class Tactile3D {
  /** o : { canvas, camera, rb, tele3d, vue (élément parent du canevas), tw (conteneur des boutons de torsion) } */
  constructor(o) {
    Object.assign(this, { canvas: o.canvas, camera: o.camera, tele3d: o.tele3d });
    this.ray = new THREE.Raycaster();
    this.prises = new Map();   // pointerId -> prise
    this.survol = null; this.niveaux = {};
    let unite = null; o.rb.poste.traverse(x => { if (!unite && x.userData && x.userData.id === 'acc-remote-unit') unite = x; });
    this.meshes = []; this.ctlDe = new Map(); this.cmd = {};
    if (!unite) return;
    unite.updateWorldMatrix(true, true);
    unite.traverse(x => { if (x.isMesh) this.meshes.push(x); });
    // pièces de chaque commande : matières propres (surbrillance), boîte au repos (centre, taille)
    const rig = o.rb.rig;
    for (const id of o.tele3d.ids) {
      const k = commandeDe(id); if (!k) continue;
      const c = this.cmd[k] || (this.cmd[k] = { k, genre: genre(k), mats: new Map(), boite: new THREE.Box3() });
      rig.group(id).traverse(x => {
        if (!x.isMesh) return;
        this.ctlDe.set(x, k); (c.objs || (c.objs = [])).push(x);
        x.material = c.mats.get(x.material) || (() => { const m = x.material.clone(); c.mats.set(x.material, m); return m; })();
        c.boite.expandByObject(x);
      });
    }
    for (const c of Object.values(this.cmd)) {
      c.centre = c.boite.getCenter(new THREE.Vector3());
      c.mats = [...c.mats.values()].filter(m => m.emissive).map(m => ({ m, e: m.emissive.clone(), i: m.emissiveIntensity }));
    }
    this.boite = new THREE.Box3().setFromObject(unite).expandByScalar(0.01);
    this.unite = unite;
    // repère de la face : droite (JS1 vers JS3), avant (vers l'écran), normale (vers le haut)
    const P = k => this.cmd[k] && this.cmd[k].centre;
    if (P('js1') && P('js3') && P('js2') && P('au')) {
      this.droite = P('js3').clone().sub(P('js1')).normalize();
      this.normale = new THREE.Vector3().crossVectors(this.droite, P('js2').clone().sub(P('au'))).normalize();
      if (this.normale.y < 0) this.normale.negate();
      this.avant = new THREE.Vector3().crossVectors(this.normale, this.droite).normalize();
    } else { this.droite = new THREE.Vector3(1, 0, 0); this.normale = new THREE.Vector3(0, 1, 0); this.avant = new THREE.Vector3(0, 0, -1); }
    for (const c of Object.values(this.cmd)) {
      const s = c.boite.getSize(new THREE.Vector3());
      c.rayon = Math.max(0.006, 0.5 * Math.hypot(s.dot(this.droite), s.dot(this.avant)));
      c.haut = c.centre.clone().addScaledVector(this.normale, Math.abs(s.dot(this.normale)) / 2);
    }
    this.brancher(o.vue);
    this.boutonsTorsion(o.tw);
    surRemise(() => this.toutLacher());
  }

  // ---------- visée ----------
  ndc(e) { const r = this.canvas.getBoundingClientRect(); return new THREE.Vector2(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1); }
  /** Commande visée par l'événement, ou null. */
  viser(e) {
    if (!this.meshes.length) return null;
    this.ray.setFromCamera(this.ndc(e), this.camera);
    if (!this.ray.ray.intersectsBox(this.boite)) return null;
    const h = this.ray.intersectObjects(this.meshes, false)[0];
    const k = h && this.ctlDe.get(h.object); if (k) return k;
    // toucher à côté (ou commande de côté vue par la tranche) : la commande la plus proche à l'écran, si elle est assez près
    let best = null, dmin = Infinity;
    for (const c of Object.values(this.cmd)) {
      const q = this.cibleEcran(c.k); if (!q) continue;
      const tol = Math.max(16, q.r / c.rayon * TOLERANCE[c.genre]);   // tolérance en px : au moins 16 px
      const d = Math.max(0, Math.hypot(e.clientX - q.x, e.clientY - q.y) - q.r) / tol;
      if (d < 1 && d < dmin) { dmin = d; best = c.k; }
    }
    return best;
  }
  /** Position à l'écran (px, dans la page) d'un point 3D ; null derrière la caméra. */
  ecran(p) {
    const v = p.clone().project(this.camera); if (v.z > 1 || v.z < -1) return null;
    const r = this.canvas.getBoundingClientRect();
    return { x: r.left + (v.x + 1) / 2 * r.width, y: r.top + (1 - v.y) / 2 * r.height };
  }
  /** Pour le repère : centre et rayon à l'écran d'une commande 3D, ou null si elle n'est pas dans la vue. */
  cibleEcran(k) {
    const c = this.cmd[k]; if (!c) return null;
    const a = this.ecran(c.centre), b = this.ecran(c.centre.clone().addScaledVector(this.droite, c.rayon));
    if (!a || !b) return null;
    const r = this.canvas.getBoundingClientRect();
    if (a.x < r.left || a.x > r.right || a.y < r.top || a.y > r.bottom) return null;
    return { x: a.x, y: a.y, r: Math.hypot(b.x - a.x, b.y - a.y) };
  }

  // ---------- gestes ----------
  brancher(vue) {
    const cv = this.canvas;
    // phase de capture sur le parent : la commande prise ne passe pas aux contrôles de la caméra (OrbitControls)
    vue.addEventListener('pointerdown', e => {
      if (e.target !== cv || (e.pointerType === 'mouse' && e.button !== 0)) return;
      const k = this.viser(e); if (!k) return;
      e.stopPropagation(); e.preventDefault();
      try { cv.setPointerCapture(e.pointerId); } catch (_) {}
      this.prendre(e, k);
    }, true);
    vue.addEventListener('pointermove', e => {
      const p = this.prises.get(e.pointerId);
      if (p) {
        e.stopPropagation();
        if (p.souris && !(e.buttons & 1)) return this.lacher(p, false, e);   // bouton gauche relâché ailleurs (clic droit en même temps)
        this.bouger(p, e); return;
      }
      // souris sans bouton : main au survol d'une commande
      if (e.target === cv && e.pointerType === 'mouse' && !e.buttons && !this.prises.size) {
        const k = this.viser(e); this.survol = k;
        cv.style.cursor = k ? (/manette|palette/.test(this.cmd[k].genre) ? 'grab' : 'pointer') : '';
      }
    }, true);
    const fin = e => { const p = this.prises.get(e.pointerId); if (!p) return; e.stopPropagation(); this.lacher(p, e.type !== 'pointerup', e); };
    for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) vue.addEventListener(n, fin, true);
    cv.addEventListener('pointerleave', () => { if (!this.prises.size) { this.survol = null; cv.style.cursor = ''; } });
  }
  prendre(e, k) {
    const c = this.cmd[k], p = { id: e.pointerId, k, genre: c.genre, souris: e.pointerType === 'mouse', x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY };
    // une seule prise par commande : un second doigt sur la même commande la reprend
    for (const q of [...this.prises.values()]) if (q.k === k) this.lacher(q, true);
    this.prises.set(e.pointerId, p);
    if (/manette|palette/.test(c.genre)) this.canvas.style.cursor = 'grabbing';
    switch (c.genre) {
      case 'manette': {
        const a = this.ecran(c.centre), b = this.ecran(c.centre.clone().addScaledVector(this.droite, 0.025));
        p.ray = a && b ? Math.min(90, Math.max(30, 1.4 * Math.hypot(b.x - a.x, b.y - a.y))) : 40;
        break;
      }
      case 'tenu':
        if (k === 'pince') { clearTimeout(this.tPince); this.tPince = null; }
        ecran3d[k] = true; break;
      case 'commencer': evt({ t: 'commencer' }); this.tele3d.commencer.tenu = true; this.tele3d.commencer.t = performance.now(); break;
      case 'mode': {
        const m = k.slice(5); p.mode = m;
        R.modeTenu = m; R.modeTenuDepuis = performance.now();
        if (m === 'DIRECT' || m === 'LINEAIRE') p.minut = setTimeout(() => { p.minut = null; p.consomme = true; evt({ t: 'config', mode: m }); }, 3000);
        break;
      }
      case 'bascule': {
        const cle = k.slice(4), type = TYPE_BASCULE[cle], a = this.ecran(c.centre);
        const pos = !a || e.clientY < a.y ? 'haut' : 'bas'; p.pos = pos; p.cle = cle;
        if (type === 'momentane') ecran3d[cle] = pos;
        else R[cle] = type === 'trois' && R[cle] === pos ? null : pos;
        break;
      }
      case 'au': {
        if (!R.au) { au.enfoncer(); p.fait = true; break; }
        // enfoncé : tenu 1 s, ou un tour de doigt autour du champignon, le relâche
        const a = this.ecran(c.centre); p.cx = a ? a.x : e.clientX; p.cy = a ? a.y : e.clientY; p.ang = null; p.tour = 0;
        p.minut = setTimeout(() => { p.minut = null; au.deverrouiller(); p.fait = true; }, AU_TENIR);
        break;
      }
    }
  }
  bouger(p, e) {
    p.x = e.clientX; p.y = e.clientY;
    if (p.genre === 'manette') {
      let x = (e.clientX - p.x0) / p.ray, y = -(e.clientY - p.y0) / p.ray; const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
      ecran3d[p.k].x = morteDoigt(x); ecran3d[p.k].y = morteDoigt(y);
    } else if (p.genre === 'palette') {
      ecran3d.js2 = morteDoigt(Math.max(-1, Math.min(1, -(e.clientY - p.y0) / 36)));
    } else if (p.genre === 'au' && !p.fait && Math.hypot(e.clientX - p.cx, e.clientY - p.cy) > 6) {
      const a = Math.atan2(e.clientY - p.cy, e.clientX - p.cx);
      if (p.ang !== null) { let d = a - p.ang; if (d > Math.PI) d -= 2 * Math.PI; if (d < -Math.PI) d += 2 * Math.PI; p.tour += d; }
      p.ang = a;
      if (Math.abs(p.tour) > Math.PI / 2) { clearTimeout(p.minut); p.minut = null; au.deverrouiller(); p.fait = true; }
    }
  }
  lacher(p, annule, e) {
    this.prises.delete(p.id);
    if (!this.prises.size) this.canvas.style.cursor = '';
    switch (p.genre) {
      case 'manette': ecran3d[p.k].x = 0; ecran3d[p.k].y = 0; break;
      case 'palette': ecran3d.js2 = 0; break;
      case 'tenu':
        if (p.k === 'pince' && p.souris && !annule) {
          // une seule souris ne peut pas tenir PINCE et pousser le levier : PINCE reste tenu 4 s, et tant que le levier l'est
          const fin = () => { if (ecran3d.js2) { this.tPince = setTimeout(fin, 300); return; } this.tPince = null; ecran3d.pince = false; };
          this.tPince = setTimeout(fin, PINCE_SOURIS);
        } else ecran3d[p.k] = false;
        break;
      case 'commencer': this.tele3d.commencer.tenu = false; break;
      case 'mode':
        clearTimeout(p.minut);
        // le doigt a glissé loin du bouton : rien n'est choisi
        if (!annule && !p.consomme && Math.hypot(p.x - p.x0, p.y - p.y0) < 40) evt({ t: 'mode', mode: p.mode });
        if (R.modeTenu === p.mode) R.modeTenu = null;
        break;
      case 'bascule': if (TYPE_BASCULE[p.cle] === 'momentane' && ecran3d[p.cle] === p.pos) ecran3d[p.cle] = null; break;
      case 'au': if (p.minut) { clearTimeout(p.minut); p.minut = null; if (!annule) annoncer(t('t_au_tourner')); } break;
    }
  }
  toutLacher() {
    for (const p of [...this.prises.values()]) this.lacher(p, true);
    clearTimeout(this.tPince); this.tPince = null;
    for (const j of ['js1', 'js3']) Object.assign(ecran3d[j], { x: 0, y: 0, tw: 0 });
    Object.assign(ecran3d, { js2: 0, pince: false, traj: false, klaxon: null, pts: null, enr: null });
  }

  // Torsion des pommeaux : deux boutons tenus à côté de chaque pommeau (vue télécommande)
  boutonsTorsion(boite) {
    this.tw = [];
    if (!boite) return;
    for (const j of ['js1', 'js3']) for (const s of [-1, 1]) {
      const b = document.createElement('button');
      b.className = 'tw3d'; b.type = 'button'; b.tabIndex = -1; b.hidden = true; b.dataset.ta = s < 0 ? 'al_tw_g' : 'al_tw_d';
      b.innerHTML = `<span aria-hidden="true">${s < 0 ? '↺' : '↻'}</span>`;
      b.setAttribute('aria-label', t(b.dataset.ta)); b.title = t(b.dataset.ta);
      let id = null;
      const off = e => { if (id === null || (e && e.pointerId !== id)) return; id = null; b.classList.remove('appuye'); if (ecran3d[j].tw === s) ecran3d[j].tw = 0; };
      b.addEventListener('pointerdown', e => {
        if ((e.pointerType === 'mouse' && e.button !== 0) || id !== null) return;
        e.preventDefault(); id = e.pointerId; try { b.setPointerCapture(e.pointerId); } catch (_) {}
        b.classList.add('appuye'); ecran3d[j].tw = s;
      });
      for (const n of ['pointerup', 'pointercancel', 'lostpointercapture']) b.addEventListener(n, off);
      b.addEventListener('contextmenu', e => e.preventDefault());
      surRemise(() => off());
      boite.appendChild(b); this.tw.push({ b, j, s });
    }
  }

  /** À chaque image : surbrillance des commandes touchées ou survolées, boutons de torsion. etat : { vueTele } */
  maj(etat) {
    const tenues = new Set([...this.prises.values()].map(p => p.k));
    if (ecran3d.pince && !tenues.has('pince')) tenues.add('pince');   // PINCE gardé après un clic de souris
    for (const c of Object.values(this.cmd)) {
      const n = tenues.has(c.k) ? 0.6 : this.survol === c.k ? 0.25 : 0;
      if (this.niveaux[c.k] === n) continue;
      this.niveaux[c.k] = n;
      for (const { m, e, i } of c.mats) { if (n) { m.emissive.copy(COULEUR); m.emissiveIntensity = n; } else { m.emissive.copy(e); m.emissiveIntensity = i; } }
    }
    // boutons ↺ ↻ : à hauteur du capuchon, de chaque côté
    for (const { b, j, s } of this.tw) {
      // à hauteur du capuchon, un peu au-dessus, de chaque côté (au moins 42 px du centre : petits écrans)
      const c = this.cmd[j], h = etat && etat.vueTele && c ? this.ecran(c.haut) : null, d = h && this.ecran(c.haut.clone().addScaledVector(this.droite, 0.036));
      const q = h && d ? { x: h.x + s * Math.max(42, Math.hypot(d.x - h.x, d.y - h.y)), y: h.y - 22 } : null;
      const r = this.canvas.getBoundingClientRect();
      const vis = !!q && q.x > r.left && q.x < r.right && q.y > r.top + 50 && q.y < r.bottom;
      if (b.hidden === vis) b.hidden = !vis;
      if (vis) b.style.transform = `translate(${Math.round(q.x - 22)}px, ${Math.round(q.y - 22)}px)`;
      b.classList.toggle('appuye', ecran3d[j].tw === s);
    }
  }
  /** Le poste (trépied et télécommande) a bougé : l'opérateur l'a porté ailleurs (operateur.js).
   *  m : déplacement rigide (Matrix4, nouvelle pose × ancienne pose inverse). Centres et repère de la face suivent m ;
   *  les boîtes sont refaites sur les pièces (une boîte tournée resterait alignée sur les axes et grandirait). */
  suivre(m) {
    if (!this.meshes.length) return;
    this.unite.updateWorldMatrix(true, true);
    this.boite.setFromObject(this.unite).expandByScalar(0.01);
    for (const c of Object.values(this.cmd)) {
      c.boite.makeEmpty(); for (const x of c.objs || []) c.boite.expandByObject(x);
      c.centre.applyMatrix4(m); c.haut.applyMatrix4(m);
    }
    for (const v of [this.droite, this.normale, this.avant]) v.transformDirection(m);
  }
  /** Langue changée : noms des boutons de torsion. */
  libelles() { for (const { b } of this.tw) { b.setAttribute('aria-label', t(b.dataset.ta)); b.title = t(b.dataset.ta); } }
}
