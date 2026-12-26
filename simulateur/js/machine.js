// RodBot LP : machine du simulateur.
// Le modèle est celui de la vue éclatée, construit par code d'après le manuel de pièces PM10654 (3d/eclate).
// Ce module y ajoute les articulations pilotées, les tiges (objets séparés), l'aimant, les mâchoires,
// les contacts avec les tiges du bac et les collisions.
import * as THREE from 'three';
import { buildModel, KIT_ITEMS } from '../../3d/eclate/model.js';
import { buildRig, COURSES } from '../../3d/eclate/rig.js';
import { L as COTES } from '../../3d/eclate/layout.js';
import { buildRodAlone, rodSlots, ROD_DIM, TUB_DIM } from '../../3d/eclate/asm/accessories.js';
import { GALERIE, SERVICES, FOREUSE, BARRIERE, BARRIERES } from './env.js';

const D2R = Math.PI / 180;
// Butées (degrés, mètres), comptées depuis la pose de repos du modèle : flèche à l'horizontale, pince pendante.
// Pivotement ±165° (manuel 11.4.2 : 330° entre butées) ; télescope 36 po (manuel de pièces) ; les autres sont estimées.
export const LIMITES = { slew: COURSES.turret, epaule: COURSES.arm, tele: COURSES.tele, poignet: COURSES.wrist, rot: COURSES.tool, incl: COURSES.tilt };
// Vitesses maximales en mode rapide (lièvre). Le mode lent (tortue) = 50 %.
export const VITESSES = { slew: 16, epaule: 8, tele: 0.18, poignet: 22, rot: 40, incl: 14 };
export const JOINTS = ['slew', 'epaule', 'tele', 'poignet', 'rot', 'incl'];
// Réponse hydraulique (s) : montée en vitesse, arrêt. Les gros vérins répondent plus lentement.
const TAU = { slew: [0.38, 0.22], epaule: [0.32, 0.16], tele: [0.26, 0.14], poignet: [0.2, 0.12], rot: [0.18, 0.1], incl: [0.18, 0.1] };
// Pose de transport (manuel 11.4.1) : pivot parallèle au châssis, levage en bas, télescope rentré, poignet vers le bas, grappin ouvert.
// C'est la pose de la vue cotée du manuel (p. 79) : flèche à l'horizontale, pince au-dessus du bac.
export const POSE_TRANSPORT = { slew: 0, epaule: 3, tele: 0, poignet: -3, rot: 0, incl: 0 };
// Dessus des bouts du bac (repère de la machine)
export const HAUT_BAC = +(TUB_DIM.yt + 0.006).toFixed(3);

const R_TIGE = ROD_DIM.R, L_TIGE = ROD_DIM.L, T = TUB_DIM;
// Stabilisateurs : 1 = patin au sol ; au-delà, le châssis se soulève (course de 10,5 po).
const COURSE_SOL = COTES.stabilizer.footRetractedY - 0.005;
export const VERIN_MAX = +(COTES.stabilizer.stroke / COURSE_SOL).toFixed(3);
// Ordre des stabilisateurs : avant gauche, avant droit, arrière gauche, arrière droit (l'avant est le socle, vers -X).
const VERINS = [{ id: 'jack3', x: COTES.stabilizer.x[0], z: COTES.stabilizer.z }, { id: 'jack4', x: COTES.stabilizer.x[0], z: -COTES.stabilizer.z },
  { id: 'jack1', x: COTES.stabilizer.x[1], z: COTES.stabilizer.z }, { id: 'jack2', x: COTES.stabilizer.x[1], z: -COTES.stabilizer.z }];

/* Pince, dans le repère de l'inclinaison : X en travers de la tige, Y le long de la colonne, Z le long de la tige.
 * Le centre d'une tige posée sur les sabots de l'aimant est à SIEGE_Y sous l'axe d'inclinaison (ROD_C de gripper.js).
 *
 * Profil réel de la pince, mesuré sur le modèle 3D (coupe perpendiculaire à la tige) : les points qu'une tige peut toucher.
 * Ouvertes à fond, les mâchoires passent juste entre la tige visée et ses voisines du bac. Dès qu'elles se referment,
 * elles touchent les voisines : il faut d'abord lever la tige avec l'aimant (environ 10 cm), puis fermer. */
const SIEGE_Y = -0.233;
// Mâchoire 1, dans son propre repère (elle tourne autour de son axe : le profil suit l'ouverture). La mâchoire 2 est son miroir.
const PROFIL_MACHOIRE = [[-0.0204, -0.1462], [-0.0189, -0.1372], [-0.0159, -0.1282], [-0.0114, -0.1522], [-0.0144, -0.1192], [-0.0114, -0.1102],
  [-0.0099, -0.0997], [-0.0129, -0.0832], [0.0096, -0.1507], [-0.0174, -0.0682], [0.0231, -0.1537], [-0.0189, -0.0547], [0.0291, -0.1462],
  [0.0306, -0.1372], [0.0336, -0.1267], [0.0156, -0.0847], [0.0156, -0.0742], [-0.0204, -0.0382], [0.0171, -0.0652], [0.0171, -0.0562],
  [0.0201, -0.0472], [0.0246, -0.0382], [0.0246, -0.0247], [0.0246, -0.0052], [0.0216, 0.0083], [-0.0219, -0.0232], [0.0171, 0.0188],
  [0.0066, 0.0233], [-0.0024, 0.0278], [-0.0234, -0.0127], [-0.0099, 0.0338], [-0.0174, 0.0398], [-0.0249, 0.0458], [-0.0294, -0.0022],
  [-0.0324, 0.0533], [-0.0399, 0.0593], [-0.0354, 0.0068], [-0.0474, 0.0668], [-0.0549, 0.0728], [-0.0429, 0.0143], [-0.0624, 0.0788],
  [-0.0699, 0.0848], [-0.0504, 0.0203], [-0.0789, 0.0863], [-0.0579, 0.0263], [-0.0909, 0.0803], [-0.0654, 0.0338], [-0.0729, 0.0398],
  [-0.0939, 0.0698], [-0.0804, 0.0473], [-0.0879, 0.0533], [-0.0939, 0.0608]];
const DEMI_MACHOIRE = [0.215, 0.159];      // demi-longueur des mâchoires 1 et 2, le long de la tige
// Pièces fixes (un côté, l'autre est son miroir) : sabots et aimant, bossages des axes des mâchoires, cadre. [x, y, demi-longueur]
const PROFIL_FIXE = [[0.0537, -0.185, 0.10], [0.0402, -0.1835, 0.10], [0.0282, -0.1775, 0.10], [0.0162, -0.173, 0.10], [0.0837, -0.137, 0.226],
  [0.0942, -0.1295, 0.226], [0.1242, -0.101, 0.257], [0.1347, -0.092, 0.257], [0.1437, -0.083, 0.257], [0.1707, -0.0155, 0.26], [0.1707, -0.002, 0.26], [0.1707, 0.01, 0.26]];
// Sabots de l'aimant : les lignes qui touchent une tige assise
const SABOTS = [[0.0282, -0.1775, 0.10], [-0.0282, -0.1775, 0.10], [0.0162, -0.173, 0.10], [-0.0162, -0.173, 0.10]];
const TOL = 0.002;              // jeu de contact
const TOL_GUIDE = 0.004;        // les tiges du bac ont 4 mm de jeu entre elles : poussée de côté, une voisine se tasse un peu
// Souplesse du pivotement (jeu de la couronne, flexion de la flèche) : poussée de côté par une tige, la pince cède, puis revient.
// C'est ce qui centre la pince ouverte sur la tige quand on descend un peu à côté.
const FLEX_MAX = 1.0, FLEX_RETOUR = 1.5, PENTE_GLISSE = 0.34;   // degrés, degrés/s, part de côté minimale de l'appui
const TOL_AIMANT = 0.025, ANG_AIMANT = 8, JEU_AIMANT = 0.008;   // l'aimant colle une tige que les sabots touchent
const APLOMB_AIMANT = 4.5;      // écart d'aplomb toléré entre la pince et la tige (degrés), une fois la pince tournée dans l'axe
const TOL_PINCE = 0.02, ANG_PINCE = 10;     // les mâchoires calent une tige qui est déjà entre les griffes
const SERRE = 0.3;              // ouverture sous laquelle les mâchoires tiennent la tige
const DUREE_MACH = 1.0;         // course complète des mâchoires (s)
const JEU_MACH = 0.005;         // en s'ouvrant ou en se fermant, une mâchoire tasse un peu plus les tiges voisines que la pince qui descend
export const BANDE_APPUI = JEU_MACH + 0.001;   // appui léger (celui que les mâchoires peuvent créer) : la flèche reste libre de bouger
const N_SPHERES_TIGE = 15;      // sphères de contrôle le long de la tige tenue : elles se touchent (12 cm d'écart, 12,7 cm de diamètre)
const ASSISE = 0.035;           // une tige relâchée à moins de 3,5 cm de sa place s'y pose ; plus haut, elle tombe
const JEU_REPOS = 0.01, INSISTE = 1;   // tige prise au sol, pas encore levée : jeu avant un vrai contact (m), poussée tolérée vers le bas (s)
const JEU_CASE = 0.005;         // jeu en hauteur entre les tiges du bac
const ROULE = 0.4;              // vitesse (m/s) d'une tige qui roule sur une autre, dans le bac
const POINTS_APPUI = [-0.45, -0.22, 0, 0.22, 0.45];   // points (part de la longueur) où l'on cherche ce qui porte une tige qui tombe
const GLISSE = 1.5;             // vitesse (m/s) d'une tige en porte-à-faux qui glisse du côté du vide
// Tige échappée dans la foreuse (mât, tables, porteur) : elle glisse du côté du RodBot et se couche en travers, dans l'allée entre
// les deux machines, là où le grappin peut la reprendre. z : ses places dans l'allée ; x0, x1 : la portée du grappin au sol ;
// v (m/s) : glissade ; tour (rad/s) : elle se met dans l'axe de l'allée ; frein (m/s) : chute retenue le long du mât.
// Chenilles au sol (manuel 1.1, page 9) : 71 po de long, 12 po de large, 46 po d'axe en axe. x, z : demi-longueur et axe (m).
const CHENILLE = { x: 71 * 0.0254 / 2, z: COTES.track.gaugeHalf, demi: 12 * 0.0254 / 2 };
const PAS_SOL = 2 * ROD_DIM.R + 0.004;   // deux tiges couchées côte à côte au sol
// pres : une rangée de plus, contre le RodBot, quand tout est plein (à partir de la 11e tige ; le grappin ne l'atteint pas).
const ALLEE = { z: [-1.3, -1.15, -1.45, -1.0], pres: [-0.87], x0: -2.6, x1: 0.2, v: 1.2, tour: 2.6, frein: 1.1 };
// Tige échappée contre la foreuse (contourner) : jeu (m) toléré avec ce qu'elle longe, demi-longueur contrôlée (les bouts sont plats : la
// dernière sphère s'arrête au bout), points contrôlés d'un bout (-1) à l'autre (1), recul (m) pour sortir des mâchoires, distance (m) où
// elle se lève pour passer sur une tige au sol, vitesses les plus grandes : de chute et de côté (m/s), et pour se coucher (rad/s)
const LONGE = { jeu: 0.015, demi: L_TIGE / 2 - R_TIGE + 0.015, pts: Array.from({ length: 25 }, (_, i) => i / 12 - 1), recul: 0.16, passe: 0.3, chute: 2.5, cote: 2.3, tour: 2.2 };

const VX = new THREE.Vector3(1, 0, 0), VY = new THREE.Vector3(0, 1, 0);
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _u = new THREE.Vector3(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4();
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _d = new THREE.Vector3(), _g = new THREE.Vector3(), _h = new THREE.Vector3();
const _hm1 = new THREE.Vector3(), _hm2 = new THREE.Vector3(), _hm3 = new THREE.Vector3(), _hmq = new THREE.Quaternion();
const CADRE_PINCE = [[0.42, 0.11], [0.2, 0.11], [0.02, 0.1]];   // sphères du cadre de la pince (repère d'inclinaison) : hauteur, rayon
// Bas des conduites (ventilation, air, eau) : un point plus bas, de son rayon, n'en touche aucune
const BAS_SERVICES = Math.min(...SERVICES.map(s => Math.min(s.a.y, s.b.y) - s.r));
const lerp = (a, b, k) => a + (b - a) * k;

/** Dessus d'un flanc du bac à l'abscisse x : haut aux bouts, bas au milieu. */
function hautFlanc(x) {
  if (x <= T.high[0] || x >= T.high[1]) return T.yt;
  if (x >= T.low[0] && x <= T.low[1]) return T.yLow;
  return x < T.low[0] ? lerp(T.yt, T.yLow, (x - T.high[0]) / (T.low[0] - T.high[0])) : lerp(T.yLow, T.yt, (x - T.low[1]) / (T.high[1] - T.low[1]));
}

export class RodBot {
  /** Construit le modèle (long : quelques secondes) puis la machine. onProgress(part de 0 à 1). */
  static async creer(scene, onProgress = () => {}) {
    const { root } = await buildModel({ onProgress });
    return new RodBot(root, scene);
  }

  constructor(root, scene) {
    this.scene = scene;
    this.racine = new THREE.Group(); this.racine.name = 'RodBot'; scene.add(this.racine);
    this.caisse = root; this.racine.add(root);
    // Hors de la scène de travail : articles livrés à part, ombilical enroulé (des liaisons souples le remplacent : env.js), tiges fusionnées du modèle.
    const retirer = new Set([...KIT_ITEMS, 'tether', 'rods']);
    const out = []; root.traverse(o => { if (o.userData && retirer.has(o.userData.id)) out.push(o); });
    for (const o of out) { o.removeFromParent(); o.traverse(c => { if (c.isMesh) c.geometry.dispose(); }); }
    this.rig = buildRig(root);
    const g = id => { const o = this.rig.group(id); if (!o) console.warn('articulation absente', id); return o; };
    this.n = { turret: g('turret'), epaule: g('arm'), tele: g('tele'), poignet: g('wrist'), rot: g('tool'), incl: g('tilt') };
    this.machoires = [g('jaw1'), g('jaw2')];
    // Poste de l'opérateur : trépied, télécommande et ses manettes forment un tout, posé hors de la zone du mât.
    const ps = COTES.remoteStation.pos;
    this.poste = new THREE.Group(); this.poste.name = 'PosteOperateur'; this.poste.position.set(ps[0], 0, ps[2]); scene.add(this.poste);
    this.poste.updateMatrixWorld(true); root.updateMatrixWorld(true);
    for (const o of root.children.slice()) {
      const id = (o.userData && o.userData.id) || '';
      const pres = o.name.startsWith('joint:') && Math.hypot(o.getWorldPosition(_v).x - ps[0], _v.z - ps[2]) < 0.6;
      if (id === 'rcTripod' || id === 'radioRemote' || pres) {
        this.poste.attach(o);
        // une glissière (bouton) est replacée à sa position de repos à chaque pose : cette position est maintenant dans le poste
        if (pres && this.rig.rebase) this.rig.rebase(o.name.slice(6));
      }
    }
    // Géométrie du bras, mesurée au repos (repère de la tourelle, plan vertical de la flèche)
    this.Sp = this.n.epaule.position.clone();
    this.T0 = this.n.poignet.getWorldPosition(new THREE.Vector3()).sub(this.n.epaule.getWorldPosition(new THREE.Vector3()));
    // Centre de serrage : centre d'une tige posée sur les sabots
    this.centrePince = new THREE.Object3D(); this.centrePince.name = 'CentreSerrage';
    this.n.incl.add(this.centrePince); this.centrePince.position.set(0, SIEGE_Y, 0);
    // Lignes de contact de la pince (le long de la tige) et points de son contour pour les obstacles massifs
    this.lignes = [];
    for (const [x, y] of PROFIL_MACHOIRE) for (const s of [0, 1]) this.lignes.push({ m: s, x: s ? -x : x, y, d: DEMI_MACHOIRE[s] });
    for (const [x, y, d] of PROFIL_FIXE) for (const s of [1, -1]) this.lignes.push({ m: 2, x: s * x, y, d });
    for (const l of this.lignes) { l.a = new THREE.Vector3(); l.b = new THREE.Vector3(); }
    // Enveloppes des lignes, pour aller vite : toutes les lignes d'une pièce sont parallèles à Z, dans le même repère.
    // Une capsule d'axe Z (centre xc, yc ; rayon rc ; demi-longueur d) les contient : une tige loin de la capsule ne touche
    // aucune de ses lignes. Par pièce (mâchoire 1, mâchoire 2, pièces fixes), puis par groupes de lignes voisines.
    const capsule = (m, ls) => {
      const xs = ls.map(l => l.x), ys = ls.map(l => l.y);
      const xc = (Math.min(...xs) + Math.max(...xs)) / 2, yc = (Math.min(...ys) + Math.max(...ys)) / 2;
      return { m, xc, yc, rc: Math.max(...ls.map(l => Math.hypot(l.x - xc, l.y - yc))), d: Math.max(...ls.map(l => l.d)), lignes: ls, a: new THREE.Vector3(), b: new THREE.Vector3() };
    };
    this.enveloppes = [0, 1, 2].map(m => {
      const ls = this.lignes.filter(l => l.m === m), sous = [];
      if (m < 2) { const tri = [...ls].sort((p, q) => p.y - q.y); for (let i = 0; i < tri.length; i += 7) sous.push(capsule(m, tri.slice(i, i + 7))); }
      else for (const cle of new Set(ls.map(l => l.d + (l.x > 0 ? '+' : '-')))) sous.push(capsule(m, ls.filter(l => l.d + (l.x > 0 ? '+' : '-') === cle)));
      for (const g of sous) for (const l of g.lignes) l.g = g;
      return { ...capsule(m, ls), sous };
    });
    this.obsFiges = null;   // tiges libres figées le temps d'un calcul de trajet (voir obstacles())
    const bouts = new Set();
    for (let a = 0; a < 360; a += 45) {
      let best = 0, bv = -1e9; const cx = Math.cos(a * D2R), cy = Math.sin(a * D2R);
      PROFIL_MACHOIRE.forEach(([x, y], i) => { const v = x * cx + y * cy; if (v > bv) { bv = v; best = i; } });
      bouts.add(best);
    }
    this.boutsMachoire = [...bouts].map(i => PROFIL_MACHOIRE[i]);
    // État
    this.j = { slew: 0, epaule: 9, tele: 0, poignet: -9, rot: 0, incl: 0 };
    this.v = { slew: 0, epaule: 0, tele: 0, poignet: 0, rot: 0, incl: 0 };
    this.mach = 0; this.machCible = 0;   // 0 = fermé, 1 = ouvert
    this.machPrec = 0; this.machBloquee = false;
    this.aimantOn = false;
    this.verins = [1, 1, 1, 1];          // 1 = patin au sol
    this.vVerins = [0, 0, 0, 0];
    this.chenilles = { g: 0, d: 0 }; this.tours = { g: 0, d: 0 };
    this.depl = 0;                        // distance parcourue (m)
    this.enMouvement = false;
    this.tigeTenue = null; this.tenuePar = null;
    this.evts = [];                       // événements pour la commande : saisie, relâche, blocage, contact
    this.tRepos = 0; this.contact = null; this.gesteDit = new Set(); this.touche = null; this.coince = false; this.exces = 0;   // touche : dernier contact dur, tant que le mât n'en est pas dégagé
    this.flex = 0;                        // pivotement cédé sous un appui de côté (degrés)
    this.nContact = new THREE.Vector3(0, 1, 0); this.nPince = new THREE.Vector3(0, 1, 0);   // sens de l'appui le plus profond
    this.machCiblePrec = 0; this.tBloque = 0; this.blocageDit = false;
    this.osc = { t: 0, vt: 0, fe: 0, ve: 0, fs: 0, vs: 0, actif: false };   // balancement du châssis, souplesse de la flèche
    this.foreuse = null;
    this.longTige = L_TIGE; this.rayonTige = R_TIGE;
    this.signature = '';
    this.initTiges();
    this.appliquer(false, true);
  }

  initTiges() {
    this.cases = rodSlots().map(s => ({ ...s, pos: new THREE.Vector3(s.x, s.y, s.z), occupee: null }));
    this.tiges = [];
    this.bac = new THREE.Group(); this.bac.name = 'TigesDuBac'; this.caisse.add(this.bac);
    // petits décalages en long, comme dans un vrai bac
    const dx = [0.02, -0.025, 0.01, -0.015, 0.03, -0.02, 0, 0.025, -0.01, -0.03, 0.035, -0.03, 0.035];
    this.cases.forEach((c, i) => {
      if (!c.full) return;
      const n = this.tiges.length, o = buildRodAlone(); o.name = 'TIGE_' + String(n + 1).padStart(2, '0');
      o.traverse(k => { if (k.isMesh) { k.castShadow = true; k.receiveShadow = true; } });
      this.bac.add(o); o.position.set(c.x + dx[n % dx.length], c.y, c.z);
      c.occupee = o; this.tiges.push({ obj: o, etat: 'bac', cas: i, nom: o.name, decalSaisie: 0 });
    });
  }
  /** Tiges de plus, hors du bac : celles que la foreuse a déjà forées au départ (voir foreuse.enfoncer). */
  nouvellesTiges(n) {
    const out = [];
    for (let i = 0; i < n; i++) {
      const o = buildRodAlone(); o.name = 'TIGE_' + String(this.tiges.length + 1).padStart(2, '0');
      o.traverse(k => { if (k.isMesh) { k.castShadow = true; k.receiveShadow = true; } });
      const t = { obj: o, etat: 'trou', cas: -1, nom: o.name, decalSaisie: 0 };
      this.tiges.push(t); out.push(t);
    }
    return out;
  }

  // ---------- cinématique ----------
  /** Applique l'état au modèle.
   *  souple : ajoute le balancement et la souplesse de la flèche (affichage seulement).
   *  complet : recalcule aussi les vérins, les chaînes et les boyaux (affichage). Sinon, seule la chaîne du bras est mise à jour. */
  appliquer(souple = false, complet = false) {
    const r = this.rig, j = this.j, o = this.osc;
    r.set('turret', j.slew + this.flex + (souple ? o.fs : 0)); r.set('arm', j.epaule + (souple ? o.fe : 0)); r.set('tele', j.tele);
    r.set('wrist', j.poignet); r.set('tool', j.rot); r.set('tilt', j.incl);
    r.set('grip', this.mach * 100);
    // Stabilisateurs : au-delà de l'appui au sol, ils soulèvent le châssis.
    let h = 0, sx = 0, sz = 0, sxx = 0, szz = 0; const xm = (VERINS[0].x + VERINS[2].x) / 2;
    for (let i = 0; i < 4; i++) {
      r.setJoint(VERINS[i].id, this.verins[i] * 100);
      const l = Math.max(0, this.verins[i] - 1) * COURSE_SOL, dx = VERINS[i].x - xm;
      h += l / 4; sx += l * dx; sxx += dx * dx; sz += l * VERINS[i].z; szz += VERINS[i].z * VERINS[i].z;
    }
    const a = sx / sxx, b = sz / szz;      // pentes du châssis en long et en travers
    const psi = j.slew * D2R, th = souple ? o.t : 0;
    this.caisse.position.y = h - a * xm;
    this.caisse.rotation.set(-Math.atan(b) - th * Math.sin(psi), 0, Math.atan(a) - th * Math.cos(psi));
    const rc = this.racine; rc.updateMatrix(); rc.matrixWorld.copy(rc.matrix);
    this.poseSouple = souple;
    if (complet) { r.update(); return; }
    r.pose();
    this.n.incl.updateWorldMatrix(true, false);
    this.machoires[0].updateWorldMatrix(false, false); this.machoires[1].updateWorldMatrix(false, false);
  }
  /** Met tout le modèle à jour pour l'affichage, avec le balancement. À appeler une fois par pas, après la logique. */
  /** Place de la machine au sol : { x, z, ry }. */
  poseSol() { const r = this.racine; return { x: r.position.x, z: r.position.z, ry: r.rotation.y }; }
  afficher() {
    const j = this.j, o = this.osc, p = this.racine.position;
    const s = [j.slew + this.flex, j.epaule, j.tele, j.poignet, j.rot, j.incl, this.mach, ...this.verins, p.x, p.z, this.racine.rotation.y, o.t, o.fe, o.fs].map(x => x.toFixed(5)).join();
    if (s === this.signature) {
      // Rien n'a bougé, mais la logique (pas) a reposé la machine sans balancement : on remet la pose affichée,
      // sinon le châssis perd son inclinaison d'équilibre au repos. Vérins, chaînes et boyaux ont été calculés
      // pour cette même pose : pas besoin de tout recalculer.
      if (!this.poseSouple) this.appliquer(true);
      return;
    }
    this.signature = s; this.appliquer(true, true);
    if (this.liaison) this.liaison.suivre(this.poseSol());
    if (this.salete) this.salete();
  }
  pointSerrage(out = new THREE.Vector3()) { return this.centrePince.getWorldPosition(out); }
  /** Axe de la tige tenue par la pince (monde). */
  axePince(out = new THREE.Vector3()) { return out.set(0, 0, 1).applyQuaternion(this.n.incl.getWorldQuaternion(_q)).normalize(); }
  /** Point de l'axe de pivotement de la flèche (monde). */
  axePivot(out = new THREE.Vector3()) { return this.n.turret.getWorldPosition(out); }
  /** Le centre de serrage est-il dans le bac, ou à moins de h au dessus de ses flancs ? */
  auDessusBac(h = 0.25) {
    const l = this.pointSerrage(new THREE.Vector3()).applyMatrix4(new THREE.Matrix4().copy(this.caisse.matrixWorld).invert());
    return l.x > T.x0 && l.x < T.x1 && Math.abs(l.z) < T.zo && l.y < HAUT_BAC + h;
  }
  /** Hauteur (monde) d'un point situé à h au dessus des flancs du bac. */
  hauteurBac(h = 0.3) { return new THREE.Vector3(0, HAUT_BAC + h, 0).applyMatrix4(this.caisse.matrixWorld).y; }
  /** Hauteurs extrêmes [bas, haut] du centre de serrage et de la tige tenue (monde) : plans limites de la trajectoire (11.6.4.3).
   *  supposee : sans tige tenue, compter une tige tenue par son centre dans l'axe de la pince. */
  etendueY(supposee = false) {
    const g = this.pointSerrage(new THREE.Vector3()), t = this.tigeTenue;
    if (!t && !supposee) return [g.y, g.y];
    const c = t ? this.centreTige(t.obj, new THREE.Vector3()) : g, ax = t ? this.axeTige(t.obj, new THREE.Vector3()) : this.axePince(new THREE.Vector3());
    const d = Math.abs(ax.y) * L_TIGE / 2 + R_TIGE * Math.sqrt(Math.max(0, 1 - ax.y * ax.y));
    return [Math.min(g.y, c.y - d), Math.max(g.y, c.y + d)];
  }
  /** Haut (monde) de la flèche et du cadre de la pince : mêmes sphères que pointsControle(), sans les griffes ni la tige.
   *  11.6.4.3 : la LIMITE SUPÉRIEURE retient « le RodBot, muni de sa tige », pas seulement la tige. */
  hautMat() {
    const sh = this.n.epaule.getWorldPosition(_hm1), wr = this.n.poignet.getWorldPosition(_hm2);
    const dy = _hm3.set(0, 1, 0).applyQuaternion(this.n.epaule.getWorldQuaternion(_hmq)).y * 0.11;
    // sphères de la flèche de k = 0,45 à 1 entre l'épaule et le poignet : le plus haut est à un bout
    let h = Math.max(sh.y + (wr.y - sh.y) * 0.45, wr.y) + dy + 0.13;
    h = Math.max(h, wr.y + 0.15);
    const mi = this.n.incl.matrixWorld;
    for (const [y, r] of CADRE_PINCE) h = Math.max(h, _hm3.set(0, y, 0).applyMatrix4(mi).y + r);
    return h;
  }
  /** Assiette de la pince dans le plan de la flèche (degrés) : 0 = pendante, positive = relevée vers l'extérieur. */
  get assiette() { return this.j.epaule + this.j.poignet; }

  // Commande LINÉAIRE : vitesses radiale et verticale (m/s) -> vitesses de levage et de télescope.
  // L'assiette de la pince est gardée : le poignet compense le levage.
  ikVitesse(vr, vy) {
    const phi = this.j.epaule * D2R, ax = this.T0.x + this.j.tele, ay = this.T0.y;
    const c = Math.cos(phi), s = Math.sin(phi);
    const J11 = -s * ax - c * ay, J21 = c * ax - s * ay;   // dérivées selon l'angle
    const J12 = c, J22 = s;                                 // dérivées selon le télescope
    const det = J11 * J22 - J12 * J21; if (Math.abs(det) < 1e-6) return { epaule: 0, tele: 0 };
    return { epaule: (J22 * vr - J12 * vy) / det / D2R, tele: (-J21 * vr + J11 * vy) / det };
  }

  // Pose qui amène le centre de serrage sur un point du monde, pour une assiette de la pince (degrés, 0 = pendante).
  // garder : articulations imposées (rotation, inclinaison). Retourne null si le point est hors de portée.
  poseVers(cible, assiette = 0, garder = {}) {
    const sauve = { ...this.j };
    const inv = _m.copy(this.racine.matrixWorld).invert();
    const loc = cible.clone().applyMatrix4(inv), pl = this.axePivot(new THREE.Vector3()).applyMatrix4(inv);
    const slew = Math.atan2(-(loc.z - pl.z), loc.x - pl.x) / D2R;
    const j = { ...this.j, ...garder, slew };
    // décalage du poignet au centre de serrage, mesuré dans le plan de la flèche pour cette assiette
    this.j = { ...j, epaule: 0, tele: 0, poignet: assiette }; this.appliquer();
    const invT = new THREE.Matrix4().copy(this.n.turret.matrixWorld).invert();
    const pW = this.n.poignet.getWorldPosition(new THREE.Vector3()).applyMatrix4(invT), pG = this.pointSerrage(new THREE.Vector3()).applyMatrix4(invT);
    const tLoc = cible.clone().applyMatrix4(invT);
    this.j = sauve; this.appliquer();
    const rx = tLoc.x - (pG.x - pW.x) - this.Sp.x, ry = tLoc.y - (pG.y - pW.y) - this.Sp.y, R2 = rx * rx + ry * ry;
    const disc = R2 - this.T0.y * this.T0.y; if (disc < 0) return null;
    const d = Math.sqrt(disc) - this.T0.x;
    if (d < -0.001 || d > LIMITES.tele[1] + 0.001) return null;
    const ep = (Math.atan2(ry, rx) - Math.atan2(this.T0.y, this.T0.x + d)) / D2R;
    if (ep < LIMITES.epaule[0] - 0.01 || ep > LIMITES.epaule[1] + 0.01) return null;
    const po = assiette - ep;
    if (po < LIMITES.poignet[0] || po > LIMITES.poignet[1] || Math.abs(slew) > LIMITES.slew[1]) return null;
    return { ...j, epaule: ep, tele: Math.max(0, d), poignet: po };
  }

  // ---------- pas de simulation ----------
  // cmd : vitesses demandées par articulation (unités/s). Retourne la faute de collision éventuelle.
  pas(dt, cmd, controle) {
    const hyd = !controle || controle.actif || controle.hydrauliqueLocal;   // sans pression, rien ne bouge
    const avant = { ...this.j }, vAvant = { ...this.v }, verinsAvant = [...this.verins];
    // le débit de la pompe se partage : plusieurs fonctions à fond ralentissent
    let demande = 0; for (const k of JOINTS) demande += Math.abs(cmd[k] || 0) / VITESSES[k];
    if (demande <= 0.02) this.gesteDit.clear();   // manettes au neutre : le geste suivant est un nouveau geste
    const part = hyd ? Math.min(1, 1.6 / Math.max(demande, 1e-6)) : 0;
    // limites de pivotement (8.2) : le contrôleur arrête le pivotement commandé à distance. Les leviers manuels (LOCAL)
    // agissent sur les valves sans lui : seules les butées mécaniques les arrêtent.
    const bs = controle && controle.actif && controle.buteesSlew ? controle.buteesSlew() : null;
    this.buteeLog = 0;   // -1 ou 1 : pivotement arrêté par une limite logicielle pendant ce pas
    let vRel = 0;
    for (const k of JOINTS) {
      const cible = (cmd[k] || 0) * part, tau = TAU[k][cible === 0 ? 1 : 0];
      this.v[k] += (cible - this.v[k]) * Math.min(1, dt / tau);
      if (Math.abs(this.v[k]) < VITESSES[k] * 2e-3 && cible === 0) this.v[k] = 0;
      let x = this.j[k] + this.v[k] * dt;
      let [a, b] = LIMITES[k];
      if (k === 'slew' && bs) {
        // une limite arrête le pivotement qui s'en éloigne ; un mât déjà au-delà (limite changée) peut y revenir
        const a2 = Math.max(a, Math.min(bs[0], avant.slew)), b2 = Math.min(b, Math.max(bs[1], avant.slew));
        if ((x < a2 && a2 > a) || (x > b2 && b2 < b)) this.buteeLog = x < a2 ? -1 : 1;
        a = a2; b = b2;
      }
      if (x < a) { x = a; this.v[k] = 0; } else if (x > b) { x = b; this.v[k] = 0; }
      this.j[k] = x; vRel = Math.max(vRel, Math.abs(this.v[k]) / VITESSES[k]);
    }
    let bouge = vRel > 0.02;
    // stabilisateurs : environ 4 s pour toucher le sol
    for (let i = 0; i < 4; i++) {
      if (!this.vVerins[i] || !hyd) continue;
      const x = Math.min(VERIN_MAX, Math.max(0, this.verins[i] + this.vVerins[i] * dt / 4));
      if (x !== this.verins[i]) { this.verins[i] = x; bouge = true; }
    }
    this.appliquer();
    let faute = null, c = this.collision();
    const insiste = this.tRepos; this.tRepos = 0;   // poussée continue sur une tige qui repose encore (s)
    if (c && c.startsWith('c_')) c = this.ceder(c);
    // les mâchoires se sont centrées sur la tige que la tête tient encore : la pince ne revient pas tant que la tête ne l'a pas lâchée,
    // sinon la tige bougeait toute seule, et l'apprenant recevait la faute sans avoir touché au mât
    else if (!c && this.flex && !(this.tigeTenue && this.tigeTenue.offerte)) this.revenir(dt);
    const cible = { ...this.j };
    const poser = f => { for (const k of JOINTS) this.j[k] = avant[k] + (cible[k] - avant[k]) * f; this.appliquer(); };
    if (contactDur(c)) {
      // Contact dur (conduites, toit, paroi, sol, foreuse, RodBot, poste de l'opérateur) : rien ne s'y enfonce, même manette
      // à peine poussée ou limite de valve basse. Le mât s'arrête au même endroit à toutes les vitesses ; dans l'autre sens, il se dégage.
      const piece = this.pieceTouchee; let ok = 0, partiel = false;
      poser(0);
      let c0 = this.collision();
      // les stabilisateurs poussent le mât contre l'obstacle : ils s'arrêtent aussi
      if (contactDur(c0) && this.verins.some((x, i) => x !== verinsAvant[i])) { this.verins = verinsAvant; this.appliquer(); c0 = this.collision(); }
      if (!contactDur(c0)) {
        // pose d'avant libre : on approche au plus près (jusqu'au seizième du pas), puis on s'arrête
        if (!c0) for (const f of [0.5, 0.25, 0.125, 0.0625]) { poser(ok + f); if (!this.collision()) ok += f; }
        poser(ok); for (const k of JOINTS) this.v[k] = 0;
        faute = c; this.coince = false;
      } else {
        // déjà en contact sans avoir poussé (mâchoires qui s'ouvrent contre une paroi, tige qui se cale...) : seul ce qui ne
        // s'enfonce pas plus est permis, articulation par articulation
        const immobile = JOINTS.every(k => cible[k] === avant[k]);
        let e = immobile ? 0 : this.enfoncement();
        poser(1);
        if (immobile || this.enfoncement() <= e) ok = 1;
        else {
          poser(0);
          for (const k of JOINTS) {
            if (cible[k] === avant[k]) continue;
            this.j[k] = cible[k]; this.appliquer();
            const ek = this.enfoncement();
            if (ek <= e) { e = ek; partiel = true; } else { this.j[k] = avant[k]; this.v[k] = 0; }
          }
          this.appliquer();
        }
        if (!this.coince) faute = c;
        this.coince = true;
      }
      this.touche = c; this.pieceFaute = c === 'f_machine' ? piece : null;
      bouge = bouge && (ok > 0 || partiel);
    } else if (c) {
      const exces = this.exces; let ok = 0, partiel = false;
      this.coince = false;
      poser(0);
      const c0 = this.collision();
      if (c0) {
        // Déjà en appui (tige calée par l'aimant, mâchoires entre deux tiges) : tout mouvement qui n'appuie pas plus est permis,
        // et un appui léger ne gêne pas la flèche.
        if (c0.startsWith('c_')) {
          let e = Math.max(this.exces, BANDE_APPUI);
          if (exces <= e + 1e-7) ok = 1;
          else {
            // Sinon on garde, articulation par articulation, celles qui n'appuient pas plus (les vérins ne partent pas tous en même temps).
            for (const k of JOINTS) {
              if (cible[k] === avant[k]) continue;
              this.j[k] = cible[k]; this.appliquer();
              const ck = this.collision();
              if (!ck || (ck.startsWith('c_') && this.exces <= e + 1e-7)) { e = Math.max(ck ? this.exces : 0, BANDE_APPUI); partiel = true; }
              else { this.j[k] = avant[k]; this.v[k] = 0; }
            }
            this.appliquer();
          }
        } else ok = 1;   // un contact dur devient un simple appui : la pièce se dégage
      }
      // Sinon on approche au plus près (moitié, quart, huitième du pas), puis on s'arrête.
      else for (const f of [0.5, 0.25, 0.125]) { poser(ok + f); if (!this.collision()) ok += f; }
      if (!partiel) {
        poser(ok);
        if (ok < 1) for (const k of JOINTS) this.v[k] = 0;
      }
      // même contact, mais un nouveau geste bloqué (manette relâchée puis reprise, ou une autre articulation) : l'évènement est redonné
      if (ok < 1 && !partiel && demande > 0.02) {
        const geste = JOINTS.filter(k => Math.abs(cmd[k] || 0) > 0.02 * VITESSES[k]);
        if (this.contact !== c || geste.some(k => !this.gesteDit.has(k))) { this.contact = c; this.evts.push({ t: 'contact', quoi: c }); }
        for (const k of geste) this.gesteDit.add(k);
      }
      // la tige qu'on vient de prendre repose encore, et le mât pousse toujours vers le bas : une vraie poussée sur le sol ou le RodBot
      if (c === 'c_repos' && ok < 1 && !partiel && demande > 0.02 && (this.tRepos = insiste + dt) > INSISTE) faute = this.tigeTenue.repos.code;
      bouge = bouge && (ok > 0 || partiel);
    } else {
      this.coince = false; if (vRel > 0.02) this.contact = this.touche = null;
    }
    if (this.tigeTenue && this.tigeTenue.repos) this.quitterRepos(this.tigeTenue);
    // mâchoires, aimant, saisie et relâche
    if (hyd && this.mouvoirMachoires(dt)) bouge = true;
    this.majPrise(dt, demande <= 0.02 && vRel <= 0.02);
    this.balancement(dt, vAvant);
    this.enMouvement = bouge;
    this.machPrec = this.mach;
    return faute;
  }

  /** Poussée de côté par une tige, la pince cède (pivotement souple). Retourne null si l'appui disparaît, sinon le contact. */
  ceder(c) {
    const f0 = this.flex;
    for (let i = 0; i < 6; i++) {
      const g = this.pointSerrage(_a), pv = this.axePivot(_b), rx = g.x - pv.x, rz = g.z - pv.z, ray = Math.hypot(rx, rz);
      if (ray < 0.3) break;
      // part de l'appui dans le sens du pivotement (un pivotement positif déplace la pince selon (rz, 0, -rx))
      const n = this.nContact, nt = (n.x * rz - n.z * rx) / (ray * Math.max(n.length(), 1e-9));
      if (Math.abs(nt) < PENTE_GLISSE) break;
      const f = Math.max(-FLEX_MAX, Math.min(FLEX_MAX, this.flex + Math.sign(nt) * (this.exces + 0.0004) / (Math.abs(nt) * ray) / D2R));
      if (f === this.flex) break;
      this.flex = f; this.appliquer();
      const c1 = this.collision();
      if (!c1) return null;
      if (!c1.startsWith('c_')) break;
    }
    if (this.flex !== f0) { this.flex = f0; this.appliquer(); return this.collision(); }
    return c;
  }
  /** La pince revient d'elle-même quand plus rien ne la pousse de côté. */
  revenir(dt) {
    const f0 = this.flex, pas = FLEX_RETOUR * dt;
    this.flex = Math.abs(f0) <= pas ? 0 : f0 - Math.sign(f0) * pas; this.appliquer();
    if (this.collision()) { this.flex = f0; this.appliquer(); }
  }

  /** Ouvre ou ferme les mâchoires vers machCible. Elles s'arrêtent contre les tiges voisines : la tige à saisir, elle, se cale entre les griffes. */
  mouvoirMachoires(dt) {
    if (this.machCible !== this.machCiblePrec) { this.machCiblePrec = this.machCible; this.tBloque = 0; this.blocageDit = false; }
    const dm = this.machCible - this.mach;
    if (Math.abs(dm) < 1e-3) { this.machBloquee = false; this.tBloque = 0; return false; }
    const m0 = this.mach, m1 = m0 + Math.sign(dm) * Math.min(Math.abs(dm), dt / DUREE_MACH);
    const cand = this.tigeTenue || (this.chercherTige(TOL_PINCE, ANG_PINCE) || {}).tige || null;
    const obs = this.obstacles(cand);
    this.mach = m1; this.appliquer();
    if (this.contactPince(obs, false, false, JEU_MACH)) {
      const e1 = this.exces;
      this.mach = m0; this.appliquer();
      // déjà en appui : on laisse faire le mouvement qui dégage
      if (!(this.contactPince(obs, false, false, JEU_MACH) && e1 < this.exces - 1e-5)) {
        // bloquées pour de bon (pas seulement freinées pendant qu'on lève) : on le dit une fois par commande
        this.machBloquee = true; this.tBloque += dt;
        if (this.tBloque > 0.4 && !this.blocageDit) { this.blocageDit = true; this.evts.push({ t: 'bloque', quoi: 'machoires', ouvre: this.machCible > this.mach }); }
        return false;
      }
      this.mach = m1; this.appliquer();
    }
    this.machBloquee = false; this.tBloque = 0;
    return true;
  }

  /** Aimant et mâchoires : qui tient la tige ? arrete : manettes lâchées et mât arrêté. */
  majPrise(dt, arrete = true) {
    if (!this.tigeTenue) {
      if (this.aimantOn) {
        const c = this.chercherTige(TOL_AIMANT, ANG_AIMANT, true);
        // la tige que la tête de la foreuse présente arrête le grappin qui arrive : l'aimant la colle ensuite, manettes lâchées.
        // Collée en route, elle suivait le mât jusqu'à son arrêt : c'était une faute à chaque approche, même lente
        if (c && (arrete || !c.tige.offerte)) {
          // l'aimant attire la tige : la pince tourne d'elle-même dans son axe (souplesse du rotateur), puis la tige colle
          const psi = this.lacetVers(c.tige), [r0, r1] = LIMITES.rot;
          if (Math.abs(psi) > 0.4) {
            const d = Math.sign(psi) * Math.min(Math.abs(psi), VITESSES.rot * 1.5 * dt);
            this.j.rot = Math.max(r0, Math.min(r1, this.j.rot + d)); this.appliquer();
          } else if (c.angle <= APLOMB_AIMANT) this.prendre(c.tige, 'aimant', c);
        }
      }
      if (!this.tigeTenue && this.mach < 0.12 && this.machPrec >= 0.12) {
        const c = this.chercherTige(TOL_PINCE, ANG_PINCE);
        if (c) this.prendre(c.tige, 'pince', c);
        else this.evts.push({ t: 'vide' });   // refermées sans tige
      }
    } else {
      const t = this.tigeTenue;
      // les mâchoires qui se referment redressent la tige dans l'axe de la pince (pas celle que la tête de la foreuse tient encore)
      if (this.tenuePar === 'aimant' && this.mach < 0.6 && !t.cale && !t.droite && !t.offerte) this.caler(t, true, 0.3);
      if (this.mach < SERRE) { if (this.tenuePar !== 'pince') { this.tenuePar = 'pince'; this.evts.push({ t: 'serree', tige: t }); } }
      else if (this.aimantOn) this.tenuePar = 'aimant';
      else this.relacher();
      // la tige se cale dans les sabots (aimant) ou entre les griffes
      if (t.cale && this.tigeTenue === t) {
        const k = Math.min(1, (t.cale.k += dt / t.cale.duree));
        t.obj.position.lerpVectors(t.cale.p0, t.cale.p1, k); t.obj.quaternion.slerpQuaternions(t.cale.q0, t.cale.q1, k);
        if (k >= 1) t.cale = null;
      }
    }
  }

  /** Angle (degrés) dont il faut tourner la pince, autour de son axe de rotation, pour la mettre dans l'axe d'une tige. */
  lacetVers(t) {
    const aP = this.axePince(_a), aT = this.axeTige(t.obj, _b); if (aT.dot(aP) < 0) aT.negate();
    const u = _c.set(0, 1, 0).applyQuaternion(this.n.rot.getWorldQuaternion(_q)).normalize();
    return Math.atan2(u.dot(_v.crossVectors(aP, aT)), aP.dot(aT) - u.dot(aP) * u.dot(aT)) / D2R;
  }
  /** La tige tenue vient se caler sur le siège. droite : elle se redresse aussi dans l'axe de la pince (mâchoires). */
  caler(t, droite, duree = 0.25) {
    const o = t.obj, ax = _v.set(1, 0, 0).applyQuaternion(o.quaternion).normalize();
    const p1 = new THREE.Vector3(), q1 = o.quaternion.clone();
    if (droite) {
      const sens = ax.z >= 0 ? 1 : -1;
      q1.setFromUnitVectors(ax, _w.set(0, 0, sens)).multiply(o.quaternion);
      p1.set(0, SIEGE_Y, o.position.z);
    } else {
      // sans tourner : la tige glisse de côté jusqu'à ce que son axe passe par le siège
      const d = _w.set(0, SIEGE_Y, 0).sub(o.position); p1.copy(o.position).add(d.addScaledVector(ax, -d.dot(ax)));
    }
    t.droite = droite;
    t.cale = { k: 0, duree, p0: o.position.clone(), q0: o.quaternion.clone(), p1, q1 };
  }

  /** Balancement du châssis et souplesse de la flèche : réaction aux départs et aux arrêts (affichage seulement). */
  balancement(dt, vAvant) {
    const o = this.osc, surVerins = this.verins.filter(x => x >= 1).length >= 3;
    const aE = (this.v.epaule - vAvant.epaule) / Math.max(dt, 1e-3) * D2R, aS = (this.v.slew - vAvant.slew) / Math.max(dt, 1e-3) * D2R;
    const portee = 1.4 + this.j.tele, charge = this.tigeTenue ? 1.3 : 1;
    // châssis : sur ses chenilles il bouge plus que sur ses stabilisateurs
    const w = surVerins ? 15 : 7, z = surVerins ? 0.55 : 0.28;
    const eq = (surVerins ? 0.0006 : 0.004) * (portee / 2.3) * charge * Math.cos(this.j.epaule * D2R);
    o.vt += (-w * w * (o.t - eq) - 2 * z * w * o.vt + 0.35 * aE * portee / 2.3 * charge) * dt; o.t += o.vt * dt;
    // flèche : elle rebondit un peu à l'arrêt du levage et du pivotement
    o.ve += (-100 * o.fe - 6 * o.ve - 0.9 * aE * portee / 2.3 * charge / D2R * 0.01) * dt; o.fe += o.ve * dt;
    o.vs += (-81 * o.fs - 5.5 * o.vs - 0.9 * aS * portee / 2.3 * charge / D2R * 0.01) * dt; o.fs += o.vs * dt;
    const lim = (x, m) => Math.max(-m, Math.min(m, x));
    o.t = lim(o.t, 0.012); o.fe = lim(o.fe, 0.35); o.fs = lim(o.fs, 0.35);
    o.actif = Math.abs(o.t - eq) > 2e-5 || Math.abs(o.vt) > 1e-4 || Math.abs(o.fe) > 1e-3 || Math.abs(o.ve) > 1e-2 || Math.abs(o.fs) > 1e-3 || Math.abs(o.vs) > 1e-2;
  }

  // Déplacement sur chenilles (mode ralenti) : vg, vd en m/s. Retourne vrai si la machine roule.
  rouler(dt, vg, vd) {
    const tau = 0.35, ch = this.chenilles;
    ch.g += (vg - ch.g) * Math.min(1, dt / tau); ch.d += (vd - ch.d) * Math.min(1, dt / tau);
    if (Math.abs(ch.g) < 1e-4 && !vg) ch.g = 0; if (Math.abs(ch.d) < 1e-4 && !vd) ch.d = 0;
    const v = (ch.g + ch.d) / 2, w = (ch.d - ch.g) / (2 * COTES.track.gaugeHalf); // voie de 46 po
    if (!v && !w) return false;
    const r = this.racine, x0 = r.position.x, z0 = r.position.z, a0 = r.rotation.y;
    // l'avant du RodBot est vers -X
    r.position.x += -Math.cos(a0) * v * dt; r.position.z += Math.sin(a0) * v * dt; r.rotation.y += w * dt;
    this.appliquer();
    // une tige au sol sous une chenille arrête la machine : on ne roule pas dessus (« trajectoire exempte d'obstacles », page 53)
    const n1 = this.sousChenille();
    if (n1 > 1e-4) {
      const x1 = r.position.x, z1 = r.position.z, a1 = r.rotation.y;
      r.position.x = x0; r.position.z = z0; r.rotation.y = a0; this.appliquer();
      if (n1 > this.sousChenille() + 1e-5) { ch.g = 0; ch.d = 0; this.evts.push({ t: 'route' }); return false; }
      r.position.x = x1; r.position.z = z1; r.rotation.y = a1; this.appliquer();   // elle s'en écarte
    }
    // flexibles et câbles de liaison (page 53) : rien n'arrête la machine qui roule dessus, c'est une faute
    if (this.liaison && this.liaison.sousChenille(this.poseSol(), CHENILLE)) this.evts.push({ t: 'faute', code: 'f_liaison' });
    const h = this.heurtChassis(), c = h || this.collision();
    if (contactDur(c)) {
      // la machine s'arrête contre l'obstacle ; un mât déjà en contact peut seulement s'en écarter
      const x1 = r.position.x, z1 = r.position.z, a1 = r.rotation.y, e1 = h ? Infinity : this.enfoncement();
      r.position.x = x0; r.position.z = z0; r.rotation.y = a0; this.appliquer();
      if (!contactDur(this.collision()) || e1 > this.enfoncement()) {
        ch.g = 0; ch.d = 0;
        this.evts.push({ t: 'faute', code: c });
        return false;
      }
      r.position.x = x1; r.position.z = z1; r.rotation.y = a1; this.appliquer();
    }
    this.tours.g += ch.g * dt; this.tours.d += ch.d * dt;
    this.depl += Math.abs(v * dt) + Math.abs(w * dt) * 0.6;
    return true;
  }
  /** De combien (m, vue de dessus) une chenille mord sur une tige couchée au sol ; 0 si le sol est libre. Entre les chenilles, la tige passe dessous. */
  sousChenille() {
    let m = 0; const inv = _m.copy(this.racine.matrixWorld).invert();
    for (const t of this.tiges) {
      if (t.etat !== 'sol') continue;
      const c = this.centreTige(t.obj, _a), ax = this.axeTige(t.obj, _b);
      _c.copy(c).addScaledVector(ax, -L_TIGE / 2).applyMatrix4(inv).setY(0); _d.copy(c).addScaledVector(ax, L_TIGE / 2).applyMatrix4(inv).setY(0);
      for (const s of [-1, 1]) {
        // chenille : un segment, large de sa demi-largeur (bouts arrondis)
        _g.set(-CHENILLE.x + CHENILLE.demi, 0, s * CHENILLE.z); _h.set(CHENILLE.x - CHENILLE.demi, 0, s * CHENILLE.z);
        m = Math.max(m, CHENILLE.demi + R_TIGE - distSegSeg(_c, _d, _g, _h));
      }
    }
    return m;
  }
  /** Le châssis touche-t-il un mur ou la foreuse ? (gabarit : chenilles, pattes de levage, stabilisateurs) */
  heurtChassis() {
    const G = GALERIE, C = FOREUSE.chassis;
    for (const [x, z] of [[-1.55, -0.78], [-1.55, 0.78], [1.55, -0.78], [1.55, 0.78], [0, -0.78], [0, 0.78], [-1.55, 0], [1.55, 0]]) {
      const p = _a.set(x, 0.3, z).applyMatrix4(this.racine.matrixWorld);
      if (p.z < G.z0 + 0.3 || p.z > G.z1 - 0.3 || p.x < G.x0 + 0.3 || p.x > G.x1 - 0.3) return 'f_mur';
      if (contreBarriere(p, 0)) return 'f_poste';
    }
    const inv = _m.copy(this.racine.matrixWorld).invert();
    // la foreuse : tout le rectangle du RodBot, pas seulement ces points (en virage, le pied du mât passait entre deux). Le pied : deux disques.
    const disque = (x, z, r) => { const l = _a.set(x, 0.3, z).applyMatrix4(inv); return Math.hypot(Math.max(Math.abs(l.x) - 1.55, 0), Math.max(Math.abs(l.z) - 0.78, 0)) < r; };
    if (disque(FOREUSE.x, FOREUSE.z, 0.45) || disque(FOREUSE.x, FOREUSE.z - 0.45, 0.4)) return 'f_foreuse';
    // son châssis : deux rectangles se touchent, sauf si un de leurs quatre axes les sépare
    const e = this.racine.matrixWorld.elements, dx = e[12] - (C.x0 + C.x1) / 2, dz = e[14] - (C.z0 + C.z1) / 2, hx = (C.x1 - C.x0) / 2 + 0.05, hz = (C.z1 - C.z0) / 2 + 0.05;
    const separe = (x, z) => Math.abs(dx * x + dz * z) > hx * Math.abs(x) + hz * Math.abs(z) + 1.55 * Math.abs(e[0] * x + e[2] * z) + 0.78 * Math.abs(e[8] * x + e[10] * z);
    if (!separe(1, 0) && !separe(0, 1) && !separe(e[0], e[2]) && !separe(e[8], e[10])) return 'f_foreuse';
    // bout d'une barrière entre deux de ces points
    for (const s of LISSES) for (const e of [s.a, s.b]) { const l = _a.copy(e).applyMatrix4(inv); if (Math.abs(l.x) < 1.55 + BARRIERE.e && Math.abs(l.z) < 0.78 + BARRIERE.e) return 'f_poste'; }
    return null;
  }

  // ---------- contacts et collisions ----------
  /** Segment le long de la tige de la pince, donné dans le repère de l'inclinaison. */
  segPince(x, y, demi, a, b) {
    const mw = this.n.incl.matrixWorld;
    a.set(x, y, -demi).applyMatrix4(mw); b.set(x, y, demi).applyMatrix4(mw);
  }
  /** Tiges qui font obstacle : dans le bac, posées, au sol (elles roulent un peu si on les pousse de côté), et celle que la foreuse tient. */
  obstacles(sauf = null) {
    const out = [];
    for (const t of this.tiges) {
      if (t === this.tigeTenue || t === sauf) continue;
      const libre = t.etat === 'bac' || t.etat === 'sol' || t.etat === 'pose';
      if (!libre && t.etat !== 'foreuse') continue;
      const c = this.centreTige(t.obj, new THREE.Vector3()), ax = this.axeTige(t.obj, new THREE.Vector3());
      out.push({ t, roule: libre, a: c.clone().addScaledVector(ax, -L_TIGE / 2), b: c.addScaledVector(ax, L_TIGE / 2) });
    }
    // boîte qui contient toutes ces tiges (leurs axes) : un point loin de la boîte ne touche aucune d'elles
    const B = out.boite = [1e9, 1e9, 1e9, -1e9, -1e9, -1e9];
    for (const { a, b } of out) for (const p of [a, b]) {
      B[0] = Math.min(B[0], p.x); B[1] = Math.min(B[1], p.y); B[2] = Math.min(B[2], p.z);
      B[3] = Math.max(B[3], p.x); B[4] = Math.max(B[4], p.y); B[5] = Math.max(B[5], p.z);
    }
    return out;
  }
  /** Contact de la pince (mâchoires, pièces fixes) avec des tiges. Retourne 'c_griffes', 'c_tiges' ou null ; this.exces = profondeur du contact.
   *  strict : sans le jeu des tiges du bac. fixes : avec les pièces fixes. */
  contactPince(obs, strict = false, fixes = true, jeu = 0) {
    this.exces = 0;
    if (!obs.length) return null;
    const M = [this.machoires[0].matrixWorld, this.machoires[1].matrixWorld, this.n.incl.matrixWorld];
    const centre = _g.set(0, -0.1, 0).applyMatrix4(M[2]);
    // Au-delà de cette distance, une ligne ne touche pas la tige (e = R_TIGE - d - tol reste négatif, même avec le jeu)
    const portee = R_TIGE - TOL - jeu + 1e-6, E = this.enveloppes;
    let res = null, pret = false;
    for (const o of obs) {
      if (distSeg(centre, o.a, o.b) > 0.6) continue;          // tige hors d'atteinte de la pince
      if (!pret) {   // enveloppes placées une fois, lignes placées seulement si une tige s'en approche
        pret = true;
        for (const P of E) {
          if (P.m === 2 && !fixes) continue;
          P.s = M[P.m].getMaxScaleOnAxis(); P.a.set(P.xc, P.yc, -P.d).applyMatrix4(M[P.m]); P.b.set(P.xc, P.yc, P.d).applyMatrix4(M[P.m]);
          for (const g of P.sous) { g.place = false; g.lignesPlacees = false; }
        }
      }
      // groupes de lignes assez près de cette tige : seules leurs lignes sont mesurées (même résultat, beaucoup moins de calcul)
      let aucun = true;
      for (const P of E) {
        const proche = !(P.m === 2 && !fixes) && distSegSeg(P.a, P.b, o.a, o.b) < P.s * P.rc + portee;
        for (const g of P.sous) {
          g.proche = false;
          if (!proche) continue;
          if (!g.place) { g.place = true; g.a.set(g.xc, g.yc, -g.d).applyMatrix4(M[g.m]); g.b.set(g.xc, g.yc, g.d).applyMatrix4(M[g.m]); }
          if (distSegSeg(g.a, g.b, o.a, o.b) >= P.s * g.rc + portee) continue;
          g.proche = true; aucun = false;
          if (!g.lignesPlacees) { g.lignesPlacees = true; for (const l of g.lignes) { l.a.set(l.x, l.y, -l.d).applyMatrix4(M[l.m]); l.b.set(l.x, l.y, l.d).applyMatrix4(M[l.m]); } }
        }
      }
      if (aucun) continue;
      for (const l of this.lignes) {
        if (!l.g.proche) continue;   // (les pièces fixes, quand fixes est faux, ne sont jamais proches)
        const d = distSegSeg(l.a, l.b, o.a, o.b);
        let tol = TOL + jeu;
        // une voisine poussée de côté par une mâchoire se tasse un peu : contact toléré ; appuyer dessus, non
        if (!strict && l.m < 2 && o.roule && Math.abs(_r.y) < 0.75 * d) tol = TOL_GUIDE + jeu;
        const e = R_TIGE - d - tol;
        if (e <= this.exces) continue;
        this.exces = e; this.nPince.copy(_r);
        res = l.m < 2 ? 'c_griffes' : 'c_tiges';
      }
    }
    return res;
  }
  /** Points de contrôle (monde) pour les obstacles massifs : flèche, colonne et cadre de la pince, mâchoires, tige tenue. */
  pointsControle() {
    const pts = [], mi = this.n.incl.matrixWorld;
    const sh = this.n.epaule.getWorldPosition(new THREE.Vector3()), wr = this.n.poignet.getWorldPosition(new THREE.Vector3());
    const haut = _u.set(0, 1, 0).applyQuaternion(this.n.epaule.getWorldQuaternion(_q)).multiplyScalar(0.11);
    for (let k = 0.45; k <= 1.001; k += 0.11) pts.push({ p: sh.clone().lerp(wr, k).add(haut), r: 0.13, quoi: 'mat' });
    pts.push({ p: wr, r: 0.15, quoi: 'pince' });
    const P = (x, y, z, r, quoi = 'pince') => pts.push({ p: new THREE.Vector3(x, y, z).applyMatrix4(mi), r, quoi });
    for (const [y, r] of CADRE_PINCE) P(0, y, 0, r);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) P(sx * 0.11, -0.01, sz * 0.235, 0.035);
    for (const s of [0, 1]) {
      const mj = this.machoires[s].matrixWorld, d = DEMI_MACHOIRE[s];
      for (const [x, y] of this.boutsMachoire) for (const sz of [-1, 1]) pts.push({ p: new THREE.Vector3(s ? -x : x, y, sz * d).applyMatrix4(mj), r: 0.004, quoi: 'griffe' });
    }
    if (this.tigeTenue) {
      const o = this.tigeTenue.obj, c = this.centreTige(o, new THREE.Vector3()), ax = this.axeTige(o, new THREE.Vector3());
      // les bouts de la tige sont plats : la dernière sphère s'arrête au bout
      const bout = 0.5 - R_TIGE / L_TIGE;
      for (let i = 0; i < N_SPHERES_TIGE; i++) pts.push({ p: c.clone().addScaledVector(ax, (-bout + 2 * bout * i / (N_SPHERES_TIGE - 1)) * L_TIGE), r: R_TIGE, quoi: 'tige' });
    }
    return pts;
  }
  /** Repères du planificateur de trajectoire (monde) : centre de serrage, coin du cadre de la pince, bouts de la tige tenue.
   *  Aucun point du mât ne bouge plus vite que le plus rapide d'entre eux. */
  reperes() {
    const pts = [this.pointSerrage(new THREE.Vector3()), new THREE.Vector3(0.11, -0.01, 0.235).applyMatrix4(this.n.incl.matrixWorld)];
    if (this.tigeTenue) {
      const o = this.tigeTenue.obj, c = this.centreTige(o, new THREE.Vector3()), ax = this.axeTige(o, new THREE.Vector3());
      pts.push(c.clone().addScaledVector(ax, L_TIGE / 2), c.clone().addScaledVector(ax, -L_TIGE / 2));
    }
    return pts;
  }
  /** Retourne un code de faute (f_...), un code de contact doux (c_...) ou null. this.exces = profondeur du contact doux.
   *  marge : air gardé autour des obstacles durs (planificateur de trajectoire) ; les contacts doux ne changent pas. */
  collision(marge = 0) {
    const inv = _m.copy(this.caisse.matrixWorld).invert(), G = GALERIE, tenue = this.tigeTenue;
    // contact dur avec le RodBot lui-même : on retient la pièce touchée, pour le dire à l'opérateur
    const dur = piece => { this.pieceTouchee = piece; return 'f_machine'; };
    const obs = this.obsFiges || this.obstacles();
    let doux = null, exces = 0; const nrm = this.nContact;
    // on garde l'appui le plus profond et son sens (de l'obstacle vers la pince)
    const appui = (code, e, n) => { if (e <= exces) return; exces = e; doux = code; if (n) nrm.copy(n); else nrm.set(0, 1, 0); };
    // tige prise là où elle reposait (sol, RodBot) et pas encore levée : elle y touche, c'est normal. Le mât qui la pousse vers le bas
    // s'arrête en douceur ; au sol, de travers ou enfoncée de plus de 1 cm, c'est un vrai contact.
    const repos = tenue && tenue.repos && marge <= 0 ? tenue.repos : null, jeuRepos = repos ? JEU_REPOS : 0, surRodBot = !!repos && repos.code === 'f_machine';
    if (repos) { const e = repos.y - TOL - this.centreTige(tenue.obj, _sa).y; if (e > 0) appui('c_repos', e); }
    for (const { p, r: r0, quoi } of this.pointsControle()) {
      const r = r0 + marge - (quoi === 'tige' ? jeuRepos : 0);
      if (p.y < r + (quoi === 'tige' && repos ? 0 : 0.004)) return 'f_sol';
      if (p.z < G.z0 + 0.22 + marge || p.z > G.z1 - 0.22 - marge || p.x < G.x0 + 0.25 + marge || p.x > G.x1 - 0.25 - marge) return 'f_mur';
      if (p.y > G.h - 0.2 - marge) return 'f_toit';
      if (p.y + r > BAS_SERVICES) for (const s of SERVICES) if (distSeg(p, s.a, s.b) < s.r + r) return 'f_services';
      if (this.foreuse && this.foreuse.touche(p, r, quoi)) return 'f_foreuse';
      if (contreBarriere(p, r)) return 'f_poste';   // barrière qui sépare l'opérateur de la machine (page 45)
      const op = this.obstaclePoste;   // poste de l'opérateur : télécommande (boîte) et trépied (cône)
      if (op && (op.boite.distanceToPoint(p) < r || (p.y < op.yHaut + r && Math.hypot(p.x - op.cx, p.z - op.cz) < op.rBase * Math.max(0, 1 - p.y / op.yHaut) + 0.04 + r))) return 'f_poste';
      if (surRodBot && quoi === 'tige') continue;   // elle repose sur le RodBot : il la touche déjà
      const l = _c.copy(p).applyMatrix4(inv);
      // bac : bouts, flancs, fond
      if (l.x > T.x0 - 0.02 - r && l.x < T.x1 + 0.02 + r && Math.abs(l.z) < T.zo + r) {
        if ((Math.abs(l.x - T.x0) < 0.01 + r || Math.abs(l.x - T.x1) < 0.01 + r) && l.y < HAUT_BAC + r) return dur('bac');
        if (Math.abs(Math.abs(l.z) - (T.zo - 0.0025)) < 0.005 + r && l.y < hautFlanc(l.x) + r) return dur('bac');
        if (l.x > T.x0 && l.x < T.x1 && Math.abs(l.z) < T.zo) {
          if (quoi === 'tige') { const e = T.bedY + R_TIGE - TOL - l.y; if (e > 0 && !marge) appui('c_bac', e); }   // une tige se pose sur les fourreaux du bac
          else if (l.y < T.floorTop + r) return dur('bac');
        }
      }
      if (quoi !== 'mat') {
        if (Math.abs(l.x) < 1.5 + r && Math.abs(l.z) < 0.76 + r && l.y < 0.66 + r) return dur('chassis');                  // châssis, chenilles
        if (l.x > -1.49 - r && l.x < -0.74 + r && Math.abs(l.z) < 0.75 + r && l.y < 1.42 + r) return dur('socle');         // socle
        if (Math.hypot(l.x - COTES.slew.x, l.z) < 0.27 + r && l.y < 2.02) return dur('tourelle');                         // tourelle
      }
      // tiges : la flèche ne doit pas les toucher ; le haut de la pince s'y appuie en douceur (mâchoires et tige tenue : plus bas)
      if (quoi === 'tige' || quoi === 'griffe') continue;
      const B = obs.boite, m = r + R_TIGE;
      if (!B || p.x < B[0] - m || p.y < B[1] - m || p.z < B[2] - m || p.x > B[3] + m || p.y > B[4] + m || p.z > B[5] + m) continue;
      for (const o of obs) {
        const e = r + R_TIGE - TOL - distSeg(p, o.a, o.b);
        if (e > 0) { if (quoi === 'mat') return o.roule ? dur('tiges') : 'f_foreuse'; if (e > marge) appui('c_tiges', e - marge, _g.copy(p).sub(_w)); }
      }
    }
    // tige tenue : un segment. Entre deux sphères, une paroi mince du bac ou une conduite passerait sans être vue.
    if (tenue) {
      const c = this.centreTige(tenue.obj, _sa), ax = this.axeTige(tenue.obj, _sb);
      const a = _sc.copy(c).addScaledVector(ax, -L_TIGE / 2), b = _sd.copy(c).addScaledVector(ax, L_TIGE / 2);
      // le segment, arrondi à ses bouts, déborde de 6 cm : un vrai contact, donc une faute, se vérifie sur les bouts plats
      const touche = (s, r) => distSegSeg(a, b, s.a, s.b) < r + R_TIGE + marge && (marge > 0 || toucheTuyau(c, ax, s, r + marge));
      for (const s of SERVICES) if (touche(s, s.r)) return 'f_services';
      for (const s of LISSES) if (touche(s, BARRIERE.e)) return 'f_poste';
      if (surRodBot) { this.exces = marge ? 0 : exces; return marge ? null : doux; }
      a.applyMatrix4(inv); b.applyMatrix4(inv);
      // point où la tige coupe le plan axe = v (repère de la machine), ou null
      const coupe = (axe, v) => { const d = b[axe] - a[axe]; if (Math.abs(d) < 1e-9) return null; const k = (v - a[axe]) / d; return k < 0 || k > 1 ? null : _se.copy(a).lerp(b, k); };
      for (const x of [T.x0, T.x1]) { const q = coupe('x', x); if (q && Math.abs(q.z) < T.zo + R_TIGE + marge && q.y < HAUT_BAC + R_TIGE + marge - jeuRepos) return dur('bac'); }
      for (const z of [-(T.zo - 0.0025), T.zo - 0.0025]) { const q = coupe('z', z); if (q && q.x > T.x0 - marge && q.x < T.x1 + marge && q.y < hautFlanc(q.x) + R_TIGE + marge - jeuRepos) return dur('bac'); }
    }
    if (marge) { this.exces = 0; return null; }
    // pince contre les tiges : mâchoires, sabots, cadre
    const cp = this.contactPince(obs);
    if (cp) appui(cp, this.exces, this.nPince);
    // tige tenue contre les autres tiges
    if (tenue) {
      const c = this.centreTige(tenue.obj, _a), ax = this.axeTige(tenue.obj, _b);
      _d.copy(c).addScaledVector(ax, L_TIGE / 2); _h.copy(c).addScaledVector(ax, -L_TIGE / 2);
      for (const o of obs) {
        const d = distSegSeg(_h, _d, o.a, o.b);
        const tol = (o.roule && Math.abs(_r.y) < 0.75 * d) ? TOL_GUIDE : TOL;   // une voisine poussée de côté roule
        const e = 2 * R_TIGE - d - tol;
        if (e > 0) appui('c_tiges', e, _r);
      }
    }
    this.exces = exces;
    return doux;
  }

  /** Profondeur d'un contact dur (m, au millimètre près), 0 s'il n'y en a pas : la marge en moins qui le ferait disparaître. */
  enfoncement() {
    let a = 0, b = 0.32;
    for (let i = 0; i < 9; i++) { const k = (a + b) / 2; if (this.collision(-k)) a = k; else b = k; }
    return a;
  }

  // ---------- tiges ----------
  centreTige(o, out = new THREE.Vector3()) { return o.getWorldPosition(out); }
  axeTige(o, out = new THREE.Vector3()) { return out.set(1, 0, 0).applyQuaternion(o.getWorldQuaternion(_q)).normalize(); }

  // Tige saisissable par la pince. Retourne { tige, decal (m, le long de la tige, signé), perp } ou null.
  // sabots : exige en plus que les sabots de l'aimant touchent la tige.
  chercherTige(tolRayon = TOL_PINCE, angMax = ANG_PINCE, sabots = false) {
    const g = this.pointSerrage(new THREE.Vector3()), axP = this.axePince(new THREE.Vector3());
    let best = null;
    for (const t of this.tiges) {
      // une tige libre, ou celle que la tête de la foreuse présente pendant la remontée
      if (t === this.tigeTenue || !(t.etat === 'bac' || t.etat === 'sol' || t.etat === 'pose' || (t.etat === 'foreuse' && t.offerte))) continue;
      const c = this.centreTige(t.obj, _c), ax = this.axeTige(t.obj, _d);
      const d = _v.copy(g).sub(c), along = d.dot(ax);
      if (Math.abs(along) > L_TIGE / 2 - 0.25) continue;         // la pince doit être sur le corps de la tige
      const perp = d.addScaledVector(ax, -along).length(), cosA = Math.abs(ax.dot(axP));
      if (perp > tolRayon || cosA < Math.cos(angMax * D2R)) continue;
      if (sabots) {
        _w.copy(c).addScaledVector(ax, -L_TIGE / 2); _u.copy(c).addScaledVector(ax, L_TIGE / 2);
        let jeu = 1; for (const [x, y, demi] of SABOTS) { this.segPince(x, y, demi, _a, _b); jeu = Math.min(jeu, distSegSeg(_a, _b, _w, _u) - R_TIGE); }
        if (jeu > JEU_AIMANT) continue;
      }
      if (!best || perp < best.perp) best = { tige: t, decal: along, perp, angle: Math.acos(Math.min(1, cosA)) / D2R };
    }
    return best;
  }
  /** Place de la tige t dans la pince (m) : x, de côté ; y, sous le siège (0 : contre les sabots). */
  ecartPince(t) {
    const c = this.centreTige(t.obj, new THREE.Vector3()), ax = this.axeTige(t.obj, new THREE.Vector3());
    c.addScaledVector(ax, this.pointSerrage(new THREE.Vector3()).sub(c).dot(ax)).applyMatrix4(_m.copy(this.n.incl.matrixWorld).invert());
    return { x: c.x, y: c.y - SIEGE_Y };
  }
  /** Mât immobile, les mâchoires qui se ferment prennent-elles la tige présentée par la tête ? De côté, la pince cède et se centre :
   *  mesuré, oui à 5,7 cm, non à 6,2 cm. */
  priseSure(t) { const e = this.ecartPince(t); return Math.abs(e.x) < 0.055 && Math.abs(e.y) < TOL_PINCE; }
  prendre(t, par, c = null) {
    // nouvelle prise (la tige reposait) : la faute « loin du centre » peut de nouveau être donnée, une fois
    if (t.etat !== 'main') t.fauteCentre = false;
    if (t.etat === 'bac' && t.cas >= 0) { this.cases[t.cas].occupee = null; t.cas = -1; }
    const deBac = t.etat === 'bac', deForeuse = t.etat === 'foreuse';
    this.centreTige(t.obj, _a); t.repos = t.etat === 'sol' || t.etat === 'pose' ? { x: _a.x, y: _a.y, z: _a.z, code: t.etat === 'sol' ? 'f_sol' : 'f_machine' } : null;
    // remontée : la tige vient de la foreuse jusqu'à ce qu'elle soit reprise dans le bac (une tige tombée et ramassée en vient encore)
    t.remontee = deForeuse || ((!!t.remontee || !!t.perdue) && !deBac); t.perdue = false;
    t.etat = 'main'; this.tigeTenue = t; this.tenuePar = par; t.chute = null;
    const o = t.obj; this.n.incl.attach(o);
    // la tige se cale sur le siège sans glisser le long de son axe ; l'aimant la prend comme elle est, les mâchoires la redressent.
    // Tige que la tête de la foreuse tient encore : elle ne bouge pas, elle se calera quand la tête la lâchera.
    if (!deForeuse) this.caler(t, par === 'pince');
    t.decalSaisie = c ? c.decal : 0;
    this.evts.push({ t: 'saisie', par, tige: t, decal: t.decalSaisie, deBac, deForeuse });
  }
  /** Tige prise là où elle reposait : levée de 3 cm et dégagée de ce qui la portait, ou traînée de côté, elle suit les règles ordinaires. */
  quitterRepos(t) {
    const c = this.centreTige(t.obj, _a), r = t.repos, traine = Math.hypot(c.x - r.x, c.z - r.z) > 0.06;
    if (!traine && c.y < r.y + 0.03) return;
    t.repos = null;
    if (!traine && r.code === 'f_machine' && contactDur(this.collision())) t.repos = r;   // encore entre les flancs du bac
  }
  /** Place libre du bac où une tige se pose : alignée, à moins de tol de la place, et portée par le fond ou par deux tiges. */
  placeLibre(t, tol) {
    const inv = _m.copy(this.caisse.matrixWorld).invert();
    const c = this.centreTige(t.obj, new THREE.Vector3()).applyMatrix4(inv), ax = this.axeTige(t.obj, new THREE.Vector3()).transformDirection(inv);
    if (Math.abs(ax.x) < Math.cos(12 * D2R) || Math.abs(c.x - this.cases[0].x) > 0.13) return null;
    let best = null;
    this.cases.forEach((cs, i) => {
      if (cs.occupee) return;
      const d = Math.hypot(cs.y - c.y, cs.z - c.z); if (d > tol || (best && d >= best.d)) return;
      if (this.portee(cs)) best = { i, d, x: c.x, sens: ax.x >= 0 ? 1 : -1 };
    });
    return best;
  }
  /** Une place du bac est portée par le fond, ou par les deux tiges d'en dessous. */
  portee(cs) { return cs.row === 0 || this.cases.filter(o => o.row === cs.row - 1 && Math.abs(Math.abs(o.z - cs.z) - ROD_DIM.pitch / 2) < 0.01 && o.occupee).length === 2; }
  /** Tige lâchée dans le bac, couchée sur les autres : elle roule vers la place libre d'à côté, plus bas, sans rien avoir à franchir.
   *  Retourne vrai pendant qu'elle roule. Elle ne remonte jamais. */
  roulerAuBac(t, dt) {
    const o = t.obj, ch = t.chute, inv = _m.copy(this.caisse.matrixWorld).invert();
    const c = this.centreTige(o, _sa).applyMatrix4(inv), ax = this.axeTige(o, _sb).transformDirection(inv), sens = ax.x >= 0 ? 1 : -1;
    if (Math.abs(ax.x) < Math.cos(12 * D2R) || Math.abs(c.x - this.cases[0].x) > 0.13 || Math.abs(c.z) > T.zo - R_TIGE) return false;
    if (ch.yBac === undefined) ch.yBac = o.position.y;   // la chute s'arrête ici : rouler dans le creux n'en fait pas partie
    // hauteur du centre d'une tige qui porte sur les autres, en travers du bac
    const dos = z => { let y = this.cases[0].y; for (const cs of this.cases) { const d = Math.abs(cs.z - z); if (cs.occupee && d < 2 * R_TIGE) y = Math.max(y, cs.y + Math.sqrt(4 * R_TIGE * R_TIGE - d * d)); } return y; };
    const accessible = cs => {
      let y = c.y + JEU_CASE; const n = Math.max(1, Math.ceil(Math.abs(cs.z - c.z) / 0.005));
      for (let k = 1; k <= n; k++) { const h = Math.max(cs.y, dos(c.z + (cs.z - c.z) * k / n)); if (h > y + JEU_CASE) return false; y = Math.min(y, h); }
      return true;
    };
    let but = null;
    for (const cs of this.cases) if (!cs.occupee && cs.y < c.y + JEU_CASE && Math.abs(cs.z - c.z) < ROD_DIM.pitch + 0.01 && (!but || Math.abs(cs.z - c.z) < Math.abs(but.z - c.z)) && this.portee(cs) && accessible(cs)) but = cs;
    if (!but || Math.abs(but.z - c.z) < 1e-3) return false;
    // elle part doucement, puis prend de la vitesse ; elle tourne sur elle-même et se met dans l'axe des autres
    ch.vz = Math.min(ROULE, (ch.vz || 0.04) + 1.5 * dt);
    const dz = Math.max(-ch.vz * dt, Math.min(ch.vz * dt, but.z - c.z));
    c.z += dz; c.y = Math.min(c.y, Math.max(but.y, dos(c.z)));
    o.rotateOnAxis(VX, sens * dz / R_TIGE);
    o.quaternion.premultiply(_q.setFromUnitVectors(this.axeTige(o, _sc), _sd.set(sens, 0, 0).transformDirection(this.caisse.matrixWorld).lerp(_sc, Math.max(0, 1 - 8 * dt)).normalize()));
    o.position.copy(c.applyMatrix4(this.caisse.matrixWorld)); ch.v = 0;
    return true;
  }
  ranger(t, pl) {
    const cs = this.cases[pl.i], o = t.obj;
    this.bac.attach(o); o.position.set(pl.x, cs.y, cs.z); o.quaternion.setFromAxisAngle(VY, pl.sens > 0 ? 0 : Math.PI);
    cs.occupee = o; t.cas = pl.i; t.etat = 'bac'; t.cale = null; t.chute = null;
  }
  // Relâcher : la tête de la foreuse tient la tige, ou la tige est posée à sa place dans le bac, ou elle tombe.
  relacher() {
    const t = this.tigeTenue; if (!t) return null;
    t.lachee = this.tenuePar;   // ce qui la tenait : 'pince' (mâchoires ouvertes) ou 'aimant' (courant coupé)
    this.tigeTenue = null; this.tenuePar = null; t.cale = null; t.droite = false;
    // la foreuse prend la tige ('foreuse'), ou sa tête la tient encore pendant la remontée ('tete')
    let ou = this.foreuse ? this.foreuse.recevoir(t) : false;
    if (!ou) {
      const pl = this.placeLibre(t, ASSISE);
      if (pl) { this.ranger(t, pl); ou = 'bac'; }
      else { this.scene.attach(t.obj); t.etat = 'chute'; t.chute = { v: 0, y0: t.obj.position.y, seule: !!t.panne }; ou = 'chute'; }
      t.panne = false;
    }
    this.evts.push({ t: 'relache', ou, tige: t });
    return ou;
  }
  /** Hauteur de ce qui porte une tige qui tombe, sous un point du monde. machine : vrai si c'est le RodBot. */
  appui(p) {
    const l = _c.copy(p).applyMatrix4(_m.copy(this.caisse.matrixWorld).invert());
    let h = 0, machine = false;
    if (Math.abs(l.x) < 1.5 && Math.abs(l.z) < 0.76) h = 0.66;
    if (l.x > -1.49 && l.x < -0.74 && Math.abs(l.z) < 0.75) h = 1.42;
    if (l.x > T.x0 && l.x < T.x1 && Math.abs(l.z) < T.zo) {
      h = T.bedY;
      // une tige posée sur une autre, en travers du bac : son centre est à deux rayons du centre de celle qui la porte
      for (const cs of this.cases) { const d = Math.abs(cs.z - l.z); if (cs.occupee && d < 2 * R_TIGE) h = Math.max(h, cs.y - R_TIGE + Math.sqrt(4 * R_TIGE * R_TIGE - d * d)); }
    }
    if (h > 0) { machine = true; h += this.caisse.position.y; }
    const C = FOREUSE.chassis;
    if (p.x > C.x0 && p.x < C.x1 && p.z > C.z0 && p.z < C.z1 && h < C.pont) { h = C.pont; machine = false; }
    return { h, machine };
  }

  /** Place libre dans l'allée devant la foreuse, pour la tige t : au sol, pas sur une autre ; rangées pleines, dans le creux de deux
   *  tiges déjà couchées, comme au bac. y : hauteur de son centre ; creux : les deux tiges qui la portent. */
  placeAllee(t, vers = t.obj.position.x) {
    const x = Math.max(ALLEE.x0, Math.min(ALLEE.x1, vers));
    const sol = rangs => q => { const z = rangs.find(z => !this.solPris(t, q, z, 0)); return z === undefined ? null : { x: q, z, cap: 0, y: R_TIGE }; };
    // rangées pleines à cette hauteur de l'allée, ou flexibles de liaison au sol : la place libre la plus proche
    for (const place of [sol(ALLEE.z), q => this.creuxSol(t, q), sol(ALLEE.pres)]) {
      for (let d = 0; d < ALLEE.x1 - ALLEE.x0 + 0.1; d += 0.1) for (const q of d ? [x + d, x - d] : [x]) { const pl = q >= ALLEE.x0 && q <= ALLEE.x1 ? place(q) : null; if (pl) return pl; }
    }
    return { x, z: ALLEE.z[0], cap: 0, y: R_TIGE };
  }
  /** Le creux libre le plus bas entre deux tiges couchées dans l'axe de l'allée, pour y poser la tige t, son milieu en x. */
  creuxSol(t, x) {
    const L = L_TIGE, base = this.tiges.filter(s => s !== t && s.etat === 'sol' && Math.abs(this.axeTige(s.obj, _sc).z) < 0.04 && Math.abs(s.obj.position.x - x) < L / 4);
    let best = null;
    for (const s of base) for (const u of base) {
      const a = s.obj.position, b = u.obj.position, e = (b.z - a.z) / 2, z = (a.z + b.z) / 2, y = Math.max(a.y, b.y) + Math.sqrt(Math.max(0, 4 * R_TIGE * R_TIGE - e * e));
      if (e <= 0 || e > 0.8 * 2 * R_TIGE || Math.abs(a.y - b.y) > 0.01 || (best && best.y < y + 0.001)) continue;
      if (this.liaison && this.liaison.coupe(this.poseSol(), _sa.set(x - L / 2, 0, z), _sb.set(x + L / 2, 0, z), R_TIGE)) continue;
      const prise = this.tiges.some(o => { const p = o === t ? null : o.etat === 'sol' ? o.obj.position : o.etat === 'chute' && o.chute.allee; return !!p && Math.abs(p.x - x) < L && Math.hypot(p.z - z, p.y - y) < 2 * R_TIGE - 0.002; });
      if (!prise) best = { x, z, cap: 0, y, creux: [s, u] };
    }
    return best;
  }
  /** Tige couchée dans un creux : celles qui la portent sont-elles toujours là ? */
  porteeAuSol(t) { return t.portee.every(a => a.s.etat === 'sol' && Math.abs(a.s.obj.position.x - a.x) + Math.abs(a.s.obj.position.z - a.z) < 0.005); }
  /** La tige t, lâchée là où elle est, tomberait-elle sur la foreuse en se couchant ? */
  surForeuse(t) {
    const p = t.obj.position, ax = this.axeTige(t.obj, new THREE.Vector3()), plat = new THREE.Vector3(ax.x, 0, ax.z), a = new THREE.Vector3(), q = new THREE.Vector3();
    if (plat.lengthSq() < 1e-4) plat.set(1, 0, 0); plat.normalize();
    for (let k = 0; k <= 12; k++) {
      a.copy(ax).lerp(plat, Math.min(1, k / 4)).normalize();
      if (LONGE.pts.some(s => this.foreuse.touche(q.set(p.x, p.y + (R_TIGE - p.y) * k / 12, p.z).addScaledVector(a, s * L_TIGE / 2), 2 * R_TIGE, 'tige'))) return true;
    }
    return false;
  }
  /** Tige échappée contre la foreuse : elle sort des mâchoires, son haut tombe du côté libre du mât, puis elle roule dans l'allée.
   *  À chaque pas, le premier mouvement qui n'entre ni dans la foreuse, ni dans la pince, ni dans une tige au sol. Vrai : elle est à sa place (ou rien ne passe). */
  contourner(t, dt) {
    const V = THREE.Vector3, o = t.obj, ch = t.chute, k = ch.tour, F = FOREUSE;
    if (!k.but) {
      const p = o.position, cote = p.x > F.x + 0.6 ? 1 : -1;   // la poutre du mât et le porteur sont du côté + de l'axe
      k.but = new V(cote, 0, 0); k.sortie = k.fuite = k.t = k.bloque = 0; k.jeu = LONGE.jeu;
      k.recul = new V(0, -1, 0).transformDirection(this.n.incl.matrixWorld);   // à l'opposé de l'aimant
      ch.allee = this.placeAllee(t, p.x + cote * (cote > 0 ? L_TIGE / 2 : L_TIGE));
    }
    k.t += dt; ch.t = (ch.t || 0) + dt; ch.v = Math.min(ch.v + 9.81 * dt, LONGE.chute);
    const A = ch.allee, p = o.position, haut = this.axeTige(o, new V()); if (haut.y < -1e-6 || (k.envers && haut.y < 1e-6)) { haut.negate(); k.envers = true; }
    const ang = haut.angleTo(k.but), w = Math.min(ang, LONGE.tour * dt), pas = ALLEE.v * dt, borne = d => Math.max(-pas, Math.min(pas, d));
    const q = new THREE.Quaternion().setFromAxisAngle(ang > 1e-6 ? new V().crossVectors(haut, k.but).normalize() : VY, w), tourne = haut.clone().applyQuaternion(q);
    // d'abord l'allée, par le côté libre, toute la tige dégagée du pied du mât ; ensuite elle y glisse jusqu'à sa place
    const X = Math.abs(A.z - p.z) < 0.2 ? A.x : k.but.x < 0 ? ALLEE.x0 : ALLEE.x1;
    const dx = borne(X - p.x), dz = borne(A.z - p.z), dy = -ch.v * dt, bas = p.clone().addScaledVector(haut, -L_TIGE / 2);
    const autres = this.tiges.filter(u => u !== t && u.etat === 'sol').map(u => { const c = u.obj.position, a = this.axeTige(u.obj, new V()); return { a: c.clone().addScaledVector(a, -LONGE.demi), b: c.clone().addScaledVector(a, LONGE.demi) }; });
    const pince = this.pointsControle().filter(x => x.quoi !== 'tige'), r = R_TIGE - k.jeu, a = new V(), b = new V(), m = new V();
    // une autre tige au sol près d'elle, avant d'arriver à sa place : elle passe par-dessus
    a.copy(p).addScaledVector(haut, -LONGE.demi).setY(R_TIGE); b.copy(p).addScaledVector(haut, LONGE.demi).setY(R_TIGE);
    const loin = Math.abs(A.x - p.x) + Math.abs(A.z - p.z) > 1e-3, y0 = A.y || R_TIGE;
    const saute = loin ? Math.max(0, ...autres.filter(u => distSegSeg(u.a, u.b, a, b) < 2 * R_TIGE + LONGE.passe).map(u => u.a.y - R_TIGE + 2 * R_TIGE + 0.005)) : 0;
    const libre = (c, h) => {
      a.copy(c).addScaledVector(h, -LONGE.demi); b.copy(c).addScaledVector(h, LONGE.demi);
      return !LONGE.pts.some(s => this.foreuse.touche(m.copy(c).addScaledVector(h, s * LONGE.demi), r, 'tige'))
        && !pince.some(x => distSegSeg(x.p, x.p, a, b) < x.r + r) && !autres.some(u => distSegSeg(u.a, u.b, a, b) < 2 * R_TIGE - k.jeu);
    };
    // un mouvement : elle se couche (1 : sur son bout du bas, 2 : sur son milieu) ; avance dans l'allée ; tombe ; recule hors des mâchoires
    const essai = (couche, x, y, z, recul = 0) => {
      const h = couche ? tourne : haut, c = couche === 1 ? bas.clone().addScaledVector(h, L_TIGE / 2) : p.clone();
      c.x += x; c.y += y; c.z += z; c.addScaledVector(k.recul, recul);
      const sol = Math.abs(h.y) * L_TIGE / 2 + R_TIGE * Math.hypot(h.x, h.z), dessus = sol + (loin ? saute : y0 - R_TIGE);
      if (c.y < dessus) c.y = Math.max(sol, Math.min(dessus, Math.max(c.y, p.y) + (saute ? pas : 0)));
      if (c.distanceToSquared(p) < 1e-10 && (!couche || w < 1e-6)) return false;
      if (Math.hypot(c.x - p.x, c.z - p.z) > LONGE.cote * dt || !libre(c, h)) return false;
      if (couche) o.quaternion.premultiply(q);
      if (!y) ch.v = Math.min(ch.v, 0.4);
      if (recul) k.sortie += recul;
      o.position.copy(c); return true;
    };
    const fait = k.sortie < LONGE.recul
      ? essai(1, 0, dy, 0, pas) || essai(1, 0, 0, 0, pas) || essai(0, 0, dy, 0, pas) || essai(0, 0, 0, 0, pas) || essai(1, 0, dy, 0) || essai(1, 0, 0, 0) || essai(0, 0, dy, 0)
      : essai(1, 0, dy, dz) || essai(2, dx, dy, dz) || essai(1, 0, dy, 0) || essai(2, 0, dy, 0) || essai(1, 0, 0, dz) || essai(1, 0, 0, 0) || essai(2, dx, 0, 0)
        || essai(0, dx, dy, dz) || essai(0, dx, dy, 0) || essai(0, 0, dy, dz) || essai(0, 0, dy, 0) || essai(0, dx, 0, dz) || essai(0, dx, 0, 0) || essai(0, 0, 0, dz) || essai(2, 0, 0, 0)
        || (k.fuite < 0.4 && (essai(2, 0, 0, pas) || essai(0, 0, 0, pas)) && (k.fuite += pas) > 0);   // elle s'écarte de la foreuse pour finir de tourner
    // coincée : elle se fait un peu de place, au lieu de traverser tout droit
    if (!fait) { k.bloque += dt; k.jeu += 0.12 * dt; } else { k.bloque = 0; k.jeu = Math.max(LONGE.jeu, k.jeu - 0.04 * dt); }
    if (!fait && k.sortie < LONGE.recul && k.bloque > 0.1) { k.sortie = LONGE.recul; k.bloque = 0; return false; }
    return k.bloque > 0.6 || k.t > 6 || (ang < 1e-3 && Math.abs(A.x - o.position.x) + Math.abs(A.z - o.position.z) < 1e-3 && o.position.y < y0 + 1e-3);
  }
  /** Une tige couchée au sol, centre (x, z), cap (rad) : en toucherait-elle une autre, déjà au sol ou qui va s'y coucher ? */
  solPris(t, x, z, cap) {
    _sa.set(x - Math.cos(cap) * L_TIGE / 2, 0, z - Math.sin(cap) * L_TIGE / 2); _sb.set(x + Math.cos(cap) * L_TIGE / 2, 0, z + Math.sin(cap) * L_TIGE / 2);
    if (this.liaison && this.liaison.coupe(this.poseSol(), _sa, _sb, R_TIGE)) return true;
    return this.tiges.some(o => {
      if (o === t || !(o.etat === 'sol' || (o.etat === 'chute' && o.chute.allee))) return false;
      const A = o.etat === 'sol' ? null : o.chute.allee, ax = this.axeTige(o.obj, _sc), c = A ? A.cap || 0 : Math.atan2(ax.z, ax.x), p = A || o.obj.position;
      _sd.set(p.x - Math.cos(c) * L_TIGE / 2, 0, p.z - Math.sin(c) * L_TIGE / 2); _se.set(p.x + Math.cos(c) * L_TIGE / 2, 0, p.z + Math.sin(c) * L_TIGE / 2);
      return distSegSeg(_sa, _sb, _sd, _se) < 2 * R_TIGE;
    });
  }
  /** Tige au sol sous la tige t qui tombe, couchée dans le sens plat : { s, h }, h : ce que son dos ajoute à la hauteur du sol. */
  surTige(t, plat) {
    const c = t.obj.position; let r = null;
    _sa.copy(c).addScaledVector(plat, -L_TIGE / 2).setY(0); _sb.copy(c).addScaledVector(plat, L_TIGE / 2).setY(0);
    for (const s of this.tiges) {
      if (s === t || s.etat !== 'sol') continue;
      const ax = this.axeTige(s.obj, _sc);
      _sd.copy(s.obj.position).addScaledVector(ax, -L_TIGE / 2).setY(0); _se.copy(s.obj.position).addScaledVector(ax, L_TIGE / 2).setY(0);
      const d = distSegSeg(_sa, _sb, _sd, _se);
      if (d >= 2 * R_TIGE) continue;
      const h = Math.sqrt(4 * R_TIGE * R_TIGE - d * d) + s.obj.position.y - R_TIGE;
      if (!r || h > r.h) r = { s, h };
    }
    return r;
  }
  /** Où roule une tige tombée sur la tige s : couchée à côté d'elle, du côté où elle penche, là où le sol est libre. */
  placeCote(t, s) {
    const G = GALERIE, C = FOREUSE.chassis, ax = this.axeTige(s.obj, _a), cap = Math.atan2(ax.z, ax.x), ux = Math.cos(cap), uz = Math.sin(cap), o = s.obj.position, p = t.obj.position;
    const long = (p.x - o.x) * ux + (p.z - o.z) * uz, cote = -(p.x - o.x) * uz + (p.z - o.z) * ux >= 0 ? 1 : -1, inv = _m.copy(this.racine.matrixWorld).invert();
    for (let k = 1; k <= 8; k++) for (const d of [cote * k, -cote * k]) {
      const x = o.x + ux * long - uz * d * PAS_SOL, z = o.z + uz * long + ux * d * PAS_SOL;
      const gene = [-0.5, -0.25, 0, 0.25, 0.5].some(f => {
        const q = _b.set(x + ux * f * L_TIGE, 0, z + uz * f * L_TIGE), l = _d.copy(q).applyMatrix4(inv);
        return q.x < G.x0 + 0.4 || q.x > G.x1 - 0.4 || q.z < G.z0 + 0.4 || q.z > G.z1 - 0.4 || (q.x > C.x0 - 0.1 && q.x < C.x1 + 0.1 && q.z > C.z0 - 0.1 && q.z < C.z1 + 0.1)
          || Math.hypot(q.x - FOREUSE.x, q.z - FOREUSE.z) < 0.6 || (Math.abs(l.x) < 1.6 && Math.abs(l.z) < 0.85) || contreBarriere(q, R_TIGE);
      });
      if (!gene && !this.solPris(t, x, z, cap)) return { x, z, cap };
    }
    return this.placeAllee(t);
  }
  /** Le grappin peut-il reprendre la tige t là où elle est, sans rouler ? On essaie les poses au-dessus d'elle, du centre vers les bouts
   *  (30 cm au plus). Le mât ne bouge pas. */
  aPortee(t) {
    if (t === this.tigeTenue || t.etat === 'bac') return true;
    if (t.etat !== 'sol' && t.etat !== 'pose') return false;
    const c = this.centreTige(t.obj, new THREE.Vector3()), ax = this.axeTige(t.obj, new THREE.Vector3()), piv = this.axePivot(new THREE.Vector3());
    const sauve = { ...this.j }, mach = this.mach, dur = x => !!x && !x.startsWith('c_');
    const essai = (s, tour, assiette) => {
      const p = c.clone().addScaledVector(ax, s), cap = Math.atan2(-(p.z - piv.z), p.x - piv.x) / D2R, capT = Math.atan2(-ax.z, ax.x) / D2R;
      const rot = ((capT - cap + tour + 90 + 180) % 360 + 360) % 360 - 180, j = this.poseVers(p, assiette, { rot, incl: 0 });
      if (!j) return false;
      this.j = j; this.mach = 1; this.appliquer();
      const k = Math.abs(this.axePince(_a).dot(ax)) > 0.99 && !dur(this.collision()) && this.chercherTige(TOL_AIMANT, ANG_AIMANT, true);
      this.j = { ...sauve }; this.mach = mach; this.appliquer();
      return !!k && k.tige === t;
    };
    for (const s of [0, 0.05, -0.05, 0.1, -0.1, 0.15, -0.15, 0.2, -0.2, 0.25, -0.25, 0.3, -0.3]) for (const tour of [0, 180]) for (const as of [0, 15, -15]) if (essai(s, tour, as)) return true;
    return false;
  }

  // Tiges qui tombent, puis foreuse. Retourne un événement de la foreuse ou null.
  majTiges(dt, foreuse, actif) {
    for (const t of this.tiges) {
      // une tige qui en portait une autre est partie : celle du dessus retombe à côté. Ce n'est ni une chute ni une faute de plus.
      if (t.portee && t.etat !== 'sol') t.portee = null;
      else if (t.portee && !this.porteeAuSol(t)) { t.portee = null; t.etat = 'chute'; t.chute = { v: 0, y0: t.obj.position.y, tour: null, seule: true }; }
      if (t.etat !== 'chute') continue;
      const o = t.obj, ch = t.chute;
      if (ch.tour === undefined) ch.tour = this.foreuse && this.surForeuse(t) ? {} : null;
      if (ch.tour) { if (!this.contourner(t, dt)) continue; ch.tour = null; }
      // elle se couche en tombant
      const ax = this.axeTige(o, _a), plat = _b.set(ax.x, 0, ax.z);
      if (plat.lengthSq() < 1e-4) plat.set(1, 0, 0); plat.normalize();
      o.quaternion.premultiply(_q.setFromUnitVectors(ax, _w.copy(ax).lerp(plat, Math.min(1, dt * 7)).normalize()));
      let h = 0, machine = false;
      const hs = POINTS_APPUI.map(s => this.appui(_d.copy(o.position).addScaledVector(plat, s * L_TIGE)));
      hs.forEach(a => { if (a.h > h) { h = a.h; machine = a.machine; } });
      ch.t = (ch.t || 0) + dt;
      // elle tombe sur une tige déjà au sol : elle s'y appuie, puis elle roule à côté (jamais l'une dans l'autre)
      const dessous = h < 2 * R_TIGE ? this.surTige(t, plat) : null;
      if (dessous && dessous.h > h) {
        h = dessous.h; machine = false;
        // sa place est prise (tout était plein quand elle l'a choisie) : elle en cherche une autre, au lieu de partir seule dans la galerie
        if (ch.allee && ch.allee.fait && !ch.allee.creux) ch.allee = this.placeAllee(t);
        if (!ch.allee && o.position.y <= h + R_TIGE + 0.02) ch.allee = this.placeCote(t, dessous.s);
      }
      const accroche = !!this.foreuse && [-0.5, ...POINTS_APPUI, 0.5].some(s => this.foreuse.touche(_d.copy(o.position).addScaledVector(ax, s * L_TIGE), R_TIGE, 'tige'));
      // dans la foreuse, sur son porteur, ou en pont entre deux appuis (elle ne trouve pas où se poser) : elle va dans l'allée
      if (!ch.allee && (accroche || hs.some(a => a.h > 0 && !a.machine) || ch.t > 4)) ch.allee = this.placeAllee(t);
      if (ch.allee && !ch.allee.fait) {
        let d = (ch.allee.cap || 0) - Math.atan2(plat.z, plat.x); while (d > Math.PI / 2) d -= Math.PI; while (d < -Math.PI / 2) d += Math.PI;   // un demi-tour ne change rien
        const tour = Math.max(-ALLEE.tour * dt, Math.min(ALLEE.tour * dt, d));
        const vers = (v, but) => v + Math.max(-ALLEE.v * dt, Math.min(ALLEE.v * dt, but - v));
        o.quaternion.premultiply(_q.setFromAxisAngle(VY, -tour));
        o.position.x = vers(o.position.x, ch.allee.x); o.position.z = vers(o.position.z, ch.allee.z);
        ch.v = Math.min(ch.v + 9.81 * dt, accroche ? ALLEE.frein : 9); o.position.y = Math.max(h + R_TIGE, o.position.y - ch.v * dt);
        if (Math.abs(d) > 1e-3 || Math.abs(o.position.x - ch.allee.x) + Math.abs(o.position.z - ch.allee.z) > 1e-3 || Math.abs(ax.y) > 0.03 || o.position.y > h + R_TIGE + 1e-6) continue;
        ch.allee.fait = true;
        if (dessous) continue;   // elle vient de descendre de l'autre tige : le pas suivant la pose au sol
      }
      // Portée d'un seul côté de son milieu (bord du socle, du châssis, de la foreuse) : elle bascule.
      // Elle glisse du côté du vide jusqu'à ce que plus rien ne la porte, puis elle tombe sur ce qui est dessous.
      const porte = POINTS_APPUI.filter((s, i) => hs[i].h > h - R_TIGE), creux = !!(ch.allee && ch.allee.fait && ch.allee.creux);
      const stable = creux || (porte.some(s => s <= 0) && porte.some(s => s >= 0)) || ch.t > 10;   // jamais en l'air pour toujours
      if (!stable && o.position.y <= h + R_TIGE + 0.02) {
        const sens = porte[0] > 0 ? -1 : 1;
        if (ch.sens === -sens && !ch.allee) ch.allee = this.placeAllee(t);   // en pont sur deux appuis : elle va dans l'allée, sans va-et-vient
        ch.sens = sens;
        o.position.addScaledVector(plat, sens * GLISSE * dt);
        o.position.y = h + R_TIGE; ch.v = 0;
        continue;
      }
      const yAvant = o.position.y;
      ch.v += 9.81 * dt; o.position.y -= ch.v * dt;
      if (o.position.y <= h + R_TIGE) {
        // posée au contact (à quelques millimètres près) : elle ne remonte pas
        o.position.y = yAvant < h + R_TIGE && yAvant > h + R_TIGE - JEU_CASE ? yAvant : h + R_TIGE; ch.v = 0;
        if (machine && Math.abs(ax.y) < 0.03 && !ch.allee && this.roulerAuBac(t, dt)) continue;
        if (Math.abs(ax.y) < 0.03 && stable) {
          o.quaternion.premultiply(_q.setFromUnitVectors(ax, plat));
          const chute = Math.max(0, ch.y0 - (ch.yBac ?? o.position.y)), pl = this.placeLibre(t, ASSISE);
          t.chute = null; t.portee = creux ? ch.allee.creux.map(s => ({ s, x: s.obj.position.x, z: s.obj.position.z })) : null;
          if (pl) this.ranger(t, pl);
          else if (machine) { this.caisse.attach(o); t.etat = 'pose'; }
          else t.etat = 'sol';
          // surTiges : elle est au-dessus du bac, sur les autres tiges, sans place à côté pour y rouler
          if (!ch.seule) this.evts.push({ t: 'pose', ou: pl ? 'bac' : machine ? 'machine' : 'sol', chute, tige: t, surTiges: !pl && ch.yBac !== undefined });
        }
      }
    }
    return foreuse ? foreuse.maj(dt, this, actif) : null;
  }
}

const contactDur = c => !!c && !c.startsWith('c_');   // code de faute (f_...), par opposition à un appui doux (c_...)
// Barrières de l'opérateur (env.js) : lisse du haut, en segments. Un point plus bas qu'elle touche la barrière à toute hauteur.
const LISSES = BARRIERES.map(({ a, b }) => ({ a: new THREE.Vector3(a[0], BARRIERE.h, a[1]), b: new THREE.Vector3(b[0], BARRIERE.h, b[1]) }));
const _pb = new THREE.Vector3();
function contreBarriere(p, r) {
  if (p.y > BARRIERE.h + BARRIERE.e + r) return false;
  _pb.set(p.x, Math.max(p.y, BARRIERE.h), p.z);
  return LISSES.some(s => distSeg(_pb, s.a, s.b) < BARRIERE.e + r);
}
function distSeg(p, a, b) {
  _v.copy(b).sub(a); const l2 = _v.lengthSq();
  const t = l2 > 0 ? Math.max(0, Math.min(1, _w.copy(p).sub(a).dot(_v) / l2)) : 0;
  return _w.copy(a).addScaledVector(_v, t).distanceTo(p);
}
// Tige (centre c, axe ax), à bouts plats, contre un tuyau s de rayon r : son corps, puis le bord de chaque bout
const _t1 = new THREE.Vector3(), _t2 = new THREE.Vector3(), _tu = new THREE.Vector3(), _tw = new THREE.Vector3();
function toucheTuyau(c, ax, s, r) {
  const demi = L_TIGE / 2;
  if (distSegSeg(_t1.copy(c).addScaledVector(ax, R_TIGE - demi), _t2.copy(c).addScaledVector(ax, demi - R_TIGE), s.a, s.b) < r + R_TIGE) return true;
  _tu.set(Math.abs(ax.y) < 0.9 ? 0 : 1, Math.abs(ax.y) < 0.9 ? 1 : 0, 0).cross(ax).normalize(); _tw.copy(ax).cross(_tu);
  for (let i = 0; i < 32; i++) {
    const k = i * Math.PI / 8;   // 16 points par bout
    _t1.copy(c).addScaledVector(ax, i < 16 ? demi : -demi).addScaledVector(_tu, R_TIGE * Math.cos(k)).addScaledVector(_tw, R_TIGE * Math.sin(k));
    if (distSeg(_t1, s.a, s.b) < r) return true;
  }
  return false;
}
const _d1 = new THREE.Vector3(), _d2 = new THREE.Vector3(), _r = new THREE.Vector3();
const _sa = new THREE.Vector3(), _sb = new THREE.Vector3(), _sc = new THREE.Vector3(), _sd = new THREE.Vector3(), _se = new THREE.Vector3();
/** Distance entre deux segments [p1,q1] et [p2,q2]. Au retour, _r va du point le plus proche du second au point le plus proche du premier. */
function distSegSeg(p1, q1, p2, q2) {
  _d1.copy(q1).sub(p1); _d2.copy(q2).sub(p2); _r.copy(p1).sub(p2);
  const a = _d1.lengthSq(), e = _d2.lengthSq(), f = _d2.dot(_r);
  let s, t;
  if (a <= 1e-12 && e <= 1e-12) return _r.length();
  if (a <= 1e-12) { s = 0; t = Math.max(0, Math.min(1, f / e)); }
  else {
    const c = _d1.dot(_r);
    if (e <= 1e-12) { t = 0; s = Math.max(0, Math.min(1, -c / a)); }
    else {
      const b = _d1.dot(_d2), den = a * e - b * b;
      s = den > 1e-12 ? Math.max(0, Math.min(1, (b * f - c * e) / den)) : 0;
      t = (b * s + f) / e;
      if (t < 0) { t = 0; s = Math.max(0, Math.min(1, -c / a)); } else if (t > 1) { t = 1; s = Math.max(0, Math.min(1, (b - c) / a)); }
    }
  }
  return _r.addScaledVector(_d1, s).addScaledVector(_d2, -t).length();
}
