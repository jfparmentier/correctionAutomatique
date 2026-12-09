const { downloadExamBackup } = require('./exam-backup.cjs');
/* Full local result/export/storage workflow, with no HTTP access or real key. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..'), output = path.join(__dirname, 'artifacts');
const fakeKey = 'sk-results-fixture-not-a-real-key', errors = [], requests = [];
const report = { checks: [], liveApi: false }; let context, page, temporary;
const checked = text => { report.checks.push(text); console.log('OK', text); };
const row = n => page.locator(`#resultsRows tr[data-copy-number="${n}"]`);
async function idle() { await page.waitForFunction(() => !document.getElementById('resultsTab').disabled); }
async function saved() { await page.waitForFunction(() => document.getElementById('saveStatus').dataset.state === 'saved'); }
async function results() { await page.locator('#resultsTab').click(); await idle(); }
async function library() { await page.locator('#libraryButton').click(); await page.waitForFunction(() => !document.getElementById('libraryView').hidden); }
async function importFile(file) { await page.locator('#backupInput').setInputFiles(file); await page.waitForFunction(() => !document.getElementById('editorView').hidden && !document.getElementById('resultsTab').disabled); }
async function download(id, name) { const event = page.waitForEvent('download'); await page.locator(`#${id}`).click(); const item = await event; const file = path.join(temporary, name); await item.saveAs(file); await idle(); return { file, bytes: await fs.readFile(file) }; }
async function csv(name) { const data = await download('exportResultsCSV', name); return { ...data, rows: parseCSV(data.bytes.toString('utf8')) }; }
async function backup(name) { const item = await downloadExamBackup(page), file = path.join(temporary, name); await item.saveAs(file); const bytes = await fs.readFile(file); return { file, bytes, data: JSON.parse(bytes.toString('utf8')) }; }
function parseCSV(input) {
  const rows = []; let record = [], field = '', quoted = false; input = input.replace(/^\uFEFF/, '');
  for (let i = 0; i < input.length; i++) {
    const ch = input[i];
    if (ch === '"') { if (quoted && input[i + 1] === '"') { field += '"'; i++; } else quoted = !quoted; }
    else if (!quoted && ch === ';') { record.push(field); field = ''; }
    else if (!quoted && (ch === '\r' || ch === '\n')) { record.push(field); rows.push(record); record = []; field = ''; if (ch === '\r' && input[i + 1] === '\n') i++; }
    else field += ch;
  }
  assert.equal(quoted, false); return rows;
}
const records = rows => rows.slice(1).map(row => Object.fromEntries(rows[0].map((h, i) => [h, row[i]])));
function syntheticPDF(count) {
  const objects = ['', '', '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'], children = [];
  for (let i = 0; i < count; i++) {
    const page = objects.length + 1, content = `BT /F1 16 Tf 50 740 Td (Resultats page ${i + 1}) Tj ET`; children.push(`${page} 0 R`);
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R >> >> /Contents ${page + 1} 0 R >>`, `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`);
  }
  objects[0] = '<< /Type /Catalog /Pages 2 0 R >>'; objects[1] = `<< /Type /Pages /Count ${count} /Kids [${children.join(' ')}] >>`;
  let doc = '%PDF-1.4\n'; const offsets = [0]; objects.forEach((value, i) => { offsets.push(Buffer.byteLength(doc)); doc += `${i + 1} 0 obj\n${value}\nendobj\n`; });
  const xref = Buffer.byteLength(doc); doc += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n` + offsets.slice(1).map(n => `${String(n).padStart(10, '0')} 00000 n \n`).join('');
  return Buffer.from(doc + `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`);
}
async function launch(profile, memory = false) {
  context = await chromium.launchPersistentContext(profile, { channel: 'chrome', headless: true, viewport: { width: 1600, height: 1100 }, acceptDownloads: true });
  await context.addInitScript(({ key, memory }) => {
    const cfg = { apiKey: key, models: { recognition: 'gpt-5.4-mini', analysis: 'gpt-5.4' } }; Object.defineProperty(window, 'COPIES_CONFIG', { get: () => cfg, set: () => {}, configurable: false });
    if (memory) Object.defineProperty(window, 'indexedDB', { get() { throw new DOMException('Refus test', 'SecurityError'); } });
  }, { key: fakeKey, memory });
  await context.route(/^https?:\/\//, route => { requests.push(route.request().url()); return route.abort(); });
  page = context.pages()[0] || await context.newPage(); page.on('pageerror', e => errors.push(e.message));
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href); await page.waitForFunction(() => !document.getElementById('libraryButton').disabled);
}
async function manualQuestion(n, question, checked) {
  await row(n).locator('.result-score').nth(question).click(); await idle(); const card = page.locator(`.grading-row[data-copy-number="${n}"]`);
  await page.waitForFunction(n => document.querySelector(`.grading-row[data-copy-number="${n}"]`)?.dataset.loaded === 'true', n);
  await card.locator('[data-grade-action="edit"]').click(); for (const [i, value] of checked.entries()) await page.locator('#gradeCriterionChoices input').nth(i).setChecked(value);
  await page.locator('#gradeComment').fill('Correction finale de l’enseignant.'); await page.locator('#saveGradeEdit').click(); await idle(); await results();
}
async function main() {
  temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'copies-results-')); await fs.mkdir(output, { recursive: true }); await launch(path.join(temporary, 'profile')); report.browser = context.browser().version();
  async function samplePDF(name, count) {
    try { return await fs.readFile(path.join(root, 'exemple', name)); }
    catch (error) { if (error.code !== 'ENOENT') throw error; return syntheticPDF(count); }
  }
  const template = await samplePDF('exemple_feuille_reponse.pdf', 2), scans = await samplePDF('exemple_copies.pdf', 8), extra = syntheticPDF(48);
  const exam = { version: 2, id: 'exam', title: 'Thermodynamique — Résultats', template: { name: 'gabarit.pdf', pageCount: 2 }, nameRegion: { page: 1, x: .25, y: .12, w: .4, h: .04 }, roster: [
    { id: 's1', firstName: 'Zoé', lastName: 'Le; "Roux"', line: 2 }, { id: 's2', firstName: 'Alice', lastName: '=HYPERLINK("test")', line: 3 }, { id: 's4', firstName: 'Noé', lastName: 'Martin', line: 4 }
  ], questions: [
    { id: 'q1', title: 'Diagramme', region: { page: 1, x: .15, y: .22, w: .3, h: .18 }, statement: 'Tracer le diagramme P-V.', expectedAnswer: 'Axes et transformation.', maxPoints: 2, criteria: [{ id: 'c1', description: 'Axes', points: 1.5 }, { id: 'c2', description: 'Transformation', points: .5 }] },
    { id: 'q2', title: 'Bilan', region: { page: 2, x: .14, y: .76, w: .74, h: .14 }, statement: 'Calculer le bilan.', expectedAnswer: 'Bilan énergétique.', maxPoints: 3, criteria: [{ id: 'c3', description: 'Bilan correct', points: 3 }] }
  ], page: 1, fit: true, zoom: 1 };
  const makeBatch = (id, title, bytes, count, date) => ({ id, examId: 'exam', title, sourceName: `${id}.pdf`, hash: crypto.createHash('sha256').update(bytes).digest('hex'), pageCount: count, pagesPerCopy: 2, createdAt: date, excludedPages: [], copies: Array.from({ length: count / 2 }, (_, i) => ({ id: `${id}-${i}`, pages: [i * 2 + 1, i * 2 + 2] })), adjustments: {}, reviewedAt: date, layoutKey: JSON.stringify([2, exam.nameRegion, exam.questions.map(q => [q.id, q.region])]) });
  const batches = [makeBatch('lot-a', 'Lot A', scans, 8, '2026-12-01T10:00:00.000Z'), makeBatch('lot-b', 'Lot B', extra, 48, '2026-12-02T10:00:00.000Z')];
  const configured = await page.evaluate(async ({ exam, batches }) => {
    const keys = await Promise.all(exam.questions.map(q => GradingCore.questionKey(q))), date = new Date().toISOString();
    const automatic = (q, ctx, points, comment = 'Critères validés.', review = false) => ({ version: 1, automatic: { score: points.reduce((a, b) => a + b, 0), maxPoints: q.maxPoints, criteria: points.map((points, i) => ({ number: i + 1, points })), comment, needsReview: review, reviewReason: review ? 'Écriture à vérifier.' : '', model: 'gpt-test-fixture', at: date, sourceKey: ctx.sourceKey } });
    for (const [b, batch] of batches.entries()) for (const [i, copy] of batch.copies.entries()) {
      const identity = IdentityCore.context(exam, batch, copy), contexts = exam.questions.map((q, n) => GradingCore.context(exam, batch, copy, q, keys[n]));
      const person = b ? { firstName: 'Étudiant', lastName: `Supplément ${i + 1}`, id: null } : [exam.roster[0], exam.roster[1], { firstName: 'Émilie', lastName: 'Durand', id: null }, exam.roster[2]][i];
      copy.identity = { version: 1, read: { firstName: b ? person.firstName : ['Zoe', 'Alice', 'Émilie', 'Noé'][i], lastName: b ? person.lastName : ['Le Roux', 'Nom brut', 'Durand', 'Martin'][i], rawText: `${person.firstName} ${person.lastName}`, legible: true, sourceKey: identity.sourceKey, model: 'gpt-test-fixture', at: date } };
      if (b || i !== 2) copy.identity.assignment = { firstName: person.firstName, lastName: person.lastName, studentId: person.id, sourceKey: identity.sourceKey, by: 'manual', at: date };
      if (b && i === 20) { copy.identity.assignment.firstName = ''; copy.identity.assignment.lastName = 'Mononyme'; }
      copy.grades = { q1: automatic(exam.questions[0], contexts[0], b || i === 0 ? [1.5, .5] : i === 1 ? [0, 0] : [1.5, 0], i === 1 && !b ? '=1+1' : 'Axes corrects; courbe "justifiée".\nDeuxième ligne.'), q2: automatic(exam.questions[1], contexts[1], !b && i === 1 ? [0] : [3], !b && i === 1 ? '@SUM(1;2)' : 'Bilan correct.', !b && i === 0) };
      if (!b && i === 0) copy.grades.q1.manual = { score: 1.5, maxPoints: 2, criteria: [{ number: 1, points: 1.5 }, { number: 2, points: 0 }], comment: 'Décision manuelle; "axes".\nJustification détaillée.', sourceKey: contexts[0].sourceKey, at: date, by: 'manual' };
      if (!b && i === 0) {
        const a = copy.grades.q2.automatic;
        copy.grades.q2.manual = { score: a.score, maxPoints: a.maxPoints, criteria: a.criteria, comment: a.comment, sourceKey: a.sourceKey, at: date, by: 'accepted-auto' };
      }
      if (!b && i === 2) copy.grades.q2 = { version: 1, error: { message: 'Correction interrompue.', sourceKey: contexts[1].sourceKey, at: date } };
      if (!b && i === 3) { copy.grades.q1.automatic.score = 1.75; copy.grades.q1.automatic.criteria[1].points = .25; copy.grades.q1.automatic.sourceKey += ':ancienne-regle'; }
    }
    return batches;
  }, { exam, batches });
  const fixture = { format: 'copies-exam', version: 3, exam, document: { name: 'gabarit.pdf', bytes: template.toString('base64') }, batches: configured.map((batch, i) => ({ batch, document: { name: batch.sourceName, bytes: (i ? extra : scans).toString('base64') } })) };
  const file = path.join(temporary, 'fixture.json'); await fs.writeFile(file, JSON.stringify(fixture)); await importFile(file); await results(); await saved();
  assert.match(await page.locator('#resultsSummary').innerText(), /28 copie.*26 complète/); assert.equal(await page.locator('#resultsRows tr').count(), 20);
  assert.equal(await row(1).locator('.result-total').innerText(), '4,5'); assert.equal(await row(2).locator('.result-total').innerText(), '0'); assert.equal(await row(3).locator('.result-total').innerText(), '—'); assert.equal(await row(4).locator('.result-score').first().innerText(), '—');
  checked('28 copies sur deux lots : totaux décimaux et zéro, priorité aux notes manuelles, signalements GPT non bloquants et notes périmées exclues');
  await page.locator('#statisticsTab').click(); await idle();
  assert.equal(await page.locator('[data-exam-step]').last().getAttribute('id'), 'statisticsTab');
  assert.equal(await page.locator('#resultsView').isHidden(), true);
  assert.match(await page.locator('#statisticsSummary').innerText(), /2 question.*28 copie/);
  const questionRows = () => page.locator('#statisticsRows > .statistics-question');
  assert.deepEqual(await questionRows().locator('.statistics-percent').allTextContents(), ['94 %', '96 %']);
  assert.equal(await page.locator('#statisticsView .statistics-count,#statisticsView .statistics-explanation').count(), 0);
  await questionRows().first().locator('td').nth(1).click();
  assert.equal(await questionRows().first().locator('button').getAttribute('aria-expanded'), 'true');
  const criteria = page.locator('#statisticsRows > .statistics-detail').first();
  assert.equal(await criteria.isVisible(), true);
  assert.deepEqual(await criteria.locator('.statistics-percent').allTextContents(), ['96 %', '89 %']);
  assert.equal(await criteria.locator('caption').textContent(), exam.questions[0].statement);
  assert.equal(await page.locator('#statisticsView .statistics-count').count(), 0);
  const sortStats = key => page.locator(`#statisticsView th[data-sort-key="${key}"] button`);
  await sortStats('title').click(); assert.match(await questionRows().first().innerText(), /Bilan/);
  await sortStats('title').click(); assert.match(await questionRows().first().innerText(), /Diagramme/);
  assert.equal(await questionRows().first().locator('button').getAttribute('aria-expanded'), 'true');
  await questionRows().first().locator('button').focus(); await page.keyboard.press('Enter'); assert.equal(await criteria.isHidden(), true);
  await page.keyboard.press('Space'); assert.equal(await criteria.isVisible(), true);
  await sortStats('percentage').click(); assert.match(await questionRows().first().innerText(), /Diagramme/);
  await sortStats('percentage').click(); assert.match(await questionRows().first().innerText(), /Bilan/);
  assert.equal(await page.locator('#statisticsView th[data-sort-key="percentage"]').getAttribute('aria-sort'), 'descending');
  await page.evaluate(() => scrollTo(0, 0)); await page.screenshot({ path: path.join(output, 'statistics-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 950 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  assert.equal(await page.locator('#statisticsTable').evaluate(table => table.scrollWidth <= table.clientWidth), true);
  await page.setViewportSize({ width: 390, height: 1600 });
  await page.screenshot({ path: path.join(output, 'statistics-mobile.png'), fullPage: true });
  await page.setViewportSize({ width: 1600, height: 1100 }); await saved(); await page.reload(); await idle();
  assert.equal(await page.locator('#statisticsView').isVisible(), true);
  assert.deepEqual(await questionRows().locator('.statistics-percent').allTextContents(), ['94 %', '96 %']);
  await results();
  checked('Phase Statistiques : pourcentages entiers, sans effectifs ni texte explicatif, énoncé dans le détail, tous les lots, priorité manuelle, critères, tri, clavier, mobile et restauration de la phase');
  const first = await csv('initial.csv'), exported = records(first.rows); assert.deepEqual([...first.bytes.subarray(0, 3)], [239, 187, 191]); assert.equal(first.rows.length, 29); assert.ok(first.rows.every(r => r.length === first.rows[0].length));
  assert.equal(exported[0].Nom, 'Le; "Roux"'); assert.equal(exported[0]['Prénom'], 'Zoé'); assert.equal(exported[0]['Prénom détecté'], 'Zoe'); assert.equal(exported[0]['Note totale'], '4,5'); assert.equal(exported[0]['Q1 — Justification'], 'Décision manuelle; "axes".\nJustification détaillée.');
  assert.equal(exported[1].Nom, '\'=HYPERLINK("test")'); assert.equal(exported[1]['Q1 — Justification'], "'=1+1"); assert.equal(exported[1]['Q2 — Justification'], "'@SUM(1;2)");
  assert.equal(exported[2].Nom, ''); assert.equal(exported[2]['Nom détecté'], 'Durand'); assert.equal(exported[2]['Note totale'], ''); assert.equal(exported[2]['Q2 — Bilan — Note'], ''); assert.equal(exported[3]['Q1 — Diagramme — Note'], ''); assert.equal(exported[3]['Q1 — Justification'], ''); assert.equal(exported[3]['Q1 — État'], 'À revoir');
  assert.equal(exported[24].Nom, 'Mononyme'); assert.equal(exported[24]['Prénom'], '');
  assert.equal(exported[0]['Q1 — État'], 'Manuelle'); assert.equal(exported[0]['Q2 — État'], 'Validée'); assert.equal(exported[1]['Q1 — État'], 'GPT');
  assert.equal(exported[0].Signalements, '');
  checked('Résultats et CSV : distinction entre note GPT, note validée et note manuelle ; signalement déjà validé non réaffiché');
  checked('CSV UTF-8 BOM : toutes les pages exportées, accents et champs multilignes conservés, formules neutralisées, notes manquantes vides');
  assert.deepEqual(await page.locator('#resultsHead th button > span:first-child').allTextContents(), ['Copie', 'Étudiant', 'Total', 'Q1 / 2', 'Q2 / 3', 'État']);
  const sortBy = index => page.locator('#resultsHead th').nth(index).locator('button').click();
  const firstCopy = () => page.locator('#resultsRows tr').first().getAttribute('data-copy-number');
  await sortBy(2); assert.equal(await firstCopy(), '2'); assert.equal(await page.locator('#resultsHead th').nth(2).getAttribute('aria-sort'), 'ascending');
  await page.locator('#resultsNext').click(); assert.deepEqual((await page.locator('#resultsRows tr').evaluateAll(rows => rows.map(row => row.dataset.copyNumber))).slice(-2), ['3', '4']);
  await sortBy(2); assert.equal(await firstCopy(), '5'); assert.equal(await page.locator('#resultsHead th').nth(2).getAttribute('aria-sort'), 'descending');
  await page.locator('#resultsNext').click(); assert.deepEqual((await page.locator('#resultsRows tr').evaluateAll(rows => rows.map(row => row.dataset.copyNumber))).slice(-2), ['3', '4']);
  await sortBy(1); assert.equal(await firstCopy(), '2'); await sortBy(1); assert.equal(await firstCopy(), '28');
  await sortBy(3); assert.equal(await firstCopy(), '2'); await sortBy(3); assert.equal(await firstCopy(), '5');
  await sortBy(5); assert.equal(await firstCopy(), '3'); await sortBy(5); assert.equal(await firstCopy(), '1');
  await sortBy(0); assert.equal(await firstCopy(), '1');
  checked('Colonnes sans Lot et Total après Étudiant ; tris numériques et alphabétiques dans les deux sens avant pagination, notes absentes en dernier et indicateurs accessibles');
  const lotB = await page.locator('#resultsBatch option').nth(2).getAttribute('value'); await page.locator('#resultsBatch').selectOption(lotB); const selected = await csv('lot-b.csv'); assert.equal(selected.rows.length, 29); assert.deepEqual(selected.rows, first.rows);
  await page.locator('#resultsNext').click(); assert.equal(await page.locator('#resultsRows tr').count(), 4); assert.equal(await row(25).locator('.result-student').innerText(), 'Mononyme'); await page.locator('#resultsBatch').selectOption(''); await page.locator('#resultsState').selectOption('incomplete'); assert.equal(await page.locator('#resultsRows tr').count(), 2);
  await page.locator('#resultsSearch').fill('Émilie'); assert.equal(await page.locator('#resultsRows tr').count(), 1); const searched = await csv('emilie.csv'); assert.equal(searched.rows.length, 29); assert.deepEqual(searched.rows, first.rows);
  await page.locator('#resultsSearch').fill(''); await page.locator('#resultsState').selectOption('all');
  checked('Filtres de lot, état et nom appliqués au tableau ; CSV contenant toujours toutes les copies de tous les lots');
  await row(3).locator('.result-student').click(); await idle(); await page.waitForFunction(() => document.querySelector('#identityRows .identity-row')?.dataset.loaded === 'true');
  const identityCard = page.locator('#identityRows .identity-row').nth(2); await identityCard.scrollIntoViewIfNeeded(); await identityCard.locator('.identity-name-input').fill('Émilie Durand'); await identityCard.locator('.identity-name-input').press('Enter'); await idle(); await results();
  await manualQuestion(3, 1, [true]); await manualQuestion(4, 0, [true, true]); await saved();
  assert.match(await page.locator('#resultsSummary').innerText(), /28 copie.*28 complète/);
  const completed = await csv('completed.csv'), completeRecords = records(completed.rows); assert.equal(completeRecords[2]['Note totale'], '4,5'); assert.equal(completeRecords[3]['Note totale'], '5');
  checked('Navigation vers la bonne copie et question ; corrections et attributions modifiées immédiatement reflétées dans les résultats');
  await page.locator('#statisticsTab').click(); await idle();
  assert.deepEqual(await questionRows().locator('.statistics-percent').allTextContents(), ['95 %', '96 %']);
  await results(); checked('Statistiques recalculées depuis les corrections modifiées');
  const stored = await backup('complete.json'); assert.equal(stored.bytes.toString('utf8').includes(fakeKey), false);
  await context.close(); await launch(path.join(temporary, 'profile')); await idle(); assert.match(await page.locator('#resultsSummary').innerText(), /28 copie.*28 complète/);
  const afterRestart = await csv('restart.csv'); assert.equal(afterRestart.bytes.toString('utf8'), completed.bytes.toString('utf8'));
  await library(); await importFile(stored.file); await results(); await saved(); const afterRestore = await csv('restored.csv'); assert.equal(afterRestore.bytes.toString('utf8'), completed.bytes.toString('utf8'));
  checked('Fermeture complète, relance et restauration JSON en nouvel examen : CSV identique, notes et PDF conservés, clé exclue');
  const retry = await page.evaluate(async () => {
    const id = document.getElementById('editorView').dataset.examId, stored = await ExamStore.readSavedMetadata(id), source = await ExamStore.getDocument(id), probe = { ...stored.exam, id: crypto.randomUUID(), title: 'Test source à réessayer' };
    const original = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) { if (this.name === 'documents') throw new DOMException('Quota test', 'QuotaExceededError'); return original.apply(this, args); };
    let failed = false; try { await ExamStore.save(probe, source); } catch { failed = true; }
    const pending = ExamStore.hasUnsaved(probe.id); IDBObjectStore.prototype.put = original;
    const beforeRetry = await ExamStore.readSavedMetadata(probe.id), atomic = !beforeRetry.exam && !await ExamStore.readSavedDocument(probe.id);
    await ExamStore.save({ ...probe, title: 'Sauvegarde relancée' }); const saved = await ExamStore.readSavedDocument(probe.id), same = await BatchPDF.hash(saved.bytes) === await BatchPDF.hash(source.bytes);
    const clean = !ExamStore.hasUnsaved(probe.id); await ExamStore.remove(probe.id); return { failed, pending, atomic, same, clean };
  });
  assert.deepEqual(retry, { failed: true, pending: true, atomic: true, same: true, clean: true });
  checked('Échec d’écriture du gabarit : transaction annulée sans écriture partielle, source conservée et réécrite à la sauvegarde suivante');
  await page.evaluate(() => { window.savedPut = IDBObjectStore.prototype.put; IDBObjectStore.prototype.put = function (...args) { if (this.name === 'batches') throw new DOMException('Quota test', 'QuotaExceededError'); return window.savedPut.apply(this, args); }; });
  await manualQuestion(1, 0, [true, true]); await page.waitForFunction(() => document.getElementById('saveStatus').dataset.state === 'memory'); const emergency = await csv('memory.csv'); assert.equal(records(emergency.rows)[0]['Note totale'], '5');
  const dialogPromise = page.waitForEvent('dialog'), navigation = page.goto('about:blank', { timeout: 3000 }).catch(() => null); const dialog = await dialogPromise; assert.equal(dialog.type(), 'beforeunload'); await dialog.dismiss(); await navigation;
  assert.equal(await page.locator('#resultsView').isVisible(), true);
  await page.evaluate(() => { IDBObjectStore.prototype.put = window.savedPut; }); await manualQuestion(1, 0, [true, true]); await idle(); await saved();
  await page.reload(); await idle(); assert.equal(await row(1).locator('.result-total').innerText(), '5');
  checked('Échec de sauvegarde : CSV de secours disponible, fermeture prévenue, relance des écritures puis restauration des dernières notes');
  const tampered = await backup('before-tamper.json');
  await page.evaluate(async () => {
    const id = document.getElementById('editorView').dataset.examId, batch = ExamStore.listBatches(id)[0], source = await ExamStore.readSavedDocument(batch.id, true);
    const db = await new Promise(resolve => { const r = indexedDB.open('copies-exams'); r.onsuccess = () => resolve(r.result); });
    await new Promise((resolve, reject) => { const tx = db.transaction('batchDocuments', 'readwrite'); tx.objectStore('batchDocuments').put({ ...source, bytes: new Uint8Array([1, 2, 3]) }, batch.id); tx.oncomplete = resolve; tx.onerror = reject; }); db.close();
  });
  // On a fresh browser session there is no healthy in-memory PDF to export.
  // Never label a JSON containing damaged source bytes as a valid backup.
  await page.reload(); await idle(); const damagedId = await page.locator('#editorView').getAttribute('data-exam-id'); await library(); await page.locator(`.exam-card[data-exam-id="${damagedId}"] .exam-export`).click(); await page.waitForFunction(() => !document.getElementById('libraryButton').disabled);
  assert.match(await page.locator('#notice').innerText(), /Export impossible.*différent de l’original/);
  await page.locator(`.exam-card[data-exam-id="${damagedId}"] .exam-card-open`).click(); await idle(); await results();
  const intactNotes = await csv('notes-with-damaged-pdf.csv'); assert.equal(records(intactNotes.rows)[0]['Note totale'], '5');
  await library(); await importFile(tampered.file); await results(); await saved();
  checked('PDF altéré détecté, export JSON endommagé refusé ; CSV des notes préservé et restauration d’une sauvegarde antérieure opérationnelle');
  const namedFixture = structuredClone(tampered.data), namedCopies = namedFixture.batches[0].batch.copies;
  namedCopies[0].identity.assignment.sourceKey += ':ancien-cadrage';
  namedCopies[1].identity.assignment.studentId = 'ancienne-liste';
  delete namedCopies[2].identity.assignment;
  namedCopies[3].identity.assignment.by = 'proposal'; namedCopies[3].identity.assignment.sourceKey += ':ancien-cadrage';
  namedFixture.batches[1].batch.copies[20].identity.assignment.sourceKey += ':ancien-cadrage';
  const namedFile = path.join(temporary, 'attributed-names.json'); await fs.writeFile(namedFile, JSON.stringify(namedFixture));
  await library(); await importFile(namedFile); await results(); await saved();
  const namesCSV = await csv('attributed-names.csv'), names = records(namesCSV.rows);
  assert.equal(names[0].Nom, 'Le; "Roux"'); assert.equal(names[0]['Prénom'], 'Zoé'); assert.equal(names[0]['Nom détecté'], 'Le Roux');
  assert.equal(names[1].Nom, '\'=HYPERLINK("test")'); assert.equal(names[1]['Prénom'], 'Alice');
  assert.equal(names[2].Nom, ''); assert.equal(names[2]['Prénom'], ''); assert.equal(names[2]['Nom détecté'], 'Durand');
  assert.equal(names[3].Nom, 'Martin'); assert.equal(names[3]['Prénom'], 'Noé');
  assert.equal(names[24].Nom, 'Mononyme'); assert.equal(names[24]['Prénom'], '');
  for (const index of [0, 1, 3, 24]) {
    assert.equal(names[index]['État de l’identité'], 'À revoir'); assert.equal(names[index]['État des résultats'], 'Incomplet');
    assert.match(names[index]['Points à compléter'], /Identité : à revoir/);
  }
  assert.equal(names[4]['État de l’identité'], 'Attribuée'); assert.equal(names[0]['Note totale'], '5');
  assert.equal(await row(1).locator('.result-student').innerText(), 'Zoé Le; "Roux"');
  await page.locator('#resultsSearch').fill('Le; "Roux"'); assert.equal(await page.locator('#resultsRows tr').count(), 1);
  const namedSearch = await csv('attributed-name-search.csv'); assert.equal(records(namedSearch.rows)[0].Nom, 'Le; "Roux"');
  await page.locator('#resultsSearch').fill(''); await page.reload(); await idle();
  assert.equal((await csv('attributed-names-reloaded.csv')).bytes.toString('utf8'), namesCSV.bytes.toString('utf8'));
  const namedBackup = await backup('attributed-names-backup.json');
  await library(); await importFile(namedBackup.file); await results(); await saved();
  assert.equal((await csv('attributed-names-restored.csv')).bytes.toString('utf8'), namesCSV.bytes.toString('utf8'));
  checked('Noms attribués conservés dans le CSV après changement de cadrage ou de liste, y compris les attributions automatiques et partielles ; statut À revoir préservé, recherche et restauration cohérentes, lecture OCR non promue en attribution');
  await page.evaluate(() => scrollTo(0, 0)); await page.screenshot({ path: path.join(output, 'results-desktop.png'), fullPage: true }); await page.setViewportSize({ width: 390, height: 950 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true); await page.screenshot({ path: path.join(output, 'results-mobile.png'), fullPage: true });
  checked('Tableau défilant et exports accessibles sur écran de 390 pixels sans débordement de la page');
  await context.close(); await launch(path.join(temporary, 'memory'), true); await importFile(tampered.file); await results();
  assert.match(await page.locator('#saveStatus').textContent(), /mémoire/); const fallback = await csv('fallback.csv'); assert.equal(records(fallback.rows)[0]['Note totale'], '5');
  const memoryBackup = await backup('fallback.json'); assert.equal(memoryBackup.data.batches.length, 2); assert.equal(memoryBackup.data.batches[0].document.bytes, scans.toString('base64'));
  checked('IndexedDB refusé : consultation, CSV et sauvegarde JSON complets en mémoire ; absence de faux statut enregistré');
  await library(); await page.locator('#createExamCard').click(); await page.locator('#newExamTitle').fill('Statistiques sans données'); await page.locator('#createExamSubmit').click(); await idle();
  await page.locator('#statisticsTab').click(); await idle();
  assert.equal(await page.locator('#statisticsEmpty').isVisible(), true);
  assert.equal(await page.locator('#statisticsTable').isHidden(), true);
  // Restore an independent exam with questions but no lots or grades.
  const noGrades = structuredClone(fixture); noGrades.exam.title = 'Questions sans correction'; noGrades.batches = [];
  noGrades.exam.questions[0].title = '<img src=x onerror=alert(1)>';
  noGrades.exam.questions[0].statement = '<img src=x onerror=alert(1)>\nTracer le diagramme.';
  noGrades.exam.questions[0].criteria[0].description = '<script>alert(1)</script>';
  const noGradesFile = path.join(temporary, 'no-grades.json'); await fs.writeFile(noGradesFile, JSON.stringify(noGrades));
  await library(); await importFile(noGradesFile); await page.locator('#statisticsTab').click(); await idle();
  assert.deepEqual(await questionRows().locator('.statistics-percent').allTextContents(), ['—', '—']);
  assert.match(await questionRows().first().innerText(), /<img src=x onerror=alert\(1\)>/);
  await questionRows().first().locator('button').click();
  assert.equal(await page.locator('#statisticsRows > .statistics-detail').first().locator('caption').textContent(), noGrades.exam.questions[0].statement);
  assert.equal(await page.locator('#statisticsView img,#statisticsView script').count(), 0);
  assert.match(await page.locator('#statisticsRows > .statistics-detail').first().innerText(), /<script>alert\(1\)<\/script>/);
  checked('Statistiques sans questions ou sans corrections : états vides explicites et titres/critères affichés comme texte');
  assert.deepEqual(errors, []); assert.deepEqual(requests, []);
  checked('Aucun appel HTTP pendant la consultation et les exports');
}
main().then(async () => { await context?.close(); await fs.writeFile(path.join(output, 'results-verification.json'), JSON.stringify(report, null, 2)); await fs.rm(path.join(output, 'results-failure.png'), { force: true }); await fs.rm(temporary, { recursive: true, force: true }); console.log('Vérification étape 6 terminée.'); }).catch(async error => { console.error(error); if (page) { console.error('État:', await page.locator('#notice').innerText().catch(() => ''), await page.locator('#resultsNotice').innerText().catch(() => '')); await page.screenshot({ path: path.join(output, 'results-failure.png'), fullPage: true }).catch(() => {}); } await context?.close(); if (temporary) await fs.rm(temporary, { recursive: true, force: true }); process.exitCode = 1; });
