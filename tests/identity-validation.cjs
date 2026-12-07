/* Attribution review validation: actual UI/IndexedDB, local synthetic PDFs. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..'), output = path.join(__dirname, 'artifacts');
let temporary, context;
async function main() {
  temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'copies-identity-validation-'));
  await fs.mkdir(output, { recursive: true });
  context = await chromium.launchPersistentContext(path.join(temporary, 'profile'), { channel: 'chrome', headless: true, viewport: { width: 1500, height: 1100 }, acceptDownloads: true });
  const requests = [], errors = [], page = context.pages()[0];
  await context.addInitScript(() => { Object.defineProperty(window, 'COPIES_CONFIG', { get: () => ({}), set: () => {} }); });
  await context.route(/^https?:\/\//, route => { requests.push(route.request().url()); return route.abort(); });
  page.on('pageerror', e => errors.push(e.message));
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href);
  await page.waitForFunction(() => !document.getElementById('newExamButton').disabled);
  const fixture = await page.evaluate(async () => {
    const b64 = bytes => { let text = ''; for (const byte of bytes) text += String.fromCharCode(byte); return btoa(text); };
    const at = new Date().toISOString();
    const pdf = async count => { const doc = await PDFLib.PDFDocument.create(); for (let i = 1; i <= count; i++) doc.addPage([595, 842]).drawText(`Etudiant - copie ${i}`, { x: 65, y: 720, size: 15 }); return doc.save(); };
    const template = await pdf(1), exam = { version: 2, id: 'exam', title: 'Validation des attributions', template: { name: 'gabarit.pdf', pageCount: 1 }, nameRegion: { page: 1, x: .08, y: .1, w: .6, h: .12 }, questions: [], roster: [], page: 1, fit: true, zoom: 1 }, bundles = [];
    for (const [b, count] of [41, 3].entries()) {
      const source = await pdf(count), batch = { id: `lot${b}`, examId: exam.id, title: b ? 'Autre lot' : 'Lot à valider', sourceName: `source${b}.pdf`, hash: await BatchPDF.hash(source), pageCount: count, pagesPerCopy: 1, excludedPages: [], adjustments: {}, reviewedAt: at, createdAt: new Date(Date.parse(at) + b * 1000).toISOString(), copies: [] };
      batch.layoutKey = BatchCore.layoutKey(exam);
      for (let i = 0; i < count; i++) {
        const person = { id: `${b}-${i}`, firstName: 'Etudiant', lastName: `${b ? 'B' : 'A'}${String(i + 1).padStart(3, '0')}` };
        exam.roster.push(person);
        const copy = { id: `copy${b}-${i}`, pages: [i + 1] }, ctx = IdentityCore.context(exam, batch, copy), exact = b === 1 && i === 1;
        copy.identity = { version: 1, read: { firstName: exact ? 'Etudiant' : 'Etudian', lastName: person.lastName, rawText: `${exact ? 'Etudiant' : 'Etudian'} ${person.lastName}`, legible: true, engine: 'paddle', model: 'fixture', sourceKey: ctx.sourceKey, at }, assignment: { firstName: person.firstName, lastName: person.lastName, studentId: person.id, by: b === 1 && i === 2 ? 'manual' : 'proposal', sourceKey: ctx.sourceKey, at } };
        batch.copies.push(copy);
      }
      bundles.push({ batch, document: { name: batch.sourceName, bytes: b64(source) } });
    }
    return { format: 'copies-exam', version: 3, exam, document: { name: 'gabarit.pdf', bytes: b64(template) }, batches: bundles };
  });
  const idle = async () => { await page.waitForFunction(() => !document.getElementById('identitiesTab').disabled); };
  const metadata = () => page.evaluate(async () => {
    const id = document.querySelector('.exam-navigation button.active').dataset.examId;
    return { exam: (await ExamStore.readSavedMetadata(id)).exam, batches: (await ExamStore.readSavedMetadata(id)).batches };
  });
  await page.locator('#backupInput').setInputFiles({ name: 'fixture.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(fixture)) });
  await idle(); await page.locator('#identitiesTab').click(); await idle();
  assert.equal(await page.locator('#validateIdentities').isHidden(), true);
  await page.locator('#identityState').selectOption('review');
  const lot = await page.locator('#identityBatch option').nth(1).getAttribute('value');
  await page.locator('#identityBatch').selectOption(lot);
  assert.equal(await page.locator('#identityPage').innerText(), '1–40 sur 41');
  assert.equal(await page.locator('#validateIdentities').isHidden(), true);
  await page.locator('#identityNext').click();
  assert.equal(await page.locator('#identityPage').innerText(), '41–41 sur 41');
  assert.equal(await page.locator('#validateIdentities').isEnabled(), true);
  assert.match(await page.locator('#identityValidationStatus').innerText(), /41 attribution/);
  // An unfinished name edit must never validate the old displayed assignment.
  await page.locator('.identity-row').scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('.identity-row')?.dataset.loaded === 'true');
  await page.locator('[data-identity-action="edit"]').click();
  assert.equal(await page.locator('#validateIdentities').isDisabled(), true);
  await page.locator('.identity-name-input').press('Escape');
  assert.equal(await page.locator('#validateIdentities').isEnabled(), true);
  await page.locator('#validateIdentities').scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(output, 'identity-validation-desktop.png'), fullPage: false });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator('#validateIdentities').scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.screenshot({ path: path.join(output, 'identity-validation-mobile.png'), fullPage: false });
  await page.setViewportSize({ width: 1500, height: 1100 });
  const before = await metadata();
  await page.locator('#validateIdentities').click(); await idle();
  assert.match(await page.locator('#identityValidationStatus').innerText(), /41 attribution\(s\) validée/);
  assert.equal(await page.locator('.identity-row').count(), 0);
  const after = await metadata();
  const chosenBefore = before.batches.find(b => b.id === lot), chosenAfter = after.batches.find(b => b.id === lot);
  assert.equal(chosenAfter.copies.filter(c => c.identity.assignment.by === 'validated').length, 41);
  assert.equal(after.batches.flatMap(b => b.copies).filter(c => c.identity.assignment.by === 'manual').length, 1);
  for (const [index, copy] of chosenAfter.copies.entries()) {
    const old = chosenBefore.copies[index];
    for (const key of ['firstName', 'lastName', 'studentId', 'sourceKey']) assert.equal(copy.identity.assignment[key], old.identity.assignment[key]);
    assert.deepEqual(copy.identity.read, old.identity.read);
  }
  assert.deepEqual(after.batches.find(b => b.id !== lot), before.batches.find(b => b.id !== lot));
  await page.reload(); await idle(); await page.locator('#identitiesTab').click(); await idle();
  await page.locator('#identityState').selectOption('validated');
  assert.equal(await page.locator('.identity-row').count(), 40);
  assert.equal(await page.locator('#identityPage').innerText(), '1–40 sur 41');
  assert.deepEqual(await page.locator('.identity-badge').allTextContents(), Array(40).fill('Validée'));
  assert.equal(await page.locator('#rereadIdentities').isHidden(), true);
  await page.locator('#identityState').selectOption('manual');
  assert.equal(await page.locator('.identity-row').count(), 1);
  assert.match(await page.locator('.identity-name').innerText(), /B003/);
  await page.locator('#identityState').selectOption('review');
  assert.equal(await page.locator('.identity-row').count(), 1);
  // Save failure: names stay in memory and an explicit retry persists them.
  await page.evaluate(() => {
    window.identityOriginalPut = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) { if (this.name === 'batches') throw new DOMException('Test quota', 'QuotaExceededError'); return window.identityOriginalPut.apply(this, args); };
  });
  await page.locator('#validateIdentities').click(); await idle();
  assert.match(await page.locator('#identityValidationStatus').innerText(), /conservée en mémoire/);
  assert.equal(await page.locator('#validateIdentities').isEnabled(), true);
  assert.equal(await page.locator('#validateIdentities').innerText(), 'Réessayer la sauvegarde');
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.identityOriginalPut; });
  await page.locator('#validateIdentities').click(); await idle();
  assert.match(await page.locator('#identityValidationStatus').innerText(), /Validation enregistrée/);
  const persisted = await metadata();
  assert.equal(persisted.batches.flatMap(b => b.copies).filter(c => c.identity.assignment.by === 'validated').length, 42);
  assert.equal(persisted.batches.flatMap(b => b.copies).filter(c => c.identity.assignment.by === 'manual').length, 1);
  // Rereading the remaining automatic name preserves both teacher decisions.
  await page.locator('#identityState').selectOption('all');
  await page.evaluate(() => { window.identityOCRCalls = 0; IdentityOCR.recognize = async () => { window.identityOCRCalls++; return { firstName: 'Etudiant', lastName: 'B002', rawText: 'Etudiant B002', legible: true }; }; });
  await page.locator('#rereadIdentities').click(); await idle();
  assert.equal(await page.evaluate(() => window.identityOCRCalls), 1);
  const reread = await metadata();
  for (const batch of persisted.batches) for (const copy of batch.copies) if (['manual', 'validated'].includes(copy.identity.assignment.by)) {
    assert.deepEqual(reread.batches.find(b => b.id === batch.id).copies.find(c => c.id === copy.id).identity, copy.identity);
  }
  // JSON export/import preserves the distinct origin and remaps student IDs.
  const pendingBackup = page.waitForEvent('download'); await page.locator('#exportExam').click();
  const backupPath = path.join(temporary, 'validated.json'); await (await pendingBackup).saveAs(backupPath); await idle();
  await page.locator('#backupInput').setInputFiles(backupPath); await idle();
  await page.locator('#identitiesTab').click(); await idle();
  const restored = await metadata();
  assert.equal(restored.batches.flatMap(b => b.copies).filter(c => c.identity.assignment.by === 'validated').length, 42);
  assert.equal(restored.batches.flatMap(b => b.copies).filter(c => c.identity.assignment.by === 'manual').length, 1);
  assert.ok(restored.batches.flatMap(b => b.copies).every(c => restored.exam.roster.some(p => p.id === c.identity.assignment.studentId)));
  // Editing a validated identity moves only this copy into the manual category.
  await page.locator('#identityState').selectOption('validated');
  const firstRow = page.locator('.identity-row').first(); await firstRow.scrollIntoViewIfNeeded();
  await page.waitForFunction(() => document.querySelector('.identity-row')?.dataset.loaded === 'true');
  await firstRow.locator('[data-identity-action="edit"]').click();
  await firstRow.locator('.identity-name-input').fill('Enseignant Correction');
  await firstRow.locator('.identity-name-input').press('Enter'); await idle();
  const edited = await metadata();
  assert.equal(edited.batches.flatMap(b => b.copies).filter(c => c.identity.assignment.by === 'validated').length, 41);
  assert.equal(edited.batches.flatMap(b => b.copies).filter(c => c.identity.assignment.by === 'manual').length, 2);
  await page.locator('#identityState').selectOption('manual');
  assert.equal(await page.locator('.identity-row').count(), 2);
  assert.ok((await page.locator('.identity-name').allTextContents()).includes('Enseignant Correction'));
  // Independent workspace using the same real class to cover invalid contexts.
  const blocked = await page.evaluate(async () => {
    const exam = structuredClone(window.testExam = (await ExamStore.readSavedMetadata(document.querySelector('.exam-navigation button.active').dataset.examId)).exam);
    const original = ExamStore.listBatches(exam.id), results = [];
    for (const kind of ['stale', 'unreviewed', 'duplicate']) {
      const batches = structuredClone(original), first = batches[0].copies[0];
      first.identity.assignment.by = 'proposal';
      if (kind === 'stale') first.identity.assignment.sourceKey += 'old';
      if (kind === 'unreviewed') batches[0].reviewedAt = null;
      if (kind === 'duplicate') batches[0].copies[1].identity.assignment = { ...first.identity.assignment, sourceKey: batches[0].copies[1].identity.assignment.sourceKey };
      const writes = [], workspace = new IdentityWorkspace({ store: { persistent: true, listBatches: () => batches, saveBatch: async batch => writes.push(batch) }, busy: () => {}, status: () => {}, changed: () => {} });
      await workspace.show(exam);
      document.getElementById('identityState').value = 'review'; workspace.filter(); workspace.page = Math.ceil(workspace.filtered.length / workspace.pageSize) - 1; workspace.render();
      const button = document.getElementById('validateIdentities');
      await workspace.validateList(); results.push({ kind, disabled: button.disabled, writes: writes.length });
      await workspace.close();
    }
    return results;
  });
  assert.ok(blocked.every(r => r.disabled && r.writes === 0), JSON.stringify(blocked));
  assert.deepEqual(requests, []); assert.deepEqual(errors, []);
  await fs.writeFile(path.join(output, 'identity-validation-verification.json'), JSON.stringify({ validatedBeforeEdit: 42, validatedAfterEdit: 41, manualAfterEdit: 2, pages: 2, scoped: true, persistedAfterReload: true, jsonRoundTrip: true, protectedDuringReread: true, saveRetry: true, blocked, requests: requests.length, errors }, null, 2));
  console.log('OK validation Attribution : catégories Validées / manuelles distinctes, édition, relecture, sauvegarde/restauration, pagination, reprise, blocages et mobile.');
}
main().catch(e => { console.error(e); process.exitCode = 1; }).finally(async () => { if (context) await context.close(); if (temporary) await fs.rm(temporary, { recursive: true, force: true }); });
