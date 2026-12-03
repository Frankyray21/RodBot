// Niveaux de qualité du rendu :
//  - haute : ordinateur, rendu complet (celui d'avant les niveaux, rien de retiré) ;
//  - moyenne : tablette ;
//  - basse : téléphone ou appareil lent.
// Le niveau de départ vient du choix gardé dans le stockage local (rodbot-sim-qualite : auto, haute, moyenne, basse),
// sinon de l'appareil (cœurs, mémoire, écran, tactile, processeur graphique). En automatique, le niveau descend d'un cran
// si l'image met plus de 50 ms pendant 3 s ; il ne remonte jamais tout seul (pas d'oscillation).
// L'anticrénelage et les pièces minuscules sont fixés au chargement : changer de niveau en cours de jeu ne les touche pas
// (rien ne disparaît pendant qu'on joue).
// Ce module tient aussi la carte d'ombre : elle n'est redessinée que si une pièce qui porte ombre a bougé.
import { reglerDetail, PETIT } from './allege.js';

export const NIVEAUX = ['basse', 'moyenne', 'haute'];
export const CLE = 'rodbot-sim-qualite';
/** Réglages par niveau.
 *  dpr : plafond du rapport de pixels ; aa : anticrénelage ; ombre : taille de la carte d'ombre ;
 *  ombrePetits : les petites pièces (rayon sous 2 cm) projettent une ombre ; transmission : verres réfractants
 *  (une passe de rendu de toute la scène en plus) ; secondaires : lampes secondaires (lampes de galerie des bouts,
 *  lampe du casque du travailleur) ; aniso : plafond du filtrage anisotrope ; minuscules : pièces de moins de 8 mm dessinées. */
export const REGLAGES = {
  haute: { dpr: 2, aa: true, ombre: 2048, ombrePetits: true, transmission: true, secondaires: true, aniso: Infinity, minuscules: true },
  moyenne: { dpr: 1.5, aa: true, ombre: 1024, ombrePetits: false, transmission: false, secondaires: true, aniso: 4, minuscules: true },
  basse: { dpr: 1, aa: false, ombre: 1024, ombrePetits: false, transmission: false, secondaires: false, aniso: 2, minuscules: false },
};
const LENT = 50;            // ms : au-delà, l'image est lente
const DUREE_LENTE = 3000;   // ms d'images lentes avant de descendre d'un niveau
const ECHAUFFEMENT = 2000;  // ms ignorées après le départ et après chaque changement (compilation des programmes)
const RECONSTRUIRE = 2000;  // ms entre deux relevés de la liste des pièces qui portent ombre
// Processeurs graphiques : logiciels, d'entrée de gamme (mobiles anciens), intégrés modestes (ordinateurs)
const LOGICIEL = /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i;
const FAIBLE = /Mali-[4T]|Mali-G(31|51|52)\b|Adreno[^0-9]*([2-5]\d\d|60\d|61[0-2])\b|PowerVR|SGX|Vivante|VideoCore|GMA/i;
const MODESTE = /Intel.*\bU?HD Graphics\b/i;

const lireChoix = () => { try { const v = localStorage.getItem(CLE); return v === 'auto' || REGLAGES[v] ? v : 'auto'; } catch (e) { return 'auto'; } };
const garderChoix = v => { try { localStorage.setItem(CLE, v); } catch (e) {} };

/** Chaîne du processeur graphique, lue dans un contexte WebGL jetable (même préférence que le rendu), ou ''. */
function processeurGraphique() {
  try {
    const c = document.createElement('canvas'), o = { powerPreference: 'high-performance' };
    const gl = c.getContext('webgl2', o) || c.getContext('webgl', o);
    if (!gl) return '';
    let s = String(gl.getParameter(gl.RENDERER) || '');
    if (!s || /^(WebKit WebGL|Mozilla|Generic Renderer)$/i.test(s)) { const e = gl.getExtension('WEBGL_debug_renderer_info'); if (e) s = String(gl.getParameter(e.UNMASKED_RENDERER_WEBGL) || s); }
    const p = gl.getExtension('WEBGL_lose_context'); if (p) p.loseContext();
    return s;
  } catch (e) { return ''; }
}

/** Ce qu'on sait de l'appareil. */
export function infosAppareil() {
  const n = navigator, ua = n.userAgent || '', mm = q => { try { return matchMedia(q).matches; } catch (e) { return false; } };
  const touches = n.maxTouchPoints || 0, fin = mm('(any-pointer: fine)');
  const mobile = /Android|iPhone|iPad|iPod|Mobi/i.test(ua) || (touches > 1 && /Macintosh/.test(ua)) || (touches > 0 && !fin);
  const cote = Math.min(screen.width || 0, screen.height || 0) || Math.min(innerWidth, innerHeight);
  const gpu = processeurGraphique();
  return {
    coeurs: n.hardwareConcurrency || 0, memoire: n.deviceMemory || 0, touches, mobile, telephone: mobile && cote < 600, cote,
    dpr: devicePixelRatio || 1, gpu, logiciel: LOGICIEL.test(gpu), automatise: !!n.webdriver,
  };
}

/** Niveau qui convient à l'appareil, et pourquoi. Un navigateur piloté par des essais (webdriver) n'est pas jugé sur son rendu logiciel. */
export function niveauAppareil(a) {
  if (a.logiciel && !a.automatise) return { niveau: 'basse', raison: 'rendu logiciel' };
  if ((a.memoire && a.memoire <= 2) || (a.coeurs && a.coeurs <= 2)) return { niveau: 'basse', raison: 'peu de mémoire ou de cœurs' };
  if (FAIBLE.test(a.gpu)) return { niveau: 'basse', raison: 'processeur graphique d’entrée de gamme' };
  if (a.telephone) return { niveau: 'basse', raison: 'téléphone' };
  if (a.mobile) return { niveau: 'moyenne', raison: 'tablette' };
  if ((a.memoire && a.memoire <= 4) || MODESTE.test(a.gpu)) return { niveau: 'moyenne', raison: 'ordinateur modeste' };
  return { niveau: 'haute', raison: 'ordinateur' };
}

/* Veille des ombres : relève, pour chaque pièce qui porte ombre et ses ancêtres (avec les os des personnages et la lumière
 * qui porte l'ombre), la place, la visibilité, le parent et la version des sommets. La carte d'ombre est redessinée quand
 * l'écart avec le relevé du dernier dessin dépasse le seuil : un glissement lent finit aussi par la redessiner. */
const N = 16, TOL_P = 1e-5, TOL_Q = 1e-5;   // m, quaternion
class Veille {
  constructor(scene) { this.scene = scene; this.noeuds = []; this.ref = new Float64Array(0); this.cur = new Float64Array(0); this.t = -Infinity; this.n = 0; }
  construire() {
    const vus = new Set(), noeuds = [];
    const ajouter = o => { for (let p = o; p && !vus.has(p); p = p.parent) { vus.add(p); noeuds.push(p); } };
    this.scene.traverse(o => {
      if (o.isMesh && o.castShadow) { ajouter(o); if (o.isSkinnedMesh && o.skeleton) for (const b of o.skeleton.bones) ajouter(b); }
      else if (o.isLight && o.castShadow) { ajouter(o); if (o.target) ajouter(o.target); }
    });
    const pareil = noeuds.length === this.noeuds.length && noeuds.every((o, i) => o === this.noeuds[i]);
    if (!pareil) { this.noeuds = noeuds; this.ref = new Float64Array(noeuds.length * N).fill(NaN); this.cur = new Float64Array(noeuds.length * N); }
    return !pareil;
  }
  releve(a) {
    const ns = this.noeuds;
    for (let i = 0; i < ns.length; i++) {
      const o = ns[i], p = o.position, q = o.quaternion, s = o.scale, k = i * N, g = o.geometry;
      a[k] = p.x; a[k + 1] = p.y; a[k + 2] = p.z; a[k + 3] = q.x; a[k + 4] = q.y; a[k + 5] = q.z; a[k + 6] = q.w;
      a[k + 7] = s.x; a[k + 8] = s.y; a[k + 9] = s.z;
      a[k + 10] = (o.visible ? 1 : 0) + (o.castShadow ? 2 : 0); a[k + 11] = o.parent ? o.parent.id : -1;
      a[k + 12] = g && g.attributes.position ? g.attributes.position.version : 0;
      a[k + 13] = o.instanceMatrix ? o.instanceMatrix.version : 0;
      a[k + 14] = g ? g.drawRange.count : 0;
      a[k + 15] = g && g.index ? g.index.version : 0;
    }
  }
  /** Vrai si la carte d'ombre doit être redessinée ; le relevé de référence devient alors l'état présent. */
  aChange(t) {
    let neuf = false;
    if (t - this.t > RECONSTRUIRE) { this.t = t; neuf = this.construire(); }
    const a = this.cur, r = this.ref; this.releve(a);
    let change = neuf;
    for (let k = 0; k < a.length && !change; k += N) {
      if (!(Math.abs(a[k] - r[k]) <= TOL_P && Math.abs(a[k + 1] - r[k + 1]) <= TOL_P && Math.abs(a[k + 2] - r[k + 2]) <= TOL_P)) change = true;
      else if (!(Math.abs(a[k + 3] - r[k + 3]) <= TOL_Q && Math.abs(a[k + 4] - r[k + 4]) <= TOL_Q && Math.abs(a[k + 5] - r[k + 5]) <= TOL_Q && Math.abs(a[k + 6] - r[k + 6]) <= TOL_Q)) change = true;
      else for (let j = 7; j < N; j++) if (a[k + j] !== r[k + j] && !(j < 10 && Math.abs(a[k + j] - r[k + j]) <= 1e-6)) { change = true; break; }
    }
    if (change) { this.ref.set(a); this.n++; }
    return change;
  }
}

/** Rayon englobant d'un mesh (m), à son échelle dans la scène ; Infinity si inconnu. */
function rayon(o) {
  if (o.isSkinnedMesh || o.isInstancedMesh) return Infinity;
  const g = o.geometry; if (!g || !g.attributes.position) return Infinity;
  if (!g.boundingSphere) g.computeBoundingSphere();
  const e = o.matrixWorld.elements;
  return g.boundingSphere.radius * Math.max(Math.hypot(e[0], e[1], e[2]), Math.hypot(e[4], e[5], e[6]), Math.hypot(e[8], e[9], e[10]));
}

export class Qualite {
  constructor() {
    this.appareil = infosAppareil();
    this.detecte = niveauAppareil(this.appareil);
    this.choix = lireChoix();
    this.niveau = this.depart = this.choix === 'auto' ? this.detecte.niveau : this.choix;
    this.aa = REGLAGES[this.depart].aa;                     // fixe le contexte WebGL
    this.minuscules = REGLAGES[this.depart].minuscules;     // choix de détail fait au chargement
    // descente automatique : en mode auto, hors navigateur piloté par des essais (rendu logiciel, images toujours lentes)
    this.descenteAuto = !this.appareil.automatise;
    this.descentes = 0; this.ema = 0; this.lent = 0; this.images = 0; this.tPrec = 0; this.dPrec = 0; this.tNiveau = 0;
    this.applique = null; this.ombres = 0;
  }
  /** Relie le module au rendu. secondaires : fonction qui rend les lampes secondaires (éteintes au niveau bas). */
  brancher(renderer, scene, { secondaires = () => [] } = {}) {
    this.renderer = renderer; this.scene = scene; this.secondaires = secondaires; this.veille = new Veille(scene);
    renderer.setPixelRatio(Math.min(devicePixelRatio || 1, REGLAGES[this.niveau].dpr));
    renderer.shadowMap.autoUpdate = false;     // redessinée par avantRendu() quand une pièce qui porte ombre bouge
    renderer.shadowMap.needsUpdate = true;
    return this;
  }
  get auto() { return this.choix === 'auto' && this.descenteAuto; }

  /** Applique le niveau courant à toute la scène (au premier rendu, puis à chaque changement de niveau). */
  appliquer() {
    const R = REGLAGES[this.niveau], r = this.renderer, scene = this.scene;
    r.setPixelRatio(Math.min(devicePixelRatio || 1, R.dpr));
    reglerDetail({ ombrePetits: R.ombrePetits, minuscules: this.minuscules });
    const verres = new Set(), textures = new Set();
    scene.traverse(o => {
      if (o.isLight && o.castShadow && o.shadow.mapSize.x !== R.ombre) {
        o.shadow.mapSize.set(R.ombre, R.ombre);
        if (o.shadow.map) { o.shadow.map.dispose(); o.shadow.map = null; }
      }
      if (!o.isMesh) return;
      // petites pièces hors des meshes fusionnés (poste, foreuse...) : ombre selon le niveau
      if (!o.userData.fusion) {
        const q = o.userData.qualite || (o.userData.qualite = { ombre: o.castShadow, petit: rayon(o) < PETIT });
        if (q.petit) o.castShadow = q.ombre && R.ombrePetits;
      }
      for (const m of [].concat(o.material)) {
        if (!m) continue;
        if (m.transmission > 0 || (m.userData.qualite && m.userData.qualite.transmission > 0)) verres.add(m);
        for (const k in m) { const t = m[k]; if (t && t.isTexture) textures.add(t); }
      }
    });
    // verres : sans transmission, un verre devient transparent (la passe de transmission redessine toute la scène)
    for (const m of verres) {
      const q = m.userData.qualite || (m.userData.qualite = { transmission: m.transmission, transparent: m.transparent, opacity: m.opacity });
      const t = R.transmission ? q.transmission : 0, transparent = R.transmission ? q.transparent : true, opacity = R.transmission ? q.opacity : 1 - 0.75 * q.transmission;
      if (m.transmission !== t || m.transparent !== transparent || m.opacity !== opacity) { m.transmission = t; m.transparent = transparent; m.opacity = opacity; m.needsUpdate = true; }
    }
    // filtrage anisotrope : plafond du niveau (une image déjà envoyée est renvoyée avec le nouveau réglage)
    for (const t of textures) {
      const a0 = t.userData.aniso0 ?? (t.userData.aniso0 = t.anisotropy), a = Math.min(a0, R.aniso);
      if (t.anisotropy !== a) { t.anisotropy = a; const im = t.image; if (im && im.width && im.complete !== false) t.needsUpdate = true; }
    }
    // lampes secondaires
    for (const l of this.secondaires() || []) if (l) { if (l.userData.visible0 === undefined) l.userData.visible0 = l.visible; l.visible = l.userData.visible0 && R.secondaires; }
    r.shadowMap.needsUpdate = true;
    this.applique = this.niveau; this.tNiveau = performance.now(); this.images = 0; this.lent = 0; this.ema = 0;
    this.veille.t = -Infinity;
  }

  /** À appeler juste avant chaque rendu. dt > 0 : image de la boucle d'affichage (sa durée compte pour la descente). */
  avantRendu(dt) {
    if (this.applique !== this.niveau) this.appliquer();
    const t = performance.now();
    if (this.veille.aChange(t)) { this.renderer.shadowMap.needsUpdate = true; this.ombres++; }
    if (dt > 0) this.mesurer(t);
  }
  mesurer(t) {
    const d = this.tPrec ? t - this.tPrec : 0; this.tPrec = t;
    if (!d) return;
    // une attente de plus d'une seconde, isolée : page cachée ou pause, on ne la compte pas.
    // Deux de suite : l'appareil met vraiment plus d'une seconde par image, elles comptent.
    const isolee = d > 1000 && !(this.dPrec > 1000); this.dPrec = d;
    if (isolee) return;
    this.images++;
    this.ema = this.ema ? this.ema + (d - this.ema) * Math.min(1, d / 500) : d;   // moyenne glissante sur environ une demi-seconde
    if (!this.auto || t - this.tNiveau < ECHAUFFEMENT || this.images < 5) { this.lent = 0; return; }
    this.lent = this.ema > LENT ? this.lent + d : 0;
    if (this.lent >= DUREE_LENTE && this.niveau !== 'basse') {
      const ms = Math.round(this.ema);   // temps d'image qui a décidé la descente (appliquer() remet la mesure à zéro)
      this.niveau = NIVEAUX[NIVEAUX.indexOf(this.niveau) - 1]; this.descentes++;
      this.appliquer();
      try { dispatchEvent(new CustomEvent('rodbot:qualite', { detail: { ...this.etat(), msImage: ms } })); } catch (e) {}
    }
  }

  /** Choix de l'utilisateur : auto, haute, moyenne ou basse (gardé dans le stockage local).
   *  options.descente : force la descente automatique (essais), sinon elle suit le mode auto. */
  choisir(choix, { descente } = {}) {
    if (choix !== 'auto' && !REGLAGES[choix]) throw new Error('Niveau de qualité inconnu : ' + choix);
    this.choix = choix; garderChoix(choix);
    if (descente !== undefined) this.descenteAuto = !!descente;
    this.niveau = choix === 'auto' ? this.detecte.niveau : choix;
    if (this.renderer && this.applique !== null) this.appliquer();   // avant la première image, c'est elle qui l'appliquera (machine construite)
    return this.etat();
  }
  etat() {
    const R = REGLAGES[this.niveau], r = this.renderer;
    return {
      choix: this.choix, niveau: this.niveau, depart: this.depart, detecte: this.detecte, descentes: this.descentes, descenteAuto: this.auto,
      aa: this.aa, minuscules: this.minuscules, dpr: r ? r.getPixelRatio() : null, ombre: R.ombre, transmission: R.transmission,
      msImage: Math.round(this.ema), ombresRedessinees: this.ombres, appareil: this.appareil,
    };
  }
}
