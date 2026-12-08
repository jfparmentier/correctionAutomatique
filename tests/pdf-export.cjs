/* Genuine file:// PDF export workflow, fictitious identities/grades, no API. */
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '..'), output = path.join(__dirname, 'artifacts');
const fakeKey = 'sk-pdf-fixture-not-a-real-key', errors = [], requests = [], checks = [];
let context, page, temporary;
const checked = text => { checks.push(text); console.log('OK', text); };
const simplifiedAnnotations = pages => {
  for (const page of pages) assert.doesNotMatch(page.text, /(?:^|\n)CORRECTION(?:\n|$)|(?:^|\n)Copie \d+(?:\n|$)|Copies · PDF annoté|Total :|Total incomplet/);
};
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
async function idle() { await page.waitForFunction(() => !document.getElementById('resultsTab').disabled); }
async function downloadPDF(name) {
  const pending = page.waitForEvent('download'); await page.locator('#exportAnnotatedPDF').click(); const item = await pending;
  assert.match(item.suggestedFilename(), /_copies_annotees\.pdf$/); const file = path.join(output, name); await item.saveAs(file); await idle();
  assert.match(await page.locator('#pdfExportStatus').innerText(), /PDF exporté/); return fs.readFile(file);
}
async function inspect(bytes) {
  return page.evaluate(async data => {
    const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0)), pdf = await BatchPDF.open({ bytes });
    try { const pages = []; for (let i = 1; i <= pdf.numPages; i++) { const p = await pdf.getPage(i), viewport = p.getViewport({ scale: 1 }), text = await p.getTextContent(); pages.push({ text: text.items.map(t => t.str).join('\n'), width: viewport.width, height: viewport.height }); } return pages; }
    finally { await pdf.destroy(); }
  }, bytes.toString('base64'));
}
async function compare(source, result) {
  return page.evaluate(async ({ source, result }) => {
    const open = b64 => BatchPDF.open({ bytes: Uint8Array.from(atob(b64), c => c.charCodeAt(0)) });
    const a = await open(source), b = await open(result); const comparisons = [];
    const render = async (pdf, i) => { const p = await pdf.getPage(i), v = p.getViewport({ scale: 1 }), c = document.createElement('canvas'); c.width = Math.ceil(v.width); c.height = Math.ceil(v.height); await p.render({ canvasContext: c.getContext('2d'), viewport: v }).promise; return c; };
    try {
      for (let i = 1; i <= a.numPages; i++) {
        const ac = await render(a, i), bc = await render(b, i), x = ac.getContext('2d').getImageData(0, 0, ac.width, ac.height).data, y = bc.getContext('2d').getImageData(0, 0, ac.width, ac.height).data;
        let changed = 0, total = 0; for (let n = 0; n < x.length; n += 4) { for (let j = 0; j < 3; j++) total += Math.abs(x[n + j] - y[n + j]); if (Math.max(...[0, 1, 2].map(j => Math.abs(x[n + j] - y[n + j]))) > 8) changed++; }
        comparisons.push({ page: i, changed: changed / (ac.width * ac.height), mean: total / (ac.width * ac.height * 3) });
      } return comparisons;
    } finally { await a.destroy(); await b.destroy(); }
  }, { source: source.toString('base64'), result: result.toString('base64') });
}
async function main() {
  temporary = await fs.mkdtemp(path.join(os.tmpdir(), 'copies-pdf-')); await fs.mkdir(output, { recursive: true });
  context = await chromium.launchPersistentContext(path.join(temporary, 'profile'), { channel: 'chrome', headless: true, viewport: { width: 1600, height: 1100 }, acceptDownloads: true });
  await context.addInitScript(key => { const cfg = { apiKey: key, models: { recognition: 'gpt-test', analysis: 'gpt-test' } }; Object.defineProperty(window, 'COPIES_CONFIG', { get: () => cfg, set: () => {} }); }, fakeKey);
  await context.route(/^https?:\/\//, route => { requests.push(route.request().url()); return route.abort(); });
  page = context.pages()[0]; page.on('pageerror', e => errors.push(e.message));
  await page.goto(pathToFileURL(path.join(root, 'index.html')).href); await page.waitForFunction(() => !document.getElementById('libraryButton').disabled);
  async function fixturePDF(name, count) {
    try { return await fs.readFile(path.join(root, 'exemple', name)); }
    catch (error) {
      if (error.code !== 'ENOENT') throw error;
      // Private sample files are optional; a clean checkout still tests real PDFs.
      return Buffer.from(await page.evaluate(async count => {
        const pdf = await PDFLib.PDFDocument.create();
        for (let i = 1; i <= count; i++) { const p = pdf.addPage([595, 842]); p.drawText(`Original sample page ${i}`, { x: 50, y: 740 }); }
        return Array.from(await pdf.save());
      }, count));
    }
  }
  const scans = await fixturePDF('exemple_copies.pdf', 8), template = await fixturePDF('exemple_feuille_reponse.pdf', 2);
  const extra = Buffer.from(await page.evaluate(async () => {
    const { PDFDocument, PDFName, PDFNumber, degrees, rgb } = PDFLib, d = await PDFDocument.create();
    for (let i = 0; i < 8; i++) {
      const p = d.addPage([600, 800]); p.setCropBox(30, 40, 540, 720); p.setRotation(degrees((i % 4) * 90));
      if (i >= 4) p.node.set(PDFName.of('UserUnit'), PDFNumber.of(2));
      p.drawText(`Original vector page ${i + 1}`, { x: 65, y: 680, size: 24 }); p.drawRectangle({ x: 75, y: 130, width: 190, height: 210, color: rgb(.2, .5, .7) });
      p.drawLine({ start: { x: 50, y: 55 }, end: { x: 550, y: 740 }, color: rgb(.2, .2, .2), thickness: 2 });
      const ap = d.context.register(d.context.flateStream('1 0 0 rg 0 0 50 20 re f', { Type: 'XObject', Subtype: 'Form', BBox: [0, 0, 50, 20], Resources: {} }));
      const annotation = d.context.register(d.context.obj({ Type: 'Annot', Subtype: 'Stamp', Rect: [330, 400, 380, 420], F: 4, AP: { N: ap } }));
      p.node.set(PDFName.of('Annots'), d.context.obj([annotation]));
    }
    return Array.from(await d.save());
  }));
  await fs.writeFile(path.join(output, 'pdf-export-rotations-source.pdf'), extra);
  const exam = { version: 2, id: 'exam', title: 'Thermodynamique - Test PDF', template: { name: 'gabarit.pdf', pageCount: 2 }, nameRegion: { page: 1, x: .25, y: .12, w: .4, h: .04 }, roster: [
    { id: 'student-a', firstName: 'Zoé', lastName: 'Lecœur 1', email: 'zoe.a@example.test', line: 2 },
    { id: 'student-b', firstName: 'Zoé', lastName: 'Lecœur 1', email: 'zoe.b@example.test', line: 3 }
  ], questions: [
    { id: 'q1', title: 'Diagramme', region: { page: 1, x: .15, y: .22, w: .3, h: .18 }, statement: 'Tracer le diagramme P-V.', expectedAnswer: 'Axes et transformation.', maxPoints: 2, criteria: [{ id: 'c1', description: 'Axes P (bar), V (cm³) et repère', points: 1.5 }, { id: 'c2', description: 'Transformation représentée', points: .5 }] },
    { id: 'q2', title: 'Bilan', region: { page: 2, x: .14, y: .76, w: .74, h: .14 }, statement: 'Calculer le bilan.', expectedAnswer: 'ΔU = W + Q.', maxPoints: 3, criteria: [{ id: 'c3', description: 'Bilan ΔU = W + Q correct', points: 3 }] }
  ], page: 1, fit: true, zoom: 1 };
  const batch = (id, title, bytes, day) => ({ id, examId: 'exam', title, sourceName: `${id}.pdf`, hash: hash(bytes), pageCount: 8, pagesPerCopy: 2, createdAt: `2026-12-0${day}T10:00:00.000Z`, excludedPages: [], copies: Array.from({ length: 4 }, (_, i) => ({ id: `${id}-${i}`, pages: [i * 2 + 1, i * 2 + 2] })), adjustments: {}, reviewedAt: '2026-12-01T10:00:00.000Z', layoutKey: JSON.stringify([2, exam.nameRegion, exam.questions.map(q => [q.id, q.region])]) });
  const batches = [batch('a', 'Lot exemple', scans, 1), batch('b', 'Lot rotations', extra, 2)];
  batches[1].copies[0].pages = [2, 1]; // Export stays in source order; annotations follow copy order.
  batches[1].copies[3].pages = [7]; batches[1].excludedPages = [8]; batches[1].reviewedAt = null;
  const configured = await page.evaluate(async ({ exam, batches }) => {
    const keys = await Promise.all(exam.questions.map(q => GradingCore.questionKey(q))), at = new Date().toISOString();
    for (const [b, batch] of batches.entries()) for (const [i, copy] of batch.copies.entries()) {
      const ctx = IdentityCore.context(exam, batch, copy);
      copy.identity = { version: 1, assignment: { firstName: i === 1 ? '' : 'Zoé', lastName: i === 1 ? 'Mononyme' : `Lecœur ${i + 1}`, studentId: null, by: 'manual', at, sourceKey: ctx.sourceKey } };
      if (i === 0) copy.identity.assignment.studentId = exam.roster[b].id;
      if (i === 3 && b === 1) copy.identity.assignment.lastName = '=2+2 & <Test> _x0041_';
      if (i === 1) copy.identity.read = { firstName: 'PrénomOCRÀNePasMélanger', lastName: 'Mononyme', rawText: 'Mononyme', legible: true, sourceKey: ctx.sourceKey, model: 'gpt-test', at };
      if (i === 2) delete copy.identity.assignment;
      copy.grades = {};
      for (const [n, q] of exam.questions.entries()) {
        const g = GradingCore.context(exam, batch, copy, q, keys[n]); if (g.error) continue;
        copy.grades[q.id] = { version: 1, automatic: { score: q.maxPoints, maxPoints: q.maxPoints, criteria: q.criteria.map((c, i) => ({ number: i + 1, points: c.points })), comment: n ? 'Bilan énergétique correct : ΔU = W + Q.' : 'Axes corrects. La courbe représente une détente.', needsReview: i === 0 && n === 1, reviewReason: i === 0 && n === 1 ? 'Écriture à vérifier.' : '', model: 'gpt-test', at, sourceKey: g.sourceKey } };
        if (i === 0 && n === 0) copy.grades[q.id].manual = { score: 1.5, maxPoints: 2, criteria: [{ number: 1, points: 1.5 }, { number: 2, points: 0 }], comment: 'Courbe incorrecte ; seuls les axes sont validés.', by: 'manual', at, sourceKey: g.sourceKey };
        if (i === 1 && n === 0) {
          copy.grades[q.id].automatic.score = 0; copy.grades[q.id].automatic.criteria.forEach(c => { c.points = 0; });
          copy.grades[q.id].manual = { score: 2, maxPoints: 2, criteria: [{ number: 1, points: 1.5 }, { number: 2, points: .5 }], comment: 'COMMENTAIRE_MAXIMUM_ENSEIGNANT_MASQUÉ', by: 'manual', at, sourceKey: g.sourceKey };
        }
        if (i === 1 && n === 1) {
          const a = copy.grades[q.id].automatic; a.score = 0; a.criteria[0].points = 0; a.comment = 'Bilan incorrect retenu par l’enseignant.';
          copy.grades[q.id].manual = { score: a.score, maxPoints: a.maxPoints, criteria: a.criteria, comment: a.comment, by: 'accepted-auto', at, sourceKey: g.sourceKey };
        }
        if (i === 2 && n === 0) {
          const a = copy.grades[q.id].automatic; a.score = 0; a.criteria.forEach(c => { c.points = 0; }); a.comment = 'Axes absents ; transformation incorrecte.'; a.needsReview = true; a.reviewReason = 'Repère absent.';
        }
        if (i === 3 && n === 0) { copy.grades[q.id].automatic.sourceKey += ':stale'; copy.grades[q.id].automatic.comment = 'COMMENTAIRE_ANCIEN_NE_PAS_PUBLIER'; }
      }
    } return batches;
  }, { exam, batches });
  const fixture = { format: 'copies-exam', version: 3, exam, document: { name: 'gabarit.pdf', bytes: template.toString('base64') }, batches: configured.map((batch, i) => ({ batch, document: { name: batch.sourceName, bytes: (i ? extra : scans).toString('base64') } })) };
  const input = path.join(temporary, 'fixture.json'); await fs.writeFile(input, JSON.stringify(fixture)); await page.locator('#backupInput').setInputFiles(input); await idle(); await page.locator('#resultsTab').click(); await idle();
  await page.locator('#resultsSearch').fill('Personne inexistante'); assert.equal(await page.locator('#resultsRows tr').count(), 0);
  const result = await downloadPDF('pdf-export-example.pdf'), inspected = await inspect(result); assert.equal(inspected.length, 16);
  assert.match(inspected[0].text, /Zoé Lecœur 1/); assert.match(inspected[0].text, /Note : 4,5 \/ 5/); assert.match(inspected[0].text, /Note : 1,5 \/ 2/);
  assert.match(inspected[6].text, /Note incomplète \/ 5/); simplifiedAnnotations(inspected);
  assert.match(inspected[0].text, /(?:^|\n)Commentaire(?:\n|$)/); assert.match(inspected[0].text, /Courbe incorrecte/); assert.doesNotMatch(inspected[0].text, /Commentaire LLM|Axes corrects|Proposition GPT|Signalement GPT/); assert.match(inspected[0].text, /1,5 \/ 1,5 pt/); assert.match(inspected[0].text, /0 \/ 0,5 pt/);
  assert.doesNotMatch(inspected[0].text, /Q2 · Bilan/); assert.match(inspected[1].text, /Q2 · Bilan/); assert.match(inspected[1].text, /Note : 3 \/ 3/); assert.match(inspected[1].text, /ΔU = W \+ Q/); assert.doesNotMatch(inspected[1].text, /Commentaire|Bilan énergétique correct|Signalement|Écriture à vérifier/);
  assert.match(inspected[2].text, /Mononyme/); assert.doesNotMatch(inspected[2].text, /PrénomOCR/); assert.match(inspected[4].text, /Identité à attribuer/);
  assert.match(inspected[2].text, /Note : 2 \/ 2/); assert.doesNotMatch(inspected[2].text, /Commentaire|Axes corrects|Signalement|Aucun commentaire/);
  assert.match(inspected[3].text, /Note : 0 \/ 3/); assert.match(inspected[3].text, /(?:^|\n)Commentaire(?:\n|$)/); assert.equal(inspected[3].text.split('Bilan incorrect retenu par l’enseignant.').length - 1, 1); assert.doesNotMatch(inspected[3].text, /Commentaire LLM/);
  assert.match(inspected[4].text, /Note : 0 \/ 2/); assert.match(inspected[4].text, /(?:^|\n)Commentaire(?:\n|$)/); assert.match(inspected[4].text, /Axes absents/); assert.match(inspected[4].text, /Repère absent/);
  assert.match(inspected[6].text, /À revoir · note indisponible/); assert.doesNotMatch(inspected.map(p => p.text).join(''), /COMMENTAIRE_ANCIEN|COMMENTAIRE_MAXIMUM|sk-pdf|Note retenue|Commentaire LLM|Commentaire retenu par|Commentaire de l’enseignant|Manuelle|\(GPT\)|Proposition GPT|Thermodynamique - Test PDF|Lot exemple|feuille \d/);
  const comparison = await compare(scans, result); assert.ok(comparison.every(p => p.changed < .001), JSON.stringify(comparison));
  checked('Export des deux lots : seize pages, copie originale inchangée pixel par pixel, noms attribués, rubriques décimales et note sans origine affichée');
  checked('Note maximale GPT ou manuelle : aucun commentaire ; note inférieure : seul le commentaire enseignant retenu, sinon celui du LLM, y compris pour zéro');
  checked('PDF unique : nom et Note conservés, sans CORRECTION, numéro de copie, Total ou pied de page ajouté');
  checked('Questions réparties sur leurs pages, identité manquante et note périmée signalées, ancien commentaire et clé absents');
  const all = await downloadPDF('pdf-export-all.pdf'), allPages = await inspect(all); assert.equal(allPages.length, 16); assert.match(allPages[8].text, /Q2 · Bilan/); assert.match(allPages[9].text, /Q1 · Diagramme/); assert.match(allPages[15].text, /Page ignorée dans le découpage/);
  checked('Tous les lots concaténés dans l’ordre des sources, filtres CSV ignorés, groupes réordonnés bien associés, page ignorée incluse sans page supplémentaire');
  const rotations = Buffer.from(await page.evaluate(async data => { const source = await PDFLib.PDFDocument.load(Uint8Array.from(atob(data), c => c.charCodeAt(0))), target = await PDFLib.PDFDocument.create(); const pages = await target.copyPages(source, Array.from({ length: 8 }, (_, i) => i + 8)); pages.forEach(page => target.addPage(page)); return Array.from(await target.save()); }, all.toString('base64')));
  await fs.writeFile(path.join(output, 'pdf-export-rotations.pdf'), rotations);
  const rotationComparison = await compare(extra, rotations); assert.ok(rotationComparison.every(p => p.changed < .001), JSON.stringify(rotationComparison));
  const rotationPages = await inspect(rotations); assert.ok(rotationPages.every((p, i) => p.text.includes(`Original vector page ${i + 1}`)));
  checked('Rotations 0/90/180/270°, CropBox décalée, UserUnit 2 et annotation native : originaux identiques au rendu et texte vectoriel conservé');
  const long = await page.evaluate(async () => {
    const exam = structuredClone((await ExamStore.readSavedMetadata(document.getElementById('editorView').dataset.examId)).exam), batches = ExamStore.listBatches(exam.id), batch = batches[0];
    exam.questions[0].criteria[0].description = 'Critère détaillé à conserver intégralement. '.repeat(130) + 'FIN_DU_BARÈME';
    const result = await AnnotatedPDF.create({ exam, batches: [batch], loadSource: id => ExamStore.getBatchDocument(id) });
    return Array.from(result.bytes);
  });
  const longBytes = Buffer.from(long); await fs.writeFile(path.join(output, 'pdf-export-long.pdf'), longBytes); const longPages = await inspect(longBytes); assert.equal(longPages.length, 8); assert.ok(longPages[0].height > inspected[0].height); assert.match(longPages[0].text, /FIN_DU_BARÈME/);
  const longComparison = await compare(scans, longBytes); assert.ok(longComparison.every(p => p.changed < .001), JSON.stringify(longComparison));
  checked('Barème long : page élargie et allongée, texte final conservé, original à sa taille et même nombre de pages');
  const failures = await page.evaluate(async () => {
    const exam = structuredClone((await ExamStore.readSavedMetadata(document.getElementById('editorView').dataset.examId)).exam), batch = ExamStore.listBatches(exam.id)[0], source = await ExamStore.getBatchDocument(batch.id), values = [];
    try { await AnnotatedPDF.create({ exam, batches: [batch], loadSource: async () => ({ ...source, bytes: new Uint8Array([1, 2]) }) }); } catch (e) { values.push(e.message); }
    exam.questions[0].criteria[0].description = 'Trop long '.repeat(20000);
    try { await AnnotatedPDF.create({ exam, batches: [batch], loadSource: async () => source }); } catch (e) { values.push(e.message); }
    return values;
  });
  assert.match(failures[0], /différent de l’original/); assert.match(failures[1], /trop longues/);
  let downloadCount = 0; page.on('download', () => downloadCount++); await page.locator('#exportAnnotatedPDF').click(); await page.locator('#cancelPDFExport').click(); await idle(); assert.match(await page.locator('#pdfExportStatus').innerText(), /annulé/); assert.equal(downloadCount, 0);
  checked('Source altérée et textes trop longs refusés ; annulation depuis l’interface sans téléchargement');
  const pendingZIP = page.waitForEvent('download'); await page.locator('#exportMultiplePDF').click(); const zipDownload = await pendingZIP;
  assert.match(zipDownload.suggestedFilename(), /_copies_annotees\.zip$/);
  const zipPath = path.join(output, 'copies-export.zip'); await zipDownload.saveAs(zipPath); await idle();
  assert.match(await page.locator('#pdfExportStatus').innerText(), /ZIP exporté : 8 PDF/); assert.equal(downloadCount, 1);
  const archive = JSON.parse(execFileSync(process.env.PYTHON || 'python3', ['-c', `
import io, json, re, sys, zipfile, xml.etree.ElementTree as ET
with zipfile.ZipFile(sys.argv[1]) as archive:
    assert archive.testzip() is None
    entries = archive.namelist()
    with zipfile.ZipFile(io.BytesIO(archive.read('Liste_envoi.xlsx'))) as book:
        assert book.testzip() is None
        for name in book.namelist():
            ET.fromstring(book.read(name))
        ns = {'s': 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'}
        sheet = ET.fromstring(book.read('xl/worksheets/sheet1.xml'))
        text = lambda cell: re.sub(r'_x([0-9A-Fa-f]{4})_', lambda match: chr(int(match.group(1), 16)), cell.find('s:is/s:t', ns).text or '')
        rows = [[text(c) for c in row] for row in sheet.findall('s:sheetData/s:row', ns)]
        assert all(c.attrib['t'] == 'inlineStr' for row in sheet.findall('s:sheetData/s:row', ns) for c in row)
        assert not sheet.findall('.//s:f', ns)
        table = ET.fromstring(book.read('xl/tables/table1.xml'))
        assert table.attrib['ref'] == 'A1:E9'
    print(json.dumps({'entries': entries, 'rows': rows}))
`, zipPath], { encoding: 'utf8' }));
  assert.deepEqual(archive.rows[0], ['Nom', 'Prénom', 'Email', 'FichierPDF', 'StatutEnvoi']);
  const mailing = archive.rows.slice(1);
  assert.equal(archive.entries.length, 10); assert.ok(archive.entries.includes('copies/'));
  assert.equal(new Set(mailing.map(row => row[3])).size, 8);
  for (const row of mailing) { assert.equal(row.length, 5); assert.equal(row[4], ''); assert.doesNotMatch(row[3], /[/\\]/); assert.match(row[3], /\.pdf$/); assert.ok(archive.entries.includes(`copies/${row[3]}`)); }
  assert.deepEqual(mailing[0].slice(0, 3), ['Lecœur 1', 'Zoé', 'zoe.a@example.test']);
  assert.deepEqual(mailing[4].slice(0, 3), ['Lecœur 1', 'Zoé', 'zoe.b@example.test']);
  assert.deepEqual(mailing[1].slice(0, 3), ['Mononyme', '', '']); assert.deepEqual(mailing[2].slice(0, 3), ['', '', '']);
  assert.equal(mailing[7][0], '=2+2 & <Test> _x0041_');
  const individual = JSON.parse(execFileSync(process.env.PYTHON || 'python3', ['-c', `
import base64, json, sys, zipfile
with zipfile.ZipFile(sys.argv[1]) as archive:
    print(json.dumps([base64.b64encode(archive.read(name)).decode() for name in archive.namelist() if name.endswith('.pdf')]))
`, zipPath], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 }));
  let exportedPages = 0;
  for (const [i, data] of individual.entries()) {
    const pages = await inspect(Buffer.from(data, 'base64')); exportedPages += pages.length;
    assert.equal(pages.length, i === 7 ? 1 : 2);
    simplifiedAnnotations(pages);
    if (i === 0) { assert.match(pages[0].text, /Zoé Lecœur 1/); assert.match(pages[0].text, /Note : 4,5 \/ 5/); assert.match(pages[0].text, /Courbe incorrecte/); }
    if (i === 4) { assert.match(pages[0].text, /Original vector page 2/); assert.match(pages[0].text, /Q1 · Diagramme/); assert.match(pages[1].text, /Original vector page 1/); assert.match(pages[1].text, /Q2 · Bilan/); }
    assert.ok(pages.every(p => !p.text.includes('Original vector page 8')));
  }
  assert.equal(exportedPages, 15);
  checked('ZIP téléchargé depuis le bouton : huit PDF distincts, tous les lots malgré les filtres, pages dans l’ordre des copies et page ignorée exclue');
  checked('PDF individuels : mêmes annotations simplifiées que le PDF unique, sans titre CORRECTION, numéro de copie ou pied de page ajouté');
  checked('Liste_envoi.xlsx valide : cinq colonnes exactes, StatutEnvoi vide, noms de PDF sans dossier, accents, homonymes et emails associés par identifiant');
  checked('Identités partielles ou absentes conservées ; caractères XML et noms ressemblant à des formules stockés comme texte');
  downloadCount = 0; await page.locator('#exportMultiplePDF').click(); await page.locator('#cancelPDFExport').click(); await idle();
  assert.match(await page.locator('#pdfExportStatus').innerText(), /ZIP annulé/); assert.equal(downloadCount, 0);
  const interrupted = await page.evaluate(async () => {
    const exam = structuredClone((await ExamStore.readSavedMetadata(document.getElementById('editorView').dataset.examId)).exam), batches = ExamStore.listBatches(exam.id), controller = new AbortController();
    try { await CopiesExport.create({ exam, batches, loadSource: id => ExamStore.getBatchDocument(id), signal: controller.signal, onProgress: text => { if (text.startsWith('Assemblage du ZIP')) controller.abort(); } }); }
    catch (error) { return error.name; }
  });
  assert.equal(interrupted, 'AbortError');
  checked('Annulation du ZIP depuis le bouton et pendant l’assemblage sans téléchargement partiel');
  await page.locator('#resultsSearch').fill(''); await page.screenshot({ path: path.join(output, 'pdf-export-desktop.png'), fullPage: true });
  await page.setViewportSize({ width: 390, height: 950 }); await page.locator('.results-export').scrollIntoViewIfNeeded();
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
  await page.locator('.results-export').screenshot({ path: path.join(output, 'pdf-export-mobile.png') });
  assert.deepEqual(errors, []); assert.deepEqual(requests, []);
  checked('Interface ordinateur et mobile sans débordement ; ouverture directe file:// et aucun appel HTTP ni appel LLM');
  await fs.writeFile(path.join(output, 'pdf-export-verification.json'), JSON.stringify({ checks, comparison, rotationComparison, liveApi: false, requests }, null, 2));
  await fs.rm(path.join(output, 'pdf-export-failure.png'), { force: true });
}
main().then(async () => { await context?.close(); await fs.rm(temporary, { recursive: true, force: true }); console.log('Vérification PDF terminée.'); }).catch(async error => { console.error(error); if (page) { console.error('État:', await page.locator('#notice').innerText().catch(() => ''), await page.locator('#pdfExportStatus').innerText().catch(() => '')); await page.screenshot({ path: path.join(output, 'pdf-export-failure.png'), fullPage: true }).catch(() => {}); } await context?.close(); if (temporary) await fs.rm(temporary, { recursive: true, force: true }); process.exitCode = 1; });
