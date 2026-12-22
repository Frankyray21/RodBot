/* Langue de l'atelier 3D : une seule pour tout le site, celle de l'application (clé rodbot_lang).
   ?lang= dans l'adresse passe avant (liens de l'application, comme pour le simulateur).
   Le français reste écrit dans la page et les modules ; ici, l'anglais de chaque texte affiché,
   avec les mots du manuel anglais (manual-en.pdf) : boom, gripper, rod tub, jacks, tether, PATH.
   Un texte français changé ou ajouté doit l'être ici aussi : tests/atelier-anglais.test.cjs le vérifie. */
(function (racine) {
  'use strict';
  var EN = {
    /* ---------- Page ---------- */
    "RodBot 3D : exploration et simulations | Machines Roger International": "RodBot 3D: exploration and practice | Machines Roger International",
    "Aller au contenu": "Skip to content",
    "Retour à l'accueil de la formation": "Back to the training home page",
    "Navigation principale": "Main navigation",
    "Exploration 3D": "3D exploration",
    "Vue éclatée": "Exploded view",
    "Formation": "Training",
    "Formation 3D interactive": "Interactive 3D training",
    "Découvrez le": "Discover the",
    "Repérez les commandes. Observez les articulations. Vérifiez ce que vous avez retenu.": "Find the controls. Watch the joints. Check what you remember.",
    "Explorer les composants": "Explore the components",
    "Défiler": "Scroll",
    "Explorer et pratiquer": "Explore and practice",
    "Repérez les commandes du RodBot": "Find the RodBot controls",
    "Choisissez les composants, les arrêts d'urgence ou un exercice. Touchez une puce pour découvrir sa commande.": "Choose the components, the E-stops or an exercise. Tap a marker to see what it does.",
    "Choix du parcours": "Choose what to do",
    "🔧 Composants": "🔧 Components",
    "🚨 Arrêts d'urgence": "🚨 Emergency stops",
    "🎯 Repérage": "🎯 Find the parts",
    "🎮 Conduire : simulateur": "🎮 Drive: simulator",
    "Rendu": "Display",
    "Fluide": "Smooth",
    "Détaillé": "Detailed",
    "Réplique articulée du LP RodBot": "Moving replica of the LP RodBot",
    "Préparation du modèle": "Preparing the model",
    "Chargement de la réplique": "Loading the replica",
    "Modèle articulé du RodBot": "Moving model of the RodBot",
    "Affichage 3D indisponible": "3D view not available",
    "Réessayez le chargement ou consultez les photos de la machine.": "Try loading again, or look at the photos of the machine.",
    "Réessayer": "Try again",
    "Dézoomer": "Zoom out",
    "Zoomer": "Zoom in",
    "Recentrer la vue": "Center the view again",
    "Recentrer": "Center",
    "Rotation automatique": "Automatic rotation",
    "Rotation": "Rotate",
    "Repères": "Markers",
    "Afficher en plein écran": "Show full screen",
    "Quitter le plein écran": "Leave full screen",
    "Exercices de familiarisation": "Familiarization exercises",
    "Visite guidée": "Guided tour",
    "Démarrer la visite": "Start the tour",
    "Étape précédente": "Previous step",
    "Étape suivante": "Next step",
    "7 composants à découvrir": "7 components to discover",
    "Terminer": "End",
    "Glissez pour tourner. Pincez ou tournez la molette pour zoomer. Touchez un repère pour voir sa fiche.": "Drag to turn. Pinch or scroll to zoom. Tap a marker to see its card.",
    "Vues rapides": "Quick views",
    "Composant": "Component",
    "Bras robotisé": "Robotic arm",
    "Fermer la fiche": "Close the card",
    "Explorer le coffret": "Explore the panel",
    "Manuel de l'opérateur": "Operator manual",
    "🔍 Agrandir": "🔍 Enlarge",
    "Voir la page": "See the page",
    "Composant précédent": "Previous component",
    "Précédent": "Previous",
    "Composant suivant": "Next component",
    "Suivant": "Next",
    "Fermer la page du manuel": "Close the manual page",
    "Fermer": "Close",
    "Molette ou deux doigts pour zoomer · glissez pour vous déplacer": "Scroll or pinch to zoom · drag to move",
    "Exploration 3D du manipulateur de tiges robotisé : Machines Roger International, Val-d'Or.": "3D exploration of the robotic rod handler: Machines Roger International, Val-d'Or.",
    "Sécurité": "Safety",
    "Ce site complète la formation en personne, il ne la remplace pas. En cas de doute sous terre, on arrête et on demande.": "This site adds to in-person training. It does not replace it. In doubt underground? Stop and ask.",
    "Machines Roger International : RodBot · Val-d'Or, Québec": "Machines Roger International: RodBot · Val-d'Or, Quebec",
    "Réplique de formation. © 2026 Machines Roger International.": "Training replica. © 2026 Machines Roger International.",

    /* ---------- Fiches ---------- */
    "Mât télescopique (bras robotisé)": "Boom (robotic arm)",
    "Six articulations (pivotement, épaule, télescope, poignet, rotation, inclinaison) et trois modes de commande : DIRECT, LINÉAIRE, TRAJECTOIRE.": "Six joints (slew, hoist, telescope, wrist, rotate, tilt) and three control modes: DIRECT, LINEAR, PATH.",
    "§3 : Fonctions du mât télescopique": "§3: Boom Function / Segment Names",
    "Grappin (pince)": "Gripper",
    "Saisit les tiges jusqu'à 6 pi. Commande à deux actions : bouton vert + bascule, une seconde maintenue pour ouvrir. Personne dessous, jamais.": "Grips rods up to 6 ft long. Two actions at once: green button + toggle, held one second to open. Nobody under it, ever.",
    "§11.6.1 : Commande du grappin": "§11.6.1: Gripper Control",
    "Bac à tiges (plateau)": "Rod tub (basket)",
    "Bac amovible de 35 tiges, aligné par fourreaux de fourches et pattes de retenue, jamais boulonné au châssis.": "Removable tub for 35 rods. Fork pockets and retaining tabs hold it in place. It is never bolted to the frame.",
    "§11.7 : Chargement du bac à tiges": "§11.7: Loading the Tub",
    "Vérins de stabilisation": "Jacks (stabilizers)",
    "Quatre vérins avec leur mode dédié, course de 10 po ½ : la stabilité avant toute manutention.": "Four jacks with their own mode and 10.5 in of travel. Make the machine stable before you handle rods.",
    "§11.4.1 : Vérins (stabilisateurs)": "§11.4.1: Crawl and Jacks (Stabilizers)",
    "Ombilicaux hydraulique et électrique": "Hydraulic and electrical tethers",
    "Aucune énergie embarquée : ombilicaux de 10 m depuis la foreuse mère, circuits d'arrêt d'urgence couplés entre les deux machines.": "No power on board: 10 m tethers from the parent drill. The E-stop circuits of both machines are linked.",
    "§11.1 : Connexion filaire": "§11.1: Tether Connection",
    "Panneau électrique 24 V": "Low voltage control panel (24 V)",
    "Sélecteur LOCAL / À DISTANCE, bouton de réarmement de sécurité et écran IHM : un arrêt d'urgence loge juste sous l'écran.": "LOCAL / REMOTE switch, SAFETY RESET button and HMI screen. An E-stop sits just below the screen.",
    "§4 : Panneau de commande basse tension": "§4: Low Voltage Control Panel",
    "Télécommande radio": "Radio remote control (RRC)",
    "Manettes proportionnelles à rappel au zéro, clé physique obligatoire, interrupteur d'inclinaison à tester chaque début de quart.": "Proportional joysticks with spring return to zero. A physical key is required. Test the tilt switch at the start of every shift.",
    "§6 : Télécommande radio": "§6: Radio Remote Control",
    "Arrêt d'urgence : panneau": "Emergency stop: panel",
    "Sous l'écran IHM du panneau basse tension. Un appui arrête le RodBot ET la foreuse mère.": "Below the HMI screen of the low voltage panel. One press stops the RodBot AND the parent drill.",
    "§2.4 : Emplacements des arrêts d'urgence": "§2.4: E-Stop Locations",
    "Arrêt d'urgence : télécommande": "Emergency stop: remote",
    "Au centre, en bas de la télécommande radio. Actif seulement quand le sélecteur est en mode À DISTANCE.": "Center, at the bottom of the radio remote. It works only when the switch is on REMOTE.",
    "Arrêt d'urgence : châssis": "Emergency stop: frame",
    "Au coin inférieur avant droit du châssis. Un appui arrête les deux machines.": "At the lower front right corner of the frame. One press stops both machines.",
    "Arrêt d'urgence : leviers du mât": "Emergency stop: boom levers",
    "À l'arrière, près des leviers hydrauliques de commande du mât.": "At the back, near the hydraulic levers of the boom.",

    /* ---------- Photo de la télécommande ---------- */
    "La télécommande radio": "The radio remote",
    "Page du manuel": "Manual page",
    "Photo réelle": "Real photo",
    "Schéma annoté de la radio-télécommande tiré du manuel de l'opérateur": "Labelled diagram of the radio remote, from the operator manual",
    "Télécommande radio du RodBot avec manettes, interrupteurs et arrêt d'urgence": "RodBot radio remote with joysticks, switches and emergency stop",
    "Écran d'état : témoins et batterie": "Status screen: indicators and battery",
    "JS1 : manette gauche (inclinaison pince)": "JS1: left joystick (gripper tilt)",
    "JS3 : manette droite (rotation pince)": "JS3: right joystick (gripper rotation)",
    "PTS AUTO : points de trajectoire": "PTS AUTO: PATH points",
    "Klaxon et gyrophare": "Horn and amber strobe",
    "Sous tension · arrêt de l'aimant": "Magnet on · magnet off",
    "Bouton jaune TRAJECTOIRE": "Yellow PATH button (TRAJ)",
    "Arrêt d'urgence : arrête les deux machines": "Emergency stop: stops both machines",
    "Bouton vert PINCE (ouvrir / fermer)": "Green GRIPPER button (open / close)",
    "JS2 : manette centrale": "JS2: center joystick",
    "Modes : veille, direct, linéaire": "Modes: STANDBY, DIRECT, LINEAR",
    "Modes : marche, stabilisateurs, balayage": "Modes: ON, JACKS, CRAWL",
    "Lapin : rapide. Tortue : lent, vitesse à 50 %": "Rabbit: fast. Turtle: slow, 50% speed",
    "Écran d'état (non tactile)": "Status screen (not a touchscreen)",
    "Manette gauche : inclinaison de la pince": "Left joystick: gripper tilt",
    "Manette droite : rotation de la pince": "Right joystick: gripper rotation",

    /* ---------- Messages, vues et visite ---------- */
    "Modèle 3D indisponible.": "3D model not available.",
    "Chargement interrompu. Le rendu actuel est conservé.": "Loading stopped. The current display stays.",
    "Le modèle 3D n'a pas pu être chargé.": "The 3D model could not be loaded.",
    "Modèle 3D absent de l'appareil. Revenez avec du réseau, puis rouvrez cette page.": "The 3D model is not on this device. Come back with a network, then open this page again.",
    "Modèle neuf · Détails": "New model · Detailed",
    "Modèle neuf · Fluide": "New model · Smooth",
    "Vue d'ensemble": "Overview",
    "Profil": "Side",
    "Avant": "Front",
    "Arrière": "Back",
    "Le bras": "The arm",
    "Télécommande": "Remote",
    "Machines Roger": "Machines Roger",
    "Vérin et raccords": "Cylinder and fittings",
    "Distributeurs": "Valve bank",
    "Vue": "View",
    "Page {n} du manuel de l'opérateur": "Page {n} of the operator manual",
    "Agrandir la page {n} du manuel de l'opérateur": "Enlarge page {n} of the operator manual",
    "Manuel : {t}": "Manual: {t}",
    "Manuel · page {n}": "Manual · page {n}",
    "page {n}": "page {n}",
    "Pause": "Pause",
    "Reprendre": "Resume",
    "Revoir la visite": "See the tour again",
    "{n} composants à découvrir": "{n} components to discover",
    "{n} arrêts à découvrir": "{n} stops to discover",
    "Visite terminée": "Tour finished",
    "En pause": "Paused",

    /* ---------- Repères ---------- */
    "Mât (bras robotisé)": "Boom (robotic arm)",
    "Bac à tiges": "Rod tub",
    "Ombilicaux": "Tethers",
    "JS1 · Manette gauche": "JS1 · Left joystick",
    "JS2 · Bascule centrale": "JS2 · GRIPPER toggle (center)",
    "JS3 · Manette droite": "JS3 · Right joystick",
    "Bouton vert PINCE": "Green GRIPPER button",
    "COMMENCER · Bouton latéral": "START · Side button",
    "Klaxon / gyrophare": "Horn / amber strobe",
    "Sélecteur LOCAL / REMOTE": "LOCAL / REMOTE switch",
    "Réarmement de sécurité": "SAFETY RESET",
    "Mode LINÉAIRE": "LINEAR mode",
    "Mode DIRECT": "DIRECT mode",
    "Mode VEILLE": "STANDBY mode",
    "Sept leviers manuels du mât": "Seven manual boom levers",
    "Cinq leviers latéraux": "Five side levers",
    "Porte du coffret IHM": "HMI panel door",
    "Récepteur radio": "Radio receiver",
    "Module PPU": "PPU module",
    "Borniers du coffret": "Panel terminal blocks",
    "Arrière de l'écran IHM": "Back of the HMI screen",
    "Levier frontal {n}": "Front lever {n}",
    "Levier latéral {n}": "Side lever {n}",

    /* ---------- Exercices ---------- */
    "ATELIER VIRTUEL": "VIRTUAL WORKSHOP",
    "Pratiquer sur le RodBot": "Practice on the RodBot",
    "Quitter les exercices": "Leave the exercises",
    "Choisissez un exercice": "Choose an exercise",
    "1 · Trouver les quatre arrêts": "1 · Find the four stops",
    "Tournez autour du RodBot. Touchez les quatre repères d'arrêt d'urgence.": "Turn around the RodBot. Tap the four emergency stop markers.",
    "2 · Repérer les commandes radio": "2 · Find the radio controls",
    "Trouvez JS1, la bascule centrale JS2, JS3 et le bouton vert PINCE.": "Find JS1, the JS2 center toggle, JS3 and the green GRIPPER button.",
    "Explorer le coffret IHM": "Explore the HMI panel",
    "Ouvrez le coffret. Repérez le récepteur radio, le PPU, les borniers et l'arrière de l'écran.": "Open the panel. Find the radio receiver, the PPU, the terminal blocks and the back of the screen.",
    "Observer les leviers manuels": "Look at the manual levers",
    "Repérez les deux postes. Observez le débattement et le retour au neutre de chaque levier.": "Find the two stations. Watch the travel and the return to neutral of each lever.",
    "Me montrer": "Show me",
    "Recommencer": "Start over",
    "📖 Manuel": "📖 Manual",
    "Fermer les informations": "Close the information",
    "Fermer ×": "Close ×",
    "🚪 Le coffret IHM s'ouvre": "🚪 The HMI panel opens",
    "Ouvrir le coffret": "Open the panel",
    "Fermer le coffret": "Close the panel",
    "Coffret fermé": "Panel closed",
    "Coffret ouvert": "Panel open",
    "Ouverture…": "Opening…",
    "Fermeture…": "Closing…",
    "Porte en pause": "Door paused",
    "Observation de l'intérieur. Aucune intervention électrique n'est simulée.": "Look inside only. No electrical work is simulated.",
    "Maintenez un bouton pour observer le levier, puis relâchez. Débattement visuel seulement.": "Hold a button to watch the lever, then let go. The travel is visual only.",
    "Ce que cet atelier montre": "What this workshop shows",
    "Quatre exercices : arrêts d'urgence, commandes radio, intérieur du coffret et leviers manuels.": "Four exercises: emergency stops, radio controls, inside of the panel and manual levers.",
    "L'enfoncement des arrêts, l'ouverture de la porte et le débattement des leviers sont représentés visuellement.": "You see the stops pressed in, the door opening and the levers moving.",
    "Les leviers ne commandent pas les fonctions hydrauliques. Amplitudes et vitesses d'animation sont illustratives.": "The levers do not control the hydraulics. Travel and speed are for illustration only.",
    "Ces exercices de repérage ne valident pas l'aptitude à conduire la machine.": "These exercises do not prove that you can operate the machine.",
    "Manuel · p. {n}": "Manual · p. {n}",
    "🔍 Manuel · p. {n}": "🔍 Manual · p. {n}",
    "Exercice parcouru · vous pouvez recommencer": "Exercise done · you can start over",
    "{n} / {t} étapes observées": "{n} / {t} steps seen",
    "Essais libres, sans score": "Free practice, no score",
    "Porte du panneau IHM": "HMI panel door",
    "Ouvrez et refermez la porte pour observer l'intérieur du coffret virtuel.": "Open and close the door to look inside the virtual panel.",
    "Il reçoit les commandes envoyées par la télécommande.": "It receives the commands sent by the remote.",
    "PPU · Planification de trajectoire": "PPU · Path Planning Unit",
    "Repérez le module à ailettes dans le coffret.": "Find the module with cooling fins inside the panel.",
    "L'écran et ses raccordements suivent la porte lors de son ouverture.": "The screen and its wiring move with the door when it opens.",
    "Repérez les rangées de borniers et la disposition des liaisons.": "Find the rows of terminal blocks and see how the wires are laid out.",
    "En DIRECT : épaule haut/bas et pivotement gauche/droite.": "In DIRECT: hoist up/down and slew left/right.",
    "Ouvre ou ferme le grappin avec le bouton vert PINCE.": "Opens or closes the gripper, together with the green GRIPPER button.",
    "En DIRECT : poignet haut/bas. Le télescope est expliqué dans le manuel.": "In DIRECT: wrist up/down. The telescope is explained in the manual.",
    "À maintenir avec la bascule centrale. Seul, il ne déplace pas la pince.": "Hold it together with the center toggle. Alone, it does not move the gripper.",
    "Commande de signalisation. Le son est désactivé dans cet exercice.": "Warning signal. The sound is off in this exercise.",
    "La mise en service de la radio est décrite dans le manuel. Ici, sa liaison est supposée établie.": "The manual explains how to turn the radio on. Here, it is already linked.",
    "Chaque manette agit sur une articulation. Pour essayer les gestes, ouvrez le simulateur.": "Each joystick moves one joint. To try the moves, open the simulator.",
    "👉 Fermez cette fiche, puis touchez le repère sur la machine. C'est là qu'il compte.": "👉 Close this card, then touch the marker on the machine. That is where it counts.",
    "Besoin d'aide ? La liste et « Me montrer » vous mènent au bon endroit. Seul un repère touché sur la machine compte.": "Need help? The list and “Show me” take you to the right place. Only a marker touched on the machine counts.",
    "La radio ne traite aucune demande de mouvement dans ce mode.": "In this mode, no movement request from the radio is processed.",
    "Les affectations diffèrent de DIRECT. Ce mode est présenté en repérage, sans animation de trajectoire.": "The joysticks do not do the same thing as in DIRECT. Here you only find the button, nothing moves.",
    "En LOCAL, la radio ne commande pas les mouvements du RodBot.": "In LOCAL, the radio does not control the RodBot.",
    "Le déverrouillage et le réarmement sont deux actions différentes.": "Releasing the E-stop and resetting the safety circuit are two different actions.",
    "Leviers manuels du mât": "Manual boom levers",
    "Observez leur emplacement et leur débattement. Le manuel décrit la commande manuelle en LOCAL.": "Look at where they are and how far they move. The manual explains manual control in LOCAL.",
    "Leviers du poste latéral": "Side station levers",
    "Leviers des chenilles et des vérins. Ne déplacez jamais le RodBot avec eux : vous pourriez être heurté ou écrasé. Prenez toujours la télécommande radio.": "Levers of the tracks and jacks. Never tram the RodBot with them: you could be struck or run over. Always use the radio remote.",
    "Arrêt radio actif en REMOTE. Il est inactif en LOCAL.": "The radio E-stop works in REMOTE. It does not work in LOCAL.",
    "Arrêt du circuit de sécurité de la machine simulée.": "Stops the safety circuit of the simulated machine.",
    "Enfoncer cet arrêt": "Press this stop",
    "Déverrouiller": "Release it",
    "Réarmer": "Reset",
    "Observer l'enfoncement": "Watch it being pressed",
    "Observer la touche": "Watch the button",
    "Sélectionner DIRECT": "Select DIRECT",
    "Sélectionner VEILLE": "Select STANDBY",
    "Essayer le signal": "Try the signal",
    "Essayer les leviers": "Try the levers",
    "Levier {n}": "Lever {n}",
    "Levier {n}, avancer": "Lever {n}, forward",
    "Levier {n}, reculer": "Lever {n}, back"
  };

  /* Page du manuel anglais (82 pages) qui dit la même chose que chaque page française citée dans l'atelier. */
  var PAGES_EN = { 12: 11, 13: 13, 14: 14, 21: 21, 22: 21, 47: 44, 49: 46, 50: 47, 51: 47, 52: 48, 54: 51, 55: 52, 57: 53, 65: 61 };

  /* Une clé ne dépend ni du genre d'apostrophe, ni des espaces insécables, ni des retours à la ligne. */
  function cle(texte) { return String(texte).replace(/\u00a0|\u202f/g, ' ').replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ').trim(); }

  function choisir(recherche, stockage) {
    var l = null;
    try { l = new URLSearchParams(recherche || '').get('lang'); } catch (e) {}
    if (!l) try { l = stockage.getItem('rodbot_lang'); } catch (e) {}
    return l === 'en' ? 'en' : 'fr';
  }

  var langue = 'fr';
  /* Texte dans la langue choisie. {n} et les autres accolades sont remplis avec valeurs. */
  function t(fr, valeurs) {
    var texte = fr;
    if (langue === 'en') { var k = cle(fr); if (Object.prototype.hasOwnProperty.call(EN, k)) texte = EN[k]; }
    if (valeurs) texte = texte.replace(/\{(\w+)\}/g, function (tout, nom) { return nom in valeurs ? valeurs[nom] : tout; });
    return texte;
  }
  function page(fr) { return langue === 'en' ? (PAGES_EN[fr] || fr) : fr; }
  /* Libellé d'un repère 3D. Les douze leviers sont numérotés : « Levier frontal 03 ». */
  function repere(libelle) {
    var m = /^(Levier (?:frontal|latéral)) (\d+)$/.exec(cle(libelle));
    return m ? t(m[1] + ' {n}', { n: m[2] }) : t(libelle);
  }

  /* Traduit le texte déjà écrit dans la page : nœuds de texte et noms accessibles. */
  var ATTRIBUTS = ['aria-label', 'title', 'alt'];
  function traduire(noeud) {
    if (langue !== 'en' || !noeud) return;
    var marche = document.createTreeWalker(noeud, 4 /* SHOW_TEXT */), n;
    while ((n = marche.nextNode())) {
      var parent = n.parentNode && n.parentNode.nodeName;
      if (parent === 'SCRIPT' || parent === 'STYLE' || !n.nodeValue.trim()) continue;
      var k = cle(n.nodeValue);
      if (Object.prototype.hasOwnProperty.call(EN, k)) n.nodeValue = n.nodeValue.replace(/^(\s*)[\s\S]*?(\s*)$/, function (_, a, b) { return a + EN[k] + b; });
    }
    noeud.querySelectorAll('[aria-label],[title],[alt]').forEach(function (el) {
      ATTRIBUTS.forEach(function (a) { var v = el.getAttribute(a); if (v) el.setAttribute(a, t(v)); });
    });
  }

  var api = { EN: EN, PAGES_EN: PAGES_EN, cle: cle, choisir: choisir, t: t, page: page, repere: repere, traduire: traduire,
    langue: function () { return langue; }, regler: function (l) { langue = l === 'en' ? 'en' : 'fr'; } };
  if (typeof module === 'object' && module.exports) { module.exports = api; return; }

  langue = choisir(location.search, racine.localStorage);
  racine.RB3D = api;
  document.documentElement.lang = langue;
  if (langue === 'en') {
    document.title = t(document.title);
    traduire(document.body);
  }
  /* Bouton FR | EN : le choix vaut pour tout le site. La page est rechargée dans la langue voulue. */
  document.querySelectorAll('[data-langue]').forEach(function (b) {
    b.setAttribute('aria-pressed', String(b.getAttribute('data-langue') === langue));
    b.addEventListener('click', function () {
      var voulue = b.getAttribute('data-langue');
      if (voulue === langue) return;
      try { racine.localStorage.setItem('rodbot_lang', voulue); } catch (e) {}
      var u = new URL(location.href); u.searchParams.set('lang', voulue); location.replace(u.href);
    });
  });
  // La vue éclatée et l'application s'ouvrent dans la même langue.
  document.querySelectorAll('a[data-meme-langue]').forEach(function (a) { if (langue === 'en') a.href = a.getAttribute('href') + '?lang=en'; });
})(typeof window === 'object' ? window : globalThis);
