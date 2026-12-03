#!/usr/bin/env python3
"""Regénère les codes QR du site (racine du dépôt).

- qr-apk-android : lien stable de la Release GitHub de l'APK. Cette adresse ne
  change jamais : GitHub Actions remplace le fichier à chaque version du site.
  L'adresse doit rester identique à APK_URL dans app.js (voir tests/apk.test.cjs).
- qr-simulateur-rodbot : adresse publique du simulateur opérateur. Correction Q
  (25 %) : le code imprimé reste lisible même un peu sali sous terre
  (voir tests/simulateur.test.cjs).

Il n'y a rien à regénérer, sauf si le dépôt change de nom ou de propriétaire.
Ces fichiers sont dans le cache de contenu stable (sw.js) : un code dont
l'adresse change doit aussi changer de nom de fichier.

    pip install segno && python3 apk/scripts/generer-qr.py
"""
import pathlib
import segno

URL = "https://github.com/Frankyray21/RodBot/releases/download/apk-latest/RodBot-LP.apk"
URL_SIMULATEUR = "https://frankyray21.github.io/RodBot/simulateur/"
RACINE = pathlib.Path(__file__).resolve().parents[2]

# (nom du fichier, adresse, correction d'erreur, échelle du PNG)
CODES = [
    ("qr-apk-android", URL, "m", 10),
    ("qr-simulateur-rodbot", URL_SIMULATEUR, "q", 24),
]

for nom, url, correction, echelle_png in CODES:
    qr = segno.make(url, error=correction)
    qr.save(RACINE / f"{nom}.svg", scale=24, border=4, dark="#141413", light="#FFFFFF")
    qr.save(RACINE / f"{nom}.png", scale=echelle_png, border=4, dark="#141413", light="#FFFFFF")
    print(f"{nom} : version {qr.version}, correction {qr.error} : {url}")
