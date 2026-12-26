// Travailleur (personnage réaliste du projet DD) : recentré, debout au repos, marche sur place.
// Le fichier d'origine place le personnage loin de l'origine et sa marche avance toute seule en
// portant une charge. Ici on en tire un cycle de marche sur place, bras détendus, face à +Z.
import * as THREE from 'three';

const CYCLE = [2.733, 3.867];   // un cycle complet dans « Marche_portee » (le pied gauche repasse devant le droit)
const IPS = 60;
const HAUT = new THREE.Vector3(0, 1, 0);
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _q = new THREE.Quaternion(), _p = new THREE.Quaternion(), _d = new THREE.Quaternion();

export class Travailleur {
  constructor(gltf, scene) {
    const corps = gltf.scene;
    this.racine = new THREE.Group(); this.racine.name = 'Travailleur';
    this.racine.add(corps); scene.add(this.racine);
    corps.traverse(o => { if (o.isMesh) { o.castShadow = true; o.frustumCulled = false; } });
    const os = {}; corps.traverse(o => { if (o.isBone) os[o.name] = o; });
    this.os = os;
    this.mixer = new THREE.AnimationMixer(corps);
    const clip = n => gltf.animations.find(c => c.name === n);
    // Repos : première image de « Levage_pile » (debout, bras le long du corps, face à +Z)
    this.repos = this.mixer.clipAction(clip('Levage_pile'));
    this.repos.play(); this.repos.paused = true; this.repos.time = 0;
    this.mixer.update(0); corps.updateMatrixWorld(true);
    // pose de repos des bras : base du balancement (le mélangeur ne réécrit pas une valeur qui ne change pas)
    this.baseBras = {}; for (const n of ['upperarm_l', 'upperarm_r', 'lowerarm_l', 'lowerarm_r']) this.baseBras[n] = os[n].quaternion.clone();
    const bassin0 = os.pelvis.getWorldPosition(new THREE.Vector3());
    const sol = os.Root.getWorldPosition(new THREE.Vector3()).y;
    // bassin au centre, semelles au sol
    corps.position.set(-bassin0.x, -sol, -bassin0.z);
    this.marche = this.mixer.clipAction(this.cycleMarche(clip('Marche_portee'), bassin0));
    this.marche.play(); this.marche.setEffectiveWeight(0);
    this.k = 0; this.veutMarcher = false;
    // Lampe de casque : elle éclaire devant lui et le rend visible de loin
    this.lampe = new THREE.SpotLight(0xfff3dc, 7, 9, 0.55, 0.7, 1.6);
    os.head.add(this.lampe);
    this.racine.add(this.lampe.target); this.lampe.target.position.set(0, 0.9, 4);
    this.cap = 0;
  }

  // Cycle de marche sur place : avance retirée, bras au repos, corps tourné face à +Z
  cycleMarche(src, bassin0) {
    const os = this.os;
    const c = THREE.AnimationUtils.subclip(src, 'Marche', Math.round(CYCLE[0] * IPS), Math.round(CYCLE[1] * IPS), IPS);
    const bras = new Set();
    for (const n of ['clavicle_l', 'clavicle_r']) os[n].traverse(o => bras.add(o.name));
    const garde = [];
    for (const tr of c.tracks) {
      const i = tr.name.lastIndexOf('.'), nom = tr.name.slice(0, i), prop = tr.name.slice(i + 1);
      if (nom === 'Root') continue;                       // remplacé plus bas
      if (bras.has(nom) && os[nom]) {                     // bras : pose de repos, constante
        const v = os[nom][prop].toArray(), n = tr.getValueSize();
        for (let k = 0; k < tr.values.length; k++) tr.values[k] = v[k % n];
      }
      if (nom === 'pelvis' && prop === 'position') {      // retirer l'avance (repère de Root, Y vertical)
        const v = tr.values, t = tr.times, n = t.length;
        const vx = (v[(n - 1) * 3] - v[0]) / (t[n - 1] - t[0]), vz = (v[(n - 1) * 3 + 2] - v[2]) / (t[n - 1] - t[0]);
        this.vitesse = Math.hypot(vx, vz);                // vitesse naturelle : les pieds ne glissent pas
        this.bassinDebut = new THREE.Vector3(v[0], v[1], v[2]);
        for (let k = 0; k < n; k++) { v[k * 3] -= vx * (t[k] - t[0]); v[k * 3 + 2] -= vz * (t[k] - t[0]); }
      }
      garde.push(tr);
    }
    // bras : les os sans piste dans la marche gardent aussi la pose de repos
    const noms = new Set(garde.map(tr => tr.name));
    for (const nom of bras) for (const prop of ['position', 'quaternion']) {
      if (noms.has(nom + '.' + prop) || !os[nom]) continue;
      const v = os[nom][prop].toArray();
      garde.push(new (prop === 'quaternion' ? THREE.QuaternionKeyframeTrack : THREE.VectorKeyframeTrack)(nom + '.' + prop, [0, c.duration], [...v, ...v]));
    }
    // Root : quart de tour (la marche d'origine va vers -X) et bassin ramené au même point qu'au repos
    const q = new THREE.Quaternion().setFromAxisAngle(HAUT, Math.PI / 2).multiply(os.Root.quaternion);
    const p = bassin0.clone().sub(this.bassinDebut.clone().applyQuaternion(q)); p.y = os.Root.position.y;
    garde.push(new THREE.QuaternionKeyframeTrack('Root.quaternion', [0, c.duration], [...q.toArray(), ...q.toArray()]));
    garde.push(new THREE.VectorKeyframeTrack('Root.position', [0, c.duration], [...p.toArray(), ...p.toArray()]));
    c.tracks = garde;
    return c;
  }

  get position() { return this.racine.position; }
  placer(x, z, cap) {
    this.racine.position.set(x, 0, z); this.cap = cap; this.racine.rotation.y = cap;
    this.k = 0; this.veutMarcher = false; this.maj(0);
  }
  // Marche vers un point (x, z) ; vrai à l'arrivée
  allerVers(cible, dt) {
    const p = this.racine.position, dx = cible.x - p.x, dz = cible.z - p.z, l = Math.hypot(dx, dz);
    if (l < 0.05) { this.veutMarcher = false; return true; }
    this.veutMarcher = true;
    const voulu = Math.atan2(dx, dz);
    let e = voulu - this.cap; e = Math.atan2(Math.sin(e), Math.cos(e));
    this.cap += Math.sign(e) * Math.min(Math.abs(e), 3.2 * dt);     // il se tourne avant d'avancer
    this.racine.rotation.y = this.cap;
    if (Math.abs(e) < 0.6) { const pas = Math.min(l, this.vitesse * this.k * dt); p.x += dx / l * pas; p.z += dz / l * pas; }
    return false;
  }
  // Retour à sa place en marchant, puis demi-tour vers la machine ; vrai quand c'est fini
  rentrer(place, cap, dt) {
    if (!this.allerVers(place, dt)) return false;
    let e = cap - this.cap; e = Math.atan2(Math.sin(e), Math.cos(e));
    const d = Math.sign(e) * Math.min(Math.abs(e), 3.2 * dt);
    this.cap += d; this.racine.rotation.y = this.cap; this.veutMarcher = Math.abs(e) > 0.3;
    return Math.abs(e - d) < 1e-6;
  }
  arreter() { this.veutMarcher = false; }

  maj(dt) {
    this.k += Math.sign((this.veutMarcher ? 1 : 0) - this.k) * Math.min(Math.abs((this.veutMarcher ? 1 : 0) - this.k), dt / 0.3);
    const k = this.k;
    this.marche.setEffectiveWeight(k); this.repos.setEffectiveWeight(1 - k);
    this.marche.paused = k === 0; if (k === 0) this.marche.time = 0;
    this.mixer.update(dt);
    this.balancerBras(k);
  }

  // Balancement des bras, opposé aux jambes (le bras gauche recule quand la jambe gauche avance)
  balancerBras(k) {
    const os = this.os;
    this.racine.updateMatrixWorld(true);
    const droite = os.thigh_r.getWorldPosition(_a).sub(os.thigh_l.getWorldPosition(_b)); droite.y = 0; droite.normalize();
    const s = Math.sin(this.marche.time / this.marche.getClip().duration * 2 * Math.PI);
    const tourner = (nom, angle) => {
      // rotation d'angle autour de l'axe latéral (monde), exprimée dans le repère du parent, à partir de la pose de repos
      const o = os[nom];
      o.parent.getWorldQuaternion(_p);
      _d.setFromAxisAngle(droite, angle);
      _q.copy(_p).invert().multiply(_d).multiply(_p);
      o.quaternion.copy(this.baseBras[nom]).premultiply(_q);
    };
    const A = 0.36 * k;
    tourner('upperarm_l', -A * s); tourner('upperarm_r', A * s);
    tourner('lowerarm_l', (0.12 + 0.16 * Math.max(0, -s)) * k); tourner('lowerarm_r', (0.12 + 0.16 * Math.max(0, s)) * k);
  }
}
