/* RodBot LP : charger le modèle 3D (3d/eclate) dans Node, sans navigateur.
 * Usage : import { charger } from './three-noeud.mjs'; const { THREE, buildModel, buildRig } = await charger();
 * - Les imports « three » et « three/addons/ » du modèle sont dirigés vers 3d/vendor/three (comme la carte
 *   d'importation des pages).
 * - Un faux « document » fournit des canvas vides : les textures dessinées (grain, étiquettes) n'ont pas de
 *   pixels ici. La géométrie, les matériaux et les articulations sont exacts.
 * Aucune dépendance : Node 22 ou plus récent.
 */
import { register } from 'node:module';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';

export const RACINE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const VENDOR = pathToFileURL(path.join(RACINE, '3d/vendor/three') + path.sep).href;

const crochets = `
const VENDOR = ${JSON.stringify(VENDOR)};
export async function resolve(specifier, context, next) {
  if (specifier === 'three') return { url: VENDOR + 'three.module.min.js', shortCircuit: true };
  if (specifier.startsWith('three/addons/')) return { url: VENDOR + 'addons/' + specifier.slice(13), shortCircuit: true };
  return next(specifier, context);
}
export async function load(url, context, next) {
  // les fichiers du site sont des modules ES (pas de "type": "module" dans package.json)
  if (url.startsWith('file:') && url.endsWith('.js') && !url.includes('/node_modules/')) return next(url, { ...context, format: 'module' });
  return next(url, context);
}`;
let pret = false;
function installer() {
  if (pret) return; pret = true;
  register('data:text/javascript,' + encodeURIComponent(crochets), import.meta.url);
  // faux canvas : tout appel de dessin est accepté et ne fait rien
  const contexte = () => new Proxy({}, {
    get(cible, cle) {
      if (cle in cible) return cible[cle];
      if (cle === 'createImageData' || cle === 'getImageData') return (w, h) => ({ width: w, height: h, data: new Uint8ClampedArray(4 * w * h) });
      if (cle === 'measureText') return (s) => ({ width: String(s).length * 8 });
      if (cle === 'createLinearGradient' || cle === 'createRadialGradient' || cle === 'createPattern') return () => ({ addColorStop() {} });
      return () => {};
    },
    set(cible, cle, v) { cible[cle] = v; return true; },
  });
  const faux = { createElement: (nom) => (nom === 'canvas' ? { width: 300, height: 150, style: {}, getContext: contexte, toDataURL: () => '', faux: true } : { style: {} }) };
  if (typeof globalThis.document === 'undefined') globalThis.document = faux;
}

export async function charger() {
  installer();
  const u = (rel) => pathToFileURL(path.join(RACINE, rel)).href;
  const THREE = await import('three');
  const { buildModel, KIT_ITEMS } = await import(u('3d/eclate/model.js'));
  const { buildRig } = await import(u('3d/eclate/rig.js'));
  return { THREE, buildModel, buildRig, KIT_ITEMS };
}
