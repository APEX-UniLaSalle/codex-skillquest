# Le Codex — dossier publié

Recueil d'exercices de programmation de SkillQuest, UniLaSalle Beauvais. Les étudiants
y rédigent leurs solutions, les testent et les comparent à une solution commentée.

**Ce dépôt est exactement ce qui est mis en ligne** sur `codex-skillquest.netlify.app`.
Sa racine est le dossier `entrainement/` du projet ClashOfCode. Rien d'autre n'est publié.

Le code s'exécute **dans le navigateur** : Pyodide pour Python, WebR pour R, SQLite
compilé en WebAssembly pour SQL. Aucun droit Moodle requis. Le seul code serveur est la
fonction du mode arène, décrite plus bas.

## Contenu

```
.
├── index.html          portail des parcours
├── python.html         447 exercices, quatre niveaux
├── sql.html            requêtes SELECT sur cinq bases, avec explorateur et MCD
├── r.html              60 questions, trois jeux de données, un seul niveau
├── coderpad.html       préparation à l'examen (6 exercices input() → fonction)
├── debuter.html        débuter : input() et print(), règles de comparaison, erreurs fréquentes, 4 exercices
├── arene.html          le mode arène expliqué aux enseignants et aux étudiants, Python, SQL et R
├── session.js          mode arène, côté navigateur
├── netlify/functions/  session.mjs, la seule fonction serveur : horloge, classement et soumissions des arènes
├── package.json        sa dépendance, @netlify/blobs, installée par Netlify au déploiement
├── sw.js               cache hors ligne
├── netlify.toml        en-têtes de cache, dossier des fonctions
├── data/               banques au format JSON
├── logos/              APEX et UniLaSalle
└── ressources/         Cheat Sheets Python et SQL
```

## Ce que ce dépôt ne contient pas, et pourquoi

Le dossier de travail qui se trouve **au-dessus** de cette racine porte le matériel
d'évaluation : les jeux de validation (`questions/*.json`, champ `tests`), le corpus
d'examen CoderPad et les banques XML Moodle. Rien de tout cela n'entre ici.

Ce n'est pas une précaution de forme. Les questions d'examen et les questions
d'entraînement forment deux corpus disjoints, arrêté du 28 août 2026 : un outil de
révision qui reprendrait l'épreuve ne la préparerait pas, il la divulguerait. La racine
du dépôt est placée sous le matériel d'examen pour que celui-ci ne puisse pas y entrer,
même par inadvertance.

`build_entrainement.py` contrôle en plus les clés exportées et échoue si un champ de
validation venait à fuiter.

## Mettre en ligne

Deux commandes, dans cet ordre. Le tampon d'abord, sans quoi le site annoncera une
version qui n'est pas la sienne.

```bash
python3 ../tamponner.py     # date et condensé du contenu, inscrits en pied de page
git add -A && git commit -m "…" && git push
```

Netlify déploie sur `push`. Le pied de chaque page affiche alors la date et les sept
premiers caractères du condensé SHA-256 du dossier. Pour savoir si ce qui est en ligne
est bien ce qu'on a sous la main : `python3 ../tamponner.py --lire` et comparer.

`r.html` est régénéré par `r/construire_page_r.py`, qui n'écrit pas le tampon. Une
régénération l'efface donc, et `tamponner.py` le repose. C'est la raison pour laquelle
il se lance avant chaque mise en ligne, et pas seulement quand la banque change.

## Tester en local

`fetch()` est bloqué en `file://` : il faut un petit serveur.

```bash
python3 -m http.server 8000
# puis ouvrir http://localhost:8000
```

Seul le parcours R porte un contrôleur intégré : `r.html?controle=1` rejoue les
60 réponses de référence dans le navigateur et signale celles qui échouent. À lancer
après chaque ajout de questions. C'est le seul moyen de vérifier une banque écrite sans
interpréteur R sous la main.

Python et SQL n'ont pas d'équivalent en page. Leur contrôle qualité est passé hors
ligne : 4 768 tests sans échec le 30 juillet 2026 pour Python, 96 requêtes de référence
rejouées les 27 et 28 août pour SQL.

## Régénérer les banques

```bash
python3 build_entrainement.py            # data/prog1..4.json, puis incrémente sw.js
python3 r/construire_banque_r.py         # data/r.json
python3 r/construire_page_r.py           # r.html
python3 sql/construire_banque_sql.py     # data/sql.json
```

`build_entrainement.py` incrémente lui-même la version du service worker. Sans cela, le
cache resservirait les anciens `data/*.json` et l'étudiant ne verrait pas la correction.

## Fonctionnement

- **Filtres** : niveau, thème (géologie, agronomie, alimentation & santé, pop-culture,
  SkillQuest), état (réussi / non réussi), recherche par titre.
- **Éditeur** : indentation automatique après `:`, tabulation à 4 espaces, numéros de ligne.
- **Exécution** : chaque jeu d'essai est exécuté, la sortie comparée à l'attendu ; les
  erreurs sont affichées telles quelles (nom de l'exception + message).
- **Anti-blocage** : le code tourne dans un *web worker*. Une boucle infinie est
  interrompue à 10 s et le moteur redémarre automatiquement — la page ne fige jamais.
- **Progression** : code et exercices réussis conservés dans le navigateur de l'étudiant
  (`localStorage`). Rien n'est envoyé sur un serveur, hors mode arène.
- **SQL** : la plateforme n'accepte que des requêtes `SELECT`. Toute instruction
  d'écriture est refusée, sur demande du responsable de la compétence.

## Amorce et entrées des jeux d'essai

L'éditeur s'ouvre sur l'amorce : les lectures d'entrée en tête de la solution simple,
et les tables de données écrites en dur qui les précèdent (décimales de Pi, table de
correspondance). `build_entrainement.py` la calcule ; une question dont la solution ne
lit ses entrées que dans une boucle reçoit une amorce écrite à la main, clé
`amorce_codex` de son JSON (111, 218, 219, 327, 445).

Dans les jeux d'essai, chaque ligne d'entrée porte le nom de la variable de l'amorce
qui la reçoit. La première ligne que l'amorce ne lit pas porte « à lire ». Une amorce
qui lit dans une boucle n'est pas étiquetée.

`debuter.html` explique `input()` et `print()` : une ligne par appel, conversion,
`split()`, nombre de lignes annoncé, comparaison exacte de la sortie, erreurs
fréquentes, quatre exercices. Le lien « Débuter » de l'éditeur y mène ; il disparaît
pendant une arène.

## Liens vers le cours

Règle du 9 octobre 2026 : un lien vers le cours mène à la section qui traite la notion,
pas en tête de la page. Les trois générateurs posent l'ancre : `build_entrainement.py`
pour Python (table `NOTION_SECTION` de `liens_cours.py`, renvois ASCII, RVB, bases et
logique compris), `sql/construire_banque_sql.py` et `r/construire_banque_r.py` par
`sections_cours.py`, qui choisit la section d'une fiche d'après son nom et sa syntaxe.

Sur le site, une ancre est le titre tel qu'il est écrit, émojis compris, sans les
accents graves ni le gras : `#🔹 hist() – Histogramme`. L'adresse de page reste sous sa
forme canonique, parenthèses en clair : une parenthèse codée fait rediriger le site, qui
perd l'ancre. Un titre avec une formule `$…$` ou une barre oblique n'est pas choisi.

`sections_cours.py` garde le relevé des titres de chaque page, fait le 9 octobre 2026.
Une ancre absente du relevé arrête la construction. Quand une page de cours change de
titres : Chrome télécharge le Markdown publié des pages (`cours_codex.json`), on
régénère le relevé et on reprend les règles de la page concernée.

## Bac à sable

Sur les trois pages, une carte « 🧪 Bac à sable » sur l'accueil ouvre un éditeur libre,
sans énoncé, sans test, sans progression : pour suivre un cours ou essayer une idée. Le
code est gardé sur le poste, rien n'est envoyé. Python : l'entrée du programme se tape à
la main, une valeur par ligne, et la sortie s'affiche en console. R : un jeu de données au
choix, déjà en mémoire, la sortie et le graphique. SQL : une base au choix, le schéma, les
résultats en tableau, 500 lignes au plus ; la règle du Codex tient, sélection seule.

## Mode arène

Page publique : `arene.html`, liée depuis l'accueil, l'accueil SQL et l'accueil R. Code : `session.js` dans les pages, `netlify/functions/session.mjs` sur `/api/session`. Même contrat que la version du serveur UniLaSalle (`serveur/api/codex/arene.py` du dépôt `unilasalle-fr/codex-skillquest`), sans compte : un pseudo suffit.

Arène simplifiée, demande de Julien du 12 décembre 2026 : un seul mode, l'entraînement. Le mode évaluation est retiré, avec le plein écran, les sorties comptées, l'adresse, la note, la médaille, le classement cumulé et le fichier d'import pour l'application.

Une arène : un groupe fait le même exercice, avec un chrono commun et un classement. Elle appartient à sa page, Python, SQL ou R ; qui la rejoint depuis une autre page y est conduit. L'ouverture est libre, sans mot de passe : une arène coûte moins d'un crédit Netlify sur les 3 000 du mois, décision du 28 septembre 2026.

Lancer. « ⚔️ Arène », dans l'en-tête, puis « Créer une arène », ou `python.html?arene=creer` (de même `sql.html`, `r.html`). Le lanceur choisit le niveau : Programmation I à IV en Python, les quatre niveaux de SQL, un chapitre ou tous les chapitres en R, qui n'a qu'un niveau. Un exercice du niveau est tiré au hasard. Durée préremplie avec la durée la plus fréquente du niveau. Deux cases cochées par défaut : participer soi-même, garder l'accès aux indices et aux solutions.

Rejoindre. Code de six caractères et pseudo. Le niveau de la manche est montré à tous, avant le départ comme pendant la manche ; l'exercice, au départ seulement.

Une manche. Compte à rebours de dix secondes, même exercice ouvert partout à partir de son amorce, chrono commun ; pause, reprise, prolongation d'une ou deux minutes. Pendant la manche, ceux qui ont rejoint n'ont ni indice, ni solution, ni liste. Chacun soumet une fois ; après sa soumission, il retrouve indices et solution, et voit les solutions des autres. Le code non soumis est remis de lui-même à la fin du temps, sans réussite ; une prolongation rouvre la soumission.

Fin de manche. Le lanceur voit le podium en grand : tests réussis, puis temps. Sous le podium, le niveau de la manche suivante, le courant présélectionné, et la durée ; « ⚔️ Manche suivante » tire un exercice de ce niveau. « ⚔️ Nouvelle manche », dans la barre, propose le même choix. Le tirage écarte les exercices déjà joués ; la fonction refuse aussi un exercice déjà joué. Le participant voit un bilan personnel. « 📋 Solutions » : code de chacun, Invalider (la soumission sort du classement), Exclure, manches précédentes, exports Markdown et JSON. Le lanceur qui quitte perd sa clé, donc les solutions et les exports.

Une notion nouvelle au plus d'un exercice à l'autre, demande de Julien du 12 décembre 2026. Notions d'un exercice : tags en Python et en R, `notions_cles` en SQL. Notions vues : celles des niveaux précédents (chapitres précédents en R, aucun pour « Tous les chapitres ») et celles des manches jouées. Le tirage ne garde que les exercices qui apportent au plus une notion hors de celles-là ; au premier niveau, la manche 1 porte donc sur un exercice d'une seule notion. Un niveau sans exercice adapté reste choisissable : l'exercice le plus proche est tiré et le lanceur est averti. Règle tenue par la page seule.

Ce que la fonction garde, 24 heures, dans Netlify Blobs : niveau, libellé, exercice et durée de chaque manche, pseudos, codes soumis. Les tests sont joués par le navigateur ; la fonction mesure le temps.

## Cache hors ligne (service worker)

`sw.js` met en cache le moteur, l'éditeur et les exercices dès la première visite.
Ensuite l'app démarre instantanément et **fonctionne sans connexion**.

| Ressource | Stratégie |
|---|---|
| Pyodide, sql.js, CodeMirror (URLs figées) | cache d'abord, dans un cache qui survit aux mises en ligne — jamais retéléchargés |
| WebR | hors de portée du service worker : son moteur se charge depuis `webr.r-wasm.org` dans un worker de cette origine. R demande une connexion. |
| Pages, `data/*.json`, `session.js`, `theme.*` | réseau d'abord, cache en secours : une mise en ligne est vue au rechargement suivant |
| Le reste du site | cache d'abord, rafraîchi en arrière-plan |

Les trois pages d'exercices enregistrent le service worker. Python et SQL fonctionnent sans
connexion après une première visite ; R non. Un `✓ hors ligne` apparaît en haut à droite de
la page Python quand le moteur est en cache.

**Deux conditions** : le service worker exige **HTTPS** (ou `localhost`), et il ne
fonctionne pas en `file://`. La version `entrainement_autonome.html` n'en bénéficie donc
pas — c'est le prix de son autonomie.

## Limites connues

- Premier chargement : ~10 Mo de Pyodide depuis le CDN jsDelivr, donc quelques secondes
  et une connexion nécessaire. Les visites suivantes sont servies par le cache.
- WebR ne tourne pas en mode isolé (`ChannelType.PostMessage`) : l'interruption d'un
  calcul R n'est pas disponible. Le mode alternatif exigerait les en-têtes COOP/COEP,
  qui casseraient Pyodide et CodeMirror sur les autres pages.
- Pas de remontée de notes vers Moodle. L'entraînement n'est pas noté ; l'évaluation
  reste sur l'outil d'examen.
- La progression est locale au navigateur : elle ne suit pas l'étudiant d'un poste à l'autre.
