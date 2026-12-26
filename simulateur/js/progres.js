// Progression de l'apprenant : le meilleur résultat de chaque scénario, gardé sur l'appareil.
// Le menu des scénarios montre ce qui est réussi, ce qui reste, et le scénario à faire ensuite.
// Sur une tablette partagée, « Effacer mes résultats » repart de zéro pour le prochain opérateur.
// La première lecture reprend l'historique déjà gardé (rodbot-sim-resultats) : rien de ce qui a été joué n'est perdu.
// Module sans dépendance : les tests le chargent tel quel, avec un stockage simulé.
export const CLE = 'rodbot-sim-meilleurs';
export const HISTO = 'rodbot-sim-resultats';

// Stockage local, ou un stockage vide si le navigateur le refuse (navigation privée, appareil verrouillé).
const VIDE = { getItem: () => null, setItem() {}, removeItem() {} };
function stockage() { try { return window.localStorage || VIDE; } catch (e) { return VIDE; } }
const lireJSON = (s, k) => { try { return JSON.parse(s.getItem(k) || 'null'); } catch (e) { return null; } };

/** Ajoute un résultat au tableau m (modifié et rendu) : meilleure note, réussi une fois au moins, nombre d'essais.
    La note montrée avec ✅ est celle d'un essai réussi : 85 % « À reprendre » (conduites touchées, mât levé) ne la remplace pas. */
export function noter(m, id, score, reussi) {
  const a = m[id] || { score: 0, reussi: false, essais: 0 }, ok = !!reussi;
  const n = Math.max(0, Math.min(100, Math.round(Number(score) || 0)));
  m[id] = { score: ok === a.reussi ? Math.max(a.score, n) : ok ? n : a.score, reussi: a.reussi || ok, essais: a.essais + 1 };
  return m;
}

/** Meilleurs résultats des scénarios connus (ids). Une valeur abîmée dans le stockage ne bloque rien. */
export function lire(ids, s = stockage()) {
  const brut = lireJSON(s, CLE), m = {};
  if (brut && typeof brut === 'object' && !Array.isArray(brut)) {
    for (const id of ids) {
      const x = brut[id];
      if (!x || typeof x !== 'object') continue;
      m[id] = {
        score: Math.max(0, Math.min(100, Math.round(Number(x.score) || 0))),
        reussi: !!x.reussi,
        essais: Math.max(1, Math.round(Number(x.essais) || 1)),
      };
    }
    return m;
  }
  // première fois : on part de l'historique (le plus ancien d'abord)
  const h = lireJSON(s, HISTO);
  if (Array.isArray(h)) {
    for (const x of h.slice().reverse()) if (x && typeof x === 'object' && ids.includes(x.id)) noter(m, x.id, x.score, x.reussi);
  }
  return m;
}

/** Garde un résultat. À appeler avant d'ajouter ce résultat à l'historique (sinon la reprise le compterait deux fois). */
export function garder(id, score, reussi, ids, s = stockage()) {
  if (!ids.includes(id)) return null;
  const m = noter(lire(ids, s), id, score, reussi);
  try { s.setItem(CLE, JSON.stringify(m)); } catch (e) {}
  return m;
}

/** Efface la progression et l'historique (nouvel opérateur sur le même appareil). */
export function effacer(s = stockage()) {
  try { s.removeItem(CLE); s.removeItem(HISTO); } catch (e) {}
}

// ---- Tablette partagée : à qui sont ces résultats ? ----
// Le nom et le numéro d'employé sont ceux de la formation (app.js), sur le même appareil : lus ici, jamais modifiés.
export const QUI = 'rodbot-sim-qui';
export const VEILLE = 30 * 60 * 1000;   // comme la formation : 30 min sans toucher, et on redemande qui est là
const personne = s => { const f = lireJSON(s, 'rodbot_formation_v3') || {}; return { nom: String(f.name || '').trim().toLowerCase(), id: String(f.attEmpId || '') }; };

/** Vrai si une autre personne a pu prendre l'appareil : le nom a changé dans la formation, ou rien n'a été touché depuis 30 min.
    touche : dernier toucher connu de la page (ms), s'il y en a un. */
export function autrePersonne(touche = 0, s = stockage(), maintenant = Date.now()) {
  const avant = lireJSON(s, QUI) || {}, ici = personne(s);
  // un nom corrigé, ou confirmé par le registre, reste la même personne ; quelqu'un qui donne son nom après avoir joué aussi
  if ((avant.nom || avant.id) && avant.nom !== ici.nom && !(avant.id && avant.id === ici.id)) return true;
  const t = Math.max(touche, Number(avant.t) || 0, Number(s.getItem('rodbot_activite_v1')) || 0);
  return Math.abs(maintenant - t) >= VEILLE;
}

/** Note qui joue, et quand. */
export function noterPersonne(s = stockage(), maintenant = Date.now()) {
  try { s.setItem(QUI, JSON.stringify({ ...personne(s), t: maintenant })); } catch (e) {}
}

// Ordre conseillé : les vérifications du début de quart (s10) juste après la mise en marche (s1), avant toute tige
// (manuel français, p. 20 et 72). Le menu, lui, garde l'ordre des numéros.
const conseille = ids => ids.includes('s1') && ids.includes('s10') ? ['s1', 's10', ...ids.filter(id => id !== 's1' && id !== 's10')] : ids;

/** Nombre de scénarios réussis, sur combien, et le premier qui reste à réussir (dans l'ordre conseillé). */
export function bilan(m, ids) {
  const reussis = ids.filter(id => m[id] && m[id].reussi).length;
  return { reussis, total: ids.length, suivant: conseille(ids).find(id => !(m[id] && m[id].reussi)) || null };
}
