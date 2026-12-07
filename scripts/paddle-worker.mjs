// Bundled by prepare-paddle.mjs into a classic Blob Worker. No network access.
import { PaddleOCR } from '@paddleocr/paddleocr-js';
import * as ort from 'onnxruntime-web';
import cvModule from '@techstark/opencv-js';
import assets from 'copies-paddle-assets';

self.addEventListener('unhandledrejection', event => {
  event.preventDefault();
  console.error(event.reason?.stack || event.reason);
  self.postMessage({ type: 'error', message: event.reason?.message || 'Le moteur de calcul local n’a pas pu démarrer.' });
});

const decode = value => {
  const binary = atob(value), bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
};
// Even an unexpected runtime download must fail locally, never fall back online.
self.fetch = () => Promise.reject(new Error('Accès réseau interdit dans PaddleOCR local.'));
ort.env.wasm.numThreads = 1;
ort.env.wasm.proxy = false;
ort.env.wasm.wasmBinary = decode(assets.wasm);
delete assets.wasm;
let pipeline;
async function initialize() {
  if (!pipeline) {
    self.postMessage({ type: 'progress', message: 'Chargement des modèles PaddleOCR locaux…' });
    // OpenCV exposes an Emscripten thenable, not a native Promise. Resolve with
    // no value so Promise assimilation cannot repeatedly adopt that thenable.
    if (!cvModule.Mat) await new Promise(resolve => cvModule.then(() => resolve()));
    self.postMessage({ type: 'progress', message: 'Initialisation du moteur de calcul local…' });
    pipeline = await PaddleOCR.create({
      initialize: false,
      textDetectionModelName: 'PP-OCRv6_small_det',
      textRecognitionModelName: 'PP-OCRv6_small_rec',
      textDetectionModelAsset: { url: 'copies-local:det' },
      textRecognitionModelAsset: { url: 'copies-local:rec' },
      ortOptions: { backend: 'wasm', numThreads: 1, proxy: false },
      fetch: async url => {
        const key = url === 'copies-local:det' ? 'det' : url === 'copies-local:rec' ? 'rec' : null;
        if (!key || !assets[key]) throw new Error('Modèle PaddleOCR local introuvable.');
        self.postMessage({ type: 'progress', message: key === 'det' ? 'Préparation du modèle de détection local…' : 'Préparation du modèle de reconnaissance local…' });
        const bytes = decode(assets[key]); delete assets[key];
        return { ok: true, arrayBuffer: async () => bytes.buffer };
      }
    });
    await pipeline.initialize();
  }
}
self.onmessage = async ({ data }) => {
  try {
    await initialize();
    self.postMessage({ type: 'progress', message: 'Reconnaissance avec PaddleOCR local…' });
    // The pinned SDK accepts cv.Mat directly. This avoids DOM/canvas APIs in a
    // Worker and keeps preprocessing and inference off the UI thread.
    const mat = pipeline.cv.matFromImageData(new ImageData(new Uint8ClampedArray(data.pixels), data.width, data.height));
    try {
      const [result] = await pipeline.predict(mat, { textRecScoreThresh: 0 });
      self.postMessage({ type: 'result', items: result.items });
    } finally { mat.delete(); }
  } catch (error) {
    self.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
  }
};
