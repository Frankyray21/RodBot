# Formation opérateur : RodBot LP

Site de formation interactif à l'exploitation du système robotisé de manutention
de tiges de forage **Borterra RodBot LP**, bâti à partir du manuel de l'opérateur
**OM 10667 · R0** (référence BM260024).

Ce dépôt est la version **code** d'un design créé dans Claude Design. Il a été
converti en site **100 % statique, sans aucun framework** (HTML / CSS / JavaScript pur).

## Contenu

Tout existe en français et en anglais. La langue choisie (`rodbot_lang`) vaut pour
l'application, l'atelier 3D, la vue éclatée et le simulateur.

- **Accueil** : deux chemins, la formation et la base de connaissances.
- **8 modules de formation** : leçons dépliables, puis un quiz de 5 questions
  (70 % pour réussir). La progression est gardée sur l'appareil (`localStorage`).
- **Machine en 3D** : [simulateur opérateur](simulateur/) (dix scénarios notés),
  [atelier 3D](3d/) (fiches, visite guidée, quatre exercices) et
  [vue éclatée](3d/eclate.html).
- **Télécommande et modes** : la photo du manuel avec ses commandes à toucher, et
  l'effet de chaque mode (voyant ambre, klaxon, valves d'isolement).
- **Attestations** : une par module, offerte après chaque quiz fait, réussi ou non.
  Le score obtenu y est écrit. Une attestation de formation complète suit les 8 modules.
  La signature se trace dans le cadre, ou se fait au clavier avec « Je signe en tapant mon nom ».
  L'image envoyée au registre et le PDF disent alors « Signé au clavier ».
  Chaque attestation a sa signature : le PDF final porte celle donnée dans son propre cadre.
  Après le 8e module, l'accueil et le parcours disent si l'attestation finale reste à enregistrer, ou sa date.
  Envoi au registre Airtable (voir [DEPLOIEMENT-ATTESTATIONS.md](DEPLOIEMENT-ATTESTATIONS.md))
  et copie PDF faite sur l'appareil.
- **Mon suivi** : progression, temps de lecture et attestations déjà envoyées.

## Tablette partagée

- Un nom confirmé dans le registre ne s'efface plus en écrivant par-dessus. **« Pas vous ? »**
  demande d'abord : corriger mon nom (mes modules restent) ou autre personne (tout repart à zéro).
- 30 minutes sans toucher, écran allumé, en veille ou app fermée : l'app demande
  **« Êtes-vous toujours … ? »** avant de montrer quoi que ce soit. « Oui » : rien n'est perdu.
  « Non » : le nom et les modules à l'écran sont effacés.
- Une attestation envoyée sans réseau reste dans la file de l'appareil et part au retour du
  réseau, au nom de la personne qui l'a faite.

## Simulateur opérateur v1.174.0 (version d'essai)

Le [simulateur](simulateur/) met l'opérateur aux commandes du RodBot LP dans une galerie de mine, avec la télécommande radio du manuel OM 10667 : deux manettes, arrêt d'urgence, clé, modes VEILLE, DIRECT, LINÉAIRE, TRAJECTOIRE, DÉP. LENTE et STABS, écran, panneau 24 V et leviers manuels. Il se pilote au doigt, au clavier ou avec une manette de jeu.

Dix scénarios notés suivent le manuel : mise en marche, livraison d'une tige en DIRECT puis en LINÉAIRE, réglage des points et TRAJECTOIRE, déplacement sur chenilles, personne dans la zone du mât, remontée des tiges, changement de la batterie de la télécommande, dépannage, vérifications du début de quart. Les verrouillages du manuel sont reproduits : séquence de démarrage, arrêt de protection, limites des axes, collisions, zone du mât.

- `simulateur/index.html` : page et carte d'importation (la version de tous les modules s'y trouve).
- `simulateur/js/` : `remote.js` (télécommande), `controle.js` (logique et verrouillages), `machine.js` (cinématique, collisions, tiges), `scenarios.js` (étapes, fautes, note), `progres.js` (meilleur résultat de chaque scénario), `env.js` (galerie et foreuse), `travailleur.js` (travailleur du projet DD), `i18n.js` (textes FR et EN), `main.js` (boucle, caméras).
- La machine est construite par code à partir du modèle de l'atelier 3D (`3d/eclate/model.js`, manuel de pièces PM10654) : flèche télescopique, pince à deux mâchoires, électroaimant, stabilisateurs. `simulateur/assets/` : travailleur. `simulateur/vendor/` : three.js servi depuis le dépôt.
- Hors ligne : le code est dans la coquille précachée (`CORE` de `sw.js`). Les modèles et les textures sont téléchargés avec le reste du contenu, dès la première visite.
- Essai automatique : `window.SIM.avancer(secondes)` fait avancer le temps simulé sans attendre l'affichage.

Depuis la version 1.136.0, la tige se livre comme sur le terrain : l'aimant la prend dans le bac, les mâchoires la serrent, le grappin la présente dans le mât incliné de la foreuse, bout femelle en haut, et la tête de rotation vient la visser. La TRAJECTOIRE suit le manuel (11.6.4 et 11.6.5) : aucune partie de la tige ne traverse les LIMITES SUPÉRIEURE et INFÉRIEURE, la tige sort du bac à la verticale, et le trajet s'arrête au point d'ATTENTE quand la foreuse travaille encore.

Depuis la version 1.137.0, les scénarios sont plus exigeants et disent mieux ce qui ne va pas. Une tige posée en porte-à-faux glisse et tombe. La tige tenue ne traverse plus les parois du bac. Une tige posée au sol hors du bac est une faute mineure. Quand le mât touche le RodBot, le message nomme la pièce touchée et le geste qui l'évite. Les scénarios 2 et 3 se font dans leur mode : une tige bougée dans l'autre mode ne compte pas. Un point refusé dit pourquoi, en rouge, et la TRAJECTOIRE ne part pas tant que le réglage des points est ouvert. Le scénario 5 relancé dans la zone jaune ramène la machine devant la foreuse.

Depuis la version 1.138.0, le bouton Code QR (barre du haut, ou menu ☰ sur tablette et téléphone) affiche un code qui ouvre le simulateur sur une autre tablette. Le même code se trouve à la racine pour l'imprimer : `qr-simulateur-rodbot.png` et `qr-simulateur-rodbot.svg`, faits par `apk/scripts/generer-qr.py`.

Depuis la version 1.139.0, la TRAJECTOIRE est vérifiée de près, sur la ligne que le mât suit vraiment : un trajet qui frôle la foreuse ou le RodBot est refusé, avec un message qui dit quoi refaire. La LIMITE SUPÉRIEURE retient aussi la flèche et la pince, pas seulement la tige (manuel 11.6.4.3). Un trajet repris après un arrêt repart vers l'avant. Le poste de l'opérateur est un obstacle pour le mât. Le simulateur a des sons synthétisés (groupe hydraulique, vérins, chenilles, pince, klaxon, foreuse), un bouton pour les couper, et il dit pourquoi il ne démarre pas. Ses fichiers lourds font partie du téléchargement « Prêt pour le terrain ».

Depuis la version 1.140.0, le calcul de la trajectoire est deux fois plus rapide (contacts de la pince mesurés seulement près des tiges, poses déjà vérifiées gardées), avec exactement les mêmes trajets. Les tailles annoncées sont à jour : environ 120 Mo pour tout le contenu hors ligne, 111 Mo pour l'application Android, 4 Mo pour la première ouverture de la 3D.

Depuis la version 1.141.0, la télécommande à l'écran a trois dispositions : complète sous la vue sur tablette et ordinateur, comme la vraie sur grand écran, et posée sur la vue sur téléphone (les commandes rares dans un tiroir). Les boutons agissent dès le toucher, avec plusieurs doigts à la fois. L'arrêt d'urgence s'enfonce au premier toucher et se déverrouille quand on le tient 1 seconde (on le tourne). Les fenêtres se rangent côte à côte sans cacher la barre. Le résultat dit pourquoi un scénario est échoué et quelles étapes refaire. Les textes anglais suivent le manuel anglais (ARM, STAGING, NO GO plane, PATH settings) ; les inscriptions gravées restent en français, comme sur la vraie télécommande. Le bouton du son est dans la barre du haut.

Depuis la version 1.142.0, l'image est plus légère sur tablette et téléphone. Les pièces de la machine sont regroupées par corps rigide et par matière (`allege.js`) : 5 fois moins d'appels de dessin, la même image. Le niveau de qualité (`qualite.js`) se règle selon l'appareil : haute sur ordinateur, moyenne sur tablette, basse sur téléphone, et il baisse seul si l'image est lente. On peut le choisir au bas de la fenêtre des scénarios. L'ombre n'est redessinée que si quelque chose bouge. Chaque texture de la galerie n'est chargée qu'une fois. Au repos, le châssis garde son inclinaison d'équilibre.

Depuis la version 1.143.0, l'IHM met environ 30 secondes à démarrer, comme le dit le manuel (11.2) : l'écran de la télécommande et le panneau affichent le temps qui reste. Un contact avec le toit de la galerie est une faute à part (« Contact avec le toit de la galerie »). En anglais, l'écran de la télécommande écrit « Gripper: closed » et le télescope en pouces (in).

Depuis la version 1.144.0, le scénario 7 apprend la remontée des tiges. La foreuse remonte le train de tiges une tige à la fois : la tête se visse dans la tige du haut et la tire, la table retient la suivante, le joint casse. La tête présente ensuite la tige au RodBot. L'opérateur la serre par son centre avec le grappin, ne bouge plus pendant que la tête la lâche, puis la range dans une place libre du bac. La TRAJECTOIRE sert aussi : grappin vide vers FOREUSE (arrêt au point d'ATTENTE tant que la tête travaille), puis tige vers PLATEAU. Au départ, deux tiges sont déjà dans le trou. Quand le trou est vide, la foreuse revient au forage. Bouger la tige pendant que la tête la tient est une faute. Quand le bac est vide, les scénarios de livraison disent de faire le scénario 7. Quand les mâchoires butent sur les tiges voisines en s'ouvrant, le message dit de lever un peu le grappin. Avant de refuser un trajet, la TRAJECTOIRE le vérifie de près. La recherche d'une mise à jour ne cause plus d'erreur sans réseau.

Depuis la version 1.145.0, la batterie de la télécommande se vide pendant le travail (autonomie supposée de 10 h : le manuel ne la donne pas). Son niveau est en haut à gauche de l'écran de la télécommande et en bas de l'IHM. Sous 10 %, un message avertit. À plat en À DISTANCE, c'est un arrêt d'urgence du RodBot et de la foreuse (10.1). Le bouton 🔋 sous la télécommande prend la batterie chargée du coffret (10.2). Le scénario 8 apprend la procédure 10.1 : LOCAL, télécommande éteinte par son arrêt d'urgence, batterie changée, télécommande rallumée et appairée, voyant Radio vert au panneau, retour À DISTANCE et réarmement. La foreuse ne s'arrête pas. Batterie retirée en À DISTANCE, ou télécommande éteinte avant de passer en LOCAL : faute majeure. Le scénario 9 tire une panne du guide de dépannage (section 12), jamais deux fois de suite la même : télécommande éteinte au passage À DISTANCE, arrêt d'urgence du châssis ou des leviers, arrêt d'urgence de la télécommande, interrupteur d'inclinaison, batterie à plat, clé absente, circuit de sécurité ouvert, mode tortue. Le symptôme est donné au départ. La cause et la page du guide sont données au résultat.

Depuis la version 1.146.0, le scénario 10 apprend les vérifications du début de quart (manuel 13.2). L'opérateur teste les quatre arrêts d'urgence (2.4) : télécommande (en À DISTANCE), panneau, châssis et leviers. Chaque essai compte s'il arrête un RodBot réarmé ; entre deux essais, il faut déverrouiller et réarmer. Ensuite, sans tige, il bouge chaque articulation dans les deux sens, puis ferme et rouvre le grappin. Une fois sur deux, un arrêt d'urgence est défectueux : il s'enfonce sans rien couper. Il faut alors cesser d'utiliser le RodBot (2.3) et appuyer sur « Signaler un problème » (13.2). Utiliser le RodBot après avoir constaté le défaut est une faute critique. Le défaut et les pages du manuel sont donnés au résultat.

Depuis la version 1.147.0, le menu des scénarios montre la progression de l'apprenant (`progres.js`) : le meilleur résultat de chaque scénario (✅ réussi ou 🛑 à reprendre), le nombre de scénarios réussis et le scénario à faire ensuite, bordé de jaune. Les résultats restent sur l'appareil. Sur une tablette partagée, « Effacer mes résultats » (deux touchers) remet tout à zéro pour le prochain opérateur. Un scénario est réussi avec toutes les étapes, 70 % ou plus et aucune faute critique. Toucher les conduites du toit (manuel, page 55) ou rouler avec le mât levé (page 53) met le scénario « À reprendre », même avec une bonne note : le résultat dit pourquoi, donne la page et dit quoi refaire. La note montrée avec ✅ est toujours celle d'un essai réussi. Un contact ne compte que si le mât ou la tige touche vraiment la conduite, et le mât baissé dans la pose de transport (à 5° près) n'est jamais « levé ».

Depuis la version 1.148.0, l'IHM du panneau 24 V a un écran de réglages (bouton « Paramètres système ») : la courbe des manettes du manuel (8.4), de 0 (linéaire) à 3. Les niveaux 1 à 3 donnent plus de précision au début de la course, utile au doigt sur une tablette ; manette à fond, la vitesse est la même. Les formes des courbes sont estimées (puissances 1, 1,5, 2 et 2,5) : le manuel montre l'écran sans les décrire. Le choix est gardé sur l'appareil, comme un réglage de la machine.

Depuis la version 1.149.0, les flèches en haut à droite de l'écran de réglages mènent au deuxième écran du manuel (7.1.4) : la limite des consignes de valve (8.5). Pour chaque fonction (les six articulations, le déplacement lent et les stabilisateurs), on touche la valeur, on tape le nouveau pourcentage au pavé numérique, puis Entrée. De 10 à 100 % ; hors de ces bornes, la valeur est refusée. « Valeurs par défaut » remet tout à 100 % (valeurs d'usine supposées : le manuel ne les donne pas). La limite réduit la vitesse, manette à fond, en déplacement lent et pour les stabilisateurs. Depuis la 1.156.0, elle vaut aussi pour le mât en DIRECT, LINÉAIRE et TRAJECTOIRE ; elle s'ajoute à la courbe des manettes et à la tortue. Les réglages restent sur l'appareil.

Depuis la version 1.150.0, le bouton « Alarmes » sous l'IHM ouvre l'écran ALARMES du manuel (7.1.7), en trois pages : défauts système, avertissements système et informations système. Un levier manuel touché en À DISTANCE (11.4) cause un arrêt de protection et le défaut 107RBFC du bloc de valves du mât (exemple de la page 28). Le défaut est actif tant que l'arrêt dure, puis inactif, en attente de confirmation, après LOCAL et réarmement. Actif ou inactif, il doit être effacé (toucher la ligne, puis « Effacer le défaut ») avant que la télécommande commande de nouveau. L'écran de la télécommande affiche alors DÉFAUT. « Historique des défauts » garde l'heure de chaque défaut et de son effacement. Le scénario 9 a une dixième panne : un défaut attend au tableau (guide de dépannage, « Il y a une défaillance dans le système », p. 68). Les pages des avertissements et des informations ne sont pas montrées par le manuel : elles reprennent ce que le simulateur affiche ailleurs.

Depuis la version 1.151.0, le bouton « Diagnostics » sous l'IHM ouvre les trois écrans de diagnostic du manuel (section 9), qui informent seulement. Les flèches changent d'écran. Codeurs : la lecture de chaque articulation, comptée depuis son point zéro (8.1), en degrés ou en mm pour le télescope. Valves : les douze valves (101 à 112) avec la position du tiroir et leur état. Le verrouillage du manuel est reproduit : en mode MÂT, les valves du mode ralenti et des stabilisateurs (108 à 112) perdent la communication et sont rouges ; en mode ralenti ou stabilisateurs, ce sont celles du mât. C'est normal ; une valve rouge dans son propre mode signale un problème (le défaut 107RBFC met les valves du mât en défaut). En LOCAL, les leviers manuels déplacent les tiroirs à l'écran. Système électrique : relais de sécurité, signal de vie du PPU, interrupteur LOCAL et autres entrées, avec la charge du processeur (valeur d'exemple). Le sens de lecture des codeurs J5 et J6 est supposé.

Depuis la version 1.152.0, le scénario 9 (dépannage) a une onzième cause, tirée du guide (section 12, p. 68) : un codeur du mât en défaut. Symptôme : le RodBot ne marche ni en LINÉAIRE ni en TRAJECTOIRE ; DIRECT marche encore. Le voyant du système de l'IHM est rouge. L'écran des codeurs (📊 Diagnostics) montre le codeur en rouge, sans lecture ; l'écran de la télécommande affiche « ? » pour cette articulation. L'opérateur ne répare pas un codeur ni son câblage : il regarde l'écran des codeurs, puis touche « 📋 Signaler un problème ». Le scénario s'arrête alors (RodBot hors service, 2.3). Bouger le RodBot après avoir vu le codeur en défaut est une faute. Le bouton « Signaler » est refusé pour les dix autres causes, qui se corrigent sur place.

Depuis la version 1.153.0, le bouton « Vue TRAJECTOIRE » sous l'IHM ouvre la vue du manuel (7.1.8) : le modèle 3D en temps réel du mât et des obstacles, tel que le logiciel de trajectoire les voit (p. 29). Quatre caméras ; on touche une vue pour l'agrandir, puis encore pour revenir aux quatre vues (les boutons Caméra 1 à 4 font de même, au clavier). Objets : LIMITE SUPÉRIEURE et LIMITE INFÉRIEURE en violet (dès qu'elles sont enregistrées), RodBot et bac à tiges en rouge, mât de forage en vert, mât du RodBot en rouge vif, et les points enregistrés avec leur nom. La trajectoire évite seulement ces objets : un autre obstacle demande des points de plus (POINT 1, POINT 2). Le mât suit les lectures des codeurs : avec un codeur en défaut (scénario 9), son articulation reste à la dernière lecture et la vue ne suit plus le vrai mât (« comparez la visualisation à la position réelle », p. 68). La vue est dessinée seulement quand elle est à l'écran, dans un seul canevas.

Depuis la version 1.154.0, deux boutons de plus sous l'IHM, dans l'ordre de la barre latérale du manuel (p. 25) : « Étalonnage » (cadenas tant que personne n'est connecté) et « Connexion ». La connexion (7.1.5) demande le nom d'utilisateur et le mot de passe de l'annexe A du manuel ; elle dure jusqu'à la déconnexion ou la fin du scénario. L'écran d'étalonnage (8.1, 8.2, image p. 30) lit les six codeurs ; le bouton ZÉRO (pas pour le télescope) met la lecture à 0 là où est l'articulation : il faut d'abord l'amener à sa butée de point zéro (p. 31). Un point zéro réglé ailleurs décale la lecture, et le contrôleur travaille sur la lecture : points enregistrés, trajets, ligne droite, écran de la télécommande, vue TRAJECTOIRE et limites de pivotement. Les limites de pivotement (10° et 320° d'usine, lues au codeur J1) se changent au pavé numérique ; elles arrêtent le pivotement commandé à distance, pas les leviers manuels, et un trajet vers un point au-delà est refusé. « Neutraliser les limites » laisse aller jusqu'aux butées mécaniques tant que l'écran d'étalonnage reste affiché. « Rétablir les limites par défaut » remet 10° et 320°. Chaque scénario commence étalonné, limites d'usine, personne connecté. La ligne des articulations de l'écran de la télécommande montre maintenant les mêmes lectures de codeurs que l'IHM (165°, 62°, 0 po, 96°, 180°, 20° au départ) ; la vraie télécommande (p. 24) ne les montre pas : c'est une aide de formation.

Depuis la version 1.155.0, le scénario 9 (dépannage) tire deux pannes de plus, prises au guide p. 69. « Limites trop serrées » : les limites de pivotement sont à 110° et 220°, le mât n'atteint plus la foreuse ; on se connecte et on rétablit 10° et 320° à l'écran d'étalonnage (8.2). « Codeur glissé sur son arbre » : un des cinq codeurs qui ont un ZÉRO lit 8 à 15° de travers ; les trajets vont au mauvais endroit et la vue TRAJECTOIRE ne montre pas le mât où il est. On refait son point zéro : l'articulation à sa butée de point zéro, puis ZÉRO (8.1). Pour J1, il faut parfois neutraliser les limites pour atteindre la butée. L'écran d'étalonnage rappelle la butée de point zéro de chaque articulation (image p. 31). La rotation J5 fait un tour complet : ses deux butées lisent pareil.

Depuis la version 1.156.0, le bouton « 🆘 Que faire ? » sous la télécommande dit pourquoi la machine ne bouge pas, et quoi faire : VEILLE, panneau en LOCAL, télécommande éteinte ou pas appairée, arrêt d'urgence (lequel), réarmement, défaut à effacer, démarrage de l'IHM. Un geste ignoré donne le même message, avec la prochaine étape 👉. En dépannage (scénario 9), l'aide renvoie au guide, sans donner la cause. Quand le grappin touche les tiges, aimant éteint, le message rappelle de mettre l'aimant SOUS TENSION (touche M). Avec une souris seule, un clic sur PINCE le garde enfoncé 4 s, le temps de pousser le levier OUVRIR. Le panneau 24 V ouvert ne couvre plus la télécommande : barre latérale à gauche comme sur l'IHM (p. 25), commandes sur une rangée. La limite des consignes de valve vaut aussi en LINÉAIRE et en TRAJECTOIRE. Corrections : limites de pivotement cohérentes avec un codeur décalé, historique des alarmes fermé au changement de scénario, mode VEILLE affiché au lieu de DÉFAUT, IHM inutilisable pendant son démarrage, pavé numérique sur clavier AZERTY.

Depuis la version 1.157.0, la foreuse est une vraie Cubex 5200 (modèle 3D du manuel, allégé pour le téléphone) : porteur à chenilles, mât roulé de 28° par l'actionneur rotatif, pied au sol. Le RodBot livre et reprend les tiges dans le mât : la tête de rotation descend sur son chariot, les deux moitiés des tables s'ouvrent pour le forage et se referment pour casser le joint. La console de commande n'est pas montrée.

Depuis la version 1.158.0, la Cubex a l'usure d'une foreuse en service sous terre : boue grise séchée sur les chenilles et le bas du porteur, éclaboussures plus haut, poussière de roc sur les dessus, peinture délavée et crasse en taches. Tout est calculé dans le shader (aucune texture à charger).

Depuis la version 1.159.0, le trou de la Cubex a un vrai tas de déblais (poudre de roc pâle, bosselée, texture du sol de la galerie) à la place du disque lisse, et les phares de travail de la Cubex sont allumés.

Depuis la version 1.160.0, les quatre boyaux de la tête de rotation de la Cubex (modèle « tête → platine ») suivent le chariot le long du mât : ils partent du dessus du moteur de rotation et redescendent à la platine, avec une boucle qui pend sous leur poids.

Depuis la version 1.161.0, la Cubex est plus légère pour les téléphones (cubex5200-v2.glb : 294 000 triangles au lieu de 467 000, 6,3 Mo au lieu de 11 Mo) : le mât, la tête et les tables gardent leur détail, le porteur et les chenilles (vus de plus loin, couverts de boue) sont simplifiés. L'ancien fichier est retiré du cache des appareils.

Depuis la version 1.162.0, le mât de la Cubex, sa tête de rotation et ses tables ont des coulées de graisse et d'huile brun-noir et luisantes, comme une foreuse en service.

Depuis la version 1.163.0, la console IP67 de la Cubex est de retour (manuel, vue générale) : sur son tabouret entre la machine et le mur, avec son câble posé au sol jusqu'à la prise du porteur.

Depuis la version 1.164.0, la boue et la graisse de la tête de rotation, de la broche et des tables sont attachées à la pièce : elles suivent la tête quand elle monte au lieu de rester dans l'air de la galerie.

Depuis la version 1.165.0, la télécommande 3D posée devant l'opérateur reprend la photo du manuel (p. 21) : face, écran, capuchons des manettes, grande poignée. Ses manettes, interrupteurs et boutons bougent avec les gestes de l'apprenant, son voyant et son écran suivent ceux de la télécommande à l'écran. Le bouton Vue passe par « Vue : télécommande » : l'opérateur baisse les yeux sur elle, sans quitter son poste.

Depuis la version 1.166.0, la livraison des tiges marche de nouveau avec la Cubex 5200 (scénarios 2 à 7). Le volume de contact de la Cubex suit maintenant sa vraie forme : le porteur en marches, le mât en tranches avec son actionneur rotatif. Avant, une boîte trop grosse arrêtait le pivotement du mât vers 55°, loin de la machine. La tête de rotation se gare plus bas qu'avant : présentez la tige juste sous elle, puis pivotez un peu pour dégager après la livraison.

Depuis la version 1.167.0, le simulateur aide mieux un débutant (cinq apprenants novices simulés ont joué les dix scénarios) :
- 🆘 Que faire ? pense d'abord à la sécurité. Personne dans la zone : lâchez les manettes. Arrêt d'urgence sans effet : ne bougez plus.
- Au démarrage, 🆘 dit de préparer la télécommande pendant que l'IHM démarre. Sinon, il donne l'étape en cours.
- 🆘 explique aussi une tige qui touche, une butée en mode LINÉAIRE et une tige échappée.
- Les messages disent le geste à faire, avec 👉. Un message n'est plus répété, et la note n'est plus cachée.
- Une collision compte une seule faute, même si l'apprenant pousse longtemps.
- Scénario 4 : une LIMITE SUPÉRIEURE trop basse est refusée. Un point refusé s'affiche ⚠ sur la télécommande.
- Scénario 7 : une tige posée hors du bac ne valide plus l'étape. Scénario 9 : un point zéro déréglé empêche la remise au travail.
- Scénario 6 : la personne entre après le levage de la tige. Scénario 5 : la zone jaune accepte un arrêt en ligne droite.
- Au doigt : la palette du grappin répond à un simple appui, 🆘 reste visible, les mots LOCAL et À DISTANCE se touchent, et les consignes ne parlent plus du clavier.
- Sur téléphone, la vue montre mieux la machine, le bac et la foreuse.

Depuis la version 1.168.0, la télécommande 3D se manipule au doigt ou à la souris :
- On glisse les manettes, on touche les interrupteurs, on tient PINCE et COMMENCER. Les flèches ↺ ↻ tournent un pommeau.
- En vue télécommande, la télécommande à l'écran se replie. Un bouton la rouvre.
- Le bouton rouge 🆘 Aide, en haut, dit pourquoi la machine ne bouge pas. Un anneau jaune pulse sur la commande à utiliser, avec un mot court (👉 Touchez DIRECT).
- Le repère s'allume seul après 12 secondes sans progrès, ou quand un geste est ignoré. Il suit l'étape suivante, puis s'éteint.
- Jamais de repère au scénario 9 (dépannage) ni au scénario 10 (vérifications).

Depuis la version 1.169.0, l'opérateur peut se déplacer autour du RodBot, télécommande en main :
- Touchez 🚶 Se déplacer, ou la touche P. Un plan vu de dessus montre la machine, la zone du mât, vous et quatre places numérotées.
- Places sûres : poste habituel, côté bac, côté foreuse, arrière. Toutes sont hors de la zone du mât. Vert : permis. Gris : refusé.
- L'opérateur marche à pas normal, les yeux sur la machine. Il porte le trépied et le repose devant lui. La vue et la télécommande 3D le suivent.
- Il ne part pas si une manette ou un levier est tenu, si le mât bouge ou si la machine roule. Une commande donnée en route l'arrête sur place.
- Dans la zone du mât, un message rouge dit de se déplacer. Commander le mât à cet endroit est une faute.
- En mode DÉP. LENTE, seule la place arrière est permise. Quand la machine roule, restez derrière elle.

Version d'essai : les courses du poignet, de la rotation et de l'inclinaison de la pince sont estimées, à confirmer sur la machine.

## Pince v1.135.0

Les mâchoires sont refaites d'après les images du manuel de l'opérateur (p. 31, 52 et 54). Fermées, les griffes entourent la tige de 5 po sous son équateur, avec un patin vert au bout. Ouvertes, elles passent par-dessus les tiges voisines du bac plein : l'aimant peut se poser sur une tige serrée entre deux autres. La barre en T du vérin mène les deux mâchoires par un axe dans une lumière (`JAW` dans `3d/eclate/asm/gripper.js`). Les formes sont estimées et signalées dans les fiches.

`rig.js` accepte une table de correspondance (`map`) pour une cinématique non linéaire, et `setJoint(id, valeur)` pilote une seule articulation.

## Atelier 3D v1.133.0

L'[atelier 3D](3d/) tourne sur le modèle neuf, le même que celui de la vue éclatée. Les 4 exercices, la visite guidée, les fiches et les 41 repères sont conservés (`3d/js/viewer-v6.js`, `3d/js/hotspots-v41.js`). Le modèle est articulé : tourelle, flèche et vérins de levage, poignet, rotation et inclinaison de la pince, mâchoires, stabilisateurs. La porte du coffret s'ouvre. Les 12 leviers, les manettes et les boutons bougent.

La télécommande suit la photo du manuel opérateur (p. 21) : 3 manettes (JS1, JS2, JS3), 8 interrupteurs, 3 boutons ronds, arrêt d'urgence et 7 boutons de côté.

La machine qui tourne sur l'accueil utilise le même moteur. L'ancienne réplique GLB (V40, model-viewer) est retirée : 1,1 Go de moins dans le dépôt. L'APK passe d'environ 970 Mo à environ 100 Mo. Les pages `3d/replique.html` et `3d/atelier.html` renvoient vers l'atelier. L'appareil efface l'ancien modèle de son cache à la mise à jour.

## Vue éclatée 3D v1.131.1

La [vue éclatée](3d/eclate.html) montre la machine reconstruite d'après les dessins du manuel de pièces PM10654 R0. Chaque ensemble s'écarte avec un curseur. Chaque pièce porte son numéro du manuel. Une pièce touchée affiche sa fiche : numéro de pièce, quantité, tableau de nomenclature et pièces de rechange critiques.

Le modèle est construit par code (dossier `3d/eclate/`), sans fichier GLB. Les boyaux hydrauliques sont dessinés pour référence. Les formes cachées ou non cotées sont estimées et signalées dans les fiches. La page fonctionne hors ligne une fois chargée.

Liens : [application de formation](https://frankyray21.github.io/RodBot/) · [atelier 3D](https://frankyray21.github.io/RodBot/3d/) · [vue éclatée](https://frankyray21.github.io/RodBot/3d/eclate.html)

## Lancer en local

Aucune étape de construction, aucune dépendance pour le site. Il faut un serveur HTTP : ouvert
en `file://`, `index.html` ne charge ni la 3D, ni le simulateur, ni le mode hors ligne.

```bash
python3 -m http.server 8000
# puis http://localhost:8000
```

## Architecture

| Fichier ou dossier | Rôle |
|---|---|
| `index.html` | Coquille de page et gabarits déclaratifs FR et EN (`rb-template`, `rb-template-en`). |
| `app.js` | Moteur de rendu du gabarit (`{{ }}`, `<sc-if>`, `<sc-for>`, `onClick`, `onInput`) et logique : 8 modules, quiz, suivi, attestations. |
| `interface.js`, `interface.css` | Recherche, focus, fenêtres, navigation mobile. |
| `styles.css`, `fonts/` | Styles de base et polices locales. |
| `scene3d.js` | Machine 3D de l'accueil, chargée à la demande. |
| `pdf.js` | Attestation PDF faite sur l'appareil. |
| `sw.js` | Hors ligne : `CORE` (code, renouvelé à chaque version) et `PRECACHE` (tout le contenu). |
| `3d/` | Atelier 3D et vue éclatée. `3d/js/i18n.js` : textes anglais de l'atelier. Chaque page qui montre la machine (`index.html`, `3d/index.html`, `3d/eclate.html`) nomme la version de ses modules dans sa carte d'importation : un nouveau module doit y être ajouté. |
| `simulateur/` | Simulateur opérateur. |
| `worker/` | Worker Cloudflare qui relie le site à Airtable. |
| `apk/` | Application Android (Capacitor). |
| `img/manual/`, `img/manual-en/` | Pages du manuel, FR et EN. `img/fig/`, `img/fig-en/` : figures des leçons. |
| `tests/` | Essais : `node --test tests/*.test.cjs`. |

Le moteur fait un rendu complet à chaque action (clic) et une mise à jour « douce »
en place pendant la saisie continue (curseurs), pour un glissement fluide.

## Plein écran de l'atelier 3D (1.93.0)

Le bouton ⛶ du visualiseur passe en plein écran natif. Depuis la 1.93.0 le
modèle occupe **toute** la hauteur de l'écran, au lieu de 62 % avec le titre
et la barre de modes au-dessus.

- L'en-tête, le titre, la barre de modes et le pied de page s'effacent.
- Les commandes et les repères restent, posés par-dessus le modèle.
- La visite guidée se superpose en bas ; les commandes se placent au-dessus
  d'elle, quelle que soit sa hauteur (variable `--tour-h`).
- Plus rien ne défile : le modèle est le seul écran.
- Sur un téléphone tenu debout, la rotation en paysage est demandée
  (`screen.orientation.lock`) : la machine est large, elle y paraît deux fois
  plus grande. L'appareil qui refuse garde son orientation, sans erreur.
- On sort par le bouton ⛶ ou par la touche Échap.
- **Le bouton ne dépend plus de l'API du navigateur** (1.94.0). Quand
  `requestFullscreen` manque (iPhone) ou est refusée, la page passe en plein
  écran par la seule mise en page. Le modèle occupe l'écran dans les deux cas ;
  seules les barres du téléphone restent visibles dans ce mode de repli.
- Les hauteurs ont un repli `100vh` avant `100svh`, pour les navigateurs
  d'avant 2022.

## Interface v1.60.0

- Accès direct aux modules, à la pratique, au suivi et aux documents.
- Recherche bilingue dans les titres des leçons, leur texte et les numéros de page du manuel.
  Les questions et réponses des quiz ne sont pas indexées.
- Navigation entre leçons, clavier et fenêtres accessibles.
- Tour guidé à la demande, sans interruption à la première visite.
- Cache hors ligne isolé des autres sites du même domaine.

Voir la section « Hors ligne » ci-dessous pour ce qui fonctionne sans réseau.

## Hors ligne (version 1.88.0)

Le site est conçu pour la mine, sans réseau :

- Le service worker (`sw.js`) télécharge tout le contenu en arrière-plan à la
  première visite : leçons, images du manuel FR et EN, figures, PDF, **éclairage
  de la 3D, personnage et textures du simulateur** (environ 120 Mo au total ; le modèle 3D est du code). Depuis la 1.95.0 il n'y a
  plus rien à demander séparément : l'atelier 3D marche sous terre comme le
  reste.
- La carte **« Hors ligne »** (accueil, section Documents) montre l'avancement
  (fichiers prêts / total) et dit **« Prêt pour le terrain »** quand tout est
  sur l'appareil. Bouton « Tout télécharger » pour relancer. S'il manque de la
  place, la carte le dit et offre « Réessayer ».
- Le stockage persistant est demandé au navigateur : Android ne purge pas le
  contenu quand la place manque.
- Les polices (Heebo, Barlow) sont dans `fonts/` : aucune ressource externe.
- Les attestations et les avis envoyés sans réseau sont gardés sur l'appareil
  (`rodbot_outbox_v1`) et partent tout seuls au retour du réseau.
- L'attestation PDF est générée sur l'appareil (`pdf.js` maison, sans réseau).
- Hébergeur en panne (erreur 5xx) : la page s'ouvre avec la copie de l'appareil.

Seuls l'envoi vers Airtable, les suggestions de noms et l'historique de suivi
demandent une connexion.

## Installer l'app sur l'appareil (PWA)

Une bannière rouge et noire s'affiche en haut de l'accueil : **« Installez
l'app sur cet appareil »**, avec le bouton **Installer maintenant**. Elle
déclenche l'invite du navigateur, ou explique la marche à suivre si le
navigateur ne la propose pas.

La bannière disparaît d'elle-même une fois l'app installée (mode plein
écran), dans l'APK Android, et quand l'opérateur la ferme avec le ✕ (son
choix est gardé dans `rodbot_pwa_ferme`).

Rien à télécharger : l'adresse du site est le lien d'installation.

## Application Android (APK)

Le dossier `apk/` contient une enveloppe [Capacitor](https://capacitorjs.com)
qui embarque **tout le site et tout son contenu** (environ 111 Mo) dans une
application Android. Elle fonctionne à 100 % sans réseau dès l'installation.

- **Téléchargement** : à chaque push sur `main`, GitHub Actions
  (`.github/workflows/android-apk.yml`) construit et signe l'APK, puis le
  publie dans la Release `apk-latest`. Lien stable :
  `https://github.com/Frankyray21/RodBot/releases/download/apk-latest/RodBot-LP.apk`
- **Depuis le site** : bouton **« Android ↓ »** dans le menu du haut, ou
  section *Documents* → carte **« App Android (APK) »**.
  Bouton **Télécharger** (lien direct) et bouton **Code QR**, qui ouvre une
  fenêtre expliquant ce qu'est un APK, avec les 4 étapes d'installation et le
  code à scanner avec la tablette. Le code QR (`qr-apk-android.svg`) pointe
  vers le lien stable et reste lisible hors ligne. Pour le regénérer :
  `pip install segno && python3 apk/scripts/generer-qr.py`.
- **Installation** : ouvrir le fichier sur la tablette, accepter les « sources
  inconnues ». Une nouvelle version s'installe par-dessus l'ancienne, sans
  désinstaller (le `versionCode` suit `APP_VERSION`).
- **Dans l'app** : pas de service worker ni de téléchargement ; les PDF
  s'ouvrent avec le lecteur du téléphone ; l'attestation PDF aussi.
  « Retour » recule d'un écran (`MainActivity.java`) ; à l'accueil, il quitte l'app.
- **Signature** : clé de développement publique dans `apk/android/keystore/`
  (voir son README pour passer à une clé privée via les secrets du dépôt).
- **Construire soi-même** (Android SDK requis) :

```bash
cd apk && npm ci && npm run apk
# -> apk/android/app/build/outputs/apk/release/app-release-signed.apk
```

## Tests locaux

Avec Node.js installé, lancer `node --test tests/*.test.cjs`.
Les tests utilisent des réponses simulées et n'écrivent rien dans le registre des travailleurs.

## Déploiement (GitHub Pages)

Le site est du HTML statique servi directement depuis la branche. Dans
**Settings → Pages** :

1. **Source** : « Deploy from a branch ».
2. **Branch** : `main`, dossier `/ (root)`. La branche par défaut historique n'est pas la branche publiée.
3. **Save**.

Le fichier `.nojekyll` garantit que GitHub sert les fichiers tels quels (sans
traitement Jekyll). Le site apparaît ensuite sur `https://<utilisateur>.github.io/RodBot/`.

Le site étant entièrement statique, il peut aussi être déposé tel quel sur Netlify,
Vercel, Cloudflare Pages, etc.
