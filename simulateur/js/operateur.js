// L'opérateur se déplace, télécommande en main, vers des places sûres autour du RodBot.
// Module pur, sans three (testé sous Node) : places, enveloppe de travail du mât, chemin, regard, refus.
// main.js lui passe la pose de la machine, le pivot du mât et le cadre (galerie, Cubex, console) ; il anime la marche.
//
// Manuel OM 10667 (11.6.4.4) : l'opérateur se tient informé de la présence de personnel dans la zone de travail,
// et la circulation est limitée dans l'enveloppe de travail, la zone où le mât peut se déplacer.
// Pendant le déplacement de la machine : ne jamais se tenir devant ou à côté de la machine.
// Page 45 : une barrière sépare l'opérateur du RodBot et de la foreuse. Une place sans barrière devant elle n'est pas offerte.

// Enveloppe de travail du mât (m, autour du pivot)
export const ENV = {
  // Le manuel donne une portée de 119 po (3,02 m) depuis l'axe central. Le modèle va plus loin avec une tige tenue :
  // bout de la tige tenue au centre, télescope sorti, toutes les courses : 3,725 m du pivot (mesuré sur le modèle).
  // Une tige tenue loin de son centre va plus loin (jusqu'à 4,3 m) : c'est une prise hors centre, une faute.
  rayon: 3.75,
  op: 4.2,       // une place de l'opérateur est à 4,2 m au moins du pivot (le poste habituel est à 4,31 m)
  chemin: 3.75,  // en marchant, le centre du corps reste hors de l'enveloppe. Le long de la paroi, le bord du corps y entre :
                 // le mât ne bouge pas pendant la marche (refus au départ, arrêt sur place à la moindre commande).
  corps: 0.3,    // rayon du corps : distance aux équipements ; l'opérateur est dans la zone si son bord y entre
  paroi: 0.5,    // distance à la boîte de la galerie : la roche en dépasse d'environ 0,2 m
  recul: 1.0,    // les places du côté de l'opérateur sont à 1 m derrière la barrière au moins : le trépied tient entre les deux
  avPoste: 0.55, // le trépied est posé à 0,55 m devant l'opérateur
  porte: 0.3,    // en marchant, il le porte plus près de lui
  pas: 0.1,      // pas d'échantillonnage du chemin
  vitesse: 1.3,  // m/s, une marche normale ; durée de 1,5 à 9 s (plus vite sur les très longs trajets)
  tMin: 1.5, tMax: 9,
};

// Places sûres. monde : fixe dans la galerie ; local : repère de la machine (avant = -X), elle suit la machine.
// vise : point regardé (monde ou local).
export const POSTES = [
  // poste d'aujourd'hui, du côté opposé à la foreuse : vue d'ensemble (il ne bouge pas quand la machine roule)
  { id: 'habituel', monde: { x: -3.41, z: 3.70 }, vise: { monde: { x: -0.45, z: -0.9 } } },
  // le long de la machine : vue de côté sur le bac et la prise (assez loin de la paroi rocheuse)
  { id: 'bac', derriere: true, local: { x: 0.9, z: 3.75 }, vise: { local: { x: 0.4, z: 0 } } },
  // devant le mât de la foreuse : vue sur la livraison
  { id: 'foreuse', local: { x: -4.6, z: -3.0 }, vise: { monde: { x: -1.2, z: -1.6 } } },
  // derrière la machine : seule place permise en mode DÉP. LENTE
  { id: 'arriere', derriere: true, local: { x: 3.3, z: 3.6 }, vise: { local: { x: -0.6, z: -0.4 } } },
];

// pose : { x, z, ry } de la racine de la machine (rotation autour de Y, comme three.js)
export const versMonde = (pose, l) => { const c = Math.cos(pose.ry), s = Math.sin(pose.ry); return { x: pose.x + c * l.x + s * l.z, z: pose.z - s * l.x + c * l.z }; };
export const versLocal = (pose, p) => { const dx = p.x - pose.x, dz = p.z - pose.z, c = Math.cos(pose.ry), s = Math.sin(pose.ry); return { x: c * dx - s * dz, z: s * dx + c * dz }; };
const dist = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);

/** Distance (vue de dessus) d'un point à une barrière { a: [x, z], b: [x, z] }. */
export function distBarriere(p, { a, b }) {
  const dx = b[0] - a[0], dz = b[1] - a[1], k = Math.max(0, Math.min(1, ((p.x - a[0]) * dx + (p.z - a[1]) * dz) / (dx * dx + dz * dz)));
  return Math.hypot(p.x - a[0] - k * dx, p.z - a[1] - k * dz);
}
/** Une barrière passe-t-elle entre p et q (vue de dessus) ? */
export const separe = (p, q, barrieres) => (barrieres || []).some(({ a, b }) => {
  const cote = (o, d, m) => Math.sign((d.x - o.x) * (m.z - o.z) - (d.z - o.z) * (m.x - o.x)), A = { x: a[0], z: a[1] }, B = { x: b[0], z: b[1] };
  return cote(p, q, A) !== cote(p, q, B) && cote(A, B, p) !== cote(A, B, q);
});

// Point libre ? null, ou la raison : 'mur', 'cubex', 'console', 'cloture' (une barrière), 'personne'.
// r : rayon de ce qu'on pose (corps, trépied) ; paroi : distance à garder à la boîte de la galerie.
// cadre : { galerie: {x0,x1,z0,z1}, cubex: {x0,x1,z0,z1}, collet: {x,z}, console: {x,z}, barrieres: [{a,b}] } ; autres : personnes [{x,z}]
export function obstacle(p, r, cadre, autres, paroi = ENV.paroi) {
  const G = cadre.galerie, C = cadre.cubex;
  if (p.x < G.x0 + paroi || p.x > G.x1 - paroi || p.z < G.z0 + paroi || p.z > G.z1 - paroi) return 'mur';
  if (p.x > C.x0 - r && p.x < C.x1 + r && p.z > C.z0 - r && p.z < C.z1 + r) return 'cubex';
  if (dist(p, cadre.collet) < 0.9 + r) return 'cubex';      // mât de la foreuse, penché
  if (dist(p, cadre.console) < 0.4 + r) return 'console';
  if ((cadre.barrieres || []).some(b => distBarriere(p, b) < 0.05 + r)) return 'cloture';
  for (const a of autres || []) if (dist(p, a) < 0.35 + r) return 'personne';
  return null;
}

/** Places dans le monde, avec leur refus éventuel : [{ id, p, dir, vise, tri, rOp, rTri, refus }].
 *  refus : 'mur' (paroi, Cubex, console ou barrière), 'personne', 'zone', 'barriere' (aucune entre l'opérateur et la machine) ou null. */
export function postesMonde(pose, pivot, cadre, autres) {
  return POSTES.map(P => {
    const p = P.monde || versMonde(pose, P.local), v = P.vise.monde || versMonde(pose, P.vise.local);
    // la machine a roulé de côté : la place reste derrière la barrière de l'opérateur
    if (P.derriere && cadre.barrieres) p.z = Math.max(p.z, cadre.barrieres[0].a[1] + ENV.recul);
    const n = Math.hypot(v.x - p.x, v.z - p.z) || 1, dir = { x: (v.x - p.x) / n, z: (v.z - p.z) / n };
    const tri = { x: p.x + dir.x * ENV.avPoste, z: p.z + dir.z * ENV.avPoste };
    const rOp = dist(p, pivot), rTri = dist(tri, pivot);
    let refus = obstacle(p, ENV.corps, cadre, autres) || obstacle(tri, 0.35, cadre, autres, 0.35);
    if (refus === 'cubex' || refus === 'console' || refus === 'cloture') refus = 'mur';   // une seule raison à l'écran : pas de place
    if (!refus && (rOp < ENV.op || rTri < ENV.rayon)) refus = 'zone';
    if (!refus && cadre.barrieres && !(separe(tri, pose, cadre.barrieres) && separe(tri, cadre.collet, cadre.barrieres))) refus = 'barriere';
    return { id: P.id, p, dir, vise: v, tri, rOp, rTri, refus };
  });
}

/** L'opérateur est-il dans la zone du mât ? Son corps (ou le trépied) entre dans l'enveloppe. */
export const dansZone = (rOp, rTri) => rOp < ENV.rayon + ENV.corps || (rTri !== undefined && rTri < ENV.rayon);

/** Chemin de a à b autour du pivot, centre du corps toujours à ENV.chemin au moins, dans la galerie, hors des équipements.
 *  Départ plus près (la machine a roulé vers l'opérateur) : on s'éloigne, jamais plus près que le rayon interpolé.
 *  Bout d'une barrière sur la route : on s'écarte du pivot (de 0,3 m en 0,3 m) pour le contourner, jamais au travers.
 *  { pts: [{x,z}], L } (le plus court des deux sens), ou null si aucun ne passe. */
export function chemin(pivot, a, b, cadre, autres) {
  const G = cadre.galerie, m = ENV.paroi, ang = p => Math.atan2(p.z - pivot.z, p.x - pivot.x);
  const ra = dist(a, pivot), rb = dist(b, pivot), ta = ang(a);
  let dt = ang(b) - ta;
  while (dt > Math.PI) dt -= 2 * Math.PI;
  while (dt < -Math.PI) dt += 2 * Math.PI;
  let mieux = null;
  for (const D of [dt, dt > 0 ? dt - 2 * Math.PI : dt + 2 * Math.PI]) for (const ecart of [0, 0.3, 0.6, 0.9, 1.2]) {
    const n = Math.max(8, Math.ceil((Math.abs(D) * (Math.max(ra, rb) + ecart) + Math.abs(rb - ra)) / ENV.pas)), pts = [];
    let ok = true, L = 0;
    for (let i = 0; i <= n; i++) {
      const k = i / n, r = ra + (rb - ra) * k + ecart * Math.sin(Math.PI * k), th = ta + D * k;
      const p = { x: pivot.x + r * Math.cos(th), z: pivot.z + r * Math.sin(th) };
      // le long d'une paroi : on garde sa distance à la roche
      p.x = Math.min(G.x1 - m, Math.max(G.x0 + m, p.x));
      p.z = Math.min(G.z1 - m, Math.max(G.z0 + m, p.z));
      // départ et arrivée exacts (déjà vérifiés)
      if (i === 0) Object.assign(p, a); else if (i === n) Object.assign(p, b);
      else if (dist(p, pivot) < Math.min(ENV.chemin, r) - 1e-9 || obstacle(p, ENV.corps, cadre, autres)) { ok = false; break; }
      if (pts.length) L += dist(p, pts[pts.length - 1]);
      pts.push(p);
    }
    if (ok && (!mieux || L < mieux.L)) mieux = { pts, L };
  }
  return mieux;
}

/** Durée de la marche (s) : à 1,3 m/s, de 1,5 à 9 s. */
export const dureeMarche = L => Math.min(ENV.tMax, Math.max(ENV.tMin, L / ENV.vitesse));

/** Avancée le long du chemin (0 à 1) au temps k (0 à 1) : on accélère sur 20 % du temps, on marche, on ralentit. */
export function avance(k) {
  const a = 0.2, vp = 1 / (1 - a); k = Math.max(0, Math.min(1, k));
  if (k < a) return vp * k * k / (2 * a);
  if (k > 1 - a) return 1 - vp * (1 - k) * (1 - k) / (2 * a);
  return vp * (k - a / 2);
}

/** Regard en marchant : vers un point qui glisse de ce qu'on regardait (v0) à ce que la place fait voir (v1).
 *  La machine reste devant les yeux, jamais la paroi. Retourne une direction unitaire { x, z }. */
export function regard(pos, v0, v1, s) {
  const x = v0.x + (v1.x - v0.x) * s - pos.x, z = v0.z + (v1.z - v0.z) * s - pos.z, n = Math.hypot(x, z) || 1;
  return { x: x / n, z: z / n };
}

/** Distance du trépied devant l'opérateur à l'avancée s : posé (avPoste) au départ et à l'arrivée, porté contre lui entre les deux. */
export const ecartPoste = s => ENV.avPoste - (ENV.avPoste - ENV.porte) * Math.sin(Math.PI * Math.max(0, Math.min(1, s)));

/** Mode DÉP. LENTE : jamais devant ni à côté de la machine. Permis seulement derrière, à pres au-delà du châssis.
 *  sens : 1 la machine avance (l'avant est -X, derrière = +X), -1 elle recule (derrière = -X). */
export const interditDeplacement = (local, gabarit, pres, sens = 1) => sens < 0 ? !(local.x < gabarit.x0 - pres) : !(local.x > gabarit.x1 + pres);

/** Pourquoi on ne peut pas partir maintenant : clé du message (i18n.js), ou null. 'ignore' : une marche est en cours.
 *  e : { marche, manettes, palette, levier, prise3D, roule, matBouge } */
export function refusMarche(e) {
  if (e.marche) return 'ignore';
  if (e.manettes || e.palette || e.prise3D) return 'dp_neutre';
  if (e.levier) return 'dp_levier';
  if (e.roule) return 'dp_roule';
  if (e.matBouge) return 'dp_bouge';
  return null;
}

/** Position le long du chemin, à la fraction s (0 à 1) de sa longueur : { x, z, tx, tz } (tangente unitaire). */
export function pointChemin(c, s) {
  const pts = c.pts, cible = Math.max(0, Math.min(1, s)) * c.L;
  let acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1], b = pts[i], l = dist(a, b);
    if (acc + l >= cible || i === pts.length - 1) {
      const k = l ? Math.min(1, Math.max(0, (cible - acc) / l)) : 1;
      return { x: a.x + (b.x - a.x) * k, z: a.z + (b.z - a.z) * k, tx: l ? (b.x - a.x) / l : 0, tz: l ? (b.z - a.z) / l : 0 };
    }
    acc += l;
  }
  const p = pts[pts.length - 1]; return { x: p.x, z: p.z, tx: 0, tz: 0 };
}
