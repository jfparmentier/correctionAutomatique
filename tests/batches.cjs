const { downloadExamBackup } = require('./exam-backup.cjs');
/* Browser integration, entirely file://. Personal config is overridden and
   every HTTP request is blocked and counted. No API call or upload is used. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..'), output = path.join(__dirname, 'artifacts');
const report = { checks: [], apiCalls: 0 }, errors = [], requests = [];
let context, page, temporary, fixture;
const checked = text => { report.checks.push(text); console.log('OK', text); };
const url = file => pathToFileURL(path.join(root, file)).href;
const fakeKey = 'sk-batch-test-fixture-not-a-real-key';
function syntheticPDF(count, label) {
  const objects = ['', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'];
  const children = [];
  for (let i = 0; i < count; i++) {
    const page = objects.length + 1, content = `BT /F1 16 Tf 50 740 Td (${label} page ${i + 1}) Tj ET`;
    children.push(`${page} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${page + 1} 0 R >>`, `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
  }
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>'; objects[1] = `<< /Type /Pages /Count ${count} /Kids [${children.join(' ')}] >>`;
  let result = '%PDF-1.4\n'; const offsets = [0];
  objects.forEach((value, i) => { offsets.push(Buffer.byteLength(result)); result += `${i + 1} 0 obj\n${value}\nendobj\n`; });
  const xref = Buffer.byteLength(result); result += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  result += offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('');
  result += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(result);
}
async function launch(profile, file = 'index.html') {
  context = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, viewport: { width: 1600, height: 1100 }, acceptDownloads: true });
  await context.addInitScript(key => {
    const fixture = { apiKey: key, models: { recognition: 'gpt-5.4-mini', analysis: 'gpt-5.4' }, timeoutMs: 1000 };
    Object.defineProperty(window, 'COPIES_CONFIG', { get: () => fixture, set: () => {}, configurable: false });
  }, fakeKey);
  await context.route(/^https?:\/\//, route => { requests.push(route.request().url()); return route.abort(); });
  page = context.pages()[0] || await context.newPage(); page.on('pageerror', e => errors.push(e.message));
  await page.goto(url(file)); await page.waitForFunction(id => !document.getElementById(id).disabled, file === 'index.html' ? 'libraryButton' : 'importButton');
}
async function idle() { await page.waitForFunction(() => !document.getElementById('batchesTab').disabled && !document.getElementById('importBatchButton').disabled); }
async function save() { await page.waitForFunction(() => ['saved', 'memory'].includes(document.getElementById('saveStatus').dataset.state)); }
async function library() { await page.locator('#libraryButton').click(); await page.waitForFunction(() => !document.getElementById('libraryView').hidden && !document.getElementById('importBackupButton').disabled); }
async function importExam(filename) {
  await page.locator('#backupInput').setInputFiles(filename);
  await page.waitForFunction(() => !document.getElementById('editorView').hidden && !document.getElementById('batchesTab').disabled);
}
async function copiesTab() { await page.locator('#batchesTab').click(); await idle(); }
async function upload(file, count) {
  await page.locator('#batchInput').setInputFiles(file);
  await page.waitForFunction(count => document.querySelectorAll('#batchList button').length === count && !document.getElementById('importBatchButton').disabled, count);
}
async function preview(index = 0) {
  await page.locator('#copyCards .copy-card').nth(index).click();
  await page.waitForFunction(() => !document.getElementById('copyPreview').hidden && !document.getElementById('copySelect').disabled);
}
async function openGrouping() { if (!await page.locator('#batchGrouping').evaluate(el => el.open)) await page.locator('#batchGrouping summary').click(); }
async function change(id, value) { if (await page.locator(`#${id}`).evaluate(el => !!el.closest('#batchGrouping'))) await openGrouping(); await page.locator(`#${id}`).fill(String(value)); await page.locator(`#${id}`).dispatchEvent('change'); await idle(); }
async function backup(name) {
  const download = await downloadExamBackup(page);
  const filename = path.join(temporary, name); await download.saveAs(filename); return { filename, data: JSON.parse(await fs.readFile(filename, 'utf8')) };
}
async function coreState() {
  return page.evaluate(async () => {
    const db = await new Promise(resolve => { const r = indexedDB.open('copies-exams'); r.onsuccess = () => resolve(r.result); });
    const names = [...db.objectStoreNames], records = {};
    for (const name of names) records[name] = await new Promise(resolve => { const r = db.transaction(name).objectStore(name).getAll(); r.onsuccess = () => resolve(r.result); });
    const version = db.version; db.close(); return { version, records };
  });
}
async function main() {
  temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'copies-batches-test-')); await fs.mkdir(output, { recursive: true });
  const template = await fs.readFile(path.join(root, 'exemple', 'exemple_feuille_reponse.pdf'));
  const original = await fs.readFile(path.join(root, 'exemple', 'exemple_copies.pdf'));
  const region = (page, x, y, w, h) => ({ page, x, y, w, h });
  const exam = { version: 2, id: 'fixture-exam', title: 'Thermodynamique — Lots', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), template: { name: 'exemple_feuille_reponse.pdf', pageCount: 2 }, nameRegion: region(1, .27, .12, .4, .05), questions: [{ id: 'question-a', title: 'Diagramme', region: region(1, .12, .2, .35, .22), statement: 'Dessiner le diagramme P-V.', expectedAnswer: 'Axes et transformation.', maxPoints: 2, criteria: [{ id: 'criterion-a', description: 'Diagramme correct', points: 2 }] }, { id: 'question-b', title: 'Bilan', region: region(2, .12, .2, .6, .1), statement: 'Établir le bilan.', expectedAnswer: 'Bilan correct.', maxPoints: 3, criteria: [{ id: 'criterion-b', description: 'Bilan complet', points: 3 }] }], page: 1, fit: true, zoom: 1 };
  fixture = { format: 'copies-exam', version: 2, exam, document: { name: 'exemple_feuille_reponse.pdf', bytes: template.toString('base64') } };
  const fixturePath = path.join(temporary, 'exam-v2.json'); await fs.writeFile(fixturePath, JSON.stringify(fixture));
  const profile = path.join(temporary, 'main'); await launch(profile); report.browser = context.browser().version();
  assert.equal(new URL(page.url()).protocol, 'file:'); await importExam(fixturePath); await copiesTab();
  await upload(path.join(root, 'exemple', 'exemple_copies.pdf'), 1);
  assert.equal(await page.locator('#copyCards .copy-card').count(), 4);
  assert.deepEqual(await page.locator('#groupingRows input').evaluateAll(nodes => nodes.map(n => n.value)), ['1, 2', '3, 4', '5, 6', '7, 8']);
  assert.equal(await page.evaluate(() => String(ExamStore.batchCounts(document.getElementById('editorView').dataset.examId).copyCount)), '4'); assert.equal(await page.locator('#batchReadiness').innerText(), 'À vérifier');
  checked('Import local du PDF fourni : 8 pages regroupées en 4 copies de 2 pages, sans appel réseau');
  await preview(); assert.equal(await page.locator('#copyPageLabel').innerText(), 'Page 1 / 2');
  assert.equal(await page.locator('#copyZoneSelect option').count(), 2);
  await page.waitForFunction(() => document.getElementById('copyCropImage').complete && document.getElementById('copyCropImage').naturalWidth > 0);
  await change('copyOffsetX', 1.4); await change('copyOffsetY', -.8); await change('copyScale', 98); await change('copyAngle', 1.2);
  await page.locator('#copyRotation').selectOption('90'); await idle();
  assert.equal(await page.locator('#copyCanvas').evaluate(n => n.width > n.height), true);
  await page.locator('#copyRotation').selectOption('0'); await idle();
  await page.locator('#copyZoneSelect').selectOption({ label: 'Q1 · Diagramme' }); await change('copyRegionX', 14);
  await page.locator('#copyActiveZone').focus(); await page.keyboard.press('ArrowRight'); await save();
  const cropBeforeZoom = await page.locator('#copyCropImage').getAttribute('src'); await page.locator('#copyZoomIn').click();
  assert.equal(await page.locator('#copyCropImage').getAttribute('src'), cropBeforeZoom); await page.locator('#copyFit').click();
  const adjusted = await backup('adjusted.json'); const source = adjusted.data.batches[0];
  assert.equal(source.batch.adjustments['1'].angle, 1.2); assert.ok(Math.abs(source.batch.adjustments['1'].dx - .014) < 1e-10);
  assert.equal(adjusted.data.exam.questions[0].region.x, .12);
  assert.equal(Buffer.from(source.document.bytes, 'base64').equals(original), true);
  assert.equal(source.batch.hash, crypto.createHash('sha256').update(original).digest('hex'));
  const pixelMatch = await page.evaluate(async ({ exam, batch }) => {
    const img = document.getElementById('copyCropImage'); await img.decode();
    const selected = document.getElementById('copyZoneSelect').value;
    const r = BatchCore.effectiveRegions(exam, 1, batch.adjustments[1]).find(r => r.id === selected).region;
    const canvas = document.getElementById('copyCanvas');
    const actualCanvas = document.createElement('canvas'); actualCanvas.width = img.naturalWidth; actualCanvas.height = img.naturalHeight; actualCanvas.getContext('2d').drawImage(img, 0, 0);
    const actual = actualCanvas.getContext('2d').getImageData(0, 0, img.naturalWidth, img.naturalHeight).data;
    const expected = canvas.getContext('2d').getImageData(Math.floor(r.x * canvas.width), Math.floor(r.y * canvas.height), img.naturalWidth, img.naturalHeight).data;
    return actual.every((v, i) => v === expected[i]);
  }, { exam: adjusted.data.exam, batch: source.batch });
  assert.equal(pixelMatch, true);
  checked('Rotation, redressement, décalage, échelle et ajustement individuel ; PNG exact et PDF/gabarit inchangés');
  await page.locator('#nextCopy').click(); await idle();
  assert.equal(Number(await page.locator('#copyOffsetX').inputValue()), Math.round(source.batch.adjustments['3'].dx * 10000) / 100);
  assert.equal(Number(await page.locator('#copyAngle').inputValue()), source.batch.adjustments['3'].angle);
  await page.locator('#nextCopyPage').click(); await idle(); assert.match(await page.locator('#copyPageSource').innerText(), /page source 4/); assert.equal(await page.locator('#copyZoneSelect option').count(), 1);
  await page.locator('#previousCopy').click(); await idle(); assert.equal(await page.locator('#copyAngle').inputValue(), '1.2');
  checked('Navigation copie/page et ajustements isolés par page source');
  await page.locator('#validateBatch').click(); await save(); assert.equal(await page.locator('#batchReadiness').innerText(), 'Lot validé');
  await change('copyAngle', 1.1); assert.equal(await page.locator('#batchReadiness').innerText(), 'À vérifier');
  await page.locator('#validateBatch').click(); await save();
  checked('Validation explicite du lot et nouvelle vérification requise après ajustement');
  await page.evaluate(() => { window.scrollTo(0, 0); document.activeElement?.blur(); });
  await page.screenshot({ path: path.join(output, 'batches-preview.png'), fullPage: true });
  await openGrouping();
  await page.locator('#groupingRows input').nth(1).fill('1, 2'); await page.locator('#applyGrouping').click();
  assert.match(await page.locator('#batchNotice').innerText(), /plusieurs fois/); assert.equal(await page.locator('#validateBatch').isDisabled(), true); await save();
  await context.close(); await launch(profile); await idle();
  assert.equal(await page.locator('#groupingRows input').nth(1).inputValue(), '1, 2');
  const draftBackup = await backup('draft.json'); assert.deepEqual(draftBackup.data.batches[0].batch.copies[1].pages, [3, 4]);
  assert.equal(draftBackup.data.batches[0].batch.groupingDraft.rows[1].text, '1, 2');
  await openGrouping(); await page.locator('#groupingRows input').nth(1).fill('4, 3'); await page.locator('#applyGrouping').click(); await save();
  const reordered = await backup('reordered.json'); assert.deepEqual(reordered.data.batches[0].batch.copies[1].pages, [4, 3]);
  checked('Doublons refusés ; brouillon conservé après fermeture ; ordre des pages modifiable sans perte du découpage appliqué');
  await openGrouping(); await page.locator('#groupingRows .grouping-row').last().locator('button').click(); await page.locator('#applyGrouping').click();
  assert.match(await page.locator('#groupingStatus').innerText(), /non attribuées/); assert.equal(await page.locator('#validateBatch').isDisabled(), true);
  await openGrouping(); await page.locator('#addCopyRow').click(); await page.locator('#groupingRows input').last().fill('7, 8'); await page.locator('#applyGrouping').click();
  await page.locator('#validateBatch').click(); await save();
  checked('Pages non attribuées signalées et ajout/retrait manuel des groupes de copies');
  await page.locator('#configurationTab').click(); await page.waitForFunction(() => !document.getElementById('importButton').disabled);
  await page.locator('#pdfInput').setInputFiles(path.join(root, 'exemple', 'exemple_copies.pdf'));
  await page.waitForFunction(() => document.getElementById('notice').textContent.includes('contient des lots'));
  assert.equal(await page.locator('#confirmDialog').isVisible(), false);
  await page.locator('#zoneList .zone-item').nth(1).click(); await page.locator('#selectionBox').focus(); await page.keyboard.press('ArrowRight'); await save();
  await copiesTab(); assert.equal(await page.locator('#batchReadiness').innerText(), 'À vérifier'); await page.locator('#validateBatch').click(); await save();
  checked('Gabarit protégé tant que des lots existent ; changement des zones signalé comme nécessitant une vérification');
  await page.locator('#batchInput').setInputFiles(path.join(root, 'exemple', 'exemple_copies.pdf')); await idle();
  await page.waitForFunction(() => document.getElementById('batchNotice').textContent.includes('déjà'));
  assert.equal(await page.locator('#batchList button').count(), 1);
  await upload({ name: 'complement.pdf', mimeType: 'application/pdf', buffer: syntheticPDF(5, 'Complement') }, 2);
  assert.equal(await page.locator('#copyCards .copy-card').count(), 3); assert.equal(await page.locator('#validateBatch').isDisabled(), true);
  await openGrouping(); await page.locator('#excludedPages').fill('5'); await page.locator('#rebuildGroups').click(); await page.locator('#applyGrouping').click(); await save();
  assert.equal(await page.locator('#copyCards .copy-card').count(), 2); await page.locator('#validateBatch').click();
  await page.locator('#batchTitle').fill('Lot complémentaire'); await save();
  assert.equal(await page.evaluate(() => String(ExamStore.batchCounts(document.getElementById('editorView').dataset.examId).copyCount)), '6');
  checked('Imports successifs ajoutés aux lots existants, détection des PDF identiques, copie incomplète et exclusion de page');
  await upload([{ name: 'invalide.pdf', mimeType: 'application/pdf', buffer: Buffer.from('pas un PDF') }, { name: 'dernier.pdf', mimeType: 'application/pdf', buffer: syntheticPDF(4, 'Dernier lot') }], 3);
  assert.match(await page.locator('#batchNotice').innerText(), /invalide/); assert.equal(await page.evaluate(() => String(ExamStore.batchCounts(document.getElementById('editorView').dataset.examId).copyCount)), '8');
  checked('Import de plusieurs fichiers : fichier invalide isolé, autres lots conservés');
  const full = await backup('all.json'); assert.equal(full.data.batches.length, 3); assert.equal(JSON.stringify(full.data).includes(fakeKey), false);
  await context.close(); await launch(profile); await idle();
  assert.equal(await page.locator('#batchList button').count(), 3); assert.equal(await page.evaluate(() => String(ExamStore.batchCounts(document.getElementById('editorView').dataset.examId).copyCount)), '8');
  await page.locator('#batchList button').first().click(); await idle(); await preview(); assert.equal(await page.locator('#copyAngle').inputValue(), '1.1');
  checked('Fermeture et relance : tous les lots, groupes, validations et ajustements restaurés ; export complet');
  await library(); await importExam(full.filename); await copiesTab();
  assert.equal(await page.locator('#batchList button').count(), 3);
  const restored = await backup('restored.json');
  assert.notEqual(restored.data.exam.id, full.data.exam.id); assert.notEqual(restored.data.batches[0].batch.id, full.data.batches[0].batch.id);
  assert.notEqual(restored.data.batches[0].batch.copies[0].id, full.data.batches[0].batch.copies[0].id);
  assert.equal(restored.data.batches[0].document.bytes, full.data.batches[0].document.bytes);
  const overrides = Object.keys(restored.data.batches[0].batch.adjustments[1].overrides);
  assert.deepEqual(overrides, [restored.data.exam.questions[0].id]);
  checked('Restauration complète en examen indépendant, identifiants renouvelés et ajustements des questions remappés');
  await page.locator('#deleteBatch').click(); await page.locator('#confirmCancel').click(); assert.equal(await page.locator('#batchList button').count(), 3);
  await page.locator('#deleteBatch').click(); await page.locator('#confirmAccept').click(); await page.waitForFunction(() => document.querySelectorAll('#batchList button').length === 2 && !document.getElementById('batchesTab').disabled);
  assert.equal(await page.evaluate(() => String(ExamStore.batchCounts(document.getElementById('editorView').dataset.examId).copyCount)), '4');
  checked('Suppression confirmée d’un lot sans affecter les autres lots ou l’examen d’origine');
  await library(); const countBefore = await page.locator('#examGrid .exam-card').count();
  const invalid = structuredClone(full.data); invalid.batches[0].batch.adjustments[1].angle = 999;
  const invalidFile = path.join(temporary, 'invalid.json'); await fs.writeFile(invalidFile, JSON.stringify(invalid));
  await page.locator('#backupInput').setInputFiles(invalidFile); await page.waitForFunction(() => document.getElementById('notice').textContent.includes('Restauration impossible'));
  assert.equal(await page.locator('#examGrid .exam-card').count(), countBefore);
  checked('Sauvegarde de lot invalide rejetée avant toute écriture partielle');
  await context.setOffline(true); await page.reload(); await page.waitForFunction(() => !document.getElementById('libraryButton').disabled);
  await page.locator('.exam-card-open').first().click(); await page.waitForFunction(() => !document.getElementById('batchesTab').disabled); await copiesTab();
  await preview(); await context.setOffline(false); checked('Lecture des copies et ajustements disponibles sans Internet');
  await page.setViewportSize({ width: 390, height: 900 }); await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth + 1);
  await page.screenshot({ path: path.join(output, 'batches-mobile.png'), fullPage: true });
  checked('Interface à 390 pixels sans débordement horizontal');
  const state = await coreState(); assert.equal(JSON.stringify(state.records).includes(fakeKey), false);
  const deletedId = await page.locator('#editorView').getAttribute('data-exam-id');
  const deletedBatches = state.records.batches.filter(b => b.examId === deletedId).length;
  await library(); await page.locator(`.exam-card[data-exam-id="${deletedId}"] .exam-delete`).click(); await page.locator('#confirmAccept').click(); await page.waitForFunction(() => !document.getElementById('libraryView').hidden && !document.getElementById('libraryButton').disabled);
  const afterDelete = await coreState();
  assert.equal(afterDelete.records.batches.some(b => b.examId === deletedId), false);
  assert.equal(afterDelete.records.batchDocuments.length, state.records.batchDocuments.length - deletedBatches);
  checked('Suppression d’un examen : métadonnées et PDF de ses lots supprimés ensemble, autres examens préservés');
  await context.close();

  await launch(path.join(temporary, 'upgrade'), 'prototype.html');
  await page.evaluate(async fixture => {
    const db = await new Promise((resolve, reject) => { const r = indexedDB.open('copies-exams', 1); r.onupgradeneeded = () => ['exams', 'documents', 'settings'].forEach(n => r.result.createObjectStore(n)); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
    await new Promise(resolve => { const tx = db.transaction(['exams', 'documents', 'settings'], 'readwrite'); tx.objectStore('exams').put(fixture.exam, fixture.exam.id); tx.objectStore('documents').put({ name: fixture.document.name, bytes: Uint8Array.from(atob(fixture.document.bytes), c => c.charCodeAt(0)) }, fixture.exam.id); tx.objectStore('settings').put(true, 'prototypeMigrated'); tx.oncomplete = resolve; }); db.close();
  }, fixture);
  await page.goto(url('index.html')); await page.waitForFunction(() => !document.getElementById('libraryButton').disabled);
  assert.equal(await page.locator('#examGrid .exam-card').count(), 1); await page.locator('.exam-card-open').click(); await page.waitForFunction(() => !document.getElementById('batchesTab').disabled);
  const upgraded = await coreState(); assert.equal(upgraded.version, 2); assert.equal(upgraded.records.exams[0].title, fixture.exam.title); assert.equal(upgraded.records.documents.length, 1);
  await copiesTab(); await upload(path.join(root, 'exemple', 'exemple_copies.pdf'), 1);
  checked('Migration IndexedDB depuis l’étape 2 sans perte des examens, du gabarit ou des questions');
  await context.close();

  await launch(path.join(temporary, 'quota')); await importExam(fixturePath); await copiesTab();
  await page.evaluate(() => {
    window.originalBatchPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (['batches', 'batchDocuments'].includes(this.name)) throw new DOMException('Quota test', 'QuotaExceededError');
      return window.originalBatchPut.apply(this, args);
    };
  });
  await upload(path.join(root, 'exemple', 'exemple_copies.pdf'), 1);
  await page.waitForFunction(() => document.getElementById('saveStatus').dataset.state === 'memory');
  const quotaBackup = await backup('quota.json'); assert.equal(quotaBackup.data.batches[0].document.bytes, original.toString('base64'));
  await page.locator('#configurationTab').click(); await page.waitForFunction(() => !document.getElementById('batchesTab').disabled); await copiesTab();
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.originalBatchPut; });
  await preview(); await change('copyAngle', .1); await save();
  const quotaState = await coreState(); assert.equal(quotaState.records.batchDocuments.length, 1);
  checked('Échec d’écriture/quota : PDF exportable en mémoire, navigation possible et source sauvegardée lors d’une nouvelle tentative');
  await context.close();

  await launch(path.join(temporary, 'fallback'));
  await page.addInitScript(() => Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Refusé', 'SecurityError'); } }));
  await page.reload(); await page.waitForFunction(() => !document.getElementById('libraryButton').disabled);
  await importExam(fixturePath); await copiesTab(); await upload(path.join(root, 'exemple', 'exemple_copies.pdf'), 1);
  const memory = await backup('memory.json'); assert.equal(memory.data.batches.length, 1); assert.equal(memory.data.batches[0].document.bytes, original.toString('base64'));
  checked('Stockage refusé : import des lots et export de secours opérationnels en mémoire');
  assert.deepEqual(errors, []); assert.deepEqual(requests, []);
  checked('Aucun appel HTTP ni transmission de PDF ; clé absente des sauvegardes et du stockage');
}
main().then(async () => { await context?.close(); await fs.writeFile(path.join(output, 'batches-verification.json'), JSON.stringify(report, null, 2)); await fs.rm(path.join(output, 'batches-failure.png'), { force: true }); await fs.rm(temporary, { recursive: true, force: true }); console.log('Vérification étape 3 terminée.'); }).catch(async error => { console.error(error); if (page) { console.error('État:', await page.locator('#notice').innerText().catch(() => ''), await page.locator('#batchNotice').innerText().catch(() => '')); await page.screenshot({ path: path.join(output, 'batches-failure.png'), fullPage: true }).catch(() => {}); } await context?.close(); if (temporary) await fs.rm(temporary, { recursive: true, force: true }); process.exitCode = 1; });
