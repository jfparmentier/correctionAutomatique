# Développement et vérifications

[← Retour au README](../README.md)

L’application utilise des fichiers HTML, CSS et JavaScript sans étape de compilation. Ouvrir `index.html` dans Chrome pour vérifier une modification. Les bibliothèques nécessaires à l’utilisation sont déjà incluses dans `vendor/`.

## Préparer les tests

Exécuter les commandes ci-dessous depuis la racine du dépôt. Les tests navigateur nécessitent Node.js, le module `playwright` et Google Chrome (ils utilisent `channel: 'chrome'`). Python 3 est également utilisé par `tests/pdf-export.cjs` pour contrôler le ZIP et le classeur Excel.

Certains tests nécessitent les fichiers locaux `exemple/exemple_feuille_reponse.pdf` et `exemple/exemple_copies.pdf`, ainsi que les listes CSV utilisées par les scénarios. Le dossier `exemple/` est exclu de Git : ces données ne sont pas livrées avec le clone. Utiliser des données fictives ou anonymisées.

Les tests sans navigateur, comme `node tests/confusion-core.cjs`, peuvent être exécutés avec Node.js seul. `tests/exam-backup.cjs` est un utilitaire utilisé par les tests, pas un scénario à lancer séparément.

## Vérifications

Tests navigateur dans Chrome, en ouverture directe `file://`, avec des profils temporaires distincts du profil personnel :

- création, renommage et indépendance de plusieurs examens ;
- duplication de la configuration seule depuis les cartes, sans copies, liste étudiante, attributions ou corrections ;
- export JSON complet depuis les cartes et suppression confirmée, annulée ou échouée sans perte des autres examens ;
- plusieurs zones d’une même question sur une page ou plusieurs pages, recadrages regroupés, agrandissement par zone et restauration des ajustements ;
- configuration des questions et validation des points, y compris décimaux ;
- réponses attendues GPT simulées avec transmission du recadrage exact et insertion automatique, barèmes soumis à validation, erreurs, annulation et délai ;
- fermeture complète et relance du navigateur, sauvegarde/export/import et absence de clé dans les données ;
- remplacement de PDF, suppressions confirmées, fichiers invalides et fonctionnement hors connexion ;
- fonctionnement en mémoire si IndexedDB est indisponible ;
- affichage sur ordinateur et écran de 390 pixels ;
- imports successifs, découpages incomplets, doublons et pages ignorées ;
- ajustements isolés par page et comparaison des recadrages pixel par pixel ;
- export/restauration de tous les lots, remappage des cadres et suppression des sources associées ;
- migration depuis la base de l’étape 2 et gestion d’une écriture de lot refusée ;
- CSV avec et sans en-tête, accents, encodages, homonymes et doublons ;
- reconnaissance simulée des identités, validation, modification et suivi après changement du recadrage ;
- identification uniquement sur clic, relance après un CSV ajouté ou remplacé, conservation des attributions manuelles et reprise après un échec de relecture ;
- lot non validé : nombre réel de copies en attente, explication du blocage et accès à la validation ; cas de 51 copies sans questions ni liste d’étudiants ;
- comparaison du PNG affiché et envoyé, reprise des lectures après arrêt, quota ou délai dépassé ;
- correction indépendante des questions, notation tout ou rien par critère et refus des points partiels ;
- corrections simultanées : limite de concurrence, arrivée des résultats dans le désordre, sauvegarde sur plusieurs questions et lots, arrêt de tous les appels et reprise après quota ou délai ;
- niveau de raisonnement de correction : défaut, configuration locale, annulation, priorité du choix enregistré après fermeture et rechargement, affichage mobile et valeur transmise à l’API ;
- prise en compte immédiate des corrections GPT, filtre par note et tri croissant avant pagination ;
- correction manuelle par cases à cocher, justification préremplie avec la réponse attendue et modifiable, total calculé et ancienne notation conservée comme résultat à revoir ;
- erreurs de notation, interruption/reprise et conservation des notes dans les sauvegardes ;
- résultats et CSV sur 28 copies et deux lots : totaux, notes manuelles, notes périmées, accents et commentaires multilignes ;
- statistiques par question et critère sur tous les lots, pourcentages entiers sans effectifs, énoncé dans le détail, tri des titres et pourcentages, détail au clic et au clavier, mise à jour après correction et restauration de la phase ;
- restauration JSON avec CSV identique, vérification des PDF enregistrés, détection d’un PDF altéré et protection avant fermeture en cas d’écriture échouée.
- export PDF de tous les lots, annotations associées aux bonnes pages, conservation des originaux et des pages ignorées, cas de notes manuelles ou périmées, barèmes longs, rotations et annulation.
- export ZIP depuis le bouton, un PDF par copie, ordre des pages du découpage, tableau Excel avec les cinq colonnes attendues, correspondance exacte des fichiers, homonymes, emails absents et annulation.

Les tests utilisent une configuration fictive, même si `config.local.js` contient une clé. Les appels GPT sont simulés pour éviter tout envoi de copie et tout appel facturé. Les comptes rendus sont dans `tests/artifacts/exams-verification.json` et `tests/artifacts/batches-verification.json`. Les tests des lots bloquent et comptent tous les accès HTTP ; aucun n’est attendu. Le compte rendu `tests/artifacts/alignment-verification.json` vérifie aussi le défaut de cadrage sur les quatre zones d’identité d’exemple, une transformation synthétique connue, les refus de correspondance incertaine et la conservation des retouches. Il vérifie également les repères imprimés au milieu et en bas de la page, le cas d’une identité déjà retouchée qui bloquait auparavant le recalage de Q4, et l’accord entre cadre et recadrage après défilement et zoom. Des comparatifs sont disponibles dans `tests/artifacts/alignment-comparison.png` et `tests/artifacts/alignment-bottom-comparison.png`. Le compte rendu `tests/artifacts/identities-verification.json` couvre l’attribution avec une lecture PaddleOCR réelle puis des résultats locaux simulés, sans aucun accès HTTP ; le test `tests/paddle.cjs` vérifie séparément le moteur embarqué, sa reprise après arrêt et le rapprochement avec une liste. Le compte rendu `tests/artifacts/grading-verification.json` couvre la correction par question avec des réponses simulées, sans évaluer la qualité pédagogique réelle du modèle. Le compte rendu `tests/artifacts/results-verification.json` couvre les exports CSV, la fermeture complète du navigateur, la restauration, les écritures échouées et les statistiques des notes, sans accès HTTP.

Pour relancer les tests avec Node.js, Playwright et Chrome installés (Python 3 est aussi utilisé pour vérifier le ZIP et le classeur Excel) :

`tests/artifacts/paddle-verification.json` couvre l’inférence réelle depuis `file://`,
le rapprochement local, les lectures incertaines, l’arrêt du Worker et sa reprise,
avec tous les accès HTTP(S) bloqués. Le test d’attribution lit aussi un extrait
manuscrit d’exemple sans clé API et vérifie l’absence de repli GPT sur erreur.
Ces contrôles de fonctionnement ne mesurent pas la précision sur une classe entière.

```sh
node tests/exams.cjs
node tests/response-zones.cjs
node tests/zone-drag.cjs
node tests/question-confirmation.cjs
node tests/exam-duplication.cjs
node tests/batches.cjs
node tests/identities.cjs
node tests/identity-validation.cjs
node tests/paddle.cjs
node tests/grading.cjs
node tests/grading-concurrency.cjs
node tests/grading-rerun.cjs
node tests/results.cjs
node tests/results-statistics.cjs
node tests/results-sorting.cjs
node tests/question-statistics.cjs
node tests/confusion-core.cjs
node tests/confusion-api.cjs
node tests/confusion-concurrency.cjs
node tests/confusion-iteration.cjs
node tests/confusion-reports.cjs
node tests/pdf-export.cjs
node tests/alignment.cjs
# Si Playwright n'est pas installé dans ce dossier :
PLAYWRIGHT_MODULE=/chemin/vers/playwright node tests/exams.cjs
```

## Organisation

```text
index.html                 Liste et éditeur des examens
styles.css                 Styles de l'application
app.js                     Examens, questions, zones et interactions
exam-store.js              IndexedDB, PDF séparés et lots
exam-api.js                Génération GPT et validation des propositions
batches-core.js            Découpage, géométrie et validation des lots
page-alignment.js          Recalage local des repères imprimés du gabarit
batches.js                 Import, vérification, prévisualisation et ajustements
identity-core.js           CSV, rapprochement local et suivi des identités
identity-ocr.js            Reconnaissance PaddleOCR locale, sans réseau ni clé
identities.js              Reconnaissance locale et attribution manuelle
grading-core.js            Contexte, suivi des notes et validation des scores
grading-api.js             Correction GPT du seul extrait et contexte de question
grading.js                 Correction par question et révision des notes
results-core.js            Totaux, statistiques, complétude et CSV local
results.js                 Tableau des résultats, filtres et exports
statistics.js              Statistiques par question et critères déroulants
confusion-core.js          Cache, validation des observations et fréquences locales
confusion-api.js           Analyse GPT des réponses et regroupement des erreurs
confusion-reports.js       Génération à la demande, reprise et commandes des rapports
confusion-pdf.js           Rapport PDF local avec exemples de réponses anonymes
pdf-export.js              PDF originaux avec colonne de notes et barèmes locale
copies-export.js           Archive ZIP des PDF individuels et Liste_envoi.xlsx
config.local.js            Configuration locale personnelle (clé, modèle, raisonnement)
config.example.js          Modèle de configuration sans clé à versionner
vendor/                    Moteurs PDF, polices locales et licences
exemple/                   Données locales de test (non versionnées)
```

PDF.js est toujours chargé en scripts classiques avec son moteur sur le thread principal, sans Worker distant ni CDN. Voir la [documentation des bibliothèques](../vendor/README.md) pour sa licence et les limites des formats PDF validés. Chrome est le navigateur testé ; les autres navigateurs restent à vérifier.

## Fichiers à conserver hors du dépôt

`config.local.js`, les copies, les listes d’étudiants et les résultats de tests sont exclus par le [fichier `.gitignore`](../.gitignore). Placer les sauvegardes JSON dans `sauvegardes/` ou `exports/`, également exclus. Conserver les sources des tests, les bibliothèques de `vendor/` et leurs licences dans le dépôt.
