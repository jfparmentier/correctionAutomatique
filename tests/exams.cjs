const { downloadExamBackup, renameCurrentExam } = require('./exam-backup.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
const output = path.join(__dirname, 'artifacts');
const report = { checks: [], liveApi: 'Générations testées avec réponses simulées ; clé réelle à renseigner dans l’application.' };
const key = 'sk-exam-test-fixture-not-a-real-key';
let context, page, temporary;
const errors = [], requests = [];
const url = name => pathToFileURL(path.join(root, name)).href;
const checked = text => { report.checks.push(text); console.log('OK', text); };
async function launch(profile) {
  context = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, viewport: { width: 1500, height: 1100 }, acceptDownloads: true });
  page = context.pages()[0] || await context.newPage();
  await context.addInitScript(() => {
    const fixture = { apiKey: '', models: { recognition: 'gpt-5.4-mini', analysis: 'gpt-5.4' }, timeoutMs: 90000 };
    Object.defineProperty(window, 'COPIES_CONFIG', { get: () => fixture, set: () => {}, configurable: false });
  });
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => requests.push(r.url()));
  await page.goto(url('index.html'));
  await page.waitForFunction(() => !document.getElementById('libraryButton').disabled);
}
async function saved() { await page.waitForFunction(() => document.getElementById('saveStatus').dataset.state === 'saved'); }
async function create(title, button = '#createExamCard') {
  if (await page.locator('#libraryView').isHidden()) await page.locator('#libraryButton').click();
  await page.locator(button).click(); await page.locator('#newExamTitle').fill(title); await page.locator('#createExamSubmit').click();
  await page.waitForFunction(title => document.getElementById('examTitle').textContent === title && !document.getElementById('importButton').disabled, title);
}
async function draw(mode, x, y, w, h) {
  await page.locator('#viewerViewport').scrollIntoViewIfNeeded();
  await page.locator('#viewerViewport').evaluate(el => { el.scrollTop = 0; el.scrollLeft = 0; });
  if (mode) await page.locator(mode).click();
  const box = await page.locator('#selectionLayer').boundingBox();
  await page.mouse.move(box.x + x * box.width, box.y + y * box.height); await page.mouse.down();
  await page.mouse.move(box.x + (x + w) * box.width, box.y + (y + h) * box.height, { steps: 7 }); await page.mouse.up();
  await saved();
}
async function fillQuestion(title, points, criteria) {
  await page.locator('#questionTitle').fill(title);
  await page.locator('#statement').fill(`Énoncé pour ${title} : expliquer la transformation thermodynamique.`);
  await page.locator('#expectedAnswer').fill(`Réponse attendue pour ${title}.`);
  await page.locator('#maxPoints').fill(String(points));
  await page.locator('.rubric-row textarea').first().fill(criteria[0][0]);
  await page.locator('.rubric-row input').first().fill(String(criteria[0][1]));
  for (const [description, score] of criteria.slice(1)) {
    await page.locator('#addCriterion').click();
    await page.locator('.rubric-row textarea').last().fill(description); await page.locator('.rubric-row input').last().fill(String(score));
  }
  await page.locator('#confirmQuestionChanges').click();
  await saved();
}
async function selectedCrop() {
  return page.evaluate(async () => {
    const exam = (await ExamStore.readSavedMetadata(document.getElementById('editorView').dataset.examId)).exam;
    const q = exam.questions.map(q => q.configurationDraft || q).find(q => q.title === document.getElementById('questionTitle').value);
    return BatchPDF.cropCanvas(document.getElementById('pdfCanvas'), q.region).toDataURL('image/png');
  });
}
async function upload(name = 'exemple_feuille_reponse.pdf') {
  await page.locator('#pdfInput').setInputFiles(path.join(root, 'exemple', name));
  await page.waitForFunction(name => document.getElementById('documentName').textContent === name && !document.getElementById('importButton').disabled, name);
  await saved();
}
async function getBackup(name) {
  const download = await downloadExamBackup(page);
  const filename = path.join(temporary, name); await download.saveAs(filename); return { filename, data: JSON.parse(await fs.readFile(filename, 'utf8')) };
}
const response = result => ({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(result) }] }] });
async function mock(status, data, capture) {
  await page.unroute('https://api.openai.com/v1/responses');
  await page.route('https://api.openai.com/v1/responses', route => { if (capture) capture(route.request().postDataJSON()); return route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(data) }); });
}
async function aiDone() { await page.waitForFunction(() => document.getElementById('cancelGeneration').hidden); }
async function main() {
  await fs.mkdir(output, { recursive: true }); temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'copies-exams-test-'));
  await launch(path.join(temporary, 'main-profile')); report.browser = context.browser().version();
  assert.equal(new URL(page.url()).protocol, 'file:'); assert.equal(await page.locator('#libraryEmpty').isVisible(), true);
  await create('Thermodynamique', '#firstExamButton'); assert.equal(await page.locator('#paper').isVisible(), false);
  checked('Création d’un examen avec uniquement un titre, en ouverture directe file://');
  await upload(); await draw('#zoneList [data-zone="name"]', 0.13, 0.11, 0.5, 0.05);
  await draw('#addQuestion', 0.12, 0.2, 0.35, 0.22);
  await fillQuestion('Diagramme P-V', 3, [['Axes et grandeurs', 1], ['Allure de la courbe', 2]]);
  await draw('#addQuestion', 0.52, 0.2, 0.35, 0.08);
  await fillQuestion('Travail échangé', 1, [['Expression et unité correctes', 1]]);
  assert.equal(await page.locator('#zoneList .zone-item').count(), 3);
  assert.equal(await page.locator('#configurationTab').getAttribute('data-complete'), 'true');
  assert.equal(await page.locator('#otherRegions .region-ghost').count(), 2);
  checked('Zone d’identité unique, plusieurs questions sur une même page et configuration complète');
  await page.locator('#maxPoints').fill('2');
  assert.match(await page.locator('#questionValidation').innerText(), /barème/);
  assert.equal(await page.locator('#configurationTab').getAttribute('data-complete'), 'false');
  await page.locator('#maxPoints').fill('0.3'); await page.locator('.rubric-row input').first().fill('0.1'); await page.locator('#addCriterion').click();
  await page.locator('.rubric-row textarea').last().fill('Justification'); await page.locator('.rubric-row input').last().fill('0.2');
  await page.locator('#confirmQuestionChanges').click();
  assert.equal(await page.locator('#configurationTab').getAttribute('data-complete'), 'true');
  await page.locator('#maxPoints').fill('1'); await page.locator('.rubric-row input').first().fill('0.5'); await page.locator('.rubric-row input').last().fill('0.5');
  await page.locator('#confirmQuestionChanges').click(); await saved(); checked('Validation du barème, détection des totaux incohérents et prise en charge des points décimaux');
  await page.locator('#nextPage').click(); await page.waitForFunction(() => document.getElementById('pageLabel').textContent === 'Page 2 / 2' && !document.getElementById('addQuestion').disabled);
  await draw('#addQuestion', 0.12, 0.2, 0.62, 0.1); await fillQuestion('Bilan énergétique', 2, [['Bilan et signes', 2]]);
  await page.locator('#zoneList .zone-item').nth(1).click();
  await page.waitForFunction(() => document.getElementById('pageLabel').textContent === 'Page 1 / 2' && document.getElementById('questionTitle').value === 'Diagramme P-V');
  assert.equal(await page.locator('#maxPoints').inputValue(), '3'); assert.equal(await page.locator('.rubric-row').count(), 2);
  const cropBefore = await selectedCrop();
  await page.locator('#zoomIn').click(); assert.equal(await selectedCrop(), cropBefore); await page.locator('#fitPage').click();
  await page.locator('#selectionBox').focus(); await page.keyboard.press('ArrowRight'); await saved();
  await page.locator('#confirmQuestionChanges').click(); await saved();
  assert.equal(await page.locator('#zoneList .zone-item').count(), 4);
  const geometry = await getBackup('geometry.json');
  assert.ok(Math.abs(geometry.data.exam.nameRegion.x - .13) < .00001);
  assert.ok(Math.abs(geometry.data.exam.nameRegion.w - .5) < .00001);
  assert.ok(geometry.data.exam.questions[0].region.x > .12);
  checked('Zones multipages, sélection depuis la liste, zoom et déplacement sans créer de question supplémentaire');
  await renameCurrentExam(page, 'Thermodynamique — Session A'); await saved();
  assert.deepEqual(requests.filter(u => /^https?:/.test(u)), []);
  await page.screenshot({ path: path.join(output, 'exams-editor.png'), fullPage: true });
  checked('Configuration manuelle sans appel réseau et renommage sauvegardé');
  await create('Deuxième examen'); assert.equal(await page.locator('#zoneList .zone-item').count(), 1); assert.equal(await page.locator('#paper').isVisible(), false);
  await page.locator('#libraryButton').click(); await page.locator('.exam-card-open').filter({ hasText: 'Thermodynamique — Session A' }).click();
  await page.waitForFunction(() => document.getElementById('examTitle').textContent.includes('Session A') && !document.getElementById('importButton').disabled);
  await page.locator('#zoneList .zone-item').nth(1).click(); assert.equal(await page.locator('#questionTitle').inputValue(), 'Diagramme P-V');
  checked('Examens indépendants : changer d’examen conserve son PDF, ses questions et ses barèmes');
  await page.locator('#settingsButton').click(); await page.locator('#apiKey').fill(key); await page.locator('#settingsForm button[type=submit]').click();
  await page.locator('#settingsDialog').waitFor({ state: 'hidden' });
  const selectedCropImage = await selectedCrop(); let sent;
  await page.locator('#expectedAnswer').fill(''); assert.equal(await page.locator('#generateRubric').isDisabled(), true);
  await mock(200, response({ expectedAnswer: 'Réponse proposée pour le diagramme.' }), body => { sent = body; });
  await page.locator('#generateExpected').click(); await aiDone();
  assert.equal(await page.locator('#expectedAnswer').inputValue(), 'Réponse proposée pour le diagramme.');
  assert.equal(await page.locator('#proposalBox').isVisible(), false); assert.equal(await page.locator('#generateRubric').isEnabled(), true);
  assert.match(await page.locator('#aiStatus').innerText(), /insérée/);
  assert.equal(sent.store, false); assert.equal(sent.model, 'gpt-5.4');
  assert.deepEqual(sent.reasoning, { effort: 'low' });
  assert.equal(sent.input.length, 1); assert.equal(sent.input[0].role, 'user');
  assert.deepEqual(sent.input[0].content.map(c => c.type), ['input_text', 'input_image']);
  assert.deepEqual(JSON.parse(sent.input[0].content[0].text), { enonce: await page.locator('#statement').inputValue(), points: 3 });
  assert.equal(sent.input[0].content[1].image_url, selectedCropImage); assert.equal(sent.input[0].content[1].detail, 'high');
  assert.equal(JSON.stringify(sent).includes('exemple_feuille'), false); assert.equal(JSON.stringify(sent).includes('Travail échangé'), false); assert.equal(JSON.stringify(sent).includes(key), false);
  await saved();
  checked('Réponse attendue : PNG envoyé identique au cadrage, insertion dans le brouillon et sauvegarde automatique');
  await page.locator('#expectedAnswer').fill('Réponse retouchée manuellement.');
  await page.locator('#nextPage').click(); await page.waitForFunction(() => document.getElementById('pageLabel').textContent === 'Page 2 / 2' && !document.getElementById('generateExpected').disabled);
  await page.locator('#generateExpected').click(); await aiDone();
  assert.equal(sent.input[0].content[1].image_url, selectedCropImage);
  assert.equal(await page.locator('#pageLabel').innerText(), 'Page 2 / 2'); assert.equal(await page.locator('#proposalBox').isVisible(), false);
  assert.equal(await page.locator('#expectedAnswer').inputValue(), 'Réponse proposée pour le diagramme.');
  await page.locator('#previousPage').click(); await page.waitForFunction(() => document.getElementById('pageLabel').textContent === 'Page 1 / 2' && !document.getElementById('generateExpected').disabled);
  checked('Régénération après retouche manuelle : utilisation de la page de la question même si une autre page est affichée');
  await mock(200, response({ criteria: [{ description: 'Axes', points: 1 }, { description: 'Courbe et justification', points: 2 }] }), body => { sent = body; });
  await page.locator('#generateRubric').click(); await aiDone();
  assert.equal(await page.locator('.rubric-row textarea').first().inputValue(), 'Axes et grandeurs');
  assert.deepEqual(Object.keys(JSON.parse(sent.input)).sort(), ['enonce', 'points', 'reponse_attendue']);
  assert.equal(JSON.stringify(sent).includes('data:image'), false);
  await page.locator('#discardProposal').click(); assert.equal(await page.locator('.rubric-row textarea').first().inputValue(), 'Axes et grandeurs');
  await page.locator('#generateRubric').click(); await aiDone();
  await page.locator('#applyProposal').click(); assert.equal(await page.locator('.rubric-row textarea').first().inputValue(), 'Axes');
  checked('Barème GPT : contexte textuel uniquement, aperçu, abandon ou application explicite');
  for (const [status, result, pattern] of [
    [200, response({ criteria: [{ description: 'Total incorrect', points: 9 }] }), /au lieu de 3/],
    [401, { error: {} }, /Clé API refusée/],
    [429, { error: {} }, /Quota/],
    [200, { status: 'incomplete', output: [] }, /incomplète/],
    [200, { status: 'completed', output: [{ content: [{ type: 'output_text', text: 'invalide' }] }] }, /format attendu/]
  ]) {
    await mock(status, result); await page.locator('#generateRubric').click(); await aiDone();
    assert.match(await page.locator('#aiStatus').innerText(), pattern); assert.equal(await page.locator('.rubric-row textarea').first().inputValue(), 'Axes');
  }
  for (const [status, result, pattern] of [
    [401, { error: {} }, /Clé API refusée/],
    [200, response({ expectedAnswer: '' }), /vide ou invalide/],
    [200, { status: 'incomplete', output: [] }, /incomplète/],
    [200, { status: 'completed', output: [{ content: [{ type: 'output_text', text: 'invalide' }] }] }, /format attendu/]
  ]) {
    await mock(status, result); await page.locator('#generateExpected').click(); await aiDone();
    assert.match(await page.locator('#aiStatus').innerText(), pattern);
    assert.equal(await page.locator('#expectedAnswer').inputValue(), 'Réponse proposée pour le diagramme.'); assert.equal(await page.locator('#proposalBox').isVisible(), false);
  }
  await page.unroute('https://api.openai.com/v1/responses');
  await page.route('https://api.openai.com/v1/responses', async route => { await new Promise(resolve => setTimeout(resolve, 1500)); await route.abort().catch(() => {}); });
  await page.locator('#generateExpected').click(); assert.equal(await page.locator('#libraryButton').isDisabled(), true); await page.locator('#cancelGeneration').click(); await aiDone();
  assert.match(await page.locator('#aiStatus').innerText(), /annulée/);
  assert.equal(await page.locator('#expectedAnswer').inputValue(), 'Réponse proposée pour le diagramme.');
  await page.evaluate(() => { window.COPIES_CONFIG.timeoutMs = 1000; }); await page.locator('#generateExpected').click(); await aiDone();
  assert.match(await page.locator('#aiStatus').innerText(), /Délai dépassé/);
  assert.equal(await page.locator('#expectedAnswer').inputValue(), 'Réponse proposée pour le diagramme.');
  checked('Refus des barèmes incohérents, gestion des erreurs API, annulation et délai sans écraser les champs');
  await page.locator('#confirmQuestionChanges').click(); await saved(); const backup = await getBackup('exam.json');
  assert.equal(JSON.stringify(backup.data).includes(key), false); assert.equal(backup.data.exam.questions.length, 3);
  assert.equal(Buffer.from(backup.data.document.bytes, 'base64').length, (await fs.stat(path.join(root, 'exemple', 'exemple_feuille_reponse.pdf'))).size);
  const storedSecret = await page.evaluate(async key => {
    const db = await new Promise(resolve => { const r = indexedDB.open('copies-exams'); r.onsuccess = () => resolve(r.result); });
    const all = await Promise.all(['exams', 'documents', 'settings'].map(name => new Promise(resolve => { const r = db.transaction(name).objectStore(name).getAll(); r.onsuccess = () => resolve(r.result); })));
    db.close(); return JSON.stringify(all).includes(key);
  }, key);
  assert.equal(storedSecret, false);
  await context.close(); await launch(path.join(temporary, 'main-profile'));
  assert.equal(await page.locator('#examTitle').textContent(), 'Thermodynamique — Session A'); assert.equal(await page.locator('#zoneList .zone-item').count(), 4);
  await page.locator('#zoneList .zone-item').nth(1).click(); assert.equal(await page.locator('#expectedAnswer').inputValue(), 'Réponse proposée pour le diagramme.');
  await page.locator('#settingsButton').click(); assert.equal((await page.locator('#apiKey').inputValue()).length, 0); await page.locator('[data-close=settingsDialog]').click();
  checked('Fermeture et relance : tous les examens restaurés ; clé absente d’IndexedDB, des exports et de la session suivante');
  await page.locator('#libraryButton').click();
  await page.waitForFunction(() => !document.getElementById('importBackupButton').disabled && !document.getElementById('libraryView').hidden);
  await page.locator('#backupInput').setInputFiles(backup.filename);
  await page.waitForFunction(() => !document.getElementById('editorView').hidden && !document.getElementById('importButton').disabled);
  const restored = await getBackup('restored.json'); assert.notEqual(restored.data.exam.id, backup.data.exam.id); assert.notEqual(restored.data.exam.questions[0].id, backup.data.exam.questions[0].id);
  assert.deepEqual(restored.data.exam.nameRegion, backup.data.exam.nameRegion);
  assert.equal(restored.data.document.bytes, backup.data.document.bytes);
  checked('Export et import complets : PDF, identité, questions et barèmes ; restauration en copie indépendante');
  await page.locator('#pdfInput').setInputFiles(path.join(root, 'exemple', 'exemple_copies.pdf')); await page.locator('#confirmCancel').click();
  assert.equal(await page.locator('#documentName').innerText(), 'exemple_feuille_reponse.pdf');
  await page.locator('#pdfInput').setInputFiles({ name: 'invalide.pdf', mimeType: 'application/pdf', buffer: Buffer.from('pas un PDF') }); await page.locator('#confirmAccept').click();
  await page.waitForFunction(() => document.getElementById('notice').textContent.includes('Import impossible'));
  assert.equal(await page.locator('#zoneList .zone-item').count(), 4);
  await page.locator('#pdfInput').setInputFiles(path.join(root, 'exemple', 'exemple_copies.pdf')); await page.locator('#confirmAccept').click();
  await page.waitForFunction(() => document.getElementById('pageLabel').textContent === 'Page 1 / 8' && !document.getElementById('importButton').disabled);
  const replaced = await getBackup('replaced.json'); assert.equal(replaced.data.exam.nameRegion, null); assert.equal(replaced.data.exam.questions.every(q => q.region === null), true);
  assert.equal(replaced.data.exam.questions[0].expectedAnswer, 'Réponse proposée pour le diagramme.');
  checked('Remplacement du PDF confirmé : zones à redessiner, énoncés et barèmes conservés ; PDF invalide sans perte');
  await page.locator('#zoneList .zone-item').nth(1).click(); assert.equal(await page.locator('#generateExpected').isDisabled(), true);
  checked('Réponse attendue GPT désactivée tant que la zone de la question est absente');
  await page.locator('#deleteQuestion').click(); await page.locator('#confirmCancel').click();
  assert.equal(await page.locator('#zoneList .zone-item').count(), 4);
  await page.locator('#deleteQuestion').click(); await page.locator('#confirmAccept').click(); assert.equal(await page.locator('#zoneList .zone-item').count(), 3);
  const deletedExamId = await page.locator('#editorView').getAttribute('data-exam-id');
  await page.locator('#libraryButton').click();
  await page.locator(`.exam-card[data-exam-id="${deletedExamId}"] .exam-delete`).click(); await page.locator('#confirmAccept').click(); await page.waitForFunction(() => document.querySelectorAll('#examGrid .exam-card').length === 2);
  checked('Suppression d’une question et d’un examen avec confirmation, sans affecter les autres examens');
  await page.locator('#backupInput').setInputFiles({ name: 'invalide.json', mimeType: 'application/json', buffer: Buffer.from('{"format":"incorrect"}') });
  await page.waitForFunction(() => document.getElementById('notice').textContent.includes('Restauration impossible')); assert.equal(await page.locator('#examGrid .exam-card').count(), 2);
  await context.setOffline(true); await page.reload(); await page.waitForFunction(() => !document.getElementById('libraryButton').disabled);
  await page.locator('.exam-card-open').filter({ hasText: 'Session A' }).click(); await page.waitForFunction(() => !document.getElementById('paper').hidden && !document.getElementById('importButton').disabled);
  await context.setOffline(false); checked('Sauvegardes invalides rejetées et réouverture des examens sans Internet');
  await page.setViewportSize({ width: 390, height: 900 }); await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1);
  await page.screenshot({ path: path.join(output, 'exams-mobile.png'), fullPage: true }); checked('Interface à 390 pixels sans débordement horizontal');
  await context.close();

  await launch(path.join(temporary, 'legacy-profile'));
  await page.evaluate(async document => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open('copies-local-prototype', 1);
      request.onupgradeneeded = () => request.result.createObjectStore('sessions');
      request.onsuccess = () => resolve(request.result); request.onerror = () => reject(request.error);
    });
    await new Promise((resolve, reject) => {
      const tx = db.transaction('sessions', 'readwrite');
      tx.objectStore('sessions').put({ document: { name: document.name, bytes: Uint8Array.from(atob(document.bytes), c => c.charCodeAt(0)) }, regions: { 1: { x: .1, y: .12, w: .4, h: .06 } } }, 'current');
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    }); db.close();
  }, geometry.data.document);
  await context.close(); await launch(path.join(temporary, 'legacy-profile'));
  assert.equal(await page.locator('#examGrid .exam-card').count(), 0);
  assert.equal(await page.locator('#libraryEmpty').isVisible(), true);
  const legacyIntact = await page.evaluate(async () => {
    const db = await new Promise(resolve => { const r = indexedDB.open('copies-local-prototype'); r.onsuccess = () => resolve(r.result); });
    const result = await new Promise(resolve => { const r = db.transaction('sessions').objectStore('sessions').get('current'); r.onsuccess = () => resolve(!!r.result.document && Object.keys(r.result.regions).length === 1); }); db.close(); return result;
  });
  assert.equal(legacyIntact, true);
  await page.locator('#backupInput').setInputFiles({ name: 'ancienne-session.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ format: 'copies-local-prototype', version: 1, session: { document: geometry.data.document } })) });
  await page.waitForFunction(() => document.getElementById('notice').textContent.includes('Restauration impossible'));
  assert.equal(await page.locator('#examGrid .exam-card').count(), 0);
  checked('Ancienne session ignorée au démarrage et à l’import : aucun examen recréé, données locales d’origine conservées');
  await context.close();
  await launch(path.join(temporary, 'fallback-profile'));
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Refusé', 'SecurityError'); } }));
  await page.reload(); await page.waitForFunction(() => !document.getElementById('libraryButton').disabled);
  await create('Examen en mémoire', '#firstExamButton');
  await page.locator('#pdfInput').setInputFiles(path.join(root, 'exemple', 'exemple_feuille_reponse.pdf'));
  await page.waitForFunction(() => !document.getElementById('paper').hidden && !document.getElementById('importButton').disabled);
  assert.match(await page.locator('#saveStatus').textContent(), /mémoire/);
  const fallback = await getBackup('fallback.json'); assert.equal(fallback.data.exam.title, 'Examen en mémoire');
  checked('IndexedDB refusé : création, PDF et export disponibles en mémoire avec avertissement explicite');
  assert.deepEqual(errors, []); assert.deepEqual(requests.filter(u => /^https?:/.test(u) && !u.startsWith('https://api.openai.com/')), []);
}
main().then(async () => { await context?.close(); await fs.writeFile(path.join(output, 'exams-verification.json'), JSON.stringify(report, null, 2)); await fs.rm(path.join(output, 'exams-failure.png'), { force: true }); await fs.rm(temporary, { recursive: true, force: true }); console.log('Vérification étape 2 terminée.'); }).catch(async error => { console.error(error); if (page) { console.error('État:', await page.locator('#notice').innerText().catch(() => 'indisponible')); await page.screenshot({ path: path.join(output, 'exams-failure.png'), fullPage: true }).catch(() => {}); } await context?.close(); if (temporary) await fs.rm(temporary, { recursive: true, force: true }); process.exitCode = 1; });
