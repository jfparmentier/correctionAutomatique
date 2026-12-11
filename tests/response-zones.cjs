/* Synthetic PDFs and mocked GPT only: no personal documents or API key. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { downloadExamBackup } = require('./exam-backup.cjs');
const root = path.resolve(__dirname, '..'), output = path.join(__dirname, 'artifacts');
const errors = [], requests = [], checks = [];
let context, page, temporary;
const checked = text => { checks.push(text); console.log('OK', text); };
const idle = () => page.waitForFunction(() => !document.getElementById('libraryButton').disabled);
const saved = () => page.waitForFunction(() => document.getElementById('saveStatus').dataset.state === 'saved');
const state = () => page.evaluate(async () => (await ExamStore.readSavedMetadata(document.getElementById('editorView').dataset.examId)).exam);
async function draw(button, x, y, w, h) {
  if (button) await page.locator(button).click();
  await page.locator('#viewerViewport').scrollIntoViewIfNeeded();
  await page.locator('#viewerViewport').evaluate(n => { n.scrollTop = 0; n.scrollLeft = 0; });
  const box = await page.locator('#selectionLayer').boundingBox();
  await page.mouse.move(box.x + x * box.width, box.y + y * box.height); await page.mouse.down();
  await page.mouse.move(box.x + (x + w) * box.width, box.y + (y + h) * box.height, { steps: 6 }); await page.mouse.up(); await saved();
}
async function backup(name) {
  const download = await downloadExamBackup(page), filename = path.join(temporary, name);
  await download.saveAs(filename); return { filename, data: JSON.parse(await fs.readFile(filename, 'utf8')) };
}
async function main() {
  temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'copies-response-zones-')); await fs.mkdir(output, { recursive: true });
  context = await chromium.launchPersistentContext(path.join(temporary, 'profile'), { channel: 'chrome', headless: true, viewport: { width: 1500, height: 1100 }, acceptDownloads: true });
  await context.addInitScript(() => Object.defineProperty(window, 'COPIES_CONFIG', { get: () => ({ apiKey: 'fixture-key', models: { analysis: 'fixture-model' } }), set: () => {} }));
  await context.route(/^https?:\/\//, async route => {
    assert.equal(route.request().url(), 'https://api.openai.com/v1/responses');
    const body = route.request().postDataJSON(); requests.push(body);
    const result = body.text.format.name === 'reponse_attendue' ? { expectedAnswer: 'Réponse commune aux trois zones.' }
      : { score: 1, comment: 'Les zones forment une seule réponse.', needsReview: false, reviewReason: '', criteria: [{ number: 1, points: 1 }] };
    await route.fulfill({ json: { status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(result) }] }] } });
  });
  page = context.pages()[0]; page.on('pageerror', e => errors.push(e.message));
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href); await idle();
  await page.locator('#firstExamButton').click(); await page.locator('#newExamTitle').fill('Réponse sur plusieurs pages'); await page.locator('#createExamSubmit').click(); await idle();
  const pdf = Buffer.from(await page.evaluate(async () => {
    const doc = await PDFLib.PDFDocument.create();
    for (let i = 0; i < 2; i++) {
      const p = doc.addPage([600, 800]); p.drawRectangle({ x: 0, y: 0, width: 600, height: 800, color: i ? PDFLib.rgb(.8, 1, .8) : PDFLib.rgb(1, .8, .8) });
      p.drawText(`PAGE ${i + 1}`, { x: 60, y: 620, size: 30 });
    }
    return [...await doc.save()];
  }));
  await page.locator('#pdfInput').setInputFiles({ name: 'synthetic.pdf', mimeType: 'application/pdf', buffer: pdf }); await idle(); await saved();
  await draw('#zoneList [data-zone="name"]', .1, .08, .5, .05);
  await draw('#addQuestion', .1, .2, .5, .15);
  await page.locator('#statement').fill('Expliquer les résultats sur les deux pages.'); await page.locator('#expectedAnswer').fill('Résultats liés.'); await page.locator('.rubric-row textarea').fill('Justification correcte'); await saved();
  await page.locator('#confirmQuestionChanges').click(); await saved();
  const original = await state(), qid = original.questions[0].id;
  await page.locator('#addResponseZone').click(); await page.locator('#nextPage').click(); await idle();
  await draw(null, .1, .2, .5, .15);
  await draw('#addResponseZone', .1, .4, .4, .1);
  await page.locator('#confirmQuestionChanges').click(); await saved();
  assert.equal((await state()).questions.length, 1); assert.equal(await page.locator('#responseZoneList .response-zone-row').count(), 3);
  assert.match(await page.locator(`#zoneList [data-zone="${qid}"] small`).innerText(), /3 zones · pages 1, 2/);
  assert.equal(await page.locator('#configurationTab').getAttribute('data-complete'), 'true');
  assert.equal(await page.locator('#otherRegions .region-ghost').count(), 1);
  const before = await state();
  await page.locator('#addResponseZone').click(); await page.keyboard.press('Escape');
  assert.equal(await page.locator('#selectionLayer').getAttribute('data-mode'), 'select');
  await page.locator('.response-zone-select').first().click(); await idle(); assert.match(await page.locator('#pageLabel').innerText(), /Page 1/);
  await page.locator('.response-zone-select').nth(1).click(); await idle(); assert.match(await page.locator('#pageLabel').innerText(), /Page 2/);
  await page.locator('#selectionBox').focus(); await page.keyboard.press('ArrowRight'); await saved();
  await page.locator('#confirmQuestionChanges').click(); await saved();
  assert.equal((await state()).questions[0].additionalRegions[1].x, before.questions[0].additionalRegions[1].x);
  assert.ok((await state()).questions[0].additionalRegions[0].x > before.questions[0].additionalRegions[0].x);
  await page.locator('.response-zone-row').last().getByRole('button', { name: 'Retirer la zone 3' }).click(); await saved();
  assert.equal(await page.locator('#responseZoneList .response-zone-row').count(), 2);
  await draw('#addResponseZone', .1, .4, .4, .1);
  await page.locator('#confirmQuestionChanges').click(); await saved();
  checked('Ajout de trois cadres pour une question sur deux pages, sélection, déplacement isolé, retrait et annulation.');
  await page.locator('#generateExpected').click(); await idle(); await saved();
  const expectedImage = requests.at(-1).input[0].content.find(c => c.type === 'input_image').image_url;
  const dimensions = await page.evaluate(async src => { const i = new Image(); i.src = src; await i.decode(); return [i.width, i.height]; }, expectedImage);
  assert.ok(dimensions[1] > dimensions[0] * .7); assert.equal(await page.locator('#expectedAnswer').inputValue(), 'Réponse commune aux trois zones.');
  await page.locator('#confirmQuestionChanges').click(); await saved();
  await page.reload(); await idle(); await page.locator('#zoneList .zone-item').nth(1).click(); await idle();
  assert.equal(await page.locator('.response-zone-row').count(), 3);
  checked('Réponse attendue GPT construite avec tous les cadres ; conservation après rechargement.');
  const core = await page.evaluate(async () => {
    const exam = (await ExamStore.readSavedMetadata(document.getElementById('editorView').dataset.examId)).exam, q = exam.questions[0];
    const batch = { id: 'synthetic-batch', examId: exam.id, title: 'Lot synthétique', sourceName: 'synthetic.pdf', hash: '', pageCount: 2, pagesPerCopy: 2, createdAt: new Date().toISOString(), copies: [{ id: 'synthetic-copy', pages: [2, 1] }], excludedPages: [], adjustments: {}, reviewedAt: new Date().toISOString(), layoutKey: BatchCore.layoutKey(exam) };
    const doc = await ExamStore.getDocument(exam.id); batch.hash = await BatchPDF.hash(doc.bytes);
    const zone = q.additionalRegions[0]; batch.adjustments[1] = { ...BatchCore.defaultAdjustment(), overrides: { [zone.id]: { x: .3, y: .2, w: .4, h: .15 } } };
    const key = await GradingCore.questionKey(q), ctx = GradingCore.context(exam, batch, batch.copies[0], q, key);
    const legacy = { ...q, additionalRegions: [] }, legacyCtx = GradingCore.context({ ...exam, questions: [legacy] }, batch, batch.copies[0], legacy, key);
    const legacyKey = JSON.stringify(['grading-v1', batch.hash, [2, 1], 2, 0, 0, [legacy.region.x, legacy.region.y, legacy.region.w, legacy.region.h].map(n => Math.round(n * 1e6) / 1e6), key]);
    const grade = { version: 1, manual: { sourceKey: ctx.sourceKey, score: 1, maxPoints: 1, by: 'manual' } };
    const rubricCurrent = GradingCore.resultState(grade, GradingCore.context(exam, batch, batch.copies[0], q, 'changed-rubric')).manualCurrent;
    batch.adjustments[1].overrides[zone.id].x += .01;
    const moved = GradingCore.context(exam, batch, batch.copies[0], q, key);
    const stale = GradingCore.resultState(grade, moved).stale;
    const missing = GradingCore.context(exam, batch, { pages: [2] }, q, key).error;
    const savedX = batch.adjustments[1].overrides[zone.id].x;
    batch.adjustments[1].overrides[zone.id].x = .9;
    const outside = GradingCore.context(exam, batch, batch.copies[0], q, key).error;
    batch.adjustments[1].overrides[zone.id].x = savedX;
    const legacyLayout = BatchCore.layoutKey({ ...exam, questions: [legacy] }) === JSON.stringify([exam.template.pageCount, exam.nameRegion, [[legacy.id, legacy.region]]]);
    await ExamStore.saveBatch(batch, doc);
    return { legacy: legacyCtx.sourceKey === legacyKey, legacyLayout, rubricCurrent, stale, missing, outside, zones: ctx.regions.map(r => [r.sourcePage, r.region.x]) };
  });
  assert.equal(core.legacy, true); assert.equal(core.legacyLayout, true); assert.equal(core.rubricCurrent, true); assert.equal(core.stale, true);
  assert.ok(core.missing); assert.ok(core.outside); assert.equal(core.zones.length, 3); assert.equal(core.zones[1][1], .3);
  checked('Compatibilité des anciens cadres et notes, ajustements indépendants, invalidation sur chaque zone et refus des pages absentes ou cadres hors page.');
  await page.locator('#batchesTab').click(); await idle(); await page.locator('#copyCards .copy-card').first().click(); await idle();
  await page.locator('#nextCopyPage').click(); await idle();
  const secondId = (await state()).questions[0].additionalRegions[0].id;
  await page.locator('#copyZoneSelect').selectOption(secondId);
  assert.equal(await page.locator('#copyZoneSelect option').count(), 2);
  await page.locator('#copyRegionX').fill('32'); await page.locator('#copyRegionX').dispatchEvent('change'); await saved();
  const adjusted = await page.evaluate(id => ExamStore.listBatches(document.getElementById('editorView').dataset.examId)[0].adjustments[1].overrides[id].x, secondId);
  assert.ok(Math.abs(adjusted - .32) < .000001);
  await page.locator('#validateBatch').click(); await idle(); await saved();
  await page.locator('#gradingTab').click(); await idle();
  await page.waitForFunction(() => document.querySelector('.grading-row')?.dataset.loaded === 'true');
  const displayed = await page.locator('.grading-crop img').getAttribute('src');
  const exact = await page.evaluate(async () => {
    const exam = (await ExamStore.readSavedMetadata(document.getElementById('editorView').dataset.examId)).exam, batch = ExamStore.listBatches(exam.id)[0], q = exam.questions[0];
    const ctx = GradingCore.context(exam, batch, batch.copies[0], q, await GradingCore.questionKey(q)), pdf = await BatchPDF.open(await ExamStore.getBatchDocument(batch.id));
    try {
      const actual = await BatchPDF.answerCanvas(pdf, ctx.regions, undefined, 'horizontal'), c = actual.getContext('2d');
      const colors = [c.getImageData(5, 45, 1, 1).data.slice(0, 3)];
      const first = await BatchPDF.renderPage(pdf, ctx.regions[0].sourcePage, ctx.regions[0].adjustment), crop = BatchPDF.cropCanvas(first, ctx.regions[0].region);
      colors.push(c.getImageData(crop.width + 21, 45, 1, 1).data.slice(0, 3));
      const vertical = await BatchPDF.answerCanvas(pdf, ctx.regions);
      return { src: actual.toDataURL('image/png'), vertical: vertical.toDataURL('image/png'), colors: colors.map(c => [...c]), width: actual.width, height: actual.height };
    } finally { await pdf.destroy(); }
  });
  assert.equal(displayed, exact.src); assert.ok(exact.colors[0][1] > exact.colors[0][0]); assert.ok(exact.colors[1][0] > exact.colors[1][1]);
  assert.ok(exact.width > exact.height * 3, 'Les trois zones se suivent horizontalement');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('.grading-crop').scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  const strip = page.locator('.grading-crop-strip');
  assert.equal(await strip.evaluate(n => n.scrollWidth > n.clientWidth && n.scrollLeft === 0), true);
  await strip.evaluate(n => { n.scrollLeft = n.scrollWidth; });
  assert.ok(await strip.evaluate(n => n.scrollLeft) > 0);
  await page.screenshot({ path: path.join(output, 'response-zones-grading-mobile.png') });
  await strip.evaluate(n => { n.scrollLeft = 0; });
  await page.setViewportSize({ width: 1500, height: 1100 });
  await page.locator('[data-grade-action="image"]').click(); await idle();
  assert.equal(await page.locator('#gradeImageZone option').count(), 3);
  await page.locator('#gradeImageZone').selectOption('1'); await idle(); assert.match(await page.locator('#gradeImageTitle').innerText(), /page 2/);
  await page.locator('#gradeImageMinus').click(); await page.locator('#closeGradeImage').click();
  await page.locator('#runGrading').click(); await idle(); await saved();
  assert.equal(requests.at(-1).input[0].content.find(c => c.type === 'input_image').image_url, exact.vertical);
  assert.match(await page.locator('.grade-score').innerText(), /1 \/ 1/);
  const annotations = await page.evaluate(async () => {
    const exam = (await ExamStore.readSavedMetadata(document.getElementById('editorView').dataset.examId)).exam;
    const result = await AnnotatedPDF.create({ exam, batches: ExamStore.listBatches(exam.id), loadSource: id => ExamStore.getBatchDocument(id) });
    const doc = await pdfjsLib.getDocument({ data: result.bytes, isEvalSupported: false, useWorkerFetch: false, verbosity: 0 }).promise;
    try { const pages = []; for (let i = 1; i <= doc.numPages; i++) pages.push((await (await doc.getPage(i)).getTextContent()).items.map(item => item.str).join(' ')); return pages; }
    finally { await doc.destroy(); }
  });
  assert.equal(annotations.length, 2);
  annotations.forEach(text => assert.equal(text.split('Q1 · Question 1').length - 1, 1, 'Une annotation par question sur chaque page, même avec deux zones sur cette page'));
  await page.screenshot({ path: path.join(output, 'response-zones-grading.png') });
  checked('Zones affichées de gauche à droite, défilement horizontal sur mobile, agrandissement par zone et recadrages de correction conservés.');
  const exported = await backup('zones.json'), eq = exported.data.exam.questions[0];
  await page.locator('#libraryButton').click(); await idle(); await page.locator('#backupInput').setInputFiles(exported.filename); await idle();
  const restored = await backup('restored.json'), rq = restored.data.exam.questions[0];
  assert.notEqual(rq.id, eq.id); assert.equal(rq.additionalRegions.length, 2);
  for (let i = 0; i < 2; i++) { assert.notEqual(rq.additionalRegions[i].id, eq.additionalRegions[i].id); assert.deepEqual({ ...rq.additionalRegions[i], id: null }, { ...eq.additionalRegions[i], id: null }); }
  assert.ok(restored.data.batches[0].batch.adjustments[1].overrides[rq.additionalRegions[0].id]);
  await page.locator('#gradingTab').click(); await idle(); assert.match(await page.locator('.grade-score').innerText(), /1 \/ 1/);
  await page.locator('#libraryButton').click(); await idle(); const restoredId = restored.data.exam.id;
  await page.locator(`.exam-card[data-exam-id="${restoredId}"] .exam-duplicate`).click(); await idle();
  const duplicates = await page.evaluate(async () => {
    const db = await new Promise(resolve => { const r = indexedDB.open('copies-exams'); r.onsuccess = () => resolve(r.result); });
    const all = await new Promise(resolve => { const r = db.transaction('exams').objectStore('exams').getAll(); r.onsuccess = () => resolve(r.result); }); db.close(); return all;
  });
  const duplicate = duplicates.find(e => e.title.endsWith(' — copie')); assert.equal(duplicate.questions[0].additionalRegions.length, 2);
  assert.notEqual(duplicate.questions[0].additionalRegions[0].id, rq.additionalRegions[0].id); assert.equal(duplicate.copyCount, 0);
  await page.locator(`.exam-card[data-exam-id="${duplicate.id}"] .exam-card-open`).click(); await idle(); await page.locator('#configurationTab').click(); await idle();
  await page.locator('#zoneList .zone-item').nth(1).click(); await idle();
  await page.locator('.response-zone-row').first().getByRole('button', { name: 'Retirer la zone 1' }).click(); await saved();
  assert.equal(await page.locator('#configurationTab').getAttribute('data-complete'), 'false');
  await page.locator('#confirmQuestionChanges').click(); await saved();
  assert.equal(await page.locator('#configurationTab').getAttribute('data-complete'), 'true');
  await page.locator('.response-zone-select').first().click(); await idle();
  const remainingIds = (await state()).questions[0].additionalRegions.map(r => r.id);
  await draw('#addResponseZone', .6, .2, .2, .1);
  await page.locator('#confirmQuestionChanges').click(); await saved();
  const appended = (await state()).questions[0];
  assert.equal(appended.region, null); assert.deepEqual(appended.additionalRegions.slice(0, 2).map(r => r.id), remainingIds);
  assert.equal(appended.additionalRegions.length, 3);
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.locator('#responseZoneList').scrollIntoViewIfNeeded(); await page.screenshot({ path: path.join(output, 'response-zones-mobile.png') });
  checked('Export/restauration avec remappage des ajustements et note conservée, duplication indépendante, suppression du premier cadre et affichage mobile.');
  assert.deepEqual(errors, []); assert.equal(requests.length, 2);
  await fs.writeFile(path.join(output, 'response-zones-verification.json'), JSON.stringify({ checks, requests: requests.length, liveApi: false, errors }, null, 2));
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { await context?.close(); if (temporary) await fs.rm(temporary, { recursive: true, force: true }); });
