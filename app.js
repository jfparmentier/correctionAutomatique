(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const config = window.COPIES_CONFIG || {};
  const store = window.ExamStore;
  const MAX_BYTES = 80 * 1024 * 1024;
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const uid = () => crypto.randomUUID();
  const number = value => Number.isFinite(value) ? String(Math.round(value * 10000) / 10000) : '—';
  const node = (tag, className = '', text) => {
    const result = document.createElement(tag); result.className = className;
    if (text !== undefined) result.textContent = text;
    return result;
  };
  let exams = [], current = null, pdf = null, documentData = null;
  let selection = null, tool = 'select', drag = null, naturalWidth = 0;
  let locked = true, generating = false, initialized = false, proposal = null, controller = null;
  let batchBusy = false, identityBusy = false, gradingBusy = false;
  let pdfExportBusy = false, pdfExportController = null;
  let saveTimer, queue = Promise.resolve(), revision = 0, confirmResolve = null;
  let lastSavedRevision = 0;
  let key = typeof config.apiKey === 'string' ? config.apiKey : '';
  let models = { analysis: config.models?.analysis || 'gpt-5.4' };
  const validReasoningEffort = value => ['none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'].includes(value);
  let gradingReasoningEffort = validReasoningEffort(config.gradingReasoningEffort) ? config.gradingReasoningEffort : 'low';
  const validGradingConcurrency = value => Number.isInteger(value) && value >= 1 && value <= 10;
  let gradingConcurrency = validGradingConcurrency(config.gradingConcurrency) ? config.gradingConcurrency : 5;
  const dirtyDocuments = new Map();
  const batches = new BatchWorkspace({
    store, busy: value => { batchBusy = value; sync(); },
    changed: () => { if (current) { Object.assign(current, store.batchCounts(current.id)); change(); $('copiesTabCount').textContent = current.copyCount || 0; } },
    status: saveStatus, confirm: confirmAction, export: id => { void exportExam(id); }
  });
  const identities = new IdentityWorkspace({
    store, busy: value => { identityBusy = value; sync(); },
    changed: () => change(), status: saveStatus, confirm: confirmAction,
    openCopy: (batchId, copyId) => { void showIdentityCopy(batchId, copyId); }
  });
  const grading = new GradingWorkspace({
    store, busy: value => { gradingBusy = value; sync(); },
    changed: () => change(), status: saveStatus, confirm: confirmAction, settings: openSettings,
    getCredentials: () => ({ key, model: models.analysis, reasoningEffort: gradingReasoningEffort, concurrency: gradingConcurrency, timeoutMs: Number(config.timeoutMs) || 120000 }),
    openCopy: (batchId, copyId, page, zoneId) => { void showIdentityCopy(batchId, copyId, page, zoneId); }
  });
  const results = new ResultsWorkspace({
    store, download, backup: () => { void exportExam(); }, verify: verifySavedExam,
    exportPDF: exportAnnotatedPDF, cancelPDF: () => { results.pdfCancelled = true; pdfExportController?.abort(); $('pdfExportStatus').textContent = 'Annulation de l’export PDF…'; results.sync(); },
    identity: (batchId, copyId) => { void showResultTarget('identities', batchId, copyId); },
    question: (id, batchId, copyId) => { void showResultTarget('grading', batchId, copyId, id); }
  });

  const freshExam = title => ({ version: 2, id: uid(), title, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), template: null, nameRegion: null, questions: [], roster: [], page: 1, fit: true, zoom: 1 });
  const freshQuestion = index => ({ id: uid(), title: `Question ${index}`, region: null, statement: '', expectedAnswer: '', maxPoints: 1, criteria: [{ id: uid(), description: '', points: 1 }] });
  const question = () => selection?.type === 'question' ? current?.questions.find(q => q.id === selection.id) : null;
  const activeRegion = () => selection?.type === 'name' ? current?.nameRegion : question()?.region;
  const rubricSum = q => q.criteria.reduce((total, c) => total + (Number.isFinite(c.points) ? c.points : 0), 0);
  function issues(q) {
    const result = [];
    if (!q.region) result.push('zone de réponse');
    if (!q.title.trim()) result.push('intitulé');
    if (!q.statement.trim()) result.push('énoncé');
    if (!q.expectedAnswer.trim()) result.push('réponse attendue');
    if (!Number.isFinite(q.maxPoints) || q.maxPoints <= 0) result.push('nombre de points');
    if (!q.criteria.length || q.criteria.some(c => !c.description.trim() || !Number.isFinite(c.points) || c.points < 0) || Math.abs(rubricSum(q) - q.maxPoints) > 0.000001) result.push('barème');
    return result;
  }
  const ready = exam => !!(exam.template && exam.nameRegion && exam.questions.length && exam.questions.every(q => issues(q).length === 0));
  function notice(message = '', error = false) { $('notice').textContent = message; $('notice').classList.toggle('error', error); $('notice').hidden = !message; }
  function saveStatus(text, state = 'saved') {
    if (state === 'saved' && store.persistent) {
      if (batches.saveError || identities.saveError || grading.saveError || (current && store.hasUnsaved(current.id))) { text = 'En mémoire · exportez cet examen'; state = 'memory'; }
      else if (lastSavedRevision < revision || batches.hasPending || identities.hasPending || grading.hasPending) { text = 'Sauvegarde en cours…'; state = 'saving'; }
    }
    $('saveStatus').textContent = text; $('saveStatus').dataset.state = state; $('saveStatus').classList.toggle('error', state === 'error' || state === 'memory');
  }
  function memoryStatus() { saveStatus('En mémoire · exportez cet examen', 'memory'); $('storageFootnote').textContent = 'La sauvegarde automatique est indisponible. Exportez chaque examen avant de fermer cette fenêtre.'; }
  function change() {
    if (!current) return;
    notice();
    revision++; current.updatedAt = new Date().toISOString();
    clearTimeout(saveTimer);
    if (store.persistent) { saveStatus('Sauvegarde en cours…', 'saving'); saveTimer = setTimeout(() => { void flush(); }, 180); }
    else { memoryStatus(); void store.save(current, dirtyDocuments.get(current.id)); }
    renderStats(); renderNavigation();
  }
  async function flush() {
    clearTimeout(saveTimer);
    if (!current) return true;
    const snapshot = structuredClone(current), rev = revision;
    const doc = dirtyDocuments.get(snapshot.id);
    let success = true;
    queue = queue.catch(() => {}).then(async () => {
      try {
        await store.save(snapshot, doc);
        if (dirtyDocuments.get(snapshot.id) === doc) dirtyDocuments.delete(snapshot.id);
        if (current?.id === snapshot.id && revision === rev) {
          lastSavedRevision = rev;
          if (store.persistent) saveStatus(`Enregistré à ${new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}`);
          else memoryStatus();
        }
      } catch { success = false; if (current?.id === snapshot.id) memoryStatus(); }
    });
    await queue; return success;
  }
  function sync() {
    const disabled = locked || generating || batchBusy || identityBusy || gradingBusy;
    const hasDocument = !!(pdf && current);
    for (const id of ['newExamButton', 'firstExamButton', 'importBackupButton', 'settingsButton', 'libraryButton', 'breadcrumbHome', 'importButton', 'emptyImportButton', 'exportExam', 'saveNow', 'examTitle', 'pdfInput', 'backupInput']) $(id).disabled = disabled;
    $('configurationTab').disabled = disabled; $('batchesTab').disabled = disabled; $('identitiesTab').disabled = disabled; $('gradingTab').disabled = disabled;
    batches.externalBusy = locked || generating || identityBusy || gradingBusy; batches.sync();
    identities.externalBusy = locked || generating || batchBusy || gradingBusy; identities.sync();
    grading.externalBusy = locked || generating || batchBusy || identityBusy; grading.sync();
    $('resultsTab').disabled = disabled; results.externalBusy = disabled; results.sync();
    for (const element of document.querySelectorAll('.exam-navigation button,.exam-card button,#questionForm input,#questionForm textarea,#questionForm button,#regionDetails input,#clearSelection,#redrawName')) element.disabled = disabled;
    for (const id of ['toolSelect', 'toolName', 'toolQuestion', 'zoomIn', 'zoomOut', 'fitPage']) $(id).disabled = disabled || !hasDocument;
    $('previousPage').disabled = disabled || !hasDocument || current.page <= 1;
    $('nextPage').disabled = disabled || !hasDocument || current.page >= pdf.numPages;
    $('selectionLayer').classList.toggle('busy', disabled);
    $('pageLabel').textContent = hasDocument ? `Page ${current.page} / ${pdf.numPages}` : 'Page — / —';
    const q = question();
    $('generateExpected').disabled = disabled || !q?.statement.trim() || !hasDocument || !q?.region;
    $('generateRubric').disabled = disabled || !q?.statement.trim() || !q?.expectedAnswer.trim() || !(q?.maxPoints > 0);
    $('addCriterion').disabled = disabled || !q || q.criteria.length >= 100;
    $('cancelGeneration').hidden = !generating;
    $('cancelGeneration').disabled = false;
    for (const [id, mode] of [['toolSelect', 'select'], ['toolName', 'name'], ['toolQuestion', 'question']]) $(id).setAttribute('aria-pressed', tool === mode);
    $('selectionLayer').dataset.mode = tool;
    $('toolHint').textContent = !pdf ? 'Importez votre feuille réponse pour définir les zones.' : tool === 'name' ? 'Tracez le cadre contenant le prénom et le nom de l’étudiant.' : tool === 'question' ? 'Tracez une zone de réponse pour créer une nouvelle question.' : tool === 'redraw' ? 'Tracez la nouvelle zone de réponse de cette question sur la page.' : 'Cliquez sur une zone pour la configurer. Déplacez le cadre ou ajustez ses coins.';
  }
  function renderNavigation() {
    $('examCount').textContent = exams.length;
    $('examNavigation').replaceChildren();
    for (const exam of exams) {
      const button = node('button', current?.id === exam.id ? 'active' : '', exam.title);
      button.type = 'button'; button.dataset.examId = exam.id;
      button.addEventListener('click', () => { void openExam(exam.id); });
      $('examNavigation').append(button);
    }
  }
  function renderLibrary() {
    $('libraryEmpty').hidden = exams.length > 0;
    $('examGrid').replaceChildren();
    for (const exam of [...exams].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt))) {
      const card = node('article', 'exam-card'); card.dataset.examId = exam.id;
      const open = node('button', 'exam-card-open'); open.type = 'button';
      open.setAttribute('aria-label', `Ouvrir l’examen « ${exam.title} »`);
      open.append(node('span', `readiness${ready(exam) ? ' ready' : ''}`, ready(exam) ? 'Prêt pour les copies' : 'À configurer'), node('h2', '', exam.title), node('p', '', `${exam.questions.length} question${exam.questions.length > 1 ? 's' : ''} · ${number(exam.questions.reduce((sum, q) => sum + (q.maxPoints || 0), 0))} points`), node('small', '', exam.template ? `${exam.template.pageCount} page(s) · ${exam.template.name}` : 'Feuille réponse à importer'));
      if (exam.batchCount) open.append(node('p', 'card-copy-count', `${exam.copyCount} copie(s) dans ${exam.batchCount} lot(s)`));
      open.addEventListener('click', () => { void openExam(exam.id); });
      const actions = node('div', 'exam-card-actions'), duplicate = node('button', 'exam-card-action exam-duplicate'); duplicate.type = 'button';
      duplicate.setAttribute('aria-label', `Dupliquer l’examen « ${exam.title} »`);
      duplicate.title = 'Dupliquer la configuration de l’examen';
      duplicate.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h3"/></svg>';
      duplicate.addEventListener('click', () => { void duplicateExam(exam.id); });
      const backup = node('button', 'exam-card-action exam-export'); backup.type = 'button';
      backup.setAttribute('aria-label', `Exporter l’examen « ${exam.title} » en JSON`);
      backup.title = 'Exporter la sauvegarde complète (JSON)';
      backup.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></svg>';
      backup.addEventListener('click', () => { void exportExam(null, exam.id); });
      const remove = node('button', 'exam-card-action exam-delete'); remove.type = 'button';
      remove.setAttribute('aria-label', `Supprimer l’examen « ${exam.title} »`);
      remove.title = 'Supprimer l’examen';
      remove.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M9 6V3h6v3M5 6l1 14h12l1-14M10 10v6m4-6v6"/></svg>';
      remove.addEventListener('click', () => { void deleteExam(exam.id); });
      actions.append(duplicate, backup, remove); card.append(open, actions); $('examGrid').append(card);
    }
    renderNavigation(); sync();
  }
  async function duplicateExam(id) {
    if (locked || generating || batchBusy || identityBusy || gradingBusy) return;
    locked = true; sync(); let duplicate;
    try {
      const source = exams.find(exam => exam.id === id);
      if (!source) throw new Error('Examen introuvable.');
      const data = source.template ? await store.getDocument(id) : null;
      if (source.template && !data) throw new Error('La feuille réponse enregistrée est introuvable. Restaurez une sauvegarde de cet examen.');
      const suffix = ' — copie', candidate = freshExam(source.title.slice(0, 200 - suffix.length) + suffix);
      candidate.template = structuredClone(source.template);
      candidate.nameRegion = structuredClone(source.nameRegion);
      // Copy configuration explicitly: student data and workflow state stay behind.
      candidate.questions = source.questions.map(q => ({
        id: uid(), title: q.title, region: structuredClone(q.region), statement: q.statement,
        expectedAnswer: q.expectedAnswer, maxPoints: q.maxPoints,
        criteria: q.criteria.map(c => ({ id: uid(), description: c.description, points: c.points }))
      }));
      Object.assign(candidate, { batchCount: 0, copyCount: 0 });
      await store.importExam(candidate, data, []); exams.push(candidate); duplicate = candidate;
      if (!store.persistent && data) dirtyDocuments.set(candidate.id, data);
      notice(store.persistent ? `Examen dupliqué : « ${candidate.title} ». Seule la configuration a été copiée.` : `Examen dupliqué en mémoire : « ${candidate.title} ». Exportez-le avant de fermer cette fenêtre.`);
    } catch (error) { notice(`Duplication impossible : ${error.message}`, true); }
    finally { locked = false; renderLibrary(); }
    if (duplicate) $('examGrid').querySelector(`[data-exam-id="${duplicate.id}"] .exam-card-open`)?.focus();
  }
  async function deleteExam(id) {
    if (locked || generating || batchBusy || identityBusy || gradingBusy) return;
    const exam = exams.find(exam => exam.id === id); if (!exam) return;
    locked = true; sync();
    try {
      if (!await confirmAction('Supprimer cet examen ?', `« ${exam.title} » : la feuille réponse, les lots, les attributions et les notes seront supprimés de ce navigateur. Une sauvegarde exportée pourra être réimportée.`, 'Supprimer l’examen')) return;
      await store.remove(id); exams = exams.filter(e => e.id !== id); dirtyDocuments.delete(id);
      notice(`Examen supprimé : « ${exam.title} ».`);
    } catch (error) { notice(`Suppression impossible : ${error.message}`, true); }
    finally {
      locked = false; renderLibrary();
      const focus = $('examGrid').querySelector(`[data-exam-id="${id}"] .exam-delete`) || $('examGrid').querySelector('.exam-card-open') || $('firstExamButton');
      focus.focus();
    }
  }
  function renderStats() {
    if (!current) return;
    $('breadcrumbTitle').textContent = current.title;
    $('questionCount').textContent = `${current.questions.length} question${current.questions.length > 1 ? 's' : ''}`;
    $('copiesTabCount').textContent = current.copyCount || 0;
    $('examSummary').textContent = `${current.questions.length} question${current.questions.length > 1 ? 's' : ''} · ${number(current.questions.reduce((sum, q) => sum + (q.maxPoints || 0), 0))} points au total`;
    const complete = ready(current);
    $('examReadiness').textContent = complete ? 'Prêt pour les copies' : 'Configuration incomplète';
    $('examReadiness').classList.toggle('ready', complete);
    const missing = [];
    if (!current.template) missing.push('importer une feuille réponse');
    if (!current.nameRegion) missing.push('définir la zone Prénom Nom');
    if (!current.questions.length) missing.push('ajouter une question');
    const incomplete = current.questions.filter(q => issues(q).length).length;
    if (incomplete) missing.push(`compléter ${incomplete} question${incomplete > 1 ? 's' : ''}`);
    $('completionHint').textContent = complete ? 'La configuration est complète. Importez vos lots dans l’onglet Copies.' : `À faire : ${missing.join(' · ')}.`;
    renderZones(); updateQuestionValidation();
  }
  function zoneItem(type, q, index) {
    const region = type === 'name' ? current.nameRegion : q.region;
    const active = selection?.type === type && (type === 'name' || selection.id === q.id);
    const item = node('button', `zone-item${type === 'name' ? ' identity-item' : ''}${active ? ' active' : ''}`); item.type = 'button';
    item.dataset.zone = type === 'name' ? 'name' : q.id;
    item.append(node('span', 'zone-symbol', type === 'name' ? 'Aa' : `Q${index + 1}`));
    const label = node('span', 'zone-item-content'); label.append(node('strong', '', type === 'name' ? 'Prénom Nom' : q.title || `Question ${index + 1}`), node('small', '', `${region ? `Page ${region.page}` : 'Zone à définir'}${q ? ` · ${number(q.maxPoints)} pt` : ''}`));
    const complete = type === 'name' ? !!region : issues(q).length === 0;
    item.append(label, node('span', `zone-status${complete ? ' complete' : ''}`, complete ? '✓' : 'À faire'));
    item.addEventListener('click', () => { void selectZone(type, q?.id); });
    return item;
  }
  function renderZones() {
    $('zoneList').replaceChildren(zoneItem('name'));
    current.questions.forEach((q, index) => $('zoneList').append(zoneItem('question', q, index)));
  }
  function clearProposal() { proposal = null; $('proposalBox').hidden = true; $('aiStatus').textContent = ''; $('aiStatus').classList.remove('error'); }
  function renderConfiguration() {
    clearProposal();
    const q = question();
    $('inspectorEmpty').hidden = !!selection;
    $('nameConfiguration').hidden = selection?.type !== 'name';
    $('questionForm').hidden = !q;
    if (q) {
      $('questionHeading').textContent = `Question ${current.questions.indexOf(q) + 1}`;
      $('questionTitle').value = q.title; $('statement').value = q.statement;
      $('expectedAnswer').value = q.expectedAnswer; $('maxPoints').value = q.maxPoints ?? '';
      renderCriteria(); updateQuestionValidation();
    }
    renderOverlays(); updateCrop(); renderZones(); sync();
  }
  function renderCriteria() {
    const q = question(); $('rubricRows').replaceChildren();
    if (!q) return;
    q.criteria.forEach((criterion, index) => {
      const row = node('div', 'rubric-row');
      const description = node('textarea'); description.value = criterion.description; description.rows = 2; description.maxLength = 6000; description.placeholder = 'Élément attendu pour obtenir ces points'; description.setAttribute('aria-label', `Critère ${index + 1}`);
      const points = node('input'); points.type = 'number'; points.min = '0'; points.max = '10000'; points.step = 'any'; points.value = criterion.points ?? ''; points.setAttribute('aria-label', `Points du critère ${index + 1}`);
      const remove = node('button', 'remove-criterion', '×'); remove.type = 'button'; remove.setAttribute('aria-label', `Supprimer le critère ${index + 1}`);
      description.addEventListener('input', () => { criterion.description = description.value; clearProposal(); change(); sync(); });
      points.addEventListener('input', () => { criterion.points = Number.isFinite(points.valueAsNumber) && points.valueAsNumber >= 0 && points.valueAsNumber <= 10000 ? points.valueAsNumber : null; clearProposal(); change(); sync(); });
      remove.addEventListener('click', () => { q.criteria.splice(index, 1); clearProposal(); renderCriteria(); change(); sync(); });
      row.append(description, points, remove); $('rubricRows').append(row);
    });
  }
  function updateQuestionValidation() {
    const q = question(); if (!q) return;
    const sum = rubricSum(q), valid = Number.isFinite(q.maxPoints) && q.maxPoints > 0 && Math.abs(sum - q.maxPoints) <= 0.000001 && q.criteria.length > 0 && q.criteria.every(c => Number.isFinite(c.points) && c.points >= 0);
    $('rubricTotal').textContent = `${number(sum)} / ${number(q.maxPoints)} points répartis`;
    $('rubricTotal').classList.toggle('valid', valid);
    const missing = issues(q); $('questionValidation').textContent = missing.length ? `À compléter : ${missing.join(', ')}.` : 'Question entièrement configurée.';
    $('questionValidation').classList.toggle('valid', !missing.length);
  }
  async function prepareDocument(data, pageNumber = 1) {
    if (!(data?.bytes instanceof Uint8Array) || data.bytes.length > MAX_BYTES || !new TextDecoder('latin1').decode(data.bytes.subarray(0, 1024)).includes('%PDF-')) throw new Error('Ce fichier ne contient pas un PDF valide (80 Mo maximum).');
    let task, nextPdf, password = false;
    try {
      task = pdfjsLib.getDocument({ data: data.bytes.slice(), isEvalSupported: false, useWasm: false, useWorkerFetch: false, useSystemFonts: true, isImageDecoderSupported: false, enableXfa: false, verbosity: 0 });
      task.onPassword = () => { password = true; void task.destroy(); };
      nextPdf = await task.promise;
      const page = clamp(pageNumber, 1, nextPdf.numPages);
      const rendered = await renderIntoCanvas(nextPdf, page);
      return { pdf: nextPdf, rendered, page };
    } catch (error) { if (nextPdf) void nextPdf.destroy(); throw new Error(password ? 'Utilisez un PDF déverrouillé pour cette étape.' : error.message); }
  }
  async function renderIntoCanvas(source, pageNumber) {
    const page = await source.getPage(pageNumber), base = page.getViewport({ scale: 1 });
    const viewport = page.getViewport({ scale: Math.min(3, 2400 / Math.max(base.width, base.height)) });
    const canvas = document.createElement('canvas'); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport, background: '#fff' }).promise;
    return { canvas, width: base.width * 96 / 72 };
  }
  function applyRendered(rendered) {
    const target = $('pdfCanvas'); target.width = rendered.canvas.width; target.height = rendered.canvas.height;
    target.getContext('2d').drawImage(rendered.canvas, 0, 0); naturalWidth = rendered.width;
  }
  function paperSize() {
    if (!pdf || !current || !naturalWidth) return;
    const style = getComputedStyle($('viewerViewport'));
    const available = $('viewerViewport').clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    const width = current.fit ? Math.max(100, available) : naturalWidth * current.zoom;
    $('paper').style.width = `${width}px`; $('zoomLabel').value = `${Math.round(width / naturalWidth * 100)} %`;
  }
  async function openExam(id) {
    if (locked || generating || batchBusy || identityBusy || gradingBusy) return;
    locked = true; sync();
    try {
      await batches.close(); await identities.close(); await grading.close(); results.close(); await flush();
      const candidate = exams.find(exam => exam.id === id); if (!candidate) return;
      const data = await store.getDocument(id);
      if (candidate.template && !data) throw new Error('La feuille réponse enregistrée est introuvable. Restaurez une sauvegarde de cet examen.');
      const prepared = data ? await prepareDocument(data, candidate.page) : null;
      const oldPdf = pdf; pdf = prepared?.pdf || null; current = candidate; documentData = data || null;
      if (oldPdf) void oldPdf.destroy();
      current.page = prepared?.page || 1; selection = null; tool = 'select';
      $('libraryView').hidden = true; $('editorView').hidden = false; $('editorBreadcrumb').hidden = false;
      $('examTitle').value = current.title;
      $('documentName').textContent = current.template?.name || 'Aucun PDF importé';
      $('importButton').textContent = pdf ? 'Remplacer le PDF' : 'Importer un PDF';
      $('emptyDocument').hidden = !!pdf; $('paper').hidden = !pdf;
      if (prepared) applyRendered(prepared.rendered);
      paperSize(); renderStats(); renderConfiguration(); renderNavigation();
      await applyTab(['copies', 'identities', 'grading', 'results'].includes(current.activeTab) ? current.activeTab : 'configuration');
      if (store.persistent) saveStatus('Examen chargé'); else memoryStatus();
      await store.setSetting('activeExamId', id); notice();
    } catch (error) { notice(error.message, true); }
    finally { locked = false; sync(); }
  }
  async function showLibrary() {
    if (locked || generating || batchBusy || identityBusy || gradingBusy) return;
    locked = true; sync(); await batches.close(); await identities.close(); await grading.close(); results.close(); await flush();
    current = null; documentData = null; selection = null;
    if (pdf) void pdf.destroy(); pdf = null;
    $('editorView').hidden = true; $('editorBreadcrumb').hidden = true; $('libraryView').hidden = false;
    try { await store.setSetting('activeExamId', null); } catch { notice('La préférence d’affichage n’a pas pu être sauvegardée.', true); }
    locked = false; renderLibrary();
  }
  async function changePage(pageNumber) {
    const page = clamp(pageNumber, 1, pdf?.numPages || 1);
    if (!pdf || locked || generating || current.page === page) return;
    locked = true; sync(); $('renderProgress').hidden = false;
    try {
      const rendered = await renderIntoCanvas(pdf, page); current.page = page; applyRendered(rendered);
      paperSize(); renderOverlays(); updateCrop(); change(); $('viewerViewport').scrollTop = 0; $('viewerViewport').scrollLeft = 0;
    } catch (error) { notice(`Page illisible : ${error.message}`, true); }
    finally { locked = false; $('renderProgress').hidden = true; sync(); }
  }
  async function selectZone(type, id) {
    if (locked || generating || !current) return;
    const q = type === 'question' ? current.questions.find(q => q.id === id) : null;
    const region = type === 'name' ? current.nameRegion : q?.region;
    if (region && pdf && region.page !== current.page) await changePage(region.page);
    if (region && region.page !== current.page) return;
    selection = { type, id }; tool = 'select'; renderConfiguration();
    if (!region && pdf) { tool = type === 'name' ? 'name' : 'redraw'; sync(); }
  }
  function setTool(mode) { if (!pdf || locked || generating) return; tool = mode; sync(); }
  function positionBox(box, region) {
    box.style.left = `${region.x * 100}%`; box.style.top = `${region.y * 100}%`;
    box.style.width = `${region.w * 100}%`; box.style.height = `${region.h * 100}%`;
  }
  function drawActive(region) {
    $('selectionBox').hidden = !region || region.page !== current?.page;
    if ($('selectionBox').hidden) return;
    positionBox($('selectionBox'), region);
    const name = tool === 'name' || (tool !== 'question' && selection?.type === 'name');
    $('selectionBox').classList.toggle('question-region', !name);
    $('selectionLabel').textContent = name ? 'Prénom Nom' : tool === 'question' ? 'Nouvelle question' : question()?.title || 'Question';
    $('selectionLabel').style.top = region.y < 0.035 ? '0px' : '-23px';
  }
  function renderOverlays() {
    $('otherRegions').replaceChildren();
    if (!current || !pdf) { $('selectionBox').hidden = true; return; }
    const regions = [{ type: 'name', region: current.nameRegion, title: 'Prénom Nom' }, ...current.questions.map((q, index) => ({ type: 'question', id: q.id, region: q.region, title: `Q${index + 1}` }))];
    for (const entry of regions) {
      if (!entry.region || entry.region.page !== current.page || (selection?.type === entry.type && (entry.type === 'name' || selection.id === entry.id))) continue;
      const box = node('div', `region-ghost${entry.type === 'name' ? ' name-region' : ''}`);
      box.dataset.zoneType = entry.type; if (entry.id) box.dataset.questionId = entry.id;
      box.setAttribute('aria-label', entry.title); positionBox(box, entry.region); box.append(node('span', '', entry.title)); $('otherRegions').append(box);
    }
    drawActive(activeRegion());
  }
  function cropRegion(source, region) {
    const left = Math.floor(region.x * source.width), top = Math.floor(region.y * source.height);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.min(source.width, Math.ceil((region.x + region.w) * source.width)) - left);
    canvas.height = Math.max(1, Math.min(source.height, Math.ceil((region.y + region.h) * source.height)) - top);
    canvas.getContext('2d').drawImage(source, left, top, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height);
    return canvas;
  }
  function updateCrop() {
    const region = activeRegion(); const visible = !!pdf && region?.page === current?.page;
    $('regionDetails').hidden = !visible;
    if (!visible) { $('cropImage').removeAttribute('src'); return; }
    const canvas = cropRegion($('pdfCanvas'), region);
    $('cropImage').src = canvas.toDataURL('image/png'); $('cropDimensions').textContent = `${canvas.width} × ${canvas.height} px · page ${region.page}`;
    for (const [id, name] of [['regionX', 'x'], ['regionY', 'y'], ['regionW', 'w'], ['regionH', 'h']]) $(id).value = (region[name] * 100).toFixed(1);
  }
  function commitRegion(region, drawing = false) {
    if (drawing && tool === 'question' && region) {
      const q = freshQuestion(current.questions.length + 1); q.region = region; current.questions.push(q); selection = { type: 'question', id: q.id };
    } else if ((drawing && tool === 'name') || selection?.type === 'name') { current.nameRegion = region; selection = { type: 'name' }; }
    else if (question()) question().region = region;
    tool = 'select'; renderConfiguration(); change(); sync();
  }
  function point(event) { const r = $('selectionLayer').getBoundingClientRect(); return { x: clamp((event.clientX - r.left) / r.width, 0, 1), y: clamp((event.clientY - r.top) / r.height, 0, 1) }; }
  $('selectionLayer').addEventListener('pointerdown', event => {
    if (!pdf || locked || generating || event.button !== 0 || drag) return;
    event.preventDefault();
    const ghost = event.target.closest('[data-zone-type]');
    if (tool === 'select' && ghost) { selection = { type: ghost.dataset.zoneType, id: ghost.dataset.questionId }; renderConfiguration(); }
    const region = activeRegion();
    const inside = event.target.closest('#selectionBox') || ghost;
    const mode = tool !== 'select' ? 'draw' : event.target.dataset.handle || (inside && region?.page === current.page ? 'move' : null);
    if (!mode) return;
    drag = { start: point(event), original: region ? { ...region } : null, draft: null, mode, pointerId: event.pointerId };
    $('selectionLayer').setPointerCapture(event.pointerId);
  });
  $('selectionLayer').addEventListener('pointermove', event => {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const p = point(event), dx = p.x - drag.start.x, dy = p.y - drag.start.y, original = drag.original;
    if (drag.mode === 'draw') drag.draft = { page: current.page, x: Math.min(drag.start.x, p.x), y: Math.min(drag.start.y, p.y), w: Math.abs(dx), h: Math.abs(dy) };
    else if (drag.mode === 'move') drag.draft = { ...original, x: clamp(original.x + dx, 0, 1 - original.w), y: clamp(original.y + dy, 0, 1 - original.h) };
    else {
      let x1 = original.x, y1 = original.y, x2 = original.x + original.w, y2 = original.y + original.h;
      if (drag.mode.includes('w')) x1 = p.x; if (drag.mode.includes('e')) x2 = p.x;
      if (drag.mode.includes('n')) y1 = p.y; if (drag.mode.includes('s')) y2 = p.y;
      drag.draft = { page: current.page, x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
    }
    drawActive(drag.draft);
  });
  function finishDrag(event, cancel = false) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const draft = drag.draft, drawing = drag.mode === 'draw'; drag = null;
    if ($('selectionLayer').hasPointerCapture(event.pointerId)) $('selectionLayer').releasePointerCapture(event.pointerId);
    const r = $('selectionLayer').getBoundingClientRect();
    if (!cancel && draft && draft.w * r.width >= 6 && draft.h * r.height >= 6) { commitRegion(draft, drawing); $('selectionBox').focus({ preventScroll: true }); }
    else renderOverlays();
  }
  $('selectionLayer').addEventListener('pointerup', event => finishDrag(event));
  $('selectionLayer').addEventListener('pointercancel', event => finishDrag(event, true));
  document.addEventListener('keydown', event => { if (event.key === 'Escape' && drag) finishDrag({ pointerId: drag.pointerId }, true); });
  $('selectionBox').addEventListener('keydown', event => {
    const region = activeRegion(); if (!region || locked || generating) return;
    if (['Delete', 'Backspace'].includes(event.key)) { event.preventDefault(); commitRegion(null); return; }
    const vector = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
    if (!vector) return; event.preventDefault();
    const box = $('selectionLayer').getBoundingClientRect(), step = event.shiftKey ? 10 : 1;
    commitRegion({ ...region, x: clamp(region.x + vector[0] * step / box.width, 0, 1 - region.w), y: clamp(region.y + vector[1] * step / box.height, 0, 1 - region.h) });
  });
  for (const id of ['regionX', 'regionY', 'regionW', 'regionH']) $(id).addEventListener('change', () => {
    const values = ['regionX', 'regionY', 'regionW', 'regionH'].map(id => $(id).valueAsNumber / 100);
    if (!values.every(Number.isFinite)) { updateCrop(); return; }
    let [x, y, w, h] = values; w = clamp(w, 0.001, 1); h = clamp(h, 0.001, 1); x = clamp(x, 0, 1 - w); y = clamp(y, 0, 1 - h);
    commitRegion({ page: current.page, x, y, w, h });
  });
  async function confirmAction(title, message, label) {
    $('confirmTitle').textContent = title; $('confirmMessage').textContent = message; $('confirmAccept').textContent = label;
    $('confirmDialog').showModal(); return new Promise(resolve => { confirmResolve = resolve; });
  }
  function finishConfirm(value) { $('confirmDialog').close(); confirmResolve?.(value); confirmResolve = null; }
  $('confirmAccept').addEventListener('click', () => finishConfirm(true)); $('confirmCancel').addEventListener('click', () => finishConfirm(false));
  $('confirmDialog').addEventListener('cancel', event => { event.preventDefault(); finishConfirm(false); });
  async function importPdf(file) {
    if (!file || !current || locked || generating) return;
    if (store.listBatches(current.id).length) { notice('Cet examen contient des lots de copies. Supprimez-les ou créez un autre examen avant de remplacer sa feuille réponse.', true); return; }
    if (current.template && !await confirmAction('Remplacer la feuille réponse ?', 'Les zones devront être redessinées. Les énoncés, réponses attendues et barèmes seront conservés.', 'Remplacer le PDF')) return;
    locked = true; sync(); $('renderProgress').hidden = false;
    try {
      if (file.size > MAX_BYTES) throw new Error('Le PDF dépasse la limite de 80 Mo.');
      const data = { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
      const prepared = await prepareDocument(data);
      const oldPdf = pdf; pdf = prepared.pdf; documentData = data; dirtyDocuments.set(current.id, data);
      if (oldPdf) void oldPdf.destroy();
      current.template = { name: data.name, pageCount: pdf.numPages }; current.page = 1; current.fit = true;
      current.nameRegion = null; current.questions.forEach(q => { q.region = null; }); selection = null; tool = 'name';
      applyRendered(prepared.rendered); $('emptyDocument').hidden = true; $('paper').hidden = false;
      $('documentName').textContent = data.name; $('importButton').textContent = 'Remplacer le PDF';
      paperSize(); renderConfiguration(); change(); await flush(); notice('Feuille réponse importée. Définissez maintenant la zone Prénom Nom.');
    } catch (error) { notice(`Import impossible : ${error.message}`, true); }
    finally { locked = false; $('renderProgress').hidden = true; sync(); }
  }
  function openSettings() { $('apiKey').value = key; $('analysisModel').value = models.analysis; $('gradingReasoningEffort').value = gradingReasoningEffort; $('gradingConcurrency').value = gradingConcurrency; $('settingsDialog').showModal(); }
  async function generate(kind) {
    const q = question(); if (!q || locked || generating) return;
    if (kind === 'expected' && (!pdf || !q.region)) return;
    if (!key.trim()) { openSettings(); return; }
    clearProposal(); generating = true; controller = new AbortController(); sync();
    let expired = false;
    const timer = setTimeout(() => { expired = true; controller.abort(); }, clamp(Number(config.timeoutMs) || 90000, 1000, 180000));
    $('aiStatus').textContent = `Proposition en cours avec ${models.analysis}…`;
    try {
      let image;
      if (kind === 'expected') {
        const source = q.region.page === current.page ? $('pdfCanvas') : (await renderIntoCanvas(pdf, q.region.page)).canvas;
        image = cropRegion(source, q.region).toDataURL('image/png');
      }
      controller.signal.throwIfAborted();
      const result = await ExamAI.propose({ kind, question: structuredClone(q), image, key: key.trim(), model: models.analysis, signal: controller.signal });
      controller.signal.throwIfAborted();
      if (kind === 'expected') {
        q.expectedAnswer = result.expectedAnswer;
        $('expectedAnswer').value = q.expectedAnswer;
        change();
        $('aiStatus').textContent = 'Réponse attendue insérée. Vous pouvez la modifier directement.';
        $('expectedAnswer').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } else {
        proposal = { questionId: q.id, result };
        $('proposalHeading').textContent = 'Proposition de barème';
        $('proposalContent').textContent = result.criteria.map(c => `${number(c.points)} pt — ${c.description}`).join('\n\n');
        $('proposalBox').hidden = false; $('aiStatus').textContent = 'Proposition reçue. Le barème ne sera modifié qu’après validation.';
        $('proposalBox').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    } catch (error) {
      $('aiStatus').classList.add('error');
      $('aiStatus').textContent = error.name === 'AbortError' ? expired ? 'Délai dépassé. Aucun champ modifié.' : 'Génération annulée. Aucun champ modifié.' : error instanceof TypeError ? 'Connexion à OpenAI impossible. Vérifiez Internet et l’accès à l’API depuis ce navigateur.' : error.message;
    } finally { clearTimeout(timer); controller = null; generating = false; sync(); }
  }
  function bytesToBase64(bytes) { const parts = []; for (let i = 0; i < bytes.length; i += 32768) parts.push(String.fromCharCode(...bytes.subarray(i, i + 32768))); return btoa(parts.join('')); }
  function download(blob, name) { const url = URL.createObjectURL(blob), a = node('a'); a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 10000); }
  async function flushAll() { await batches.flush(); await identities.flush(); await grading.flush(); await flush(); }
  async function exportAnnotatedPDF(batchId) {
    if (!current || locked || generating || batchBusy || identityBusy || gradingBusy) return;
    locked = true; pdfExportBusy = true; results.exportingPDF = true; results.pdfCancelled = false; pdfExportController = new AbortController(); sync();
    $('pdfExportStatus').textContent = 'Préparation de l’export PDF…';
    try {
      await flushAll();
      const selected = store.listBatches(current.id).filter(b => !batchId || b.id === batchId);
      const options = { exam: structuredClone(current), batches: structuredClone(selected), loadSource: id => store.getBatchDocument(id), signal: pdfExportController.signal, onProgress: text => { $('pdfExportStatus').textContent = text; } };
      const output = await AnnotatedPDF.create(options);
      if (pdfExportController.signal.aborted) throw new DOMException('Export annulé.', 'AbortError');
      download(new Blob([output.bytes], { type: 'application/pdf' }), AnnotatedPDF.filename(current.title, batchId ? selected[0].title : 'tous_les_lots'));
      $('pdfExportStatus').textContent = `PDF exporté : ${output.pageCount} page(s), ${selected.length} lot(s).${output.incomplete ? ` ${output.incomplete} copie(s) à compléter : les notes ou identités manquantes sont signalées dans les annotations.` : ''}`;
    } catch (error) { $('pdfExportStatus').textContent = error.name === 'AbortError' ? 'Export PDF annulé. Aucun fichier créé.' : `Export PDF impossible : ${error.message}`; }
    finally { pdfExportController = null; pdfExportBusy = false; results.exportingPDF = false; locked = false; sync(); }
  }
  async function saveNow() {
    if (!current || locked || generating || batchBusy || identityBusy || gradingBusy) return;
    locked = true; sync();
    try {
      await flushAll(); await store.retryExam(current.id);
      lastSavedRevision = revision; dirtyDocuments.delete(current.id); batches.dirty = false;
      batches.saveError = identities.saveError = grading.saveError = false;
      saveStatus('Examen et copies enregistrés'); notice('La configuration, les PDF, les attributions et les corrections sont enregistrés dans ce navigateur.');
    } catch (error) { memoryStatus(); notice(error.message, true); }
    finally { locked = false; sync(); }
  }
  async function verifySavedExam() {
    if (!current || locked || generating || batchBusy || identityBusy || gradingBusy) return;
    locked = true; results.auditing = true; results.cancelled = false; sync();
    $('savedVerificationStatus').textContent = 'Vérification de la sauvegarde locale…';
    try {
      await flushAll();
      if (!store.persistent || store.hasUnsaved(current.id)) throw new Error('Des données restent en mémoire. Utilisez Sauvegarder maintenant ou exportez une sauvegarde JSON.');
      const saved = await store.readSavedMetadata(current.id), expected = store.listBatches(current.id);
      if (JSON.stringify(saved.exam) !== JSON.stringify(current) || JSON.stringify(saved.batches) !== JSON.stringify(expected)) throw new Error('Les données enregistrées diffèrent des données en mémoire. Sauvegardez à nouveau puis recommencez.');
      const files = [];
      if (current.template) files.push({ id: current.id, batch: false, name: current.template.name, pages: current.template.pageCount, hash: await BatchPDF.hash(documentData.bytes) });
      for (const batch of expected) files.push({ id: batch.id, batch: true, name: batch.sourceName, pages: batch.pageCount, hash: batch.hash });
      for (const [index, file] of files.entries()) {
        if (results.cancelled) break;
        $('savedVerificationStatus').textContent = `Vérification du PDF ${index + 1} / ${files.length} : ${file.name}`;
        const source = await store.readSavedDocument(file.id, file.batch);
        if (!source || !(source.bytes instanceof Uint8Array) || source.name !== file.name || await BatchPDF.hash(source.bytes) !== file.hash) throw new Error(`Le PDF enregistré « ${file.name} » est absent ou différent. Restaurez une sauvegarde JSON antérieure ; les notes restent exportables en CSV.`);
        let checkedPdf;
        try { checkedPdf = await BatchPDF.open(source); if (checkedPdf.numPages !== file.pages) throw new Error(`Le nombre de pages du PDF « ${file.name} » est incohérent.`); }
        finally { if (checkedPdf) await checkedPdf.destroy(); }
      }
      $('savedVerificationStatus').textContent = results.cancelled ? 'Vérification annulée. Les données sont conservées.' : `Sauvegarde locale vérifiée à ${new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })} : ${files.length} PDF, ${expected.length} lot(s), ${expected.reduce((n, b) => n + b.copies.length, 0)} copie(s). Les fichiers, les attributions et les corrections enregistrés correspondent aux données en mémoire.`;
    } catch (error) { $('savedVerificationStatus').textContent = `Vérification non aboutie : ${error.message}`; }
    finally { results.auditing = false; locked = false; sync(); }
  }
  async function exportExam(batchId, examId = current?.id) {
    const exam = exams.find(exam => exam.id === examId);
    if (!exam || locked || generating || batchBusy || identityBusy || gradingBusy) return;
    locked = true; sync();
    try {
      await batches.flush(); await identities.flush(); await grading.flush(); await flush();
      const data = current?.id === exam.id ? documentData : await store.getDocument(exam.id);
      if (exam.template && !data) throw new Error('La feuille réponse enregistrée est introuvable. Restaurez une sauvegarde de cet examen.');
      const bundles = []; let size = data?.bytes.length || 0;
      for (const batch of store.listBatches(exam.id).filter(b => !batchId || b.id === batchId)) {
        const source = await store.getBatchDocument(batch.id);
        if (!source) throw new Error('Un PDF de lot est introuvable.');
        if (!(source.bytes instanceof Uint8Array) || await BatchPDF.hash(source.bytes) !== batch.hash) throw new Error(`Le PDF du lot « ${batch.title} » est différent de l’original. Restaurez une sauvegarde antérieure ; les notes restent exportables en CSV.`);
        size += source.bytes.length;
        if (size * 1.4 > 512 * 1024 * 1024) throw new Error('La sauvegarde dépasse 512 Mo. Utilisez « Exporter ce lot » pour sauvegarder les lots séparément.');
        bundles.push({ batch, document: { name: source.name, bytes: bytesToBase64(source.bytes) } });
      }
      const backup = { format: 'copies-exam', version: 3, exam: structuredClone(exam), document: data ? { name: data.name, bytes: bytesToBase64(data.bytes) } : null, batches: bundles };
      const file = new Blob([JSON.stringify(backup)], { type: 'application/json' });
      if (file.size > 512 * 1024 * 1024) throw new Error('La sauvegarde dépasse 512 Mo. Exportez les lots séparément.');
      download(file, `${exam.title.replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 80) || 'examen'}.json`);
      notice(batchId ? 'Examen exporté avec le lot sélectionné, ses attributions et ses corrections.' : 'Examen exporté avec sa feuille réponse, ses copies, leurs attributions et leurs corrections.');
    } catch (error) { notice(`Export impossible : ${error.message}`, true); }
    finally { locked = false; sync(); }
  }
  function validateRegion(value, pageCount) {
    if (!value) return null;
    const { page, x, y, w, h } = value;
    if (!Number.isSafeInteger(page) || page < 1 || page > pageCount || ![x, y, w, h].every(Number.isFinite) || x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > 1.000001 || y + h > 1.000001) throw new Error('Une zone contient des coordonnées invalides.');
    return { page, x, y, w, h };
  }
  const text = (value, limit) => typeof value === 'string' ? value.slice(0, limit) : '';
  function validateExam(value, pages) {
    if (!value || value.version !== 2 || !text(value.title, 200).trim() || !Array.isArray(value.questions) || value.questions.length > 1000) throw new Error('Configuration d’examen invalide.');
    const exam = freshExam(text(value.title, 200).trim());
    exam.roster = IdentityCore.validateRoster(value.roster);
    exam.rosterSource = text(value.rosterSource, 250); exam.rosterImportedAt = text(value.rosterImportedAt, 100);
    exam.nameRegion = validateRegion(value.nameRegion, pages);
    exam.questions = value.questions.map((source, index) => {
      if (!Array.isArray(source.criteria) || source.criteria.length > 100) throw new Error('Barème invalide.');
      const q = freshQuestion(index + 1);
      q.title = text(source.title, 140); q.statement = text(source.statement, 20000); q.expectedAnswer = text(source.expectedAnswer, 30000); q.region = validateRegion(source.region, pages);
      if (source.maxPoints !== null && (!Number.isFinite(source.maxPoints) || source.maxPoints < 0 || source.maxPoints > 10000)) throw new Error('Nombre de points invalide.');
      q.maxPoints = source.maxPoints;
      q.criteria = source.criteria.map(c => {
        if (c.points !== null && (!Number.isFinite(c.points) || c.points < 0 || c.points > 10000)) throw new Error('Points de critère invalides.');
        return { id: uid(), description: text(c.description, 6000), points: c.points };
      });
      return q;
    });
    return exam;
  }
  function fromPrototype(legacy, pages) {
    const exam = freshExam('Examen du prototype'); exam.origin = 'prototype-v1';
    for (const [page, region] of Object.entries(legacy.regions || {})) {
      const q = freshQuestion(exam.questions.length + 1); q.region = validateRegion({ ...region, page: Number(page) }, pages); exam.questions.push(q);
    }
    return exam;
  }
  async function importBackup(file) {
    if (!file || locked || generating) return;
    locked = true; sync(); let prepared;
    try {
      await batches.flush(); await identities.flush(); await grading.flush(); await flush();
      if (file.size > 512 * 1024 * 1024) throw new Error('Sauvegarde supérieure à 512 Mo.');
      const backup = JSON.parse(await file.text());
      let data, candidate;
      if (backup.format === 'copies-exam' && [2, 3].includes(backup.version)) {
        if (backup.document) data = decodeDocument(backup.document);
        if (data) prepared = await prepareDocument(data);
        candidate = validateExam(backup.exam, prepared?.pdf.numPages || 0);
      } else if (backup.format === 'copies-local-prototype' && backup.version === 1 && backup.session?.document) {
        data = decodeDocument(backup.session.document); prepared = await prepareDocument(data); candidate = fromPrototype(backup.session, prepared.pdf.numPages);
      } else throw new Error('Ce fichier n’est pas une sauvegarde de Copies.');
      if (data) candidate.template = { name: data.name, pageCount: prepared.pdf.numPages };
      const bundles = [];
      if (backup.version === 3) {
        if (!Array.isArray(backup.batches) || backup.batches.length > 1000) throw new Error('Liste de lots invalide.');
        const questionMap = Object.fromEntries(backup.exam.questions.map((q, i) => [q.id, candidate.questions[i].id]));
        const studentMap = Object.fromEntries((backup.exam.roster || []).map((p, i) => [p.id, candidate.roster[i].id]));
        for (const bundle of backup.batches) {
          const source = decodeDocument(bundle.document); let sourcePdf;
          try {
            sourcePdf = await BatchPDF.open(source);
            const batch = BatchCore.validateBatch(bundle.batch, candidate, sourcePdf.numPages, questionMap, studentMap);
            batch.sourceName = source.name; batch.hash = await BatchPDF.hash(source.bytes);
            if (bundle.batch.reviewedAt && bundle.batch.layoutKey === BatchCore.layoutKey(backup.exam) && !BatchCore.reviewIssues(batch, candidate).length && !batch.groupingDraft) {
              batch.reviewedAt = String(bundle.batch.reviewedAt).slice(0, 100); batch.layoutKey = BatchCore.layoutKey(candidate);
            }
            bundles.push({ batch, document: source });
          } finally { if (sourcePdf) await sourcePdf.destroy(); }
        }
      }
      Object.assign(candidate, { batchCount: bundles.length, copyCount: bundles.reduce((sum, b) => sum + b.batch.copies.length, 0) });
      await store.importExam(candidate, data, bundles); exams.push(candidate);
      if (!store.persistent && data) dirtyDocuments.set(candidate.id, data);
      locked = false; await openExam(candidate.id); notice('Examen importé comme un nouvel examen. Les examens existants sont conservés.');
    } catch (error) { notice(`Restauration impossible : ${error.message}`, true); }
    finally { if (prepared) void prepared.pdf.destroy(); locked = false; renderLibrary(); }
  }
  function decodeDocument(source) {
    if (!source || typeof source.bytes !== 'string' || source.bytes.length > MAX_BYTES * 1.4 || !/^[A-Za-z0-9+/]*={0,2}$/.test(source.bytes)) throw new Error('PDF de sauvegarde invalide.');
    return { name: text(source.name, 250) || 'feuille-reponse.pdf', bytes: Uint8Array.from(atob(source.bytes), c => c.charCodeAt(0)) };
  }
  async function migratePrototype() {
    if (exams.some(e => e.origin === 'prototype-v1') || await store.getSetting('prototypeMigrated')) return false;
    const legacy = await store.readPrototype();
    if (!legacy?.document?.bytes) { await store.setSetting('prototypeMigrated', true); return false; }
    let prepared;
    try {
      const data = { name: text(legacy.document.name, 250), bytes: new Uint8Array(legacy.document.bytes) };
      prepared = await prepareDocument(data);
      const exam = fromPrototype(legacy, prepared.pdf.numPages); exam.template = { name: data.name, pageCount: prepared.pdf.numPages };
      await store.save(exam, data); exams.push(exam); await store.setSetting('prototypeMigrated', true); return true;
    } finally { if (prepared) void prepared.pdf.destroy(); }
  }
  $('createForm').addEventListener('submit', async event => {
    event.preventDefault(); if (locked || generating) return;
    const title = $('newExamTitle').value.trim(); if (!title) { $('newExamTitle').focus(); return; }
    $('createExamSubmit').disabled = true; locked = true; sync();
    try { await flush(); const exam = freshExam(title); await store.save(exam); exams.push(exam); $('createDialog').close(); locked = false; await openExam(exam.id); }
    catch (error) { notice(`Création impossible : ${error.message}`, true); }
    finally { locked = false; $('createExamSubmit').disabled = false; sync(); }
  });
  for (const id of ['newExamButton', 'firstExamButton']) $(id).addEventListener('click', () => { $('newExamTitle').value = ''; $('createDialog').showModal(); });
  for (const button of document.querySelectorAll('[data-close]')) button.addEventListener('click', () => $(button.dataset.close).close());
  for (const id of ['libraryButton', 'breadcrumbHome']) $(id).addEventListener('click', () => { void showLibrary(); });
  $('settingsButton').addEventListener('click', openSettings);
  $('settingsForm').addEventListener('submit', async event => {
    event.preventDefault();
    if (!$('analysisModel').value.trim() || !validReasoningEffort($('gradingReasoningEffort').value) || !validGradingConcurrency(Number($('gradingConcurrency').value))) return;
    key = $('apiKey').value.trim(); models = { analysis: $('analysisModel').value.trim() };
    gradingReasoningEffort = $('gradingReasoningEffort').value;
    gradingConcurrency = Number($('gradingConcurrency').value);
    try { await store.setSetting('models', models); await store.setSetting('gradingReasoningEffort', gradingReasoningEffort); await store.setSetting('gradingConcurrency', gradingConcurrency); } catch { notice('Les réglages GPT sont conservés pour cette session seulement.', true); }
    $('settingsDialog').close();
    sync();
  });
  $('examTitle').addEventListener('input', () => { if ($('examTitle').value.trim()) { current.title = $('examTitle').value.trim(); change(); } });
  $('examTitle').addEventListener('blur', () => { $('examTitle').value = current?.title || ''; });
  for (const [id, field] of [['questionTitle', 'title'], ['statement', 'statement'], ['expectedAnswer', 'expectedAnswer'], ['maxPoints', 'maxPoints']]) $(id).addEventListener('input', () => {
    const q = question(); if (!q) return;
    q[field] = field === 'maxPoints' ? Number.isFinite($(id).valueAsNumber) && $(id).valueAsNumber >= 0 && $(id).valueAsNumber <= 10000 ? $(id).valueAsNumber : null : $(id).value;
    clearProposal(); change(); renderOverlays(); sync();
  });
  $('questionForm').addEventListener('submit', event => event.preventDefault());
  $('addCriterion').addEventListener('click', () => { const q = question(); if (!q || q.criteria.length >= 100) return; q.criteria.push({ id: uid(), description: '', points: 0 }); clearProposal(); renderCriteria(); change(); sync(); });
  $('toolSelect').addEventListener('click', () => setTool('select')); $('toolName').addEventListener('click', () => setTool('name')); $('toolQuestion').addEventListener('click', () => setTool('question')); $('redrawName').addEventListener('click', () => setTool('name'));
  $('previousPage').addEventListener('click', () => { void changePage(current.page - 1); }); $('nextPage').addEventListener('click', () => { void changePage(current.page + 1); });
  for (const [id, delta] of [['zoomIn', 0.15], ['zoomOut', -0.15]]) $(id).addEventListener('click', () => {
    current.zoom = clamp(Math.round(($('paper').getBoundingClientRect().width / naturalWidth + delta) * 100) / 100, 0.25, 2.5); current.fit = false; paperSize(); change();
  });
  $('fitPage').addEventListener('click', () => { current.fit = true; paperSize(); change(); });
  new ResizeObserver(() => { if (current?.fit) paperSize(); }).observe($('viewerViewport'));
  $('clearSelection').addEventListener('click', () => commitRegion(null));
  for (const id of ['importButton', 'emptyImportButton']) $(id).addEventListener('click', () => $('pdfInput').click());
  $('pdfInput').addEventListener('change', event => { const file = event.target.files[0]; event.target.value = ''; void importPdf(file); });
  $('viewerViewport').addEventListener('dragover', event => { event.preventDefault(); if (!locked && !generating) $('viewerViewport').classList.add('dragover'); });
  $('viewerViewport').addEventListener('dragleave', event => { if (!$('viewerViewport').contains(event.relatedTarget)) $('viewerViewport').classList.remove('dragover'); });
  $('viewerViewport').addEventListener('drop', event => { event.preventDefault(); $('viewerViewport').classList.remove('dragover'); void importPdf(event.dataTransfer.files[0]); });
  window.addEventListener('dragover', event => event.preventDefault()); window.addEventListener('drop', event => event.preventDefault());
  $('generateExpected').addEventListener('click', () => { void generate('expected'); }); $('generateRubric').addEventListener('click', () => { void generate('rubric'); });
  $('cancelGeneration').addEventListener('click', () => controller?.abort()); $('discardProposal').addEventListener('click', clearProposal);
  $('applyProposal').addEventListener('click', () => {
    const q = question(); if (!proposal || !q || proposal.questionId !== q.id) return;
    q.criteria = proposal.result.criteria.map(c => ({ id: uid(), description: c.description, points: c.points }));
    renderConfiguration(); change(); sync();
  });
  $('exportExam').addEventListener('click', () => { void exportExam(); });
  $('saveNow').addEventListener('click', () => { void saveNow(); });
  $('importBackupButton').addEventListener('click', () => $('backupInput').click());
  $('backupInput').addEventListener('change', event => { const file = event.target.files[0]; event.target.value = ''; void importBackup(file); });
  $('deleteQuestion').addEventListener('click', async () => {
    const q = question(); if (!q || !await confirmAction('Supprimer cette question ?', 'Sa zone, son énoncé et son barème seront supprimés.', 'Supprimer la question')) return;
    current.questions = current.questions.filter(item => item.id !== q.id); selection = null; renderConfiguration(); change(); sync();
  });
  async function applyTab(tab) {
    // Workspaces keep batch snapshots: close inactive ones before loading
    // another to prevent stale saves from erasing identities or grades.
    if (tab !== 'copies') await batches.close();
    if (tab !== 'identities') await identities.close();
    if (tab !== 'grading') await grading.close();
    if (tab !== 'results') results.close();
    $('examHeadingLabel').textContent = tab === 'copies' ? 'COPIES DE L’EXAMEN' : tab === 'identities' ? 'ATTRIBUTION DES COPIES' : tab === 'grading' ? 'CORRECTION DES COPIES' : tab === 'results' ? 'RÉSULTATS DE L’EXAMEN' : 'CONFIGURATION DE L’EXAMEN';
    $('configurationContent').hidden = tab !== 'configuration'; $('batchesView').hidden = tab !== 'copies'; $('identitiesView').hidden = tab !== 'identities'; $('gradingView').hidden = tab !== 'grading'; $('resultsView').hidden = tab !== 'results';
    for (const [id, value] of [['configurationTab', 'configuration'], ['batchesTab', 'copies'], ['identitiesTab', 'identities'], ['gradingTab', 'grading'], ['resultsTab', 'results']]) { $(id).classList.toggle('active', tab === value); $(id).setAttribute('aria-pressed', tab === value); }
    if (tab === 'copies') await batches.show(current); else if (tab === 'identities') await identities.show(current); else if (tab === 'grading') await grading.show(current); else if (tab === 'results') await results.show(current); else paperSize();
  }
  async function showIdentityCopy(batchId, copyId, page, zoneId = 'name') {
    if (locked || generating || batchBusy || identityBusy || gradingBusy || !current) return;
    locked = true; sync();
    try {
      current.activeTab = 'copies'; await applyTab('copies'); await batches.openBatch(batchId);
      const index = batches.batch?.copies.findIndex(c => c.id === copyId);
      if (index >= 0) {
        await batches.openCopy(index, Math.max(0, (page || current.nameRegion?.page || 1) - 1));
        batches.selectedZone = zoneId; batches.drawZones();
      }
      change(); await flush();
    } catch (error) { notice(error.message, true); }
    finally { locked = false; sync(); }
  }
  async function showResultTarget(tab, batchId, copyId, questionId) {
    if (locked || generating || batchBusy || identityBusy || gradingBusy || !current) return;
    locked = true; sync();
    try {
      if (questionId) current.gradeQuestionId = questionId;
      current.activeTab = tab; await applyTab(tab);
      const workspace = tab === 'grading' ? grading : identities, prefix = tab === 'grading' ? 'grading' : 'identity';
      $(prefix + 'Batch').value = batchId; workspace.page = 0; workspace.filter();
      const index = workspace.filtered.findIndex(item => item.copy.id === copyId);
      if (index >= 0) { workspace.page = Math.floor(index / (workspace.pageSize ?? 20)); workspace.render(); }
      const row = [...$(prefix + 'Rows').children].find(n => n.dataset.copyId === copyId); row?.scrollIntoView({ block: 'center' });
      change(); await flush();
    } catch (error) { notice(error.message, true); }
    finally { locked = false; sync(); }
  }
  for (const [id, tab] of [['configurationTab', 'configuration'], ['batchesTab', 'copies'], ['identitiesTab', 'identities'], ['gradingTab', 'grading'], ['resultsTab', 'results']]) $(id).addEventListener('click', async () => {
    if (locked || generating || batchBusy || identityBusy || gradingBusy || !current) return;
    locked = true; sync();
    try { await batches.flush(); await identities.flush(); await grading.flush(); current.activeTab = tab; change(); await applyTab(tab); await flush(); }
    catch (error) { notice(error.message, true); }
    finally { locked = false; sync(); }
  });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden' && initialized) void (async () => { await batches.flush(); await identities.flush(); await grading.flush(); await flush(); })(); });
  window.addEventListener('beforeunload', event => {
    if (initialized && (generating || batchBusy || identityBusy || gradingBusy || pdfExportBusy || store.hasUnsaved() || dirtyDocuments.size || lastSavedRevision < revision || batches.hasPending || identities.hasPending || grading.hasPending)) { event.preventDefault(); event.returnValue = ''; }
  });
  async function initialize() {
    sync();
    if (!window.pdfjsLib || !window.pdfjsWorker || !store || !window.ExamAI) { notice('Une dépendance locale manque. Conservez tous les fichiers du projet ensemble.', true); return; }
    try {
      exams = await store.init();
      const savedModels = await store.getSetting('models'); if (savedModels?.analysis) models = { analysis: savedModels.analysis };
      const savedReasoningEffort = await store.getSetting('gradingReasoningEffort'); if (validReasoningEffort(savedReasoningEffort)) gradingReasoningEffort = savedReasoningEffort;
      const savedConcurrency = await store.getSetting('gradingConcurrency'); if (validGradingConcurrency(savedConcurrency)) gradingConcurrency = savedConcurrency;
      let migrated = false;
      try { migrated = await migratePrototype(); } catch { notice('La session du prototype n’a pas pu être reprise automatiquement. Vous pouvez importer son export JSON.', true); }
      const activeId = await store.getSetting('activeExamId');
      locked = false; initialized = true;
      if (exams.some(e => e.id === activeId)) await openExam(activeId); else renderLibrary();
      if (migrated) notice('Votre PDF et ses zones du prototype ont été repris dans « Examen du prototype ». La sauvegarde d’origine est conservée.');
      if (!store.persistent) notice('Stockage automatique indisponible. Travaillez en mémoire et exportez vos examens avant de fermer.', true);
    } catch (error) { notice(`Initialisation impossible : ${error.message}`, true); }
    finally { locked = false; initialized = true; sync(); }
  }
  void initialize();
})();
