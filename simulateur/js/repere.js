// Repères « quoi faire » : la commande à utiliser quand l'apprenant semble bloqué.
// Module sans dépendance (testé sous Node) : il dit QUELLE commande montrer et avec QUEL texte court.
// L'affichage (anneau qui pulse, étiquette) est fait par main.js.
//
// Une cible est soit une commande de la télécommande 3D (clé de tactile3d.js : 'commencer', 'au', 'mode:DIRECT',
// 'js3', 'pince', 'tgl:aimant'...), soit un bouton à l'écran ('#b-batterie', '#pn-reset'...). null : rien à toucher (attendre).
// et : clé du texte court de l'étiquette (i18n.js), toujours 👉 et 2 à 5 mots.

const C = (cible, et) => ({ cible, et });

// Équivalent à l'écran de chaque commande 3D : il pulse aussi
export const HTML_DE_3D = {
  commencer: '#b-commencer', au: '#b-au', pince: '#b-pince', traj: '#b-traj', js1: '#js1 .socle', js3: '#js3 .socle', js2: '#js2',
  'mode:DIRECT': '.lat[data-mode="DIRECT"]', 'mode:LINEAIRE': '.lat[data-mode="LINEAIRE"]', 'mode:VEILLE': '.lat[data-mode="VEILLE"]',
  'mode:DEPLENT': '.lat[data-mode="DEPLENT"]', 'mode:STABS': '.lat[data-mode="STABS"]',
  'tgl:aimant': '#t-aimant', 'tgl:vitesse': '#t-vitesse', 'tgl:klaxon': '#t-klaxon', 'tgl:aux': '#t-aux', 'tgl:trav': '#t-trav',
  'tgl:mat': '#t-mat', 'tgl:pts': '#t-pts', 'tgl:enr': '#t-enr',
};

// Télécommande éteinte : ce qui l'empêche de s'allumer, dans l'ordre de controle.js (événement « commencer »)
function allumerTele(e) {
  if (e.batterie <= 0) return C('#b-batterie', 'r_batterie');
  if (!e.cle) return C('#b-cle', 'r_cle');
  if (e.au) return C('au', 'r_au_tourner');
  if (e.incline) return C('#b-incliner', 'r_a_plat');
  return C('commencer', e.teleOn ? 'r_appairer' : 'r_allumer');
}
// Une commande du panneau 24 V : d'abord ouvrir le panneau
const panneau = (e, sel, et) => (e.panneau ? C(sel, et) : C('#btn-panneau', 'r_panneau'));

/**
 * Cible pour une cause de blocage (clé rendue par controle.blocage()).
 * e : { batterie, cle, au, incline, teleOn, appaire, distance, arret, auPanneau, auChassis, auLeviers,
 *       panneau (fenêtre du panneau 24 V ouverte), leviers (fenêtre des leviers ouverte) }
 */
export function cibleBlocage(k, e) {
  switch (k) {
    case 'q_op_zone': return C('#btn-deplacer', 'r_eloigner');
    case 'q_hmi': case 'q_demarrage': return C(null, 'r_attendre');
    case 'q_au':
      if (e.auPanneau) return panneau(e, '#pn-arret', 'r_au_tourner');
      if (e.auChassis) return panneau(e, '#pn-arret-chassis', 'r_au_tourner');
      if (e.auLeviers) return e.leviers ? C('#lev-arret', 'r_au_tourner') : C('#btn-leviers', 'r_leviers');
      return C('au', 'r_au_tourner');
    // la télécommande d'abord (allumée, appairée), le sélecteur ensuite (manuel 11.2)
    case 'q_local_tele': return allumerTele(e);
    // arrêt de protection : le réarmement se fait en LOCAL
    case 'q_local': return e.arret === 'PROTECTION' ? panneau(e, '#pn-reset', 'r_rearmer') : panneau(e, '#pn-commut', 'r_distance');
    case 'q_batt': return C('#b-batterie', 'r_batterie');
    case 'q_cle': return C('#b-cle', 'r_cle');
    case 'q_au_tele': return C('au', 'r_au_tourner');
    case 'q_inattendu': return C('au', 'r_au_enfoncer');
    case 'q_inclin_on': case 'q_inclin': return C('#b-incliner', 'r_a_plat');
    case 'q_allumer': return C('commencer', 'r_allumer');
    case 'q_appairer': return C('commencer', 'r_appairer');
    case 'q_protection': return e.distance ? panneau(e, '#pn-commut', 'r_local') : panneau(e, '#pn-reset', 'r_rearmer');
    case 'q_rearmer': return panneau(e, '#pn-reset', 'r_rearmer');
    case 'q_defaut': return panneau(e, '#hmi-alarmes', 'r_alarmes');
    case 'q_veille': case 'q_reglage': case 'q_codeur': return C('mode:DIRECT', 'r_direct');
    case 'q_depart': return C(null, 'r_lacher');
    case 'q_neutre': return C('js3', 'r_lacher_droite');
    // causes ajoutées en 1.167.0 (rapports des apprenants) : le geste dépend de la scène, l'étiquette le rappelle
    case 'q_contact': return C(null, 'r_reculer');
    case 'q_contact_degage': return C(null, 'r_reculer_droit');
    case 'q_contact_haut': return C(null, 'r_descendre');
    case 'q_butee_tele': return C('js3', 'r_ext');
    case 'q_butee_tele_max': return C('js3', 'r_int');
    case 'q_butee_levage': return C('mode:DIRECT', 'r_direct');
    case 'q_tige_posee': return C(null, 'r_reprendre');
    case 'q_tige_sol': case 'q_tige_loin': return C(null, 'r_autre_tige');
    default: return null;
  }
}

/** Cible pour l'étape en cours d'un scénario, quand rien ne bloque et que la commande est évidente. e : comme plus haut, plus mode. */
export function cibleEtape(k, e) {
  switch (k) {
    case 'st_au': return C('au', 'r_au_tourner');
    case 'st_on': case 'st_appair': case 'st_b_allumer': case 'st_redemarrer': return e.teleOn && e.appaire ? null : allumerTele(e);
    case 'st_distance': case 'st_b_distance': return e.distance ? panneau(e, '#pn-reset', 'r_rearmer') : panneau(e, '#pn-commut', 'r_distance');
    case 'st_rearm': return panneau(e, '#pn-reset', 'r_rearmer');
    case 'st_inclin': return C('#b-incliner', e.incline ? 'r_a_plat' : 'r_incliner');
    case 'st_direct': case 'st_mode_travail': case 'st_fermer_reglage': case 'st_d_marche': return C('mode:DIRECT', 'r_direct');
    case 'st_lineaire': return C('mode:LINEAIRE', 'r_lineaire');
    case 'st_config': return C('mode:DIRECT', 'r_direct_3s');
    case 'st_ouvrir': return C('pince', 'r_ouvrir');
    case 'st_aimant': return C('tgl:aimant', 'r_aimant');
    case 'st_traj_2': return C('traj', 'r_traj');
    case 'st_stabs_haut': case 'st_stabs_bas': return e.mode === 'STABS' ? null : C('mode:STABS', 'r_stabs');
    case 'st_deplacer': case 'st_deplacer_poste': case 'st_poste': return e.mode === 'DEPLENT' ? null : C('mode:DEPLENT', 'r_deplent');
    case 'st_derriere': return C('#btn-deplacer', 'r_derriere');
    case 'st_b_local': return panneau(e, '#pn-commut', 'r_local');
    case 'st_b_eteindre': return C('au', 'r_au_enfoncer');
    case 'st_b_changer': return C('#b-batterie', 'r_batterie');
    case 'st_b_liaison': return C('#btn-panneau', 'r_panneau');
    default: return null;
  }
}

/** Cible pour un message de geste refusé (clé passée à controle.toast). */
export const CIBLE_MESSAGE = {
  t_pince_vert: C('pince', 'r_pince'),
  t_ouvrir_1s: C('pince', 'r_ouvrir'),
  t_cle: C('#b-cle', 'r_cle'),
  t_au_tire: C('au', 'r_au_tourner'),
  t_batt_morte: C('#b-batterie', 'r_batterie'),
  t_inclin_on: C('#b-incliner', 'r_a_plat'),
};

/** Repère automatique (geste ignoré, 12 s sans progrès) : jamais en dépannage (s9) ni pendant les vérifications (s10). */
export const autoPermis = (sc, aideCachee) => !aideCachee && !(sc && sc.id === 's10');
/** Le bouton Aide allume aussi le repère, sauf là où il donnerait la réponse (s9, s10). */
export const aidePermise = autoPermis;
/** Délai sans progrès avant le repère automatique (s), et causes où il ne sert à rien (on attend). */
export const DELAI_AUTO = 12;
export const SANS_AUTO = new Set(['q_hmi', 'q_demarrage']);

// ---------- affichage ----------
// Repère actif : { source: 'blocage' | 'etape' | 'message', cle, t0 }.
// Un repère de blocage suit la cause d'une étape à l'autre (champignon, puis COMMENCER, puis DIRECT...). Il s'éteint quand rien ne bloque.
const DUREE_MESSAGE = 8;    // s : repère d'un geste refusé
const DUREE_ETAPE = 15;     // s : repère de l'étape en cours (bouton Aide, rien ne bloque)
const PULSE = 'repere-pulse';
const A_LIRE = ['resultat', 'menu', 'quitter', 'qui'];   // fenêtres qu'on lit avant d'agir : le repère en cachait des mots, il attend qu'elles se ferment
const AUTRES = ['aide', 'guide', 'qr', 'deplacer', 'panneau', 'leviers'];   // les autres : l'étiquette ne se pose dessus que si la commande à toucher y est

export class Reperes {
  /** o : { t, tactile, sys(), evalu(), R, anneau, etiquette, vueTele() } */
  constructor(o) { Object.assign(this, o); this.actif = null; this.k = null; this.tK = 0; this.tIgnore = undefined; this.pulse = null; this.dernier = null; this.taille = null; }
  /** Nouveau scénario : repère éteint, les 12 s repartent de zéro. Rien ne reste du scénario d'avant. */
  raz() { const s = this.sys(); this.actif = null; this.k = null; this.tK = s.temps; this.tIgnore = s.tIgnore; }
  permis() { const ev = this.evalu(), sys = this.sys(); return autoPermis(ev && ev.sc, sys.aideCachee); }
  etat() {
    const s = this.sys(), R = this.R, ouvert = id => { const el = document.getElementById(id); return !!el && !el.hidden; };
    return { batterie: s.batterie, cle: R.cle, au: R.au, incline: R.incline, teleOn: s.teleOn, appaire: s.appaire, distance: s.distance, arret: s.arret,
      auPanneau: s.auPanneau, auChassis: s.auChassis, auLeviers: s.auLeviers, panneau: ouvert('panneau'), leviers: ouvert('leviers'), mode: s.mode };
  }
  etape() {
    const ev = this.evalu(); if (!ev || !ev.sc || ev.sc.libre || ev.fini) return null;
    const i = ev.etat.indexOf(false); return i < 0 || (ev.sansObjet && ev.sansObjet.size) ? null : { i, k: ev.etapes[i].k };
  }
  /** Bouton Aide : la cause du blocage, sinon l'étape en cours. */
  aide() {
    if (!this.permis()) return;
    const s = this.sys(), b = s.blocage();
    if (b) { this.actif = { source: 'blocage', cle: b.k, t0: s.temps }; return; }
    const e = this.etape();
    if (e && cibleEtape(e.k, this.etat())) this.actif = { source: 'etape', cle: e.k, i: e.i, t0: s.temps };
  }
  /** Message d'un geste refusé (controle.toast) */
  message(k) {
    if (!CIBLE_MESSAGE[k] || !this.permis() || (this.actif && this.actif.source === 'blocage')) return;
    // un geste refusé pendant un blocage (COMMENCER sans clé...) : le repère montre la cause
    const s = this.sys(), b = s.blocage();
    this.actif = b ? { source: 'blocage', cle: b.k, t0: s.temps } : { source: 'message', cle: k, t0: s.temps };
  }
  /** À chaque pas de logique */
  pas() {
    const s = this.sys(), b = s.blocage(), k = b ? b.k : null;
    if (k !== this.k) { this.k = k; this.tK = s.temps; }
    // dépannage et vérifications : un repère allumé avant suivait la panne et en donnait la réponse
    if (!this.permis()) { this.actif = null; this.tIgnore = s.tIgnore; return; }
    // la cause a changé : le repère passe à la suivante, ou s'éteint si rien ne bloque
    if (this.actif && this.actif.source === 'blocage' && this.actif.cle !== k) this.actif = k ? { source: 'blocage', cle: k, t0: s.temps } : null;
    // geste ignoré (controle.aideGeste) : le repère s'allume avec le message
    if (s.tIgnore !== this.tIgnore) { this.tIgnore = s.tIgnore; if (s.tIgnore !== undefined && k) this.actif = { source: 'blocage', cle: k, t0: s.temps }; }
    // rien n'avance depuis 12 s
    if (k && !SANS_AUTO.has(k) && s.temps - this.tK >= DELAI_AUTO && !(this.actif && this.actif.source === 'blocage')) this.actif = { source: 'blocage', cle: k, t0: s.temps };
    const a = this.actif; if (!a) return;
    // message : éteint après 8 s, au premier blocage, ou dès que le geste demandé est fait (PINCE tenu, ouverture tenue 1 s)
    if (a.source === 'message' && (s.temps - a.t0 > DUREE_MESSAGE || k || (a.cle === 't_pince_vert' && this.R.pince) || (a.cle === 't_ouvrir_1s' && s.tOuvre >= 1))) this.actif = null;
    else if (a.source === 'etape') { const e = this.etape(); if (k || !e || e.i !== a.i || s.temps - a.t0 > DUREE_ETAPE) this.actif = null; }
  }
  /** Cible du repère actif : { cible, et } ou null */
  cible() {
    const a = this.actif; if (!a) return null;
    if (a.source === 'blocage') return cibleBlocage(a.cle, this.etat());
    if (a.source === 'etape') return cibleEtape(a.cle, this.etat());
    return CIBLE_MESSAGE[a.cle] || null;
  }
  /** À chaque image : anneau sur la commande 3D, pulsation sur la commande à l'écran, étiquette */
  afficher() {
    const c = this.cible(), an = this.anneau, et = this.etiquette;
    const cacher = () => { if (!an.hidden) an.hidden = true; if (!et.hidden) et.hidden = true; this.pulser(null); this.dernier = null; };
    if (!c || A_LIRE.some(id => { const f = document.getElementById(id); return !!f && !f.hidden; })) return cacher();
    this.dernier = c;
    // commande 3D : son anneau, seulement si rien ne la couvre (télécommande à l'écran, fenêtre)
    let p3 = null, couvre = null;
    if (c.cible && !c.cible.startsWith('#') && this.tactile) {
      const q = this.tactile.cibleEcran(c.cible), h = q && document.elementFromPoint(q.x, q.y);
      if (h === this.tactile.canvas) p3 = q;
      else if (h && h.closest('.fenetre')) couvre = h.closest('.fenetre').querySelector('.fermer');   // une fenêtre la couvre : la fermer
    }
    // commande à l'écran : elle-même si elle se voit, sinon ce qui l'ouvre (télécommande repliée, tiroir, menu)
    let el = null, chez = null;   // chez : la fenêtre où se trouve la commande
    const sel = c.cible ? (c.cible.startsWith('#') ? c.cible : HTML_DE_3D[c.cible]) : null;
    if (sel) {
      el = document.querySelector(sel); chez = el && el.closest('.fenetre');
      if (el && !visible(el)) {
        if (couvre) el = couvre;
        else if (el.closest('#tele')) el = p3 ? null : document.getElementById(this.vueTele() ? 'b-rouvrir' : 'b-tiroir');
        else if (el.closest('#outils')) el = document.getElementById('btn-outils');
        if (el && !visible(el)) el = null;
      }
    }
    this.pulser(el);
    if (p3) {
      const d = Math.round(Math.max(52, p3.r * 2.6 + 16));
      an.style.width = an.style.height = d + 'px';
      an.style.left = Math.round(p3.x - d / 2) + 'px'; an.style.top = Math.round(p3.y - d / 2) + 'px';
      if (an.hidden) an.hidden = false;
    } else if (!an.hidden) an.hidden = true;
    // étiquette : près de l'anneau, sinon près de la commande à l'écran, sinon au milieu de la vue
    const txt = this.t(c.et);
    if (et.textContent !== txt) { et.textContent = txt; this.taille = null; }
    // sa taille, gardée pendant qu'une fenêtre la cache
    if (!et.hidden || !this.taille || this.taille.l !== innerWidth) { if (et.hidden) et.hidden = false; this.taille = { l: innerWidth, w: et.offsetWidth, h: et.offsetHeight }; }
    let x, haut, bas;
    if (p3) { const d = Math.max(52, p3.r * 2.6 + 16) / 2; x = p3.x; haut = p3.y - d; bas = p3.y + d; }
    else if (el) {
      // commande de la télécommande à l'écran : étiquette au-dessus de la télécommande, pour ne cacher aucune autre commande
      const r = el.getBoundingClientRect(), tele = el.closest('#tele');
      x = r.left + r.width / 2; haut = tele ? Math.min(r.top, tele.getBoundingClientRect().top) : r.top; bas = r.bottom;
    }
    else { const r = this.tactile.canvas.getBoundingClientRect(); x = r.left + r.width / 2; haut = bas = r.top + r.height * 0.45; }
    const { w, h } = this.taille, marge = 8, barre = 60;
    let y = haut - h - 10; if (y < barre) y = bas + 10;
    if (y + h > innerHeight - marge) y = Math.max(barre, haut - h - 10);
    let gx = Math.min(innerWidth - w - marge, Math.max(marge, x - w / 2));
    // cible dans la barre du haut ou dans le Menu : jamais sous les messages, jamais sur une autre ligne du Menu
    const menu = el && el.closest('#outils.ouvert');
    if (menu) {
      const m = menu.getBoundingClientRect(), r = el.getBoundingClientRect();
      if (m.left - w - 10 >= marge) { gx = m.left - w - 10; y = r.top + r.height / 2 - h / 2; }
      else y = Math.min(innerHeight - h - marge, m.bottom + 8);
    } else if (el && el.closest('#barre')) {
      const ts = document.getElementById('toasts'), b = ts ? ts.getBoundingClientRect().bottom : 0;
      y = Math.max(y, b + 8);
    }
    et.style.left = Math.round(gx) + 'px'; et.style.top = Math.round(y) + 'px';
    // jamais sur une fenêtre ouverte : elle en cachait une ligne. La commande pulse toujours ; l'étiquette revient quand la fenêtre se ferme.
    // Ni sur l'arrêt d'urgence : sous le Menu ouvert d'un petit téléphone (320 px), il n'y a pas de place pour elle.
    const sur = f => { const r = f.getBoundingClientRect(); return gx < r.right + 1 && gx + w > r.left - 1 && y < r.bottom + 1 && y + h > r.top - 1; };
    // Ni sur le Menu ☰ ouvert quand la commande est ailleurs : elle en cachait des boutons (« Scénarios »).
    const outils = document.getElementById('outils');
    const dessus = AUTRES.some(id => { const f = document.getElementById(id); return !!f && !f.hidden && f !== chez && sur(f); })
      || (menu ? sur(document.getElementById('b-au')) : !!outils && outils.classList.contains('ouvert') && sur(outils));
    if (et.hidden !== dessus) et.hidden = dessus;
  }
  pulser(el) {
    if (this.pulse === el) return;
    if (this.pulse) this.pulse.classList.remove(PULSE);
    this.pulse = el; if (el) el.classList.add(PULSE);
  }
}
const visible = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth; };
