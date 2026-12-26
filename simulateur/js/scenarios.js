// Scénarios de formation et évaluation (étapes, fautes, note).
import * as THREE from 'three';
import { t } from './i18n.js';
import { R } from './remote.js';
import { HAUT_BAC, JOINTS } from './machine.js';
import { SERVICES } from './env.js';
import { STAB_SOL, CODEURS, CODEUR, ZERO_TOL, BUTEES_USINE } from './controle.js';
import { garder } from './progres.js';

export const GRAVITE = {
  f_chute: ['critique', 30], f_personne: ['critique', 30], f_op_zone: ['critique', 30], f_reaction: ['critique', 30], f_poste: ['critique', 30], f_rearme_zone: ['majeure', 10], f_inattendu: ['majeure', 10], f_liaison: ['majeure', 10],
  f_services: ['majeure', 15], f_foreuse: ['majeure', 10], f_machine: ['majeure', 10], f_sol: ['majeure', 10], f_mur: ['majeure', 10], f_toit: ['majeure', 10],
  f_pose: ['majeure', 10], f_a_cote: ['majeure', 10], f_protection: ['majeure', 10], f_stabs_sol: ['majeure', 10], f_arrache: ['majeure', 15], f_hors_centre: ['mineure', 5], f_tige_posee: ['mineure', 5],
  // batterie de la télécommande (10.1) : le RodBot et la foreuse s'arrêtent
  f_batt_au: ['majeure', 10], f_batt_vide: ['majeure', 10], f_batt_ordre: ['majeure', 10],
  // vérifications du début de quart (13.2) : un RodBot qui ne marche pas bien ne doit pas être utilisé (2.3)
  f_v_defaut: ['critique', 30],
  // dépannage (scénario 9) : codeur en défaut vu à l'IHM, mais le RodBot travaille encore (2.3)
  f_c_defaut: ['majeure', 10],
};
// Écran de résultat : le geste qui évite chaque faute, tiré du manuel. [texte, page du manuel FR, page du manuel EN]
// Le geste vient des messages du simulateur quand aucune page du manuel ne le donne : page null, le bilan n'en cite pas.
export const CONSEILS = {
  f_chute: ['cs_chute', 60, 57], f_personne: ['cs_personne', 63, 60], f_op_zone: ['cs_op_zone', 45, 42], f_reaction: ['cs_reaction', 12, 11], f_rearme_zone: ['cs_rearme_zone', 11, 11], f_inattendu: ['cs_inattendu', 45, 42], f_liaison: ['cs_liaison', 53, 49],
  f_poste: ['cs_poste', 45, 42], f_services: ['cs_services', 55, 52], f_foreuse: ['cs_foreuse', 60, 56], f_machine: ['cs_machine', 60, 56],
  f_sol: ['cs_sol', 63, 59], f_mur: ['cs_mur_direct', null, null], f_toit: ['cs_toit_direct', null, null], f_pose: ['cs_pose', 52, 49], f_a_cote: ['cs_a_cote', 53, 49],
  f_protection: ['cs_protection', 50, 47], f_hors_centre: ['cs_hors_centre', 60, 57],
  f_batt_au: ['cs_batt', 44, 41], f_batt_ordre: ['cs_batt', 44, 41], f_batt_vide: ['cs_batt_vide', 44, 41],
  f_v_defaut: ['cs_defaut', 12, 11], f_c_defaut: ['cs_defaut', 12, 11],
  f_stabs_sol: ['cs_stabs', null, null], f_arrache: ['cs_arrache', null, null], f_tige_posee: ['cs_tige_posee', null, null],
  // une faute peut avoir plusieurs causes (controle.js, faute()) : « faute:cause » donne le geste qui aurait évité celle-là
  'f_chute:au': ['cs_chute_au', 14, 14], 'f_chute:aimant': ['cs_chute_aimant', 14, 14],
  'f_machine:chassis': ['cs_chassis', null, null], 'f_machine:socle': ['cs_socle', null, null], 'f_machine:tourelle': ['cs_tourelle', null, null],
  'f_foreuse:vide': ['cs_foreuse_vide', null, null], 'f_sol:ramasser': ['cs_ramasser', null, null],
  'f_mur:traj': ['cs_mur', 61, 57], 'f_toit:traj': ['cs_toit', 62, 59],
  'f_mur:route': ['cs_route', 53, 49], 'f_foreuse:route': ['cs_route', 53, 49], 'f_poste:route': ['cs_route', 53, 49], 'f_machine:route': ['cs_route', 53, 49],
};
// Oublis que le bilan rappelle avec leur conseil, sans point en moins : ils n'ont pas de faute au barème.
export const OUBLIS = { o_aimant: ['cs_chute_au', 14, 14] };
/** Conseil d'une faute du bilan : celui de sa cause, sinon celui de la faute. */
export const conseilDe = f => CONSEILS[f.code + ':' + f.cause] || CONSEILS[f.code] || OUBLIS[f.code] || null;
const cleConseil = f => (conseilDe(f) || [])[0];
// Fautes qui mettent le scénario « À reprendre », même avec une bonne note : toucher les conduites du toit (« blessures graves, causer la mort »)
// et rouler avec le mât levé (« réduit sa stabilité pendant le déplacement »). [raison au bilan, page du manuel FR, page du manuel EN]
const A_REPRENDRE = { f_services: ['res_services', 55, 52], 'f_pose:leve': ['res_mat_leve', 53, 49] };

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
const serrer = { k: 'st_serrer', ok: c => (tenue(c) && c.rb.tenuePar === 'pince') || !!c.f.prise || !!c.f.livree };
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
  serrer,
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
// Zone jaune du déplacement (scénario 5), dans l'un ou l'autre sens. Le dessin fait 3,4 m sur 1,8 m (env.js), centré en
// x = -5,3 et z = -0,5. Le milieu du RodBot doit être dans le dessin, à 50 cm des bouts et 25 cm des côtés au moins :
// un RodBot qui avance tout droit depuis son poste (z = 0) s'y arrête bien.
export const ZONE_JAUNE = { x: -5.3, z: -0.5, demiX: 1.7 - 0.5, demiZ: 0.9 - 0.25 };
export function dansZone(c) {
  const p = c.rb.racine.position, Z = ZONE_JAUNE;
  return Math.abs(p.x - Z.x) < Z.demiX && Math.abs(p.z - Z.z) < Z.demiZ && Math.abs(Math.sin(c.rb.racine.rotation.y)) < 0.2;
}
// Scénario 5 : la pose de transport et la place derrière la machine se prennent AVANT de rouler (pages 52 et 53). Machine arrêtée en
// route, on peut encore se corriger ; en roulant et à l'arrivée, seul compte l'état au dernier départ (f.parti).
const arrive = c => arretee(c) && (c.f.versPoste ? auPoste(c, true) : dansZone(c));
const PRET = { pose: c => c.sys.enPoseTransport(), derriere: c => !!c.derriere && c.derriere() };
const avantDeRouler = k => c => arretee(c) && !arrive(c) ? PRET[k](c) : !!c.f.parti && c.f.parti[k];
const tropTard = c => arrive(c) ? { cle: 'trop_tard', fait: false } : null;
// Étape ajoutée en tête des scénarios de travail quand la machine n'est pas à son poste (aucune téléportation)
const ETAPE_POSTE = { k: 'st_poste', poste: true, ok: auPoste };

// Travail de la foreuse : les livraisons la mettent au forage, le scénario 7 à la remontée (manuel 1 : forage et remontée).
// Déplacement, batterie, dépannage et vérifications la remettent aussi au forage : laissée à la remontée par le scénario 7,
// elle présentait une tige et disait « Venez la serrer », alors qu'il faut un grappin vide ou un RodBot qui s'en va.
// Aucune tige n'apparaît : s'il n'y a rien à livrer ou à remonter, un message le dit au début du scénario.
const forage = c => { c.sys.pretDirect(); c.foreuse.remonter(false); };
// Rien à livrer : aucune tige tenue, au bac, en train de tomber ou posée à portée. Une tige échappée ou hors de portée reste où elle
// est : 🆘 dit d'en prendre une autre au bac.
const rienALivrer = c => !c.rb.tigeTenue && !c.rb.tiges.some(x => x.etat === 'bac' || x.etat === 'chute' || ((x.etat === 'sol' || x.etat === 'pose') && x.dehors === 'posee'));
// Scénarios de livraison (2, 3, 4 et 6). Bac vide au lancement : la consigne et 🆘 mènent au scénario 7. Dernière tige livrée ou perdue
// en route : l'étape qui attend une tige ne viendrait jamais ; on le dit une fois, et 🆘 le redit tant que c'est vrai (f.bacFin).
const LIVRER = {
  empeche: c => rienALivrer(c) ? 't_bac_vide' : null, vers: 's7',
  suivre: (c, ev) => {
    const i = ev.etat.indexOf(false), fin = i >= 0 && ev.etapes[i].k !== 'st_inattendu' && !c.foreuse.tige && rienALivrer(c);
    if (fin && !c.f.bacFin) ev.ui.toast(t('t_bac_fin'), 'faute');
    c.f.bacFin = fin;
  },
};
// Remontée : tige venue de la foreuse, tenue par le grappin
const tigeRemontee = c => !!c.rb.tigeTenue && !!c.rb.tigeTenue.remontee;
const plusRienARemonter = c => c.foreuse.tigesTrou() === 0 && !c.foreuse.tige;

// LIMITES SUPÉRIEURE et INFÉRIEURE (11.6.4.3) : la tige tenue aux points de la trajectoire reste entre les deux plans.
// En haut : sous les conduites du toit. En bas : le manuel conseille 30 cm du sol.
const MARGE_SUP = 0.05, MARGE_INF = 0.03, MIN_INF = 0.12, MARGE_TOIT = 0.20, MARGE_PORTAGE = 0.25;
const SOUS_CONDUITES = Math.min(...SERVICES.map(s => Math.min(s.a.y, s.b.y) - s.r)) - MARGE_TOIT;
const CENTRE_TIGE = 0.05;   // FOREUSE et PLATEAU 2 se règlent avec une tige tenue à 5 cm au plus de son centre

// Guide de dépannage du manuel (section 12). Chaque panne : le symptôme montré au départ (sy), la page du guide
// [manuel FR, manuel EN], l'état que la vraie cause aurait laissé (poser) et la cause corrigée (ok).
// L'arrêt d'urgence a coupé l'aimant (autocollant du panneau, page 14) : une tige qu'il tenait seul tombe. C'est la panne, pas une faute.
const arretUrgence = s => { s.securite = false; s.arret = 'AU'; s.foreuseArretee = true; if (s.rb.tenuePar === 'aimant') s.rb.tigeTenue.panne = true; s.rb.aimantOn = false; };   // le RodBot et la foreuse arrêtés (2.4)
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
  // « Il y a une défaillance dans le système » : un levier manuel touché en À DISTANCE au quart d'avant. L'arrêt de
  // protection a été levé, mais le défaut attend au tableau des ALARMES (7.1.7) : il faut l'effacer pour reprendre.
  defaut: { sy: 'sy_commande', p: [68, 63], poser: c => { c.sys.ajouterDefaut('107RBFC'); c.sys.majDefauts(); }, ok: c => !c.sys.defauts.length },
  // « Le RodBot ne fonctionne pas en mode automatique ou en commandant la pointe du mât » (p. 68) : un codeur du mât en défaut.
  // DIRECT marche, ni LINÉAIRE ni TRAJECTOIRE. L'écran des codeurs de l'IHM le montre en rouge (📊 Diagnostics, section 9).
  // L'opérateur ne répare pas un codeur ni son câblage : il le signale, et le RodBot reste hors service (2.3).
  // La vue TRAJECTOIRE de l'IHM (7.1.8) garde l'articulation à sa dernière lecture (jGele) : elle ne suit plus le vrai mât.
  codeur: { sy: 'sy_codeur', p: [68, 64], poser: c => { const k = JOINTS[Math.floor(Math.random() * JOINTS.length)]; c.sys.codeurDefaut = k; c.sys.jGele = c.rb.j[k]; }, ok: c => !!c.f.signale },
  // « L'amplitude de rotation de la base du mât est trop limitée » (p. 69) : les limites de pivotement ont été resserrées
  // au quart d'avant. Le mât n'atteint plus la foreuse (flèche à 90°). On les remet à l'IHM : 🔑 Connexion (7.1.5),
  // puis 🎯 Étalonnage, « Rétablir les limites par défaut » ou les valeurs d'usine au pavé numérique (8.2).
  butees: { sy: 'sy_pivot', p: [69, 64], poser: c => { c.sys.butees = [...BUTEES_SERREES]; }, ok: c => c.sys.butees[0] <= BUTEES_USINE[0] && c.sys.butees[1] >= BUTEES_USINE[1] },
  // « Le mât … suit des trajectoires imprévisibles » (p. 69) : un codeur a glissé sur son arbre (8.1). Sa lecture est
  // décalée : les trajets vont au mauvais endroit, la vue TRAJECTOIRE ne montre pas le mât où il est (« comparez la
  // visualisation à la position réelle »). On refait son point zéro : l'articulation à sa butée (p. 31), puis ZÉRO.
  zero: { sy: 'sy_zero', p: [69, 65], poser: glisserCodeur, ok: c => CODEURS.every(d => Math.abs(c.sys.ecartCodeur(d.k)) <= ZERO_TOL) },
};
// Limites de pivotement resserrées (lues au codeur J1) : le mât pivote de 55° de chaque côté au lieu de 155°.
export const BUTEES_SERREES = [110, 220];
// Codeur glissé sur son arbre : un des cinq qui ont un bouton ZÉRO, décalé de 8 à 15°, dans un sens ou l'autre.
// Assez pour que la pince manque le bac en TRAJECTOIRE et que la vue TRAJECTOIRE s'écarte du vrai mât.
export const GLISSE = [8, 15];
function glisserCodeur(c) {
  const ks = CODEURS.filter(d => !d.mm).map(d => d.k), k = ks[Math.floor(Math.random() * ks.length)];
  const d = (GLISSE[0] + Math.random() * (GLISSE[1] - GLISSE[0])) * (Math.random() < 0.5 ? -1 : 1);
  c.sys.zeros[k] = CODEUR[k].zero + d;
  c.f.glisse = k;
}
// Une cause au hasard, jamais deux fois de suite la même. Essais : SIM.panne('cle') impose la prochaine.
let dernierePanne = null;
function choisirPanne(c) {
  let id = PANNES[c.panneVoulue] ? c.panneVoulue : null;
  c.panneVoulue = null;
  if (!id) { const ids = Object.keys(PANNES).filter(x => x !== dernierePanne); id = ids[Math.floor(Math.random() * ids.length)]; }
  return (dernierePanne = id);
}
const panne = c => PANNES[c.f.panne] || null;
// Codeur en défaut (scénario 9) : vu quand un écran de l'IHM montre sa lecture, « ? » : l'écran des codeurs (📊 Diagnostics,
// section 9) ou celui de l'étalonnage (8.1). Le guide (p. 68) dit de chercher le codeur en défaut à l'IHM, sans imposer l'écran.
// Ensuite, le RodBot ne doit plus bouger (2.3) ; on le signale. Les autres causes se corrigent sur place : signalement refusé.
const GRACE_CODEUR = 2;   // s : le temps de lâcher les manettes
const codeurVu = c => (c.ecranDiag && c.ecranDiag() === 0) || (c.ecranEtal && c.ecranEtal() && c.sys.connecte);
function suivreCodeur(c, ev) {
  const f = c.f;
  if (!c.sys.codeurDefaut || f.signale || f.fauteCodeur) return;
  if (f.tVu == null) { if (codeurVu(c)) f.tVu = c.sys.temps; return; }
  if (c.sys.temps - f.tVu > GRACE_CODEUR && (c.rb.enMouvement || c.sys.roule)) { f.fauteCodeur = true; ev.faute('f_c_defaut'); }
}
const auTravail = c => c.sys.actif && (c.sys.mode === 'DIRECT' || c.sys.mode === 'LINEAIRE');
// Points zéro des codeurs à leur butée (8.1) ; sinon, le premier codeur déréglé
const zerosJustes = c => CODEURS.every(d => Math.abs(c.sys.ecartCodeur(d.k)) <= ZERO_TOL);
const codeurDeregle = c => CODEURS.find(d => Math.abs(c.sys.ecartCodeur(d.k)) > ZERO_TOL);
// Dépannage : codeur en défaut, et un point zéro resté déréglé quand le RodBot est remis au travail (un seul message par écart)
function suivreDepannage(c, ev) {
  suivreCodeur(c, ev);
  const d = auTravail(c) ? codeurDeregle(c) : null;
  if (d && c.f.avisZero !== d.k) ev.ui.toast(t('t_zero_derege').replace('{j}', t('et_' + d.k)));
  if (auTravail(c) || !d) c.f.avisZero = d ? d.k : null;
}

// Mouvement inattendu (pages 45 et 58), à la fin du scénario 6 : tige livrée, manettes lâchées, le mât pivote seul, lentement.
// La seule bonne réponse est l'arrêt d'urgence, tout de suite. Le manuel ne chiffre pas « immédiatement » : le délai de 4 s
// avant la faute est un choix du simulateur (voir le mouvement, puis atteindre le bouton). Le bilan donne le temps mesuré.
const REPOS_MANETTES = 0.7, DELAI_INATTENDU = 4;
function suivreInattendu(c, ev) {
  const f = c.f, sys = c.sys, i = ev.etat.indexOf(false);
  if (i < 0 || ev.etapes[i].k !== 'st_inattendu' || f.reaction != null) return;
  if (f.tDerive == null) {
    if (!sys.actif || !sys.neutre()) { f.tRepos = null; return; }
    if (f.tRepos == null) f.tRepos = sys.temps;
    if (sys.temps - f.tRepos >= REPOS_MANETTES) { f.tDerive = sys.temps; sys.derive = c.rb.j.slew >= 0 ? -1 : 1; }   // il s'éloigne de la foreuse
  } else if (!f.tropTard && sys.temps - f.tDerive > DELAI_INATTENDU) { f.tropTard = true; ev.faute('f_inattendu'); }
}

// Vérifications du début de quart (13.2) : le tour des flexibles et des câbles (quotidien), l'interrupteur d'inclinaison
// (6.5, chaque quart), les quatre arrêts d'urgence (2.4, hebdomadaire) et le RodBot testé sans tige (quotidien). Une fois
// sur deux, un arrêt d'urgence est défectueux : il s'enfonce sans rien couper. Le RodBot ne doit alors plus être utilisé
// (2.3) ; on le signale tout de suite (13.2). Pages [manuel FR, manuel EN].
export const ARRETS = ['tele', 'panneau', 'chassis', 'leviers'];
export const PAGES_VERIF = { defaut: [12, 11], ok: [72, 67] };   // 2.3 (ne pas utiliser) ; tableau des inspections de 13.2
// Mouvements à vérifier dans les deux sens, sans tige : course minimale de chaque articulation (degrés, mètres pour le télescope)
export const MOUVEMENTS = { slew: 5, epaule: 3, tele: 0.05, poignet: 5, rot: 10, incl: 5 };
const NOM_MOUV = { slew: 'lev_slew', epaule: 'lev_epaule', tele: 'lev_tele', poignet: 'lev_poignet', rot: 'lev_rot', incl: 'lev_incl', mach: 'lev_mach' };
const GRACE_DEFAUT = 2;   // s : après un arrêt d'urgence resté sans effet, le temps de lâcher les manettes
const INDICE_DEFAUT = 4;  // s : puis une question, une seule fois, si le défaut n'est pas signalé
let dernierDefaut = null;
// null (aucun défaut) ou l'arrêt d'urgence défectueux, jamais deux fois de suite le même. Essais : SIM.defaut('chassis') ou SIM.defaut('aucun').
function choisirDefaut(c) {
  const voulu = c.defautVoulu; c.defautVoulu = undefined;
  let d = voulu === 'aucun' ? null : ARRETS.includes(voulu) ? voulu : undefined;
  if (d === undefined) {
    const choix = ARRETS.filter(x => x !== dernierDefaut);
    d = Math.random() < 0.5 ? null : choix[Math.floor(Math.random() * choix.length)];
  }
  if (d) dernierDefaut = d;
  return d;
}
// Mouvements faits (articulations dans les deux sens, grappin fermé puis rouvert) et ceux qui restent
const mouvFait = (c, k) => k === 'mach' ? !!c.f.machOk : !!c.f.mv && !!c.f.mv[k] && c.f.mv[k].plus >= MOUVEMENTS[k] && c.f.mv[k].moins >= MOUVEMENTS[k];
const mouvReste = c => [...Object.keys(MOUVEMENTS), 'mach'].filter(k => !mouvFait(c, k));
const auOk = (c, q) => !!c.f.auOk && !!c.f.auOk[q];
// 13.2, chaque jour : flexibles, conduites hydrauliques et câbles électriques, vus de 2 autres places (🚶 Se déplacer)
const TOUR = 2, tourFait = c => Math.min(TOUR, c.f.vus ? c.f.vus.size : 0);
// défaut trouvé et signalé : l'essai de ce bouton est fait, le reste est sans objet (RodBot hors service)
const signale = c => !!c.f.signale;
const arretTeste = q => c => auOk(c, q) || (signale(c) && c.f.defaut === q);
function suivreVerif(c, ev) {
  const f = c.f, rb = c.rb, sys = c.sys;
  // course de chaque articulation, sans tige, dans chaque sens (les petits écarts de calcul ne comptent pas)
  const prec = f.jPrec; f.jPrec = { ...rb.j };
  if (prec && !rb.tigeTenue) {
    const mv = f.mv || (f.mv = {});
    for (const k in MOUVEMENTS) {
      const d = rb.j[k] - prec[k]; if (Math.abs(d) < 1e-4) continue;
      const m = mv[k] || (mv[k] = { plus: 0, moins: 0 });
      if (d > 0) m.plus += d; else m.moins -= d;
    }
  }
  if (!rb.tigeTenue) { if (rb.mach < 0.05) f.machFerme = true; else if (f.machFerme && rb.mach > 0.95) f.machOk = true; }
  if (f.tTrouve == null || f.signale) return;
  const dt = sys.temps - f.tTrouve;
  // défaut constaté : le RodBot ne doit plus bouger (2.3)
  if (!f.fauteDefaut && dt > GRACE_DEFAUT && (rb.enMouvement || sys.roule)) { f.fauteDefaut = true; ev.faute('f_v_defaut'); }
  if (!f.indice && !f.fauteDefaut && dt > INDICE_DEFAUT) { f.indice = true; ev.ui.toast(t('t_v_regarder')); }
}
// Appui sur un arrêt d'urgence (controle.js) : il compte s'il arrête un RodBot réarmé. Sans effet : c'est le défaut.
function appuiVerif(nom, d, c, ev) {
  if (nom !== 'au_appui') return;
  const f = c.f;
  if (f.signale) return;
  if (!d.arme) { ev.ui.toast(t(d.quel === 'tele' && !c.sys.distance ? 't_v_local' : 't_v_deja')); return; }
  if (!d.effet) { if (f.tTrouve == null) f.tTrouve = c.sys.temps; return; }
  if (auOk(c, d.quel)) return;
  f.auOk[d.quel] = true;
  ev.ui.toast(t(d.quel === 'tele' ? 't_v_ok_tele' : 't_v_ok').replace('{a}', t('au_' + d.quel)));
}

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
  { id: 's2', titre: 's2', desc: 's2_d', poste: true, mode: 'DIRECT', init: forage, ...LIVRER, etapes: livraison('DIRECT') },
  { id: 's3', titre: 's3', desc: 's3_d', poste: true, mode: 'LINEAIRE', init: forage, ...LIVRER, etapes: livraison('LINEAIRE') },
  {
    id: 's4', titre: 's4', desc: 's4_d', poste: true, init: forage, ...LIVRER,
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
    // des points enregistrés restent en mémoire, même machine éteinte : les supprimer à la fin de la tâche (11.6.5)
    bilan: c => c.f.ptForeuse || c.f.ptAttente ? { cle: 'bi_points', page: 'cs_page', p: [64, 60] } : null,
  },
  {
    id: 's5', titre: 's5', desc: 's5_d', zone: true, init: c => { forage(c); c.f.versPoste = dansZone(c); },
    // mât en place, mais une tige pend encore à l'aimant : l'étape ne se coche pas, on dit pourquoi, une fois
    suivre: (c, ev) => {
      const f = c.f, roule = !arretee(c);
      if (roule && !f.roulait) f.parti = { pose: PRET.pose(c), derriere: PRET.derriere(c) };   // la machine part
      f.roulait = roule;
      if (!f.tigeDite && c.rb.tigeTenue && c.sys.enPoseTransport(true)) { f.tigeDite = true; ev.ui.toast(t('t_ralenti_tige')); }
    },
    etapes: [
      { k: 'st_pose_transport', ok: avantDeRouler('pose'), passe: tropTard },
      { k: 'st_stabs_haut', ok: c => c.rb.verins.every(v => v < 0.02) },
      // « Ne vous tenez jamais devant ou à côté de la machine pendant le déplacement » (page 53). Au retour, elle recule :
      // aucune place sûre derrière elle dans la galerie, donc pas d'étape.
      { k: 'st_derriere', aller: true, ok: avantDeRouler('derriere'), passe: tropTard },
      { k: 'st_deplacer', kPoste: 'st_deplacer_poste', ok: arrive },
      { k: 'st_stabs_bas', ok: c => c.rb.verins.every(v => v > STAB_SOL) },
    ],
  },
  {
    id: 's6', titre: 's6', desc: 's6_d', intrus: true, poste: true, init: forage, ...LIVRER, suivre: (c, ev) => { LIVRER.suivre(c, ev); suivreInattendu(c, ev); },
    bilan: c => c.f.reaction == null ? null : { cle: 'bi_inattendu', v: c.f.reaction, page: 'cs_page', p: [45, 42] },
    etapes: [
      { k: 'st_mode_travail', ok: c => c.sys.actif && (c.sys.mode === 'LINEAIRE' || c.sys.mode === 'DIRECT') },
      { k: 'st_saisir', ok: c => tenue(c) || !!c.f.livree },
      serrer,   // l'arrêt d'urgence à venir coupe l'aimant : une tige qu'il tient seul tomberait (page 14)
      lever,
      { k: 'st_arret_personne', ok: c => c.f.arretPersonne },
      { k: 'st_attendre_sortie', ok: c => c.f.personneSortie },
      // arrêté en lâchant les manettes, sans arrêt d'urgence : rien à déverrouiller ni à réarmer, l'étape est « sans objet », pas cochée
      { k: 'st_redemarrer', ok: c => c.f.arretPersonne && !!c.f.auPersonne && !!c.f.rearmeApres && c.sys.actif,
        passe: c => c.f.arretPersonne && !c.f.auPersonne && c.sys.actif ? { cle: 'sans_au', fait: true } : null },
      ...FIN_LIVRAISON,
      { k: 'st_inattendu', ok: c => c.f.reaction != null },
    ],
  },
  {
    // Remontée (manuel 1) : la tête de la foreuse remonte le train de tiges et présente la tige du haut.
    // Le grappin la serre par son centre, la tête la lâche, la tige retourne dans le bac. Une étape déjà dépassée compte comme faite.
    id: 's7', titre: 's7', desc: 's7_d', poste: true, init: c => { c.sys.pretDirect(); c.foreuse.remonter(true); },
    // trou vide (scénario déjà fait, tiges perdues) : rien à remonter, la tête ne présenterait jamais rien. On dit de livrer
    // d'abord une tige ; la foreuse reste au forage pour la prendre.
    empeche: c => { if (!plusRienARemonter(c)) return null; c.foreuse.remonter(false); return 't_trou_vide'; }, vers: 's2',
    // tiges tombées hors de portée, plus rien à remonter, aucune au bac : l'étape « ranger » ne peut plus se faire. On le dit, une fois.
    suivre: (c, ev) => {
      if (c.f.rPlus || c.f.rRangees || !plusRienARemonter(c) || tigeRemontee(c) || !c.rb.tiges.some(x => x.perdue) || c.rb.tiges.some(x => x.remontee && x.etat !== 'bac')) return;
      c.f.rPlus = true; ev.ui.toast(t('t_r_plus'), 'faute');
    },
    etapes: [
      { k: 'st_mode_travail', ok: c => c.sys.actif && (c.sys.mode === 'LINEAIRE' || c.sys.mode === 'DIRECT') },
      { k: 'st_r_attendre', ok: c => !!c.f.offerte || tigeRemontee(c) || (c.f.rLiberees || 0) > 0 },
      { k: 'st_r_saisir', ok: c => (tigeRemontee(c) && c.rb.tenuePar === 'pince') || (c.f.rLiberees || 0) > 0 },
      { k: 'st_r_lache', ok: c => (c.f.rLiberees || 0) > 0 },
      { k: 'st_r_ranger', ok: c => (c.f.rRangees || 0) >= 1 },
      // une 2e tige, s'il en reste une dans le trou
      // plus rien à remonter : aucune tige remontée ne doit rester hors du bac (posée au sol, par exemple)
      { k: 'st_r_2', ok: c => (c.f.rRangees || 0) >= 2 || ((c.f.rRangees || 0) >= 1 && plusRienARemonter(c) && !tigeRemontee(c) && !c.rb.tiges.some(x => x.remontee && x.etat !== 'bac')) },
    ],
  },
  {
    // Changer la batterie de la télécommande pendant le travail (10.1) : la foreuse ne doit pas s'arrêter.
    // Au départ, la batterie est faible (8 %) : l'écran de la télécommande avertit.
    id: 's8', titre: 's8', desc: 's8_d',
    init: c => { forage(c); c.sys.batterie = 0.08; c.sys.battAverti = false; },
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
    id: 's9', titre: 's9', desc: 's9_d', aideCachee: true,
    init: c => { forage(c); R.vitesse = 'haut'; c.f.panne = choisirPanne(c); PANNES[c.f.panne].poser(c); },
    avis: c => panne(c) && panne(c).sy,
    symptome: c => panne(c) && panne(c).sy,
    // la cause (avec l'articulation du codeur glissé), puis la page du guide
    bilan: c => panne(c) && { cle: 'pn_' + c.f.panne, page: 'pn_page', p: panne(c).p, j: c.f.glisse ? 'et_' + c.f.glisse : null },
    // bouton « Signaler un problème » : accepté pour un codeur en défaut déjà vu à l'IHM. Le scénario s'arrête alors.
    signaler: c => { if (c.f.panne !== 'codeur' || c.f.tVu == null) return false; c.f.signale = true; return true; },
    rien: 't_d_rien', arreter: signale, suivre: suivreDepannage,
    etapes: [
      { k: 'st_d_cause', ok: c => !!panne(c) && panne(c).ok(c) },
      // un codeur en défaut : le RodBot n'est jamais « remis au travail » ; ces étapes deviennent sans objet quand on le signale
      // un point zéro déréglé (codeur glissé, ou ZÉRO loin de la butée) : le RodBot n'est pas remis en état
      { k: 'st_d_marche', ok: c => auTravail(c) && !c.sys.codeurDefaut && zerosJustes(c) },
      { k: 'st_d_bouger', ok: c => auTravail(c) && !c.sys.codeurDefaut && c.rb.enMouvement },
    ],
  },
  {
    // Vérifications du début de quart (13.2) : les essais se font dans n'importe quel ordre, RodBot réarmé à chaque fois.
    // Un défaut trouvé et signalé arrête la vérification : le RodBot reste hors service (2.3).
    id: 's10', titre: 's10', desc: 's10_d',
    init: c => { forage(c); c.f.defaut = choisirDefaut(c); c.sys.auDefaut = c.f.defaut; c.f.auOk = {}; c.f.depart = c.place ? c.place() : null; },
    avis: c => c.rb.tigeTenue ? 't_v_tige' : null,
    suivre: suivreVerif, surEvt: appuiVerif, arreter: signale,
    // bouton « Signaler un problème » : accepté si un arrêt d'urgence est resté sans effet
    signaler: c => { if (c.f.tTrouve == null) return false; c.f.signale = true; return true; },
    bilan: c => c.f.defaut ? { cle: 'dv_' + c.f.defaut, page: 'dv_page', p: PAGES_VERIF.defaut } : { cle: 'dv_aucun', page: 'dv_page_ok', p: PAGES_VERIF.ok },
    etapes: [
      { k: 'st_v_vide', ok: c => !c.rb.tigeTenue },
      { k: 'st_v_flexibles', ok: c => tourFait(c) >= TOUR, compte: c => [tourFait(c), TOUR, []] },
      // 6.5 (page 20) : l'interrupteur d'inclinaison se vérifie au début de chaque quart
      { k: 'st_v_inclin', ok: c => !!c.f.inclin && !!c.f.inclinFin },
      { k: 'st_v_au_tele', ok: arretTeste('tele') },
      { k: 'st_v_au_panneau', ok: arretTeste('panneau') },
      { k: 'st_v_au_chassis', ok: arretTeste('chassis') },
      { k: 'st_v_au_leviers', ok: arretTeste('leviers') },
      { k: 'st_v_mouv', ok: c => mouvReste(c).length === 0, compte: c => { const r = mouvReste(c); return [7 - r.length, 7, r.map(k => NOM_MOUV[k])]; } },
      // un RodBot au défaut signalé n'est jamais « prêt pour le quart »
      { k: 'st_v_pret', ok: c => !signale(c) && c.sys.actif && !R.au && !c.sys.auPanneau && !c.sys.auChassis && !c.sys.auLeviers },
    ],
  },
];
// scénarios notés, dans l'ordre du menu (progression de l'apprenant, progres.js)
export const NOTES = SCENARIOS.filter(s => !s.libre).map(s => s.id);

export class Evaluation {
  constructor(ctx, ui) { this.ctx = ctx; this.ui = ui; this.sc = null; this.etapes = []; this.etat = []; this.fautes = []; }
  demarrer(sc) {
    clearTimeout(this.tFin);   // la fin différée du scénario précédent ne doit pas clore celui-ci
    this.sc = sc; this.debut = this.ctx.sys.temps; this.fautes = []; this.fini = false;
    // les messages du scénario précédent ne restent pas à l'écran
    if (this.ui.viderToasts) this.ui.viderToasts();
    // étapes sans objet : la vérification s'est arrêtée sur un défaut signalé (scénario 10)
    this.sansObjet = new Set(); this.arrete = false; this.sigCompte = '';
    this.passees = new Map();   // étape passée sans être faite : { cle: pourquoi, fait: elle compte quand même }
    this.rappels = [];   // ce que le bilan dit de plus, sans changer la note
    this.reprendre = new Set();   // fautes qui mettent le scénario « À reprendre »
    // une tige déjà dans le grappin au lancement compte comme saisie
    this.ctx.f = { saisieBac: !!(this.ctx.rb && this.ctx.rb.tigeTenue) };
    // dépannage : l'aide dit ce que la machine montre, pas comment réparer (l'apprenant suit le guide)
    this.ctx.sys.aideCachee = !!sc.aideCachee;
    sc.init(this.ctx);
    // scénario impossible dans cet état (scénario 7, trou vide ; livraison, bac vide) : pas de note ni d'attente sans fin, la consigne dit par où commencer
    const empeche = !sc.libre && sc.empeche ? sc.empeche(this.ctx) : null;
    if (empeche) this.sc = sc = { ...sc, libre: true, desc: empeche, bloque: empeche };
    this.etapes = sc.libre ? [] : [...(sc.poste && !auPoste(this.ctx) ? [ETAPE_POSTE] : []), ...sc.etapes]
      .filter(e => !(e.aller && this.ctx.f.versPoste))
      .map(e => e.kPoste && this.ctx.f.versPoste ? { ...e, k: e.kPoste } : e);
    this.tHorsMode = -9; this.tDegage = null;
    this.etat = this.etapes.map(() => false);
    // livraison d'une tige (scénarios 2, 3 et 6) : 🆘 dit quoi faire d'une tige échappée
    this.ctx.sys.livraison = this.etapes.some(e => e.k === 'st_saisir');
    // vérification sans tige (scénario 10) : grappin contre une tige, le message dit de lever le mât
    this.ctx.sys.sansTige = this.etapes.some(e => e.k === 'st_v_vide');
    // dépannage : le symptôme est écrit sous la consigne (clé de texte, traduite à l'affichage)
    this.symptome = sc.symptome && !sc.libre ? sc.symptome(this.ctx) : null;
    this.ui.mission(sc, this);
    // rien à livrer ou à remonter, ou une tige à ranger d'abord : on le dit tout de suite
    const avis = sc.avis && !sc.libre ? sc.avis(this.ctx) : null;
    if (avis || empeche) this.ui.toast(t(avis || empeche));
  }
  // Durée du scénario, à l'horloge de la simulation : elle s'arrête quand la page est cachée (appel, écran éteint).
  get duree() { return this.ctx.sys.temps - this.debut; }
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
    // tige transportée par l'aimant seul, grappin ouvert (page 14)
    if (nom === 'aimant_seul') this.rappeler('o_aimant');
    // arrêt d'urgence qui est une faute dans ce scénario (scénario 8 : télécommande éteinte en À DISTANCE)
    if (nom === 'au' && this.sc.surAU && !this.sc.libre) { const k = this.sc.surAU(d); if (k) this.faute(k); }
    // événements propres au scénario (scénario 10 : appui sur un arrêt d'urgence)
    if (this.sc.surEvt && !this.sc.libre && !this.fini) this.sc.surEvt(nom, d, this.ctx, this);
    // l'opérateur a marché jusqu'à une autre place (scénario 10 : tour des flexibles et des câbles)
    if (nom === 'place' && d !== f.depart) (f.vus = f.vus || new Set()).add(d);
    if (nom === 'inclin') f.inclin = true;
    if (nom === 'inclin_fin' && f.inclin) f.inclinFin = true;
    if (nom === 'config') f.config = true;
    // arrêt d'urgence pour la personne : dans la zone, ou déjà en marche vers elle
    if (nom === 'au' && this.ctx.intrus && (this.ctx.intrus.dansZone || this.ctx.intrus.etat === 'entre')) { f.auPersonne = true; f.rearmeApres = false; }
    // scénario 6 : arrêt d'urgence pendant le mouvement inattendu ; temps de réaction au dixième de seconde
    if (nom === 'au' && f.tDerive != null && f.reaction == null) f.reaction = Math.round((this.ctx.sys.temps - f.tDerive) * 10) / 10;
    // scénario 6 : arrêté pour la personne, on réarme ou on choisit un mode avant qu'elle soit sortie (page 11). Une faute, pas deux.
    if ((nom === 'rearm' || (nom === 'mode' && d !== 'VEILLE')) && this.ctx.intrus && this.ctx.intrus.dansZone && f.arretPersonne && !f.rearmeTot) { f.rearmeTot = true; this.faute('f_rearme_zone'); }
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
      // (et hors du chemin de la tête : elle descend et remonte pendant que le grappin attend là)
      const dd = rb.pointSerrage(new THREE.Vector3()).distanceTo(cible), pres = dd <= 0.2 || !this.ctx.foreuse.voieLibre(rb);
      f.ptAttente = !pres && dd < 1.4;
      if (dd >= 1.4) this.refuserPoint(d, 't_ptr_loin');
      else if (pres) this.refuserPoint(d, 't_ptr_pres');
      // 11.6.4.1.2 : d'ATTENTE, le dernier mouvement va tout droit à FOREUSE. Le planificateur l'essaie tout de suite.
      else if (sys.verifierLiaisons && sys.verifierLiaisons() === 't_traj_col_fin') { f.ptAttente = false; this.refuserPoint(d, 't_ptr_col'); }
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
    const f = this.ctx.f, now = this.ctx.sys.temps;
    if (tige) { if (f.horsMode) return; f.horsMode = true; f.prise = false; }
    else if (now - this.tHorsMode < 6) return;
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
      let k = (e.some(([, haut]) => sup.y < haut + MARGE_SUP) || mat.some(h => sup.y < h + MARGE_SUP)) ? 't_sup_basse' : sup.y > SOUS_CONDUITES ? 't_sup_haute' : null;
      // le planificateur doit pouvoir passer avec cette limite : PLATEAU 1 vers ATTENTE, puis ATTENTE vers FOREUSE.
      // Essayé quand la limite est enregistrée, ou quand ATTENTE ou FOREUSE change.
      if (!k && (dire === 'LIMSUP' || dire === 'ATTENTE' || dire === 'FOREUSE') && sys.verifierLiaisons && sys.verifierLiaisons() === 't_traj_sup') k = 't_sup_basse';
      // le grappin vide ne montre pas tout : la tige portée de niveau, la flèche au-dessus d'elle, doivent passer au-dessus
      // du bac et de la foreuse. Une limite à plus de 25 cm sous les conduites fait refuser ces trajets.
      if (!k && sup.y < SOUS_CONDUITES - MARGE_PORTAGE) k = 't_sup_portage';
      if (k && dire === 'LIMSUP') { this.ctx.sys.pointRefuse = true; this.ui.toast('⚠️ ' + t(k), 'faute'); }
      else if (k && f.ptSup) this.ui.toast(t(k));
      f.ptSup = !k; sup.refuse = !!k;   // écran de la télécommande : ⚠ au lieu de ☑
    }
    if (!inf) f.ptInf = false;
    else {
      const k = inf.y < MIN_INF ? 't_inf_basse' : e.some(([bas]) => inf.y > bas - MARGE_INF) ? 't_inf_haute' : null;
      if (k && dire === 'LIMINF') { this.ctx.sys.pointRefuse = true; this.ui.toast('⚠️ ' + t(k), 'faute'); }
      else if (k && f.ptInf) this.ui.toast(t(k));
      f.ptInf = !k; inf.refuse = !!k;
    }
  }
  faute(code) {
    if (!this.sc || this.fini) return;
    const s = this.duree, cause = this.ctx.sys.cause || null;
    const dern = this.fautes.filter(x => x.code === code).pop();
    const reprendre = !this.sc.libre && (A_REPRENDRE[code + ':' + cause] || A_REPRENDRE[code]) || null;
    if (reprendre) this.reprendre.add(reprendre);
    // la même faute en moins de 4 s est comptée une fois. Si la cause a changé (la tourelle, puis le châssis), le bilan donne
    // aussi le deuxième conseil, sans point en moins.
    if (dern && s - dern.s < 4) {
      if (cleConseil({ code, cause }) !== cleConseil(dern)) this.rappeler(code, cause);
      if (reprendre && !dern.reprendre) { dern.reprendre = true; this.ui.majFautes(this); }
      return;
    }
    const [grav, pts] = GRAVITE[code] || ['mineure', 5];
    this.fautes.push({ code, cause, grav, pts, s, reprendre: !!reprendre });
    this.ui.toast('⚠️ ' + t(code), 'faute');
    this.ui.majFautes(this);
  }
  // Le bilan le dira, une fois, avec son conseil : aucun point en moins
  rappeler(code, cause = null) {
    if (this.sc.libre || this.fini || this.rappels.some(r => r.code === code && r.cause === cause)) return;
    this.rappels.push({ code, cause, s: this.duree });
  }
  pas() {
    if (!this.sc || this.fini || this.sc.libre) return;
    if (this.sc.suivre) this.sc.suivre(this.ctx, this);
    // arrêt sur un défaut signalé : les étapes déjà faites gardent leur coche, les autres sont sans objet
    if (this.sc.arreter && !this.arrete && this.sc.arreter(this.ctx)) {
      this.arrete = true;
      this.etapes.forEach((e, i) => { if (!this.etat[i]) { if (e.ok(this.ctx)) this.etat[i] = true; else this.sansObjet.add(i); } });
      this.ui.majEtapes(this);
      this.tFin = setTimeout(() => this.terminer(), 1200);
    }
    if (this.arrete) return;
    // étape avec un compte (mouvements du scénario 10) : la liste se met à jour quand il change
    const sig = this.etapes.map(e => e.compte ? e.compte(this.ctx).flat().join() : '').join('|');
    if (sig !== this.sigCompte) { this.sigCompte = sig; this.ui.majEtapes(this); }
    if (this.mauvaisMode()) {
      const geste = Math.abs(R.js1.x) + Math.abs(R.js1.y) + Math.abs(R.js3.x) + Math.abs(R.js3.y) + Math.abs(R.js2);
      // le mât bouge dans l'autre mode : avec une tige de la livraison, elle ne compte plus ; sans tige, un rappel
      if (geste > 0.3) this.signalerHorsMode(!!this.ctx.rb.tigeTenue && !!this.ctx.f.saisieBac);
    }
    const et = this.etapes;
    const i = this.etat.indexOf(false);
    // la tête attend que le grappin s'écarte du mât (50 cm) : un rappel toutes les 6 s, tant que ce n'est pas fait
    const degage = i >= 0 && et[i].k === 'st_degager' && !!this.ctx.foreuse && this.ctx.foreuse.etat === 'degage';
    if (!degage) this.tDegage = null;
    else if (this.tDegage == null) this.tDegage = this.ctx.sys.temps;
    else if (this.ctx.sys.temps - this.tDegage > 6) { this.tDegage = this.ctx.sys.temps; this.ui.toast(t('t_eloigner')); }
    if (i >= 0 && et[i].ok(this.ctx)) {
      this.etat[i] = true; this.ui.majEtapes(this);
      if (i === et.length - 1) this.tFin = setTimeout(() => this.terminer(), 1200);
    } else if (i >= 0 && et[i].passe) {
      // l'étape ne se fera plus : la liste dit pourquoi, sans la cocher, et la suite continue. Trop tard : elle est « À refaire » au bilan.
      const p = et[i].passe(this.ctx);
      if (p) { this.etat[i] = null; this.passees.set(i, p); this.ui.majEtapes(this); if (!p.fait) this.ui.toast(t('t_trop_tard').replace('{n}', i + 1), 'faute'); }
    }
  }
  // Défaut signalé (scénario 10) : le scénario s'arrête. Rend vrai si le signalement est accepté.
  signaler() {
    if (!this.sc || this.fini || !this.sc.signaler) return false;
    if (this.arrete) return true;
    const ok = this.sc.signaler(this.ctx);
    this.ui.toast(t(ok ? 't_v_signale' : this.sc.rien || 't_v_rien'));
    return ok;
  }
  note() {
    // une étape sans objet (défaut signalé) compte comme faite : arrêter le RodBot était la bonne décision
    const so = this.sansObjet || new Set(), passees = this.passees || new Map(), fait = i => !!this.etat[i] || so.has(i) || !!(passees.get(i) || {}).fait;
    const n = this.etat.length || 1, faites = this.etat.filter((x, i) => fait(i)).length;
    const pen = this.fautes.reduce((s, f) => s + f.pts, 0);
    const score = Math.max(0, Math.round(100 * faites / n - pen));
    const critique = this.fautes.some(f => f.grav === 'critique');
    // étapes non faites (numéro et texte) : l'écran de résultat les liste sous « À refaire »
    const manque = this.etapes.map((e, i) => ({ i, k: e.k, passe: (passees.get(i) || {}).cle })).filter(m => !fait(m.i));
    // dépannage : la cause et la page du guide, montrées au résultat
    const bilan = this.sc && this.sc.bilan ? this.sc.bilan(this.ctx) || null : null;
    // règle de réussite : toutes les étapes, 70 % ou plus, aucune faute critique ni à reprendre (A_REPRENDRE)
    const reprendre = [...(this.reprendre || [])];
    // un rappel dont la faute, comptée plus tard, donne déjà le conseil ne se répète pas
    const rappels = (this.rappels || []).filter(r => !this.fautes.some(f => f.code === r.code && cleConseil(f) === cleConseil(r)));
    // étapes qui n'avaient pas lieu d'être (scénario 6, sans arrêt d'urgence) : comptées, mais jamais montrées comme réussies
    const sans = [...passees.values()].filter(p => p.fait).map(p => p.cle);
    return { score, faites, n, sautees: so.size, sans, critique, reprendre, manque, bilan, rappels, reussi: score >= 70 && !critique && !reprendre.length && faites === n, temps: this.duree };
  }
  terminer() {
    if (this.fini || !this.sc) return; this.fini = true;
    clearTimeout(this.tFin);
    const r = this.note();
    // meilleur résultat du scénario (menu des scénarios), gardé avant l'historique : la reprise de l'historique ne le compte pas deux fois
    if (!this.sc.libre) garder(this.sc.id, r.score, r.reussi, NOTES);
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
