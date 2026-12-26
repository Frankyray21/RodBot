/* Service worker : permet l'installation et l'usage HORS-LIGNE (terrain, mine).
   Précache la coquille de l'app PUIS télécharge automatiquement TOUT le contenu
   (images du manuel FR/EN, PDF, éclairage 3D, personnage et textures du simulateur)
   en arrière-plan. Le modèle 3D est du code (précaché). Sous terre, un réseau muet
   ne fait jamais attendre plus de 3 s (voir DELAI_RESEAU). */
/* Nom du cache de coquille aligné sur APP_VERSION (app.js) : à incrémenter à
   chaque changement. Le changement de nom force le rafraîchissement du code. */
const CACHE = 'rodbot-formation-v1.174.0';
/* Cache de CONTENU (images, PDF, vidéos, modèles 3D) : nom STABLE, il survit
   aux mises à jour du code. Les fichiers sont immuables : pas de re-téléchargement
   de ~150 Mo à chaque version. Incrémenter seulement si le contenu doit repartir à zéro. */
const ASSETS = 'rodbot-assets-v1';
const CACHE_PREFIX = 'rodbot-formation-';
const APP_ROOT = new URL('./', self.location.href);
const CORE = [
  './', './index.html', './app.js', './pdf.js', './scene3d.js', './styles.css', './interface.css', './interface.js',
  './manifest.webmanifest', './icon-192.png', './icon-512.png',
  './3d/index.html', './3d/css/styles.css', './3d/css/viewer.css',
  './3d/css/training.css', './3d/css/component-popup.css', './3d/js/motion.js', './3d/js/tour.js',
  './3d/js/training-ui.js', './3d/js/simulation-state.js', './3d/js/i18n.js',
  /* L'ancienne vue libre renvoie vers l'atelier (1.133.0). */
  './3d/replique.html',
  './fonts/fonts.css',
  /* Vue éclatée (1.133.0) : modèle construit par code, three.js servi depuis le dépôt. */
  './3d/eclate/model.js', './3d/eclate/rig.js',
  /* Atelier 3D (1.133.0) : même modèle, articulé. atelier.html renvoie vers 3d/index.html. */
  './3d/atelier.html', './3d/js/viewer-v6.js', './3d/js/galerie.js', './3d/js/hotspots-v41.js', './3d/assets/rodbot-galerie-poster.jpg',
  './3d/eclate.html',
  './3d/eclate/eclate.css',
  './3d/eclate/main.js',
  './3d/eclate/kit.js',
  './3d/eclate/layout.js',
  './3d/eclate/bom.js',
  './3d/eclate/asm/index.js',
  './3d/eclate/asm/frame.js',
  './3d/eclate/asm/pedestal.js',
  './3d/eclate/asm/crane.js',
  './3d/eclate/asm/gripper.js',
  './3d/eclate/asm/electrical.js',
  './3d/eclate/salete.js',
  './3d/eclate/asm/accessories.js',
  './3d/eclate/asm/hoses.js',
  './3d/vendor/three/three.module.min.js',
  './3d/vendor/three/three.core.min.js',
  './3d/vendor/three/addons/math/SimplexNoise.js',
  './3d/vendor/three/addons/postprocessing/EffectComposer.js',
  './3d/vendor/three/addons/postprocessing/GTAOPass.js',
  './3d/vendor/three/addons/postprocessing/MaskPass.js',
  './3d/vendor/three/addons/postprocessing/OutlinePass.js',
  './3d/vendor/three/addons/postprocessing/OutputPass.js',
  './3d/vendor/three/addons/postprocessing/Pass.js',
  './3d/vendor/three/addons/postprocessing/RenderPass.js',
  './3d/vendor/three/addons/postprocessing/SMAAPass.js',
  './3d/vendor/three/addons/postprocessing/ShaderPass.js',
  './3d/vendor/three/addons/controls/OrbitControls.js',
  './3d/vendor/three/addons/loaders/HDRLoader.js',
  './3d/vendor/three/addons/environments/RoomEnvironment.js',
  './3d/vendor/three/addons/shaders/CopyShader.js',
  './3d/vendor/three/addons/shaders/GTAOShader.js',
  './3d/vendor/three/addons/shaders/OutputShader.js',
  './3d/vendor/three/addons/shaders/PoissonDenoiseShader.js',
  './3d/vendor/three/addons/shaders/SMAAShader.js',
  './3d/vendor/three/addons/utils/BufferGeometryUtils.js',
  './3d/vendor/three/addons/geometries/RoundedBoxGeometry.js',
  /* Simulateur opérateur (1.135.0) : le code est précaché. Ses modèles et ses textures sont
     téléchargés avec le reste du contenu (cache stable, voir SIMULATEUR). */
  './simulateur/index.html', './simulateur/sim.css',
  './simulateur/js/sons.js',
  './simulateur/js/main.js', './simulateur/js/i18n.js', './simulateur/js/env.js', './simulateur/js/machine.js',
  './simulateur/js/remote.js', './simulateur/js/controle.js', './simulateur/js/scenarios.js', './simulateur/js/travailleur.js',
  './simulateur/js/allege.js',
  './simulateur/js/qualite.js',
  './simulateur/js/progres.js',
  './simulateur/js/vuetraj.js',
  './simulateur/js/telecommande3d.js',
  './simulateur/js/tactile3d.js',
  './simulateur/js/repere.js',
  './simulateur/js/operateur.js',
  './simulateur/vendor/three.module.min.js', './simulateur/vendor/three-addons.min.js'
];

/* Polices : locales depuis la version 1.88.0 (dossier fonts/). Plus aucune
   ressource externe : le site fonctionne sans Google, en ligne ou non. */
const POLICES = [
  './fonts/barlow-400-latin-ext.woff2',
  './fonts/barlow-400-latin.woff2',
  './fonts/barlow-500-latin-ext.woff2',
  './fonts/barlow-500-latin.woff2',
  './fonts/barlow-600-latin-ext.woff2',
  './fonts/barlow-600-latin.woff2',
  './fonts/barlow-700-latin-ext.woff2',
  './fonts/barlow-700-latin.woff2',
  './fonts/barlow-800-latin-ext.woff2',
  './fonts/barlow-800-latin.woff2',
  './fonts/barlow-condensed-600-latin-ext.woff2',
  './fonts/barlow-condensed-600-latin.woff2',
  './fonts/barlow-condensed-700-latin-ext.woff2',
  './fonts/barlow-condensed-700-latin.woff2',
  './fonts/barlow-condensed-800-latin-ext.woff2',
  './fonts/barlow-condensed-800-latin.woff2',
  './fonts/heebo-300-latin-ext.woff2',
  './fonts/heebo-300-latin.woff2',
  './fonts/heebo-400-latin-ext.woff2',
  './fonts/heebo-400-latin.woff2',
  './fonts/heebo-500-latin-ext.woff2',
  './fonts/heebo-500-latin.woff2',
  './fonts/heebo-700-latin-ext.woff2',
  './fonts/heebo-700-latin.woff2',
  './fonts/heebo-800-latin-ext.woff2',
  './fonts/heebo-800-latin.woff2',
  './fonts/heebo-900-latin-ext.woff2',
  './fonts/heebo-900-latin.woff2'
];

/* Le modèle 3D est construit par code depuis la 1.133.0 (3d/eclate, précaché dans CORE) :
   il ne reste que son éclairage à télécharger. L'atelier marche sous terre comme le reste. */
const MODELE_3D = ['./3d/assets/entrepot-512.hdr'];
/* Simulateur opérateur : la machine est construite par code (3d/eclate, dans CORE). Restent le
   personnage et les textures de la galerie : lourds, ils ne vont pas dans CORE. Ils sont téléchargés
   avec le reste du contenu et comptés dans « Prêt pour le terrain » : le simulateur s'ouvre sous terre
   même si on ne l'a jamais ouvert en surface. */
const SIMULATEUR = [
  './simulateur/assets/travailleur.glb', './simulateur/assets/cubex5200-v3.glb',
  './simulateur/assets/tex/roc_mega_couleur_1k.jpg', './simulateur/assets/tex/roc_mega_normale_1k.jpg',
  './simulateur/assets/tex/roc_mega_ord_1k.jpg', './simulateur/assets/tex/sol_couleur_1k.jpg',
  './simulateur/assets/tex/sol_normale_1k.jpg', './simulateur/assets/tex/sol_orm_1k.jpg',
  // télécommande 3D (photo du manuel p. 21 redressée) : aussi lue par l'atelier 3D et la vue éclatée
  './simulateur/assets/tex/tele_face_sans_relief_2048_e66fe2.jpg', './simulateur/assets/tex/tele_ecran_1024_2f4a7c.jpg',
  './simulateur/assets/tex/tele_cap_incl_pince_512_3c9eae.jpg', './simulateur/assets/tex/tele_cap_rotation_pince_512_0defb2.jpg'
];
/* Le simulateur seul, avec les pages du guide de dépannage de son scénario 9 : sa page demande SIMULATEUR et dit
   à l'opérateur quand il peut descendre sous terre, sans attendre le reste de la formation. */
const SIMULATEUR_SEUL = SIMULATEUR.concat([
  './img/manual/p67.jpg', './img/manual/p68.jpg', './img/manual/p69.jpg',
  './img/manual-en/p63.jpg', './img/manual-en/p64.jpg', './img/manual-en/p65.jpg'
]);
/* Contenu retiré : l'éclairage HDR en 1024 px (1,7 Mo, remplacé par 512 px), l'ancienne réplique GLB (27 Mo),
   son affiche et son décodeur, et l'ancien modèle GLB du simulateur (6 Mo). Supprimé du cache de contenu des appareils à l'activation. */
const RETIRES = [/\/3d\/assets\/warehouse-v5\.hdr$/, /\/3d\/assets\/rodbot-v\d+[^/]*$/, /\/3d\/vendor\/draco\//, /\/3d\/vendor\/model-viewer/, /\/simulateur\/assets\/rodbot-v\d+[^/]*$/, /\/simulateur\/assets\/cubex5200-v[12]\.glb$/];

/* Contenu de formation précaché (généré depuis l'arborescence du dépôt).
   La réplique articulée et son éclairage sont aussi conservés pour le terrain.
   Tout est téléchargé en arrière-plan à l'installation, par petits lots,
   avec reprise automatique (voir precacherTout). */
const PRECACHE = [
  './3d/assets/manuel/p12.jpg', './3d/assets/manuel/p13.jpg', './3d/assets/manuel/p14.jpg', './3d/assets/manuel/p21.jpg', './3d/assets/manuel/p47.jpg', './3d/assets/manuel/p51.jpg',
  './3d/assets/manuel/p52.jpg', './3d/assets/manuel/p55.jpg', './3d/assets/manuel/p65.jpg', './3d/assets/photos/manette.jpg',
  './evaluation-risques.pdf',
  './icon-192.png', './icon-512.png', './icon-maskable-512.png', './img/directions-manettes-2.webp', './img/eq-hmi.png', './img/eq-labeled.png',
  './img/eq-machine-real.png', './img/eq-machine.png', './img/eq-panel.png', './img/eq-track.png', './img/eq-transport.png', './img/fig-en/p01.jpg', './img/fig-en/p07.jpg',
  './img/fig-en/p10.jpg', './img/fig-en/p11.jpg', './img/fig-en/p13.jpg', './img/fig-en/p14.jpg', './img/fig-en/p15.jpg', './img/fig-en/p16.jpg',
  './img/fig-en/p17-2.jpg', './img/fig-en/p18.jpg', './img/fig-en/p19.jpg', './img/fig-en/p20.jpg', './img/fig-en/p21.jpg', './img/fig-en/p22.jpg', './img/fig-en/p23.jpg',
  './img/fig-en/p24.jpg', './img/fig-en/p25.jpg', './img/fig-en/p27.jpg', './img/fig-en/p28.jpg', './img/fig-en/p29-2.jpg', './img/fig-en/p31-2.jpg',
  './img/fig-en/p32-2.jpg', './img/fig-en/p33.jpg', './img/fig-en/p34.jpg', './img/fig-en/p35.jpg', './img/fig-en/p36.jpg', './img/fig-en/p39-2.jpg',
  './img/fig-en/p41.jpg', './img/fig-en/p42.jpg', './img/fig-en/p44-2.jpg', './img/fig-en/p45.jpg', './img/fig-en/p46.jpg', './img/fig-en/p47.jpg', './img/fig-en/p48.jpg',
  './img/fig-en/p49.jpg', './img/fig-en/p50.jpg', './img/fig-en/p51.jpg', './img/fig-en/p52.jpg', './img/fig-en/p53.jpg', './img/fig-en/p54.jpg',
  './img/fig-en/p54.5.jpg', './img/fig-en/p55.jpg', './img/fig-en/p56.jpg', './img/fig-en/p57.jpg', './img/fig-en/p58.jpg', './img/fig-en/p59.jpg', './img/fig-en/p61.jpg', './img/fig-en/p62.jpg',
  './img/fig-en/p63-2.jpg', './img/fig-en/p64.jpg', './img/fig-en/p65.jpg', './img/fig-en/p66.jpg', './img/fig-en/p71.jpg', './img/fig-en/p73.jpg', './img/fig-en/p74-2.jpg', './img/fig-en/p75.jpg',
  './img/fig-en/p76.jpg', './img/fig-en/p77.jpg', './img/fig-en/p78.jpg', './img/fig-en/p81.jpg', './img/fig-en/p86.jpg', './img/fig/p01-2.jpg',
  './img/fig/p02.jpg', './img/fig/p03.jpg', './img/fig/p04.jpg', './img/fig/p05.jpg', './img/fig/p06.jpg', './img/fig/p07.jpg',
  './img/fig/p08.jpg', './img/fig/p09.jpg', './img/fig/p10.jpg', './img/fig/p11.jpg', './img/fig/p12.jpg', './img/fig/p13-2.jpg',
  './img/fig/p14.jpg', './img/fig/p15.jpg', './img/fig/p16.jpg', './img/fig/p17.jpg', './img/fig/p18.jpg', './img/fig/p19.jpg',
  './img/fig/p20.jpg', './img/fig/p21.jpg', './img/fig/p22.jpg', './img/fig/p23.jpg', './img/fig/p24.jpg', './img/fig/p25.jpg',
  './img/fig/p26.jpg', './img/fig/p27.jpg', './img/fig/p28.jpg', './img/fig/p29-2.jpg', './img/fig/p30.jpg', './img/fig/p31.jpg',
  './img/fig/p32.jpg', './img/fig/p33.jpg', './img/fig/p34.jpg', './img/fig/p35.jpg', './img/fig/p36.jpg', './img/fig/p37.jpg',
  './img/fig/p38.jpg', './img/fig/p39.jpg', './img/fig/p40.jpg', './img/fig/p41.jpg', './img/fig/p42.jpg', './img/fig/p43.jpg',
  './img/fig/p44-2.jpg', './img/fig/p45.jpg', './img/fig/p46.jpg', './img/fig/p47.jpg', './img/fig/p48.jpg', './img/fig/p49.jpg',
  './img/fig/p50.jpg', './img/fig/p51.jpg', './img/fig/p52.jpg', './img/fig/p53.jpg', './img/fig/p54-2.jpg', './img/fig/p55.jpg',
  './img/fig/p56.jpg', './img/fig/p57.jpg', './img/fig/p58.jpg', './img/fig/p59.jpg', './img/fig/p60.jpg', './img/fig/p61.jpg',
  './img/fig/p62.jpg', './img/fig/p63.jpg', './img/fig/p64.jpg', './img/fig/p65.jpg', './img/fig/p66.jpg', './img/fig/p67.jpg',
  './img/fig/p68.jpg', './img/fig/p69.jpg', './img/fig/p70.jpg', './img/fig/p71.jpg', './img/fig/p72.jpg', './img/fig/p73.jpg',
  './img/fig/p74.jpg', './img/fig/p75.jpg', './img/fig/p76.jpg', './img/fig/p77.jpg', './img/fig/p78.jpg', './img/fig/p79.jpg',
  './img/fig/p80.jpg', './img/fig/p81.jpg', './img/fig/p82.jpg', './img/fig/p83.jpg', './img/fig/p84.jpg', './img/fig/p85.jpg',
  './img/fig/p86.jpg', './img/fig/p87.jpg', './img/gyrophare.webp', './img/hero-machine-photo.webp', './img/hero-machine.png', './img/manual-en/p01.jpg',
  './img/manual-en/p02.jpg', './img/manual-en/p03.jpg', './img/manual-en/p04.jpg', './img/manual-en/p05.jpg', './img/manual-en/p06.jpg', './img/manual-en/p07.jpg',
  './img/manual-en/p08.jpg', './img/manual-en/p09.jpg', './img/manual-en/p10.jpg', './img/manual-en/p11.jpg', './img/manual-en/p12.jpg', './img/manual-en/p13.jpg',
  './img/manual-en/p14.jpg', './img/manual-en/p15.jpg', './img/manual-en/p16.jpg', './img/manual-en/p17.jpg', './img/manual-en/p18.jpg', './img/manual-en/p19.jpg',
  './img/manual-en/p20.jpg', './img/manual-en/p21.jpg', './img/manual-en/p22.jpg', './img/manual-en/p23.jpg', './img/manual-en/p24.jpg', './img/manual-en/p25.jpg',
  './img/manual-en/p26.jpg', './img/manual-en/p27.jpg', './img/manual-en/p28.jpg', './img/manual-en/p29.jpg', './img/manual-en/p30.jpg', './img/manual-en/p31.jpg',
  './img/manual-en/p32.jpg', './img/manual-en/p33.jpg', './img/manual-en/p34.jpg', './img/manual-en/p35.jpg', './img/manual-en/p36.jpg', './img/manual-en/p37.jpg',
  './img/manual-en/p38.jpg', './img/manual-en/p39.jpg', './img/manual-en/p40.jpg', './img/manual-en/p41.jpg', './img/manual-en/p42.jpg', './img/manual-en/p43.jpg',
  './img/manual-en/p44.jpg', './img/manual-en/p45.jpg', './img/manual-en/p46.jpg', './img/manual-en/p47.jpg', './img/manual-en/p48.jpg', './img/manual-en/p49.jpg',
  './img/manual-en/p50.jpg', './img/manual-en/p51.jpg', './img/manual-en/p52.jpg', './img/manual-en/p53.jpg', './img/manual-en/p54.jpg', './img/manual-en/p55.jpg',
  './img/manual-en/p56.jpg', './img/manual-en/p57.jpg', './img/manual-en/p58.jpg', './img/manual-en/p59.jpg', './img/manual-en/p60.jpg', './img/manual-en/p61.jpg',
  './img/manual-en/p62.jpg', './img/manual-en/p63.jpg', './img/manual-en/p64.jpg', './img/manual-en/p65.jpg', './img/manual-en/p66.jpg', './img/manual-en/p67.jpg',
  './img/manual-en/p68.jpg', './img/manual-en/p69.jpg', './img/manual-en/p70.jpg', './img/manual-en/p71.jpg', './img/manual-en/p72.jpg', './img/manual-en/p73.jpg',
  './img/manual-en/p74.jpg', './img/manual-en/p75.jpg', './img/manual-en/p76.jpg', './img/manual-en/p77.jpg', './img/manual-en/p78.jpg', './img/manual-en/p79.jpg',
  './img/manual-en/p80.jpg', './img/manual-en/p81.jpg', './img/manual-en/p82.jpg', './img/manual/p01.jpg', './img/manual/p02.jpg', './img/manual/p03.jpg',
  './img/manual/p04.jpg', './img/manual/p05.jpg', './img/manual/p06.jpg', './img/manual/p07.jpg', './img/manual/p08.jpg', './img/manual/p09.jpg',
  './img/manual/p10.jpg', './img/manual/p11.jpg', './img/manual/p12.jpg', './img/manual/p13.jpg', './img/manual/p14.jpg', './img/manual/p15.jpg',
  './img/manual/p16.jpg', './img/manual/p17.jpg', './img/manual/p18.jpg', './img/manual/p19.jpg', './img/manual/p20.jpg', './img/manual/p21.jpg',
  './img/manual/p22.jpg', './img/manual/p23.jpg', './img/manual/p24.jpg', './img/manual/p25.jpg', './img/manual/p26.jpg', './img/manual/p27.jpg',
  './img/manual/p28.jpg', './img/manual/p29.jpg', './img/manual/p30.jpg', './img/manual/p31.jpg', './img/manual/p32.jpg', './img/manual/p33.jpg',
  './img/manual/p34.jpg', './img/manual/p35.jpg', './img/manual/p36.jpg', './img/manual/p37.jpg', './img/manual/p38.jpg', './img/manual/p39.jpg',
  './img/manual/p40.jpg', './img/manual/p41.jpg', './img/manual/p42.jpg', './img/manual/p43.jpg', './img/manual/p44.jpg', './img/manual/p45.jpg',
  './img/manual/p46.jpg', './img/manual/p47.jpg', './img/manual/p48.jpg', './img/manual/p49.jpg', './img/manual/p50.jpg', './img/manual/p51.jpg',
  './img/manual/p52.jpg', './img/manual/p53.jpg', './img/manual/p54.jpg', './img/manual/p55.jpg', './img/manual/p56.jpg', './img/manual/p57.jpg',
  './img/manual/p58.jpg', './img/manual/p59.jpg', './img/manual/p60.jpg', './img/manual/p61.jpg', './img/manual/p62.jpg', './img/manual/p63.jpg',
  './img/manual/p64.jpg', './img/manual/p65.jpg', './img/manual/p66.jpg', './img/manual/p67.jpg', './img/manual/p68.jpg', './img/manual/p69.jpg',
  './img/manual/p70.jpg', './img/manual/p71.jpg', './img/manual/p72.jpg', './img/manual/p73.jpg', './img/manual/p74.jpg', './img/manual/p75.jpg',
  './img/manual/p76.jpg', './img/manual/p77.jpg', './img/manual/p78.jpg', './img/manual/p79.jpg', './img/manual/p80.jpg', './img/manual/p81.jpg',
  './img/manual/p82.jpg', './img/manual/p83.jpg', './img/manual/p84.jpg', './img/manual/p85.jpg', './img/manual/p86.jpg', './img/manual/p87.jpg',
  './img/mat-annote.png', './img/p13-0.png', './img/p21-0.png', './img/portee.webp', './img/ra/p1.jpg', './img/ra/p2.jpg',
  './img/ra/p3.jpg', './img/ra/p4.jpg', './img/telecommande-annotee.png', './manual-en.pdf', './manuel-operateur.pdf', './qr-formation-rodbot.png',
  './qr-formation-rodbot.svg', './qr-apk-android.svg', './qr-apk-android.png',
  './qr-simulateur-rodbot.svg', './qr-simulateur-rodbot.png'
].concat(POLICES).concat(MODELE_3D).concat(SIMULATEUR);

/* Télécharge tout ce qui manque encore dans le cache de contenu.
   - par lots de 5 pour ne pas saturer la connexion ;
   - un échec sur un fichier n'arrête pas le reste (Promise.allSettled) ;
   - relancé à chaque ouverture de page et au retour du réseau (message PRECACHE),
     donc un téléchargement interrompu reprend là où il était rendu ;
   - l'avancement (fichiers prêts / total) est envoyé aux pages ouvertes
     (message PRECACHE_ETAT) : l'opérateur voit quand il peut descendre sous terre.
   Depuis la 1.95.0 la liste est complète : l'éclairage du modèle 3D en fait partie. */

async function diffuser(message) {
  try {
    if (!self.clients || typeof self.clients.matchAll !== 'function') return;
    const pages = await self.clients.matchAll({ includeUncontrolled: true, type: 'window' });
    for (const page of pages) { try { page.postMessage(message); } catch (e) {} }
  } catch (e) {}
}

async function etatContenu(type = 'PRECACHE_ETAT', liste = PRECACHE) {
  const c = await caches.open(ASSETS);
  let prets = 0;
  for (const url of liste) if (await c.match(url)) prets++;
  return { type, prets, total: liste.length, enCours: !!precacheEnCours };
}

/* Réseau présent mais muet (sous terre) : un fichier dont les en-têtes n'arrivent pas en
   DELAI_FOND est abandonné, pour ce passage seulement. Sans cela, un lot reste bloqué pour
   toujours et l'avancement ne se termine jamais. Il sera repris au prochain passage. */
const DELAI_FOND = 30000;
async function telecharger(url) {
  const arret = typeof AbortController === 'function' ? new AbortController() : null;
  const minuterie = setTimeout(() => { if (arret) arret.abort(); }, DELAI_FOND);
  try { return await fetch(url, arret ? { signal: arret.signal } : undefined); }
  finally { clearTimeout(minuterie); }
}

/* Appareil presque plein : le navigateur refuse l'écriture. On le dit aux pages (« plein »), au lieu de redescendre
   en vain tous les fichiers qui suivent, à chaque ouverture. */
const placeManque = (erreur) => !!erreur && erreur.name === 'QuotaExceededError';

let precacheEnCours = null;
function precacherTout() {
  if (precacheEnCours) return precacheEnCours;
  precacheEnCours = (async () => {
    const c = await caches.open(ASSETS);
    const total = PRECACHE.length;
    const manquants = [];
    for (const url of PRECACHE) {
      if (!(await c.match(url))) manquants.push(url);
    }
    let prets = total - manquants.length;
    if (!manquants.length) {
      await diffuser({ type: 'PRECACHE_ETAT', prets, total, enCours: false });
      return;
    }
    await diffuser({ type: 'PRECACHE_ETAT', prets, total, enCours: true });
    const LOT = 5;
    for (let i = 0; i < manquants.length; i += LOT) {
      const resultats = await Promise.allSettled(manquants.slice(i, i + LOT).map(async (url) => {
        const r = await telecharger(url);
        if (r && (r.ok || r.type === 'opaque')) { await c.put(url, r); return true; }
        return false;
      }));
      prets += resultats.filter((x) => x.status === 'fulfilled' && x.value).length;
      if (resultats.some((x) => placeManque(x.reason))) {
        await diffuser({ type: 'PRECACHE_ETAT', prets, total, enCours: false, plein: true });
        return;
      }
      await diffuser({ type: 'PRECACHE_ETAT', prets, total, enCours: i + LOT < manquants.length });
    }
  })().catch(() => {}).finally(() => { precacheEnCours = null; });
  return precacheEnCours;
}

/* Libère la place de l'ancien modèle 3D sur l'appareil. Jamais bloquant. */
async function purgerRetires() {
  try {
    const c = await caches.open(ASSETS);
    if (typeof c.keys !== 'function' || typeof c.delete !== 'function') return;
    for (const req of await c.keys()) {
      const url = typeof req === 'string' ? req : req.url;
      if (RETIRES.some((motif) => motif.test(new URL(url, self.location.href).pathname))) await c.delete(req);
    }
  } catch (e) {}
}

/* cache: 'reload' : la coquille vient du serveur, jamais d'une copie périmée du cache HTTP du
   navigateur (deux versions publiées à quelques minutes d'écart). Les fichiers demandés avec
   ?v=<cette version> sortent ensuite de ce cache sans passer par le réseau : ils doivent être les bons. */
self.addEventListener('install', (e) => {
  const coquille = CORE.map((u) => new Request(new URL(u, self.location.href), { cache: 'reload' }));
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(coquille)).then(() => self.skipWaiting(), async (erreur) => {
    // Première visite sur un appareil plein : même le code n'entre pas, et sans service worker personne d'autre ne le dirait.
    // Pendant une mise à jour, l'ancienne version reste en place et complète : rien à dire.
    if (placeManque(erreur) && !(self.registration && self.registration.active)) {
      await diffuser({ type: 'PRECACHE_ETAT', prets: 0, total: PRECACHE.length, enCours: false, plein: true });
    }
    throw erreur;
  }));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    // Ne purger que les anciennes coquilles RodBot. Conserver le contenu stable
    // et tous les caches des autres sites hébergés sur la même origine.
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE).map((k) => caches.delete(k))))
      .then(purgerRetires)
      .then(() => self.clients.claim())
  );
  // Téléchargement complet du contenu dès la première installation. Jamais dans e.waitUntil : tant que l'activation
  // n'est pas finie, le navigateur retient l'ouverture de toute page du site. Réseau lent ou muet : page blanche
  // jusqu'au dernier fichier. Les pages ouvertes l'accompagnent jusqu'au bout (message PRECACHE).
  precacherTout();
});

/* Les pages envoient PRECACHE à chaque chargement et au retour du réseau :
   permet de reprendre un téléchargement interrompu (connexion coupée, appli fermée). */
self.addEventListener('message', (e) => {
  const d = e.data || {};
  if (d.type === 'PRECACHE') {
    const p = precacherTout();
    if (e.waitUntil) e.waitUntil(p);
  } else if (d.type === 'ETAT' || d.type === 'SIMULATEUR') {
    // Réponse au demandeur seul si possible, sinon à toutes les pages.
    const p = (d.type === 'ETAT' ? etatContenu() : etatContenu('SIMULATEUR_ETAT', SIMULATEUR_SEUL)).then((etat) => {
      if (e.source && typeof e.source.postMessage === 'function') e.source.postMessage(etat);
      else return diffuser(etat);
    }).catch(() => {});
    if (e.waitUntil) e.waitUntil(p);
  }
});

/* Les vidéos demandent des morceaux (en-tête Range) : on découpe la réponse
   complète en cache en réponse partielle 206, sinon la lecture hors-ligne échoue. */
async function reponsePourRange(req, complete) {
  const range = req.headers.get('range');
  if (!range || complete.type === 'opaque') return complete;
  const m = /bytes=(\d+)-(\d*)/.exec(range);
  if (!m) return complete;
  const buf = await complete.arrayBuffer();
  const debut = Number(m[1]);
  const fin = m[2] ? Math.min(Number(m[2]), buf.byteLength - 1) : buf.byteLength - 1;
  if (debut >= buf.byteLength) return complete;
  return new Response(buf.slice(debut, fin + 1), {
    status: 206,
    headers: {
      'Content-Type': complete.headers.get('Content-Type') || '',
      'Content-Range': 'bytes ' + debut + '-' + fin + '/' + buf.byteLength,
      'Content-Length': String(fin - debut + 1)
    }
  });
}

/* Sous terre, le réseau peut être là sans répondre (borne Wi-Fi sans lien vers la surface,
   signal faible à l'entrée de la mine) : une requête n'y échoue pas, elle attend. Règles :
   - code demandé avec ?v=<VERSION> : c'est le fichier que cette coquille a installé, il sort
     du cache tout de suite, sans réseau ;
   - pages et autre code : réseau d'abord, mais jamais plus de DELAI_RESEAU d'attente quand une
     copie existe ; la requête finit alors en arrière-plan et rafraîchit le cache ;
   - après un tel silence, le réseau est tenu pour muet pendant PAUSE_MUET : le code sort du
     cache d'abord, et un contenu absent du cache n'attend pas plus de DELAI_CONTENU. */
const VERSION = CACHE.slice(CACHE.lastIndexOf('-v') + 2);
const DELAI_RESEAU = 3000;
const DELAI_CONTENU = 10000;
const PAUSE_MUET = 30000;
const DELAI = Symbol('délai');
let muetJusqua = 0;
const reseauMuet = () => Date.now() < muetJusqua;

// Attente bornée : rend DELAI si la promesse n'est pas tenue à temps. La minuterie ne traîne pas.
function borner(promesse, ms) {
  let minuterie;
  const attente = new Promise((ok) => { minuterie = setTimeout(() => ok(DELAI), ms); });
  return Promise.race([promesse, attente]).finally(() => clearTimeout(minuterie));
}

// Garde le service worker en vie jusqu'à la fin d'une écriture lancée pour cette requête.
function tenirEnVie(e, promesse) {
  try { if (e && typeof e.waitUntil === 'function') e.waitUntil(borner(promesse, 60000)); } catch (error) {}
}

/* Copie une bonne réponse réseau dans le cache, en parallèle : la page reçoit les octets dès leur
   arrivée, sans attendre la fin de l'écriture (barre de progression vivante au premier chargement).
   Une panne de stockage ne doit pas transformer une réponse réseau en erreur : jamais de rejet. */
function garder(key, response, cacheName = CACHE, allowOpaque = false) {
  if (!response || !(response.ok || (allowOpaque && response.type === 'opaque')) || response.status === 206) return Promise.resolve();
  let copie;
  try { copie = response.clone(); } catch (error) { return Promise.resolve(); }
  return (PAGES_VERSION.has(key) ? autreVersion(copie, PAGES_VERSION.get(key)) : Promise.resolve(false))
    .then((autre) => (autre ? null : caches.open(cacheName).then((c) => c.put(key, copie)))).catch(() => {});
}

/* Le simulateur ne marche qu'avec une page, un style et des modules de la MÊME version. Ceux d'une autre version,
   arrivés avant la mise à jour de la coquille, n'écrasent pas les copies d'ici : l'appareil garde une version
   entière, qui démarre même hors ligne (garde du démarrage, simulateur/index.html). */
const SIMULATEUR_URL = new URL('simulateur/', APP_ROOT).href;
/* L'atelier 3D et la vue éclatée suivent la même règle : leur page nomme la version de chacun de ses modules. */
const PAGES_VERSION = new Map([
  [SIMULATEUR_URL + 'index.html', /js\/main\.js\?v=([\d.]+)/],
  [new URL('3d/index.html', APP_ROOT).href, /css\/styles\.css\?v=([\d.]+)/],
  [new URL('3d/eclate.html', APP_ROOT).href, /eclate\/main\.js\?v=([\d.]+)/]
]);
async function autreVersion(page, motif) {
  const m = motif.exec(await page.clone().text());
  return !!m && m[1] !== VERSION;
}
function codeEtranger(adresse) {
  const m = /\?v=(\d+\.\d+\.\d+)/.exec(adresse);
  return !!m && m[1] !== VERSION && adresse.startsWith(SIMULATEUR_URL);
}

/* Même règle pour l'accueil : la page d'une autre version et son code n'entrent pas dans ce cache. Réseau coupé au
   milieu d'une mise à jour, l'appareil rouvrirait sinon la page neuve avec un vieux app.js. La nouvelle version
   arrive entière, avec son propre service worker. */
const PAGE_ACCUEIL = new URL('index.html', APP_ROOT).href;
const versionAccueil = (html) => (/\bapp\.js\?v=([\d.]+)/.exec(html) || [])[1] || '';
async function etranger(adresse, key, reponse) {
  if (key === PAGE_ACCUEIL) { const v = versionAccueil(await reponse.text()); return !!v && v !== VERSION; }
  const v = (/\?v=(\d+\.\d+\.\d+)/.exec(adresse) || [])[1];
  if (!v || v === VERSION) return false;
  const page = await (await caches.open(CACHE)).match(PAGE_ACCUEIL);   // la page gardée ici : son code reste le sien
  const w = page ? versionAccueil(await page.text()) : '';
  return !!w && w !== v;
}
function garderCode(req, key, r) {
  if (codeEtranger(req.url)) return null;
  if (!r || !r.ok || (key !== PAGE_ACCUEIL && (!/\?v=/.test(req.url) || new URL(req.url).searchParams.get('v') === VERSION))) return garder(key, r);
  let copie, lecture;
  try { copie = r.clone(); lecture = key === PAGE_ACCUEIL ? r.clone() : null; } catch (error) { return null; }
  return etranger(req.url, key, lecture).catch(() => true).then((autre) => (autre ? null : garder(key, copie)));
}

async function copieLocale(key, isHome) {
  try {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(key);
    if (cached) return cached;
    if (isHome) {
      const root = await cache.match(APP_ROOT.href);
      if (root) return root;
    }
  } catch (error) {}
  return null;
}

// Ne jamais fournir du HTML à la place d'un script, style ou fichier absent.
async function offlineResponse(key, isHome) {
  return (await copieLocale(key, isHome)) || Response.error();
}

// Page ou code : le réseau d'abord, la copie locale passé DELAI_RESEAU (s'il y en a une).
// Le serveur répond, mais en erreur (panne de l'hébergeur : 5xx, trop de demandes : 429) : la copie
// de l'appareil est complète et de cette version, elle passe avant une page d'erreur. Sans copie,
// l'erreur est rendue telle quelle. Dans tous les cas, garder() n'écrit jamais une erreur dans le cache.
function reseauPuisCopie(e, req, key, isHome) {
  const reseau = fetch(req);
  tenirEnVie(e, reseau.then((r) => garderCode(req, key, r), () => {}));
  return borner(reseau.catch(() => null), DELAI_RESEAU).then(async (r) => {
    if (r === DELAI) {
      muetJusqua = Date.now() + PAUSE_MUET;
      return (await copieLocale(key, isHome)) || (await reseau.catch(() => null)) || Response.error();
    }
    if (r && (r.status >= 500 || r.status === 429)) return (await copieLocale(key, isHome)) || r;
    return r || offlineResponse(key, isHome);
  });
}

/* Requêtes de contenu déjà en vol, par URL. Deux lecteurs 3D peuvent demander
   le même modèle en même temps : sans ça, les deux ratent le cache et
   la tablette télécharge tout en double. */
const EN_VOL = new Map();

async function assetResponse(e, req, allowOpaque = false) {
  let cached;
  try {
    const cache = await caches.open(ASSETS);
    cached = await cache.match(req);
    if (!cached && !allowOpaque) cached = await cache.match(req, { ignoreSearch: true });
    // Certains petits fichiers font également partie de la coquille précachée.
    if (!cached && !allowOpaque) {
      cached = await (await caches.open(CACHE)).match(req, { ignoreSearch: true });
    }
  } catch (error) {}
  if (cached) return reponsePourRange(req, cached);
  // Une seule descente réseau par URL, partagée par tous les demandeurs. L'entrée reste jusqu'à la
  // fin de l'écriture du cache : un demandeur arrivé entre-temps ne relance pas le téléchargement.
  const cle = req.url;
  let vol = EN_VOL.get(cle);
  if (!vol) {
    const reseau = fetch(req);
    const ecriture = reseau.then((r) => garder(req, r, ASSETS, allowOpaque), () => {});
    const ce = reseau.catch(() => Response.error());
    vol = ce;
    EN_VOL.set(cle, ce);
    ecriture.then(() => { if (EN_VOL.get(cle) === ce) EN_VOL.delete(cle); });
    tenirEnVie(e, ecriture);
  }
  // Réseau muet : un contenu absent du cache n'attend pas plus de DELAI_CONTENU (la page continue sans lui).
  const reponse = reseauMuet() ? await borner(vol, DELAI_CONTENU) : await vol;
  if (reponse === DELAI) return Response.error();
  // Une réponse ne se lit qu'une fois : chaque demandeur reçoit sa copie.
  return (reponse && typeof reponse.clone === 'function') ? reponse.clone() : reponse;
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Aucune origine externe n'est interceptée : les polices sont locales, et le
  // registre des employés (Worker) comme les autres API ne sont jamais mis en cache.
  if (url.origin !== self.location.origin) return;
  if (!url.pathname.startsWith(APP_ROOT.pathname)) return;

  // La COQUILLE DE CODE (page, JS, CSS, manifeste) doit toujours rester synchronisée :
  // réseau d'abord. Sinon un ancien app.js en cache casse la nouvelle page (écran blanc).
  // Exceptions (voir plus haut) : ?v=<cette version>, réseau muet.
  const isShell = req.mode === 'navigate' || /\.(?:js|css|webmanifest)$/.test(url.pathname);
  const versionne = req.mode !== 'navigate' && url.searchParams.get('v') === VERSION;
  if (isShell) {
    // Seul l'accueil utilise index.html. Les sous-pages gardent leur propre URL.
    const estAccueil = req.mode === 'navigate' &&
      (url.pathname === APP_ROOT.pathname || url.pathname === APP_ROOT.pathname + 'index.html');
    const est3d = req.mode === 'navigate' &&
      (url.pathname === APP_ROOT.pathname + '3d/' || url.pathname === APP_ROOT.pathname + '3d/index.html');
    const autre3d = req.mode === 'navigate' &&
      url.pathname.slice(APP_ROOT.pathname.length).match(/^3d\/(?:eclate|atelier|replique)\.html$/);
    const estSimulateur = req.mode === 'navigate' &&
      (url.pathname === APP_ROOT.pathname + 'simulateur/' || url.pathname === APP_ROOT.pathname + 'simulateur/index.html');
    let key = req;
    if (estAccueil) key = new URL('index.html', APP_ROOT).href;
    else if (est3d) key = new URL('3d/index.html', APP_ROOT).href;
    // FR et EN utilisent le même document (?lang=) : vue éclatée et anciennes pages 3D aussi, même jamais visitées.
    else if (autre3d) key = new URL(autre3d[0], APP_ROOT).href;
    else if (estSimulateur) key = new URL('simulateur/index.html', APP_ROOT).href;
    else if (req.mode !== 'navigate') {
      // app.js?v=... retrouve app.js précaché, uniquement dans cette version.
      url.search = '';
      url.hash = '';
      key = url.href;
    }
    if (versionne || reseauMuet()) {
      // La copie de cette version, tout de suite ; le réseau seulement si elle manque.
      e.respondWith(copieLocale(key, estAccueil).then((copie) => copie || reseauPuisCopie(e, req, key, estAccueil)));
      return;
    }
    e.respondWith(reseauPuisCopie(e, req, key, estAccueil));
    return;
  }

  // Contenu (images du manuel, PDF, vidéos, modèles 3D) : cache d'abord
  // (lourd et immuable), sinon réseau + mise en cache dans le cache stable
  e.respondWith(assetResponse(e, req));
});
