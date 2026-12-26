/*
 * RodBot LP : Formation opérateur
 * ---------------------------------
 * Application 100 % HTML/CSS/JS, sans aucun framework.
 *
 * Ce fichier contient :
 *   1. Un petit moteur de rendu (~150 lignes) qui interprète le gabarit
 *      déclaratif d'origine ({{ expr }}, <sc-if>, <sc-for>, onClick, onInput,
 *      style-hover) : repris tel quel du design Claude Design.
 *   2. La logique applicative (classe Component) : reprise telle quelle.
 *
 * Le moteur fait un rendu complet à chaque action discrète (clic), et une
 * mise à jour « douce » (en place, sans reconstruire le DOM) pendant la
 * saisie continue (curseurs du simulateur), pour un glissement fluide.
 */
'use strict';

/* Version de l'application, affichée dans le pied de page et utilisée pour
   nommer le cache du service worker. À incrémenter à CHAQUE changement. */
var APP_VERSION = '1.174.0';
/* Attestations -> Airtable via le Worker Cloudflare « attestations-rodbot »
   (même mécanique que les sites Prévention TMS et Procédures de forage).
   Tant que le Worker n'est pas déployé, le site fonctionne : l'envoi
   indique simplement « service injoignable ». */
var ATTEST_ENDPOINT = "https://attestations-rodbot.frankyray-21.workers.dev";

/* ---------- Application Android (APK, Capacitor) ----------
   Tout le contenu est déjà sur l'appareil : pas de service worker, pas de
   téléchargement. Les PDF s'ouvrent avec le lecteur du téléphone, car la
   WebView Android n'affiche pas les PDF. */
/* ---------- Application Android (APK) ----------
   GitHub Actions publie l'APK à chaque changement du site, toujours à la même
   adresse. Le code QR (qr-apk-android.svg) pointe dessus et reste donc valable. */
var APK_URL = "https://github.com/Frankyray21/RodBot/releases/download/apk-latest/RodBot-LP.apk";
var APK_PAGE_URL = "https://github.com/Frankyray21/RodBot/releases/tag/apk-latest";
// Fiche publique de la même Release : son titre porte la version de l'APK (.github/workflows/android-apk.yml)
var APK_API_URL = "https://api.github.com/repos/Frankyray21/RodBot/releases/tags/apk-latest";
var APK_QR = "qr-apk-android.svg";
/* Signer avec son nom, pour qui ne peut pas tracer (clavier, main blessée). Le propriétaire a accepté cette
   signature au registre le 2026-12-22. true = le bouton paraît sous le cadre. */
var SIGNATURE_CLAVIER = true;
var APK_TAILLE = "111 Mo";
/* Poids de tout le contenu gardé par sw.js pour le hors-ligne ; tests/sw.test.cjs le compare aux fichiers. */
var DL_TAILLE = "120 Mo";

var IS_NATIVE = false;
try { IS_NATIVE = !!(window.Capacitor && typeof window.Capacitor.isNativePlatform === "function" && window.Capacitor.isNativePlatform()); } catch (e) {}

/* ---------- File d'attente hors ligne (attestations, avis sur les questions) ----------
   Sous terre, il n'y a pas de réseau. Tout envoi qui échoue est gardé ici
   (localStorage) et repart tout seul au retour du réseau : rien n'est perdu. */
var OUTBOX_KEY = "rodbot_outbox_v1";
var CERT_MODULE = "Formation complète (8/8)";   // attestation finale, telle qu'écrite au registre
function obLire(){ try { var l = JSON.parse(localStorage.getItem(OUTBOX_KEY) || "[]"); return Array.isArray(l) ? l : []; } catch (e) { return []; } }
function obEcrire(l){ try { localStorage.setItem(OUTBOX_KEY, JSON.stringify(l)); return true; } catch (e) { return false; } }
/* Garde un envoi sur l'appareil et rend son id, ou '' si la mémoire est pleine.
   enVol : l'envoi est écrit AVANT de partir. Si l'app se ferme ou se recharge
   avant la réponse, il est encore là et repart au prochain passage. */
function obAjouter(payload, enVol){
  var l = obLire(), id = Date.now() + '-' + Math.random().toString(36).slice(2, 8);
  var e = { id: id, t: Date.now(), n: 0, p: payload };
  if (enVol) e.vol = Date.now();
  l.push(e);
  return obEcrire(l) ? id : '';
}
function obTaille(){ return obLire().length; }
function obRetirer(id){ if (id) obEcrire(obLire().filter(function (e) { return e.id !== id; })); }
function obLiberer(id){ var l = obLire(); l.forEach(function (e) { if (e.id === id) delete e.vol; }); obEcrire(l); }
/* Un envoi en vol n'est pas repris par la file tant que sa réponse peut arriver. */
var ENVOI_DELAI_MS = 30000;
function obEnVol(e){ var d = Date.now() - (e.vol || 0); return !!e.vol && d >= 0 && d < ENVOI_DELAI_MS + 15000; }
/* Un POST au registre. Rend la réponse JSON, ou null si le serveur est en panne
   (5xx). Rejette si le réseau est coupé, muet (30 s) ou la réponse illisible. */
function envoyerRegistre(payload){
  var arret = typeof AbortController === 'function' ? new AbortController() : null;
  var minuterie = setTimeout(function () { if (arret) arret.abort(); }, ENVOI_DELAI_MS);
  var options = { method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(payload) };
  if (arret) options.signal = arret.signal;
  return fetch(ATTEST_ENDPOINT, options)
    .then(function (r) { return r.status >= 500 ? null : r.json(); })
    .then(function (d) { clearTimeout(minuterie); return d; }, function (e) { clearTimeout(minuterie); throw e; });
}
/* Date du jour sur l'appareil. toISOString donnerait la date UTC : au Québec,
   un quiz fait le soir serait daté du lendemain. */
function dateLocale(d){ d = d || new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
/* Dernière activité sur l'appareil, et durée après laquelle on redemande qui est là. */
var ACTIVITE_KEY = "rodbot_activite_v1";
/* ---------- App installée et onglet ouverts ensemble ----------
   Deux fenêtres partagent la même mémoire. Avant d'écrire, chacune relit ce qui est gardé et n'y change
   que ce qui a changé chez elle depuis sa dernière lecture (voir relireFormation). « seance » dit à qui
   est cette mémoire : elle change quand une autre personne prend l'appareil. */
var FORMATION_KEY = "rodbot_formation_v3";
/* null : rien de gardé. undefined : mémoire illisible, on n'en conclut rien. */
function formationGardee(){
  try {
    var t = localStorage.getItem(FORMATION_KEY); if (t == null) return null;
    var g = JSON.parse(t); return g && typeof g === "object" ? g : undefined;
  } catch (e) { return undefined; }
}
function pareil(a, b){ return JSON.stringify(a) === JSON.stringify(b); }
/* La même liste lue la dernière fois (base), gardée maintenant (garde) et ici. Changé d'un seul côté : ce côté
   l'emporte. Changé des deux : « deux » choisit. */
function fusionner(base, garde, ici, deux){
  var r = {}; base = base || {}; garde = garde || {}; ici = ici || {};
  Object.keys(Object.assign({}, garde, ici)).forEach(function (k) {
    var v = pareil(ici[k], base[k]) ? garde[k] : pareil(garde[k], base[k]) ? ici[k] : deux(garde[k], ici[k], base[k]);
    if (v !== undefined) r[k] = v;
  });
  return r;
}
/* Une suite 0..n-1 mélangée ; « refuser » écarte un tirage (jamais celui qu'on vient de voir). */
function melanger(n, refuser){
  for (var essai = 0; ; essai++) {
    var a = Array.from({ length: n }, function (_, i) { return i; });
    for (var i = n - 1; i > 0; i--) { var j = Math.floor(Math.random() * (i + 1)), t = a[i]; a[i] = a[j]; a[j] = t; }
    if (essai > 50 || !refuser(a)) return a;
  }
}
function estMelange(a, n){ return Array.isArray(a) && a.length === n && a.slice().sort(function (x, y) { return x - y; }).every(function (v, i) { return v === i; }); }
/* Noms proposés à la fois, au plus : le Worker n'en rend pas davantage. */
var SUG_MAX = 8;
/* Hauteur que l'en-tête cache en haut de l'écran : 0 quand il défile avec la page (téléphone couché) ;
   téléphone debout, la rangée du nom part au défilement (« top » négatif, interface.css). */
function enTeteCollant(header){
  var s=header && getComputedStyle(header);
  return s && s.position==="sticky" ? header.offsetHeight + Math.min(0, parseFloat(s.top)||0) : 0;
}
function veilleMs(){ return (typeof window !== 'undefined' && window.__RB_IDLE_MS_OVERRIDE) || (30 * 60 * 1000); }
/* Zone lue par les lecteurs d'écran. Elle vit hors de #app : le gabarit est redessiné à chaque
   changement, et une zone recréée avec son texte n'est pas lue. */
function annoncer(texte){
  var zone=document.getElementById("rb-annonce");
  if(!zone) return;
  zone.textContent="";
  setTimeout(function(){ zone.textContent=texte; },80);
}
var CERT_KEY = "rodbot_cert_remise";
/* Attestation finale gardée hors ligne, puis refusée par le registre : elle n'y est pas. La note
   « déjà enregistrée » tombe, même si l'écran a changé depuis, et la page offre de nouveau l'envoi. */
function certRefusee(p){
  try {
    var c = JSON.parse(localStorage.getItem(CERT_KEY) || "null");
    var qui = p && p.module === CERT_MODULE && (p.employeeId || String(p.name || "").toLowerCase());
    if (!qui || !c) return;
    if (c.qui === qui) localStorage.removeItem(CERT_KEY);
    else if (c.avant && c.avant.qui === qui) localStorage.setItem(CERT_KEY, JSON.stringify({ refait: c.refait }));
  } catch (e) {}
}
var __obEnvoi = null;
/* Envoie la file dans l'ordre.
   - Réponse du serveur reçue (2xx/4xx) : l'élément sort de la file, accepté ou
     refusé (réessayer un refus ne changerait rien ; le refus est signalé).
   - Panne du serveur (5xx) : l'élément reste, on passe au suivant, pour qu'un
     envoi en panne ne bloque pas les autres. Une attestation n'est jamais
     abandonnée ; un simple avis l'est après 100 pannes.
   - Réseau coupé ou réponse illisible : on arrête et on garde tout.
   « reprise » dit au Worker de vérifier que l'envoi n'est pas déjà enregistré
   (réponse perdue la première fois). Un seul onglet vide la file à la fois.
   La file est relue avant chaque écriture : un envoi ajouté pendant l'attente
   n'est jamais écrasé. */
function obVider(){
  if (__obEnvoi) return __obEnvoi;
  if (!ATTEST_ENDPOINT || !navigator.onLine || !obTaille()) return Promise.resolve({ envoyes: 0, refuses: 0 });
  var passe = async function(){
    var envoyes = 0, refuses = 0, vus = {}, attestations = 0, relie = false;   // relie : réponse du registre à la dernière attestation
    for (;;) {
      var e = obLire().find(function (x) { return !vus[x.id] && !obEnVol(x); });
      if (!e) break;
      vus[e.id] = true;
      var d;
      try { d = await envoyerRegistre(Object.assign({}, e.p, { reprise: true })); } catch (err) { break; }
      if (d) { obRetirer(e.id); if (d.ok) { envoyes++; if (!(e.p && e.p.type)) { attestations++; relie = !!d.linked; } } else { refuses++; certRefusee(e.p); } continue; }
      var l = obLire().map(function (x) { if (x.id === e.id) x.n = (x.n || 0) + 1; return x; });
      obEcrire(l.filter(function (x) { return !(x.id === e.id && x.n >= 100 && x.p && x.p.type === 'feedback'); }));
    }
    return { envoyes: envoyes, refuses: refuses, attestations: attestations, relie: relie };
  };
  var verrou = navigator.locks && navigator.locks.request;
  __obEnvoi = (verrou
    ? navigator.locks.request('rodbot_outbox', { ifAvailable: true }, function (v) { return v ? passe() : { envoyes: 0, refuses: 0 }; })
    : passe()
  ).catch(function(){ return { envoyes: 0, refuses: 0 }; }).then(function(res){ __obEnvoi = null; return res; });
  return __obEnvoi;
}

/* ---------- Contenu hors ligne : compteur « Prêt pour le terrain » ----------
   Le service worker annonce son avancement (message PRECACHE_ETAT). Le compteur
   est mis à jour directement dans la page, sans re-rendu complet à chaque lot ;
   un re-rendu seulement quand la phase change (à faire / en cours / prêt). */
function dlDemander(){
  if (IS_NATIVE || !('serviceWorker' in navigator)) return;
  try {
    navigator.serviceWorker.ready.then(function (r) {
      if (r.active) r.active.postMessage({ type: 'PRECACHE' });
    });
    // Installation refusée (place, réseau coupé) : le navigateur a retiré le service worker, « ready » ne viendrait jamais.
    navigator.serviceWorker.getRegistration().then(function (r) { if (!r) return dlInstaller(); })
      .catch(function () { if (COMP && dlPhase(COMP.state.dl || {}) === 'encours') dlMaj({ enCours: false }); });
  } catch (e) {}
}
/* Première visite : une installation refusée laissait la carte sur « Vérification du contenu… », sans bouton. */
function dlInstaller(){
  return navigator.serviceWorker.register('sw.js').then(function (reg) {
    var w = reg && !reg.active && reg.installing;
    if (w) w.addEventListener('statechange', function () {
      if (w.state === 'redundant' && !reg.active && COMP && !(COMP.state.dl || {}).plein) dlMaj({ enCours: false });
    });
    return reg;
  });
}
/* Nouvelle version prête : la page se recharge une seule fois, jamais sous une signature ou un texte en cours (RA-B16). */
function rechargerQuandLibre(){
  if (COMP && COMP.saisieEnCours()) { setTimeout(rechargerQuandLibre, 1000); return; }
  // Marque le rechargement pour que l'écran de démarrage ne clignote pas
  // une 2e fois après la mise à jour (« on voit l'ancienne avant »).
  try { sessionStorage.setItem('rb_reloading', '1'); } catch (e) {}
  location.reload();
}
function dlPhase(d){ return !d.connu ? 'inconnu' : d.enCours ? 'encours' : (d.total > 0 && d.prets >= d.total) ? 'pret' : d.plein ? 'plein' : 'afaire'; }
function dlMaj(etat){
  if (!COMP) return;
  var avant = COMP.state.dl || {};
  var apres = { prets: etat.prets|0, total: etat.total|0, enCours: !!etat.enCours, connu: true, sansSW: false, plein: !!etat.plein };
  COMP.state.dl = apres;
  if (dlPhase(avant) !== dlPhase(apres)) { COMP.setState({ dl: apres }); return; }
  // Même phase : mise à jour douce du compteur et de la barre, sans re-rendu.
  try {
    var pct = apres.total ? Math.round(apres.prets / apres.total * 100) : 0;
    var els = document.querySelectorAll('[data-rb-dl="count"]');
    for (var i = 0; i < els.length; i++) els[i].textContent = apres.prets + ' / ' + apres.total;
    var bars = document.querySelectorAll('[data-rb-dl="bar"]');
    for (var j = 0; j < bars.length; j++) bars[j].style.width = pct + '%';
  } catch (e) {}
}

/* ---------- PDF dans l'application Android ----------
   La WebView n'affiche pas les PDF et ne télécharge pas les blobs. Le fichier
   est écrit dans le cache de l'app (greffon Filesystem) puis ouvert avec le
   lecteur du téléphone (greffon FileOpener) : lecture, partage, impression. */
var __pdfNatifOccupe = false;
/* Les greffons viennent de apk-natif.js (window.RodbotNatif, regroupé par esbuild).
   Repli sur window.Capacitor.Plugins si un jour ils y sont enregistrés. */
function pdfNatifPlugins(){
  var N = window.RodbotNatif;
  if (N && N.Filesystem && N.FileOpener) return N;
  var C = window.Capacitor;
  return (C && C.Plugins && C.Plugins.Filesystem && C.Plugins.FileOpener) ? C.Plugins : null;
}
function b64DepuisOctets(bytes){ var t = ''; for (var i = 0; i < bytes.length; i += 0x8000) t += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000)); return btoa(t); }
function b64DepuisBlob(blob){ return new Promise(function (res, rej) { var fr = new FileReader(); fr.onload = function () { res(String(fr.result).split(',')[1] || ''); }; fr.onerror = rej; fr.readAsDataURL(blob); }); }
function pdfNatifOuvrirUri(P, uri){ return P.FileOpener.open({ filePath: uri, contentType: 'application/pdf', openWithDefault: true }); }
/* PDF du dépôt (manuel FR/EN, analyse de risques) : copié une fois par version
   dans le cache, puis ouvert. Sans lecteur PDF, le manuel s'ouvre en images. */
function ouvrirPdfNatif(nom, page){
  if (__pdfNatifOccupe) return; __pdfNatifOccupe = true;
  var P = pdfNatifPlugins();
  var fichier = nom.split('/').pop();
  var chemin = 'rodbot-pdf/' + APP_VERSION + '/' + fichier;
  var fin = function () { __pdfNatifOccupe = false; };
  var promesse = !P ? Promise.reject(new Error('plugins')) :
    P.Filesystem.stat({ path: chemin, directory: 'CACHE' }).then(function (st) { return st.uri; }, function () {
      return fetch(nom).then(function (r) { if (!r.ok) throw new Error('pdf'); return r.blob(); })
        .then(b64DepuisBlob)
        .then(function (b64) { return P.Filesystem.writeFile({ path: chemin, data: b64, directory: 'CACHE', recursive: true }); })
        .then(function (w) { return w.uri; });
    }).then(function (uri) { return pdfNatifOuvrirUri(P, uri); });
  promesse.catch(function () {
    // Pas de lecteur PDF : le manuel s'ouvre en images, l'analyse de risques aussi.
    try {
      if (!COMP) return;
      if (/manu/i.test(fichier)) COMP.openManual(page || 1);
      else COMP.openImg('img/ra/p1.jpg', COMP.tr("Analyse de risques", "Risk assessment") + " : page 1 / 4");
    } catch (e) {}
  }).then(fin, fin);
}
/* Les PDF copiés par une ancienne version de l'app (9 Mo chacun) sont supprimés. */
function pdfNatifPurger(){
  var P = pdfNatifPlugins(); if (!P) return;
  try {
    P.Filesystem.readdir({ path: 'rodbot-pdf', directory: 'CACHE' }).then(function (r) {
      (r.files || []).forEach(function (f) {
        var nom = (typeof f === 'string') ? f : (f && f.name);
        if (nom && nom !== APP_VERSION && nom !== 'attestations') {
          P.Filesystem.rmdir({ path: 'rodbot-pdf/' + nom, directory: 'CACHE', recursive: true }).catch(function () {});
        }
      });
    }).catch(function () {});
  } catch (e) {}
}
/* Correspondance des numéros de page manuel FR(87p) → EN(82p), les deux manuels ayant
   des paginations différentes. Générée par appariement des titres de sections. */
// 54.5 : dessin de portée et mode VEILLE, page 54 du manuel français, qui sont à la page 51 du manuel anglais.
// 63.5 : bas de la page 63 du manuel français (points supprimés en RALENTI), à la page 60 du manuel anglais.
var PAGE_MAP_EN = {1:1,2:2,3:3,4:4,5:4,6:6,7:7,8:8,9:9,10:10,11:11,12:11,13:13,14:14,15:15,16:16,17:17,18:18,19:19,20:20,21:21,22:21,23:22,24:23,25:24,26:25,27:26,28:27,29:28,30:29,31:30,32:31,33:32,34:33,35:34,36:35,37:36,38:36,39:37,40:38,41:39,42:40,43:40,44:41,45:42,46:43,47:44,48:45,49:46,50:47,51:47,52:48,53:49,54:50,54.5:51,55:52,56:53,57:53,58:54,59:55,60:57,61:58,62:59,63:59,63.5:60,64:60,65:61,66:62,67:63,68:64,69:65,70:65,71:66,72:67,73:68,74:69,75:70,76:71,77:72,78:73,79:74,80:75,81:76,82:77,83:78,84:79,85:80,86:81,87:82};
var APP_VERSION_DATE = '25 DÉC. 2026';

/* ---------- Tour guidé à la demande ----------
   Depuis l'accueil ou le pied de page, le travailleur peut ouvrir un tour
   pas à pas qui montre comment le site fonctionne. Certaines étapes
   mettent en surbrillance le vrai élément de la page (cartes de modules,
   bouton MON SUIVI), les autres affichent une carte centrée. Boutons gros
   et texte court, pensé pour les travailleurs sur tablette et téléphone.
   Marqué vu dans localStorage (rodbot_tour_done) ; bouton « Revoir le tour
   guidé » dans le pied de page pour le relancer. */
var TOUR_STEPS = [
  { icon: '👋',
    fr: { t: 'Bienvenue !', x: "Voici la formation <strong>RodBot LP</strong>.<br>Petit tour rapide du site." },
    en: { t: 'Welcome!', x: 'This is the <strong>RodBot LP</strong> training.<br>A quick tour of the site.' } },
  { icon: '📚', sel: '[data-rb-scroll-section="path"] .rb-stagger > button', home: 'formation',
    fr: { t: 'Les modules', x: '8 modules courts.<br>Touchez un module pour l’ouvrir.<br>Faites-les dans l’ordre.' },
    en: { t: 'The modules', x: '8 short modules.<br>Tap a module to open it.<br>Do them in order.' } },
  { icon: '📖',
    fr: { t: 'Les leçons', x: 'Chaque leçon montre la <strong style="color:#E8534F">page exacte du manuel</strong>.<br>Touchez une image pour l’agrandir.' },
    en: { t: 'The lessons', x: 'Each lesson shows the <strong style="color:#E8534F">exact manual page</strong>.<br>Tap a picture to enlarge it.' } },
  { icon: '✅',
    fr: { t: 'Le quiz', x: 'À la fin du module : <strong>5 questions</strong>.<br>Il faut <strong>70 %</strong>.<br>La bonne réponse est expliquée tout de suite.' },
    en: { t: 'The quiz', x: 'At the end of the module: <strong>5 questions</strong>.<br>You need <strong>70%</strong>.<br>The right answer is explained right away.' } },
  { icon: '🎓',
    fr: { t: 'L’attestation', x: 'Après le quiz, écrivez votre nom.<br><strong>Touchez votre nom</strong> dans la liste.<br><strong>Signez</strong> dans le cadre.<br>Puis touchez <strong>« Enregistrer mon attestation »</strong>.' },
    en: { t: 'The certificate', x: 'After the quiz, type your name.<br><strong>Tap your name</strong> in the list.<br><strong>Sign</strong> in the box.<br>Then tap <strong>“Save my certificate”</strong>.' } },
  { icon: '📋', sel: '#rb-tour-suivi', home: 'choix',
    fr: { t: 'Mon suivi', x: 'Touchez ce bouton pour voir vos modules réussis.<br>Même sur un autre appareil.' },
    en: { t: 'My progress', x: 'Tap this button to see your passed modules.<br>Even on another device.' } },
  { icon: '👍',
    fr: { t: 'Votre avis compte', x: 'Le site est en <strong style="color:#F0A81E">BÊTA</strong> (à l’essai).<br>Dans chaque question du quiz, votez 👍 ou 👎.<br>Merci !' },
    en: { t: 'Your opinion counts', x: 'The site is in <strong style="color:#F0A81E">BETA</strong> (trial).<br>In each quiz question, vote 👍 or 👎.<br>Thank you!' } }
];

/* ---------- Chronométrage (lecture du module + quiz), par module ----------
   Mesure le temps ACTIF (écran visible) passé à lire un module et sur son
   quiz. Envoyé à Airtable avec l'attestation, JAMAIS affiché au travailleur.
   Suivi gestionnaire uniquement (repris du site Procédures de forage).
   Persisté en localStorage : cumule les visites tant que non envoyé.
   En pause quand l'app est masquée (écran verrouillé, autre onglet). */
var PT = { pid: null, page: null, quiz: null };
function ptKey(id, kind) { return 'rodbot_pt_' + kind + '_' + id; }
function ptGetMs(k) { try { var v = parseInt(localStorage.getItem(k), 10); return (isFinite(v) && v > 0) ? v : 0; } catch (e) { return 0; } }
function ptSetMs(k, ms) { try { localStorage.setItem(k, String(Math.round(ms))); } catch (e) {} }
function mkClock(base) {
  return { acc: base || 0, t0: 0, on: false,
    start: function () { if (!this.on) { this.t0 = Date.now(); this.on = true; } },
    pause: function () { if (this.on) { this.acc += Date.now() - this.t0; this.on = false; } },
    ms: function () { return this.acc + (this.on ? Date.now() - this.t0 : 0); } };
}
function ptFlush() {
  if (PT.pid == null) return;
  if (PT.page) ptSetMs(ptKey(PT.pid, 'page'), PT.page.ms());
  if (PT.quiz) ptSetMs(ptKey(PT.pid, 'quiz'), PT.quiz.ms());
}
/* view = 'module' | 'quiz' | null (quitte tout module, ex. accueil, simulateur). */
function ptEnter(id, view) {
  if (id == null) { ptFlush(); if (PT.page) PT.page.pause(); if (PT.quiz) PT.quiz.pause(); return; }
  if (PT.pid !== id) {
    ptFlush();
    PT.pid = id;
    PT.page = mkClock(ptGetMs(ptKey(id, 'page')));
    PT.quiz = mkClock(ptGetMs(ptKey(id, 'quiz')));
  }
  if (view === 'quiz') { if (PT.page) PT.page.pause(); if (!document.hidden && PT.quiz) PT.quiz.start(); }
  else if (view === 'module') { if (PT.quiz) PT.quiz.pause(); if (!document.hidden && PT.page) PT.page.start(); }
  else { if (PT.page) PT.page.pause(); if (PT.quiz) PT.quiz.pause(); }
  ptFlush();
}
try {
  document.addEventListener('visibilitychange', function () {
    if (PT.pid == null) return;
    if (document.hidden) { if (PT.page) PT.page.pause(); if (PT.quiz) PT.quiz.pause(); ptFlush(); }
    else {
      try {
        if (COMP && COMP.state && COMP.state.activeId === PT.pid) {
          if (COMP.state.view === 'quiz' && PT.quiz) PT.quiz.start();
          else if (COMP.state.view === 'module' && PT.page) PT.page.start();
        }
      } catch (e) {}
    }
  });
  window.addEventListener('beforeunload', ptFlush);
} catch (e) {}
/* Instantané en ms (sans arrêter les chronos) : utilisé au moment d'attester. */
function ptSnapshot(id) {
  if (PT.pid === id) ptFlush();
  return { pageMs: ptGetMs(ptKey(id, 'page')), quizMs: ptGetMs(ptKey(id, 'quiz')) };
}
/* « 3 min 42 s », « 45 s », « 1 h 05 min ». */
function fmtDuration(ms) {
  var s = Math.round((ms || 0) / 1000);
  if (s < 60) return s + ' s';
  var m = Math.floor(s / 60), r = s % 60;
  if (m < 60) return m + ' min' + (r ? ' ' + r + ' s' : '');
  var h = Math.floor(m / 60); m = m % 60;
  return h + ' h' + (m ? ' ' + ('0' + m).slice(-2) + ' min' : '');
}

/* Temps écrit au registre. Lu sur un autre appareil et rien de mesuré ici : vide, jamais « 0 s ». */
function tempsAuRegistre(ms, ailleurs) { return ailleurs && ms < 500 ? '' : fmtDuration(ms); }

/* ---------- Chronomètre de lecture VISIBLE, par leçon ----------
   Contrairement aux chronos ci-dessus (suivi gestionnaire), celui-ci est
   affiché à l'opérateur pendant qu'il lit. Il compte le temps passé sur la
   leçon OUVERTE, et seulement là : il s'arrête si l'écran est masqué, si la
   leçon est refermée, ou si on quitte le module.
   Cumulé par leçon dans rodbot_formation_v3 (champ « lms »), donc effacé
   avec l'identité sur une tablette partagée, comme les leçons lues.
   Une seule boucle d'une seconde tient le tout : elle se corrige d'elle-même
   à chaque tour, sans dépendre d'un appel posé sur chaque bouton. */
/* ---------- Estimation du temps de lecture d'une leçon ----------
   Calculée sur le contenu réellement affiché : texte, listes, tableaux,
   avertissements, figures. Vitesse volontairement prudente : matière
   technique de sécurité, lue sur tablette, par des opérateurs qui ne lisent
   pas tous avec la même aisance. L'estimation sert de repère, jamais de
   condition : on peut marquer une leçon lue avant ou après. */
var LECT_MOTS_MIN = 140;        // mots par minute
var LECT_FIGURE_MS = 12000;     // regarder une figure du manuel
var LECT_LIGNE_SPEC_MS = 3000;  // lire une ligne de tableau
function estMots(t) { return String(t == null ? '' : t).replace(/[#*]/g, ' ').split(/\s+/).filter(Boolean).length; }
function estBlocsMs(blocks) {
  var mots = 0, extra = 0;
  (blocks || []).forEach(function (b) {
    if (b.t === 'p' || b.t === 'sub' || (b.t === 'warn' && !b.items)) mots += estMots(b.text);
    else if (b.t === 'warn') b.items.forEach(function (it) { mots += estMots(it); });
    else if (b.t === 'ul') (b.items || []).forEach(function (it) {
      if (typeof it === 'string') mots += estMots(it);
      else { mots += estMots(it.text); (it.sub || []).forEach(function (x) { mots += estMots(x); }); }
    });
    else if (b.t === 'steps') (b.items || []).forEach(function (it) { mots += estMots(it); });
    else if (b.t === 'specs') {
      (b.rows || []).forEach(function (r) { mots += estMots(r[0]) + estMots(r[1]); });
      extra += (b.rows || []).length * LECT_LIGNE_SPEC_MS;
    }
    else if (b.t === 'img') { extra += LECT_FIGURE_MS; mots += estMots(b.cap); }
    else if (b.t === 'links') (b.items || []).forEach(function (it) { mots += estMots(it.label); });
  });
  return Math.round(mots / LECT_MOTS_MIN * 60000) + extra;
}
/* Chiffre rond : par pas de 15 s sous une minute et demie, de 30 s au-delà. */
function estArrondi(ms) {
  var s = Math.max(30, Math.round((ms || 0) / 1000));
  return (s < 90 ? Math.round(s / 15) * 15 : Math.round(s / 30) * 30) * 1000;
}
/* « 00:53 », « 12:07 » : format court pour un chrono qui avance. */
function fmtMmSs(ms) {
  var s = Math.max(0, Math.round((ms || 0) / 1000));
  var m = Math.floor(s / 60);
  return ('0' + m).slice(-2) + ':' + ('0' + (s % 60)).slice(-2);
}
/* « environ 2 min », « environ 45 s ». */
function fmtEnviron(ms, en) { return (en ? 'about ' : 'environ ') + fmtDuration(ms); }

var LT = { key: null, t0: 0, n: 0 };
/* Dernier geste de l'opérateur. Une tablette posée sur un établi, écran
   allumé et leçon ouverte, ne doit pas accumuler des heures de « lecture ».
   Le défilement compte : lire une longue leçon, c'est faire défiler. */
var LT_ACTE = Date.now();
var LT_INACTIF_MS = 5 * 60 * 1000;
try {
  // PAS de 'scroll' ici : c'est le seul événement de la liste qu'un navigateur
  // peut émettre SANS geste humain. Le chrono réécrit le temps chaque seconde,
  // l'ancrage de défilement de Chromium compense la moindre variation de
  // hauteur en déplaçant la page, et cela suffisait à faire croire à une
  // activité : le chrono se réarmait lui-même sans fin. Un vrai défilement
  // déclenche toujours touchstart, wheel ou pointerdown avant.
  ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach(function (evt) {
    window.addEventListener(evt, function () { LT_ACTE = Date.now(); }, { passive: true });
  });
} catch (e) {}
/* Clé de la leçon réellement en train d'être lue, ou null. */
function ltActiveKey() {
  try {
    if (document.hidden) return null;
    if (Date.now() - LT_ACTE > LT_INACTIF_MS) return null;
    if (!COMP || !COMP.state) return null;
    if (COMP.state.quiEst) return null;   // on ne sait pas encore qui est devant l'écran
    if (COMP.state.view !== 'module') return null;
    var key = COMP.state.openKey;
    if (!key) return null;
    // La leçon doit être à l'écran. Descendre au bas de la page, sur la carte
    // du quiz ou l'attestation, ce n'est pas lire la leçon restée ouverte
    // plus haut : le module s'ouvre sur sa première leçon déjà dépliée.
    var el = ROOT && ROOT.querySelector('[data-rb-lesson-index="' + key.split('-')[1] + '"]');
    if (el && el.getBoundingClientRect) {
      var r = el.getBoundingClientRect(), h = window.innerHeight || 0;
      if (r.bottom < 0 || r.top > h) return null;
    }
    return key;
  } catch (e) { return null; }
}
function ltAdd(key, ms) {
  if (!key || !(ms > 0)) return;
  try {
    var lms = COMP.state.lms || (COMP.state.lms = {});
    lms[key] = (lms[key] || 0) + ms;
  } catch (e) {}
}
/* Écrit le temps dans le DOM sans reconstruire la page : même procédé que le
   suivi de défilement (setupTocSpy). Un rendu complet chaque seconde
   casserait le défilement et le focus. */
function ltPaint() {
  try {
    if (!ROOT || !COMP || !COMP.state) return;
    var els = ROOT.querySelectorAll('[data-rb-lesson-timer]');
    for (var i = 0; i < els.length; i++) {
      var k = els[i].getAttribute('data-rb-lesson-timer');
      els[i].textContent = fmtMmSs((COMP.state.lms && COMP.state.lms[k]) || 0);
    }
    // Temps restant et pourcentage, recalculés au même rythme que la barre.
    var rest = ROOT.querySelectorAll('[data-rb-lesson-rest]');
    for (var r0 = 0; r0 < rest.length; r0++) {
      var rk = (rest[r0].getAttribute('data-rb-lesson-rest') || '').split('-');
      var rm = parseInt(rk[0], 10), rs = parseInt(rk[1], 10);
      if (!isFinite(rm) || !isFinite(rs)) continue;
      rest[r0].textContent = fmtMmSs(Math.max(0, COMP.lessonEstMs(rm, rs) - COMP.lessonMs(rm, rs)));
    }
    var pcts = ROOT.querySelectorAll('[data-rb-lesson-pct]');
    for (var p0 = 0; p0 < pcts.length; p0++) {
      var pk = (pcts[p0].getAttribute('data-rb-lesson-pct') || '').split('-');
      var pm = parseInt(pk[0], 10), ps = parseInt(pk[1], 10);
      if (!isFinite(pm) || !isFinite(ps)) continue;
      pcts[p0].textContent = COMP.lessonPct(pm, ps) + (COMP.state.lang === 'en' ? '%' : ' %');
    }
    // Barre de temps : se remplit vers le temps estimé, puis passe au vert.
    var bars = ROOT.querySelectorAll('[data-rb-lesson-bar]');
    for (var j = 0; j < bars.length; j++) {
      var bk = (bars[j].getAttribute('data-rb-lesson-bar') || '').split('-');
      var mi = parseInt(bk[0], 10), si = parseInt(bk[1], 10);
      if (!isFinite(mi) || !isFinite(si)) continue;
      var pct = COMP.lessonPct(mi, si);
      bars[j].style.width = pct + '%';
      bars[j].style.background = pct >= 100 ? '#2F7D48' : '#D92624';
    }
    var m = ROOT.querySelector('[data-rb-module-timer]');
    if (m && COMP.moduleReadMs) m.textContent = fmtDuration(COMP.moduleReadMs(COMP.state.activeId));
  } catch (e) {}
}
function ltTick() {
  var now = Date.now(), key = ltActiveKey(), d = now - LT.t0;
  // Plafond : après une mise en veille ou un onglet gelé, on ne compte pas
  // l'absence comme du temps de lecture.
  if (LT.key && d > 0) ltAdd(LT.key, Math.min(d, 5000));
  LT.t0 = now;
  if (key !== LT.key) { LT.key = key; ltSave(); LT.n = 0; }
  else if (key && ++LT.n >= 15) { ltSave(); LT.n = 0; }
  ltPaint();
}
function ltSave() { try { if (COMP && COMP.persist) COMP.persist(); } catch (e) {} }
/* Arrête le compte et enregistre dès que l'app passe en arrière-plan. */
function ltStop() {
  var now = Date.now(), d = now - LT.t0;
  if (LT.key && d > 0) ltAdd(LT.key, Math.min(d, 5000));
  LT.key = null; LT.t0 = now;
  ltSave();
}
try {
  document.addEventListener('visibilitychange', function () { if (document.hidden) ltStop(); });
  window.addEventListener('pagehide', ltStop);
} catch (e) {}

var SVG_NS = 'http://www.w3.org/2000/svg';
var ROOT = null;      // conteneur DOM (#app)
var COMP = null;      // instance Component
var TPL_ROOT = null;  // racine du gabarit parsé
var BINDINGS = [];    // liaisons dynamiques enregistrées au rendu complet
var SOFT = false;     // vrai pendant un événement input (mise à jour douce)
var RB_FOCUS_SEED = 0;

/* --------- Résolution d'expressions ({{ a.b.c }}) contre une pile de portées --------- */
function resolveExpr(expr, scope) {
  expr = expr.trim();
  if (expr === 'true') return true;
  if (expr === 'false') return false;
  var parts = expr.split('.');
  var head = parts[0];
  var val, found = false;
  for (var i = scope.length - 1; i >= 0; i--) {
    if (scope[i] != null && Object.prototype.hasOwnProperty.call(scope[i], head)) {
      val = scope[i][head]; found = true; break;
    }
  }
  if (!found) return undefined;
  for (var j = 1; j < parts.length; j++) {
    if (val == null) return undefined;
    val = val[parts[j]];
  }
  return val;
}

/* Remplace toutes les occurrences {{ ... }} d'une chaîne (texte ou valeur d'attribut). */
function interpolate(str, scope) {
  return str.replace(/\{\{([^}]*)\}\}/g, function (_, e) {
    var v = resolveExpr(e, scope);
    return (v === undefined || v === null) ? '' : v;
  });
}

/* --------- Rendu complet : reconstruit tout le DOM et ré-enregistre les liaisons --------- */
function fullRender() {
  if (window.RBInterface) window.RBInterface.beforeRender(ROOT, COMP);
  var vals = COMP.renderVals();
  BINDINGS = [];
  ROOT.textContent = '';
  var scope = [vals];
  var kids = TPL_ROOT.childNodes;
  for (var i = 0; i < kids.length; i++) renderNode(kids[i], scope, ROOT, false);
  // Respecte prefers-reduced-motion : fige les animations SVG (SMIL) sur une pose
  try {
    if (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) {
      var anims = ROOT.querySelectorAll('svg.rb-anim');
      for (var a = 0; a < anims.length; a++) {
        if (anims[a].setCurrentTime) anims[a].setCurrentTime(3.4);
        if (anims[a].pauseAnimations) anims[a].pauseAnimations();
      }
    }
  } catch (e) {}
  try { if (COMP && COMP.syncHistory) COMP.syncHistory(); } catch (e) {}
  try { if (COMP && COMP.setupTocSpy) COMP.setupTocSpy(); } catch (e) {}
  // Le canevas de signature vient d'être recréé : recâble les gestes et redessine les traits
  try { if (COMP && COMP.sigRefresh) COMP.sigRefresh(); } catch (e) {}
  // La liste de noms du registre est faite à la main, hors du gabarit : elle reste à l'écran jusqu'au toucher
  try { if (COMP && COMP.state.attSug.length + COMP.sugNotes().length) COMP.renderSuggestionsUI(); } catch (e) {}
  // La page du manuel garde sa place si l'écran se reconstruit pendant la lecture
  try { if (COMP && COMP.cadrerManuel) COMP.cadrerManuel(); } catch (e) {}
  // Le gabarit vient d'etre reconstruit : la scene 3D de l'accueil doit
  // retrouver son emplacement, sans etre recreee ni rechargee.
  try { if (window.RBScene3D) window.RBScene3D.monter(ROOT); } catch (e) {}
  if (window.RBInterface) window.RBInterface.afterRender(ROOT, COMP);
}

/* --------- Mise à jour douce : réévalue les liaisons en place (aucun nœud recréé) --------- */
function softRender() {
  var vals = COMP.renderVals();
  for (var i = 0; i < BINDINGS.length; i++) {
    var b = BINDINGS[i];
    var sc = [vals].concat(b.scope.slice(1)); // portée de base fraîche, cadres de boucle conservés
    var out = interpolate(b.tmpl, sc);
    if (b.kind === 'text') b.node.nodeValue = insec(out);
    else if (b.kind === 'value') { if (b.node.value !== out) b.node.value = out; }
    else b.node.setAttribute(b.name, out);
  }
}

/* Espaces insécables : sur un téléphone, « : », « ? », « », un numéro de page ou une unité ne passent jamais seuls à la ligne. */
function insec(t) {
  return String(t).replace(/ ([:;?!»])/g, '\u00a0$1').replace(/« /g, '«\u00a0').replace(/(\bp\.|±) (?=\d)/g, '$1\u00a0')
    .replace(/(\d) (?=(?:V|A|mm|cm|m|po|pi|lb|psi|h|min|s|%|km\/h|L\/min)(?![A-Za-zÀ-ÿ0-9]))/g, '$1\u00a0');
}

/* --------- Rendu récursif d'un nœud de gabarit --------- */
function renderNode(tnode, scope, parentDom, svg) {
  // Texte
  if (tnode.nodeType === 3) {
    var text = tnode.nodeValue;
    if (text.indexOf('{{') === -1) {
      if (text.length) parentDom.appendChild(document.createTextNode(insec(text)));
    } else {
      var tn = document.createTextNode(insec(interpolate(text, scope)));
      BINDINGS.push({ kind: 'text', node: tn, tmpl: text, scope: scope });
      parentDom.appendChild(tn);
    }
    return;
  }
  if (tnode.nodeType !== 1) return; // ignore commentaires, etc.

  var tag = tnode.tagName.toLowerCase();

  // Conditionnel <sc-if value="{{ cond }}">
  if (tag === 'sc-if') {
    var cond = resolveExpr(getRawAttr(tnode, 'value'), scope);
    if (cond) renderChildren(tnode, scope, parentDom, svg);
    return;
  }
  // Boucle <sc-for list="{{ arr }}" as="x">
  if (tag === 'sc-for') {
    var list = resolveExpr(getRawAttr(tnode, 'list'), scope) || [];
    var as = tnode.getAttribute('as') || 'item';
    for (var k = 0; k < list.length; k++) {
      var frame = { __rbIndex: k }; frame[as] = list[k];
      renderChildren(tnode, scope.concat([frame]), parentDom, svg);
    }
    return;
  }

  // Élément normal (HTML ou SVG)
  var childSvg = svg || tag === 'svg';
  var el = childSvg ? document.createElementNS(SVG_NS, tag) : document.createElement(tag);
  if (/^(button|a|input|textarea|select)$/.test(tag)) {
    if (!tnode.__rbFocusKey) tnode.__rbFocusKey = ++RB_FOCUS_SEED;
    el.setAttribute('data-rb-focus', tnode.__rbFocusKey + ':' + scope.map(function (s) { return s.__rbIndex == null ? '' : s.__rbIndex; }).join('.'));
  }
  var baseStyle = '';

  var attrs = tnode.attributes;
  for (var a = 0; a < attrs.length; a++) {
    var name = attrs[a].name, raw = attrs[a].value;
    var lname = name.toLowerCase();
    if (lname.indexOf('hint-placeholder') === 0) continue;

    if (lname === 'sc-html') {
      el.innerHTML = richHtml(interpolate(raw, scope));
      el.__scHtml = true;   // ne pas rendre d'enfants de gabarit par-dessus
    } else if (lname === 'onclick') {
      (function (fn, node) { node.addEventListener('click', function (e) { if (typeof fn === 'function') fn(e); }); })(resolveExpr(stripBraces(raw), scope), el);
    } else if (lname === 'oninput') {
      (function (fn, node) {
        node.addEventListener('input', function (e) {
          SOFT = true;
          try { if (typeof fn === 'function') fn(e); } finally { SOFT = false; }
        });
      })(resolveExpr(stripBraces(raw), scope), el);
    } else if (lname === 'style-hover') {
      el.__hover = interpolate(raw, scope);
    } else if (lname === 'value') {
      var vv = interpolate(raw, scope);
      el.value = vv;
      if (raw.indexOf('{{') !== -1) BINDINGS.push({ kind: 'value', node: el, tmpl: raw, scope: scope });
    } else {
      var out = raw.indexOf('{{') !== -1 ? interpolate(raw, scope) : raw;
      el.setAttribute(name, out);
      if (name === 'style') baseStyle = out;
      if (raw.indexOf('{{') !== -1) BINDINGS.push({ kind: 'attr', node: el, name: name, tmpl: raw, scope: scope });
    }
  }

  // Survol (style-hover) : superpose puis restaure le style de base
  if (el.__hover) {
    (function (node, base, hover) {
      node.addEventListener('mouseenter', function () { node.setAttribute('style', base + ';' + hover); });
      node.addEventListener('mouseleave', function () { node.setAttribute('style', base); });
    })(el, baseStyle, el.__hover);
  }

  // Repli gracieux si une image du manuel est absente
  if (tag === 'img') addImgFallback(el);

  parentDom.appendChild(el);
  if (!el.__scHtml) renderChildren(tnode, scope, el, childSvg);
}

function renderChildren(tnode, scope, parentDom, svg) {
  var kids = tnode.childNodes;
  for (var i = 0; i < kids.length; i++) renderNode(kids[i], scope, parentDom, svg);
}

/* Récupère la valeur brute d'un attribut sans le déballer de {{ }}. */
function getRawAttr(node, name) { return stripBraces(node.getAttribute(name) || ''); }
function stripBraces(s) { var m = /^\s*\{\{([^}]*)\}\}\s*$/.exec(s); return m ? m[1].trim() : s.trim(); }

/* Figures refaites parce qu'elles étaient coupées. Les appareils gardent les images déjà téléchargées : un fichier
   qui change porte donc un nouveau nom, ici « -2 ». Les numéros sont ceux des pages du manuel français. */
var FIGURES_REFAITES = { "img/fig/": [1, 13, 29, 44, 54], "img/fig-en/": [17, 29, 31, 32, 39, 44, 63, 74] };
function figureFichier(dossier, page) { return dossier + "p" + (page < 10 ? "0" + page : page) + (FIGURES_REFAITES[dossier].indexOf(page) < 0 ? "" : "-2") + ".jpg"; }
/* L'image française de la même page, quand l'anglaise manque (p54.5 : le dessin seul de la page 54). */
function imageFrancaise(src) { var m = /\/fig-en\/p0?(\d+)/.exec(src); return m ? figureFichier("img/fig/", +m[1]) : src.replace("/manual-en/", "/manual/"); }

/* Placeholder si les photos du manuel (hors export) ne sont pas présentes. */
function addImgFallback(img) {
  img.addEventListener('error', function () {
    // Repli langue : si une planche/figure ANGLAISE manque, on tente la version FRANÇAISE
    // avant d'afficher un espace réservé. (img/manual-en → img/manual, img/fig-en → img/fig)
    var cur = img.getAttribute('src') || '';
    if (!img.__langFb && /\/(manual|fig)-en\//.test(cur)) {
      img.__langFb = true;
      img.src = imageFrancaise(cur);
      return;
    }
    if (img.__fb) return; img.__fb = true;
    var label = (img.getAttribute('alt') || 'Image du manuel');
    var svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="440">' +
      '<rect width="640" height="440" fill="#dcd6c6"/>' +
      '<rect x="10" y="10" width="620" height="420" fill="none" stroke="#b5641b" stroke-width="2" stroke-dasharray="8 8"/>' +
      '<text x="320" y="205" text-anchor="middle" font-family="Archivo,sans-serif" font-size="22" font-weight="800" fill="#5c5645">' + esc(label) + '</text>' +
      '<text x="320" y="240" text-anchor="middle" font-family="monospace" font-size="13" fill="#8f866f">Photo du manuel, à ajouter dans /img</text></svg>';
    img.src = 'data:image/svg+xml;utf8,' + encodeURIComponent(svg);
  });
}
/* Langue et titre de la page : onglet, lecteur d'écran, application installée. */
function langueDuDocument(l) {
  try {
    document.documentElement.setAttribute('lang', l);
    document.title = l === 'en' ? 'Operator training, RodBot LP' : 'Formation opérateur, RodBot LP';
  } catch (e) {}
}
function esc(s) { return String(s).replace(/[<>&]/g, function (c) { return { '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c]; }); }
/* Texte enrichi des leçons : **gras** et ##gras rouge## (mots-clés / sécurité).
   On échappe d'abord le HTML, puis on convertit nos marqueurs, contenu maison, sûr. */
function richHtml(s) {
  s = esc(insec(s));
  s = s.replace(/##([^#]+)##/g, '<strong style="color:#C8211F">$1</strong>');
  s = s.replace(/\*\*([^*]+)\*\*/g, '<strong style="color:#1D1E1B;font-weight:800">$1</strong>');
  return s;
}

/* --------- Classe de base : setState déclenche le rendu (doux ou complet) --------- */
class DCLogic {
  constructor(props) { this.props = props || {}; }
  setState(patch, cb) {
    var next = (typeof patch === 'function') ? patch(this.state) : patch;
    for (var k in next) this.state[k] = next[k];
    if (SOFT) softRender(); else fullRender();
    if (typeof cb === 'function') cb();
  }
}


/* Enrichissement additif des leçons (texte détaillé + figures du manuel).
   Clé "moduleIndex-sectionIndex". Rempli à partir du manuel OM 10667.
   Fusionné dans renderVals() sans modifier les données MODULES d'origine. */
/* ============ RÈGLES DE CONCEPTION DES QUIZ (à respecter pour TOUTE modification) ============
   1. UNE NOTION = UNE SEULE QUESTION PAR MODULE. Jamais deux questions qui mesurent
      le même fait, et jamais une option ou une rétroaction qui donne la réponse
      d'une autre question du même module.
   2. BUT (critère validé par l'utilisateur) : évaluer la formation et la lecture
      du manuel, sans être trop technique. Prioriser ce qui AMÉLIORE LES OPÉRATIONS
      et PRÉVIENT LES ACCIDENTS : gestes, boutons, décisions, dépannages. Les
      limites chiffrées sont bonnes, idéalement posées en décision. L'entretien de
      base est fait par les opérateurs : questions d'entretien pertinentes.
   2b. EXCLUS : premiers soins, règles administratives, vocabulaire/pictogrammes,
      nomenclature (numéros de joints, anatomie), fonctionnement interne (valves,
      circuits), trivia de specs sans enjeu (psi, L/min, vitesses, graisses).
   2c. L'équipement est utilisé SOUS TERRE : aucune question sur l'utilisation en
      surface ou en extérieur (météo, orage, vent, soleil).
   2d. Toute nouvelle question ou remplacement : PROPOSER à l'utilisateur et faire
      VALIDER avant la mise en ligne.
   3. Distracteurs = erreurs de terrain crédibles, EXACTEMENT fausses selon le manuel.
   4. La bonne réponse ne doit pas être repérable à sa forme (jamais la plus longue).
   5. Phrases courtes, mots simples, JAMAIS de tiret long. FR et EN jumelles
      (mêmes options, même ordre, même index correct ; champ page = page FR).
   6. Chaque question cite la page exacte du manuel qui prouve la bonne réponse. */
var QUIZ2 = /*__QUIZ2__*/{"0":[{"type":"qcm","text":"Un collègue appuie sur l'arrêt d'urgence de la FOREUSE. Que fait le RodBot ?","options":["Il continue : les deux machines sont indépendantes","Il s'arrête aussi : les deux circuits e-Stop sont reliés","Il termine le mouvement en cours puis se met en veille"],"correct":1,"page":6,"fb":"Le câble de liaison relie les circuits d'arrêt d'urgence du RodBot et de la foreuse. Un e-Stop arrête les deux machines."},{"type":"qcm","text":"Premier chantier avec le mode TRAJECTOIRE. Que faut-il faire avant de l'utiliser ?","options":["Rien : les points du parcours sont mémorisés en usine","Enregistrer soi-même les points requis du parcours","Demander au service d'entretien de programmer la trajectoire"],"correct":1,"page":6,"fb":"C'est l'opérateur qui enregistre les points, en déplaçant le mât en commande DIRECTE ou LINÉAIRE. Le RodBot calcule ensuite seul le chemin entre ces points."},{"type":"multi","text":"Limites d'utilisation au quotidien : cochez toutes les affirmations exactes.","options":["L'électroaimant lève au maximum 120 lb","Le bac peut contenir 50 tiges","Les tiges prévues font 5 po de diamètre et 6 pi de long","On peut prendre une tige plus longue si elle est légère","La machine détecte seule une surcharge du bac"],"correct":[0,2],"page":8,"fb":"Aimant : 120 lb maximum. Bac : 35 tiges de 5 po sur 6 pi. Rien ne détecte une surcharge à votre place : respecter les limites."},{"type":"qcm","text":"On vous demande de lever une pièce d'équipement de 350 lb avec le mât. Que répondez-vous ?","options":["Non : la limite à usage général est 308 lb","Oui, en vitesse Lente (Turtle)","Oui, si la pièce est solidement fixée au grappin"],"correct":0,"page":8,"fb":"308 lb est la charge maximale en levage à usage général. 350 lb dépasse la limite : on refuse, peu importe la vitesse ou la fixation."},{"type":"qcm","text":"Il faut franchir une rampe à 30 degrés. Le bac est plein. Que faites-vous ?","options":["Franchir : la limite avec bac plein est 35 degrés","Ne pas franchir : la limite avec bac plein est 28 degrés","Franchir en mode Lent (Turtle) pour compenser"],"correct":1,"page":9,"fb":"Bac plein : 28 degrés maximum. Bac vide : 35 degrés. Manipulation des tiges : 15 degrés. Le mode Lent ne change pas ces limites."}],"1":[{"type":"qcm","text":"La machine est sous tension et en marche. Un capot de sécurité cache la pièce à vérifier. Que dit le manuel ?","options":["Le retirer, puis ne toucher à rien à l'intérieur du capot","Ne pas le retirer tant que la machine est sous tension","Le retirer, mais seulement si le mât reste immobile"],"correct":1,"page":11,"fb":"Le manuel est clair. On ne retire jamais une protection ou un capot quand la machine est sous tension et en marche."},{"type":"qcm","text":"Fin d'un long quart : vous êtes épuisé et peu concentré. Il reste des tiges à déplacer. Que faites-vous ?","options":["Continuer en mode Lent (Turtle), c'est plus sécuritaire","Continuer, mais en faisant des pauses plus souvent qu'à l'habitude","Ne pas opérer : il faut être en bonne condition physique et mentale"],"correct":2,"page":11,"fb":"Le manuel exige d'être en bonne condition physique et mentale pour opérer, et jamais sous l'influence d'alcool ou de drogues. La fatigue cause des erreurs de commande."},{"type":"qcm","text":"Vous frappez un arrêt d'urgence pendant que le mât bouge. Que se passe-t-il ?","options":["Le mouvement en cours se termine, puis la machine s'arrête","Tout mouvement de la machine s'arrête immédiatement","Seul le mât s'arrête, les chenilles restent commandables"],"correct":1,"page":12,"fb":"Un arrêt d'urgence interrompt immédiatement tout mouvement de la machine. Le manuel en compte quatre, placés aux points clés pour l'opérateur."},{"type":"multi","text":"Avant de remettre le RodBot en service : cochez toutes les consignes exactes.","options":["Modifier l'équipement soi-même pour l'adapter au chantier","Nettoyer les déversements et fuites d'huile","Résoudre tout dysfonctionnement constaté","N'utiliser que des pièces identiques ou équivalentes aux pièces d'origine"],"correct":[1,2,3],"page":11,"fb":"Fuites nettoyées, défauts corrigés, pièces identiques ou équivalentes avant la remise en service. Aucune modification arbitraire de l'équipement."},{"type":"qcm","text":"Des collègues circulent près de la zone de travail. Qui doit s'assurer que personne ne s'y trouve pendant que le RodBot bouge ?","options":["Le superviseur du chantier","Le système de sécurité de la machine","L'opérateur"],"correct":2,"page":11,"fb":"Le manuel confie cette responsabilité à l'opérateur : se tenir informé des conditions et de la présence de personnel dans la zone. Aucun système ne le fait à sa place."}],"2":[{"type":"vf","text":"Après le réarmement (déverrouillage) d'un bouton d'arrêt d'urgence, le circuit de sécurité du robot se réactive de lui-même.","options":["Vrai","Faux"],"correct":1,"page":15,"fb":"Faux. Après le réarmement d'un arrêt d'urgence, il faut appuyer de nouveau sur le bouton de réinitialisation de sécurité pour réactiver le circuit de sécurité."},{"type":"qcm","text":"Vous devez appuyer sur le bouton de réinitialisation de sécurité. Où se trouve-t-il ?","options":["Sur le panneau de commande basse tension","Sur la télécommande radio","Près des leviers hydrauliques, à l'arrière"],"correct":0,"page":14,"fb":"Il est sur le panneau de commande basse tension, avec le sélecteur de commande et l'écran IHM."},{"type":"qcm","text":"Mise sous tension faite, sélecteur sur À DISTANCE, télécommande allumée. Rien ne bouge et aucune erreur. Qu'avez-vous oublié ?","options":["Appuyer sur le bouton de réinitialisation de sécurité","Passer le sélecteur Rapide/Lent sur Rapide (Rabbit)","Retirer puis remettre la clé de la télécommande"],"correct":0,"page":15,"fb":"Au démarrage, le circuit de sécurité doit être mis en place avec le bouton de réinitialisation. Sans lui, aucun mouvement n'est possible."},{"type":"qcm","text":"L'icône No Radio s'affiche sur l'écran tactile du panneau principal. Quelle en est la cause ?","options":["La batterie de la télécommande radio est complètement à plat","L'interrupteur de commande par l'opérateur est sur LOCAL","Le récepteur radio du panneau principal est défectueux"],"correct":1,"page":15,"fb":"L'icône No Radio apparaît quand l'interrupteur de commande par l'opérateur est sur LOCAL : les ordres de mouvement de la télécommande sont alors ignorés."},{"type":"qcm","text":"Urgence pendant que vous êtes devant le panneau de commande. Quel est le geste le plus rapide ?","options":["Courir frapper l'arrêt d'urgence du châssis","Tourner le sélecteur de commande sur LOCAL","Frapper l'arrêt d'urgence du panneau, sous l'écran IHM"],"correct":2,"page":12,"fb":"Frappez toujours l'arrêt d'urgence le plus proche. Devant le panneau, c'est celui situé juste sous l'écran tactile IHM."}],"3":[{"type":"qcm","text":"L'opérateur veut éteindre la télécommande pour économiser sa batterie, sans arrêter la foreuse. Que doit-il faire ?","options":["Appuyer directement sur le bouton d'arrêt d'urgence de la télécommande","Retirer la clé physique située en haut à gauche de la télécommande","Mettre OPERATOR CONTROL sur LOCAL, puis éteindre la RRC"],"correct":2,"page":18,"fb":"Il faut d'abord mettre OPERATOR CONTROL sur LOCAL, puis désactiver la RRC via son bouton d'arrêt d'urgence. En REMOTE, cet arrêt d'urgence stopperait aussi la foreuse, et retirer la clé déclenche un arrêt."},{"type":"qcm","text":"La télécommande vous échappe et tombe au sol. Que fait le système ?","options":["Rien, tant que personne n'enfonce un arrêt d'urgence","Arrêt de sécurité : l'hydraulique du RodBot est coupée","Le RodBot et la foreuse s'arrêtent par l'arrêt d'urgence câblé"],"correct":1,"page":19,"fb":"L'interrupteur d'inclinaison détecte la chute : arrêt de sécurité, l'alimentation hydraulique du RodBot est coupée. L'arrêt d'urgence câblé de la foreuse n'est pas déclenché."},{"type":"qcm","text":"Le voyant ambre sur le dessus du RodBot clignote. Qu'est-ce que cela signifie ?","options":["La liaison radio avec la télécommande vient d'être perdue en cours de fonctionnement","Le mât est en TRAJECTOIRE ou la machine se déplace en RALENTI","La batterie de la télécommande radio est presque à plat"],"correct":1,"page":20,"fb":"Le clignotement indique que le mât est en mode TRAJECTOIRE ou que la machine se déplace en mode RALENTI. Fixe signifie mode À DISTANCE actif, éteint signifie mode LOCAL."},{"type":"qcm","text":"Vous appuyez sur le bouton ON, mais la télécommande ne s'allume pas. Quelle est la cause selon le manuel ?","options":["La clé physique, en haut à gauche, n'est pas en place","Le sélecteur OPERATOR CONTROL est resté sur LOCAL","Le bouton de réinitialisation de sécurité n'a pas été enfoncé"],"correct":0,"page":18,"fb":"Sans la clé, la télécommande ne s'allume pas. Sur LOCAL, elle s'allume quand même : le RodBot ignore seulement ses commandes. La réinitialisation de sécurité concerne la machine, pas la télécommande."},{"type":"cloze","text":"En fonctionnement, la télécommande perd la radio ou s'éteint (batterie à plat). La machine réagit comme à un _____.","options":["arrêt d'urgence","passage en mode LOCAL","retour en veille"],"correct":0,"page":44,"fb":"Une perte de liaison radio ou une batterie à plat en fonctionnement est traitée comme un arrêt d'urgence. Suivez la procédure de remplacement de batterie pour éviter de le déclencher."}],"4":[{"type":"qcm","text":"Après des défauts de réseau CAN au démarrage, la colonne ÉTAT du tableau des alarmes affiche plusieurs défauts comme Inactifs. Que faut-il faire avant de reprendre le fonctionnement ?","options":["Redémarrer la machine pour vider la liste des défauts","Effacer uniquement les défauts encore actifs","Sélectionner et effacer chaque défaut, actif ou inactif"],"correct":2,"page":27,"fb":"Un défaut résolu passe à Inactif mais reste dans la liste. Il faut sélectionner chaque ligne puis appuyer sur Effacer le défaut, pour tous les défauts actifs et inactifs, avant de reprendre le fonctionnement."},{"type":"cloze","text":"Après une collision, on vérifie la position réelle du mât et les obstacles dans la vue _____.","options":["TRAJECTOIRE","ALARMES","DIAGNOSTIC"],"correct":0,"page":28,"fb":"La vue TRAJECTOIRE montre le mât et les obstacles en 3D, en temps réel. On l'ouvre par le bouton au coin inférieur gauche de l'IHM."},{"type":"vf","text":"Le bouton NEUTRALISER LES LIMITES D'ARTICULATION reste actif tant que l'opérateur ne le désactive pas manuellement.","options":["Vrai","Faux"],"correct":1,"page":32,"fb":"Faux. Ce bouton autorise la course complète jusqu'aux butées mécaniques, mais il se réinitialise automatiquement dès que l'opérateur quitte l'écran d'étalonnage."},{"type":"qcm","text":"Une valve du mode MÂT tombe en défaut pendant que vous travaillez en mode MÂT. Que faites-vous ?","options":["C'est normal : les valves affichent souvent des défauts","Arrêter et faire vérifier : ce défaut est sérieux","Contourner le défaut et continuer le travail"],"correct":1,"page":41,"fb":"Hors de son mode, une valve en défaut est normale. Dans son mode désigné (ex. PIVOTEMENT en mode MÂT), c'est sérieux : arrêter et faire vérifier."},{"type":"qcm","text":"Le mât devient saccadé en mode LINÉAIRE alors que tout est calibré. Que prévoit le manuel ?","options":["Faire le réglage des articulations (PPU)","Graisser les points d'articulation du mât","Passer en mode DIRECT pour finir le quart"],"correct":0,"page":35,"fb":"Le manuel prévoit un réglage des articulations (étalonnage des PPU), pas un graissage. Pendant ce réglage, les articulations bougent sans commande : personne dans la zone."}],"5":[{"type":"order","text":"Remettez dans l'ordre les étapes de la séquence de mise en marche.","options":["Appuyer sur le bouton de réarmement de sécurité du panneau","Vérifier que l'arrêt d'urgence de la télécommande est déverrouillé","Appuyer sur le bouton vert de démarrage","Raccorder le câble de liaison au coffret d'alimentation de la foreuse","Attendre l'allumage de l'écran de l'IHM (environ 30 secondes)"],"correct":[3,4,1,2,0],"page":49,"fb":"Raccorder le câble, attendre l'IHM environ 30 secondes, vérifier l'arrêt d'urgence de la télécommande, appuyer sur le bouton vert, puis sur le réarmement de sécurité. La séquence se termine toujours en mode VEILLE."},{"type":"qcm","text":"En mode STABILISATEURS, vous poussez la manette des chenilles. Que se passe-t-il ?","options":["La machine avance en vitesse Lente","Rien : ce mode ne commande que les vérins","Le mode passe automatiquement en RALENTI"],"correct":1,"page":50,"fb":"Chaque mode restreint les fonctions : STABILISATEURS ne traite que les commandes des quatre vérins de stabilisation. Les autres manettes restent sans effet."},{"type":"vf","text":"En mode VEILLE, l'arrêt d'urgence et l'interrupteur d'inclinaison sont inactifs puisque aucune commande de la télécommande n'est traitée.","options":["Vrai","Faux"],"correct":1,"page":54,"fb":"Faux. En VEILLE les commandes de mouvement ne sont pas traitées, mais toutes les fonctions de sécurité restent actives, y compris l'arrêt d'urgence, l'interrupteur d'inclinaison et les feux."},{"type":"qcm","text":"Un levier de distributeur hydraulique a été actionné alors que la machine était en mode TÉLÉCOMMANDE. Elle est maintenant en arrêt de protection. Comment rétablir le fonctionnement ?","options":["Relâcher le levier et attendre que le système se réarme automatiquement","Passer le sélecteur sur LOCAL puis appuyer sur le réarmement de sécurité","Couper puis rétablir l'alimentation électrique par le câble de liaison"],"correct":1,"page":50,"fb":"Actionner un levier manuel en mode TÉLÉCOMMANDE déclenche une erreur de valve et un arrêt de protection. Pour annuler : passer en LOCAL avec le commutateur du panneau, puis appuyer sur le réarmement de sécurité."},{"type":"cloze","text":"Une _____ doit séparer l'opérateur de la machine et de la foreuse pendant le travail.","options":["barrière","distance de 10 m","ligne peinte au sol"],"correct":0,"page":45,"fb":"Une barrière physique est exigée : le RodBot n'a aucun système de vision et ne détecte personne."}],"6":[{"type":"qcm","text":"L'opérateur pousse la bascule GRAPPIN vers le haut pendant plus d'une seconde, mais le grappin reste fermé. Quelle est la cause la plus probable ?","options":["L'ouverture du grappin n'est possible qu'en mode DIRECT","La bascule vers le haut commande la fermeture, pas l'ouverture","Le bouton vert GRAPPIN n'était pas maintenu enfoncé en même temps"],"correct":2,"page":55,"fb":"Le bouton vert GRAPPIN est une sécurité : il doit rester enfoncé pendant toute la manœuvre, sinon la commande est ignorée. Ouvrir : bouton vert plus bascule vers le haut au moins une seconde. Fermer : bouton vert plus bascule vers le bas."},{"type":"qcm","text":"Pendant un déplacement TRAJECTOIRE, vous relâchez le bouton jaune. Que devient la télécommande ?","options":["Elle passe en mode VEILLE, par sécurité","Elle revient en mode LINÉAIRE ou DIRECT","Elle déclenche un arrêt de sécurité du RodBot"],"correct":1,"page":64,"fb":"En relâchant le bouton jaune, la télécommande revient au mode LINÉAIRE ou DIRECT utilisé auparavant. Le mode TRAJECTOIRE peut être réactivé à tout moment."},{"type":"qcm","text":"La tâche est terminée. Que faire des points et des limites TRAJECTOIRE enregistrés ?","options":["Rien : ils s'effacent à la mise hors tension","Les garder : ils serviront au prochain chantier","Les supprimer : ils restent en mémoire"],"correct":2,"page":64,"fb":"Les réglages TRAJECTOIRE restent en mémoire même après une mise hors tension complète. Supprimez-les à la fin de chaque tâche, avant la configuration suivante."},{"type":"qcm","text":"En mode TRAJECTOIRE, dans quelle direction pousser le levier droit pour envoyer le mât vers le point FOREUSE ?","options":["Vers le haut","Vers la droite","Vers la gauche"],"correct":2,"page":64,"fb":"Levier droit vers la gauche : FOREUSE. Vers la droite : PLATEAU. Le mouvement ne démarre que si une trajectoire sans collision est possible."},{"type":"qcm","text":"Pour définir le point FOREUSE en mode TRAJECTOIRE, comment saisir la tige ?","options":["Par son centre, à 5 cm (2 po) près","Par l'extrémité filetée","N'importe où : le grappin se centre tout seul"],"correct":0,"page":60,"fb":"La tige doit être saisie par son centre, à 5 cm (2 po) près. Sinon, le point FOREUSE enregistré sera faussé."}],"7":[{"type":"qcm","text":"Vous allez laver le RodBot au jet. Que faut-il faire d'abord ?","options":["Rien de spécial : le lavage n'est pas un entretien","Mettre hors tension, débrancher et cadenasser (LOTO)","Mettre la machine en mode VEILLE et rester à côté"],"correct":1,"page":71,"fb":"Le lavage compte comme un entretien : hors tension, alimentation débranchée et cadenassage-étiquetage (LOTO) obligatoires."},{"type":"vf","text":"Machine hors tension, débranchée et cadenassée : on peut travailler sur un vérin sans autre précaution.","options":["Vrai","Faux"],"correct":1,"page":71,"fb":"Faux. Certains vérins gardent de l'énergie hydraulique emmagasinée, même hors tension (valves d'équilibrage). Le cadenassage ne libère pas cette énergie."},{"type":"vf","text":"Les codeurs rotatifs étant résistants à l'eau, on peut diriger le jet du nettoyeur haute pression directement sur eux lors du lavage.","options":["Vrai","Faux"],"correct":1,"page":71,"fb":"Faux. Ne jamais asperger directement les composants électriques comme les codeurs ou le panneau : un jet direct peut endommager leurs joints d'étanchéité."},{"type":"multi","text":"Avant d'utiliser la machine, quelles vérifications sont QUOTIDIENNES ? Cochez toutes les bonnes réponses.","options":["Inspecter les flexibles, les conduites hydrauliques et les câbles électriques","Tester le RodBot sans tige pour vérifier qu'il bouge comme prévu","Tester tous les arrêts d'urgence","Lubrifier les points d'articulation et les couronnes d'orientation"],"correct":[0,1],"page":72,"fb":"Chaque jour : inspecter flexibles, conduites et câbles, puis tester la machine sans tige. Les arrêts d'urgence et le graissage sont hebdomadaires. Signaler immédiatement tout problème."},{"type":"order","text":"Remettez dans l'ordre les étapes d'un remorquage au sol.","options":["Réinstaller les bouchons du frein SAHR","Fixer solidement la machine au véhicule de remorquage","Retirer les bouchons SAHR des deux chenilles (clé M16)","Remorquer la machine"],"correct":[1,2,3,0],"page":78,"fb":"Fixer d'abord la machine, retirer ensuite les bouchons SAHR des deux chenilles, remorquer, puis réinstaller les bouchons. Sans les bouchons réinstallés, la machine n'a plus de freins."}]}/*__END_QUIZ2__*/;

var ENRICH = /*__ENRICH__*/{"0-0":{"blocks":[{"t":"sub","text":"ℹ️ Ce que fait la machine"},{"t":"ul","items":["Charge et décharge les tiges de forage **à votre place**.","Remplace la manutention manuelle : grande cause d'accidents de forage.","S'adapte aux foreuses, plateaux à tiges et palettes."]},{"t":"sub","text":"👉 Déplacement et alimentation"},{"t":"ul","items":["Sur **chenilles** : se repositionne dans la galerie.","Un **câble** vers la foreuse fournit l'hydraulique et l'électricité.","Commande principale : la radio-télécommande (**RRC**)."]},{"t":"sub","text":"📊 Chiffres à retenir"},{"t":"specs","rows":[["Diamètre de tige","5 po"],["Longueur de tige","6 pi max"],["Bac à tiges","amovible"]]},{"t":"warn","w":"note","text":"Le câble relie aussi les ##arrêts d'urgence## (e-Stop) des deux machines : RodBot et foreuse."},{"t":"links","items":[{"label":"Composants principaux","page":7},{"label":"Emplacements des arrêts d'urgence","page":12},{"label":"Caractéristiques techniques","page":8}]}],"figures":[{"page":1,"cap":"Le RodBot LP : mât robotisé, grappin, bac à tiges et chenilles (couverture du manuel)."}]},"0-1":{"blocks":[{"t":"sub","text":"Trois modes de commande"},{"t":"ul","items":[{"text":"**DIRECT** (à l'écran : Direct Mode)","sub":["Les manettes bougent chaque articulation du mât, une par une.","Comme un engin lourd classique."]},{"text":"**LINÉAIRE** (à l'écran : Linear)","sub":["La tige ou le tubage va en ligne droite : X, Y ou Z. Un seul mouvement de manette suffit.","Le système actionne plusieurs distributeurs hydrauliques en même temps.","L'opérateur garde le contrôle du poignet, de la rotation et de l'inclinaison du grappin."]},{"text":"**TRAJECTOIRE** (à l'écran : Path)","sub":["Le mât va seul d'une posture de départ à une posture finale définie.","Le RodBot calcule le trajet, pour gagner du temps.","Il évite seulement ce que le logiciel connaît (leçon 7.4)."]}]},{"t":"p","text":"Avant d'utiliser le mode **TRAJECTOIRE** :"},{"t":"ul","items":["L'opérateur définit et enregistre les points d'arrivée et de passage.","Pour cela, placer le mât en DIRECT ou en LINÉAIRE.","Ensuite, bouton jaune et manette droite : la tige va d'un point à l'autre (leçon 7.6).","Détails aux sections 11.6.3 (linéaire) et 11.6.4 (trajectoire)."]},{"t":"links","items":[{"label":"Commande LINÉAIRE en détail","page":57},{"label":"Réglages du mode TRAJECTOIRE","page":58},{"label":"Modes Rapide et Lent","page":19}]}],"figures":[]},"0-2":{"blocks":[{"t":"p","text":"L'illustration de la **page 7** identifie les principaux composants de la machine."},{"t":"sub","text":"Mât et grappin"},{"t":"ul","items":["Mât","Grappin","Piédestal"]},{"t":"sub","text":"Déplacement et stabilité"},{"t":"ul","items":["Chenilles","Vérins de stabilisation"]},{"t":"sub","text":"Tiges et rangement"},{"t":"ul","items":["Bac à tiges (la figure dit « bac à tubes »)","Compartiment de rangement"]},{"t":"sub","text":"Commande et signaux"},{"t":"ul","items":["Boîtier de télécommande","Panneau électrique 24 V","Voyant lumineux"]},{"t":"links","items":[{"label":"Segments du mât J1 à J6","page":13},{"label":"Panneau de commande basse tension","page":14},{"label":"Valves d'isolement hydraulique","page":16}]}],"figures":[{"page":7,"cap":"Vue d'ensemble : composants principaux du RodBot LP (grappin, mât, piédestal, bac à tiges, chenilles, vérins de stabilisation, panneau électrique 24 V, voyant, boîtier de télécommande)."}]},"0-3":{"blocks":[{"t":"specs","rows":[["Poids à vide","5800 lb"],["Poids avec bac vide","6500 lb"],["Longueur","116 po"],["Largeur","60 po"],["Hauteur minimale","90 po"]]},{"t":"specs","rows":[["Charge max., levage à usage général","308 lb"],["Charge max., levage de tiges par électroaimant","120 lb"],["Diamètre des tiges","5 po"],["Longueur des tiges","6 pi"],["Capacité du bac","35 tiges"],["Portée verticale max. (tige verticale, depuis le sol)","159 po"],["Portée horizontale max. (depuis l'axe central)","119 po"]]},{"t":"links","items":[{"label":"Pentes et specs du porteur","page":9},{"label":"Chargement du bac à tiges","page":65},{"label":"Levage et points d'ancrage","page":77}]}],"figures":[{"page":54,"cap":"Amplitude de mouvement du mât : rotation de 330° et portée, vues de dessus et de côté."}]},"0-4":{"blocks":[{"t":"specs","rows":[["Alimentation électrique","120 V c.a."],["Intensité maximale absorbée","4.5 A"],["Alimentation hydraulique","Depuis la pompe (non incluse) via l'ensemble de liaison (inclus)"],["Type de pompe requis","Cylindrée variable avec détection de charge"],["Plage de pression d'alimentation","2500-3000 psi"],["Débit maximal requis","80 L/min"],["Raccords hydrauliques","Pression (P), Réservoir (T), Drain de carter (T/Dr), Détection de charge (LS)"],["Longueur de l'ensemble de liaison","30 pi"]]},{"t":"specs","rows":[["Garde au sol","10 po"],["Transmission","Hydrostatique en circuit ouvert"],["Freins","À serrage par ressort, hydrostatiques"],["Pente max. de déplacement, bac vide","35° / 70 %"],["Pente max. de déplacement, bac plein","28° / 53 %"],["Pente max., manipulation des tiges","15° / 27 %"],["Longueur des chenilles","71 po"],["Écartement des chenilles","46 po"],["Largeur des chenilles","12 po"],["Vitesse max. de déplacement lent","2.8 km/h"],["Course des stabilisateurs","10.5 po"]]},{"t":"links","items":[{"label":"Pose de déplacement et stabilité","page":53},{"label":"Mise en marche du système","page":49},{"label":"Valves d'isolement hydraulique","page":16}]}],"figures":[]},"1-0":{"blocks":[{"t":"p","text":"Ce chapitre de **sécurité** couvre deux ajouts au manipulateur de tiges :"},{"t":"ul","items":["La **télécommande radio**.","La **planification de trajectoire**."]},{"t":"sub","text":"Exigences opérateur"},{"t":"ul","items":["L'opérateur doit avoir lu et compris le **manuel d'utilisation**.","Il doit respecter les calendriers d'entretien recommandés."]},{"t":"sub","text":"Personnel formé"},{"t":"ul","items":[{"text":"Seul du ##personnel formé## peut utiliser, entretenir et réparer le **RodBot** (« Rod Handler » au manuel).","sub":["Ce personnel doit connaître l'équipement et ses dangers.","Le personnel doit respecter les règles de sécurité et de santé, générales et locales."]}]},{"t":"warn","w":"note","text":"Le fabricant n'est pas responsable en cas d'##utilisation inappropriée##. Ni de modification arbitraire de l'équipement."},{"t":"links","items":[{"label":"Pratique sécuritaire de pleine conscience","page":11},{"label":"Emplacements des arrêts d'urgence","page":12}]}],"figures":[]},"1-1":{"blocks":[{"t":"p","text":"Le manuel utilise trois pictogrammes. Voici ce qu'ils veulent dire :"},{"t":"warn","w":"danger","text":"Situation mettant la **vie en danger** : doit impérativement être évitée."},{"t":"warn","w":"avert","text":"Information d'une **importance cruciale** pour la sécurité."},{"t":"warn","w":"warn","text":"Information visant à prévenir tout risque de **blessure** et/ou de **dommage matériel**."},{"t":"warn","w":"note","items":["Lire le manuel ne suffit pas : il faut aussi ##rester prudent##.","Respecter la réglementation régionale et les règles du site et de l'entreprise."]},{"t":"links","items":[{"label":"Consignes avant utilisation","page":11},{"label":"Pas de système de vision","page":63}]}],"figures":[{"page":10,"cap":"Pictogrammes de sécurité du manuel : DANGER, AVERTISSEMENT et ATTENTION."}]},"1-2":{"blocks":[{"t":"warn","w":"danger","items":["##Fluides sous pression## : une fuite d'huile haute pression peut injecter de l'huile sous la peau.","En cas de blessure, ##contacter immédiatement les urgences médicales##.","Ou aller à l'hôpital le plus proche, ou chez un médecin qui connaît cette blessure.","Risque de gangrène ou de réactions allergiques graves."]},{"t":"sub","text":"👉 Le tour, avant de démarrer"},{"t":"steps","items":["**Personnel.** C'est à l'opérateur de savoir qui est dans la zone, et dans quelles conditions.","**Flexibles, conduites et câbles.** Chercher les dommages et les fuites. Nettoyer les déversements et fuites d'huile avant la mise en service.","**Protections.** Tout est en place ? ##Ne jamais## retirer les protections et capots de sécurité quand le système est sous tension et en marche.","**Étiquettes.** ##Toujours## les lire et les comprendre toutes.","**Alarmes à l'écran.** ##Ne pas utiliser## la machine si la commande signale une erreur ou fonctionne mal. Résoudre tout dysfonctionnement avant toute remise en service."]},{"t":"sub","text":"L'opérateur"},{"t":"ul","items":["N'utiliser le système robotisé qu'après une ##formation complète## et une habilitation en règle.","Être en bonne condition physique et mentale.","##Jamais sous l'influence d'alcool ou de drogues##."]},{"t":"warn","w":"warn","text":"En extérieur : jamais par orage, ni par vents supérieurs à **65 km/h**."},{"t":"warn","w":"note","items":["##Aucun entretien ni réparation## sans autorisation ni qualification appropriée.","D'abord lire et comprendre les consignes de sécurité du fabricant.","Vérifier aussi la réglementation locale et celle de la mine.","Pièces de rechange : identiques ou équivalentes aux pièces d'origine seulement."]},{"t":"links","items":[{"label":"Les quatre arrêts d'urgence","page":12},{"label":"Entretien et inspections","page":71},{"label":"Guide de dépannage","page":67}]}],"figures":[{"page":54,"cap":"En rouge, vue de dessus et de côté : la zone que le mât peut atteindre."}]},"1-3":{"blocks":[{"t":"p","text":"Appuyer sur **un seul** de ces quatre boutons arrête aussitôt tout mouvement de la machine."},{"t":"warn","w":"warn","items":["L'##arrêt d'urgence## peut être **couplé** à la foreuse. Alors, un seul bouton arrête **les deux machines**.","Télécommande : son bouton rouge marche seulement si le panneau est sur **À DISTANCE (REMOTE)**."]},{"t":"links","items":[{"label":"Bouton de réarmement de sécurité","page":15},{"label":"Arrêt d'urgence de la RRC","page":18},{"label":"Interrupteur d'inclinaison","page":19}]}],"figures":[{"page":18,"cap":"Un des quatre arrêts d'urgence : le bouton rouge de la télécommande, au centre en bas."}]},"2-0":{"blocks":[{"t":"p","text":"Chaque mouvement du **mât** (bras robotisé) a un numéro, **J1** à **J6**, et un nom."},{"t":"p","text":"L'écran de la machine est en anglais. Le mot anglais est entre parenthèses."},{"t":"warn","w":"note","text":"Sur le dessin de la page 13, ARTICULATION veut dire **épaule**. JOINT ROTATIF veut dire **poignet**."},{"t":"links","items":[{"label":"Points zéro J1 à J6","page":31},{"label":"Limites de rotation du pivotement","page":32},{"label":"Amplitude de mouvement du mât","page":54}]}],"figures":[{"page":13,"cap":"Schéma des segments du mât et noms des fonctions"}]},"2-1":{"blocks":[{"t":"p","text":"L'interrupteur de **commande par l'opérateur** (OPERATOR CONTROL) est sur le panneau basse tension. Il a deux positions :"},{"t":"specs","rows":[["À DISTANCE (REMOTE)","La télécommande radio pilote le système robotisé."],["LOCAL","Les ordres de la télécommande sont ignorés. L'icône « No Radio » (pas de radio) s'affiche.\nLes leviers manuels font encore bouger la machine."]]},{"t":"warn","w":"warn","text":"Pour piloter par radio, l'interrupteur ##DOIT## être sur **À DISTANCE (REMOTE)**."},{"t":"sub","text":"Aussi sur ce panneau"},{"t":"ul","items":["**Écran** principal (IHM, ou HMI : interface homme-machine)","**Bouton de réarmement de sécurité** (bleu)","##Arrêt d'urgence##"]},{"t":"sub","text":"À l'intérieur"},{"t":"ul","items":["**PPU** : module de planification de trajectoire","**Récepteur radio**"]},{"t":"links","items":[{"label":"Activation de la télécommande","page":17},{"label":"Icône No Radio à l'IHM","page":15},{"label":"Voyant lumineux ambre","page":20}]}],"figures":[{"page":14,"cap":"Vue intérieure du panneau de commande principal"}]},"2-2":{"blocks":[{"t":"p","text":"Le **bouton bleu** du panneau porte le nom **RÉARMEMENT DE SÉCURITÉ**. Il active le **circuit de sécurité** du robot."},{"t":"p","text":"Le manuel et le quiz disent aussi « bouton de réinitialisation de sécurité ». En anglais : SAFETY RESET."},{"t":"warn","w":"danger","items":["##Ne jamais réarmer avant d'avoir trouvé la cause de l'arrêt.##","##Vérifier que la zone est libre## avant d'appuyer sur le bouton bleu."]},{"t":"ul","items":["**Au démarrage** : appuyer sur ce bouton pour mettre en place le circuit de sécurité.","**Après un arrêt d'urgence** : déverrouiller le champignon rouge, puis appuyer de nouveau sur le bouton bleu."]},{"t":"links","items":[{"label":"Mise en marche du système","page":49},{"label":"Emplacements des arrêts d'urgence","page":12},{"label":"Dépannage au démarrage","page":67}]}],"figures":[]},"2-3":{"blocks":[{"t":"p","text":"L'**écran tactile du panneau principal** (HMI/IHM, Interface Homme-Machine) montre les infos de commande."},{"t":"p","text":"L'opérateur peut y modifier certains paramètres."},{"t":"ul","items":["Indicateur : interrupteur de commande par l'opérateur sur « **LOCAL** »","Icône « Émetteur-récepteur radio non activé (**No Radio**) »"]},{"t":"warn","w":"note","text":"Voir **section 7** du manuel pour plus d'informations sur cet écran."},{"t":"links","items":[{"label":"Écran d'accueil de l'IHM","page":25},{"label":"Modes affichés à l'IHM","page":26},{"label":"Bouton des alarmes","page":27}]}],"figures":[{"page":15,"cap":"Écran du panneau principal : indicateur mode LOCAL et icône No Radio"}]},"2-4":{"blocks":[{"t":"p","text":"**Deux valves** ouvrent ou coupent l'huile hydraulique. Elles sont **normalement fermées**."},{"t":"specs","rows":[["Où","Au collecteur où se branchent les flexibles de liaison"],["Une valve","Débit vers les chenilles et les vérins"],["L'autre valve","Débit vers tous les autres éléments"]]},{"t":"p","text":"Le **MODE** choisi par l'opérateur les ouvre ou les ferme. Le système de sécurité aussi, s'il détecte une erreur."},{"t":"warn","w":"warn","items":["En cas de **coupure de courant**, les deux valves se ferment.","##Toute opération hydraulique devient alors impossible##.","On peut forcer l'ouverture d'une valve à la main : la tourner dans le **sens antihoraire**.","##Le système de sécurité ne peut plus fermer une valve forcée##."]},{"t":"links","items":[{"label":"Alimentation hydraulique requise","page":8},{"label":"Vitesses Hi/Lo des chenilles","page":53}]}],"figures":[{"page":16,"cap":"Soupape d'activation/d'isolation hydraulique du mât (normalement fermée ; se ferme en cas de coupure d'alimentation électrique)"}]},"3-0":{"blocks":[{"t":"p","text":"La **télécommande radio (RRC)** est conçue pour le RodBot."},{"t":"ul","items":["Elle résiste aux chocs, à la saleté, à l'humidité et à l'eau.","Ses manettes sont **entièrement proportionnelles** : plus on pousse, plus ça va vite.","Un ressort ramène les manettes à zéro."]},{"t":"warn","w":"warn","items":["Une **clé** est installée en haut à gauche. Sans elle, la télécommande ne s'allume pas.","##Ne jamais la retirer## quand la machine fonctionne : la liaison radio se coupe et un **arrêt se déclenche**."]},{"t":"links","items":[{"label":"Activer et fermer la RRC","page":18},{"label":"Remplacement de la batterie","page":44},{"label":"Jumeler une télécommande de rechange","page":82}]}],"figures":[{"page":17,"cap":"Vue d'ensemble de la télécommande radio (RRC)"}]},"3-1":{"blocks":[{"t":"sub","text":"👉 Allumer"},{"t":"steps","items":["Appuyer sur le bouton vert **COMMENCER** (« ON » au manuel), côté gauche de la télécommande.","Vérifier que le voyant DEL, en bas à gauche de l'écran, passe au **vert**.","Suivre l'écran de la télécommande : un nouvel appui sur **COMMENCER** l'associe au RodBot.","Mettre **OPERATOR CONTROL** (panneau électrique) sur **À DISTANCE (REMOTE)**."]},{"t":"p","text":"Sur **LOCAL**, la télécommande s'allume aussi. Mais la machine ignore ses ordres de mouvement."},{"t":"sub","text":"👉 Éteindre"},{"t":"steps","items":["Appuyer sur le bouton d'##arrêt d'urgence## de la télécommande.","Pour le déverrouiller, tourner la **tête rouge en forme de champignon**."]},{"t":"warn","w":"warn","text":"Ce bouton arrête aussi la **foreuse**. Pour ne pas l'arrêter, mettre d'abord le panneau sur **LOCAL**."},{"t":"links","items":[{"label":"Interrupteur LOCAL / À DISTANCE","page":14},{"label":"Arrêt d'urgence de la télécommande","page":18},{"label":"Remplacement de la batterie","page":44}]}],"figures":[{"page":18,"cap":"Bouton vert COMMENCER (« MARCHE » sur la figure) et bouton d'arrêt d'urgence de la télécommande"}]},"3-2":{"blocks":[{"t":"p","text":"Télécommande allumée et **OPERATOR CONTROL** (panneau) sur **À DISTANCE (REMOTE)** :"},{"t":"ul","items":["Ce bouton arrête le **RodBot** et la **foreuse mère**.","Il fait le même effet qu'un arrêt d'urgence câblé.","Il commande un **relais** du RodBot, en série avec les autres arrêts d'urgence."]},{"t":"warn","w":"danger","items":["En mode **LOCAL**, la communication radio est coupée : ce bouton ##NE fonctionne PAS##.","##Ne jamais compter dessus en LOCAL.## Utiliser un des trois autres arrêts d'urgence."]},{"t":"warn","w":"note","items":["Éteindre la télécommande sans couper le moteur : panneau sur **LOCAL**, puis appuyer sur ce bouton.","Utile pour changer une batterie faible ou l'économiser."]},{"t":"links","items":[{"label":"Les quatre arrêts d'urgence","page":12},{"label":"Bouton de réarmement de sécurité","page":15},{"label":"Interrupteur d'inclinaison","page":19}]}],"figures":[{"page":18,"cap":"Le bouton d'arrêt d'urgence de la télécommande (photo annotée du manuel)."}]},"3-3":{"blocks":[{"t":"p","text":"Un interrupteur choisit la vitesse : le **lapin** (Rabbit) ou la **tortue** (Turtle)."},{"t":"specs","rows":[["Rapide (Rabbit, lapin)","Vitesse maximale définie dans le menu Points de consigne des valves (section 8.5)"],["Lent (Turtle, tortue)","Vitesse de chaque articulation réduite de moitié (50 %)"],["Exception","Le grappin (pince) n'est pas ralenti"]]},{"t":"p","text":"Ce choix agit dans les modes DIRECT, LINÉAIRE et TRAJECTOIRE."},{"t":"links","items":[{"label":"Limite de la consigne de valve","page":34},{"label":"Courbes des manettes","page":33},{"label":"Commandes de la télécommande","page":21}]}],"figures":[{"page":19,"cap":"Sélecteur Rapide (Rabbit)/Lent (Turtle) et contrôle de limite de la soupape hydraulique directionnelle"}]},"3-4":{"blocks":[{"t":"p","text":"La télécommande a un **interrupteur d'inclinaison**. Il détecte une urgence : télécommande inclinée ou tombée."},{"t":"sub","text":"🛑 Ce qui se passe"},{"t":"ul","items":["Le RodBot passe en ##arrêt de sécurité## : l'alimentation hydraulique est coupée.","L'arrêt d'urgence câblé de la foreuse n'est ##PAS## déclenché."]},{"t":"sub","text":"👉 Pour repartir"},{"t":"steps","items":["Remettre la télécommande à l'horizontale, bien stable.","Ne toucher aucune manette.","Le système sort seul de l'arrêt et passe en mode **VEILLE** (à l'écran : Stand By)."]},{"t":"warn","w":"warn","text":"**À chaque début de quart** : vérifier que cet interrupteur fonctionne."},{"t":"links","items":[{"label":"Arrêt d'urgence de la télécommande","page":18},{"label":"Entretien et inspections","page":71}]}],"figures":[]},"3-5":{"blocks":[{"t":"p","text":"Un **voyant ambre** (orangé), sur le dessus du RodBot, montre qui commande la machine."},{"t":"specs","rows":[["Allumé fixe","Panneau sur À DISTANCE (REMOTE) : la télécommande commande"],["Éteint","Panneau sur LOCAL.\nLes leviers manuels font encore bouger la machine."],["Clignotant","Mât en mode TRAJECTOIRE, ou machine qui roule en mode RALENTI (à l'écran : Crawl)"]]},{"t":"links","items":[{"label":"Interrupteur LOCAL / À DISTANCE","page":14},{"label":"Mode RALENTI et points de consigne","page":63},{"label":"Composants principaux","page":7}]}],"figures":[{"page":20,"cap":"Le voyant ambre sur le dessus du RodBot : allumé en À DISTANCE, clignotant en TRAJECTOIRE ou en déplacement."}]},"3-6":{"blocks":[{"t":"p","text":"La télécommande a trois manettes proportionnelles : **JS1**, **JS2** et **JS3**."},{"t":"sub","text":"Boutons de mode, sur les côtés"},{"t":"specs","rows":[["ATTENTE","Mode VEILLE (Stand By)"],["DIRECT, LINÉAIRE","Les deux modes du mât"],["DÉP. LENTE","Mode RALENTI (Crawl), pour les chenilles. « Balayage » sur la figure"],["STABS","Mode STABILISATEURS (Jacks)"],["COMMENCER","Bouton vert de démarrage"]]},{"t":"sub","text":"Interrupteurs et boutons du centre"},{"t":"ul","items":["**AIMANT** : interrupteur de l'aimant","**AUX** : bascule libre, sans fonction","**KLAXON** et **GYROPHARE**","**PINCE** (bouton vert) : active le grappin","**TRAJ** (bouton jaune) : active la trajectoire","Sélecteur **Rapide** (lapin) / **Lent** (tortue)","Feux de travail (Work Lights)","##Arrêt d'urgence##"]},{"t":"warn","w":"danger","items":["##L'arrêt d'urgence coupe l'aimant.## La tige tombe si le grappin est ouvert.","Fermer le grappin **avant** de déplacer la tige."]},{"t":"warn","w":"note","items":["Un autre interrupteur **AIMANT** est sur la machine, au-dessus des flexibles de liaison.","Il a deux positions : **ARRÊT** et **SOUS TENSION**.","Le manuel le montre en photo. Il ne dit pas quand s'en servir."]},{"t":"sub","text":"Autour de l'écran"},{"t":"ul","items":["Témoins d'état et de batterie faible","Réglage de la luminosité et aide (Help)"]},{"t":"links","items":[{"label":"Modes Rapide et Lent","page":19},{"label":"Mode DIRECT du mât","page":56},{"label":"Fonctionnement TRAJECTOIRE","page":64},{"label":"Photo : interrupteur AIMANT","page":49}]}],"figures":[{"page":21,"cap":"Disposition des manettes JS1/JS2/JS3, boutons et interrupteurs de la télécommande"},{"page":22,"cap":"Détail des commandes de la télécommande radio"}]},"3-7":{"blocks":[{"t":"p","text":"L'**IHM** de la télécommande n'est **PAS** un écran tactile."},{"t":"p","text":"Les touches du clavier au-dessus de l'écran correspondent aux icônes affichées."},{"t":"p","text":"L'affichage change selon l'état du RodBot."},{"t":"p","text":"Il fournit les renseignements et options de commande pertinents."},{"t":"sub","text":"Position et trajectoire"},{"t":"ul","items":["Position de la foreuse et points de trajectoire (du plateau à la foreuse)","**Positions du plateau** (Rack Positions). La figure dit « râtelier »"]},{"t":"sub","text":"État du système"},{"t":"ul","items":["Indicateur d'**ÉTAT** du système","Indicateur de l'état de charge de la batterie","État du **grappin** et état de l'**aimant**"]},{"t":"sub","text":"Mode et sélection"},{"t":"ul","items":["Type de mode de fonctionnement et indicateur de mode","Mode **Lent** / **Rapide**","L'encadré jaune indique l'élément sélectionné"]},{"t":"sub","text":"👉 L'écran est en anglais : les mots à connaître"},{"t":"specs","rows":[["Drill Point","Point FOREUSE"],["Staging Point","Point ATTENTE"],["Rack Point 1, Rack Point 2","PLATEAU 1, PLATEAU 2"],["Upper Limit, Lower Limit","LIMITE SUPÉRIEURE, LIMITE INFÉRIEURE"],["Path","TRAJECTOIRE"],["Slew, Hoist, Tele","Pivotement, épaule, télescope"],["Wrist, Rotate, Tilt","Poignet, rotation et inclinaison de la pince"],["Hold","Maintenir le bouton"],["Ready","Prêt"]]},{"t":"links","items":[{"label":"Indicateurs de l'écran RRC","page":24},{"label":"Écran d'accueil de l'IHM","page":25},{"label":"Niveau de batterie affiché","page":44}]}],"figures":[{"page":23,"cap":"Écran (IHM) de la télécommande : correspondance touche / icône"},{"page":24,"cap":"Écran typique avec libellés des indicateurs d'état"}]},"3-8":{"blocks":[{"t":"p","text":"Le **niveau de la batterie** s'affiche en haut à gauche de l'écran de la télécommande. Il apparaît aussi en bas de l'écran du panneau."},{"t":"warn","w":"warn","text":"Batterie à plat ou contact radio perdu pendant le travail : la machine réagit comme à un ##arrêt d'urgence##."},{"t":"sub","text":"👉 Changer la batterie sans déclencher l'arrêt"},{"t":"steps","items":["Mettre **OPERATOR CONTROL** (panneau) sur **LOCAL**.","Éteindre la télécommande avec son bouton d'arrêt d'urgence.","Remplacer la batterie.","Déverrouiller l'arrêt d'urgence en le tournant. Rallumer la télécommande : bouton vert **COMMENCER** (« ON » au manuel).","Suivre l'écran de la télécommande : un nouvel appui sur **COMMENCER** l'associe au RodBot.","Vérifier que l'icône de liaison radio est revenue, au bas de l'écran du panneau.","Remettre **OPERATOR CONTROL** sur **À DISTANCE (REMOTE)**."]},{"t":"sub","text":"Charger et ranger"},{"t":"p","text":"Le coffret sur la machine contient un **chargeur**. Y insérer la batterie : la charge démarre seule."},{"t":"links","items":[{"label":"Activer et fermer la RRC","page":18},{"label":"Interrupteur LOCAL / À DISTANCE","page":14},{"label":"Témoins de batterie faible","page":21}]}],"figures":[{"page":44,"cap":"Chargeur et boîte de rangement de la télécommande radio"}]},"4-0":{"blocks":[{"t":"p","text":"Cet écran est en anglais. Ses boutons sont à gauche. Un appui ouvre la page, un autre appui ramène au menu."},{"t":"specs","rows":[["Settings","Paramètres système : courbes des manettes (section 8.4) et limites de consigne (8.5)"],["Diagnostics","État des composants : leçon 5.9"],["Alarms","Alarmes et défauts : leçon 5.2"],["Calibration","Calibrage : connexion administrateur requise"],["Login","Connexion"],["Path View","Vue TRAJECTOIRE en 3D : leçon 5.3"]]},{"t":"sub","text":"Ce que disent les couleurs"},{"t":"specs","rows":[["Télécommande : vert","Allumée et connectée"],["Télécommande : rouge","Non opérationnelle ou non autorisée"],["Contrôleur : vert","Systèmes opérationnels"],["Contrôleur : jaune","Chargement en cours ou avertissement (pas une erreur)"],["Contrôleur : rouge","Système hors tension ou en ERREUR"]]},{"t":"p","text":"Appuyer sur un cercle de couleur affiche le détail."},{"t":"sub","text":"Autres informations"},{"t":"ul","items":["En haut : le mode actif","À droite : la connexion radio et la puissance du signal","En bas : les versions logicielles **PLC** et **PPU** (module de planification de trajectoire)"]},{"t":"warn","w":"note","items":["Réservé à l'administrateur : calibrage des codeurs, réglage des articulations, contournement des valves.","Accès réservé au technicien : manuel p.26."]},{"t":"links","items":[{"label":"Écran de la télécommande","page":23},{"label":"Panneau de commande basse tension","page":14},{"label":"Modes de fonctionnement","page":50}]}],"figures":[{"page":25,"cap":"Écran d'accueil de l'IHM : barre supérieure d'état et boutons de navigation"}]},"4-1":{"blocks":[{"t":"p","text":"Le bouton « **ALARMES** » (Alarms) ouvre un tableau. Il aide à trouver une panne ou un risque de sécurité."},{"t":"p","text":"Chaque message est classé dans une de ces trois catégories :"},{"t":"ul","items":["Informations système","Avertissements système","Défauts système (System Faults)"]},{"t":"p","text":"Un défaut peut venir, par exemple :"},{"t":"ul","items":["du réseau **CAN**, au démarrage","d'une articulation actionnée à la main en mode télécommande"]},{"t":"sub","text":"👉 Effacer un défaut"},{"t":"steps","items":["Lire la colonne **ÉTAT** (State) : un défaut résolu s'affiche Inactif.","Appuyer sur la ligne du défaut.","Appuyer sur « Effacer le défaut » (Clear Fault).","Changer de page avec les flèches, en haut à droite."]},{"t":"warn","w":"warn","text":"##Effacer TOUS les défauts, actifs ET inactifs##, avant de reprendre le travail."},{"t":"links","items":[{"label":"Guide de dépannage","page":67},{"label":"Écrans de diagnostics","page":41},{"label":"Erreur de valve par levier manuel","page":50}]}],"figures":[{"page":28,"cap":"Exemple de l'écran ALARMES avec la colonne ÉTAT"}]},"4-2":{"blocks":[{"t":"p","text":"La vue **TRAJECTOIRE** (Path View) montre le mât en 3D, en temps réel. Elle montre aussi les obstacles, mais seulement ceux que le logiciel connaît."},{"t":"p","text":"Pour l'ouvrir : bouton en bas à gauche de l'IHM. Appuyer sur une des quatre vues l'agrandit. Appuyer encore ramène en arrière."},{"t":"p","text":"Elle est utile pour :"},{"t":"ul","items":["diagnostiquer un problème après une collision","confirmer les lectures des codeurs","diagnostiquer un problème de points de consigne"]},{"t":"p","text":"Quand il planifie un trajet, le logiciel connaît et évite seulement :"},{"t":"ul","items":["la limite supérieure et la limite inférieure","le mât de forage","le RodBot et son bac à tiges"]},{"t":"warn","w":"warn","items":["Le logiciel ##ne peut pas modéliser tous les objets## d'une mine souterraine.","Un obstacle n'est pas à l'écran ? Ajouter des points de consigne pour le contourner."]},{"t":"links","items":[{"label":"Réglages du mode TRAJECTOIRE","page":58},{"label":"Limites supérieure et inférieure","page":62},{"label":"Points de consigne et sélecteurs","page":59}]}],"figures":[{"page":29,"cap":"Vue TRAJECTOIRE. En haut : les quatre vues en 3D du mât. En bas : les objets évités (limites, mât de forage, bac à tiges)."}]},"4-3":{"blocks":[{"t":"p","text":"Étalonnage du codeur requis si un codeur est remplacé."},{"t":"p","text":"Ou s'il s'est desserré et a glissé sur l'arbre."},{"t":"p","text":"Amener l'articulation en position d'origine, puis réinitialiser le « point zéro »."},{"t":"p","text":"Sans cette réinitialisation, le codeur ne transmet pas l'orientation exacte."},{"t":"steps","items":["Allumer la machine et régler la télécommande en mode **DIRECT**.","Se connecter à l'IHM en mode administrateur (accès réservé au technicien).","Une articulation à la fois : l'amener à sa position de zéro indiquée.","Puis appuyer sur le bouton correspondant de l'IHM.","Vérifier que la valeur change au déplacement et passe à zéro après appui.","Vérifier ce retour à zéro à chaque retour à cette butée."]},{"t":"specs","rows":[["J1 : Pivotement","Butée mécanique antihoraire"],["J2 : Épaule","Position haute maximale"],["J3 : Télescope","Entièrement rentré"],["J4 : Poignet","Position basse maximale"],["J5 : Rotation","Sens antihoraire jusqu'à la butée mécanique"],["J6 : Inclinaison","Vérin d'inclinaison entièrement déployé jusqu'à la butée mécanique"]]},{"t":"warn","w":"note","text":"Codeurs très précis : de légers écarts sont acceptables, par exemple **1°** ou **359°** au lieu de 0°."},{"t":"links","items":[{"label":"Noms des articulations J1 à J6","page":13},{"label":"Mât erratique : dépannage","page":69},{"label":"Réglage des articulations (PPU)","page":35}]}],"figures":[{"page":31,"cap":"Positions de point zéro des articulations J1 à J6"}]},"4-4":{"blocks":[{"t":"specs","rows":[["Butées mécaniques","+/- 165° (course totale 330°)"],["Zone morte","30° derrière la machine, du côté opposé au bac à tiges"],["Limites logicielles par défaut","10° et 320° (correspondent aux butées mécaniques)"]]},{"t":"p","text":"Les limites logicielles peuvent réduire encore le pivotement. Elles sont sur l'écran d'étalonnage (Calibration)."},{"t":"p","text":"Pour les modifier : appuyer sur le nombre à l'écran, puis saisir la valeur voulue."},{"t":"warn","w":"note","items":["Le bouton **NEUTRALISER LES LIMITES D'ARTICULATION** (OVERRIDE JOINT LIMITS) permet d'aller jusqu'aux butées.","Il se réinitialise dès que l'opérateur quitte l'écran."]},{"t":"links","items":[{"label":"Amplitude de pivotement 330 degrés","page":54},{"label":"Rotation trop limitée : dépannage","page":69}]}],"figures":[{"page":32,"cap":"Limites de rotation du pivotement. ⚠️ Ce texte place la zone morte « à l'avant » : le dessin de la page 54 la montre du côté opposé au bac"}]},"4-5":{"blocks":[{"t":"warn","w":"danger","items":["Une valve contournée : le système ignore ##TOUS les défauts de cette valve##.","C'est dangereux si le défaut est critique. Aussi s'il évitait un danger pour le personnel ou la machine."]},{"t":"p","text":"L'écran de contournement (Valve Error Overrides) s'affiche quand une valve est en défaut."},{"t":"p","text":"##Réservé à un opérateur expérimenté##. Il faut la connexion administrateur (Login)."},{"t":"sub","text":"⚠️ Permis dans deux cas seulement"},{"t":"ul","items":["Un défaut connu et non critique (surchauffe, par exemple), **et** la machine doit absolument continuer.","Le défaut est sur le bloc Ralenti et Stabilisateurs, **et** on continue en mode MÂT. Ou l'inverse."]},{"t":"sub","text":"👉 Comment faire"},{"t":"p","text":"Appuyer sur la case « Contournement de défaut » (Fault Override), à côté de l'articulation en défaut. Appuyer encore pour l'enlever."},{"t":"links","items":[{"label":"Interverrouillage des valves","page":41},{"label":"Valves d'isolement hydraulique","page":16},{"label":"Arrêt de protection","page":50}]}],"figures":[{"page":33,"cap":"Écran de contournement des défauts de valve"}]},"4-6":{"blocks":[{"t":"p","text":"Deux réglages, au bouton **Paramètres système** (Settings) de l'IHM. Procédure complète : manuel p.34."},{"t":"sub","text":"Courbes des manettes"},{"t":"p","text":"Elles règlent la sensibilité des manettes."},{"t":"specs","rows":[["0 (Linear)","Linéaire : la vitesse monte régulièrement"],["1","La plus vive : l'articulation réagit le plus vite"],["2 et 3","Moins vives, pour un geste plus fin"]]},{"t":"sub","text":"Limites de consigne (Limit Valve Setpoint)"},{"t":"p","text":"Le mât va trop vite en mode **DIRECT** ? Cet écran baisse la vitesse maximale de chaque articulation."},{"t":"specs","rows":[["Maximum","100 % (ne peut être dépassé)"],["Minimum conseillé","10 %"]]},{"t":"warn","w":"note","text":"Pour des vitesses supérieures à 100 % ou inférieures à 10 % : consulter **MEDATech** pour un autre tiroir de valve."},{"t":"links","items":[{"label":"Modes Rapide et Lent (50 pour cent)","page":19},{"label":"Manettes proportionnelles","page":17},{"label":"Fonctions lentes : dépannage","page":68}]}],"figures":[{"page":34,"cap":"Courbes de commande de la manette disponibles (0 à 3)"},{"page":35,"cap":"Écran des limites de consigne de valve par articulation"}]},"4-7":{"blocks":[{"t":"p","text":"Mât saccadé ou difficile à contrôler en mode **LINÉAIRE** ou **TRAJECTOIRE** ?"},{"t":"p","text":"Si l'étalonnage des codeurs est bon, il faut régler les articulations (étalonnage PPU)."},{"t":"p","text":"Procédure réservée au technicien : manuel p.36."},{"t":"warn","w":"warn","items":["Pendant ce réglage, les articulations bougent ##sans commande directe de l'opérateur##.","Elles ne détectent pas leur environnement. Rester vigilant pour éviter toute collision.","Relâcher la manette arrête le mât à tout instant."]},{"t":"p","text":"Chaque articulation bouge **dans les deux sens**. Prévoir assez d'espace :"},{"t":"specs","rows":[["J1 : Pivotement","25°"],["J2 : Épaule","50°"],["J3 : Télescope","140 mm"],["J4 : Poignet","30°"],["J5 : Rotation","20°"],["J6 : Inclinaison","40°"]]},{"t":"warn","w":"note","text":"Pas assez d'espace ? Déplacer la machine ou contacter MEDATech."},{"t":"links","items":[{"label":"Réinitialisation de la PPU","page":81},{"label":"Calibrage des codeurs","page":30},{"label":"Recalibrage après changement de pompe","page":47}]}],"figures":[{"page":36,"cap":"Pose de réglage : position actuelle amenée à la position cible du mât"},{"page":39,"cap":"Écran d'étalonnage de la RRC : sélection actuelle et indicateur d'état"}]},"4-8":{"blocks":[{"t":"p","text":"Les **Diagnostics** montrent l'état du système de commande : composants et réseau."},{"t":"p","text":"Le bouton Diagnostics de l'écran d'accueil (HOME) ouvre le premier de ces trois écrans :"},{"t":"ul","items":["Diagnostic des Codeurs","Diagnostic des Valves","Diagnostic du Système Électrique"]},{"t":"p","text":"Ces écrans servent à lire, pas à régler. Seules les flèches, en haut à droite, sont actives."},{"t":"warn","w":"note","items":["Une valve hors de son mode affiche un défaut : ##c'est normal##. Exemple : valve RALENTI pendant le mode MÂT.","S'inquiéter seulement si le défaut arrive **dans son mode**. Exemple : valve de PIVOTEMENT pendant le mode MÂT."]},{"t":"links","items":[{"label":"Valves d'isolement hydraulique","page":16},{"label":"Guide de dépannage","page":67},{"label":"Écran ALARMES","page":27}]}],"figures":[{"page":42,"cap":"En haut : l'écran des codeurs. En bas : l'écran des valves."},{"page":43,"cap":"L'écran du système électrique."}]},"5-0":{"blocks":[{"t":"warn","w":"danger","items":["Une ##barrière## doit séparer l'opérateur de la machine et de la foreuse.","L'opérateur pilote par radio, d'un côté de la barrière. La machine est de l'autre côté.","Le mât bouge tout seul, sans commande ? Appuyer aussitôt sur l'##arrêt d'urgence##, puis chercher la cause."]},{"t":"p","text":"Le RodBot n'a aucune alimentation embarquée."},{"t":"p","text":"Son électricité et son huile viennent de l'extérieur, en général de la foreuse."},{"t":"p","text":"Des câbles de liaison de **10 m** les relient. Le RodBot peut ainsi se placer librement."},{"t":"specs","rows":[["Câble 24 V CC (électronique embarquée)","réf. 279708"],["Câble d'arrêt d'urgence (liaison au circuit de la foreuse mère)","réf. 279729"],["Les deux câbles","un seul ensemble, sous gaine spirale"],["Au panneau du RodBot","connecteurs 2 et 4"]]},{"t":"sub","text":"Boîtier de raccordement"},{"t":"ul","items":["Il se monte sur la foreuse mère.","Il contient un bloc 120 V CA vers 24 V CC. Le câble d'arrêt d'urgence s'y branche aussi."]},{"t":"sub","text":"Options de câblage"},{"t":"ul","items":["**Pour garder les deux circuits d'arrêt d'urgence indépendants** : installer des cavaliers entre 8-1 et 7-2, selon le schéma.","**Si la foreuse fournit assez de 24 V** (section 1.1.3) : on peut omettre le bloc 24 V CC et brancher la source à CONN1."]},{"t":"links","items":[{"label":"Caractéristiques d'alimentation","page":8},{"label":"Emplacements des arrêts d'urgence","page":12},{"label":"Batterie de la télécommande","page":44}]}],"figures":[{"page":46,"cap":"Boîtier de raccordement : montage et schéma électrique (connecteurs 2 et 4 du panneau du RodBot)"}]},"5-1":{"blocks":[{"t":"p","text":"La pompe qui fournit l'huile n'est pas incluse avec le RodBot."},{"t":"p","text":"C'est en général une pompe auxiliaire, montée sur la foreuse mère. Ses exigences : section 1.1.3."},{"t":"sub","text":"Les quatre flexibles"},{"t":"ul","items":["Pression","Réservoir","Détection de charge (Load Sense)","Drainage du carter"]},{"t":"specs","rows":[["Ensemble de flexibles","réf. 278232, longueur 10 m"],["Cloison à raccords rapides","réf. 278240, fixée par 2 boulons de 3/8 po"],["Côté RodBot","au bloc de distribution"]]},{"t":"warn","w":"warn","items":["Changer la pompe peut exiger un ##nouveau calibrage##.","Les modes **TRAJECTOIRE** et **LINÉAIRE** dépendent de trois réglages : latence, vitesse de rampe et pression maximale.","Ils marchent mal après le changement ? Contacter MEDATech Engineering."]},{"t":"links","items":[{"label":"Spécifications de la pompe source","page":8},{"label":"Valves d'isolement hydraulique","page":16}]}],"figures":[{"page":49,"cap":"Ensemble de flexibles de liaison : pression, réservoir, détection de charge, drainage du carter"},{"page":48,"cap":"Cloison de raccordement (2 boulons 3/8 po) et bloc de distribution du RodBot"}]},"5-2":{"blocks":[{"t":"warn","w":"danger","items":["Au démarrage, ##le système ne sait pas si une tige est dans le grappin##. Au redémarrage non plus.","Regarder d'abord le grappin : une tige qui tombe peut tuer."]},{"t":"steps","items":["Raccorder le RodBot par le câble de liaison au coffret d'alimentation de la foreuse principale.","Attendre que l'écran de l'IHM s'allume (environ **30 secondes**).","Vérifier que l'arrêt d'urgence de la télécommande est déverrouillé.","Appuyer sur le bouton vert de démarrage (**COMMENCER**) pour mettre sous tension.","Suivre l'écran de la télécommande : un nouvel appui sur ce bouton l'associe.","Quand les écrans le demandent, vérifier que la zone est libre. Puis appuyer sur le bouton bleu du panneau : réarmement de sécurité.","Attendre la fin de la séquence. L'IHM affiche l'état, puis passe en mode **VEILLE** (Stand By).","Le système est prêt : choisir un mode avec les boutons latéraux de la télécommande."]},{"t":"sub","text":"Ça ne démarre pas ?"},{"t":"p","text":"Il faut une de ces deux conditions :"},{"t":"ul","items":["**OPERATOR CONTROL** est sur **LOCAL**.","Ou il est sur **À DISTANCE (REMOTE)** avec la télécommande allumée, arrêt d'urgence non enfoncé."]},{"t":"links","items":[{"label":"Bouton de réarmement de sécurité","page":15},{"label":"Activer la télécommande radio","page":18},{"label":"Ne s'allume pas : dépannage","page":67}]}],"figures":[{"page":21,"cap":"Télécommande : le bouton vert Commencer est sur le côté gauche"}]},"5-3":{"blocks":[{"t":"p","text":"Le mode se sélectionne depuis la télécommande radio (schéma section 6.7)."},{"t":"p","text":"Chaque mode restreint les fonctions accessibles : c'est une protection."},{"t":"p","text":"Seules les commandes du mode actif sont traitées."},{"t":"specs","rows":[["VEILLE (ou DÉMARRAGE)","mode de sécurité : aucune commande possible"],["RALENTI","commande des transmissions à chenilles uniquement"],["STABILISATEURS","commande des quatre vérins (stabilisateurs) uniquement"],["DIRECT","mode de commande du mât télescopique (bras robotisé)"],["LINÉAIRE","second mode de commande du mât télescopique"],["TRAJECTOIRE","déplacement autonome du mât selon des points de consigne prédéfinis"]]},{"t":"links","items":[{"label":"Boutons de modes sur la télécommande","page":21},{"label":"Mode VEILLE en détail","page":54.5},{"label":"Réglages du mode TRAJECTOIRE","page":58}]}],"figures":[{"page":51,"cap":"Sélection du mode de fonctionnement depuis la télécommande radio"}]},"5-4":{"blocks":[{"t":"p","text":"Les leviers des distributeurs hydrauliques peuvent actionner toutes les fonctions à la main."},{"t":"p","text":"Condition : le sélecteur **OPERATOR CONTROL** (panneau) est sur **LOCAL**."},{"t":"warn","w":"danger","items":["##Jamais pour rouler## : toujours déplacer la machine par télécommande radio.","##Personne sous la charge.## Une tige peut tomber.","Garder le grappin **en vue** pendant tout le mouvement.","##Une seule personne aux commandes.## Jamais une aux leviers et une autre à la radio."]},{"t":"warn","w":"warn","items":["Un levier déplacé en mode **TÉLÉCOMMANDE** (REMOTE) déclenche une erreur de valve.","Le système passe en ##arrêt de protection## et coupe l'alimentation hydraulique."]},{"t":"sub","text":"👉 Pour annuler un arrêt de protection"},{"t":"steps","items":["Passer la machine en mode **LOCAL**, au panneau de commande basse tension.","Vérifier que la zone est libre. Appuyer sur le bouton de réarmement de sécurité (SAFETY RESET). Il rétablit le circuit de sécurité et la communication radio."]},{"t":"links","items":[{"label":"Sélecteur LOCAL / À DISTANCE","page":14},{"label":"Ouverture manuelle des valves d'isolement","page":16},{"label":"Leviers d'entretien des chenilles","page":51}]}],"figures":[{"page":52,"cap":"Bloc de distributeurs « Chenilles et Vérins » et leviers manuels (entretien uniquement)"}]},"5-5":{"blocks":[{"t":"warn","w":"danger","items":["##Ne jamais déplacer le RodBot avec les valves manuelles## : on peut être heurté ou écrasé.","Toujours déplacer la machine par télécommande radio."]},{"t":"p","text":"Pour commander les chenilles, régler la télécommande sur **RALENTI** (bouton DÉP. LENTE)."},{"t":"p","text":"Impossible quand les mâchoires du grappin sont fermées."},{"t":"p","text":"Le **klaxon** sonne au passage entre le mât et le déplacement, pour prévenir le personnel."},{"t":"sub","text":"🕹️ Quelle manette fait quoi"},{"t":"ul","items":["**Manette gauche (JS1)** : chenille **gauche**, vers l'avant ou vers l'arrière.","**Manette droite (JS3)** : chenille **droite**, vers l'avant ou vers l'arrière.","**Bascule du centre (JS2)** : toute la machine, vers l'avant ou vers l'arrière.","**Bouton tournant de JS3** : virer à gauche ou à droite."]},{"t":"sub","text":"👉 Avant de déplacer la machine, placer le mât ainsi"},{"t":"ul","items":["Pivotement : orienté parallèlement au châssis de la machine","Épaule (« levage » au manuel) : abaissée au maximum","Télescope : rétracté","Poignet : orienté vers le bas","Grappin : ouvert"]},{"t":"warn","w":"danger","items":["##Mât levé, le RodBot peut accrocher les conduites et les câbles du plafond.## Ils peuvent tomber sur vous.","Hors de cette pose, la machine est aussi moins stable."]},{"t":"warn","w":"danger","items":["Avant de rouler, inspecter la trajectoire : personnel, obstacles, cavités, terrains instables.","Ne jamais se tenir devant ou à côté de la machine.","Prendre un signaleur si la visibilité est obstruée.","Garder les câbles de liaison loin de la trajectoire et des chenilles. Ne pas rouler dessus.","##Toujours surveiller le jeu des flexibles pendant le déplacement.## Trop tendu, un flexible peut se rompre : jet d'huile sous haute pression."]},{"t":"sub","text":"Changer de vitesse"},{"t":"p","text":"Tourner de 90° la tête carrée (0,55 po) de la valve de dérivation manuelle."},{"t":"specs","rows":[["Rapide (Hi) : 2,8 km/h max","dans le sens des aiguilles d'une montre"],["Lente (Lo) : 1,5 km/h max","dans le sens inverse"]]},{"t":"warn","w":"note","items":["Leviers du bloc « Chenilles et Vérins » : pour l'entretien des chenilles seulement (section 13.6).","Ils sont livrés déconnectés, rangés dans le compartiment arrière."]},{"t":"links","items":[{"label":"Tableau des manettes, mode Ralenti","page":22},{"label":"Pentes maximales et vitesses","page":9},{"label":"Posture de transport du mât","page":77},{"label":"Voyant lumineux ambre","page":20}]}],"figures":[{"page":52,"cap":"Pose de transport du mât à adopter avant tout déplacement"},{"page":53,"cap":"Valve de dérivation manuelle Hi/Lo (carré de 0,55 po) du circuit des chenilles"}]},"5-6":{"blocks":[{"t":"p","text":"Le mode **VEILLE** (Stand By) sert à associer la télécommande au récepteur, avant de travailler."},{"t":"p","text":"C'est un mode sûr : aucune commande de mouvement n'est traitée."},{"t":"warn","w":"note","text":"Les sécurités et les feux ##restent actifs## : arrêt d'urgence, interrupteur d'inclinaison et feux."},{"t":"links","items":[{"label":"Interrupteur d'inclinaison","page":19},{"label":"Activer la télécommande radio","page":18}]}],"figures":[{"page":54,"cap":"Amplitude de mouvement du mât : système de positionnement à 6 degrés de mobilité"}]},"6-0":{"blocks":[{"t":"warn","w":"danger","items":["##Ne jamais se placer sous le mât ou le grappin.##","##Ne jamais manipuler une tige à la main quand le RodBot travaille.##","L'aimant peut écraser une main contre l'acier."]},{"t":"sub","text":"La tige peut tomber"},{"t":"warn","w":"danger","items":["##L'arrêt d'urgence coupe l'aimant## : une tige tenue par l'aimant seul tombe.","Donc, fermer le grappin sur la tige avant de la déplacer.","##Surveiller les deux bouts de la tige.## Si un bout frappe le toit, la tige peut sortir du grappin et tomber."]},{"t":"sub","text":"Au-dessus du mât"},{"t":"warn","w":"danger","items":["Attention aux éléments suspendus : câbles électriques, conduites d'eau et d'air, tuyaux de ventilation.","Si le mât les touche : ##blessures graves, mort## ou dommages matériels."]},{"t":"sub","text":"👉 Fermer et ouvrir le grappin"},{"t":"p","text":"Faire deux gestes **en même temps** :"},{"t":"specs","rows":[["Fermer sur la tige","Bouton vert GRAPPIN (marqué PINCE) + bascule vers le bas"],["Ouvrir et libérer la tige","Même bouton vert + bascule vers le haut, au moins 1 seconde"]]},{"t":"warn","w":"warn","text":"Le bouton **vert** est une sécurité : le tenir enfoncé pendant toute la manœuvre. Sinon, la commande est ignorée."},{"t":"links","items":[{"label":"Façade de la télécommande","page":21},{"label":"Capacités de manutention des tiges","page":8},{"label":"Grappin fermé bloque le mode RALENTI","page":51}]}],"figures":[{"page":56,"cap":"Commande du grappin : bouton vert et bascule actionnés en même temps"}]},"6-1":{"blocks":[{"t":"p","text":"**DIRECT** ou **LINÉAIRE** : au choix. Pour la plupart des opérateurs, **LINÉAIRE** est plus simple."},{"t":"sub","text":"DIRECT : une articulation à la fois, ou plusieurs"},{"t":"p","text":"Comme une grue. Étiquettes **bleues**, lettres blanches, sur la télécommande."},{"t":"specs","rows":[["Manette gauche","Pivotement et épaule"],["Bouton tournant gauche","Inclinaison de la pince"],["Manette droite","Télescope et poignet"],["Bouton tournant droit","Rotation de la pince"]]},{"t":"sub","text":"LINÉAIRE : le grappin et la tige vont en ligne droite"},{"t":"p","text":"Étiquettes **orange** sur la télécommande. Le système gère tous les mouvements."},{"t":"p","text":"##En LINÉAIRE, pousser la manette gauche : la tige descend##. La tirer vers soi : elle monte."},{"t":"specs","rows":[["Manette gauche : Gauche / Droite","Pivote le mât sur son socle, comme en DIRECT"],["Manette droite : Int. / Ext.","À gauche (INTÉRIEUR), la tige vient vers la base, à plat.\nÀ droite (EXTÉRIEUR), elle s'éloigne."]]},{"t":"p","text":"Poignet, rotation et inclinaison restent commandables à part, pour bien placer la tige."},{"t":"warn","w":"note","text":"Le mât pivote de 330° entre ses butées fixes. L'opérateur peut régler une butée plus courte (« butée souple »)."},{"t":"links","items":[{"label":"Noms des articulations J1 à J6","page":13},{"label":"Modes Rapide et Lent (50 pour cent)","page":19},{"label":"Affectation des manettes","page":21}]}],"figures":[{"page":57,"cap":"Contrôle LINÉAIRE (étiquette orange) et affectation des manettes gauche/droite"},{"page":54,"cap":"Amplitude de mouvement du mât à 6 degrés de mobilité"}]},"6-2":{"blocks":[{"t":"p","text":"Le mode **TRAJECTOIRE** (Path) fait passer le mât par ces points. Il évite seulement les obstacles que le logiciel connaît (leçon 7.4)."},{"t":"p","text":"Il faut au minimum **FOREUSE**, **ATTENTE**, la **LIMITE SUPÉRIEURE** et la **LIMITE INFÉRIEURE**."},{"t":"warn","w":"danger","items":["La machine a changé de place ? Vérifier que les anciens réglages sont ##supprimés## avant d'utiliser TRAJECTOIRE.","À supprimer : FOREUSE, ATTENTE, POINT 1, POINT 2 et les deux LIMITES. Sinon : blessures ou dommages."]},{"t":"sub","text":"👉 Régler FOREUSE, puis ATTENTE"},{"t":"steps","items":["Activer LINÉAIRE ou DIRECT. Tenir ce bouton **3 secondes** pour ouvrir l'écran de réglage.","Saisir une tige par son centre (± 2 po / 5 cm).","La placer dans le mât de forage ou le présentateur.","Avec le sélecteur de point (**PTS AUTO**), mettre **FOREUSE** en surbrillance (vert = point actif).","Pousser le commutateur « Enregistrer/Sélection » (**ENR**) vers le haut. Un crochet apparaît.","En LINÉAIRE, ramener le mât du RodBot d'environ **2 pieds** vers l'intérieur.","Mettre **ATTENTE** en surbrillance et enregistrer de la même façon."]},{"t":"p","text":"Pour **supprimer** un point : le mettre en surbrillance, puis pousser ce commutateur vers le bas."},{"t":"p","text":"Exemple d'ordre : POINT DU PLATEAU → POINT 2 → POINT 1 → ATTENTE → FOREUSE."},{"t":"warn","w":"note","text":"Le **bouton** ATTENTE de la télécommande, c'est autre chose : il met en mode VEILLE."},{"t":"links","items":[{"label":"Écran RRC : points de trajectoire","page":24},{"label":"Vue TRAJECTOIRE 3D","page":28},{"label":"Tige mal positionnée : dépannage","page":69}]}],"figures":[{"page":59,"cap":"Sélecteurs de point de trajectoire et vue latérale d'un exemple de mode automatique"},{"page":61,"cap":"Vue de dessus : ajout d'un point de passage pour contourner une obstruction"}]},"6-3":{"blocks":[{"t":"p","text":"Les limites Supérieure (Upper Limit) et Inférieure (Lower Limit) sont deux plans horizontaux. C'est vous qui les réglez."},{"t":"p","text":"Elles sont **obligatoires** pour le mode TRAJECTOIRE (Path). Le mât et la tige ne franchissent pas ces plans."},{"t":"warn","w":"danger","items":["##Le logiciel ne voit ni les conduites ni le toit.## Il respecte seulement les deux plans que vous réglez.","Placer le plan du haut **plus bas** que les conduites, les câbles et le toit."]},{"t":"sub","text":"Ce que le logiciel connaît"},{"t":"ul","items":["Le RodBot et son bac à tiges : déjà réglés.","Le mât de la foreuse : il suit le point **FOREUSE** (Drill Point). Refaire ce point à chaque installation.","Les deux plans : seulement là où vous les placez."]},{"t":"sub","text":"👉 Régler la limite inférieure, puis la supérieure"},{"t":"steps","items":["Ouvrir l'écran de réglage, comme à la leçon 7.3.","Vider le grappin (recommandé).","Descendre le centre du grappin à la hauteur la plus basse permise. En général : **30 cm** du sol.","Avec le sélecteur de point, mettre **LIMITE INFÉRIEURE** (Lower Limit) en surbrillance.","Pousser le commutateur **ENR** vers le haut pour enregistrer.","Monter le grappin, mais rester **sous** les conduites et les câbles.","Mettre **LIMITE SUPÉRIEURE** (Upper Limit) en surbrillance, puis enregistrer."]},{"t":"warn","w":"note","items":["Tige dans le grappin : le logiciel la croit longue de **1,8 m (6 pi)**. Il la croit aussi tenue par le centre, à **5 cm (2 po)** près.","Il trace un chemin où aucune partie de cette tige ne franchit un plan."]},{"t":"links","items":[{"label":"Objets évités par le planificateur","page":29},{"label":"Interférence tige et toit : dépannage","page":69},{"label":"Vue TRAJECTOIRE 3D","page":28}]}],"figures":[{"page":62,"cap":"Zones d'exclusion préréglées et plans Limites supérieure/inférieure autour du mât"},{"page":63,"cap":"Centre de gravité du grappin et sélecteurs des plans limites supérieur/inférieur"}]},"6-4":{"blocks":[{"t":"warn","w":"danger","items":["Le RodBot n'a ##AUCUN système de vision##. Il ne détecte ni travailleurs, ni véhicules, ni équipements.","##Personne ne doit être dans la zone de travail du mât.## Limiter la circulation du personnel.","Installer barrières, délimitations ou restrictions, selon les politiques et procédures de la mine."]},{"t":"warn","w":"warn","text":"Mouvement inattendu en mode automatique : appuyer immédiatement sur un ##bouton d'arrêt d'urgence##, sur la télécommande ou sur la machine."},{"t":"sub","text":"📍 Points et limites TRAJECTOIRE"},{"t":"ul","items":["**La machine roule en RALENTI** : les points de consigne sont supprimés, sauf le POINT DU PLATEAU 1. Refaire les autres au nouvel endroit.","**On coupe le courant** : les points et les limites ##restent en mémoire##.","**Nouvelle installation** : supprimer les anciens points, régler les nouveaux, puis ##refaire les essais##. Sinon, le mât peut suivre un ancien point et frapper quelqu'un.","**Fin de tâche** : les supprimer soi-même. Sinon, l'opérateur suivant peut croire qu'ils sont bons."]},{"t":"links","items":[{"label":"Consignes de sécurité générales","page":10},{"label":"Barrière entre opérateur et machine","page":45},{"label":"Voyant lumineux ambre","page":20}]}],"figures":[{"page":54,"cap":"En rouge : l'enveloppe de travail du mât. Le RodBot n'y détecte personne."}]},"6-5":{"blocks":[{"t":"warn","w":"danger","text":"##D'abord, faire sortir tout le monde de la zone du mât##. Le RodBot ne détecte personne (leçon 7.5)."},{"t":"steps","items":["Vérifier que tous les points requis et les limites supérieure et inférieure sont définis.","Avec le sélecteur, choisir la destination : FOREUSE ou ATTENTE, et POINT DU PLATEAU 1 ou 2.","Maintenir le bouton **jaune TRAJECTOIRE** (TRAJ) et déplacer la **manette droite** (« levier droit » au quiz). DROITE = PLATEAU (Rack), GAUCHE = FOREUSE (Drill). Sur la télécommande, l'étiquette jaune **MAG** = PLATEAU.","Mouvement amorcé, relâcher le bouton jaune. Le mât poursuit tant que la manette reste actionnée.","Relâcher les manettes arrête immédiatement le mât."]},{"t":"ul","items":["Relâcher le bouton jaune : la télécommande revient au mode LINÉAIRE ou DIRECT précédent.","On peut reprendre la commande manuelle à tout moment.","Pour repartir : bouton jaune + manette droite. Le RodBot calcule un nouveau trajet.","Le mode marche seulement si le logiciel trouve un trajet sans toucher ce qu'il connaît."]},{"t":"links","items":[{"label":"Vitesse lente à 50 pour cent","page":19},{"label":"Écran RRC : destination","page":24},{"label":"Réglages du mode TRAJECTOIRE","page":58}]}],"figures":[{"page":65,"cap":"Bouton jaune TRAJECTOIRE et manette droite : la tige va vers la FOREUSE ou le PLATEAU"}]},"6-6":{"blocks":[{"t":"steps","items":["Engager les fourreaux à fourches du bac dans les profilés du châssis.","Positionner le bac entre les deux pattes de retenue du châssis.","Vérifier que le bac est bien aligné et bien retenu."]},{"t":"warn","w":"warn","items":["Le bac n'est **ni boulonné ni bridé** : seules les retenues du châssis le tiennent.","Le contrôler avant de charger des tiges ou de déplacer la machine."]},{"t":"links","items":[{"label":"Points de levage du bac","page":77},{"label":"Capacité du bac : 35 tiges","page":8},{"label":"Passages de fourches","page":79}]}],"figures":[{"page":66,"cap":"Alignement du bac à tiges : fourreaux à fourches et pattes de retenue du châssis"}]},"7-0":{"blocks":[{"t":"p","text":"Commencer par le plus simple : mode de commande, arrêts d'urgence, batterie de la télécommande."},{"t":"p","text":"Regarder ensuite l'hydraulique et les codeurs."},{"t":"warn","w":"danger","text":"Avant d'appuyer sur le bouton bleu : ##trouver la cause et vérifier que la zone est libre## (leçon 3.3)."},{"t":"specs","rows":[["Le RodBot ne s'allume pas","Panneau sur À DISTANCE et télécommande éteinte : mettre LOCAL, puis allumer la télécommande.\nArrêt d'urgence enfoncé : le déverrouiller.\nEnsuite, toujours : bouton bleu de réarmement de sécurité, au panneau."],["La télécommande ne s'allume pas","Batterie à plat : la charger ou la remplacer.\nClé absente : la remettre."],["Le RodBot s'arrête sur À DISTANCE (REMOTE)","Arrêt d'urgence de la télécommande enfoncé : le déverrouiller, puis suivre le manuel p.67.\nTélécommande allumée après le sélecteur : l'allumer avant.\nTélécommande penchée : la tenir à l'horizontale."],["Rien ne bouge, télécommande allumée et panneau sur À DISTANCE","Appuyer sur le bouton bleu de réarmement de sécurité : il rétablit le circuit de sécurité.\nSinon, voir la liste sous ce tableau."],["Mât plus lent que d'habitude","Le mode Lent (tortue) est actif : passer en Rapide (lapin)."],["TRAJECTOIRE ou LINÉAIRE ne marche pas","Un codeur est en défaut : regarder l'écran du panneau, puis son câblage."],["Rotation de la base trop limitée","Les butées souples coupent trop tôt : les réinitialiser (leçon 5.5).\nUn écart de 2 à 3° est normal."],["La tige touche le sol ou le toit en TRAJECTOIRE","Refaire la LIMITE SUPÉRIEURE et la LIMITE INFÉRIEURE.\nVérifier aussi les codeurs."],["Tige mal placée à la foreuse","Refaire le point FOREUSE.\nVérifier la destination choisie, puis les codeurs."],["Le mât bouge de façon imprévisible","Appuyer d'abord sur l'arrêt d'urgence.\nEnsuite, chercher un codeur abîmé ou mal fixé, puis vérifier les points zéro.\nSinon, il faut recalibrer le mât (leçon 5.8)."]]},{"t":"sub","text":"Le mât ne bouge pas, mais tout semble prêt : vérifier"},{"t":"ul","items":["les messages d'erreur","le courant au connecteur de la bobine de la valve d'activation","l'alimentation en huile et la conduite de détection de charge","le serrage des flexibles sur la foreuse","que le récepteur radio est sous tension"]},{"t":"warn","w":"note","text":"Problème toujours là ? Contacter l'équipe MEDATech. Courriel et téléphone : manuel p.70."},{"t":"links","items":[{"label":"Sélecteur LOCAL / À DISTANCE","page":14},{"label":"Remplacement de la batterie","page":44},{"label":"Modes Rapide et Lent","page":19}]}],"figures":[]},"7-1":{"blocks":[{"t":"warn","w":"danger","items":["##Avant tout entretien, y compris le lavage : mettre le RodBot hors tension.##","Débrancher l'alimentation électrique.","Appliquer la procédure de ##cadenassage et d'étiquetage (LOTO)## sur tous les systèmes électriques."]},{"t":"warn","w":"warn","items":["Certains dispositifs emmagasinent de l'##énergie hydraulique## (ex. vérins à valves d'équilibrage).","Elle peut rester même hors tension."]},{"t":"sub","text":"Qui et comment"},{"t":"ul","items":["Entretien, dépannage et réparations : **personnel qualifié** seulement.","Travailler avec l'épaule à l'horizontale ou plus bas : moins de travail en hauteur.","S'il faut travailler en hauteur : suivre les pratiques de sécurité et les exigences locales."]},{"t":"warn","w":"note","items":["Ce manuel n'est pas un guide de remise en état détaillé.","Autre tâche à faire ? Contacter les services d'ingénierie de MEDATech."]},{"t":"links","items":[{"label":"Consignes de sécurité générales","page":10},{"label":"Emplacements des arrêts d'urgence","page":12},{"label":"Valves fermées hors tension","page":16}]}],"figures":[{"page":71,"cap":"Les avertissements du chapitre Entretien : hors tension, alimentation débranchée, cadenassage (LOTO)."}]},"7-2":{"blocks":[{"t":"p","text":"Nettoyer le RodBot, mais ##ne jamais asperger## directement les composants électriques."},{"t":"ul","items":["Concerne les codeurs rotatifs et le panneau électrique.","Même résistants à l'eau, leurs joints d'étanchéité sont fragiles.","Un jet direct de nettoyeur haute pression peut les endommager."]},{"t":"warn","w":"warn","text":"Le lavage compte comme un entretien : ##cadenasser et mettre l'équipement hors tension## avant de nettoyer."},{"t":"links","items":[{"label":"Codeurs : rôle et calibrage","page":30},{"label":"Panneau électrique 24 V","page":7}]}],"figures":[]},"7-3":{"blocks":[{"t":"p","text":"Les inspections régulières protègent les opérateurs et détectent tôt des pannes coûteuses."},{"t":"p","text":"Signaler tout problème immédiatement à la direction et/ou au personnel d'entretien."},{"t":"specs","rows":[["Inspecter flexibles, conduites hydrauliques et câbles électriques (dommages/fuites)","Quotidienne"],["Tester le RodBot sans tige (déplacement conforme)","Quotidienne"],["Vérifier que tous les arrêts d'urgence sont fonctionnels","Hebdomadaire"],["Lubrifier les points d'articulation de la tringlerie et les couronnes d'orientation","Hebdomadaire"],["Ajuster les patins d'usure de l'articulation télescopique","Au besoin"],["Vérifier le niveau d'huile du réducteur d'entraînement des chenilles","Toutes les 500 h"],["Vidanger et remplacer l'huile du réducteur d'entraînement des chenilles","Toutes les 2000 h"],["Inspecter les chenilles","Hebdomadaire"],["Inspecter les structures mécaniques (déformation, fissures de soudure)","Hebdomadaire"]]},{"t":"links","items":[{"label":"Entretien des chenilles","page":75},{"label":"Points de graissage","page":73},{"label":"Emplacements des arrêts d'urgence","page":12}]}],"figures":[]},"7-4":{"blocks":[{"t":"p","text":"Toujours utiliser ces fluides. Consulter MEDATech **avant** tout produit de substitution."},{"t":"warn","w":"danger","text":"Un technicien est dans le rayon d'action de la machine ? ##Ne pas déplacer les articulations d'orientation##."},{"t":"sub","text":"Où graisser"},{"t":"ul","items":["4 points sur la couronne d'orientation de la base","4 points sur la couronne d'orientation de rotation","2 points sur le vérin d'inclinaison"]},{"t":"sub","text":"👉 Graisser toute une couronne"},{"t":"steps","items":["Mettre de la graisse par les graisseurs.","Tourner l'articulation d'environ 30 degrés.","Répéter sur toute la plage de mouvement."]},{"t":"links","items":[{"label":"Spécifications hydrauliques","page":8},{"label":"Calendrier d'inspection","page":72}]}],"figures":[{"page":73,"cap":"Points de graissage sur les couronnes d'orientation (graisseurs encerclés en vert)"}]},"7-5":{"blocks":[{"t":"p","text":"La glissière du télescope coulisse sur huit patins en plastique (pucks)."},{"t":"p","text":"Ces patins s'usent avec le temps : le mât prend du jeu."},{"t":"p","text":"Leur réglage et leur remplacement : **intervention de technicien.** Voir manuel p.74-75."},{"t":"warn","w":"note","items":["Le télescope coince ou fait beaucoup de bruit ? **Appeler le technicien.**","Il desserre les patins 3 à 6, graisse les rails et vérifie les butées.","La tête du boulon touche le contre-écrou ? Le patin est à remplacer."]},{"t":"links","items":[{"label":"Articulation du télescope","page":13},{"label":"Ajustement au besoin (calendrier)","page":72}]}],"figures":[{"page":74,"cap":"Patins d'usure du télescope et emplacement des vis de réglage"},{"page":75,"cap":"Ensemble plaque de fermeture (art. 1), plaque de poussée (art. 2) et patin (art. 3)"}]},"7-6":{"blocks":[{"t":"p","text":"Tension : le mou de la chenille doit mesurer entre **20 et 25 mm**."},{"t":"p","text":"Vérifier à la règle droite et au ruban à mesurer."},{"t":"p","text":"##Ne jamais laisser le mou dépasser 30 mm## et éviter toute tension excessive."},{"t":"warn","w":"danger","text":"D'abord, la règle de la leçon 8.2 : ##aucun entretien sur une machine sous tension##."},{"t":"steps","items":["Accéder à la valve de réglage de la chenille, derrière la plaque signalétique.","Pour tendre : injecter de la graisse dans le vérin au pistolet à graisse.","Pour détendre : dévisser lentement la valve pour libérer de la graisse."]},{"t":"specs","rows":[["Neuf","22 mm"],["25 % d'usure","18,5 mm"],["50 % d'usure","15 mm"],["75 % d'usure","11,5 mm"],["Limite d'usure (100 %)","8 mm"]]},{"t":"warn","w":"warn","text":"L'usure des patins de chenille est mesurée par la dimension « X » : ##remplacer la chenille dès que X est inférieure à 8 mm##."},{"t":"links","items":[{"label":"Dimensions des chenilles","page":9},{"label":"Calendrier d'inspection","page":72},{"label":"Leviers d'entretien des chenilles","page":51}]}],"figures":[{"page":76,"cap":"En haut : mesurer le mou de la chenille et trouver l'embout de réglage, derrière la plaque signalétique. En bas : mesurer l'usure (dimension X)."}]},"7-7":{"blocks":[{"t":"sub","text":"Méthodes de déplacement"},{"t":"ul","items":["Déplacement autonome (tramming), à la télécommande radio","Remorquage au sol","Chariot élévateur ou chariot télescopique","Remorquage sur une remorque surbaissée"]},{"t":"sub","text":"Avant de déplacer"},{"t":"ul","items":["Mettre le mât dans la pose de transport (figure ci-dessous).","La pente maximale est calculée pour cette pose. Sinon, la machine est moins stable."]},{"t":"specs","rows":[["Points d'ancrage du châssis","4 points (arrimage, remorquage, levage)"],["Points de levage du bac à tiges","4 points de 9/16 po de diamètre"],["Levage par fourches","Passages de fourches sur le côté du châssis et sur le bac à tiges"]]},{"t":"warn","w":"warn","items":["Arrimage sur un transporteur ou levage : suivre les procédures d'ancrage sécuritaires.","Chargement et déchargement : suivre les procédures d'utilisation sécuritaires."]},{"t":"sub","text":"👉 Remorquer"},{"t":"p","text":"**Un technicien** fait ces trois étapes (manuel p.78). **Vous** : placer le mât en pose de transport, puis garder la zone libre."},{"t":"steps","items":["Fixer solidement la machine au véhicule de remorquage.","Désactiver les freins SAHR : retirer le bouchon des **deux** chenilles (clé hexagonale M16).","##Remettre les deux bouchons de frein AVANT de détacher la machine.##"]},{"t":"warn","w":"danger","items":["##Fixer d'abord, débloquer ensuite.## Sinon, la machine peut partir seule et blesser gravement.","##Sans ces bouchons, la machine n'a pas de freins.## Détachée trop tôt, elle part seule : danger de mort."]},{"t":"links","items":[{"label":"Freins à serrage par ressort","page":9},{"label":"Pose de transport du mât","page":52},{"label":"Pentes maximales de déplacement","page":9}]}],"figures":[{"page":77,"cap":"Posture du mât à adopter avant tout déplacement de la machine"},{"page":78,"cap":"Bouchon de désactivation du frein SAHR à retirer à la clé hexagonale M16"}]},"7-8":{"blocks":[{"t":"p","text":"Les annexes A à E couvrent des tâches de technicien."},{"t":"ul","items":["Connexion administrateur.","Réinitialisation et mise à jour de la PPU.","Jumeler une télécommande de rechange.","Enregistreur de données."]},{"t":"p","text":"**Intervention de technicien.** Voir manuel p.80-87. Pour ces travaux, contacter MEDATech."},{"t":"warn","w":"note","text":"Au démarrage, c'est vous qui associez la télécommande : un nouvel appui sur **COMMENCER** (leçon 6.3)."},{"t":"links","items":[{"label":"Bouton Connexion de l'IHM","page":26},{"label":"Clés USB de calibrage","page":38},{"label":"Télécommande radio AUTEC","page":17}]}],"figures":[{"page":81,"cap":"Bouton d'alimentation de la PPU à maintenir enfoncé 5 s pour la réinitialisation"},{"page":86,"cap":"Écran d'accueil de l'IHM affichant la version logicielle de la PPU"}]}}/*__END_ENRICH__*/;

/* Repères de terrain, en tête de chaque leçon : trois lignes courtes et une règle 🛑, avant le texte du manuel.
   « pages » : les pages du manuel FR qui prouvent le bloc ("ER" : evaluation-risques.pdf). FR et EN jumeaux.
   Pas ici, tant que ce n'est pas confirmé sur la machine : le sens des manettes en DIRECT, les manettes des
   stabilisateurs, le bouton jaune, le geste qui OUVRE le grappin et l'ordre exact pour prendre une tige. */
var FIELD_GUIDES_FR = [
  [
    {title:"Comprendre le travail du RodBot", items:["Il charge et décharge les tiges à votre place.","La foreuse lui fournit l'huile et le courant.","Vous le pilotez avec la télécommande radio."], stop:"Personne dans la zone du mât quand le RodBot travaille.", pages:[6,45,63]},
    {title:"Choisir le bon mode", items:["DIRECT : vous bougez chaque articulation.","LINÉAIRE : la tige va en ligne droite.","TRAJECTOIRE : le mât va seul d'un point à l'autre."], stop:"TRAJECTOIRE évite seulement les obstacles que le logiciel connaît.", pages:[6,55,57,58,63]},
    {title:"Repérer les pièces principales", items:["Montrer le mât et le grappin.","Montrer les chenilles et les stabilisateurs.","Montrer le bac, l'écran du panneau (IHM) et la télécommande."], stop:"Ne jamais se placer sous le mât ou le grappin.", pages:[7,55]},
    {title:"Respecter les capacités", items:["Levage général : 308 lb maximum.","Aimant : 120 lb maximum.","Bac : 35 tiges de 5 po sur 6 pi."], stop:"La charge dépasse la limite ? Ne pas la lever.", pages:[8]},
    {title:"Vérifier l'alimentation et la pente", items:["Brancher l'électricité et l'hydraulique à la foreuse.","Pente maximale : 35° bac vide, 28° bac plein.","Pour manipuler des tiges : 15° au plus."], stop:"Mât hors de la pose de transport : la machine est moins stable.", pages:[9,49,53]}
  ],
  [
    {title:"Opérer seulement si autorisé", items:["Être formé sur cette machine.","Avoir lu et compris le manuel.","Suivre les règles de la mine."], stop:"Pas formé ou pas autorisé : ne pas utiliser la machine.", pages:[10,11]},
    {title:"Lire le niveau de danger", items:["DANGER : risque de mort.","AVERTISSEMENT : information cruciale pour la sécurité.","ATTENTION : risque de blessure ou de dommage."], stop:"Lire le manuel ne suffit pas : rester prudent.", pages:[10]},
    {title:"Faire le tour avant de démarrer", items:["Regarder qui est dans la zone.","Chercher les fuites, les câbles abîmés et les capots absents.","Lire les alarmes à l'écran."], stop:"Huile injectée sous la peau : urgence médicale immédiate.", pages:[11,12]},
    {title:"Trouver les quatre arrêts", items:["Panneau, télécommande, châssis, leviers à l'arrière.","Montrer chaque bouton avant le travail.","Appuyer dès qu'une personne est en danger."], stop:"En LOCAL, le bouton rouge de la télécommande ne fonctionne pas.", pages:[12,17,19]}
  ],
  [
    {title:"Nommer les mouvements du mât", items:["J1, J2, J3 : pivotement, épaule, télescope.","J4, J5, J6 : poignet, rotation, inclinaison.","Le grappin (pince) tient la tige."], stop:"Un mouvement que vous n'avez pas commandé ? Arrêt d'urgence.", pages:[13,45]},
    {title:"Choisir qui commande", items:["À DISTANCE : la télécommande commande.","LOCAL : les leviers manuels commandent.","Regarder l'interrupteur avant chaque mouvement."], stop:"LOCAL n'arrête pas la machine : les leviers la font encore bouger.", pages:[14,15,50]},
    {title:"Réarmer la sécurité", items:["Déverrouiller l'arrêt d'urgence.","Vérifier que la zone est libre.","Appuyer sur le bouton bleu, RÉARMEMENT DE SÉCURITÉ."], stop:"Ne jamais réarmer avant d'avoir trouvé la cause de l'arrêt.", pages:[12,15]},
    {title:"Lire l'état sur l'IHM", items:["Regarder le mode actif, en haut de l'écran.","Regarder les alarmes.","« No Radio » : la télécommande ne commande pas."], stop:"Erreur à l'écran : ne pas utiliser la machine.", pages:[12,15,25]},
    {title:"Comprendre les valves d'isolement", items:["Une valve pour les chenilles et les stabilisateurs.","L'autre valve pour le mât et le reste.","Sans courant, les deux se ferment : plus d'huile."], stop:"Valve ouverte de force : la sécurité ne peut plus la fermer.", pages:[16]}
  ],
  [
    {title:"Vérifier la clé", items:["Mettre la clé avant d'allumer.","La laisser en place pendant le travail.","La retirer seulement quand la machine est arrêtée."], stop:"Clé retirée en marche : la radio coupe et la machine s'arrête.", pages:[18]},
    {title:"Allumer la télécommande", items:["Appuyer sur le bouton vert COMMENCER.","Attendre le voyant vert, en bas à gauche de l'écran.","Mettre ensuite le panneau sur À DISTANCE."], stop:"Pour l'éteindre sans arrêter la foreuse : d'abord LOCAL.", pages:[17,18]},
    {title:"Utiliser l'arrêt de la télécommande", items:["Panneau sur À DISTANCE : il arrête le RodBot et la foreuse.","Tourner le bouton rouge pour le déverrouiller.","Réarmer seulement quand la zone est libre."], stop:"En LOCAL, ce bouton ne fonctionne pas : utiliser un autre arrêt.", pages:[17,18,19]},
    {title:"Choisir la vitesse", items:["Lapin (Rapide) : la vitesse maximale réglée.","Tortue (Lent) : deux fois moins vite.","Ce choix vaut pour DIRECT, LINÉAIRE et TRAJECTOIRE."], stop:"Même sur Tortue, le grappin n'est pas ralenti.", pages:[19,21]},
    {title:"Tester l'inclinaison", items:["Tenir la télécommande à plat.","Penchée ou tombée : le RodBot s'arrête.","Pour repartir : à plat, sans toucher aux manettes."], stop:"Vérifier cette sécurité au début de chaque quart.", pages:[19,20]},
    {title:"Lire le voyant ambre", items:["Fixe : la télécommande commande.","Clignote : trajet automatique, ou machine qui roule.","Éteint : panneau sur LOCAL."], stop:"Voyant éteint : les leviers font encore bouger la machine.", pages:[20,50]},
    {title:"Repérer les commandes", items:["Montrer les trois manettes.","Montrer les boutons de mode et le bouton vert PINCE.","Montrer l'arrêt d'urgence et le klaxon."], stop:"L'arrêt d'urgence coupe l'aimant : grappin ouvert, la tige tombe.", pages:[21,"ER"]},
    {title:"Lire l'écran de la télécommande", items:["L'écran n'est pas tactile.","Appuyer sur la touche au-dessus de l'icône.","L'encadré jaune montre le choix actif."], stop:"Lire le mode à l'écran avant de bouger une manette.", pages:[23,24]},
    {title:"Changer la batterie sans surprise", items:["Mettre d'abord le panneau sur LOCAL.","Éteindre, changer la batterie, déverrouiller, rallumer.","Vérifier la liaison radio avant de revenir À DISTANCE."], stop:"Batterie à plat en travail : la machine s'arrête d'un coup.", pages:[44]}
  ],
  [
    {title:"Lire les couleurs de l'IHM", items:["Vert : connecté, tout marche.","Jaune : chargement ou avertissement.","Toucher le cercle pour voir le détail."], stop:"Rouge : ne pas travailler avant d'avoir trouvé pourquoi.", pages:[25,26]},
    {title:"Traiter toutes les alarmes", items:["Lire le message.","Régler le problème.","Effacer les défauts un par un, à l'écran."], stop:"Des défauts restent dans la liste : ne pas reprendre le travail.", pages:[27]},
    {title:"Comparer l'écran à la vraie machine", items:["Regarder le mât à l'écran.","Regarder le vrai mât : même position ?","Obstacle absent de l'écran : ajouter un point pour le contourner."], stop:"L'écran ne montre pas tous les objets de la mine.", pages:[28,29]},
    {title:"Calibrer un codeur correctement", items:["Travail de technicien, avec connexion administrateur.","Une articulation à la fois, à sa position de zéro.","Mettre à zéro, puis vérifier à l'écran."], stop:"Un mauvais zéro : la machine se trompe sur la position du mât.", pages:[30,31]},
    {title:"Garder le pivot dans ses limites", items:["Le mât tourne de 330°, pas plus.","Zone morte : 30° que le mât n'atteint pas.","Limites normales : 10° et 320°."], stop:"OVERRIDE (neutraliser) laisse le mât aller jusqu'aux butées.", pages:[32]},
    {title:"Éviter le contournement de valve", items:["Réservé à un opérateur expérimenté.","Permis dans deux cas seulement : les lire plus bas.","Appuyer encore sur la case pour l'enlever."], stop:"Valve contournée : le système ignore TOUS ses défauts.", pages:[32,33]},
    {title:"Régler la réponse des manettes", items:["Courbe : choisir la sensibilité des manettes.","Limite : baisser la vitesse maximale en DIRECT.","Vérifier que l'icône s'allume à l'écran."], stop:"Jamais sous 10 % sans l'avis de MEDATech.", pages:[33,34,35]},
    {title:"Étalonner une articulation", items:["Travail de technicien.","Dégager tout l'espace autour du mât.","Relâcher la manette arrête le mât."], stop:"Le mât bouge sans commande et ne détecte rien autour.", pages:[35,36,37]},
    {title:"Diagnostiquer le bon système", items:["Trois écrans : codeurs, valves, électricité.","Ils servent à lire, pas à régler.","Valve hors de son mode : défaut normal."], stop:"Défaut dans son propre mode : c'est un vrai problème.", pages:[41,42]}
  ],
  [
    {title:"Brancher avec une barrière", items:["Brancher le 24 V et le câble d'arrêt d'urgence.","Installer la barrière avant de piloter.","Vous d'un côté, la machine et la foreuse de l'autre."], stop:"Le mât bouge tout seul ? Arrêt d'urgence aussitôt.", pages:[45,46]},
    {title:"Raccorder les quatre flexibles", items:["Pression et réservoir.","Détection de charge (Load Sense).","Drainage du carter."], stop:"Pompe changée : TRAJECTOIRE et LINÉAIRE peuvent mal marcher.", pages:[47,48]},
    {title:"Démarrer dans le bon ordre", items:["Brancher, puis attendre l'écran du panneau.","Allumer la télécommande avec le bouton vert.","Zone libre ? Appuyer sur le bouton bleu."], stop:"Avant de démarrer, regarder le grappin : une tige oubliée peut tomber.", pages:[49,"ER"]},
    {title:"Choisir un des six modes", items:["VEILLE : rien ne bouge.","RALENTI : chenilles. STABILISATEURS : vérins.","DIRECT, LINÉAIRE, TRAJECTOIRE : le mât."], stop:"Vérifier le mode affiché avant chaque geste.", pages:[50]},
    {title:"Utiliser les leviers seulement en LOCAL", items:["Mettre le panneau sur LOCAL avant de toucher un levier.","Une seule personne aux commandes.","Personne sous la charge."], stop:"Jamais les leviers pour rouler : toujours la radio.", pages:[50,51,"ER"]},
    {title:"Déplacer en pose de transport", items:["Grappin ouvert, télescope rentré, mât baissé et aligné.","Regarder le chemin : personnes, trous, obstacles.","Garder les câbles loin des chenilles."], stop:"Ne jamais se tenir devant ou à côté de la machine.", pages:[51,52,53]},
    {title:"Utiliser VEILLE pour préparer", items:["Associer la télécommande au récepteur.","Aucune commande de mouvement ne passe.","Les feux et les sécurités restent actifs."], stop:"Passer à un mode de travail seulement quand tout est prêt.", pages:[54]}
  ],
  [
    {title:"Ouvrir et fermer le grappin", items:["Tenir le bouton vert PINCE pendant tout le geste.","Bascule vers le bas : le grappin ferme.","Surveiller les deux bouts de la tige."], stop:"Ne jamais se placer sous le mât ou le grappin.", pages:[55,56,"ER"]},
    {title:"Choisir DIRECT ou LINÉAIRE", items:["DIRECT : vous commandez chaque articulation.","LINÉAIRE : la tige va en ligne droite.","LINÉAIRE est souvent plus simple."], stop:"Pousser peu au début : plus on pousse, plus ça va vite.", pages:[17,56,57]},
    {title:"Enregistrer les points utiles", items:["FOREUSE et ATTENTE sont obligatoires.","PLATEAU : au-dessus du bac à tiges.","POINT 1 et POINT 2 : pour contourner un obstacle."], stop:"La machine a changé de place ? Supprimer les anciens points.", pages:[58,59,60,64]},
    {title:"Placer les limites haut et bas", items:["Choisir la limite à l'écran, puis l'enregistrer.","Limite du haut : plus bas que les conduites, les câbles et le toit.","Limite du bas : au-dessus du sol."], stop:"Le logiciel ne voit ni les conduites ni le toit.", pages:[61,62,63]},
    {title:"Bloquer la zone de travail", items:["Installer les barrières.","Personne et aucun véhicule dans la zone du mât.","Nouvelle installation : refaire les points et les essais."], stop:"Le RodBot ne voit personne et ne voit aucun véhicule.", pages:[45,63,64]},
    {title:"Faire un trajet contrôlé", items:["Vérifier FOREUSE, ATTENTE et les deux limites.","Choisir la destination avec le sélecteur.","Relâcher la manette : le mât s'arrête."], stop:"Personne dans la zone du mât avant de lancer le trajet.", pages:[58,63,64]},
    {title:"Vérifier le bac à tiges", items:["Engager les fourreaux du bac dans le châssis.","Placer le bac entre les deux pattes de retenue.","Vérifier qu'il est bien aligné avant de charger."], stop:"Le bac n'est pas boulonné : seules les retenues le tiennent.", pages:[65]}
  ],
  [
    {title:"Vérifier simple en premier", items:["Mode, arrêts d'urgence, bouton bleu.","Clé, batterie, liaison radio.","Ensuite : alarmes, huile et codeurs."], stop:"Avant le bouton bleu : trouver la cause et vérifier que la zone est libre.", pages:[12,67,68,69]},
    {title:"Cadenasser avant tout entretien", items:["Mettre la machine hors tension.","Débrancher l'alimentation.","Poser le cadenas et l'étiquette (LOTO)."], stop:"Même hors tension, de la pression d'huile peut rester.", pages:[71]},
    {title:"Nettoyer sans endommager", items:["Cadenasser avant de laver.","Garder le jet loin des codeurs et du panneau électrique.","Ils résistent à l'eau, mais leurs joints sont fragiles."], stop:"Ne jamais arroser directement une pièce électrique.", pages:[71]},
    {title:"Inspecter et signaler", items:["Chaque jour : flexibles, câbles, essai sans tige. Chaque quart : interrupteur d'inclinaison.","Chaque semaine : arrêts d'urgence, graissage, chenilles, soudures.","Signaler tout problème tout de suite."], stop:"Défaut trouvé : le faire réparer avant de remettre en service.", pages:[12,20,71,72]},
    {title:"Utiliser les bons fluides", items:["Huile hydraulique : ISO VG 46.","Graisse : EP2.","Réducteur des chenilles : SAE 80W90."], stop:"Quelqu'un est près de la machine ? Ne pas bouger les articulations.", pages:[72,73]},
    {title:"Faire régler les patins", items:["Les patins guident le télescope et s'usent.","Jeu, blocage ou bruit : le signaler.","Réglage et remplacement : travail de technicien."], stop:"Ne pas régler les patins soi-même.", pages:[73,74,75]},
    {title:"Mesurer les chenilles", items:["Machine hors tension d'abord.","Mou normal : 20 à 25 mm.","Mesure X sous 8 mm : remplacer la chenille."], stop:"Le mou ne doit jamais dépasser 30 mm.", pages:[71,75,76]},
    {title:"Sécuriser avant de remorquer", items:["Vous : mettre le mât en pose de transport.","Technicien : attacher la machine, puis débloquer les freins.","Remettre les deux bouchons de frein avant de la détacher."], stop:"Sans ces bouchons, la machine n'a pas de freins.", pages:[52,78,79]},
    {title:"Réserver les annexes aux techniciens", items:["Connexion administrateur.","Module de trajectoire (PPU) : réinitialisation et mise à jour.","Jumeler une télécommande de rechange. Journaux de données."], stop:"Ne pas réinitialiser la PPU ni jumeler une télécommande de rechange : appeler MEDATech.", pages:[80,81,82,87]}
  ]
];

var FIELD_GUIDES_EN = [
  [
    {title:"Understand the RodBot's job", items:["It loads and unloads the rods for you.","The drill supplies its oil and power.","You control it with the radio remote."], stop:"Nobody in the arm's work area while the RodBot is working."},
    {title:"Choose the right mode", items:["DIRECT: you move each joint.","LINEAR: the rod moves in a straight line.","PATH: the arm moves by itself from point to point."], stop:"PATH only avoids the obstacles the software knows."},
    {title:"Find the main parts", items:["Point to the arm and the gripper.","Point to the tracks and the stabilizers (jacks).","Point to the tub, the panel screen (HMI) and the remote."], stop:"Never stand under the arm or the gripper."},
    {title:"Stay within capacity", items:["General lifting: 308 lb maximum.","Magnet: 120 lb maximum.","Tub: 35 rods, 5 in by 6 ft."], stop:"Is the load over the limit? Do not lift it."},
    {title:"Check power and slope", items:["Connect electrical and hydraulic power to the drill.","Maximum slope: 35° tub empty, 28° tub full.","To handle rods: 15° at most."], stop:"Arm out of the transport pose: the machine is less stable."}
  ],
  [
    {title:"Operate only when authorized", items:["Be trained on this machine.","Have read and understood the manual.","Follow the mine's rules."], stop:"Not trained or not authorized: do not use the machine."},
    {title:"Read the hazard level", items:["DANGER: risk of death.","WARNING: critical safety information.","CAUTION: risk of injury or damage."], stop:"Reading the manual is not enough: stay cautious."},
    {title:"Walk around before starting", items:["See who is in the work area.","Look for leaks, damaged cables and missing covers.","Read the alarms on the screen."], stop:"Oil injected under the skin: medical emergency, right away."},
    {title:"Find all four emergency stops", items:["Panel, remote, chassis, levers at the rear.","Point to each button before work.","Press one as soon as someone is in danger."], stop:"In LOCAL, the red button on the remote does not work."}
  ],
  [
    {title:"Name the arm movements", items:["J1, J2, J3: slew, hoist, telescope.","J4, J5, J6: wrist, rotate, tilt.","The gripper holds the rod."], stop:"A movement you did not command? Emergency stop."},
    {title:"Choose who has control", items:["REMOTE: the radio remote is in control.","LOCAL: the manual levers are in control.","Look at the switch before every move."], stop:"LOCAL does not stop the machine: the levers still move it."},
    {title:"Reset the safety circuit", items:["Release the emergency stop.","Make sure the area is clear.","Press the blue SAFETY RESET button."], stop:"Never reset before you find the cause of the stop."},
    {title:"Read the HMI status", items:["Check the active mode, at the top of the screen.","Check the alarms.","\"No Radio\": the remote is not in control."], stop:"Error on the screen: do not use the machine."},
    {title:"Understand the isolation valves", items:["One valve for the tracks and the stabilizers.","The other valve for the arm and the rest.","Without power, both close: no more oil."], stop:"Valve forced open: the safety system can no longer close it."}
  ],
  [
    {title:"Check the key", items:["Insert the key before you turn it on.","Leave it in place during work.","Remove it only when the machine is stopped."], stop:"Key removed while running: the radio cuts out and the machine stops."},
    {title:"Turn on the remote", items:["Press the green COMMENCER button.","Wait for the green light, at the bottom left of the screen.","Then set the panel to REMOTE."], stop:"To turn it off without stopping the drill: LOCAL first."},
    {title:"Use the remote emergency stop", items:["Panel on REMOTE: it stops the RodBot and the drill.","Twist the red button to release it.","Reset only when the area is clear."], stop:"In LOCAL, this button does not work: use another stop."},
    {title:"Choose the speed", items:["Rabbit (Fast): the maximum set speed.","Turtle (Slow): half the speed.","This choice works in DIRECT, LINEAR and PATH."], stop:"Even on Turtle, the gripper is not slowed."},
    {title:"Test the tilt switch", items:["Hold the remote level.","Tilted or dropped: the RodBot stops.","To restart: level, without touching the joysticks."], stop:"Check this safety at the start of every shift."},
    {title:"Read the amber beacon", items:["Steady: the remote is in control.","Flashing: automatic path, or machine on the move.","Off: panel on LOCAL."], stop:"Beacon off: the levers still move the machine."},
    {title:"Find the controls", items:["Point to the three joysticks.","Point to the mode buttons and the green PINCE (gripper) button.","Point to the emergency stop and the horn."], stop:"The emergency stop cuts the magnet: gripper open, the rod falls."},
    {title:"Read the remote display", items:["The screen is not a touchscreen.","Press the key above the icon.","The yellow box shows the active choice."], stop:"Read the mode on the screen before you move a joystick."},
    {title:"Change the battery safely", items:["Set the panel to LOCAL first.","Turn off, change the battery, release the stop, turn on.","Check the radio link before you go back to REMOTE."], stop:"Dead battery during work: the machine stops at once."}
  ],
  [
    {title:"Read the HMI colours", items:["Green: connected, everything works.","Yellow: loading or warning.","Tap the circle to see the details."], stop:"Red: do not work until you know why."},
    {title:"Clear every alarm", items:["Read the message.","Fix the problem.","Clear the faults one by one, on the screen."], stop:"Faults are still in the list: do not resume work."},
    {title:"Compare the screen to the machine", items:["Look at the arm on the screen.","Look at the real arm: same position?","Obstacle not on the screen: add a point to go around it."], stop:"The screen does not show every object in the mine."},
    {title:"Calibrate an encoder correctly", items:["Technician's job, with administrator login.","One joint at a time, at its zero position.","Set to zero, then check on the screen."], stop:"A wrong zero: the machine is wrong about the arm's position."},
    {title:"Keep slew within its limits", items:["The arm turns 330°, no more.","Dead zone: 30° the arm cannot reach.","Normal limits: 10° and 320°."], stop:"OVERRIDE lets the arm go all the way to the stops."},
    {title:"Avoid valve fault override", items:["For experienced operators only.","Allowed in two cases only: read them below.","Press the box again to remove it."], stop:"Valve overridden: the system ignores ALL its faults."},
    {title:"Set joystick response", items:["Curve: choose how sensitive the joysticks are.","Limit: lower the maximum speed in DIRECT.","Check that the icon lights up on the screen."], stop:"Never below 10% without asking MEDATech."},
    {title:"Calibrate a joint", items:["Technician's job.","Clear the whole space around the arm.","Releasing the joystick stops the arm."], stop:"The arm moves without a command and detects nothing around it."},
    {title:"Check the right system", items:["Three screens: encoders, valves, electrical.","They are for reading, not adjusting.","Valve outside its mode: the fault is normal."], stop:"Fault in its own mode: it is a real problem."}
  ],
  [
    {title:"Connect with a barrier in place", items:["Connect the 24 V and the emergency-stop cable.","Set up the barrier before you operate.","You on one side, the machine and the drill on the other."], stop:"The arm moves by itself? Emergency stop at once."},
    {title:"Connect all four hoses", items:["Pressure and tank.","Load sense.","Case drain."], stop:"Pump changed: PATH and LINEAR may work poorly."},
    {title:"Start in the right order", items:["Connect, then wait for the panel screen.","Turn the remote on with the green button.","Area clear? Press the blue button."], stop:"Before you start, look at the gripper: a forgotten rod can fall."},
    {title:"Choose one of six modes", items:["STANDBY: nothing moves.","CRAWL: tracks. JACKS: stabilizers.","DIRECT, LINEAR, PATH: the arm."], stop:"Check the displayed mode before every move."},
    {title:"Use levers only in LOCAL", items:["Set the panel to LOCAL before you touch a lever.","Only one person at the controls.","Nobody under the load."], stop:"Never use the levers to travel: always the radio."},
    {title:"Travel in the transport pose", items:["Gripper open, telescope in, arm lowered and aligned.","Check the way ahead: people, holes, obstacles.","Keep the cables away from the tracks."], stop:"Never stand in front of or beside the machine."},
    {title:"Use STANDBY to prepare", items:["Pair the remote with the receiver.","No movement command gets through.","The lights and safety functions stay active."], stop:"Switch to a work mode only when everything is ready."}
  ],
  [
    {title:"Open and close the gripper", items:["Hold the green PINCE (gripper) button during the whole action.","Toggle down: the gripper closes.","Watch both ends of the rod."], stop:"Never stand under the arm or the gripper."},
    {title:"Choose DIRECT or LINEAR", items:["DIRECT: you control each joint.","LINEAR: the rod moves in a straight line.","LINEAR is often simpler."], stop:"Push a little at first: the more you push, the faster it goes."},
    {title:"Save the useful points", items:["DRILL and STAGING are mandatory.","RACK POINT: above the rod tub.","POINT 1 and POINT 2: to go around an obstacle."], stop:"Has the machine moved? Delete the old points."},
    {title:"Set upper and lower limits", items:["Choose the limit on the screen, then save it.","Upper limit: lower than the pipes, the cables and the roof.","Lower limit: above the floor."], stop:"The software sees neither the pipes nor the roof."},
    {title:"Block access to the work area", items:["Set up the barriers.","No people and no vehicles in the arm's work area.","New setup: redo the points and the tests."], stop:"The RodBot cannot see people or vehicles."},
    {title:"Run a controlled path", items:["Check DRILL, STAGING and both limits.","Choose the destination with the selector.","Release the joystick: the arm stops."], stop:"Nobody in the arm's work area before you start the path."},
    {title:"Check the rod tub", items:["Fit the tub's fork pockets into the frame.","Place the tub between the two retaining tabs.","Check that it is aligned before loading."], stop:"The tub is not bolted: only the retainers hold it."}
  ],
  [
    {title:"Check simple causes first", items:["Mode, emergency stops, blue button.","Key, battery, radio link.","Then: alarms, oil and encoders."], stop:"Before the blue button: find the cause and make sure the area is clear."},
    {title:"Lock out before maintenance", items:["Power off the machine.","Disconnect the supply.","Apply the lock and the tag (LOTO)."], stop:"Even powered off, oil pressure can remain."},
    {title:"Clean without damage", items:["Lock out before washing.","Keep the jet away from the encoders and the electrical panel.","They resist water, but their seals are fragile."], stop:"Never spray an electrical part directly."},
    {title:"Inspect and report", items:["Every day: hoses, cables, test without a rod. Every shift: the tilt switch.","Every week: emergency stops, greasing, tracks, welds.","Report any problem right away."], stop:"Defect found: have it repaired before return to service."},
    {title:"Use the correct fluids", items:["Hydraulic oil: ISO VG 46.","Grease: EP2.","Track final drive: SAE 80W90."], stop:"Is someone near the machine? Do not move the joints."},
    {title:"Have wear pads adjusted", items:["The pads guide the telescope and wear out.","Looseness, sticking or noise: report it.","Adjusting and replacing: technician's job."], stop:"Do not adjust the pads yourself."},
    {title:"Measure the tracks", items:["Machine powered off first.","Normal sag: 20 to 25 mm.","Measurement X below 8 mm: replace the track."], stop:"The sag must never exceed 30 mm."},
    {title:"Secure before towing", items:["You: put the arm in the transport pose.","Technician: fasten the machine, then release the brakes.","Put both brake plugs back before you unhitch it."], stop:"Without these plugs, the machine has no brakes."},
    {title:"Leave appendices to technicians", items:["Administrator login.","Path Planning Unit (PPU): reset and update.","Pairing a replacement remote. Data logs."], stop:"Do not reset the PPU or pair a replacement remote yourself: call MEDATech."}
  ]
];

class Component extends DCLogic {
  MANUAL = "manuel-operateur.pdf";
  // PDF anglais (OM 10631, 82 pages) : ajouté au dépôt.
  MANUAL_EN = "manual-en.pdf";
  RA = "evaluation-risques.pdf";

  MODULES = [
    {
      num:"01", title:"Connaître le RodBot", short:"Présentation", chapters:"Chapitre 1", pages:"6-9",
      subtitle:"Voir le travail, les pièces et les limites de la machine.",
      intro:"Ce module garde les repères utiles pour travailler avec le RodBot : commande, alimentation, limites et arrêts d'urgence.",
      sections:[
        { title:"Qu'est-ce que le RodBot LP ?", page:6, blocks:[
          {t:"p", text:"À retenir : commande par radio-télécommande (RRC) et alimentation par câble depuis la foreuse."},
          {t:"ul", items:["Rester à distance de la zone des tiges.","Vérifier que le câble de liaison est branché et protégé.","Savoir que les arrêts d'urgence du RodBot et de la foreuse sont reliés."]} ]},
        { title:"Les trois modes de commande du mât", page:6, blocks:[
          {t:"ul", items:[
            "DIRECT (« manuel par télécommande ») : chaque mouvement d'articulation est activé individuellement à la manette, comme sur une machinerie lourde conventionnelle.",
            "LINÉAIRE : la tige se déplace en ligne droite (X, Y ou Z) d'un simple mouvement de manette ; le système actionne simultanément plusieurs distributeurs hydrauliques. L'opérateur garde le contrôle individuel du poignet, de la rotation et de l'inclinaison.",
            "TRAJECTOIRE : le mât se déplace automatiquement entre des points enregistrés par l'opérateur, en suivant une trajectoire calculée. Elle évite seulement ce que le logiciel connaît."] } ]},
        { title:"Principaux composants", page:7, blocks:[
          {t:"ul", items:["Mât télescopique (bras robotisé) sur piédestal","Grappin (pince) avec électroaimant","Bac à tubes amovible","Chenilles et vérins de stabilisation","Panneau électrique 24 V avec IHM tactile","Boîtier de télécommande radio et compartiment de rangement","Voyant lumineux ambre"] } ]},
        { title:"Dimensions & manipulation des tiges", page:8, blocks:[
          {t:"specs", rows:[["Poids à vide","5 800 lb"],["Poids avec bac vide","6 500 lb"],["Longueur × largeur","116 × 60 po"],["Hauteur minimale","90 po"],["Charge max (usage général)","308 lb"],["Charge max (électroaimant)","120 lb"],["Tiges","Ø 5 po × 6 pi"],["Capacité du bac","35 tiges"],["Portée verticale max (du sol, tige verticale)","159 po"],["Haut de la zone de travail (figure)","180 po (5 m), et la tige dépasse au-dessus"],["Portée horizontale max (de l'axe)","119 po"]] } ]},
        { title:"Alimentation & porteur", page:8, blocks:[
          {t:"specs", rows:[["Électrique","120 V c.a. · 4,5 A max"],["Hydraulique","2 500-3 000 psi · 80 L/min"],["Pompe requise","Cylindrée variable, détection de charge"],["Ensemble de liaison","30 pi"],["Freins","Serrage par ressort (SAHR), hydrostatiques"],["Garde au sol","10 po"],["Pente max, bac vide","35° / 70 %"],["Pente max, bac plein","28° / 53 %"],["Pente max, manutention","15° / 27 %"],["Vitesse max","2,8 km/h"]] },
          {t:"warn", w:"warn", text:"Les pentes maximales sont calculées pour la pose de déplacement. Déplacer le mât hors de cette pose modifie le centre de gravité et réduit la stabilité."} ]}
      ],
      quiz:[
        { text:"Combien de tiges le bac du RodBot peut-il contenir ?", options:["20","35","50"], correct:1 },
        { text:"Quels sont les trois modes de commande du mât ?", options:["DIRECT, LINÉAIRE, TRAJECTOIRE","MANUEL, SEMI-AUTO, AUTO","LOCAL, REMOTE, VEILLE"], correct:0 },
        { text:"Quelle est la charge maximale en levage par électroaimant ?", options:["308 lb","120 lb","500 lb"], correct:1 },
        { text:"D'où provient l'énergie du RodBot ?", options:["D'un moteur diesel embarqué","De batteries embarquées","D'une connexion câblée à la foreuse (électrique + hydraulique)"], correct:2 }
      ]
    },
    {
      num:"02", title:"Travailler en sécurité", short:"Sécurité", chapters:"Chapitre 2", pages:"10-12",
      subtitle:"Se préparer, éviter les dangers et trouver les quatre arrêts.",
      intro:"La liste des consignes couvre l'ajout de la télécommande radio et la planification de trajectoire. Seul un personnel formé et habilité peut mettre en service ou utiliser ce système.",
      sections:[
        { title:"Consignes d'utilisation", page:10, blocks:[
          {t:"ul", items:[
            "Le fabricant décline toute responsabilité en cas d'utilisation inappropriée ou de modifications arbitraires de l'équipement.",
            "L'opérateur doit avoir lu et compris le manuel et respecter les calendriers d'entretien recommandés.",
            "Utilisation, entretien et réparation réservés au personnel formé, conscient des dangers.",
            "Respecter les réglementations générales et locales en matière de santé et de sécurité."] } ]},
        { title:"Les pictogrammes du manuel", page:10, blocks:[]},
        { title:"Pratique sécuritaire de pleine conscience", page:11, blocks:[
          {t:"ul", items:[
            "N'utilisez le système que si vous êtes formé, habilité, en bonne condition physique et mentale, jamais sous l'influence d'alcool ou de drogues.",
            "Lisez et comprenez toutes les étiquettes avant utilisation.",
            "Ne retirez jamais les protections et capots de sécurité quand le système est sous tension.",
            "Il incombe à l'opérateur de connaître les conditions et la présence de personnel dans la zone de travail.",
            "N'intervenez en entretien/réparation que si vous êtes autorisé et qualifié ; pièces de rechange identiques ou équivalentes aux pièces d'origine.",
            "Résolvez tous les dysfonctionnements avant la remise en service ; n'utilisez pas la machine si une erreur est signalée dans le système de commande.",
            "En extérieur : n'utilisez pas le système en cas d'orage ou de vents violents (supérieurs à 65 km/h).",
            "Nettoyez les déversements ou fuites d'huile avant la mise en service."] } ]},
        { title:"Les quatre arrêts d'urgence", page:12, blocks:[
          {t:"p", text:"Quatre arrêts d'urgence interrompent immédiatement tout mouvement. Si le signal est couplé à la foreuse principale, l'activation d'un arrêt d'urgence sur l'une des machines déclenche l'arrêt des deux."},
          {t:"specs", rows:[["Panneau basse tension","Juste sous l'écran tactile (IHM)"],["Télécommande radio","Au centre, en bas"],["Châssis du RodBot","Coin inférieur avant droit"],["Commandes manuelles","À l'arrière, près des leviers hydrauliques"]] } ]}
      ],
      quiz:[
        { text:"Qui est habilité à utiliser le RodBot ?", options:["Tout employé de la mine","Le personnel formé, habilité et apte","Toute personne accompagnée d'un superviseur"], correct:1 },
        { text:"Combien d'arrêts d'urgence équipent la machine ?", options:["2","3","4"], correct:2 },
        { text:"En cas de blessure par injection de fluide haute pression ?", options:["Appliquer un pansement et surveiller","Contacter immédiatement les urgences médicales","Rincer à l'eau et reprendre le travail"], correct:1 },
        { text:"À partir de quelle vitesse de vent l'utilisation en extérieur est-elle interdite ?", options:["45 km/h","65 km/h","90 km/h"], correct:1 }
      ]
    },
    {
      num:"03", title:"Trouver les commandes", short:"Commandes", chapters:"Chapitres 3 à 5", pages:"13-16",
      subtitle:"Trouver J1-J6, LOCAL/REMOTE, RÉARMEMENT et les valves.",
      intro:"Chaque actionneur du mât porte un numéro et un nom de référence. Le panneau de commande basse tension et les valves d'isolement hydraulique déterminent qui commande la machine, et quand rien ne peut bouger.",
      sections:[
        { title:"Les segments du mât (J1 : J6)", page:13, blocks:[
          {t:"specs", rows:[["J1 · PIVOTEMENT","Tourne le mât sur son socle (Slew)"],["J2 · ÉPAULE","Monte et baisse le mât (Hoist)"],["J3 · TÉLESCOPE","Sort et rentre le mât (Tele)"],["J4 · POIGNET","Monte et baisse le grappin (Wrist)"],["J5 · ROTATION","Tourne le grappin (Rotate)"],["J6 · INCLINAISON","Incline le grappin (Tilt)"],["GRAPPIN (pince)","Tient la tige (Gripper)"]] },
          {t:"p", text:"Exemple : la fonction PIVOTEMENT (SLEW) correspond à J1. Ces noms sont utilisés partout, écrans, diagnostics, calibrage."} ]},
        { title:"Interrupteur de commande LOCAL / À DISTANCE", page:14, blocks:[
          {t:"p", text:"Pour utiliser la télécommande radio, l'interrupteur de commande par l'opérateur (OPERATOR CONTROL) du panneau doit être en position À DISTANCE (REMOTE)."} ]},
        { title:"Bouton de réarmement de sécurité", page:15, blocks:[
          {t:"p", text:"Il « met en place » le circuit de sécurité au démarrage du système, ou le réactive après qu'un arrêt d'urgence a été déclenché puis déverrouillé."} ]},
        { title:"Écran du panneau principal (IHM)", page:15, blocks:[
          {t:"p", text:"L'écran tactile affiche les informations du système de commande ; l'opérateur peut y modifier certains paramètres. Le détail des écrans est couvert au module 05."} ]},
        { title:"Valves d'isolement hydraulique", page:16, blocks:[
          {t:"p", text:"Deux valves d'activation/isolation normalement fermées sont intégrées au collecteur de liaison : l'une régule le débit vers les chenilles et vérins, l'autre vers tous les autres éléments. Leur état dépend du MODE choisi par l'opérateur, ou du système de sécurité s'il détecte une erreur."} ]}
      ],
      quiz:[
        { text:"À quoi correspond J1 ?", options:["Le TÉLESCOPE","Le PIVOTEMENT (slew)","L'INCLINAISON"], correct:1 },
        { text:"L'interrupteur est en mode LOCAL. Que fait la télécommande radio ?", options:["Elle fonctionne normalement","Ses signaux de mouvement sont ignorés","Elle ne commande que le grappin"], correct:1 },
        { text:"Que se passe-t-il pour les valves d'isolement en cas de coupure de courant ?", options:["Elles restent dans leur dernier état","Elles s'ouvrent pour purger la pression","Elles se ferment, plus aucune opération hydraulique"], correct:2 },
        { text:"À quoi sert le bouton de réinitialisation de sécurité ?", options:["À redémarrer l'IHM","À activer/réactiver le circuit de sécurité","À effacer les journaux de données"], correct:1 }
      ]
    },
    {
      num:"04", title:"Utiliser la télécommande", short:"Télécommande", chapters:"Chapitres 6 et 10", pages:"17-24 · 44",
      subtitle:"Repérer chaque commande et changer la batterie en sécurité.",
      intro:"La RRC est conçue pour résister aux chocs, à la saleté et à l'eau. Manettes proportionnelles à rappel au zéro ; l'arrêt d'urgence fonctionne en série avec ceux du RodBot et de la foreuse mère.",
      sections:[
        { title:"Clé physique & interverrouillage", page:18, blocks:[]},
        { title:"Activer / désactiver la télécommande", page:17, blocks:[
          {t:"ul", items:[
            "Prérequis : interrupteur du panneau sur À DISTANCE (REMOTE) : sinon aucun message de mouvement n'est reconnu.",
            "MARCHE : bouton ON sur le côté gauche ; le voyant DEL en bas à gauche de l'écran devient vert.",
            "ARRÊT : appuyer sur l'arrêt d'urgence de la télécommande, puis le déverrouiller en tournant la tête rouge en champignon."] } ]},
        { title:"Arrêt d'urgence de la RRC", page:18, blocks:[
          {t:"p", text:"L'e-stop de la télécommande commande un relais monté en série avec les autres arrêts d'urgence du RodBot et de la foreuse mère. En mode REMOTE, une pression arrête les deux machines, même effet qu'un e-stop câblé."} ]},
        { title:"Modes Rapide (Rabbit) / Lent (Turtle)", page:19, blocks:[
          {t:"p", text:"Applique un facteur d'échelle à toutes les articulations dans les modes DIRECT, LINÉAIRE et TRAJECTOIRE. Rabbit = vitesse maximale définie dans les consignes de valve ; Turtle = vitesse de chaque articulation réduite de 50 % : sauf le grappin."} ]},
        { title:"Interrupteur d'inclinaison", page:19, blocks:[
          {t:"p", text:"Si la télécommande est inclinée ou tombe (opérateur en difficulté), le RodBot passe en arrêt de sécurité : alimentation hydraulique coupée, sans déclencher l'e-stop de la foreuse câblée. Dès que la RRC est remise à l'horizontale, manettes au neutre, le système repasse automatiquement en veille."} ]},
        { title:"Voyant lumineux ambre", page:20, blocks:[
          {t:"ul", items:["ALLUMÉ (fixe) : mode CONTRÔLE À DISTANCE actif.","CLIGNOTANT : mât en mode TRAJECTOIRE ou machine en déplacement (RALENTI).","ÉTEINT : mode LOCAL."] } ]},
        { title:"Manettes, boutons & interrupteurs", page:21, blocks:[
          {t:"ul", items:[
            "3 manettes proportionnelles (JS1, JS2, JS3) à ressort de rappel.",
            "Boutons de sélection de modes : VEILLE, DIRECT, LINÉAIRE / MARCHE, STABILISATEURS et balayage.",
            "Bouton jaune : activation de la TRAJECTOIRE. Bouton vert : activation du grappin.",
            "Contrôle de l'électroaimant, klaxon + gyrophare, Rabbit/Turtle, luminosité d'écran, feux de travail, aide.",
            "Arrêt d'urgence au centre, en bas. Témoins d'état et de batterie faible."] } ]},
        { title:"Écran de la télécommande", page:23, blocks:[
          {t:"p", text:"Écran non tactile : les touches du clavier au-dessus correspondent aux icônes affichées. L'affichage s'adapte à l'état du RodBot : indicateur d'ÉTAT système, type de mode, état du grappin et de l'aimant, batterie, mode Lent/Rapide, positions du plateau et points de trajectoire. L'encadré jaune signale l'élément sélectionné."} ]},
        { title:"Batterie : remplacement & chargement", page:44, blocks:[
          {t:"steps", items:[
            "Placez le sélecteur de COMMANDE PAR L'OPÉRATEUR sur LOCAL.",
            "Mettez la télécommande sur OFF (e-stop de la RRC).",
            "Remplacez la batterie.",
            "Remettez la télécommande sur MARCHE (ON).",
            "Vérifiez que l'icône de liaison radio est rétablie en bas du moniteur.",
            "Remettez le sélecteur en position À DISTANCE."] },
          {t:"p", text:"Le coffret de rangement sur la machine contient le chargeur : insérez la batterie, la charge démarre automatiquement."} ]}
      ],
      quiz:[
        { text:"Que se passe-t-il si on retire la clé physique pendant le fonctionnement ?", options:["Rien, la clé ne sert qu'au démarrage","La connexion est rompue et un arrêt est déclenché","La machine passe en mode LOCAL"], correct:1 },
        { text:"Le mode Turtle (lent) réduit la vitesse des articulations de…", options:["25 %","50 % : sauf le grappin","75 %, grappin compris"], correct:1 },
        { text:"La télécommande tombe au sol. Que fait le RodBot ?", options:["Il continue son mouvement","Il passe en arrêt de sécurité : hydraulique coupée","Il déclenche l'e-stop de la foreuse câblée"], correct:1 },
        { text:"Le voyant ambre clignote. Cela signifie…", options:["Mode LOCAL actif","Batterie faible de la RRC","Mât en TRAJECTOIRE ou déplacement en RALENTI"], correct:2 },
        { text:"Pour remplacer la batterie sans déclencher d'arrêt d'urgence, la première étape est…", options:["Passer le sélecteur du panneau sur LOCAL","Appuyer sur l'e-stop de la RRC directement","Débrancher le câble de liaison"], correct:0 }
      ]
    },
    {
      num:"05", title:"Lire l'écran et les alarmes", short:"IHM & réglages", chapters:"Chapitres 7 à 9", pages:"25-43",
      subtitle:"Lire les couleurs, les alarmes et les diagnostics.",
      intro:"L'IHM du panneau électrique donne accès à l'état du système, aux alarmes et aux paramètres d'étalonnage. Certains réglages exigent la connexion administrateur et une vigilance particulière.",
      sections:[
        { title:"Écran d'accueil de l'IHM", page:25, blocks:[
          {t:"ul", items:[
            "État de la connexion radio : vert = connectée, rouge = non opérationnelle ou non autorisée.",
            "Barre supérieure, mode en cours : MÂT DIRECT, LINÉAIRE, TRAJECTOIRE, LOCAL, RALENTI, STABILISATEURS, VEILLE ou DÉFAUT.",
            "Indicateurs d'état : vert = opérationnel, rouge = hors tension ou ERREUR, jaune = chargement ou avertissement. Appuyez sur un cercle pour plus d'informations.",
            "Versions logicielles PLC et PPU affichées ; boutons Paramètres, Diagnostics, Alarmes, vue RVIZ."] } ]},
        { title:"Alarmes & effacement des défauts", page:27, blocks:[
          {t:"p", text:"Le tableau des alarmes classe les entrées en informations, avertissements et défauts système. Causes typiques : défauts du réseau CAN au démarrage, articulations actionnées manuellement en mode télécommande… Les défauts résolus passent à l'état Inactif."} ]},
        { title:"Vue TRAJECTOIRE (modèle 3D)", page:28, blocks:[
          {t:"p", text:"Modèle 3D en temps réel de la position du mât et des obstacles modélisés par le logiciel de planification. Utile après une collision, pour confirmer les lectures des codeurs et diagnostiquer les points de consigne. Quatre vues, appuyez pour agrandir."} ]},
        { title:"Calibrage des codeurs (point zéro)", page:30, blocks:[
          {t:"p", text:"Requis si un codeur est remplacé ou s'il a glissé sur son arbre : sans réinitialisation du point zéro, l'orientation transmise est fausse."},
          {t:"steps", items:[
            "Allumez la machine et réglez la télécommande en mode DIRECT.",
            "Connectez-vous sur l'IHM avec les identifiants administrateur (Annexe A).",
            "Une articulation à la fois, amenez-la à sa position d'origine (butée définie : J1 antihoraire, J2 haut max, J3 rentré, J4 bas max, J5 antihoraire, J6 vérin déployé).",
            "Appuyez sur le bouton correspondant sur l'IHM et vérifiez que la valeur passe à zéro (1° ou 359° acceptable)."] } ]},
        { title:"Limites de la rotation de pivotement", page:32, blocks:[
          {t:"p", text:"Butées mécaniques à ±165° (course totale 330°, zone morte de 30° du côté opposé au bac à tiges). Les limites logicielles par défaut sont 10° et 320° ; modifiables à l'écran d'étalonnage en appuyant sur la valeur."} ]},
        { title:"Contournement des erreurs de valve", page:32, blocks:[
          {t:"p", text:"Réservé à un opérateur expérimenté, dans deux scénarios seulement : un défaut connu non critique (ex. surchauffe) qu'il faut absolument dépasser, ou un défaut sur le bloc de valves de l'autre mode que celui utilisé."} ]},
        { title:"Courbes des manettes & limites de consigne", page:33, blocks:[
          {t:"p", text:"Les courbes (0 à 3) définissent la sensibilité des actionneurs par rapport à la manette : plus de course pour la précision, ou montée linéaire en vitesse. Sélectionnez la courbe sur l'IHM et vérifiez que l'icône s'allume."},
          {t:"p", text:"Les LIMITES DES CONSIGNES DE VALVE réduisent la vitesse maximale de chaque articulation en mode DIRECT (les deux sens ; la gravité peut créer un écart). Plage utile : 10 à 100 % : consultez MEDATech pour un tiroir de valve différent au-delà. Un bouton rétablit les valeurs d'usine."} ]},
        { title:"Réglage des articulations (étalonnage PPU)", page:35, blocks:[
          {t:"p", text:"Si le mât devient saccadé en LINÉAIRE/TRAJECTOIRE malgré un calibrage codeur correct : étalonnage Seuil (consigne minimale de mouvement) et Dynamique (délais et vitesses). Positionnez chaque articulation à ±2°/5 mm de la pose cible en mode DIRECT, lancez depuis l'IHM (bouton jaune → vert), puis maintenez la manette gauche : l'articulation fait 2 cycles de va-et-vient (« CALIBRATING »). Relâcher la manette annule."},
          {t:"p", text:"Ensuite : clé USB rouge MEDATech dans le câble bleu du PPU (1 min), envoyer le dossier « medatech_calibration » au service MEDATech, recharger le fichier « cal.7z » retourné sur la clé, réinsérer (1 min) et redémarrer le PPU depuis l'IHM."} ]},
        { title:"Écrans de diagnostics", page:41, blocks:[
          {t:"ul", items:["Diagnostic des codeurs.","Diagnostic des valves.","Diagnostic du système électrique."] } ]}
      ],
      quiz:[
        { text:"Avant de reprendre le fonctionnement après des défauts, il faut…", options:["Effacer uniquement les défauts actifs","Effacer les défauts actifs ET inactifs","Redémarrer la machine, rien d'autre"], correct:1 },
        { text:"Un contournement d'erreur de valve…", options:["Ignore TOUS les défauts de cette valve, réservé aux cas non critiques","Ne dure que 30 secondes","Est recommandé à chaque défaut"], correct:0 },
        { text:"Quelle est la course totale du pivotement entre butées mécaniques ?", options:["360°","330° (±165°)","180°"], correct:1 },
        { text:"Le mât est saccadé en mode LINÉAIRE malgré des codeurs calibrés. Que faire ?", options:["Un réglage des articulations (étalonnage PPU)","Remplacer la pompe","Passer en mode Rabbit"], correct:0 },
        { text:"Des valves du mode RALENTI affichent un défaut pendant le mode MÂT…", options:["C'est normal : elles sont hors de leur mode désigné","Il faut arrêter la machine immédiatement","Il faut contourner le défaut"], correct:0 }
      ]
    },
    {
      num:"06", title:"Démarrer et déplacer", short:"Mise en route", chapters:"Chapitres 11.1 à 11.5", pages:"45-54",
      subtitle:"Brancher, démarrer, choisir un mode et déplacer par radio.",
      intro:"Le RodBot n'a aucune source d'énergie embarquée : tout passe par les câbles de liaison de 10 m vers la foreuse. Ce module couvre le branchement, le démarrage et le déplacement de la machine.",
      sections:[
        { title:"Connexion électrique & arrêt d'urgence", page:45, blocks:[
          {t:"p", text:"Deux connexions électriques sous gaine spirale : un câble 24 V CC pour l'électronique embarquée et un câble d'arrêt d'urgence reliant les circuits e-stop du RodBot et de la foreuse mère. Un boîtier de raccordement (120 V CA → 24 V CC) se monte sur la foreuse ; raccordement aux connecteurs 2 et 4 du panneau."} ]},
        { title:"Raccordement hydraulique", page:47, blocks:[
          {t:"p", text:"L'ensemble de flexibles de liaison (10 m) raccorde le RodBot à la pompe de la foreuse : Pression, Réservoir, Détection de charge (LS) et Drainage du carter. Une cloison à raccords rapides se monte sur la foreuse ou la pompe (2 boulons 3/8 po)."} ]},
        { title:"Mise en marche, la séquence", page:49, blocks:[
          {t:"steps", items:[
            "Raccordez le RodBot à l'alimentation (câble de liaison → coffret de la foreuse principale).",
            "Attendez l'allumage de l'écran IHM (~30 secondes).",
            "Vérifiez que l'e-stop de la télécommande est déverrouillé, puis appuyez sur le bouton vert de démarrage.",
            "Suivez les instructions à l'écran pour appairer la RRC (nouvel appui sur le bouton vert).",
            "Appuyez sur le bouton de réarmement de sécurité du panneau de contrôle.",
            "Attendez la fin de la séquence de démarrage affichée sur l'IHM.",
            "En mode VEILLE, le système est prêt : sélectionnez un mode depuis les boutons latéraux de la RRC."] } ]},
        { title:"Les six modes de fonctionnement", page:50, blocks:[
          {t:"specs", rows:[["VEILLE (Stand By)","Mode de sécurité : aucune commande traitée. Arrêt d'urgence, inclinaison et feux restent actifs"],["RALENTI (Crawl)","Chenilles uniquement"],["STABILISATEURS (Jacks)","Les 4 vérins uniquement"],["DIRECT","Articulations individuelles du mât"],["LINÉAIRE (Linear)","Grappin en lignes droites X-Y-Z"],["TRAJECTOIRE (Path)","Déplacement autonome entre points enregistrés"]] } ]},
        { title:"Commande manuelle & leviers", page:50, blocks:[
          {t:"p", text:"Toutes les fonctions peuvent être actionnées aux leviers des distributeurs, uniquement avec le sélecteur en LOCAL. En mode TÉLÉCOMMANDE, un levier actionné est détecté comme erreur de valve : arrêt de protection, hydraulique coupée. Annulation : passer en LOCAL + bouton de réarmement de sécurité."} ]},
        { title:"Déplacement (RALENTI) & pose de transport", page:51, blocks:[
          {t:"p", text:"Vous ne pouvez pas passer en mode RALENTI si les mâchoires du grappin sont fermées. Avant tout déplacement, placez le mât en pose de transport :"},
          {t:"ul", items:["Pivotement parallèle au châssis","Épaule abaissée au maximum","Télescope rétracté","Poignet orienté vers le bas","Grappin ouvert"] },
          {t:"p", text:"Vitesses chenilles : Hi 2,8 km/h · Lo 1,5 km/h. Pour changer : tournez la valve de dérivation manuelle (carré 0,55 po) de 90° : horaire = Hi, antihoraire = Lo."} ]},
        { title:"Mode VEILLE", page:54.5, blocks:[
          {t:"p", text:"Permet d'appairer la RRC sans qu'aucune commande ne soit traitée. Toutes les fonctions de sécurité (e-stop, inclinaison) et les feux restent fonctionnels : un mode sûr pour démarrer la télécommande avant de passer aux modes de travail."} ]}
      ],
      quiz:[
        { text:"Quelle est la longueur des câbles de liaison vers la foreuse ?", options:["5 m","10 m","20 m"], correct:1 },
        { text:"Comment le RodBot doit-il être installé par rapport à l'opérateur ?", options:["Une barrière les sépare, pilotage radio de part et d'autre","Côte à côte pour une meilleure visibilité","Peu importe, la radio porte à 100 m"], correct:0 },
        { text:"Peut-on passer en mode RALENTI avec le grappin fermé ?", options:["Oui, sans restriction","Oui, mais en vitesse Lo uniquement","Non, c'est impossible"], correct:2 },
        { text:"Un levier manuel est actionné pendant le mode TÉLÉCOMMANDE…", options:["Le levier prend la priorité","Erreur de valve → arrêt de protection, hydraulique coupée","Le mouvement s'additionne à la commande radio"], correct:1 },
        { text:"Le déplacement de la machine doit se faire…", options:["Par télécommande radio uniquement","Aux valves manuelles pour plus de précision","Indifféremment radio ou leviers"], correct:0 }
      ]
    },
    {
      num:"07", title:"Déplacer les tiges", short:"Manutention", chapters:"Chapitres 11.6 et 11.7", pages:"54-66",
      subtitle:"Prendre une tige et utiliser DIRECT, LINÉAIRE ou TRAJECTOIRE.",
      intro:"Le cœur du métier : déplacer les tiges entre le plateau et la foreuse. DIRECT ou LINÉAIRE au choix de l'opérateur ; TRAJECTOIRE pour les déplacements automatisés, à condition de définir correctement points et limites.",
      sections:[
        { title:"Commande du grappin (pince)", page:55, blocks:[
          {t:"p", text:"Deux actions simultanées sont requises sur la RRC. FERMER : bouton vert GRAPPIN + bascule GRAPPIN vers le bas. OUVRIR : bouton vert GRAPPIN maintenu + bascule vers le haut maintenue au moins 1 seconde."} ]},
        { title:"Choisir entre DIRECT et LINÉAIRE", page:56, blocks:[
          {t:"p", text:"DIRECT : comme une grue traditionnelle, chaque actionneur commandé indépendamment (étiquettes bleues, lettres blanches, sur la façade). LINÉAIRE : l'effecteur suit des lignes droites, AVANT/ARRIÈRE, HAUT/BAS, GAUCHE/DROITE (pivotement) : étiquettes orange ; manette gauche = haut/bas + gauche/droite, manette droite = intérieur/extérieur. Poignet, rotation et inclinaison restent commandables individuellement."} ]},
        { title:"Points de consigne TRAJECTOIRE", page:58, blocks:[
          {t:"p", text:"Accès à l'écran de configuration : maintenir le bouton DIRECT ou LINÉAIRE pendant 3 secondes. Sélectionnez un point avec l'interrupteur « Point de trajectoire », puis « Enregistrer/Sélection » vers le haut pour enregistrer (une coche apparaît) ou vers le bas pour supprimer."},
          {t:"specs", rows:[["PLATEAU 1 (Rack Point 1)","Au-dessus du bac. Déjà réglé, modifiable"],["PLATEAU 2 (Rack Point 2)","Facultatif. Deuxième plateau, au sol ou à l'écart. Tige saisie au centre (± 5 cm), au moins 30 cm au-dessus, parallèle au plateau"],["ATTENTE (Staging Point)","Obligatoire. Dernier point avant la foreuse. Peut servir d'arrêt si la foreuse a un présentateur de tiges"],["FOREUSE (Drill Point)","Obligatoire. Là où la tige est remise à la foreuse"],["POINT 1, POINT 2","Facultatifs. Pour contourner un obstacle"]] },
          {t:"p", text:"Exemple d'enchaînement : PLATEAU → POINT 2 → POINT 1 → ATTENTE → FOREUSE."} ]},
        { title:"Limites supérieure & inférieure (anti-collision)", page:61, blocks:[
          {t:"p", text:"Le planificateur évite d'office : le RodBot lui-même, la foreuse (positionnée d'après le point FOREUSE), le bac à tiges, l'arrière et le plancher. L'opérateur définit en plus deux plans horizontaux, toit/services et sol/rebord."},
          {t:"p", text:"Définition d'un plan : amener le centre de gravité du grappin (vide de préférence) à la hauteur voulue, généralement ~30 cm du sol pour la limite inférieure, puis actionner l'interrupteur vers le haut. Procédure identique pour la limite supérieure."} ]},
        { title:"Pas de système de vision !", page:63, blocks:[]},
        { title:"Fonctionner en mode TRAJECTOIRE", page:64, blocks:[
          {t:"p", text:"Prérequis : FOREUSE, ATTENTE et LIMITES SUPÉRIEURE/INFÉRIEURE définis. Maintenir le bouton jaune TRAJECTOIRE + manette droite : à droite = vers le PLATEAU, à gauche = vers la FOREUSE. Une fois le mouvement amorcé, le bouton peut être relâché ; la manette maintenue poursuit le déplacement, la relâcher arrête le mât."},
          {t:"p", text:"Relâcher le bouton jaune ramène au mode précédent (LINÉAIRE ou DIRECT) : vous pouvez reprendre la main à tout moment, puis réactiver la TRAJECTOIRE : une nouvelle trajectoire est calculée."} ]},
        { title:"Chargement du bac à tiges", page:65, blocks:[
          {t:"ul", items:[
            "Les fourreaux pour fourches du bac s'engagent dans les profilés du châssis.",
            "Le bac se positionne latéralement entre les deux pattes de retenue du châssis.",
            "Le bac n'est PAS boulonné : il est maintenu par ces dispositifs d'alignement et de retenue."] } ]}
      ],
      quiz:[
        { text:"Comment ouvre-t-on le grappin ?", options:["Bouton vert + bascule vers le haut maintenue ≥ 1 s","Un simple appui sur la bascule","Double appui rapide sur le bouton vert"], correct:0 },
        { text:"Quels points sont obligatoires pour utiliser le mode TRAJECTOIRE ?", options:["POINT 1 et POINT 2","FOREUSE, ATTENTE et les LIMITES sup./inf.","Seulement PLATEAU 1"], correct:1 },
        { text:"Le RodBot détecte-t-il une personne entrant dans sa zone de travail ?", options:["Oui, par caméras","Oui, par capteurs laser","Non, aucun système de vision : barrières obligatoires"], correct:2 },
        { text:"Après un déplacement en RALENTI, les points de consigne…", options:["Sont tous conservés","Sont tous supprimés sauf PLATEAU 1","Sont convertis en points par défaut"], correct:1 },
        { text:"Comment le bac à tiges est-il fixé au châssis ?", options:["Boulonné aux quatre coins","Par brides hydrauliques","Non boulonné : fourreaux et pattes de retenue"], correct:2 }
      ]
    },
    {
      num:"08", title:"Entretenir et dépanner", short:"Entretien", chapters:"Chapitres 12 et 13, annexes", pages:"67-87",
      subtitle:"Vérifier, cadenasser, nettoyer, graisser et transporter.",
      intro:"Un entretien régulier garantit un fonctionnement sécuritaire et fiable. Cette section s'adresse au personnel qualifié : et le dépannage commence toujours par les causes simples.",
      sections:[
        { title:"Guide de dépannage, les cas fréquents", page:67, blocks:[]},
        { title:"Règles d'or avant tout entretien", page:71, blocks:[]},
        { title:"Nettoyage", page:71, blocks:[
          {t:"p", text:"Le RodBot peut et doit être nettoyé : mais jamais de jet direct de nettoyeur à pression sur les composants électriques (codeurs rotatifs, panneau) : la pression endommage leurs joints d'étanchéité."} ]},
        { title:"Inspections régulières", page:71, blocks:[
          {t:"specs", rows:[["Flexibles, conduites, câbles (dommages, fuites)","Quotidienne"],["Test sans tige, mouvements normaux","Quotidienne"],["Interrupteur d'inclinaison de la télécommande (leçon 4.5)","Quotidienne, au début de chaque quart"],["Arrêts d'urgence fonctionnels","Hebdomadaire"],["Lubrification articulations & couronnes","Hebdomadaire"],["Inspection des chenilles","Hebdomadaire"],["Structures : déformations, fissures de soudure","Hebdomadaire"],["Niveau d'huile réducteur de chenilles","500 h"],["Vidange huile réducteur","2 000 h"],["Patins d'usure du télescope","Au besoin"]] },
          {t:"p", text:"Signalez immédiatement tout problème constaté à la direction et/ou au personnel d'entretien."} ]},
        { title:"Fluides & points de graissage", page:72, blocks:[
          {t:"specs", rows:[["Huile hydraulique","ISO VG 46"],["Graisse (articulations mécaniques)","EP2"],["Huile réducteur d'entraînement final","SAE 80W90"]] },
          {t:"p", text:"10 points de graissage : 4 sur la couronne d'orientation de la base, 4 sur la couronne de rotation, 2 sur le vérin d'inclinaison. Pour les couronnes : graissez, tournez l'articulation d'environ 30°, répétez sur toute la plage."} ]},
        { title:"Patins d'usure du télescope", page:73, blocks:[
          {t:"p", text:"Huit patins en plastique guident la glissière du télescope ; ils s'usent et exigent un réglage pour limiter le jeu. Procédure : mât horizontal au-dessus du bac, flèche déployée de 3 po, machine hors tension. Desserrer les contre-écrous, régler les patins 1-2 puis 7-8 avec un jeu d'environ 1/8 po (plaque calibre 11) ; patins 3-4 et 5-6 accotés sans serrage. Resserrer les contre-écrous."} ]},
        { title:"Entretien des chenilles", page:75, blocks:[
          {t:"p", text:"Tension : la flèche (le mou) doit mesurer 20 à 25 mm (règle droite + ruban). Jamais plus de 30 mm ni de tension excessive. Réglage par la valve derrière la plaque signalétique : injecter de la graisse pour tendre, dévisser lentement pour détendre."},
          {t:"specs", rows:[["Chenille neuve","X = 22 mm"],["Usure 50 %","X = 15 mm"],["Limite de remplacement","X < 8 mm"]] } ]},
        { title:"Transport, ancrage, remorquage & levage", page:76, blocks:[
          {t:"p", text:"Quatre façons de transporter : déplacement autonome, remorquage au sol, chariot élévateur/télescopique, remorque surbaissée, toujours avec le mât en pose de transport. 4 points d'ancrage sur le châssis (arrimage, remorquage, levage) et 4 points de levage 9/16 po sur le bac ; passages de fourches sur châssis et bac."} ]},
        { title:"Les annexes du manuel", page:80, blocks:[
          {t:"ul", items:[
            "A (p. 80) : Paramètres de connexion administrateur de l'IHM.",
            "B (p. 81) : Réinitialisation de la PPU : bouton d'alimentation 5 s, attendre 60 s ; sinon contacter MEDATech.",
            "C (p. 82) : Appairage de la télécommande AUTEC et du récepteur (procédure START/ARRÊT).",
            "D (p. 84) : Mise à jour logicielle du PPU : fichier taiga.7z sur clé USB, attendre 10 min, vérifier la version sur l'IHM.",
            "E (p. 87) : Journaux de données : Wi-Fi « MEDATech-Datalogger », tableau de bord logger.local, journaux UDP/CAN par intervalles de 5 min."] } ]}
      ],
      quiz:[
        { text:"Avant tout entretien, y compris le lavage, il faut…", options:["Mettre hors tension, débrancher et appliquer le LOTO","Passer en mode VEILLE","Fermer le grappin"], correct:0 },
        { text:"Les fonctions du mât sont anormalement lentes. Cause probable ?", options:["Pompe usée","Mode Turtle (lent) actif","Batterie RRC faible"], correct:1 },
        { text:"Quelle est la flèche (le mou) correcte d'une chenille ?", options:["5-10 mm","20-25 mm","40-50 mm"], correct:1 },
        { text:"Après un remorquage, il faut…", options:["Vidanger l'huile hydraulique","Réinstaller les bouchons SAHR : sinon pas de freins","Recalibrer les codeurs"], correct:1 },
        { text:"Quelle huile hydraulique est approuvée ?", options:["ISO VG 46","SAE 80W90","ATF Dexron III"], correct:0 }
      ]
    }
  ];

  RRC_SPOTS = [
    { x:50, y:22, name:"Écran de la télécommande", page:23, desc:"Écran **non tactile**. Les touches du clavier suivent les icônes affichées. Affiche le mode actif, l'état du **grappin** et de l'**aimant**, la batterie et les points. Encadré **jaune** = élément choisi." },
    { x:26, y:52, name:"Manette gauche (JS1)", page:21, desc:"Proportionnelle, retour au centre. **DIRECT** : pivotement et épaule. **LINÉAIRE** : ##la pousser fait descendre la tige##. La tirer vers soi la fait monter. À gauche ou à droite, le mât pivote. Molette **INCL PINCE** : inclinaison de la pince (**J6**). Directions détaillées : page 22." },
    { x:75.5, y:49, name:"Manette droite (JS3)", page:21, desc:"**DIRECT** : télescope et poignet. **LINÉAIRE** : à gauche, la tige vient vers la base. À droite, elle s'éloigne. **TRAJECTOIRE** : droite = **PLATEAU** (étiquette jaune **MAG**), gauche = **FOREUSE**. Molette **ROTATION PINCE** (**J5**). Directions : page 22." },
    { x:50.5, y:74, name:"Arrêt d'urgence", page:18, desc:"Champignon rouge. Une pression arrête les **DEUX** machines (RodBot + foreuse). ##En mode LOCAL, il ne fonctionne pas.## Cliquez pour tester.", estop:true },
    { x:40.5, y:76, name:"Bouton TRAJ (jaune)", page:64, desc:"Active le mode **TRAJECTOIRE**. Maintenir ce bouton + manette droite. Le mât va seul entre les points. Relâcher la manette **arrête** le mât." },
    { x:60, y:76, name:"Bouton PINCE (vert)", page:55, desc:"**Deux gestes** en même temps. **FERMER** : bouton vert + bascule bas. **OUVRIR** : bouton vert + bascule haut tenue **≥ 1 s** (anti-chute de tige)." },
    { x:41, y:60, name:"Point de trajectoire (sélection)", page:58, desc:"Interrupteur **PTS AUTO** : choix des points (**PLATEAU, ATTENTE, FOREUSE, POINT 1-2**). Écran de config : maintenir **DIRECT** ou **LINÉAIRE** pendant **3 s**." },
    { x:59.5, y:60, name:"ENR / SUPPRIMER", page:58, desc:"Vers le haut : **enregistre** (coche à l'écran). Vers le bas : **supprime**. Même geste pour les limites anti-collision." },
    { x:20.5, y:76, name:"Électroaimant (SOUS TENSION / ARRÊT)", page:21, desc:"Commande l'**électroaimant** du grappin. Saisit les tiges une à une. Charge max avec l'aimant : **120 lb**. ##L'arrêt d'urgence coupe l'aimant## : une tige tenue par l'aimant seul tombe. Fermer la pince avant de déplacer la tige." },
    { x:27, y:76, name:"Rapide / Lent (Rabbit-Turtle)", page:19, desc:"Règle la vitesse des articulations (DIRECT, LINÉAIRE, TRAJECTOIRE). **Turtle = -50 %**. Le grappin garde sa vitesse." },
    { x:33.5, y:76, name:"Klaxon & gyrophare", page:21, desc:"Avertisseur sonore et feux. Le klaxon sonne au passage **entre le déplacement et le mât**, pour prévenir le personnel." },
    { x:80.2, y:76, name:"Feux DÉP. LENTE / MÂT", page:21, desc:"Bascule de **feux**. Vers le haut : feux de **déplacement** (DÉP. LENTE). Vers le bas : feux du **mât** (MÂT). ##Elle ne choisit pas le mode.## Les modes se choisissent sur les côtés de la télécommande." },
    { x:11, y:86, name:"Interrupteur d'inclinaison (interne)", page:19, desc:"Capteur interne. Télécommande penchée ou tombée : ##arrêt de sécurité, hydraulique coupée.## Remise à plat + manettes au neutre = retour en veille. **À tester chaque quart.**" },
    { x:50, y:49, name:"Manette centrale (JS2)", page:22, desc:"Manette du **milieu**. Bouge le **grappin** (avec le bouton vert) : haut = ouvrir, bas = fermer. En **RALENTI**, avance et recul de la machine. Directions par mode : page 22." },
    { x:17.2, y:57.9, name:"Boutons de modes (gauche)", page:21, desc:"Boutons sur le **côté gauche**, pas à l'écran. **DÉP. LENTE** : mode **RALENTI**, pour les chenilles (« balayage » sur la figure du manuel). **STABS** : **stabilisateurs**. ##Impossible de passer en RALENTI si le grappin est fermé.##" },
    { x:85.6, y:67.3, name:"Boutons de modes (droite)", page:21, desc:"Boutons sur le **côté droit**, pas à l'écran. **DIRECT** : chaque articulation, comme une grue. **LINÉAIRE** : le grappin et la tige vont en ligne droite. Juste au-dessus : **ATTENTE**." },
    { x:14.4, y:74.7, name:"Bouton Commencer", page:21, desc:"Bouton **vert** sur le **côté gauche**. Au début du quart, il met l'équipement **sous tension**. Un deuxième appui **associe** la télécommande (page 49)." },
    { x:38.4, y:7, name:"Luminosité de l'écran", page:21, desc:"Touche **☀** au-dessus de l'écran, à gauche : règle la **luminosité** de l'écran." },
    { x:63.8, y:36, name:"Témoins d'état & batterie faible", page:21, desc:"Petits témoins aux **deux coins du bas** de l'écran : **état** de la télécommande et **batterie faible**." },
    { x:50, y:83, name:"Voyant d'état", page:21, desc:"Petit voyant sous le champignon d'arrêt d'urgence : indique l'**état** de la commande." },
    { x:66.8, y:76, name:"AUX 1 / AUX 2 (libre)", page:21, desc:"Toute la bascule est **libre** : aucune fonction sur cette machine." },
    { x:73.6, y:76, name:"Feux TRAVAIL AV / AR", page:21, desc:"Bascule des **feux de travail**. Vers le haut : feux **avant** (TRAVAIL AV). Vers le bas : feux **arrière** (TRAVAIL AR)." },
    { x:77.5, y:83.4, name:"Symbole des feux (Work Lights)", page:21, desc:"Dessin d'une **lampe**, pas un bouton. Il relie les deux bascules de **feux** juste au-dessus." },
    { x:61.1, y:7, name:"Aide", page:21, desc:"Touche **Aide** (Help) au-dessus de l'écran, à droite : affiche l'**aide** à l'écran." },
    { x:83.2, y:50.6, name:"Attendre (ATTENTE)", page:21, desc:"Bouton **ATTENTE** sur le côté droit : met la commande en **VEILLE**, manettes désactivées. Mode sûr le temps de choisir un mode." }
  ];

  /* Taille de chaque zone tactile [largeur, hauteur] en % de la photo, dans
     l'ordre exact de RRC_SPOTS (et de RRC_SPOTS_EN). Réglée sur la commande
     réelle : l'anneau ENTOURE la commande au lieu de se poser dessus, et le
     doigt a une cible à sa mesure. Minimum de 19 px garanti par styles.css. */
  RRC_ZONES = [
    [31,27],   // 1  écran
    [16,32],   // 2  manette gauche
    [14.5,32], // 3  manette droite
    [8,15],    // 4  arrêt d'urgence (champignon)
    [7,12],    // 5  bouton TRAJ
    [7,12],    // 6  bouton PINCE
    [4.5,10],  // 7  point de trajectoire
    [4.5,10],  // 8  ENR / SUPPRIMER
    [4.5,10],  // 9  électroaimant
    [4.5,10],  // 10 rapide / lent
    [4.5,10],  // 11 klaxon & gyrophare
    [5,10],    // 12 feux dép. lente / mât
    [4,8],     // 13 interrupteur d'inclinaison (interne)
    [9,26],    // 14 manette centrale
    [3.6,20],  // 15 boutons de modes (côté gauche)
    [4.6,21],  // 16 boutons de modes (côté droit)
    [3.5,12],  // 17 bouton Commencer
    [4,12],    // 18 luminosité de l'écran
    [4.5,6],   // 19 témoins d'état & batterie
    [3,5],     // 20 voyant d'état
    [5,10],    // 21 AUX 1 / AUX 2
    [5,10],    // 22 travail AV / AR
    [12.5,5],  // 23 symbole des feux de travail
    [4,12],    // 24 aide
    [3.4,9]    // 25 attendre (ATTENTE)
  ];

  SIM_MODES = [
    { id:"VEILLE",   tag:"SÉCURITÉ", desc:"Aucune commande n'est traitée. Arrêt d'urgence, interrupteur d'inclinaison et feux restent actifs. Mode sûr pour associer la télécommande.", beacon:"on",    tracks:false, mast:false },
    { id:"RALENTI",  tag:"CHENILLES", desc:"Déplacement de la machine, chenilles uniquement. Interdit si les mâchoires du grappin sont fermées. Le voyant clignote pour avertir le personnel.", beacon:"blink", tracks:true, mast:false },
    { id:"STABILISATEURS", tag:"VÉRINS", desc:"Commande des 4 vérins de stabilisation uniquement.", beacon:"on", tracks:true, mast:false },
    { id:"DIRECT",   tag:"MÂT",      desc:"Chaque articulation du mât se commande seule, à la manette. Comme une grue conventionnelle. Étiquettes bleues, lettres blanches.", beacon:"on", tracks:false, mast:true },
    { id:"LINÉAIRE", tag:"MÂT",      desc:"Le grappin suit des lignes droites X-Y-Z : le système coordonne plusieurs distributeurs simultanément (étiquettes orange). Le plus simple pour la plupart des opérateurs.", beacon:"on", tracks:false, mast:true },
    { id:"TRAJECTOIRE", tag:"MÂT",   desc:"Le mât va seul entre les points enregistrés. Il évite seulement le RodBot, la foreuse et les deux limites réglées. Avant : régler FOREUSE, ATTENTE et les deux limites. Le voyant clignote.", beacon:"blink", tracks:false, mast:true },
    { id:"LOCAL",    tag:"PANNEAU",  desc:"⚠️ Les leviers manuels font encore bouger la machine. Les signaux radio sont ignorés. L'arrêt d'urgence de la télécommande NE FONCTIONNE PAS. Voyant éteint.", beacon:"off", tracks:false, mast:false, leviers:true }
  ];

  constructor(props){
    super(props);
    const saved = formationGardee() || {};
    this._base = formationGardee() || {};   // copie à part : les temps de lecture de l'état changent sur place
    let savedLang = "fr";
    try { savedLang = localStorage.getItem("rodbot_lang") || "fr"; } catch(e){}
    this.state = {
      lang: (savedLang==="en" ? "en" : "fr"),
      view:"home", home:"choix", activeId:null, openKey:null,
      answers:{}, graded:false, lastScore:0, lastPassed:false,
      qIdx:0, qSel:null, qChecked:false, qResults:[], qOrdre:null, mpage:null, manualDetailKey:null,
      imgView:null,
      canInstall:false, showInstallHelp:false, apkQr:false,
      // Bannière « Installer l'app » : fermée une fois, elle ne revient plus.
      pwaFermee:(function(){ try { return localStorage.getItem('rodbot_pwa_ferme')==='1'; } catch(e){ return false; } })(),
      attSending:false, attDone:false, attQueued:false, attLinked:false, attError:"", attSug:[], attEmpId: saved.attEmpId || "", progRestoredMsg:"",
      // À qui est cette formation ? nomUtilise : une attestation est partie à ce nom.
      // recus : ce que le registre a ajouté pour ce nom, avec la valeur d'avant (voir corrigerNom).
      // quiEst : fenêtre « Pas vous ? » ("nom") ou « Êtes-vous toujours là ? » ("retour").
      nomUtilise: !!saved.nomUtilise, recus: saved.recus || {}, quiEst:"",
      pdfError:"", pdfOk:false,
      // Contenu hors ligne (compteur « Prêt pour le terrain », voir dlMaj)
      dl:{ prets:0, total:0, enCours:false, connu:false, sansSW:false },
      suiviHist:null, suiviHistState:"",
      qbFb:{}, qbCommentKey:null, qbComment:"",   // retours pouce haut/bas sur les questions (bêta)
      completed: saved.completed || {}, attempts: saved.attempts || {}, name: saved.name || "",
      // Leçons lues, par clé « module-leçon » (ex. "3-0"). Sert à ouvrir le quiz.
      read: saved.read || {},
      // Temps de lecture cumulé par leçon, en ms, pour le chrono visible.
      lms: saved.lms || {},
      // Fenêtre de confirmation affichée juste avant le quiz.
      preQuiz: false,
      simTab:"rrc", rrcSel:3, estopped:false, rrcNums:false, rrcInfoOpen:false,
      slew:0, hoist:52, ext:40, tilt:0, jawOpen:false,
      simMode:"VEILLE", klaxon:false
    };
    // Reprise après interruption : si la tablette s'est fermée en pleine leçon
    // ou en plein quiz (batterie, redémarrage), on restaure l'endroit exact et
    // les réponses déjà données. Instantané valide 24 h.
    try {
      this._rz = localStorage.getItem("rodbot_reprise_v1");
      var rz = JSON.parse(this._rz||"null");
      if (rz && rz.ts && (Date.now()-rz.ts) < 86400000 &&
          (rz.view==="module" || rz.view==="quiz") &&
          typeof rz.activeId==="number" && this.MODULES[rz.activeId]) {
        // Le quiz reste verrouillé même à la reprise : cet instantané est lu
        // AVANT le premier rendu, il contournerait sinon toutes les gardes.
        var rzView = (rz.view==="quiz" && !this.quizUnlocked(rz.activeId)) ? "module" : rz.view;
        this.state.view = rzView;
        this.state.activeId = rz.activeId;
        this.state.openKey = (rz.openKey!=null) ? rz.openKey : null;
        if (rz.home==="formation" || rz.home==="savoir") this.state.home = rz.home;   // « Retour » : la page d'où le module a été ouvert
        // Quiz mélangé (nouvel essai) : ses réponses ne se lisent qu'avec son ordre.
        if (rzView==="quiz" && (!rz.qOrdre || this.ordreValide(rz.qOrdre, rz.activeId))) {
          this.state.qOrdre = rz.qOrdre || null;
          var qn = this.quizFor(rz.activeId).length || 1;
          this.state.qIdx = Math.min(Math.max(rz.qIdx|0, 0), qn-1);
          this.state.qSel = (typeof rz.qSel==="number" || Array.isArray(rz.qSel)) ? rz.qSel : null;
          this.state.qChecked = !!rz.qChecked;
          this.state.qResults = Array.isArray(rz.qResults) ? rz.qResults.slice(0, qn) : [];
          if (this.state.qResults.length) this._quizVu = rz.activeId;
          this.state.graded = !!rz.graded;
          this.state.lastScore = rz.lastScore|0;
          this.state.lastPassed = !!rz.lastPassed;
        }
        this.state.attDone = !!rz.attDone;
        this.state.attLinked = !!rz.attLinked;
        this.state.attQueued = !!rz.attQueued && obTaille()>0;
        // Message honnête : si le quiz repris est verrouillé, on le dit,
        // au lieu de promettre une reprise qui n'a pas eu lieu.
        const rzDegrade = (rz.view==="quiz" && rzView!=="quiz");
        this.state.progRestoredMsg = (this.state.lang==="en")
          ? (rzDegrade ? "Read the lessons again before the quiz." : "Resumed where you left off.")
          : (rzDegrade ? "Relisez les leçons avant le quiz." : "Reprise : vous continuez où vous étiez.");
        this._progRestoredT = setTimeout(()=>this.setState({ progRestoredMsg:"" }), 6000);
        ptEnter(rz.activeId, rzView==="quiz" ? "quiz" : "module");
      }
    } catch(e){}
    // L'instantané est réécrit à chaque changement d'état (voir setState) et
    // forcé quand l'app passe en arrière-plan ou se ferme.
    window.addEventListener("pagehide", ()=>this.resumeFlush());
    document.addEventListener("visibilitychange", ()=>{ if(document.hidden) this.resumeFlush(); });
  }

  setState(patch, cb){
    super.setState(patch, cb);
    clearTimeout(this._rzT);
    this._rzT = setTimeout(()=>this.resumeFlush(), 600);
  }
  resumeFlush(){
    try {
      if (!this.relireFormation()) return;
      var S = this.state;
      // L'instantané d'une autre fenêtre, encore dans son quiz, reste en place.
      if (S.view!=="module" && S.view!=="quiz") { if (localStorage.getItem("rodbot_reprise_v1")===this._rz) localStorage.removeItem("rodbot_reprise_v1"); return; }
      localStorage.setItem("rodbot_reprise_v1", this._rz = JSON.stringify({
        ts:Date.now(), v:APP_VERSION, view:S.view, home:S.home, activeId:S.activeId, openKey:S.openKey,
        qIdx:S.qIdx, qSel:S.qSel, qChecked:S.qChecked, qResults:S.qResults, qOrdre:S.qOrdre,
        graded:S.graded, lastScore:S.lastScore, lastPassed:S.lastPassed,
        // Attestation déjà remise : ne pas la redemander après un rechargement.
        // Un envoi en cours est déjà dans la file (voir postAttestation).
        attDone:!!(S.attDone||S.attSending), attQueued:!!(S.attQueued||S.attSending), attLinked:!!S.attLinked
      }));
    } catch(e){}
  }

  openSim = (tab)=>{ ptEnter(null,null); this.setState({ view:"sim", simTab:tab }); this.defiler(); };
  pickSpot = (i)=>{
    const sp=this.spots()[i];
    // Toucher une commande ouvre la fiche : carte mise en évidence à côté de la
    // photo sur ordinateur, feuille du bas sur téléphone. Dans les deux cas la
    // fiche ne couvre JAMAIS la manette.
    this.setState(sp.estop ? { rrcSel:i, estopped:true, rrcInfoOpen:true } : { rrcSel:i, rrcInfoOpen:true });
    this.revealRrcPhoto();
  };
  /* Toucher la photo AILLEURS que sur une pastille : on prend la commande la plus
     proche du doigt. Un appui sur la photo répond donc toujours quelque chose,
     même si les pastilles sont invisibles. */
  pickNearest = (e)=>{
    try{
      var box = e.currentTarget.getBoundingClientRect();
      if(!box.width || !box.height) return;
      var px = ((e.clientX - box.left) / box.width) * 100;
      var py = ((e.clientY - box.top) / box.height) * 100;
      var ratio = box.height / box.width;      // ramène l'écart vertical en unités de largeur
      var sp = this.spots(), best = -1, bd = Infinity;
      for(var i=0;i<sp.length;i++){
        var dx = px - sp[i].x, dy = (py - sp[i].y) * ratio;
        var d = dx*dx + dy*dy;
        if(d < bd){ bd = d; best = i; }
      }
      if(best >= 0) this.pickSpot(best);
    }catch(err){}
  };
  closeRrcInfo = ()=> this.setState({ rrcInfoOpen:false });
  // Téléphone et tablette : la fiche est une feuille au bas de l'écran. On cadre
  // la photo juste sous la barre du haut pour qu'elle reste entièrement visible
  // au-dessus de la feuille. Sur ordinateur la fiche est déjà à côté : rien ne
  // bouge. Le contrôle est refait 2 fois : les images se replacent après le
  // rendu et décalent la page.
  revealRrcPhoto(){
    if(window.innerWidth > 820) return;   // ordinateur : la fiche est déjà à côté
    var tries = 0;
    var step = ()=>{
      tries++;
      try{
        var ph = ROOT && ROOT.querySelector('[data-rb-rrc-photo]');
        if(ph){
          var vh = window.innerHeight || document.documentElement.clientHeight;
          var r = ph.getBoundingClientRect();
          var header = ROOT.querySelector('.rb-topbar');
          var inset = enTeteCollant(header) + 12;
          if(r.top < inset || r.bottom > vh * 0.46){
            var y = (window.pageYOffset || document.documentElement.scrollTop || 0) + r.top - inset;
            var reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
            window.scrollTo({ top: Math.max(0, y), behavior: reduce ? 'auto' : 'smooth' });
          }
        }
      }catch(e){}
      finally { if(tries < 3) setTimeout(step, 420); }
    };
    if(window.requestAnimationFrame) window.requestAnimationFrame(step); else step();
  }
  toggleRrcNums = ()=> this.setState(s=>({ rrcNums: !s.rrcNums }));
  resetEstop = ()=> this.setState({ estopped:false });
  setJoint = (k,e)=> this.setState({ [k]: Number(e.target.value) });
  toggleJaw = ()=> this.setState(s=>({ jawOpen: !s.jawOpen }));
  pickMode = (id)=>{
    if(id===this.state.simMode) return;
    // Évaluation des risques 4.10 : l'avertisseur sonne au passage entre TRAM et le mât, pas à chaque changement.
    const m=this.simModesData(), de=m.find(x=>x.id===this.state.simMode)||{}, vers=m.find(x=>x.id===id)||{};
    const klaxon=!!((de.tracks&&vers.mast)||(de.mast&&vers.tracks));
    this.setState({ simMode:id, klaxon });
    clearTimeout(this._kt);
    if(!klaxon) return;
    this._kt = setTimeout(()=>this.setState({ klaxon:false }), 1400);
  };
  /* Mémoire de l'appareil pleine ou bloquée : on le dit sous l'en-tête, sinon la personne
     croit ses modules gardés et les perd en fermant l'app. */
  persist(){
    if(!this.relireFormation()) return;
    const S=this.state, seance=this._base.seance || Date.now().toString(36)+Math.random().toString(36).slice(2,8);
    let garde=true;
    try {
      localStorage.setItem(FORMATION_KEY, JSON.stringify({ seance, completed:S.completed, attempts:S.attempts, name:S.name, attEmpId:S.attEmpId, nomUtilise:S.nomUtilise, recus:S.recus, read:S.read, lms:S.lms }));
      this._base=formationGardee() || {};
    } catch(e){ garde=false; }
    if(garde===!this.state.nonGarde) return;
    this.setState({ nonGarde:!garde });
    if(!garde) annoncer(this.nonGardeMsg());
  }
  /* Reprend ce que l'autre fenêtre (app installée, onglet) a gardé depuis la dernière lecture, sans rien écrire.
     Rend faux si une autre personne a pris l'appareil là-bas : cette fenêtre montre alors sa formation à elle. */
  relireFormation(){
    const garde=formationGardee(), base=this._base, S=this.state;
    if(garde===undefined || pareil(garde||{}, base)) return true;
    if(base.seance && (!garde || (garde.seance && garde.seance!==base.seance))){
      const g=garde||{};
      this._base=g;
      this.oublierPersonne({ completed:{...g.completed}, attempts:{...g.attempts}, name:g.name||"", attEmpId:g.attEmpId||"", nomUtilise:!!g.nomUtilise, recus:{...g.recus}, read:{...g.read}, lms:{...g.lms} });
      return false;
    }
    if(!garde) return true;
    const qui=o=>({ name:o.name||"", attEmpId:o.attEmpId||"", nomUtilise:!!o.nomUtilise });
    const sur=q=>!!q.name.trim() && (!!q.attEmpId || q.nomUtilise);
    const la=qui(garde), ici=qui(S), changeLa=!pareil(la, qui(base)), changeIci=!pareil(ici, qui(base));
    const apres={
      // Un nom confirmé là-bas l'emporte sur un nom en train d'être écrit ici.
      ...(changeIci && !(changeLa && sur(la) && !sur(ici)) ? ici : la),
      completed:fusionner(base.completed, garde.completed, S.completed, (a,b)=>!a ? b : !b || a.score>=b.score ? a : b),
      attempts:fusionner(base.attempts, garde.attempts, S.attempts, (a,b)=>Math.max(a||0, b||0)),
      recus:fusionner(base.recus, garde.recus, S.recus, (a,b)=>a||b),
      read:fusionner(base.read, garde.read, S.read, ()=>1),
      lms:fusionner(base.lms, garde.lms, S.lms, (a,b,c)=>Math.max(0, (a||0)+(b||0)-(c||0)))
    };
    const change=Object.keys(apres).some(k=>k!=="lms" && !pareil(apres[k], S[k]));
    if(apres.name!==S.name){ this.sigStrokes=[]; this._sigSent=null; }   // une signature n'est jamais celle d'un autre nom
    this._base=garde;
    Object.assign(S, apres);
    if(change) this.setState({});
    return true;
  }
  nonGardeMsg(){
    return this.tr("⚠️ L'appareil ne garde plus vos modules : sa mémoire est pleine ou bloquée. Envoyez vos attestations avant de fermer l'app.",
                   "⚠️ This device no longer saves your modules: its storage is full or blocked. Send your certificates before you close the app.");
  }

  scrollHomeSection = (key)=>{
    const scroll = (doux)=>{
      const el=ROOT&&ROOT.querySelector('[data-rb-scroll-section="'+key+'"]');
      if(!el) return;
      const header=ROOT.querySelector('.rb-topbar');
      const y=el.getBoundingClientRect().top+window.scrollY-enTeteCollant(header)-16;
      window.scrollTo({top:Math.max(0,y),behavior:doux?"smooth":"auto"});
    };
    const page=this.homePageOf(key);
    if(this.state.view!=="home" || this.state.home!==page){
      // Autre page : droit à la section. Pendant un défilement doux, les images qui se chargent l'arrêtaient trop haut.
      this.setState({view:"home",home:page,graded:false,answers:{}},()=>this.defiler(()=>requestAnimationFrame(()=>scroll(false))));
    } else scroll(true);
  };

  teardownTocSpy(){
    if(this._tocScrollHandler){
      window.removeEventListener("scroll",this._tocScrollHandler);
      window.removeEventListener("resize",this._tocScrollHandler);
      this._tocScrollHandler=null;
    }
    if(this._tocRaf){ cancelAnimationFrame(this._tocRaf); this._tocRaf=0; }
  }

  setupTocSpy(){
    this.teardownTocSpy();
    if(!ROOT) return;
    const nav=ROOT.querySelector(".rb-side-toc");
    if(!nav) return;
    const nowLabel=nav.querySelector("[data-rb-toc-now-label]");
    const nowTitle=nav.querySelector("[data-rb-toc-now-title]");
    const bind=(update)=>{
      this._tocScrollHandler=()=>{
        if(this._tocRaf) return;
        this._tocRaf=requestAnimationFrame(()=>{ this._tocRaf=0; update(); });
      };
      window.addEventListener("scroll",this._tocScrollHandler,{passive:true});
      window.addEventListener("resize",this._tocScrollHandler);
      update();
    };

    if(this.state.view==="home"){
      const sections=Array.from(ROOT.querySelectorAll("[data-rb-scroll-section]"));
      const buttons=Array.from(nav.querySelectorAll("[data-rb-toc-key]"));
      if(!sections.length) return;
      const accueil=nowTitle ? nowTitle.textContent : "";   // haut de l'accueil : aucune section de la liste
      bind(()=>{
        const marker=Math.min(240,Math.max(120,window.innerHeight*.3));
        let current=sections[0];
        for(let i=0;i<sections.length;i++){
          if(sections[i].getBoundingClientRect().top<=marker) current=sections[i];
          else break;
        }
        if(window.scrollY+window.innerHeight>=document.documentElement.scrollHeight-30) current=sections[sections.length-1];
        const key=current.getAttribute("data-rb-scroll-section")||"overview";
        let title="";
        buttons.forEach((button)=>{
          const active=button.getAttribute("data-rb-toc-key")===key;
          button.classList.toggle("is-current",active);
          button.setAttribute("aria-current",active?"location":"false");
          if(active) title=button.getAttribute("data-rb-toc-title")||button.textContent.trim();
        });
        if(nowLabel) nowLabel.textContent=this.tr("SECTION EN COURS","CURRENT SECTION");
        if(nowTitle) nowTitle.textContent=title||accueil;
      });
      return;
    }

    if(this.state.view==="module"){
      const lessons=Array.from(ROOT.querySelectorAll("[data-rb-lesson-index]"));
      if(!lessons.length) return;
      const mod=this.M()[this.state.activeId];
      const progress=nav.querySelector('[aria-current="page"] .rb-toc-status');
      bind(()=>{
        const marker=Math.min(250,Math.max(135,window.innerHeight*.3));
        let current=lessons[0];
        for(let i=0;i<lessons.length;i++){
          if(lessons[i].getBoundingClientRect().top<=marker) current=lessons[i];
          else break;
        }
        if(window.scrollY+window.innerHeight>=document.documentElement.scrollHeight-30) current=lessons[lessons.length-1];
        const index=Number(current.getAttribute("data-rb-lesson-index")||0);
        const status=this.tr("LEÇON ","LESSON ")+(index+1)+"/"+lessons.length;
        lessons.forEach((lesson)=>lesson.classList.toggle("rb-lesson-current",lesson===current));
        if(nowLabel) nowLabel.textContent=this.tr("MODULE ","MODULE ")+mod.num+" · "+status;
        if(nowTitle) nowTitle.textContent=current.getAttribute("data-rb-lesson-title")||mod.title;
        if(progress) progress.textContent=status;
      });
    }
  }

  // ===== Bilingue FR / EN =====
  tr(fr,en){ return this.state.lang==="en" ? en : fr; }               // choisit la chaîne selon la langue
  M(){ return (this.state.lang==="en" && typeof MODULES_EN!=="undefined") ? MODULES_EN : this.MODULES; }
  spots(){ return (this.state.lang==="en" && typeof RRC_SPOTS_EN!=="undefined") ? RRC_SPOTS_EN : this.RRC_SPOTS; }
  simModesData(){ return (this.state.lang==="en" && typeof SIM_MODES_EN!=="undefined") ? SIM_MODES_EN : this.SIM_MODES; }
  setLang = (l)=>{
    l = (l==="en") ? "en" : "fr";
    if(l===this.state.lang) return;
    this.state.lang = l;
    try { localStorage.setItem("rodbot_lang", l); } catch(e){}
    langueDuDocument(l);
    // Recharge le gabarit dans la bonne langue puis rendu complet
    var id = (l==="en") ? "rb-template-en" : "rb-template";
    var node = document.getElementById(id) || document.getElementById("rb-template");
    if(node){
      var doc = new DOMParser().parseFromString('<div id="rb-wrap">'+node.textContent+'</div>','text/html');
      TPL_ROOT = doc.getElementById("rb-wrap");
    }
    fullRender();
    // Tour guidé ouvert pendant le changement de langue : redessine l'étape traduite
    if(this._tourStep!=null) this.tourOpen(this._tourStep);
    window.scrollTo(0,0);
  };

  manualBase(){ return (this.state.lang==="en" && this.MANUAL_EN) ? this.MANUAL_EN : this.MANUAL; }
  // Remappe un numéro de page FR (données) vers la page correspondante du manuel EN.
  mp(pg){ if(this.state.lang==="en" && typeof PAGE_MAP_EN!=="undefined" && PAGE_MAP_EN[pg]) return PAGE_MAP_EN[pg]; return Math.floor(pg); }
  // Page citée par une question. La seule de la page 54 (M6Q3) parle du mode VEILLE : page 51 en anglais.
  pageQuiz(q){ return this.mp(q.page===54 ? 54.5 : q.page||1); }
  manualTotal(){ return this.state.lang==="en" ? 82 : 87; }
  pdfAt(page){ return this.manualBase() + "#page=" + page; }
  // Planches du manuel : dossier anglais img/manual-en/ quand la langue = EN
  // (repli automatique sur la planche française si l'anglaise n'existe pas, voir addImgFallback).
  manualImg(pg){ var n=(pg<10?"0"+pg:pg); return (this.state.lang==="en" ? "img/manual-en/p"+n+".jpg" : "img/manual/p"+n+".jpg"); }
  /* Page du manuel : elle s'ouvre assez grande pour être lue, pas réduite à l'écran. Une page fait
     612 points de large : à 640 px, le texte courant (12 points) dépasse 12 px. On la fait glisser
     au doigt ; « + », « − » et le clavier changent sa taille sans reconstruire l'écran. */
  _mPage = { large:null, page:null, x:0, y:0 };
  zoneManuel(){ return ROOT && ROOT.querySelector("[data-rb-manual-zone]"); }
  zoomManuel(sens){
    var z=this.zoneManuel(), im=z && z.querySelector("img"); if(!im) return;
    var r=im.getBoundingClientRect(); if(!r.width || !r.height) return;
    var entiere=Math.min(z.clientWidth-20, (z.clientHeight-20)*r.width/r.height);   // toute la page visible
    var l=Math.round(sens>0 ? Math.min(r.width*1.4, 2550) : Math.max(r.width/1.4, entiere));
    var cx=(z.scrollLeft+z.clientWidth/2)/z.scrollWidth, cy=(z.scrollTop+z.clientHeight/2)/z.scrollHeight;
    im.style.width=l+"px"; this._mPage.large=l;
    z.scrollLeft=cx*z.scrollWidth-z.clientWidth/2; z.scrollTop=cy*z.scrollHeight-z.clientHeight/2;
  }
  // Après un rendu : une nouvelle page s'ouvre en haut, sans sa marge blanche ; la même page ne bouge pas.
  cadrerManuel(){
    var z=this.zoneManuel(), m=this._mPage; if(!z){ m.page=null; return; }
    if(m.page!==this.state.mpage){ m.page=this.state.mpage; m.x=z.scrollWidth>z.clientWidth ? Math.round(z.scrollWidth*.09) : 0; m.y=0; }
    z.scrollLeft=m.x; z.scrollTop=m.y;
    z.addEventListener("scroll", ()=>{ m.x=z.scrollLeft; m.y=z.scrollTop; }, {passive:true});
  }
  // Flèches : la page glisse ; arrivée au bord, gauche et droite changent de page.
  toucheManuel(e){
    var z=this.zoneManuel(), k=e.key;
    if(k==="+" || k==="="){ this.zoomManuel(1); return true; }
    if(k==="-" || k==="−"){ this.zoomManuel(-1); return true; }
    if(!z) return false;
    var pas=k==="ArrowUp" ? [0,-90] : k==="ArrowDown" ? [0,90] : k==="PageUp" ? [0,-z.clientHeight*.9] : k==="PageDown" ? [0,z.clientHeight*.9]
      : k==="ArrowLeft" && z.scrollLeft>1 ? [-90,0] : k==="ArrowRight" && z.scrollLeft+z.clientWidth<z.scrollWidth-1 ? [90,0] : null;
    if(!pas) return false;
    z.scrollLeft+=pas[0]; z.scrollTop+=pas[1]; return true;
  }
  openManual = (n)=>{ this._mPage.large=null; this.setState({ mpage: Math.max(1, Math.min(this.manualTotal(), n||1)) }); window.scrollTo(0,0); };
  closeManual = ()=> this.setState({ mpage:null });
  // Visionneuse d'image (photos d'équipement) : pop-up plein cadre, ne quitte pas la page
  openImg = (src,cap)=>{ this.setState({ imgView:{ src:src, cap:cap||"" } }); };
  closeImg = ()=> this.setState({ imgView:null });
  installApp = ()=>{
    if(typeof __deferredPrompt!=="undefined" && __deferredPrompt){
      __deferredPrompt.prompt();
      var self=this;
      __deferredPrompt.userChoice.then(function(){ __deferredPrompt=null; self.setState({ canInstall:false }); }).catch(function(){});
    } else { this.setState({ showInstallHelp:true }); }
  };
  closeInstallHelp = ()=> this.setState({ showInstallHelp:false });
  /* Bannière d'installation : l'opérateur la ferme, elle ne revient plus. */
  pwaFermer = ()=>{
    try { localStorage.setItem('rodbot_pwa_ferme','1'); } catch(e){}
    this.setState({ pwaFermee:true });
  };
  /* Fenêtre du code QR : installer l'app Android en scannant avec la tablette. */
  openApkQr = ()=> this.setState({ apkQr:true });
  closeApkQr = ()=> this.setState({ apkQr:false });
  /* Carte « Hors ligne » (accueil, Documents) : relance le téléchargement du contenu gardé sur l'appareil. */
  dlRelancer = ()=>{
    const dl=Object.assign({}, this.state.dl||{}, { enCours:true, connu:true, plein:false });
    this.setState({ dl }, ()=>dlDemander());
  };
  manualPrev = ()=> this.setState(s=>({ mpage: Math.max(1, (s.mpage||1)-1) }));
  manualNext = ()=> this.setState(s=>({ mpage: Math.min(this.manualTotal(), (s.mpage||1)+1) }));

  // ===== Bouton RETOUR du navigateur / de la tablette =====
  // L'app est une page unique : sans ceci, « Retour » quitterait tout au lieu de
  // fermer le manuel ou de revenir à l'écran précédent. On synchronise l'historique.
  appDepth(){
    var S=this.state, d=0;
    if(this.sousAccueil()) d += 1;               // parcours ou base de connaissances : « Retour » revient à l'accueil
    if(S.view!=='home') d += (S.view==='quiz' ? 2 : 1);
    if(S.showInstallHelp) d += 1;
    if(S.apkQr) d += 1;
    if(S.mpage!=null) d += 1;
    if(S.imgView) d += 1;
    if(S.rrcInfoOpen) d += 1;
    return d || (this.parDessus() ? 1 : 0);
  }
  /* Visite guidée, « Pas vous ? », question de veille ou recherche : posées par-dessus l'écran ouvert, dont l'entrée suffit à
     « Retour ». À l'accueil il en faut une, sinon « Retour » quitterait l'app au lieu de les fermer. */
  parDessus(){ return this._tourStep!=null || !!this.state.quiEst || !!this.recherche(); }
  recherche(){ const f=document.getElementById('rb-search'); return f && f.open ? f : null; }
  /* La recherche est une fenêtre du navigateur (interface.js), hors du gabarit : l'historique la suit à l'ouverture et à la fermeture. */
  ouvrirRecherche = ()=>{
    if(!window.RBInterface) return;
    window.RBInterface.openSearch(this);
    const f=this.recherche();
    if(f) f.addEventListener('close', ()=>this.syncHistory());
    this.syncHistory();
  };
  sousAccueil(){ return this.state.home==='formation' || this.state.home==='savoir'; }
  /* Chaque entrée de l'historique porte son niveau. Un appui long sur « Retour », ou un second « Retour » avant la fin
     du premier, saute deux écrans avec un seul avis : on en ferme autant, sinon le « Retour » suivant quitterait la
     page avec un écran encore ouvert. */
  retourRecu(e){
    var pas=(this._appDepth||0)-((e.state && e.state.rbDepth)||0), defile=this._defile;
    this._defile=null;
    if(this._suppressPop){                      // repli demandé par un bouton d'ici
      this._suppressPop--;
      if(pas<=0){ if(defile) requestAnimationFrame(()=>{ defile(); requestAnimationFrame(defile); }); return; }
    }
    var ouverts=this.appDepth(), y=window.scrollY, garder=()=>window.scrollTo(0,y);
    if(ouverts<=0) return;                      // déjà à l'accueil : on laisse quitter la page
    pas=Math.max(1, pas);
    this._appDepth=Math.max(0, (this._appDepth||0)-pas);
    this._enRetour=true;                        // l'historique est remis d'accord une seule fois, à la fin
    try { do { this.navBackOne(); } while(--pas>0 && this.appDepth()>0 && !this.state.attRemind); }
    finally { this._enRetour=false; }
    this.syncHistory();
    // L'écran n'a pas changé (visite fermée, question ou rappel affiché) : il garde sa place, pas celle de l'écran d'avant.
    if(this.appDepth()>=ouverts) requestAnimationFrame(()=>{ garder(); requestAnimationFrame(garder); });
  }
  navBackOne(){
    var S=this.state, f=this.recherche();
    if(f){ f.close(); return; }
    // Au retour de veille, il faut répondre : Retour ne contourne pas la question.
    if(S.quiEst){ this.setState(S.quiEst==="nom" ? { quiEst:"" } : {}); return; }
    if(this._tourStep!=null){ this.tourClose(true); return; }
    if(S.attRemind){ this.setState({ attRemind:false }); return; }
    if(S.preQuiz){ this.setState({ preQuiz:false }); return; }
    if(S.imgView){ this.setState({ imgView:null }); return; }
    if(S.mpage!=null){ this.setState({ mpage:null }); return; }
    if(S.rrcInfoOpen){ this.setState({ rrcInfoOpen:false }); return; }
    if(S.apkQr){ this.setState({ apkQr:false }); return; }
    if(S.showInstallHelp){ this.setState({ showInstallHelp:false }); return; }
    if(S.view==='quiz'){
      // Résultat affiché mais attestation pas enregistrée : rappel avant de quitter
      if(S.graded && !S.attDone && !S.attSending && !this._attRemindShown){
        this._attRemindShown = true;
        this._attRemindAction = this.backToModule;
        this.setState({ attRemind:true });
        return;
      }
      ptEnter(S.activeId,'module'); this.setState({ view:'module', graded:false }); return;
    }
    if(S.view!=='home'){ ptEnter(null,null); this.setState({ view:'home', graded:false, answers:{} }); return; }
    if(this.sousAccueil()) this.setState({ home:'choix' });
  }

  /* ---------- Tour guidé (première utilisation) ----------
     Superposition gérée HORS du moteur de gabarits : le nœud #rb-tour vit
     dans <body>, il survit donc aux fullRender. tourOpen(i) reconstruit la
     carte de l'étape i ; les étapes avec `sel` encadrent le vrai élément de
     la page (technique de l'ombre portée géante), les autres sont centrées. */
  tourOpen(i){
    if(i==null || i<0 || i>=TOUR_STEPS.length) return;
    var step0 = TOUR_STEPS[i];
    // Une etape qui montre un vrai element doit d'abord ouvrir le bon chemin.
    if(step0.home && this.state.view==='home' && this.state.home!==step0.home){
      this._tourStep = i;
      this.setState({ home: step0.home }, ()=>{ window.scrollTo(0,0); this.tourOpen(i); });
      return;
    }
    this._tourStep = i;
    var step = TOUR_STEPS[i], L = (this.state.lang==='en') ? step.en : step.fr;
    var en = this.state.lang==='en';
    var host = document.getElementById('rb-tour');
    if(!host){
      host = document.createElement('div');
      host.id = 'rb-tour';
      host.setAttribute('role','dialog');
      host.setAttribute('aria-modal','true');
      host.style.cssText = 'position:fixed;inset:0;z-index:10000;';
      document.body.appendChild(host);
      // Repositionne la surbrillance si l'écran bouge (rotation, clavier, défilement)
      this._tourRepos = ()=>{ if(this._tourStep!=null) this.tourPlace(); };
      window.addEventListener('resize', this._tourRepos);
      window.addEventListener('scroll', this._tourRepos, true);
      window.addEventListener('animationend', this._tourRepos);   // les cartes arrivent en montant : le cadre les suit
    }
    host.setAttribute('aria-label', L.t);
    var last = (i===TOUR_STEPS.length-1);
    var dots = TOUR_STEPS.map((_,k)=>'<span style="width:9px;height:9px;border-radius:50%;flex:none;background:'+(k===i?'#D92624':'rgba(29,30,27,.22)')+'"></span>').join('');
    host.innerHTML =
      '<div id="rb-tour-hl" style="position:fixed;box-shadow:0 0 0 9999px rgba(20,20,19,.74);pointer-events:none;transition:all .25s ease"></div>'+
      '<div id="rb-tour-card" style="position:fixed;left:50%;transform:translateX(-50%);width:min(430px,calc(100vw - 28px));background:#FAF9F5;border-top:5px solid #D92624;box-shadow:0 24px 60px -18px rgba(0,0,0,.55);padding:22px 22px 18px">'+
        '<div style="display:flex;align-items:center;gap:12px;margin-bottom:10px">'+
          '<span style="font-size:34px;line-height:1" aria-hidden="true">'+step.icon+'</span>'+
          '<span style="font-weight:900;font-size:19px;letter-spacing:.02em;text-transform:uppercase;color:#1D1E1B">'+L.t+'</span>'+
        '</div>'+
        '<p style="font-size:16px;line-height:1.6;color:#3D3D3A;margin:0 0 16px">'+L.x+'</p>'+
        '<div style="display:flex;align-items:center;gap:6px;margin-bottom:16px" aria-hidden="true">'+dots+
          '<span style="margin-left:auto;font-weight:700;font-size:13px;color:#666560">'+(i+1)+' / '+TOUR_STEPS.length+'</span></div>'+
        '<div style="display:flex;gap:10px">'+
          (last ? '' :
          '<button id="rb-tour-skip" style="flex:none;background:transparent;border:1px solid rgba(29,30,27,.3);color:#535252;padding:13px 18px;font-weight:800;font-size:13px;letter-spacing:.04em;cursor:pointer">'+(en?'Skip':'Passer')+'</button>')+
          '<button id="rb-tour-next" style="flex:1;background:#D92624;border:none;color:#FFFFFF;padding:13px 18px;font-weight:800;font-size:14px;letter-spacing:.05em;text-transform:uppercase;cursor:pointer">'+
            (last ? (en?'Finish ✓':'Terminer ✓') : (en?'Next →':'Suivant →'))+'</button>'+
        '</div>'+
      '</div>';
    var nx = document.getElementById('rb-tour-next'); if(nx) nx.onclick = this.tourNext;
    var sk = document.getElementById('rb-tour-skip'); if(sk) sk.onclick = this.tourSkip;
    // Amène l'élément visé au centre de l'écran avant de placer la surbrillance
    this.defiler(()=>{
      if(this._tourStep!==i) return;
      var target = step.sel ? document.querySelector(step.sel) : null;
      if(target){ try{ target.scrollIntoView({ block:'center' }); }catch(e){ target.scrollIntoView(); } }
      else window.scrollTo(0,0);
      this.tourPlace();
    });
    if(nx) try{ nx.focus(); }catch(e){}
  }
  /* Place la surbrillance et la carte selon l'étape courante. */
  tourPlace(){
    var i = this._tourStep;
    if(i==null) return;
    var step = TOUR_STEPS[i];
    var hl = document.getElementById('rb-tour-hl'), card = document.getElementById('rb-tour-card');
    if(!hl || !card) return;
    var vh = window.innerHeight;
    var target = step.sel ? document.querySelector(step.sel) : null;
    if(target){
      var r = target.getBoundingClientRect();
      hl.style.left = (r.left-6)+'px'; hl.style.top = (r.top-6)+'px';
      hl.style.width = (r.width+12)+'px'; hl.style.height = (r.height+12)+'px';
      hl.style.border = '3px solid #F0A81E';
      // Carte sous l'élément s'il y a la place, sinon au-dessus
      var ch = card.offsetHeight || 240;
      var below = r.bottom + 14;
      if(below + ch < vh - 10) card.style.top = below+'px';
      else card.style.top = Math.max(10, r.top - ch - 14)+'px';
      card.style.bottom = 'auto';
    } else {
      // Étape centrée : la surbrillance de taille nulle assombrit tout l'écran
      hl.style.left = '50%'; hl.style.top = '50%';
      hl.style.width = '0'; hl.style.height = '0';
      hl.style.border = 'none';
      var ch2 = card.offsetHeight || 240;
      card.style.top = Math.max(14, Math.round((vh - ch2)/2))+'px';
      card.style.bottom = 'auto';
    }
  }
  tourNext = ()=>{
    var i = this._tourStep;
    if(i==null) return;
    if(i >= TOUR_STEPS.length-1) this.tourClose(true);
    else this.tourOpen(i+1);
  };
  tourSkip = ()=>{ this.tourClose(true); };
  /* Relance le tour depuis le pied de page (revient d'abord à l'accueil). */
  tourReplay = ()=>{
    ptEnter(null,null);
    this._tourStep=0;   // elle prend dans l'historique la place de l'écran fermé
    this.setState({ view:'home', home:'choix', graded:false, answers:{}, manualDetailKey:null }, ()=>{
      this.defiler();
      this.tourOpen(0);
    });
  };
  tourClose(markDone){
    this._tourStep = null;
    var host = document.getElementById('rb-tour');
    if(host && host.parentNode) host.parentNode.removeChild(host);
    if(this._tourRepos){
      window.removeEventListener('resize', this._tourRepos);
      window.removeEventListener('scroll', this._tourRepos, true);
      window.removeEventListener('animationend', this._tourRepos);
      this._tourRepos = null;
    }
    if(!markDone) return;   // la question de veille prend sa place
    try{ localStorage.setItem('rodbot_tour_done','1'); }catch(e){}
    const y=window.scrollY;
    this.syncHistory();
    this.defiler(()=>window.scrollTo(0,y));
  }
  /* Deux écrans changés d'un seul geste : l'historique est remis d'accord une fois, à la fin. Une entrée ajoutée pendant
     un recul encore en route le ferait prendre pour un « Retour » de la personne. */
  dUnCoup(f){
    this._enRetour=true;
    try { f(); } finally { this._enRetour=false; }
    this.syncHistory();
  }
  syncHistory(){
    try{
      if(this._enRetour || !window.history || !history.pushState) return;
      if(this._appDepth===undefined) this._appDepth=(history.state && history.state.rbDepth)||0;   // page rechargée : ses entrées sont encore là
      var d=this.appDepth();
      if(d>this._appDepth){
        for(var i=this._appDepth;i<d;i++) history.pushState({rbDepth:i+1},'');
        this._appDepth=d;
      } else if(d<this._appDepth){
        var diff=d-this._appDepth;   // négatif : repli via un bouton interne → on retire les entrées en trop
        this._suppressPop=(this._suppressPop||0)+1;
        this._defile=null;
        this._appDepth=d;
        history.go(diff);
      }
    }catch(e){}
  }
  /* Passer d'un écran à un écran moins profond recule dans l'historique : un instant plus tard, le navigateur remet le
     défilement laissé à cette entrée. La place voulue (haut de page, section, leçon) est donc reprise une fois le recul
     fini (retourRecu), et encore à l'image suivante : le navigateur passe parfois après la première. */
  defiler(f=()=>window.scrollTo(0,0)){ f(); if(this._suppressPop) this._defile=f; }
  manualPagesFor(idx){
    var seq=(a,b)=>{ var r=[]; for(var i=a;i<=b;i++) r.push(i); return r; };
    var MAP=[
      [1,2,3,4,5,6,7,8,9],        // 01 : Découvrir (pages liminaires + présentation)
      [10,11,12],                 // 02 : Sécurité
      [13,14,15,16],              // 03 : Composants & commandes
      [17,18,19,20,21,22,23,24,44],// 04 : Télécommande radio (+ batterie p.44)
      seq(25,43),                 // 05 : IHM, réglages & diagnostics
      seq(45,54),                 // 06 : Mise en route & déplacement
      seq(55,66),                 // 07 : Manutention des tiges
      seq(67,87)                  // 08 : Dépannage & entretien + annexes
    ];
    var pages=MAP[idx]||[];
    var self=this, seen={};
    return pages.map(function(pg){ return self.mp(pg); })
      .filter(function(ep){ if(seen[ep]) return false; seen[ep]=true; return true; })
      .map(function(ep){ return { n:ep, src:self.manualImg(ep), href:self.pdfAt(ep), open:(function(x){ return function(){ self.openManual(x); }; })(ep) }; });
  }
  warnStyle(w){
    if(w==="danger") return { wIcon:"⛔", wBg:"rgba(217,38,36,.1)", wBorder:"rgba(217,38,36,.55)", wSolid:"#D92624", wFg:"#B71F1D", wLabel:this.tr("DANGER","DANGER") };
    if(w==="avert")  return { wIcon:"⚠️", wBg:"rgba(224,123,18,.13)", wBorder:"rgba(200,105,15,.5)", wSolid:"#E07B12", wFg:"#8A4E08", wLabel:this.tr("AVERTISSEMENT","WARNING") };
    if(w==="warn")   return { wIcon:"⚠️", wBg:"rgba(238,198,67,.16)", wBorder:"rgba(205,160,35,.5)", wSolid:"#EEC643", wFg:"#7A5D06", wLabel:this.tr("ATTENTION","CAUTION") };
    return { wIcon:"ℹ️", wBg:"rgba(55,99,168,.09)", wBorder:"rgba(55,99,168,.32)", wSolid:"#3763A8", wFg:"#2F4F83", wLabel:this.tr("À SAVOIR","GOOD TO KNOW") };
  }
  // Découpe un paragraphe en phrases courtes (pour un affichage en points, lecture facilitée)
  splitSentences(t){
    if(!t) return [];
    var SENT=String.fromCharCode(1);
    var s=String(t).replace(/\b(p|pp|ex|cf|no|art|min|max|env|réf|fig|sect|iso|sae|ep|vg|m|n)\.\s/gi, function(m){ return m.slice(0,-1)+SENT; });
    var parts=s.split(/(?<=[.!?:])\s+(?=[A-ZÀ-Ÿ«])/);
    var re=new RegExp(SENT,"g");
    return parts.map(function(x){ return x.replace(re," ").trim(); }).filter(function(x){ return x.length>0; });
  }  optStyle(checked,isSel,isCorrectOpt){
    if(!checked){
      return isSel
        ? { bg:"rgba(217,38,36,.06)", border:"#D92624", badgeBg:"#D92624", badgeFg:"#FFFFFF", badgeBorder:"#D92624", textColor:"#1D1E1B" }
        : { bg:"#FFFFFF", border:"rgba(29,30,27,.18)", badgeBg:"transparent", badgeFg:"#535252", badgeBorder:"rgba(29,30,27,.3)", textColor:"#2A2B28" };
    }
    if(isCorrectOpt) return { bg:"rgba(62,156,90,.13)", border:"#2F7D48", badgeBg:"#2F7D48", badgeFg:"#FFFFFF", badgeBorder:"#2F7D48", textColor:"#1D1E1B" };
    if(isSel) return { bg:"rgba(217,38,36,.1)", border:"#D92624", badgeBg:"#D92624", badgeFg:"#FFFFFF", badgeBorder:"#D92624", textColor:"#1D1E1B" };
    return { bg:"#FFFFFF", border:"rgba(29,30,27,.13)", badgeBg:"transparent", badgeFg:"#666560", badgeBorder:"rgba(29,30,27,.2)", textColor:"#6A6A66" };
  }
  quizAnswerText(q){
    const L=["A","B","C","D","E","F"];
    if(q.type==="multi") return this.tr("Bonnes réponses : ","Correct answers: ")+(q.correct||[]).map(i=>L[i]).join(", ");
    if(q.type==="order") return this.tr("Ordre correct : ","Correct order: ")+(q.correct||[]).map((i,pos)=>(pos+1)+") "+q.options[i]).join("  ·  ");
    if(q.type==="cloze") return this.tr("Réponse : ","Answer: ")+q.options[q.correct];
    return this.tr("Réponse : ","Answer: ")+L[q.correct]+") "+q.options[q.correct];
  }

  moduleDone(i){ return !!this.state.completed[i]; }
  moduleScore(i){ return this.state.completed[i] ? this.state.completed[i].score : 0; }
  allDone(){ return this.M().every((m,i)=>this.moduleDone(i)); }

  /* ---------- Verrou du quiz : lire les leçons d'abord ----------
     Une leçon compte comme lue quand l'opérateur touche « J'ai lu cette leçon »
     au bas de la leçon. Le quiz d'un module reste fermé tant qu'il en manque une.
     Exception : un module DÉJÀ RÉUSSI reste ouvert. Sa progression peut revenir
     d'un autre appareil (progMerge), qui ne transporte pas les leçons lues :
     sans cette exception, un travailleur ne pourrait plus refaire son quiz. */
  lessonsTotal(i){ const m=this.M()[i]; return m ? m.sections.length : 0; }
  lessonRead(i,si){ return !!(this.state.read && this.state.read[i+"-"+si]); }
  lessonsRead(i){ let c=0; for(let s=0;s<this.lessonsTotal(i);s++) if(this.lessonRead(i,s)) c++; return c; }
  /* Temps de lecture d'une leçon, et total du module, pour le chrono visible. */
  /* Y a-t-il quelque chose du travailleur courant sur cet appareil ? Le nom
     n'est demandé qu'au moment d'attester : sans ce test, un opérateur qui lit
     ses leçons puis s'en va laisserait ses leçons lues, donc des quiz
     déverrouillés, au travailleur suivant de la tablette. */
  hasLocalProgress(){
    const S=this.state;
    if((S.name||"").trim()) return true;
    const plein=o=>!!o && Object.keys(o).length>0;
    return plein(S.read) || plein(S.lms) || plein(S.completed) || plein(S.attempts);
  }
  lessonMs(i,si){ return (this.state.lms && this.state.lms[i+"-"+si]) || 0; }
  moduleReadMs(i){ if(i==null) return 0; let t=0; for(let s=0;s<this.lessonsTotal(i);s++) t+=this.lessonMs(i,s); return t; }
  /* Blocs affichés dans une leçon. Reprend les mêmes règles de fusion que le
     rendu (voir la construction de allBlocks dans renderVals) : si celles-ci
     changent, mettre les deux à jour. */
  lessonBlocks(i,si){
    const mod=this.M()[i], sec=mod&&mod.sections[si];
    if(!sec) return [];
    const key=i+"-"+si;
    const SRC=(this.state.lang==="en" && typeof ENRICH_EN!=="undefined") ? ENRICH_EN : (typeof ENRICH!=="undefined"?ENRICH:null);
    const enr=(SRC && SRC[key]) ? SRC[key] : {};
    const enrBlocks=enr.blocks||[];
    const enrHasProse=enrBlocks.some(b=>b.t==="p"||b.t==="ul"||b.t==="steps");
    const baseHasSpecs=sec.blocks.some(b=>b.t==="specs");
    const baseKept=sec.blocks.filter(b=>(b.t==="p"||b.t==="ul"||b.t==="steps") ? !enrHasProse : true);
    const enrKept=enrBlocks.filter(b=> b.t==="specs" ? !baseHasSpecs : true);
    const figs=(enr.figures||[]).map(f=>({ t:"img", cap:f.cap||"" }));
    return baseKept.concat(enrKept).concat(figs);
  }
  /* Repères affichés en tête de la leçon : titre, trois lignes et règle 🛑. */
  lessonGuide(i,si){
    const g=(this.state.lang==="en" ? FIELD_GUIDES_EN : FIELD_GUIDES_FR)[i], sec=this.M()[i].sections[si];
    return (g&&g[si]) || { title:sec?sec.title:"", items:[], stop:"" };
  }
  /* Phrases d'une leçon, pour la recherche. Jamais le quiz, ni les repères : une règle comme « personne dans la zone » y revient souvent et cacherait la leçon qui l'explique. */
  lessonPhrases(i,si){
    const out=[];
    const prendre=v=>{
      if(typeof v==="string") out.push(v.replace(/\*\*|##/g,"").trim());
      else if(Array.isArray(v)) v.forEach(prendre);
      else if(v && typeof v==="object") ["text","items","rows","cap","label"].forEach(k=>prendre(v[k]));
    };
    this.lessonBlocks(i,si).forEach(b=> b.t==="specs" ? (b.rows||[]).forEach(r=>out.push(r.join(" : "))) : prendre(b));
    return out.filter(Boolean);
  }
  /* Temps de lecture ESTIMÉ d'une leçon. Calculé une seule fois par leçon et par langue. */
  lessonEstMs(i,si){
    const ck=this.state.lang+"-"+i+"-"+si;
    this._est = this._est || {};
    if(this._est[ck]!=null) return this._est[ck];
    let blocks=this.lessonBlocks(i,si);
    if(!blocks.length) return 0;
    if(!blocks.some(b=>b.t==="img")) blocks=blocks.concat([{ t:"img", cap:"" }]);
    const g=this.lessonGuide(i,si);
    const ms=estArrondi(estBlocsMs(blocks.concat([{ t:"ul", items:g.items.concat(g.stop) }])));
    this._est[ck]=ms;
    return ms;
  }
  moduleEstMs(i){ if(i==null) return 0; let t=0; for(let s=0;s<this.lessonsTotal(i);s++) t+=this.lessonEstMs(i,s); return t; }
  /* Part du temps estimé déjà passée sur la leçon, plafonnée à 100. */
  lessonPct(i,si){ const e=this.lessonEstMs(i,si); return e>0 ? Math.min(100, Math.round(this.lessonMs(i,si)/e*100)) : 100; }
  quizUnlocked(i){
    const n=this.lessonsTotal(i);
    // n===0 : module sans leçon. Rien à lire, donc rien à verrouiller.
    return this.moduleDone(i) || n===0 || this.lessonsRead(i)>=n;
  }
  /* Index de la première leçon pas encore lue, ou -1 si tout est lu. */
  firstUnread(i){ for(let s=0;s<this.lessonsTotal(i);s++) if(!this.lessonRead(i,s)) return s; return -1; }
  /* ---------- Ancrage d'une leçon ouverte ----------
     Une leçon qui s'ouvre doit se poser JUSTE SOUS l'en-tête collant, et le
     contenu descendre à partir de là. Sans ça, quand la leçon d'avant se
     referme, la page remonte : la leçon ouverte part au-dessus de l'écran, ou
     se cache derrière la barre du haut, et l'opérateur doit chercher.
     La hauteur collante vient de la feuille de style (--rb-sticky-height) :
     elle change sur téléphone et quand le bandeau employé est là. */
  ancrerSous(trouver, doux){
    const poser = ()=>{
      try{
        const el = trouver();
        if(!el) return;
        const css = getComputedStyle(document.documentElement).getPropertyValue('--rb-sticky-height');
        const collant = parseFloat(css);               // 0 : téléphone couché, l'en-tête défile
        const marge = (isFinite(collant) ? collant : 116) + 16;
        const y = el.getBoundingClientRect().top + window.scrollY - marge;
        let fluide = doux;
        try { if(window.matchMedia('(prefers-reduced-motion: reduce)').matches) fluide = false; } catch(e){}
        window.scrollTo({ top: Math.max(0, y), behavior: fluide ? "smooth" : "auto" });
      }catch(e){}
    };
    // Deux images : la seconde rattrape le décalage laissé par le bloc
    // précédent qui se referme au même moment.
    requestAnimationFrame(()=>{ poser(); requestAnimationFrame(poser); });
  }
  ancrerLecon(si, doux){
    this.ancrerSous(()=>ROOT && ROOT.querySelector('[data-rb-lesson-index="'+si+'"]'), doux);
  }
  /* Amène l'opérateur à la leçon visée et l'ouvre. */
  gotoLesson = (si)=>{
    const mi=this.state.activeId;
    if(mi==null || si<0) return;
    this.setState({ openKey: mi+"-"+si, manualDetailKey:null }, ()=>this.defiler(()=>this.ancrerLecon(si, true)));
  };
  /* Bouton « Lire les leçons » de la carte du quiz verrouillée. */
  goFirstUnread = ()=>{ const nx=this.firstUnread(this.state.activeId); if(nx>=0) this.gotoLesson(nx); };
  /* La case de l'en-tête : coche ET décoche. C'est un contrôle de suivi, donc
     il doit pouvoir être corrigé. Il ne déplace pas l'opérateur : on reste
     exactement où on est, contrairement au bouton de fin de leçon. */
  toggleLessonRead = (key)=>{
    const read=Object.assign({}, this.state.read);
    if(read[key]) delete read[key]; else read[key]=1;
    this.setState({ read }, ()=>this.persist());
  };
  /* « J'ai lu cette leçon » : marque la leçon, puis enchaîne sur la suivante
     qui reste à lire. Quand tout est lu, on descend jusqu'au quiz déverrouillé. */
  markLessonRead = (key)=>{
    const mi=this.state.activeId;
    const read=Object.assign({}, this.state.read); read[key]=1;
    this.setState({ read }, ()=>{
      this.persist();
      const nx=this.firstUnread(mi);
      if(nx>=0){ this.gotoLesson(nx); return; }
      this.setState({ openKey:null }, ()=>{
        this.ancrerSous(()=>ROOT && ROOT.querySelector('[data-rb-quiz-card]'), true);
      });
    });
  };

  /* ---------- Les deux chemins de l'accueil ----------
     L'accueil ne propose que deux choses : apprendre, ou chercher une
     reponse. Tout le reste vit derriere l'un des deux. Un travailleur qui
     arrive sur le site ne doit pas avoir a trancher entre huit sections. */
  goHome = ()=> { ptEnter(null,null); this.setState({ preQuiz:false, view:"home", home:"choix", graded:false, answers:{}, manualDetailKey:null },()=>this.defiler()); };
  goHomeChoix = ()=> { this.setState({ view:"home", home:"choix" },()=>this.defiler()); };
  goFormation = ()=> { ptEnter(null,null); this.setState({ view:"home", home:"formation", graded:false, answers:{} },()=>this.defiler()); };
  goSavoir = ()=> { ptEnter(null,null); this.setState({ view:"home", home:"savoir", graded:false, answers:{} },()=>this.defiler()); };
  /* Quelle page d'accueil contient telle section ? Sert aux ancres du menu. */
  homePageOf(key){ return (key==="path") ? "formation" : (key==="overview" ? "choix" : "savoir"); }
  openModule = (i)=> { if(!this.M()[i]) return; ptEnter(i,'module'); this.sigStrokes=[]; this.setState({ preQuiz:false, view:"module", activeId:i, openKey:i+'-0', manualDetailKey:null, graded:false, attSending:false, attDone:false, attQueued:false, attError:"" },()=>this.defiler()); };
  openLesson = (mi,si)=>{
    if(!this.M()[mi] || !this.M()[mi].sections[si]) return;
    ptEnter(mi,'module');
    // Autre module, ou retour de l'attestation finale : l'attestation affichée repart à zéro, comme dans openModule.
    const autre=this.state.activeId!==mi || this.state.view==="cert";
    const neuf=autre ? { attSending:false, attDone:false, attQueued:false, attError:"" } : {};
    if(autre) this.sigStrokes=[];
    this.setState({view:'module',activeId:mi,openKey:mi+'-'+si,manualDetailKey:null,graded:false,...neuf},()=>{
      this.defiler(()=>this.ancrerLecon(si, false));
      const item=ROOT.querySelector('[data-rb-lesson-index="'+si+'"]');
      const button=item && item.querySelector('button');
      if(button) button.focus({preventScroll:true});
    });
  };
  toggleSection = (key)=> this.setState(
    s=>({ openKey: s.openKey===key ? null : key, manualDetailKey:null }),
    ()=>{ if(this.state.openKey===key) this.ancrerLecon(Number(String(key).split('-')[1]), true); }
  );
  toggleManualDetails = (key,page)=>{
    if(this.state.manualDetailKey===key){
      this.setState({ manualDetailKey:null });
      return;
    }
    this.setState({ manualDetailKey:key, mpage:page });
  };
  /* Le bouton du quiz n'entre plus directement : il ouvre d'abord la fenêtre
     de confirmation, qui montre le temps de lecture et demande à l'opérateur
     de confirmer qu'il a lu. Le quiz ne démarre qu'après ce geste. */
  startQuiz = ()=> {
    // Verrou : pas de quiz tant que les leçons du module ne sont pas lues.
    // On ne laisse pas l'opérateur devant un bouton mort : on l'amène à lire.
    if(!this.quizUnlocked(this.state.activeId)){ this.goFirstUnread(); return; }
    this.setState({ preQuiz:true });
  };
  closePreQuiz = ()=> this.setState({ preQuiz:false });
  /* « Relire les leçons » : on referme et on remonte à la première leçon. */
  preQuizRelire = ()=> this.setState({ preQuiz:false }, ()=>this.gotoLesson(0));
  /* « J'ai lu, commencer le quiz » : le verrou est revérifié ici aussi. */
  confirmQuiz = ()=> {
    if(!this.quizUnlocked(this.state.activeId)){ this.setState({ preQuiz:false }); this.goFirstUnread(); return; }
    ptEnter(this.state.activeId,'quiz'); this._attRemindShown=false; this.setState({ preQuiz:false, view:"quiz", qIdx:0, qSel:null, qChecked:false, qResults:[], qOrdre:this.nouvelOrdre(), graded:false, qbCommentKey:null, qbComment:"", attRemind:false }); window.scrollTo(0,0);
  };
  backToModule = ()=> { ptEnter(this.state.activeId,'module'); this.setState({ view:"module", graded:false }); };
  retryQuiz = ()=> {
    if(!this.quizUnlocked(this.state.activeId)){ this.backToModule(); this.goFirstUnread(); return; }
    ptEnter(this.state.activeId,'quiz'); this._attRemindShown=false; this.setState({ qIdx:0, qSel:null, qChecked:false, qResults:[], qOrdre:this.nouvelOrdre(), graded:false, qbCommentKey:null, qbComment:"", attRemind:false }); window.scrollTo(0,0);
  };
  /* « Choisir, pas taper » : TAPER ne confirme plus jamais l'identité, même si
     le texte correspond mot pour mot à un employé. Seul un TOUCHER sur une
     suggestion (pickSuggestion) confirme, pour éviter une liaison accidentelle
     par simple coïncidence de frappe. */
  setName = (e)=>{
    const v=e.target.value;
    if(v!==this.state.name || this.state.attEmpId){
      if(this.state.attEmpId) this.progMettreEnFile();   // employé confirmé qu'on remplace
      this.invalidateIdentityRequests();
      this.sigStrokes=[]; this._sigSent=null;
      this.sigRefresh();
    }
    const listeAffichee=this.state.suiviHistState;
    this.setState({name:v, attEmpId:"", nomUtilise:false, attDone:false, attQueued:false, attLinked:false, attSending:false, attError:"", progRestoredMsg:"", suiviHist:null, suiviHistState:""}, ()=>this.persist());
    this.clearSuggestionsUI();
    this.fetchEmpSuggestions(v);
    // Sur « Mon suivi » : recharge l'historique quand le nom change (sans attendre un pick).
    if(this.state.view==="suivi"){
      if(listeAffichee) fullRender();   // la liste du nom d'avant s'en va tout de suite
      clearTimeout(this._suiviT); this._suiviT=setTimeout(()=>this.fetchSuiviHist(true), 700);
    }
  };
  fetchEmpSuggestions(v){
    clearTimeout(this._sugT);
    const token=this.identityToken(), request=this._sugRequest=(this._sugRequest||0)+1;
    if(!ATTEST_ENDPOINT || !v || v.trim().length<2) return;
    this._sugT=setTimeout(()=>{
      if(!this.identityCurrent(token) || request!==this._sugRequest) return;
      fetch(ATTEST_ENDPOINT+"?q="+encodeURIComponent(v.trim()))
        .then(r=>r.json())
        .then(d=>{
          if(!this.identityCurrent(token) || request!==this._sugRequest) return;
          if(!(d && d.ok && Array.isArray(d.results))) return;
          // Mise à jour SANS re-render (sinon le champ perd le focus pendant la frappe).
          this.state.attSug=d.results.slice(0,SUG_MAX);
          this._sugInconnu=!this.state.attSug.length && v.trim().length>2;
          this.renderSuggestionsUI();
          const notes=this.sugNotes();
          if(notes.length) annoncer(notes.join(" "));
        })
        .catch(()=>{});
    }, 250);
  }
  /* Construit à la main la liste tactile de suggestions ET le <datalist>
     (clavier physique / picker natif), sans passer par le rendu React-like
     (perdrait le focus du champ en pleine frappe). */
  renderSuggestionsUI(){
    const self=this, sug=this.state.attSug||[];
    const dl=document.getElementById("rb-emp-list");
    if(dl){ dl.innerHTML=""; sug.forEach(sg=>{ const o=document.createElement("option"); o.value=sg.name; dl.appendChild(o); }); }
    document.querySelectorAll(".rb-name-sugg").forEach(box=>{
      box.innerHTML="";
      sug.forEach(sg=>{
        const b=document.createElement("button");
        b.type="button";
        b.className="rb-name-chip";
        b.textContent="✓ "+sg.name+this.sugModules(sg.modules);
        b.style.cssText="background:#FFFFFF;border:1px solid rgba(29,30,27,.22);color:#1D1E1B;min-height:44px;padding:7px 14px;font-weight:700;font-size:14px;cursor:pointer;transition:border-color .15s,background .15s";
        b.addEventListener("click", ()=>self.pickSuggestion(sg));
        box.appendChild(b);
      });
      this.sugNotes().forEach(t=>{
        const p=document.createElement("p");
        p.textContent="ℹ️ "+t; p.style.cssText="flex-basis:100%;margin:0;font-size:14px;line-height:1.4;font-weight:700;color:#535252";
        box.appendChild(p);
      });
    });
  }
  /* Employés du même nom : le registre dit combien de modules chacun a réussis (voir le Worker, ?q=). */
  sugModules(n){
    if(n==null) return "";
    return " · "+(n ? n+this.tr(n>1?" modules réussis":" module réussi", n>1?" modules passed":" module passed") : this.tr("aucun module réussi","no module passed"));
  }
  /* Ce que la liste ne dit pas d'elle-même : le registre ne connaît pas ce nom (sans bloquer la personne),
     plusieurs employés le portent, ou il connaît plus de noms que la liste n'en montre. */
  sugNotes(){
    const notes=[], noms=(this.state.attSug||[]).map(sg=>sg.name.toLowerCase());
    if(noms.some((n,i)=>noms.indexOf(n)!==i)) notes.push(this.tr("Plusieurs employés portent ce nom. Un doute ? Demandez à votre gestionnaire.","Several employees have this name. Not sure? Ask your manager."));
    if(this._sugInconnu) notes.push(this.tr("Nom pas trouvé au registre. Vérifiez l'orthographe ou continuez.","Name not found in the register. Check the spelling, or continue."));
    if((this.state.attSug||[]).length>=SUG_MAX) notes.push(this.tr("Pas votre nom ? Écrivez aussi votre prénom.","Not your name? Type your first name too."));
    return notes;
  }
  clearSuggestionsUI(){
    this.state.attSug=[]; this._sugInconnu=false;
    const dl=document.getElementById("rb-emp-list"); if(dl) dl.innerHTML="";
    document.querySelectorAll(".rb-name-sugg").forEach(box=>{ box.innerHTML=""; });
  }
  /* Confirmation EXPLICITE de l'identité : l'utilisateur a touché une
     suggestion du registre. Relit aussitôt sa progression sauvegardée. */
  pickSuggestion = (sg)=>{
    if(!sg || !sg.id || !sg.name) return;
    const puce=document.activeElement, depuisPuce=!!(puce && puce.closest && puce.closest(".rb-name-sugg"));
    // Un autre employé que celui déjà confirmé : ses modules ne sont pas ceux à l'écran.
    this.relireFormation();
    if(this.state.attEmpId && sg.id!==this.state.attEmpId) this.clearIdentity();
    if(sg.name!==this.state.name || sg.id!==this.state.attEmpId){
      this.invalidateIdentityRequests();
      this.sigStrokes=[]; this._sigSent=null;
    }
    this.clearSuggestionsUI();
    this.setState({ name:sg.name, attEmpId:sg.id, attDone:false, attQueued:false, attLinked:false, attSending:false, attError:"", progRestoredMsg:"", suiviHist:null, suiviHistState:"" }, ()=>{
      // La puce touchée vient de disparaître avec le foyer : au clavier, la touche Tab repartirait du haut de la page.
      // Il passe sur « Pas vous ? », à côté du nom retenu : la suite est la signature.
      const suite=depuisPuce && document.querySelector(".rb-nom-fixe button");
      if(suite) suite.focus({ preventScroll:true });
      this.persist();
      this.progPullNow(true);
      if(this.progDirty()) this.progPushSoon();   // quiz fait avant de donner son nom
      if(this.state.view==="suivi") this.fetchSuiviHist();
      else this.demanderCertAuRegistre();
    });
  };
  /* Fiche touchée au registre : elle seule distingue deux employés du même nom. Vide si le nom n'est pas confirmé. */
  idRegistre(){ return /^rec[A-Za-z0-9]{14}$/.test(this.state.attEmpId||"") ? this.state.attEmpId : ""; }
  idAdresse(){ const id=this.idRegistre(); return id ? "&id="+id : ""; }
  progEnvoi(data){ const id=this.idRegistre(); return { type:"progress", name:(this.state.name||"").trim(), ...(id ? { employeeId:id } : {}), data }; }
  // Les réponses réseau appartiennent à l'identité qui les a demandées.
  // Une génération distingue aussi deux sessions successives du même nom.
  identityToken(){
    return { generation:this._identityGeneration||0, name:this.state.name||"", id:this.state.attEmpId||"" };
  }
  identityCurrent(token){
    return token.generation===(this._identityGeneration||0) &&
      token.name===(this.state.name||"") && token.id===(this.state.attEmpId||"");
  }
  invalidateIdentityRequests(){
    this._identityGeneration=(this._identityGeneration||0)+1;
    ["_sugT","_suiviT","_progT","_progRestoredT"].forEach(key=>clearTimeout(this[key]));
    ["_sugRequest","_pullRequest","_pushRequest","_histRequest","_attRequest"].forEach(key=>{
      this[key]=(this[key]||0)+1;
    });
  }
  /* « Pas vous ? » : efface l'identité ET la progression AFFICHÉE sur cet
     appareil (celle-ci appartenait au travailleur qui vient de partir).
     La progression sauvegardée côté serveur, elle, n'est jamais touchée :
     le prochain travailleur qui s'identifie retrouve la sienne normalement. */
  clearIdentity = ()=>{
    if(!this.relireFormation()) return;   // l'autre fenêtre a déjà changé de personne
    this.progMettreEnFile();
    this.oublierPersonne();
    this._base={};
    try{
      const keys=[FORMATION_KEY,"rodbot_prog_dirty","rodbot_prog_pull_t","rodbot_reprise_v1",CERT_KEY];
      for(let i=0;i<localStorage.length;i++){
        const key=localStorage.key(i);
        if(/^rodbot_pt_(?:page|quiz)_\d+$/.test(key||"")) keys.push(key);
      }
      keys.forEach(key=>localStorage.removeItem(key));
    }catch(e){}
  };
  /* L'écran repart à l'accueil, sans rien de la personne d'avant. formation : celle de la personne d'après, si on la connaît. */
  oublierPersonne(formation){
    this.invalidateIdentityRequests();
    // Chrono de lecture : on coupe le compte en cours, sinon le prochain tour
    // crediterait la leçon du travailleur qui vient de partir.
    LT.key = null; LT.t0 = Date.now();
    clearTimeout(this._rzT);
    clearTimeout(this._kt);
    if(PT.page) PT.page.pause();
    if(PT.quiz) PT.quiz.pause();
    PT.pid=null; PT.page=null; PT.quiz=null;
    this.sigStrokes=[]; this._sigSent=null;   // sinon le PDF du suivant porterait la signature du précédent
    annoncer("");                             // ni son nom dans la zone lue à voix haute
    this._attRemindAction=null;
    this._attRemindShown=false; this._quizVu=null;
    this.clearSuggestionsUI();
    this.setState({
      name:"", attEmpId:"", nomUtilise:false, recus:{}, quiEst:"", attSug:[], completed:{}, attempts:{}, read:{}, lms:{},
      preQuiz:false, view:"home", home:"choix", activeId:null, openKey:null, manualDetailKey:null, mpage:null, imgView:null,
      answers:{}, graded:false, lastScore:0, lastPassed:false,
      qIdx:0, qSel:null, qChecked:false, qResults:[], qOrdre:null, qbFb:{}, qbCommentKey:null, qbComment:"",
      attDone:false, attQueued:false, attLinked:false, attError:"", attSending:false, attRemind:false,
      pdfError:"", pdfOk:false,
      progRestoredMsg:"", suiviHist:null, suiviHistState:"", showInstallHelp:false,
      rrcInfoOpen:false, estopped:false, klaxon:false,
      ...formation
    },()=>this.defiler());
  }
  /* ---------- Tablette partagée : « Pas vous ? » ----------
     Dès qu'un nom est confirmé, ou qu'une attestation est partie à ce nom, il ne
     s'efface plus en écrivant par-dessus : les modules à l'écran sont à lui, et le
     suivant les aurait reçus dans son dossier. On demande d'abord qui est là. */
  nomFixe(){ const S=this.state; return !!(S.name||"").trim() && (!!S.attEmpId || !!S.nomUtilise); }
  changerNom = ()=> this.setState({ quiEst:"nom" });
  garderIdentite = ()=>{ this.setState({ quiEst:"" }); this.noterActivite(); };
  /* « C'est moi, je corrige mon nom » (mauvaise suggestion touchée) : les modules faits ici
     restent. Ceux que le registre avait ajoutés pour l'autre nom s'en vont. */
  corrigerNom = ()=>{
    const S=this.state, completed={...S.completed}, attempts={...S.attempts};
    Object.keys(S.recus||{}).forEach(k=>{
      const avant=S.recus[k]||{};
      if(avant.a==null) delete attempts[k]; else attempts[k]=avant.a;
      if(!avant.c) delete completed[k]; else completed[k]=avant.c;
    });
    this.invalidateIdentityRequests();
    this.sigStrokes=[]; this._sigSent=null;
    if(Object.keys(completed).length || Object.keys(attempts).length) try{ localStorage.setItem("rodbot_prog_dirty","1"); }catch(e){}
    this.dUnCoup(()=>this.setState({ quiEst:"", attEmpId:"", nomUtilise:false, recus:{}, completed, attempts,
      attDone:false, attQueued:false, attLinked:false, attSending:false, attError:"", progRestoredMsg:"", suiviHist:null, suiviHistState:"" }, ()=>{
      this.persist();
      this.noterActivite();
      const champ=()=>ROOT && ROOT.querySelector('input[list="rb-emp-list"]');
      const viser=()=>{ const c=champ(); if(c){ try{ c.focus(); c.select(); }catch(e){} } this.fetchEmpSuggestions(this.state.name); };
      if(ROOT && !champ()) this.setState({ view:"suivi" }, viser); else viser();
    }));
  };
  /* ---------- Tablette en veille ----------
     Une minuterie s'arrête quand l'appareil dort ; l'heure, non. La dernière activité est donc
     gardée sur l'appareil, et relue au réveil et à l'ouverture. Après 30 min, on demande qui est
     là avant de continuer : personne n'écrit au nom du précédent, et celui qui revient ne perd rien. */
  noterActivite(){
    if(this.state.quiEst==="retour") return;
    const t=Date.now();
    this._activite=t;
    if(t-(this._activiteEcrite||0) < 15000 && t>=(this._activiteEcrite||0)) return;
    this._activiteEcrite=t;
    try{ localStorage.setItem(ACTIVITE_KEY, String(t)); }catch(e){}
  }
  veilleDepassee(){
    // Une heure gardée par une autre page (atelier 3D, vue éclatée, autre onglet) : l'appareil a servi là-bas.
    try{ const t=parseInt(localStorage.getItem(ACTIVITE_KEY),10)||0; if(t!==this._activiteEcrite && t>this._activite && t<=Date.now()) this._activite=t; }catch(e){}
    return !!this._activite && Date.now()-this._activite >= veilleMs() && this.hasLocalProgress();
  }
  /* Rend vrai si la question est posée. */
  verifierVeille(){
    if(this.state.quiEst==="retour") return true;
    if(!this.veilleDepassee()) return false;
    if(this._tourStep!=null) this.tourClose(false);   // la visite guidée couvrirait la question
    this.setState({ quiEst:"retour" });
    this.reposEcran();   // le doigt qui réveille l'écran ne doit pas répondre à la question, à la même place
    return true;
  }
  /* ---------- Suivi de formation du même utilisateur (nouvel appareil / appareil
     partagé) ----------
     Même mécanique que le site Procédures de forage : les meilleurs scores de
     quiz par module partent dans Airtable (dossier de l'employé, champ
     « Progression RodBot (web) ») quand le réseau est là ; sinon marqués « à
     pousser » et renvoyés au retour du réseau. Quand le nom tapé correspond
     EXACTEMENT à un employé (liaison sûre, voir setName), sa progression
     sauvegardée est aussitôt relue et fusionnée : un travailleur qui
     s'identifie sur un nouvel appareil retrouve ses modules déjà validés. */
  progCollect(){
    const S=this.state, pq={};
    for(let i=0;i<this.MODULES.length;i++){
      const a=(S.attempts&&S.attempts[i])||0;
      const c=(S.completed&&S.completed[i])?S.completed[i].score:0;
      const best=Math.max(a,c);
      if(best>0) pq[i]={ s:best, done:!!(S.completed&&S.completed[i]) };
    }
    return { v:1, pq:pq };
  }
  /* Fusion local/serveur : le score le plus haut fait foi ; un module reçu comme
     validé côté serveur le devient localement s'il ne l'était pas déjà. */
  progMerge(remote){
    if(!remote || !remote.pq) return 0;
    let applied=0;
    const completed={...this.state.completed}, attempts={...this.state.attempts}, recus={...this.state.recus};
    const noter=i=>{ if(!recus[i]) recus[i]={ a:(this.state.attempts[i]!=null?this.state.attempts[i]:null), c:this.state.completed[i]||null }; };
    Object.keys(remote.pq).forEach(k=>{
      const i=parseInt(k,10);
      if(!(i>=0 && i<this.MODULES.length)) return;
      const r=remote.pq[k];
      if(!r || typeof r.s!=="number") return;
      const localBest=Math.max(attempts[i]||0, completed[i]?completed[i].score:0);
      if(r.s>localBest){ noter(i); attempts[i]=r.s; applied++; }
      if(r.done && !completed[i]){ noter(i); completed[i]={ score:Math.max(r.s,(completed[i]&&completed[i].score)||0) }; applied++; }
    });
    if(applied){
      // Note discrète (visible quelques secondes) : la restauration silencieuse
      // d'une progression appartenant à quelqu'un d'autre serait trompeuse sur
      // un appareil partagé, mieux vaut le dire.
      const name=(this.state.name||"").trim();
      const doneCount=Object.keys(completed).length;
      const msg=this.tr(
        "Progression restaurée pour "+name+" ("+doneCount+"/8 modules).",
        "Progress restored for "+name+" ("+doneCount+"/8 modules)."
      );
      this.setState({ completed, attempts, recus, progRestoredMsg:msg }, ()=>{
        this.persist();
        clearTimeout(this._progRestoredT);
        this._progRestoredT=setTimeout(()=>this.setState({ progRestoredMsg:"" }), 6000);
      });
    }
    return applied;
  }
  /* Marquée « à pousser » tout de suite : si l'app se ferme avant l'envoi, ou si
     le nom n'est choisi qu'après le quiz, la progression part plus tard. */
  progPushSoon = ()=>{ try{ localStorage.setItem("rodbot_prog_dirty","1"); }catch(e){} clearTimeout(this._progT); this._progT=setTimeout(this.progPush, 4000); };
  progPush = ()=>{
    const token=this.identityToken(), request=this._pushRequest=(this._pushRequest||0)+1;
    const name=(this.state.name||"").trim();
    if(name.length<2 || !ATTEST_ENDPOINT) return;
    const data=this.progCollect();
    if(!Object.keys(data.pq).length) return;
    if(!navigator.onLine){ try{ localStorage.setItem("rodbot_prog_dirty","1"); }catch(e){} return; }
    // Le drapeau ne tombe que si le registre a vraiment écrit la progression.
    const marquer=(aPousser)=>{
      if(!this.identityCurrent(token) || request!==this._pushRequest) return;
      try{ if(aPousser) localStorage.setItem("rodbot_prog_dirty","1"); else localStorage.removeItem("rodbot_prog_dirty"); }catch(e){}
    };
    envoyerRegistre(this.progEnvoi(data)).then(d=>marquer(!(d && d.ok && d.linked!==false)), ()=>marquer(true));
  };
  /* force=true : ignore le délai de 6 h (utilisé au moment où le nom vient
     d'être identifié avec certitude, voir setName). */
  progPullNow = (force)=>{
    const token=this.identityToken(), request=this._pullRequest=(this._pullRequest||0)+1;
    const name=(this.state.name||"").trim();
    if(name.length<2 || !ATTEST_ENDPOINT || !navigator.onLine) return;
    if(!force){
      let last=0; try{ last=parseInt(localStorage.getItem("rodbot_prog_pull_t"),10)||0; }catch(e){}
      if(Date.now()-last < 6*3600*1000) return;
    }
    fetch(ATTEST_ENDPOINT+"?progress="+encodeURIComponent(name)+this.idAdresse())
      .then(r=>r.json())
      .then(d=>{
        if(!this.identityCurrent(token) || request!==this._pullRequest) return;
        if(!(d && d.ok)) return;   // registre en panne : relire à la prochaine occasion, pas dans 6 h
        try{ localStorage.setItem("rodbot_prog_pull_t", String(Date.now())); }catch(e){}
        if(this.progMerge(d.progress)) this.demanderCertAuRegistre();   // nouvel appareil : l'attestation finale est peut-être déjà faite
      })
      .catch(()=>{});
  };
  /* Modules réussis pas encore envoyés (sous terre) : ils partent dans la file, au
     nom du travailleur qui s'en va, avant que l'appareil change de mains. */
  progMettreEnFile(){
    const nom=(this.state.name||"").trim(), prog=this.progCollect();
    if(nom.length<2 || !this.progDirty() || !Object.keys(prog.pq).length) return;
    if(obAjouter(this.progEnvoi(prog))) try{ localStorage.removeItem("rodbot_prog_dirty"); }catch(e){}
  }
  progDirty(){ try{ return localStorage.getItem("rodbot_prog_dirty")==="1"; }catch(e){ return false; } }
  progDirtyFlush = ()=>{ if(this.progDirty()) this.progPush(); };
  /* ---------- Page « Mon suivi » : progression locale + attestations envoyées
     (relues du serveur pour le nom actif, comme le site Procédures). ---------- */
  openSuivi = ()=>{
    ptEnter(null,null);
    this.setState({ view:"suivi" }, ()=>{ this.defiler(); this.fetchSuiviHist(); });
  };
  /* frappe : le nom est en train d'être écrit. Un rendu complet recrée le champ et les noms proposés, sous le doigt :
     l'écran ne change alors que pour montrer des attestations, ou pour dire qu'un nom sans suggestion n'en a pas. */
  fetchSuiviHist = (frappe)=>{
    const token=this.identityToken(), request=this._histRequest=(this._histRequest||0)+1;
    const name=(this.state.name||"").trim();
    if(name.length<2 || !ATTEST_ENDPOINT){ if(!frappe) this.setState({ suiviHist:null, suiviHistState:"" }); return; }
    if(!navigator.onLine){ this.setState({ suiviHist:null, suiviHistState:"offline" }); return; }
    if(!frappe) this.setState({ suiviHistState:"loading" });
    fetch(ATTEST_ENDPOINT+"?hist="+encodeURIComponent(name)+this.idAdresse())
      .then(r=>r.json())
      .then(d=>{
        if(!this.identityCurrent(token) || request!==this._histRequest) return;
        if(!(d && d.ok)){ this.setState({ suiviHistState:"err" }); return; }
        if(d.progress) this.progMerge(d.progress);
        this.noterCertDuRegistre(d.results);
        if(frappe && !(d.results||[]).length && this.state.attSug.length) return;
        this.setState({ suiviHist:(d.results||[]), suiviHistState:"ok" });
      })
      .catch(()=>{ if(this.identityCurrent(token) && request===this._histRequest) this.setState({ suiviHistState:"err" }); });
  };
  /* Envoi commun (module OU formation complète) au Worker → Airtable.
     Le champ « Module » du registre reste en FRANÇAIS quel que soit l'affichage,
     pour que le registre Airtable garde des options uniformes. */
  /* ---------- Signature obligatoire : tracée au doigt, au stylet ou à la souris, ou tapée (sigTaper) ----------
     Le canevas est recréé à chaque rendu complet : les traits vivent dans
     sigStrokes (coordonnées internes 600 x 200) et sont redessinés par
     sigRefresh(), appelé après chaque fullRender. touch-action:none sur le
     canevas : la page ne défile pas pendant qu'on signe (tablette/téléphone). */
  sigStrokes = [];
  sigPt(c, e){ const r=c.getBoundingClientRect(); return { x:(e.clientX-r.left)*c.width/r.width, y:(e.clientY-r.top)*c.height/r.height }; }
  sigWire(c){
    if(c.__rbSig){ this.sigPaint(c); return; }
    c.__rbSig = true;
    const self=this;
    let cur=null, tape=null;   // tape : nom tapé qu'un vrai tracé remplace, mais pas un doigt qui frôle le cadre
    c.addEventListener('pointerdown', function(e){ if(self.sigFigee()) return; e.preventDefault(); try{ c.setPointerCapture(e.pointerId); }catch(_){} if(self.sigStrokes.texte){ tape=self.sigStrokes; self.sigStrokes=[]; } cur=[self.sigPt(c,e)]; self.sigStrokes.push(cur); self.sigPaint(c); });
    c.addEventListener('pointermove', function(e){ if(!cur) return; e.preventDefault(); cur.push(self.sigPt(c,e)); self.sigPaint(c); });
    const end=function(){ if(cur && tape && self.sigEmpty()){ self.sigStrokes=tape; self.sigPaint(c); } cur=tape=null; };
    c.addEventListener('pointerup', end);
    c.addEventListener('pointercancel', end);
    this.sigPaint(c);
  }
  sigPaint(c){
    const g=c.getContext('2d');
    g.fillStyle='#FFFFFF'; g.fillRect(0,0,c.width,c.height);
    g.strokeStyle='#1D1E1B'; g.lineWidth=3; g.lineCap='round'; g.lineJoin='round';
    const sig=this.state.attDone ? this.sigForPdf() : this.sigStrokes, tape=sig.texte;   // enregistrée : le cadre montre la signature envoyée
    c.setAttribute('role','img');
    c.setAttribute('aria-label', tape ? this.sigTapee(tape)
      : this.sigVide(sig) ? this.tr("Cadre de signature, vide","Signature box, empty") : this.tr("Cadre de signature, signé","Signature box, signed"));
    if(tape){
      const large=c.width-40, police=(px)=>{ g.font='italic '+px+'px Georgia, "Times New Roman", serif'; return g.measureText(tape).width; };
      // Au téléphone, le cadre est plus étroit que l'image : les lettres sont élargies d'autant, tant que le nom reste lisible.
      const k=c.clientWidth ? Math.max(1, Math.min(c.clientHeight*c.width/(c.clientWidth*c.height), large/police(28))) : 1;
      let px=64; while(police(px)*k>large && px>14) px-=2;
      g.save(); g.translate(c.width/2, 0); g.scale(k, 1); g.textAlign='center';
      g.fillStyle='#1D1E1B'; g.fillText(tape, 0, 110);
      g.fillStyle='#666560'; g.font='20px Heebo, sans-serif'; g.fillText(this.sigMention(), 0, 170);
      g.restore();
      return;
    }
    for(const s of sig){
      if(!s.length) continue;
      g.beginPath(); g.moveTo(s[0].x, s[0].y);
      if(s.length===1) g.lineTo(s[0].x+0.6, s[0].y+0.6);
      for(let i=1;i<s.length;i++) g.lineTo(s[i].x, s[i].y);
      g.stroke();
    }
  }
  sigRefresh(){ const l=document.querySelectorAll('canvas.rb-sig'); for(let i=0;i<l.length;i++) this.sigWire(l[i]); }
  /* Trop peu de points = pas une vraie signature (un simple tapotement ne passe pas). */
  sigVide(t){ let n=0; for(const s of t) n+=s.length; return !t.texte && n<8; }
  sigEmpty(){ return this.sigVide(this.sigStrokes); }
  /* Au clavier, on ne peut pas tracer : le nom tapé tient lieu de signature. L'image et
     le PDF disent « Signé au clavier », pour que le registre fasse la différence. */
  sigMention(){ return this.tr("Signé au clavier","Signed by keyboard"); }
  sigTapee(nom){ return this.sigMention()+this.tr(" : ",": ")+nom; }
  sigTaperLabel(){ return this.tr("Je signe en tapant mon nom","I sign by typing my name"); }
  sigManque(){ return this.tr("Signature obligatoire : signez dans le cadre","Signature required: sign in the box")
    +(SIGNATURE_CLAVIER ? this.tr(", ou choisissez « ",", or choose « ")+this.sigTaperLabel()+" »." : "."); }
  sigTaper = ()=>{
    const name=(this.state.name||"").trim();
    if(name.length<2){ this.refuser(this.tr("Écrivez d'abord votre nom.","Write your name first.")); return; }
    this.sigStrokes=Object.assign([],{ texte:name });
    this.setState({ attError:"", pdfError:"" });
    this.sigRefresh();
    annoncer(this.sigTapee(name));
  };
  /* Refus d'une attestation : écrit sous le bouton, et dit au lecteur d'écran (le rendu recrée le message, qui ne serait pas lu). */
  refuser(attError, autres){ this.setState({ ...autres, attError }); annoncer(attError); }
  sigClear = ()=>{ this.sigStrokes=[]; this._sigSent=null; this.sigRefresh(); };
  sigDataUrl(){ const c=document.createElement('canvas'); c.width=600; c.height=200; this.sigPaint(c); return c.toDataURL('image/png'); }

  /* ---------- Attestation en PDF ----------
     L'operateur travaille sous terre, sans reseau. Le fichier est donc
     fabrique sur l'appareil, a partir de ce qui est deja a l'ecran. Aucune
     bibliotheque : voir pdf.js. */
  sigForPdf(){
    if(!this.sigEmpty()) return this.sigStrokes;
    return (this._sigSent && !this.sigVide(this._sigSent)) ? this._sigSent : [];
  }
  sigPdfEmpty(){ return this.sigVide(this.sigForPdf()); }
  sigEnvoyee(finale){ this._sigSent=Object.assign(this.sigStrokes,{ finale }); this.sigStrokes=[]; }
  /* Envoyée, ou en train de partir : le cadre la montre, sans « Effacer ». La personne n'a plus rien à y faire. */
  sigFigee(){ const S=this.state; return !!S.attSending || (!!S.attDone && this.sigEmpty() && !this.sigPdfEmpty()); }
  /* Une mise à jour qui recharge la page effacerait la signature (tracée ou tapée) ou le texte en cours : elle attend que
     l'attestation soit enregistrée, ou que la personne quitte l'écran. L'attestation finale garde sa signature
     pour le PDF, même une fois enregistrée : là, la recharge attend la sortie de l'écran. */
  saisieEnCours(){
    const S=this.state, champ=document.activeElement;
    if(document.querySelector("canvas.rb-sig") && (S.attSending || this.sigStrokes.length || !this.sigEmpty())) return true;
    if(S.view==="cert" && !this.sigPdfEmpty()) return true;
    if(S.view==="quiz" && S.qbCommentKey) return true;   // avis sur une question : gardé nulle part avant l'envoi
    return !!champ && /^(INPUT|TEXTAREA)$/.test(champ.tagName);
  }
  /* Nom de fichier lisible partout : accents retires, espaces en tirets. */
  pdfFileName(name, date){
    let base="";
    try{ base=String(name||"").normalize("NFD").replace(/[\u0300-\u036f]/g,""); }catch(e){ base=String(name||""); }
    base=base.replace(/[^A-Za-z0-9]+/g,"-").replace(/^-+|-+$/g,"").slice(0,48);
    return "Attestation-RodBot-"+(base||"operateur")+"-"+date+".pdf";
  }
  /* Module validé, mais leçons lues sur un autre appareil : le registre ne garde que les scores.
     Écrire « 0 / 5 leçons lues, 0 s » ferait croire que rien n'a été lu. */
  luAilleurs(i){ return (this.moduleDone(i) || this.state.attempts[i]!=null) && this.lessonsRead(i)<this.lessonsTotal(i); }
  lectureAuRegistre(i){
    return this.luAilleurs(i) ? "leçons lues sur un autre appareil"
      : this.lessonsRead(i)+"/"+this.lessonsTotal(i)+" leçons lues · lecture "+fmtDuration(this.moduleReadMs(i));
  }
  certPdfPayload(){
    const S=this.state, M=this.M(), en=(S.lang==="en");
    const scores=M.map((m,i)=>this.moduleScore(i));
    const overall=scores.length?Math.round(scores.reduce((a,b)=>a+b,0)/scores.length):0;
    let msLect=0, msQuiz=0, nLues=0, nSec=0, nIci=0;   // nIci : leçons des modules suivis sur cet appareil
    const mods=M.map((m,i)=>{
      const t=ptSnapshot(i), lect=this.moduleReadMs(i);
      const lu=this.lessonsRead(i), tot=this.lessonsTotal(i);
      msLect+=lect; msQuiz+=t.quizMs; nSec+=tot;
      const ailleurs=this.luAilleurs(i);
      if(!ailleurs){ nLues+=lu; nIci+=tot; }
      return { num:m.num, title:m.title, score:this.moduleScore(i)+" %", passed:this.moduleDone(i),
               lues:ailleurs ? this.tr("ailleurs*","elsewhere*") : lu+"/"+tot, allRead:ailleurs || lu>=tot,
               lecture:ailleurs && !lect ? "*" : fmtDuration(lect), quiz:ailleurs && !t.quizMs ? "*" : fmtDuration(t.quizMs) };
    });
    const autre=this.tr("autre appareil","other device");
    const { quand:now, heureConnue }=this.certQuand();
    const loc=en?"en-CA":"fr-CA";
    const dateLongue=now.toLocaleDateString(en?"en-CA":"fr-FR",{day:"numeric",month:"long",year:"numeric"});
    const heure=heureConnue ? now.toLocaleTimeString(loc,{hour:"2-digit",minute:"2-digit"}) : "";
    const iso=now.getFullYear()+"-"+("0"+(now.getMonth()+1)).slice(-2)+"-"+("0"+now.getDate()).slice(-2);
    const nMod=M.length, om=en ? "OM 10631" : "OM 10667";   // chaque langue a son manuel (même révision, même projet)
    return {
      name:(S.name||"").trim(),
      date:dateLongue, heure:heure,
      phrase: en
        ? "has completed and passed the field training for the Borterra RodBot LP robotic system: "+nMod+" modules and "+nSec+" lessons from operator manual "+om+". The pass mark is 70 % per module."
        : "a suivi et validé la formation terrain du système robotisé Borterra RodBot LP : "+nMod+" modules et "+nSec+" leçons tirés du manuel de l'opérateur "+om+". Le seuil de réussite est de 70 % par module.",
      cles:[
        { k:this.tr("SCORE GLOBAL","OVERALL SCORE"), v:overall+" %", rouge:true },
        { k:this.tr("MODULES VALIDÉS","MODULES PASSED"), v:M.filter((m,i)=>this.moduleDone(i)).length+" / "+nMod },
        { k:this.tr("LEÇONS LUES","LESSONS READ"), v:nIci ? nLues+" / "+nIci : autre },
        { k:this.tr("TEMPS TOTAL","TOTAL TIME"), v:nIci || msLect+msQuiz ? fmtDuration(msLect+msQuiz) : autre }
      ],
      modules:mods,
      totaux:{ score:overall+" %", lues:nIci ? nLues+"/"+nIci : "*", lecture:nIci || msLect ? fmtDuration(msLect) : "*", quiz:nIci || msQuiz ? fmtDuration(msQuiz) : "*" },
      strokes:this.sigForPdf(), sigW:600, sigH:200, sigMention:this.sigMention(),
      notes:(nIci<nSec ? [ this.tr("* Leçons lues sur un autre appareil. Leur temps n'est pas compté ici.","* Lessons read on another device. Their time is not counted here.") ] : []).concat([
        this.tr("Seuil de réussite : 70 % par module. Un module sous 70 % doit être refait.",
                "Pass mark: 70 % per module. A module below 70 % must be retaken."),
        this.tr("Le quiz d'un module reste fermé tant que ses leçons ne sont pas marquées lues.",
                "A module quiz stays locked until its lessons are marked as read."),
        this.tr("Le temps de lecture est compté seulement quand la leçon est ouverte et à l'écran.",
                "Reading time is counted only while the lesson is open and on screen."),
        this.tr("Document produit sur l'appareil de l'opérateur. Le registre de formation fait foi.",
                "Document produced on the operator's device. The training registry is the record of truth.")
      ]),
      pied:this.tr("Copie locale · RodBot LP "+APP_VERSION+" · Français · "+(S.attQueued?"Gardée sur l'appareil, envoi au retour du réseau.":S.attDone?"Envoyée au registre de formation.":"Pas encore envoyée au registre."),
                   "Local copy · RodBot LP "+APP_VERSION+" · English · "+(S.attQueued?"Kept on the device, sent when the network returns.":S.attDone?"Sent to the training registry.":"Not yet sent to the registry.")),
      fileName:this.pdfFileName(S.name, iso),
      labels:{
        marque:"BORTERRA RODBOT LP", ref:om+" · R0 · BM260024",
        titre:this.tr("ATTESTATION DE FORMATION","TRAINING CERTIFICATE"),
        atteste:this.tr("Ce document atteste que","This document certifies that"),
        detail:this.tr("DÉTAIL PAR MODULE","MODULE BY MODULE"),
        colModule:this.tr("MODULE","MODULE"), colScore:this.tr("SCORE","SCORE"),
        colLues:this.tr("LEÇONS LUES","LESSONS READ"), colLecture:this.tr("LECTURE","READING"),
        colQuiz:this.tr("QUIZ","QUIZ"), total:this.tr("TOTAL","TOTAL"),
        signature:this.tr("SIGNATURE DE L'OPÉRATEUR","OPERATOR SIGNATURE"),
        dateLabel:this.tr("DATE DE DÉLIVRANCE","DATE OF ISSUE"),
        registre:this.tr("Registre de formation MRI","MRI training registry"),
        remarques:this.tr("REMARQUES","NOTES"), page:this.tr("Page","Page")
      }
    };
  }
  /* Remet le fichier a l'operateur. Un lien avec download : rien d'autre ne
     marche de facon fiable sur tablette comme sur telephone. */
  pdfSave(bytes, nom){
    if(IS_NATIVE){
      // APK : la WebView ne télécharge pas les blobs. Le PDF est écrit dans le
      // cache de l'app puis ouvert avec le lecteur du téléphone (partage, impression).
      const P=pdfNatifPlugins();
      return P ? P.Filesystem.writeFile({ path:'rodbot-pdf/attestations/'+nom, data:b64DepuisOctets(bytes), directory:'CACHE', recursive:true })
                  .then(w=>pdfNatifOuvrirUri(P, w.uri))
               : Promise.reject(new Error('plugins'));
    }
    const blob=new Blob([bytes], { type:"application/pdf" });
    const url=URL.createObjectURL(blob);
    const a=document.createElement("a");
    a.href=url; a.download=nom; a.rel="noopener";
    a.style.position="fixed"; a.style.left="-9999px";
    document.body.appendChild(a); a.click();
    setTimeout(()=>{ try{ document.body.removeChild(a); URL.revokeObjectURL(url); }catch(e){} }, 5000);
  }
  pdfOkMsg(){
    return IS_NATIVE ? this.tr("PDF ouvert dans le lecteur du téléphone.","PDF opened in the phone's reader.")
                     : this.tr("PDF créé. Cherchez-le dans vos téléchargements.","PDF created. Look for it in your downloads.");
  }
  downloadCertPdf = ()=>{
    const name=(this.state.name||"").trim();
    const dire=(pdfError="")=>{ this.setState({ pdfOk:!pdfError, pdfError }); annoncer(pdfError || this.pdfOkMsg()); };
    if(name.length<2) return dire(this.tr("Écrivez d'abord votre nom sur l'attestation.","Write your name on the certificate first."));
    if(this.sigPdfEmpty()) return dire(this.sigManque());
    if(!this.allDone()) return dire(this.tr("Terminez d'abord les 8 modules.","Finish all 8 modules first."));
    if(typeof RodbotPdf==="undefined" || !RodbotPdf.attestation) return dire(this.tr("Générateur PDF absent. Rechargez la page.","PDF generator missing. Reload the page."));
    try{
      const p=this.certPdfPayload();
      const r=this.pdfSave(RodbotPdf.attestation(p), p.fileName);
      if(r && typeof r.then==="function"){
        // APK : l'écriture et l'ouverture sont asynchrones ; le message attend le succès.
        this.setState({ pdfError:"", pdfOk:false });
        r.then(()=>dire()).catch(()=>dire(this.tr("Aucun lecteur PDF sur l'appareil.","No PDF reader on the device.")));
      } else dire();
    }catch(e){ dire(this.tr("Le PDF n'a pas pu être créé.","The PDF could not be created.")); }
  };

  postAttestation(extra){
    const S=this.state;
    const token=this.identityToken(), request=this._attRequest=(this._attRequest||0)+1;
    // Le quiz et la page du module montrent la même attestation : passer de l'un
    // à l'autre pendant l'envoi ne doit pas en perdre le résultat.
    const finale=S.view==="cert", activeId=S.activeId;
    const current=()=>this.identityCurrent(token) && request===this._attRequest &&
      (this.state.view==="cert")===finale && this.state.activeId===activeId;
    const name=(S.name||"").trim();
    const payload=Object.assign({ name:name, employeeId:S.attEmpId||"",
      date:dateLocale(),
      langue:(S.lang==="en"?"English":"Français"), version:APP_VERSION }, extra);
    if(!this.sigEmpty()) payload.signature=this.sigDataUrl();
    // Sans réseau (sous terre) ou service injoignable : l'attestation est gardée
    // sur l'appareil et part toute seule au retour du réseau. Rien n'est perdu :
    // elle est écrite dans la file AVANT l'envoi, puis retirée à la réponse.
    const id=obAjouter(payload, navigator.onLine), refait=this.certNote().refait;
    // Attestation finale reçue ou gardée : c'est noté même si la personne a déjà quitté l'écran. L'accueil le dit.
    const noter=(faite)=>{
      if(this._certEnvoi===request) this._certEnvoi=0;
      if(!finale || !this.identityCurrent(token)) return;
      if(faite && this.certNote().refait===refait) this.noterCertRemise();
      if(this.state.view==="home") this.setState({});
      else if(this.state.view==="cert" && !current()) this.setState(this.etatCert());
    };
    const garder=()=>{
      obLiberer(id);
      noter(!!id);
      if(!current()){ fin(); return; }
      if(!id){ this.refuser(this.tr("Mémoire de l'appareil pleine. Attestation non gardée : réessayez avec du réseau.","Device storage is full. Certificate not kept: try again with a network."), { attSending:false }); return; }
      this.sigEnvoyee(finale);
      this.setState({ attSending:false, attDone:true, attQueued:true, attLinked:false, attDeja:"", attError:"", pdfError:"", nomUtilise:true }, ()=>this.persist());
    };
    // Réponse arrivée sur un autre écran : ne rien afficher, mais ne pas rester sur « Envoi en cours ».
    const fin=()=>{ if(request===this._attRequest) this.state.attSending=false; };
    if(!navigator.onLine){ garder(); return; }
    if(finale) this._certEnvoi=request;
    this.setState({ attSending:true, attError:"" });
    envoyerRegistre(payload).then(d=>{
      if(!d){ garder(); return; }
      obRetirer(id);
      noter(!!d.ok);
      if(!current()){ fin(); return; }
      if(d.ok){ this.sigEnvoyee(finale); this.setState({ attSending:false, attDone:true, attQueued:false, attDeja:"", attLinked:!!d.linked, pdfError:"", nomUtilise:true }, ()=>this.persist()); obVider(); }
      else this.refuser(d.error||this.tr("Envoi refusé.","Submission refused."), { attSending:false });
    }, garder);
  }
  /* Attestation finale déjà remise par cette personne : la rouvrir le dit, sans l'offrir une deuxième
     fois (deux lignes au registre). Un quiz refait efface la note : une nouvelle attestation est permise. */
  certQui(){ return this.state.attEmpId || (this.state.name||"").trim().toLowerCase(); }
  certNote(){ try{ return JSON.parse(localStorage.getItem(CERT_KEY)||"null") || {}; }catch(e){ return {}; } }
  certRemise(){ const c=this.certNote(); return c.date && c.qui && c.qui===this.certQui() ? c : null; }
  /* La date de celle d'avant reste dite à l'accueil : un quiz refait ne la retire pas du registre. */
  noterQuizRefait(refait=Date.now(), avant=this.certRemise() || this.certNote().avant){
    try{ localStorage.setItem(CERT_KEY, JSON.stringify({ refait, ...(avant ? { avant:{ qui:avant.qui, date:avant.date } } : {}) })); }catch(e){}
  }
  certAvant(){ const a=this.certNote().avant; return a && a.date && a.qui===this.certQui() ? a : null; }
  /* Envoyée d'un autre appareil, ou avant « Pas vous ? » sur la tablette partagée : le registre la connaît.
     Fiche confirmée seulement, et rien si un quiz a été refait ici depuis. */
  noterCertDuRegistre(lignes){
    const c=(lignes||[]).find(h=>h.module===CERT_MODULE && /^\d{4}-\d\d-\d\d/.test(h.date)), refait=this.certNote().refait;
    if(!c || !this.idRegistre() || this.certRemise()) return;
    if(refait && !(Date.parse(c.quand)>refait)){ this.noterQuizRefait(refait, { qui:this.certQui(), date:c.date.slice(0,10) }); return; }
    this.noterCertRemise(c.date.slice(0,10), Date.parse(c.quand));
  }
  demanderCertAuRegistre(){
    const name=(this.state.name||"").trim(), token=this.identityToken();
    if(!this.idRegistre() || this.certRemise() || !navigator.onLine || !this.allDone()) return;
    fetch(ATTEST_ENDPOINT+"?hist="+encodeURIComponent(name)+this.idAdresse()).then(r=>r.json()).then(d=>{
      if(!d || !d.ok || !this.identityCurrent(token)) return;
      const note=()=>JSON.stringify(this.certNote()), avant=note();
      this.noterCertDuRegistre(d.results);
      if(this.state.view==="home"){ if(note()!==avant) this.setState({}); }   // rien de neuf : l'écran ne se refait pas sous le doigt
      else if(this.state.view==="cert" && !this.state.attSending && !this.state.attDone && this.certRemise()) this.setState(this.etatCert());
    }).catch(()=>{});
  }
  /* Sans argument : envoyée d'ici, à l'instant. L'heure n'est gardée que si elle est de ce jour-là. */
  noterCertRemise(jour, recu){
    const d=jour ? new Date(recu) : new Date(), date=jour || dateLocale();
    const heure=!isNaN(d) && dateLocale(d)===date ? ("0"+d.getHours()).slice(-2)+":"+("0"+d.getMinutes()).slice(-2) : "";
    try{ localStorage.setItem(CERT_KEY, JSON.stringify({ qui:this.certQui(), date, heure })); }catch(e){}
  }
  /* Date de délivrance, à l'écran et dans le PDF : celle de l'enregistrement si l'attestation est déjà au registre,
     sinon aujourd'hui. Rouverte trois mois plus tard, elle ne rajeunit pas. */
  certQuand(){
    const c=this.certRemise(), quand=c ? new Date(c.date+"T"+(c.heure||"12:00")) : new Date();
    return isNaN(quand) ? { quand:new Date(), heureConnue:true } : { quand, heureConnue:!c || !!c.heure };
  }
  /* Attestation finale partie, réponse pas encore reçue (réseau lent) : ni à refaire, ni encore enregistrée. */
  certPart(){ return !!this._certEnvoi && this._certEnvoi===this._attRequest; }
  etatCert(){
    const c=this.certRemise();
    return { attSending:!c && this.certPart(), attDone:!!c, attDeja:c ? c.date : "", attLinked:false, attError:"",
      attQueued:!!c && this.certEnFile() };
  }
  certEnFile(){
    const nom=x=>(x||"").trim().toLowerCase();
    return obLire().some(e=>e.p && e.p.module===CERT_MODULE && nom(e.p.name)===nom(this.state.name));
  }
  jourDit(iso){ return new Date(iso+"T12:00").toLocaleDateString(this.state.lang==="en"?"en-CA":"fr-FR",{day:"numeric",month:"long",year:"numeric"}); }
  /* Accueil et parcours, 8 modules réussis : l'attestation finale reste à enregistrer, ou elle l'est, et depuis quand. */
  etatFinale(){
    if(this.state.view!=="home" || !this.allDone()) return { montrer:false };
    const c=this.certRemise(), avant=this.certAvant(), tr=(fr,en)=>this.tr(fr,en);
    const dire=(etat,titre,texte,bouton)=>({ montrer:true, etat, titre, texte, bouton, ouvrir:this.ouvrirCert });
    if(!c && this.certPart()) return dire("est-faite", tr("⏳ Attestation finale : envoi en cours","⏳ Final certificate: sending"),
      tr("Attendez la réponse du registre.","Wait for the registry to answer."), tr("Voir mon attestation","View my certificate"));
    if((c || avant) && this.certEnFile()) return dire("est-faite", tr("📥 Attestation finale gardée sur l'appareil","📥 Final certificate kept on the device"),
      tr("Signée le ","Signed on ")+this.jourDit((c || avant).date)+tr(". Envoi automatique au retour du réseau.",". Sent automatically when the network returns."), tr("Voir mon attestation","View my certificate"));
    if(c) return dire("est-faite", tr("✅ Attestation finale enregistrée","✅ Final certificate saved"),
      tr("Le ","On ")+this.jourDit(c.date)+tr(". Rien d'autre à faire.",". Nothing else to do."), tr("Voir mon attestation","View my certificate"));
    if(avant) return dire("est-faite", tr("✅ Attestation finale enregistrée le ","✅ Final certificate saved on ")+this.jourDit(avant.date),
      tr("Un quiz a été refait depuis. Vous pouvez en enregistrer une nouvelle.","A quiz was retaken since. You can save a new one."), tr("Ouvrir mon attestation","Open my certificate"));
    return dire("", tr("🎓 8 modules réussis","🎓 8 modules passed"),
      tr("Votre attestation finale reste à enregistrer. Signez-la.","Your final certificate is not saved yet. Sign it."), tr("Signer mon attestation finale\u00a0→","Sign my final certificate\u00a0→"));
  }
  /* Le PDF porte la signature donnée dans ce cadre, jamais celle d'un module. Celle de l'attestation finale déjà envoyée reste. */
  ouvrirCert = ()=>{
    if(!this.certPart()) this.sigStrokes=[];
    if(!(this._sigSent && this._sigSent.finale && this.certRemise())) this._sigSent=null;
    ptEnter(null,null); this.setState({ view:"cert", ...this.etatCert(), pdfError:"", pdfOk:false }); this.defiler(); this.demanderCertAuRegistre();
  };
  /* Attestation FINALE (vue « cert ») : exige les 8 modules validés. */
  submitAttestation = ()=>{
    const S=this.state;
    if(S.attSending || S.attDone) return;
    if(this.certRemise()){ this.setState(this.etatCert()); return; }
    const name=(S.name||"").trim();
    if(name.length<2){ this.refuser(this.tr("Écrivez d'abord votre nom sur l'attestation.","Write your name on the certificate first.")); return; }
    if(this.sigEmpty()){ this.refuser(this.sigManque()); return; }
    if(!this.allDone()){ this.refuser(this.tr("Terminez d'abord les 8 modules.","Finish all 8 modules first.")); return; }
    const M=this.M();
    const detail=M.map((m,i)=>m.num+" : "+this.moduleScore(i)+" % · "+this.lectureAuRegistre(i)).join("\n");
    const scores=M.map((m,i)=>this.moduleScore(i));
    const overall=scores.length?Math.round(scores.reduce((a,b)=>a+b,0)/scores.length):0;
    // Temps total : somme du temps de lecture + quiz des 8 modules.
    let pageMs=0, quizMs=0;
    M.forEach((m,i)=>{ const t=ptSnapshot(i); pageMs+=t.pageMs; quizMs+=t.quizMs; });
    const ailleurs=M.some((m,i)=>this.luAilleurs(i));
    this.postAttestation({ module:CERT_MODULE, score:overall+" %", modules:detail,
      moduleTime:tempsAuRegistre(pageMs, ailleurs), quizTime:tempsAuRegistre(quizMs, ailleurs),
      moduleSeconds:Math.round(pageMs/1000), quizSeconds:Math.round(quizMs/1000) });
  };
  /* Meilleur score tenté pour un module (même sous 70 %), sinon score validé. */
  bestAttempt(i){ return Math.max((this.state.attempts&&this.state.attempts[i])||0, this.moduleScore(i)||0); }
  /* Attestation PAR MODULE : offerte après chaque quiz (même sous 70 %) et sur la page du module. */
  submitModuleAttestation = ()=>{
    const S=this.state;
    if(S.attSending || S.attDone) return;
    const name=(S.name||"").trim();
    if(name.length<2){ this.refuser(this.tr("Écrivez d'abord votre nom.","Write your name first.")); return; }
    if(this.sigEmpty()){ this.refuser(this.sigManque()); return; }
    const hasTry=(S.attempts&&S.attempts[S.activeId]!=null)||this.moduleDone(S.activeId)||(S.view==="quiz"&&S.graded);
    if(!hasTry){ this.refuser(this.tr("Faites d'abord le quiz du module.","Take the module quiz first.")); return; }
    const mFr=this.MODULES[S.activeId];
    const pct=Math.max(this.bestAttempt(S.activeId), (S.view==="quiz"&&S.graded)?(S.lastScore||0):0);
    const t=ptSnapshot(S.activeId), ailleurs=this.luAilleurs(S.activeId);
    this.postAttestation({ module:mFr.num+" · "+mFr.title, score:pct+" %", modules:mFr.num+" : "+pct+" % · "+this.lectureAuRegistre(S.activeId),
      moduleTime:tempsAuRegistre(t.pageMs, ailleurs), quizTime:tempsAuRegistre(t.quizMs, ailleurs),
      moduleSeconds:Math.round(t.pageMs/1000), quizSeconds:Math.round(t.quizMs/1000) });
  };
  /* ---------- Pop-up de rappel d'attestation ----------
     Si l'opérateur quitte l'écran de résultat sans avoir enregistré son
     attestation, un rappel s'affiche UNE fois (par passage de quiz) avec le
     choix : enregistrer maintenant, ou continuer sans enregistrer. */
  attRemindWrap(action){
    return ()=>{
      const S=this.state;
      const need = S.view==="quiz" && S.graded && !S.attDone && !S.attSending && !this._attRemindShown;
      if(need){
        this._attRemindShown = true;
        this._attRemindAction = action;
        this.setState({ attRemind:true });
        return;
      }
      action();
    };
  }
  attRemindSave = ()=>{
    this.setState({ attRemind:false }, ()=>{
      var el=document.getElementById('rb-matt');
      if(el){
        try{ el.scrollIntoView({ block:'center', behavior:'smooth' }); }catch(e){ el.scrollIntoView(); }
        var inp=el.querySelector('input');
        if(inp) setTimeout(function(){ try{ inp.focus(); }catch(e){} }, 350);
      }
    });
  };
  attRemindGo = ()=>{
    var a=this._attRemindAction;
    this._attRemindAction=null;
    this.setState({ attRemind:false }, ()=>{ if(a) a(); });
  };
  scrollToSafety = ()=>this.scrollHomeSection("safety");
  startFirst = ()=>{ const first=this.M().findIndex((m,i)=>!this.moduleDone(i)); this.openModule(first===-1?0:first); };

  // ===== Moteur de quiz typé (choix unique, vrai/faux, sélection multiple, remise en ordre, texte à trou) =====
  quizFor(idx){
    var Q2 = (this.state.lang==="en" && typeof QUIZ2_EN!=="undefined") ? QUIZ2_EN : (typeof QUIZ2!=="undefined"?QUIZ2:null);
    if(Q2 && Q2[idx]) return Q2[idx];
    const mod=this.M()[idx];
    return (mod?mod.quiz:[]).map(q=>({ type:"qcm", text:q.text, options:q.options, correct:q.correct, page:0, fb:"" }));
  }
  /* Questions telles qu'elles sont à l'écran. Premier essai : l'ordre du module. Nouvel essai : les mêmes questions,
     mais questions et choix changent de place (nouvelOrdre), pour qu'on relise au lieu de retenir « B, puis C ».
     La bonne réponse suit son choix. Les résultats, eux, restent rangés dans l'ordre du module (rangQuestion). */
  quizAffiche(){
    const banque=this.quizFor(this.state.activeId), o=this.state.qOrdre;
    if(!o || o.m!==this.state.activeId) return banque;
    return o.l.map(x=>{
      const q=banque[x.q], place=i=>x.o.indexOf(i);
      return { ...q, options:x.o.map(i=>q.options[i]),
        correct:!Array.isArray(q.correct) ? place(q.correct) : q.type==="order" ? q.correct.map(place) : q.correct.map(place).sort((a,b)=>a-b) };
    });
  }
  rangQuestion(){
    const S=this.state, o=S.qOrdre, i=Math.min(S.qIdx, this.quizFor(S.activeId).length-1);
    return o && o.m===S.activeId ? o.l[i].q : i;
  }
  ordreValide(o, mi){
    const banque=this.quizFor(mi), l=(o && o.l) || [];
    return !!o && o.m===mi && estMelange(l.map(x=>x && x.q), banque.length) && l.every(x=>estMelange(x.o, banque[x.q].options.length));
  }
  /* null au premier essai, tant qu'aucune réponse n'a été montrée. Ensuite, un ordre différent du dernier vu, où aucune bonne réponse n'est restée à sa place.
     « Vrai » reste avant « Faux », et une remise en ordre n'arrive jamais déjà faite. */
  nouvelOrdre(){
    const S=this.state, mi=S.activeId, banque=this.quizFor(mi), dernier=S.qOrdre && S.qOrdre.m===mi ? S.qOrdre.l : null;
    if((S.attempts[mi]==null && !this.moduleDone(mi) && !dernier && this._quizVu!==mi) || banque.length<2) return null;
    const avant=dernier || banque.map((q,i)=>({ q:i, o:q.options.map((_,k)=>k) }));
    const l=melanger(banque.length, a=>pareil(a, avant.map(x=>x.q))).map(i=>{
      const q=banque[i], o0=avant.find(x=>x.q===i).o, bonnes=o=>[].concat(q.correct).map(k=>o.indexOf(k));
      if(q.type==="vf") return { q:i, o:o0 };
      if(q.type==="order") return { q:i, o:melanger(q.options.length, o=>pareil(o,o0) || pareil(o,q.correct)) };
      return { q:i, o:melanger(q.options.length, o=>pareil(bonnes(o).sort(), bonnes(o0).sort())) };
    });
    return { m:mi, l };
  }
  /* App Android : aucun service worker ne la met à jour. En ligne, on compare avec l'APK publié et
     on le dit sur l'accueil. Hors ligne ou sans réponse : rien ne s'affiche. */
  chercherNouvelApk(){
    if(!IS_NATIVE || !navigator.onLine) return;
    fetch(APK_API_URL).then(r=>r.ok ? r.json() : null).then(d=>{
      const m=/(\d+)\.(\d+)\.(\d+)/.exec((d && d.name)||""); if(!m) return;
      const ici=APP_VERSION.split(".").map(Number), la=m.slice(1).map(Number);
      const k=la.findIndex((n,i)=>n!==ici[i]);
      if(k>=0 && la[k]>ici[k]) this.setState({ apkNouvelle:m[0] });
    }).catch(()=>{});
  }
  /* Une attestation gardée hors ligne vient de partir : l'écran dit ce que le registre a répondu. */
  apresEnvoiDiffere(res){
    if(!res) return;
    if(!this.state.attQueued){ if(this.state.view==="home" && (res.attestations>0 || res.refuses>0)) this.setState({}); return; }
    if(res.attestations>0) this.setState({ attQueued:false, attLinked:res.relie }, ()=>this.persist());
    else if(res.refuses>0){
      if(this._sigSent && this.sigEmpty()) this.sigStrokes=this._sigSent;   // à renvoyer : la signature revient dans le cadre
      this._sigSent=null;
      this.refuser(this.tr("Envoi refusé par le registre. Réessayez.","Refused by the registry. Try again."), { attQueued:false, attDone:false });
    }
  }
  /* Fin d'un module, et après son quiz : les scénarios du simulateur, ou l'exercice de l'atelier 3D, qui font pratiquer ses gestes.
     Chaque titre ouvre son exercice (RA-C09) : le numéro du titre est celui du scénario, « 6. Personne dans la zone » = s6. */
  pratique(){
    const SCENARIOS={
      3:[["1. Mise en marche","1. Start up"],["8. Changer la batterie","8. Change the battery"]],
      5:[["1. Mise en marche","1. Start up"],["5. Déplacer le RodBot","5. Move the RodBot"],["10. Vérifications du début de quart","10. Start-of-shift checks"]],
      6:[["6. Personne dans la zone","6. Person in the zone"],["2. Livrer une tige en DIRECT","2. Deliver a rod in DIRECT"],["3. Livrer une tige en LINÉAIRE","3. Deliver a rod in LINEAR"],["4. Régler et utiliser la TRAJECTOIRE","4. Set up and use PATH mode"],["7. Remonter les tiges","7. Pull out the rods"]],
      7:[["9. Dépannage","9. Troubleshooting"],["10. Vérifications du début de quart","10. Start-of-shift checks"]]
    };
    const EXERCICES={ 1:["Trouver les quatre arrêts","Find the four stops","emergency-points"], 2:["Explorer le coffret IHM","Explore the HMI panel","panel"], 3:["Repérer les commandes radio","Find the radio controls","radio-points"] };
    const lang=this.state.lang==="en"?"en":"fr", ex=EXERCICES[this.state.activeId], liste=SCENARIOS[this.state.activeId]||[];
    const atelier=ex && "3d/index.html?exercise="+ex[2]+"&lang="+lang;
    if(ex && !liste.length) return { montrer:true, consigne:this.tr("Touchez l'exercice pour l'ouvrir dans l'atelier 3D :","Tap the exercise to open it in the 3D workshop:"), scenarios:[{ titre:this.tr(ex[0],ex[1]), href:atelier }],
      bouton:this.tr("Ouvrir l'atelier 3D →","Open the 3D workshop →"), href:atelier };
    const scenarios=liste.map(t=>({ titre:this.tr(t[0],t[1]), href:"simulateur/index.html?scenario=s"+parseInt(t[0],10)+"&lang="+lang }));
    if(ex) scenarios.push({ titre:this.tr("Atelier 3D : ","3D workshop: ")+this.tr(ex[0],ex[1]), href:atelier });
    return { montrer:liste.length>0, consigne:this.tr("Touchez un scénario pour l'ouvrir dans le simulateur :","Tap a scenario to open it in the simulator:"), scenarios,
      bouton:this.tr("Ouvrir le simulateur →","Open the simulator →"), href:"simulateur/index.html"+(lang==="en"?"?lang=en":"") };
  }
  /* Quiz raté : la leçon (numéro affiché) qui porte la réponse de chaque question, dans l'ordre d'origine
     de QUIZ2. La page ne suffit pas : deux leçons peuvent la partager. tests/parcours.test.cjs relit les 40. */
  LECONS_DU_QUIZ = [
    ["1.1","1.2","1.4","1.4","1.5"],
    ["2.3","2.3","2.4","2.3","2.3"],
    ["3.3","3.2","3.3","3.4","2.4"],
    ["4.2","4.5","4.6","4.1","4.9"],
    ["5.2","5.3","5.5","5.9","5.8"],
    ["6.3","6.4","6.7","6.5","6.1"],
    ["7.1","7.6","7.5","7.6","7.3"],
    ["8.2","8.2","8.3","8.4","8.8"]
  ];
  /* La question est retrouvée par son texte : l'ordre affiché peut changer. */
  leconDe(mi, q){
    const k=[QUIZ2,QUIZ2_EN].map(t=>(t[mi]||[]).findIndex(x=>x.text===q.text)).find(i=>i>=0);
    const n=(this.LECONS_DU_QUIZ[mi]||[])[k];
    if(!n) return q.page ? this.leconPour(mi,q.page) : null;
    const [m,s]=n.split(".").map(x=>x-1);
    return { mi:m, si:s };
  }
  /* Leçon à relire pour une page du manuel : dans le module d'abord (la dernière leçon qui commence
     à cette page ou avant), sinon dans le reste du parcours. */
  leconPour(mi, page){
    const choisir=(liste)=>liste.filter(x=>x.p<=page).sort((a,b)=>b.p-a.p || a.si-b.si)[0];
    const lecons=(m,i)=>m.sections.map((s,si)=>({ mi:i, si, p:Math.floor(s.page||0) }));
    return choisir(lecons(this.M()[mi],mi)) || choisir(this.M().flatMap(lecons));
  }
  /* Après le quiz : les questions ratées, avec la leçon et la page à relire. Jamais la réponse. */
  questionsRatees(){
    const mi=this.state.activeId, list=this.quizFor(mi);
    return this.state.qResults.map((ok,i)=>ok ? null : list[i]).filter(Boolean).map(q=>{
      const l=this.leconDe(mi,q);
      // Un énoncé « vrai ou faux » peut être faux : ne pas l'afficher comme une consigne.
      return { texte:(q.type==="vf" ? this.tr("Vrai ou faux ? ","True or false? ") : "")+q.text, aLecon:!!l, aPage:!!q.page, page:this.pageQuiz(q),
        lecon:l ? this.tr("Leçon ","Lesson ")+(l.mi+1)+"."+(l.si+1) : "",
        ouvrir:this.attRemindWrap(()=>this.openLesson(l.mi,l.si)), lire:()=>this.openManual(this.pageQuiz(q)) };
    });
  }
  /* Lecteur d'écran : la rétroaction apparaît plus bas, hors du bouton touché. On la dit. */
  direResultat(q,ok){
    annoncer([this.quizVerdict(ok), q.fb||"", this.quizAnswerText(q)].filter(Boolean).join(" "));
  }
  quizVerdict(ok){ return ok?this.tr("✓ Bonne réponse","✓ Correct answer"):this.tr("✗ Réponse incorrecte","✗ Incorrect answer"); }
  // Réponse unique (choix unique, vrai/faux, texte à trou) : le clic valide et
  // affiche la rétroaction IMMÉDIATEMENT : aucun bouton « Valider » à toucher.
  quizPickOne = (oi)=>{
    if(this.state.qChecked) return;
    if(!this.quizUnlocked(this.state.activeId)){ this.backToModule(); this.goFirstUnread(); return; }
    const q=this.quizAffiche()[this.state.qIdx];
    const ok=this.quizCorrect(q,oi);
    this.setState({ qSel:oi, qChecked:true, qResults:this.noterResultat(ok) });
    this.direResultat(q,ok);
  };
  quizToggle = (oi)=>{ if(this.state.qChecked) return; this.setState(s=>{ const cur=Array.isArray(s.qSel)?s.qSel.slice():[]; const j=cur.indexOf(oi); if(j>=0) cur.splice(j,1); else cur.push(oi); return { qSel:cur }; }); };
  quizOrderReset = ()=>{ if(this.state.qChecked) return; this.setState({ qSel:[] }); };
  quizHasAnswer(q,sel){ if(q.type==="multi") return Array.isArray(sel)&&sel.length>0; if(q.type==="order") return Array.isArray(sel)&&sel.length===q.options.length; return sel!==null&&sel!==undefined; }
  quizCorrect(q,sel){
    if(q.type==="multi"){ const a=(sel||[]).slice().sort((x,y)=>x-y), b=(q.correct||[]).slice().sort((x,y)=>x-y); return a.length===b.length&&a.every((v,i)=>v===b[i]); }
    if(q.type==="order"){ const a=sel||[], b=q.correct||[]; return a.length===b.length&&a.every((v,i)=>v===b[i]); }
    return sel===q.correct;
  }
  quizCheck = ()=>{
    if(this.state.qChecked) return;
    if(!this.quizUnlocked(this.state.activeId)){ this.backToModule(); this.goFirstUnread(); return; }
    const q=this.quizAffiche()[this.state.qIdx];
    if(!this.quizHasAnswer(q,this.state.qSel)) return;
    const ok=this.quizCorrect(q,this.state.qSel);
    this.setState({ qChecked:true, qResults:this.noterResultat(ok) });
    this.direResultat(q,ok);
    window.scrollTo(0,0);
  };
  noterResultat(ok){ this._quizVu=this.state.activeId; const r=this.state.qResults.slice(); r[this.rangQuestion()]=ok; return r; }
  // ===== Retour du travailleur sur la QUALITÉ d'une question (site bêta) =====
  qbKey(){ return this.state.activeId + "-" + this.rangQuestion(); }
  quizFbUp = ()=>{
    const key=this.qbKey();
    if(this.state.qbFb[key] && this.state.qbFb[key].sent) return;
    const fb={...this.state.qbFb}; fb[key]={ vote:"up", sent:true };
    this.setState({ qbFb:fb, qbCommentKey:null });
    this.sendQuizFeedback("up","");
  };
  quizFbDown = ()=>{
    const key=this.qbKey();
    if(this.state.qbFb[key] && this.state.qbFb[key].sent) return;
    const fb={...this.state.qbFb}; fb[key]={ vote:"down", sent:false };
    this.state.qbComment="";
    this.setState({ qbFb:fb, qbCommentKey:key });
  };
  // Frappe du commentaire : mise à jour SANS re-render (le champ garde le focus).
  quizFbCommentInput = (e)=>{ this.state.qbComment = e.target.value; };
  quizFbSend = ()=>{
    const key=this.qbKey();
    const fb={...this.state.qbFb}; fb[key]={ vote:"down", sent:true };
    const comment=(this.state.qbComment||"").trim();
    this.setState({ qbFb:fb, qbCommentKey:null });
    this.sendQuizFeedback("down", comment);
  };
  sendQuizFeedback(vote, comment){
    if(!ATTEST_ENDPOINT) return;
    const S=this.state, mi=S.activeId, mod=this.MODULES[mi];
    const rang=this.rangQuestion(), q=this.quizFor(mi)[rang];
    if(!mod) return;
    const payload={ type:"feedback", vote:vote,
      question:"M"+mod.num+" Q"+(rang+1),
      module:mod.num+" · "+mod.title,
      questionText:(q&&q.text)||"",
      comment:comment||"",
      name:(S.name||"").trim(),
      langue:(S.lang==="en"?"English":"Français"),
      version:APP_VERSION,
      date:dateLocale() };
    if(!navigator.onLine){ obAjouter(payload); return; }
    envoyerRegistre(payload).then(d=>{ if(!d) obAjouter(payload); }, ()=>{ obAjouter(payload); });
  }
  /* Double toucher sur « Question suivante » : la nouvelle question arrive sous le doigt, et le
     second toucher choisissait une réponse à la place de l'opérateur. L'écran attend 0,5 s. */
  reposEcran(){
    if(!ROOT || !ROOT.classList) return;
    ROOT.classList.add("rb-repos");
    clearTimeout(this._reposT);
    this._reposT=setTimeout(()=>{ ROOT.classList.remove("rb-repos"); },500);
  }
  quizNext = ()=>{
    // Dernier verrou, celui qui compte : aucun résultat ne peut être écrit
    // pour un module dont les leçons ne sont pas lues. Protège le cas où
    // l'état change en plein quiz (identité effacée sur tablette partagée).
    if(!this.quizUnlocked(this.state.activeId)){ this.backToModule(); this.goFirstUnread(); return; }
    // Avis « à revoir » choisi mais non envoyé : on le capte quand même (sans commentaire).
    const fkey=this.qbKey(), f=this.state.qbFb[fkey];
    if(f && f.vote==="down" && !f.sent){
      const fb={...this.state.qbFb}; fb[fkey]={ vote:"down", sent:true }; this.state.qbFb=fb;
      this.sendQuizFeedback("down", (this.state.qbComment||"").trim());
    }
    this.reposEcran();
    const list=this.quizFor(this.state.activeId);
    const next=this.state.qIdx+1;
    if(next<list.length){ this.setState({ qIdx:next, qSel:null, qChecked:false, qbCommentKey:null, qbComment:"" }); window.scrollTo(0,0); return; }
    const correct=this.state.qResults.filter(Boolean).length;
    const pct=Math.round(correct/list.length*100);
    const passed=pct>=70;
    this._attRequest=(this._attRequest||0)+1;   // la réponse d'une ancienne attestation ne vaut pas pour ce résultat
    this.noterQuizRefait();   // une nouvelle attestation finale est permise
    this.sigStrokes=[]; this._sigSent=null;   // nouvel essai, nouvelle signature
    this.setState(s=>{
      const completed={...s.completed};
      if(passed) completed[s.activeId]={ score: Math.max(pct,(completed[s.activeId]&&completed[s.activeId].score)||0) };
      // Meilleur score TENTÉ (même sous 70 %) : sert à l'attestation par module.
      const attempts={...s.attempts}; attempts[s.activeId]=Math.max(pct,attempts[s.activeId]||0);
      // Module refait ici : il est à la personne qui tient l'appareil, plus au registre.
      const recus={...s.recus}; delete recus[s.activeId];
      // Nouvel écran de résultat : l'envoi d'attestation repart à zéro pour CE module.
      return { graded:true, lastScore:pct, lastPassed:passed, completed, attempts, recus, attSending:false, attDone:false, attQueued:false, attError:"" };
    }, ()=>{ this.persist(); this.progPushSoon(); });
    window.scrollTo(0,0);
  };
  goToNextModule = ()=>{
    const next=this.state.activeId+1;
    if(next<this.M().length){ ptEnter(next,'module'); this.sigStrokes=[]; this.setState({ view:"module", activeId:next, openKey:next+'-0', graded:false, qIdx:0, qSel:null, qChecked:false, qResults:[], attSending:false, attDone:false, attQueued:false, attError:"" }, ()=>this.defiler()); }
    else if(this.allDone()) this.ouvrirCert();
    else this.goHome();
  };

  renderVals(){
    const S=this.state, M=this.M();
    const total=M.length;
    const doneCount=M.filter((m,i)=>this.moduleDone(i)).length;
    const totalSections=M.reduce((a,m)=>a+m.sections.length,0);
    const ctaLabel = doneCount===0
      ? this.tr("Commencer", "Start")
      : (this.allDone() ? this.tr("Revoir", "Review") : this.tr("Continuer", "Continue"));

    const activeMod=S.activeId!=null?M[S.activeId]:null;
    const tocHomeMode=S.view==="home";
    const tocModuleMode=!tocHomeMode;
    let tocNowLabel=this.tr("SECTION EN COURS","CURRENT SECTION");
    let tocNowTitle=this.tr("Accueil","Home");
    if(S.view==="home" && S.home==="formation"){ tocNowLabel=this.tr("CHEMIN","PATH"); tocNowTitle=this.tr("Parcours de formation","Training path"); }
    else if(S.view==="home" && S.home==="savoir"){ tocNowLabel=this.tr("CHEMIN","PATH"); tocNowTitle=this.tr("Base de connaissances","Knowledge base"); }
    if(S.view==="module"&&activeMod){ tocNowLabel=this.tr("MODULE ","MODULE ")+activeMod.num+" · "+this.tr("LEÇON 1/","LESSON 1/")+activeMod.sections.length; tocNowTitle=activeMod.sections[0].title; }
    else if(S.view==="quiz"&&activeMod){ tocNowLabel=this.tr("MODULE ","MODULE ")+activeMod.num+" · QUIZ"; tocNowTitle=this.tr("Petit quiz","Short quiz"); }
    else if(S.view==="sim"){ tocNowLabel=this.tr("PRATIQUE","PRACTICE"); tocNowTitle=this.tr("Simulateur interactif","Interactive simulator"); }
    else if(S.view==="cert"){ tocNowLabel=this.tr("PROGRESSION","PROGRESS"); tocNowTitle=this.tr("Attestation","Certificate"); }
    else if(S.view==="suivi"){ tocNowLabel=this.tr("PROGRESSION","PROGRESS"); tocNowTitle=this.tr("Mon suivi","My progress"); }

    const base={
      isHome:S.view==="home", isModule:S.view==="module", isQuiz:S.view==="quiz", isCert:S.view==="cert", isSuivi:S.view==="suivi",
      // Accueil : trois ecrans possibles, le choix puis l'un des deux chemins.
      homeChoix:S.view==="home" && S.home!=="formation" && S.home!=="savoir",
      homeFormation:S.view==="home" && S.home==="formation",
      homeSavoir:S.view==="home" && S.home==="savoir",
      goHomeChoix:this.goHomeChoix, goFormation:this.goFormation, goSavoir:this.goSavoir,
      choixFormEtat:this.tr(doneCount+" / "+total+" modules validés", doneCount+" / "+total+" modules passed"),
      choixFormCta: doneCount===0 ? this.tr("Commencer la formation","Start the training")
                  : (this.allDone() ? this.tr("Revoir la formation","Review the training")
                                    : this.tr("Reprendre la formation","Continue the training")),
      totalModules:total, doneCount, totalSections,
      progressPct: Math.round(doneCount/total*100), passPct:70,
      // Barre de progression du parcours : verte une fois les 8 modules validés.
      progressBarBg: doneCount>=total ? "#2F7D48" : "#D92624",
      progressFg: doneCount>=total ? "#2F7D48" : "#666560",
      progressLabel: this.tr("Progression du parcours","Training progress"),
      progressDone: this.tr(doneCount+" / "+total+" modules validés", doneCount+" / "+total+" modules passed"),
      progressHint: this.tr("La progression augmente quand vous réussissez un quiz.",
                            "Progress increases when you pass a quiz."),
      finale:this.etatFinale(),
      manualUrl:this.manualBase(), raUrl:this.RA,
      goHome:this.goHome, startFirst:this.startFirst, scrollToSafety:this.scrollToSafety,
      openPath:()=>this.scrollHomeSection('path'), openPractice:()=>this.scrollHomeSection('practice'), openDocuments:()=>this.scrollHomeSection('documents'),
      openSearch:this.ouvrirRecherche,
      navHome:this.tr('Accueil','Home'),navModules:this.tr('Modules','Modules'),navPractice:this.tr('Pratique','Practice'),navSearch:this.tr('Rechercher','Search'),
      ctaLabel, tocHomeMode, tocModuleMode, tocNowLabel, tocNowTitle,
      // Accueil : barre de reprise quand la formation est commencée (façon page de cours)
      heroProg:{ show:doneCount>0, pct:Math.round(doneCount/total*100),
                 label:doneCount+"/"+total+" "+this.tr("modules validés","modules passed") }
    };

    /* La table des matieres ne liste que ce qui est reellement a l'ecran :
       les deux chemins depuis le choix, le detail une fois dedans. */
    let homeTocData;
    if(S.home==="formation"){
      homeTocData=[ ["path","01",this.tr("Parcours","Training path")] ];
    } else if(S.home==="savoir"){
      homeTocData=[
        ["equipment","01",this.tr("La machine","The machine")],
        ["machine3d","02",this.tr("La machine en 3D","The machine in 3D")],
        ["safety","03",this.tr("Sécurité","Safety")],
        ["practice","04",this.tr("Pratique","Practice")],
        ["documents","05",this.tr("Documents","Documents")]
      ];
    } else {
      homeTocData=[
        ["path","01",this.tr("Formation","Training")],
        ["equipment","02",this.tr("Base de connaissances","Knowledge base")]
      ];
    }
    base.homeToc=homeTocData.map((item,index)=>({
      key:item[0],num:item[1],title:item[2],activeClass:index===0?"is-current":"",ariaCurrent:index===0?"location":"false",
      open:()=>this.scrollHomeSection(item[0])
    }));

    base.moduleCards = M.map((m,i)=>{
      const done=this.moduleDone(i);
      const active=(S.activeId===i && (S.view==="module" || S.view==="quiz"));
      return {
        index:i, num:m.num, title:m.title, short:m.short, subtitle:m.subtitle, sectionCount:m.sections.length, pages:m.pages,
        // Accueil : « 5 leçons » tant qu'on n'a rien lu, puis « 3 / 5 leçons lues ».
        lessonsLabel: this.lessonsRead(i)
          ? this.tr(this.lessonsRead(i)+" / "+m.sections.length+" leçons lues", this.lessonsRead(i)+" / "+m.sections.length+" lessons read")
          : this.tr(m.sections.length+" leçons", m.sections.length+" lessons"),
        lessonsFg: (this.lessonsRead(i)>=m.sections.length) ? "#2F7D48" : "#666560",
        bar: done ? "#3E9C5A" : "#1D1E1B",
        statusLabel: done ? (this.tr("VALIDÉ ","PASSED ")+this.moduleScore(i)+"%") : this.tr("À FAIRE","TO DO"),
        statusBg: done ? "#2F7D48" : "#1D1E1B",
        statusFg: done ? "#FFFFFF" : "#FFFFFF",
        tocBg: active ? "#141413" : "#FFFFFF",
        tocFg: active ? "#FFFFFF" : "#1D1E1B",
        tocSubFg: active ? "#B8B7B2" : "#535252",
        tocBorder: active ? "#D92624" : "rgba(29,30,27,.14)",
        tocNumBg: done ? "#2F7D48" : (active ? "#D92624" : "#1D1E1B"),
        tocNumFg: "#FFFFFF",
        tocAriaCurrent:active?"page":"false",
        tocStatus:active?(S.view==="quiz"?"QUIZ":this.tr("LEÇON 1/","LESSON 1/")+m.sections.length):"",
        open: ()=>this.openModule(i)
      };
    });

    base.estops = [
      { where:this.tr("PANNEAU BASSE TENSION","LOW-VOLTAGE PANEL"), detail:this.tr("Immédiatement sous l'IHM à écran tactile","Directly below the touchscreen HMI") },
      { where:this.tr("TÉLÉCOMMANDE RADIO","RADIO REMOTE"), detail:this.tr("Au centre, en bas de la RRC","Center, bottom of the RRC") },
      { where:this.tr("CHÂSSIS DU RODBOT","RODBOT CHASSIS"), detail:this.tr("Coin inférieur avant droit","Lower front-right corner") },
      { where:this.tr("COMMANDES MANUELLES","MANUAL CONTROLS"), detail:this.tr("À l'arrière, près des leviers hydrauliques","At the rear, near the hydraulic levers") }
    ];

    const mod = S.activeId!=null ? M[S.activeId] : null;
    if(mod){
      const done=this.moduleDone(S.activeId);
      const modNum=Number(mod.num);
      const firstPage=mod.sections.length?mod.sections[0].page:1;
      // Verrou du quiz : compteur de lecture, barre et message d'aide.
      const nSec=mod.sections.length;
      const nLu=this.lessonsRead(S.activeId);
      const ouvert=this.quizUnlocked(S.activeId);
      const reste=Math.max(0, nSec-nLu);
      const lockMsg = this.tr(
        "Il reste "+reste+(reste>1?" leçons":" leçon")+" à lire. Touchez « J'ai lu cette leçon » au bas de la leçon.",
        reste+(reste>1?" lessons":" lesson")+" left to read. Tap \"I have read this lesson\" at the end of the lesson.");
      base.pratique=this.pratique();
      base.mod={
        num:mod.num, title:mod.title, intro:mod.subtitle, chapters:mod.chapters, pages:mod.pages,
        pdfHref:this.pdfAt(this.mp(firstPage)), openManual:()=>this.openManual(this.mp(firstPage)), sectionCount:nSec,
        quizLen:this.quizFor(S.activeId).length, done, score:this.moduleScore(S.activeId),
        readCount:nLu, readLeft:reste,
        readMs: fmtDuration(this.moduleReadMs(S.activeId)),
        readMsLabel: this.tr("Temps de lecture","Reading time"),
        estMs: fmtEnviron(this.moduleEstMs(S.activeId), S.lang==="en"),
        readLabel: this.tr(nLu+" / "+nSec+" leçons lues", nLu+" / "+nSec+" lessons read"),
        // Bloc « progression du module » de l'en-tête de la liste des leçons.
        progLabel: this.tr("Progression du module","Module progress"),
        doneLabel: this.tr(nLu+" / "+nSec+" leçons terminées", nLu+" / "+nSec+" lessons completed"),
        pctTxt: (nSec ? Math.round(nLu/nSec*100) : 0)+(S.lang==="en"?"%":" %"),
        parcouruLabel: this.tr("Temps parcouru :","Time spent:"),
        dureeLabel: this.tr("Durée estimée :","Estimated duration:"),
        readPct: nSec ? Math.round(nLu/nSec*100) : 0,
        // Barre verte dès que le quiz est ouvert : un module déjà réussi ne
        // doit pas afficher une barre rouge, qui se lirait comme un blocage.
        readBarBg: ouvert ? "#2F7D48" : "#D92624",
        readFg: (nLu>=nSec && nSec) ? "#2F7D48" : "#666560",
        quizOpen: ouvert, quizLocked: !ouvert, lockMsg,
        lockCta: this.tr("Lire les leçons","Read the lessons"),
        goRead: this.goFirstUnread,
        quizCta: done ? this.tr("Refaire le petit quiz","Retake the short quiz") : this.tr("Faire le petit quiz","Take the short quiz"),
        manualPages: this.manualPagesFor(S.activeId),
        manualCount: this.manualPagesFor(S.activeId).length,
        sections: mod.sections.map((sec,si)=>{
          const key=S.activeId+"-"+si;
          const open=S.openKey===key;
          const lu=this.lessonRead(S.activeId,si);
          const ENR_SRC = (this.state.lang==="en" && typeof ENRICH_EN!=="undefined") ? ENRICH_EN : (typeof ENRICH!=="undefined"?ENRICH:null);
          const enr = (ENR_SRC && ENR_SRC[key]) ? ENR_SRC[key] : {};
          const figDir = (this.state.lang==="en") ? "img/fig-en/" : "img/fig/";
          const figBlocks = (enr.figures||[]).map(f=>({ t:"img", src:figureFichier(figDir, f.page), cap:f.cap||"", page:f.page }));
          // Anti-doublon : quand l'enrichissement fournit de la prose/liste (version courte),
          // on retire la prose LONGUE de base mais on garde ses tableaux (specs) et avertissements.
          // On évite aussi d'afficher deux fois le même tableau.
          const enrBlocks = enr.blocks||[];
          const enrHasProse = enrBlocks.some(b=>b.t==="p"||b.t==="ul"||b.t==="steps");
          const baseHasSpecs = sec.blocks.some(b=>b.t==="specs");
          const baseKept = sec.blocks.filter(b=>(b.t==="p"||b.t==="ul"||b.t==="steps") ? !enrHasProse : true);
          const enrKept = enrBlocks.filter(b=> b.t==="specs" ? !baseHasSpecs : true);
          let allBlocks = baseKept.concat(enrKept).concat(figBlocks);
          // Le libellé promet « les images du manuel » : si la leçon n'a aucune figure,
          // on montre au moins l'image de sa page de manuel (cliquable pour l'agrandir).
          if(!allBlocks.some(b=>b.t==="img")){
            allBlocks = allBlocks.concat([{ t:"img", src:this.manualImg(this.mp(sec.page)), cap:this.tr("Page "+this.mp(sec.page)+" du manuel","Manual page "+this.mp(sec.page)), page:sec.page }]);
          }
          const hasDanger=allBlocks.some(b=>b.t==="warn"&&b.w==="danger");
          const guide=this.lessonGuide(S.activeId,si);
          const manualDetailOpen=S.manualDetailKey===key;
          return {
            index:si, ref:modNum+"."+(si+1), title:guide.title, topic:sec.title, page:this.mp(sec.page), pdfHref:this.pdfAt(this.mp(sec.page)), openPage:()=>this.openManual(this.mp(sec.page)),
            panelId:'rb-lesson-panel-'+key, expanded:open?'true':'false',
            position:this.tr('Leçon ','Lesson ')+(si+1)+' / '+mod.sections.length,
            hasPrevious:si>0,hasNext:si+1<mod.sections.length,isLast:si+1===mod.sections.length,
            previous:()=>this.openLesson(S.activeId,si-1),next:()=>this.openLesson(S.activeId,si+1),
            accent: hasDanger ? "#D92624" : "#1D1E1B",
            // Lecture de la leçon : pastille d'état + bouton « J'ai lu cette leçon ».
            isRead: lu, notRead: !lu,
            // Bloc « progression de la leçon » : temps écoulé, part faite, reste.
            key,
            readTime: fmtMmSs(this.lessonMs(S.activeId,si)),
            restTime: fmtMmSs(Math.max(0, this.lessonEstMs(S.activeId,si)-this.lessonMs(S.activeId,si))),
            estTime: fmtDuration(this.lessonEstMs(S.activeId,si)),
            readPct: this.lessonPct(S.activeId,si),
            readPctTxt: this.lessonPct(S.activeId,si)+(S.lang==="en"?"%":" %"),
            readBarBg: this.lessonPct(S.activeId,si)>=100 ? "#2F7D48" : "#D92624",
            progLabel: this.tr("Progression de la leçon","Lesson progress"),
            ecouleLabel: this.tr("écoulé","elapsed"),
            restLabel: this.tr("restantes","left"),
            estLabel: this.tr("Temps estimé :","Estimated time:"),
            markLabel: this.tr("Marquer comme lue","Mark as read"),
            markedLabel: this.tr("Leçon lue","Lesson read"),
            readHint: this.tr("Pour information. Marquez la leçon lue quand vous voulez.",
                              "For information only. Mark the lesson read whenever you want."),
            // Case « Marquer comme lue » : cochée en vert, sinon carré vide.
            readBg: lu ? "rgba(62,156,90,.15)" : "#FFFFFF",
            readFg: lu ? "#2F7D48" : "#535252",
            readBorder: lu ? "2px solid #2F7D48" : "2px solid rgba(29,30,27,.35)",
            checkDisplay: lu ? "block" : "none",
            markText: lu ? this.tr("Leçon lue","Lesson read") : this.tr("Marquer comme lue","Mark as read"),
            markFg: lu ? "#2F7D48" : "#D92624",
            markTitle: lu ? this.tr("Touchez pour retirer la marque de lecture","Tap to remove the read mark")
                          : this.tr("Touchez pour marquer cette leçon comme lue","Tap to mark this lesson as read"),
            expandedRead: lu ? "true" : "false",
            readSr: lu ? this.tr("Leçon lue","Lesson read") : this.tr("Leçon à lire","Lesson to read"),
            markRead: ()=>this.markLessonRead(key),
            toggleRead: ()=>this.toggleLessonRead(key),
            open, chevron: open?"rotate(180deg)":"rotate(0deg)", toggle:()=>this.toggleSection(key),
            manualDetailOpen, manualDetailClass:manualDetailOpen?"is-open":"", manualDetailExpanded:manualDetailOpen?"true":"false",
            toggleManualDetails:()=>this.toggleManualDetails(key,this.mp(sec.page)),
            guideItems:guide.items, guideStop:guide.stop, hasGuide:!!guide.stop,
            blocks: allBlocks.map(b=>{
              const o={ isP:b.t==="p", isUl:b.t==="ul", isSteps:b.t==="steps", isSpecs:b.t==="specs", isWarn:b.t==="warn", isImg:b.t==="img", isSub:b.t==="sub", text:b.text||"" };
              if(b.t==="p") o.lines=this.splitSentences(b.text);
              // Puces sur deux niveaux : un item peut être une chaîne, ou {text, sub:[...]}
              if(b.t==="ul") o.items=(b.items||[]).map(function(it){ return (typeof it==="string") ? { text:it, sub:[], hasSub:false } : { text:it.text||"", sub:it.sub||[], hasSub:!!(it.sub&&it.sub.length) }; });
              if(b.t==="steps") o.steps=b.items.map((tx,ix)=>({ n:ix+1, text:tx }));
              if(b.t==="specs") o.rows=b.rows.map(r=>({ k:r[0], v:r[1] }));
              // Une carte par niveau de danger : une ligne par règle (items), ou une seule (text).
              if(b.t==="warn") Object.assign(o, this.warnStyle(b.w), { lines:(b.items||[b.text]).map((text,ix)=>({ text, trait:ix?"1px solid rgba(29,30,27,.16)":"none", haut:ix?"8px":"0" })) });
              if(b.t==="img"){ o.src=b.src; o.cap=b.cap||""; o.imgPage=this.mp(b.page); o.imgHref=this.pdfAt(this.mp(b.page)); o.openPage=()=>this.openManual(this.mp(b.page)); }
              if(b.t==="links"){ o.isLinks=true; o.links=(b.items||[]).map(it=>({ label:it.label, page:this.mp(it.page), open:(()=>this.openManual(this.mp(it.page))) })); }
              return o;
            })
          };
        })
      };

      const LETTERS=["A","B","C","D","E","F"];
      const TYPEL={qcm:this.tr("Une réponse","One answer"),vf:this.tr("Vrai ou faux","True or false"),multi:this.tr("Plusieurs réponses","Several answers"),order:this.tr("Mettre dans l'ordre","Put in order"),cloze:this.tr("Mot manquant","Missing word")};
      base.quizActive=!S.graded;
      base.quizGraded=S.graded;
      const qlist=this.quizAffiche();
      const qi=Math.min(S.qIdx,qlist.length-1), q=qlist[qi]||qlist[0];
      const sel=S.qSel, checked=S.qChecked;
      const single=q.type==="qcm"||q.type==="vf"||q.type==="cloze", isMulti=q.type==="multi", isOrder=q.type==="order";
      const hasAns=this.quizHasAnswer(q,sel);
      base.quiz={
        num:qi+1, total:qlist.length, typeLabel:TYPEL[q.type]||"Question", text:q.text,
        isSingle:single, isMulti:isMulti, isOrder:isOrder, isCloze:q.type==="cloze", checked:checked, notChecked:!checked,
        showValidate:(isMulti||isOrder)&&!checked,   // bouton « Valider » seulement pour sélection multiple / remise en ordre
        showTapHint:single&&!checked,                 // « Touchez une réponse » pour les questions à réponse unique
        progressPct:Math.round(((qi+(checked?1:0))/qlist.length)*100),
        orderReset:this.quizOrderReset, hasAnswer:hasAns,
        options:q.options.map((o,oi)=>{
          const isSel=single?sel===oi:(Array.isArray(sel)&&sel.indexOf(oi)>=0);
          const orderPos=isOrder&&Array.isArray(sel)?sel.indexOf(oi):-1;
          let isCorrectOpt=false;
          if(single) isCorrectOpt=(oi===q.correct); else if(isMulti) isCorrectOpt=((q.correct||[]).indexOf(oi)>=0);
          const st=this.optStyle(checked,isSel,isCorrectOpt);
          const badge=isMulti?(isSel?"✓":""):(isOrder?(orderPos>=0?String(orderPos+1):"+"):LETTERS[oi]);
          return { text:o, badge:badge, choisi:isSel, pick:single?(()=>this.quizPickOne(oi)):(()=>this.quizToggle(oi)),
                   bg:st.bg, border:st.border, badgeBg:st.badgeBg, badgeFg:st.badgeFg, badgeBorder:st.badgeBorder, textColor:st.textColor };
        }),
        checkBg:hasAns?"#1D1E1B":"rgba(29,30,27,.12)", checkFg:hasAns?"#FAF9F5":"#5A5955", checkCursor:hasAns?"pointer":"not-allowed",
        check:this.quizCheck, next:this.quizNext,
        nextLabel:(qi+1<qlist.length)?this.tr("Question suivante →","Next question →"):this.tr("Voir mon résultat →","See my result →")
      };
      if(checked){
        const ok=this.quizCorrect(q,sel);
        base.quiz.fb={ ok:ok, label:this.quizVerdict(ok),
          bg:ok?"rgba(62,156,90,.1)":"rgba(217,38,36,.08)", bar:ok?"#2F7D48":"#D92624", fg:ok?"#286C3E":"#B71F1D",
          text:q.fb||"", answerText:this.quizAnswerText(q), page:this.pageQuiz(q), pageHref:this.pdfAt(this.pageQuiz(q)), hasPage:!!q.page, open:(()=>this.openManual(this.pageQuiz(q))) };
      } else { base.quiz.fb=null; }

      // ===== Vote qualité de la question (pouce haut / bas + commentaire) =====
      const fbKey=this.qbKey(), fbSt=S.qbFb[fbKey];
      const fbSent=!!(fbSt&&fbSt.sent), fbUp=!!(fbSt&&fbSt.vote==="up"), fbDown=!!(fbSt&&fbSt.vote==="down");
      base.quiz.rate={
        ask:!fbSent, thanks:fbSent,
        isUp:fbUp, isDown:fbDown,
        commenting:S.qbCommentKey===fbKey && !fbSent,
        upBg:fbUp?"#2F7D48":"#FFFFFF", upFg:fbUp?"#FFFFFF":"#535252", upBorder:fbUp?"#2F7D48":"rgba(29,30,27,.28)",
        downBg:fbDown?"#D92624":"#FFFFFF", downFg:fbDown?"#FFFFFF":"#535252", downBorder:fbDown?"#D92624":"rgba(29,30,27,.28)",
        voteUp:this.quizFbUp, voteDown:this.quizFbDown, commentInput:this.quizFbCommentInput, send:this.quizFbSend,
        label:this.tr("Cette question est-elle utile et claire ?","Is this question useful and clear?"),
        thanksMsg:this.tr("Merci ! Votre avis a été envoyé.","Thanks! Your feedback was sent."),
        commentPlaceholder:this.tr("Qu'est-ce qui ne va pas avec cette question ? (facultatif)","What's wrong with this question? (optional)"),
        importantMsg:this.tr("C'est important : vos commentaires aident à améliorer la qualité des questions.","This matters: your comments help improve the quality of the questions."),
        sendLabel:this.tr("Envoyer mon avis","Send my feedback")
      };

      const passed=S.lastPassed;
      const lastModule=S.activeId===M.length-1;
      const doneN=M.filter((m,i)=>this.moduleDone(i)).length;
      base.certHint = this.allDone() ? "" : this.tr(
        "Attestation finale : disponible quand les 8 modules sont validés ("+doneN+"/8).",
        "Final certificate: available once all 8 modules are passed ("+doneN+"/8).");
      base.certHintShow = !this.allDone();
      base.openCert = this.ouvrirCert;
      base.showCertCta = this.allDone();
      // Attestation PAR MODULE : offerte après CHAQUE quiz, réussi ou non (base.modAtt est construit plus bas).
      base.showModAtt = true;
      const ratees=this.questionsRatees();
      base.result={
        ratees, aRelire:ratees.length>0,
        relireTitre: passed ? this.tr("À relire quand même","Read again anyway") : this.tr("À relire avant de recommencer","Read again before you retry"),
        scorePct:S.lastScore,
        ringBg: passed?"rgba(62,156,90,.14)":"rgba(217,38,36,.1)",
        ringFg: passed?"#2F7D48":"#B71F1D",
        title: passed?this.tr("Module validé !","Module passed!"):this.tr("Pas tout à fait…","Not quite…"),
        message: passed
          ? this.tr("Enregistrez votre attestation ci-dessous, puis poursuivez.","Save your certificate below, then continue.")
          : this.tr("Il faut au moins 70 % pour valider. Relisez les leçons ci-dessous, puis recommencez.","You need at least 70% to pass. Read the lessons below again, then retake the quiz."),
        nextLabel: !passed?this.tr("Revoir le module","Review the module"):(this.allDone()?this.tr("Voir mon attestation","See my certificate"):(lastModule?this.tr("Retour au parcours","Back to the path"):this.tr("Module suivant","Next module"))),
        nextAction: this.attRemindWrap(!passed?this.backToModule:(this.allDone()?base.openCert:(lastModule?this.goHome:this.goToNextModule)))
      };
      base.pratique=this.pratique();
      base.retryQuiz=this.retryQuiz; base.backToModule=this.attRemindWrap(this.backToModule); base.startQuiz=this.startQuiz;
    }

    // ===== SIMULATEURS =====
    base.isSim = S.view==="sim";
    base.openSimRrc = ()=>this.openSim("rrc");
    base.openSimMast = ()=>this.openSim("mast");
    base.openSimModes = ()=>this.openSim("modes");
    base.simTabRrc = S.simTab==="rrc";
    base.simTabMast = S.simTab==="mast";
    base.simTabModes = S.simTab==="modes";
    const tabOn=["#FAF9F5","#1D1E1B"], tabOff=["rgba(255,255,255,.08)","#989898"];
    [["Rrc","rrc"],["Mast","mast"],["Modes","modes"]].forEach(([cap,id])=>{
      const on=S.simTab===id;
      base["tab"+cap+"Bg"]=on?tabOn[0]:tabOff[0];
      base["tab"+cap+"Fg"]=on?tabOn[1]:tabOff[1];
    });

    // RRC
    base.estopped = S.estopped;
    base.resetEstop = this.resetEstop;
    // Pastilles : zones tactiles transparentes. Rien n'est peint sur la photo.
    // L'anneau (centre vide) sort au survol et sur la commande choisie.
    // Les numéros restent cachés tant que l'opérateur ne les demande pas.
    base.rrcSpots = this.spots().map((sp,i)=>{
      var z = this.RRC_ZONES[i] || [4.5,10];
      var cls = (S.rrcSel===i ? "is-sel" : "");
      if(S.rrcNums) cls += (cls ? " " : "") + "is-num";
      return {
        n:i+1, x:sp.x, y:sp.y, w:z[0], h:z[1], name:sp.name, cls:cls,
        aria: (i+1)+". "+sp.name,
        pick:()=>this.pickSpot(i)
      };
    });
    base.pickNearest = this.pickNearest;
    base.rrcInfoOpen = S.rrcInfoOpen;
    // telephone : la feuille du bas remplace la fiche, on evite le doublon
    base.rrcCardCls = S.rrcInfoOpen ? "is-under-sheet" : "";
    base.closeRrcInfo = this.closeRrcInfo;
    base.toggleRrcNums = this.toggleRrcNums;
    base.rrcNumsCls = S.rrcNums ? "is-on" : "";
    base.rrcNumsLabel = S.rrcNums ? this.tr("Cacher les numéros","Hide the numbers")
                                  : this.tr("Voir les numéros","Show the numbers");
    const selSp = this.spots()[S.rrcSel] || this.spots()[0];
    base.rrcSelN = S.rrcSel+1;
    base.rrcSelName = selSp.name;
    base.rrcSelDesc = selSp.desc;
    base.rrcSelLines = this.splitSentences(selSp.desc);   // phrases courtes, une par ligne (fiche de la commande)
    base.rrcSelPage = this.mp(selSp.page);
    base.rrcSelHref = this.pdfAt(selSp.page);
    base.rrcSelOpen = ()=>this.openManual(this.mp(selSp.page));

    // MÂT
    base.slew=S.slew; base.hoist=S.hoist; base.ext=S.ext; base.tilt=S.tilt;
    base.extPct = Math.round(S.ext/110*100);
    base.setSlew=(e)=>this.setJoint("slew",e);
    base.setHoist=(e)=>this.setJoint("hoist",e);
    base.setExt=(e)=>this.setJoint("ext",e);
    base.setTilt=(e)=>this.setJoint("tilt",e);
    base.boomRot = 180 + S.hoist;
    base.outerLen = 60 + S.ext;
    base.wristX = 210 + S.ext;
    base.wristRot = -(180 + S.hoist);
    base.jawLRot = S.jawOpen ? -34 : -4;
    base.jawRRot = S.jawOpen ? 34 : 4;
    base.rodHeld = !S.jawOpen;
    base.rodDropped = S.jawOpen;
    base.toggleJaw = this.toggleJaw;
    base.jawBtnLabel = S.jawOpen ? "✊ FERMER le grappin (saisir la tige)" : "🖐 OUVRIR le grappin (bouton vert + bascule ≥ 1 s)";
    base.jawBtnBg = S.jawOpen ? "#2F7D48" : "#1D1E1B";
    base.jawBtnFg = S.jawOpen ? "#FFFFFF" : "#FFFFFF";
    base.mastReadout = "J2 "+S.hoist+"° · J3 "+base.extPct+"% · J6 "+S.tilt+"°";

    // MODES
    const curMode = this.simModesData().find(m=>m.id===S.simMode);
    base.simModes = this.simModesData().map(m=>{
      const on = m.id===S.simMode;
      return {
        name:m.name||m.id, tag:m.tag, on:on, pick:()=>this.pickMode(m.id),
        bg: on?"rgba(217,38,36,.06)":"#FFFFFF", fg: on?"#1D1E1B":"#535252",
        border: on?"#D92624":"rgba(29,30,27,.16)",
        tagFg: on?"#D92624":"#666560"
      };
    });
    base.simModeName = curMode.name||curMode.id;
    base.simModeDesc = curMode.desc;
    base.beaconState = curMode.beacon; // voyant ambre du simulateur : "on" | "blink" | "off"
    // Renvois vers le manuel (page exacte) sur l'accueil : chaque « P. XX » ouvre la visionneuse
    // a la bonne page (n = page remappee selon la langue).
    base.pgMat    = { n:this.mp(13), open:()=>this.openManual(this.mp(13)) };
    base.pgPortee = { n:this.mp(54.5), open:()=>this.openManual(this.mp(54.5)) };
    base.pgBeacon = { n:this.mp(20), open:()=>this.openManual(this.mp(20)) };
    base.pgVision = { n:this.mp(63), open:()=>this.openManual(this.mp(63)) };
    base.pgKlaxon = { n:this.mp(21), open:()=>this.openManual(this.mp(21)) };
    base.pgValves = { n:this.mp(50), open:()=>this.openManual(this.mp(50)) };
    base.klaxonOn = S.klaxon;
    // En LOCAL, les leviers font bouger toute la machine (OM p.50) : ne jamais laisser croire que l'hydraulique est coupée.
    const valve=(on)=>curMode.leviers ? this.tr("LEVIERS ACTIFS","LEVERS ACTIVE") : on ? this.tr("OUVERTE","OPEN") : this.tr("FERMÉE","CLOSED");
    const valveFg=(on)=>curMode.leviers ? "#B71F1D" : on ? "#2F7D48" : "#535252";
    base.valveTracks = valve(curMode.tracks);
    base.valveTracksFg = valveFg(curMode.tracks);
    base.valveMast = valve(curMode.mast);
    base.valveMastFg = valveFg(curMode.mast);

    // Pop-up de rappel d'attestation (écran de résultat du quiz)
    base.attRemind={
      open:!!S.attRemind,
      title:this.tr("Enregistrer votre attestation ?","Save your certificate?"),
      msg:this.tr("Sinon, votre résultat ne sera pas au registre.",
                  "Otherwise, your result won't be in the registry."),
      saveLabel:this.tr("Enregistrer","Save"),
      goLabel:this.tr("Continuer sans enregistrer","Continue without saving"),
      save:this.attRemindSave, go:this.attRemindGo
    };
    // Cadre de signature (obligatoire pour toute attestation)
    const figee=this.sigFigee();
    base.sig={ label:figee ? "SIGNATURE" : S.view==="cert" && S.attDone ? this.tr("SIGNATURE (SEULEMENT POUR LE PDF)","SIGNATURE (ONLY FOR THE PDF)")
                 : this.tr("SIGNATURE (OBLIGATOIRE)","SIGNATURE (REQUIRED)"),
               etat:figee ? "rb-sig-figee" : "",
               clearLabel:this.tr("Effacer","Clear"), clear:this.sigClear,
               clavier:SIGNATURE_CLAVIER, taper:this.sigTaper, taperLabel:"⌨️ "+this.sigTaperLabel() };
    base.traineeName=S.name; base.setName=this.setName;
    // Badge discret dans l'en-tête : distingue un NOM CONFIRMÉ (correspond à un
    // employé du registre, liaison sûre) d'un nom simplement tapé mais pas
    // encore vérifié (aucune suggestion touchée). La FORME du glyphe change en
    // plus de la couleur (accessibilité : jamais la couleur seule comme signal),
    // et un texte équivalent est présent pour les lecteurs d'écran.
    base.workerConfirmed = !!S.attEmpId;
    base.workerDotBg = S.attEmpId ? "#3E9C5A" : "#989898";
    base.workerDotGlyph = S.attEmpId ? "✓" : "○";
    base.workerBadgeTitle = S.attEmpId
      ? this.tr("Identité confirmée : employé actif du registre.","Confirmed identity: active employee in the registry.")
      : this.tr("Nom non vérifié. Touchez une suggestion du registre pour confirmer votre identité.","Unverified name. Tap a suggestion from the registry to confirm your identity.");
    // « Pas vous ? » : efface l'identité + la progression affichée sur cet appareil.
    base.showClearIdentity = !!S.name;
    base.clearIdentity = this.changerNom;
    base.clearIdentityLabel = this.tr("Pas vous ?","Not you?");
    base.nomFixe = this.nomFixe(); base.nomLibre = !base.nomFixe;
    base.nomLabel = this.tr("Votre nom","Your name");
    const nomLa=(S.name||"").trim();
    base.quiEst = !S.quiEst ? null : S.quiEst==="nom" ? {
      titre:this.tr("Vous n'êtes pas "+nomLa+" ?","You are not "+nomLa+"?"),
      texte:this.tr("Les modules à l'écran sont au nom de "+nomLa+".","The modules on screen are under the name "+nomLa+"."),
      moi:this.corrigerNom, moiLabel:this.tr("C'est moi : corriger mon nom","It's me: fix my name"),
      autre:this.clearIdentity, autreLabel:this.tr("Je suis une autre personne : repartir à zéro","I am someone else: start from zero"),
      annuler:this.garderIdentite, annulerLabel:this.tr("Annuler","Cancel")
    } : {
      titre:nomLa ? this.tr("Êtes-vous toujours "+nomLa+" ?","Are you still "+nomLa+"?")
                  : this.tr("Est-ce votre formation ?","Is this your training?"),
      texte:nomLa ? this.tr("Personne n'a touché la formation depuis plus de 30 minutes.","Nobody has touched the training for more than 30 minutes.")
                  : this.tr("Une formation est déjà commencée sur cet appareil.","A training session was already started on this device."),
      moi:this.garderIdentite, moiLabel:nomLa ? this.tr("Oui, c'est moi","Yes, it's me") : this.tr("Oui, je continue","Yes, continue"),
      autre:this.clearIdentity, autreLabel:nomLa ? this.tr("Non, je suis une autre personne","No, I am someone else") : this.tr("Non, repartir à zéro","No, start from zero"),
      annuler:null, annulerLabel:""
    };
    // Bannière discrète (6 s) confirmant une restauration de progression.
    base.progRestoredMsg = S.progRestoredMsg || "";
    base.showProgRestored = !!S.progRestoredMsg;
    base.apkNouvelle = S.view==="home" && !!S.apkNouvelle;
    base.apkNouvelleMsg = this.tr("Nouvelle version de l'application : ","New version of the app: ")+(S.apkNouvelle||"")+".";
    base.apkNouvelleUrl = APK_URL;
    base.nonGarde = S.nonGarde ? this.nonGardeMsg() : "";
    // ===== Attestation PAR MODULE : disponible sur l'écran de résultat du quiz ET sur la page du module =====
    if(S.activeId!=null && this.M()[S.activeId]){
      const am=this.M()[S.activeId];
      const tried=(S.attempts&&S.attempts[S.activeId]!=null)||this.moduleDone(S.activeId)||(S.view==="quiz"&&S.graded);
      const bestPct=Math.max(this.bestAttempt(S.activeId),(S.view==="quiz"&&S.graded)?(S.lastScore||0):0);
      base.modAtt={
        heading:this.tr("🎓 ATTESTATION DU MODULE","🎓 MODULE CERTIFICATE"),
        // Épuré : module et score sur une seule ligne, pas de paragraphe d'explication.
        moduleLabel:am.num+" · "+am.title+(tried?(" · "+bestPct+" %"):""),
        placeholder:this.tr("Votre nom","Your name"),
        hasTry:tried, noTry:!tried,
        noTryMsg:this.tr("Faites d'abord le quiz du module pour avoir un score à enregistrer.","Take the module quiz first to have a score to save."),
        sending:S.attSending, done:S.attDone, error:S.attError, hasError:!!S.attError,
        idle:!S.attSending && !S.attDone && tried,
        donePicto:S.attQueued ? "📥" : "✅",
        doneMsg:S.attQueued ? this.tr("Attestation gardée sur l'appareil.","Certificate kept on the device.")
                            : this.tr("Attestation du module enregistrée.","Module certificate saved."),
        linkedMsg:S.attQueued ? this.tr("Envoi automatique au retour du réseau.","Sent automatically when the network returns.")
                 : S.attLinked ? this.tr("Reliée à votre dossier employé.","Linked to your employee file.")
                               : this.tr("Reçue. Un gestionnaire la reliera à votre dossier.","Received. A manager will link it to your file."),
        // Affichée sous le bouton, donc AVANT l'envoi : elle dit ce que le bouton va faire.
        registryLine:this.tr("Ce bouton envoie votre résultat au registre de formation.","This button sends your result to the training registry."),
        send:this.submitModuleAttestation,
        btnLabel:S.attSending ? this.tr("Envoi en cours…","Sending…") : this.tr("Enregistrer mon attestation","Save my certificate")
      };
      base.modAttOnModulePage = S.view==="module";
    } else { base.modAtt=null; base.modAttOnModulePage=false; }
    // ===== Page « Mon suivi » : progression locale + attestations envoyées =====
    base.openSuivi=this.openSuivi;
    if(S.view==="suivi"){
      const rows=M.map((m,i)=>{
        const done=this.moduleDone(i);
        const att=(S.attempts&&S.attempts[i])!=null?S.attempts[i]:null;
        const best=Math.max(att||0, done?this.moduleScore(i):0);
        return {
          num:m.num, title:m.title,
          open:()=>this.openModule(i),
          statusLabel: done? ("✓ "+this.tr("Validé","Passed")+" · "+this.moduleScore(i)+" %")
                     : (att!=null? this.tr("Tentative : ","Attempt: ")+att+" %" : this.tr("À faire","To do")),
          statusFg: done? "#2F7D48" : (att!=null? "#8A6200" : "#666560"),
          barPct:best, barBg: done? "#2F7D48" : "#D92624"
        };
      });
      base.suivi={
        rows, doneN:doneCount, total,
        hasName:(S.name||"").trim().length>=2, noName:(S.name||"").trim().length<2,
        confirmed:!!S.attEmpId,
        histLoading:S.suiviHistState==="loading",
        histOffline:S.suiviHistState==="offline",
        histErr:S.suiviHistState==="err",
        histEmpty:S.suiviHistState==="ok" && (!S.suiviHist||!S.suiviHist.length),
        histOk:S.suiviHistState==="ok" && !!(S.suiviHist&&S.suiviHist.length),
        hist:(S.suiviHist||[]).map(h=>({ module:h.module, date:h.date, score:h.score })),
        refresh:()=>this.fetchSuiviHist(),
        showCert:this.allDone(),
        goCert:this.ouvrirCert
      };
    } else base.suivi=null;
    /* Bouton « Telecharger l'attestation (PDF) » de la vue attestation. */
    base.certPdf={
      heading:this.tr("📄 Emporter votre attestation","📄 Take your certificate with you"),
      help:this.tr("Le fichier PDF est créé sur votre appareil. Il marche sans réseau.",
                   "The PDF is built on your device. It works with no network."),
      btnLabel:this.tr("Télécharger l'attestation (PDF)","Download the certificate (PDF)"),
      download:this.downloadCertPdf,
      ok:!!S.pdfOk, hasError:!!S.pdfError, error:S.pdfError||"",
      okMsg:this.pdfOkMsg()
    };
    base.attest={
      sending:S.attSending, done:S.attDone, error:S.attError, hasError:!!S.attError,
      idle:!S.attSending && !S.attDone,
      doneMsg: S.attQueued ? this.tr("📥 Attestation gardée sur l'appareil.","📥 Certificate kept on the device.")
               : S.attDeja ? this.tr("✓ Déjà enregistrée le ","✓ Already saved on ")+this.jourDit(S.attDeja)+"."
                           : this.tr("✓ Attestation enregistrée au registre.","✓ Certificate saved to the registry."),
      linkedMsg: S.attQueued ? this.tr("Envoi automatique au retour du réseau.","Sent automatically when the network returns.")
               : S.attDeja ? this.tr("Rien d'autre à faire.","Nothing else to do.")
               : S.attLinked ? this.tr("Reliée à votre dossier employé.","Linked to your employee file.")
                             : this.tr("Reçue. Un gestionnaire la reliera à votre dossier.","Received. A manager will link it to your file."),
      send:this.submitAttestation,
      btnLabel: S.attSending ? this.tr("Envoi en cours…","Sending…") : this.tr("Enregistrer mon attestation","Save my certificate")
    };
    base.certDate=this.certQuand().quand.toLocaleDateString(S.lang==="en"?"en-CA":"fr-FR",{day:"numeric",month:"long",year:"numeric"});
    // ===== Visionneur intégré du manuel (fiable sur tout appareil) =====
    base.manual = S.mpage ? {
      page:S.mpage, total:this.manualTotal(), src:this.manualImg(S.mpage), pdfHref:this.pdfAt(S.mpage),
      prev:this.manualPrev, next:this.manualNext, close:this.closeManual,
      w:this._mPage.large ? this._mPage.large+"px" : "max(100%, 640px)", plus:()=>this.zoomManuel(1), moins:()=>this.zoomManuel(-1),
      hasPrev:S.mpage>1, hasNext:S.mpage<this.manualTotal(), noop:function(e){ if(e&&e.stopPropagation) e.stopPropagation(); }
    } : null;

    // ===== Galerie « L'équipement en photos » (accueil) + visionneuse d'image =====
    var self=this;
    base.equip = [
      { src:"img/eq-machine-real.png", pos:"50% 46%",
        tag:this.tr("LA VRAIE MACHINE","THE REAL MACHINE"),
        desc:this.tr("Le RodBot LP en atelier : mât robotisé rouge, bac à tiges et base sur chenilles, l'ensemble que vous piloterez.","The RodBot LP in the shop: red robotic arm, rod tub and tracked base, the machine you'll operate.") },
      { src:"img/telecommande-annotee.png", pos:"50% 50%",
        tag:this.tr("LA TÉLÉCOMMANDE","THE REMOTE"),
        desc:this.tr("Schéma complet de la radio-télécommande (RRC) : manettes JS1 à JS3, modes, arrêt d'urgence, klaxon, aimant, grappin. Cliquez pour agrandir.","Full diagram of the Radio Remote Control (RRC): JS1-JS3 joysticks, modes, e-Stop, horn, magnet, gripper. Click to enlarge.") },
      { src:"img/eq-hmi.png", pos:"50% 30%",
        tag:this.tr("L'IHM EMBARQUÉE","THE ON-BOARD HMI"),
        desc:this.tr("L'écran tactile du panneau : modes, diagnostics, alarmes et calibrage, détaillé au module 05.","The panel touchscreen: modes, diagnostics, alarms and calibration, detailed in module 05.") },
      { src:"img/eq-labeled.png", pos:"50% 42%",
        tag:this.tr("LE BAC À TIGES","THE ROD TUB"),
        desc:this.tr("Plateau amovible de 35 tiges, pattes de retenue latérales et fourreaux de fourches pour la manutention.","Removable 35-rod tub, side retention tabs and fork pockets for handling.") }
    ].map(function(x){ return { src:x.src, tag:x.tag, desc:x.desc, pos:x.pos, open:(function(s,c){ return function(){ self.openImg(s,c); }; })(x.src,x.tag) }; });

    // Analyse de risques : 4 pages présentées dans une section dédiée
    var raCap=this.tr("Analyse de risques","Risk assessment");
    var RA_SRC=["img/ra/p1.jpg","img/ra/p2.jpg","img/ra/p3.jpg","img/ra/p4.jpg"];
    base.raPages=RA_SRC.map(function(src,ix){ var n=ix+1; return { n:n, src:src, open:(function(sr,nn){ return function(){ self.openImg(sr,raCap+" : page "+nn+" / 4"); }; })(src,n) }; });

    base.imgView = S.imgView;
    // Fenêtre de confirmation avant le quiz : temps de lecture du module,
    // comparé au temps estimé, et geste explicite de l'opérateur.
    // Fenêtre de confirmation avant le quiz : ce que l'opérateur a fait, et
    // un geste explicite pour attester qu'il a lu avant de répondre.
    base.preQuiz = null;
    if(S.preQuiz && S.activeId!=null && M[S.activeId]){
      const pm=M[S.activeId], en=S.lang==="en";
      const lu=this.moduleReadMs(S.activeId), est=this.moduleEstMs(S.activeId);
      const pct=est>0 ? Math.min(100, Math.round(lu/est*100)) : 100;
      const nLu=this.lessonsRead(S.activeId), nTot=this.lessonsTotal(S.activeId);
      const toutLu=nTot>0 && nLu>=nTot;
      const court=est>0 && lu < est*0.5;
      // Trois états possibles, exclusifs : lecture expédiée, prêt, ou module
      // déjà réussi dont les leçons ne sont pas marquées sur cet appareil.
      const pret=toutLu && !court, deja=!toutLu;
      base.preQuiz={
        num:pm.num, titre:pm.title,
        heading:this.tr("Avant le quiz","Before the quiz"),
        fermer:this.tr("Fermer","Close"),
        readLabel:this.tr("Votre temps de lecture","Your reading time"),
        readMs:fmtDuration(lu),
        estSuffix:this.tr("sur "+fmtEnviron(est,false), "of "+fmtEnviron(est,true)),
        pct, pctTxt: pct + (en ? "%" : " %"),
        barBg: pct>=100 ? "#2F7D48" : (court ? "#D92624" : "#E8A33D"),
        lessonsCount: nLu+" / "+nTot,
        lessonsLabel:this.tr("leçons lues","lessons read"),
        estLabel:this.tr("Temps estimé","Estimated time"),
        estMs:fmtEnviron(est, en),
        statutLabel:this.tr("Lecture","Reading"),
        statutVal: toutLu ? this.tr("complétée","complete") : this.tr("à compléter","to complete"),
        statutFg: toutLu ? "#2F7D48" : "#8A6200",
        court, pret, deja,
        courtMsg:this.tr("Temps de lecture court. Reprenez les leçons si vous avez un doute.",
                         "Short reading time. Go back to the lessons if you are unsure."),
        pretTitre:this.tr("Toutes les leçons de ce module ont été lues","All lessons in this module have been read"),
        pretSous:this.tr("Vous êtes prêt à commencer le quiz.","You are ready to start the quiz."),
        dejaTitre:this.tr("Module déjà réussi","Module already passed"),
        dejaSous:this.tr("Vous pouvez refaire le quiz quand vous voulez.","You can retake the quiz whenever you want."),
        confirmMsg:this.tr("En continuant, vous confirmez avoir lu les leçons de ce module.",
                           "By continuing, you confirm you have read the lessons of this module."),
        relire:this.tr("Relire les leçons","Read the lessons again"),
        commencer:this.tr("J'ai lu toutes les leçons, commencer le quiz","I have read all lessons, start the quiz"),
        close:this.closePreQuiz, goRelire:this.preQuizRelire, go:this.confirmQuiz
      };
    }
    base.closeImg = this.closeImg;
    base.stopEvt = function(e){ if(e&&e.stopPropagation) e.stopPropagation(); };
    base.rrcAnnotOpen = function(){ self.openImg("img/telecommande-annotee.png", self.tr("Télécommande radio, schéma annoté complet","Radio remote, full annotated diagram")); };
    base.dirMapOpen = function(){ self.openImg("img/directions-manettes-2.webp", self.tr("Directions des manettes JS1-JS2-JS3 par mode (manuel p. 22)","Joystick directions JS1-JS2-JS3 by mode (manual p. 22)")); };

    // ===== Installation de l'app (PWA) =====
    var standalone=false;
    try { standalone = (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) || navigator.standalone===true; } catch(e){}
    base.showInstall = !standalone && !IS_NATIVE;
    base.installApp = this.installApp;
    base.showInstallHelp = S.showInstallHelp;
    /* Bannière d'installation, en haut de l'accueil. Disparaît quand l'app est
       installée (mode plein écran), dans l'APK, et si l'opérateur la ferme. */
    base.pwa = {
      montrer:base.showInstall && !S.pwaFermee,
      titre:this.tr("Installez l'app sur cet appareil","Install the app on this device"),
      texte:this.tr("Une icône sur l'écran d'accueil. La formation marche ensuite sans réseau.",
                    "An icon on the home screen. The training then works without network."),
      bouton:this.tr("Installer maintenant","Install now"),
      fermerTitre:this.tr("Masquer ce message","Hide this message"),
      installer:this.installApp, fermer:this.pwaFermer
    };
    /* Carte « App Android » (Documents) et fenêtre du code QR.
       Cachée dans l'application elle-même : on y est déjà. */
    base.apk = {
      montrer:!IS_NATIVE,
      ouvert:S.apkQr,
      url:APK_URL, pageUrl:APK_PAGE_URL, qr:APK_QR,
      titre:this.tr("App Android (APK)","Android app (APK)"),
      sousTitre:this.tr("TOUT HORS LIGNE · "+APK_TAILLE, "FULLY OFFLINE · "+APK_TAILLE.replace("Mo","MB")),
      resume:this.tr("Toute la formation dans une application. Rien à télécharger après.",
                     "The whole training in one app. Nothing to download afterwards."),
      btnDl:this.tr("Télécharger ↓","Download ↓"),
      btnQr:this.tr("Code QR","QR code"),
      // Libellé court : barre de navigation du haut, à côté de Rechercher.
      nav:this.tr("Android ↓","Android ↓"),
      navTitre:this.tr("Télécharger l'app Android (APK)","Download the Android app (APK)"),
      // Fenêtre
      fenetreTitre:this.tr("Installer l'app Android","Install the Android app"),
      fermer:this.tr("Fermer","Close"),
      quoiTitre:this.tr("C'est quoi un APK ?","What is an APK?"),
      quoi1:this.tr("Un APK est le fichier d'installation d'une application Android.",
                    "An APK is the install file of an Android app."),
      quoi2:this.tr("Celui-ci contient toute la formation : leçons, manuel, quiz, modèle 3D, attestations.",
                    "This one holds the whole training: lessons, manual, quizzes, 3D model, certificates."),
      quoi3:this.tr("Une fois installée, l'app marche sans réseau. Même sous terre.",
                    "Once installed, the app works without network. Even underground."),
      qrTitre:this.tr("Scanner avec la tablette","Scan with the tablet"),
      qrAlt:this.tr("Code QR vers le fichier d'installation Android","QR code to the Android install file"),
      qrAide:this.tr("Ouvrez l'appareil photo et visez le code. Le téléchargement part tout seul.",
                     "Open the camera and point at the code. The download starts by itself."),
      lienTitre:this.tr("Ou copier l'adresse","Or copy the address"),
      etapesTitre:this.tr("Les 4 étapes","The 4 steps"),
      etapes:[
        { n:"1", t:this.tr("Téléchargez le fichier sur la tablette ("+APK_TAILLE+").","Download the file on the tablet ("+APK_TAILLE.replace("Mo","MB")+").") },
        { n:"2", t:this.tr("Ouvrez le fichier. Android demande d'accepter les « sources inconnues ».","Open the file. Android asks you to allow \"unknown sources\".") },
        { n:"3", t:this.tr("Touchez « Installer ». L'icône RodBot LP apparaît.","Tap \"Install\". The RodBot LP icon appears.") },
        { n:"4", t:this.tr("Pour une mise à jour : réinstallez par-dessus. Rien à effacer.","To update: install over it. Nothing to erase.") }
      ],
      reseau:this.tr("⚠️ Le téléchargement demande du réseau. Faites-le avant de descendre.",
                     "⚠️ The download needs network. Do it before going underground."),
      // Cas vécu sur le terrain : Samsung bloque même quand Play Protect est éteint.
      blocTitre:this.tr("🛑 Si Android refuse d'installer","🛑 If Android refuses to install"),
      blocSamsung:this.tr("Samsung : le « Bloqueur automatique » bloque, même si Play Protect est éteint.",
                          "Samsung: the \"Auto Blocker\" blocks, even with Play Protect off."),
      blocChemin:this.tr("Paramètres → Sécurité et confidentialité → Bloqueur automatique.",
                         "Settings → Security and privacy → Auto Blocker."),
      blocEtapes:this.tr("Éteignez-le, installez l'app, puis rallumez-le.",
                         "Turn it off, install the app, then turn it back on."),
      blocAutres:this.tr("Autres marques : autorisez les « sources inconnues » pour votre navigateur.",
                         "Other brands: allow \"unknown sources\" for your browser."),
      ios:/iP(hone|ad|od)/.test(navigator.userAgent||""),
      iosNote:this.tr("ℹ️ Sur iPhone et iPad, ce fichier ne fonctionne pas. Utilisez « Installer l'app ».",
                      "ℹ️ On iPhone and iPad this file does not work. Use \"Install the app\"."),
      version:this.tr("Version "+APP_VERSION+" · signée · mise à jour à chaque changement du site",
                      "Version "+APP_VERSION+" · signed · rebuilt on every site change"),
      open:this.openApkQr, close:this.closeApkQr
    };
    // Carte « Hors ligne » (Documents) : l'opérateur voit quand il peut descendre sous terre.
    const dl=S.dl||{};
    const dlPret=!!dl.connu && !dl.sansSW && dl.total>0 && dl.prets>=dl.total;
    const dlEnCours=!!dl.connu && !!dl.enCours;
    const dlAFaire=!!dl.connu && !dl.sansSW && !dlPret && !dlEnCours;
    const dlPlein=dlAFaire && !!dl.plein;   // l'appareil a refusé l'écriture : plus de place
    let dlHors=false; try { dlHors=!navigator.onLine; } catch(e){}
    base.dl={
      web:!IS_NATIVE, natif:IS_NATIVE,
      pret:dlPret, enCours:dlEnCours,
      aFaire:!IS_NATIVE && dlAFaire && !dlHors,
      pct:dl.total ? Math.round(dl.prets/dl.total*100) : 0,
      count:dl.connu && !dl.sansSW && dl.total ? (dl.prets+" / "+dl.total) : "…",
      unite:this.tr("fichiers","files"),
      picto:(IS_NATIVE || dlPret) ? "✅" : dlEnCours ? "⏳" : (dl.sansSW || dlPlein) ? "⚠️" : "⬇️",
      bouton:dlPlein ? this.tr("Réessayer","Try again") : this.tr("Tout télécharger ↓","Download everything ↓"),
      couleur:(IS_NATIVE || dlPret) ? "#2F7D48" : dlEnCours ? "#E8A33A" : "#D92624",
      titre:IS_NATIVE ? this.tr("Tout est dans l'application","Everything is in the app")
           : dl.sansSW ? this.tr("Hors ligne indisponible ici","Offline not available here")
           : dlPret ? this.tr("Prêt pour le terrain","Ready for the field")
           : dlEnCours ? this.tr("Téléchargement en cours…","Downloading…")
           : !dl.connu ? this.tr("Vérification du contenu…","Checking content…")
           : dlPlein ? this.tr("Pas assez de place sur l'appareil","Not enough space on the device")
           : dlHors ? this.tr("Téléchargement incomplet","Download incomplete")
           : this.tr("Contenu à télécharger","Content to download"),
      detail:IS_NATIVE ? this.tr("Leçons, manuel, quiz, modèle 3D et simulateur : aucun réseau requis. Les attestations partent au retour du réseau.",
                                 "Lessons, manual, quizzes, 3D model and simulator: no network needed. Certificates are sent when the network returns.")
            : dl.sansSW ? this.tr("Ouvrez le site dans Chrome ou Safari, hors navigation privée, pour l'utiliser sans réseau.",
                                  "Open the site in Chrome or Safari, outside private browsing, to use it without network.")
            : dlPret ? this.tr("Leçons, manuel, PDF, modèle 3D et simulateur sont sur l'appareil. Vous pouvez descendre sous terre.",
                               "Lessons, manual, PDFs, 3D model and simulator are on the device. You can go underground.")
            : dlEnCours ? this.tr("Environ "+DL_TAILLE+", une seule fois. Le Wi-Fi est préférable. Gardez la page ouverte. Si le réseau coupe, le téléchargement reprend tout seul.",
                                  "About "+DL_TAILLE.replace("Mo","MB")+", once. Wi-Fi is best. Keep the page open. If the network drops, the download resumes by itself.")
            : dlPlein ? this.tr("La formation prend environ "+DL_TAILLE+". Effacez des photos, des vidéos ou des applications. "+(dlHors ? "Revenez ensuite avec du réseau." : "Touchez ensuite « Réessayer »."),
                                "The training takes about "+DL_TAILLE.replace("Mo","MB")+". Delete photos, videos or apps. "+(dlHors ? "Then come back with network." : "Then tap \"Try again\"."))
            : dlHors ? this.tr("Il manque des fichiers. Revenez avec du réseau : le téléchargement reprendra.",
                               "Some files are missing. Come back with network: the download will resume.")
            : this.tr("Téléchargez tout avant de descendre sous terre. Environ "+DL_TAILLE+", une seule fois. Le Wi-Fi est préférable.",
                      "Download everything before going underground. About "+DL_TAILLE.replace("Mo","MB")+", once. Wi-Fi is best."),
      relancer:this.dlRelancer
    };
    base.closeInstallHelp = this.closeInstallHelp;
    base.isIOS = /iP(hone|ad|od)/.test(navigator.userAgent||"");
    // Bascule de langue FR / EN (dans l'en-tête)
    base.lang = S.lang;
    base.setLangFr = ()=>this.setLang("fr");
    base.setLangEn = ()=>this.setLang("en");
    var _actS="background:#D92624;color:#FFFFFF;", _inS="background:transparent;color:#B8B7B2;";
    base.langFrStyle = (S.lang==="en") ? _inS : _actS;
    base.langEnStyle = (S.lang==="en") ? _actS : _inS;
    base.appVersion = APP_VERSION;
    base.appVersionDate = this.tr(APP_VERSION_DATE, "DEC 25, 2026");
    base.tourReplay = this.tourReplay;

    base.certModules=M.map((m,i)=>({ num:m.num, short:m.short, score:this.moduleScore(i) }));
    const scores=M.map((m,i)=>this.moduleScore(i));
    base.overallScore= scores.length?Math.round(scores.reduce((a,b)=>a+b,0)/scores.length):0;

    return base;
  }
}


/* ===== Données anglaises (EN) : générées par traduction, sélectionnées via this.state.lang ===== */
var MODULES_EN = [
  {
    num:"01", title:"Know the RodBot", short:"Overview", chapters:"Chapter 1", pages:"6-9",
    subtitle:"See the machine's job, parts and limits.",
    intro:"This module keeps the work cues that matter for the RodBot: control, power, limits and emergency stops.",
    sections:[
      { title:"What is the RodBot LP?", page:6, blocks:[
        {t:"p", text:"Remember: radio remote control (RRC) and power through the link cable from the drill."},
        {t:"ul", items:["Stay clear of the rod zone.","Confirm the link cable is connected and protected.","Know that the RodBot and drill emergency stops are linked."]} ]},
      { title:"The three arm control modes", page:6, blocks:[
        {t:"ul", items:[
          "DIRECT (\"manual by remote\") : each joint movement is activated individually with the joystick, like conventional heavy machinery.",
          "LINEAR : the rod moves in a straight line (X, Y or Z) with a single joystick movement; the system operates several hydraulic valves at once. The operator retains individual control of the wrist, rotation and tilt.",
          "PATH : the arm moves automatically between points recorded by the operator, following a computed path. It only avoids what the software knows."] } ]},
      { title:"Main components", page:7, blocks:[
        {t:"ul", items:["Telescoping arm on a pedestal","Gripper (jaws) with electromagnet","Removable rod tub","Tracks and stabilizer cylinders","24 V electrical panel with touch HMI","Radio remote control unit and storage compartment","Amber beacon"] } ]},
      { title:"Dimensions & rod handling", page:8, blocks:[
        {t:"specs", rows:[["Empty weight","5,800 lb"],["Weight with empty tub","6,500 lb"],["Length × width","116 × 60 in"],["Minimum height","90 in"],["Max load (general use)","308 lb"],["Max load (electromagnet)","120 lb"],["Rods","Ø 5 in × 6 ft"],["Tub capacity (\"basket\" in the quiz)","35 rods"],["Max vertical reach (from ground, vertical rod)","159 in"],["Top of the work area (figure)","180 in (5 m), and the rod sticks out above it"],["Max horizontal reach (from axis)","119 in"]] } ]},
      { title:"Power & carrier", page:8, blocks:[
        {t:"specs", rows:[["Electrical","120 V AC · 4.5 A max"],["Hydraulic","2,500-3,000 psi · 80 L/min"],["Pump required","Variable displacement, load sensing"],["Connection assembly","30 ft"],["Brakes","Spring-applied (SAHR), hydrostatic"],["Ground clearance","10 in"],["Max grade, empty tub","35° / 70 %"],["Max grade, full tub (\"bin\" in the quiz)","28° / 53 %"],["Max grade, handling","15° / 27 %"],["Max speed","2.8 km/h"]] },
        {t:"warn", w:"warn", text:"Maximum grades are calculated for the transport pose. Moving the arm out of this pose shifts the center of gravity and reduces stability."} ]}
    ],
    quiz:[
      { text:"How many rods can the RodBot basket hold?", options:["20","35","50"], correct:1 },
      { text:"What are the three mast control modes?", options:["DIRECT, LINEAR, TRAJECTORY","MANUAL, SEMI-AUTO, AUTO","LOCAL, REMOTE, STANDBY"], correct:0 },
      { text:"What is the maximum electromagnet lifting load?", options:["308 lb","120 lb","500 lb"], correct:1 },
      { text:"Where does the RodBot get its power?", options:["From an onboard diesel engine","From onboard batteries","From a wired connection to the drill (electrical + hydraulic)"], correct:2 }
    ]
  },
  {
    num:"02", title:"Work Safely", short:"Safety", chapters:"Chapter 2", pages:"10-12",
    subtitle:"Get ready, avoid hazards and find all four stops.",
    intro:"The list of instructions covers adding the radio remote and path planning. Only trained and authorized personnel may commission or operate this system.",
    sections:[
      { title:"Operating instructions", page:10, blocks:[
        {t:"ul", items:[
          "The manufacturer accepts no liability for improper use or arbitrary modifications to the equipment.",
          "The operator must have read and understood the manual and follow the recommended maintenance schedules.",
          "Operation, maintenance and repair are reserved for trained personnel who are aware of the hazards.",
          "Comply with general and local health and safety regulations."] } ]},
      { title:"The manual's pictograms", page:10, blocks:[]},
      { title:"Safe mindfulness practice", page:11, blocks:[
        {t:"ul", items:[
          "Only operate the system if you are trained, authorized, and in good physical and mental condition, never under the influence of alcohol or drugs.",
          "Read and understand all labels before use.",
          "Never remove guards and safety covers while the system is energized.",
          "It is the operator's responsibility to be aware of conditions and the presence of personnel in the work area.",
          "Only perform maintenance/repair if you are authorized and qualified; spare parts identical or equivalent to the original parts.",
          "Resolve all malfunctions before returning to service; do not operate the machine if an error is reported in the control system.",
          "Outdoors: do not operate the system during a thunderstorm or in high winds (above 65 km/h).",
          "Clean up oil spills or leaks before commissioning."] } ]},
      { title:"The four emergency stops", page:12, blocks:[
        {t:"p", text:"Four emergency stops immediately halt all movement. If the signal is linked to the parent drill, activating an emergency stop on either machine triggers the shutdown of both."},
        {t:"specs", rows:[["Low-voltage control panel","Just below the touch screen (HMI)"],["Radio remote","Center, bottom"],["RodBot chassis","Lower front right corner"],["Manual controls","At the rear, near the hydraulic levers"]] } ]}
    ],
    quiz:[
      { text:"Who is authorized to operate the RodBot?", options:["Any mine employee","Trained, authorized and fit personnel","Anyone accompanied by a supervisor"], correct:1 },
      { text:"How many emergency stops are on the machine?", options:["2","3","4"], correct:2 },
      { text:"In case of a high-pressure fluid injection injury?", options:["Apply a dressing and monitor","Contact emergency medical services immediately","Rinse with water and resume work"], correct:1 },
      { text:"At what wind speed is outdoor use prohibited?", options:["45 km/h","65 km/h","90 km/h"], correct:1 }
    ]
  },
  {
    num:"03", title:"Find the Controls", short:"Controls", chapters:"Chapters 3 to 5", pages:"13-16",
    subtitle:"Find J1-J6, LOCAL/REMOTE, SAFETY RESET and the valves.",
    intro:"Each arm actuator carries a reference number and name. The low-voltage control panel and the hydraulic isolation valves determine who controls the machine, and when nothing can move.",
    sections:[
      { title:"The arm segments (J1 : J6)", page:13, blocks:[
        {t:"specs", rows:[["J1 · SLEW","Turns the arm on its base"],["J2 · HOIST","Raises and lowers the arm"],["J3 · TELESCOPE","Extends and retracts the arm"],["J4 · WRIST","Raises and lowers the gripper"],["J5 · ROTATE","Turns the gripper"],["J6 · TILT","Tilts the gripper"],["GRIPPER (jaws)","Holds the rod"]] },
        {t:"p", text:"Example: the SLEW function corresponds to J1. These names are used everywhere, screens, diagnostics, calibration."} ]},
      { title:"LOCAL / REMOTE operator control switch", page:14, blocks:[
        {t:"p", text:"To use the radio remote, the panel's OPERATOR CONTROL switch must be in the REMOTE position."} ]},
      { title:"Safety reset button", page:15, blocks:[
        {t:"p", text:"It \"sets\" the safety circuit at system startup, or re-enables it after an emergency stop has been triggered and then reset."} ]},
      { title:"Main panel display (HMI)", page:15, blocks:[
        {t:"p", text:"The touchscreen displays control-system information; the operator can change certain settings from it. The screens are covered in detail in module 05."} ]},
      { title:"Hydraulic isolation valves", page:16, blocks:[
        {t:"p", text:"Two normally-closed activation/isolation valves are built into the connection manifold: one regulates flow to the tracks and cylinders, the other to all other elements. Their state depends on the MODE chosen by the operator, or on the safety system if it detects an error."} ]}
    ],
    quiz:[
      { text:"What does J1 correspond to?", options:["The TELESCOPE","The SLEW","The TILT"], correct:1 },
      { text:"The switch is in LOCAL mode. What does the radio remote do?", options:["It works normally","Its movement signals are ignored","It only controls the gripper"], correct:1 },
      { text:"What happens to the isolation valves in the event of a power loss?", options:["They stay in their last state","They open to bleed off pressure","They close, no more hydraulic operation"], correct:2 },
      { text:"What is the safety reset button for?", options:["To restart the HMI","To enable/re-enable the safety circuit","To clear the data logs"], correct:1 }
    ]
  },
  {
    num:"04", title:"Use the Radio Remote", short:"Remote", chapters:"Chapters 6 and 10", pages:"17-24 · 44",
    subtitle:"Find every control and change the battery safely.",
    intro:"The RRC is built to withstand impacts, dirt and water. Proportional, self-centering joysticks; the emergency stop works in series with those of the RodBot and the parent drill.",
    sections:[
      { title:"Physical key & interlock", page:18, blocks:[]},
      { title:"Turning the remote on / off", page:17, blocks:[
        {t:"ul", items:[
          "Prerequisite: panel switch set to REMOTE : otherwise no movement message is recognized.",
          "ON: ON button on the left side; the LED indicator at the bottom left of the screen turns green.",
          "OFF: press the remote's emergency stop, then reset it by turning the red mushroom head."] } ]},
      { title:"RRC emergency stop", page:18, blocks:[
        {t:"p", text:"The remote's e-Stop controls a relay wired in series with the other emergency stops of the RodBot and the parent drill. In REMOTE mode, one press stops both machines, the same effect as a wired e-Stop."} ]},
      { title:"Fast (Rabbit) / Slow (Turtle) modes", page:19, blocks:[
        {t:"p", text:"Applies a scaling factor to all joints in DIRECT, LINEAR and PATH modes. Rabbit = maximum speed defined in the valve settings; Turtle = each joint's speed reduced by 50 % : except the gripper."} ]},
      { title:"Tilt switch", page:19, blocks:[
        {t:"p", text:"If the remote is tilted or dropped (operator in difficulty), the RodBot goes into a safety stop: hydraulic power cut off, without triggering the wired drill's e-Stop. As soon as the RRC is returned to level, joysticks at neutral, the system automatically returns to standby."} ]},
      { title:"Amber beacon", page:20, blocks:[
        {t:"ul", items:["ON (steady) : REMOTE CONTROL mode active.","FLASHING : arm in PATH mode or machine tramming (CRAWL).","OFF : LOCAL mode."] } ]},
      { title:"Joysticks, buttons & switches", page:21, blocks:[
        {t:"ul", items:[
          "3 proportional joysticks (JS1, JS2, JS3) with return-to-center spring.",
          "Mode selection buttons: STANDBY, DIRECT, LINEAR / ON, JACKS and CRAWL.",
          "Yellow button: PATH activation. Green button: gripper activation.",
          "Electromagnet control, horn + beacon, Rabbit/Turtle, screen brightness, work lights, help.",
          "Emergency stop at center, bottom. Status and low-battery indicators."] } ]},
      { title:"Remote display", page:23, blocks:[
        {t:"p", text:"Non-touch screen: the keypad keys above correspond to the icons shown. The display adapts to the RodBot's state: system STATUS indicator, mode type, gripper and magnet state, battery, Slow/Fast mode, rack positions and path points. The yellow box marks the selected item."} ]},
      { title:"Battery: replacement & charging", page:44, blocks:[
        {t:"steps", items:[
          "Set the OPERATOR CONTROL selector to LOCAL.",
          "Turn the remote OFF (RRC e-Stop).",
          "Replace the battery.",
          "Turn the remote back ON.",
          "Check that the radio link icon is restored at the bottom of the monitor.",
          "Return the selector to the REMOTE position."] },
        {t:"p", text:"The storage box on the machine contains the charger: insert the battery and charging starts automatically."} ]}
    ],
    quiz:[
      { text:"What happens if the physical key is removed during operation?", options:["Nothing, the key is only for startup","The connection is broken and a stop is triggered","The machine switches to LOCAL mode"], correct:1 },
      { text:"Turtle (slow) mode reduces joint speed by…", options:["25 %","50 % : except the gripper","75 %, including the gripper"], correct:1 },
      { text:"The remote drops to the ground. What does the RodBot do?", options:["It continues its movement","It goes into a safety stop: hydraulics cut off","It triggers the wired drill's e-Stop"], correct:1 },
      { text:"The amber beacon is flashing. That means…", options:["LOCAL mode active","RRC low battery","Mast in TRAJECTORY or tramming in CRAWL"], correct:2 },
      { text:"To replace the battery without triggering an emergency stop, the first step is…", options:["Set the panel selector to LOCAL","Press the RRC e-Stop directly","Disconnect the connection cable"], correct:0 }
    ]
  },
  {
    num:"05", title:"Read the Screen and Alarms", short:"HMI & settings", chapters:"Chapters 7 to 9", pages:"25-43",
    subtitle:"Read colours, alarms and diagnostics.",
    intro:"The electrical panel's HMI provides access to system status, alarms and calibration settings. Some settings require administrator login and particular vigilance.",
    sections:[
      { title:"HMI home screen", page:25, blocks:[
        {t:"ul", items:[
          "Radio connection status: green = connected, red = not operational or not authorized.",
          "Top bar, current mode: ARM DIRECT, LINEAR, PATH, LOCAL, CRAWL, JACKS, STANDBY or FAULT.",
          "Status indicators: green = operational, red = de-energized or ERROR, yellow = loading or warning. Tap a circle for more information.",
          "PLC and PPU software versions displayed; Settings, Diagnostics, Alarms and RVIZ view buttons."] } ]},
      { title:"Alarms & clearing faults", page:27, blocks:[
        {t:"p", text:"The alarm table classifies entries as information, warnings and system faults. Typical causes: CAN network faults at startup, joints operated manually in remote mode… Resolved faults change to the Inactive state."} ]},
      { title:"Path View (3D model)", page:28, blocks:[
        {t:"p", text:"A real-time 3D model of the arm position and the obstacles modeled by the planning software. Useful after a collision, to confirm encoder readings and diagnose set points. Four views, tap to enlarge."} ]},
      { title:"Encoder calibration (zero point)", page:30, blocks:[
        {t:"p", text:"Required if an encoder is replaced or if it has slipped on its shaft: without a zero-point reset, the reported orientation is wrong."},
        {t:"steps", items:[
          "Turn on the machine and set the remote to DIRECT mode.",
          "Log in to the HMI with the administrator credentials (Appendix A).",
          "One joint at a time, bring it to its home position (defined stop: J1 counterclockwise, J2 fully up, J3 retracted, J4 fully down, J5 counterclockwise, J6 cylinder extended).",
          "Press the corresponding button on the HMI and check that the value goes to zero (1° or 359° acceptable)."] } ]},
      { title:"Slew rotation limits", page:32, blocks:[
        {t:"p", text:"Mechanical stops at ±165° (total travel 330°, 30° dead zone behind the machine, opposite the rod tub). The default software limits are 10° and 320°; adjustable on the calibration screen by tapping the value."} ]},
      { title:"Valve error bypass", page:32, blocks:[
        {t:"p", text:"Reserved for an experienced operator, in two scenarios only: a known non-critical fault (e.g. overheating) that absolutely must be overridden, or a fault on the valve block of the mode other than the one in use."} ]},
      { title:"Joystick curves & set-point limits", page:33, blocks:[
        {t:"p", text:"The curves (0 to 3) define actuator sensitivity relative to the joystick: more travel for precision, or a linear ramp in speed. Select the curve on the HMI and check that the icon lights up."},
        {t:"p", text:"The VALVE SET-POINT LIMITS reduce the maximum speed of each joint in DIRECT mode (both directions; gravity can create a difference). Useful range: 10 to 100 % : consult MEDATech for a different valve spool beyond that. A button restores the factory values."} ]},
      { title:"Joint tuning (PPU calibration)", page:35, blocks:[
        {t:"p", text:"If the arm becomes jerky in LINEAR/PATH despite correct encoder calibration: Threshold (minimum movement set point) and Dynamic (delays and speeds) calibration. Position each joint within ±2°/5 mm of the target pose in DIRECT mode, start from the HMI (yellow button → green), then hold the left joystick: the joint does 2 back-and-forth cycles (\"CALIBRATING\"). Releasing the joystick cancels."},
        {t:"p", text:"Then: red MEDATech USB stick in the PPU's blue cable (1 min), send the \"medatech_calibration\" folder to MEDATech service, reload the returned \"cal.7z\" file onto the stick, reinsert (1 min) and restart the PPU from the HMI."} ]},
      { title:"Diagnostics screens", page:41, blocks:[
        {t:"ul", items:["Encoder diagnostics.","Valve diagnostics.","Electrical system diagnostics."] } ]}
    ],
    quiz:[
      { text:"Before resuming operation after faults, you must…", options:["Clear only the active faults","Clear both active AND inactive faults","Restart the machine, nothing else"], correct:1 },
      { text:"A valve error bypass…", options:["Ignores ALL faults on that valve, reserved for non-critical cases","Only lasts 30 seconds","Is recommended at every fault"], correct:0 },
      { text:"What is the total slew travel between mechanical stops?", options:["360°","330° (±165°)","180°"], correct:1 },
      { text:"The mast is jerky in LINEAR mode despite calibrated encoders. What to do?", options:["A joint tuning (PPU calibration)","Replace the pump","Switch to Rabbit mode"], correct:0 },
      { text:"CRAWL mode valves show a fault during MAST mode…", options:["That's normal: they are outside their designated mode","Stop the machine immediately","The fault must be bypassed"], correct:0 }
    ]
  },
  {
    num:"06", title:"Start and Move", short:"Startup", chapters:"Chapters 11.1 to 11.5", pages:"45-54",
    subtitle:"Connect, start, choose a mode and travel by radio.",
    intro:"The RodBot has no onboard power source: everything passes through the 10 m connection cables to the drill. This module covers connecting, starting and tramming the machine.",
    sections:[
      { title:"Electrical connection & emergency stop", page:45, blocks:[
        {t:"p", text:"Two electrical connections in spiral wrap: a 24 V DC cable for the onboard electronics and an emergency stop cable linking the e-Stop circuits of the RodBot and the parent drill. A junction box (120 V AC → 24 V DC) mounts on the drill; connect to connectors 2 and 4 on the panel."} ]},
      { title:"Hydraulic connection", page:47, blocks:[
        {t:"p", text:"The connection hose assembly (10 m) connects the RodBot to the drill's pump: Pressure, Tank, Load Sensing (LS) and Case Drain. A bulkhead with quick couplers mounts on the drill or pump (2 bolts, 3/8 in)."} ]},
      { title:"Powering on, the sequence", page:49, blocks:[
        {t:"steps", items:[
          "Connect the RodBot to power (connection cable → parent drill box).",
          "Wait for the HMI screen to light up (~30 seconds).",
          "Check that the remote's e-Stop is released, then press the green start button.",
          "Follow the on-screen instructions to pair the RRC (press the green button again).",
          "Press the control panel's safety reset button.",
          "Wait for the startup sequence shown on the HMI to complete.",
          "In STANDBY mode, the system is ready: select a mode from the side buttons of the RRC."] } ]},
      { title:"The six operating modes", page:50, blocks:[
        {t:"specs", rows:[["STANDBY","Safety mode, no command processed; e-Stop, tilt and lights remain active"],["CRAWL","Tracks only"],["JACKS (stabilizers)","The 4 cylinders only"],["DIRECT","Individual arm joints"],["LINEAR","Gripper in straight X-Y-Z lines"],["PATH","Autonomous movement between recorded points"]] } ]},
      { title:"Manual control & levers", page:50, blocks:[
        {t:"p", text:"All functions can be operated with the valve levers, only with the selector in LOCAL. In REMOTE mode, an operated lever is detected as a valve error: protective stop, hydraulics cut off. To clear: switch to LOCAL + safety reset button."} ]},
      { title:"Tramming (CRAWL) & transport pose", page:51, blocks:[
        {t:"p", text:"You cannot switch to CRAWL mode if the gripper jaws are closed. Before any tramming, place the arm in the transport pose:"},
        {t:"ul", items:["Slew parallel to the chassis","Hoist lowered fully","Telescope retracted","Wrist pointing down","Gripper open"] },
        {t:"p", text:"Track speeds: Hi 2.8 km/h · Lo 1.5 km/h. To change: turn the manual bypass valve (0.55 in square) 90° : clockwise = Hi, counterclockwise = Lo."} ]},
      { title:"STANDBY mode", page:54.5, blocks:[
        {t:"p", text:"Allows the RRC to be paired without any command being processed. All safety functions (e-Stop, tilt) and the lights remain functional: a safe mode to start the remote before switching to the working modes."} ]}
    ],
    quiz:[
      { text:"What is the length of the connection cables to the drill?", options:["5 m","10 m","20 m"], correct:1 },
      { text:"How must the RodBot be installed relative to the operator?", options:["A barrier separates them, radio operation on either side","Side by side for better visibility","It doesn't matter, the radio reaches 100 m"], correct:0 },
      { text:"Can you switch to CRAWL mode with the gripper closed?", options:["Yes, without restriction","Yes, but at Lo speed only","No, it is impossible"], correct:2 },
      { text:"A manual lever is operated during REMOTE mode…", options:["The lever takes priority","Valve error → protective stop, hydraulics cut off","The movement adds to the radio command"], correct:1 },
      { text:"Tramming the machine must be done…", options:["By radio remote only","With the manual valves for more precision","Either by radio or levers, it doesn't matter"], correct:0 }
    ]
  },
  {
    num:"07", title:"Move the Rods", short:"Handling", chapters:"Chapters 11.6 and 11.7", pages:"54-66",
    subtitle:"Pick up a rod and use DIRECT, LINEAR or PATH.",
    intro:"The core of the job: moving rods between the tub and the drill. DIRECT or LINEAR at the operator's choice; PATH for automated movements, provided points and limits are set correctly.",
    sections:[
      { title:"Gripper (jaws) control", page:55, blocks:[
        {t:"p", text:"Two simultaneous actions are required on the RRC. CLOSE: green GRIPPER button + GRIPPER toggle down. OPEN: green GRIPPER button held + toggle held up for at least 1 second."} ]},
      { title:"Choosing between DIRECT and LINEAR", page:56, blocks:[
        {t:"p", text:"DIRECT: like a traditional crane, each actuator commanded independently (white labels on the face). LINEAR: the gripper follows straight lines, FORWARD/BACK, UP/DOWN, LEFT/RIGHT (slew) : orange labels; left joystick = up/down + left/right, right joystick = in/out. Wrist, rotation and tilt remain individually controllable."} ]},
      { title:"PATH set points", page:58, blocks:[
        {t:"p", text:"Access the configuration screen: hold the DIRECT or LINEAR button for 3 seconds. Select a point with the \"Path point\" switch, then \"Save/Select\" up to save (a check mark appears) or down to delete."},
        {t:"specs", rows:[["RACK POINT 1","Above the tub. Already set, adjustable"],["RACK POINT 2","Optional. Second rack, on the ground or away from the machine. Rod gripped at its center (± 5 cm), at least 30 cm above, parallel to the rack"],["STAGING (Staging Point)","Mandatory. Last point before the drill. Can serve as a stop if the drill has a rod presenter"],["DRILL (Drill Point)","Mandatory. Where the rod is handed to the drill"],["POINT 1, POINT 2","Optional. To go around an obstacle"]] },
        {t:"p", text:"Example sequence: RACK POINT → POINT 2 → POINT 1 → STAGING → DRILL."} ]},
      { title:"Upper & lower limits (anti-collision)", page:61, blocks:[
        {t:"p", text:"The planner automatically avoids: the RodBot itself, the drill (positioned from the DRILL point), the rod tub, the rear and the floor. The operator additionally defines two horizontal planes, roof/services and floor/ledge."},
        {t:"p", text:"Defining a plane: bring the gripper's center of gravity (empty, preferably) to the desired height, usually ~30 cm from the ground for the lower limit, then flip the switch up. Same procedure for the upper limit."} ]},
      { title:"No vision system!", page:63, blocks:[]},
      { title:"Operating in PATH mode", page:64, blocks:[
        {t:"p", text:"Prerequisites: DRILL, STAGING and UPPER/LOWER LIMITS defined. Hold the yellow PATH button + right joystick: right = toward the RACK POINT, left = toward the DRILL. Once the movement is started, the button can be released; holding the joystick continues the movement, releasing it stops the arm."},
        {t:"p", text:"Releasing the yellow button returns to the previous mode (LINEAR or DIRECT) : you can take over at any time, then reactivate PATH: a new path is computed."} ]},
      { title:"Loading the rod tub", page:65, blocks:[
        {t:"ul", items:[
          "The tub's fork sleeves engage the chassis profiles.",
          "The tub positions laterally between the two chassis retaining tabs.",
          "The tub is NOT bolted: it is held by these alignment and retaining devices."] } ]}
    ],
    quiz:[
      { text:"How do you open the gripper?", options:["Green button + toggle held up ≥ 1 s","A single press of the toggle","A quick double press of the green button"], correct:0 },
      { text:"Which points are mandatory to use TRAJECTORY mode?", options:["POINT 1 and POINT 2","DRILL, WAIT and the UPPER/LOWER LIMITS","Only BASKET 1"], correct:1 },
      { text:"Does the RodBot detect a person entering its work area?", options:["Yes, via cameras","Yes, via laser sensors","No, no vision system: barriers mandatory"], correct:2 },
      { text:"After tramming in CRAWL, the set points…", options:["Are all kept","Are all deleted except BASKET 1","Are converted to default points"], correct:1 },
      { text:"How is the rod basket secured to the chassis?", options:["Bolted at the four corners","By hydraulic clamps","Not bolted, sleeves and retaining tabs"], correct:2 }
    ]
  },
  {
    num:"08", title:"Maintain and Troubleshoot", short:"Maintenance", chapters:"Chapters 12 and 13, appendices", pages:"67-87",
    subtitle:"Check, lock out, clean, grease and transport.",
    intro:"Regular maintenance ensures safe, reliable operation. This section is for qualified personnel, and troubleshooting always starts with the simple causes.",
    sections:[
      { title:"Troubleshooting guide, common cases", page:67, blocks:[]},
      { title:"Golden rules before any maintenance", page:71, blocks:[]},
      { title:"Cleaning", page:71, blocks:[
        {t:"p", text:"The RodBot can and should be cleaned, but never a direct pressure-washer jet on the electrical components (rotary encoders, panel): the pressure damages their seals."} ]},
      { title:"Regular inspections", page:71, blocks:[
        {t:"specs", rows:[["Hoses, lines, cables (damage, leaks)","Daily"],["Test without rod, normal movements","Daily"],["Remote tilt switch (lesson 4.5)","Daily, at the start of every shift"],["Emergency stops functional","Weekly"],["Joint & slew-ring lubrication","Weekly"],["Track inspection","Weekly"],["Structures: deformation, weld cracks","Weekly"],["Track reducer oil level","500 h"],["Reducer oil change","2,000 h"],["Telescope wear pads","As needed"]] },
        {t:"p", text:"Immediately report any problem found to management and/or maintenance personnel."} ]},
      { title:"Fluids & grease points", page:72, blocks:[
        {t:"specs", rows:[["Hydraulic oil","ISO VG 46"],["Grease (mechanical joints)","EP2"],["Final drive reducer oil","SAE 80W90"]] },
        {t:"p", text:"10 grease points: 4 on the base slew ring, 4 on the rotation ring, 2 on the tilt cylinder. For the rings: grease, turn the joint about 30°, repeat across the full range."} ]},
      { title:"Telescope wear pads", page:73, blocks:[
        {t:"p", text:"Eight plastic pads guide the telescope slide; they wear and require adjustment to limit play. Procedure: arm horizontal above the tub, boom extended 3 in, machine de-energized. Loosen the locknuts, adjust pads 1-2 then 7-8 with about 1/8 in clearance (gauge 11 plate); pads 3-4 and 5-6 seated without tightening. Retighten the locknuts."} ]},
      { title:"Track maintenance", page:75, blocks:[
        {t:"p", text:"Tension: the track sag must measure 20 to 25 mm (straightedge + tape). Never more than 30 mm or excessive tension. Adjust via the valve behind the nameplate: inject grease to tighten, slowly unscrew to loosen."},
        {t:"specs", rows:[["New track","X = 22 mm"],["50 % wear","X = 15 mm"],["Replacement limit","X < 8 mm"]] } ]},
      { title:"Transport, anchoring, towing & lifting", page:76, blocks:[
        {t:"p", text:"Four ways to transport: tramming with the radio remote, ground towing, forklift/telehandler, low-bed trailer, always with the arm in the transport pose. 4 anchor points on the chassis (tie-down, towing, lifting) and 4 lifting points, 9/16 in, on the tub; fork passages on chassis and tub."} ]},
      { title:"The manual's appendices", page:80, blocks:[
        {t:"ul", items:[
          "A (p. 75) : HMI administrator login settings.",
          "B (p. 76) : PPU reset: power button 5 s, wait 60 s; otherwise contact MEDATech.",
          "C (p. 77) : Pairing the AUTEC remote and the receiver (START/STOP procedure).",
          "D (p. 79) : PPU software update: taiga.7z file on USB stick, wait 10 min, check the version on the HMI.",
          "E (p. 82) : Data logs: Wi-Fi \"MEDATech-Datalogger\", logger.local dashboard, UDP/CAN logs at 5-min intervals."] } ]}
    ],
    quiz:[
      { text:"Before any maintenance, including washing, you must…", options:["De-energize, disconnect and apply LOTO","Switch to STANDBY mode","Close the gripper"], correct:0 },
      { text:"The mast functions are abnormally slow. Likely cause?", options:["Worn pump","Turtle (slow) mode active","RRC low battery"], correct:1 },
      { text:"What is the correct track sag?", options:["5-10 mm","20-25 mm","40-50 mm"], correct:1 },
      { text:"After towing, you must…", options:["Drain the hydraulic oil","Reinstall the SAHR plugs, otherwise no brakes","Recalibrate the encoders"], correct:1 },
      { text:"Which hydraulic oil is approved?", options:["ISO VG 46","SAE 80W90","ATF Dexron III"], correct:0 }
    ]
  }
];

var ENRICH_EN = {"0-0":{"blocks":[{"t":"sub","text":"ℹ️ What the machine does"},{"t":"ul","items":["Loads and unloads drill rods **for you**.","Replaces manual rod handling: a leading cause of drill accidents.","Adapts to drills, rod racks and pallets."]},{"t":"sub","text":"👉 Travel and power"},{"t":"ul","items":["On **tracks**: repositions itself in the drift.","A **cable** to the drill supplies hydraulics and electricity.","Main control: the Radio Remote Control (**RRC**)."]},{"t":"sub","text":"📊 Numbers to remember"},{"t":"specs","rows":[["Rod diameter","5 in"],["Rod length","6 ft max"],["Rod tub","removable"]]},{"t":"warn","w":"note","text":"The cable also links the ##emergency stops## (e-Stop) of both machines: RodBot and drill."},{"t":"links","items":[{"label":"Main components","page":7},{"label":"Emergency stop locations","page":12},{"label":"Technical specifications","page":8}]}],"figures":[{"page":1,"cap":"The RodBot LP: robotic arm, gripper, rod tub and tracks (manual cover)."}]},"0-1":{"blocks":[{"t":"sub","text":"Three control modes"},{"t":"ul","items":[{"text":"**DIRECT** (on the screen: Direct Mode)","sub":["The joysticks move each arm joint, one by one.","Like conventional heavy machinery."]},{"text":"**LINEAR** (on the screen: Linear)","sub":["The rod or casing moves in a straight line: X, Y or Z. One joystick movement is enough.","The system operates several hydraulic valves at once.","The operator keeps control of the wrist, the rotation and the gripper tilt."]},{"text":"**PATH** (on the screen: Path; TRAJECTORY in the quiz)","sub":["The arm moves alone from a start pose to a user-defined final pose.","The RodBot computes the path, to save time.","It only avoids what the software knows (lesson 7.4)."]}]},{"t":"p","text":"Before you use **PATH** mode:"},{"t":"ul","items":["The operator defines and saves the destination points and waypoints.","To do this, move the arm in DIRECT or LINEAR.","Then yellow button and right joystick: the rod goes from point to point (lesson 7.6).","Details in sections 11.6.3 (LINEAR) and 11.6.4 (PATH)."]},{"t":"links","items":[{"label":"LINEAR mode details","page":57},{"label":"PATH mode settings","page":58},{"label":"Rabbit and Turtle modes","page":19}]}],"figures":[]},"0-2":{"blocks":[{"t":"p","text":"The illustration on **page 7** identifies the machine's main components."},{"t":"sub","text":"Arm and gripper"},{"t":"ul","items":["Arm (\"mast\" in the quiz)","Gripper","Pedestal"]},{"t":"sub","text":"Movement and stability"},{"t":"ul","items":["Tracks","Stabilizer cylinders"]},{"t":"sub","text":"Rods and storage"},{"t":"ul","items":["Rod tub","Storage compartment"]},{"t":"sub","text":"Control and signals"},{"t":"ul","items":["Remote control unit","24 V electrical panel","Beacon light"]},{"t":"links","items":[{"label":"Arm segments J1 to J6","page":13},{"label":"Low voltage control panel","page":14},{"label":"Hydraulic isolation valves","page":16}]}],"figures":[{"page":7,"cap":"Overview: main components of the RodBot LP (gripper, arm, pedestal, rod tub, tracks, stabilizer cylinders, 24 V electrical panel, beacon, remote control unit)."}]},"0-3":{"blocks":[{"t":"specs","rows":[["Empty weight","5,800 lb"],["Weight with empty tub","6,500 lb"],["Length","116 in"],["Width","60 in"],["Minimum height","90 in"]]},{"t":"specs","rows":[["Max. load, general-purpose lifting","308 lb"],["Max. load, rod lifting by electromagnet","120 lb"],["Rod diameter","5 in"],["Rod length","6 ft"],["Tub capacity (\"basket\" in the quiz)","35 rods"],["Max. vertical reach (vertical rod, from ground)","159 in"],["Max. horizontal reach (from centerline)","119 in"]]},{"t":"links","items":[{"label":"Carrier slopes and specs","page":9},{"label":"Loading the rod tub","page":65},{"label":"Lifting and anchor points","page":77}]}],"figures":[{"page":54.5,"cap":"Arm range of motion: 330° slew and reach, top and side views."}]},"0-4":{"blocks":[{"t":"specs","rows":[["Electrical supply","120 V AC"],["Maximum current draw","4.5 A"],["Hydraulic supply","From the pump (not included) via the link assembly (included)"],["Required pump type","Variable displacement with load sensing"],["Supply pressure range","2,500-3,000 psi"],["Maximum required flow","80 L/min"],["Hydraulic connections","Pressure (P), Tank (T), Case drain (T/Dr), Load sense (LS)"],["Link assembly length","30 ft"]]},{"t":"specs","rows":[["Ground clearance","10 in"],["Transmission","Open-circuit hydrostatic"],["Brakes","Spring-applied, hydrostatic"],["Max. travel grade, empty tub","35° / 70 %"],["Max. travel grade, full tub (\"bin\" in the quiz)","28° / 53 %"],["Max. grade, rod handling","15° / 27 %"],["Track length","71 in"],["Track gauge","46 in"],["Track width","12 in"],["Max. slow travel speed","2.8 km/h"],["Stabilizer stroke","10.5 in"]]},{"t":"links","items":[{"label":"Travel pose and stability","page":53},{"label":"System start-up","page":49},{"label":"Hydraulic isolation valves","page":16}]}],"figures":[]},"1-0":{"blocks":[{"t":"p","text":"This **safety** chapter covers two additions to the drill-rod handler:"},{"t":"ul","items":["The **radio remote**.","**Path planning**."]},{"t":"sub","text":"Operator requirements"},{"t":"ul","items":["The operator must have read and understood the **operating manual**.","The operator must follow the recommended maintenance schedules."]},{"t":"sub","text":"Trained personnel"},{"t":"ul","items":[{"text":"Only ##trained personnel## may operate, service and repair the **RodBot** (\"Rod Handler\" in the manual).","sub":["This personnel must know the equipment and its hazards.","Personnel must follow general and local safety and health rules."]}]},{"t":"warn","w":"note","text":"The manufacturer accepts no liability for ##improper use##. Nor for arbitrary modifications to the equipment."},{"t":"links","items":[{"label":"Mindful safe practice","page":11},{"label":"Emergency stop locations","page":12}]}],"figures":[]},"1-1":{"blocks":[{"t":"p","text":"The manual uses three pictograms. Here is what they mean:"},{"t":"warn","w":"danger","text":"**Life-threatening** situation: must be avoided at all costs."},{"t":"warn","w":"avert","text":"Information of **critical importance** for safety."},{"t":"warn","w":"warn","text":"Information to prevent any risk of **injury** and/or **equipment damage**."},{"t":"warn","w":"note","items":["Reading the manual is not enough: you must also ##stay cautious##.","Follow regional rules and the site's and company's safety rules."]},{"t":"links","items":[{"label":"Pre-use safety rules","page":11},{"label":"No vision system warning","page":63}]}],"figures":[{"page":10,"cap":"Manual safety pictograms: DANGER, WARNING and CAUTION."}]},"1-2":{"blocks":[{"t":"warn","w":"danger","items":["##Pressurized fluids##: a high-pressure oil leak can inject oil under the skin.","If injured, ##immediately contact emergency medical services##.","Or go to the closest hospital, or to a doctor familiar with this injury.","Risk of gangrene or severe allergic reactions."]},{"t":"sub","text":"👉 The walk-around, before you start"},{"t":"steps","items":["**People.** The operator must know who is in the work area, and what the conditions are.","**Hoses, lines and cables.** Look for damage and leaks. Clean up oil spills and leaks before startup.","**Guards.** Is everything in place? ##Never## remove guards and safety covers while the system is powered and running.","**Labels.** ##Always## read and understand them all.","**Alarms on the screen.** ##Do not operate## the machine if the control system reports an error or works poorly. Resolve all malfunctions before returning to service."]},{"t":"sub","text":"The operator"},{"t":"ul","items":["Only operate the robotic system after ##full training## and valid certification.","Be in good physical and mental condition.","##Never under the influence of alcohol or drugs##."]},{"t":"warn","w":"warn","text":"Outdoors: never in a thunderstorm, nor in winds above **65 km/h**."},{"t":"warn","w":"note","items":["##No maintenance or repair## without authorization or proper qualification.","First read and understand the manufacturer's safety instructions.","Also check local and mine-specific regulations.","Spare parts: only identical or equivalent to the original parts."]},{"t":"links","items":[{"label":"The four emergency stops","page":12},{"label":"Maintenance and inspections","page":71},{"label":"Troubleshooting guide","page":67}]}],"figures":[{"page":54.5,"cap":"In red, top and side views: the zone the arm can reach."}]},"1-3":{"blocks":[{"t":"p","text":"Pressing **just one** of these four buttons immediately stops all machine movement."},{"t":"warn","w":"warn","items":["The ##emergency stop## can be **coupled** to the drill. Then, a single button stops **both machines**.","Remote: its red button only works if the panel is set to **REMOTE**."]},{"t":"links","items":[{"label":"Safety reset button","page":15},{"label":"RRC emergency stop","page":18},{"label":"Tilt switch","page":19}]}],"figures":[{"page":18,"cap":"One of the four emergency stops: the remote's red button, bottom centre."}]},"2-0":{"blocks":[{"t":"p","text":"Each **arm** movement has a number, **J1** to **J6**, and a name. The quiz says \"mast\" for this arm."},{"t":"p","text":"The machine's screens use the same names."},{"t":"warn","w":"note","text":"On the drawing on page 13, HOIST is the arm's **shoulder**. The gripper is also called **J7**."},{"t":"links","items":[{"label":"J1 to J6 zero points","page":31},{"label":"Slew rotation limits","page":32},{"label":"Arm range of motion","page":54.5}]}],"figures":[{"page":13,"cap":"Diagram of the arm segments and function names"}]},"2-1":{"blocks":[{"t":"p","text":"The **OPERATOR CONTROL** switch is on the low-voltage control panel. It has two positions:"},{"t":"specs","rows":[["REMOTE","The radio remote drives the robotic system."],["LOCAL","Commands from the remote are ignored. The \"No Radio\" icon is displayed.\nThe manual levers still move the machine."]]},{"t":"warn","w":"warn","text":"To drive by radio remote, the switch ##MUST## be in **REMOTE**."},{"t":"sub","text":"Also on this panel"},{"t":"ul","items":["Main **screen** (HMI: Human-Machine Interface)","**Safety reset button**","##Emergency stop##"]},{"t":"sub","text":"Inside"},{"t":"ul","items":["**PPU**: Path Planning Unit","**Radio receiver**"]},{"t":"links","items":[{"label":"Activating the remote","page":17},{"label":"No Radio icon on HMI","page":15},{"label":"Amber beacon","page":20}]}],"figures":[{"page":14,"cap":"Inside view of the main control panel"}]},"2-2":{"blocks":[{"t":"p","text":"The **blue button** on the panel is the **SAFETY RESET** button. It activates (\"sets\") the robot's **safety circuit**."},{"t":"p","text":"Its French label reads RÉARMEMENT DE SÉCURITÉ."},{"t":"warn","w":"danger","items":["##Never reset before you find the cause of the stop.##","##Make sure the area is clear## before you press the blue button."]},{"t":"ul","items":["**At startup**: press this button to set the safety circuit.","**After an emergency stop**: release the red mushroom button, then press the blue button again."]},{"t":"links","items":[{"label":"System start-up","page":49},{"label":"E-stop locations","page":12},{"label":"Power-on troubleshooting","page":67}]}],"figures":[]},"2-3":{"blocks":[{"t":"p","text":"The **main panel touchscreen** (HMI, Human-Machine Interface) shows the RodBot control info."},{"t":"p","text":"The operator can change certain settings there."},{"t":"ul","items":["Indicator: operator control switch set to \"**LOCAL**\"","\"**No Radio**\" (radio transceiver not enabled) icon"]},{"t":"warn","w":"note","text":"See manual **section 7** for more on this screen."},{"t":"links","items":[{"label":"HMI home screen","page":25},{"label":"HMI mode indicators","page":26},{"label":"Alarms button","page":27}]}],"figures":[{"page":15,"cap":"Main panel screen: LOCAL mode indicator and No Radio icon"}]},"2-4":{"blocks":[{"t":"p","text":"**Two valves** open or cut the hydraulic oil. They are **normally closed**."},{"t":"specs","rows":[["Where","On the manifold where the link hoses connect"],["One valve","Flow to the tracks and cylinders"],["The other valve","Flow to all other elements"]]},{"t":"p","text":"The **MODE** chosen by the operator opens or closes them. So does the safety system, if it detects an error."},{"t":"warn","w":"warn","items":["On a **power loss**, both valves close.","##Any hydraulic operation then becomes impossible##.","A valve can be forced open by hand: turn it **counterclockwise**.","##The safety system can no longer close a forced valve##."]},{"t":"links","items":[{"label":"Required hydraulic supply","page":8},{"label":"Track Hi/Lo speeds","page":53}]}],"figures":[{"page":16,"cap":"Arm hydraulic enable/isolation valve (normally closed; closes on loss of electrical power)"}]},"3-0":{"blocks":[{"t":"p","text":"The **radio remote (RRC)** is designed for the RodBot."},{"t":"ul","items":["It withstands shock, dirt, moisture and water.","Its joysticks are **fully proportional**: the further you push, the faster it moves.","A spring returns the joysticks to zero."]},{"t":"warn","w":"warn","items":["A **key** is fitted at the top left. Without it, the remote does not turn on.","##Never remove it## while the machine is running: the radio link breaks and a **stop is triggered**."]},{"t":"links","items":[{"label":"Turning the RRC on and off","page":18},{"label":"Battery replacement","page":44},{"label":"Pairing a replacement remote","page":82}]}],"figures":[{"page":17,"cap":"Overview of the radio remote (RRC)"}]},"3-1":{"blocks":[{"t":"sub","text":"👉 Turn on"},{"t":"steps","items":["Press the green **COMMENCER** button (\"ON\" in the manual), on the left side of the remote.","Check that the LED, at the bottom left of the screen, turns **green**.","Follow the remote's screen: pressing **COMMENCER** again pairs it with the RodBot.","Set **OPERATOR CONTROL** (electrical panel) to **REMOTE**."]},{"t":"p","text":"In **LOCAL**, the remote also turns on. But the machine ignores its movement commands."},{"t":"sub","text":"👉 Turn off"},{"t":"steps","items":["Press the remote's ##emergency-stop## button.","To reset it, twist the **red mushroom head**."]},{"t":"warn","w":"warn","text":"This button also stops the **drill**. To keep the drill running, set the panel to **LOCAL** first."},{"t":"links","items":[{"label":"LOCAL / REMOTE switch","page":14},{"label":"RRC e-stop operation","page":18},{"label":"Battery replacement","page":44}]}],"figures":[{"page":18,"cap":"Green COMMENCER button (\"ON\" in the figure) and emergency-stop button of the remote"}]},"3-2":{"blocks":[{"t":"p","text":"With the remote on and **OPERATOR CONTROL** (panel) set to **REMOTE**:"},{"t":"ul","items":["This button stops the **RodBot** and the **parent drill**.","It has the same effect as a wired emergency stop.","It controls a **relay** on the RodBot, in series with the other emergency stops."]},{"t":"warn","w":"danger","items":["In **LOCAL** mode, radio communication is cut: this button ##does NOT work##.","##Never rely on it in LOCAL.## Use one of the three other emergency stops."]},{"t":"warn","w":"note","items":["To turn the remote off without shutting down the engine: panel to **LOCAL**, then press this button.","Useful to replace a weak battery or to save it."]},{"t":"links","items":[{"label":"The four emergency stops","page":12},{"label":"Safety reset button","page":15},{"label":"Tilt switch","page":19}]}],"figures":[{"page":18,"cap":"The remote's emergency stop button (annotated photo from the manual)."}]},"3-3":{"blocks":[{"t":"p","text":"A switch sets the speed: the **rabbit** or the **turtle**."},{"t":"specs","rows":[["Fast (Rabbit)","Maximum speed set in the Valve Setpoints menu (section 8.5)"],["Slow (Turtle)","Each joint's speed cut in half (50 %)"],["Exception","The gripper (jaws) is not slowed"]]},{"t":"p","text":"This choice works in DIRECT, LINEAR and PATH modes."},{"t":"links","items":[{"label":"Valve setpoint limit","page":34},{"label":"Joystick curves","page":33},{"label":"Remote control layout","page":21}]}],"figures":[{"page":19,"cap":"Fast (Rabbit)/Slow (Turtle) selector and directional hydraulic valve limit control"}]},"3-4":{"blocks":[{"t":"p","text":"The remote has a **tilt switch**. It detects an emergency: remote tilted or dropped."},{"t":"sub","text":"🛑 What happens"},{"t":"ul","items":["The RodBot enters a ##safety stop##: hydraulic power is cut.","The drill's wired emergency stop is ##NOT## triggered."]},{"t":"sub","text":"👉 To restart"},{"t":"steps","items":["Bring the remote back to a steady horizontal position.","Do not touch any joystick.","The system leaves the stop on its own and enters **STANDBY** mode."]},{"t":"warn","w":"warn","text":"**At the start of every shift**: check that this switch works."},{"t":"links","items":[{"label":"RRC e-stop","page":18},{"label":"Maintenance and inspections","page":71}]}],"figures":[]},"3-5":{"blocks":[{"t":"p","text":"An **amber beacon**, on top of the RodBot, shows who controls the machine."},{"t":"specs","rows":[["Steady on","Panel on REMOTE: the radio remote is in control"],["Off","Panel on LOCAL.\nThe manual levers still move the machine."],["Flashing","Arm in PATH mode, or machine moving in CRAWL mode"]]},{"t":"links","items":[{"label":"LOCAL / REMOTE switch","page":14},{"label":"CRAWL mode and setpoints","page":63.5},{"label":"Main components","page":7}]}],"figures":[{"page":20,"cap":"The amber beacon on top of the RodBot: on in REMOTE, flashing in PATH or while tramming."}]},"3-6":{"blocks":[{"t":"p","text":"The remote has three proportional joysticks: **JS1**, **JS2** and **JS3**."},{"t":"sub","text":"Mode buttons, on the sides"},{"t":"specs","rows":[["ATTENTE","STANDBY mode"],["DIRECT, LINÉAIRE","The two arm modes: DIRECT and LINEAR"],["DÉP. LENTE","CRAWL mode, for the tracks"],["STABS","JACKS (stabilizers) mode"],["COMMENCER","Green Start button"]]},{"t":"sub","text":"Switches and buttons in the centre"},{"t":"ul","items":["**AIMANT**: magnet switch","**AUX**: spare toggle, no function","**KLAXON** (horn) and **GYROPHARE** (beacon)","**PINCE** (green button): activates the gripper","**TRAJ** (yellow button): activates PATH mode","**Fast** (rabbit) / **Slow** (turtle) selector","Work lights","##Emergency stop##"]},{"t":"warn","w":"danger","items":["##The emergency stop cuts the magnet.## The rod falls if the gripper is open.","Close the gripper **before** you move the rod."]},{"t":"warn","w":"note","items":["Another **AIMANT** (magnet) switch is on the machine, above the link hoses.","It has two positions: **ARRÊT** (off) and **SOUS TENSION** (on).","The manual shows it in a photo. It does not say when to use it."]},{"t":"sub","text":"Around the screen"},{"t":"ul","items":["Status and low-battery indicators","Brightness adjustment and Help"]},{"t":"links","items":[{"label":"Rabbit and Turtle modes","page":19},{"label":"Arm DIRECT mode","page":56},{"label":"PATH operation","page":64},{"label":"Photo: AIMANT switch","page":49}]}],"figures":[{"page":22,"cap":"Layout of the JS1/JS2/JS3 joysticks, buttons and switches on the remote"},{"page":23,"cap":"Joystick tables: LINEAR, CRAWL and JACKS modes"}]},"3-7":{"blocks":[{"t":"p","text":"The remote's **HMI** is **NOT** a touchscreen."},{"t":"p","text":"The keypad keys above the screen match the icons displayed."},{"t":"p","text":"The display changes with the RodBot's state."},{"t":"p","text":"It provides the relevant information and control options."},{"t":"sub","text":"Position and path"},{"t":"ul","items":["Drill position and path points (from RACK POINT to drill)","**Rack Positions**"]},{"t":"sub","text":"System status"},{"t":"ul","items":["System **STATUS** indicator","Battery charge state indicator","**Gripper** state and **magnet** state"]},{"t":"sub","text":"Mode and selection"},{"t":"ul","items":["Operating mode type and mode indicator","**Slow** / **Fast** mode","The yellow box indicates the selected item"]},{"t":"sub","text":"👉 The remote has French labels: words to know"},{"t":"specs","rows":[["COMMENCER","Start"],["ATTENTE","Standby"],["DÉP. LENTE","Crawl"],["STABS","JACKS (stabilizers)"],["PINCE","Gripper"],["AIMANT","Magnet"],["ENR, SUPPRIMER","Save, delete"],["FOREUSE, PLATEAU","DRILL, RACK POINT"],["On the screen: Staging Point, Path","STAGING point, PATH mode (TRAJECTORY in the quiz)"]]},{"t":"links","items":[{"label":"RRC screen indicators","page":24},{"label":"HMI home screen","page":25},{"label":"Battery level display","page":44}]}],"figures":[{"page":24,"cap":"Typical remote screen, with status indicator labels"}]},"3-8":{"blocks":[{"t":"p","text":"The **battery level** is shown at the top left of the remote's screen. It also appears at the bottom of the panel screen."},{"t":"warn","w":"warn","text":"Dead battery or lost radio contact during work: the machine reacts as to an ##emergency stop##."},{"t":"sub","text":"👉 Change the battery without triggering the stop"},{"t":"steps","items":["Set **OPERATOR CONTROL** (panel) to **LOCAL**.","Turn the remote off with its emergency stop button.","Replace the battery.","Release the emergency stop by twisting it. Turn the remote back on: green **COMMENCER** button (\"ON\" in the manual).","Follow the remote's screen: pressing **COMMENCER** again pairs it with the RodBot.","Check that the radio link icon is back, at the bottom of the panel screen.","Return **OPERATOR CONTROL** to **REMOTE**."]},{"t":"sub","text":"Charge and store"},{"t":"p","text":"The box on the machine contains a **charger**. Insert the battery: charging starts on its own."},{"t":"links","items":[{"label":"Turning the RRC on and off","page":18},{"label":"LOCAL / REMOTE switch","page":14},{"label":"Low battery indicators","page":21}]}],"figures":[{"page":44,"cap":"Radio remote charger and storage box"}]},"4-0":{"blocks":[{"t":"p","text":"The buttons are on the left. Press one to open its page, press again to return to the menu."},{"t":"specs","rows":[["Settings","System settings: joystick curves (section 8.4) and setpoint limits (8.5)"],["Diagnostics","Component status: lesson 5.9"],["Alarms","Alarms and faults: lesson 5.2"],["Calibration","Administrator login required"],["Login","Sign in"],["Path View","The arm in 3D: lesson 5.3"]]},{"t":"sub","text":"What the colours mean"},{"t":"specs","rows":[["Remote: green","On and connected"],["Remote: red","Not operational or not authorized"],["Controller: green","Systems operational"],["Controller: yellow","Loading in progress or warning (not a fault)"],["Controller: red","System powered off or in FAULT"]]},{"t":"p","text":"Press a coloured circle to see the details."},{"t":"sub","text":"Other information"},{"t":"ul","items":["At the top: the active mode","On the right: the radio connection and signal strength","At the bottom: the **PLC** and **PPU** (Path Planning Unit) software versions"]},{"t":"warn","w":"note","items":["Reserved for the administrator: encoder calibration, joint tuning, valve bypass.","Access reserved for the technician: manual p.25."]},{"t":"links","items":[{"label":"Remote control screen","page":23},{"label":"Low voltage control panel","page":14},{"label":"Operating modes","page":50}]}],"figures":[{"page":25,"cap":"HMI home screen: top status bar and navigation buttons"}]},"4-1":{"blocks":[{"t":"p","text":"The \"**ALARMS**\" button opens a table. It helps find a breakdown or a safety risk."},{"t":"p","text":"Each message falls into one of these three categories:"},{"t":"ul","items":["System info","System warnings","System faults"]},{"t":"p","text":"A fault can come, for example, from:"},{"t":"ul","items":["the **CAN** network, at startup","a joint operated by hand while in remote mode"]},{"t":"sub","text":"👉 Clear a fault"},{"t":"steps","items":["Read the **STATE** column: a resolved fault shows Inactive.","Press the row of the fault.","Press \"Clear Fault\".","Change pages with the arrows at top right."]},{"t":"warn","w":"warn","text":"##Clear ALL faults, active AND inactive##, before you resume work."},{"t":"links","items":[{"label":"Troubleshooting guide","page":67},{"label":"Diagnostics screens","page":41},{"label":"Manual lever valve error","page":50}]}],"figures":[{"page":28,"cap":"Example of the ALARMS screen with the STATE column"}]},"4-2":{"blocks":[{"t":"p","text":"The **Path View** (TRAJECTORY view in the quiz) shows the arm in 3D, in real time. It also shows obstacles, but only those the software knows."},{"t":"p","text":"To open it: button at the bottom left of the HMI. Press one of the four views to enlarge it. Press again to go back."},{"t":"p","text":"It is useful to:"},{"t":"ul","items":["diagnose a problem after a collision","confirm encoder readings","diagnose a setpoint problem"]},{"t":"p","text":"When it plans a path, the software only knows and avoids:"},{"t":"ul","items":["the upper limit and the lower limit","the drill mast","the RodBot and its rod tub"]},{"t":"warn","w":"warn","items":["The software ##cannot model every object## in an underground mine.","An obstacle is not on the screen? Add setpoints to go around it."]},{"t":"links","items":[{"label":"PATH mode setup","page":58},{"label":"Upper and lower limits","page":62},{"label":"Setpoints and selectors","page":59}]}],"figures":[{"page":29,"cap":"Path View. Top: the four 3D views of the arm. Bottom: the objects it avoids (limits, drill mast, rod tub)."}]},"4-3":{"blocks":[{"t":"p","text":"Encoder calibration is required if an encoder is replaced."},{"t":"p","text":"Also if it has loosened and slipped on the shaft."},{"t":"p","text":"Bring the joint to its home position, then reset the \"zero point\"."},{"t":"p","text":"Without this reset, the encoder does not report the joint's exact orientation."},{"t":"steps","items":["Power on the machine and set the remote to **DIRECT** mode.","Log in to the HMI in administrator mode (technician only).","One joint at a time: move it to its indicated zero position.","Then press the corresponding HMI button.","Confirm the value changes as it moves, and goes to zero after pressing.","Check it returns to zero each time it reaches that stop."]},{"t":"specs","rows":[["J1: Slew","Counterclockwise mechanical stop"],["J2: Hoist","Maximum up position"],["J3: Telescope","Fully retracted"],["J4: Wrist","Maximum down position"],["J5: Rotate","Counterclockwise to the mechanical stop"],["J6: Tilt","Tilt cylinder fully extended to the mechanical stop"]]},{"t":"warn","w":"note","text":"Encoders are very precise: slight variations are acceptable (the value may show **1°** or **359°** instead of 0°)."},{"t":"links","items":[{"label":"Joint names J1 to J6","page":13},{"label":"Erratic arm troubleshooting","page":69},{"label":"PPU joint tuning","page":35}]}],"figures":[{"page":31,"cap":"Zero-point positions of joints J1 to J6"}]},"4-4":{"blocks":[{"t":"specs","rows":[["Mechanical stops","+/- 165° (total travel 330°)"],["Dead zone","30° directly behind the machine, on the side opposite the rod tub"],["Default software limits","10° and 320° (correspond to the mechanical stops)"]]},{"t":"p","text":"The software limits can restrict slew rotation further. They are on the Calibration screen."},{"t":"p","text":"To change them: press the number on screen, then enter the desired value."},{"t":"warn","w":"note","items":["The **OVERRIDE JOINT LIMITS** button allows travel all the way to the stops.","It resets as soon as the operator leaves the screen."]},{"t":"links","items":[{"label":"330 degree slew range","page":54},{"label":"Limited rotation troubleshooting","page":69}]}],"figures":[{"page":32,"cap":"Slew rotation limits and dead zone behind the machine"}]},"4-5":{"blocks":[{"t":"warn","w":"danger","items":["A bypassed valve: the system ignores ##ALL faults on that valve##.","This is dangerous if the fault is critical. Also if it was preventing a hazard to personnel or the machine."]},{"t":"p","text":"The bypass screen (Valve Error Overrides) appears when a valve is faulted."},{"t":"p","text":"##For experienced operators only##. Administrator login is required."},{"t":"sub","text":"⚠️ Allowed in two cases only"},{"t":"ul","items":["A known, non-critical fault (an overheat, for example), **and** the machine absolutely must keep running.","The fault is on the Crawl and Stabilizers block, **and** you keep using Arm mode. Or the reverse."]},{"t":"sub","text":"👉 How to do it"},{"t":"p","text":"Press the \"Fault Override\" box next to the faulted joint. Press again to remove it."},{"t":"links","items":[{"label":"Valve interlock note","page":41},{"label":"Hydraulic isolation valves","page":16},{"label":"Protection stop","page":50}]}],"figures":[{"page":33,"cap":"Valve fault bypass screen"}]},"4-6":{"blocks":[{"t":"p","text":"Two settings, under the HMI **System settings** button (Settings). Full procedure: manual p.33."},{"t":"sub","text":"Joystick curves"},{"t":"p","text":"They set the joystick sensitivity."},{"t":"specs","rows":[["0 (Linear)","Linear: the speed rises steadily"],["1","Most sensitive: the joint reacts fastest"],["2 and 3","Less sensitive, for finer control"]]},{"t":"sub","text":"Setpoint limits (Limit Valve Setpoint)"},{"t":"p","text":"Arm too fast in **DIRECT** mode? This screen lowers the maximum speed of each joint."},{"t":"specs","rows":[["Maximum","100 % (cannot be exceeded)"],["Recommended minimum","10 %"]]},{"t":"warn","w":"note","text":"For speeds above 100 % or below 10 %: consult **MEDATech** for a different valve spool."},{"t":"links","items":[{"label":"Rabbit and Turtle modes (50 percent)","page":19},{"label":"Proportional joysticks","page":17},{"label":"Slow functions troubleshooting","page":68}]}],"figures":[{"page":34,"cap":"Available joystick control curves (0 to 3)"},{"page":35,"cap":"Per-joint valve setpoint limits screen"}]},"4-7":{"blocks":[{"t":"p","text":"Arm jerky or hard to control in **LINEAR** or **PATH** mode?"},{"t":"p","text":"If encoder calibration is good, the joints need tuning (PPU calibration)."},{"t":"p","text":"Procedure reserved for the technician: manual p.35."},{"t":"warn","w":"warn","items":["During this tuning, the joints move ##without direct operator command##.","They do not sense their surroundings. Stay alert to avoid any collision.","Releasing the joystick stops the arm at any time."]},{"t":"p","text":"Each joint moves **both ways**. Allow enough space:"},{"t":"specs","rows":[["J1: Slew","25°"],["J2: Hoist","50°"],["J3: Telescope","140 mm"],["J4: Wrist","30°"],["J5: Rotate","20°"],["J6: Tilt","40°"]]},{"t":"warn","w":"note","text":"Not enough space? Move the machine or contact MEDATech."},{"t":"links","items":[{"label":"PPU reset procedure","page":81},{"label":"Encoder calibration","page":30},{"label":"Recalibration after pump change","page":47}]}],"figures":[{"page":36,"cap":"Tuning pose: current position brought to the arm's target position"},{"page":39,"cap":"RRC calibration screen: current selection and status indicator"}]},"4-8":{"blocks":[{"t":"p","text":"The **Diagnostics** show the status of the control system: components and network."},{"t":"p","text":"The Diagnostics button on the HOME screen opens the first of these three screens:"},{"t":"ul","items":["Encoder Diagnostics","Valve Diagnostics","Electrical System Diagnostics"]},{"t":"p","text":"These screens are for reading, not for adjusting. Only the arrows at top right are active."},{"t":"warn","w":"note","items":["A valve outside its mode shows a fault: ##this is normal##. Example: a CRAWL valve during ARM mode (MAST mode in the quiz).","Only worry if the fault happens **in its own mode**. Example: the SLEW valve during ARM mode."]},{"t":"links","items":[{"label":"Hydraulic isolation valves","page":16},{"label":"Troubleshooting guide","page":67},{"label":"ALARMS screen","page":27}]}],"figures":[{"page":41,"cap":"Bottom of the page: the encoder screen."},{"page":42,"cap":"Top: the valve screen. Bottom: the electrical system screen."}]},"5-0":{"blocks":[{"t":"warn","w":"danger","items":["A ##barrier## must separate the operator from the machine and the drill.","The operator drives by radio on one side of the barrier. The machine is on the other side.","The arm moves by itself, with no command given? Press the ##emergency stop## at once, then look for the cause."]},{"t":"p","text":"The RodBot has no onboard power."},{"t":"p","text":"Its electricity and oil come from outside, usually from the drill."},{"t":"p","text":"**10 m** link cables connect them. The RodBot can then position itself freely."},{"t":"specs","rows":[["24 V DC cable (onboard electronics)","P/N 279708"],["Emergency-stop cable (link to the parent drill circuit)","P/N 279729"],["Both cables","a single assembly in spiral wrap"],["At the RodBot panel","connectors 2 and 4"]]},{"t":"sub","text":"Junction box"},{"t":"ul","items":["It mounts on the parent drill.","It holds a 120 V AC to 24 V DC power supply. The emergency-stop cable also connects to it."]},{"t":"sub","text":"Wiring options"},{"t":"ul","items":["**To keep the two emergency-stop circuits independent**: install jumpers between 8-1 and 7-2, per the diagram.","**If the drill provides enough 24 V** (section 1.1.3): the 24 V DC supply can be omitted and the source connected to CONN1."]},{"t":"links","items":[{"label":"Power supply specifications","page":8},{"label":"E-stop locations","page":12},{"label":"Remote control battery","page":44}]}],"figures":[{"page":46,"cap":"Junction box: mounting and wiring diagram (connectors 2 and 4 of the RodBot panel)"}]},"5-1":{"blocks":[{"t":"p","text":"The pump that supplies the oil is not included with the RodBot."},{"t":"p","text":"It is usually an auxiliary pump mounted on the parent drill. Its requirements: section 1.1.3."},{"t":"sub","text":"The four hoses"},{"t":"ul","items":["Pressure","Tank","Load Sense","Case drain"]},{"t":"specs","rows":[["Hose assembly","P/N 278232, 10 m long"],["Quick-connect bulkhead","P/N 278240, held by two 3/8 in bolts"],["RodBot side","at the manifold block"]]},{"t":"warn","w":"warn","items":["Changing the pump may require a ##new calibration##.","The **PATH** and **LINEAR** modes depend on three settings: latency, ramp speed and maximum pressure.","They perform poorly after the change? Contact MEDATech Engineering."]},{"t":"links","items":[{"label":"Supply pump specifications","page":8},{"label":"Hydraulic isolation valves","page":16}]}],"figures":[{"page":49,"cap":"Link-hose assembly: pressure, tank, load sense, case drain"},{"page":48,"cap":"Connection bulkhead (two 3/8 in bolts) and RodBot manifold block"}]},"5-2":{"blocks":[{"t":"warn","w":"danger","items":["At startup, ##the system does not know if a rod is in the gripper##. Nor after a restart.","Look at the gripper first: a falling rod can kill."]},{"t":"steps","items":["Connect the RodBot to power via the link cable to the main drill's power box.","Wait for the HMI screen to light up (about **30 seconds**).","Make sure the remote's emergency stop is released.","Press the green start button (**COMMENCER**) to power up.","Follow the remote's screen: pressing that button again pairs it.","When the screens ask for it, make sure the area is clear. Then press the blue button on the panel: safety reset.","Wait for the sequence to finish. The HMI shows the status, then switches to **STANDBY** mode.","The system is ready: choose a mode with the remote's side buttons."]},{"t":"sub","text":"It does not start?"},{"t":"p","text":"One of these two conditions is needed:"},{"t":"ul","items":["**OPERATOR CONTROL** is set to **LOCAL**.","Or it is on **REMOTE** with the radio remote on, emergency stop not pressed in."]},{"t":"links","items":[{"label":"Safety reset button","page":15},{"label":"Turning the remote on","page":18},{"label":"Won't power on troubleshooting","page":67}]}],"figures":[{"page":22,"cap":"Remote: the green Start button is on the left side"}]},"5-3":{"blocks":[{"t":"p","text":"The mode is selected from the radio remote (diagram in section 6.7)."},{"t":"p","text":"Each mode restricts the accessible functions: this is a protection."},{"t":"p","text":"Only the active mode's commands are processed."},{"t":"specs","rows":[["STANDBY (or STARTUP)","safety mode: no command possible"],["CRAWL","control of the track drives only"],["JACKS","control of the four stabilizers only"],["DIRECT","control mode for the telescopic arm"],["LINEAR","second control mode for the telescopic arm"],["PATH","autonomous arm movement along predefined setpoints"]]},{"t":"links","items":[{"label":"Remote mode buttons","page":21},{"label":"STANDBY mode in detail","page":54.5},{"label":"PATH mode setup","page":58}]}],"figures":[{"page":51,"cap":"Operating mode selection from the radio remote"}]},"5-4":{"blocks":[{"t":"p","text":"The hydraulic valve levers can operate all functions by hand."},{"t":"p","text":"Condition: the **OPERATOR CONTROL** selector (panel) is on **LOCAL**."},{"t":"warn","w":"danger","items":["##Never to travel##: always move the machine by radio remote.","##Nobody under the load.## A rod can fall.","Keep the gripper **in sight** during the whole movement.","##Only one person at the controls.## Never one at the levers and another on the radio."]},{"t":"warn","w":"warn","items":["A lever moved while in **REMOTE** mode triggers a valve error.","The system enters a ##protective stop## and cuts hydraulic power."]},{"t":"sub","text":"👉 To clear a protective stop"},{"t":"steps","items":["Set the machine to **LOCAL** mode, on the low-voltage control panel.","Make sure the area is clear. Press the SAFETY RESET button. It restores the safety circuit and radio communication."]},{"t":"links","items":[{"label":"LOCAL / REMOTE selector","page":14},{"label":"Manual isolation valve override","page":16},{"label":"Track service levers","page":51}]}],"figures":[{"page":52,"cap":"\"Tracks and Cylinders\" valve block and manual levers (maintenance only)"}]},"5-5":{"blocks":[{"t":"warn","w":"danger","items":["##Never move the RodBot using the manual valves##: you could be struck or crushed.","Always move the machine by radio remote."]},{"t":"p","text":"To control the tracks, set the remote to **CRAWL** mode (DÉP. LENTE button)."},{"t":"p","text":"Impossible when the gripper jaws are closed."},{"t":"p","text":"The **horn** sounds when you switch between the arm and tramming, to warn nearby personnel."},{"t":"sub","text":"🕹️ Which joystick does what"},{"t":"ul","items":["**Left joystick (JS1)**: **left** track, forward or reverse.","**Right joystick (JS3)**: **right** track, forward or reverse.","**Center rocker (JS2)**: the whole machine, forward or reverse.","**Rotary knob on JS3**: turn left or right."]},{"t":"sub","text":"👉 Before moving the machine, set the arm like this"},{"t":"ul","items":["Slew: oriented parallel to the machine frame","Hoist: fully lowered","Telescope: retracted","Wrist: pointed down","Gripper: open"]},{"t":"warn","w":"danger","items":["##With the arm raised, the RodBot can catch the pipes and cables overhead.## They can fall on you.","Out of this pose, the machine is also less stable."]},{"t":"warn","w":"danger","items":["Before you move, inspect the path: personnel, obstacles, voids, unstable ground.","Never stand in front of or beside the machine.","Use a spotter if visibility is obstructed.","Keep the link cables clear of the path and the tracks. Do not drive over them.","##Always watch the slack in the hoses while tramming.## Pulled too tight, a hose can burst: high-pressure oil jet."]},{"t":"sub","text":"Change speed"},{"t":"p","text":"Turn the square head (0.55 in) of the manual bypass valve by 90°."},{"t":"specs","rows":[["Fast (Hi): 2.8 km/h max","clockwise"],["Slow (Lo): 1.5 km/h max","counterclockwise"]]},{"t":"warn","w":"note","items":["Levers on the \"Tracks and Cylinders\" block: for track maintenance only (section 13.6).","They ship disconnected, stored in the rear compartment."]},{"t":"links","items":[{"label":"Joystick table, Crawl mode","page":23},{"label":"Maximum slopes and speeds","page":9},{"label":"Transport arm posture","page":77},{"label":"Amber status light","page":20}]}],"figures":[{"page":53,"cap":"Transport pose of the arm to adopt before any move"},{"page":54,"cap":"Hi/Lo manual bypass valve (0.55 in square) of the track circuit"}]},"5-6":{"blocks":[{"t":"p","text":"**STANDBY** mode is used to pair the remote with the receiver, before work."},{"t":"p","text":"It is a safe mode: no movement command is processed."},{"t":"warn","w":"note","text":"The safety functions and lights ##stay active##: emergency stop, tilt switch and lights."},{"t":"links","items":[{"label":"Tilt switch","page":19},{"label":"Turning the remote on","page":18}]}],"figures":[{"page":54.5,"cap":"Arm range of motion: 6-degrees-of-freedom positioning system"}]},"6-0":{"blocks":[{"t":"warn","w":"danger","items":["##Never stand under the arm or the gripper.##","##Never handle a rod by hand while the RodBot is working.##","The magnet can crush a hand against steel."]},{"t":"sub","text":"The rod can fall"},{"t":"warn","w":"danger","items":["##The emergency stop cuts the magnet##: a rod held by the magnet alone falls.","So close the gripper on the rod before you move it.","##Watch both ends of the rod.## If one end hits the back (roof), the rod can leave the gripper and fall."]},{"t":"sub","text":"Above the arm"},{"t":"warn","w":"danger","items":["Watch for suspended items: electrical cables, water and air lines, ventilation ducts.","If the arm touches them: ##serious injury, death## or property damage."]},{"t":"sub","text":"👉 Close and open the gripper"},{"t":"p","text":"Do two actions **at the same time**:"},{"t":"specs","rows":[["Close on the rod","Green GRIPPER button (marked PINCE) + toggle down"],["Open and release the rod","Same green button + toggle up, for at least 1 second"]]},{"t":"warn","w":"warn","text":"The **green** button is a safety: keep it pressed throughout the operation. Otherwise, the command is ignored."},{"t":"links","items":[{"label":"Remote control layout","page":21},{"label":"Rod handling capacity","page":8},{"label":"Closed gripper blocks CRAWL mode","page":51}]}],"figures":[{"page":55,"cap":"Gripper control: green button and toggle operated at the same time"}]},"6-1":{"blocks":[{"t":"p","text":"**DIRECT** or **LINEAR**: your choice. For most operators, **LINEAR** is simpler."},{"t":"sub","text":"DIRECT: one joint at a time, or several"},{"t":"p","text":"Like a crane. **Blue** labels, white letters, on the remote."},{"t":"specs","rows":[["Left joystick","Slew and hoist"],["Left rotary knob","Jaw tilt"],["Right joystick","Telescope and wrist"],["Right rotary knob","Jaw rotation"]]},{"t":"sub","text":"LINEAR: the gripper and rod move in a straight line"},{"t":"p","text":"**Orange** labels on the remote. The system handles all motion."},{"t":"p","text":"##In LINEAR, push the left joystick: the rod goes down##. Pull it toward you: it goes up."},{"t":"specs","rows":[["Left joystick: Left / Right","Slews the arm on its base, as in DIRECT"],["Right joystick: In / Out","Left (IN), the rod comes toward the base, level.\nRight (OUT), it moves away."]]},{"t":"p","text":"Wrist, rotation and tilt can still be controlled separately, to position the rod."},{"t":"warn","w":"note","text":"The arm slews 330° between its fixed stops. The operator can set a shorter stop (\"soft stop\")."},{"t":"links","items":[{"label":"Joint names J1 to J6","page":13},{"label":"Rabbit and Turtle modes (50 percent)","page":19},{"label":"Joystick assignments","page":21}]}],"figures":[{"page":58,"cap":"LINEAR control (orange labels): left and right joystick assignment"},{"page":54.5,"cap":"Arm range of motion at 6 degrees of freedom"}]},"6-2":{"blocks":[{"t":"p","text":"**PATH** mode moves the arm through these points. It only avoids the obstacles the software knows (lesson 7.4)."},{"t":"p","text":"At minimum, it needs **DRILL**, **STAGING**, the **UPPER LIMIT** and the **LOWER LIMIT**."},{"t":"warn","w":"danger","items":["Has the machine moved? Check that the old settings are ##deleted## before you use PATH.","Delete: DRILL, STAGING, POINT 1, POINT 2 and both LIMITS. Otherwise: injury or damage."]},{"t":"sub","text":"👉 Set DRILL, then STAGING"},{"t":"steps","items":["Activate LINEAR or DIRECT. Hold that button for **3 seconds** to open the setup screen.","Grab a drill rod by its center (± 2 in / 5 cm).","Position it in the drill mast or the presenter.","With the point selector (**PTS AUTO**), highlight **DRILL** (green = active point).","Push the \"Save/Select\" switch (**ENR**) up. A checkmark appears.","In LINEAR, bring the arm about **2 feet** in.","Highlight **STAGING** and save it the same way."]},{"t":"p","text":"To **delete** a point: highlight it, then push this switch down."},{"t":"p","text":"Example order: RACK POINT → POINT 2 → POINT 1 → STAGING → DRILL."},{"t":"warn","w":"note","text":"The ATTENTE **button** on the remote is something else: it sets STANDBY mode."},{"t":"links","items":[{"label":"RRC path points display","page":24},{"label":"3D PATH view","page":28},{"label":"Rod positioning troubleshooting","page":69}]}],"figures":[{"page":59,"cap":"Path-point selectors and side view of an example automatic mode"},{"page":61,"cap":"Top view: adding a waypoint to route around an obstruction"}]},"6-3":{"blocks":[{"t":"p","text":"The Upper and Lower Limits are two horizontal planes, set by the operator."},{"t":"p","text":"They are **mandatory** for PATH mode. The arm and rod do not cross these planes."},{"t":"warn","w":"danger","items":["##The software sees neither the pipes nor the back (roof).## It only respects the two planes you set.","Place the upper plane **lower** than the pipes, the cables and the back."]},{"t":"sub","text":"What the software knows"},{"t":"ul","items":["The RodBot and its rod tub: already set.","The drill mast: it follows the **DRILL** point. Set this point again for each new setup.","The two planes: only where you place them."]},{"t":"sub","text":"👉 Set the lower limit, then the upper limit"},{"t":"steps","items":["Open the setup screen, as in lesson 7.3.","Empty the gripper (recommended).","Lower the center of the gripper to the lowest height allowed. Usually: **30 cm** (1 ft) off the floor.","With the point selector, highlight the **LOWER LIMIT**.","Push the **ENR** switch up to save.","Raise the gripper, but stay **below** the pipes and cables.","Highlight the **UPPER LIMIT**, then save."]},{"t":"warn","w":"note","items":["Rod in the gripper: the software assumes it is **1.8 m (6 ft)** long. It also assumes it is held by the center, within **5 cm (2 in)**.","It plans a path where no part of that rod crosses a plane."]},{"t":"links","items":[{"label":"Objects avoided by the planner","page":29},{"label":"Rod interference troubleshooting","page":69},{"label":"3D PATH view","page":28}]}],"figures":[{"page":61,"cap":"Preset exclusion zones (drill mast, RodBot) and the Upper and Lower Limit planes"},{"page":63,"cap":"Gripper center of gravity and upper/lower limit plane selectors"}]},"6-4":{"blocks":[{"t":"warn","w":"danger","items":["The RodBot has ##NO vision system##. It detects neither workers, nor vehicles, nor equipment.","##Nobody may be in the arm's work area.## Limit personnel traffic.","Set up barriers, boundaries or operating restrictions, per the mine's policies and procedures."]},{"t":"warn","w":"warn","text":"Unexpected movement in automatic mode: immediately press an ##emergency-stop button##, on the remote or on the machine."},{"t":"sub","text":"📍 PATH points and limits"},{"t":"ul","items":["**The machine moves in CRAWL**: the setpoints are deleted, except RACK POINT 1. Set the others again at the new location.","**The power is turned off**: the points and limits ##stay in memory##.","**New setup**: delete the old points, set the new ones, then ##repeat the tests##. Otherwise, the arm can follow an old point and hit someone.","**End of the task**: delete them yourself. Otherwise, the next operator may think they are right."]},{"t":"links","items":[{"label":"General safety guidelines","page":10},{"label":"Operator to machine barrier","page":45},{"label":"Amber status light","page":20}]}],"figures":[{"page":54.5,"cap":"In red: the arm work envelope. The RodBot detects nobody in it."}]},"6-5":{"blocks":[{"t":"warn","w":"danger","text":"##First, clear everyone out of the arm's work area##. The RodBot detects nobody (lesson 7.5)."},{"t":"steps","items":["Confirm all required path points and the upper and lower limits are set.","With the selector, choose the destination: DRILL or STAGING, and RACK POINT 1 or 2.","Hold the **yellow PATH** button (TRAJ) and move the **right joystick** (\"right lever\" in the quiz). RIGHT = RACK POINT (yellow label **MAG**). LEFT = DRILL (yellow label **FOREUSE**).","Once movement starts, release the yellow button. The arm continues while the joystick stays operated.","Releasing the joysticks immediately stops the arm."]},{"t":"ul","items":["Release the yellow button: the remote returns to the previous LINEAR or DIRECT mode.","You can take back manual control at any time.","To start again: yellow button + right joystick. The RodBot computes a new path.","The mode works only if the software finds a path clear of what it knows."]},{"t":"links","items":[{"label":"Turtle 50 percent speed","page":19},{"label":"RRC destination display","page":24},{"label":"PATH mode setup","page":58}]}],"figures":[{"page":65,"cap":"Yellow PATH button and right joystick: to the DRILL or the RACK POINT"}]},"6-6":{"blocks":[{"t":"steps","items":["Engage the tub's fork pockets into the frame profiles.","Position the tub between the two frame retaining tabs.","Confirm the tub is well aligned and properly held."]},{"t":"warn","w":"warn","items":["The tub is **not bolted or clamped**: only the frame's retainers hold it.","Check it before loading rods or moving the machine."]},{"t":"links","items":[{"label":"Tub lifting points","page":77},{"label":"Tub capacity: 35 rods","page":8},{"label":"Fork pockets","page":79}]}],"figures":[{"page":66,"cap":"Rod tub alignment: fork pockets and frame retaining tabs"}]},"7-0":{"blocks":[{"t":"p","text":"Start with the simple things: control mode, emergency stops, remote battery."},{"t":"p","text":"Then look at the hydraulics and the encoders."},{"t":"warn","w":"danger","text":"Before you press the blue button: ##find the cause and make sure the area is clear## (lesson 3.3)."},{"t":"specs","rows":[["The RodBot won't turn on","Panel on REMOTE and remote off: set LOCAL, then turn the remote on.\nEmergency stop pressed: reset it.\nThen, always: SAFETY RESET button on the panel."],["The remote won't turn on","Dead battery: charge it or replace it.\nKey missing: put it back."],["The RodBot stops when set to REMOTE","Remote emergency stop pressed: reset it, then follow manual p.63.\nRemote turned on after the selector: turn it on first.\nRemote tilted: hold it level."],["Nothing moves, remote on and panel on REMOTE","Press SAFETY RESET on the panel: it restores the safety circuit.\nOtherwise, see the list below this table."],["Arm slower than usual","Slow (Turtle) mode is active: switch to Fast (Rabbit)."],["PATH or LINEAR does not work","An encoder is faulted: look at the panel screen, then at its wiring."],["Base rotation too limited","The soft stops cut in too early: reset them (lesson 5.5).\nA 2 to 3° difference is normal."],["The rod touches the floor or the back (roof) in PATH","Set the UPPER LIMIT and the LOWER LIMIT again.\nCheck the encoders too."],["Rod misplaced at the drill","Set the DRILL point again.\nCheck the selected destination, then the encoders."],["The arm moves in unexpected ways","Press the emergency stop first.\nThen look for a damaged or loose encoder, and check the zero points.\nOtherwise, the arm needs recalibration (lesson 5.8)."]]},{"t":"sub","text":"The arm does not move, but everything seems ready: check"},{"t":"ul","items":["the error messages","power to the coil connector of the enable valve","the oil supply and the load-sense line","the tightness of the hoses on the drill","that the radio receiver is powered"]},{"t":"warn","w":"note","text":"Problem still there? Contact the MEDATech team. Email and phone: manual p.65."},{"t":"links","items":[{"label":"LOCAL / REMOTE selector","page":14},{"label":"Battery replacement","page":44},{"label":"Rabbit and Turtle modes","page":19}]}],"figures":[]},"7-1":{"blocks":[{"t":"warn","w":"danger","items":["##Before any maintenance, including washing: power off the RodBot.##","Disconnect the electrical supply.","Apply the ##lockout-tagout (LOTO)## procedure on all electrical systems."]},{"t":"warn","w":"warn","items":["Some devices store ##hydraulic energy## (e.g. cylinders with counterbalance valves).","It can remain even when powered off."]},{"t":"sub","text":"Who and how"},{"t":"ul","items":["Maintenance, troubleshooting and repairs: **qualified personnel** only.","Work with the HOIST joint (J2) horizontal or lower: less work at height.","If work at height is needed: follow safe practices and local requirements."]},{"t":"warn","w":"note","items":["This manual is not a detailed overhaul guide.","Another task to do? Contact MEDATech engineering services."]},{"t":"links","items":[{"label":"General safety guidelines","page":10},{"label":"E-stop locations","page":12},{"label":"Valves close on power loss","page":16}]}],"figures":[{"page":71,"cap":"The Maintenance chapter warnings: power off, supply disconnected, lockout-tagout (LOTO)."}]},"7-2":{"blocks":[{"t":"p","text":"Clean the RodBot, but ##never spray## the electrical components directly."},{"t":"ul","items":["This concerns the rotary encoders and the electrical panel.","Even water-resistant, their seals are fragile.","A direct pressure-washer jet can damage them."]},{"t":"warn","w":"warn","text":"Washing counts as maintenance: ##lock out and power off the equipment## before cleaning."},{"t":"links","items":[{"label":"Encoders and calibration","page":30},{"label":"24 V electrical panel","page":7}]}],"figures":[]},"7-3":{"blocks":[{"t":"p","text":"Regular inspections protect operators and catch costly failures early."},{"t":"p","text":"Report any problem immediately to management and/or maintenance personnel."},{"t":"specs","rows":[["Inspect hoses, hydraulic lines and electrical cables (damage/leaks)","Daily"],["Test the RodBot without a rod (movement as expected)","Daily"],["Confirm that all emergency stops are functional","Weekly"],["Lubricate the linkage pivot points and the slew rings","Weekly"],["Adjust the telescopic joint wear pads","As needed"],["Check the oil level of the track drive gearbox","Every 500 h"],["Drain and replace the track drive gearbox oil","Every 2,000 h"],["Inspect the tracks","Weekly"],["Inspect the mechanical structures (deformation, weld cracks)","Weekly"]]},{"t":"links","items":[{"label":"Track maintenance","page":75},{"label":"Grease points","page":73},{"label":"E-stop locations","page":12}]}],"figures":[]},"7-4":{"blocks":[{"t":"p","text":"Always use these fluids. Consult MEDATech **before** using any alternative."},{"t":"warn","w":"danger","text":"##Do not move the slew joints## while a technician is within the machine's working radius."},{"t":"sub","text":"Where to grease"},{"t":"ul","items":["4 points on the base slew ring","4 points on the rotation slew ring","2 points on the tilt cylinder"]},{"t":"sub","text":"👉 Grease a whole ring"},{"t":"steps","items":["Pump grease in through the grease fittings.","Turn the joint about 30 degrees.","Repeat over the full range of motion."]},{"t":"links","items":[{"label":"Hydraulic supply specs","page":8},{"label":"Inspection schedule","page":72}]}],"figures":[{"page":73,"cap":"Grease points on the slew rings (grease fittings circled in green)"}]},"7-5":{"blocks":[{"t":"p","text":"The telescope slide runs on eight plastic pads (pucks)."},{"t":"p","text":"These pads wear over time: the arm gets loose."},{"t":"p","text":"Adjusting or replacing them: **technician intervention.** See manual p.69-70."},{"t":"warn","w":"note","items":["The telescope sticks or makes loud noises? **Call the technician.**","They loosen pads 3 to 6, grease the rails and check the stops.","The bolt head touches the jam nut? The pad must be replaced."]},{"t":"links","items":[{"label":"Telescope joint","page":13},{"label":"As-needed adjustment schedule","page":72}]}],"figures":[{"page":74,"cap":"Telescope wear pads and location of the adjustment screws"},{"page":75,"cap":"Closure plate assembly (item 1), thrust plate (item 2) and pad (item 3)"}]},"7-6":{"blocks":[{"t":"p","text":"Tension: the track sag (slack) must measure between **20 and 25 mm**."},{"t":"p","text":"Check with a straightedge and a tape measure."},{"t":"p","text":"##Never let the sag exceed 30 mm## and avoid over-tensioning."},{"t":"warn","w":"danger","text":"First, the rule of lesson 8.2: ##no maintenance on a powered machine##."},{"t":"steps","items":["Access the track adjustment valve, behind the nameplate.","To tension: inject grease into the cylinder with a grease gun.","To slacken: slowly unscrew the valve to release grease."]},{"t":"specs","rows":[["New","22 mm"],["25 % wear","18.5 mm"],["50 % wear","15 mm"],["75 % wear","11.5 mm"],["Wear limit (100 %)","8 mm"]]},{"t":"warn","w":"warn","text":"Track pad wear is measured by dimension \"X\": ##replace the track as soon as X is below 8 mm##."},{"t":"links","items":[{"label":"Track dimensions","page":9},{"label":"Inspection schedule","page":72},{"label":"Track service levers","page":51}]}],"figures":[{"page":76,"cap":"Top: measure the track sag and find the adjustment fitting, behind the nameplate. Bottom: measure the wear (dimension X)."}]},"7-7":{"blocks":[{"t":"sub","text":"Moving methods"},{"t":"ul","items":["Tramming, with the radio remote","Ground towing","Forklift or telehandler","Towing on a lowboy trailer"]},{"t":"sub","text":"Before moving"},{"t":"ul","items":["Set the arm in the transport pose (figure below).","The maximum grade is calculated for this pose. Otherwise, the machine is less stable."]},{"t":"specs","rows":[["Frame anchor points","4 points (tie-down, towing, lifting)"],["Rod tub lifting points","4 points, 9/16 in diameter"],["Fork lifting","Fork passages on the side of the frame and on the rod tub"]]},{"t":"warn","w":"warn","items":["Securing on a carrier or lifting: follow safe anchoring procedures.","Loading and unloading: follow safe operating procedures."]},{"t":"sub","text":"👉 Towing"},{"t":"p","text":"**A technician** does these three steps (manual p.73). **You**: set the arm in the transport pose, then keep the area clear."},{"t":"steps","items":["Securely fasten the machine to the towing vehicle.","Disable the SAHR brakes: remove the plug from **both** tracks (M16 hex key).","##Put both brake plugs back BEFORE you unhitch the machine.##"]},{"t":"warn","w":"danger","items":["##Fasten first, release second.## Otherwise, the machine can move on its own and seriously injure someone.","##Without these plugs, the machine has no brakes.## Unhitched too soon, it rolls away: danger of death."]},{"t":"links","items":[{"label":"Spring-applied brakes spec","page":9},{"label":"Transport arm pose","page":53},{"label":"Maximum travel slopes","page":9}]}],"figures":[{"page":77,"cap":"Arm pose to adopt before any move of the machine"},{"page":78,"cap":"SAHR brake disable plug to remove with an M16 hex wrench"}]},"7-8":{"blocks":[{"t":"p","text":"Appendices A to E cover technician tasks."},{"t":"ul","items":["Administrator login.","PPU reset and update.","Pairing a replacement remote.","The data logger."]},{"t":"p","text":"**Technician intervention.** See manual p.75-82. For any of these, contact MEDATech."},{"t":"warn","w":"note","text":"At start-up, you pair the remote yourself: one more press on **COMMENCER** (lesson 6.3)."},{"t":"links","items":[{"label":"HMI login button","page":26},{"label":"Calibration USB keys","page":38},{"label":"AUTEC radio remote","page":17}]}],"figures":[{"page":81,"cap":"PPU power button to hold for 5 s for the reset"},{"page":86,"cap":"HMI home screen showing the PPU software version"}]}};

ENRICH["0-0"] = {
  blocks: [
    { t: "sub", text: "ℹ️ Ce que fait la machine" },
    { t: "ul", items: [
      "Charge et décharge les tiges de forage **à votre place**.",
      "Remplace la manutention manuelle : grande cause d'accidents de forage.",
      "S'adapte aux foreuses, plateaux à tiges et palettes."
    ] },
    { t: "sub", text: "👉 Déplacement et alimentation" },
    { t: "ul", items: [
      "Sur **chenilles** : se repositionne dans la galerie.",
      "Un **câble** vers la foreuse fournit l'hydraulique et l'électricité.",
      "Commande principale : la radio-télécommande (**RRC**)."
    ] },
    { t: "sub", text: "📊 Chiffres à retenir" },
    { t: "specs", rows: [["Diamètre de tige","5 po"],["Longueur de tige","6 pi max"],["Bac à tiges","amovible"]] },
    { t: "links", items: [{ label: "Composants principaux", page: 7 }, { label: "Emplacements des arrêts d'urgence", page: 12 }, { label: "Caractéristiques techniques", page: 8 }] },
    { t: "warn", w: "note", text: "Le câble relie aussi les ##arrêts d'urgence## (e-Stop) des deux machines : RodBot et foreuse." }
  ],
  figures: [{"page": 1, "cap": "Le RodBot LP : mât robotisé, grappin, bac à tiges et chenilles (couverture du manuel)."}]
};

ENRICH_EN["0-0"] = {
  blocks: [
    { t: "sub", text: "ℹ️ What the machine does" },
    { t: "ul", items: [
      "Loads and unloads drill rods **for you**.",
      "Replaces manual rod handling: a leading cause of drill accidents.",
      "Adapts to drills, rod racks and pallets."
    ] },
    { t: "sub", text: "👉 Travel and power" },
    { t: "ul", items: [
      "On **tracks**: repositions itself in the drift.",
      "A **cable** to the drill supplies hydraulics and electricity.",
      "Main control: the Radio Remote Control (**RRC**)."
    ] },
    { t: "sub", text: "📊 Numbers to remember" },
    { t: "specs", rows: [["Rod diameter","5 in"],["Rod length","6 ft max"],["Rod tub","removable"]] },
    { t: "links", items: [{ label: "Main components", page: 7 }, { label: "E-stop locations", page: 12 }, { label: "Technical specifications", page: 8 }] },
    { t: "warn", w: "note", text: "The cable also links the ##emergency stops## (e-Stop) of both machines: RodBot and drill." }
  ],
  figures: [{"page": 1, "cap": "The RodBot LP: robotic arm, gripper, rod tub and tracks (manual cover)."}]
};

var QUIZ2_EN = {"0":[{"type":"qcm","text":"A coworker presses the DRILL's emergency stop. What does the RodBot do?","options":["It keeps running: the two machines are independent","It stops too: the two e-Stop circuits are linked","It finishes the current movement, then goes to standby"],"correct":1,"page":6,"fb":"The link cable connects the e-Stop circuits of the RodBot and the drill. One e-Stop stops both machines."},{"type":"qcm","text":"First job site with TRAJECTORY mode. What must you do before using it?","options":["Nothing: the path points are stored at the factory","Record the required path points yourself","Ask maintenance to program the trajectory"],"correct":1,"page":6,"fb":"The operator records the points by moving the mast in DIRECT or LINEAR control. The RodBot then computes the path between those points on its own."},{"type":"multi","text":"Day-to-day operating limits: check every true statement.","options":["The electromagnet lifts at most 120 lb","The basket can hold 50 rods","The rods are 5 in diameter and 6 ft long","A longer rod is fine if it is light","The machine detects a basket overload by itself"],"correct":[0,2],"page":8,"fb":"Magnet: 120 lb maximum. Basket: 35 rods of 5 in by 6 ft. Nothing detects an overload for you: respect the limits."},{"type":"qcm","text":"You are asked to lift a 350 lb piece of equipment with the mast. What do you answer?","options":["No: the general lifting limit is 308 lb","Yes, at Turtle (slow) speed","Yes, if the piece is firmly secured to the grapple"],"correct":0,"page":8,"fb":"308 lb is the maximum load for general lifting. 350 lb is over the limit: you refuse, no matter the speed or how it is secured."},{"type":"qcm","text":"You must climb a 30 degree ramp. The bin is full. What do you do?","options":["Climb it: the full-bin limit is 35 degrees","Do not climb it: the full-bin limit is 28 degrees","Climb it in Turtle (slow) mode to compensate"],"correct":1,"page":9,"fb":"Full bin: 28 degrees maximum. Empty bin: 35 degrees. Rod handling: 15 degrees. Slow mode does not change these limits."}],"1":[{"type":"qcm","text":"The machine is powered and running. A safety cover hides the part you must check. What does the manual say?","options":["Remove it, then touch nothing inside the cover","Do not remove it while the machine is powered","Remove it, but only if the mast stays still"],"correct":1,"page":11,"fb":"The manual is clear. Never remove a guard or a safety cover while the machine is powered and operating."},{"type":"qcm","text":"End of a long shift: you are exhausted and losing focus. Rods still need moving. What do you do?","options":["Keep going in Turtle (slow) mode, it is safer","Keep going, but take breaks more often than usual","Do not operate: you must be physically and mentally fit"],"correct":2,"page":11,"fb":"The manual requires being in good physical and mental condition to operate, and never under the influence of alcohol or drugs. Fatigue causes control errors."},{"type":"qcm","text":"You hit an emergency stop while the mast is moving. What happens?","options":["The current movement finishes, then the machine stops","All movement of the machine stops immediately","Only the mast stops, the tracks stay under control"],"correct":1,"page":12,"fb":"An emergency stop immediately stops all machine movement. The manual lists four of them, at key operator points."},{"type":"multi","text":"Before returning the RodBot to service: check every correct rule.","options":["Modify the equipment yourself to suit the site","Clean up oil spills and leaks","Fix any malfunction found","Use only spare parts identical or equivalent to the original parts"],"correct":[1,2,3],"page":11,"fb":"Leaks cleaned, faults fixed, identical or equivalent parts before returning to service. No arbitrary changes to the equipment."},{"type":"qcm","text":"Coworkers are moving near the work area. Who must make sure nobody is in it while the RodBot moves?","options":["The site supervisor","The machine's safety system","The operator"],"correct":2,"page":11,"fb":"The manual gives this responsibility to the operator: stay aware of the conditions and of the people in the area. No system does it for you."}],"2":[{"type":"vf","text":"After an emergency stop button has been reset (unlatched), the robot's safety circuit reactivates by itself.","options":["True","False"],"correct":1,"page":15,"fb":"False. After an emergency stop is reset, you must press the safety reset button again to reactivate the safety circuit."},{"type":"qcm","text":"You need to press the safety reset button. Where is it?","options":["On the low-voltage control panel","On the radio remote","Near the hydraulic levers, at the rear"],"correct":0,"page":14,"fb":"It is on the low-voltage control panel, with the operator control switch and the HMI screen."},{"type":"qcm","text":"Power-up done, selector on REMOTE, remote switched on. Nothing moves and no error shows. What did you forget?","options":["Press the safety reset button","Set the Rabbit/Turtle selector to Rabbit (fast)","Remove and reinsert the remote's key"],"correct":0,"page":15,"fb":"At startup, the safety circuit must be set with the reset button. Without it, no movement is possible."},{"type":"qcm","text":"The No Radio icon is displayed on the main panel touchscreen. What is the cause?","options":["The radio remote's battery is completely dead","The operator control switch is set to LOCAL","The main panel's radio receiver is faulty"],"correct":1,"page":15,"fb":"The No Radio icon appears when the operator control switch is set to LOCAL: the remote's motion commands are then ignored."},{"type":"qcm","text":"Emergency while you are at the control panel. What is the fastest move?","options":["Run to hit the frame's emergency stop","Turn the operator control selector to LOCAL","Hit the panel's emergency stop, below the HMI screen"],"correct":2,"page":12,"fb":"Always hit the nearest emergency stop. At the panel, it is the one right below the HMI touchscreen."}],"3":[{"type":"qcm","text":"The operator wants to turn off the remote to save its battery, without stopping the drill. What must he do?","options":["Press the remote's emergency stop button directly","Remove the physical key located at the top left of the remote","Set OPERATOR CONTROL to LOCAL, then turn off the RRC"],"correct":2,"page":18,"fb":"First set OPERATOR CONTROL to LOCAL, then deactivate the RRC with its emergency stop button. In REMOTE, that emergency stop would also stop the drill, and removing the key triggers a stop."},{"type":"qcm","text":"The remote slips out of your hands and falls to the ground. What does the system do?","options":["Nothing, as long as nobody presses an emergency stop","Safety stop: the RodBot's hydraulic supply is cut","The RodBot and the drill stop through the wired emergency stop"],"correct":1,"page":19,"fb":"The tilt switch detects the fall: safety stop, the RodBot's hydraulic supply is cut. The drill's wired emergency stop is not triggered."},{"type":"qcm","text":"The amber beacon on top of the RodBot is flashing. What does that mean?","options":["The radio link with the remote has just been lost during operation","The mast is in TRAJECTORY or the machine is moving in CRAWL","The radio remote's battery is almost dead"],"correct":1,"page":20,"fb":"Flashing means the mast is in TRAJECTORY mode or the machine is moving in CRAWL mode. Steady means REMOTE control is active, off means LOCAL mode."},{"type":"qcm","text":"You press the ON button, but the remote does not power up. According to the manual, what is the cause?","options":["The physical key, top left, is not in place","The OPERATOR CONTROL selector was left on LOCAL","The safety reset button has not been pressed"],"correct":0,"page":18,"fb":"Without the key, the remote will not power on. On LOCAL it still powers up: the RodBot only ignores its commands. The safety reset concerns the machine, not the remote."},{"type":"cloze","text":"During operation, the remote loses radio contact or shuts off (dead battery). The machine treats this as _____.","options":["an emergency stop","a switch to LOCAL mode","a return to standby"],"correct":0,"page":44,"fb":"A loss of radio link or a dead battery during operation is treated like an emergency stop. Follow the battery replacement procedure to avoid triggering one."}],"4":[{"type":"qcm","text":"After CAN network faults at start-up, the STATUS column of the alarms table shows several faults as Inactive. What must you do before resuming operation?","options":["Restart the machine to clear the fault list","Clear only the faults that are still active","Select and clear every fault, active or inactive"],"correct":2,"page":27,"fb":"A resolved fault turns Inactive but stays in the list. You must select each row and press Clear fault, for all active and inactive faults, before resuming operation."},{"type":"cloze","text":"After a collision, you check the mast's real position and the obstacles in the _____ view.","options":["TRAJECTORY","ALARMS","DIAGNOSTIC"],"correct":0,"page":28,"fb":"The TRAJECTORY view shows the mast and obstacles in 3D, in real time. Open it with the button at the bottom-left corner of the HMI."},{"type":"vf","text":"The OVERRIDE JOINT LIMITS button stays active until the operator turns it off manually.","options":["True","False"],"correct":1,"page":32,"fb":"False. This button allows full travel to the mechanical stops, but it resets automatically as soon as the operator leaves the calibration screen."},{"type":"qcm","text":"A MAST-mode valve goes into fault while you are working in MAST mode. What do you do?","options":["This is normal: valves often show faults","Stop and have it checked: this fault is serious","Bypass the fault and keep working"],"correct":1,"page":41,"fb":"Outside its mode, a valve fault is normal. In its designated mode (e.g. SLEW while in MAST mode), it is serious: stop and have it checked."},{"type":"qcm","text":"The mast gets jerky in LINEAR mode even though everything is calibrated. What does the manual call for?","options":["Do the joint tuning (PPU)","Grease the mast articulation points","Switch to DIRECT mode to finish the shift"],"correct":0,"page":35,"fb":"The manual calls for a joint tuning (PPU calibration), not greasing. During tuning the joints move without command: nobody in the area."}],"5":[{"type":"order","text":"Put the steps of the start-up sequence back in order.","options":["Press the panel's safety reset button","Check that the remote control's emergency stop is released","Press the green start button","Connect the link cable to the drill's power supply box","Wait for the HMI screen to power up (about 30 seconds)"],"correct":[3,4,1,2,0],"page":49,"fb":"Connect the cable, wait about 30 seconds for the HMI, check the remote's emergency stop, press the green button, then the safety reset. The sequence always ends in STANDBY mode."},{"type":"qcm","text":"In STABILIZERS mode, you push the track lever. What happens?","options":["The machine moves at Slow speed","Nothing: this mode controls only the cylinders","The mode automatically switches to CRAWL"],"correct":1,"page":50,"fb":"Each mode restricts the functions: STABILIZERS only processes commands for the four stabilizer cylinders. The other levers have no effect."},{"type":"vf","text":"In STANDBY mode, the emergency stop and the tilt switch are inactive since no remote control command is processed.","options":["True","False"],"correct":1,"page":54,"fb":"False. In STANDBY, movement commands are not processed, but all safety functions remain active, including the emergency stop, the tilt switch and the lights."},{"type":"qcm","text":"A hydraulic valve lever was operated while the machine was in REMOTE mode. It is now in a protective stop. How do you restore operation?","options":["Release the lever and wait for the system to reset automatically","Set the selector to LOCAL then press the safety reset","Cut then restore the electrical power through the link cable"],"correct":1,"page":50,"fb":"Operating a manual lever in REMOTE mode triggers a valve error and a protective stop. To clear it: switch to LOCAL with the panel switch, then press the safety reset."},{"type":"cloze","text":"A _____ must separate the operator from the machine and the drill during work.","options":["barrier","10 m distance","painted floor line"],"correct":0,"page":45,"fb":"A physical barrier is required: the RodBot has no vision system and detects no one."}],"6":[{"type":"qcm","text":"The operator pushes the GRIPPER rocker up for more than one second, but the gripper stays closed. What is the most likely cause?","options":["Opening the gripper is only possible in DIRECT mode","Pushing the rocker up commands closing, not opening","The green GRIPPER button was not held down at the same time"],"correct":2,"page":55,"fb":"The green GRIPPER button is a safety: it must stay pressed during the whole maneuver, otherwise the command is ignored. Open: green button plus rocker up for at least one second. Close: green button plus rocker down."},{"type":"qcm","text":"During a TRAJECTORY move, you release the yellow button. What happens to the remote?","options":["It switches to STANDBY mode, for safety","It returns to LINEAR or DIRECT mode","It triggers a RodBot safety stop"],"correct":1,"page":64,"fb":"Releasing the yellow button returns the remote to the LINEAR or DIRECT mode used before. TRAJECTORY mode can be reactivated at any time."},{"type":"qcm","text":"The task is done. What should you do with the recorded TRAJECTORY points and limits?","options":["Nothing: they are erased at power-down","Keep them: they will serve on the next job site","Delete them: they stay in memory"],"correct":2,"page":64,"fb":"TRAJECTORY settings stay in memory even after a full power-down. Delete them at the end of each task, before the next setup."},{"type":"qcm","text":"In TRAJECTORY mode, in which direction do you push the right lever to send the mast to the DRILL point?","options":["Up","To the right","To the left"],"correct":2,"page":64,"fb":"Right lever to the left: DRILL. To the right: RACK. The motion starts only if a collision-free path is possible."},{"type":"qcm","text":"To set the DRILL point in TRAJECTORY mode, how should the rod be gripped?","options":["By its center, within 5 cm (2 in)","By the threaded end","Anywhere: the grapple centers itself"],"correct":0,"page":60,"fb":"The rod must be gripped by its center, within 5 cm (2 in). Otherwise the recorded DRILL point will be off."}],"7":[{"type":"qcm","text":"You are about to pressure-wash the RodBot. What must you do first?","options":["Nothing special: washing is not maintenance","De-energize, disconnect and apply lockout-tagout (LOTO)","Put the machine in STANDBY mode and stay next to it"],"correct":1,"page":71,"fb":"Washing counts as maintenance: power off, supply disconnected and lockout-tagout (LOTO) are mandatory."},{"type":"vf","text":"Machine powered off, unplugged and locked out: you can work on a cylinder without any other precaution.","options":["True","False"],"correct":1,"page":71,"fb":"False. Some cylinders keep stored hydraulic energy even when powered off (counterbalance valves). Lockout does not release that energy."},{"type":"vf","text":"Since the rotary encoders are water resistant, you can aim the pressure washer jet directly at them when washing.","options":["True","False"],"correct":1,"page":71,"fb":"False. Never spray electrical components like the encoders or the panel directly: a direct jet can damage their seals."},{"type":"multi","text":"Before using the machine, which checks are DAILY? Check all correct answers.","options":["Inspect hoses, hydraulic lines and electrical cables","Test the RodBot without a rod to check it moves as expected","Test all emergency stops","Lubricate the linkage points and slew rings"],"correct":[0,1],"page":72,"fb":"Every day: inspect hoses, lines and cables, then test the machine without a rod. Emergency stops and greasing are weekly. Report any problem immediately."},{"type":"order","text":"Put the steps of ground towing back in order.","options":["Reinstall the SAHR brake plugs","Secure the machine firmly to the towing vehicle","Remove the SAHR plugs from both tracks (M16 wrench)","Tow the machine"],"correct":[1,2,3,0],"page":78,"fb":"Secure the machine first, then remove the SAHR plugs from both tracks, tow, then reinstall the plugs. Without the plugs reinstalled, the machine has no brakes."}]};

var RRC_SPOTS_EN = [
  { x:50, y:22, name:"Remote display", page:23, desc:"**Non-touch** screen. Keypad buttons match the on-screen icons. Shows the active mode, **gripper** and **magnet** status, battery and points. **Yellow** box = selected item." },
  { x:26, y:52, name:"Left joystick (JS1)", page:21, desc:"Proportional, self-centering. **DIRECT**: slew and hoist. **LINEAR**: ##push it and the rod goes down##. Pull it toward you and it goes up. Left or right, the arm slews. **JAW TILT** thumbwheel: jaw tilt (**J6**). Directions: pages 21 and 22." },
  { x:75.5, y:49, name:"Right joystick (JS3)", page:21, desc:"**DIRECT**: telescope and wrist. **LINEAR**: left, the rod comes toward the base. Right, it moves away. **PATH**: right = **RACK POINT** (yellow label **MAG**), left = **DRILL** (yellow label **FOREUSE**). **JAW ROTATE** thumbwheel (**J5**). Directions: pages 21 and 22." },
  { x:50.5, y:74, name:"Emergency stop (e-Stop)", page:18, desc:"Red mushroom button. One press stops **BOTH** machines (RodBot + drill). ##In LOCAL mode, it does not work.## Click to test.", estop:true },
  { x:40.5, y:76, name:"TRAJ button (yellow)", page:64, desc:"Activates **PATH** mode. Hold this button + right joystick. The arm moves on its own between points. Releasing the joystick **stops** the arm." },
  { x:60, y:76, name:"GRIPPER button (green)", page:55, desc:"**Two actions** at once. **CLOSE**: green button + rocker down. **OPEN**: green button + rocker up held **≥ 1 s** (anti drop-rod)." },
  { x:41, y:60, name:"Path point (selection)", page:58, desc:"**PTS AUTO** switch: selects the points (**RACK POINT, STAGING, DRILL, POINT 1-2**). Setup screen: hold **DIRECT** or **LINEAR** for **3 s**." },
  { x:59.5, y:60, name:"SAVE / DELETE", page:58, desc:"Up: **saves** (checkmark on screen). Down: **deletes**. Same move sets the anti-collision limits." },
  { x:20.5, y:76, name:"Electromagnet (ON / OFF)", page:21, desc:"Controls the gripper **electromagnet**. Picks up rods one at a time. Max load with the magnet: **120 lb**. ##The emergency stop cuts the magnet##: a rod held by the magnet alone falls. Close the gripper before you move the rod." },
  { x:27, y:76, name:"Fast / Slow (Rabbit-Turtle)", page:19, desc:"Sets joint speed (DIRECT, LINEAR, PATH). **Turtle = -50%**. The gripper keeps its speed." },
  { x:33.5, y:76, name:"Horn & beacon", page:21, desc:"Audible alarm and lights. The horn sounds when you switch **between tramming and the arm**, to warn nearby personnel." },
  { x:80.2, y:76, name:"CRAWL / ARM lights", page:21, desc:"**Lights** toggle. Up: **crawl** lights (DÉP. LENTE). Down: **arm** lights (MÂT). ##It does not select the mode.## Modes are selected on the sides of the remote." },
  { x:11, y:86, name:"Tilt switch (internal)", page:19, desc:"Internal sensor. Remote tilted or dropped: ##safety stop, hydraulics cut.## Back to level + joysticks neutral = return to standby. **Test every shift.**" },
  { x:50, y:49, name:"Center joystick (JS2)", page:22, desc:"The **middle** joystick. Moves the **gripper** (with the green button): up = open, down = close. In **CRAWL**, machine forward and reverse. Directions by mode: pages 21 and 22." },
  { x:17.2, y:57.9, name:"Mode buttons (left)", page:21, desc:"Buttons on the **left side**, not on the screen. **DÉP. LENTE**: **CRAWL** mode, for the tracks. **STABS**: **jacks** (stabilizers). ##No CRAWL if the gripper jaws are closed.##" },
  { x:85.6, y:67.3, name:"Mode buttons (right)", page:21, desc:"Buttons on the **right side**, not on the screen. **DIRECT**: each joint, like a crane. **LINEAR** (LINÉAIRE): the gripper and rod move in a straight line. Just above: **STANDBY** (ATTENTE)." },
  { x:14.4, y:74.7, name:"Start button", page:21, desc:"**Green** button on the **left side** (COMMENCER). At the start of the shift, it powers the equipment **on**. A second press **pairs** the remote (page 46)." },
  { x:38.4, y:7, name:"Screen brightness", page:21, desc:"**☀** key above the screen, on the left: adjusts the screen **brightness**." },
  { x:63.8, y:36, name:"Status & low-battery lights", page:21, desc:"Small lights at **both bottom corners** of the screen: remote **status** and **low battery**." },
  { x:50, y:83, name:"Status light", page:21, desc:"Small light below the emergency-stop mushroom: shows the command **status**." },
  { x:66.8, y:76, name:"AUX 1 / AUX 2 (free)", page:21, desc:"The whole toggle is **free**: no function on this machine." },
  { x:73.6, y:76, name:"Work lights FRONT / REAR", page:21, desc:"**Work lights** toggle. Up: **front** lights (TRAVAIL AV). Down: **rear** lights (TRAVAIL AR)." },
  { x:77.5, y:83.4, name:"Lights symbol (Work Lights)", page:21, desc:"Drawing of a **lamp**, not a button. It links the two **lights** toggles just above it." },
  { x:61.1, y:7, name:"Help", page:21, desc:"**Help** key above the screen, on the right: shows on-screen **help**." },
  { x:83.2, y:50.6, name:"Wait (STANDBY)", page:21, desc:"**ATTENTE** button on the right side: puts the remote on **STANDBY**, joysticks disabled. Safe mode while choosing a mode." }
];

// « id » relie le mode au reste du code ; « name » est ce que l'opérateur lit (mots du manuel anglais).
var SIM_MODES_EN = [
  { id:"VEILLE", name:"STANDBY", tag:"SAFETY", desc:"No command is processed. E-Stop, tilt switch and lights remain active. Safe mode for pairing the remote.", beacon:"on",    tracks:false, mast:false },
  { id:"RALENTI", name:"CRAWL", tag:"TRACKS",     desc:"Machine movement, tracks only. Prohibited if the gripper jaws are closed. The beacon flashes to warn personnel.", beacon:"blink", tracks:true, mast:false },
  { id:"STABILISATEURS", name:"JACKS", tag:"STABILIZERS", desc:"Controls the 4 stabilizer cylinders only.", beacon:"on", tracks:true, mast:false },
  { id:"DIRECT", name:"DIRECT", tag:"ARM",      desc:"Each arm joint is controlled on its own, with the joystick. Like a conventional crane. Blue labels, white letters.", beacon:"on", tracks:false, mast:true },
  { id:"LINÉAIRE", name:"LINEAR", tag:"ARM",      desc:"The gripper follows straight X-Y-Z lines: the system coordinates several valves simultaneously (orange labels). The simplest for most operators.", beacon:"on", tracks:false, mast:true },
  { id:"TRAJECTOIRE", name:"PATH", tag:"ARM",   desc:"The arm moves on its own between the saved points. It only avoids the RodBot, the drill and the two limits you set. First: set DRILL, STAGING and both limits. The beacon flashes.", beacon:"blink", tracks:false, mast:true },
  { id:"LOCAL", name:"LOCAL", tag:"PANEL",  desc:"⚠️ The manual levers still move the machine. Radio signals are ignored. The remote's e-Stop DOES NOT WORK. Beacon off.", beacon:"off", tracks:false, mast:false, leviers:true }
];

/* --------- Démarrage --------- */
var __deferredPrompt = null;
try {
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    __deferredPrompt = e;
    try { if (COMP) COMP.setState({ canInstall: true }); } catch (_) {}
  });
  window.addEventListener('appinstalled', function () {
    __deferredPrompt = null;
    try { if (COMP) COMP.setState({ canInstall: false, showInstallHelp: false }); } catch (_) {}
  });
} catch (e) {}

function bootRodbot() {
  ROOT = document.getElementById('app');
  COMP = new Component({});
  // Choisit le gabarit selon la langue enregistrée (repli sur FR si l'anglais manque)
  var tplId = (COMP.state.lang === 'en') ? 'rb-template-en' : 'rb-template';
  var tplNode = document.getElementById(tplId) || document.getElementById('rb-template');
  var doc = new DOMParser().parseFromString('<div id="rb-wrap">' + tplNode.textContent + '</div>', 'text/html');
  TPL_ROOT = doc.getElementById('rb-wrap');
  langueDuDocument(COMP.state.lang);
  // App fermée depuis plus de 30 min : la question passe avant le premier écran.
  try {
    COMP._activite = parseInt(localStorage.getItem(ACTIVITE_KEY), 10) || 0;
    if (COMP.veilleDepassee()) COMP.state.quiEst = 'retour';
    else COMP.noterActivite();
  } catch (e) {}
  fullRender();
  // L'app est rendue : on retire immédiatement l'écran de démarrage (logo) pour
  // qu'il ne masque jamais la manette interactive. Repli CSS si l'appel manque.
  try { if (window.__rbBootHide) window.__rbBootHide(); } catch (e) {}
  // App installée et onglet ouverts ensemble : chacun reprend aussitôt ce que l'autre vient de garder.
  try {
    if (!COMP._base.seance && COMP.hasLocalProgress()) COMP.persist();
    window.addEventListener('storage', function (e) { if (!e.key || e.key === FORMATION_KEY) { try { COMP.relireFormation(); } catch (_) {} } });
  } catch (e) {}
  // Chrono de lecture visible : une seule boucle d'une seconde pour tout le site.
  try { LT.t0 = Date.now(); setInterval(ltTick, 1000); ltPaint(); } catch (e) {}
  // Suivi de formation du même utilisateur : si un nom est déjà connu sur cet
  // appareil, relit silencieusement sa progression sauvegardée (nouvel appareil
  // / appareil partagé), au plus toutes les 6 h. Renvoie aussi au serveur toute
  // progression restée « à pousser » suite à une panne réseau.
  try {
    COMP.progDirtyFlush();
    COMP.progPullNow(false); COMP.demanderCertAuRegistre();
    window.addEventListener('online', function () { COMP.progDirtyFlush(); COMP.progPullNow(false); COMP.demanderCertAuRegistre(); });
  } catch (e) {}
  // Appareil partagé (tablette de chantier) : après 30 min sans aucune
  // interaction, on demande « Êtes-vous toujours … ? » (voir verifierVeille). La
  // question couvre tout l'écran : le travailleur suivant ne voit pas les modules du
  // précédent, et celui qui revient de sa pause ne perd rien. Écran allumé, c'est la
  // minuterie qui la pose. Appareil en veille ou app en arrière-plan : la minuterie
  // dort aussi, alors on compare l'heure au réveil.
  try {
    var idleTimer = null;
    var idleArmer = function () {
      clearTimeout(idleTimer);
      idleTimer = setTimeout(function () {
        if (document.hidden) return;
        try { if (COMP) COMP.verifierVeille(); } catch (e) {}
      }, veilleMs());
    };
    // La question passe AVANT l'interaction : au réveil, le premier toucher ne compte
    // pas comme une activité du précédent.
    var idleKick = function () {
      try { if (COMP && !COMP.verifierVeille()) COMP.noterActivite(); } catch (e) {}
      idleArmer();
    };
    // Même règle que pour le chrono : 'scroll' est exclu, car un défilement
    // provoqué par le navigateur lui-même relancerait ce minuteur sans fin
    // et la question ne serait plus jamais posée.
    ['pointerdown', 'keydown', 'touchstart', 'wheel'].forEach(function (evt) {
      window.addEventListener(evt, idleKick, { passive: true, capture: true });
    });
    var idleReveil = function () { if (!document.hidden) { try { if (COMP) COMP.relireFormation(); if (COMP && COMP.verifierVeille()) idleArmer(); } catch (e) {} } };
    document.addEventListener('visibilitychange', idleReveil);
    window.addEventListener('pageshow', idleReveil);
    window.addEventListener('focus', idleReveil);
    idleArmer();
  } catch (e) {}
  // PWA : installation + usage hors-ligne (service worker)
  // Mise à jour automatique : quand une nouvelle version est déployée, le nouveau
  // service worker s'installe puis prend le contrôle, on recharge alors la page
  // une seule fois pour afficher la dernière version (fini le cache figé sur tablette).
  try {
    // Dans l'application Android (APK), tout est déjà sur l'appareil : aucun service worker.
    if (!IS_NATIVE && 'serviceWorker' in navigator && location.protocol.indexOf('http') === 0) {
      // On ne recharge que si un ancien SW contrôlait déjà la page (= vraie mise à jour),
      // jamais lors de la toute première visite (aucun contrôleur au départ).
      var __hadController = !!navigator.serviceWorker.controller;
      var __reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', function () {
        if (!__hadController || __reloaded) return; __reloaded = true;
        rechargerQuandLibre();
      });
      dlInstaller().then(function (reg) {
        // sans réseau, la vérification échoue : c'est normal sous terre, on ne le signale pas
        try { var u = reg.update(); if (u && u.catch) u.catch(function () {}); } catch (e) {}
      }).catch(function () {});
      // Téléchargement complet du contenu pour le hors-ligne : demandé à chaque
      // ouverture et au retour du réseau. Le SW ne reprend que ce qui manque,
      // donc un premier téléchargement interrompu se termine tout seul.
      // Avancement du téléchargement (PRECACHE_ETAT) : carte « Hors ligne » de l'accueil.
      navigator.serviceWorker.addEventListener('message', function (e) {
        if (e.data && e.data.type === 'PRECACHE_ETAT') dlMaj(e.data);
      });
      // Stockage persistant : Android ne purge pas le contenu téléchargé quand la place manque.
      try { if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(function () {}); } catch (e) {}
      dlDemander();
      window.addEventListener('online', function () { dlDemander(); });
    } else if (COMP && !IS_NATIVE) {
      // Ni service worker (navigation privée, fichier local) : la carte « Hors ligne » le dit.
      COMP.setState({ dl: { prets: 0, total: 0, enCours: false, connu: true, sansSW: true } });
    }
  } catch (e) {}
  // File d'attente hors ligne : envoi au démarrage et au retour du réseau.
  // Un envoi accepté ferme l'attente ; un envoi refusé redonne le bouton.
  var __apresVidage = function (res) { if (COMP) COMP.apresEnvoiDiffere(res); };
  try { obVider().then(__apresVidage); } catch (e) {}
  // Un Wi-Fi sans lien vers la surface ne déclenche jamais « online » quand le lien
  // revient : on réessaie aussi au retour dans l'app et toutes les 2 minutes.
  var __reprendre = function () {
    if (document.hidden || !navigator.onLine) return;
    try { if (obTaille()) obVider().then(__apresVidage); } catch (e) {}
    try { if (COMP && COMP.state.attEmpId) COMP.progDirtyFlush(); } catch (e) {}
  };
  setInterval(__reprendre, 120000);
  document.addEventListener('visibilitychange', __reprendre);
  // La carte « Hors ligne » est redessinée quand le réseau change : sur l'accueil
  // seulement, et pas en rafale (réseau instable pendant qu'on tape son nom).
  var __reseauMaj = null;
  var __surReseau = function () {
    clearTimeout(__reseauMaj);
    __reseauMaj = setTimeout(function () { if (COMP && COMP.state.view === 'home') COMP.setState({}); }, 800);
  };
  window.addEventListener('online', function () { try { obVider().then(__apresVidage); } catch (e) {} __surReseau(); });
  window.addEventListener('offline', __surReseau);
  if (IS_NATIVE) {
    setTimeout(pdfNatifPurger, 5000);
    var __nouvelApk = function () { if (COMP) COMP.chercherNouvelApk(); };
    setTimeout(__nouvelApk, 3000);
    window.addEventListener('online', __nouvelApk);
    // APK : les liens vers un PDF (manuel, analyse de risques) s'ouvrent avec le
    // lecteur du téléphone. Le fragment #page=N n'est pas transmis au lecteur.
    document.addEventListener('click', function (e) {
      var a = e.target && e.target.closest ? e.target.closest('a[href]') : null;
      if (!a) return;
      var href = a.getAttribute('href') || '';
      if (!/\.pdf(#.*)?$/i.test(href)) return;
      e.preventDefault(); e.stopPropagation();
      var page = parseInt((href.split('#page=')[1] || ''), 10) || 1;
      ouvrirPdfNatif(href.split('#')[0], page);
    }, true);
  }
  // La visite reste disponible sur demande, sans masquer le premier écran.
  // Clavier pour le visionneur du manuel : Échap ferme, ← / → naviguent
  document.addEventListener('keydown', function(e){
    if(!COMP) return;
    if(COMP.state.quiEst){ if(e.key==='Escape' && COMP.state.quiEst==='nom') COMP.garderIdentite(); return; }
    if(COMP._tourStep!=null){ if(e.key==='Escape') COMP.tourClose(true); return; }
    if(COMP.state.attRemind){ if(e.key==='Escape') COMP.setState({ attRemind:false }); return; }
    if(COMP.state.apkQr){ if(e.key==='Escape') COMP.closeApkQr(); return; }
    if(COMP.state.preQuiz){ if(e.key==='Escape') COMP.closePreQuiz(); return; }
    if(COMP.state.imgView){ if(e.key==='Escape') COMP.closeImg(); return; }
    if(COMP.state.mpage==null) return;
    if(e.key==='Escape') COMP.closeManual();
    else if(!e.ctrlKey && !e.metaKey && !e.altKey && COMP.toucheManuel(e)) e.preventDefault();
    else if(e.key==='ArrowLeft') COMP.manualPrev();
    else if(e.key==='ArrowRight') COMP.manualNext();
  });
  // Bouton RETOUR du navigateur / de la tablette : ferme le manuel ou remonte d'un écran
  window.addEventListener('popstate', function(e){ if(COMP) COMP.retourRecu(e); });
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', bootRodbot);
else bootRodbot();
