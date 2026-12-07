# Bibliothèques locales

## Reconnaissance des identités

`paddle.local.js` est un bundle autonome (environ 69 Mo), chargé à la demande
par `identity-ocr.js`. Il contient le SDK **@paddleocr/paddleocr-js 0.4.2**,
les modèles **PP-OCRv6_small_det** et **PP-OCRv6_small_rec** (français inclus),
**ONNX Runtime Web 1.31.1** et son binaire WASM, **OpenCV.js 4.10.0**
(@techstark/opencv-js 4.10.0-release.1), js-yaml et clipper-lib.

Les archives officielles proviennent de :

- https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/PP-OCRv6_small_det_onnx_infer.tar
- https://paddle-model-ecology.bj.bcebos.com/paddlex/official_inference_model/paddle3.0.0/PP-OCRv6_small_rec_onnx_infer.tar

`paddle-manifest.json` fixe les versions et les empreintes SHA-256 des modèles
et du binaire WASM. `scripts/prepare-paddle.mjs` permet de reconstruire le bundle
avec esbuild 0.27.2 ; `scripts/paddle-worker.mjs` contient l’adaptateur.
Le bundle est un script classique contenant le code source du Worker : il
fonctionne depuis `file://`, sans serveur, module distant ni téléchargement.
Le SDK reçoit les archives en mémoire via une fonction de chargement locale.
Le Worker interdit `fetch`, utilise un seul thread WASM et est terminé lors
d’une annulation, ce qui arrête aussi l’inférence. Aucun repli GPT automatique.

Quatre fonctions de transfert Emscripten dans OpenCV sont remplacées au build
par des fermetures équivalentes, avec conservation du nom et de l’arité :
cela permet de conserver l’interdiction d’évaluer du JavaScript dynamique.
Le calcul et les binaires WASM ne sont pas modifiés. Seule la compilation WASM
et la création du Worker Blob sont autorisées par la politique de sécurité.

Sources et licences :

- PaddleOCR, PaddlePaddle Authors, Apache 2.0 : https://github.com/PaddlePaddle/PaddleOCR ; `LICENSE.paddleocr`.
- OpenCV / TechStark, Apache 2.0 : https://github.com/TechStark/opencv-js ; `LICENSE.opencv`.
- ONNX Runtime, Microsoft Corporation, MIT : https://github.com/microsoft/onnxruntime ; `LICENSE.onnxruntime`.
- js-yaml 4.3.2, Vitaly Puzrin, MIT : `LICENSE.js-yaml`.
- clipper-lib 6.4.2, Angus Johnson et Timo, Boost 1.0, JSBN de Tom Wu : avis conservés dans `LICENSE.clipper` et `LICENSE.boost`.

Le test `tests/paddle.cjs` exécute les vrais modèles dans Chrome avec tout
accès HTTP(S) bloqué. La précision sur l’ensemble des écritures manuscrites
ne découle pas de ce test de fonctionnement.

## Lecture des PDF

PDF.js **5.6.205**, Mozilla Foundation, licence Apache 2.0 (voir `LICENSE.pdfjs`).
Source : https://github.com/mozilla/pdfjs-dist/tree/v5.6.205

Les bundles `legacy/build/pdf.mjs` et `pdf.worker.mjs` sont adaptés par
`scripts/prepare-pdfjs.mjs` : suppression de l'export ESM final, remplacement
de `import.meta.url`, encapsulation dans une fonction. Les avis de licence
sont conservés. Les deux bundles upstream exposent déjà leurs API globales.

Le moteur du worker est chargé comme un script classique avant le lecteur.
PDF.js utilise ainsi son mode intégré sur le thread principal : aucun Worker,
module distant, CDN ou serveur n'est nécessaire. L'application désactive les
chargements auxiliaires réseau, le WebAssembly et l'évaluation dynamique.

L'interface peut être momentanément moins réactive sur des PDF volumineux.
Cette première étape est validée sur les deux PDF du dossier `exemple` ;
les formats PDF particuliers (polices CJK externes, JPEG 2000, PDF protégés)
ne font pas partie de cette validation initiale.

## Écriture des PDF annotés

- **pdf-lib 1.17.1**, MIT : `pdf-lib.local.js`, bundle UMD minifié inchangé,
  [source](https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js), `LICENSE.pdf-lib`.
- **@pdf-lib/fontkit 1.1.1**, MIT : `fontkit.local.js`, bundle UMD minifié inchangé,
  [source](https://unpkg.com/@pdf-lib/fontkit@1.1.1/dist/fontkit.umd.min.js), `LICENSE.fontkit`.
- **DejaVu Sans**, régulier et gras, octets TrueType inchangés encodés en base64
  dans `annotation-fonts.local.js`. Polices distribuées avec LibreOffice ;
  [projet et licence](https://dejavu-fonts.github.io/License.html), `LICENSE.dejavu`.

Ces scripts classiques sont embarqués pour fonctionner en ouverture directe
`file://`, sans téléchargement de police, module, CDN, impression système ou serveur.
Les polices sont incorporées en sous-ensembles partagés dans le PDF exporté.
Les copies originales restent vectorielles lorsqu’elles le sont déjà ; leurs flux
de page et annotations visibles sont copiés, sans réduction ni conversion en image.
La rotation native, la zone visible et l’unité PDF sont prises en compte ; les
retouches de cadrage de l’interface de correction ne modifient pas l’original exporté.

Le test `tests/pdf-export.cjs` couvre les scans d’exemple, les rotations par quart
de tour, les CropBox décalées, UserUnit et une annotation native. Les PDF chiffrés,
portfolios, formulaires interactifs et signatures numériques ne font pas partie
de cette validation ; un export annoté est un nouveau document.
