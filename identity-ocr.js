/* Local PaddleOCR transport. Only bundled code, models and pixels enter the
   Worker. This module has no API key, roster or HTTP endpoint. */
(() => {
  'use strict';
  const bundleURL = new URL('vendor/paddle.local.js', document.currentScript.src).href;
  let bundlePromise, worker;
  const abortError = () => new DOMException('Lecture arrêtée.', 'AbortError');
  function loadBundle() {
    if (window.CopiesPaddleWorkerSource) return Promise.resolve();
    if (!bundlePromise) bundlePromise = new Promise((resolve, reject) => {
      const script = document.createElement('script'); script.src = bundleURL;
      script.onload = () => {
        script.remove();
        if (window.CopiesPaddleWorkerSource) resolve();
        else { bundlePromise = null; reject(new Error('Le moteur PaddleOCR local est incomplet. Conservez le dossier vendor avec l’application.')); }
      };
      script.onerror = () => { script.remove(); bundlePromise = null; reject(new Error('Le moteur PaddleOCR local est introuvable. Conservez le dossier vendor avec l’application.')); };
      document.head.append(script);
    });
    return bundlePromise;
  }
  function transcription(items) {
    if (!Array.isArray(items)) throw new Error('Résultat PaddleOCR invalide.');
    const lines = items.map(item => {
      if (typeof item.text !== 'string' || !Number.isFinite(item.score)) throw new Error('Résultat PaddleOCR invalide.');
      const text = item.text.trim().replace(/^(?:(?:pr[eé]nom\s*(?:et\s*)?nom|nom\s*(?:et\s*)?pr[eé]nom|pr[eé]nom|nom)\s*[:：]\s*)+/i, '').trim();
      return { text, score: item.score };
    }).filter(line => line.text && !/^(?:pr[eé]nom\s*(?:et\s*)?nom|nom\s*(?:et\s*)?pr[eé]nom|pr[eé]nom|nom)\s*[:：]?$/i.test(line.text) && /\p{L}/u.test(line.text));
    const rawText = lines.map(line => line.text).join(' ').replace(/\s+/g, ' ').trim();
    if (rawText.length > 1200) throw new Error('Lecture trop longue. Resserrez la zone Prénom Nom.');
    // Keep the transcription intact. The local roster resolves name order and
    // compound names; without a roster the teacher fills the two fields.
    return { firstName: '', lastName: '', rawText, legible: !!rawText && lines.every(line => line.score >= .8) };
  }
  window.IdentityOCR = {
    model: 'PP-OCRv6_small_rec',
    transcription,
    async recognize({ image, signal, onProgress = () => {} }) {
      if (typeof image !== 'string' || !image.startsWith('data:image/png;base64,')) throw new Error('Extrait d’identité invalide.');
      if (signal?.aborted) throw abortError();
      onProgress('Chargement du moteur PaddleOCR local…');
      // Race the lazy script load as well, so cancellation is immediate even
      // before the Worker exists. The bundle can finish loading for next time.
      await new Promise((resolve, reject) => {
        const abort = () => { cleanup(); reject(abortError()); };
        const cleanup = () => signal?.removeEventListener('abort', abort);
        signal?.addEventListener('abort', abort, { once: true });
        loadBundle().then(() => { cleanup(); resolve(); }, error => { cleanup(); reject(error); });
      });
      if (signal?.aborted) throw abortError();
      const img = new Image(); img.src = image; await img.decode();
      if (signal?.aborted) throw abortError();
      const canvas = document.createElement('canvas'); canvas.width = img.naturalWidth; canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0); const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
      if (!worker) {
        const url = URL.createObjectURL(new Blob([window.CopiesPaddleWorkerSource], { type: 'text/javascript' }));
        try { worker = new Worker(url); } finally { URL.revokeObjectURL(url); }
      }
      try {
        const items = await new Promise((resolve, reject) => {
          const current = worker;
          const cleanup = () => { current.onmessage = null; current.onerror = null; signal?.removeEventListener('abort', abort); };
          const abort = () => { cleanup(); current.terminate(); worker = null; reject(abortError()); };
          signal?.addEventListener('abort', abort, { once: true });
          current.onerror = event => { event.preventDefault(); cleanup(); reject(new Error(event.message || 'PaddleOCR local n’a pas pu démarrer.')); };
          current.onmessage = ({ data }) => {
            if (data.type === 'progress') { onProgress(data.message); return; }
            cleanup();
            if (data.type === 'result') resolve(data.items);
            else reject(new Error(data.message || 'La lecture PaddleOCR a échoué.'));
          };
          current.postMessage({ width: pixels.width, height: pixels.height, pixels: pixels.data.buffer }, [pixels.data.buffer]);
        });
        return transcription(items);
      } catch (error) {
        worker?.terminate(); worker = null; throw error;
      }
    }
  };
})();
