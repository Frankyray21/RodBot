// Sons du simulateur : ambiance de la machine, synthétisée dans le navigateur (Web Audio). Aucun fichier son.
//
// Ce que l'on entend, et d'où cela vient :
//  - groupe hydraulique : le RodBot n'a pas de source d'énergie embarquée (manuel OM 10667, 1.1.3 et 11.1.2). Sa pompe,
//    à cylindrée variable et détection de charge, est sur la foreuse : le ronflement vient du côté de la foreuse et se
//    charge avec le débit demandé. Un arrêt d'urgence arrête aussi la foreuse (2.4, 6.3) : le groupe s'arrête ;
//  - bancs de valves, vérins de levage et de télescope, couronne à vis sans fin du pivotement, actionneurs de la pince
//    (manuel de pièces PM10654) : sifflement du fluide selon la vitesse, choc sourd à l'arrêt net ou en butée ;
//  - chenilles en caoutchouc : grondement, crampons, moteurs de translation ;
//  - pince : mâchoires, électroaimant, tiges d'acier (fréquences propres d'un tube de 5 po sur 6 pi) ;
//  - avertisseur sonore (klaxon, manuel 6.7) : le seul avertisseur que le manuel décrit. Le manuel de pièces le donne
//    comme le vibreur de la tour lumineuse TL50 (section 14, repère 24, « TL50 tower buzzer ») : une tonalité aiguë,
//    2,7 kHz à 0,5 kHz près selon la fiche du fabricant. Joué à 2,5 kHz, dans cette tolérance, un peu moins perçant ;
//  - foreuse voisine : rotation et avance de la tête ; galerie : ventilation lointaine, réverbération courte.
//
// Usage : const sons = creerSons(); sons.auPremierGeste(); puis, à chaque pas de logique, sons.maj(etat, dt),
// et sons.evt(nom, detail) pour les événements de la machine. Tout appel est sans effet si le son n'est pas disponible.
//
// etat = {
//   hyd       alimentation hydraulique du RodBot en marche (vrai ou faux)
//   groupe    groupe hydraulique de la foreuse en marche (faux pendant un arrêt d'urgence)
//   v         { slew, epaule, tele, poignet, rot, incl } : vitesses rapportées à leur maximum (-1 à 1)
//   mach      ouverture des mâchoires (0 = fermé, 1 = ouvert) ; tenue : vrai si une tige est dans la pince
//   verins    [4] course des stabilisateurs (1 = patin au sol)
//   chenilles { g, d } vitesse de chaque chenille (m/s)
//   klaxon    vrai tant que l'avertisseur est commandé
//   foreuse   { etat, s } état de la foreuse et position de sa tête le long du mât (m)
//   ecoute    { x, y, z, dx, dz } position de la caméra et sa droite (à l'horizontale)
//   pos       { machine, pince, foreuse, groupe } : positions [x, y, z] des sources
// }
//
// Le graphe se construit sur n'importe quel contexte : avec creerSons({ contexte: new OfflineAudioContext(...) }),
// maj, evt, volume et muet reçoivent l'instant voulu en dernier argument, et le rendu se fait hors ligne (essais,
// fichiers d'écoute).

const CLE = 'rodbot-sim-son';
const TEXTES = { fr: ['Couper le son', 'Remettre le son'], en: ['Mute the sound', 'Turn the sound on'] };
const V_CHENILLE = 0.42;        // vitesse lente des chenilles (m/s) : leur plein débit
const PAS_CRAMPON = 0.09;       // pas des crampons des chenilles (m)
const D_REF = 4.5;              // distance de référence (m) : de l'opérateur à la machine
const MAX_VOIX = 12;            // chocs joués en même temps, au plus
const COMPENSE = 0.6075;        // le limiteur du navigateur remonte les sons faibles de 1,646 : on le compense
const ART = ['slew', 'epaule', 'tele', 'poignet', 'rot', 'incl'];
const POIDS = [1, 1, 0.8, 0.55, 0.4, 0.4];   // masse en jeu à l'arrêt net de chaque articulation
// Fréquences propres d'une tige de forage (tube d'acier de 127 mm sur 1,83 m, libre) : flexion, traction, ovalisation.
const MODES_TIGE = [225, 621, 1217, 1393, 2011, 3003];
const ROTATION = { vissage: 5, serrage: 5, forage: 4, devisse: 5, r_visse: 5, r_tire: 2, r_casse: 5, r_lache: 5 };   // rotation de la tête de la foreuse (rad/s) ; r_ : remontée

const AC = typeof window !== 'undefined' ? (window.AudioContext || window.webkitAudioContext) : null;
const lim = (x, a, b) => (x < a ? a : x > b ? b : x);
const abs = Math.abs;

// Hasard reproductible : les mêmes tampons à chaque démarrage, et des rendus hors ligne qui se répètent.
function alea(graine) {
  let a = graine >>> 0;
  return () => { a = (a + 0x6D2B79F5) | 0; let x = Math.imul(a ^ (a >>> 15), 1 | a); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
}

// ---------- tampons générés une fois ----------
/** Raccorde la fin d'un bruit à son début : la boucle ne s'entend pas. Rend le tampon raccourci de n. */
function boucler(x, n) {
  const N = x.length - n, y = x.subarray(0, N);
  for (let i = 0; i < n; i++) { const k = i / n * Math.PI / 2; y[i] = x[i] * Math.sin(k) + x[N + i] * Math.cos(k); }
  return y;
}
function niveau(x, rms) {
  let s = 0, m = 0; for (let i = 0; i < x.length; i++) m += x[i]; m /= x.length;
  for (let i = 0; i < x.length; i++) { x[i] -= m; s += x[i] * x[i]; }
  const k = rms / Math.sqrt(s / x.length || 1); for (let i = 0; i < x.length; i++) x[i] *= k;
  return x;
}
function bruitBlanc(sr, duree, graine) {
  const x = new Float32Array(Math.round(sr * duree)), r = alea(graine);
  for (let i = 0; i < x.length; i++) x[i] = r() * 2 - 1;
  return niveau(x, 0.25);
}
/** Bruit rose (filtre de Paul Kellet), sans les très basses fréquences. */
function bruitRose(sr, duree, graine) {
  const n = Math.round(sr * 0.1), x = new Float32Array(Math.round(sr * duree) + n), r = alea(graine), a = 1 - Math.exp(-2 * Math.PI * 30 / sr);
  let b0 = 0, b1 = 0, b2 = 0, bas = 0;
  for (let i = 0; i < x.length; i++) {
    const w = r() * 2 - 1;
    b0 = 0.99765 * b0 + w * 0.0990460; b1 = 0.96300 * b1 + w * 0.2965164; b2 = 0.57000 * b2 + w * 1.0526913;
    const p = b0 + b1 + b2 + w * 0.1848; bas += a * (p - bas); x[i] = p - bas;
  }
  return niveau(boucler(x, n), 0.25);
}
/** Dérive lente et lisse, entre -1 et 1, périodique : lue très lentement, elle fait vivre les sons entretenus. */
function derive(n, graine) {
  const x = new Float32Array(n), r = alea(graine);
  for (let k = 1; k <= 14; k++) { const a = 1 / Math.sqrt(k), ph = r() * 2 * Math.PI, w = 2 * Math.PI * k / n; for (let i = 0; i < n; i++) x[i] += a * Math.sin(w * i + ph); }
  let m = 0; for (let i = 0; i < n; i++) m = Math.max(m, abs(x[i]));
  for (let i = 0; i < n; i++) x[i] /= m;
  return x;
}
/** Réponse impulsionnelle d'une galerie au rocher : premiers échos des parois, puis queue diffuse, plus courte dans l'aigu. */
function reponseGalerie(c) {
  const sr = c.sampleRate, n = Math.round(sr * 1.15), b = c.createBuffer(2, n, sr), n0 = Math.round(sr * 0.006), fin = Math.round(sr * 0.06);
  const a1 = 1 - Math.exp(-2 * Math.PI * 450 / sr), a2 = 1 - Math.exp(-2 * Math.PI * 2600 / sr);
  const kB = Math.exp(-6.908 / (1.05 * sr)), kM = Math.exp(-6.908 / (0.85 * sr)), kH = Math.exp(-6.908 / (0.4 * sr)), kMonte = Math.exp(-1 / (0.015 * sr));
  for (let ch = 0; ch < 2; ch++) {
    const y = b.getChannelData(ch), r = alea(71 + ch * 13);
    let l1 = 0, l2 = 0, eB = 1, eM = 1, eH = 1, monte = 1;
    for (let i = n0; i < n; i++) {
      const w = r() * 2 - 1; l1 += a1 * (w - l1); l2 += a2 * (w - l2); monte *= kMonte;
      y[i] = (l1 * 2.2 * eB + (l2 - l1) * eM + (w - l2) * 0.45 * eH) * (1 - monte);
      eB *= kB; eM *= kM; eH *= kH;
    }
    for (let k = 0; k < 7; k++) { const i = Math.round(sr * (0.008 + 0.045 * r())), a = (0.9 - 0.09 * k) * (r() < 0.5 ? -1.6 : 1.6); y[i] += a; y[i + 1] += a * 0.55; y[i + 2] += a * 0.15; }
    let e = 0;
    for (let i = 0; i < n; i++) { if (i >= n - fin) y[i] *= 0.5 - 0.5 * Math.cos(Math.PI * (n - 1 - i) / fin); e += y[i] * y[i]; }
    const k = 1 / Math.sqrt(e); for (let i = 0; i < n; i++) y[i] *= k;     // énergie unité : le niveau se règle à l'envoi
  }
  return b;
}
/** Choc : des résonateurs à deux pôles excités par une courte salve de bruit, plus un coup sourd.
 *  o = { graine, duree, contact (s), coupure (Hz), clic, modes: [[fréquence, durée de résonance à -60 dB, niveau]], coup: [f0, f1, durée, niveau] } */
function choc(sr, o) {
  const n = Math.round(o.duree * sr), y = new Float32Array(n), tmp = new Float32Array(n), r = alea(o.graine);
  const ne = Math.max(3, Math.round(o.contact * sr)), x = new Float32Array(ne), a = 1 - Math.exp(-2 * Math.PI * o.coupure / sr);
  let lp = 0, m = 0;
  for (let i = 0; i < ne; i++) { lp += a * (r() * 2 - 1 - lp); x[i] = lp * Math.sin(Math.PI * (i + 0.5) / ne) ** 2; m = Math.max(m, abs(x[i])); }
  for (let i = 0; i < ne; i++) { x[i] /= m; y[i] += x[i] * (o.clic || 0); }
  for (const [f, t60, niv] of o.modes) {
    if (f > sr * 0.45) continue;
    const k = Math.exp(-6.908 / (t60 * sr)), c1 = 2 * k * Math.cos(2 * Math.PI * f / sr), c2 = k * k;
    let y1 = 0, y2 = 0, cr = 0;
    for (let i = 0; i < n; i++) { const v = (i < ne ? x[i] : 0) + c1 * y1 - c2 * y2; y2 = y1; y1 = v; tmp[i] = v; if (abs(v) > cr) cr = abs(v); }
    const g = niv / cr; for (let i = 0; i < n; i++) y[i] += g * tmp[i];
  }
  if (o.coup) {
    // coup sourd : une sinusoïde qui descend et s'éteint (la masse qui encaisse)
    const [f0, f1, t60, niv] = o.coup, k = Math.exp(-6.908 / (t60 * sr)), kf = Math.exp(-1 / (0.03 * sr)), na = Math.round(sr * 0.004);
    let ph = 0, e = niv, df = f0 - f1;
    for (let i = 0; i < n; i++) { ph += 2 * Math.PI * (f1 + df) / sr; df *= kf; y[i] += e * Math.sin(ph) * (i < na ? i / na : 1); e *= k; }
  }
  return finir(y, sr, 0.9);
}
/** Souffle d'huile : bruit filtré dont la bande glisse de f0 à f1. Purge (coupure de l'alimentation) ou mise en pression. */
function souffle(sr, o) {
  const n = Math.round(o.duree * sr), y = new Float32Array(n), r = alea(o.graine), q = 1 / o.q, a = 1 - Math.exp(-2 * Math.PI * 2400 / sr);
  let bas = 0, bande = 0, l1 = 0, l2 = 0;
  for (let i = 0; i < n; i++) {
    const s = i / sr, f = 2 * Math.sin(Math.PI * (o.f0 + (o.f1 - o.f0) * Math.min(1, s / o.glisse)) / sr);
    bas += f * bande; const haut = (r() * 2 - 1) - bas - q * bande; bande += f * haut;
    l1 += a * (bande - l1); l2 += a * (l1 - l2);     // passe-bas à 2,4 kHz : un souffle, pas un sifflement
    y[i] = l2 * (1 - Math.exp(-s / o.montee)) * Math.exp(-6.908 * Math.max(0, s - o.tenue) / o.chute);
  }
  return finir(y, sr, 0.9);
}
/** Finit un son court : départ à zéro, fondu des 10 dernières millisecondes, composante continue retirée, crête fixée. */
function finir(y, sr, crete) {
  const n = y.length, nf = Math.min(n >> 1, Math.round(sr * 0.01));
  let m = 0, c = 0, bas = 0; const a = 1 - Math.exp(-2 * Math.PI * 25 / sr);
  for (let i = 0; i < n; i++) { bas += a * (y[i] - bas); y[i] -= bas; }
  for (let i = 0; i < nf; i++) y[n - 1 - i] *= 0.5 - 0.5 * Math.cos(Math.PI * i / nf);
  y[0] = 0;
  for (let i = 0; i < n; i++) { c = abs(y[i]); if (c > m) m = c; }
  for (let i = 0; i < n; i++) y[i] *= crete / (m || 1);
  return y;
}
/** Modes d'une tige : désaccord et niveaux un peu différents d'une tige à l'autre. durees et niveaux : par mode. */
function tige(r, durees, niveaux, accord = 1, k = 1) {
  return MODES_TIGE.map((f, i) => [f * accord * (0.985 + 0.03 * r()), durees[i] * (0.8 + 0.4 * r()), niveaux[i] * k * (0.6 + 0.8 * r())]);
}
const D_COURT = [0.26, 0.24, 0.2, 0.15, 0.13, 0.09], D_LONG = [0.5, 0.45, 0.36, 0.26, 0.22, 0.15], N_TIGE = [0.3, 0.55, 0.6, 0.35, 0.4, 0.22];
// Recettes des sons courts. Chacune est construite à son premier usage, puis gardée.
const RECETTES = {
  // arrêt net ou butée d'une grosse articulation (pivotement, levage, télescope), chenille stoppée, patin au sol
  sourdGrave: sr => choc(sr, { graine: 1, duree: 0.42, contact: 0.006, coupure: 900, clic: 0.15, coup: [120, 58, 0.18, 0.4],
    modes: [[92, 0.16, 0.35], [148, 0.14, 0.45], [236, 0.11, 0.45], [352, 0.09, 0.55], [540, 0.06, 0.5], [810, 0.05, 0.35], [1180, 0.035, 0.2]] }),
  // arrêt net d'un actionneur de la pince, mâchoires en bout de course
  sourdLeger: sr => choc(sr, { graine: 2, duree: 0.3, contact: 0.003, coupure: 1400, clic: 0.2, coup: [180, 110, 0.09, 0.35],
    modes: [[170, 0.09, 0.5], [265, 0.08, 0.5], [430, 0.07, 0.4], [690, 0.05, 0.35], [1040, 0.04, 0.25], [1500, 0.03, 0.12]] }),
  // mâchoires qui serrent une tige : choc métallique sourd, la tige est tenue et sonne peu
  machoires: sr => choc(sr, { graine: 3, duree: 0.42, contact: 0.003, coupure: 2200, clic: 0.2, coup: [110, 70, 0.1, 0.25],
    modes: [[180, 0.1, 0.35], [310, 0.09, 0.5], [540, 0.08, 0.55], [621, 0.12, 0.45], [870, 0.06, 0.4], [1217, 0.09, 0.3], [1650, 0.05, 0.2], [2011, 0.06, 0.12]] }),
  // électroaimant qui colle une tige sur ses sabots : claquement net, la tige sonne un peu
  aimant: sr => { const r = alea(40); return choc(sr, { graine: 4, duree: 0.46, contact: 0.0008, coupure: 6000, clic: 0.5, coup: [130, 85, 0.06, 0.35],
    modes: [...tige(r, [0.2, 0.2, 0.16, 0.12, 0.1, 0.07], [0.2, 0.4, 0.5, 0.3, 0.3, 0.2]), [1750, 0.04, 0.3], [2600, 0.03, 0.25], [3900, 0.02, 0.12]] }); },
  // tige relâchée : petit tic du métal qui se sépare
  tic: sr => choc(sr, { graine: 5, duree: 0.16, contact: 0.0006, coupure: 5000, clic: 0.4,
    modes: [[621, 0.06, 0.25], [1217, 0.06, 0.35], [2011, 0.05, 0.3], [3003, 0.04, 0.2]] }),
  // tige tombée au sol (roche, boue) : coup lourd, la tige sonne ; sur l'acier de la machine ou sur d'autres tiges : plus clair
  chuteSol: sr => { const r = alea(60); return choc(sr, { graine: 6, duree: 1.0, contact: 0.03, coupure: 1800, clic: 0.55, coup: [95, 48, 0.25, 1],
    modes: tige(r, D_LONG, [0.5, 0.7, 0.6, 0.35, 0.35, 0.2]) }); },
  chuteAcier: sr => { const r = alea(61); return choc(sr, { graine: 7, duree: 1.0, contact: 0.0015, coupure: 5000, clic: 0.5, coup: [120, 60, 0.2, 0.8],
    modes: [...tige(r, D_LONG, [0.5, 0.7, 0.6, 0.35, 0.35, 0.2]), ...tige(r, D_LONG, N_TIGE, 1.04, 0.5),
      [310, 0.3, 0.4], [455, 0.26, 0.35], [730, 0.2, 0.3], [1090, 0.16, 0.22], [1630, 0.12, 0.15], [2450, 0.08, 0.1]] }); },
  // coupure de l'alimentation hydraulique (purge) et mise en pression
  purge: sr => souffle(sr, { graine: 8, duree: 0.7, f0: 2300, f1: 700, glisse: 0.35, q: 1.3, montee: 0.006, tenue: 0.03, chute: 0.55 }),
  pression: sr => souffle(sr, { graine: 9, duree: 0.5, f0: 500, f1: 1500, glisse: 0.25, q: 1.6, montee: 0.07, tenue: 0.2, chute: 0.28 }),
};
// tige qui touche le bac ou une autre tige : tintement d'acier court (trois variantes)
for (let i = 0; i < 3; i++) RECETTES['tinte' + i] = sr => { const r = alea(50 + i); return choc(sr, { graine: 20 + i, duree: 0.7, contact: 0.0012, coupure: 4500, clic: 0.25, coup: [150, 95, 0.07, 0.25],
  modes: [...tige(r, D_COURT, N_TIGE), ...tige(r, D_COURT, N_TIGE, 1.035, 0.5)] }); };
// crampon d'une chenille en caoutchouc qui passe sous le galet : battement mat (trois variantes)
for (let i = 0; i < 3; i++) RECETTES['crampon' + i] = sr => { const v = 0.9 + 0.1 * i; return choc(sr, { graine: 30 + i, duree: 0.17, contact: 0.008, coupure: 900, clic: 0.5, coup: [100 * v, 60 * v, 0.06, 0.5],
  modes: [[95 * v, 0.07, 0.6], [210 * v, 0.06, 0.4], [430 * v, 0.04, 0.25], [1350 * v, 0.025, 0.1]] }); };

function banque(c) {
  const sr = c.sampleRate, cache = {};
  const tampon = x => { const b = c.createBuffer(1, x.length, sr); b.getChannelData(0).set(x); return b; };
  return {
    blanc: tampon(bruitBlanc(sr, 2, 11)), rose: tampon(bruitRose(sr, 5, 12)), derive: tampon(derive(8192, 13)), galerie: reponseGalerie(c),
    choc: nom => cache[nom] || (cache[nom] = tampon(RECETTES[nom](sr))),
  };
}
/** Écrêteur doux : droit jusqu'à 0,6, puis arrondi. La sortie ne dépasse jamais 0,85. */
function courbeDouce() {
  const n = 2049, y = new Float32Array(n), A = 0.6, L = 0.88;
  for (let i = 0; i < n; i++) { const x = i / (n - 1) * 2 - 1, a = abs(x); y[i] = Math.sign(x) * (a <= A ? a : A + (L - A) * Math.tanh((a - A) / (L - A))); }
  return y;
}

/**
 * Crée les sons du simulateur. options : { contexte } pour un rendu hors ligne ; { klaxon: 'corne' } pour un klaxon de
 * véhicule à la place de l'avertisseur de la tour lumineuse ; pour les essais, { ambiance: 0 } coupe le fond de galerie
 * et { isoler: ['groupe'] } ne garde que les sources nommées (machine, pince, foreuse, groupe).
 */
export function creerSons(options = {}) {
  const horsLigne = !!options.contexte;   // contexte fourni : ni minuterie, ni écouteur, ni mémoire
  const hasard = alea(2024);
  let ctx = null, G = null, volume = 0.8, muet = false, boutonEl = null;
  let endormi = false, enPause = false, frais = true, tMaj = 0, image = 0, tEndormi = 0, tCont = -1, tEcoute = -1, minuterie = 0, enPanne = false;
  let voix = [], nJoues = 0;
  const prec = { v: [0, 0, 0, 0, 0, 0], tm: [0, 0, 0, 0, 0, 0], mach: 1, verins: [0, 0, 0, 0], g: 0, d: 0, hyd: false, foreuse: '', s: 0 };
  const cur = { vm: 0, vs: 0, vt: 0 };
  const tChoc = {}, parcours = { g: 0, d: PAS_CRAMPON / 2 };

  if (!horsLigne) {
    try { const m = JSON.parse(localStorage.getItem(CLE) || '{}'); if (typeof m.v === 'number') volume = lim(m.v, 0, 1); muet = !!m.muet; } catch (e) {}
  }
  const garder = () => { if (horsLigne) return; try { localStorage.setItem(CLE, JSON.stringify({ v: volume, muet })); } catch (e) {} };
  // Une panne du son ne doit jamais arrêter la simulation : on la signale une fois, puis le son se tait (bouton caché).
  const sur = f => (...a) => { if (enPanne) return undefined; try { return f(...a); } catch (e) { enPanne = true; try { console.warn('Son coupé :', e); if (boutonEl) boutonEl.hidden = true; arreter(); } catch (e2) {} return undefined; } };

  // Consigne d'un paramètre : fondu exponentiel, et rien n'est envoyé si la valeur ne change pas (sauf le retour à zéro).
  const P = p => ({ p, v: p.value });
  const vers = (q, v, t, tau, eps = 0.002) => { if (abs(v - q.v) <= eps && (v !== 0 || q.v === 0)) return; q.v = v; q.p.setTargetAtTime(v, t, tau); };

  // ---------- graphe ----------
  function construire() {
    const c = ctx, T = banque(c);
    const g = (v = 0) => { const n = c.createGain(); n.gain.value = v; return n; };
    const bq = (type, f, q = 0.707) => { const n = c.createBiquadFilter(); n.type = type; n.frequency.value = f; n.Q.value = q; return n; };
    const boucle = (buf, decal = 0, taux = 1) => { const s = c.createBufferSource(); s.buffer = buf; s.loop = true; s.playbackRate.value = taux; s.start(0, decal); return s; };
    const onde = (amp, graine) => { const r = alea(graine), re = new Float32Array(amp.length + 1), im = new Float32Array(amp.length + 1); amp.forEach((a, i) => { const ph = r() * 2 * Math.PI; re[i + 1] = a * Math.cos(ph); im[i + 1] = a * Math.sin(ph); }); return c.createPeriodicWave(re, im); };
    const osc = (w, f) => { const o = c.createOscillator(); if (typeof w === 'string') o.type = w; else o.setPeriodicWave(w); o.frequency.value = f; o.start(0); return o; };
    const chaine = (...n) => { for (let i = 1; i < n.length; i++) n[i - 1].connect(n[i]); return n[n.length - 1]; };

    // sortie : volume, limiteur, écrêteur doux de sécurité
    const mix = g(1), vol = g(0), comp = c.createDynamicsCompressor(), doux = c.createWaveShaper();
    comp.threshold.value = -10; comp.knee.value = 6; comp.ratio.value = 12; comp.attack.value = 0.003; comp.release.value = 0.15;
    doux.curve = courbeDouce();
    chaine(mix, vol, comp, g(COMPENSE), doux, c.destination);
    // réverbération de la galerie
    const conv = c.createConvolver(); conv.normalize = false; conv.buffer = T.galerie;
    const versGalerie = g(1); chaine(versGalerie, conv, mix);
    // une source par endroit : atténuation avec la distance, gauche ou droite, part envoyée à la galerie.
    // sec : entrée sans galerie, pour un son tenu d'une seule note (la galerie le déporterait d'un côté).
    const bus = envoi => {
      const entree = g(1), dist = g(1), pan = c.createStereoPanner ? c.createStereoPanner() : null;
      chaine(entree, dist, pan || mix); if (pan) pan.connect(mix);
      chaine(entree, g(envoi), versGalerie);
      return { entree, sec: dist, dist: P(dist.gain), pan: pan ? P(pan.pan) : null };
    };
    const B = { machine: bus(0.22), pince: bus(0.28), foreuse: bus(0.4), groupe: bus(0.06) };   // groupe : son tenu et grave, peu de galerie (sa queue grave le déporterait d'un côté)
    if (options.isoler) for (const k in B) if (!options.isoler.includes(k)) B[k].entree.gain.value = 0;   // essais : une source seule
    // dérives lentes : hauteur des machines tournantes, souffle des valves
    const lente = boucle(T.derive, 0, 8192 / (c.sampleRate * 37)), vive = boucle(T.derive, 3000, 8192 / (c.sampleRate * 2.3));
    const flotte = (param, cents) => chaine(vive, g(cents)).connect(param);
    const W_RONRON = onde([1, 0.7, 0.55, 0.35, 0.3, 0.2, 0.18, 0.1, 0.08, 0.05, 0.04, 0.03], 5);

    // fond de galerie : ventilation lointaine, sans direction
    chaine(boucle(T.rose, 0.5, 0.8), bq('lowpass', 420, 0.5), g(0.085 * (options.ambiance === undefined ? 1 : options.ambiance)), mix);

    // groupe hydraulique de la foreuse : moteur électrique (120 Hz), pompe à 9 pistons (265,5 Hz), ventilateur
    const oPompe = osc(onde([1, 0.62, 0.48, 0.36, 0.3, 0.22, 0.18, 0.13, 0.1, 0.08], 1), 265.5), oMoteur = osc(onde([1, 0.45, 0.2, 0.12, 0.05], 2), 120);
    const fPompe = bq('lowpass', 520, 0.8), gPompe = g(0), gMoteur = g(0), gVent = g(0), gArbre = g(0);
    chaine(oPompe, fPompe, gPompe, B.groupe.entree); chaine(oMoteur, gMoteur, B.groupe.entree);
    chaine(osc('sine', 29.5), gArbre).connect(gPompe.gain);                    // battement à la vitesse de l'arbre
    chaine(boucle(T.rose, 1.2), bq('bandpass', 620, 0.6), gVent, B.groupe.entree);
    chaine(lente, g(9)).connect(oPompe.detune); chaine(lente, g(4)).connect(oMoteur.detune);

    // flèche : fluide dans les valves et les vérins (souffle large et sifflement), patins du télescope, moteur du pivotement
    const bFleche = boucle(T.blanc), gFleche = g(0), fF1 = bq('bandpass', 520, 1.1), fF2 = bq('bandpass', 1250, 4), gF2 = g(0.3), gVie = g(1);
    chaine(bFleche, fF1, gVie); chaine(bFleche, fF2, gF2, gVie); chaine(gVie, gFleche, B.machine.entree);
    chaine(vive, g(0.22)).connect(gVie.gain);
    const gPatins = g(0); chaine(boucle(T.rose, 2.6, 1.1), bq('bandpass', 330, 1.5), gPatins, B.machine.entree);
    const oPivot = osc(W_RONRON, 80), gPivot = g(0); chaine(oPivot, bq('lowpass', 700), gPivot, B.machine.entree); flotte(oPivot.detune, 14);

    // pince : poignet, rotation, inclinaison, mâchoires (petits actionneurs : souffle plus fin), moteur de rotation
    const gPince = g(0), fP1 = bq('bandpass', 950, 1.4); chaine(boucle(T.blanc, 0.9, 1.07), fP1, gPince, B.pince.entree);
    const oRot = osc(W_RONRON, 120), gRot = g(0); chaine(oRot, bq('lowpass', 900), gRot, B.pince.entree); flotte(oRot.detune, 14);

    // chenilles : grondement du roulement, moteurs de translation (les crampons sont joués un à un)
    const gRoule = g(0), gSol = g(1), bRoule = boucle(T.rose, 2.1, 0.9);
    chaine(bRoule, bq('lowpass', 240, 0.6), gSol); chaine(bRoule, bq('bandpass', 560, 0.8), g(0.7), gSol); chaine(gSol, gRoule, B.machine.entree);
    chaine(vive, g(0.35)).connect(gSol.gain);
    const fTrans = bq('lowpass', 1100), chen = ['g', 'd'].map((k, i) => { const o = osc(W_RONRON, 70), gg = g(0); chaine(o, gg, fTrans); flotte(o.detune, 10 + 6 * i); return { f: P(o.frequency), g: P(gg.gain) }; });
    fTrans.connect(B.machine.entree);

    // avertisseur sonore : avertisseur de la tour lumineuse TL50 (tonalité aiguë), ou klaxon de véhicule (option)
    const corne = options.klaxon === 'corne';
    const oK = osc(corne ? onde([1, 0.85, 0.9, 0.7, 0.75, 0.55, 0.5, 0.36, 0.3, 0.2, 0.14, 0.1], 7) : onde([1, 0.1, 0.035], 7), corne ? 420 : 2500), gK = g(0);
    chaine(oK, bq('lowpass', corne ? 3800 : 5200), gK, B.machine.sec); chaine(gK, g(0.05), versGalerie);

    // foreuse : rotation de la tête, avance du chariot, forage dans le roc
    const oTete = osc(W_RONRON, 150), gTete = g(0); chaine(oTete, bq('lowpass', 850), gTete, B.foreuse.entree); flotte(oTete.detune, 12);
    const bAv = boucle(T.blanc, 0.4, 0.93), gAv = g(0); chaine(bAv, bq('bandpass', 900, 1.2), gAv, B.foreuse.entree); chaine(boucle(T.rose, 3.9, 1.2), bq('bandpass', 260, 2), g(1.6), gAv);
    const bRoc = boucle(T.rose, 3.3, 1.1), gRoc = g(0), gBroie = g(0.5);
    chaine(bRoc, bq('lowpass', 480, 0.7), gRoc, B.foreuse.entree); chaine(bRoc, bq('bandpass', 1250, 0.9), gBroie, gRoc); chaine(vive, g(0.3)).connect(gBroie.gain);

    return {
      T, vol: P(vol.gain), bus: B, K_KLAXON: corne ? 0.2 : 0.12,
      detPompe: P(oPompe.detune), detMoteur: P(oMoteur.detune), fPompe: P(fPompe.frequency), gPompe: P(gPompe.gain), gMoteur: P(gMoteur.gain), gVent: P(gVent.gain), gArbre: P(gArbre.gain),
      gFleche: P(gFleche.gain), fF1: P(fF1.frequency), fF2: P(fF2.frequency), gF2: P(gF2.gain), gPatins: P(gPatins.gain), fPivot: P(oPivot.frequency), gPivot: P(gPivot.gain),
      gPince: P(gPince.gain), fP1: P(fP1.frequency), fRot: P(oRot.frequency), gRot: P(gRot.gain),
      gRoule: P(gRoule.gain), chen, gK: P(gK.gain),
      fTete: P(oTete.frequency), gTete: P(gTete.gain), gAv: P(gAv.gain), gRoc: P(gRoc.gain),
    };
  }

  // ---------- sons courts ----------
  /** Joue un son court sur un bus, à l'instant t. gain : crête voulue à la distance de référence. */
  function jouer(nom, bus, gain, t, taux = 1) {
    if (!horsLigne && ctx.state !== 'running') return;        // rien en file d'attente pendant que le contexte dort
    let n = 0; for (let i = 0; i < voix.length; i++) if (voix[i] > t) voix[n++] = voix[i]; voix.length = n;
    if (n >= MAX_VOIX) return;
    const buf = G.T.choc(nom), s = ctx.createBufferSource(), gg = ctx.createGain();
    s.buffer = buf; s.playbackRate.value = taux; gg.gain.value = gain / 0.9;
    s.connect(gg); gg.connect(G.bus[bus].entree);
    s.onended = () => { s.disconnect(); gg.disconnect(); };
    s.start(t); voix.push(t + buf.duration / taux); nJoues++;
  }
  const varie = () => 0.94 + 0.12 * hasard();
  const tinte = () => 'tinte' + Math.floor(hasard() * 3);
  /** Un même son ne se répète pas trop vite (essais accélérés, événements en rafale). */
  const pasTropTot = (cle, t, delai) => { if (t - (tChoc[cle] === undefined ? -9 : tChoc[cle]) < delai) return false; tChoc[cle] = t; return true; };

  function evt(nom, d, quand) {
    if (!G || endormi) return;
    const t = quand != null ? quand : ctx.currentTime;
    switch (nom) {
      case 'saisie':   // l'aimant colle la tige (claquement net), ou les mâchoires la prennent
        if (d && d.par === 'pince') jouer('machoires', 'pince', 0.68, t, varie()); else jouer('aimant', 'pince', 0.64, t, varie());
        break;
      case 'serree': jouer('machoires', 'pince', 0.7, t, varie()); break;
      case 'relache': {
        const ou = typeof d === 'string' ? d : d && d.ou;
        if (ou === 'bac') jouer(tinte(), 'pince', 0.26, t, varie()); else jouer('tic', 'pince', 0.36, t, varie());
        break;
      }
      case 'pose': {   // tige tombée : la force du choc suit la hauteur de chute
        const h = (d && d.chute) || 0, f = lim(0.2 + 0.8 * Math.sqrt(h / 1.2), 0.2, 1), ou = d && d.ou;
        if (ou === 'bac' && h < 0.15) { jouer(tinte(), 'pince', 0.22 + 0.8 * h, t, varie()); break; }
        const son = ou === 'sol' ? 'chuteSol' : 'chuteAcier', r = ou === 'bac' ? 1.08 : 1;
        jouer(son, 'pince', 0.85 * f, t, r * varie());
        jouer(son, 'pince', 0.34 * f, t + 0.13 + 0.08 * hasard(), r * 1.07);      // l'autre bout touche à son tour
        jouer(tinte(), 'pince', 0.16 * f, t + 0.3 + 0.1 * hasard(), 1.05);
        break;
      }
      case 'contact':   // appui sur le bac ou sur une tige : tintement d'acier court
        if (pasTropTot('contact', t, 0.15)) jouer(tinte(), 'pince', d && d.quoi === 'c_griffes' ? 0.22 : 0.28, t, varie());
        break;
      case 'bloque':    // mâchoires arrêtées par les tiges voisines
        if (pasTropTot('bloque', t, 0.3)) { jouer('sourdLeger', 'pince', 0.47, t, varie()); jouer(tinte(), 'pince', 0.22, t + 0.01, 1.1); }
        break;
      case 'prise': jouer('machoires', 'foreuse', 0.42, t, 0.85); break;           // la broche est vissée dans la tige
      case 'arrachee': jouer(tinte(), 'foreuse', 0.4, t, 0.9); jouer('sourdLeger', 'foreuse', 0.35, t, 0.9); break;
    }
  }

  // ---------- état de la machine ----------
  function maj(e, dt, quand) {
    if (!G || !e) return;
    if (!horsLigne) {
      const now = performance.now();
      if (tMaj) image += 0.3 * (Math.min(now - tMaj, 4000) - image);     // durée moyenne d'une image (appareil lent : on attend plus)
      tMaj = now; if (endormi) { regler(); frais = true; } if (endormi) return;
    }
    const t = quand != null ? quand : ctx.currentTime;
    const v = e.v || {}, ch = e.chenilles || {}, ver = e.verins || [], fo = e.foreuse || {};
    const hyd = !!e.hyd, groupe = e.groupe !== false, mach = e.mach === undefined ? prec.mach : e.mach;
    const vg = abs(ch.g || 0), vd = abs(ch.d || 0), s = fo.s || 0;

    if (frais) {
      // premier pas, ou retour après une pause : on reprend l'état sans rien déclencher
      for (let i = 0; i < 6; i++) { prec.v[i] = abs(v[ART[i]] || 0); prec.tm[i] = 0; }
      for (let i = 0; i < 4; i++) prec.verins[i] = ver[i] || 0;
      Object.assign(prec, { mach, g: vg, d: vd, hyd, foreuse: fo.etat || '', s }); cur.vm = cur.vs = cur.vt = 0;
      frais = false;
    }
    // arrêt net d'une articulation (butée, obstacle) : choc sourd. Un arrêt normal décroît en plusieurs pas, sans choc.
    // Elle doit avoir roulé un moment : contre un obstacle, une articulation poussée repart et s'arrête à chaque pas.
    for (let i = 0; i < 6; i++) {
      const a = abs(v[ART[i]] || 0), p = prec.v[i], tm = prec.tm[i]; prec.v[i] = a; prec.tm[i] = a > 0.05 ? tm + dt : 0;
      if (p > 0.1 && a < 0.02 && tm > 0.15 && pasTropTot('a' + i, t, 0.25)) {
        if (i < 3) jouer('sourdGrave', 'machine', (0.27 + 0.62 * Math.min(1, p)) * POIDS[i], t, varie());
        else jouer('sourdLeger', 'pince', (0.2 + 0.37 * Math.min(1, p)) * POIDS[i] / 0.55, t, varie());
      }
    }
    // chenilles : arrêt net contre un obstacle, crampons au rythme du chemin parcouru
    for (const k of ['g', 'd']) {
      const a = k === 'g' ? vg : vd, p = prec[k]; prec[k] = a;
      if (p > 0.08 && a < 0.005 && pasTropTot('c' + k, t, 0.3)) jouer('sourdGrave', 'machine', 0.3 + 0.5 * p / V_CHENILLE, t, varie());
      if (dt > 0) parcours[k] += a * dt;
      if (parcours[k] >= PAS_CRAMPON) {
        parcours[k] %= PAS_CRAMPON;
        if (pasTropTot('p' + k, t, 0.1)) jouer('crampon' + Math.floor(hasard() * 3), 'machine', (0.06 + 0.1 * a / V_CHENILLE) * (0.8 + 0.4 * hasard()), t + 0.02, varie());
      }
    }
    if (dt > 1e-4) {
      // mâchoires et stabilisateurs : leur vitesse se lit sur leur course
      cur.vm = Math.min(1.2, abs(mach - prec.mach) / dt);
      let somme = 0;
      for (let i = 0; i < 4; i++) {
        const x = ver[i] || 0, p = prec.verins[i]; prec.verins[i] = x; somme += Math.min(1, abs(x - p) / dt * 4);
        if (p < 1 && x >= 1 && pasTropTot('s' + i, t, 0.3)) jouer('sourdGrave', 'machine', 0.22, t, 1.1 * varie());      // le patin touche le sol
        if (p > 0 && x <= 0 && pasTropTot('s' + i, t, 0.3)) jouer('sourdLeger', 'machine', 0.18, t, varie());            // vérin rentré à fond
      }
      cur.vs = somme; cur.vt = abs(s - prec.s) / dt; prec.s = s;
      // mâchoires en bout de course : ouvertes à fond, ou refermées sur le vide
      if (mach >= 0.999 && prec.mach < 0.999 && pasTropTot('m', t, 0.2)) jouer('sourdLeger', 'pince', 0.24, t, varie());
      if (mach <= 0.001 && prec.mach > 0.001 && !e.tenue && pasTropTot('m', t, 0.2)) jouer('machoires', 'pince', 0.3, t, 1.25 * varie());
      prec.mach = mach;
    }
    // alimentation hydraulique du RodBot : mise en pression, ou purge à la coupure (arrêt de sécurité, arrêt d'urgence)
    if (hyd !== prec.hyd) { prec.hyd = hyd; if (pasTropTot('h', t, 0.3)) jouer(hyd ? 'pression' : 'purge', 'machine', hyd ? 0.1 : 0.13, t); }
    // foreuse : épaulement de la tige vissée sur le train de tiges, puis déblocage de la broche
    const ef = fo.etat || '';
    if (ef !== prec.foreuse) {
      if (groupe && prec.foreuse === 'serrage' && ef === 'forage') jouer('machoires', 'foreuse', 0.4, t, 0.8);
      if (groupe && prec.foreuse === 'forage' && ef === 'devisse') jouer('tic', 'foreuse', 0.3, t, 0.8);
      // remontée : le joint de la tige du haut casse, puis la broche se débloque de la tige prise par le grappin
      if (groupe && prec.foreuse === 'r_tire' && ef === 'r_casse') jouer('machoires', 'foreuse', 0.45, t, 0.7);
      if (groupe && prec.foreuse === 'r_lache' && ef === 'r_attend') jouer('tic', 'foreuse', 0.3, t, 0.8);
      prec.foreuse = ef;
    }

    // consignes des sons entretenus : 40 fois par seconde au plus
    if (t - tCont < 0.022) return;
    tCont = t;
    const aS = abs(v.slew || 0), aE = abs(v.epaule || 0), aT = abs(v.tele || 0), aP = abs(v.poignet || 0), aR = abs(v.rot || 0), aI = abs(v.incl || 0);
    const rotTete = groupe ? (ROTATION[ef] || 0) : 0, avance = groupe ? Math.min(1, cur.vt / 0.6) : 0;
    // débit demandé à la pompe : descendre le mât en demande moins que le lever
    const qFleche = aS + aE * (v.epaule > 0 ? 1 : 0.6) + aT + 0.3 * cur.vs, qPince = 0.8 * aP + 0.6 * aR + 0.5 * aI + 0.7 * cur.vm;
    const debit = qFleche + 0.6 * qPince + 0.9 * (vg + vd) / V_CHENILLE;
    const charge = Math.min(1, (hyd ? 1 - Math.exp(-debit) : 0) + (rotTete ? 0.25 : 0) + 0.2 * avance);

    // groupe hydraulique : à l'arrêt il ralentit et se tait ; en charge il baisse un peu, la pompe devient plus riche et plus forte
    const nP = groupe ? 0.045 + (hyd ? 0.02 : 0) + 0.12 * charge : 0;
    vers(G.detPompe, groupe ? -45 * charge : -2400, t, groupe ? 0.3 : 0.75, 0.5); vers(G.detMoteur, groupe ? -45 * charge : -2400, t, groupe ? 0.3 : 0.75, 0.5);
    vers(G.fPompe, 520 + (hyd ? 180 : 0) + 1900 * Math.pow(charge, 0.8), t, 0.2, 4);
    vers(G.gPompe, nP, t, groupe ? 0.22 : 0.45); vers(G.gArbre, nP * (0.08 + 0.25 * charge), t, 0.3, 0.0005);
    vers(G.gMoteur, groupe ? 0.03 : 0, t, 0.45); vers(G.gVent, groupe ? 0.09 + 0.06 * charge : 0, t, 0.5);

    // flèche
    const h = Math.min(1.4, 0.8 * aS + aE + 0.9 * aT + 0.5 * cur.vs), h1 = Math.min(1, h);
    vers(G.gFleche, 0.34 * Math.pow(h, 0.9), t, 0.05); vers(G.fF1, 520 + 620 * Math.pow(h1, 0.6), t, 0.08, 4); vers(G.fF2, 1250 + 1100 * h1, t, 0.08, 6);
    vers(G.gF2, 0.3 + (v.epaule < 0 ? 0.5 * aE : 0), t, 0.1, 0.01);                 // en descente, la valve d'équilibrage siffle
    vers(G.gPatins, 0.2 * Math.pow(aT, 0.7), t, 0.06);
    vers(G.fPivot, 80 + 250 * aS, t, 0.06, 1); vers(G.gPivot, 0.035 * Math.pow(aS, 0.8), t, 0.06, 0.0005);
    // pince
    const h2 = Math.min(1.3, aP + 0.7 * aR + 0.6 * aI + 0.8 * cur.vm);
    vers(G.gPince, 0.2 * Math.pow(h2, 0.9), t, 0.05); vers(G.fP1, 950 + 1100 * Math.pow(Math.min(1, h2), 0.6), t, 0.08, 6);
    vers(G.fRot, 120 + 300 * aR, t, 0.06, 1); vers(G.gRot, 0.022 * Math.pow(aR, 0.8), t, 0.06, 0.0005);
    // chenilles
    const rg = vg / V_CHENILLE, rd = vd / V_CHENILLE;
    vers(G.gRoule, 0.42 * Math.pow((rg + rd) / 2, 0.8), t, 0.12);
    vers(G.chen[0].f, 70 + 330 * rg, t, 0.1, 1); vers(G.chen[0].g, 0.03 * Math.pow(rg, 0.6), t, 0.1, 0.0005);
    vers(G.chen[1].f, 74 + 345 * rd, t, 0.1, 1); vers(G.chen[1].g, 0.03 * Math.pow(rd, 0.6), t, 0.1, 0.0005);
    // avertisseur
    vers(G.gK, e.klaxon ? G.K_KLAXON : 0, t, e.klaxon ? 0.005 : 0.018, 0.0005);
    // foreuse
    vers(G.fTete, 34 * (rotTete || 4), t, 0.15, 1); vers(G.gTete, rotTete ? (ef === 'forage' ? 0.05 : 0.04) : 0, t, 0.15, 0.0005);
    vers(G.gAv, 0.16 * Math.pow(avance, 0.8), t, 0.1); vers(G.gRoc, rotTete && ef === 'forage' ? 0.5 : 0, t, 0.3);

    // position des sources par rapport à la caméra : dix fois par seconde
    if (t - tEcoute < 0.09) return;
    tEcoute = t;
    const ec = e.ecoute, pos = e.pos; if (!ec || !pos) return;
    for (const k in G.bus) {
      const b = G.bus[k], p = pos[k]; if (!p) continue;
      const dx = p[0] - ec.x, dy = p[1] - ec.y, dz = p[2] - ec.z, dh = Math.hypot(dx, dz), d = Math.hypot(dh, dy);
      vers(b.dist, lim(Math.pow(D_REF / Math.max(d, 0.5), 0.7), 0.4, 1.8), t, 0.1, 0.01);
      if (b.pan) vers(b.pan, lim((dx * ec.dx + dz * ec.dz) / Math.max(dh, 1.2) * 0.8, -0.8, 0.8), t, 0.1, 0.01);
    }
  }

  // ---------- marche, veille, volume ----------
  const cache = () => typeof document !== 'undefined' && document.hidden;
  /** Le son tourne-t-il ? Non s'il est coupé, en pause, si la page est cachée ou si la simulation ne tourne plus
   *  (plus de maj depuis une seconde, ou trois images sur un appareil très lent). */
  function regler() {
    if (!G || horsLigne) return;
    const veut = !muet && !enPause && !cache() && performance.now() - tMaj < Math.max(1000, 3 * image);
    if (veut && endormi) {
      endormi = false;
      const p = ctx.resume && ctx.resume(); if (p && p.catch) p.catch(() => {});
      fondu(0.08);
    } else if (!veut && !endormi) {
      endormi = true; tEndormi = performance.now(); fondu(0.03);
      vers(G.gK, 0, ctx.currentTime, 0.01, 0);    // un klaxon tenu ne repart pas au réveil : maj relira la commande
      setTimeout(suspendre, 220);
    } else if (!veut && ctx.state === 'running' && performance.now() - tEndormi > 220) suspendre();   // contexte né d'un geste pendant que le son est coupé ou la simulation arrêtée
  }
  /** Le contexte endormi ne calcule plus rien : aucun coût pour le processeur. */
  function suspendre() { if (endormi && ctx && ctx.state === 'running') { const p = ctx.suspend(); if (p && p.catch) p.catch(() => {}); } }
  function fondu(tau) { if (!G) return; const v = muet || endormi ? 0 : volume * volume; G.vol.v = v; G.vol.p.setTargetAtTime(v, ctx.currentTime, tau); }

  function demarrer() {
    if (G) return true;
    if (!ctx) { if (horsLigne) ctx = options.contexte; else { if (!AC) return false; ctx = new AC({ latencyHint: 'interactive' }); } }
    G = construire(); frais = true; endormi = false; voix = [];
    if (horsLigne) { G.vol.p.setValueAtTime(0, 0); G.vol.p.setTargetAtTime(volume * volume, 0, 0.03); G.vol.v = volume * volume; return true; }
    endormi = true;                                         // le premier maj le réveille
    document.addEventListener('visibilitychange', regler);
    minuterie = setInterval(regler, 200);
    // les sons courts se préparent un à un, sans bloquer l'affichage
    const noms = Object.keys(RECETTES), suite = () => { const n = noms.shift(); if (!n || !G) return; try { G.T.choc(n); } catch (e) {} setTimeout(suite, 30); };
    setTimeout(suite, 300);
    return true;
  }
  /** Les navigateurs n'autorisent le son qu'après un geste de l'utilisateur : on démarre au premier. Le contexte est
   *  relancé pendant le geste lui-même (Safari l'exige) ; s'il n'est pas voulu, regler l'endort aussitôt. */
  function geste() {
    if (ctx && ctx.state === 'running') return;
    if (!demarrer()) return;
    if (!muet && !enPause && ctx.state !== 'running') { const p = ctx.resume && ctx.resume(); if (p && p.catch) p.catch(() => {}); }
  }
  const GESTES = ['pointerdown', 'pointerup', 'touchend', 'keydown', 'click'];
  let ecoute = null;
  function auPremierGeste() {
    if (ecoute || horsLigne || !AC || typeof window === 'undefined') return;
    ecoute = sur(geste);
    for (const n of GESTES) window.addEventListener(n, ecoute, { capture: true, passive: true });
  }
  function arreter() {
    clearInterval(minuterie); minuterie = 0;
    if (typeof document !== 'undefined') document.removeEventListener('visibilitychange', regler);
    if (ecoute) { for (const n of GESTES) window.removeEventListener(n, ecoute, { capture: true }); ecoute = null; }
    const c = ctx; G = null; ctx = null;
    if (c && !horsLigne && c.close) { const p = c.close(); if (p && p.catch) p.catch(() => {}); }
  }

  // ---------- bouton muet ----------
  function majBouton() {
    if (!boutonEl) return;
    const tx = TEXTES[document.documentElement.lang === 'en' ? 'en' : 'fr'][muet ? 1 : 0];
    boutonEl.textContent = muet ? '🔇' : '🔊'; boutonEl.title = tx; boutonEl.setAttribute('aria-label', tx); boutonEl.setAttribute('aria-pressed', String(muet));
  }
  /** Branche le bouton muet de la barre : icône, libellé dans la langue de la page, clic. */
  function bouton(el) {
    if (!el) return;
    boutonEl = el; el.hidden = !AC;
    el.addEventListener('click', () => api.muet(!muet));
    if (typeof MutationObserver !== 'undefined') new MutationObserver(majBouton).observe(document.documentElement, { attributes: true, attributeFilter: ['lang'] });
    majBouton();
  }

  const api = {
    demarrer: sur(demarrer), auPremierGeste: sur(auPremierGeste), arreter: sur(arreter),
    maj: sur(maj), evt: sur(evt), bouton: sur(bouton),
    /** Volume général, de 0 à 1 (gardé en mémoire). Sans argument : rend le volume. */
    volume: sur(v => { if (v !== undefined) { volume = lim(+v || 0, 0, 1); garder(); fondu(0.05); } return volume; }),
    /** Coupe ou remet le son (gardé en mémoire). Sans argument : rend l'état. */
    muet: sur(b => { if (b !== undefined) { muet = !!b; garder(); majBouton(); if (G && !endormi) fondu(0.03); regler(); } return muet; }),
    /** Pause voulue (page en arrière-plan, affichage interrompu) : le son se tait jusqu'à pause(false). */
    pause: sur(b => { enPause = !!b; regler(); }),
    /** Pour les essais : état du contexte, sons courts en cours et joués, quelques consignes (klaxon, pompe, souffle de la flèche). */
    etat: () => ({ pret: !!G, contexte: ctx ? ctx.state : 'absent', endormi, muet, volume, voix: voix.length, joues: nJoues, panne: enPanne,
      consignes: G ? { klaxon: +G.gK.v.toFixed(3), pompe: +G.gPompe.v.toFixed(3), fleche: +G.gFleche.v.toFixed(3) } : null }),
  };
  return api;
}
