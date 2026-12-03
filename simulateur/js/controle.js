// Système de commande du RodBot : démarrage, modes, verrouillages, grappin, trajectoire.
// Chaque règle renvoie à une section du manuel OM 10667.
import * as THREE from 'three';
import { R } from './remote.js';
import { t } from './i18n.js';
import { JOINTS, VITESSES, LIMITES, POSE_TRANSPORT } from './machine.js';

const D2R = Math.PI / 180;
export const LISTE_POINTS = ['PLATEAU1', 'PLATEAU2', 'ATTENTE', 'FOREUSE', 'POINT1', 'POINT2', 'LIMSUP', 'LIMINF'];
export const STAB_SOL = 0.98;   // vérin sorti au delà de cette course : le stabilisateur porte au sol
const CENTRE_BAC = { x: 0.32, y: 1.5 };   // milieu des tiges du bac, 30 cm au dessus des flancs (repère de la machine)
const CENTRE_TIGE = 0.05;                 // le planificateur suppose une tige tenue à 5 cm au plus de son centre (11.6.4.3)

export class Systeme {
  constructor(rb, foreuse, bus) {
    this.rb = rb; this.foreuse = foreuse; this.bus = bus;
    this.temps = 0;
    this.hmiPret = false; this.tHmi = 0;
    this.distance = true;        // interrupteur « commande par l'opérateur » (4.1)
    this.auPanneau = false; this.auChassis = false; this.auLeviers = false;   // arrêts d'urgence câblés (2.4) ; celui de la télécommande : R.au
    this.teleOn = false; this.appaire = false; this.securite = false;
    this.demarrage = 0;          // séquence après le réarmement (11.2 étape 6)
    this.arret = null;           // 'AU' | 'INCLIN' | 'PROTECTION'
    this.mode = 'VEILLE'; this.config = false; this.sel = 0;
    this.points = {};
    this.destBac = 'PLATEAU1'; this.destForeuse = 'FOREUSE';   // destinations de la trajectoire (11.6.5)
    this.traj = null;            // trajectoire en cours
    this.attendNeutre = false;   // après un trajet : la manette droite doit revenir au neutre
    this.tOuvre = 0; this.tContact = -9;
    this.gyro = false; this.klaxonPrec = null; this.ptsPrec = null; this.enrPrec = null;
    this.fautePince = 0; this.dejaDeplace = false; this.foreuseArretee = false;
    this.batterie = 0.86;
  }
  toast(k, suffixe = '') { this.bus.toast(t(k) + suffixe); }

  // Démarrage instantané (scénarios qui commencent machine prête)
  pretDirect() {
    this.remiseAZero();
    this.hmiPret = true; this.distance = true; this.teleOn = true; this.appaire = true; this.securite = true;
    R.au = false;
  }
  // Départ machine arrêtée (scénario de mise en marche) : l'IHM démarre, panneau en LOCAL, télécommande éteinte
  departArrete() {
    this.remiseAZero();
    this.hmiPret = false; this.tHmi = 0; this.distance = false; this.teleOn = false; this.appaire = false; this.securite = false;
    R.au = true;
  }
  // Aucun arrêt, aucun bouton enfoncé, aucun réglage ni trajet en cours. Les points enregistrés sont gardés (11.6.5).
  // La trajectoire retrouve ses destinations de départ : PLATEAU 1 et FOREUSE.
  remiseAZero() {
    this.demarrage = 0; this.arret = null; this.mode = 'VEILLE';
    this.destBac = 'PLATEAU1'; this.destForeuse = 'FOREUSE'; this.finReglage();
    this.traj = null; this.attendNeutre = false; this.tOuvre = 0; this.refusStabs = false;
    this.foreuseArretee = false; this.auPanneau = false; this.auChassis = false; this.auLeviers = false;
    R.cle = true; R.incline = false;
  }
  // Fin du réglage des points : le curseur de PTS AUTO revient sur la destination active, côté bac
  finReglage() { this.config = false; this.sel = Math.max(0, LISTE_POINTS.indexOf(this.destBac)); }
  get radioOk() { return this.distance && this.teleOn && this.appaire; }
  get auCable() { return this.auPanneau || this.auChassis || this.auLeviers; }
  get auActif() { return this.auCable || (this.distance && R.au); }
  // Commandes de la télécommande traitées ?
  get actif() { return this.hmiPret && this.radioOk && this.securite && this.demarrage <= 0 && !this.arret && !this.auActif; }
  get hydrauliqueLocal() { return this.hmiPret && !this.distance && this.securite && !this.auCable && this.arret !== 'PROTECTION'; }

  defautPoints() {
    // PLATEAU 1 : par défaut au dessus et au centre du bac (11.6.4.1.1), grappin pendant, tourné dans l'axe des tiges
    const c = new THREE.Vector3(CENTRE_BAC.x, CENTRE_BAC.y, 0); this.rb.racine.localToWorld(c);
    const p = this.rb.poseVers(c, 0, { rot: 90, incl: 0 });
    if (p) this.points.PLATEAU1 = { j: p };
  }

  // Arrêt d'urgence (2.4, 6.3) : le RodBot et la foreuse s'arrêtent. Source : tele, panneau, chassis, leviers, cle, radio.
  arretUrgence(source, message = 't_au_foreuse') {
    // En LOCAL, l'arrêt d'urgence de la télécommande éteint seulement la télécommande (6, 6.3, 10.1)
    if (source === 'tele' && !this.distance) { this.teleOn = false; this.appaire = false; this.toast('t_au_local'); return; }
    this.securite = false; this.traj = null;
    if (source === 'tele' || source === 'cle') { this.teleOn = false; this.appaire = false; }
    if (this.arret !== 'PROTECTION') this.arret = 'AU';
    this.foreuseArretee = true; this.toast(message);
    this.bus.evt('au', source);
  }

  evenements() {
    for (const e of R.evts.splice(0)) {
      switch (e.t) {
        case 'commencer':
          if (!R.cle) { this.toast('t_cle'); break; }
          if (R.au) { this.toast('t_au_tire'); break; }
          if (R.incline) { this.toast('t_inclin_on'); break; }   // p. 67 : inclinée, la télécommande ne s'active pas
          if (!this.teleOn) { this.teleOn = true; this.bus.evt('tele_on'); }
          else if (!this.appaire) { this.appaire = true; this.bus.evt('appaire'); if (!this.distance) this.toast('t_local'); }
          break;
        case 'au': this.arretUrgence('tele'); break;
        case 'au_reset': this.bus.evt('au_reset'); break;
        case 'cle':
          // 6.2 : retirer la clé coupe le lien radio. En À DISTANCE, la machine le traite comme un arrêt d'urgence (10.1).
          if (!R.cle && this.teleOn) {
            if (this.distance) this.arretUrgence('cle', 't_cle_retiree');
            else { this.teleOn = false; this.appaire = false; this.toast('t_cle_local'); }
          }
          break;
        // l'inclinaison est un état, lu à chaque image dans pas()
        case 'gyro': if (this.hmiPret && this.radioOk) this.gyro = !this.gyro; break;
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
    if (this.config) { this.finReglage(); this.toast('t_config_fin'); }
    this.mode = m; this.traj = null; this.bus.evt('mode', m);
    if (m === 'VEILLE') this.toast('t_veille');
  }

  // Panneau 24 V
  commutateur() {
    this.distance = !this.distance;
    this.securite = false; this.traj = null; // il faut réarmer pour rétablir le circuit et la radio
    this.bus.evt('commut', this.distance);
    // p. 67 : passer À DISTANCE alors que la télécommande n'est pas allumée arrête le RodBot
    if (this.distance && !this.teleOn) this.arretUrgence('radio', 't_distance_tele');
  }
  rearmement() {
    if (!this.hmiPret) return;
    if (this.auActif) { this.toast('t_au_tire'); return; }
    if (this.arret === 'PROTECTION') { if (this.distance) { this.toast('t_protection_fin'); return; } this.arret = null; }
    if (this.distance) {
      // 11.2 : en À DISTANCE, le réarmement exige la télécommande allumée et appairée ; sinon l'arrêt reste affiché
      if (!this.teleOn || !this.appaire) { this.toast('t_rearm_tele'); return; }
      this.demarrage = 2.5; this.mode = 'VEILLE'; this.finReglage();
    }
    if (this.arret === 'AU') this.arret = null;
    this.securite = true; this.foreuseArretee = false;
    this.bus.evt('rearm');
  }
  // Boutons d'arrêt d'urgence câblés (2.4) : panneau, chassis ou leviers
  auBouton(quel) {
    const k = quel === 'panneau' ? 'auPanneau' : quel === 'leviers' ? 'auLeviers' : 'auChassis';
    this[k] = !this[k];
    if (this[k]) this.arretUrgence(quel);
  }
  // Leviers manuels (11.4) : en À DISTANCE = arrêt de protection
  levier(k, s) {
    if (this.distance) {
      if (this.hmiPret && this.securite && this.arret !== 'PROTECTION') { this.arret = 'PROTECTION'; this.traj = null; this.toast('t_manuel_remote'); this.bus.faute('f_protection'); }
      return false;
    }
    return this.hydrauliqueLocal;
  }

  // Toutes les manettes au neutre ?
  neutre() { const a = R.js1, b = R.js3; return !a.x && !a.y && !a.tw && !b.x && !b.y && !b.tw && !R.js2; }
  // Un geste ignoré est expliqué à l'apprenant, au plus une fois toutes les 4 s
  aideGeste(k) {
    const a = R.js1, b = R.js3;
    const geste = Math.abs(a.x) + Math.abs(a.y) + Math.abs(a.tw) + Math.abs(b.x) + Math.abs(b.y) + Math.abs(b.tw) + Math.abs(R.js2);
    if (geste > 0.6 && this.temps - (this.tIgnore || -9) > 4) { this.tIgnore = this.temps; this.toast(k); }
  }
  // Un stabilisateur porte au sol quand son vérin est sorti à fond
  get stabsAuSol() { return this.rb.verins.some(x => x > STAB_SOL); }

  // ---------- image par image ----------
  pas(dt, levierCmd) {
    this.temps += dt;
    if (!this.hmiPret) { this.tHmi += dt; if (this.tHmi > 6) this.hmiPret = true; }
    // interrupteur d'inclinaison (6.5) : un état, lu à chaque image. Il ne remplace jamais un arrêt d'urgence ni un arrêt de protection.
    if (R.incline && this.radioOk && this.securite && !this.arret && !this.auActif) { this.arret = 'INCLIN'; this.traj = null; this.bus.evt('inclin'); }
    this.evenements();
    if (this.demarrage > 0) { this.demarrage -= dt; if (this.demarrage <= 0) this.bus.evt('veille'); }
    // télécommande remise à plat, manettes au neutre : retour automatique en veille. Seul l'arrêt d'inclinaison est levé.
    if (this.arret === 'INCLIN' && !R.incline && this.neutre()) { this.arret = null; this.mode = 'VEILLE'; this.finReglage(); this.toast('t_inclin_fin'); this.bus.evt('inclin_fin'); }
    // le gyrophare est commandé par radio : sans lien avec la télécommande, il s'éteint
    if (!this.hmiPret || !this.radioOk) this.gyro = false;
    const rb = this.rb;
    const f = R.vitesse === 'haut' ? 1 : 0.5;     // lièvre / tortue (6.4) : articulations en DIRECT, LINÉAIRE et TRAJECTOIRE seulement
    const cmd = {}; let vg = 0, vd = 0;
    if (this.actif) {
      // klaxon, gyrophare, points de trajectoire (fronts)
      if (R.klaxon === 'bas' && this.klaxonPrec !== 'bas') this.gyro = !this.gyro;
      this.klaxonActif = R.klaxon === 'haut';
      if (this.config) {
        if (R.pts && R.pts !== this.ptsPrec) this.sel = (this.sel + (R.pts === 'haut' ? -1 : 1) + LISTE_POINTS.length) % LISTE_POINTS.length;
        if (R.enr && R.enr !== this.enrPrec) this.enregistrer(R.enr === 'haut');
      } else if (R.pts && R.pts !== this.ptsPrec) this.choisirDestination(R.pts === 'haut' ? -1 : 1);
      const m = this.mode;
      if (m === 'DIRECT' || m === 'LINEAIRE') {
        // après un trajet (fini, arrêté ou refusé), la manette droite doit revenir au neutre avant toute autre commande du mât
        if (this.attendNeutre && Math.abs(R.js3.x) < 0.15 && Math.abs(R.js3.y) < 0.15 && !R.js3.tw) this.attendNeutre = false;
        if (this.attendNeutre) { if (this.temps - this.tNeutre > 2) this.aideGeste('t_neutre'); }   // ni commande manuelle ni nouveau trajet
        else if (this.traj || (R.traj && Math.abs(R.js3.x) > 0.5 && !this.config)) this.trajectoire(dt, cmd, f);
        else this.manuel(m, cmd, f);
        this.grappin(dt);
      } else if (m === 'DEPLENT') {
        const v = 0.42; // vitesse lente : 1,5 km/h (11.4.1). Le lièvre et la tortue ne changent pas les chenilles (6.4).
        vg = (R.js1.y + R.js2) * v; vd = (R.js3.y + R.js2) * v;
        vg += R.js3.tw * 0.18; vd -= R.js3.tw * 0.18;
        vg = Math.max(-v, Math.min(v, vg)); vd = Math.max(-v, Math.min(v, vd));
        if (!vg && !vd) this.refusStabs = false;
        else if (this.stabsAuSol) {
          // le manuel ne décrit aucun verrou : la machine ne peut simplement pas avancer sur ses stabilisateurs
          if (!this.refusStabs) { this.refusStabs = true; this.toast('t_stabs_sol'); this.bus.faute('f_stabs_sol'); }
          vg = vd = 0;
        }
      } else if (m === 'STABS') {
        // tableau « stabilisateurs » du manuel (anglais p. 22, français p. 23). Vérins : AVG, AVD, ARG, ARD ; positif = le vérin sort.
        // JS1 avant = avant droit monte ; JS1 gauche = avant gauche monte ; JS3 avant = les deux arrière montent ; JS2 haut = tous montent.
        const avd = -R.js1.y - R.js2, avg = R.js1.x - R.js2, ar = -R.js3.y - R.js2;
        rb.vVerins = [avg, avd, ar, ar].map(x => Math.max(-1, Math.min(1, x)));
      } else this.aideGeste('t_veille');   // VEILLE : aucune commande n'est traitée (11.5)
      if (m !== 'STABS') rb.vVerins = [0, 0, 0, 0];
      if (m !== 'DEPLENT') this.refusStabs = false;
      if (m !== 'DIRECT' && m !== 'LINEAIRE') this.attendNeutre = false;
      // électroaimant (6.7) : l'interrupteur agit dès que les commandes sont traitées. Sinon l'aimant garde son état.
      if (m !== 'VEILLE') rb.aimantOn = R.aimant === 'haut';
    } else {
      rb.vVerins = [0, 0, 0, 0]; this.traj = null; this.attendNeutre = false; this.refusStabs = false; this.klaxonActif = false;
      // gestes ignorés : on aide l'apprenant à comprendre pourquoi
      if (this.teleOn && !this.distance) this.aideGeste('t_local');
      else if (this.radioOk && this.securite && !this.arret && !this.auActif && this.demarrage > 0) this.aideGeste('e_demarrage');
      if (this.hydrauliqueLocal && levierCmd) Object.assign(cmd, levierCmd.j);
      // levier du grappin (LOCAL) : les mâchoires bougent tant qu'il est tenu. Sans pression, elles restent où elles sont.
      rb.machCible = this.hydrauliqueLocal && levierCmd && levierCmd.mach ? (levierCmd.mach > 0 ? 1 : 0) : rb.mach;
    }
    this.klaxonPrec = R.klaxon; this.ptsPrec = R.pts; this.enrPrec = R.enr;
    // mouvements
    const faute = rb.pas(dt, cmd, this);
    const roule = rb.rouler(dt, vg, vd);
    this.evenementsMachine();
    if (roule && !this.dejaDeplace && (Math.abs(vg) + Math.abs(vd)) > 0.02) {
      this.dejaDeplace = true;
      // 11.6.4.4 : en mode ralenti, si la machine se déplace, tous les points sont supprimés sauf PLATEAU 1
      const p1 = this.points.PLATEAU1; this.points = p1 ? { PLATEAU1: p1 } : {}; this.destBac = 'PLATEAU1'; this.destForeuse = 'FOREUSE'; this.toast('t_points_effaces');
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
    // 11.4.1 : pivot droit, mât en bas, télescope rentré, grappin pendant et ouvert
    return Math.abs(j.slew) < 8 && j.epaule < POSE_TRANSPORT.epaule + 5 && j.tele < 0.03 && Math.abs(this.rb.assiette) < 12 && this.rb.mach > 0.95;
  }

  manuel(m, cmd, f) {
    const V = VITESSES;
    cmd.slew = -R.js1.x * V.slew * f;
    cmd.incl = R.js1.tw * V.incl * f;
    cmd.rot = R.js3.tw * V.rot * f;
    cmd.poignet = -R.js3.y * V.poignet * f;
    if (m === 'DIRECT') {
      // JS1 avant = levage vers le BAS, arrière = vers le HAUT : étiquettes de la télécommande réelle et manuel anglais p. 21.
      // Le tableau français de la page 22 est inversé pour le levage.
      cmd.epaule = -R.js1.y * V.epaule * f;
      cmd.tele = R.js3.x * V.tele * f;
    } else {
      // LINÉAIRE (11.6.3) : JS1 avant = BAS, arrière = HAUT ; JS3 gauche = INTÉRIEUR, droite = EXTÉRIEUR
      const vy = -R.js1.y * 0.22 * f, vr = R.js3.x * 0.22 * f;
      const k = this.rb.ikVitesse(vr, vy);
      let s = 1; // ne pas dépasser les vitesses des articulations
      s = Math.min(s, V.epaule * f / Math.max(1e-6, Math.abs(k.epaule)), V.tele * f / Math.max(1e-6, Math.abs(k.tele)));
      cmd.epaule = k.epaule * s; cmd.tele = k.tele * s;
      // si une articulation est en butée, le mouvement linéaire s'arrête ; le message dit laquelle
      const j = this.rb.j;
      const butTele = (j.tele <= LIMITES.tele[0] + 1e-4 && cmd.tele < 0) || (j.tele >= LIMITES.tele[1] - 1e-4 && cmd.tele > 0);
      const butLevage = (j.epaule <= LIMITES.epaule[0] + 1e-3 && cmd.epaule < 0) || (j.epaule >= LIMITES.epaule[1] - 1e-3 && cmd.epaule > 0);
      if (butTele || butLevage) {
        cmd.epaule = 0; cmd.tele = 0;
        if (this.temps - (this.tButee || -9) > 4) { this.tButee = this.temps; this.toast(butTele ? 't_butee_tele' : 't_butee_levage'); }
      }
      cmd.poignet -= cmd.epaule; // garder l'assiette du grappin
    }
  }

  // Grappin (11.6.1) : fermer = PINCE + levier vers le bas ; ouvrir = PINCE + levier vers le haut tenus 1 s.
  // La machine fait le reste (machine.js) : l'aimant colle la tige, les mâchoires la serrent, la tige part quand plus rien ne la tient.
  grappin(dt) {
    const rb = this.rb;
    if (Math.abs(R.js2) > 0.5 && !R.pince && this.temps - this.fautePince > 4) { this.fautePince = this.temps; this.toast('t_pince_vert'); }
    if (R.pince && R.js2 < -0.5) rb.machCible = 0;
    if (R.pince && R.js2 > 0.5) { this.tOuvre += dt; if (this.tOuvre >= 1) rb.machCible = 1; }
    else { if (this.tOuvre > 0.05 && this.tOuvre < 1 && rb.machCible === 0) this.toast('t_ouvrir_1s'); this.tOuvre = 0; }
  }
  // Ce que la machine a fait pendant le pas : saisie, serrage, relâche, chute, mâchoires bloquées, appui, collision du châssis
  evenementsMachine() {
    for (const e of this.rb.evts.splice(0)) {
      switch (e.t) {
        case 'saisie':
          this.toast(e.par === 'aimant' ? 't_saisie_aimant' : 't_saisie');
          if (Math.abs(e.decal) > CENTRE_TIGE) this.toast('t_hors_centre');
          this.bus.evt('saisie', e); break;
        case 'serree': this.toast('t_serree'); this.bus.evt('serree', e); break;
        case 'relache':
          if (e.ou === 'foreuse') this.toast('t_livree'); else if (e.ou === 'bac') this.toast('t_rangee');
          this.bus.evt('relache', e.ou); break;
        case 'pose':
          // tige lâchée : échappée, sauf si elle tombe de moins de 15 cm à sa place dans le bac
          if (e.ou === 'bac' && e.chute < 0.15) this.toast('t_rangee'); else this.bus.faute('f_chute');
          this.bus.evt('pose', e); break;
        case 'bloque': this.toast('t_mach_bloquee'); break;
        case 'contact':
          if (this.temps - this.tContact > 4) { this.tContact = this.temps; this.toast('t_' + e.quoi.replace('c_', 'contact_')); }
          break;
        case 'faute': this.bus.faute(e.code); break;
      }
    }
  }

  // Réglage des points (11.6.4.1)
  enregistrer(enr) {
    const nom = LISTE_POINTS[this.sel];
    if (!enr) {
      delete this.points[nom];
      // une destination supprimée n'est plus choisie
      if (this.destBac === nom) this.destBac = 'PLATEAU1';
      if (this.destForeuse === nom) this.destForeuse = 'FOREUSE';
      this.toast('t_point_sup', t('p_' + nom)); this.bus.evt('point_sup', nom); return;
    }
    if (nom === 'LIMSUP' || nom === 'LIMINF') this.points[nom] = { y: this.rb.pointSerrage(new THREE.Vector3()).y };
    else this.points[nom] = { j: { ...this.rb.j } };
    this.toast('t_point_enr', t('p_' + nom)); this.bus.evt('point', nom);
  }
  // Hauteur du centre du grappin à un point enregistré (repère de la galerie) ; null si le point n'existe pas
  hauteurPoint(nom) {
    const p = this.points[nom]; if (!p) return null;
    if (!p.j) return p.y;
    const rb = this.rb, sauve = rb.j;
    rb.j = { ...p.j }; rb.appliquer();
    const y = rb.pointSerrage(new THREE.Vector3()).y;
    rb.j = sauve; rb.appliquer();
    return y;
  }
  // PTS AUTO hors du réglage (11.6.5) : choisir les destinations de la trajectoire.
  // Côté bac : PLATEAU 1 ou PLATEAU 2. Côté foreuse : FOREUSE ou ATTENTE. Un point non enregistré ne peut pas être choisi.
  choisirDestination(d) {
    const n = 4;   // les quatre premiers points de la liste sont les destinations
    this.sel = this.sel >= n ? (d > 0 ? 0 : n - 1) : (this.sel + d + n) % n;
    const nom = LISTE_POINTS[this.sel];
    if (!this.points[nom]) { this.bus.toast(t('p_' + nom) + t('t_non_enregistre')); return; }
    if (nom.startsWith('PLATEAU')) this.destBac = nom; else this.destForeuse = nom;
    this.bus.evt('destination', nom);
  }

  // Mode TRAJECTOIRE (11.6.5) : bouton jaune + manette droite ; à gauche = FOREUSE (ou ATTENTE), à droite = PLATEAU
  trajectoire(dt, cmd, f) {
    const dir = R.js3.x < -0.3 ? 'FOREUSE' : R.js3.x > 0.3 ? 'PLATEAU' : null;
    if (!this.traj) {
      // points exigés (11.6.4) : FOREUSE, ATTENTE, les deux limites et le plateau choisi
      const manque = ['FOREUSE', 'ATTENTE', 'LIMSUP', 'LIMINF', this.destBac].filter(n => !this.points[n]);
      if (manque.length) { this.refuserTrajet('t_traj_manque', manque.map(n => t('p_' + n)).join(', ')); return; }
      const plan = this.planifier(dir);
      if (plan.refus) { this.refuserTrajet(plan.refus); return; }
      this.traj = { dir, chemin: plan.pts, i: 0 }; this.toast('t_traj_go'); this.bus.evt('traj_debut', dir);
      // 11.6.4.3 : le planificateur suppose une tige tenue à 5 cm au plus de son centre
      const tt = this.rb.tigeTenue; if (tt && Math.abs(tt.decalSaisie || 0) > CENTRE_TIGE) this.bus.faute('f_hors_centre');
    }
    const tr = this.traj;
    if (dir !== tr.dir) { // manette relâchée : le mât s'arrête ; il faut reprendre avec le bouton jaune
      this.traj = null; this.verrouNeutre(); return;
    }
    const cible = tr.chemin[tr.i];
    let T = 0; const d = {};
    for (const k of JOINTS) { d[k] = cible[k] - this.rb.j[k]; T = Math.max(T, Math.abs(d[k]) / (VITESSES[k] * f * 0.8)); }
    // points de passage : à peu près ; point d'arrivée : au plus juste (la foreuse prend la tige à 4 cm et 4° près)
    if (T < (tr.i < tr.chemin.length - 1 ? 0.02 : 0.004)) {
      tr.i++;
      if (tr.i >= tr.chemin.length) {
        // arrivé : la manette encore tenue ne devient pas une commande manuelle
        this.traj = null; this.verrouNeutre(); this.toast('t_traj_fin');
        this.bus.evt('traj_fin', dir === 'FOREUSE' ? this.destForeuse : 'PLATEAU');
      }
      return;
    }
    const Te = Math.max(T, 0.35);
    for (const k of JOINTS) cmd[k] = d[k] / Te;
  }
  // Trajet refusé : le message dit pourquoi. La manette droite doit revenir au neutre avant un nouvel essai.
  refuserTrajet(k, suffixe = '') { this.verrouNeutre(); this.toast(k, suffixe); this.bus.evt('traj_refus', k); }
  verrouNeutre() { this.attendNeutre = true; this.tNeutre = this.temps; }
  // Trajet vers la destination choisie. Rend { pts } ou { refus: clé du message }.
  planifier(dir) {
    const P = this.points, versForeuse = dir === 'FOREUSE' && this.destForeuse === 'FOREUSE';
    // ordre du manuel : PLATEAU, POINT 2, POINT 1, ATTENTE, FOREUSE. Le trajet finit à ATTENTE quand elle est la destination.
    const chaine = [P[this.destBac], P.POINT2, P.POINT1, P.ATTENTE, this.destForeuse === 'FOREUSE' ? P.FOREUSE : null].filter(Boolean).map(p => p.j);
    const dist = (a, b) => JOINTS.reduce((s, k) => s + Math.abs(a[k] - b[k]) * (k === 'tele' ? 60 : 1), 0);
    let k = 0, best = 1e9; chaine.forEach((p, i) => { const d = dist(p, this.rb.j); if (d < best) { best = d; k = i; } });
    let pts;
    if (dir === 'FOREUSE') pts = chaine.slice(best < 3 ? k + 1 : k);
    else pts = chaine.slice(0, best < 3 ? k : k + 1).reverse();
    if (!pts.length) return { refus: 't_traj_deja' };
    // vérification : limites supérieure et inférieure, collisions (planificateur du RodBot)
    const sauve = { ...this.rb.j }; let prec = { ...sauve }, refus = null;
    const ymin = P.LIMINF.y, ymax = P.LIMSUP.y;
    for (const p of pts) {
      for (let s = 1; s <= 16 && !refus; s++) {
        const q = {}; for (const kk of JOINTS) q[kk] = prec[kk] + (p[kk] - prec[kk]) * s / 16;
        this.rb.j = q; this.rb.appliquer();
        const y = this.rb.pointSerrage(new THREE.Vector3()).y;
        const fin = versForeuse && p === pts[pts.length - 1] && s > 12;   // approche finale du mât de la foreuse
        const col = this.rb.collision();                                   // un appui léger sur les tiges (c_...) n'est pas une collision
        if (!fin && y < ymin - 0.03) refus = 't_traj_inf';
        else if (!fin && y > ymax + 0.03) refus = 't_traj_sup';
        else if (col && !col.startsWith('c_')) refus = 't_traj_col';
      }
      prec = p;
    }
    this.rb.j = sauve; this.rb.appliquer();
    return refus ? { refus } : { pts: pts.map(p => ({ ...p })) };
  }

  // ---------- écran de la télécommande (6.8) ----------
  ecran() {
    if (!R.cle || !this.teleOn) return '<div class="ec-off"></div>';
    // ligne du bas : l'arrêt en cours, sinon la prochaine chose à faire, sinon OK
    const stop = this.auActif || !!this.arret;
    let alerte = '';
    if (!this.hmiPret) alerte = t('e_hmi');
    else if (this.auActif) alerte = t('e_au');
    else if (this.arret === 'INCLIN') alerte = t('e_inclin');
    else if (this.arret === 'PROTECTION') alerte = t('e_protection');
    else if (!this.distance) alerte = t('e_noradio');
    else if (!this.appaire) alerte = t('e_appairer');
    else if (!this.securite) alerte = t('e_rearmer');
    else if (this.demarrage > 0) alerte = t('e_demarrage');
    const mode = !this.distance ? t('m_LOCAL') : stop ? t('m_DEFAUT') : (!this.appaire || !this.securite) ? t('m_ARRETE')
      : this.demarrage > 0 ? t('m_DEMARRAGE') : this.config ? t('m_CONFIG') : this.traj ? t('m_TRAJ') : t('m_' + this.mode);
    const rb = this.rb;
    const pince = rb.tigeTenue ? `${t('grappin')} : ${t('tige')} ✓` : `${t('grappin')} : ${rb.mach > 0.5 ? t('ouvert') : t('ferme')}`;
    const pts = LISTE_POINTS.map((n, i) => {
      const fait = !!this.points[n];
      const dest = fait && (n === this.destBac || n === this.destForeuse);   // destinations actives : surbrillance verte (11.6.5)
      const sel = i === this.sel && (this.config || i < 4);                  // curseur de PTS AUTO
      return `<li class="${fait ? 'fait' : ''}${dest ? ' dest' : ''}${sel ? ' sel' : ''}">${fait ? '☑' : '☐'} ${t('p_' + n)}</li>`;
    }).join('');
    const etat = stop ? 'rouge' : alerte ? 'info' : 'vert';
    const aide = this.foreuseArretee ? '🛑 ' + t('e_foreuse') : this.config ? t('ea_config') : this.traj ? t('ea_traj') : '';
    // l'écran n'a pas la place pour deux lignes : la consigne remplace les angles des articulations
    const ligne = aide ? `<div class="ec-aide${this.foreuseArretee ? ' stop' : ''}">${aide}</div>`
      : `<div class="ec-j">J1 ${rb.j.slew.toFixed(0)}° · J2 ${rb.j.epaule.toFixed(0)}° · J3 ${(rb.j.tele * 39.37).toFixed(0)} po · J4 ${rb.j.poignet.toFixed(0)}° · J5 ${rb.j.rot.toFixed(0)}° · J6 ${rb.j.incl.toFixed(0)}°</div>`;
    // le témoin de marche, en bas à gauche de l'écran, est vert dès que la télécommande est allumée (6.2)
    return `<div class="ec-haut"><span class="bat">▮▮▮▯ ${Math.round(this.batterie * 100)} %</span><b>${mode}</b><span>${R.vitesse === 'haut' ? '🐇' : '🐢'}</span></div>
      <div class="ec-corps"><ul class="ec-pts">${pts}</ul>
      <div class="ec-etat"><span>${pince}</span><span>${t('aimant')} : ${rb.aimantOn ? t('on') : t('off')}</span></div>
      ${ligne}</div>
      <div class="ec-bas ${etat}"><i></i>${alerte || 'OK'}</div>`;
  }
  // Voyant ambre sur le RodBot (6.6) : allumé en À DISTANCE, éteint en LOCAL, clignote en TRAJECTOIRE ou en déplacement
  voyantAmbre() {
    if (!this.hmiPret || !this.distance) return 0;
    if (this.traj || this.roule) return (Math.floor(this.temps * 2.5) % 2) ? 1 : 0.1;
    return 1;
  }
  // IHM du panneau (11.2) : état du démarrage, puis VEILLE quand le système est prêt
  hmi() {
    const radio = this.radioOk ? 'vert' : 'rouge';
    let etat = 'vert', mode, consigne = '', defaut = true;
    if (!this.hmiPret) { etat = 'jaune'; mode = '…'; }
    else if (this.auActif) { etat = 'rouge'; mode = t('m_DEFAUT'); consigne = t('e_au') + '<br>👉 ' + t('t_au_tire'); }
    else if (this.arret === 'PROTECTION') { etat = 'rouge'; mode = t('m_DEFAUT'); consigne = t('e_protection') + '<br>👉 ' + t('t_protection_fin'); }
    else if (this.arret === 'INCLIN') { etat = 'rouge'; mode = t('m_DEFAUT'); consigne = t('e_inclin'); }
    else if (!this.securite) {
      // circuit de sécurité ouvert : dire quoi faire pour le rétablir (11.2)
      etat = 'rouge'; defaut = !!this.arret;
      mode = this.arret ? t('m_DEFAUT') : !this.distance ? t('m_LOCAL') : t('m_ARRETE');
      consigne = (this.arret === 'AU' ? t('e_au') + '<br>' : '') + '👉 '
        + (!this.distance ? t('h_rearmer') : !this.teleOn ? t('h_allumer') : !this.appaire ? t('e_appairer') : t('h_rearmer'));
    }
    else if (!this.distance) mode = t('m_LOCAL');
    else if (this.demarrage > 0) { etat = 'jaune'; mode = t('m_DEMARRAGE'); }
    else mode = this.config ? t('m_CONFIG') : this.traj ? t('m_TRAJ') : t('m_' + this.mode);
    return `<div class="hmi-l"><span>Mode</span><b>${mode}</b></div>
      <div class="hmi-l"><span>Radio</span><i class="pt ${radio}"></i></div>
      <div class="hmi-l"><span>${t('h_systeme')}</span><i class="pt ${etat}"></i></div>
      <div class="hmi-l"><span>${t('cmd_operateur')}</span><b>${this.distance ? t('distance') : 'LOCAL'}</b></div>
      ${consigne ? `<div class="hmi-alerte${defaut ? '' : ' info'}">${consigne}</div>` : ''}
      ${this.foreuseArretee ? `<div class="hmi-alerte">🛑 ${t('e_foreuse')}</div>` : ''}`;
  }
}
