# Copies — préparation et correction des examens

Copies est une application locale destinée aux enseignants pour préparer un examen à partir d’une feuille réponse PDF, traiter les copies scannées et corriger les réponses question par question. Elle regroupe la définition des barèmes, l’attribution des étudiants, la correction et l’export des résultats dans une même interface.

L’application s’ouvre directement dans **Google Chrome**, sans serveur ni compilation. L’import des PDF, le recalage des scans, la reconnaissance des identités avec PaddleOCR, la correction manuelle et les exports fonctionnent hors connexion. Les fonctions GPT sont facultatives et nécessitent une connexion Internet ainsi qu’une clé API OpenAI.

## Fonctionnalités

- Définir les zones d’identité et de réponse sur un PDF, avec plusieurs zones possibles par question.
- Importer des lots de copies, vérifier leur découpage et ajuster l’alignement des scans.
- Reconnaître les identités localement et les rapprocher d’une liste d’étudiants CSV.
- Corriger manuellement ou avec GPT selon un barème additif : chaque critère rapporte tous ses points ou zéro.
- Consulter les résultats et les statistiques, et générer à la demande des rapports de confusion avec GPT.
- Exporter les notes en CSV, les copies annotées en PDF ou en ZIP avec un fichier `Liste_envoi.xlsx`, et les sauvegardes complètes en JSON.

## Démarrage rapide

### Prérequis

- **Google Chrome**, le navigateur testé pour l’ouverture locale. Les autres navigateurs restent à vérifier.
- Une feuille réponse vierge et les copies scannées au format PDF, limitées à **80 Mo par fichier**.
- Facultatif : une liste d’étudiants CSV et une clé API OpenAI pour les fonctions GPT.

### Ouvrir l’application

1. Cloner le dépôt, ou télécharger et décompresser son archive depuis le bouton **Code** sur GitHub.

   ```sh
   git clone https://github.com/jfparmentier/correctionAutomatique.git
   cd correctionAutomatique
   ```

2. Créer la configuration personnelle à partir du [fichier d’exemple](config.example.js) :

   ```sh
   cp config.example.js config.local.js
   ```

   Il est aussi possible de dupliquer ce fichier dans l’explorateur de fichiers et de le renommer `config.local.js`. La clé API peut rester vide pour utiliser les fonctions locales.

3. Ouvrir `index.html` dans Chrome, par double-clic si Chrome est le navigateur par défaut, ou via **Ouvrir avec**.

Les bibliothèques et les modèles OCR sont inclus dans `vendor/`. Node.js et Python ne sont nécessaires que pour les outils de développement et les tests.

### Traiter un premier examen

1. Dans **Mes examens**, cliquer sur **Créer un examen**, puis importer la feuille réponse vierge dans **Configuration**.
2. Tracer la zone **Prénom Nom** et les zones de réponse. Pour chaque question, compléter l’énoncé, la réponse attendue, les points et les critères, puis **Confirmer les modifications**.
3. Dans **Copies**, importer les lots PDF, vérifier le découpage et les cadres, puis **Valider le lot**.
4. Dans **Attribution**, importer éventuellement la liste CSV, lancer l’identification locale et vérifier les attributions proposées. La saisie manuelle reste possible.
5. Dans **Correction**, choisir une question, corriger manuellement ou lancer GPT, puis relire et valider les notes.
6. Consulter **Résultats** et **Statistiques**, exporter les résultats et télécharger une sauvegarde JSON depuis la carte de l’examen dans **Mes examens**.

Le [guide d’utilisation](docs/guide-utilisation.md) détaille les ajustements de zones, les validations, les filtres, les rapports et les formats d’export.

## Configurer les fonctions GPT

Dans **Réglages GPT**, saisir une clé API OpenAI et choisir un modèle compatible avec les images et les sorties JSON structurées de l’API Responses. Les valeurs initiales et les délais sont définis dans [config.example.js](config.example.js) ; les réglages personnels peuvent être placés dans `config.local.js`.

Les appels sont déclenchés par les actions de génération, de correction ou d’analyse. Ils peuvent entraîner des frais API. Pour la correction et les analyses, le nombre de requêtes simultanées est réglable de 1 à 20, avec 10 par défaut. Réduire ce nombre en cas de limite de débit.

Une clé saisie dans l’interface reste en mémoire et n’est pas incluse dans les sauvegardes. Une clé inscrite dans `config.local.js` reste dans ce fichier, exclu de Git. **Ne pas publier ce fichier avec une clé sur un serveur web** : un hébergement public nécessite une adaptation avec une gestion des clés côté serveur.

## Données et sauvegardes

Les examens et leurs PDF sont conservés localement dans IndexedDB, dans le navigateur et le profil utilisés. Revenir au même fichier `index.html` permet de les retrouver. Exporter une **sauvegarde JSON complète** avant de déplacer le dossier, de changer de profil ou d’effacer les données du navigateur. Éviter la navigation privée pour conserver les examens.

L’import, le recalage, l’identification PaddleOCR, la correction manuelle, les statistiques et les exports restent locaux. Les actions GPT transmettent à OpenAI le contexte utile de la question et, selon l’action, les recadrages des réponses. L’application n’ajoute ni la liste des étudiants, ni la zone d’identité, ni le PDF complet à ces requêtes.

Les exports CSV et PDF servent à consulter ou partager les résultats ; la sauvegarde JSON permet de restaurer l’examen avec ses copies et ses corrections. Les sauvegardes et les exports PDF ou ZIP sont limités à **512 Mo**. En cas d’échec du stockage local, exporter une sauvegarde avant de fermer l’application.

## Documentation et développement

- [Guide d’utilisation](docs/guide-utilisation.md) : parcours complet, réglages GPT, exports et restauration.
- [Développement et vérifications](docs/developpement.md) : organisation du code, prérequis, commandes et scénarios de tests.
- [Bibliothèques embarquées et licences](vendor/README.md) : PDF.js, PaddleOCR, génération PDF et limites connues.

Les tests se lancent depuis la racine du dépôt, par exemple :

```sh
# Test de logique avec Node.js seul
node tests/confusion-core.cjs

# Test navigateur : Playwright, Chrome et fichiers d’exemple locaux requis
node tests/exams.cjs
```

Les appels GPT sont simulés dans les tests. Les données du dossier `exemple/` et les résultats générés dans `tests/artifacts/` sont exclus de Git ; consulter les [prérequis des tests](docs/developpement.md#préparer-les-tests) avant de lancer les scénarios navigateur.

## Aide et contributions

Pour signaler un problème ou proposer une amélioration, ouvrir une [issue dans le dépôt](https://github.com/jfparmentier/correctionAutomatique/issues). Indiquer la version de Chrome, les étapes de reproduction et le résultat attendu. Utiliser des exemples fictifs ou anonymisés et retirer toute clé API.

Pour contribuer, créer une branche, effectuer les modifications et ouvrir une pull request en décrivant leur objectif et les vérifications réalisées. Pour une modification du code, lancer les tests concernés et mettre à jour la documentation correspondante.

Le projet est maintenu par [jfparmentier](https://github.com/jfparmentier). Les contributions sont visibles dans l’[historique du dépôt](https://github.com/jfparmentier/correctionAutomatique/commits).

## Licence

Aucune licence propre au code de l’application n’est actuellement définie dans le dépôt. Les bibliothèques embarquées disposent de leurs propres licences, détaillées dans [vendor/README.md](vendor/README.md).
