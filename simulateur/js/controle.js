// Système de commande du RodBot : démarrage, modes, verrouillages, grappin, trajectoire.
// Chaque règle renvoie à une section du manuel OM 10667.
import * as THREE from 'three';
import { R } from './remote.js';
import { t } from './i18n.js';
import { JOINTS, VITESSES, LIMITES, POSE_TRANSPORT, BANDE_APPUI } from './machine.js';

const D2R = Math.PI / 180;
export const LISTE_POINTS = ['PLATEAU1', 'PLATEAU2', 'ATTENTE', 'FOREUSE', 'POINT1', 'POINT2', 'LIMSUP', 'LIMINF'];
const TOUCHE_VIDE = ['t_touche_foreuse_vide', 't_touche_socle_vide', 't_touche_bac_vide', 't_touche_tourelle_vide'];   // contact, grappin vide
export const STAB_SOL = 0.98;   // vérin sorti au delà de cette course : le stabilisateur porte au sol
export const HMI_DEMARRAGE = 30;   // s : « Attendez que l'écran de l'IHM s'allume (environ 30 secondes) » (11.2)
// Batterie de la télécommande (10.1) : son niveau s'affiche sur l'écran de la télécommande et en bas de l'IHM.
// Le manuel ne donne pas l'autonomie : 10 h de marche supposées. Sous 10 %, l'écran avertit. À plat, la télécommande
// s'éteint ; en À DISTANCE, la machine le traite comme un arrêt d'urgence (10.1).
export const AUTONOMIE_BATT = 10 * 3600, BATT_FAIBLE = 0.10;
const AVERT = 0.6;   // s : coup d'avertisseur au passage entre le mât et les chenilles. Aucune source ne donne sa durée : choix du simulateur.
// Courbes des manettes (8.4) : 0 linéaire, 1 à 3 de plus en plus douces au début de la course (plus de précision).
// L'écran de l'IHM les nomme sans en donner la forme : puissances estimées. Manette à fond : même vitesse pour toutes.
export const COURBES = [1, 1.5, 2, 2.5];
export const courbeManette = (v, n) => Math.sign(v) * Math.pow(Math.abs(v), COURBES[n] || 1);
// Limite des consignes de valve (8.5) : débit maximal de chaque fonction, manette à fond, de 10 à 100 %.
// Les six articulations en mode DIRECT, les chenilles (DÉP. LENTE) et les stabilisateurs, comme l'écran de l'IHM.
// Valeurs d'usine supposées à 100 % : les vitesses du simulateur sont celles d'une machine non limitée.
export const VALVES = [...JOINTS, 'chenilles', 'stabs'];
export const VALVE_MIN = 10, VALVE_MAX = 100;
export const valvesUsine = () => Object.fromEntries(VALVES.map(k => [k, VALVE_MAX]));
// Défauts du système : tableau de l'écran ALARMES de l'IHM (7.1.7). Le simulateur en produit un, montré par le manuel
// (exemple p. 28) : leviers manuels actionnés en À DISTANCE (11.4), défaut du bloc de valves du mât. Il est actif tant
// que l'arrêt de protection dure, puis inactif (en attente de confirmation) après LOCAL et réarmement. Actif ou inactif,
// il doit être effacé avant que le fonctionnement reprenne : la télécommande ne commande rien tant qu'il reste au tableau.
export const DEFAUTS = { '107RBFC': 'df_107' };
// Écrans de diagnostic de l'IHM (section 9) : ils informent seulement. Le simulateur les lit dans son propre état.
// Codeurs : lus depuis leur point zéro (8.1), de 0 à 359°. J1 : butée antihoraire ; J2 : position haute maximale ;
// J3 : télescope rentré (lu en mm) ; J4 : position basse maximale ; J5 : butée antihoraire ; J6 : vérin d'inclinaison
// sorti à fond. Le manuel montre où est le zéro, pas le sens de lecture : sens de J5 et J6 supposés.
export const CODEURS = [
  { k: 'slew', zero: LIMITES.slew[1], sens: -1 }, { k: 'epaule', zero: LIMITES.epaule[1], sens: -1 }, { k: 'tele', mm: true },
  { k: 'poignet', zero: LIMITES.poignet[0], sens: 1 }, { k: 'rot', zero: LIMITES.rot[1], sens: -1 }, { k: 'incl', zero: LIMITES.incl[0], sens: 1 },
];
export const CODEUR = Object.fromEntries(CODEURS.map(c => [c.k, c]));
// Lecture d'un codeur : degrés depuis son point zéro (zero : position vraie où il lit 0), ou mm pour le télescope.
export const lectureCodeur = (c, x, zero = c.zero) => c.mm ? Math.round(x * 1000) : ((Math.round(c.sens * (x - zero)) % 360) + 360) % 360;
// Étalonnage (8.1) : point zéro de chaque codeur, en position vraie. Usine : les butées de l'image du manuel (p. 31).
// Le télescope n'a pas de bouton ZÉRO (image de la p. 30).
export const zerosUsine = () => Object.fromEntries(CODEURS.filter(c => !c.mm).map(c => [c.k, c.zero]));
export const ZERO_TOL = 2;   // ° : articulation à sa butée de point zéro (le manuel accepte 1° ou 359° au lieu de 0°)
// Écart d'angle ramené entre -180° et 180° : un codeur lit l'angle sur un tour. La rotation J5 fait un tour complet,
// ses deux butées donnent donc la même lecture.
export const ecartAngle = d => d - 360 * Math.round(d / 360);
// Limites de pivotement (8.2) : butées logicielles lues au codeur J1, de 0 à 330°. Usine : 10° et 320°.
export const BUTEES_USINE = [10, 320], BUTEE_MIN = 0, BUTEE_MAX = 330;
// Connexion de l'administrateur (7.1.5 et annexe A du manuel) : elle ouvre l'écran d'étalonnage
const ADMIN = { nom: 'opt', mdp: 'qwer' };
// Valves (écran « Valve Diagnostics ») : deux blocs, celui du mât (101 à 107) et celui du mode ralenti et des
// stabilisateurs (108 à 112, 8.3). Verrouillage (section 9) : hors de son mode, un bloc perd la communication avec
// le contrôleur et ses valves sont en défaut. C'est normal. Une valve en défaut dans son propre mode signale un problème.
export const VALVES_DIAG = [[101, 'slew', 'mat'], [102, 'epaule', 'mat'], [103, 'tele', 'mat'], [104, 'poignet', 'mat'], [105, 'rot', 'mat'],
  [106, 'incl', 'mat'], [107, 'mach', 'mat'], [108, 'chen_d', 'ralenti'], [109, 'chen_g', 'ralenti'], [110, 'stab_avd', 'ralenti'],
  [111, 'stab_avg', 'ralenti'], [112, 'stab_ar', 'ralenti']].map(([n, k, bloc]) => ({ n, k, bloc }));
export const V_RALENTI = 0.42;   // m/s : vitesse du mode ralenti, 1,5 km/h (11.4.1)
const DERIVE = 0.25;             // mouvement inattendu (scénario 6) : part de la vitesse de pivotement, lente mais bien visible
const deux = n => String(n).padStart(2, '0');
export const horodatage =(d = new Date()) => `${deux(d.getDate())}.${deux(d.getMonth() + 1)}.${d.getFullYear()} ${deux(d.getHours())}:${deux(d.getMinutes())}:${deux(d.getSeconds())}`;
const CENTRE_BAC = { x: 0.32, y: 1.5 };   // milieu des tiges du bac, 30 cm au dessus des flancs (repère de la machine)
const CENTRE_TIGE = 0.05;                 // le planificateur suppose une tige tenue à 5 cm au plus de son centre (11.6.4.3)
// Tige tenue par l'aimant seul, écart permis depuis la prise (m) : la lever pour la dégager des autres est normal. Levée tout droit
// en DIRECT, elle va de 21 cm au plus de côté. Au delà, le mât la transporte.
const DEGAGER = { cote: 0.30, haut: 0.80 };
// Pas de vérification d'un trajet, par articulation : aucun obstacle ne passe entre deux poses vérifiées
const PAS_VERIF = { slew: 2, epaule: 1.5, tele: 0.03, poignet: 3, rot: 6, incl: 4 };
const TOL_PLAN = 0.02;     // tolérance de mesure sur un plan limite
const MAT_PORTAGE = 0.65;  // haut de la flèche au-dessus du centre de serrage, grappin pendant (pose de portage)
const MARGE_PLAN = 0.10;   // le planificateur porte la tige à 10 cm au moins sous la LIMITE SUPÉRIEURE
// Vérification fine du trajet retenu, par avance prudente : entre deux poses qui ont chacune d/2 d'air (d : chemin du repère
// le plus rapide entre elles), aucun contact n'est possible. Sinon on coupe en deux, jusqu'à 2 mm. PAS_FIN : premier découpage.
// Au milieu d'un tronçon, MARGE_SUIVI d'air en plus (le mât s'écarte un peu de sa ligne) ; près des bouts (PRES_BOUT), aucune.
const PAS_FIN = 0.04, MARGE_SUIVI = 0.006, PRES_BOUT = 0.06;
// Bras de levier de chaque articulation aux bouts d'une tige tenue (m par degré, ou par m pour le télescope) : pour mesurer
// en mètres l'écart du mât à la ligne vérifiée. Le mât doit rester à ECART_MAX de cette ligne (la moitié près des obstacles).
const LEVIER = { slew: 0.058, epaule: 0.052, tele: 1, poignet: 0.0166, rot: 0.0157, incl: 0.0157 };
const ECART_MAX = 0.02;

export class Systeme {
  constructor(rb, foreuse, bus) {
    this.rb = rb; this.foreuse = foreuse; this.bus = bus;
    this.temps = 0;
    this.hmiPret = false; this.tHmi = 0;
    this.distance = true;        // interrupteur « commande par l'opérateur » (4.1)
    this.auPanneau = false; this.auChassis = false; this.auLeviers = false;   // arrêts d'urgence câblés (2.4) ; celui de la télécommande : R.au
    // arrêt d'urgence défectueux (scénario 10) : 'tele', 'panneau', 'chassis' ou 'leviers'. Il s'enfonce, mais ne coupe rien.
    this.auDefaut = null;
    // codeur du mât en défaut (scénario 9, guide de dépannage p. 68) : 'slew', 'epaule', 'tele', 'poignet', 'rot' ou 'incl'
    this.codeurDefaut = null;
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
    this.tAvert = 0; this.groupe = null;   // avertisseur : temps restant, dernier groupe commandé ('mat' ou 'chenilles')
    this.attendDepart = false;   // après un réarmement : toutes les manettes doivent revenir au neutre
    this.batterie = 0.86; this.battAverti = false;
    this.courbe = 0;             // courbe des manettes choisie à l'IHM (8.4) : réglage de la machine, gardé d'un scénario à l'autre
    this.valves = valvesUsine(); // limite des consignes de valve (8.5), en % : réglage de la machine, lui aussi gardé
    // Connexion et étalonnage (7.1.5, 8.1, 8.2) : opérateur connecté, point zéro des codeurs, limites de pivotement,
    // limites neutralisées (seulement tant que l'écran d'étalonnage est affiché)
    this.connecte = false; this.zeros = zerosUsine(); this.butees = [...BUTEES_USINE]; this.neutralise = false;
    this.defauts = [];           // tableau des défauts de l'écran ALARMES (7.1.7) : { code, etat: 'actif' | 'inactif', h }
    this.historique = [];        // « Historique des défauts » : { code, h, efface }, le plus récent d'abord
    this.cmd = {}; this.vChen = { g: 0, d: 0 };   // dernières consignes : articulations (unités de VITESSES), chenilles (-1 à 1)
  }
  // bus.cle : la clé du message, pour le repère « quoi faire » (repere.js)
  toast(k, suffixe = '') { this.bus.toast(t(k) + suffixe); if (this.bus.cle) this.bus.cle(k); }
  // message avec sa prochaine étape 👉, retirée en dépannage (la solution se trouve avec le guide)
  toastAide(k) { const k0 = k; k = this.cleTactile(k); this.bus.toast(this.aideCachee ? t(k).split(' 👉')[0] : t(k)); if (this.bus.cle) this.bus.cle(k0); }
  // Au doigt, sans clavier : la consigne VEILLE ne cite pas les touches 2 et 3. this.tactile() (main.js) rend
  // 'doigt' (petit écran : modes dans le tiroir), 'tact' (écran tactile) ou null (souris, clavier).
  cleTactile(k) { const v = (k === 't_veille' || k === 'q_veille') && this.tactile ? this.tactile() : null; return v ? k + '_' + v : k; }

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
    this.traj = null; this.attendNeutre = false; this.attendDepart = false; this.tOuvre = 0; this.refusStabs = false; this.tAvert = 0; this.groupe = null;
    this.foreuseArretee = false; this.auPanneau = false; this.auChassis = false; this.auLeviers = false;
    this.derive = 0;        // mouvement inattendu du mât (scénario 6) : sens du pivotement que personne ne commande, 0 = aucun
    this.auDefaut = null;   // un arrêt d'urgence signalé défectueux est réparé par l'entretien avant le scénario suivant
    this.codeurDefaut = null;   // de même pour un codeur en défaut
    // chaque scénario commence sur une machine étalonnée, limites d'usine, personne connecté
    this.connecte = false; this.zeros = zerosUsine(); this.butees = [...BUTEES_USINE]; this.neutralise = false;
    this.fermerHistorique(null, true); this.defauts = [];   // tableau des défauts vidé ; l'historique est gardé, ses lignes fermées
    R.cle = true; R.incline = false;
    // une batterie faible est remplacée par celle du chargeur, dans le coffret de la télécommande (10.2)
    if (this.batterie < BATT_FAIBLE) { this.batterie = 1; this.battAverti = false; }
  }
  // Fin du réglage des points : le curseur de PTS AUTO revient sur la destination active, côté bac
  finReglage() { this.config = false; this.sel = Math.max(0, LISTE_POINTS.indexOf(this.destBac)); }
  get radioOk() { return this.distance && this.teleOn && this.appaire; }
  // un arrêt d'urgence défectueux, même enfoncé, laisse le circuit de sécurité fermé
  get auCable() { const d = this.auDefaut; return (this.auPanneau && d !== 'panneau') || (this.auChassis && d !== 'chassis') || (this.auLeviers && d !== 'leviers'); }
  get auActif() { return this.auCable || (this.distance && R.au && this.auDefaut !== 'tele'); }
  // RodBot sous tension et réarmé : un arrêt d'urgence doit l'arrêter (essai du scénario 10, manuel 13.2)
  get arme() { return this.hmiPret && this.securite && !this.arret && !this.auActif; }
  // Commandes de la télécommande traitées ? Pas tant qu'un défaut reste au tableau des ALARMES (7.1.7).
  get actif() { return this.hmiPret && this.radioOk && this.securite && this.demarrage <= 0 && !this.arret && !this.auActif && !this.defauts.length; }
  get hydrauliqueLocal() { return this.hmiPret && !this.distance && this.securite && !this.auCable && this.arret !== 'PROTECTION'; }

  // ---------- codeurs, connexion et étalonnage (7.1.5, 8.1, 8.2) ----------
  // Le contrôleur ne voit le mât que par ses codeurs. Un point zéro mal placé (codeur qui a glissé sur l'arbre, ou ZÉRO
  // appuyé loin de la butée) décale la lecture : points enregistrés, trajets, vue TRAJECTOIRE et limites de pivotement
  // sont comptés dans cette lecture, pas dans la position vraie (dépannage, p. 69).
  // Écart du codeur k : position lue moins position vraie (unités de l'articulation). Nul quand le point zéro est à sa butée.
  ecartCodeur(k) { const c = CODEUR[k]; return c && !c.mm ? ecartAngle(c.zero - this.zeros[k]) : 0; }
  // Lectures exactes : aucun écart, aucun codeur en défaut. Le contrôleur voit alors le mât où il est.
  get lectureExacte() { return !this.codeurDefaut && JOINTS.every(k => this.ecartCodeur(k) === 0); }
  // Articulations telles que le contrôleur les lit. Un codeur en défaut reste à sa dernière lecture (jGele).
  jLu() {
    const j = this.rb.j, l = {};
    for (const k of JOINTS) l[k] = (k === this.codeurDefaut ? this.jGele : j[k]) + this.ecartCodeur(k);
    return l;
  }
  // Pose vraie que le mât prend quand le contrôleur l'amène à la pose lue jl (trajet vers un point enregistré)
  vraiDe(jl) { const v = {}; for (const k of JOINTS) v[k] = jl[k] - this.ecartCodeur(k); return v; }
  // Lecture affichée par l'IHM (écrans de diagnostic et d'étalonnage) : degrés depuis le point zéro, ou mm
  lecture(k) { const c = CODEUR[k]; return lectureCodeur(c, this.rb.j[k], c.mm ? 0 : this.zeros[k]); }
  // Calcul fait sur la pose que le contrôleur lit : c'est le modèle du planificateur de trajectoire (PPU)
  avecPoseLue(f) {
    if (this.lectureExacte) return f();
    const rb = this.rb, vrai = rb.j;
    rb.j = this.jLu(); rb.appliquer();
    try { return f(); } finally { rb.j = vrai; rb.appliquer(); }
  }
  // Limites de pivotement (8.2) en position vraie, [min, max] ; null quand elles sont neutralisées, ou sans lecture de J1.
  // Le contrôleur les compare à la lecture de J1 comptée sans retour à 0 (le pivotement fait moins d'un tour) : J1 lu =
  // position vraie + écart du codeur (ecartCodeur). Même compte que le planificateur (horsButees) : ce que le bridage permet,
  // le planificateur l'accepte, et l'IHM le montre entre les deux limites.
  buteesSlew() {
    if (this.neutralise || this.codeurDefaut === 'slew') return null;
    const c = CODEUR.slew, z = c.zero - this.ecartCodeur('slew'), [a, b] = this.butees;
    return c.sens > 0 ? [z + a, z + b] : [z - b, z - a];
  }
  // Une pose lue (point enregistré) est-elle hors des limites de pivotement ?
  horsButees(jl) {
    if (this.neutralise || this.codeurDefaut === 'slew') return false;
    const c = CODEUR.slew, r = c.sens * (jl.slew - c.zero), [a, b] = this.butees;
    return r < a - 0.5 || r > b + 0.5;
  }
  // Connexion à l'IHM (7.1.5) : nom d'utilisateur et mot de passe de l'annexe A
  connexion(nom, mdp) {
    const ok = this.hmiPret && String(nom).trim().toLowerCase() === ADMIN.nom && String(mdp).trim() === ADMIN.mdp;
    if (ok) { this.connecte = true; this.bus.evt('connexion'); }
    return ok;
  }
  deconnexion() { this.connecte = false; this.neutralise = false; this.bus.evt('deconnexion'); }
  // Bouton ZÉRO (8.1) : la lecture de l'articulation passe à 0 là où elle est. Il faut être connecté.
  // Rend false si rien n'est fait. Un codeur en défaut ne se répare pas ainsi.
  zeroCodeur(k) {
    const c = CODEUR[k];
    if (!this.hmiPret || !this.connecte || !c || c.mm) return false;
    if (k === this.codeurDefaut) { this.toast('t_zero_defaut'); return false; }
    this.zeros[k] = this.rb.j[k];
    const loin = Math.abs(ecartAngle(this.rb.j[k] - c.zero)) > ZERO_TOL;
    this.bus.toast((loin ? '⚠️ ' : '') + t('et_' + k) + t(loin ? 't_zero_loin' : 't_zero_ok'));
    this.bus.evt('zero', { k, loin });
    return true;
  }
  // Limite de pivotement saisie à l'écran d'étalonnage (8.2) : 'min' ou 'max', en degrés.
  // Rend la clé de l'erreur, ou null si la valeur est gardée.
  reglerButee(quoi, v) {
    if (!this.connecte || !this.hmiPret) return 'etal_verrou';
    if (!Number.isFinite(v) || v < BUTEE_MIN || v > BUTEE_MAX) return 'etal_hors';
    const n = Math.round(v), b = [...this.butees];
    b[quoi === 'min' ? 0 : 1] = n;
    if (b[0] >= b[1]) return 'etal_ordre';
    this.butees = b; this.bus.evt('butees', [...b]);
    return null;
  }
  buteesUsine() { if (!this.connecte || !this.hmiPret) return; this.butees = [...BUTEES_USINE]; this.bus.evt('butees', [...this.butees]); }
  // NEUTRALISER LES LIMITES D'ARTICULATION (8.2) : le pivotement va jusqu'aux butées mécaniques.
  // L'IHM l'annule quand on quitte l'écran d'étalonnage.
  neutraliser(on) {
    if (on && (!this.connecte || !this.hmiPret)) return;
    if (this.neutralise === !!on) return;
    this.neutralise = !!on; this.bus.evt('neutralise', this.neutralise);
  }

  defautPoints() {
    // PLATEAU 1 : par défaut au dessus et au centre du bac (11.6.4.1.1), grappin pendant, tourné dans l'axe des tiges
    const c = new THREE.Vector3(CENTRE_BAC.x, CENTRE_BAC.y, 0); this.rb.racine.localToWorld(c);
    const p = this.rb.poseVers(c, 0, { rot: 90, incl: 0 });
    if (p) this.points.PLATEAU1 = { j: p, defaut: true };
  }

  // Arrêt d'urgence (2.4, 6.3) : le RodBot et la foreuse s'arrêtent. Source : tele, panneau, chassis, leviers, cle, radio.
  arretUrgence(source, message = 't_au_foreuse') {
    // En LOCAL, l'arrêt d'urgence de la télécommande éteint seulement la télécommande (6, 6.3, 10.1)
    if (source === 'tele' && !this.distance) { this.teleOn = false; this.appaire = false; this.toast('t_au_local'); return; }
    this.securite = false; this.traj = null; this.derive = 0;   // plus de pression : le mouvement inattendu s'arrête
    // L'aimant perd son alimentation (autocollant du panneau, page 14 ; évaluation des risques du fabricant, réf. 10.4) : une tige
    // qu'il tient seul tombe, une tige serrée par les mâchoires reste. Il revient avec un mode de travail, interrupteur resté en haut.
    // Ces sources ne parlent que de l'arrêt d'urgence : arrêt d'inclinaison, arrêt de protection et passage en LOCAL ne changent rien.
    if (this.rb.tenuePar === 'aimant') this.tigeAu = this.rb.tigeTenue;
    this.rb.aimantOn = false;
    if (source === 'tele' || source === 'cle' || source === 'batterie') { this.teleOn = false; this.appaire = false; }
    if (this.arret !== 'PROTECTION') this.arret = 'AU';
    this.foreuseArretee = true; this.toast(message);
    this.bus.evt('au', source);
  }

  evenements() {
    for (const e of R.evts.splice(0)) {
      switch (e.t) {
        case 'commencer':
          this.tCommencer = performance.now();   // le bouton s'enfonce, même si l'appui est refusé (télécommande 3D)
          if (this.batterie <= 0) { this.toast('t_batt_morte'); break; }
          if (!R.cle) { this.toast('t_cle'); break; }
          if (R.au) { this.toast('t_au_tire'); break; }
          if (R.incline) { this.toast('t_inclin_on'); break; }   // p. 67 : inclinée, la télécommande ne s'active pas
          if (!this.teleOn) { this.teleOn = true; this.bus.evt('tele_on'); }
          else if (!this.appaire) { this.appaire = true; this.bus.evt('appaire'); if (!this.distance) this.toastAide('t_local'); }
          break;
        case 'au': {
          // essai (scénario 10) : il compte en À DISTANCE, RodBot réarmé. En LOCAL, ce bouton éteint seulement la télécommande (6.3).
          // R.au est déjà enfoncé ici : l'état d'avant l'appui se lit sans lui.
          const arme = this.hmiPret && this.securite && !this.arret && !this.auCable && this.distance, effet = this.auDefaut !== 'tele';
          if (effet) this.arretUrgence('tele');
          this.bus.evt('au_appui', { quel: 'tele', arme, effet });
          break;
        }
        case 'au_reset': this.bus.evt('au_reset'); break;
        case 'cle':
          // 6.2 : retirer la clé coupe le lien radio. En À DISTANCE, la machine le traite comme un arrêt d'urgence (10.1).
          if (!R.cle && this.teleOn) {
            if (this.distance) this.arretUrgence('cle', 't_cle_retiree');
            else { this.teleOn = false; this.appaire = false; this.toast('t_cle_local'); }
          }
          break;
        case 'batterie': this.changerBatterie(); break;
        // l'inclinaison est un état, lu à chaque image dans pas()
        case 'gyro': if (this.hmiPret && this.radioOk) this.gyro = !this.gyro; break;
        case 'manette': this.toast('t_manette_ok'); break;
        case 'mode': this.choisirMode(e.mode); break;
        case 'config':
          if (!this.actif) break;
          this.mode = e.mode; this.config = true; this.traj = null; this.avertir(e.mode); this.toast('t_config'); this.bus.evt('config'); break;
      }
    }
  }
  choisirMode(m) {
    if (!this.actif) {
      if (this.radioOk && !this.distance) this.toastAide('t_local');
      // défaut au tableau des ALARMES : le mode n'est pas pris, l'apprenant apprend pourquoi (7.1.7)
      else if (this.radioOk && this.securite && !this.arret && !this.auActif && this.demarrage <= 0 && this.defauts.length) this.toast('t_defaut_effacer');
      return;
    }
    if (m === 'DEPLENT' && this.rb.mach < 0.95) { this.toast('t_ralenti_ferme'); this.bus.evt('ralenti_refuse'); return; } // 11.4.1
    // le manuel ne refuse le mode que mâchoires fermées ; une tige pendue à l'aimant seul n'est pourtant pas la pose de transport
    if (m === 'DEPLENT' && this.rb.tigeTenue) this.toast('t_ralenti_tige');
    // rouler avec le mât levé met le scénario « À reprendre » : on le dit avant le premier geste
    else if (m === 'DEPLENT' && this.matLeve) this.toast('t_ralenti_leve');
    if (this.config) { this.finReglage(); this.toast('t_config_fin'); }
    this.mode = m; this.traj = null; this.butee = null; this.avertir(m); this.bus.evt('mode', m);
    if (m === 'VEILLE') this.toastAide('t_veille');
  }

  // L'avertisseur sonne au passage entre le mât et les chenilles, dans les deux sens (évaluation des risques, réf. 4.10), aussi en passant par
  // STABS ou VEILLE. Pas entre DIRECT et LINÉAIRE : c'est toujours le mât.
  avertir(m) {
    const g = m === 'DEPLENT' ? 'chenilles' : m === 'DIRECT' || m === 'LINEAIRE' ? 'mat' : null;
    if (!g) return;
    if (this.groupe && g !== this.groupe) this.tAvert = AVERT;
    this.groupe = g;
  }

  // Changer la batterie de la télécommande (10.1). La bonne façon : panneau en LOCAL, télécommande éteinte (son arrêt
  // d'urgence), batterie chargée, télécommande rallumée, liaison radio vérifiée à l'IHM, retour À DISTANCE et réarmement.
  // La batterie retirée va au chargeur du coffret (10.2).
  changerBatterie() {
    const allumee = this.teleOn, distance = this.distance;
    if (allumee) {
      // télécommande allumée : retirer la batterie coupe la radio. En À DISTANCE, c'est un arrêt d'urgence (10.1).
      if (distance) { this.arretUrgence('batterie', 't_batt_retiree'); this.bus.faute('f_batt_au'); }
      else { this.teleOn = false; this.appaire = false; }
    }
    this.batterie = 1; this.battAverti = false;
    this.toast('t_batt_neuve');
    this.bus.evt('batterie', { allumee, distance });
  }
  // Batterie à plat : la télécommande s'éteint. En À DISTANCE, la machine le traite comme un arrêt d'urgence (10.1).
  battVide() {
    if (this.distance) { this.arretUrgence('batterie', 't_batt_vide'); this.bus.faute('f_batt_vide'); }
    else { this.teleOn = false; this.appaire = false; this.toast('t_batt_vide_local'); }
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
    // l'IHM démarre (11.2, environ 30 s) : on le dit au lieu de ne rien faire
    if (!this.hmiPret) { this.bus.toast(t('t_rearm_hmi').replace('{n}', Math.max(1, Math.ceil(HMI_DEMARRAGE - this.tHmi)))); return; }
    if (this.auActif) { this.toast('t_au_tire'); return; }
    if (this.arret === 'PROTECTION') { if (this.distance) { this.toast('t_protection_fin'); return; } this.arret = null; }
    if (this.distance) {
      // 11.2 : en À DISTANCE, le réarmement exige la télécommande allumée et appairée ; sinon l'arrêt reste affiché
      if (!this.teleOn || !this.appaire) { this.toast('t_rearm_tele'); return; }
      this.demarrage = 2.5; this.mode = 'VEILLE'; this.finReglage();
      // au démarrage, aucune commande n'est permise tant que toutes les manettes ne sont pas au neutre (évaluation des risques, réf. 2.3 et 4.11)
      this.attendDepart = true;
    }
    if (this.arret === 'AU') this.arret = null;
    this.securite = true; this.foreuseArretee = false;
    // au redémarrage, le système ne sait pas si une tige est dans le grappin (évaluation des risques, réf. 4.9 ; leçon 5.2) : l'opérateur regarde
    if (this.rb.tigeTenue) this.toast('t_rearm_tige');
    this.bus.evt('rearm');
  }
  // Boutons d'arrêt d'urgence câblés (2.4) : panneau, chassis ou leviers
  auBouton(quel) {
    const k = quel === 'panneau' ? 'auPanneau' : quel === 'leviers' ? 'auLeviers' : 'auChassis';
    const arme = this.arme;
    this[k] = !this[k];
    if (!this[k]) return;
    // défectueux (scénario 10) : le bouton reste enfoncé, mais le RodBot et la foreuse continuent
    const effet = this.auDefaut !== quel;
    if (effet) this.arretUrgence(quel);
    this.bus.evt('au_appui', { quel, arme, effet });
  }
  // Leviers manuels (11.4) : en À DISTANCE = erreur de valve, arrêt de protection et défaut au tableau des ALARMES (7.1.7)
  levier(k, s) {
    if (this.distance) {
      if (this.hmiPret && this.securite && this.arret !== 'PROTECTION') {
        this.arret = 'PROTECTION'; this.traj = null; this.toast('t_manuel_remote'); this.bus.faute('f_protection');
        this.ajouterDefaut('107RBFC');
      }
      return false;
    }
    return this.hydrauliqueLocal;
  }

  // ---------- défauts du système (écran ALARMES, 7.1.7) ----------
  // La cause est-elle toujours là ? 107RBFC : tant que l'arrêt de protection n'est pas levé (LOCAL, puis réarmement).
  causeActive(code) { return code === '107RBFC' && this.arret === 'PROTECTION'; }
  // Un défaut entre au tableau avec l'heure. Le même code n'y est qu'une fois : il redevient actif, à l'heure nouvelle.
  ajouterDefaut(code) {
    const h = horodatage();
    const d = this.defauts.find(x => x.code === code);
    if (d) { d.etat = 'actif'; d.h = h; } else this.defauts.unshift({ code, etat: 'actif', h });
    this.historique.unshift({ code, h, efface: null });
    if (this.historique.length > 30) this.historique.length = 30;
    this.bus.evt('defaut', code);
  }
  // Le défaut quitte le tableau : toutes ses lignes de l'historique encore « au tableau » se ferment (un même code peut s'y
  // trouver plusieurs fois : une ligne par déclenchement). code null : tous les codes ; retire : vidé au changement de scénario.
  fermerHistorique(code, retire = false) {
    const h = horodatage();
    for (const x of this.historique) if (!x.efface && (code === null || x.code === code)) { x.efface = h; if (retire) x.retire = true; }
  }
  // Cause réglée : le défaut reste au tableau, inactif, en attente de confirmation (« Waiting for confirmation », p. 28)
  majDefauts() { for (const d of this.defauts) if (d.etat === 'actif' && !this.causeActive(d.code)) d.etat = 'inactif'; }
  // « Effacer le défaut » (7.1.7) : la ligne choisie quitte le tableau. Refusé tant que la cause est là.
  effacerDefaut(code) {
    const d = this.defauts.find(x => x.code === code);
    if (!d) return false;
    if (this.causeActive(code)) { this.toast('t_defaut_actif'); return false; }
    this.defauts = this.defauts.filter(x => x !== d);
    this.fermerHistorique(code);
    this.toast(this.defauts.length ? 't_defaut_efface' : 't_defauts_vides');
    this.bus.evt('defaut_efface', code);
    return true;
  }

  // Toutes les manettes au neutre ?
  neutre() { const a = R.js1, b = R.js3; return !a.x && !a.y && !a.tw && !b.x && !b.y && !b.tw && !R.js2; }
  // Un geste ignoré est expliqué à l'apprenant, au plus une fois toutes les 4 s
  aideGeste(k, texte) {
    const a = R.js1, b = R.js3;
    const geste = Math.abs(a.x) + Math.abs(a.y) + Math.abs(a.tw) + Math.abs(b.x) + Math.abs(b.y) + Math.abs(b.tw) + Math.abs(R.js2);
    if (geste > 0.6 && this.temps - (this.tIgnore || -9) > 4) { this.tIgnore = this.temps; this.bus.toast(texte || t(k)); }
  }
  // Le message de blocage, paramètres remplis
  // L'IHM qui démarre encore est dite en plus, entre parenthèses, quand la télécommande est à préparer.
  messageBlocage(b = this.blocage()) {
    if (!b) return null;
    const m = t(this.cleTactile(b.k)).replace(/\{(\w+)\}/g, (_, x) => b.p[x]);
    return b.hmi ? m + ' ' + t('q_hmi_encore').replace('{n}', b.p.n) : m;
  }
  // Geste ignoré : la cause et la prochaine étape
  // En dépannage (aideCachee), seuls les messages d'avant la 1.156.0 restent, sans la solution : la cause se trouve avec le guide.
  aideBlocage() {
    const b = this.blocage(); if (!b) return;
    if (!this.aideCachee) { this.aideGeste(null, this.messageBlocage(b)); return; }
    const k = { q_local: 't_local', q_demarrage: 'e_demarrage', q_defaut: 't_defaut_effacer', q_veille: 't_veille' }[b.k];
    if (k && (b.k !== 'q_local' || this.teleOn)) this.aideGeste(null, t(k).split(' 👉')[0]);
  }
  // Pourquoi la machine ne bouge pas, et quoi faire (bouton 🆘 Que faire ? et gestes ignorés).
  // Rend une clé de message (cause + 👉 prochaine étape) et ses paramètres, ou null si rien ne bloque.
  blocage() {
    if (this.opDansZone) return { k: 'q_op_zone' };   // l'opérateur est dans la zone du mât (main.js, surveillerPlace) : il s'éloigne d'abord
    const ou = this.auPanneau ? 'q_ou_panneau' : this.auChassis ? 'q_ou_chassis' : this.auLeviers ? 'q_ou_leviers' : 'q_ou_tele';
    if (!this.hmiPret) {
      // l'IHM démarre : la télécommande se prépare pendant ce temps (11.2). Attendre n'est conseillé que s'il ne reste rien d'autre.
      const n = Math.max(1, Math.ceil(HMI_DEMARRAGE - this.tHmi));
      const prep = this.batterie <= 0 ? 'q_batt' : !R.cle ? 'q_cle' : R.au ? 'q_au_tele' : R.incline && !this.appaire ? 'q_inclin_on' : !this.teleOn ? 'q_allumer' : !this.appaire ? 'q_appairer' : null;
      return prep ? { k: prep, p: { n }, hmi: true } : { k: 'q_hmi', p: { n } };
    }
    if (this.auCable) return { k: 'q_au', p: { ou: t(ou) } };
    if (!this.distance) return { k: this.teleOn && this.appaire ? 'q_local' : 'q_local_tele' };
    if (!this.teleOn) {
      if (this.batterie <= 0) return { k: 'q_batt' };
      if (!R.cle) return { k: 'q_cle' };
      if (R.au) return { k: 'q_au_tele' };
      if (R.incline) return { k: 'q_inclin_on' };
      return { k: 'q_allumer' };
    }
    if (!this.appaire) return { k: R.incline ? 'q_inclin_on' : 'q_appairer' };   // inclinée, elle refuse aussi le 2e COMMENCER
    if (this.auActif) return { k: 'q_au', p: { ou: t('q_ou_tele') } };
    if (this.arret === 'INCLIN') return { k: 'q_inclin' };
    if (this.arret === 'PROTECTION') return { k: 'q_protection' };
    if (!this.securite || this.arret) return { k: 'q_rearmer' };
    if (this.demarrage > 0) return { k: 'q_demarrage' };
    if (this.derive) return { k: 'q_inattendu' };   // le mât bouge sans commande (page 45) : avant toute autre cause
    if (this.defauts.length) return { k: 'q_defaut' };
    if (this.mode === 'VEILLE') return { k: 'q_veille' };
    if (this.attendDepart) return { k: 'q_depart' };
    if (this.attendNeutre) return { k: 'q_neutre' };
    if (this.config) return { k: 'q_reglage' };
    if (this.codeurDefaut && this.mode === 'LINEAIRE') return { k: 'q_codeur' };
    // la tige ou le grappin bute sur quelque chose, ou les mâchoires sur une tige voisine : le mât ne passe pas.
    // Le grappin posé sur les tiges ou la tige posée au fond du bac (prise, rangement) sont des appuis normaux.
    // Conduites ou toit : l'obstacle est au-dessus, on descend.
    if (this.rb.touche === 'f_services' || this.rb.touche === 'f_toit') return { k: 'q_contact_haut' };
    if ((this.rb.contact === 'c_griffes' || this.rb.contact === 'c_tiges') && this.autourLivree) return { k: 'q_contact_degage' };
    if (this.rb.coince || this.rb.touche || this.rb.contact === 'c_griffes') return { k: 'q_contact' };
    // butée d'une articulation en mode LINÉAIRE (mémorisée par manuel())
    if (this.mode === 'LINEAIRE' && this.butee) return { k: { tele: 'q_butee_tele', tele_max: 'q_butee_tele_max', levage: 'q_butee_levage' }[this.butee] };
    // livraison (scénarios 2, 3 et 6) : grappin vide, une tige hors du bac. Le même geste que le message donné quand elle s'y est posée :
    // posée en douceur, on la reprend ; hors de portée ou échappée de haut, on en prend une autre.
    const dehors = this.livraison && !this.rb.tigeTenue ? this.rb.tiges.filter(x => x.etat === 'sol' || (x.etat === 'pose' && x.dehors === 'posee')) : [];
    if (dehors.length) return { k: dehors.some(x => x.dehors === 'posee') ? 'q_tige_posee' : dehors.some(x => x.dehors === 'loin') ? 'q_tige_loin' : 'q_tige_sol' };
    return null;
  }
  // Un stabilisateur porte au sol quand son vérin est sorti à fond
  get stabsAuSol() { return this.rb.verins.some(x => x > STAB_SOL); }

  // ---------- image par image ----------
  pas(dt, levierCmd) {
    this.temps += dt;
    if (!this.hmiPret) { this.tHmi += dt; if (this.tHmi >= HMI_DEMARRAGE) this.hmiPret = true; }
    // batterie de la télécommande (10.1) : elle se vide quand la télécommande est allumée ; un avertissement sous 10 %
    if (this.teleOn) {
      this.batterie = Math.max(0, this.batterie - dt / AUTONOMIE_BATT);
      if (this.batterie < BATT_FAIBLE && !this.battAverti) { this.battAverti = true; this.toast('t_batt_faible'); this.bus.evt('batt_faible'); }
      if (this.batterie <= 0) this.battVide();
    }
    // interrupteur d'inclinaison (6.5) : un état, lu à chaque image. Il ne remplace jamais un arrêt d'urgence ni un arrêt de protection.
    if (R.incline && this.radioOk && this.securite && !this.arret && !this.auActif) { this.arret = 'INCLIN'; this.traj = null; this.bus.evt('inclin'); }
    this.evenements();
    this.majDefauts();
    if (this.demarrage > 0) { this.demarrage -= dt; if (this.demarrage <= 0) this.bus.evt('veille'); }
    // télécommande remise à plat, manettes au neutre : retour automatique en veille. Seul l'arrêt d'inclinaison est levé.
    if (this.arret === 'INCLIN' && !R.incline && this.neutre()) { this.arret = null; this.mode = 'VEILLE'; this.finReglage(); this.toast('t_inclin_fin'); this.bus.evt('inclin_fin'); }
    // le gyrophare est commandé par radio : sans lien avec la télécommande, il s'éteint
    if (!this.hmiPret || !this.radioOk) this.gyro = false;
    const rb = this.rb;
    const f = R.vitesse === 'haut' ? 1 : 0.5;     // lièvre / tortue (6.4) : articulations en DIRECT, LINÉAIRE et TRAJECTOIRE seulement
    const cmd = {}; let vg = 0, vd = 0;
    if (this.attendDepart && this.neutre()) this.attendDepart = false;
    if (this.actif) {
      // klaxon, gyrophare, points de trajectoire (fronts)
      if (R.klaxon === 'bas' && this.klaxonPrec !== 'bas') this.gyro = !this.gyro;
      this.klaxonActif = R.klaxon === 'haut' || this.tAvert > 0;
      this.tAvert = Math.max(0, this.tAvert - dt);
      if (this.config) {
        if (R.pts && R.pts !== this.ptsPrec) this.sel = (this.sel + (R.pts === 'haut' ? -1 : 1) + LISTE_POINTS.length) % LISTE_POINTS.length;
        if (R.enr && R.enr !== this.enrPrec) this.enregistrer(R.enr === 'haut');
      } else if (R.pts && R.pts !== this.ptsPrec) this.choisirDestination(R.pts === 'haut' ? -1 : 1);
      const m = this.mode;
      if (this.attendDepart && m !== 'VEILLE') { rb.vVerins = [0, 0, 0, 0]; this.aideGeste('t_depart'); }
      else if (m === 'DIRECT' || m === 'LINEAIRE') {
        // après un trajet (fini, arrêté ou refusé), la manette droite doit revenir au neutre avant toute autre commande du mât
        if (this.attendNeutre && Math.abs(R.js3.x) < 0.15 && Math.abs(R.js3.y) < 0.15 && !R.js3.tw) this.attendNeutre = false;
        if (this.attendNeutre) { if (this.temps - this.tNeutre > 2) this.aideGeste('t_neutre'); }   // ni commande manuelle ni nouveau trajet
        // réglage des points ouvert : TRAJ ne lance aucun trajet et le mât reste immobile. Un message dit comment fermer le réglage.
        else if (R.traj && this.config) this.aideGeste('t_traj_reglage');
        // un codeur en défaut (guide de dépannage, p. 68) : le RodBot ne marche ni en LINÉAIRE ni en TRAJECTOIRE. DIRECT marche.
        else if (this.codeurDefaut && (m === 'LINEAIRE' || this.traj || (R.traj && Math.abs(R.js3.x) > 0.5))) { this.traj = null; this.aideGeste('t_codeur_rien'); }
        else if (this.traj || (R.traj && Math.abs(R.js3.x) > 0.5)) this.trajectoire(dt, cmd, f);
        else this.manuel(m, cmd, f);
        this.grappin(dt);
      } else if (m === 'DEPLENT') {
        const v = V_RALENTI; // Le lièvre et la tortue ne changent pas les chenilles (6.4).
        vg = (R.js1.y + R.js2) * v; vd = (R.js3.y + R.js2) * v;
        vg += R.js3.tw * 0.18; vd -= R.js3.tw * 0.18;
        // limite de la valve des chenilles (8.5)
        const lim = this.valves.chenilles / 100;
        vg = Math.max(-v, Math.min(v, vg)) * lim; vd = Math.max(-v, Math.min(v, vd)) * lim;
        if (!vg && !vd) this.refusStabs = false;
        else if (this.stabsAuSol) {
          // le manuel ne décrit aucun verrou : la machine ne peut simplement pas avancer sur ses stabilisateurs
          if (!this.refusStabs) { this.refusStabs = true; this.toast('t_stabs_sol'); this.bus.faute('f_stabs_sol'); }
          vg = vd = 0;
        }
      } else if (m === 'STABS') {
        // tableau « stabilisateurs » du manuel (anglais p. 22, français p. 23). Vérins : AVG, AVD, ARG, ARD ; positif = le vérin sort.
        // JS1 avant = avant droit monte ; JS1 gauche = avant gauche monte ; JS3 avant = les deux arrière montent ; JS2 haut = tous montent.
        const avd = -R.js1.y - R.js2, avg = R.js1.x - R.js2, ar = -R.js3.y - R.js2, lim = this.valves.stabs / 100;   // limite de valve (8.5)
        rb.vVerins = [avg, avd, ar, ar].map(x => Math.max(-1, Math.min(1, x)) * lim);
      } else this.aideBlocage();   // VEILLE : aucune commande n'est traitée (11.5). Le message dit quel mode choisir.
      if (m !== 'STABS') rb.vVerins = [0, 0, 0, 0];
      if (m !== 'DEPLENT') this.refusStabs = false;
      if (m !== 'DIRECT' && m !== 'LINEAIRE') this.attendNeutre = false;
      // électroaimant (6.7) : l'interrupteur agit dès que les commandes sont traitées. Sinon l'aimant garde son état.
      if (m !== 'VEILLE') rb.aimantOn = R.aimant === 'haut';
    } else {
      rb.vVerins = [0, 0, 0, 0]; this.traj = null; this.attendNeutre = false; this.refusStabs = false; this.klaxonActif = false; this.tAvert = 0;
      // gestes ignorés : on aide l'apprenant à comprendre pourquoi
      // (en LOCAL, seulement si la télécommande est allumée : les leviers du panneau commandent alors la machine)
      if (this.distance || this.teleOn) this.aideBlocage();
      if (this.hydrauliqueLocal && levierCmd) Object.assign(cmd, levierCmd.j);
      // levier du grappin (LOCAL) : les mâchoires bougent tant qu'il est tenu. Sans pression, elles restent où elles sont.
      rb.machCible = this.hydrauliqueLocal && levierCmd && levierCmd.mach ? (levierCmd.mach > 0 ? 1 : 0) : rb.mach;
    }
    this.klaxonPrec = R.klaxon; this.ptsPrec = R.pts; this.enrPrec = R.enr;
    // consignes du pas, pour l'écran de diagnostic des valves (position des tiroirs)
    this.cmd = cmd; this.vChen.g = vg / V_RALENTI; this.vChen.d = vd / V_RALENTI;
    // mouvement inattendu (pages 45 et 58) : le mât pivote lentement sans commande, dans tous les modes. Changer de mode ou
    // passer en VEILLE n'y fait rien : seul l'arrêt d'urgence l'arrête. Un contact pendant ce mouvement n'est pas la faute de l'opérateur.
    const subi = !!this.derive && this.actif;
    if (subi) cmd.slew = (cmd.slew || 0) + this.derive * VITESSES.slew * DERIVE;
    // mouvements
    const touche = rb.pas(dt, cmd, this), faute = subi ? null : touche;
    // limite de pivotement atteinte (8.2) : le pivotement s'arrête (message au plus toutes les 4 s). Les limites d'usine sont les butées de la
    // machine : rien à régler, on revient dans l'autre sens. L'écran de réglage est cité pour une limite resserrée, et en dépannage (scénario 9).
    const serree = this.aideCachee || this.butees[0] > BUTEES_USINE[0] || this.butees[1] < BUTEES_USINE[1];
    if (rb.buteeLog && this.temps - (this.tButeeSlew || -9) > 4) { this.tButeeSlew = this.temps; this.toast(serree ? 't_butee_slew' : 't_fin_slew'); this.bus.evt('butee_slew', rb.buteeLog); }
    const roule = rb.rouler(dt, vg, vd);
    this.evenementsMachine();
    if (roule && !this.dejaDeplace && (Math.abs(vg) + Math.abs(vd)) > 0.02) {
      this.dejaDeplace = true;
      // 11.6.4.4 : en mode ralenti, si la machine se déplace, tous les points sont supprimés sauf PLATEAU 1
      // le message n'est donné que s'il y avait d'autres points à effacer
      const p1 = this.points.PLATEAU1, autres = Object.keys(this.points).some(n => n !== 'PLATEAU1');
      this.points = p1 ? { PLATEAU1: p1 } : {}; this.destBac = 'PLATEAU1'; this.destForeuse = 'FOREUSE'; if (autres) this.toast('t_points_effaces');
      if (!this.enPoseTransport()) this.faute('f_pose', this.matLeve ? 'leve' : null);
      this.bus.evt('deplacement');
    }
    // chaque départ est regardé, aussi quand le mât a bougé pendant que les chenilles finissaient de ralentir (3 s)
    if (!roule || this.mode !== 'DEPLENT') this.dejaDeplace = false;
    this.roule = roule;
    if (faute) {
      this.fauteContact1(faute);
      // la pièce touchée, et le geste qui l'évite (au plus toutes les 4 s)
      // grappin vide : le conseil parle du grappin, jamais d'une tige
      const vide = 't_touche_' + (faute === 'f_foreuse' ? 'foreuse' : rb.pieceFaute) + '_vide';
      if (!rb.tigeTenue && TOUCHE_VIDE.includes(vide) && this.temps - (this.tPiece || -9) > 4) { this.tPiece = this.temps; this.toast(vide); }
      if (faute === 'f_machine' && rb.pieceFaute && this.temps - (this.tPiece || -9) > 4) { this.tPiece = this.temps; this.toast('t_touche_' + rb.pieceFaute); }
      else if (faute === 'f_foreuse' && this.temps - (this.tPiece || -9) > 4) { this.tPiece = this.temps; this.toast('t_touche_foreuse'); }
    }
    // contact fini : 0,5 s (temps simulé) sans faute de contact, mât dégagé
    if (rb.coince) this.tFauteContact = this.temps;
    if (this.fauteContact && this.temps - this.tFauteContact >= 0.5) this.fauteContact = null;
    this.surveillerAimant();
    return faute;
  }

  // Tige tenue par l'aimant seul : un arrêt d'urgence la laisse tomber. « S'assurer que la pince est fermée avant de déplacer une
  // charge » (autocollant du panneau, page 14). On le dit dès que le mât l'emporte, au plus toutes les 6 s ; le bilan le rappelle,
  // sans point en moins. Rien quand les mâchoires se ferment. Sur les chenilles, la tige est à ranger : un autre message le dit.
  surveillerAimant() {
    const rb = this.rb, tige = rb.tenuePar === 'aimant' && !this.roule ? rb.tigeTenue : null;
    if (!tige) { this.priseAimant = null; return; }
    const c = rb.centreTige(tige.obj, new THREE.Vector3()), p = this.priseAimant;
    if (!p || p.tige !== tige) { this.priseAimant = { tige, c }; return; }
    if (!rb.enMouvement || rb.machCible < rb.mach || this.derive || this.temps - (this.tAimantSeul ?? -9) < 6) return;
    if (Math.hypot(c.x - p.c.x, c.z - p.c.z) < DEGAGER.cote && Math.abs(c.y - p.c.y) < DEGAGER.haut) return;
    this.tAimantSeul = this.temps; this.toast('t_aimant_seul'); this.bus.evt('aimant_seul');
  }

  // Une faute et sa cause : le bilan donne le conseil qui va avec cette cause (CONSEILS, scenarios.js)
  faute(code, cause = null) { this.cause = cause; this.bus.faute(code); this.cause = null; }
  // Une collision compte une faute par contact : tant que la pièce pousse, la même faute n'est pas recomptée à chaque pas
  fauteContact1(code) {
    this.tFauteContact = this.temps;
    if (code === this.fauteContact) return;
    this.fauteContact = code; this.faute(code, this.causeContact(code));
  }
  // Ce qui a mené au contact : la machine roulait, le mât suivait un trajet, la pièce du RodBot touchée, le grappin vide,
  // une tige à reprendre au sol. Le même code de faute demande alors un autre geste.
  causeContact(code) {
    const rb = this.rb;
    if (this.mode === 'DEPLENT') return 'route';
    if (code === 'f_machine') return rb.pieceFaute;
    if (this.traj) return 'traj';
    if (rb.tigeTenue) return code === 'f_sol' && rb.tigeTenue.repos ? 'ramasser' : null;
    return code === 'f_foreuse' ? 'vide' : code === 'f_sol' && rb.tiges.some(x => x.etat === 'sol') ? 'ramasser' : null;
  }

  // « Levage : abaissé au maximum » (11.4.1, page 52), à 5° près : la pose de transport et la faute « mât levé » lisent la même limite
  get matLeve() { return this.rb.j.epaule >= POSE_TRANSPORT.epaule + 5; }
  // sansTige : la pose du mât seule, pour dire à l'opérateur que seule la tige est de trop
  enPoseTransport(sansTige) {
    const j = this.rb.j;
    // 11.4.1 (page 52) : pivot droit, mât en bas, télescope rentré, grappin pendant, ouvert et vide
    if (this.rb.tigeTenue && !sansTige) return false;
    return Math.abs(j.slew) < 8 && !this.matLeve && j.tele < 0.03 && Math.abs(this.rb.assiette) < 12 && this.rb.mach > 0.95;
  }

  // Vitesse maximale d'une articulation, limite de valve comprise (8.5). Elle vaut dans tous les modes du mât.
  vMaxValve(k) { return VITESSES[k] * Math.max(0.01, this.valves[k] / 100); }
  manuel(m, cmd, f) {
    const V = VITESSES;
    // courbe choisie à l'IHM (8.4), appliquée à chaque axe des deux manettes
    const c = v => courbeManette(v, this.courbe);
    const x1 = c(R.js1.x), y1 = c(R.js1.y), t1 = c(R.js1.tw), x3 = c(R.js3.x), y3 = c(R.js3.y), t3 = c(R.js3.tw);
    cmd.slew = -x1 * V.slew * f;
    cmd.incl = t1 * V.incl * f;
    cmd.rot = t3 * V.rot * f;
    cmd.poignet = -y3 * V.poignet * f;
    if (m === 'DIRECT') {
      // JS1 avant = levage vers le BAS, arrière = vers le HAUT : étiquettes de la télécommande réelle et manuel anglais p. 21.
      // Le tableau français de la page 22 est inversé pour le levage.
      cmd.epaule = -y1 * V.epaule * f;
      cmd.tele = x3 * V.tele * f;
      // limite des consignes de valve (8.5) : débit maximal de chaque articulation
      for (const k of JOINTS) cmd[k] *= this.valves[k] / 100;
    } else {
      // LINÉAIRE (11.6.3) : JS1 avant = BAS, arrière = HAUT ; JS3 gauche = INTÉRIEUR, droite = EXTÉRIEUR
      const vy = -y1 * 0.22 * f, vr = x3 * 0.22 * f;
      // le contrôleur calcule le mouvement en ligne droite sur la pose qu'il lit (codeurs)
      const k = this.avecPoseLue(() => this.rb.ikVitesse(vr, vy));
      // ne pas dépasser les vitesses des articulations, limites de valve comprises (8.5). Un même facteur pour le levage
      // et le télescope garde la ligne droite.
      const lv = this.valves.epaule / 100, lt = this.valves.tele / 100;
      let s = 1;
      s = Math.min(s, V.epaule * f * lv / Math.max(1e-6, Math.abs(k.epaule)), V.tele * f * lt / Math.max(1e-6, Math.abs(k.tele)));
      for (const a of ['slew', 'incl', 'rot', 'poignet']) cmd[a] *= this.valves[a] / 100;
      cmd.epaule = k.epaule * s; cmd.tele = k.tele * s;
      // si une articulation est en butée, le mouvement linéaire s'arrête ; le message dit laquelle
      const j = this.rb.j;
      const butTele = (j.tele <= LIMITES.tele[0] + 1e-4 && cmd.tele < 0) || (j.tele >= LIMITES.tele[1] - 1e-4 && cmd.tele > 0);
      const butLevage = (j.epaule <= LIMITES.epaule[0] + 1e-3 && cmd.epaule < 0) || (j.epaule >= LIMITES.epaule[1] - 1e-3 && cmd.epaule > 0);
      if (butTele || butLevage) {
        cmd.epaule = 0; cmd.tele = 0;
        // gardée pour 🆘 jusqu'au prochain mouvement en ligne droite réussi
        this.butee = !butTele ? 'levage' : j.tele <= LIMITES.tele[0] + 1e-4 ? 'tele' : 'tele_max';
        if (this.temps - (this.tButee || -9) > 4) { this.tButee = this.temps; this.toast(this.butee === 'levage' ? 't_butee_levage' : this.butee === 'tele' ? 't_butee_tele' : 't_butee_tele_max'); }
      } else if (Math.abs(cmd.epaule) + Math.abs(cmd.tele) > 1e-6) this.butee = null;
      cmd.poignet -= cmd.epaule; // garder l'assiette du grappin
    }
  }

  // Grappin (11.6.1) : fermer = PINCE + levier vers le bas ; ouvrir = PINCE + levier vers le haut tenus 1 s.
  // La machine fait le reste (machine.js) : l'aimant colle la tige, les mâchoires la serrent, la tige part quand plus rien ne la tient.
  grappin(dt) {
    const rb = this.rb;
    // au doigt : deux doigts, comme sur la vraie télécommande (PINCE tenu, levier poussé)
    if (Math.abs(R.js2) > 0.5 && !R.pince && this.temps - this.fautePince > 4) { this.fautePince = this.temps; this.toast(R.tactile ? 't_pince_doigt' : 't_pince_vert'); }
    if (R.pince && R.js2 < -0.5) rb.machCible = 0;
    if (R.pince && R.js2 > 0.5) { this.tOuvre += dt; if (this.tOuvre >= 1) rb.machCible = 1; }
    else { if (this.tOuvre > 0.05 && this.tOuvre < 1 && rb.machCible === 0) this.toast('t_ouvrir_1s'); this.tOuvre = 0; }
  }
  // Tige que la tête de la foreuse présente (scénario 7), si le grappin vide est à moins de d (m) de son centre ; sinon null
  offertePres(d = 1) {
    const rb = this.rb, o = rb.tigeTenue ? null : rb.tiges.find(x => x.etat === 'foreuse' && x.offerte);
    return o && rb.centreTige(o.obj).distanceTo(rb.pointSerrage(new THREE.Vector3())) < d ? o : null;
  }
  // Ce que la machine a fait pendant le pas : saisie, serrage, relâche, chute, mâchoires bloquées, appui, collision du châssis
  evenementsMachine() {
    for (const e of this.rb.evts.splice(0)) {
      switch (e.t) {
        case 'saisie':
          // remontée : les mâchoires serrent la tige que la tête tient encore ; l'opérateur ne doit plus bouger
          this.toast(e.par === 'aimant' ? 't_saisie_aimant' : e.deForeuse ? 't_saisie_r' : 't_saisie');
          if (Math.abs(e.decal) > CENTRE_TIGE) this.toast('t_hors_centre');
          if (e.deBac) this.orienterPlateau();
          this.bus.evt('saisie', e); break;
        case 'serree':
          this.toast(e.tige && e.tige.offerte ? 't_saisie_r' : 't_serree'); this.bus.evt('serree', e); break;
        case 'relache':
          if (e.ou === 'foreuse') this.toast('t_livree'); else if (e.ou === 'bac') this.toast('t_rangee'); else if (e.ou === 'tete') this.toast('t_tete_garde');
          if (e.ou !== 'chute') this.tigeAu = null;
          this.bus.evt('relache', e.ou);
          if (e.ou === 'bac') this.bus.evt('rangee', e.tige);
          break;
        case 'pose': {
          // tige lâchée : échappée si elle tombe de 15 cm ou plus. Posée en douceur : rangée dans le bac, sinon posée hors du bac.
          const loin = e.ou !== 'bac' && !this.rb.aPortee(e.tige), au = e.tige === this.tigeAu; this.tigeAu = null;
          // cause, pour le bilan : l'arrêt d'urgence ou l'interrupteur a coupé l'aimant, mâchoires ouvertes. Sinon, le grappin s'est ouvert.
          if (e.chute >= 0.15) this.faute('f_chute', au ? 'au' : e.tige.lachee === 'aimant' ? 'aimant' : null);
          else if (e.ou === 'bac') this.toast('t_rangee');
          else if (e.surTiges) this.toast('t_posee_tiges');
          else { if (!loin) this.toast('t_posee'); this.bus.faute('f_tige_posee'); }
          e.tige.dehors = e.chute >= 0.15 ? 'echappee' : loin ? 'loin' : 'posee';   // pour 🆘, tant qu'elle n'est pas reprise
          if (au && (e.chute >= 0.15 || e.ou !== 'bac')) this.toast('t_au_aimant');
          // hors de portée du grappin : on ne demande pas de la reprendre, et la remontée (scénario 7) ne l'attend plus
          if (loin) { this.toast('t_hors_portee'); if (e.tige.remontee) { e.tige.remontee = false; e.tige.perdue = true; } }
          this.bus.evt('pose', e);
          if (e.ou === 'bac') this.bus.evt('rangee', e.tige);
          break;
        }
        case 'bloque': {
          // devant la tige que la tête présente (scénario 7), il n'y a pas de tiges voisines
          const o = this.offertePres();
          this.toast(e.ouvre ? (o ? 't_r_ouvrir' : 't_mach_bloquee_ouv') : o ? 't_r_centrer' : 't_mach_bloquee');
          this.bus.evt('bloque', e); break;   // le son joue le choc
        }
        case 'vide': { const o = this.offertePres(0.4); if (o) this.toast('t_r_centrer'); break; }   // grappin fermé à côté d'elle
        case 'contact':
          this.bus.evt('contact', e);
          if (this.temps - this.tContact > 4) {
            this.tContact = this.temps;
            // tige offerte par la tête de la foreuse (scénario 7) : les mâchoires la prennent, l'aimant n'y sert pas
            const rb = this.rb, offre = this.offertePres(), tete = !!offre;
            // trop de côté, les mâchoires ne la prendraient pas : on fait centrer le grappin avant de le fermer
            if (tete) { this.toast(rb.mach <= 0.5 ? 't_r_centrer' : rb.priseSure(offre) ? 't_contact_offerte' : 't_contact_decentre'); break; }
            if ((e.quoi === 'c_griffes' || e.quoi === 'c_tiges') && this.autourLivree) { this.toast('t_contact_degage'); break; }
            // vérification du début de quart (scénario 10), sans tige : rien à centrer ni à prendre, on lève le mât
            if (this.sansTige && !rb.tigeTenue && (e.quoi === 'c_griffes' || e.quoi === 'c_tiges')) { this.toast('t_contact_lever'); break; }
            // grappin posé sur les tiges, aimant éteint : on rappelle que l'aimant aide à prendre une tige (6.7)
            const conseil = e.quoi === 'c_tiges' && !tete && !this.rb.aimantOn && !this.rb.tigeTenue ? ' ' + t('t_aimant_conseil') : '';
            this.toast('t_' + e.quoi.replace('c_', 'contact_'), conseil);
          }
          break;
        case 'faute': this.fauteContact1(e.code); break;
        case 'route': if (this.temps - (this.tRoute ?? -9) > 4) { this.tRoute = this.temps; this.toast('t_route_tige'); } break;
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
    // le contrôleur enregistre la pose qu'il lit (codeurs, 8.1)
    if (nom === 'LIMSUP' || nom === 'LIMINF') this.points[nom] = { y: this.avecPoseLue(() => this.rb.pointSerrage(new THREE.Vector3()).y) };
    else this.points[nom] = { j: this.jLu() };
    // le scénario juge le point : s'il ne convient pas, son message (en rouge) remplace « Point enregistré »
    this.pointRefuse = false; this.bus.evt('point', nom);
    // un point refusé reste enregistré, mais l'écran de la télécommande le montre ⚠ au lieu de ☑
    if (this.points[nom]) this.points[nom].refuse = !!this.pointRefuse;
    if (!this.pointRefuse) this.toast('t_point_enr', t('p_' + nom));
  }
  // PLATEAU 1 par défaut (11.6.4.1.1) : le grappin y garde le sens que l'opérateur lui a donné pour prendre une tige dans le bac.
  // Les deux sens (un demi tour d'écart) prennent la tige aussi bien, mais ils la présentent à la foreuse par un bout ou par l'autre.
  orienterPlateau() {
    const p = this.points.PLATEAU1; if (!p || !p.defaut) return;
    const l = this.jLu();
    let cap = (l.slew + l.rot - p.j.slew) % 360; if (cap > 180) cap -= 360; if (cap < -180) cap += 360;
    if (Math.abs(Math.abs(cap) - 90) < 25) p.j = { ...p.j, rot: Math.sign(cap) * 90 };
  }
  // Hauteurs extrêmes [bas, haut] d'une tige tenue par son centre à un point enregistré (11.6.4.3) ; null si le point n'existe pas
  etenduePoint(nom) {
    const p = this.points[nom]; if (!p || !p.j) return null;
    const rb = this.rb, sauve = rb.j;
    rb.j = { ...p.j }; rb.appliquer();
    const e = rb.etendueY(true);
    rb.j = sauve; rb.appliquer();
    return e;
  }
  // Haut de la flèche et de la pince à un point enregistré ; null si le point n'existe pas
  hautMatPoint(nom) {
    const p = this.points[nom]; if (!p || !p.j) return null;
    const rb = this.rb, sauve = rb.j;
    rb.j = { ...p.j }; rb.appliquer();
    const h = rb.hautMat();
    rb.j = sauve; rb.appliquer();
    return h;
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
    const dir = R.js3.x < -0.3 ? 'FOREUSE' : R.js3.x > 0.3 ? 'PLATEAU' : null, rb = this.rb;
    if (!this.traj) {
      // points exigés (11.6.4) : FOREUSE, ATTENTE, les deux limites et le plateau choisi
      const manque = ['FOREUSE', 'ATTENTE', 'LIMSUP', 'LIMINF', this.destBac].filter(n => !this.points[n]);
      if (manque.length) { this.refuserTrajet('t_traj_manque', manque.map(n => t('p_' + n)).join(', ')); return; }
      // même pose, mêmes points, même foreuse : le refus déjà calculé est redonné sans refaire la recherche
      const cle = this.clePlan(dir), plan = this.refusPlan && this.refusPlan.cle === cle ? this.refusPlan : this.planifier(dir);
      // 11.6.4.3 : le planificateur suppose une tige tenue à 5 cm au plus de son centre
      const tt = rb.tigeTenue, decentree = !!tt && Math.abs(tt.decalSaisie || 0) > CENTRE_TIGE;
      if (plan.refus) {
        this.refusPlan = { cle, refus: plan.refus };
        // une tige prise loin de son centre dépasse d'un côté : c'est elle qui touche, l'apprenant doit le savoir
        this.refuserTrajet(decentree && /^t_traj_col/.test(plan.refus) ? 't_traj_centre' : plan.refus); return;
      }
      this.refusPlan = null;
      this.traj = { dir, chemin: plan.pts, depart: plan.depart, serres: plan.serres || [], i: 0, fin: plan.fin, attendre: plan.attendre, de: null, tBloque: 0 };
      this.toast('t_traj_go'); this.bus.evt('traj_debut', dir);
      // une seule faute par prise, même si le trajet est arrêté puis repris (11.6.5)
      if (decentree && !tt.fauteCentre) { tt.fauteCentre = true; this.bus.faute('f_hors_centre'); }
    }
    const tr = this.traj;
    if (dir !== tr.dir) { // manette relâchée : le mât s'arrête ; il faut reprendre avec le bouton jaune
      this.traj = null; this.verrouNeutre(); return;
    }
    // le trajet est suivi sur la pose que lisent les codeurs (8.1)
    const J = this.lectureExacte ? rb.j : this.jLu();
    // Chaque tronçon est suivi en ligne droite d'une pose à l'autre : c'est la ligne que le planificateur a vérifiée.
    for (;;) {
      const b = tr.chemin[tr.i];
      if (!tr.de) {
        // départ du tronçon. Sa durée à pleine vitesse compte l'articulation la plus lente et le débit de la pompe, partagé entre les fonctions.
        // Le tronçon part du point de passage vérifié (pas de la pose réelle, qui en diffère un peu) : le mât suit la ligne vérifiée.
        tr.de = { ...(tr.i > 0 ? tr.chemin[tr.i - 1] : tr.depart) }; tr.s = 0; tr.vs = 0;
        let lent = 0, somme = 0;
        for (const k of JOINTS) { const l = Math.abs(b[k] - tr.de[k]) / this.vMaxValve(k); lent = Math.max(lent, l); somme += l; }
        tr.T0 = Math.max(lent / 0.8, somme / 1.3, 0.2);
      }
      // points de passage : à peu près ; point d'arrivée : au plus juste (la foreuse prend la tige à 4 cm et 4° près)
      let T = 0; for (const k of JOINTS) T = Math.max(T, Math.abs(b[k] - J[k]) / (VITESSES[k] * 0.8));
      if (T >= (tr.i < tr.chemin.length - 1 ? 0.02 : 0.005)) break;
      tr.i++; tr.de = null;
      if (tr.i >= tr.chemin.length) {
        // arrivé : la manette encore tenue ne devient pas une commande manuelle
        this.traj = null; this.verrouNeutre(); this.toast(tr.attendre ? 't_traj_attente' : 't_traj_fin');
        this.bus.evt('traj_fin', tr.fin);
        return;
      }
    }
    const a = tr.de, b = tr.chemin[tr.i];
    // retard du mât sur sa consigne, compté en pas de vérification : la consigne attend un mât qui ne suit pas
    let retard = 0; for (const k of JOINTS) retard = Math.max(retard, Math.abs(a[k] + (b[k] - a[k]) * tr.s - J[k]) / PAS_VERIF[k]);
    // écart du mât à la ligne vérifiée, en mètres aux bouts de la tige : les articulations n'ont pas toutes la même inertie,
    // le mât s'écarte de la ligne en accélérant. La consigne ralentit, puis attend que le mât revienne sur la ligne.
    let num = 0, den = 0;
    for (const k of JOINTS) { const d = (b[k] - a[k]) * LEVIER[k] ** 2; num += d * (J[k] - a[k]); den += d * (b[k] - a[k]); }
    const sp = den > 1e-12 ? Math.max(0, Math.min(1, num / den)) : 0;
    let ecart = 0; for (const k of JOINTS) ecart += ((a[k] + (b[k] - a[k]) * sp - J[k]) * LEVIER[k]) ** 2;
    ecart = Math.sqrt(ecart);
    const serre = !!tr.serres[tr.i], eMax = serre ? MARGE_SUIVI : ECART_MAX;
    tr.ecart = Math.max(tr.ecart || 0, ecart);
    // près des obstacles (tronçon qui manque d'air), le mât va moins vite
    const vMax = f / tr.T0 * (serre ? 0.5 : 1);
    const vCible = Math.min(vMax, Math.max((1 - tr.s) / 0.4, 0.03 * vMax)) * Math.max(0, Math.min(1, 2 - retard)) * Math.max(0, Math.min(1, 2 - 2 * ecart / eMax));
    tr.vs += Math.max(-vMax * dt / 0.25, Math.min(vMax * dt / 0.5, vCible - tr.vs));   // départ progressif, arrivée douce
    tr.s = Math.min(1, tr.s + tr.vs * dt);
    for (const k of JOINTS) {
      const v = (b[k] - a[k]) * tr.vs + 3 * (a[k] + (b[k] - a[k]) * tr.s - J[k]);
      const vm = this.vMaxValve(k); cmd[k] = Math.max(-vm, Math.min(vm, v));
    }
    tr.retard = Math.max(tr.retard || 0, retard);
    // Mât bloqué (appui sur une tige, obstacle arrivé après le calcul du trajet) : le trajet s'arrête et le dit.
    tr.tBloque = retard > 1.5 ? tr.tBloque + dt : 0;
    if (tr.tBloque > 1.2) { this.traj = null; this.verrouNeutre(); this.toast('t_traj_bloquee'); this.bus.evt('traj_refus', 't_traj_bloquee'); for (const k of JOINTS) cmd[k] = 0; }
  }
  // Trajet refusé : le message dit pourquoi. La manette droite doit revenir au neutre avant un nouvel essai.
  refuserTrajet(k, suffixe = '') { this.verrouNeutre(); this.toast(k, suffixe); this.bus.evt('traj_refus', k); }
  verrouNeutre() { this.attendNeutre = true; this.tNeutre = this.temps; }
  // Tige livrée et lâchée, grappin pas encore reculé : ses mâchoires ouvertes l'entourent. Pivoter les y bloque, il faut reculer tout droit.
  get autourLivree() { return !!this.foreuse && this.foreuse.etat === 'degage' && !this.rb.tigeTenue; }
  // La tête de la foreuse n'est pas encore en haut de son mât : elle est dans le chemin d'une tige présentée.
  get teteEnRoute() { return !!this.foreuse && this.foreuse.teteEnHaut === false; }
  // Trajet vers la destination choisie. Rend { pts, fin, attendre } ou { refus: clé du message }.
  // Pendant le calcul, seul le mât bouge : la liste des tiges qui font obstacle est faite une fois (après une pose sans balancement).
  // Le planificateur part de la pose que les codeurs lui donnent (8.1) : avec un point zéro décalé, il voit le mât ailleurs.
  planifier(dir) {
    return this.avecPoseLue(() => {
      const rb = this.rb;
      rb.appliquer(); rb.obsFiges = rb.obstacles();
      try { return this.calculerPlan(dir); } finally { rb.obsFiges = null; }
    });
  }
  calculerPlan(dir) {
    const P = this.points, rb = this.rb;
    // La tête de rotation travaille déjà sur la tige que le grappin tient : le mât est au point FOREUSE, il ne doit plus bouger
    // (remontée : le grappin serre la tige que la tête tient encore)
    const fo = this.foreuse, saTige = !!rb.tigeTenue && !!fo && ['approche', 'vissage', 'tient', 'r_tenue', 'r_lache'].includes(fo.etat);
    if (dir === 'FOREUSE' && saTige) return { refus: 't_traj_deja' };
    // La foreuse travaille encore sur la tige précédente : le trajet s'arrête au point d'ATTENTE (11.6.4.1.2).
    // Remontée : quand la tête présente une tige, le grappin vide va la prendre au point FOREUSE.
    const offre = !!fo && fo.etat === 'r_offre' && !rb.tigeTenue;
    // Tige forée, la tête remonte encore dans son mât : la foreuse n'est pas prête non plus (sauf si le mât est déjà au point FOREUSE).
    const auPoint = !!P.FOREUSE && !!P.FOREUSE.j && JOINTS.every(k => Math.abs(P.FOREUSE.j[k] - rb.j[k]) * (k === 'tele' ? 60 : 1) < 3);
    const occupee = dir === 'FOREUSE' && this.destForeuse === 'FOREUSE' && !!fo && (fo.etat !== 'attente' || (this.teteEnRoute && !auPoint)) && !saTige && !offre;
    const versForeuse = dir === 'FOREUSE' && this.destForeuse === 'FOREUSE' && !occupee;
    // ordre du manuel : PLATEAU, POINT 2, POINT 1, ATTENTE, FOREUSE. Le trajet finit à ATTENTE quand elle est la destination.
    const chaine = [P[this.destBac], P.POINT2, P.POINT1, P.ATTENTE, this.destForeuse === 'FOREUSE' && !occupee ? P.FOREUSE : null].filter(Boolean).map(p => p.j);
    const dist = (a, b) => JOINTS.reduce((s, k) => s + Math.abs(a[k] - b[k]) * (k === 'tele' ? 60 : 1), 0), ici = { ...rb.j };
    let k = 0, best = 1e9; chaine.forEach((p, i) => { const d = dist(p, rb.j); if (d < best) { best = d; k = i; } });
    let buts;
    if (best < 3) buts = dir === 'FOREUSE' ? chaine.slice(k + 1) : chaine.slice(0, k).reverse();
    else {
      // Entre deux points (trajet repris après un arrêt, 11.6.5) : on part du tronçon le plus proche, vers la destination.
      // Le mât ne revient pas au point qu'il vient de quitter.
      const versSeg = (p, q) => { let m = 1e9; for (let s = 0; s <= 20; s++) { const x = {}; for (const j of JOINTS) x[j] = p[j] + (q[j] - p[j]) * s / 20; m = Math.min(m, dist(x, rb.j)); } return m; };
      let iSeg = -1, dSeg = best;
      for (let i = 0; i + 1 < chaine.length; i++) { const d = versSeg(chaine[i], chaine[i + 1]); if (d < dSeg - 1e-9) { dSeg = d; iSeg = i; } }
      if (iSeg < 0) {
        // plus près d'un point que d'un tronçon, sans y être (grappin reculé du mât, par exemple) : on n'y revient
        // que si le chemin tout droit vers le point suivant est bloqué
        const suite = dir === 'FOREUSE' ? chaine.slice(k + 1) : chaine.slice(0, k).reverse();
        const libre = suite.length > 0 && !this.verifierTroncon({ ...rb.j }, suite[0], { ymin: P.LIMINF.y, ymax: P.LIMSUP.y });
        rb.j = { ...ici }; rb.appliquer();
        buts = libre ? suite : dir === 'FOREUSE' ? chaine.slice(k) : chaine.slice(0, k + 1).reverse();
      } else buts = dir === 'FOREUSE' ? chaine.slice(iSeg + 1) : chaine.slice(0, iSeg + 1).reverse();
    }
    if (!buts.length) return { refus: occupee ? 't_traj_attendre' : 't_traj_deja' };
    // limites de pivotement (8.2) : un point au-delà ne peut pas être atteint
    if (buts.some(b => this.horsButees(b))) return { refus: 't_traj_butee' };
    // planificateur du RodBot (11.6.4.3) : chaque tronçon reste entre les deux limites et ne touche rien
    const sauve = { ...rb.j }, lim = { ymin: P.LIMINF.y, ymax: P.LIMSUP.y };
    let prec = { ...sauve }, refus = null; const pts = [];
    // départ dans le bac : la tige sort d'abord à la verticale, entre ses voisines, jusqu'à la hauteur du point du plateau
    if (rb.auDessusBac()) {
      const g = rb.pointSerrage(new THREE.Vector3()), y = rb.hauteurBac(0.3);
      const s = g.y < y - 0.02 ? rb.poseVers(new THREE.Vector3(g.x, y, g.z), rb.assiette, { rot: sauve.rot, incl: sauve.incl }) : null;
      if (s && !this.verifierTroncon(sauve, s, lim)) { pts.push(s); prec = s; }
    }
    // loin du point d'ATTENTE : y passer d'abord, sauf si le chemin tout droit vers le mât est libre
    if (versForeuse && buts.length === 1 && best >= 3 && P.ATTENTE && this.verifierTroncon(prec, buts[0], lim)) buts = [P.ATTENTE.j, buts[0]];
    // le mouvement final d'ATTENTE à FOREUSE touche quelque chose : c'est le point ATTENTE qu'il faut refaire
    const final = k => k === 't_traj_col' && versForeuse && P.ATTENTE ? 't_traj_col_fin' : k;
    for (const but of buts) {
      // 11.6.4.1.2 : le dernier mouvement va tout droit vers le train de tiges
      const dernier = versForeuse && but === buts[buts.length - 1];
      const r = this.relier(prec, but, lim, dernier);
      if (r.refus) { refus = dernier ? final(r.refus) : r.refus; break; }
      pts.push(...r.pts); prec = but;
    }
    // le trajet retenu est revérifié finement, tronçon par tronçon, sur la ligne que le mât suivra
    const serres = [];
    if (!refus) {
      let de = sauve;
      for (let i = 0; i < pts.length; i++) {
        refus = this.verifierFin(de, pts[i], lim);
        if (refus) { if (i === pts.length - 1) refus = final(refus); break; }
        serres.push(this.finSerre); de = pts[i];
      }
    }
    rb.j = sauve; rb.appliquer();
    if (refus) return { refus };
    return { pts: pts.map(p => ({ ...p })), depart: { ...sauve }, serres, fin: dir === 'PLATEAU' ? 'PLATEAU' : versForeuse ? 'FOREUSE' : 'ATTENTE', attendre: occupee };
  }
  // Un tronçon du trajet, de la pose a à la pose b. Direct si le chemin est libre.
  // Sinon le mât lève la tige de niveau, pivote, puis redescend vers le point : c'est le geste d'un opérateur prudent.
  // toutDroit : aucun détour permis. Rend { pts } ou { refus }.
  relier(a, b, lim, toutDroit = false) {
    // Chaque passage est vérifié ici à fond, marges de suivi comprises (verifierFin) : un détour qui frôle un obstacle
    // (bout de la tige près du socle, par exemple) laisse sa place au suivant au lieu de faire refuser tout le trajet.
    const direct = this.verifierTroncon(a, b, lim) || this.verifierFin(a, b, lim);
    if (!direct) return { pts: [b] };
    // le point d'arrivée lui-même sort des limites : aucun détour ne le corrige, et c'est cette limite qu'il faut dire
    const fin = this.horsLimites(b, lim);
    if (fin || toutDroit) return { refus: fin || direct };
    const haut = Math.max(this.hauteurPose(a), this.hauteurPose(b)), plafond = lim.ymax - MARGE_PLAN;
    let trop = direct === 't_traj_sup', raison = direct;
    // la flèche est à environ 65 cm au-dessus du grappin pendant : c'est elle qui touche la LIMITE SUPÉRIEURE la première
    const hauteurs = [haut + 0.05, haut + 0.25, haut + 0.5, plafond - MAT_PORTAGE, plafond].filter((y, i, l) => l.findIndex(z => Math.abs(z - y) < 0.04) === i).sort((x, y) => x - y);
    for (const y of hauteurs) {
      // une hauteur au-dessus du plafond n'est regrettée que si un obstacle a fait échouer les hauteurs permises
      if (y > plafond + 1e-6) { if (raison === 't_traj_col') trop = true; continue; }
      for (const r of [1.55, 1.75, 1.4]) {
        const ah = this.poseHaute(a, r, y), bh = this.poseHaute(b, r, y);
        if (!ah || !bh) continue;
        const e = this.verifierTroncon(a, ah, lim) || this.verifierTroncon(ah, bh, lim) || this.verifierTroncon(bh, b, lim)
          || this.verifierFin(a, ah, lim) || this.verifierFin(ah, bh, lim) || this.verifierFin(bh, b, lim);
        if (!e) return { pts: [ah, bh, b] };
        raison = e; if (e === 't_traj_sup') trop = true;
      }
    }
    // la LIMITE SUPÉRIEURE trop basse empêche de lever la tige au-dessus des obstacles : le message le dit
    return { refus: trop ? 't_traj_sup' : direct };
  }
  // Réglage des points (scénario 4) : les tronçons fixes de la trajectoire (PLATEAU 1 vers ATTENTE, puis ATTENTE vers FOREUSE
  // tout droit, 11.6.4.1.2) passent-ils avec ces points et ces limites ? Rend la clé du refus ou null. Le mât ne bouge pas.
  verifierLiaisons() {
    const P = this.points;
    if (!P.ATTENTE || !P.ATTENTE.j) return null;
    // Le vrai trajet ne va à FOREUSE que foreuse prête (tête en haut, sans tige). Pendant le forage, la tête et la tige
    // qu'elle descend ne sont pas où le trajet les trouvera : l'essai n'aurait pas de sens, on ne refuse rien.
    if (this.foreuse && this.foreuse.etat !== 'attente') return null;
    if (this.teteEnRoute) return null;   // de même quand elle remonte à vide après avoir foré
    const lim = { ymin: P.LIMINF ? P.LIMINF.y : -1e9, ymax: P.LIMSUP ? P.LIMSUP.y : 1e9 };
    return this.avecPoseLue(() => {
      const rb = this.rb, sauve = { ...rb.j };
      rb.appliquer(); rb.obsFiges = rb.obstacles();
      try {
        let r = P.PLATEAU1 && P.PLATEAU1.j ? this.relier(P.PLATEAU1.j, P.ATTENTE.j, lim).refus : null;
        if (!r && P.FOREUSE && P.FOREUSE.j) { r = this.relier(P.ATTENTE.j, P.FOREUSE.j, lim, true).refus; if (r === 't_traj_col') r = 't_traj_col_fin'; }
        return r || null;
      } finally { rb.obsFiges = null; rb.j = sauve; rb.appliquer(); }
    });
  }
  // Pose de portage : même pivot, même rotation, grappin pendant (tige de niveau), centre de serrage au rayon r et à la hauteur y
  poseHaute(p, r, y) {
    const rb = this.rb, piv = rb.racine.worldToLocal(rb.axePivot(new THREE.Vector3())), s = p.slew * D2R;
    const c = rb.racine.localToWorld(new THREE.Vector3(piv.x + r * Math.cos(s), 0, piv.z - r * Math.sin(s))); c.y = y;
    return rb.poseVers(c, 0, { rot: p.rot, incl: p.incl });
  }
  hauteurPose(p) { this.rb.j = { ...p }; this.rb.appliquer(); return this.rb.pointSerrage(new THREE.Vector3()).y; }
  // La pose actuelle sort-elle des plans limites (11.6.4.3) ? La tige tenue (ou le centre de serrage) reste entre les deux plans,
  // et la flèche avec le cadre de la pince reste sous la LIMITE SUPÉRIEURE (« le RodBot, muni de sa tige »).
  horsPlans(lim) {
    const rb = this.rb, [bas, haut] = rb.etendueY();
    if (bas < lim.ymin - TOL_PLAN) return 't_traj_inf';
    if (haut > lim.ymax + TOL_PLAN || rb.hautMat() > lim.ymax + TOL_PLAN) return 't_traj_sup';
    return null;
  }
  // La pose p sort-elle des plans limites ? Rend 't_traj_inf', 't_traj_sup' ou null.
  horsLimites(p, lim) {
    this.rb.j = { ...p }; this.rb.appliquer();
    return this.horsPlans(lim);
  }
  // Chemin le plus long parcouru par un repère du mât (grappin, cadre de la pince, bouts de la tige) sur le tronçon a -> b
  longueurTroncon(a, b) {
    const rb = this.rb, n = 8; let prec = null, L = [];
    for (let i = 0; i <= n; i++) {
      const q = {}; for (const k of JOINTS) q[k] = a[k] + (b[k] - a[k]) * i / n;
      rb.j = q; rb.appliquer();
      const p = rb.reperes();
      if (prec) p.forEach((x, j) => { L[j] = (L[j] || 0) + x.distanceTo(prec[j]); });
      prec = p;
    }
    return Math.max(0, ...L);
  }
  // Vérification fine d'un tronçon du trajet retenu (contacts francs et plans limites). Rend la clé du refus, ou null.
  // this.finSerre : le tronçon passe près d'un obstacle (le mât y ira moins vite et suivra sa ligne de plus près).
  verifierFin(a, b, lim) {
    const rb = this.rb, L = this.longueurTroncon(a, b) * 1.3, n = Math.max(1, Math.ceil(L / PAS_FIN));
    const poser = s => { const q = {}; for (const k of JOINTS) q[k] = a[k] + (b[k] - a[k]) * s; rb.j = q; rb.appliquer(); };
    // une pose déjà vérifiée avec le même air n'est pas refaite (deux tronçons voisins partagent leur bout)
    const vus = new Map();
    const dur = (s, m) => {
      const cle = s + '|' + m; let v = vus.get(cle);
      if (v === undefined) { poser(s); const c = rb.collision(m); v = !!c && !c.startsWith('c_'); vus.set(cle, v); }
      return v;
    };
    const mS = s => (L * s > PRES_BOUT && L * (1 - s) > PRES_BOUT) ? MARGE_SUIVI : 0;
    this.finSerre = false;
    // plans limites (11.6.4.3) : toute la tige, la flèche et la pince, à chaque pas
    for (let i = 1; i <= n; i++) {
      poser(i / n);
      const h = this.horsPlans(lim); if (h) return h;
    }
    let appels = 0;
    const sur = (s0, s1) => {
      const d = L * (s1 - s0), m = Math.max(mS(s0), mS(s1), mS((s0 + s1) / 2));
      if (++appels > 6000) return false;   // garde-fou : un trajet qui frôle partout est refusé
      if (!dur(s0, d / 2 + m) && !dur(s1, d / 2 + m)) return true;
      this.finSerre = true;
      const sm = (s0 + s1) / 2;
      if (dur(sm, mS(sm))) return false;
      return d < 0.002 || (sur(s0, sm) && sur(sm, s1));
    };
    for (let i = 0; i < n; i++) if (!sur(i / n, (i + 1) / n)) return 't_traj_col';
    return null;
  }
  // Ce dont dépend un plan : pose du mât, destinations, points, foreuse, tige tenue
  // (pose lue par les codeurs, et limites de pivotement)
  // teteEnRoute : la tête qui arrive en haut de son mât rend le trajet possible, sans que le RodBot ait bougé.
  clePlan(dir) {
    const rb = this.rb, l = this.jLu(), j = JOINTS.map(k => l[k].toFixed(k === 'tele' ? 3 : 1)).join();
    return [dir, j, this.destBac, this.destForeuse, JSON.stringify(this.points), this.foreuse && this.foreuse.etat, this.teteEnRoute, rb.tigeTenue ? rb.tigeTenue.nom : '',
      this.butees.join(), this.neutralise].join('|');
  }
  // Vérifie le tronçon a -> b par petits pas : collisions, et plans limites. Rend la clé du refus, ou null.
  // 11.6.4.3 : aucune partie de la tige tenue ne traverse les plans, et la flèche reste sous la LIMITE SUPÉRIEURE.
  verifierTroncon(a, b, lim) {
    const rb = this.rb, n = Math.max(2, Math.ceil(Math.max(...JOINTS.map(k => Math.abs(b[k] - a[k]) / PAS_VERIF[k]))));
    // Un appui léger sur une tige (c_...) est permis tant qu'il ne s'enfonce pas : sortie du bac, grappin autour de la tige livrée.
    rb.j = { ...a }; rb.appliquer();
    const c0 = rb.collision(); let appui = Math.max(c0 && c0.startsWith('c_') ? rb.exces : 0, BANDE_APPUI);
    for (let s = 1; s <= n; s++) {
      const q = {}; for (const k of JOINTS) q[k] = a[k] + (b[k] - a[k]) * s / n;
      rb.j = q; rb.appliquer();
      const h = this.horsPlans(lim); if (h) return h;
      const col = rb.collision();
      if (col && (!col.startsWith('c_') || rb.exces > appui + 1e-7)) return 't_traj_col';
      appui = Math.max(col ? rb.exces : 0, BANDE_APPUI);
    }
    return null;
  }

  // ---------- écran de la télécommande (6.8) ----------
  ecran() {
    if (!R.cle || !this.teleOn) return '<div class="ec-off"></div>';
    // valeur d'une articulation ; son codeur en défaut : inconnue
    const jv = (k, v) => k === this.codeurDefaut ? '?' : v;
    // ligne du bas : l'arrêt en cours, sinon la prochaine chose à faire, sinon OK
    const stop = this.auActif || !!this.arret;
    let alerte = '';
    if (!this.hmiPret) alerte = t('e_hmi').replace('{n}', Math.max(1, Math.ceil(HMI_DEMARRAGE - this.tHmi)));
    else if (this.auActif) alerte = t('e_au');
    else if (this.arret === 'INCLIN') alerte = t('e_inclin');
    else if (this.arret === 'PROTECTION') alerte = t('e_protection');
    else if (!this.distance) alerte = t('e_noradio');
    else if (!this.appaire) alerte = t('e_appairer');
    else if (!this.securite) alerte = t('e_rearmer');
    else if (this.demarrage > 0) alerte = t('e_demarrage');
    else if (this.defauts.length) alerte = t('e_defaut_tele');   // « messages de défaut sur la télécommande ou l'écran du panneau » (12)
    // un défaut inactif au tableau des ALARMES ne change pas le mode affiché : l'alerte ci-dessus le signale
    const defaut = this.distance && this.defauts.length > 0;
    const mode = !this.distance ? t('m_LOCAL') : stop ? t('m_DEFAUT') : (!this.appaire || !this.securite) ? t('m_ARRETE') : this.modeCourant();
    const rb = this.rb;
    const dp = t('deux_points');   // « Grappin : fermé », « Gripper: closed »
    const pince = rb.tigeTenue ? `${t('grappin')}${dp} ${t('tige')} ✓` : `${t('grappin')}${dp} ${rb.mach > 0.5 ? t('ouvert') : t('ferme')}`;
    const pts = LISTE_POINTS.map((n, i) => {
      const fait = !!this.points[n];
      const dest = fait && (n === this.destBac || n === this.destForeuse);   // destinations actives : surbrillance verte (11.6.5)
      const sel = i === this.sel && (this.config || i < 4);                  // curseur de PTS AUTO
      const refuse = fait && this.points[n].refuse;
      return `<li class="${fait ? 'fait' : ''}${refuse ? ' refuse' : ''}${dest ? ' dest' : ''}${sel ? ' sel' : ''}">${refuse ? '⚠' : fait ? '☑' : '☐'} ${t('p_' + n)}</li>`;
    }).join('');
    const etat = stop || (defaut && this.demarrage <= 0 && this.securite) ? 'rouge' : alerte ? 'info' : 'vert';
    const aide = this.foreuseArretee ? '🛑 ' + t('e_foreuse') : this.config ? t('ea_config') : this.traj ? t('ea_traj') : '';
    // l'écran n'a pas la place pour deux lignes : la consigne remplace les angles des articulations.
    // Ce sont les lectures des codeurs, les mêmes qu'à l'IHM (Diagnostics, Étalonnage) : un point zéro décalé s'y voit aussi.
    const lu = k => this.lecture(k), deg = k => jv(k, lu(k) + '°'), ligne = aide ? `<div class="ec-aide${this.foreuseArretee ? ' stop' : ''}">${aide}</div>`
      : `<div class="ec-j">J1 ${deg('slew')} · J2 ${deg('epaule')} · J3 ${jv('tele', (lu('tele') / 25.4).toFixed(0) + ' ' + t('pouces'))} · J4 ${deg('poignet')} · J5 ${deg('rot')} · J6 ${deg('incl')}</div>`;
    // le témoin de marche, en bas à gauche de l'écran, est vert dès que la télécommande est allumée (6.2)
    return `<div class="ec-haut">${this.jaugeBatt()}<b>${mode}</b><span>${R.vitesse === 'haut' ? '🐇' : '🐢'}</span></div>
      <div class="ec-corps"><ul class="ec-pts">${pts}</ul>
      <div class="ec-etat"><span>${pince}</span><span>${t('aimant')}${dp} ${rb.aimantOn ? t('on') : t('off')}</span></div>
      ${ligne}</div>
      <div class="ec-bas ${etat}"><i></i>${alerte || 'OK'}</div>`;
  }
  // Niveau de la batterie (10.1) : 4 barres et le pourcentage ; en rouge sous 10 %
  jaugeBatt() {
    const n = Math.max(0, Math.min(4, Math.ceil(this.batterie * 4 - 1e-9)));
    return `<span class="bat${this.batterie < BATT_FAIBLE ? ' faible' : ''}">${'▮'.repeat(n)}${'▯'.repeat(4 - n)} ${Math.round(this.batterie * 100)}${t('pc')}</span>`;
  }
  // Voyant ambre sur le RodBot (6.6) : allumé en À DISTANCE, éteint en LOCAL, clignote en TRAJECTOIRE ou en déplacement
  voyantAmbre() {
    if (!this.hmiPret || !this.distance) return 0;
    if (this.traj || this.roule) return (Math.floor(this.temps * 2.5) % 2) ? 1 : 0.1;
    return 1;
  }
  // IHM du panneau (11.2) : état du démarrage, puis VEILLE quand le système est prêt
  // ---------- écrans de diagnostic de l'IHM (section 9) ----------
  // Bloc de valves en service : celui du mode choisi. En VEILLE, en LOCAL ou RodBot arrêté : aucun.
  get blocActif() {
    if (!this.actif) return null;
    return this.mode === 'DIRECT' || this.mode === 'LINEAIRE' ? 'mat' : this.mode === 'DEPLENT' || this.mode === 'STABS' ? 'ralenti' : null;
  }
  // Codeurs : témoin et lecture (degrés, ou mm pour le télescope). Éteints tant que l'IHM démarre.
  // Un codeur en défaut : témoin rouge, lecture inconnue (null).
  diagCodeurs() {
    return CODEURS.map(c => {
      const d = this.hmiPret && c.k === this.codeurDefaut;
      return { k: c.k, mm: !!c.mm, led: !this.hmiPret ? 'off' : d ? 'defaut' : 'ok', val: d || !this.hmiPret ? null : this.lecture(c.k) };
    });
  }
  // Valves : témoin, position du tiroir (de -100 à 100, part de la course : unité supposée) et état.
  //  - IHM qui démarre : éteintes ; circuit de sécurité ouvert : hors tension.
  //  - défaut 107RBFC au tableau des ALARMES (bloc de valves du mât) : valves du mât en défaut jusqu'à l'effacement.
  //  - un bloc en service : ses valves sont actives, celles de l'autre bloc ont perdu la communication (verrouillage).
  //  - aucun bloc en service (VEILLE, LOCAL) : « Initialisation », sauf le grappin, actif (image du manuel, p. 42).
  // En LOCAL, les leviers manuels déplacent les tiroirs : l'écran le montre.
  diagValves() {
    const bloc = this.blocActif, defautMat = this.defauts.some(d => d.code === '107RBFC'), rb = this.rb, c = this.cmd;
    const tiroir = k => {
      if (JOINTS.includes(k)) return (c[k] || 0) / VITESSES[k];
      if (k === 'mach') return rb.machCible > rb.mach + 1e-3 ? 1 : rb.machCible < rb.mach - 1e-3 ? -1 : 0;
      if (k === 'chen_g' || k === 'chen_d') return this.vChen[k.slice(-1)];
      return rb.vVerins[k === 'stab_avg' ? 0 : k === 'stab_avd' ? 1 : 2];
    };
    return VALVES_DIAG.map(v => {
      let led = 'ok', etat = 'dg_s_init';
      if (!this.hmiPret) led = 'off';
      else if (v.bloc === 'mat' && defautMat) { led = 'defaut'; etat = 'dg_s_defaut'; }
      else if (!this.securite) { led = 'off'; etat = 'dg_s_hors'; }
      else if (bloc && v.bloc !== bloc) { led = 'defaut'; etat = 'dg_s_comm'; }
      else if (bloc || v.k === 'mach') etat = 'dg_s_actif';
      const x = led === 'ok' ? Math.round(100 * Math.max(-1, Math.min(1, tiroir(v.k)))) : 0;
      return { n: v.n, k: v.k, bloc: v.bloc, led, etat, tiroir: x || 0 };
    });
  }
  // Entrées de la machine (écran du système électrique) : témoin allumé ou éteint. Le simulateur ne produit aucune
  // soudure de contact : les vérifications de soudure sont bonnes dès que le contrôleur fonctionne. L'interrupteur
  // manuel de l'aimant n'est pas décrit par le manuel : il reste éteint, comme sur l'image (p. 43).
  entreesMachine() {
    const p = this.hmiPret, e = (k, on) => ({ k, led: on ? 'ok' : 'off' });
    return [e('dg_e_relais', p && this.securite), e('dg_e_ppu', p), e('dg_e_canal1', p), e('dg_e_canal2', p), e('dg_e_canal3', p), e('dg_e_canal4', p),
      e('dg_e_local', p && !this.distance), e('dg_e_aimant', false), e('dg_e_iso_chen', p), e('dg_e_iso_mat', p)];
  }
  // Charge du processeur du contrôleur : l'image du manuel montre 74 %. Valeur d'exemple, un peu plus haute en trajet.
  get chargeCPU() { return Math.round(71 + 2 * Math.sin(this.temps * 0.37) + (this.traj ? 6 : 0) + (this.rb.enMouvement ? 2 : 0)); }

  // Mode en cours (7.1.2), quand aucun arrêt ne l'impose : LOCAL, démarrage, réglage des points, trajet, ou mode choisi
  modeCourant() {
    return !this.distance ? t('m_LOCAL') : this.demarrage > 0 ? t('m_DEMARRAGE') : this.config ? t('m_CONFIG') : this.traj ? t('m_TRAJ') : t('m_' + this.mode);
  }
  // État de l'écran d'accueil de l'IHM : témoins, mode (barre du haut, 7.1.2) et consigne. Les écrans de diagnostic
  // reprennent le mode dans leur barre du haut.
  etatHMI() {
    // liaison radio (10.1, étape 5) : télécommande allumée et appairée, même panneau en LOCAL
    const lien = this.teleOn && this.appaire;
    let etat = 'vert', mode, consigne = '', defaut = true;
    if (!this.hmiPret) { etat = 'jaune'; mode = '…'; defaut = false; consigne = t('e_hmi').replace('{n}', Math.max(1, Math.ceil(HMI_DEMARRAGE - this.tHmi))); }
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
    // défaut au tableau des ALARMES (7.1.7), inactif (en attente de confirmation) : il faut l'effacer avant de reprendre.
    // La barre du haut garde le mode en cours, comme l'image de l'écran ALARMES (p. 28 : « Stand By » et cinq défauts).
    // Le mode DÉFAUT est réservé aux arrêts traités plus haut.
    else if (this.defauts.length) { etat = 'rouge'; mode = this.modeCourant(); consigne = t('e_defaut') + '<br>👉 ' + t('h_defaut'); }
    else if (this.demarrage > 0 && this.distance) { etat = 'jaune'; mode = this.modeCourant(); }
    else mode = this.modeCourant();
    // voyant du système (7.1.3) : rouge pour une ERREUR, comme un codeur en défaut. Le détail est aux écrans de diagnostic.
    if (this.codeurDefaut && this.hmiPret) etat = 'rouge';
    return { lien, etat, mode, consigne, defaut };
  }
  hmi() {
    const { lien, etat, mode, consigne, defaut } = this.etatHMI(), radio = lien ? 'vert' : 'rouge';
    return `<div class="hmi-l"><span>Mode</span><b>${mode}</b></div>
      <div class="hmi-l"><span>Radio</span><i class="pt ${radio}"></i></div>
      <div class="hmi-l"><span>${t('h_systeme')}</span><i class="pt ${etat}"></i></div>
      <div class="hmi-l"><span>${t('cmd_operateur')}</span><b>${this.distance ? t('distance') : 'LOCAL'}</b></div>
      ${consigne ? `<div class="hmi-alerte${defaut ? '' : ' info'}">${consigne}</div>` : ''}
      ${this.foreuseArretee ? `<div class="hmi-alerte">🛑 ${t('e_foreuse')}</div>` : ''}
      ${lien ? `<div class="hmi-l hmi-bas"><span>${t('h_batterie')}</span>${this.jaugeBatt()}</div>` : ''}`;
  }
}
