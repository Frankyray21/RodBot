/* Aides d'interface. Aucun contenu de quiz ni aucune requête vers le registre. */
(function (root) {
  'use strict';
  function normalize(value) { return String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(); }
  /* Mots de mine, en français et en anglais, pour une même pièce : « boyau » trouve « flexible ». */
  var PAREILS = [
    ['boyau', 'flexible', 'tuyau', 'hose', 'tether'], ['jack', 'stabilisateur', 'stabilizer', 'outrigger'],
    ['pince', 'grappin', 'machoire', 'gripper', 'grapple', 'jaw'], ['panier', 'bac', 'basket', 'tub', 'bin', 'rack', 'tray'],
    ['epaule', 'shoulder', 'hoist'], ['bascule', 'toggle', 'rocker'],
    ['bras', 'mat', 'fleche', 'boom', 'mast', 'arm'], ['path', 'trajectory', 'trajectoire'], ['klaxon', 'avertisseur', 'horn'],
    ['pile', 'batterie', 'battery'], ['chenille', 'track', 'tram', 'crawl'],
    ['panne', 'depannage', 'depanner', 'defaut', 'probleme', 'breakdown', 'troubleshooting', 'troubleshoot', 'fault', 'problem'],
    ['rearmer', 'rearmement', 'reinitialiser', 'reinitialisation', 'reset'], ['remorquer', 'remorquage', 'tow', 'towing'],
    ['coince', 'coincer', 'bloque', 'bloquer', 'jam', 'stuck', 'jammed', 'telescope sticks', 'liberer la tige', 'release the rod'], ['estop', 'arrets d urgence', 'arret d urgence', 'emergency stop'],
    ['robot', 'rodbot', 'machine'], ['bouger', 'bouge', 'mouvement', 'move', 'movement', 'motion'],
    ['personne', 'personnel', 'travailleur', 'quelqu', 'gens', 'nobody', 'somebody', 'someone', 'person', 'people', 'worker'], ['zone', 'area'], ['seul', 'seule', 'itself', 'alone'],
    ['inattendu', 'imprevisible', 'unexpected', 'unpredictable'], ['injection', 'injecter', 'inject'], ['laver', 'lavage', 'nettoyer', 'nettoyage', 'wash', 'washing', 'clean', 'cleaning'],
    ['joystick', 'manette'], ['recharger', 'recharge', 'recharging', 'chargeur', 'charging'], ['morte', 'a plat', 'dead', 'flat'],
    ['repond', 'repondre', 'respond', 'responding', 'rien ne bouge', 'nothing moves', 'ne s allume pas', 'won t turn on'],
    ['noncommande', 'tout seul sans commande', 'by itself with no command', 'sans commande', 'uncommanded', 'involontaire', 'unintended'],
    ['lever', 'monte', 'monter', 'leve', 'soulever'], ['raise', 'lift'], ['la tige peut tomber', 'tomber', 'tombe', 'chute', 'echapper', 'echappe'], ['the rod can fall', 'drop', 'dropped', 'fall', 'falling'],
    ['motdepasse', 'password', 'connexion administrateur', 'administrator login'], ['status', 'state', 'etat', 'statut'], ['staging', 'attente', 'wait', 'waiting'],
    ['associe', 'associer', 'appairer', 'appairage', 'jumeler', 'jumelage', 'pair', 'pairing'], ['pente', 'max grade', 'slope', 'grade', 'rampe', 'ramp']
  ];
  /* Expressions qui valent un seul mot. */
  var EXPRESSIONS = [[/\b(js|j|u) (\d)\b/g, '$1$2'], [/\be stop\b/g, 'estop'], [/\bdurgence\b/g, 'urgence'], [/\bmots? de passe\b/g, 'motdepasse'], [/\bnon commandee?s?\b/g, 'noncommande'], [/\bpipe tub/g, 'tub'],
    [/\b(batterie|pile)( est)? (vide|dechargee|finie)\b/g, 'batterie morte'], [/\bbattery( is)? (empty|drained)\b/g, 'dead battery'], [/\brampe?s?\b/g, 'pente'],
    [/\b(sou)?lever (la machine|le rodbot|le robot)\b/g, 'levage machine'], [/\blift(ing)? the (machine|rodbot|robot)\b/g, 'lifting machine']];
  /* Petits mots d'une phrase, laissés de côté : « quoi faire si le robot ne bouge plus » cherche « robot » et « bouge ». */
  var PETITS = ' a ai au aux ce ces comment d dans de des du elle en est et faire il ils j je l la le les ma me mes mon n ne on ou pas plus pour quand que qu quoi s sa se ses si sur tout toute un une votre vous and are do does for how i if in is it my not of or that the this to what when why with you your ';
  function motsCherches(query) {
    var tous = EXPRESSIONS.reduce(function (q, e) { return q.replace(e[0], e[1]); }, normalize(query)).split(' ').filter(Boolean);
    var utiles = tous.filter(function (w) { return PETITS.indexOf(' ' + w + ' ') === -1; });
    return utiles.length ? utiles : tous;
  }
  /* Phrases d'une leçon, prêtes pour la recherche. */
  function phrases(liste) { return liste.map(function (t) { return { texte: t, mots: ' ' + normalize(t) + ' ' }; }); }
  /* Le mot lui-même : le pluriel et le féminin ne comptent pas. « eau » et « panne » ne sont pas « panneau ». */
  function exact(mots, w) { return ['', 's', 'x', 'e', 'es'].some(function (fin) { return mots.indexOf(' ' + w + fin + ' ') !== -1; }); }
  /* Un morceau de mot, ou un mot de la même famille : « remorquer » trouve « remorquage ». Court, il doit commencer le mot. */
  function partiel(mots, w) {
    var racine = w.replace(/(er|e)$/, '');
    if (racine.length < 5) racine = w;
    return mots.indexOf(racine.length >= 5 ? racine : ' ' + racine) !== -1;
  }
  /* Où est le mot ? 0 : titre de la leçon ; 1 : son texte ; 2 : titre du module, ou morceau d'un titre ; 3 : morceau du texte. */
  function chercherMot(word, titre, module, liste) {
    var w = (word.length > 3 ? word.replace(/[sx]$/, '') : word).replace(/ee$/, 'e');
    var formes = [w].concat(PAREILS.find(function (g) { return g.indexOf(w) !== -1 || g.indexOf(word) !== -1; }) || []);
    // Dans une famille, le mot le plus proche d'abord : « panne » donne le guide de dépannage avant les défauts.
    function dans(mots, test) { return formes.findIndex(function (f) { return test(mots, f); }); }
    function phrase(rang, test) {
      for (var i = 0; i < formes.length; i++) {
        var vue = liste.find(function (p) { return test(p.mots, formes[i]); });
        if (vue) return { rang: rang + i / 100, phrase: vue };
      }
      return null;
    }
    var place = dans(titre, exact);
    if (place !== -1) return { rang: place / 100 };
    var vue = phrase(1, exact);
    if (vue) return vue;
    if (dans(module, exact) !== -1 || partiel(titre, w) || partiel(module, w)) return { rang: 2 };
    return w.length > 3 ? phrase(3, partiel) : null;
  }
  /* Fautes entre deux mots : une lettre de trop, de moins, inversée, ou un son voisin (« s » et « z ») compte 1 ; une autre lettre compte 2 (« papier » n'est pas « panier »). */
  var SONS = ['aeiouy', 'cksqz', 'gj'];
  function ecart(a, b) {
    a = a.replace(/ph/g, 'f'); b = b.replace(/ph/g, 'f');
    var avant2, avant = [], ligne, i, j;
    for (j = 0; j <= b.length; j++) avant.push(j);
    for (i = 1; i <= a.length; i++) {
      ligne = [i];
      for (j = 1; j <= b.length; j++) {
        ligne[j] = Math.min(avant[j] + 1, ligne[j - 1] + 1, avant[j - 1] + (a[i - 1] === b[j - 1] ? 0 : SONS.some(function (s) { return s.indexOf(a[i - 1]) !== -1 && s.indexOf(b[j - 1]) !== -1; }) ? 1 : 2));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) ligne[j] = Math.min(ligne[j], avant2[j - 2] + 1);
      }
      avant2 = avant; avant = ligne;
    }
    return avant[b.length];
  }
  /* Mot mal écrit, absent partout : le mot des leçons le plus proche. « télécomande » cherche « télécommande ». Deux fautes : seulement dans un mot long, au milieu. */
  function motProche(word, mots) {
    if (word.length < 5) return null;
    var limite = word.length < 8 ? 1 : 2, mieux = null;
    Object.keys(mots).forEach(function (m) {
      if (m[0] !== word[0] || Math.abs(m.length - word.length) > 1) return;
      var e = ecart(word, m);
      if (e === 2 && (m.slice(0, 4) !== word.slice(0, 4) || m.slice(-2) !== word.slice(-2))) return;
      if (e <= limite && (!mieux || e < mieux.e || (e === mieux.e && mots[m] > mots[mieux.m]))) mieux = { m: m, e: e };
    });
    return mieux && mieux.m;
  }
  /* contenu(mi, si), facultatif : phrases affichées dans la leçon. Les réponses les plus justes passent en premier. */
  function searchLessons(modules, query, mapPage, contenu) {
    var words = motsCherches(query);
    if (!words.length) return [];
    var vusAilleurs = {}, trouves = chercherMots(modules, words, mapPage, contenu, vusAilleurs);
    if (trouves.length || words.every(function (w) { return vusAilleurs[w]; })) return trouves;
    // Rien : les mots absents partout sont peut-être mal écrits.
    var mots = {}, compter = function (texte) { texte.split(' ').forEach(function (m) { if (/^[a-z]{4}/.test(m)) mots[m] = (mots[m] || 0) + 1; }); };
    modules.forEach(function (module, mi) {
      compter(normalize(module.title + ' ' + (module.short || '')));
      module.sections.forEach(function (lesson, si) { compter(normalize(lesson.title)); (contenu ? contenu(mi, si) : []).forEach(function (p) { compter(p.mots); }); });
    });
    PAREILS.forEach(function (g) { g.forEach(function (m) { if (m.indexOf(' ') === -1 && !mots[m] && m.length > 3) mots[m] = 0; }); });
    var corriges = words.map(function (w) { return vusAilleurs[w] ? w : motProche(w.replace(/[sx]$/, ''), mots); });
    return corriges.every(Boolean) ? chercherMots(modules, corriges, mapPage, contenu, {}) : [];
  }
  function chercherMots(modules, words, mapPage, contenu, vusAilleurs) {
    var results = [], pageSeule = /^p(age)? ?\d+$/.test(words.join(' '));
    modules.forEach(function (module, mi) {
      var titreModule = ' ' + normalize(module.title + ' ' + (module.short || '')) + ' ';
      module.sections.forEach(function (lesson, si) {
        var page = mapPage ? mapPage(lesson.page) : lesson.page;
        var titre = ' ' + normalize(lesson.title + ' page ' + page) + ' ', liste = contenu && !pageSeule ? contenu(mi, si) : [];
        var vus = words.map(function (word) { var v = chercherMot(word, titre, titreModule, liste); if (v) vusAilleurs[word] = true; return v; });
        if (!vus.every(Boolean)) return;
        var result = { module: mi, lesson: si, title: lesson.title, moduleTitle: module.title, page: page };
        // La phrase montrée : celle qui contient le plus de mots cherchés, puis celle du mot trouvé le plus exactement.
        vus.forEach(function (v) { v.mots = v.phrase ? words.filter(function (w) { return chercherMot(w, ' ', ' ', [v.phrase]); }).length : 0; });
        var extrait = vus.filter(function (v) { return v.phrase; }).sort(function (a, b) { return b.mots - a.mots || a.rang - b.rang; })[0];
        if (extrait) result.extrait = extrait.phrase.texte;
        results.push({ rang: Math.max.apply(null, vus.map(function (v) { return v.rang; })), somme: Math.round(100 * vus.reduce(function (t, v) { return t + v.rang; }, 0)), mots: extrait ? extrait.mots : 0, result: result });
      });
    });
    return results.map(function (r, i) { r.i = i; return r; }).sort(function (a, b) { return a.rang - b.rang || a.somme - b.somme || b.mots - a.mots || a.i - b.i; }).map(function (r) { return r.result; });
  }
  var before = null, view = '', ecranVu = '', modalType = '', modalReturns = {}, component = null, panelOpen = false, panelReturn = null;
  function viewKey(c) { return [c.state.view, c.state.activeId, c.state.lang].join('|'); }
  /* L'écran qu'on lit : même clé, ce n'est qu'une mise à jour de cet écran. */
  function ecran(c) { var s = c.state; return [viewKey(c), s.home, s.qIdx, s.graded].join('|'); }
  /* Place du curseur dans un champ qu'on est en train de remplir : le rendu recrée le champ, la frappe continue au même endroit. */
  function curseur(champ) { try { return champ && champ.selectionStart != null ? [champ.selectionStart, champ.selectionEnd] : null; } catch (_) { return null; } }
  function focus(element) { if (element) { try { element.focus({ preventScroll: true }); } catch (_) { element.focus(); } } }
  function beforeRender(app, c) {
    component = c;
    // Chaque toucher redessine toute la page : le fondu ne joue qu'à l'arrivée d'un nouvel écran, sinon tout clignote.
    app.classList.toggle('rb-meme-ecran', ecranVu === ecran(c));
    ecranVu = ecran(c);
    var active = document.activeElement;
    before = { inside: !!(active && app.contains(active)), key: active && active.getAttribute('data-rb-focus'), remoteSpot: !!(active && active.classList.contains('rb-spot')), view: view, curseur: curseur(active),
      suite: !!(active && active.closest('[data-rb-suite]')) };
  }
  function activeModal(app) {
    if (!app) return null;
    return Array.from(app.querySelectorAll('[data-rb-dialog]')).filter(function (el) { return el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden'; }).sort(function (a, b) { return Number(b.style.zIndex) - Number(a.style.zIndex); })[0] || null;
  }
  function afterRender(app, c) {
    component = c;
    var currentView = viewKey(c), changed = view && view !== currentView;
    view = currentView;
    var dialog = activeModal(app), nextType = dialog ? dialog.dataset.rbDialog : '';
    var key = before && before.key;
    if (before && before.remoteSpot) panelReturn = before.key;
    if (panelOpen && !c.state.rrcInfoOpen) key = panelReturn || key;
    panelOpen = !!c.state.rrcInfoOpen;
    if (modalType && modalType !== nextType && !app.querySelector('[data-rb-dialog="' + modalType + '"]')) {
      key = modalReturns[modalType] || key;
      delete modalReturns[modalType];
    }
    if (nextType && nextType !== modalType && !Object.prototype.hasOwnProperty.call(modalReturns, nextType)) modalReturns[nextType] = before && before.key;
    app.querySelectorAll('main h1').forEach(function (heading) { heading.tabIndex = -1; });
    app.querySelectorAll('[data-rb-inert]').forEach(function (node) { node.inert = false; node.removeAttribute('data-rb-inert'); });
    if (dialog) {
      dialog.setAttribute('role', 'dialog'); dialog.setAttribute('aria-modal', 'true');
      if (nextType === modalType) dialog.classList.add('rb-deja');   // déjà ouverte : elle ne rejoue pas son arrivée
      var names = { manual: ['Manuel de l’opérateur', 'Operator manual'], image: ['Image agrandie', 'Enlarged image'], remote: ['Commande de la télécommande', 'Remote control command'], install: ['Installer l’application', 'Install the app'] };
      // Une fenêtre qui porte déjà son titre dans le gabarit (quiz, app Android, rappel) le garde.
      if (names[nextType] || !dialog.getAttribute('aria-label')) dialog.setAttribute('aria-label', (names[nextType] || ['Information','Information'])[c.state.lang === 'en' ? 1 : 0]);
      var branch = dialog;
      while (branch && branch !== app) {
        Array.from(branch.parentElement.children).forEach(function (node) { if (node !== branch) { node.inert = true; node.setAttribute('data-rb-inert', ''); } });
        branch = branch.parentElement;
      }
      var close = Array.from(dialog.querySelectorAll('button')).find(function (button) { return button.textContent.trim() === '✕'; });
      if (close) close.setAttribute('aria-label', c.state.lang === 'en' ? 'Close' : 'Fermer');
      var restore = key && Array.from(dialog.querySelectorAll('[data-rb-focus]')).find(function (el) { return el.dataset.rbFocus === key; });
      focus(restore || close || dialog.querySelector('button, a'));
    } else if (modalType || (before && before.inside && !changed)) {
      var target = key && Array.from(app.querySelectorAll('[data-rb-focus]')).find(function (el) { return el.dataset.rbFocus === key; });
      if (target && !target.disabled) {
        focus(target);
        if (before.curseur && key === before.key) try { target.setSelectionRange(before.curseur[0], before.curseur[1]); } catch (_) {}
      }
      // Bouton parti (« Enregistrer » d'une attestation) : le foyer reste au bloc qui dit le résultat, à côté de la suite.
      else if (before && before.inside) focus((before.suite && app.querySelector('[data-rb-suite]')) || app.querySelector('main h1, main'));
    } else if (changed && (!document.querySelector('dialog[open]'))) {
      var heading = app.querySelector('main h1, main');
      if (heading) { heading.tabIndex = -1; focus(heading); }
    }
    modalType = nextType;
    document.querySelectorAll('.rb-skip').forEach(function (link) { link.textContent = c.state.lang === 'en' ? 'Skip to content' : 'Aller au contenu'; });
  }
  function openSearch(c) {
    if (document.getElementById('rb-search')) return;
    var en = c.state.lang === 'en', opener = document.activeElement;
    var dialog = document.createElement('dialog'); dialog.id = 'rb-search'; dialog.className = 'rb-search-dialog';
    dialog.setAttribute('aria-labelledby', 'rb-search-title');
    dialog.innerHTML = '<div class="rb-search-head"><h2 id="rb-search-title"></h2><button class="rb-search-close" type="button">✕</button></div><label for="rb-search-input"></label><input class="rb-search-input" id="rb-search-input" type="search" autocomplete="off"><p class="rb-search-count" role="status" aria-live="polite"></p><div class="rb-search-results"></div>';
    dialog.querySelector('h2').textContent = en ? 'Find a lesson' : 'Trouver une leçon';
    dialog.querySelector('label').textContent = en ? 'Topic or manual page' : 'Sujet ou page du manuel';
    var input = dialog.querySelector('input'); input.placeholder = en ? 'Remote, slope, leak, page 18…' : 'Télécommande, pente, fuite, page 18…';
    var close = dialog.querySelector('button'); close.setAttribute('aria-label', en ? 'Close search' : 'Fermer la recherche');
    close.addEventListener('click', function () { dialog.close(); });
    dialog.addEventListener('close', function () { dialog.remove(); if (opener && opener.isConnected) focus(opener); });
    var list = dialog.querySelector('.rb-search-results'), count = dialog.querySelector('.rb-search-count');
    var memo = {};
    function contenu(mi, si) { var k = mi + '-' + si; return memo[k] || (memo[k] = phrases(c.lessonPhrases(mi, si))); }
    function update() {
      list.replaceChildren();
      if (!input.value.trim()) { count.textContent = en ? 'Search the lessons: titles and text. Quiz answers are not included.' : 'Cherchez dans les leçons : titres et texte. Les réponses aux quiz sont exclues.'; return; }
      var results = searchLessons(c.M(), input.value, c.mp.bind(c), contenu);
      count.textContent = results.length ? results.length + (en ? (results.length > 1 ? ' lessons found.' : ' lesson found.') : (results.length > 1 ? ' leçons trouvées.' : ' leçon trouvée.')) : (en ? 'No lesson found. Try another word.' : 'Aucune leçon trouvée. Essayez un autre mot.');
      results.forEach(function (result) {
        var button = document.createElement('button'); button.type = 'button'; button.className = 'rb-search-result';
        var label = document.createElement('strong'), meta = document.createElement('span'); label.textContent = result.title;
        meta.textContent = (en ? 'Module ' : 'Module ') + (result.module + 1) + ' · ' + result.moduleTitle + ' · p. ' + result.page;
        button.append(label);
        if (result.extrait) { var extrait = document.createElement('span'); extrait.className = 'rb-search-extrait'; extrait.textContent = result.extrait; button.append(extrait); }
        button.append(meta);
        button.addEventListener('click', function () { dialog.close(); c.openLesson(result.module, result.lesson); });
        list.appendChild(button);
      });
    }
    input.addEventListener('input', update); document.body.appendChild(dialog); update(); dialog.showModal(); input.focus();
  }
  if (typeof document === 'object') {
    /* « Aller au contenu » : suivre le lien ajoutait une entrée à l'historique, prise pour un « Retour » (l'écran se fermait). */
    document.addEventListener('click', function (event) {
      var contenu = event.target.closest && event.target.closest('.rb-skip') && document.getElementById('rb-main');
      if (contenu) { event.preventDefault(); contenu.scrollIntoView(); focus(contenu); }
    });
    document.addEventListener('keydown', function (event) {
      if (!component || document.querySelector('dialog[open]') || component._tourStep != null) return;
      var modal = activeModal(document.getElementById('app'));
      if (modal && event.key === 'Escape') {
        var actions = { manual: 'closeManual', image: 'closeImg', remote: 'closeRrcInfo', install: 'closeInstallHelp' };
        var action = actions[modal.dataset.rbDialog];
        if (action && component[action]) { event.preventDefault(); event.stopImmediatePropagation(); component[action](); }
      } else if (modal && event.key === 'Tab') {
        var controls = Array.from(modal.querySelectorAll('button:not([disabled]), a[href], input, textarea, select')).filter(function (el) { return el.getClientRects().length && !el.closest('[inert]'); });
        var first = controls[0], last = controls[controls.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); focus(last); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); focus(first); }
      } else if (!modal && event.key === 'Escape' && component.state.rrcInfoOpen) {
        event.preventDefault(); component.closeRrcInfo();
      } else if (!modal && event.key === '/' && !event.ctrlKey && !event.metaKey && !/INPUT|TEXTAREA|SELECT/.test(event.target.tagName) && !event.target.isContentEditable) {
        event.preventDefault(); openSearch(component);
      }
    }, true);
  }
  root.RBInterface = { beforeRender: beforeRender, afterRender: afterRender, openSearch: openSearch, searchLessons: searchLessons, phrases: phrases, normalize: normalize };
  if (typeof module === 'object' && module.exports) module.exports = root.RBInterface;
})(typeof window === 'object' ? window : globalThis);
