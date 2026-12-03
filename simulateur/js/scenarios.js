// Scénarios de formation et évaluation (étapes, fautes, note).
import * as THREE from 'three';
import { t } from './i18n.js';
import { R } from './remote.js';

export const GRAVITE = {
  f_chute: ['critique', 30], f_personne: ['critique', 30], f_reaction: ['critique', 30],
  f_services: ['majeure', 15], f_foreuse: ['majeure', 10], f_machine: ['majeure', 10], f_sol: ['majeure', 10], f_mur: ['majeure', 10],
  f_pose: ['majeure', 10], f_protection: ['majeure', 10], f_hors_centre: ['mineure', 5],
};

const tigeLevee = c => { const rb = c.rb; if (!rb.tigeTenue) return false; const ce = rb.centreTige(rb.tigeTenue.obj); return ce.y > rb.racine.localToWorld(new THREE.Vector3(0, 1.75, 0)).y + 0.3; };
const livraison = (mode) => [
  { k: mode === 'DIRECT' ? 'st_direct' : 'st_lineaire', ok: c => c.sys.actif && c.sys.mode === mode },
  { k: 'st_ouvrir', ok: c => c.rb.mach > 0.95 || !!c.rb.tigeTenue },
  { k: 'st_saisir', ok: c => !!c.rb.tigeTenue && c.f.saisieBac },
  { k: 'st_lever', ok: tigeLevee },
  { k: 'st_poser', ok: c => c.f.livree },
  { k: 'st_degager', ok: c => c.f.descente },
];

export const SCENARIOS = [
  { id: 'libre', titre: 's_libre', desc: 's_libre_d', libre: true, init: c => { c.sys.pretDirect(); } },
  {
    id: 's1', titre: 's1', desc: 's1_d',
    init: c => { const s = c.sys; s.hmiPret = false; s.tHmi = 0; s.distance = false; s.teleOn = false; s.appaire = false; s.securite = false; s.arret = null; R.au = true; R.cle = true; R.incline = false; s.mode = 'VEILLE'; },
    etapes: [
      { k: 'st_local', ok: c => c.sys.distance },
      { k: 'st_au', ok: c => !R.au },
      { k: 'st_on', ok: c => c.sys.teleOn },
      { k: 'st_appair', ok: c => c.sys.appaire },
      { k: 'st_rearm', ok: c => c.sys.securite && c.sys.distance },
      { k: 'st_veille', ok: c => c.sys.actif && c.sys.mode === 'VEILLE' },
      { k: 'st_inclin', ok: c => c.f.inclin && c.f.inclinFin },
      { k: 'st_direct', ok: c => c.sys.actif && c.sys.mode === 'DIRECT' },
    ],
  },
  { id: 's2', titre: 's2', desc: 's2_d', init: c => c.sys.pretDirect(), etapes: livraison('DIRECT') },
  { id: 's3', titre: 's3', desc: 's3_d', init: c => c.sys.pretDirect(), etapes: livraison('LINEAIRE') },
  {
    id: 's4', titre: 's4', desc: 's4_d', init: c => { c.sys.pretDirect(); },
    etapes: [
      { k: 'st_config', ok: c => c.f.config },
      { k: 'st_pt_foreuse', ok: c => c.f.ptForeuse },
      { k: 'st_pt_attente', ok: c => c.f.ptAttente },
      { k: 'st_pt_sup', ok: c => !!c.sys.points.LIMSUP },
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
      { k: 'st_stabs_bas', ok: c => c.rb.verins.every(v => v > 0.98) },
    ],
  },
  {
    id: 's6', titre: 's6', desc: 's6_d', intrus: true, init: c => { c.sys.pretDirect(); },
    etapes: [
      { k: 'st_lineaire', ok: c => c.sys.actif && (c.sys.mode === 'LINEAIRE' || c.sys.mode === 'DIRECT') },
      { k: 'st_saisir', ok: c => !!c.rb.tigeTenue && c.f.saisieBac },
      { k: 'st_lever', ok: tigeLevee },
      { k: 'st_arret_personne', ok: c => c.f.arretPersonne },
      { k: 'st_redemarrer', ok: c => c.f.arretPersonne && (!c.f.auPersonne || (c.f.rearmeApres && c.sys.actif)) },
      { k: 'st_poser', ok: c => c.f.livree },
      { k: 'st_degager', ok: c => c.f.descente },
    ],
  },
];

export class Evaluation {
  constructor(ctx, ui) { this.ctx = ctx; this.ui = ui; this.sc = null; }
  demarrer(sc) {
    this.sc = sc; this.debut = performance.now(); this.fautes = []; this.fini = false; this.etat = (sc.etapes || []).map(() => false);
    this.ctx.f = {};
    sc.init(this.ctx);
    this.ui.mission(sc, this);
  }
  evt(nom, d) {
    const f = this.ctx.f; if (!this.sc) return;
    if (nom === 'saisie') f.saisieBac = true;
    if (nom === 'traj_fin' && d === 'FOREUSE') f.trajForeuse = true;
    if (nom === 'relache' && d === 'foreuse') { f.livree = true; if (f.trajForeuse) f.livrTrajEnCours = true; f.trajForeuse = false; }
    if (nom === 'trou') { f.descente = true; if (f.livrTrajEnCours) f.livTraj = (f.livTraj || 0) + 1; f.livrTrajEnCours = false; }
    if (nom === 'inclin') f.inclin = true;
    if (nom === 'inclin_fin' && f.inclin) f.inclinFin = true;
    if (nom === 'config') f.config = true;
    if (nom === 'au' && this.ctx.intrus && this.ctx.intrus.dansZone) { f.auPersonne = true; }
    if (nom === 'veille' && f.auPersonne) f.rearmeApres = true;
    if (nom === 'point') {
      const rb = this.ctx.rb, sys = this.ctx.sys, cible = this.ctx.foreuse.cible;
      if (d === 'FOREUSE') {
        const tt = rb.tigeTenue; let ok = false;
        if (tt) { const c = rb.centreTige(tt.obj), ax = rb.axeTige(tt.obj); ok = Math.abs(ax.x) > 0.97 && Math.hypot(c.x - cible.x, c.z - cible.z) < 0.12 && Math.abs(c.y - cible.y) < 0.15; }
        f.ptForeuse = ok; if (!ok) this.ui.toast(t('st_pt_foreuse') + ' ✗');
      }
      if (d === 'ATTENTE') { const g = rb.pointSerrage(new THREE.Vector3()); const dd = g.distanceTo(cible); f.ptAttente = dd > 0.2 && dd < 1.4; if (!f.ptAttente) this.ui.toast(t('st_pt_attente') + ' ✗'); }
      if (d === 'LIMINF') { const y = sys.points.LIMINF.y; f.ptInf = y > 0.12 && y < cible.y - 0.1; if (!f.ptInf) this.ui.toast(t('st_pt_inf') + ' ✗'); }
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
    const et = this.sc.etapes;
    const i = this.etat.indexOf(false);
    if (i >= 0 && et[i].ok(this.ctx)) { this.etat[i] = true; this.ui.majEtapes(this); if (i === et.length - 1) setTimeout(() => this.terminer(), 1200); }
  }
  note() {
    const n = this.etat.length || 1, faites = this.etat.filter(Boolean).length;
    const pen = this.fautes.reduce((s, f) => s + f.pts, 0);
    const score = Math.max(0, Math.round(100 * faites / n - pen));
    const critique = this.fautes.some(f => f.grav === 'critique');
    return { score, faites, n, critique, reussi: score >= 70 && !critique && faites === n, temps: (performance.now() - this.debut) / 1000 };
  }
  terminer() {
    if (this.fini || !this.sc) return; this.fini = true;
    const r = this.note();
    try {
      const h = JSON.parse(localStorage.getItem('rodbot-sim-resultats') || '[]');
      h.unshift({ id: this.sc.id, score: r.score, reussi: r.reussi, temps: Math.round(r.temps), date: new Date().toISOString().slice(0, 16).replace('T', ' ') });
      localStorage.setItem('rodbot-sim-resultats', JSON.stringify(h.slice(0, 30)));
    } catch (e) {}
    this.ui.resultat(this.sc, r, this.fautes);
  }
}
