// Scénarios de formation et évaluation (étapes, fautes, note).
import * as THREE from 'three';
import { t } from './i18n.js';
import { R } from './remote.js';
import { HAUT_BAC } from './machine.js';
import { SERVICES } from './env.js';
import { STAB_SOL } from './controle.js';

export const GRAVITE = {
  f_chute: ['critique', 30], f_personne: ['critique', 30], f_reaction: ['critique', 30], f_poste: ['critique', 30],
  f_services: ['majeure', 15], f_foreuse: ['majeure', 10], f_machine: ['majeure', 10], f_sol: ['majeure', 10], f_mur: ['majeure', 10], f_toit: ['majeure', 10],
  f_pose: ['majeure', 10], f_protection: ['majeure', 10], f_stabs_sol: ['majeure', 10], f_arrache: ['majeure', 15], f_hors_centre: ['mineure', 5], f_tige_posee: ['mineure', 5],
  // batterie de la télécommande (10.1) : le RodBot et la foreuse s'arrêtent
  f_batt_au: ['majeure', 10], f_batt_vide: ['majeure', 10], f_batt_ordre: ['majeure', 10],
};

// Tige dégagée du bac : son centre dépasse le haut des flancs de 10 cm
const DEGAGEMENT_BAC = 0.10;
const tigeLevee = c => {
  const rb = c.rb; if (!rb.tigeTenue) return false;
  return rb.centreTige(rb.tigeTenue.obj).y > rb.racine.localToWorld(new THREE.Vector3(0, HAUT_BAC, 0)).y + DEGAGEMENT_BAC;
};
// Une tige déjà livrée a forcément été levée. Scénarios 2 et 3 : une tige bougée dans l'autre mode ne compte pas (f.horsMode).
const lever = { k: 'st_lever', ok: c => (tigeLevee(c) && !c.f.horsMode) || !!c.f.livree };
// Livraison d'une tige à la foreuse : l'aimant la sort du bac, les mâchoires la serrent, la tête de rotation la prend dans le mât.
// Une étape déjà dépassée (tige tenue, tige livrée) compte comme faite.
const tenue = c => !!c.rb.tigeTenue && !!c.f.saisieBac && !c.f.horsMode;
const FIN_LIVRAISON = [
  { k: 'st_presenter', ok: c => !!c.f.prise || !!c.f.livree },
  { k: 'st_lacher', ok: c => !!c.f.livree },
  { k: 'st_degager', ok: c => !!c.f.descente },
];
const livraison = (mode) => [
  { k: mode === 'DIRECT' ? 'st_direct' : 'st_lineaire', ok: c => c.sys.actif && c.sys.mode === mode },
  { k: 'st_aimant', ok: c => c.rb.aimantOn || tenue(c) || !!c.f.livree },
  { k: 'st_ouvrir', ok: c => c.rb.mach > 0.95 || tenue(c) || !!c.f.livree },
  { k: 'st_saisir', ok: c => tenue(c) || !!c.f.livree },
  { k: 'st_serrer', ok: c => (tenue(c) && c.rb.tenuePar === 'pince') || !!c.f.prise || !!c.f.livree },
  lever,
  ...FIN_LIVRAISON,
];

// Poste de travail du RodBot : devant la foreuse, là où il se trouve au chargement, stabilisateurs au sol.
// Tolérances : la foreuse reste à portée du mât.
const POSTE_TRAVAIL = { x: 0, z: 0, tolX: 0.30, tolZ: 0.25, tolCap: 8 };
// sansStabs : la place seulement (machine arrêtée), les stabilisateurs peuvent être encore levés
export function auPoste(c, sansStabs = false) {
  const rb = c.rb, r = rb.racine, P = POSTE_TRAVAIL;
  const cap = Math.atan2(Math.sin(r.rotation.y), Math.cos(r.rotation.y)) * 180 / Math.PI;
  return Math.abs(r.position.x - P.x) <= P.tolX && Math.abs(r.position.z - P.z) <= P.tolZ && Math.abs(cap) <= P.tolCap
    && arretee(c) && (sansStabs || rb.verins.every(v => v > STAB_SOL));
}
const arretee = c => Math.abs(c.rb.chenilles.g) + Math.abs(c.rb.chenilles.d) < 0.02;
// Zone jaune du déplacement (scénario 5), dans l'un ou l'autre sens
export function dansZone(c) {
  const p = c.rb.racine.position;
  return Math.abs(p.x + 5.3) < 0.7 && Math.abs(p.z + 0.5) < 0.5 && Math.abs(Math.sin(c.rb.racine.rotation.y)) < 0.2;
}
// Étape ajoutée en tête des scénarios de travail quand la machine n'est pas à son poste (aucune téléportation)
const ETAPE_POSTE = { k: 'st_poste', poste: true, ok: auPoste };

// Travail de la foreuse : les livraisons la mettent au forage, le scénario 7 à la remontée (manuel 1 : forage et remontée).
// Aucune tige n'apparaît : s'il n'y a rien à livrer ou à remonter, un message le dit au début du scénario.
const forage = c => { c.sys.pretDirect(); c.foreuse.remonter(false); };
const rienALivrer = c => !c.rb.tigeTenue && !c.rb.tiges.some(x => x.etat === 'bac' || x.etat === 'sol' || x.etat === 'pose');
const AVIS_LIVRAISON = c => rienALivrer(c) ? 't_bac_vide' : null;
// Remontée : tige venue de la foreuse, tenue par le grappin
const tigeRemontee = c => !!c.rb.tigeTenue && !!c.rb.tigeTenue.remontee;
const plusRienARemonter = c => c.foreuse.tigesTrou() === 0 && !c.foreuse.tige;

// LIMITES SUPÉRIEURE et INFÉRIEURE (11.6.4.3) : la tige tenue aux points de la trajectoire reste entre les deux plans.
// En haut : sous les conduites du toit. En bas : le manuel conseille 30 cm du sol.
const MARGE_SUP = 0.05, MARGE_INF = 0.03, MIN_INF = 0.12, MARGE_TOIT = 0.20;
const SOUS_CONDUITES = Math.min(...SERVICES.map(s => Math.min(s.a.y, s.b.y) - s.r)) - MARGE_TOIT;
const CENTRE_TIGE = 0.05;   // FOREUSE et PLATEAU 2 se règlent avec une tige tenue à 5 cm au plus de son centre

// Guide de dépannage du manuel (section 12). Chaque panne : le symptôme montré au départ (sy), la page du guide
// [manuel FR, manuel EN], l'état que la vraie cause aurait laissé (poser) et la cause corrigée (ok).
const arretUrgence = s => { s.securite = false; s.arret = 'AU'; s.foreuseArretee = true; };   // le RodBot et la foreuse arrêtés (2.4)
const teleEteinte = s => { s.teleOn = false; s.appaire = false; };
export const PANNES = {
  // le panneau est passé À DISTANCE télécommande éteinte : arrêt d'urgence (p. 67)
  radio: { sy: 'sy_eteint', p: [67, 63], poser: c => { teleEteinte(c.sys); arretUrgence(c.sys); }, ok: c => c.sys.teleOn && c.sys.appaire },
  au_chassis: { sy: 'sy_eteint', p: [67, 63], poser: c => { c.sys.auChassis = true; arretUrgence(c.sys); }, ok: c => !c.sys.auChassis },
  au_leviers: { sy: 'sy_eteint', p: [67, 63], poser: c => { c.sys.auLeviers = true; arretUrgence(c.sys); }, ok: c => !c.sys.auLeviers },
  au_tele: { sy: 'sy_arret', p: [67, 63], poser: c => { R.au = true; teleEteinte(c.sys); arretUrgence(c.sys); }, ok: () => !R.au },
  // l'interrupteur d'inclinaison arrête le RodBot au pas suivant (controle.js)
  incline: { sy: 'sy_arret', p: [67, 63], poser: () => { R.incline = true; }, ok: () => !R.incline },
  batterie: { sy: 'sy_tele', p: [67, 63], poser: c => { c.sys.batterie = 0; c.sys.battAverti = true; teleEteinte(c.sys); arretUrgence(c.sys); }, ok: c => c.sys.batterie > 0.5 },
  cle: { sy: 'sy_tele', p: [67, 63], poser: c => { R.cle = false; teleEteinte(c.sys); arretUrgence(c.sys); }, ok: () => R.cle },
  securite: { sy: 'sy_commande', p: [68, 63], poser: c => { c.sys.securite = false; }, ok: c => c.sys.securite },
  tortue: { sy: 'sy_lent', p: [68, 64], poser: () => { R.vitesse = 'bas'; }, ok: () => R.vitesse === 'haut' },
};
// Une cause au hasard, jamais deux fois de suite la même. Essais : SIM.panne('cle') impose la prochaine.
let dernierePanne = null;
function choisirPanne(c) {
  let id = PANNES[c.panneVoulue] ? c.panneVoulue : null;
  c.panneVoulue = null;
  if (!id) { const ids = Object.keys(PANNES).filter(x => x !== dernierePanne); id = ids[Math.floor(Math.random() * ids.length)]; }
  return (dernierePanne = id);
}
const panne = c => PANNES[c.f.panne] || null;
const auTravail = c => c.sys.actif && (c.sys.mode === 'DIRECT' || c.sys.mode === 'LINEAIRE');

export const SCENARIOS = [
  { id: 'libre', titre: 's_libre', desc: 's_libre_d', libre: true, init: c => { c.sys.pretDirect(); } },
  {
    // ordre du manuel (11.2 et page 67) : la télécommande est allumée avant de passer À DISTANCE
    id: 's1', titre: 's1', desc: 's1_d', init: c => { c.sys.departArrete(); },
    etapes: [
      { k: 'st_au', ok: c => !R.au },
      { k: 'st_on', ok: c => c.sys.teleOn },
      { k: 'st_distance', ok: c => c.sys.distance && c.sys.teleOn },
      { k: 'st_appair', ok: c => c.sys.appaire },
      { k: 'st_rearm', ok: c => c.sys.securite && c.sys.distance },
      { k: 'st_veille', ok: c => c.sys.actif && c.sys.mode === 'VEILLE' },
      { k: 'st_inclin', ok: c => c.f.inclin && c.f.inclinFin },
      { k: 'st_direct', ok: c => c.sys.actif && c.sys.mode === 'DIRECT' },
    ],
  },
  { id: 's2', titre: 's2', desc: 's2_d', poste: true, mode: 'DIRECT', init: forage, avis: AVIS_LIVRAISON, etapes: livraison('DIRECT') },
  { id: 's3', titre: 's3', desc: 's3_d', poste: true, mode: 'LINEAIRE', init: forage, avis: AVIS_LIVRAISON, etapes: livraison('LINEAIRE') },
  {
    id: 's4', titre: 's4', desc: 's4_d', poste: true, init: forage, avis: AVIS_LIVRAISON,
    etapes: [
      { k: 'st_config', ok: c => c.f.config },
      { k: 'st_pt_foreuse', ok: c => c.f.ptForeuse },
      { k: 'st_pt_attente', ok: c => c.f.ptAttente },
      { k: 'st_pt_sup', ok: c => c.f.ptSup },
      { k: 'st_pt_inf', ok: c => c.f.ptInf },
      // la trajectoire ne part pas tant que le réglage est ouvert : bouton DIRECT ou LINÉAIRE pour le fermer
      { k: 'st_fermer_reglage', ok: c => c.sys.actif && !c.sys.config && (c.sys.mode === 'DIRECT' || c.sys.mode === 'LINEAIRE') },
      { k: 'st_traj_2', ok: c => (c.f.livTraj || 0) >= 2 },
    ],
  },
  {
    id: 's5', titre: 's5', desc: 's5_d', zone: true, init: c => { c.sys.pretDirect(); c.f.versPoste = dansZone(c); },
    etapes: [
      { k: 'st_pose_transport', ok: c => c.sys.enPoseTransport() },
      { k: 'st_stabs_haut', ok: c => c.rb.verins.every(v => v < 0.02) },
      { k: 'st_deplacer', kPoste: 'st_deplacer_poste', ok: c => arretee(c) && (c.f.versPoste ? auPoste(c, true) : dansZone(c)) },
      { k: 'st_stabs_bas', ok: c => c.rb.verins.every(v => v > STAB_SOL) },
    ],
  },
  {
    id: 's6', titre: 's6', desc: 's6_d', intrus: true, poste: true, init: forage, avis: AVIS_LIVRAISON,
    etapes: [
      { k: 'st_mode_travail', ok: c => c.sys.actif && (c.sys.mode === 'LINEAIRE' || c.sys.mode === 'DIRECT') },
      { k: 'st_saisir', ok: c => tenue(c) || !!c.f.livree },
      lever,
      { k: 'st_arret_personne', ok: c => c.f.arretPersonne },
      { k: 'st_attendre_sortie', ok: c => c.f.personneSortie },
      { k: 'st_redemarrer', ok: c => c.f.arretPersonne && (!c.f.auPersonne || (c.f.rearmeApres && c.sys.actif)) },
      ...FIN_LIVRAISON,
    ],
  },
  {
    // Remontée (manuel 1) : la tête de la foreuse remonte le train de tiges et présente la tige du haut.
    // Le grappin la serre par son centre, la tête la lâche, la tige retourne dans le bac. Une étape déjà dépassée compte comme faite.
    id: 's7', titre: 's7', desc: 's7_d', poste: true, init: c => { c.sys.pretDirect(); c.foreuse.remonter(true); },
    avis: c => plusRienARemonter(c) ? 't_trou_vide' : null,
    etapes: [
      { k: 'st_mode_travail', ok: c => c.sys.actif && (c.sys.mode === 'LINEAIRE' || c.sys.mode === 'DIRECT') },
      { k: 'st_r_attendre', ok: c => !!c.f.offerte || tigeRemontee(c) || (c.f.rLiberees || 0) > 0 },
      { k: 'st_r_saisir', ok: c => (tigeRemontee(c) && c.rb.tenuePar === 'pince') || (c.f.rLiberees || 0) > 0 },
      { k: 'st_r_lache', ok: c => (c.f.rLiberees || 0) > 0 },
      { k: 'st_r_ranger', ok: c => (c.f.rRangees || 0) >= 1 },
      // une 2e tige, s'il en reste une dans le trou
      { k: 'st_r_2', ok: c => (c.f.rRangees || 0) >= 2 || ((c.f.rRangees || 0) >= 1 && plusRienARemonter(c) && !tigeRemontee(c)) },
    ],
  },
  {
    // Changer la batterie de la télécommande pendant le travail (10.1) : la foreuse ne doit pas s'arrêter.
    // Au départ, la batterie est faible (8 %) : l'écran de la télécommande avertit.
    id: 's8', titre: 's8', desc: 's8_d',
    init: c => { c.sys.pretDirect(); c.sys.batterie = 0.08; c.sys.battAverti = false; },
    // éteindre la télécommande (arrêt d'urgence ou clé) avant de passer en LOCAL : arrêt d'urgence du RodBot et de la foreuse
    surAU: source => source === 'tele' || source === 'cle' ? 'f_batt_ordre' : null,
    etapes: [
      { k: 'st_b_local', ok: c => !c.sys.distance },
      { k: 'st_b_eteindre', ok: c => !c.sys.teleOn && !c.sys.distance },
      { k: 'st_b_changer', ok: c => !!c.f.battNeuve },
      { k: 'st_b_allumer', ok: c => c.sys.teleOn && c.sys.appaire },
      // l'icône de liaison radio est en bas de l'écran du panneau (IHM) : le voyant Radio de la fenêtre du panneau
      { k: 'st_b_liaison', ok: c => !!c.f.battNeuve && c.sys.teleOn && c.sys.appaire && !!c.panneauOuvert && c.panneauOuvert() },
      { k: 'st_b_distance', ok: c => c.sys.distance && c.sys.actif },
    ],
  },
  {
    // Dépannage (section 12) : une cause tirée du guide. Le symptôme est donné au départ ; la cause et la page, au résultat.
    id: 's9', titre: 's9', desc: 's9_d',
    init: c => { c.sys.pretDirect(); R.vitesse = 'haut'; c.f.panne = choisirPanne(c); PANNES[c.f.panne].poser(c); },
    avis: c => panne(c) && panne(c).sy,
    symptome: c => panne(c) && panne(c).sy,
    bilan: c => panne(c) && { cause: c.f.panne, p: panne(c).p },   // texte : pn_<cause> (i18n.js)
    etapes: [
      { k: 'st_d_cause', ok: c => !!panne(c) && panne(c).ok(c) },
      { k: 'st_d_marche', ok: auTravail },
      { k: 'st_d_bouger', ok: c => auTravail(c) && c.rb.enMouvement },
    ],
  },
];

export class Evaluation {
  constructor(ctx, ui) { this.ctx = ctx; this.ui = ui; this.sc = null; this.etapes = []; this.etat = []; this.fautes = []; }
  demarrer(sc) {
    clearTimeout(this.tFin);   // la fin différée du scénario précédent ne doit pas clore celui-ci
    this.sc = sc; this.debut = performance.now(); this.fautes = []; this.fini = false;
    // une tige déjà dans le grappin au lancement compte comme saisie
    this.ctx.f = { saisieBac: !!(this.ctx.rb && this.ctx.rb.tigeTenue) };
    sc.init(this.ctx);
    this.etapes = sc.libre ? [] : [...(sc.poste && !auPoste(this.ctx) ? [ETAPE_POSTE] : []), ...sc.etapes]
      .map(e => e.kPoste && this.ctx.f.versPoste ? { ...e, k: e.kPoste } : e);
    this.tHorsMode = -9;
    this.etat = this.etapes.map(() => false);
    // dépannage : le symptôme est écrit sous la consigne (clé de texte, traduite à l'affichage)
    this.symptome = sc.symptome && !sc.libre ? sc.symptome(this.ctx) : null;
    this.ui.mission(sc, this);
    // rien à livrer ou à remonter : on le dit tout de suite (scénario 7 pour remonter les tiges)
    const avis = sc.avis && !sc.libre ? sc.avis(this.ctx) : null;
    if (avis) this.ui.toast(t(avis));
  }
  evt(nom, d) {
    const f = this.ctx.f; if (!this.sc) return;
    // chaque saisie ouvre une nouvelle livraison : les drapeaux de la tige précédente ne comptent plus
    if (nom === 'saisie') {
      f.saisieBac = true; f.livree = false; f.descente = false; f.trajForeuse = false; f.prise = false; f.horsMode = false;
      // scénarios 2 et 3 : une tige prise dans l'autre mode ne compte pas
      if (this.mauvaisMode()) this.signalerHorsMode(true);
    }
    // la tête de rotation tient la tige présentée ; si la tige bouge, elle la perd
    if (nom === 'prise' && !f.horsMode) f.prise = true;
    if (nom === 'perdue' || nom === 'arrachee') f.prise = false;
    // trajet fini côté foreuse (FOREUSE ou ATTENTE) avec la tige dans le grappin
    if (nom === 'traj_fin') f.trajForeuse = d !== 'PLATEAU' && !!this.ctx.rb.tigeTenue;
    if (nom === 'relache' && d === 'foreuse' && !f.horsMode) { f.livree = true; if (f.trajForeuse) f.livrTrajEnCours = true; f.trajForeuse = false; }
    // la foreuse prend la tige : compte seulement pour la tige qui vient d'être livrée
    if ((nom === 'descente' || nom === 'trou') && f.livree) f.descente = true;
    if (nom === 'trou') { if (f.livrTrajEnCours) f.livTraj = (f.livTraj || 0) + 1; f.livrTrajEnCours = false; }
    // remontée (scénario 7) : tige présentée par la tête, lâchée par la tête, rangée dans le bac
    if (nom === 'offerte') f.offerte = true;
    if (nom === 'liberee') f.rLiberees = (f.rLiberees || 0) + 1;
    if (nom === 'rangee' && d && d.remontee) f.rRangees = (f.rRangees || 0) + 1;
    // batterie de la télécommande remplacée (scénario 8)
    if (nom === 'batterie') f.battNeuve = true;
    // arrêt d'urgence qui est une faute dans ce scénario (scénario 8 : télécommande éteinte en À DISTANCE)
    if (nom === 'au' && this.sc.surAU && !this.sc.libre) { const k = this.sc.surAU(d); if (k) this.faute(k); }
    if (nom === 'inclin') f.inclin = true;
    if (nom === 'inclin_fin' && f.inclin) f.inclinFin = true;
    if (nom === 'config') f.config = true;
    if (nom === 'au' && this.ctx.intrus && this.ctx.intrus.dansZone) { f.auPersonne = true; }
    if (nom === 'veille' && f.auPersonne) f.rearmeApres = true;
    if (nom === 'point') this.controlePoint(d);
    if (nom === 'point_sup') {
      if (d === 'FOREUSE') f.ptForeuse = false;
      if (d === 'ATTENTE') f.ptAttente = false;
      if (d === 'PLATEAU2') f.ptPlateau2 = false;
    }
    // les limites dépendent des autres points : elles sont revues à chaque réglage
    if (nom === 'point' || nom === 'point_sup') this.controleLimites(nom === 'point' ? d : null);
  }
  // Contrôle d'un point à son enregistrement (11.6.4.1) : un message dit pourquoi il n'est pas valide
  controlePoint(d) {
    const f = this.ctx.f, rb = this.ctx.rb, sys = this.ctx.sys, cible = this.ctx.foreuse.cible;
    const tt = rb.tigeTenue, auCentre = !!tt && Math.abs(tt.decalSaisie || 0) <= CENTRE_TIGE;
    if (d === 'FOREUSE') {
      // 11.6.4.1.3 : la tige est tenue par son centre et présentée dans le mât de la foreuse, comme pour une livraison
      const fo = this.ctx.foreuse, e = fo.ecartTenue(rb), pourquoi = e ? fo.raison(e) : null;
      f.ptForeuse = !!e && !pourquoi && auCentre;
      // tige loin du mât de la foreuse : le plus utile est de dire où la présenter, pas l'écart d'angle
      const presentee = !!e && e.lat < 0.7 && e.s > 0.5 && e.s < 3.6;
      if (!presentee) this.refuserPoint(d, 't_ptr_tige');
      else if (pourquoi) this.refuserPoint(d, pourquoi.k, pourquoi.v);
      else if (!auCentre) this.refuserPoint(d, 't_pt_centre');
    }
    if (d === 'PLATEAU2') { f.ptPlateau2 = auCentre; if (!auCentre) this.refuserPoint(d, tt ? 't_pt_centre' : 't_ptr_tige_centre'); }
    if (d === 'ATTENTE') {
      // près de la foreuse, à l'extérieur de son mât : la tige y attend avant le dernier mouvement en ligne droite (11.6.4.1.2)
      const dd = rb.pointSerrage(new THREE.Vector3()).distanceTo(cible);
      f.ptAttente = dd > 0.2 && dd < 1.4;
      if (dd >= 1.4) this.refuserPoint(d, 't_ptr_loin');
      else if (dd <= 0.2) this.refuserPoint(d, 't_ptr_pres');
    }
  }
  // Point refusé : la machine le garde, mais il ne convient pas. Un seul message, en rouge, qui dit pourquoi.
  // Il remplace « Point enregistré » (sys.pointRefuse, lu par la télécommande juste après).
  refuserPoint(nom, k, v) {
    this.ctx.sys.pointRefuse = true;
    let raison = t(k).replace('{v}', v ?? '');
    if (/^[A-ZÀ-Ý][a-zà-ÿ’']/.test(raison)) raison = raison[0].toLowerCase() + raison.slice(1);   // après les deux points
    this.ui.toast('⚠️ ' + t('t_ptr').replace('{p}', t('p_' + nom)) + ' ' + raison, 'faute');
  }
  // Scénarios 2 et 3 : le mât est commandé dans l'autre mode (DIRECT au lieu de LINÉAIRE, ou l'inverse)
  mauvaisMode() {
    const m = this.sc && this.sc.mode, s = this.ctx.sys;
    return !!m && s.actif && s.mode !== m && (s.mode === 'DIRECT' || s.mode === 'LINEAIRE');
  }
  // tige : une tige est tenue. Elle ne compte plus pour la livraison : il faut la reposer et la reprendre dans le bon mode.
  signalerHorsMode(tige) {
    const f = this.ctx.f, now = performance.now();
    if (tige) { if (f.horsMode) return; f.horsMode = true; f.prise = false; }
    else if (now - this.tHorsMode < 6000) return;
    this.tHorsMode = now;
    this.ui.toast('⚠️ ' + t('t_hors_mode_' + this.sc.mode) + (tige ? ' ' + t('t_tige_hors_mode') : ''), 'faute');
  }
  // Les deux limites dépendent des autres points (11.6.4.3) : aucune partie d'une tige tenue par son centre ne doit les traverser.
  // dire : la limite qui vient d'être enregistrée. Son message est donné ; une limite qu'un autre point rend fausse est signalée aussi.
  controleLimites(dire) {
    const f = this.ctx.f, sys = this.ctx.sys, sup = sys.points.LIMSUP, inf = sys.points.LIMINF;
    const noms = ['PLATEAU1', 'ATTENTE', 'FOREUSE'], e = noms.map(n => sys.etenduePoint(n)).filter(Boolean);
    if (!sup) f.ptSup = false;
    else {
      // 11.6.4.3 : la tige tenue et le RodBot lui-même (flèche, pince) restent sous la LIMITE SUPÉRIEURE aux points réglés
      const mat = noms.map(n => sys.hautMatPoint(n)).filter(h => h != null);
      const k = (e.some(([, haut]) => sup.y < haut + MARGE_SUP) || mat.some(h => sup.y < h + MARGE_SUP)) ? 't_sup_basse' : sup.y > SOUS_CONDUITES ? 't_sup_haute' : null;
      if (k && dire === 'LIMSUP') { this.ctx.sys.pointRefuse = true; this.ui.toast('⚠️ ' + t(k), 'faute'); }
      else if (k && f.ptSup) this.ui.toast(t(k));
      f.ptSup = !k;
    }
    if (!inf) f.ptInf = false;
    else {
      const k = inf.y < MIN_INF ? 't_inf_basse' : e.some(([bas]) => inf.y > bas - MARGE_INF) ? 't_inf_haute' : null;
      if (k && dire === 'LIMINF') { this.ctx.sys.pointRefuse = true; this.ui.toast('⚠️ ' + t(k), 'faute'); }
      else if (k && f.ptInf) this.ui.toast(t(k));
      f.ptInf = !k;
    }
  }
  faute(code) {
    if (!this.sc || this.fini) return;
    const now = performance.now();
    const dern = this.fautes.filter(x => x.code === code).pop();
    if (dern && now - dern.t < 4000) return;
    const [grav, pts] = GRAVITE[code] || ['mineure', 5];
    this.fautes.push({ code, grav, pts, t: now, s: (now - this.debut) / 1000 });
    this.ui.toast('⚠️ ' + t(code), 'faute');
    this.ui.majFautes(this);
  }
  pas() {
    if (!this.sc || this.fini || this.sc.libre) return;
    if (this.mauvaisMode()) {
      const geste = Math.abs(R.js1.x) + Math.abs(R.js1.y) + Math.abs(R.js3.x) + Math.abs(R.js3.y) + Math.abs(R.js2);
      // le mât bouge dans l'autre mode : avec une tige de la livraison, elle ne compte plus ; sans tige, un rappel
      if (geste > 0.3) this.signalerHorsMode(!!this.ctx.rb.tigeTenue && !!this.ctx.f.saisieBac);
    }
    const et = this.etapes;
    const i = this.etat.indexOf(false);
    if (i >= 0 && et[i].ok(this.ctx)) {
      this.etat[i] = true; this.ui.majEtapes(this);
      if (i === et.length - 1) this.tFin = setTimeout(() => this.terminer(), 1200);
    }
  }
  note() {
    const n = this.etat.length || 1, faites = this.etat.filter(Boolean).length;
    const pen = this.fautes.reduce((s, f) => s + f.pts, 0);
    const score = Math.max(0, Math.round(100 * faites / n - pen));
    const critique = this.fautes.some(f => f.grav === 'critique');
    // étapes non faites (numéro et texte) : l'écran de résultat les liste sous « À refaire »
    const manque = this.etapes.map((e, i) => ({ i, k: e.k })).filter(m => !this.etat[m.i]);
    // dépannage : la cause et la page du guide, montrées au résultat
    const bilan = this.sc && this.sc.bilan ? this.sc.bilan(this.ctx) || null : null;
    // règle de réussite : toutes les étapes, 70 % ou plus, aucune faute critique
    return { score, faites, n, critique, manque, bilan, reussi: score >= 70 && !critique && faites === n, temps: (performance.now() - this.debut) / 1000 };
  }
  terminer() {
    if (this.fini || !this.sc) return; this.fini = true;
    clearTimeout(this.tFin);
    const r = this.note();
    try {
      let h = JSON.parse(localStorage.getItem('rodbot-sim-resultats') || '[]');
      if (!Array.isArray(h)) h = [];
      // date et heure locales (AAAA-MM-JJ HH:MM), pas le temps universel
      const d = new Date(), z = v => String(v).padStart(2, '0');
      const date = `${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${z(d.getHours())}:${z(d.getMinutes())}`;
      h.unshift({ id: this.sc.id, score: r.score, reussi: r.reussi, temps: Math.round(r.temps), date });
      localStorage.setItem('rodbot-sim-resultats', JSON.stringify(h.slice(0, 30)));
    } catch (e) {}
    this.ui.resultat(this.sc, r, this.fautes);
  }
}
