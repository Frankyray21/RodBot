// Scénarios de formation et évaluation (étapes, fautes, note).
import * as THREE from 'three';
import { t } from './i18n.js';
import { R } from './remote.js';
import { HAUT_BAC } from './machine.js';
import { SERVICES } from './env.js';
import { STAB_SOL } from './controle.js';

export const GRAVITE = {
  f_chute: ['critique', 30], f_personne: ['critique', 30], f_reaction: ['critique', 30],
  f_services: ['majeure', 15], f_foreuse: ['majeure', 10], f_machine: ['majeure', 10], f_sol: ['majeure', 10], f_mur: ['majeure', 10],
  f_pose: ['majeure', 10], f_protection: ['majeure', 10], f_stabs_sol: ['majeure', 10], f_arrache: ['majeure', 15], f_hors_centre: ['mineure', 5],
};

// Tige dégagée du bac : son centre dépasse le haut des flancs de 10 cm
const DEGAGEMENT_BAC = 0.10;
const tigeLevee = c => {
  const rb = c.rb; if (!rb.tigeTenue) return false;
  return rb.centreTige(rb.tigeTenue.obj).y > rb.racine.localToWorld(new THREE.Vector3(0, HAUT_BAC, 0)).y + DEGAGEMENT_BAC;
};
// Une tige déjà livrée a forcément été levée
const lever = { k: 'st_lever', ok: c => tigeLevee(c) || !!c.f.livree };
// Livraison d'une tige à la foreuse : l'aimant la sort du bac, les mâchoires la serrent, la tête de rotation la prend dans le mât.
// Une étape déjà dépassée (tige tenue, tige livrée) compte comme faite.
const tenue = c => !!c.rb.tigeTenue && !!c.f.saisieBac;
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
export function auPoste(c) {
  const rb = c.rb, r = rb.racine, P = POSTE_TRAVAIL;
  const cap = Math.atan2(Math.sin(r.rotation.y), Math.cos(r.rotation.y)) * 180 / Math.PI;
  return Math.abs(r.position.x - P.x) <= P.tolX && Math.abs(r.position.z - P.z) <= P.tolZ && Math.abs(cap) <= P.tolCap
    && Math.abs(rb.chenilles.g) + Math.abs(rb.chenilles.d) < 0.02 && rb.verins.every(v => v > STAB_SOL);
}
// Étape ajoutée en tête des scénarios de travail quand la machine n'est pas à son poste (aucune téléportation)
const ETAPE_POSTE = { k: 'st_poste', poste: true, ok: auPoste };

// LIMITE SUPÉRIEURE (11.6.4.3) : au dessus des points de la trajectoire, sous les conduites du toit
const MARGE_SUP = 0.10, MARGE_TOIT = 0.20;
const SOUS_CONDUITES = Math.min(...SERVICES.map(s => Math.min(s.a.y, s.b.y) - s.r)) - MARGE_TOIT;
const CENTRE_TIGE = 0.05;   // FOREUSE et PLATEAU 2 se règlent avec une tige tenue à 5 cm au plus de son centre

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
  { id: 's2', titre: 's2', desc: 's2_d', poste: true, init: c => c.sys.pretDirect(), etapes: livraison('DIRECT') },
  { id: 's3', titre: 's3', desc: 's3_d', poste: true, init: c => c.sys.pretDirect(), etapes: livraison('LINEAIRE') },
  {
    id: 's4', titre: 's4', desc: 's4_d', poste: true, init: c => { c.sys.pretDirect(); },
    etapes: [
      { k: 'st_config', ok: c => c.f.config },
      { k: 'st_pt_foreuse', ok: c => c.f.ptForeuse },
      { k: 'st_pt_attente', ok: c => c.f.ptAttente },
      { k: 'st_pt_sup', ok: c => c.f.ptSup },
      { k: 'st_pt_inf', ok: c => c.f.ptInf },
      { k: 'st_traj_2', ok: c => (c.f.livTraj || 0) >= 2 },
    ],
  },
  {
    id: 's5', titre: 's5', desc: 's5_d', zone: true, init: c => { c.sys.pretDirect(); },
    etapes: [
      { k: 'st_pose_transport', ok: c => c.sys.enPoseTransport() },
      { k: 'st_stabs_haut', ok: c => c.rb.verins.every(v => v < 0.02) },
      { k: 'st_deplacer', ok: c => { const p = c.rb.racine.position; return Math.abs(p.x + 5.3) < 0.7 && Math.abs(p.z + 0.5) < 0.5 && Math.abs(Math.sin(c.rb.racine.rotation.y)) < 0.2 && Math.abs(c.rb.chenilles.g) + Math.abs(c.rb.chenilles.d) < 0.02; } },
      { k: 'st_stabs_bas', ok: c => c.rb.verins.every(v => v > STAB_SOL) },
    ],
  },
  {
    id: 's6', titre: 's6', desc: 's6_d', intrus: true, poste: true, init: c => { c.sys.pretDirect(); },
    etapes: [
      { k: 'st_lineaire', ok: c => c.sys.actif && (c.sys.mode === 'LINEAIRE' || c.sys.mode === 'DIRECT') },
      { k: 'st_saisir', ok: c => tenue(c) || !!c.f.livree },
      lever,
      { k: 'st_arret_personne', ok: c => c.f.arretPersonne },
      { k: 'st_attendre_sortie', ok: c => c.f.personneSortie },
      { k: 'st_redemarrer', ok: c => c.f.arretPersonne && (!c.f.auPersonne || (c.f.rearmeApres && c.sys.actif)) },
      ...FIN_LIVRAISON,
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
    this.etapes = sc.libre ? [] : [...(sc.poste && !auPoste(this.ctx) ? [ETAPE_POSTE] : []), ...sc.etapes];
    this.etat = this.etapes.map(() => false);
    this.ui.mission(sc, this);
  }
  evt(nom, d) {
    const f = this.ctx.f; if (!this.sc) return;
    // chaque saisie ouvre une nouvelle livraison : les drapeaux de la tige précédente ne comptent plus
    if (nom === 'saisie') { f.saisieBac = true; f.livree = false; f.descente = false; f.trajForeuse = false; f.prise = false; }
    // la tête de rotation tient la tige présentée ; si la tige bouge, elle la perd
    if (nom === 'prise') f.prise = true;
    if (nom === 'perdue' || nom === 'arrachee') f.prise = false;
    // trajet fini côté foreuse (FOREUSE ou ATTENTE) avec la tige dans le grappin
    if (nom === 'traj_fin') f.trajForeuse = d !== 'PLATEAU' && !!this.ctx.rb.tigeTenue;
    if (nom === 'relache' && d === 'foreuse') { f.livree = true; if (f.trajForeuse) f.livrTrajEnCours = true; f.trajForeuse = false; }
    // la foreuse prend la tige : compte seulement pour la tige qui vient d'être livrée
    if ((nom === 'descente' || nom === 'trou') && f.livree) f.descente = true;
    if (nom === 'trou') { if (f.livrTrajEnCours) f.livTraj = (f.livTraj || 0) + 1; f.livrTrajEnCours = false; }
    if (nom === 'inclin') f.inclin = true;
    if (nom === 'inclin_fin' && f.inclin) f.inclinFin = true;
    if (nom === 'config') f.config = true;
    if (nom === 'au' && this.ctx.intrus && this.ctx.intrus.dansZone) { f.auPersonne = true; }
    if (nom === 'veille' && f.auPersonne) f.rearmeApres = true;
    if (nom === 'point') this.controlePoint(d);
    if (nom === 'point_sup') {
      if (d === 'FOREUSE') f.ptForeuse = false;
      if (d === 'ATTENTE') f.ptAttente = false;
      if (d === 'LIMINF') f.ptInf = false;
      if (d === 'PLATEAU2') f.ptPlateau2 = false;
    }
    // la limite supérieure dépend des autres points : elle est revue à chaque réglage
    if (nom === 'point' || nom === 'point_sup') this.controleSup(nom === 'point' && d === 'LIMSUP');
  }
  // Contrôle d'un point à son enregistrement (11.6.4.1) : un message dit pourquoi il n'est pas valide
  controlePoint(d) {
    const f = this.ctx.f, rb = this.ctx.rb, sys = this.ctx.sys, cible = this.ctx.foreuse.cible;
    const tt = rb.tigeTenue, auCentre = !!tt && Math.abs(tt.decalSaisie || 0) <= CENTRE_TIGE;
    if (d === 'FOREUSE') {
      // 11.6.4.1.3 : la tige est tenue par son centre et présentée dans le mât de la foreuse, comme pour une livraison
      const fo = this.ctx.foreuse, e = fo.ecartTenue(rb), pourquoi = e ? fo.raison(e) : null;
      const ok = !!e && !pourquoi;
      f.ptForeuse = ok && auCentre;
      if (!ok) this.ui.toast(t('st_pt_foreuse') + ' ✗' + (pourquoi ? ' ' + t(pourquoi.k).replace('{v}', pourquoi.v) : ''));
      else if (!auCentre) this.ui.toast(t('t_pt_centre'));
    }
    if (d === 'PLATEAU2') { f.ptPlateau2 = auCentre; if (!auCentre) this.ui.toast(t('t_pt_centre')); }
    if (d === 'ATTENTE') { const g = rb.pointSerrage(new THREE.Vector3()); const dd = g.distanceTo(cible); f.ptAttente = dd > 0.2 && dd < 1.4; if (!f.ptAttente) this.ui.toast(t('st_pt_attente') + ' ✗'); }
    if (d === 'LIMINF') { const y = sys.points.LIMINF.y; f.ptInf = y > 0.12 && y < cible.y - 0.1; if (!f.ptInf) this.ui.toast(t('st_pt_inf') + ' ✗'); }
  }
  controleSup(dire) {
    const f = this.ctx.f, sys = this.ctx.sys, sup = sys.points.LIMSUP;
    if (!sup) { f.ptSup = false; return; }
    const hauts = ['PLATEAU1', 'ATTENTE', 'FOREUSE'].map(n => sys.hauteurPoint(n)).filter(y => y != null);
    const k = hauts.some(y => sup.y < y + MARGE_SUP) ? 't_sup_basse' : sup.y > SOUS_CONDUITES ? 't_sup_haute' : null;
    // le message est donné à l'enregistrement de la limite, et aussi quand un autre point la rend trop basse
    if (k && (dire || f.ptSup)) this.ui.toast(t(k));
    f.ptSup = !k;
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
    // règle de réussite : toutes les étapes, 70 % ou plus, aucune faute critique
    return { score, faites, n, critique, manque, reussi: score >= 70 && !critique && faites === n, temps: (performance.now() - this.debut) / 1000 };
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
