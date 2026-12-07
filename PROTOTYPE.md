# Copies — étape 1 : prototype local

## Démarrer

1. Ouvrir **`prototype.html` par double-clic dans Chrome**. Aucun serveur,
   installation ou accès Internet n'est nécessaire pour lire les PDF.
2. Cliquer sur **Importer un PDF**, ou déposer un fichier dans le lecteur.
   Les deux fichiers du dossier `exemple` permettent de tester le parcours.
3. Dessiner un rectangle sur la page. L'aperçu à droite est exactement le PNG
   qui sera envoyé à GPT. Déplacer le cadre, ajuster ses coins ou modifier ses
   coordonnées. Les flèches du clavier déplacent le cadre sélectionné ; Maj
   accélère le déplacement ; Supprimer efface la zone.
4. Pour tester GPT, saisir sa clé OpenAI dans l'interface, choisir le modèle,
   ajuster la consigne et cliquer sur **Analyser cet extrait**.
5. Attendre l'indication **Enregistré**, fermer le navigateur puis ouvrir
   de nouveau le même fichier dans le même navigateur : le PDF, les zones et
   les résultats sont restaurés.

Le prototype conserve **un seul document actif**, avec une zone par page.
Importer un autre PDF remplace la session courante. Exporter d'abord la
session pour la conserver séparément. La configuration des examens,
l'attribution des étudiants et la notation appartiennent aux étapes suivantes.

## Clé API et modèles

La clé saisie dans l'interface reste en mémoire pendant la session. Pour
éviter de la ressaisir, modifier `config.local.js` :

```js
window.COPIES_CONFIG = {
  apiKey: 'VOTRE_CLE_API',
  models: {
    recognition: 'gpt-5.4-mini',
    analysis: 'gpt-5.4'
  },
  timeoutMs: 90000
};
```

Recharger la page après modification. Une clé OpenAI API disposant de crédits
et d'un accès au modèle choisi est nécessaire pour l'analyse réelle.

Les requêtes utilisent directement `fetch` vers `https://api.openai.com/v1/responses`,
avec `store: false`, une image PNG en base64 et un schéma JSON strict. Le
prototype renvoie une transcription, une indication de lisibilité et un
commentaire bref. Il ne note pas encore les réponses.

L'API n'est appelée qu'au clic sur **Analyser cet extrait**. Le PDF complet,
son nom de fichier et le reste de la session ne sont pas inclus dans la
requête. La clé sert uniquement à l'en-tête d'autorisation. Aucune liste
d'étudiants n'est utilisée à cette étape.

Les extraits sont traités par OpenAI ; `store: false` ne garantit pas une
rétention nulle côté fournisseur. Voir la
[documentation de conservation API](https://developers.openai.com/api/docs/guides/your-data).

## Conservation locale

- IndexedDB conserve les octets du PDF, les coordonnées normalisées des zones,
  la page courante, le zoom, la consigne, le choix du modèle et les résultats.
- La clé API n'est enregistrée ni dans IndexedDB ni dans les exports.
- **Exporter la session** produit un JSON incluant le PDF, les zones et les
  résultats. **Restaurer** permet de le rouvrir dans le prototype.
- Si le navigateur refuse IndexedDB, l'interface l'indique et fonctionne en
  mémoire. Exporter avant de fermer, puis restaurer à la prochaine ouverture.
- Conserver le même navigateur, le même profil et le même emplacement de
  `prototype.html`. Exporter avant de déplacer le dossier, d'effacer les données
  navigateur ou de changer de profil. Éviter la navigation privée pour conserver
  les sessions.

## Vérification réalisée

Tests automatisés en **Chrome 158**, sans serveur, via `file://` et un profil
temporaire. Le détail est dans `tests/artifacts/verification.json`.

- Ouverture et rendu du gabarit de 2 pages et des 8 pages de copies scannées.
- Sélection, redimensionnement, déplacement clavier et exactitude du PNG
  comparé pixel par pixel à la zone du rendu PDF.
- Zoom et navigation entre les pages sans perdre les zones.
- Fermeture complète puis relance du navigateur avec le même profil : PDF,
  zone et résultat restaurés ; clé saisie en session effacée.
- Export/restauration, absence de clé dans IndexedDB et les exports,
  fonctionnement hors connexion et solution de secours sans IndexedDB.
- Requêtes GPT **simulées** : contrôle du contenu envoyé, format structuré,
  gestion des erreurs, annulation et dépassement du délai.
- Connectivité HTTPS/CORS réelle vers `/v1/responses`, avec une clé fictive :
  réponse HTTP 401 reçue depuis `file://`, sans envoyer de document.
- Affichage à 1440 pixels et sur un écran de 390 pixels.

**Reconnaissance GPT réelle non validée** : aucune clé API réelle n'a été
fournie. Saisir une clé et lancer une analyse dans l'interface pour terminer
cette vérification. La qualité de lecture des écritures n'est donc pas encore
évaluée. Les autres navigateurs restent à vérifier.

## Fichiers et dépendances

```text
prototype.html                 Interface à ouvrir directement
styles.css                 Présentation
app.js                     Lecture, sélection, API et stockage
config.local.js            Clé et modèles configurables
vendor/                    PDF.js local et sa licence
scripts/prepare-pdfjs.mjs   Préparation des bundles, développement seulement
tests/prototype.cjs        Vérifications navigateur, développement seulement
exemple/                   PDF et capture fournis
```

Les bibliothèques nécessaires sont déjà incluses. Aucun CDN, police distante,
gestionnaire de paquets ou service d'hébergement n'est utilisé par l'application.
PDF.js 5.6.205 est adapté en scripts classiques avec son moteur sur le thread
principal pour éviter les restrictions des modules et Workers en `file://`.
Voir `vendor/README.md` pour les modifications et les limites de cette adaptation.

Les tests nécessitent Node.js, Playwright et Chrome installés. Ils utilisent
un profil temporaire distinct du profil personnel. Depuis le dossier du projet :

```sh
node tests/prototype.cjs
# Ajouter --connectivity pour le test HTTPS réel avec une clé fictive.
# Si nécessaire : PLAYWRIGHT_MODULE=/chemin/vers/playwright node tests/prototype.cjs
```
