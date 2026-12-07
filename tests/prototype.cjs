/* Integration tests in a real browser, opened through file://.
   Development dependency only: Playwright. No server and no paid API call. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');

const root = path.resolve(__dirname, '..');
const url = pathToFileURL(path.join(root, 'prototype.html')).href;
const output = path.join(__dirname, 'artifacts');
const fakeKey = 'sk-test-fixture-not-a-real-key';
const report = { checks: [], liveApi: 'Non testé : aucune clé API réelle fournie.' };
const errors = [];
const requests = [];
let profile;
let context;
let page;

async function launch() {
  context = await chromium.launchPersistentContext(profile, {
    channel: process.env.BROWSER_CHANNEL || 'chrome', headless: true,
    viewport: { width: 1440, height: 1100 }, acceptDownloads: true
  });
  page = context.pages()[0] || await context.newPage();
  await context.addInitScript(() => {
    const fixture = { apiKey: '', models: { recognition: 'gpt-5.4-mini', analysis: 'gpt-5.4' }, timeoutMs: 90000 };
    Object.defineProperty(window, 'COPIES_CONFIG', { get: () => fixture, set: () => {}, configurable: false });
  });
  page.on('pageerror', error => errors.push(error.message));
  page.on('request', request => requests.push(request.url()));
  await page.goto(url);
  await page.waitForFunction(() => !document.getElementById('importButton').disabled);
}

async function saved() {
  await page.waitForFunction(() => /Enregistré|Session restaurée/.test(document.getElementById('saveStatus').textContent));
}

async function importPdf(filename, pages) {
  await page.locator('#pdfInput').setInputFiles(path.join(root, 'exemple', filename));
  await page.waitForFunction(name => document.getElementById('documentName').textContent === name && !document.getElementById('importButton').disabled, filename);
  assert.equal(await page.locator('#pageLabel').innerText(), `Page 1 / ${pages}`);
  await saved();
}

async function draw(x, y, w, h) {
  const box = await page.locator('#selectionLayer').boundingBox();
  await page.mouse.move(box.x + x * box.width, box.y + y * box.height);
  await page.mouse.down();
  await page.mouse.move(box.x + (x + w) * box.width, box.y + (y + h) * box.height, { steps: 8 });
  await page.mouse.up();
  await page.locator('#cropPreview').waitFor({ state: 'visible' });
  await saved();
}

function checked(message) { report.checks.push(message); console.log('OK', message); }

async function apiMock(status, data) {
  await page.unroute('https://api.openai.com/v1/responses');
  await page.route('https://api.openai.com/v1/responses', route => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) }));
}

async function waitApiDone() {
  await page.waitForFunction(() => document.getElementById('cancelButton').hidden);
}

async function main() {
  await fs.mkdir(output, { recursive: true });
  await fs.rm(path.join(output, 'failure.png'), { force: true });
  profile = await fs.mkdtemp(path.join(os.tmpdir(), 'copies-browser-test-'));
  await launch();
  report.browser = await context.browser().version();
  assert.equal(new URL(page.url()).protocol, 'file:');
  assert.match(await page.locator('#saveStatus').innerText(), /disponible/);
  checked('Ouverture directe file:// et IndexedDB disponibles');
  await importPdf('exemple_feuille_reponse.pdf', 2);
  checked('Lecture du gabarit PDF de deux pages');
  await draw(0.1, 0.11, 0.62, 0.06);
  checked('Sélection et aperçu PNG');
  const firstCrop = await page.locator('#cropImage').getAttribute('src');
  await page.locator('#zoomIn').click();
  assert.equal(await page.locator('#cropImage').getAttribute('src'), firstCrop);
  await page.locator('#fitPage').click();
  await page.locator('#selectionBox').focus();
  await page.keyboard.press('ArrowRight');
  await saved();
  assert.notEqual(await page.locator('#cropImage').getAttribute('src'), firstCrop);
  const handle = await page.locator('.handle.se').boundingBox();
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2);
  await page.mouse.down();
  await page.mouse.move(handle.x + 15, handle.y + 12, { steps: 4 });
  await page.mouse.up();
  await saved();
  await page.waitForFunction(() => document.getElementById('cropImage').complete && document.getElementById('cropImage').naturalWidth > 0);
  const pixelsMatch = await page.evaluate(async () => {
    const source = document.getElementById('pdfCanvas');
    const image = document.getElementById('cropImage');
    const stored = await new Promise((resolve, reject) => {
      const req = indexedDB.open('copies-local-prototype', 1);
      req.onerror = () => reject(req.error);
      req.onsuccess = () => {
        const db = req.result;
        const read = db.transaction('sessions').objectStore('sessions').get('current');
        read.onsuccess = () => { resolve(read.result); db.close(); };
        read.onerror = () => reject(read.error);
      };
    });
    const region = stored.regions[stored.page];
    const left = Math.floor(region.x * source.width);
    const top = Math.floor(region.y * source.height);
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth; canvas.height = image.naturalHeight;
    canvas.getContext('2d').drawImage(image, 0, 0);
    const actual = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
    const expected = source.getContext('2d').getImageData(left, top, canvas.width, canvas.height).data;
    return actual.every((value, i) => value === expected[i]);
  });
  assert.equal(pixelsMatch, true);
  checked('Zoom sans altération, déplacement clavier, redimensionnement et recadrage exact pixel par pixel');
  const pageOneCrop = await page.locator('#cropImage').getAttribute('src');
  await page.locator('#nextPage').click();
  await page.waitForFunction(() => document.getElementById('pageLabel').textContent === 'Page 2 / 2' && !document.getElementById('previousPage').disabled);
  assert.equal(await page.locator('#cropPlaceholder').isVisible(), true);
  await draw(0.12, 0.12, 0.4, 0.08);
  await page.locator('#previousPage').click();
  await page.waitForFunction(() => document.getElementById('pageLabel').textContent === 'Page 1 / 2' && !document.getElementById('nextPage').disabled);
  assert.equal(await page.locator('#cropImage').getAttribute('src'), pageOneCrop);
  checked('Navigation multipage et zone indépendante pour chaque page');
  await importPdf('exemple_copies.pdf', 8);
  for (let i = 2; i <= 8; i++) {
    await page.locator('#nextPage').click();
    await page.waitForFunction(number => document.getElementById('pageLabel').textContent === `Page ${number} / 8` && !document.getElementById('importButton').disabled, i);
  }
  assert.equal(await page.locator('#nextPage').isDisabled(), true);
  for (let i = 7; i >= 1; i--) {
    await page.locator('#previousPage').click();
    await page.waitForFunction(number => document.getElementById('pageLabel').textContent === `Page ${number} / 8` && !document.getElementById('importButton').disabled, i);
  }
  await draw(0.27, 0.12, 0.4, 0.05);
  checked('Rendu des huit pages du PDF de copies scannées');
  assert.deepEqual(requests.filter(url => /^https?:/.test(url)), []);
  checked('Aucun accès réseau à l’ouverture, à l’import, au rendu ou au recadrage');
  await page.screenshot({ path: path.join(output, 'prototype.png'), fullPage: true });

  const exactImage = await page.locator('#cropImage').getAttribute('src');
  const mockResult = { transcription: 'Texte de test <img src=x onerror=alert(1)>', commentaire: 'Réponse simulée pour le test automatisé.', lisible: true };
  const success = { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(mockResult) }] }], usage: { total_tokens: 123 } };
  let sent;
  await page.route('https://api.openai.com/v1/responses', async route => {
    sent = route.request().postDataJSON();
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(success) });
  });
  await page.locator('#apiKey').fill(fakeKey);
  await page.locator('#sendButton').click();
  await page.locator('#resultPanel').waitFor({ state: 'visible' });
  await waitApiDone(); await saved();
  assert.equal(sent.store, false);
  assert.equal(sent.input.length, 1);
  assert.equal(sent.input[0].content[1].image_url, exactImage);
  assert.equal(sent.input[0].content[1].type, 'input_image');
  assert.equal(sent.text.format.strict, true);
  assert.equal(JSON.stringify(sent).includes('exemple_copies.pdf'), false);
  assert.equal(JSON.stringify(sent).includes('JVBERi0'), false);
  assert.equal(JSON.stringify(sent).includes(fakeKey), false);
  assert.equal(await page.locator('#transcription').innerText(), mockResult.transcription);
  assert.equal(await page.locator('#resultPanel img').count(), 0);
  checked('API simulée : uniquement le PNG affiché et la consigne, store:false, résultat structuré affiché sans interpréter le HTML');

  const persistedContainsKey = await page.evaluate(async key => {
    const db = await new Promise((resolve, reject) => {
      const req = indexedDB.open('copies-local-prototype', 1);
      req.onsuccess = () => resolve(req.result); req.onerror = () => reject(req.error);
    });
    const result = await new Promise((resolve, reject) => {
      const req = db.transaction('sessions').objectStore('sessions').getAll();
      req.onsuccess = () => resolve(JSON.stringify(req.result).includes(key)); req.onerror = () => reject(req.error);
    });
    db.close(); return result;
  }, fakeKey);
  assert.equal(persistedContainsKey, false);
  const downloadEvent = page.waitForEvent('download');
  await page.locator('#exportSession').click();
  const download = await downloadEvent;
  const backupPath = path.join(profile, 'backup.json');
  await download.saveAs(backupPath);
  const backupText = await fs.readFile(backupPath, 'utf8');
  const backup = JSON.parse(backupText);
  assert.equal(backupText.includes(fakeKey), false);
  assert.equal(Buffer.from(backup.session.document.bytes, 'base64').length, (await fs.stat(path.join(root, 'exemple', 'exemple_copies.pdf'))).size);
  checked('PDF inclus dans la sauvegarde ; clé API absente de la sauvegarde et d’IndexedDB');

  await context.close();
  await launch();
  await page.locator('#resultPanel').waitFor({ state: 'visible' });
  assert.equal(await page.locator('#pageLabel').innerText(), 'Page 1 / 8');
  assert.equal(await page.locator('#cropImage').getAttribute('src'), exactImage);
  assert.equal(await page.locator('#transcription').innerText(), mockResult.transcription);
  assert.equal((await page.locator('#apiKey').inputValue()).length, 0);
  checked('Fermeture et relance du navigateur : PDF, zone et résultat restaurés ; clé de session effacée');

  await page.locator('#apiKey').fill(fakeKey);
  for (const [status, response, expected] of [
    [401, { error: { message: 'invalid' } }, /Clé API refusée/],
    [429, { error: { message: 'quota' } }, /Quota/],
    [400, { error: { message: `Invalid ${fakeKey}` } }, /clé masquée/],
    [200, { status: 'incomplete', output: [] }, /incomplète/],
    [200, { status: 'completed', output: [{ content: [{ type: 'output_text', text: 'not JSON' }] }] }, /structuré/],
    [200, { status: 'completed', output: [{ content: [{ type: 'refusal', refusal: 'refused' }] }] }, /pas pu analyser/]
  ]) {
    await apiMock(status, response);
    await page.locator('#sendButton').click();
    await waitApiDone();
    assert.match(await page.locator('#apiStatus').innerText(), expected);
    assert.equal(await page.locator('#transcription').innerText(), mockResult.transcription);
    assert.equal(await page.locator('#apiStatus').innerText().then(s => s.includes(fakeKey)), false);
  }
  checked('Gestion des clés refusées, quotas, erreurs, réponses incomplètes, JSON invalide et refus du modèle ; ancien résultat conservé');

  await page.unroute('https://api.openai.com/v1/responses');
  await page.route('https://api.openai.com/v1/responses', route => route.abort('failed'));
  await page.locator('#sendButton').click(); await waitApiDone();
  assert.match(await page.locator('#apiStatus').innerText(), /Connexion à OpenAI impossible/);
  await page.unroute('https://api.openai.com/v1/responses');
  await page.route('https://api.openai.com/v1/responses', async route => {
    await new Promise(resolve => setTimeout(resolve, 1500));
    await route.abort().catch(() => {});
  });
  await page.locator('#sendButton').click();
  await page.locator('#cancelButton').click(); await waitApiDone();
  assert.match(await page.locator('#apiStatus').innerText(), /annulé/);
  checked('Erreur réseau et annulation de l’appel sans perte du résultat précédent');

  await page.evaluate(() => { window.COPIES_CONFIG.timeoutMs = 1000; });
  await page.locator('#sendButton').click(); await waitApiDone();
  assert.match(await page.locator('#apiStatus').innerText(), /Délai dépassé/);
  await page.evaluate(() => { window.COPIES_CONFIG.timeoutMs = 90000; });
  checked('Délai maximal d’appel : interface débloquée et résultat précédent conservé');

  await page.locator('#pdfInput').setInputFiles({ name: 'invalide.pdf', mimeType: 'application/pdf', buffer: Buffer.from('pas un PDF') });
  await page.waitForFunction(() => document.getElementById('notice').textContent.includes('Impossible'));
  assert.equal(await page.locator('#documentName').innerText(), 'exemple_copies.pdf');
  await page.locator('#sessionInput').setInputFiles({ name: 'invalide.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"incorrect"}') });
  await page.waitForFunction(() => document.getElementById('notice').textContent.includes('Restauration impossible'));
  assert.equal(await page.locator('#cropImage').getAttribute('src'), exactImage);
  checked('Imports PDF et sauvegardes invalides rejetés sans écraser la session');

  await context.setOffline(true);
  await page.reload();
  await page.waitForFunction(() => !document.getElementById('importButton').disabled);
  assert.equal(await page.locator('#cropImage').getAttribute('src'), exactImage);
  await context.setOffline(false);
  checked('Réouverture et rendu du PDF sans connexion Internet');

  const fallback = await context.newPage();
  fallback.on('pageerror', error => errors.push(error.message));
  await fallback.addInitScript(() => Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Storage denied', 'SecurityError'); } }));
  await fallback.goto(url);
  await fallback.waitForFunction(() => !document.getElementById('importButton').disabled);
  assert.match(await fallback.locator('#saveStatus').innerText(), /mémoire/);
  await fallback.locator('#sessionInput').setInputFiles(backupPath);
  await fallback.locator('#resultPanel').waitFor({ state: 'visible' });
  assert.equal(await fallback.locator('#cropImage').getAttribute('src'), exactImage);
  assert.equal(await fallback.locator('#exportSession').isEnabled(), true);
  await fallback.close();
  checked('Stockage navigateur refusé : mode mémoire explicite et restauration/export de secours opérationnels');

  await page.setViewportSize({ width: 390, height: 900 });
  await page.waitForFunction(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  await page.screenshot({ path: path.join(output, 'mobile.png'), fullPage: true });
  checked('Interface utilisable sur un écran de 390 pixels, sans débordement horizontal');

  if (process.argv.includes('--connectivity')) {
    await page.unroute('https://api.openai.com/v1/responses');
    const connectivity = await page.evaluate(async () => {
      try {
        const response = await fetch('https://api.openai.com/v1/responses', {
          method: 'POST',
          headers: { Authorization: 'Bearer prototype-connectivity-test-invalid', 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: 'gpt-5.4-mini', input: 'Test de connectivité sans document.', store: false }),
          credentials: 'omit', referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(15000)
        });
        return { endpoint: '/v1/responses', method: 'POST', status: response.status, received: true, documentSent: false };
      } catch (error) { return { received: false, error: error.message }; }
    });
    report.connectivity = connectivity;
    console.log('CONNECTIVITÉ', JSON.stringify(connectivity));
  }
  assert.deepEqual(requests.filter(url => /^https?:/.test(url) && !url.startsWith('https://api.openai.com/')), []);
  assert.deepEqual(errors, []);
}

main().then(async () => {
  await context?.close();
  await fs.writeFile(path.join(output, 'verification.json'), JSON.stringify(report, null, 2));
  await fs.rm(profile, { recursive: true, force: true });
  console.log('Vérification terminée.');
}).catch(async error => {
  console.error(error);
  if (page) console.error('État affiché :', await page.locator('#notice').innerText().catch(() => 'indisponible'));
  if (page) await page.screenshot({ path: path.join(output, 'failure.png'), fullPage: true }).catch(() => {});
  await context?.close();
  if (profile) await fs.rm(profile, { recursive: true, force: true });
  process.exitCode = 1;
});
