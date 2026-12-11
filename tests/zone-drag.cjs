/* Synthetic documents only; all HTTP requests are blocked. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..');
let context, page, temporary;
const errors = [], requests = [];
const idle = () => page.waitForFunction(() => !document.getElementById('libraryButton').disabled);
async function settled() {
  // Let an unwanted debounced save finish, so equality also checks persistence.
  await page.waitForTimeout(250);
  await page.waitForFunction(() => document.getElementById('saveStatus').dataset.state === 'saved');
}
async function snapshot() {
  return page.evaluate(async () => {
    const exam = (await ExamStore.readSavedMetadata(document.getElementById('editorView').dataset.examId)).exam;
    const batch = ExamStore.listBatches(exam.id)[0], q = exam.questions[0], copy = batch.copies[0];
    const ctx = GradingCore.context(exam, batch, copy, q, await GradingCore.questionKey(q));
    const state = GradingCore.resultState(copy.grades[q.id], ctx);
    return { exam, batch, region: exam.activeTab === 'configuration' ? (q.configurationDraft || q).region : ctx.region, sourceKey: ctx.sourceKey, current: !!state.result, validated: state.validatedCurrent, stale: state.stale };
  });
}
async function gesture(selector, offsets, cancel = false) {
  const target = page.locator(selector);
  await target.scrollIntoViewIfNeeded();
  const box = await target.boundingBox(), x = box.x + box.width / 2, y = box.y + box.height / 2;
  await page.mouse.move(x, y); await page.mouse.down();
  for (const [dx, dy] of offsets) await page.mouse.move(x + dx, y + dy);
  if (cancel) await page.keyboard.press('Escape');
  await page.mouse.up(); await settled();
}
async function ignoredGestures(selector) {
  const before = await snapshot();
  for (const offsets of [
    [], [[.1, 0]], [[0, .1]], [[3, 0]], [[0, 3]], [[2, 2]],
    [[3, 0], [-3, 0], [0, 3], [0, -3], [0, 0]],
    [[3, 0]], [[3, 0]], [[3, 0]]
  ]) {
    await gesture(selector, offsets);
    assert.deepEqual(await snapshot(), before, `${selector}: ignored movement ${JSON.stringify(offsets)} must not change zones, saves, lot validation or corrections`);
  }
}
async function intentionalGestures(selector, layer, configuration) {
  let before = await snapshot();
  const bounds = await page.locator(layer).boundingBox();
  await gesture(selector, [[4, 0]]);
  let after = await snapshot();
  assert.ok(Math.abs((after.region.x - before.region.x) * bounds.width - 4) < .01, 'Movement starts at exactly 4 screen pixels');
  if (configuration) {
    assert.deepEqual(after.batch, before.batch); assert.equal(after.sourceKey, before.sourceKey);
    assert.equal(after.current, true); assert.ok(after.exam.questions[0].configurationDraft);
  } else {
    assert.notEqual(after.sourceKey, before.sourceKey); assert.equal(after.stale, true); assert.equal(after.current, false);
    assert.equal(after.batch.reviewedAt, null); assert.deepEqual(after.exam.questions, before.exam.questions);
  }

  before = after;
  await gesture(selector, [[3, 3]]);
  after = await snapshot();
  assert.ok(Math.abs((after.region.x - before.region.x) * bounds.width - 3) < .01, 'Diagonal distance above 4 pixels starts a drag');
  assert.ok(after.region.y > before.region.y);

  before = after;
  await gesture(selector, [[4, 0], [1, 0]]);
  after = await snapshot();
  assert.ok(Math.abs((after.region.x - before.region.x) * bounds.width - 1) < .01, 'An activated drag remains precise when returning near its origin');

  before = after;
  await gesture(`${selector} .handle.se`, [[0, 6]]);
  after = await snapshot();
  assert.equal(after.region.x, before.region.x); assert.equal(after.region.y, before.region.y);
  assert.ok(after.region.h > before.region.h, 'Intentional resizing still works');

  before = after;
  await gesture(selector, [[10, 0]], true);
  assert.deepEqual(await snapshot(), before, 'Escape cancels an activated drag without saving');
  await page.locator(selector).focus(); await page.keyboard.press('ArrowRight'); await settled();
  after = await snapshot();
  assert.ok(Math.abs((after.region.x - before.region.x) * bounds.width - 1) < .01, 'Keyboard retains single-pixel precision');
}
async function main() {
  temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'copies-zone-drag-'));
  context = await chromium.launchPersistentContext(path.join(temporary, 'profile'), { channel: 'chrome', headless: true, viewport: { width: 1500, height: 1100 } });
  await context.addInitScript(() => Object.defineProperty(window, 'COPIES_CONFIG', { get: () => ({ apiKey: '', models: { analysis: 'fixture' } }), set: () => {} }));
  await context.route(/^https?:\/\//, route => { requests.push(route.request().url()); return route.abort(); });
  page = context.pages()[0]; page.on('pageerror', error => errors.push(error.message));
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href); await idle();
  const fixture = await page.evaluate(async () => {
    const at = new Date().toISOString(), pdf = await PDFLib.PDFDocument.create(), sheet = pdf.addPage([600, 800]);
    sheet.drawText('Synthetic response', { x: 90, y: 460, size: 20 });
    const bytes = await pdf.save(), document = { name: 'synthetic.pdf', bytes: btoa(String.fromCharCode(...bytes)) };
    const q = { id: 'question', title: 'Question 1', region: { page: 1, x: .15, y: .3, w: .6, h: .25 }, statement: 'Explain.', expectedAnswer: 'Correct explanation.', maxPoints: 2, criteria: [{ id: 'criterion', description: 'Correct.', points: 2 }] };
    const exam = { version: 2, id: 'exam', title: 'Drag threshold', createdAt: at, updatedAt: at, template: { name: document.name, pageCount: 1 }, nameRegion: { page: 1, x: .15, y: .1, w: .4, h: .05 }, questions: [q], roster: [], page: 1, fit: true, zoom: 1, activeTab: 'configuration' };
    const copy = { id: 'copy', pages: [1], grades: {} };
    const batch = { id: 'batch', examId: exam.id, title: 'Synthetic lot', sourceName: document.name, hash: await BatchPDF.hash(bytes), pageCount: 1, pagesPerCopy: 1, copies: [copy], excludedPages: [], adjustments: {}, createdAt: at, updatedAt: at, reviewedAt: at, layoutKey: BatchCore.layoutKey(exam) };
    const ctx = GradingCore.context(exam, batch, copy, q, await GradingCore.questionKey(q));
    const grade = { criteria: [{ number: 1, points: 2 }], score: 2, maxPoints: 2, comment: 'Correct.', sourceKey: ctx.sourceKey, at };
    copy.grades[q.id] = { version: 1, automatic: { ...grade, model: 'fixture', needsReview: false, reviewReason: '' }, manual: { ...grade, by: 'accepted-auto' } };
    return { format: 'copies-exam', version: 3, exam, document, batches: [{ batch, document }] };
  });
  const filename = path.join(temporary, 'fixture.json'); await fs.writeFile(filename, JSON.stringify(fixture));
  await page.locator('#backupInput').setInputFiles(filename); await idle(); await settled();
  const qid = (await snapshot()).exam.questions[0].id;
  assert.equal((await snapshot()).validated, true);
  await page.locator('#zoneList .zone-item').nth(0).click(); await idle(); await settled();
  const beforeSelection = await snapshot();
  await gesture(`#otherRegions [data-question-id="${qid}"]`, [[.1, 0]]);
  assert.deepEqual(await snapshot(), beforeSelection, 'Selecting an unselected zone with tiny jitter does not move it');
  await ignoredGestures('#selectionBox');
  await ignoredGestures('#selectionBox .handle.se');
  await page.locator('#zoomIn').click(); await idle(); await settled();
  await ignoredGestures('#selectionBox');
  assert.equal((await snapshot()).validated, true);
  console.log('OK Configuration: clicks, tiny movements, resizing jitter, repeated gestures and zoom preserve exact saved coordinates, lot and correction validity.');

  await page.locator('#batchesTab').click(); await idle();
  await page.locator('#copyCards .copy-card').first().click(); await idle();
  await page.locator('#copyZoneSelect').selectOption(qid); await settled();
  await ignoredGestures('#copyActiveZone');
  await ignoredGestures('#copyActiveZone .handle.se');
  await page.locator('#copyZoomIn').click(); await idle(); await settled();
  await ignoredGestures('#copyActiveZone');
  const unchanged = await snapshot();
  assert.equal(unchanged.validated, true); assert.ok(unchanged.batch.reviewedAt);
  assert.deepEqual(unchanged.batch.adjustments, {});
  console.log('OK Copies: tiny movements at different zoom levels create no override and retain lot validation and saved grades.');
  await intentionalGestures('#copyActiveZone', '#copyZoneLayer', false);
  console.log('OK Copies: threshold boundary, diagonal movement, precise dragging, resizing, Escape and keyboard adjustments.');

  // Restore the template crop so subsequent configuration changes affect this copy.
  await page.locator('#resetCopyZone').click(); await settled();
  await page.locator('#validateBatch').click(); await idle(); await settled();
  assert.equal((await snapshot()).validated, true);

  await page.locator('#configurationTab').click(); await idle();
  await page.locator('#zoneList .zone-item').nth(1).click(); await idle(); await settled();
  await intentionalGestures('#selectionBox', '#selectionLayer', true);
  await page.locator('#confirmQuestionChanges').click(); await settled();
  assert.equal((await snapshot()).stale, true);
  console.log('OK Configuration: threshold boundary, diagonal movement, precise dragging, resizing, Escape and keyboard adjustments.');
  assert.deepEqual(errors, []); assert.deepEqual(requests, []);
  console.log('OK No browser errors or HTTP requests; no student documents used.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { await context?.close(); if (temporary) await fs.rm(temporary, { recursive: true, force: true }); });
