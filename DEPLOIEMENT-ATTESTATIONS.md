# Attestations RodBot vers Airtable

Même mécanique que les sites **Prévention TMS** et **Procédures de forage** : le site envoie
l'attestation à un **Worker Cloudflare** (`worker/worker.js`). Le Worker l'enregistre dans Airtable
(base **« Formations »**, table **« Attestations RodBot (web) »**, `tbla1k6GBJMr2afmH`) et la relie à
l'employé (« Liste employé (registre formation) »). Le navigateur n'appelle jamais Airtable.

## État : en service

- Worker : `https://attestations-rodbot.frankyray-21.workers.dev`. Il est redéployé à chaque push
  sur `main` (dossier `worker/`).
- **Une attestation par module**, offerte après **chaque quiz fait, réussi ou non**. Le meilleur
  score obtenu est envoyé (champ « Module », exemple « 02 · Travailler en sécurité »).
- Une attestation **« Formation complète (8/8) »** à la fin, quand les 8 modules sont réussis.
- **Signature obligatoire**, tracée dans le cadre ou tapée (« Je signe en tapant mon nom », accepté le
  2026-12-22 pour qui ne peut pas tracer). Les deux arrivent en image dans le champ « Signature ».
  L'image d'une signature tapée porte la mention « Signé au clavier ».
- **Sans réseau, ou si le service ne répond pas** : l'attestation est gardée sur l'appareil et part
  toute seule au retour du réseau. L'employé n'a rien à refaire.
- Nom choisi dans la liste : statut « Reçu ». Nom écrit au clavier : « Reçu » s'il correspond à un seul
  employé (majuscules, accents, points et traits d'union ne comptent pas). Sinon : « À relier ».
- Deux employés du même nom : la fiche touchée dans la liste fait foi. Son identifiant part avec
  l'attestation et la progression (`employeeId`), et avec les relectures (`?progress=…&id=…`, `?hist=…&id=…`).
- Le Worker garde aussi la progression de chaque employé et les avis donnés sur les questions.

## Remettre le Worker en place (nouveau compte Cloudflare)

1. **Créer le Worker relié au dépôt** : Cloudflare, Workers & Pages, Create, **Import a repository**,
   `Frankyray21/RodBot`, Root directory = `worker`, nom **attestations-rodbot**.
   *(Autre voie : `cd worker && npx wrangler deploy`.)*
2. **Ajouter le secret** : Worker, Settings, Variables and Secrets, `AIRTABLE_TOKEN` = un jeton
   Airtable qui a accès à la base Formations. Ne jamais l'écrire dans le dépôt.

## Vérifier

- L'adresse du Worker répond `{"ok":true,...}`.
- Sur le site : faire un quiz, choisir son nom, « Enregistrer mon attestation ». La ligne apparaît
  dans **Attestations RodBot (web)**.
- Une demande refusée par Airtable : le détail est dans le journal du Worker (Cloudflare, Logs),
  pas dans la réponse envoyée à l'appareil.
- Essais sans écrire dans la vraie base : `node --test tests/registre.test.cjs`.
