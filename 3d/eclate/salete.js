/* Saleté légère du RodBot : une machine neuve qui travaille sous terre. Boue grise séchée dans les chenilles et au bas
 * du châssis, quelques éclaboussures au-dessus, poussière de roc sur les dessus. Jamais de rouille ; les plaques, les
 * voyants, les verres et la télécommande restent propres, donc lisibles.
 * Tout est calculé dans le shader : aucune image à télécharger. Chaque sommet bas garde sa hauteur au repos (aBas) :
 * la saleté suit la pièce quand une articulation bouge ou quand la vue s'éclate.
 */
import * as THREE from 'three';

const HAUT = 0.95;   // au-dessus de cette hauteur (m), seulement la poussière posée sur les dessus
/* Dose par matériau (kit.js) : 0 = propre. Ce qui se lit ou s'allume reste net. */
const PROPRE = /^(label|glass|amber|redLens|violet|screen|led|remote|btn|estop)/;
const DOSE = { chrome: 0.3, rubber: 1.05, textile: 0.6, hose: 0.6, yellow: 0.8, white: 0.8 };
const MONTE = { rubber: 0.14 };   // la boue monte plus haut dans les chenilles
export const doseDe = (mat) => {
  const cle = String((mat && (mat.userData.key || mat.name)) || '');
  return !mat || !mat.isMeshStandardMaterial || PROPRE.test(cle) || mat.transmission > 0 ? 0 : (DOSE[cle] ?? 1);
};

const PARS = /* glsl */`
varying float vBas;
varying vec3 vPiece;
uniform float uSale, uMonte;
float saH( vec3 p ) { p = fract( p * 0.3183099 + 0.1 ); p *= 17.0; return fract( p.x * p.y * p.z * ( p.x + p.y + p.z ) ); }
float saN( vec3 x ) {
  vec3 i = floor( x ), f = fract( x ); f = f * f * ( 3.0 - 2.0 * f );
  return mix( mix( mix( saH( i ), saH( i + vec3( 1, 0, 0 ) ), f.x ), mix( saH( i + vec3( 0, 1, 0 ) ), saH( i + vec3( 1, 1, 0 ) ), f.x ), f.y ),
              mix( mix( saH( i + vec3( 0, 0, 1 ) ), saH( i + vec3( 1, 0, 1 ) ), f.x ), mix( saH( i + vec3( 0, 1, 1 ) ), saH( i + vec3( 1, 1, 1 ) ), f.x ), f.y ), f.z );
}`;
const FRAG = /* glsl */`
float salete = 0.0;
{
  float dessus = clamp( normalize( ( vec4( normal, 0.0 ) * viewMatrix ).xyz ).y * 1.8 - 0.8, 0.0, 1.0 );
  if ( vBas > 0.0 || dessus > 0.0 ) {
    vec3 p = vPiece + 9.0;
    float n1 = saN( p * 4.3 ), n2 = saN( p * 15.0 ), n3 = saN( p * 47.0 ), n4 = saN( p * 130.0 );
    float grain = n2 * 0.42 + n3 * 0.33 + n4 * 0.25;
    // vBas : 1 au sol, 0 à 0,95 m. Boue : bord irrégulier, par plaques, la peinture se voit toujours entre elles.
    float boue = smoothstep( 0.62, 0.86, vBas + uMonte + ( n1 - 0.5 ) * 0.36 + ( n2 - 0.5 ) * 0.14 ) * smoothstep( 0.36, 0.54, grain );
    float gicle = smoothstep( 0.66, 0.74, grain ) * smoothstep( 0.25, 0.75, vBas );
    float s = clamp( max( boue * 0.86, gicle * 0.55 ) * uSale, 0.0, 0.92 );
    float d = clamp( ( dessus * smoothstep( 0.3, 0.8, n1 * 0.6 + grain * 0.4 ) * 0.42 + smoothstep( 0.15, 1.0, vBas ) * 0.2 ) * uSale, 0.0, 0.6 ) * ( 1.0 - s );
    diffuseColor.rgb = mix( diffuseColor.rgb, vec3( 0.235, 0.222, 0.2 ), d );
    diffuseColor.rgb = mix( diffuseColor.rgb, mix( vec3( 0.105, 0.097, 0.084 ), vec3( 0.25, 0.232, 0.203 ), n3 * 0.55 + n1 * 0.45 ), s );
    salete = s + d;
    roughnessFactor = mix( roughnessFactor, 1.0, salete );
    metalnessFactor *= 1.0 - salete;
  }
}`;

function habiller(mat, dose) {
  const monte = MONTE[mat.userData.key] || 0;
  mat.onBeforeCompile = (sh) => {
    sh.uniforms.uSale = { value: dose }; sh.uniforms.uMonte = { value: monte };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nattribute float aBas;\nvarying float vBas;\nvarying vec3 vPiece;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvBas = aBas; vPiece = position;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\n' + PARS)
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FRAG)
      // sous la boue, plus de vernis
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= 1.0 - salete;\n#endif');
  };
  mat.customProgramCacheKey = () => 'rodbot-salete';
  mat.needsUpdate = true;
}

/** Salit la machine au repos, posée au sol (y = 0). À appeler une fois, après buildModel.
 *  neufs : articles livrés à part (KIT_ITEMS), laissés sans boue. */
export function salir(root, neufs = []) {
  root.updateMatrixWorld(true);
  const faits = new Set(), box = new THREE.Box3(), propres = new Set(neufs);
  const neuf = (o) => { for (; o; o = o.parent) if (propres.has(o.userData.id)) return true; return false; };
  root.traverse((o) => {
    if (!o.isMesh) return;
    const dose = doseDe(o.material); if (!dose) return;
    const g = o.geometry, e = o.matrixWorld.elements;
    if (!g.boundingBox) g.computeBoundingBox();
    if (box.copy(g.boundingBox).applyMatrix4(o.matrixWorld).min.y < HAUT && !neuf(o)) {
      const p = g.attributes.position, a = new Uint8Array(p.count);
      for (let i = 0; i < a.length; i++) a[i] = 255 * Math.min(1, Math.max(0, 1 - (e[1] * p.getX(i) + e[5] * p.getY(i) + e[9] * p.getZ(i) + e[13]) / HAUT));
      g.setAttribute('aBas', new THREE.BufferAttribute(a, 1, true));
    }
    if (!faits.has(o.material)) { faits.add(o.material); habiller(o.material, dose); }
  });
  return faits.size;
}
/** Copie d'un matériau (surbrillance, transparence) : elle garde la saleté de l'original. */
export function copier(mat) {
  const c = mat.clone();
  c.onBeforeCompile = mat.onBeforeCompile; c.customProgramCacheKey = mat.customProgramCacheKey;
  return c;
}
