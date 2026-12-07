/* Regression: actual printed/scanned PDFs, legacy batches, and independently
   measured handwriting coverage. No personal config and no network access. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..'), output = path.join(__dirname, 'artifacts');
let context, page, temporary;
const report = { checks: [], networkRequests: 0 }, errors = [], requests = [];
const checked = text => { report.checks.push(text); console.log('OK', text); };
async function launch(profile) {
  context = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, viewport: { width: 1600, height: 1100 }, acceptDownloads: true });
  await context.addInitScript(() => { const cfg = { apiKey: '', models: { recognition: 'gpt-5.4-mini', analysis: 'gpt-5.4' } }; Object.defineProperty(window, 'COPIES_CONFIG', { get: () => cfg, set: () => {} }); });
  await context.route(/^https?:\/\//, route => { requests.push(route.request().url()); return route.abort(); });
  page = context.pages()[0] || await context.newPage(); page.on('pageerror', e => errors.push(e.message));
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href); await page.waitForFunction(() => !document.getElementById('newExamButton').disabled);
}
async function idle() { await page.waitForFunction(() => !document.getElementById('batchesTab').disabled && !document.getElementById('importBatchButton').disabled); }
async function saved() { await page.waitForFunction(() => document.getElementById('saveStatus').dataset.state === 'saved'); }
async function backup(name) {
  const event = page.waitForEvent('download'); await page.locator('#exportExam').click(); const download = await event;
  const filename = path.join(temporary, name); await download.saveAs(filename); return { filename, data: JSON.parse(await fs.readFile(filename, 'utf8')) };
}
async function importFile(filename, count) {
  await page.locator('#backupInput').setInputFiles(filename); await page.waitForFunction(count => document.getElementById('examCount').textContent === String(count) && !document.getElementById('batchesTab').disabled, count);
}
async function preview() { await page.locator('#copyCards .copy-card').first().click(); await idle(); }
async function main() {
  await fs.mkdir(output, { recursive: true }); temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'copies-alignment-test-'));
  const template = await fs.readFile(path.join(root, 'exemple', 'exemple_feuille_reponse.pdf'));
  const copies = await fs.readFile(path.join(root, 'exemple', 'exemple_copies.pdf'));
  const exam = { version: 2, id: 'template', title: 'Recalage des copies', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), template: { name: 'gabarit.pdf', pageCount: 2 }, nameRegion: { page: 1, x: .251, y: .108, w: .407, h: .032 }, questions: [{ id: 'question', title: 'Question 1', region: { page: 1, x: .155, y: .217, w: .292, h: .174 }, statement: 'Tracer le diagramme.', expectedAnswer: 'Diagramme attendu.', maxPoints: 2, criteria: [{ id: 'criterion', description: 'Diagramme correct', points: 2 }] }], page: 1, fit: true, zoom: 1 };
  exam.questions.push({ id: 'question-bottom', title: 'Question 4', region: { page: 1, x: .1, y: .803, w: .81, h: .147 }, statement: 'Compléter les tableaux.', expectedAnswer: 'Tableaux complétés.', maxPoints: 2, criteria: [{ id: 'criterion-bottom', description: 'Valeurs correctes', points: 2 }] });
  const fixture = { format: 'copies-exam', version: 2, exam, document: { name: 'gabarit.pdf', bytes: template.toString('base64') } };
  const fixturePath = path.join(temporary, 'exam.json'); await fs.writeFile(fixturePath, JSON.stringify(fixture));
  const profile = path.join(temporary, 'profile'); await launch(profile); report.browser = context.browser().version();
  await importFile(fixturePath, 1); await page.locator('#batchesTab').click(); await idle();
  await page.locator('#batchInput').setInputFiles(path.join(root, 'exemple', 'exemple_copies.pdf'));
  await page.waitForFunction(() => document.querySelectorAll('#copyCards .copy-card').length === 4 && !document.getElementById('importBatchButton').disabled);
  const aligned = await backup('aligned.json'); const batch = aligned.data.batches[0].batch;
  assert.equal(Object.keys(batch.adjustments).length, 8);
  for (const a of Object.values(batch.adjustments)) { assert.equal(a.alignment.status, 'matched'); assert.ok(a.scale > .92 && a.scale < .97); assert.ok(a.alignment.inliers > .95); assert.ok(a.alignment.score < .8); }
  assert.equal(aligned.data.batches[0].document.bytes, copies.toString('base64')); assert.deepEqual(aligned.data.exam.nameRegion, exam.nameRegion);
  checked('Les huit pages réelles sont recalées automatiquement ; gabarit et octets du PDF original conservés');
  const measured = await page.evaluate(async ({ bytes, referenceBytes, exam, batch }) => {
    const pdf = await BatchPDF.open({ bytes: Uint8Array.from(atob(bytes), c => c.charCodeAt(0)) });
    const referencePdf = await BatchPDF.open({ bytes: Uint8Array.from(atob(referenceBytes), c => c.charCodeAt(0)) });
    const reference = await BatchPDF.renderPage(referencePdf, 1, BatchCore.defaultAdjustment(), 1400);
    function horizontalLine(canvas, from, to) {
      const { width, height } = canvas, x = Math.floor(width * .16), w = Math.floor(width * .26);
      const top = Math.floor(height * from), rows = Math.ceil(height * (to - from));
      const data = canvas.getContext('2d').getImageData(x, top, w, rows).data;
      for (let y = 0; y < rows; y++) {
        let dark = 0;
        for (let col = 0; col < w; col++) { const i = (y * w + col) * 4, r = data[i], g = data[i + 1], b = data[i + 2]; if ((r + g + b) / 3 < 145 && Math.max(r, g, b) - Math.min(r, g, b) < 70) dark++; }
        if (dark > w * .5) return (top + y) / height;
      }
      throw new Error('Repère horizontal introuvable.');
    }
    const refMiddle = horizontalLine(reference, .42, .46), refBottom = horizontalLine(reference, .8, .84);
    const results = [], comparison = document.createElement('canvas'); comparison.width = 1000; comparison.height = 380;
    const draw = comparison.getContext('2d'); draw.fillStyle = '#f2f6f5'; draw.fillRect(0, 0, 1000, 380); draw.fillStyle = '#24483d'; draw.font = '17px sans-serif'; draw.fillText('Avant : coordonnées seules', 25, 28); draw.fillText('Après : recalage sur les repères imprimés', 515, 28);
    function coverage(canvas, region) {
      const ctx = canvas.getContext('2d', { willReadFrequently: true }), { width, height } = canvas;
      const left = Math.floor(width * .275), top = Math.floor(height * .112), w = Math.ceil(width * .355), h = Math.ceil(height * .043);
      const pixels = ctx.getImageData(left, top, w, h).data;
      let blue = 0;
      for (let i = 0; i < pixels.length; i += 4) if (pixels[i + 2] > pixels[i] + 30 && pixels[i + 2] > pixels[i + 1] + 15 && pixels[i] < 180) blue++;
      let inside = 0, count = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4, r = pixels[i], g = pixels[i + 1], b = pixels[i + 2];
        const ink = blue > 20 ? b > r + 30 && b > g + 15 && r < 180 : (r + g + b) / 3 < 145;
        if (!ink) continue;
        count++;
        const px = (x + left) / width, py = (y + top) / height;
        if (px >= region.x && px <= region.x + region.w && py >= region.y && py <= region.y + region.h) inside++;
      }
      return { ratio: inside / count, pixels: count };
    }
    for (let i = 0; i < 4; i++) {
      const p = i * 2 + 1, before = await BatchPDF.renderPage(pdf, p, BatchCore.defaultAdjustment(), 1400), after = await BatchPDF.renderPage(pdf, p, batch.adjustments[p], 1400);
      const oldRegion = exam.nameRegion, newRegion = BatchCore.effectiveRegions(exam, 1, batch.adjustments[p]).find(item => item.id === 'name').region;
      const a = batch.adjustments[p], table = horizontalLine(after, .76, .84), middle = horizontalLine(after, .4, .46);
      const q4 = BatchCore.effectiveRegions(exam, 1, a).find(item => item.title.includes('Question 4')).region;
      results.push({ page: p, before: coverage(before, oldRegion), after: coverage(after, newRegion), middleError: Math.abs(middle - (.5 + (refMiddle - .5) * a.scale + a.dy)), bottomError: Math.abs(table - (.5 + (refBottom - .5) * a.scale + a.dy)), tablePadding: table - q4.y });
      const oldCrop = BatchPDF.cropCanvas(before, oldRegion), newCrop = BatchPDF.cropCanvas(after, newRegion);
      const y = 45 + i * 80;
      draw.fillStyle = '#24483d'; draw.font = '12px sans-serif'; draw.fillText(`Copie ${i + 1}`, 25, y + 10);
      draw.fillStyle = '#fff'; draw.fillRect(25, y + 18, 455, 45); draw.fillRect(515, y + 18, 455, 45);
      draw.drawImage(oldCrop, 25, y + 18, 455, 45); draw.drawImage(newCrop, 515, y + 18, 455, 45);
    }
    await pdf.destroy(); await referencePdf.destroy(); return { results, comparison: comparison.toDataURL('image/png') };
  }, { bytes: copies.toString('base64'), referenceBytes: template.toString('base64'), exam: aligned.data.exam, batch });
  report.handwritingCoverage = measured.results;
  console.log('COUVERTURE', JSON.stringify(measured.results));
  for (const value of measured.results) { assert.ok(value.after.pixels > 30); assert.ok(value.after.ratio > .96); assert.ok(value.after.ratio > value.before.ratio + .12); }
  for (const value of measured.results) { assert.ok(value.middleError < .003, `Repère central page ${value.page}`); assert.ok(value.bottomError < .003, `Repère bas page ${value.page}`); assert.ok(value.tablePadding > .007, `En-tête Q4 page ${value.page}`); }
  checked('Repères imprimés vérifiés au milieu et en bas des quatre copies, avec en-tête des tableaux inclus dans Q4');
  await fs.writeFile(path.join(output, 'alignment-comparison.png'), Buffer.from(measured.comparison.split(',')[1], 'base64'));
  checked('Régression des quatre zones Prénom Nom : plus de 96 % des traits manuscrits utiles conservés après recalage');
  const synthetic = await page.evaluate(async bytes => {
    const pdf = await BatchPDF.open({ bytes: Uint8Array.from(atob(bytes), c => c.charCodeAt(0)) });
    const reference = await BatchPDF.renderPage(pdf, 1, BatchCore.defaultAdjustment(), 1000), other = await BatchPDF.renderPage(pdf, 2, BatchCore.defaultAdjustment(), 1000);
    const scan = document.createElement('canvas'); scan.width = reference.width; scan.height = reference.height;
    const ctx = scan.getContext('2d'), scale = .965, theta = 1.1 * Math.PI / 180, dx = .012, dy = -.018, ratio = scan.height / scan.width;
    ctx.fillStyle = 'white'; ctx.fillRect(0, 0, scan.width, scan.height); ctx.translate(scan.width * (.5 + dx), scan.height * (.5 + dy)); ctx.rotate(theta); ctx.scale(scale, scale); ctx.drawImage(reference, -reference.width / 2, -reference.height / 2); ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.strokeStyle = '#3047a1'; ctx.lineWidth = 2;
    for (let i = 0; i < 20; i++) { ctx.beginPath(); ctx.moveTo(100 + i * 7, 300); ctx.lineTo(130 + i * 7, 330 + i % 4 * 3); ctx.stroke(); }
    const fit = await PageAlignment.estimate(reference, scan);
    const blank = document.createElement('canvas'); blank.width = reference.width; blank.height = reference.height; const b = blank.getContext('2d'); b.fillStyle = '#fff'; b.fillRect(0, 0, blank.width, blank.height);
    const empty = await PageAlignment.estimate(reference, blank); b.fillStyle = '#000'; b.fillRect(0, 0, blank.width, blank.height); const black = await PageAlignment.estimate(reference, blank);
    const mismatch = await PageAlignment.estimate(reference, other), identity = await PageAlignment.estimate(reference, reference);
    await pdf.destroy(); return { fit, empty, black, mismatch, identity, expected: { scale, angle: -1.1, dx: Math.cos(theta) * dx + Math.sin(theta) * dy * ratio, dy: -Math.sin(theta) * dx / ratio + Math.cos(theta) * dy } };
  }, template.toString('base64'));
  report.synthetic = synthetic;
  assert.equal(synthetic.fit.matched, true);
  for (const [name, tolerance] of [['scale', .004], ['angle', .2], ['dx', .002], ['dy', .002]]) assert.ok(Math.abs(synthetic.fit[name] - synthetic.expected[name]) < tolerance, name);
  assert.equal(synthetic.empty.matched, false); assert.equal(synthetic.black.matched, false); assert.equal(synthetic.mismatch.matched, false);
  assert.equal(synthetic.identity.matched, true); assert.equal(synthetic.identity.scale, 1); assert.equal(synthetic.identity.dx, 0);
  checked('Transformation connue retrouvée malgré des ajouts manuscrits ; pages blanches, noires ou différentes refusées ; identité sans dérive');
  await preview(); await saved(); await page.evaluate(() => { scrollTo(0, 0); document.activeElement?.blur(); });
  await page.screenshot({ path: path.join(output, 'alignment-preview.png'), fullPage: true });
  const legacy = structuredClone(aligned.data); legacy.exam.title = 'Lot ancien à recaler'; legacy.batches[0].batch.adjustments = {};
  // Reproduce a legacy name-only manual edit with untouched page scale. The
  // name already fits, while the lower question still uses 100% coordinates.
  const a = aligned.data.batches[0].batch.adjustments[1], r = aligned.data.exam.nameRegion;
  const manualName = { x: .5 + (r.x - .5) * a.scale + a.dx, y: .5 + (r.y - .5) * a.scale + a.dy, w: r.w * a.scale, h: r.h * a.scale };
  legacy.batches[0].batch.adjustments[1] = { rotation: 0, angle: 0, dx: 0, dy: 0, scale: 1, manual: true, overrides: { name: manualName } };
  // Also cover an older page-wide translation used to align the identity:
  // its 100% scale must be replaceable after showing the proposed changes.
  legacy.batches[0].batch.adjustments[3] = { rotation: 0, angle: 0, dx: 0, dy: .015, scale: 1, manual: true, overrides: {} };
  const legacyPath = path.join(temporary, 'legacy.json'); await fs.writeFile(legacyPath, JSON.stringify(legacy));
  await page.locator('#libraryButton').click(); await page.waitForFunction(() => !document.getElementById('importBackupButton').disabled); await importFile(legacyPath, 2); await page.locator('#batchesTab').click(); await idle();
  const beforeLegacy = await backup('legacy-before.json'); assert.equal(beforeLegacy.data.batches[0].batch.adjustments[1].scale, 1);
  await page.locator('#alignBatchButton').click();
  await page.locator('#confirmDialog').waitFor({ state: 'visible' });
  assert.match(await page.locator('#confirmMessage').innerText(), /Page 3/);
  await page.locator('#confirmAccept').click(); await idle(); await saved();
  const fixedLegacy = await backup('legacy-after.json'); assert.equal(Object.values(fixedLegacy.data.batches[0].batch.adjustments).filter(a => a.alignment?.status === 'matched').length, 8);
  assert.ok(fixedLegacy.data.batches[0].batch.adjustments[1].scale < .97);
  assert.ok(fixedLegacy.data.batches[0].batch.adjustments[3].scale < .97);
  const preservedName = await page.evaluate(({ exam, a }) => BatchCore.effectiveRegions(exam, 1, a).find(r => r.id === 'name').region, { exam: fixedLegacy.data.exam, a: fixedLegacy.data.batches[0].batch.adjustments[1] });
  assert.ok(Math.abs((preservedName.y + preservedName.h / 2) - (manualName.y + manualName.h / 2)) < .001);
  assert.equal(fixedLegacy.data.batches[0].batch.adjustments[1].manualPage, false);
  const bottomComparison = await page.evaluate(async ({ before, after }) => {
    const pdf = await BatchPDF.open({ bytes: Uint8Array.from(atob(after.batches[0].document.bytes), c => c.charCodeAt(0)) });
    const canvas = document.createElement('canvas'); canvas.width = 1040; canvas.height = 250;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#f2f6f5'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    for (const [i, data] of [before, after].entries()) {
      const batch = data.batches[0].batch, a = batch.adjustments[1];
      const source = await BatchPDF.renderPage(pdf, 1, a, 1400);
      const r = BatchCore.effectiveRegions(data.exam, 1, a).find(item => item.title.includes('Question 4')).region;
      const x = 10 + i * 520, y = 42, w = 500, h = 190;
      ctx.fillStyle = '#24483d'; ctx.font = '15px sans-serif'; ctx.fillText(i ? 'Après : nom préservé et questions recalées' : 'Avant : nom retouché, échelle inchangée', x, 26);
      ctx.drawImage(source, source.width * .06, source.height * .76, source.width * .9, source.height * .21, x, y, w, h);
      ctx.strokeStyle = '#336dba'; ctx.lineWidth = 2;
      ctx.strokeRect(x + (r.x - .06) / .9 * w, y + (r.y - .76) / .21 * h, r.w / .9 * w, r.h / .21 * h);
    }
    await pdf.destroy(); return canvas.toDataURL('image/png');
  }, { before: beforeLegacy.data, after: fixedLegacy.data });
  await fs.writeFile(path.join(output, 'alignment-bottom-comparison.png'), Buffer.from(bottomComparison.split(',')[1], 'base64'));
  checked('Régression reproduite : retoucher seulement le nom ne bloque plus la correction d’échelle des questions du bas');
  checked('Un lot déjà importé est réparable par Recaler ce lot, sans réimporter son PDF');
  await preview(); await page.locator('#copyZoneSelect').selectOption(fixedLegacy.data.exam.questions[1].id);
  await page.locator('#copyViewport').evaluate(n => { n.scrollTop = n.scrollHeight; });
  const q4Crop = await page.locator('#copyCropImage').getAttribute('src');
  for (let zoom = 0; zoom < 2; zoom++) {
    const accurate = await page.evaluate(async ({ exam, a }) => {
      const selected = document.getElementById('copyZoneSelect').value;
      const r = BatchCore.effectiveRegions(exam, 1, a).find(item => item.id === selected).region;
      const source = document.getElementById('copyCanvas'), box = document.getElementById('copyActiveZone').getBoundingClientRect(), page = source.getBoundingClientRect();
      const image = document.getElementById('copyCropImage'); await image.decode();
      const canvas = document.createElement('canvas'); canvas.width = image.naturalWidth; canvas.height = image.naturalHeight; canvas.getContext('2d').drawImage(image, 0, 0);
      const actual = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data;
      const expected = source.getContext('2d').getImageData(Math.floor(r.x * source.width), Math.floor(r.y * source.height), canvas.width, canvas.height).data;
      return { geometryError: Math.max(Math.abs(box.left - page.left - r.x * page.width), Math.abs(box.top - page.top - r.y * page.height), Math.abs(box.width - r.w * page.width), Math.abs(box.height - r.h * page.height)), pixels: actual.every((value, i) => value === expected[i]) };
    }, { exam: fixedLegacy.data.exam, a: fixedLegacy.data.batches[0].batch.adjustments[1] });
    assert.ok(accurate.geometryError < .75); assert.equal(accurate.pixels, true);
    if (!zoom) await page.locator('#copyZoomIn').click();
  }
  assert.equal(await page.locator('#copyCropImage').getAttribute('src'), q4Crop);
  checked('Cadre et PNG de Q4 identiques aux coordonnées sauvegardées après défilement en bas de page et changement de zoom');
  await page.locator('#copyOffsetX').fill('2.4'); await page.locator('#copyOffsetX').dispatchEvent('change'); await saved();
  await page.locator('#alignBatchButton').click(); await page.locator('#confirmCancel').click(); await idle(); await saved(); assert.equal(await page.locator('#copyOffsetX').inputValue(), '2.4');
  await page.locator('#alignCopyPage').click(); await page.locator('#confirmCancel').click(); assert.equal(await page.locator('#copyOffsetX').inputValue(), '2.4');
  await page.locator('#alignCopyPage').click(); await page.locator('#confirmAccept').click(); await idle(); await saved();
  assert.notEqual(await page.locator('#copyOffsetX').inputValue(), '2.4');
  const afterManualPage = await backup('after-manual-page.json');
  assert.ok(afterManualPage.data.batches[0].batch.adjustments[1].overrides.name);
  checked('Zones individuelles conservées et remplacement des seuls réglages globaux soumis à confirmation après calcul');
  const beforeCancel = await backup('before-cancel.json');
  await page.evaluate(() => { window.realEstimate = PageAlignment.estimate; PageAlignment.estimate = async (...args) => { await new Promise(resolve => setTimeout(resolve, 600)); return window.realEstimate(...args); }; });
  await page.locator('#alignBatchButton').click(); await page.locator('#cancelAlignment').click(); await idle();
  assert.match(await page.locator('#batchNotice').innerText(), /annulé/);
  const cancelled = await backup('cancelled.json'); assert.deepEqual(cancelled.data.batches[0].batch.adjustments, beforeCancel.data.batches[0].batch.adjustments);
  await page.evaluate(() => { PageAlignment.estimate = window.realEstimate; });
  checked('Annulation du recalage sans application partielle des transformations');
  await context.close(); await launch(profile); await idle();
  const persisted = await backup('persisted.json'); assert.deepEqual(persisted.data.batches[0].batch.adjustments, cancelled.data.batches[0].batch.adjustments);
  await page.locator('#libraryButton').click(); await page.waitForFunction(() => !document.getElementById('importBackupButton').disabled); await importFile(persisted.filename, 3); await page.locator('#batchesTab').click(); await idle();
  const restored = await backup('restored.json'); assert.deepEqual(Object.values(restored.data.batches[0].batch.adjustments).map(a => a.alignment), Object.values(persisted.data.batches[0].batch.adjustments).map(a => a.alignment));
  await page.locator('#libraryButton').click(); await page.waitForFunction(() => !document.getElementById('importBackupButton').disabled); await importFile(fixturePath, 4); await page.locator('#batchesTab').click(); await idle();
  await page.evaluate(() => { window.realEstimate = PageAlignment.estimate; PageAlignment.estimate = async (...args) => { await new Promise(resolve => setTimeout(resolve, 600)); return window.realEstimate(...args); }; });
  await page.locator('#batchInput').setInputFiles(path.join(root, 'exemple', 'exemple_copies.pdf'));
  await page.locator('#cancelAlignment').click(); await idle();
  assert.equal(await page.locator('#copyCards .copy-card').count(), 4);
  const cancelledImport = await backup('cancelled-import.json'); assert.equal(Object.keys(cancelledImport.data.batches[0].batch.adjustments).length, 0); assert.equal(cancelledImport.data.batches[0].document.bytes, copies.toString('base64'));
  checked('Annuler le recalage pendant l’import conserve le lot complet, sans transformations partielles');
  assert.deepEqual(errors, []); assert.deepEqual(requests, []);
  checked('Recalage conservé après fermeture et export/restauration, sans aucun accès réseau');
}
main().then(async () => { await context?.close(); await fs.writeFile(path.join(output, 'alignment-verification.json'), JSON.stringify(report, null, 2)); await fs.rm(path.join(output, 'alignment-failure.png'), { force: true }); await fs.rm(temporary, { recursive: true, force: true }); console.log('Vérification du recalage terminée.'); }).catch(async error => { console.error(error); if (page) { console.error('État:', await page.locator('#batchNotice').innerText().catch(() => '')); await page.screenshot({ path: path.join(output, 'alignment-failure.png'), fullPage: true }).catch(() => {}); } await context?.close(); if (temporary) await fs.rm(temporary, { recursive: true, force: true }); process.exitCode = 1; });
