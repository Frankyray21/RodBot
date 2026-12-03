// Système de commande du RodBot : démarrage, modes, verrouillages, grappin, trajectoire.
// Chaque règle renvoie à une section du manuel OM 10667.
import * as THREE from 'three';
import { R } from './remote.js';
import { t } from './i18n.js';
import { JOINTS, VITESSES, LIMITES, POSE_TRANSPORT } from './machine.js';

const D2R = Math.PI / 180;
export const LISTE_POINTS = ['PLATEAU1', 'PLATEAU2', 'ATTENTE', 'FOREUSE', 'POINT1', 'POINT2', 'LIMSUP', 'LIMINF'];

export class Systeme {
  constructor(rb, foreuse, bus) {
    this.rb = rb; this.foreuse = foreuse; this.bus = bus;
    this.temps = 0;
    this.hmiPret = false; this.tHmi = 0;
    this.distance = true;        // interrupteur « commande par l'opérateur » (4.1)
    this.auPanneau = false; this.auChassis = false;
    this.teleOn = false; this.appaire = false; this.securite = false;
    this.demarrage = 0;          // séquence après le réarmement (11.2 étape 6)
    this.arret = null;           // 'AU' | 'INCLIN' | 'PROTECTION'
    this.mode = 'VEILLE'; this.config = false; this.sel = 0;
    this.points = {};
    this.traj = null;            // trajectoire en cours
    this.tOuvre = 0; this.machPrec = 0;
    this.gyro = false; this.klaxonPrec = null; this.ptsPrec = null; this.enrPrec = null;
    this.fautePince = 0; this.dejaDeplace = false; this.foreuseArretee = false;
    this.batterie = 0.86;
  }
  toast(k, suffixe = '') { this.bus.toast(t(k) + suffixe); }

  // Démarrage instantané (scénarios qui commencent machine prête)
  pretDirect() {
    this.hmiPret = true; this.distance = true; this.teleOn = true; this.appaire = true; this.securite = true; this.demarrage = 0;
    this.arret = null; this.mode = 'VEILLE'; R.au = false; R.cle = true; R.incline = false;
  }
  get radioOk() { return this.distance && this.teleOn && this.appaire; }
  get auActif() { return this.auPanneau || this.auChassis || (this.distance && R.au); }
  // Commandes de la télécommande traitées ?
  get actif() { return this.hmiPret && this.radioOk && this.securite && this.demarrage <= 0 && !this.arret && !this.auActif; }
  get hydrauliqueLocal() { return this.hmiPret && !this.distance && this.securite && !this.auPanneau && !this.auChassis && this.arret !== 'PROTECTION'; }

  defautPoints() {
    // PLATEAU 1 : par défaut au dessus et au centre du bac (11.6.4.1.1)
    const c = new THREE.Vector3(1.15, 2.0, 0); this.rb.racine.localToWorld(c);
    const p = this.rb.poseVers(c, 0);
    if (p) this.points.PLATEAU1 = { j: p };
  }

  arretUrgence(source) {
    this.securite = false; this.traj = null;
    if (source === 'tele') { this.teleOn = false; this.appaire = false; }
    if (this.distance || source !== 'tele') { this.arret = 'AU'; this.foreuseArretee = true; this.toast('t_au_foreuse'); }
    this.bus.evt('au', source);
  }

  evenements() {
    for (const e of R.evts.splice(0)) {
      switch (e.t) {
        case 'commencer':
          if (!R.cle) { this.toast('t_cle'); break; }
          if (R.au) { this.toast('t_au_tire'); break; }
          if (!this.teleOn) { this.teleOn = true; this.bus.evt('tele_on'); }
          else if (!this.appaire) { this.appaire = true; this.bus.evt('appaire'); if (!this.distance) this.toast('t_local'); }
          break;
        case 'au': this.arretUrgence('tele'); break;
        case 'au_reset': this.bus.evt('au_reset'); break;
        case 'cle':
          if (!R.cle && this.teleOn) { this.teleOn = false; this.appaire = false; if (this.distance) { this.securite = false; this.arret = this.arret || 'AU'; } }
          break;
        case 'incline':
          if (R.incline && this.radioOk && this.securite) { this.arret = 'INCLIN'; this.traj = null; this.bus.evt('inclin'); }
          break;
        case 'gyro': this.gyro = !this.gyro; break;
        case 'manette': this.toast('t_manette_ok'); break;
        case 'mode': this.choisirMode(e.mode); break;
        case 'config':
          if (!this.actif) break;
          this.mode = e.mode; this.config = true; this.traj = null; this.toast('t_config'); this.bus.evt('config'); break;
      }
    }
  }
  choisirMode(m) {
    if (!this.actif) { if (this.radioOk && !this.distance) this.toast('t_local'); return; }
    if (m === 'DEPLENT' && this.rb.mach < 0.95) { this.toast('t_ralenti_ferme'); this.bus.evt('ralenti_refuse'); return; } // 11.4.1
    if (this.config) { this.config = false; this.toast('t_config_fin'); }
    this.mode = m; this.traj = null; this.bus.evt('mode', m);
    if (m === 'VEILLE') this.toast('t_veille');
  }

  // Panneau 24 V
  commutateur() {
    this.distance = !this.distance;
    this.securite = false; this.traj = null; // il faut réarmer pour rétablir le circuit et la radio
    this.bus.evt('commut', this.distance);
  }
  rearmement() {
    if (!this.hmiPret) return;
    if (this.auPanneau || this.auChassis || (this.distance && R.au)) { this.toast('t_au_tire'); return; }
    if (this.arret === 'PROTECTION') { if (this.distance) { this.toast('t_protection_fin'); return; } this.arret = null; }
    if (this.arret === 'AU') this.arret = null;
    if (this.distance) {
      if (!this.teleOn || !this.appaire) { this.toast('e_appairer'); return; }
      this.securite = true; this.demarrage = 2.5; this.mode = 'VEILLE'; this.config = false; this.foreuseArretee = false;
    } else { this.securite = true; this.foreuseArretee = false; }
    this.bus.evt('rearm');
  }
  auBouton(quel) {
    if (quel === 'panneau') this.auPanneau = !this.auPanneau; else this.auChassis = !this.auChassis;
    if (this.auPanneau || this.auChassis) this.arretUrgence(quel);
  }
  // Leviers manuels (11.4) : en À DISTANCE = arrêt de protection
  levier(k, s) {
    if (this.distance) {
      if (this.hmiPret && this.securite && this.arret !== 'PROTECTION') { this.arret = 'PROTECTION'; this.traj = null; this.toast('t_manuel_remote'); this.bus.faute('f_protection'); }
      return false;
    }
    return this.hydrauliqueLocal;
  }

  // ---------- image par image ----------
  pas(dt, levierCmd) {
    this.temps += dt;
    if (!this.hmiPret) { this.tHmi += dt; if (this.tHmi > 6) this.hmiPret = true; }
    this.evenements();
    if (this.demarrage > 0) { this.demarrage -= dt; if (this.demarrage <= 0) this.bus.evt('veille'); }
    // interrupteur d'inclinaison (6.5) : retour auto en veille quand à plat et manettes au neutre
    if (this.arret === 'INCLIN' && !R.incline) {
      const neutre = !R.js1.x && !R.js1.y && !R.js3.x && !R.js3.y && !R.js2;
      if (neutre) { this.arret = null; this.mode = 'VEILLE'; this.config = false; this.toast('t_inclin_fin'); this.bus.evt('inclin_fin'); }
    }
    const rb = this.rb;
    const f = R.vitesse === 'haut' ? 1 : 0.5;     // lièvre / tortue (6.4)
    const cmd = {}; let vg = 0, vd = 0;
    if (this.actif) {
      // klaxon, gyrophare, points de trajectoire (fronts)
      if (R.klaxon === 'bas' && this.klaxonPrec !== 'bas') this.gyro = !this.gyro;
      this.klaxonActif = R.klaxon === 'haut';
      if (this.config) {
        if (R.pts && R.pts !== this.ptsPrec) this.sel = (this.sel + (R.pts === 'haut' ? -1 : 1) + LISTE_POINTS.length) % LISTE_POINTS.length;
        if (R.enr && R.enr !== this.enrPrec) this.enregistrer(R.enr === 'haut');
      } else if (R.pts && R.pts !== this.ptsPrec) {
        // hors réglage : PTS AUTO choisit le plateau de destination (1 ou 2)
        this.sel = LISTE_POINTS[this.sel] === 'PLATEAU1' ? 1 : 0;
      }
      const m = this.mode;
      if (m === 'DIRECT' || m === 'LINEAIRE') {
        if (this.traj || (R.traj && Math.abs(R.js3.x) > 0.5 && !this.config)) this.trajectoire(dt, cmd, f);
        else this.manuel(m, cmd, f);
        this.grappin(dt);
      } else if (m === 'DEPLENT') {
        const v = 0.42 * f; // vitesse lente : 1,5 km/h (11.4.1)
        vg = (R.js1.y + R.js2) * v; vd = (R.js3.y + R.js2) * v;
        vg += R.js3.tw * 0.18 * f; vd -= R.js3.tw * 0.18 * f;
        vg = Math.max(-v, Math.min(v, vg)); vd = Math.max(-v, Math.min(v, vd));
        if ((vg || vd) && rb.verins.some(x => x > 0.04)) { if (this.temps - (this.tVerin || -9) > 3) { this.toast('t_vérins_sortis'); this.tVerin = this.temps; } vg = vd = 0; }
      } else if (m === 'STABS') {
        const av = R.js1.y + R.js2, ar = R.js3.y + R.js2;
        rb.vVerins = [av, av, ar, ar].map(x => Math.max(-1, Math.min(1, x)) * f);
      }
      if (m !== 'STABS') rb.vVerins = [0, 0, 0, 0];
    } else {
      rb.vVerins = [0, 0, 0, 0]; this.traj = null; this.klaxonActif = false;
      // gestes ignorés : on aide l'apprenant à comprendre pourquoi
      const bouge = Math.abs(R.js1.x) + Math.abs(R.js1.y) + Math.abs(R.js3.x) + Math.abs(R.js3.y) > 0.6;
      if (bouge && this.temps - (this.tIgnore || -9) > 4) {
        this.tIgnore = this.temps;
        if (this.radioOk && this.securite && !this.arret && this.mode === 'VEILLE') this.toast('t_veille');
        else if (this.teleOn && !this.distance) this.toast('t_local');
      }
      if (this.hydrauliqueLocal && levierCmd) Object.assign(cmd, levierCmd.j);
      if (this.hydrauliqueLocal && levierCmd && levierCmd.mach) { rb.machCible = levierCmd.mach > 0 ? 1 : 0; this.grappin(dt, true); }
    }
    if (this.actif && this.mode === 'VEILLE' && this.rb.v) {/* rien ne bouge en veille (11.5) */ }
    this.klaxonPrec = R.klaxon; this.ptsPrec = R.pts; this.enrPrec = R.enr;
    // mouvements
    const faute = rb.pas(dt, cmd, this);
    const roule = rb.rouler(dt, vg, vd);
    if (roule && !this.dejaDeplace && (Math.abs(vg) + Math.abs(vd)) > 0.02) {
      this.dejaDeplace = true;
      // 11.6.4.4 : en mode ralenti, si la machine se déplace, tous les points sont supprimés sauf PLATEAU 1
      const p1 = this.points.PLATEAU1; this.points = p1 ? { PLATEAU1: p1 } : {}; this.toast('t_points_effaces');
      if (!this.enPoseTransport()) this.bus.faute('f_pose');
      this.bus.evt('deplacement');
    }
    if (!roule) this.dejaDeplace = false;
    this.roule = roule;
    if (faute) this.bus.faute(faute);
    return faute;
  }

  enPoseTransport() {
    const j = this.rb.j;
    return Math.abs(j.slew) < 8 && j.epaule < POSE_TRANSPORT.epaule + 5 && j.tele < 0.03 && this.rb.mach > 0.95;
  }

  manuel(m, cmd, f) {
    const V = VITESSES;
    cmd.slew = -R.js1.x * V.slew * f;
    cmd.incl = R.js1.tw * V.incl * f;
    cmd.rot = R.js3.tw * V.rot * f;
    cmd.poignet = -R.js3.y * V.poignet * f;
    if (m === 'DIRECT') {
      cmd.epaule = R.js1.y * V.epaule * f;
      cmd.tele = R.js3.x * V.tele * f;
    } else {
      // LINÉAIRE (11.6.3) : JS1 avant = BAS, arrière = HAUT ; JS3 gauche = INTÉRIEUR, droite = EXTÉRIEUR
      const vy = -R.js1.y * 0.22 * f, vr = R.js3.x * 0.22 * f;
      const k = this.rb.ikVitesse(vr, vy);
      let s = 1; // ne pas dépasser les vitesses des articulations
      s = Math.min(s, V.epaule * f / Math.max(1e-6, Math.abs(k.epaule)), V.tele * f / Math.max(1e-6, Math.abs(k.tele)));
      cmd.epaule = k.epaule * s; cmd.tele = k.tele * s;
      // si une articulation est en butée, le mouvement linéaire s'arrête
      const j = this.rb.j;
      if ((j.tele <= LIMITES.tele[0] + 1e-4 && cmd.tele < 0) || (j.tele >= LIMITES.tele[1] - 1e-4 && cmd.tele > 0) ||
          (j.epaule <= LIMITES.epaule[0] + 1e-3 && cmd.epaule < 0) || (j.epaule >= LIMITES.epaule[1] - 1e-3 && cmd.epaule > 0)) { cmd.epaule = 0; cmd.tele = 0; }
      cmd.poignet -= cmd.epaule; // garder l'assiette du grappin
    }
  }

  // Grappin (11.6.1) : fermer = PINCE + levier vers le bas ; ouvrir = PINCE + levier vers le haut tenus 1 s
  grappin(dt, local) {
    const rb = this.rb;
    if (!local) {
      if (Math.abs(R.js2) > 0.5 && !R.pince && this.temps - this.fautePince > 4) { this.fautePince = this.temps; this.toast('t_pince_vert'); }
      if (R.pince && R.js2 < -0.5) rb.machCible = 0;
      if (R.pince && R.js2 > 0.5) { this.tOuvre += dt; if (this.tOuvre >= 1) rb.machCible = 1; }
      else { if (this.tOuvre > 0.05 && this.tOuvre < 1 && rb.machCible === 0) this.toast('t_ouvrir_1s'); this.tOuvre = 0; }
    }
    // saisie à la fermeture
    if (rb.mach < 0.02 && this.machPrec >= 0.02 && !rb.tigeTenue) {
      const c = rb.chercherTige();
      if (c) { rb.prendre(c.tige, 'pince'); this.toast('t_saisie'); this.bus.evt('saisie', c); }
    }
    // électroaimant 12 V (6.7) : tient une tige touchée par les sabots, grappin ouvert
    const aimant = R.aimant === 'haut' && (this.actif || local);
    if (aimant && !rb.tigeTenue && rb.mach > 0.5) {
      const c = rb.chercherTige(0.11);
      if (c) { rb.prendre(c.tige, 'aimant'); this.toast('t_saisie_aimant'); this.bus.evt('saisie', c); }
    }
    // relâcher
    if (rb.tigeTenue) {
      const tenue = (rb.tenuePar === 'pince' && rb.mach < 0.3) || aimant;
      if (rb.tenuePar === 'aimant' && rb.mach < 0.02) rb.tenuePar = 'pince';
      if (!tenue) {
        const ou = rb.relacher(this.foreuse);
        if (ou === 'foreuse') this.toast('t_livree'); else if (ou === 'bac') this.toast('t_rangee'); else this.bus.faute('f_chute');
        this.bus.evt('relache', ou);
      }
    }
    this.machPrec = rb.mach;
  }

  // Réglage des points (11.6.4.1)
  enregistrer(enr) {
    const nom = LISTE_POINTS[this.sel];
    if (!enr) { delete this.points[nom]; this.toast('t_point_sup', t('p_' + nom)); this.bus.evt('point_sup', nom); return; }
    if (nom === 'LIMSUP' || nom === 'LIMINF') this.points[nom] = { y: this.rb.pointSerrage(new THREE.Vector3()).y };
    else this.points[nom] = { j: { ...this.rb.j } };
    this.toast('t_point_enr', t('p_' + nom)); this.bus.evt('point', nom);
  }

  // Mode TRAJECTOIRE (11.6.5) : bouton jaune + manette droite ; à gauche = FOREUSE, à droite = PLATEAU
  trajectoire(dt, cmd, f) {
    const dir = R.js3.x < -0.3 ? 'FOREUSE' : R.js3.x > 0.3 ? 'PLATEAU' : null;
    if (!this.traj) {
      const P = this.points;
      if (!P.FOREUSE || !P.ATTENTE || !P.LIMSUP || !P.LIMINF) { if (this.temps - (this.tRefus || -9) > 2) { this.toast('t_traj_manque'); this.tRefus = this.temps; this.bus.evt('traj_refus'); } return; }
      const chemin = this.planifier(dir);
      if (!chemin) { if (this.temps - (this.tRefus || -9) > 2) { this.toast('t_traj_col'); this.tRefus = this.temps; } return; }
      this.traj = { dir, chemin, i: 0 }; this.toast('t_traj_go'); this.bus.evt('traj_debut', dir);
    }
    const tr = this.traj;
    if (dir !== tr.dir) { // manette relâchée : le mât s'arrête ; il faut reprendre avec le bouton jaune
      this.traj = null; return;
    }
    const cible = tr.chemin[tr.i];
    let T = 0; const d = {};
    for (const k of JOINTS) { d[k] = cible[k] - this.rb.j[k]; T = Math.max(T, Math.abs(d[k]) / (VITESSES[k] * f * 0.8)); }
    if (T < 0.02) {
      tr.i++;
      if (tr.i >= tr.chemin.length) { this.traj = null; this.toast('t_traj_fin'); this.bus.evt('traj_fin', dir); }
      return;
    }
    const Te = Math.max(T, 0.35);
    for (const k of JOINTS) cmd[k] = d[k] / Te;
  }
  planifier(dir) {
    const P = this.points, plateau = (LISTE_POINTS[this.sel] === 'PLATEAU2' && P.PLATEAU2) ? P.PLATEAU2 : P.PLATEAU1;
    if (!plateau) return null;
    const chaine = [plateau, P.POINT2, P.POINT1, P.ATTENTE, P.FOREUSE].filter(Boolean).map(p => p.j);
    const dist = (a, b) => JOINTS.reduce((s, k) => s + Math.abs(a[k] - b[k]) * (k === 'tele' ? 60 : 1), 0);
    let k = 0, best = 1e9; chaine.forEach((p, i) => { const d = dist(p, this.rb.j); if (d < best) { best = d; k = i; } });
    let pts;
    if (dir === 'FOREUSE') pts = chaine.slice(best < 3 ? k + 1 : k);
    else pts = chaine.slice(0, best < 3 ? k : k + 1).reverse();
    if (!pts.length) return null;
    // vérification : limites supérieure et inférieure, collisions (planificateur du RodBot)
    const sauve = { ...this.rb.j }; let prec = { ...sauve }, ok = true;
    const ymin = P.LIMINF.y, ymax = P.LIMSUP.y;
    for (const p of pts) {
      for (let s = 1; s <= 16 && ok; s++) {
        const q = {}; for (const kk of JOINTS) q[kk] = prec[kk] + (p[kk] - prec[kk]) * s / 16;
        this.rb.j = q; this.rb.appliquer();
        const y = this.rb.pointSerrage(new THREE.Vector3()).y;
        const fin = p === pts[pts.length - 1] && dir === 'FOREUSE' && s > 12;
        if (!fin && (y < ymin - 0.03 || y > ymax + 0.03)) ok = false;
        if (this.rb.collision(this)) ok = false;
      }
      prec = p;
    }
    this.rb.j = sauve; this.rb.appliquer();
    return ok ? pts.map(p => ({ ...p })) : null;
  }

  // ---------- écran de la télécommande (6.8) ----------
  ecran() {
    if (!R.cle || !this.teleOn) return '<div class="ec-off"></div>';
    let alerte = '';
    if (!this.hmiPret) alerte = t('e_hmi');
    else if (this.auActif || this.arret === 'AU') alerte = t('e_au');
    else if (this.arret === 'INCLIN') alerte = t('e_inclin');
    else if (this.arret === 'PROTECTION') alerte = t('e_protection');
    else if (!this.distance) alerte = t('e_noradio');
    else if (!this.appaire) alerte = t('e_appairer');
    else if (!this.securite) alerte = t('e_rearmer');
    else if (this.demarrage > 0) alerte = t('e_demarrage');
    const mode = this.config ? t('m_CONFIG') : this.traj ? t('m_TRAJ') : !this.distance ? t('m_LOCAL') : alerte && this.arret ? t('m_DEFAUT') : t('m_' + this.mode);
    const rb = this.rb;
    const pince = rb.tigeTenue ? `${t('grappin')} : ${t('tige')} ✓` : `${t('grappin')} : ${rb.mach > 0.5 ? t('ouvert') : t('ferme')}`;
    const pts = LISTE_POINTS.map((n, i) => {
      const fait = !!this.points[n];
      const sel = (this.config || n.startsWith('PLATEAU')) && i === this.sel;
      return `<li class="${fait ? 'fait' : ''}${sel ? ' sel' : ''}">${fait ? '☑' : '☐'} ${t('p_' + n)}</li>`;
    }).join('');
    const etat = alerte ? 'rouge' : 'vert';
    const aide = this.config ? t('ea_config') : this.traj ? t('ea_traj') : '';
    return `<div class="ec-haut"><span class="bat">▮▮▮▯ ${Math.round(this.batterie * 100)} %</span><b>${mode}</b><span>${R.vitesse === 'haut' ? '🐇' : '🐢'}</span></div>
      <div class="ec-corps"><ul class="ec-pts">${pts}</ul>
      <div class="ec-etat"><span>${pince}</span><span>${t('aimant')} : ${R.aimant === 'haut' ? t('on') : t('off')}</span></div>
      <div class="ec-j">J1 ${rb.j.slew.toFixed(0)}° · J2 ${rb.j.epaule.toFixed(0)}° · J3 ${(rb.j.tele * 39.37).toFixed(0)} po · J4 ${rb.j.poignet.toFixed(0)}° · J5 ${rb.j.rot.toFixed(0)}° · J6 ${rb.j.incl.toFixed(0)}°</div>
      ${aide ? `<div class="ec-aide">${aide}</div>` : ''}</div>
      <div class="ec-bas ${etat}"><i></i>${alerte || 'OK'}</div>`;
  }
  // Voyant ambre sur le RodBot (6.6) : allumé en À DISTANCE, clignote en TRAJECTOIRE ou en déplacement
  voyantAmbre() {
    if (!this.hmiPret || !this.distance || !this.securite) return 0;
    if (this.traj || this.roule) return (Math.floor(this.temps * 2.5) % 2) ? 1 : 0.1;
    return 1;
  }
  hmi() {
    const radio = this.radioOk ? 'vert' : 'rouge';
    const etat = !this.hmiPret ? 'jaune' : (this.auActif || this.arret) ? 'rouge' : 'vert';
    const mode = !this.distance ? t('m_LOCAL') : this.config ? t('m_CONFIG') : this.traj ? t('m_TRAJ') : (this.arret ? t('m_DEFAUT') : t('m_' + this.mode));
    return `<div class="hmi-l"><span>Mode</span><b>${this.hmiPret ? mode : '…'}</b></div>
      <div class="hmi-l"><span>Radio</span><i class="pt ${radio}"></i></div>
      <div class="hmi-l"><span>Système</span><i class="pt ${etat}"></i></div>
      <div class="hmi-l"><span>${t('cmd_operateur')}</span><b>${this.distance ? t('distance') : 'LOCAL'}</b></div>
      ${this.arret === 'PROTECTION' ? `<div class="hmi-alerte">${t('e_protection')}<br>${t('t_protection_fin')}</div>` : ''}
      ${this.foreuseArretee ? `<div class="hmi-alerte">${t('e_au')}</div>` : ''}`;
  }
}
