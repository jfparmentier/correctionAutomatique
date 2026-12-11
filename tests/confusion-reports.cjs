/* Real file:// UI and PDF workflow; all student data and API replies are fictitious. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const { downloadExamBackup } = require('./exam-backup.cjs');
const root = path.resolve(__dirname, '..'), output = path.join(__dirname, 'artifacts');
const key = 'sk-confusion-fixture-not-a-key', requests = [], unexpected = [], errors = [];
let context, page, temporary, failAnalysis = true, failSynthesis = true, holdNext = false, heldRoute, probeConcurrency = false;
const heldAnalyses = [];
const idle = () => page.waitForFunction(() => !document.getElementById('libraryButton').disabled);
const panel = () => page.locator('.confusion-report').first();
const action = name => panel().locator(`[data-confusion-action="${name}"]`);
async function openQuestion(index = 0) {
  const row = page.locator('.statistics-question').nth(index);
  if (await row.locator('button').getAttribute('aria-expanded') !== 'true') await row.click();
  await page.waitForFunction(index => !!document.querySelectorAll('.confusion-report')[index]?.querySelector('[data-confusion-action]'), index);
}
const reply = value => ({ status: 'completed', output: [{ type: 'message', content: [{ type: 'output_text', text: JSON.stringify(value) }] }] });
const observed = (summary, criterion = 1) => ({ summary, evidence: 'La réponse écrite indique une vitesse nulle.', criteria: [criterion] });
async function routeAPI(route) {
  const body = route.request().postDataJSON(); requests.push(body);
  assert.equal(body.store, false); assert.equal(body.model, 'gpt-test'); assert.equal(body.text.format.strict, true);
  assert.doesNotMatch(JSON.stringify(body), /ETUDIANT_SECRET|NOM_FICHIER_SECRET|sk-confusion|COMMENTAIRE_AUTO_NON_RETENU/);
  if (probeConcurrency && body.text.format.name === 'analyse_erreurs_question') { heldAnalyses.push(route); return; }
  if (holdNext) { holdNext = false; heldRoute = route; return; }
  let value;
  if (body.text.format.name === 'analyse_erreurs_question') {
    assert.deepEqual(body.input[0].content.map(c => c.type), ['input_text', 'input_image']);
    assert.match(body.input[0].content[1].image_url, /^data:image\/png;base64,/);
    const data = JSON.parse(body.input[0].content[0].text);
    if (data.commentaire_retenu.startsWith('ENSEIGNANT')) { assert.equal(data.note_retenue, 1); assert.equal(data.criteres_retenus[0].points, 0); value = { status: 'errors', note: '', errors: [observed('Confond vitesse et accélération.')] }; }
    else if (data.commentaire_retenu === 'DOUBLE') {
      if (failAnalysis) { failAnalysis = false; await route.fulfill({ status: 429, contentType: 'application/json', body: '{}' }); return; }
      value = { status: 'errors', note: '', errors: [observed('Confond vitesse et accélération.'), observed('Omet l’unité du résultat.', 2)] };
    } else if (data.commentaire_retenu === 'BLANCHE') value = { status: 'blank', note: 'La zone de réponse est vide.', errors: [] };
    else if (data.commentaire_retenu === 'ILLISIBLE') value = { status: 'unreadable', note: 'Les éléments écrits ne sont pas déchiffrables.', errors: [] };
    else value = { status: 'errors', note: '', errors: [observed('Confond vitesse et accélération.')] };
  } else if (body.text.format.name === 'controle_categories_question') {
    value = { needsRevision: false, reviewAnswerIds: [], note: '' };
  } else {
    assert.equal(body.text.format.name, 'categories_erreurs_question');
    assert.deepEqual(body.input[0].content.map(c => c.type), ['input_text']);
    const data = JSON.parse(body.input[0].content[0].text);
    assert.ok(data.erreurs.every(e => Number.isInteger(e.id) && Number.isInteger(e.answerId)));
    assert.doesNotMatch(JSON.stringify(data), /r_[a-f0-9]{64}/);
    value = { categories: [{ id: 'vitesse', title: 'Confusion entre vitesse et accélération', description: 'Une accélération nulle est assimilée à une vitesse nulle, alors qu’elle indique une vitesse constante.' }], assignments: data.erreurs.map((e, i) => ({ errorId: e.id, categoryIds: e.criteria.includes(2) ? ['vitesse', 'unite'] : ['vitesse'] })) };
    if (value.assignments.some(a => a.categoryIds.includes('unite'))) value.categories.push({ id: 'unite', title: 'Unité absente', description: 'Le résultat est donné sans préciser son unité.' });
    if (failSynthesis) { failSynthesis = false; value.assignments.pop(); }
  }
  await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(reply(value)) });
}
async function main() {
  temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'copies-confusion-')); await fs.mkdir(output, { recursive: true });
  context = await chromium.launchPersistentContext(path.join(temporary, 'profile'), { channel: 'chrome', headless: true, viewport: { width: 1440, height: 1100 }, acceptDownloads: true });
  await context.addInitScript(key => { const config = { apiKey: key, models: { analysis: 'gpt-test' }, gradingConcurrency: 1 }; Object.defineProperty(window, 'COPIES_CONFIG', { get: () => config, set: () => {} }); }, key);
  await context.route('https://api.openai.com/v1/responses', routeAPI);
  await context.route(/https?:\/\/(?!api\.openai\.com\/v1\/responses)/, route => { unexpected.push(route.request().url()); return route.abort(); });
  page = context.pages()[0]; page.on('pageerror', error => errors.push(error.message));
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href); await idle();
  const fixture = await page.evaluate(async () => {
    const exam = { version: 2, id: 'exam', title: 'Mécanique - Confusions', createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), page: 1, fit: true, zoom: 1,
      template: { name: 'gabarit.pdf', pageCount: 1 }, nameRegion: { page: 1, x: .1, y: .02, w: .6, h: .06 }, questions: [
        { id: 'q1', title: 'Vitesse et accélération', statement: 'Un mobile a une accélération nulle. Que peut-on dire de sa vitesse ? Justifiez et précisez l’unité.', expectedAnswer: 'Sa vitesse est constante, pas nécessairement nulle. Elle s’exprime en m/s.', maxPoints: 2, region: { page: 1, x: .1, y: .18, w: .8, h: .28 }, criteria: [{ id: 'c1', description: 'Distinguer vitesse constante et vitesse nulle.', points: 1 }, { id: 'c2', description: 'Préciser l’unité m/s.', points: 1 }] },
        { id: 'q2', title: 'Toutes les réponses correctes', statement: 'Écrire la relation de la dynamique.', expectedAnswer: 'La somme des forces est égale à m a.', maxPoints: 1, region: { page: 1, x: .1, y: .55, w: .8, h: .25 }, criteria: [{ id: 'c3', description: 'Donner la relation.', points: 1 }] }
      ], roster: [] };
    const template = await PDFLib.PDFDocument.create(); template.addPage([595, 842]); const templateBytes = await template.save();
    const scan = await PDFLib.PDFDocument.create();
    for (let i = 0; i < 8; i++) {
      const p = scan.addPage([595, 842]);
      p.drawText('ETUDIANT_SECRET', { x: 65, y: 800, size: 12 });
      if (i !== 3) { p.drawText('La vitesse est nulle car a = 0.', { x: 75, y: 645, size: 17 }); p.drawText(i === 0 ? 'v = 0 m/s' : 'v = 0', { x: 75, y: 610, size: 17 }); }
      p.drawText('Somme des forces = m a', { x: 75, y: 350, size: 15 });
    }
    const scanBytes = await scan.save(), at = new Date().toISOString();
    const batch = { id: 'batch', examId: exam.id, title: 'Lot anonyme', sourceName: 'NOM_FICHIER_SECRET.pdf', hash: await BatchPDF.hash(scanBytes), pageCount: 8, pagesPerCopy: 1, createdAt: at, updatedAt: at, excludedPages: [], adjustments: {}, copies: Array.from({ length: 8 }, (_, i) => ({ id: `copy${i}`, pages: [i + 1], grades: {} })), reviewedAt: at, layoutKey: BatchCore.layoutKey(exam) };
    for (const [i, copy] of batch.copies.entries()) for (const q of exam.questions) {
      const ctx = GradingCore.context(exam, batch, copy, q, await GradingCore.questionKey(q));
      const score = q.id === 'q2' || i === 2 ? q.maxPoints : 0;
      const automatic = { score, maxPoints: q.maxPoints, criteria: q.criteria.map((c, n) => ({ number: n + 1, points: score ? c.points : 0 })), comment: ['COMMENTAIRE_AUTO_NON_RETENU', 'DOUBLE', 'PARFAITE', 'BLANCHE', 'ILLISIBLE', 'AJOUTEE', 'ANCIENNE', 'HISTORIQUE'][i], needsReview: false, reviewReason: '', sourceKey: ctx.sourceKey, model: 'gpt-test', at };
      copy.grades[q.id] = { version: 1, automatic };
      if (q.id === 'q1') {
        if (i === 0) copy.grades[q.id].manual = { score: 1, maxPoints: 2, criteria: [{ number: 1, points: 0 }, { number: 2, points: 1 }], comment: 'ENSEIGNANT : vitesse et accélération confondues.', by: 'manual', sourceKey: ctx.sourceKey, at };
        if (i === 5) delete copy.grades[q.id];
        if (i === 6) automatic.sourceKey += ':stale';
        if (i === 7) { const previous = JSON.parse(ctx.sourceKey); previous[7] = 'ancien-bareme'; copy.grades[q.id] = { version: 1, manual: { score: 0, maxPoints: 2, criteria: [{ number: 1, points: 0 }, { number: 2, points: 0 }], comment: 'HISTORIQUE', by: 'manual', sourceKey: JSON.stringify(previous), at } }; }
      }
    }
    const b64 = bytes => { let value = ''; for (const n of bytes) value += String.fromCharCode(n); return btoa(value); };
    return { format: 'copies-exam', version: 3, exam, document: { name: 'gabarit.pdf', bytes: b64(templateBytes) }, batches: [{ batch, document: { name: 'NOM_FICHIER_SECRET.pdf', bytes: b64(scanBytes) } }] };
  });
  const input = path.join(temporary, 'fixture.json'); await fs.writeFile(input, JSON.stringify(fixture));
  await page.locator('#backupInput').setInputFiles(input); await idle(); await page.locator('#statisticsTab').click(); await idle(); await openQuestion();
  assert.match(await panel().innerText(), /5 copie.*corrigée.*4 réponse/); assert.match(await panel().innerText(), /2 copie.*sans correction/); assert.match(await panel().innerText(), /1 correction.*écartée/); assert.equal(requests.length, 0);
  await action('generate').click(); await idle(); assert.match(await panel().innerText(), /Quota/);
  const saved = () => page.evaluate(async () => (await ExamStore.readSavedMetadata(document.getElementById('editorView').dataset.examId)).exam.questions[0].confusionReport);
  assert.equal(Object.keys((await saved()).analyses).length, 1); assert.equal(requests.length, 2);
  await page.reload(); await idle(); await openQuestion(); assert.match(await panel().innerText(), /1 \/ 4 analyse/);
  await action('generate').click(); await idle(); assert.match(await panel().innerText(), /chaque erreur/);
  assert.equal(Object.keys((await saved()).analyses).length, 4); assert.equal(requests.length, 6);
  await action('generate').click(); await idle(); assert.equal(requests.length, 8); assert.equal(await action('download').count(), 1);
  assert.equal(await panel().locator('.confusion-category,.confusion-example,img,.confusion-frequency-note').count(), 0);
  assert.doesNotMatch(await panel().innerText(), /Confusion entre vitesse et accélération|Unité absente/);
  assert.equal(requests.filter(r => r.text.format.name === 'analyse_erreurs_question' && JSON.parse(r.input[0].content[0].text).commentaire_retenu.startsWith('ENSEIGNANT')).length, 1);
  console.log('OK Génération à la demande, priorité à l’enseignant, échecs quota et synthèse invalide, sauvegarde immédiate et reprise après rechargement sans répéter les analyses réussies.');
  await page.screenshot({ path: path.join(output, 'confusion-desktop.png'), fullPage: true });
  const pending = page.waitForEvent('download'); await action('download').click(); const download = await pending; await idle();
  assert.match(download.suggestedFilename(), /_confusion\.pdf$/); const pdfPath = path.join(output, 'confusion-report.pdf'); await download.saveAs(pdfPath); assert.equal(requests.length, 8);
  const pdf = await page.evaluate(async b64 => {
    const source = await BatchPDF.open({ bytes: Uint8Array.from(atob(b64), c => c.charCodeAt(0)) });
    try { const values = []; for (let i = 1; i <= source.numPages; i++) { const page = await source.getPage(i), content = await page.getTextContent(); values.push(content.items.map(item => item.str).join('\n')); } return values; }
    finally { await source.destroy(); }
  }, (await fs.readFile(pdfPath)).toString('base64'));
  assert.ok(pdf.length >= 4); assert.match(pdf.join('\n'), /2 \/ 4 réponses analysées \(50 %\)/); assert.match(pdf.join('\n'), /2 \/ 5 copies corrigées \(40 %\)/); assert.match(pdf.join('\n'), /Exemple - copie 1/); assert.match(pdf.join('\n'), /Réponses blanches/); assert.doesNotMatch(pdf.join('\n'), /ETUDIANT_SECRET|NOM_FICHIER_SECRET|sk-confusion/);
  console.log('OK Catégories et extraits absents de l’interface ; véritables recadrages, fréquences et descriptions conservés dans le PDF, sans nouvel appel GPT.');
  const policy = await page.evaluate(async () => {
    const exam = (await ExamStore.readSavedMetadata(document.getElementById('editorView').dataset.examId)).exam, question = exam.questions[0];
    const items = Array.from({ length: 41 }, (_, i) => ({ id: `r_${i.toString(16).padStart(64, '0')}`, sourceKey: (i + 1).toString(16).padStart(64, '0'), number: i + 1, grade: { score: 0 } }));
    const cache = ConfusionCore.restore();
    for (const [i, item] of items.entries()) cache.analyses[item.id] = { sourceKey: item.sourceKey, result: i === 40 ? { status: 'blank', note: 'Blanche.', errors: [] } : { status: 'errors', note: '', errors: [{ summary: 'Erreur observée.', evidence: 'Élément visible.', criteria: [1] }] }, at: new Date().toISOString(), model: 'test' };
    const data = { question, items, graded: 141, ungraded: 0, incompatible: 0, excluded: [], sourceKey: 'a'.repeat(64) };
    cache.synthesis = { sourceKey: data.sourceKey, at: new Date().toISOString(), model: 'test', result: { categories: [{ id: 'R', title: 'RARE_SEPT', description: 'Sept copies.' }, { id: 'C', title: 'FREQUENTE_HUIT', description: 'Huit copies.' }, { id: 'O', title: 'FREQUENTE_RESTE', description: 'Autres copies.' }], assignments: items.slice(0, 40).map((item, i) => ({ errorId: `${item.id}:1`, categoryIds: [i < 7 ? 'R' : i < 15 ? 'C' : 'O'] })) } };
    const canvas = document.createElement('canvas'); canvas.width = 300; canvas.height = 70; canvas.getContext('2d').fillText('Exemple fictif', 20, 35); const image = canvas.toDataURL('image/png');
    const loaded = [], generated = await ConfusionPDF.create({ exam, data, cache, loadImage: async item => { loaded.push(item.number); return image; } });
    const read = async bytes => { const pdf = await BatchPDF.open({ bytes }); try { let text = ''; for (let i = 1; i <= pdf.numPages; i++) text += (await (await pdf.getPage(i)).getTextContent()).items.map(item => item.str).join('\n') + '\n'; return text; } finally { await pdf.destroy(); } };
    const text = await read(generated.bytes), exact = await ConfusionPDF.create({ exam, data: { ...data, graded: 140 }, cache, loadImage: async () => image });
    return { text, exact: await read(exact.bytes), loaded, bytes: Array.from(generated.bytes) };
  });
  assert.doesNotMatch(policy.text, /RARE_SEPT|Réponses blanches/);
  assert.match(policy.text, /FREQUENTE_HUIT/); assert.match(policy.text, /8 \/ 41 réponses analysées \(20 %\)/); assert.match(policy.text, /8 \/ 141 copies corrigées \(6 %\)/);
  assert.doesNotMatch(policy.text, /\d+,\d+\s*%/); assert.ok(policy.loaded.every(number => number > 7)); assert.match(policy.exact, /RARE_SEPT/);
  await fs.writeFile(path.join(output, 'confusion-pdf-policy.pdf'), Buffer.from(policy.bytes));
  console.log('OK PDF : 7/141 exclu même s’il s’arrondit à 5 %, 7/140 inclus exactement au seuil, pourcentages entiers et aucun extrait chargé pour les erreurs masquées.');
  const backupDownload = await downloadExamBackup(page), backupPath = path.join(temporary, 'backup.json'); await backupDownload.saveAs(backupPath);
  const backup = JSON.parse(await fs.readFile(backupPath, 'utf8')); assert.ok(backup.exam.questions[0].confusionReport.synthesis); assert.doesNotMatch(JSON.stringify(backup.exam.questions[0].confusionReport), /sk-confusion/);
  await page.locator('#libraryButton').click(); await idle(); await page.locator('#backupInput').setInputFiles(backupPath); await idle();
  await page.locator('#statisticsTab').click(); await idle(); await openQuestion(); assert.equal(await action('download').count(), 1); assert.equal(requests.length, 8);
  console.log('OK Sauvegarde JSON et restauration dans un nouvel examen : rapport et analyses immédiatement réutilisables malgré les nouveaux identifiants.');
  await page.locator('#resultsTab').click(); await idle();
  await page.evaluate(async () => {
    const id = document.getElementById('editorView').dataset.examId, batch = ExamStore.listBatches(id)[0];
    const exam = (await ExamStore.readSavedMetadata(id)).exam, q = exam.questions[0];
    batch.copies[0].grades[q.id].manual.comment += ' Retouche.';
    const copy = batch.copies[5], ctx = GradingCore.context(exam, batch, copy, q, await GradingCore.questionKey(q));
    copy.grades[q.id] = { version: 1, automatic: { score: 0, maxPoints: 2, criteria: [{ number: 1, points: 0 }, { number: 2, points: 0 }], comment: 'AJOUTEE', needsReview: false, reviewReason: '', sourceKey: ctx.sourceKey, at: new Date().toISOString(), model: 'gpt-test' } };
    await ExamStore.saveBatch(batch);
  });
  await page.locator('#statisticsTab').click(); await idle(); await openQuestion(); assert.match(await panel().innerText(), /périmé/); assert.equal(await action('download').count(), 0);
  holdNext = true; await action('generate').click(); await page.waitForFunction(() => document.querySelector('[data-confusion-action="cancel"]') !== null);
  for (let i = 0; i < 50 && !heldRoute; i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.ok(heldRoute); await action('cancel').click(); await heldRoute.abort().catch(() => {}); heldRoute = null; await idle();
  assert.match(await panel().innerText(), /arrêtée/); assert.equal(Object.keys((await saved()).analyses).length, 4);
  await action('generate').click(); await idle(); assert.equal(await action('download').count(), 1);
  assert.equal(requests.length, 13); assert.equal(await panel().locator('.confusion-category,.confusion-example').count(), 0);
  console.log('OK Modification d’un commentaire et nouvelle réponse corrigée : rapport périmé, arrêt effectif et recalcul des seules analyses concernées.');
  await page.locator('.statistics-question').nth(1).click();
  await page.evaluate(() => { const save = ExamStore.save.bind(ExamStore); let fail = true; ExamStore.save = async (...args) => { if (fail) { fail = false; throw new Error('Échec simulé'); } return save(...args); }; });
  const perfect = page.locator('.confusion-report').nth(1); await perfect.locator('[data-confusion-action="generate"]').click(); await idle();
  assert.match(await perfect.innerText(), /disponible en mémoire/); assert.match(await perfect.innerText(), /enregistrement local a échoué/);
  await perfect.locator('[data-confusion-action="save"]').click(); await idle();
  assert.equal(await perfect.locator('[data-confusion-action="save"]').count(), 0);
  assert.match(await perfect.innerText(), /0 réponse.*sans note maximale/); assert.equal(await perfect.locator('[data-confusion-action="download"]').count(), 1); assert.equal(requests.length, 13);
  await page.setViewportSize({ width: 600, height: 1100 });
  assert.equal(await page.locator('#statisticsTable').evaluate(n => n.scrollWidth <= n.clientWidth), true);
  await page.screenshot({ path: path.join(output, 'confusion-mobile.png'), fullPage: true });
  const analysisCount = requests.filter(r => r.text.format.name === 'analyse_erreurs_question').length;
  await action('refine').click(); await idle(); assert.equal(requests.length, 15);
  assert.equal(requests.filter(r => r.text.format.name === 'analyse_erreurs_question').length, analysisCount);
  await panel().locator('.confusion-exclusions summary').click();
  assert.match(await panel().locator('.confusion-exclusions').innerText(), /Copie 8.*0 \/ 2/);
  assert.match(await panel().locator('.confusion-exclusions').innerText(), /ancienne version/);
  await action('open').click(); await idle(); assert.equal(await page.locator('#gradingView').isVisible(), true);
  console.log('OK Catégories revues sans liste dans l’interface, sans relire les copies et avec accès aux corrections écartées.');
  await page.locator('#settingsButton').click(); await page.locator('#gradingConcurrency').fill('3'); await page.locator('#settingsForm button[type="submit"]').click();
  await page.locator('#settingsDialog').waitFor({ state: 'hidden' });
  assert.equal(await page.evaluate(() => ExamStore.getSetting('gradingConcurrency')), 3);
  await page.locator('#resultsTab').click(); await idle();
  await page.evaluate(async () => {
    const id = document.getElementById('editorView').dataset.examId, batch = ExamStore.listBatches(id)[0], exam = (await ExamStore.readSavedMetadata(id)).exam, q = exam.questions[1];
    for (const copy of batch.copies) { const result = copy.grades[q.id].automatic; result.score = 0; result.criteria.forEach(c => c.points = 0); result.comment = 'PARALLELE'; }
    await ExamStore.saveBatch(batch);
  });
  await page.reload(); await idle(); await page.locator('#statisticsTab').click(); await idle(); await page.locator('.statistics-question').nth(1).click();
  const parallel = page.locator('.confusion-report'); await parallel.locator('[data-confusion-action="generate"]').waitFor();
  probeConcurrency = true; await parallel.locator('[data-confusion-action="generate"]').click();
  for (let i = 0; i < 200 && heldAnalyses.length < 3; i++) await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(heldAnalyses.length, 3); await new Promise(resolve => setTimeout(resolve, 100)); assert.equal(heldAnalyses.length, 3);
  let answered = 0;
  for (let i = 0; i < 500 && answered < 8; i++) {
    const pending = heldAnalyses.slice(answered); answered = heldAnalyses.length;
    await Promise.all(pending.map(route => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(reply({ status: 'errors', note: '', errors: [observed('Relation incorrecte.')] })) })));
    await new Promise(resolve => setTimeout(resolve, 20));
  }
  assert.equal(answered, 8); await idle(); probeConcurrency = false;
  assert.equal(await parallel.locator('[data-confusion-action="download"]').count(), 1);
  console.log('OK Valeur utilisateur 3 enregistrée dans Réglages, retrouvée après rechargement et effectivement utilisée pour limiter les appels du rapport.');
  assert.deepEqual(errors, []); assert.deepEqual(unexpected, []);
  console.log('OK Échec de sauvegarde explicite et nouvelle tentative ; question entièrement réussie sans appel GPT, affichage mobile, absence d’erreurs JavaScript et de requêtes externes inattendues.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => { if (context) await context.close(); if (temporary) await fs.rm(temporary, { recursive: true, force: true }); });
