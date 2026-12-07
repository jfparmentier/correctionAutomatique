(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const el = (tag, cls = '', text) => { const n = document.createElement(tag); n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const fmt = n => n == null ? '—' : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 }).format(n);
  const name = r => { const person = r.assignedIdentity || r.identity || r.read; return [person?.firstName, person?.lastName].filter(Boolean).join(' ') || 'Identité à attribuer'; };
  window.ResultsWorkspace = class {
    constructor(hooks) {
      this.hooks = hooks; this.exam = null; this.batches = []; this.report = { rows: [] }; this.filtered = []; this.page = 0; this.busy = false; this.externalBusy = false; this.auditing = false; this.exportingPDF = false;
      $('resultsView').innerHTML = `
        <div class="batch-heading"><div><h2>Résultats et exports</h2><p id="resultsSummary" class="intro"></p></div><div class="batch-import-actions"><button id="resultsBackup" class="button secondary" type="button">Sauvegarde complète (JSON)</button><button id="exportResultsCSV" class="button primary" type="button">Exporter les notes (CSV)</button></div></div>
        <div id="resultsNotice" class="notice" role="status" hidden></div>
        <p class="results-explanation">Les corrections GPT sont retenues automatiquement ; vos modifications manuelles restent prioritaires. Une note manquante ou à revoir reste vide dans le CSV. Le total est calculé lorsque toutes les questions sont corrigées et le lot vérifié.</p>
        <section class="results-storage results-pdf" aria-labelledby="pdfExportTitle"><div><h3 id="pdfExportTitle">PDF annoté</h3><p class="grading-meta">Les pages originales sont conservées dans leur ordre, avec une colonne à droite : nom attribué, total, notes, barème et commentaires des questions de la page. Aucun commentaire pour une note maximale ; sinon, le commentaire de l’enseignant est prioritaire. Les pages sont élargies ; des annotations longues peuvent aussi les allonger, sans ajouter de page.</p><p id="pdfExportScope" class="grading-meta"></p></div><div class="pdf-export-actions"><label>Copies à exporter<select id="pdfExportBatch"><option value="">Tous les lots</option></select></label><div class="batch-import-actions"><button id="exportAnnotatedPDF" class="button primary" type="button">Exporter le PDF annoté</button><button id="cancelPDFExport" class="button secondary" type="button" hidden>Annuler l’export PDF</button></div></div><p id="pdfExportStatus" class="grading-meta" role="status" aria-live="polite"></p></section>
        <section class="results-storage"><div><h3>Conservation locale</h3><p id="resultsStorageState"></p><p class="grading-meta">Le CSV contient les résultats. Pour retrouver les PDF, les zones et les corrections sur un autre navigateur, conservez aussi la sauvegarde complète JSON.</p></div><div class="batch-import-actions"><button id="verifySavedExam" class="button secondary" type="button">Vérifier la sauvegarde locale</button><button id="cancelSavedVerification" class="button secondary" type="button" hidden>Annuler la vérification</button></div><p id="savedVerificationStatus" class="grading-meta" role="status"></p></section>
        <div class="identity-filters results-filters"><label>Lot<select id="resultsBatch"><option value="">Tous les lots</option></select></label><label>État<select id="resultsState"><option value="all">Toutes les copies</option><option value="complete">Complètes</option><option value="incomplete">À compléter</option><option value="warnings">Avec signalements</option></select></label><label class="identity-search">Rechercher<input id="resultsSearch" type="search" placeholder="Étudiant, lot ou n° de copie"></label></div>
        <p id="resultsScope" class="grading-meta"></p><div class="results-table-wrap" tabindex="0" role="region" aria-label="Tableau des notes, défilement horizontal possible"><table class="results-table"><thead id="resultsHead"></thead><tbody id="resultsRows"></tbody></table></div><p id="resultsEmpty" class="identity-empty" hidden></p>
        <div class="identity-pagination"><button id="resultsPrevious" class="text-button" type="button">Précédentes</button><span id="resultsPage"></span><button id="resultsNext" class="text-button" type="button">Suivantes</button></div>
        <p class="grading-meta">Export CSV : UTF-8, séparateur point-virgule et décimales avec virgule. Toutes les copies de la sélection sont exportées, y compris les pages suivantes.</p>`;
      $('resultsBackup').addEventListener('click', () => this.hooks.backup());
      $('verifySavedExam').addEventListener('click', () => { void this.hooks.verify(); });
      $('cancelSavedVerification').addEventListener('click', () => { this.cancelled = true; this.sync(); });
      $('exportResultsCSV').addEventListener('click', () => this.exportCSV());
      $('pdfExportBatch').addEventListener('change', () => this.pdfScope());
      $('exportAnnotatedPDF').addEventListener('click', () => { void this.hooks.exportPDF($('pdfExportBatch').value); });
      $('cancelPDFExport').addEventListener('click', () => this.hooks.cancelPDF());
      for (const id of ['resultsBatch', 'resultsState', 'resultsSearch']) $(id).addEventListener(id === 'resultsSearch' ? 'input' : 'change', () => { this.page = 0; this.filter(); });
      $('resultsPrevious').addEventListener('click', () => { this.page--; this.render(); }); $('resultsNext').addEventListener('click', () => { this.page++; this.render(); });
    }
    message(text = '', error = false) { $('resultsNotice').textContent = text; $('resultsNotice').hidden = !text; $('resultsNotice').classList.toggle('error', error); }
    async show(exam) {
      this.exam = exam; const batches = this.batches = this.hooks.store.listBatches(exam.id);
      this.report = await ResultsCore.build(exam, batches);
      $('resultsBatch').replaceChildren(new Option('Tous les lots', '')); for (const batch of batches) $('resultsBatch').add(new Option(batch.title, batch.id));
      $('pdfExportBatch').replaceChildren(new Option('Tous les lots', '')); for (const batch of batches) $('pdfExportBatch').add(new Option(batch.title, batch.id));
      $('pdfExportStatus').textContent = ''; this.pdfScope();
      $('resultsState').value = 'all'; $('resultsSearch').value = ''; this.page = 0; this.message(); $('savedVerificationStatus').textContent = '';
      $('resultsSummary').textContent = `${this.report.rows.length} copie(s) · ${this.report.complete} complète(s) · ${this.report.warnings} avec signalement(s) · total sur ${fmt(this.report.maximum)}`;
      const header = el('tr'); for (const label of ['Copie', 'Étudiant', 'Lot', ...exam.questions.map((q, i) => `Q${i + 1} / ${fmt(q.maxPoints)}`), 'Total', 'État']) { const th = el('th', '', label); th.scope = 'col'; header.append(th); } $('resultsHead').replaceChildren(header);
      this.filter();
    }
    close() { this.exam = null; this.batches = []; this.report = { rows: [] }; this.filtered = []; $('resultsRows').replaceChildren(); }
    pdfScope() {
      const selected = this.batches.filter(b => !$('pdfExportBatch').value || b.id === $('pdfExportBatch').value), pages = selected.reduce((n, b) => n + b.pageCount, 0);
      $('pdfExportScope').textContent = `${selected.length} lot(s) · ${pages} page(s) dans un seul PDF. Toutes les pages sont incluses, même ignorées ou non attribuées. Les filtres du tableau ci-dessous s’appliquent uniquement au CSV.`;
    }
    storageState() {
      $('resultsStorageState').textContent = !this.hooks.store.persistent || this.hooks.store.hasUnsaved(this.exam?.id) ? 'Des données restent en mémoire. Utilisez Sauvegarder maintenant ou exportez une sauvegarde JSON.' : 'L’examen et ses PDF sont enregistrés dans ce navigateur.';
    }
    sync() {
      const busy = this.busy || this.externalBusy;
      for (const control of document.querySelectorAll('#resultsView button,#resultsView input,#resultsView select')) control.disabled = busy;
      $('exportResultsCSV').disabled = busy || !this.filtered.length;
      $('exportAnnotatedPDF').disabled = busy || !this.batches.length;
      $('pdfExportBatch').disabled = busy || !this.batches.length;
      $('cancelPDFExport').hidden = !this.exportingPDF; $('cancelPDFExport').disabled = !this.exportingPDF || this.pdfCancelled;
      $('resultsPrevious').disabled = busy || this.page === 0; $('resultsNext').disabled = busy || (this.page + 1) * 20 >= this.filtered.length;
      $('cancelSavedVerification').hidden = !this.auditing; $('cancelSavedVerification').disabled = !this.auditing || this.cancelled;
      if (this.exam) this.storageState();
    }
    filter() {
      const batch = $('resultsBatch').value, state = $('resultsState').value, search = IdentityCore.normalize($('resultsSearch').value);
      this.filtered = this.report.rows.filter(r => (!batch || r.batch.id === batch) && (!search || IdentityCore.normalize(`${r.number} ${name(r)} ${r.batch.title}`).includes(search)) && (state === 'all' || (state === 'complete' ? r.complete : state === 'incomplete' ? !r.complete : r.warnings.length)));
      this.page = Math.min(this.page, Math.max(0, Math.ceil(this.filtered.length / 20) - 1)); this.render();
    }
    render() {
      $('resultsRows').replaceChildren(); const visible = this.filtered.slice(this.page * 20, (this.page + 1) * 20);
      $('resultsScope').textContent = `${this.filtered.length} copie(s) sélectionnée(s) pour le CSV. Les noms attribués sont conservés, même à revoir, et exportés séparément des noms détectés ; aucune ancienne note n’est utilisée comme note actuelle.`;
      $('exportResultsCSV').textContent = `Exporter ${this.filtered.length} copie(s) en CSV`;
      $('resultsPage').textContent = this.filtered.length ? `${this.page * 20 + 1}–${this.page * 20 + visible.length} sur ${this.filtered.length}` : 'Aucune copie';
      $('resultsEmpty').hidden = !!this.filtered.length; $('resultsEmpty').textContent = this.report.rows.length ? 'Aucune copie ne correspond à ces filtres.' : 'Importez un lot dans Copies pour retrouver ses résultats ici.';
      for (const row of visible) {
        const tr = el('tr'); tr.dataset.copyId = row.copy.id; tr.dataset.copyNumber = row.number;
        tr.append(el('td', '', String(row.number)));
        const student = el('td'), identity = el('button', 'result-student', name(row)); identity.type = 'button'; identity.addEventListener('click', () => this.hooks.identity(row.batch.id, row.copy.id));
        student.append(identity, el('small', 'result-secondary', row.identityState)); tr.append(student, el('td', 'result-lot', row.batch.title));
        for (const [i, grade] of row.grades.entries()) {
          const td = el('td', 'result-mark'), button = el('button', `result-score${grade.result ? '' : ' missing'}`, fmt(grade.score)); button.type = 'button'; button.title = grade.comment || grade.state; button.setAttribute('aria-label', `Copie ${row.number}, Q${i + 1} : ${fmt(grade.score)}. Voir la correction`);
          button.addEventListener('click', () => this.hooks.question(grade.questionId, row.batch.id, row.copy.id)); td.append(button, el('small', 'result-secondary', grade.state)); tr.append(td);
        }
        const total = el('td', 'result-total', row.total == null ? '—' : `${fmt(row.total)} / ${fmt(row.maximum)}`), state = el('td', 'result-status');
        state.append(el('span', `readiness${row.complete ? ' ready' : ''}`, row.complete ? 'Complet' : 'À compléter'));
        if (row.issues.length) state.append(el('p', '', row.issues.join(' · ')));
        if (row.warnings.length) { const details = el('details'); details.append(el('summary', '', `${row.warnings.length} signalement(s)`)); for (const warning of row.warnings) details.append(el('p', '', warning)); state.append(details); }
        tr.append(total, state); $('resultsRows').append(tr);
      }
      this.sync();
    }
    exportCSV() {
      if (this.busy || this.externalBusy || !this.filtered.length || !this.exam) return;
      try {
        const content = ResultsCore.csv(this.exam, this.filtered);
        this.hooks.download(new Blob([content], { type: 'text/csv;charset=utf-8' }), ResultsCore.filename(this.exam.title));
        this.message(`${this.filtered.length} copie(s) exportée(s). Les notes manquantes ou à revoir sont laissées vides ; consultez les colonnes d’état.`);
      } catch (error) { this.message(error.message, true); }
    }
  };
})();
