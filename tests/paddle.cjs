/* Real, bundled inference from file://. All HTTP(S) traffic is blocked and
   counted. No API key, personal browser profile or external OCR service. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const watchdog = setTimeout(() => { console.error('Délai du test PaddleOCR dépassé.'); process.exit(1); }, 120000);
async function main() {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  const context = await browser.newContext();
  try {
    await context.addInitScript(() => Object.defineProperty(window, 'COPIES_CONFIG', { value: { apiKey: '' }, writable: false }));
    const requests = [], errors = [];
    await context.route(/^https?:\/\//, route => { requests.push(route.request().url()); return route.abort(); });
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    page.on('console', message => console.log('Navigateur :', message.text().slice(0, 1000)));
    page.on('worker', worker => console.log('Worker local créé :', worker.url()));
    await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
    await page.waitForFunction(() => !document.getElementById('newExamButton').disabled);
    assert.equal(await page.locator('#identityEngine,#identitySettings,#recognitionModel').count(), 0);
    assert.equal(await page.locator('.identity-engine,#identityPrivacy').count(), 0);
    assert.equal(await page.evaluate(() => typeof window.IdentityAI), 'undefined');
    assert.equal(await page.evaluate(() => !!window.CopiesPaddleWorkerSource), false, 'Chargement uniquement à la demande');
    const result = await page.evaluate(async () => {
      const canvas = document.createElement('canvas'); canvas.width = 650; canvas.height = 100;
      const ctx = canvas.getContext('2d'); ctx.fillStyle = 'white'; ctx.fillRect(0, 0, canvas.width, canvas.height);
      ctx.fillStyle = 'black'; ctx.font = '45px Arial'; ctx.fillText('Alice Dupont', 25, 65);
      const image = canvas.toDataURL();
      const first = await IdentityOCR.recognize({ image, onProgress: message => console.log(message) });
      const second = await IdentityOCR.recognize({ image });
      const active = new AbortController();
      const pending = IdentityOCR.recognize({ image, signal: active.signal });
      setTimeout(() => active.abort(), 20);
      let interrupted;
      try { await pending; } catch (error) { interrupted = error.name; }
      const resumed = await IdentityOCR.recognize({ image });
      const controller = new AbortController(); controller.abort();
      let abort;
      try { await IdentityOCR.recognize({ image, signal: controller.signal }); } catch (error) { abort = error.name; }
      const roster = [{ id: 'alice', firstName: 'Alice', lastName: 'Dupont' }];
      const match = IdentityCore.match(first, roster);
      const uncertain = IdentityOCR.transcription([{ text: 'Alice Dupont', score: .5 }]);
      const labels = IdentityOCR.transcription([{ text: 'Prénom Nom :', score: 1 }, { text: 'Nom : D’André', score: .95 }, { text: 'Prénom : Élodie', score: .99 }]);
      const labelMatch = IdentityCore.match(labels, [{ id: 'e', firstName: 'Élodie', lastName: 'D’André' }]);
      const blank = IdentityOCR.transcription([]);
      return { first, second, interrupted, resumed, abort, matched: match.person?.id, reliable: match.reliable, uncertain, labels, labelMatched: labelMatch.reliable, blank };
    });
    assert.match(result.first.rawText, /Alice Dupont/i);
    assert.equal(result.first.legible, true); assert.equal(result.first.firstName, '');
    assert.deepEqual(result.second, result.first);
    assert.equal(result.interrupted, 'AbortError'); assert.deepEqual(result.resumed, result.first);
    assert.equal(result.matched, 'alice'); assert.equal(result.reliable, true);
    assert.equal(result.abort, 'AbortError'); assert.equal(result.uncertain.legible, false);
    assert.equal(result.labelMatched, true); assert.equal(result.blank.legible, false);
    assert.deepEqual(requests, []); assert.deepEqual(errors, []);
    console.log('OK Inférence PaddleOCR réelle depuis file://, réutilisation, rapprochement CSV, incertitude et aucun accès HTTP(S).');
    await fs.mkdir(path.join(__dirname, 'artifacts'), { recursive: true });
    await fs.writeFile(path.join(__dirname, 'artifacts/paddle-verification.json'), JSON.stringify({ browser: browser.version(), networkRequests: requests, ...result }, null, 2));
  } finally { await context.close(); await browser.close(); }
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(() => clearTimeout(watchdog));
