/* Synthetic PDFs and saved grades only; all HTTP requests are blocked. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { downloadExamBackup } = require('./exam-backup.cjs');
const root = path.resolve(__dirname, '..');
let context, page, temporary;
const errors = [], requests = [];
const idle = () => page.waitForFunction(() => !document.getElementById('libraryButton').disabled);
const saved = () => page.waitForFunction(() => document.getElementById('saveStatus').dataset.state === 'saved');
async function state() {
  return page.evaluate(async () => {
    const exam = (await ExamStore.readSavedMetadata(document.getElementById('editorView').dataset.examId)).exam;
    const batch = ExamStore.listBatches(exam.id)[0], q = exam.questions[0];
    if (!batch) return { exam };
    const ctx = GradingCore.context(exam, batch, batch.copies[0], q, await GradingCore.questionKey(q));
    const grade = GradingCore.resultState(batch.copies[0].grades[q.id], ctx);
    const report = await ResultsCore.build(exam, [batch]);
    return { exam, batch, gradeCurrent: !!grade.result, sourceKey: ctx.sourceKey, configuration: report.progress.configuration };
  });
}
async function choose(index) { await page.locator('#zoneList .zone-item').nth(index + 1).click(); await idle(); }
async function confirm() { await page.locator('#confirmQuestionChanges').click(); await saved(); }
async function cancel() { await page.locator('#cancelQuestionChanges').click(); await idle(); await saved(); }
async function complete(expected) {
  await page.waitForFunction(expected => document.getElementById('configurationTab').dataset.complete === String(expected), expected);
  assert.equal(await page.locator('#configurationTab .step-check').isHidden(), !expected);
}
async function addZone(button = '#addResponseZone') {
  await page.locator(button).click();
  await page.locator('#viewerViewport').scrollIntoViewIfNeeded();
  await page.locator('#viewerViewport').evaluate(n => { n.scrollTop = 0; n.scrollLeft = 0; });
  const box = await page.locator('#selectionLayer').boundingBox();
  await page.mouse.move(box.x + .7 * box.width, box.y + .55 * box.height); await page.mouse.down();
  await page.mouse.move(box.x + .9 * box.width, box.y + .65 * box.height); await page.mouse.up(); await saved();
}
async function main() {
  temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'copies-question-confirmation-'));
  context = await chromium.launchPersistentContext(path.join(temporary, 'profile'), { channel: 'chrome', headless: true, viewport: { width: 1500, height: 1100 }, acceptDownloads: true });
  await context.addInitScript(() => Object.defineProperty(window, 'COPIES_CONFIG', { get: () => ({ apiKey: '' }), set: () => {} }));
  await context.route(/^https?:\/\//, route => { requests.push(route.request().url()); return route.abort(); });
  page = context.pages()[0]; page.on('pageerror', error => errors.push(error.message));
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href); await idle();
  const fixture = await page.evaluate(async () => {
    const at = new Date().toISOString(), pdf = await PDFLib.PDFDocument.create(), sheet = pdf.addPage([600, 800]);
    sheet.drawText('Synthetic questions', { x: 90, y: 460, size: 20 });
    const bytes = await pdf.save(), document = { name: 'synthetic.pdf', bytes: btoa(String.fromCharCode(...bytes)) };
    const questions = [0, 1].map(i => ({ id: `q${i}`, title: `Question ${i + 1}`, region: { page: 1, x: i ? .7 : .15, y: .3, w: i ? .2 : .5, h: .15 }, statement: `Statement ${i + 1}`, expectedAnswer: `Answer ${i + 1}`, maxPoints: 2, criteria: [{ id: `c${i}`, description: `Criterion ${i + 1}`, points: 2 }] }));
    questions[0].additionalRegions = [{ id: 'extra', page: 1, x: .15, y: .55, w: .5, h: .1 }];
    const exam = { version: 2, id: 'exam', title: 'Question confirmation', createdAt: at, updatedAt: at, template: { name: document.name, pageCount: 1 }, nameRegion: { page: 1, x: .15, y: .1, w: .4, h: .05 }, questions, roster: [], page: 1, fit: true, zoom: 1, activeTab: 'configuration' };
    const copy = { id: 'copy', pages: [1], grades: {} };
    const batch = { id: 'batch', examId: exam.id, title: 'Synthetic lot', sourceName: document.name, hash: await BatchPDF.hash(bytes), pageCount: 1, pagesPerCopy: 1, copies: [copy], excludedPages: [], adjustments: {}, createdAt: at, updatedAt: at, reviewedAt: at, layoutKey: BatchCore.layoutKey(exam) };
    for (const q of questions) {
      const ctx = GradingCore.context(exam, batch, copy, q, await GradingCore.questionKey(q));
      const grade = { criteria: [{ number: 1, points: 2 }], score: 2, maxPoints: 2, comment: 'Correct.', sourceKey: ctx.sourceKey, at };
      copy.grades[q.id] = { version: 1, automatic: { ...grade, model: 'fixture', needsReview: false, reviewReason: '' }, manual: { ...grade, by: 'accepted-auto' } };
    }
    return { format: 'copies-exam', version: 3, exam, document, batches: [{ batch, document }] };
  });
  const filename = path.join(temporary, 'fixture.json'); await fs.writeFile(filename, JSON.stringify(fixture));
  await page.locator('#backupInput').setInputFiles(filename); await idle(); await saved();
  await choose(0); await complete(true);
  const original = await state();
  assert.equal(await page.locator('#regionDetails,#cropImage').count(), 0);
  assert.equal(await page.locator('#cancelQuestionChanges').isDisabled(), true);
  assert.equal(await page.locator('#confirmQuestionChanges').isDisabled(), true);
  assert.equal(original.gradeCurrent, true);
  console.log('OK Existing backups remain confirmed and the zone preview is removed.');

  await page.locator('#statement').fill('Draft statement'); await saved(); await complete(false);
  assert.equal((await state()).exam.questions[0].statement, original.exam.questions[0].statement);
  assert.equal((await state()).exam.questions[0].configurationDraft.statement, 'Draft statement');
  await choose(1); await complete(false);
  await page.locator('#expectedAnswer').fill('Draft answer 2'); await saved();
  await choose(0); assert.equal(await page.locator('#statement').inputValue(), 'Draft statement');
  await cancel(); await complete(false);
  assert.equal(await page.locator('#statement').inputValue(), original.exam.questions[0].statement);
  await choose(1); assert.equal(await page.locator('#expectedAnswer').inputValue(), 'Draft answer 2');
  await confirm(); await complete(true);
  assert.equal((await state()).exam.questions[1].expectedAnswer, 'Draft answer 2');
  console.log('OK Independent drafts survive question navigation; cancel and confirm update the Configuration check correctly.');

  await choose(0);
  await page.locator('#questionTitle').fill('Draft title'); await page.locator('#statement').fill('Changed statement');
  await page.locator('#expectedAnswer').fill('Changed answer'); await page.locator('.rubric-row textarea').fill('Changed criterion');
  await page.locator('#maxPoints').fill('3'); await saved();
  assert.equal(await page.locator('#confirmQuestionChanges').isDisabled(), true);
  await page.locator('.rubric-row input').fill('3'); await saved();
  await page.locator('#selectionBox').focus(); await page.keyboard.press('ArrowRight'); await saved();
  await addZone();
  const pending = await state();
  assert.deepEqual(pending.exam.questions[0].region, original.exam.questions[0].region);
  assert.equal(pending.exam.questions[0].additionalRegions.length, 1);
  assert.equal(pending.exam.questions[0].configurationDraft.additionalRegions.length, 2);
  assert.equal(pending.gradeCurrent, true); assert.equal(pending.sourceKey, original.sourceKey);
  assert.deepEqual(pending.batch, original.batch);
  await page.locator('#gradingTab').click(); await idle(); await complete(false);
  assert.equal((await state()).configuration, false); assert.equal((await state()).gradeCurrent, true);
  await page.locator('#configurationTab').click(); await idle(); await choose(0);
  assert.equal(await page.locator('#questionTitle').inputValue(), 'Draft title');
  await cancel(); await complete(true);
  const cancelled = await state();
  assert.deepEqual(cancelled.exam.questions[0], original.exam.questions[0]);
  assert.equal(cancelled.gradeCurrent, true); assert.deepEqual(cancelled.batch, original.batch);
  console.log('OK Cancel restores title, statement, answer, rubric, points and all zones; pending edits preserve saved grades across phases.');

  await page.locator('#statement').fill('Confirmed statement'); await confirm(); await complete(true);
  const confirmed = await state();
  assert.equal(confirmed.exam.questions[0].statement, 'Confirmed statement');
  assert.equal(confirmed.exam.questions[0].configurationConfirmed, true);
  assert.equal(confirmed.gradeCurrent, false);
  await page.locator('#statement').fill('Later draft'); await saved();
  await page.reload(); await idle(); await choose(0); await complete(false);
  assert.equal(await page.locator('#statement').inputValue(), 'Later draft');
  await cancel(); await complete(true);
  assert.equal(await page.locator('#statement').inputValue(), 'Confirmed statement');
  console.log('OK Confirmation applies changes; reload retains pending edits and cancellation restores the most recently confirmed version.');

  await addZone();
  const download = await downloadExamBackup(page), backup = path.join(temporary, 'pending.json'); await download.saveAs(backup);
  const exported = await state();
  await page.locator('#libraryButton').click(); await idle();
  await page.locator(`.exam-card[data-exam-id="${exported.exam.id}"] .exam-duplicate`).click(); await idle();
  await page.locator('.exam-card-open').filter({ hasText: 'Question confirmation — copie' }).click(); await idle(); await choose(0); await complete(false);
  const duplicated = await state();
  assert.notEqual(duplicated.exam.questions[0].id, exported.exam.questions[0].id);
  assert.equal(duplicated.exam.questions[0].configurationDraft.id, duplicated.exam.questions[0].id);
  assert.equal(duplicated.exam.questions[0].configurationDraft.additionalRegions[0].id, duplicated.exam.questions[0].additionalRegions[0].id);
  await cancel(); await complete(true);
  await page.locator('#libraryButton').click(); await idle();
  await page.locator('#backupInput').setInputFiles(backup); await idle(); await saved();
  await choose(0); await complete(false);
  const restored = await state(), q = restored.exam.questions[0];
  assert.notEqual(q.id, exported.exam.questions[0].id); assert.equal(q.configurationDraft.id, q.id);
  assert.equal(q.additionalRegions[0].id, q.configurationDraft.additionalRegions[0].id);
  assert.notEqual(q.configurationDraft.additionalRegions[1].id, exported.exam.questions[0].configurationDraft.additionalRegions[1].id);
  assert.equal(await page.locator('.response-zone-row').count(), 3);
  await cancel(); await complete(true);
  assert.equal(await page.locator('.response-zone-row').count(), 2);
  console.log('OK Duplication and export/import preserve drafts and confirmed versions with correctly remapped question and zone IDs.');

  await page.locator('#expectedAnswer').fill('Mobile draft'); await saved();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#confirmQuestionChanges').scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.locator('#cancelQuestionChanges').isVisible(), true);
  assert.equal(await page.locator('#confirmQuestionChanges').isVisible(), true);
  await fs.mkdir(path.join(root, 'tests', 'artifacts'), { recursive: true });
  await page.screenshot({ path: path.join(root, 'tests', 'artifacts', 'question-confirmation-mobile.png') });
  await confirm(); await complete(true);
  await page.setViewportSize({ width: 1500, height: 1100 });
  await addZone('#addQuestion'); await complete(false);
  assert.equal(await page.locator('#confirmQuestionChanges').isDisabled(), true);
  assert.equal(await page.locator('#cancelQuestionChanges').isEnabled(), true);
  await cancel();
  const added = (await state()).exam.questions[2];
  assert.equal(added.region, null); assert.equal(added.configurationDraft, undefined);
  await page.locator('#deleteQuestion').click(); await page.locator('#confirmAccept').click(); await saved(); await complete(true);
  assert.deepEqual(errors, []); assert.deepEqual(requests, []);
  console.log('OK Mobile actions remain visible and a new question can be cancelled before completion; no browser errors, HTTP calls or student data.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { await context?.close(); if (temporary) await fs.rm(temporary, { recursive: true, force: true }); });
