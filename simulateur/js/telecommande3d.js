// Télécommande 3D du poste de l'opérateur : ses commandes suivent les gestes de l'apprenant.
// Elle lit le même état R que la télécommande à l'écran (remote.js) et ne commande rien elle-même.
// Manettes JS1 et JS3 (deux axes et torsion), palette JS2, 8 interrupteurs, boutons TRAJ et PINCE,
// arrêt d'urgence, COMMENCER et boutons de mode s'enfoncent ; le voyant prend la couleur du voyant
// à l'écran ; l'écran 3D recopie l'écran de la télécommande (#ecran), au plus 5 fois par seconde.
// Le reste de la télécommande reste fusionné et immobile (rien n'apparaît ni ne disparaît).
import * as THREE from 'three';
import { R } from './remote.js';

// valeur d'un interrupteur : haut (vers l'écran) = 1, centre = 0, bas (vers l'opérateur) = -1
const bascule = v => (v === 'haut' ? 1 : v === 'bas' ? -1 : 0);
export const MODES = { 'btn:mode_deplent': 'DEPLENT', 'btn:mode_stabs': 'STABS', 'btn:mode_standby': 'VEILLE', 'btn:mode_direct': 'DIRECT', 'btn:mode_linear': 'LINEAIRE' };
// articulation -> [lecture de R, vitesse de suivi (1/s)] ; manettes environ 20° (échelles dans accessories.js)
const CANAUX = {
  'ctl:js1x': [() => R.js1.x, 16], 'ctl:js1y': [() => R.js1.y, 16], 'ctl:js1tw': [() => R.js1.tw, 16],
  'ctl:js3x': [() => R.js3.x, 16], 'ctl:js3y': [() => R.js3.y, 16], 'ctl:js3tw': [() => R.js3.tw, 16],
  'ctl:js2': [() => R.js2, 16],
  'tgl:aimant': [() => bascule(R.aimant), 35], 'tgl:vitesse': [() => bascule(R.vitesse), 35], 'tgl:klaxon': [() => bascule(R.klaxon), 35],
  'tgl:aux': [() => bascule(R.aux), 35], 'tgl:trav': [() => bascule(R.trav), 35], 'tgl:mat': [() => bascule(R.mat), 35],
  'tgl:pts': [() => bascule(R.pts), 35], 'tgl:enr': [() => bascule(R.enr), 35],
  'btn:u2': [() => (R.au ? 1 : 0), 30], 'btn:grip': [() => (R.pince ? 1 : 0), 30], 'btn:traj': [() => (R.traj ? 1 : 0), 30],
};
for (const id in MODES) CANAUX[id] = [() => (R.modeTenu === MODES[id] ? 1 : 0), 30];
const VOYANT = { vert: ['#2bff5a', 1.6], rouge: ['#ff2a2a', 1.8], '': ['#000000', 0] };
const PERIODE_ECRAN = 0.2;   // s : au plus 5 images par seconde pour l'écran 3D

export class Telecommande3D {
  constructor(rb) {
    this.rig = rb.rig;
    this.ids = [...Object.keys(CANAUX), 'btn:start'].filter(id => this.rig.group(id));
    this.v = Object.fromEntries(this.ids.map(id => [id, 0]));
    // pièces mobiles : pas d'ombre portée, sinon la carte d'ombre serait redessinée à chaque geste (qualite.js)
    for (const id of this.ids) this.rig.group(id).traverse(o => { if (o.isMesh) o.castShadow = false; });
    let led = null, vitre = null;
    rb.poste.traverse(o => {
      if (!o.isMesh) return;
      const k = o.material && o.material.userData.key;
      if (k === 'remoteLed') led = o; else if (k === 'label:remote-screen') vitre = o;
    });
    // voyant : matière propre (la matière du modèle est partagée par le cache de kit.js)
    if (led) { led.material = led.material.clone(); this.led = led.material; }
    this.voy = null;
    // écran : canevas plus fin que l'étiquette d'origine, en lumière émise (l'écran éclaire, il ne réfléchit pas)
    if (vitre) {
      const c = document.createElement('canvas'); c.width = 768; c.height = 422;
      const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 4;
      const mt = vitre.material.clone();
      if (mt.map) mt.map.dispose();
      mt.map = null; mt.color.set('#000000'); mt.emissive.set('#ffffff'); mt.emissiveMap = tex; mt.emissiveIntensity = 2.2;   // lisible sous la lampe frontale
      mt.needsUpdate = true;
      vitre.material = mt;
      this.ecran = { c, ctx: c.getContext('2d'), tex, cle: null, t: 0 };
    }
    // COMMENCER n'a pas d'état dans R (simple événement) : appui bref à chaque événement reçu par controle.js
    // (bouton, touche Entrée, manette de jeu), et appui tenu tant que le bouton à l'écran est pressé
    this.commencer = { tenu: false, t: -1 };
    const b = document.getElementById('b-commencer');
    const fin = () => { this.commencer.tenu = false; };
    if (b) {
      b.addEventListener('pointerdown', () => { this.commencer.tenu = true; this.commencer.t = performance.now(); });
      for (const e of ['pointerup', 'pointercancel', 'pointerleave']) b.addEventListener(e, fin);
    }
    this.prec = performance.now();
  }
  /** À chaque image, après dessinerTelecommande. etat : { voyant, tCommencer } (tCommencer : instant du dernier COMMENCER reçu). */
  maj(etat) {
    const now = performance.now(), dt = Math.min(0.25, Math.max(0, (now - this.prec) / 1000)); this.prec = now;
    const rig = this.rig;
    if (etat && etat.tCommencer > this.commencer.t) this.commencer.t = etat.tCommencer;
    for (const id of this.ids) {
      const cible = id === 'btn:start' ? (this.commencer.tenu || now - this.commencer.t < 180 ? 1 : 0) : CANAUX[id][0]();
      const k = id === 'btn:start' ? 30 : CANAUX[id][1];
      let v = this.v[id] + (cible - this.v[id]) * (1 - Math.exp(-k * dt));
      if (Math.abs(cible - v) < 1e-3) v = cible;
      this.v[id] = v; rig.setJoint(id, v);
    }
    rig.poseSeules(this.ids);
    // voyant d'état
    const voy = (etat && etat.voyant) || '';
    if (this.led && voy !== this.voy) { this.voy = voy; const [c, i] = VOYANT[voy] || VOYANT['']; this.led.emissive.set(c); this.led.emissiveIntensity = i; }
    // écran : seulement quand le contenu de l'écran de la télécommande a changé
    const e = this.ecran;
    if (e && (e.t += dt) >= PERIODE_ECRAN) {
      e.t = 0;
      const el = document.getElementById('ecran'), cle = el ? el.innerHTML : '';
      if (cle !== e.cle) { e.cle = cle; dessinerEcran(e.ctx, e.c.width, e.c.height, el); e.tex.needsUpdate = true; }
    }
  }
}

/** Recopie l'écran de la télécommande (HTML de controle.js ecran()) sur le canevas de la vitre 3D. */
function dessinerEcran(ctx, W, H, el) {
  ctx.fillStyle = '#000000'; ctx.fillRect(0, 0, W, H);
  if (!el || !el.firstElementChild || el.querySelector('.ec-off')) return;
  const police = (px, gras = true) => `${gras ? 'bold ' : ''}${Math.round(px)}px "Arial Narrow", Arial, sans-serif`;
  const texte = (s, x, y, px, coul, align = 'left', max, gras) => { ctx.font = police(px, gras); ctx.fillStyle = coul; ctx.textAlign = align; ctx.textBaseline = 'middle'; ctx.fillText(s, x, y, max); };
  const q = s => el.querySelector(s), tx = s => (q(s) ? q(s).textContent.trim() : '');
  ctx.fillStyle = '#0c1724'; ctx.fillRect(0, 0, W, H);
  // bandeau du haut : batterie, mode, vitesse
  const hb = H * 0.14;
  ctx.fillStyle = '#183a5c'; ctx.fillRect(0, 0, W, hb);
  const bat = q('.ec-haut .bat');
  texte(tx('.ec-haut .bat'), W * 0.02, hb / 2, hb * 0.55, bat && bat.classList.contains('faible') ? '#ff6b6b' : '#e8f0f8', 'left', W * 0.3);
  texte(tx('.ec-haut b'), W / 2, hb / 2, hb * 0.62, '#ffffff', 'center', W * 0.4);
  texte(tx('.ec-haut span:last-child'), W * 0.98, hb / 2, hb * 0.6, '#ffffff', 'right', W * 0.1, false);
  // points de la liste (deux colonnes)
  const lis = [...el.querySelectorAll('.ec-pts li')], lh = H * 0.083, y0 = hb + H * 0.02;
  lis.forEach((li, i) => {
    const x = W * (0.02 + (i % 2) * 0.49), y = y0 + Math.floor(i / 2) * lh, w = W * 0.47;
    if (li.classList.contains('dest')) { ctx.fillStyle = '#1f6b3a'; ctx.fillRect(x, y + 2, w, lh - 4); }
    if (li.classList.contains('sel')) { ctx.strokeStyle = '#f2d230'; ctx.lineWidth = 3; ctx.strokeRect(x + 1.5, y + 3, w - 3, lh - 6); }
    texte(li.textContent.trim(), x + W * 0.012, y + lh / 2, lh * 0.62, li.classList.contains('fait') ? '#d8f5dd' : '#c4d0dc', 'left', w - W * 0.02, false);
  });
  // état du grappin et de l'aimant, puis angles des articulations ou consigne
  const ye = y0 + Math.ceil(lis.length / 2) * lh + H * 0.02;
  ctx.fillStyle = '#2a3d52'; ctx.fillRect(W * 0.02, ye - H * 0.01, W * 0.96, 2);
  const etats = [...el.querySelectorAll('.ec-etat span')].map(s => s.textContent.trim());
  texte(etats[0] || '', W * 0.03, ye + lh * 0.55, lh * 0.6, '#e8f0f8', 'left', W * 0.46, false);
  texte(etats[1] || '', W * 0.97, ye + lh * 0.55, lh * 0.6, '#e8f0f8', 'right', W * 0.46, false);
  const aide = q('.ec-aide');
  texte(aide ? aide.textContent.trim() : tx('.ec-j'), W * 0.03, ye + lh * 1.6, lh * 0.58, aide ? (aide.classList.contains('stop') ? '#ff7a7a' : '#ffd84a') : '#e8f0f8', 'left', W * 0.94, !!aide);
  // ligne du bas : arrêt en cours, prochaine chose à faire, sinon OK
  const bas = q('.ec-bas'), hbas = H * 0.13, yb = H - hbas;
  const coul = bas && bas.classList.contains('rouge') ? '#ff4040' : bas && bas.classList.contains('info') ? '#ffc21a' : '#2fd35a';
  ctx.fillStyle = '#13283d'; ctx.fillRect(0, yb, W, hbas);
  ctx.fillStyle = coul; ctx.beginPath(); ctx.arc(W * 0.035, yb + hbas / 2, hbas * 0.22, 0, Math.PI * 2); ctx.fill();
  texte(bas ? bas.textContent.trim() : '', W * 0.07, yb + hbas / 2, hbas * 0.5, '#ffffff', 'left', W * 0.9);
}
