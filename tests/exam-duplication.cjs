const { renameCurrentExam } = require('./exam-backup.cjs');
/* Local browser checks for exam cards: duplication, full backup and deletion. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..'), output = path.join(__dirname, 'artifacts');
let context, page, temporary;
const errors = [], requests = [];
const checked = text => console.log('OK', text);
const card = id => page.locator(`.exam-card[data-exam-id="${id}"]`);
const idle = () => page.waitForFunction(() => !document.getElementById('libraryButton').disabled);
const library = async () => { await page.locator('#libraryButton').click(); await idle(); };
async function backup(id, name) {
  const event = page.waitForEvent('download'); await card(id).locator('.exam-export').click();
  const download = await event, filename = path.join(temporary, name); await download.saveAs(filename); await idle();
  assert.ok(download.suggestedFilename().endsWith('.json'));
  return JSON.parse(await fs.readFile(filename, 'utf8'));
}
async function state() {
  return page.evaluate(async () => {
    const db = await new Promise(resolve => { const r = indexedDB.open('copies-exams'); r.onsuccess = () => resolve(r.result); });
    const records = {};
    for (const name of ['exams', 'documents', 'batches', 'batchDocuments']) {
      records[name] = await new Promise(resolve => { const r = db.transaction(name).objectStore(name).getAll(); r.onsuccess = () => resolve(r.result); });
    }
    db.close(); return records;
  });
}
async function main() {
  temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'copies-duplication-test-'));
  await fs.mkdir(output, { recursive: true });
  context = await chromium.launchPersistentContext(path.join(temporary, 'profile'), { channel: 'chrome', headless: true, viewport: { width: 1440, height: 1000 } });
  await context.addInitScript(() => {
    Object.defineProperty(window, 'COPIES_CONFIG', { get: () => ({ apiKey: '' }), set: () => {} });
  });
  await context.route(/^https?:\/\//, route => { requests.push(route.request().url()); return route.abort(); });
  page = context.pages()[0] || await context.newPage();
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href); await idle();
  const template = [...await fs.readFile(path.join(root, 'exemple', 'exemple_feuille_reponse.pdf'))];
  const scans = [...await fs.readFile(path.join(root, 'exemple', 'exemple_copies.pdf'))];
  await page.evaluate(async ({ template, scans }) => {
    const date = '2026-01-01T10:00:00.000Z';
    const exam = {
      version: 2, id: 'source', title: 'Thermodynamique', createdAt: date, updatedAt: date,
      template: { name: 'feuille-reponse.pdf', pageCount: 2 }, nameRegion: { page: 1, x: .2, y: .1, w: .4, h: .05 },
      questions: [{ id: 'question', title: 'Bilan', region: { page: 2, x: .1, y: .2, w: .6, h: .2 }, statement: 'Établir le bilan.', expectedAnswer: 'Bilan énergétique complet.', maxPoints: 2.5, criteria: [{ id: 'criterion', description: 'Bilan correct', points: 2.5 }] }],
      roster: [{ id: 'student', firstName: 'Élise', lastName: 'Martin', line: 2 }], rosterSource: 'classe.csv', rosterImportedAt: date,
      page: 2, fit: false, zoom: 1.5, activeTab: 'results', gradeQuestionId: 'question', batchCount: 1, copyCount: 1
    };
    const batch = { id: 'batch', examId: exam.id, title: 'Copies corrigées', hash: await BatchPDF.hash(Uint8Array.from(scans)), createdAt: date, updatedAt: date, copies: [{ id: 'copy', pages: [1, 2], identity: { manual: { firstName: 'Élise', lastName: 'Martin' } }, grades: { question: { manual: { score: 2.5, comment: 'Très bien.' } } } }] };
    await ExamStore.importExam(exam, { name: exam.template.name, bytes: Uint8Array.from(template) }, [{ batch, document: { name: 'copies.pdf', bytes: Uint8Array.from(scans) } }]);
    await ExamStore.importExam({ ...exam, id: 'draft', title: 'Brouillon', template: null, nameRegion: null, questions: [{ ...exam.questions[0], region: null, statement: '', expectedAnswer: '', maxPoints: null, criteria: [{ id: 'draft-criterion', description: '', points: null }] }], roster: [], activeTab: 'configuration', batchCount: 0, copyCount: 0 }, null, []);
  }, { template, scans });
  await page.reload(); await idle();
  const before = await state(), source = before.exams.find(e => e.id === 'source');
  assert.equal(await page.locator('.exam-duplicate').count(), 2);
  assert.equal(await page.locator('.exam-export').count(), 2); assert.equal(await page.locator('.exam-delete').count(), 2);
  assert.equal(await page.locator('#deleteExam').count(), 0);
  assert.equal(await page.locator('button button').count(), 0);
  const exported = await backup('source', 'full-exam.json');
  assert.equal(exported.format, 'copies-exam'); assert.equal(exported.version, 3);
  assert.deepEqual(exported.exam, source); assert.deepEqual(exported.batches[0].batch, before.batches[0]);
  assert.equal(exported.batches.length, 1);
  assert.deepEqual([...Buffer.from(exported.document.bytes, 'base64')], template);
  assert.deepEqual([...Buffer.from(exported.batches[0].document.bytes, 'base64')], scans);
  const draftBackup = await backup('draft', 'draft.json');
  assert.equal(draftBackup.exam.id, 'draft'); assert.equal(draftBackup.document, null); assert.deepEqual(draftBackup.batches, []);
  assert.equal(await page.locator('#libraryView').isVisible(), true);
  assert.equal(await page.evaluate(async () => (await ExamStore.getSetting('activeExamId')) == null), true);
  assert.deepEqual((await state()).exams, before.exams);
  checked('Export JSON depuis chaque carte sans ouvrir l’examen : sauvegarde complète avec PDF, copies, attributions et corrections ; brouillon sans PDF également exportable');

  await page.evaluate(() => {
    window.originalGetDocument = ExamStore.getDocument;
    ExamStore.getDocument = async () => undefined;
  });
  await card('source').locator('.exam-export').click(); await idle();
  assert.match(await page.locator('#notice').innerText(), /Export impossible.*introuvable/);
  await page.evaluate(() => { ExamStore.getDocument = window.originalGetDocument; });
  checked('PDF du gabarit introuvable : export incomplet refusé, examen conservé');

  await card('source').getByRole('button', { name: 'Dupliquer l’examen « Thermodynamique »', exact: true }).click(); await idle();
  assert.equal(await page.locator('#libraryView').isVisible(), true);
  const copied = await state(), duplicate = copied.exams.find(e => !['source', 'draft'].includes(e.id));
  assert.ok(duplicate); assert.equal(duplicate.title, 'Thermodynamique — copie');
  assert.notEqual(duplicate.createdAt, source.createdAt);
  assert.deepEqual(duplicate.template, source.template); assert.deepEqual(duplicate.nameRegion, source.nameRegion);
  const questionConfig = q => ({ ...q, id: undefined, criteria: q.criteria.map(c => ({ ...c, id: undefined })) });
  assert.deepEqual(duplicate.questions.map(questionConfig), source.questions.map(questionConfig));
  assert.notEqual(duplicate.questions[0].id, source.questions[0].id);
  assert.notEqual(duplicate.questions[0].criteria[0].id, source.questions[0].criteria[0].id);
  assert.deepEqual(duplicate.roster, []); assert.equal(duplicate.rosterSource, undefined); assert.equal(duplicate.rosterImportedAt, undefined);
  assert.equal(duplicate.activeTab, undefined); assert.equal(duplicate.gradeQuestionId, undefined);
  assert.equal(duplicate.batchCount, 0); assert.equal(duplicate.copyCount, 0);
  assert.deepEqual(copied.batches, before.batches); assert.deepEqual(copied.batchDocuments, before.batchDocuments);
  assert.equal(await page.evaluate(async id => ExamStore.listBatches(id).length, duplicate.id), 0);
  assert.deepEqual(copied.exams.find(e => e.id === 'source'), source);
  assert.equal(await page.evaluate(async id => {
    const original = await ExamStore.getDocument('source'), copy = await ExamStore.getDocument(id);
    return original.name === copy.name && original.bytes.length === copy.bytes.length && original.bytes.every((byte, i) => byte === copy.bytes[i]);
  }, duplicate.id), true);
  checked('Duplication depuis l’icône : PDF, zones, questions et barèmes conservés ; aucune copie, attribution, liste étudiante ou correction transférée');

  await page.screenshot({ path: path.join(output, 'exam-duplication-desktop.png'), fullPage: true });
  await page.reload(); await idle();
  await card(duplicate.id).locator('.exam-card-open').focus(); await page.keyboard.press('Enter'); await idle();
  assert.equal(await page.locator('#configurationContent').isVisible(), true);
  assert.equal(await page.locator('#configurationTab').getAttribute('data-complete'), 'true');
  assert.equal(await page.evaluate(() => String(ExamStore.batchCounts(document.getElementById('editorView').dataset.examId).copyCount)), '0');
  await renameCurrentExam(page, 'Nouvelle session');
  await page.locator('#zoneList .zone-item').nth(1).click();
  await page.locator('#expectedAnswer').fill('Attendu modifié dans la copie.'); await library();
  assert.deepEqual((await state()).exams.find(e => e.id === 'source'), source);
  const detached = await page.evaluate(async id => {
    const copy = await ExamStore.getDocument(id); copy.bytes[0] = 0; await ExamStore.save((await ExamStore.readSavedMetadata(id)).exam, copy);
    return (await ExamStore.getDocument('source')).bytes[0] === 37;
  }, duplicate.id);
  assert.equal(detached, true);
  checked('Sauvegarde après rechargement, ouverture au clavier et modification de la copie sans altérer la configuration ni le PDF d’origine');

  await card('draft').locator('.exam-duplicate').focus(); await page.keyboard.press('Space'); await idle();
  const draft = (await state()).exams.find(e => e.title === 'Brouillon — copie');
  assert.ok(draft); assert.equal(draft.template, null); assert.equal(draft.nameRegion, null);
  assert.equal(draft.questions[0].region, null); assert.equal(draft.questions[0].maxPoints, null);
  assert.deepEqual(await page.evaluate(async id => ExamStore.getDocument(id), draft.id), undefined);
  checked('Duplication au clavier d’un brouillon sans PDF et avec configuration incomplète');

  await page.evaluate(() => {
    window.originalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'documents') throw new DOMException('Quota de test', 'QuotaExceededError');
      return window.originalPut.apply(this, args);
    };
  });
  const count = (await state()).exams.length;
  await card('source').locator('.exam-duplicate').click(); await idle();
  assert.match(await page.locator('#notice').innerText(), /Duplication impossible/);
  assert.equal((await state()).exams.length, count); assert.equal(await page.locator('.exam-card').count(), count);
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.originalPut; });
  checked('Échec d’écriture du PDF : transaction annulée, aucun examen partiel ni modification de l’original');

  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const bounds = await card('source').boundingBox(), icon = await card('source').locator('.exam-duplicate').boundingBox();
  assert.ok(icon.y + icon.height <= bounds.y + bounds.height && icon.y > bounds.y + bounds.height / 2);
  await page.screenshot({ path: path.join(output, 'exam-duplication-mobile.png'), fullPage: true });
  assert.equal(await card('source').locator('.exam-card-actions .exam-card-action').count(), 3);
  checked('Trois icônes en bas de chaque carte, affichage à 390 pixels sans débordement horizontal');

  const beforeDelete = await state();
  await card('source').locator('.exam-delete').click();
  assert.equal(await page.locator('#confirmDialog').isVisible(), true);
  assert.match(await page.locator('#confirmMessage').innerText(), /Thermodynamique.*lots.*attributions.*notes/);
  assert.deepEqual((await state()).exams, beforeDelete.exams);
  await page.locator('#confirmCancel').click(); await idle();
  await card('source').locator('.exam-delete').focus(); await page.keyboard.press('Enter');
  await page.keyboard.press('Escape'); await idle();
  assert.deepEqual((await state()).exams, beforeDelete.exams);
  checked('Suppression depuis la carte : confirmation nommant l’examen, Annuler et Échap conservent les données');

  await page.evaluate(() => {
    window.originalDelete = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (...args) {
      if (this.name === 'documents') throw new DOMException('Suppression de test refusée', 'AbortError');
      return window.originalDelete.apply(this, args);
    };
  });
  await card('source').locator('.exam-delete').click(); await page.locator('#confirmAccept').click(); await idle();
  assert.match(await page.locator('#notice').innerText(), /Suppression impossible/);
  assert.deepEqual(await state(), beforeDelete);
  await page.evaluate(() => { IDBObjectStore.prototype.delete = window.originalDelete; });
  checked('Suppression échouée : examen, PDF et lots conservés sans suppression partielle');

  await card('source').locator('.exam-delete').click(); await page.locator('#confirmAccept').click(); await idle();
  const afterDelete = await state();
  assert.deepEqual(afterDelete.exams, beforeDelete.exams.filter(e => e.id !== 'source'));
  assert.equal(afterDelete.documents.length, beforeDelete.documents.length - 1);
  assert.deepEqual(afterDelete.batches, []); assert.deepEqual(afterDelete.batchDocuments, []);
  assert.equal(await page.evaluate(() => ExamStore.getDocument('source')), undefined);
  await page.reload(); await idle(); assert.equal(await card('source').count(), 0);
  checked('Suppression confirmée et persistante : examen, gabarit, lots et leurs PDF supprimés, autres examens préservés');
  for (const exam of afterDelete.exams) {
    await card(exam.id).locator('.exam-delete').click(); await page.locator('#confirmAccept').click(); await idle();
  }
  assert.equal(await page.locator('#libraryEmpty').isVisible(), true);
  assert.equal(await page.locator('.exam-card').count(), 0);
  checked('Suppression du dernier examen : retour à la liste vide et création disponible');
  assert.deepEqual(errors, []); assert.deepEqual(requests, []);
}
main().then(async () => { await context?.close(); await fs.rm(path.join(output, 'exam-duplication-failure.png'), { force: true }); await fs.rm(temporary, { recursive: true, force: true }); }).catch(async error => {
  console.error(error);
  if (page) await page.screenshot({ path: path.join(output, 'exam-duplication-failure.png'), fullPage: true }).catch(() => {});
  await context?.close(); if (temporary) await fs.rm(temporary, { recursive: true, force: true }); process.exitCode = 1;
});
