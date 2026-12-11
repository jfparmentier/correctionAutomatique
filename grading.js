/* Question-by-question review, with the same PDF render/crop path as Copies.
   All saved scores live on copies, alongside their local identity records. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id), C = window.GradingCore;
  const el = (tag, cls = '', text) => { const n = document.createElement(tag); n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const now = () => new Date().toISOString();
  const fmt = n => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 }).format(n);
  const ALL_QUESTIONS = 'all';
  const icon = type => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', {
      edit: 'm16 3 5 5-12 12-6 1 1-6L16 3Zm-2 2 5 5M4 15l5 5',
      image: 'M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5'
    }[type]);
    svg.append(path); return svg;
  };
  window.GradingWorkspace = class {
    constructor(hooks) {
      this.hooks = hooks; this.list = []; this.items = []; this.filtered = []; this.page = 0;
      this.busy = false; this.externalBusy = false; this.saveError = false; this.pending = 0;
      this.saveQueue = Promise.resolve(); this.cropQueue = Promise.resolve(); this.pdfs = new Map(); this.images = new Map(); this.generation = 0; this.keys = new Map();
      $('gradingView').innerHTML = `
        <div class="batch-heading"><h2>Corriger question par question</h2><div class="batch-import-actions"><button id="runGrading" class="button primary" type="button">Corriger les copies</button><button id="cancelGrading" class="button secondary" type="button" hidden>Arrêter la correction</button></div></div>
        <div id="gradingNotice" class="notice" role="status" hidden></div><div id="gradingProgress" class="identity-progress" role="status" hidden></div>
        <section class="grading-question-panel"><label class="field-label" for="gradingQuestion">Question à corriger</label><select id="gradingQuestion" class="full-input"></select><p id="gradingSummary" class="grading-meta"></p><p id="gradingIssues" class="grading-warning" role="status"></p><details id="gradingContext"><summary>Consulter l’énoncé, la réponse attendue et le barème</summary><div id="gradingContextBody"></div></details></section>
        <div class="identity-filters grading-filters"><label>Lot<select id="gradingBatch"><option value="">Tous les lots</option></select></label><label>Note obtenue<select id="gradingScore"><option value="">Toutes les notes</option></select></label><label>État<select id="gradingState"><option value="all">Toutes les copies</option><option value="pending">À corriger</option><option value="review">À vérifier</option><option value="awaiting-validation">À valider</option><option value="validated">Validées</option><option value="manual">Notes manuelles</option></select></label><label class="identity-search">Rechercher<input id="gradingSearch" type="search" placeholder="Étudiant, lot ou n° de copie"></label><button id="rerunGrading" class="button secondary" type="button">Recorriger la sélection</button></div>
        <p id="gradingScope" class="grading-meta"></p><div id="gradingRows" class="grading-rows"></div><div class="identity-pagination grading-pagination"><button id="gradingPrevious" class="button secondary" type="button">Précédentes</button><span id="gradingPage"></span><button id="gradingNext" class="button secondary" type="button">Suivantes</button><button id="validateGrading" class="button primary" type="button" title="Valider toutes les réponses de la sélection, y compris les pages précédentes" hidden>Valider</button></div><p id="gradingValidationStatus" class="grading-meta" role="status" hidden></p>
        <dialog id="gradeEditDialog" aria-label="Modifier la note"><form id="gradeEditForm"><div class="grade-edit-crop"><img id="gradeEditImage" alt="Extrait de réponse à corriger"></div><fieldset class="grade-criteria"><legend>Critères parfaitement validés</legend><div id="gradeCriterionChoices"></div></fieldset><label class="field-label" for="gradeScore">Note calculée <span id="gradeMaximum"></span></label><input id="gradeScore" class="full-input" type="number" min="0" step="any" readonly><label class="field-label" for="gradeComment">Justification</label><textarea id="gradeComment" class="full-input" required maxlength="30000" rows="4"></textarea><p id="gradeEditError" class="grading-warning" role="alert"></p><div class="dialog-actions"><button id="cancelGradeEdit" class="button secondary" type="button">Annuler</button><button id="saveGradeEdit" class="button primary" type="submit">Enregistrer la note</button></div></form></dialog>
        <dialog id="gradeImageDialog" class="crop-image-dialog" aria-labelledby="gradeImageTitle"><div class="crop-image-heading"><h2 id="gradeImageTitle">Extrait de réponse</h2><div class="batch-import-actions"><button id="gradeImageMinus" class="button secondary" type="button" aria-label="Dézoomer vers la page entière">−</button><button id="gradeImagePlus" class="button secondary" type="button" aria-label="Agrandir l’extrait">+</button><button id="closeGradeImage" class="button primary" type="button">Fermer</button></div></div><div id="gradeImageViewport" class="crop-expanded"><img id="gradeExpandedImage" alt="Réponse agrandie"></div></dialog>`;
      const zoneSelect = el('select', 'full-input'); zoneSelect.id = 'gradeImageZone'; zoneSelect.hidden = true; zoneSelect.setAttribute('aria-label', 'Zone de réponse à agrandir');
      $('gradeImageViewport').before(zoneSelect);
      this.observer = new IntersectionObserver(entries => { for (const entry of entries) if (entry.isIntersecting) { this.observer.unobserve(entry.target); void this.loadRow(entry.target); } }, { rootMargin: '300px' });
      this.bind();
    }
    message(text = '', error = false) { $('gradingNotice').textContent = text; $('gradingNotice').hidden = !text; $('gradingNotice').classList.toggle('error', error); }
    setBusy(value) { this.busy = value; this.hooks.busy(value); this.sync(); }
    get hasPending() { return this.pending > 0; }
    async flush() { await this.saveQueue; }
    async save(batch) {
      batch.updatedAt = now(); const snapshot = structuredClone(batch); this.pending++;
      this.hooks.status('Sauvegarde des corrections…', 'saving');
      this.saveQueue = this.saveQueue.catch(() => {}).then(async () => {
        try {
          await this.hooks.store.saveBatch(snapshot);
          if (this.saveError) this.message('Sauvegarde rétablie. Les corrections sont enregistrées.');
          this.saveError = false; this.hooks.changed();
        } catch { this.saveError = true; this.message('Les corrections restent en mémoire. Exportez cet examen avant de fermer.', true); }
        finally {
          this.pending--;
          if (!this.pending) this.hooks.status(this.saveError || !this.hooks.store.persistent ? 'En mémoire · exportez cet examen' : 'Corrections enregistrées', this.saveError || !this.hooks.store.persistent ? 'memory' : 'saved');
        }
      });
      await this.saveQueue;
    }
    async show(exam) {
      await this.close(); this.exam = exam; this.list = this.hooks.store.listBatches(exam.id);
      this.keys = new Map(await Promise.all(exam.questions.map(async q => [q.id, await C.questionKey(q)])));
      $('gradingQuestion').replaceChildren();
      for (const [i, q] of exam.questions.entries()) $('gradingQuestion').add(new Option(`Q${i + 1} · ${q.title}`, q.id));
      if (exam.questions.length) $('gradingQuestion').add(new Option('Toutes les questions restantes', ALL_QUESTIONS));
      if (!exam.questions.length) $('gradingQuestion').add(new Option('Aucune question configurée', ''));
      $('gradingQuestion').value = exam.questions.length && exam.gradeQuestionId === ALL_QUESTIONS ? ALL_QUESTIONS : exam.questions.some(q => q.id === exam.gradeQuestionId) ? exam.gradeQuestionId : exam.questions[0]?.id || '';
      $('gradingBatch').replaceChildren(new Option('Tous les lots', ''));
      for (const batch of this.list) $('gradingBatch').add(new Option(batch.title, batch.id));
      $('gradingState').value = 'all'; $('gradingScore').value = ''; $('gradingSearch').value = ''; this.page = 0; this.validationNotice = ''; this.message(); $('gradingProgress').hidden = true;
      this.renderQuestion(); this.refresh();
    }
    async close() {
      await this.flush(); this.generation++; this.observer.disconnect(); await this.cropQueue.catch(() => {});
      for (const pdf of this.pdfs.values()) await pdf.destroy();
      this.pdfs.clear(); this.images.clear(); this.keys.clear(); this.exam = null; this.list = []; this.items = []; this.filtered = []; this.saveError = false;
      $('gradingRows').replaceChildren(); $('gradeEditDialog').close(); $('gradeImageDialog').close(); this.clearExpandedImage();
    }
    question() { return this.exam?.questions.find(q => q.id === $('gradingQuestion').value); }
    allQuestions() { return $('gradingQuestion').value === ALL_QUESTIONS; }
    questionLabel(q) { return `Q${this.exam.questions.indexOf(q) + 1} · ${q.title}`; }
    renderQuestion() {
      const q = this.question(); $('gradingContextBody').replaceChildren();
      $('gradingIssues').textContent = this.allQuestions() ? this.exam.questions.flatMap(question => {
        const issues = C.issues(question);
        return issues.length ? [`${this.questionLabel(question)} : ${issues.join(' ')} Cette question ne sera pas corrigée tant que sa configuration reste incomplète.`] : [];
      }).join(' ') : C.issues(q).join(' '); $('gradingContext').hidden = !q;
      if (!q) return;
      for (const [label, content] of [['Énoncé', q.statement], ['Réponse attendue', q.expectedAnswer]]) $('gradingContextBody').append(el('h3', '', label), el('p', 'grading-context-text', content || 'À renseigner'));
      const list = el('ol'); for (const criterion of q.criteria) list.append(el('li', '', `${criterion.description || 'Critère à renseigner'} · ${fmt(criterion.points || 0)} point(s)`));
      $('gradingContextBody').append(el('h3', '', `Barème tout ou rien · ${fmt(q.maxPoints || 0)} point(s)`), el('p', 'grading-meta', 'Chaque critère parfaitement validé rapporte tous ses points ; sinon, il rapporte zéro. Aucun point partiel.'), list);
    }
    refresh() {
      if (!this.exam) return;
      const questions = this.allQuestions() ? this.exam.questions : [this.question()]; this.items = [];
      for (const q of questions) {
        let number = 0;
        const validQuestion = C.issues(q).length === 0;
        for (const batch of this.list) {
          const ready = validQuestion && IdentityCore.readyBatch(batch, this.exam);
          for (const [index, copy] of batch.copies.entries()) {
            const ctx = C.context(this.exam, batch, copy, q, this.keys.get(q?.id));
            const record = copy.grades?.[q?.id], data = C.resultState(record, ctx);
            const identity = IdentityCore.assignmentFresh(copy.identity, IdentityCore.context(this.exam, batch, copy), this.exam.roster || []) ? copy.identity.assignment : null;
            const name = identity ? [identity.firstName, identity.lastName].filter(Boolean).join(' ') : copy.identity?.assignment ? 'Identité à revoir' : 'Identité à attribuer';
            const error = record?.error?.sourceKey === ctx.sourceKey ? record.error.message : '';
            const state = data.manualCurrent ? 'manual' : data.validatedCurrent ? 'validated' : data.stale ? 'stale' : data.autoCurrent ? data.needsReview ? 'review' : 'auto' : error ? 'error' : !ready || ctx.error ? 'blocked' : 'pending';
            this.items.push({ batch, copy, question: q, ctx, record, ...data, ready, error, state, name, number: ++number, localNumber: index + 1 });
          }
        }
      }
      const done = this.items.filter(i => i.result).length, review = this.items.filter(i => i.needsReview).length;
      $('gradingSummary').textContent = `${done} / ${this.items.length} ${this.allQuestions() ? 'réponse(s) corrigée(s), toutes questions confondues' : 'copie(s) corrigée(s) pour cette question'} · ${review} à vérifier`;
      this.renderScoreFilter();
      this.filter();
    }
    renderScoreFilter() {
      const selected = $('gradingScore').value, q = this.question();
      const scores = [...new Set(this.items.filter(i => i.result).map(i => i.result.score))].sort((a, b) => a - b);
      // Editing the last copy with a selected score must not silently broaden
      // the selection to every score (including for grouped API requests).
      const missing = selected !== '' && selected !== 'ungraded' && !scores.some(score => String(score) === selected);
      if (missing) { scores.push(Number(selected)); scores.sort((a, b) => a - b); }
      $('gradingScore').replaceChildren(new Option('Toutes les notes', ''));
      for (const score of scores) $('gradingScore').add(new Option(`${fmt(score)}${this.allQuestions() ? ' point(s)' : ` / ${fmt(q?.maxPoints || 0)}`}${missing && String(score) === selected ? ' · aucune copie' : ''}`, String(score)));
      $('gradingScore').add(new Option('Sans note actuelle', 'ungraded'));
      $('gradingScore').value = selected;
    }
    filter() {
      const batch = $('gradingBatch').value, state = $('gradingState').value, score = $('gradingScore').value, search = IdentityCore.normalize($('gradingSearch').value);
      this.filtered = this.items.filter(i => (!batch || i.batch.id === batch) && (score === '' || (score === 'ungraded' ? !i.result : i.result && String(i.result.score) === score)) && (!search || IdentityCore.normalize(`${i.number} ${i.name} ${i.batch.title}`).includes(search)) && (state === 'all' || (state === 'awaiting-validation' ? !!i.result && !i.confirmedCurrent : state === 'manual' ? i.manualCurrent : state === 'validated' ? i.confirmedCurrent : state === 'review' ? ['stale', 'review', 'error', 'blocked'].includes(i.state) : !i.result)));
      this.filtered.sort((a, b) => {
        if (a.question !== b.question) return this.exam.questions.indexOf(a.question) - this.exam.questions.indexOf(b.question);
        if (!!a.result !== !!b.result) return a.result ? -1 : 1;
        return (a.result ? a.result.score - b.result.score : 0) || a.number - b.number;
      });
      this.page = Math.min(this.page, Math.max(0, Math.ceil(this.filtered.length / 20) - 1)); this.render();
    }
    eligible(i) { return i.ready && !i.ctx.error; }
    canCorrect(i) { return this.eligible(i) && i.copy.grades?.[i.question.id]?.manual?.by !== 'manual'; }
    needsGrading(i) { return this.canCorrect(i) && !i.confirmedCurrent && !i.autoCurrent; }
    sync() {
      const busy = this.busy || this.externalBusy;
      for (const n of document.querySelectorAll('#gradingView button,#gradingView input,#gradingView select,#gradingView textarea')) n.disabled = busy;
      $('gradeImageMinus').disabled = busy || !this.expandedPage || this.imageZoom <= this.minimumImageZoom;
      $('gradeImagePlus').disabled = busy || !this.expandedPage || this.imageZoom >= 3;
      $('gradeImageZone').disabled = busy;
      for (const input of document.querySelectorAll('#gradeCriterionChoices input')) input.disabled = busy || Number(input.dataset.points) === 0;
      $('cancelGrading').hidden = !this.running; $('cancelGrading').disabled = !this.running || this.stopRequested;
      const remaining = this.filtered.filter(i => this.needsGrading(i)).length;
      $('runGrading').textContent = `Corriger ${remaining} ${this.allQuestions() ? 'réponse(s)' : 'copie(s)'}`; $('runGrading').disabled = busy || !remaining;
      $('rerunGrading').hidden = !this.filtered.some(i => i.record?.automatic && this.canCorrect(i));
      $('rerunGrading').disabled = busy || !this.filtered.some(i => this.canCorrect(i));
      $('gradingQuestion').disabled = busy || !this.exam?.questions.length;
      $('gradingPrevious').disabled = busy || this.page === 0; $('gradingNext').disabled = busy || (this.page + 1) * 20 >= this.filtered.length;
      const lastPage = this.filtered.length > 0 && (this.page + 1) * 20 >= this.filtered.length;
      const complete = this.filtered.length > 0 && this.filtered.every(i => this.eligible(i) && i.result);
      const validated = complete && this.filtered.every(i => i.confirmedCurrent);
      $('validateGrading').hidden = !lastPage;
      $('validateGrading').disabled = busy || !complete || (validated && !this.saveError);
      $('gradingValidationStatus').textContent = this.validationNotice || (lastPage ? !complete ? 'Corrigez les réponses manquantes ou à revoir avant de valider toute la liste.' : validated ? 'Toutes les réponses de cette liste sont corrigées et validées.' : '' : '');
      $('gradingValidationStatus').hidden = !$('gradingValidationStatus').textContent;
      for (const row of $('gradingRows').children) {
        const item = this.rowItem(row); if (!item) continue;
        for (const button of row.querySelectorAll('[data-grade-action]')) {
          const action = button.dataset.gradeAction;
          button.disabled = busy || row.dataset.loaded !== 'true' || (['edit', 'correct', 'use-auto'].includes(action) && !this.eligible(item)) || (action === 'correct' && !this.canCorrect(item)) || (action === 'use-auto' && !item.autoCurrent);
        }
      }
    }
    render() {
      this.observer.disconnect(); $('gradingRows').replaceChildren();
      const pageItems = this.filtered.slice(this.page * 20, (this.page + 1) * 20);
      $('gradingScope').textContent = this.allQuestions() ? `${this.filtered.length} réponse(s) dans cette sélection, par question puis par note croissante. La correction traite les réponses restantes de toutes les questions sur toute la sélection filtrée, y compris les pages suivantes. Les corrections actuelles et les notes manuelles sont conservées.` : `${this.filtered.length} copie(s) dans cette sélection, par note croissante ; les copies sans note actuelle sont placées à la fin. La correction groupée traite cette seule question sur toute la sélection, y compris les pages suivantes.`;
      $('gradingPage').textContent = this.filtered.length ? `${this.page * 20 + 1}–${this.page * 20 + pageItems.length} sur ${this.filtered.length}` : 'Aucune copie';
      if (!pageItems.length) $('gradingRows').append(el('div', 'identity-empty', this.list.length ? 'Aucune copie ne correspond à ces filtres.' : 'Importez puis validez un lot dans Copies pour commencer.'));
      for (const item of pageItems) {
        const { copy, ctx, record, question: q } = item, row = el('article', 'grading-row'); row.dataset.copyId = copy.id; row.dataset.copyNumber = item.number; row.dataset.questionId = q?.id || '';
        const crop = el('div', 'grading-crop'), image = el('img'); image.alt = `Réponse à ${q?.title || 'la question'} · copie ${item.number}`;
        const strip = el('div', 'grading-crop-strip');
        if (ctx.regions?.length > 1) image.style.minWidth = `${ctx.regions.length * 220}px`;
        strip.append(image); crop.append(strip, el('p', 'grading-meta crop-loading', ctx.error || 'Chargement de l’extrait…'));
        const content = el('div', 'grading-content');
        if (this.allQuestions()) content.append(el('h3', 'grade-question-title', this.questionLabel(q)));
        const scoreLine = el('div', 'grade-score-line'), tools = el('div', 'grade-tools');
        content.append(scoreLine);
        let score;
        if (item.result) {
          score = el('p', 'grade-score', `${fmt(item.result.score)} / ${fmt(item.result.maxPoints)}`);
          if (item.confirmedCurrent && this.eligible(item)) {
            const validated = el('span', 'grade-validated', '✓'); validated.setAttribute('role', 'img'); validated.setAttribute('aria-label', 'Corrigée'); validated.title = 'Correction validée'; score.append(validated);
          }
          content.append(el('p', 'grade-comment', item.result.comment));
          if (item.manualCurrent && record.manual.criteria) {
            const details = el('details', 'grade-detail'), list = el('ul'); details.append(el('summary', '', 'Critères retenus par l’enseignant'));
            for (const c of record.manual.criteria) {
              const criterion = q.criteria[c.number - 1];
              list.append(el('li', '', `${criterion?.description || `Critère ${c.number}`} : ${fmt(c.points)}${criterion && c.points <= criterion.points ? ` / ${fmt(criterion.points)}` : ' point(s)'}`));
            }
            details.append(list); content.append(details);
          }
        } else if (item.stale) {
          const previous = record.manual || record.automatic;
          score = el('p', 'grade-score previous', `Ancienne note : ${fmt(previous.score)} / ${fmt(previous.maxPoints)}`);
          content.append(el('p', 'grade-comment', previous.comment), el('p', 'grading-warning', 'La réponse, le cadrage, le barème ou la règle de notation a changé. Cette ancienne note doit être revue.'));
        } else score = el('p', 'grade-score pending', 'Pas encore de note');
        for (const [action, label] of [['edit', item.result ? 'Modifier la note' : 'Noter manuellement'], ['image', 'Agrandir l’extrait']]) {
          const button = el('button', action === 'edit' ? 'grade-edit' : 'grade-icon'); button.type = 'button'; button.dataset.gradeAction = action;
          button.setAttribute('aria-label', label); button.title = label; button.append(icon(action));
          if (action === 'edit') button.append(el('span', '', 'Modifier'));
          button.addEventListener('click', () => {
            if (action === 'edit') void this.edit(item);
            else if (action === 'image') void this.enlarge(item);
          }); tools.append(button);
        }
        scoreLine.append(score, tools);
        if (item.autoCurrent && record.automatic.needsReview && !item.confirmedCurrent) content.append(el('p', 'grading-warning', `Signalement du LLM : ${record.automatic.reviewReason}`));
        if (!item.ready || ctx.error) content.append(el('p', 'grading-warning', ctx.error || (C.issues(q).length ? 'Complétez la configuration de cette question avant de corriger.' : 'Vérifiez les zones et validez ce lot dans Copies avant de corriger.')));
        if (item.error) content.append(el('p', 'grading-warning', `Dernière tentative : ${item.error}`));
        const actions = el('div', 'grade-actions');
        const definitions = [];
        if (!record?.automatic && this.canCorrect(item)) definitions.push(['correct', 'Corriger avec GPT', 'button primary']);
        if (item.autoCurrent && record.manual?.by === 'manual') definitions.push(['use-auto', 'Utiliser cette correction GPT', 'button secondary']);
        for (const [action, label, cls] of definitions) {
          const button = el('button', cls, label); button.type = 'button'; button.dataset.gradeAction = action;
          button.addEventListener('click', () => { if (action === 'correct') void this.correct([item]); else void this.useAutomatic(item); }); actions.append(button);
        }
        if (actions.childElementCount) content.append(actions);
        row.append(crop, content); $('gradingRows').append(row); if (!ctx.error) this.observer.observe(row);
      }
      this.sync();
    }
    async image(item, layout = 'horizontal') {
      if (item.ctx.error) throw new Error(item.ctx.error);
      // Image cache is independent of the rubric; changing marks does not
      // change the pixels, but source keys still invalidate saved grades.
      const key = JSON.stringify([layout, item.batch.hash, item.ctx.regions.map(r => [r.sourcePage, r.adjustment.rotation, r.adjustment.angle, r.region])]), generation = this.generation;
      if (this.images.has(key)) return this.images.get(key);
      const task = this.cropQueue.catch(() => {}).then(async () => {
        if (generation !== this.generation) throw new Error('Affichage fermé.');
        if (this.images.has(key)) return this.images.get(key);
        const pdf = await this.imagePDF(item), canvas = await BatchPDF.answerCanvas(pdf, item.ctx.regions, undefined, layout);
        const src = canvas.toDataURL('image/png'); this.images.set(key, src); if (this.images.size > 32) this.images.delete(this.images.keys().next().value); return src;
      });
      this.cropQueue = task.then(() => {}, () => {}); return task;
    }
    async imagePDF(item) {
      if (item.ctx.error) throw new Error(item.ctx.error);
      let pdf = this.pdfs.get(item.batch.id);
      if (!pdf) {
        const source = await this.hooks.store.getBatchDocument(item.batch.id); if (!source) throw new Error('PDF du lot introuvable. Restaurez une sauvegarde.');
        pdf = await BatchPDF.open(source); this.pdfs.set(item.batch.id, pdf);
        if (this.pdfs.size > 2) { const first = this.pdfs.keys().next().value; await this.pdfs.get(first).destroy(); this.pdfs.delete(first); }
      }
      return pdf;
    }
    async renderImagePage(item, region = item.ctx.regions[0]) {
      return BatchPDF.renderPage(await this.imagePDF(item), region.sourcePage, region.adjustment);
    }
    async loadRow(row) {
      const item = this.rowItem(row); if (!item) return;
      try { const src = await this.image(item); if (!row.isConnected) return; row.querySelector('img').src = src; row.querySelector('.crop-loading').hidden = true; row.dataset.loaded = 'true'; this.sync(); }
      catch (error) { if (row.isConnected) row.querySelector('.crop-loading').textContent = error.message; }
    }
    rowItem(row) { return this.items.find(i => i.copy.id === row.dataset.copyId && (i.question?.id || '') === row.dataset.questionId); }
    record(item) { item.copy.grades ||= {}; return item.copy.grades[item.question.id] ||= { version: 1 }; }
    async validateList() {
      if (this.busy || this.externalBusy || !this.filtered.length || (this.page + 1) * 20 < this.filtered.length) return;
      const selected = [...this.filtered];
      if (selected.some(i => !this.eligible(i) || !i.result)) return;
      this.setBusy(true); this.validationNotice = '';
      try {
        const accepted = selected.filter(i => !i.confirmedCurrent).map(item => ({
          item, result: { ...C.criterionResult(item.result.criteria, item.question), comment: item.result.comment, maxPoints: item.question.maxPoints, sourceKey: item.ctx.sourceKey, by: 'accepted-auto', at: now() }
        }));
        for (const { item, result } of accepted) this.record(item).manual = result;
        let failed = false;
        for (const batch of new Set(selected.map(i => i.batch))) { await this.save(batch); failed ||= this.saveError; }
        this.saveError = failed;
        this.validationNotice = failed ? 'Validation conservée en mémoire. Réessayez Valider ou exportez une sauvegarde avant de fermer.' : `${selected.length} réponse(s) validée(s) et marquée(s) corrigée(s).`;
        this.refresh();
      } catch (error) { this.validationNotice = error.message; }
      finally { this.setBusy(false); }
    }
    async correct(items) {
      items = items.filter(i => this.canCorrect(i)); if (!items.length || this.busy || this.externalBusy) return;
      const credentials = this.hooks.getCredentials();
      if (!credentials.key.trim()) { this.message('Renseignez une clé API dans Réglages GPT, ou notez les réponses manuellement.', true); this.hooks.settings(); return; }
      this.validationNotice = ''; this.running = true; this.stopRequested = false; this.setBusy(true); this.message(); $('gradingProgress').hidden = false;
      const concurrency = Number.isInteger(credentials.concurrency) ? Math.max(1, Math.min(20, credentials.concurrency)) : 10;
      this.controllers = new Set();
      let completed = 0, failed = 0, stopped = false, next = 0;
      const active = new Set();
      const progress = () => {
        const labels = [...active].map(item => `${this.questionLabel(item.question)} · copie ${item.number}`);
        $('gradingProgress').textContent = `Correction ${completed + failed} / ${items.length} · ${labels.length} en cours${labels.length ? ` · ${labels.join(' ; ')}` : ''} · ${credentials.model}`;
      };
      const worker = async () => {
        while (next < items.length && !this.stopRequested && !stopped) {
          const item = items[next++];
          const q = structuredClone(item.question);
          const controller = new AbortController(); this.controllers.add(controller);
          active.add(item); progress();
          let timeout = false, timer;
          try {
            const image = await this.image(item, 'vertical'); if (this.stopRequested || stopped) continue;
            timer = setTimeout(() => { timeout = true; controller.abort(); }, Math.max(1000, Math.min(credentials.timeoutMs || 120000, 300000)));
            const result = await GradingAI.correct({ image, question: q, key: credentials.key, model: credentials.model, reasoningEffort: credentials.reasoningEffort, signal: controller.signal });
            clearTimeout(timer);
            if (this.stopRequested) continue;
            const record = this.record(item); record.automatic = { ...result, maxPoints: q.maxPoints, sourceKey: item.ctx.sourceKey, model: credentials.model, at: now() }; delete record.error;
            if (record.manual?.by === 'accepted-auto') delete record.manual;
            completed++; await this.save(item.batch);
          } catch (error) {
            if (this.stopRequested) continue;
            const message = timeout ? 'Délai de correction dépassé. Relancez pour reprendre.' : error instanceof TypeError ? 'Connexion API impossible. Vérifiez votre connexion et les réglages GPT.' : error.message;
            // Stop scheduling immediately, before the asynchronous save. Other
            // requests already sent can still finish and keep their results.
            if (timeout || error instanceof TypeError || error.status) { this.message(message, true); stopped = true; }
            this.record(item).error = { message, sourceKey: item.ctx.sourceKey, at: now() }; failed++; await this.save(item.batch);
          } finally {
            clearTimeout(timer); this.controllers.delete(controller); active.delete(item);
            this.refresh(); progress();
          }
        }
      };
      try {
        await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, () => worker()));
      } finally {
        this.controllers.clear();
        this.running = false; this.refresh(); this.setBusy(false);
        $('gradingProgress').textContent = `${stopped || this.stopRequested ? 'Correction arrêtée' : 'Correction terminée'} · ${completed} réponse(s) corrigée(s) · ${failed} erreur(s). Les résultats sont conservés ; la correction groupée reprend les réponses manquantes.`;
      }
    }
    manualCriteria() {
      return [...document.querySelectorAll('#gradeCriterionChoices input')].map(input => ({ number: Number(input.dataset.number), points: input.checked ? Number(input.dataset.points) : 0 }));
    }
    updateManualScore() {
      const { score } = C.criterionResult(this.manualCriteria(), this.editItem.question); $('gradeScore').value = score;
      for (const input of document.querySelectorAll('#gradeCriterionChoices input')) input.closest('label').querySelector('.grade-criterion-points').textContent = `${fmt(input.checked ? Number(input.dataset.points) : 0)} / ${fmt(Number(input.dataset.points))}`;
    }
    renderManualCriteria(q, current) {
      $('gradeCriterionChoices').replaceChildren();
      for (const [index, criterion] of q.criteria.entries()) {
        const label = el('label', 'grade-criterion-choice'), input = el('input'); input.type = 'checkbox'; input.dataset.number = index + 1; input.dataset.points = criterion.points;
        input.checked = criterion.points > 0 && current?.some(c => c.number === index + 1 && c.points === criterion.points) || false;
        input.addEventListener('change', () => this.updateManualScore());
        label.append(input, el('span', '', criterion.description), el('strong', 'grade-criterion-points')); $('gradeCriterionChoices').append(label);
      }
      this.updateManualScore();
    }
    async edit(item) {
      if (this.busy || this.externalBusy || !this.eligible(item)) return;
      this.setBusy(true);
      try {
        $('gradeEditImage').src = await this.image(item); this.editItem = item;
        const current = item.result || (item.autoCurrent ? item.record.automatic : null), q = item.question;
        $('gradeMaximum').textContent = `/ ${fmt(q.maxPoints)}`;
        $('gradeComment').value = q.expectedAnswer;
        this.renderManualCriteria(q, current?.criteria); $('gradeScore').max = q.maxPoints; $('gradeEditError').textContent = ''; $('gradeEditDialog').showModal();
      } catch (error) { this.message(error.message, true); }
      finally { this.setBusy(false); }
    }
    async putManual(item, criteria, comment, by) {
      if (this.busy || this.externalBusy || !this.eligible(item)) return;
      const q = item.question;
      let result;
      try { result = C.criterionResult(criteria, q); } catch (error) { $('gradeEditError').textContent = error.message; return; }
      if (!comment.trim() || comment.length > 30000) { $('gradeEditError').textContent = 'Renseignez une justification de 30 000 caractères maximum.'; return; }
      this.validationNotice = ''; this.setBusy(true);
      try { await this.image(item); this.record(item).manual = { ...result, comment: comment.trim(), maxPoints: q.maxPoints, sourceKey: item.ctx.sourceKey, by, at: now() }; await this.save(item.batch); $('gradeEditDialog').close(); this.refresh(); }
      catch (error) { this.message(error.message, true); }
      finally { this.setBusy(false); }
    }
    async useAutomatic(item) {
      if (!item.autoCurrent || item.record.manual?.by !== 'manual' || this.busy || this.externalBusy || !this.eligible(item)) return;
      const automatic = item.record.automatic;
      if (item.record.manual && !await this.hooks.confirm('Utiliser la correction GPT ?', `La note retenue pour cette copie deviendra ${fmt(automatic.score)} / ${fmt(automatic.maxPoints)}. Justification GPT : ${automatic.comment}`, 'Utiliser cette correction')) return;
      await this.putManual(item, automatic.criteria, automatic.comment, 'accepted-auto');
    }
    async enlarge(item, index = 0) {
      if (this.busy || this.externalBusy) return;
      this.setBusy(true); const generation = this.generation;
      try {
        const task = this.cropQueue.catch(() => {}).then(async () => {
          if (generation !== this.generation) throw new Error('Affichage fermé.');
          return this.renderImagePage(item, item.ctx.regions[index]);
        });
        this.cropQueue = task.then(() => {}, () => {});
        this.expandedPage = await task; this.expandedRegion = { ...item.ctx.regions[index].region };
        this.expandedItem = item;
        const crop = BatchPDF.cropCanvas(this.expandedPage, this.expandedRegion);
        if (!crop) throw new Error('Extrait hors de la page. Ajustez la zone dans Copies.');
        this.expandedCropSource = crop.toDataURL('image/png');
        this.imageZoom = 1; this.minimumImageZoom = Math.min(this.expandedRegion.w, this.expandedRegion.h);
        $('gradeImageZone').replaceChildren(...item.ctx.regions.map((r, i) => new Option(`Zone ${i + 1} · page ${r.templatePage}`, String(i))));
        $('gradeImageZone').value = String(index); $('gradeImageZone').hidden = item.ctx.regions.length < 2;
        $('gradeImageTitle').textContent = `${item.question.title} · copie ${item.number} · page ${item.ctx.regions[index].templatePage}`;
        this.renderExpandedImage(); await $('gradeExpandedImage').decode(); if (!$('gradeImageDialog').open) $('gradeImageDialog').showModal(); this.sizeExpandedImage();
      }
      catch (error) { this.message(error.message, true); }
      finally { this.setBusy(false); }
    }
    renderExpandedImage() {
      if (!this.expandedPage) return;
      const image = $('gradeExpandedImage'), viewport = $('gradeImageViewport'), r = this.expandedRegion;
      if (this.imageZoom >= 1) image.src = this.expandedCropSource;
      else {
        const w = Math.min(1, r.w / this.imageZoom), h = Math.min(1, r.h / this.imageZoom);
        const region = { x: Math.max(0, Math.min(1 - w, r.x + r.w / 2 - w / 2)), y: Math.max(0, Math.min(1 - h, r.y + r.h / 2 - h / 2)), w, h };
        image.src = BatchPDF.cropCanvas(this.expandedPage, region).toDataURL('image/png');
      }
      image.style.width = `${Math.max(1, this.imageZoom) * 100}%`;
      image.style.maxHeight = this.imageZoom > 1 ? 'none' : 'calc(var(--crop-image-height, 70vh) - 2px)';
      viewport.scrollTo(0, 0); this.sync();
    }
    sizeExpandedImage() {
      const dialog = $('gradeImageDialog'); if (!dialog.open) return;
      const style = getComputedStyle(dialog), heading = dialog.querySelector('.crop-image-heading');
      const available = innerHeight - 34 - heading.offsetHeight - $('gradeImageZone').offsetHeight - 15 - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      dialog.style.setProperty('--crop-image-height', `${Math.max(80, Math.min(innerHeight * .7, available))}px`);
    }
    clearExpandedImage() {
      this.expandedPage = null; this.expandedRegion = null; this.expandedCropSource = null; this.expandedItem = null;
      $('gradeExpandedImage').removeAttribute('src');
    }
    bind() {
      $('gradingQuestion').addEventListener('change', () => { this.exam.gradeQuestionId = $('gradingQuestion').value; this.hooks.changed(); $('gradingScore').value = ''; this.page = 0; this.validationNotice = ''; this.message(); $('gradingProgress').hidden = true; this.renderQuestion(); this.refresh(); });
      for (const id of ['gradingBatch', 'gradingScore', 'gradingState', 'gradingSearch']) $(id).addEventListener(id === 'gradingSearch' ? 'input' : 'change', () => { this.page = 0; this.validationNotice = ''; this.filter(); });
      for (const [id, delta] of [['gradingPrevious', -1], ['gradingNext', 1]]) $(id).addEventListener('click', () => {
        this.page += delta; this.validationNotice = ''; this.render(); $('gradingRows').scrollIntoView({ block: 'start' });
      });
      $('validateGrading').addEventListener('click', () => { void this.validateList(); });
      $('runGrading').addEventListener('click', () => { void this.correct(this.filtered.filter(i => this.needsGrading(i))); });
      $('rerunGrading').addEventListener('click', async () => { const selected = this.filtered.filter(i => this.canCorrect(i)); if (!selected.length) return; if (await this.hooks.confirm('Recorriger cette sélection ?', `Relancer GPT sur ${selected.length} ${this.allQuestions() ? 'réponse(s), toutes questions confondues' : 'copie(s) pour cette seule question'} ? Les derniers résultats GPT seront remplacés et devront être validés à nouveau. Les réponses évaluées manuellement sont exclues.`, 'Recorriger la sélection')) await this.correct(selected); });
      const stop = () => { this.stopRequested = true; for (const controller of this.controllers || []) controller.abort(); this.sync(); };
      $('cancelGrading').addEventListener('click', stop); document.addEventListener('keydown', event => { if (event.key === 'Escape' && this.running) stop(); });
      $('cancelGradeEdit').addEventListener('click', () => $('gradeEditDialog').close());
      $('gradeEditForm').addEventListener('submit', event => { event.preventDefault(); void this.putManual(this.editItem, this.manualCriteria(), $('gradeComment').value, 'manual'); });
      $('closeGradeImage').addEventListener('click', () => $('gradeImageDialog').close());
      $('gradeImageZone').addEventListener('change', () => { if (this.expandedItem) void this.enlarge(this.expandedItem, Number($('gradeImageZone').value)); });
      $('gradeImageDialog').addEventListener('close', () => this.clearExpandedImage());
      window.addEventListener('resize', () => this.sizeExpandedImage());
      for (const [id, factor] of [['gradeImageMinus', 1 / 1.25], ['gradeImagePlus', 1.25]]) $(id).addEventListener('click', () => {
        if (!this.expandedPage) return;
        this.imageZoom = Math.min(3, Math.max(this.minimumImageZoom, this.imageZoom * factor)); this.renderExpandedImage();
      });
    }
  };
})();
