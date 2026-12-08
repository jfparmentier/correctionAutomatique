(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const el = (tag, cls = '', text) => { const n = document.createElement(tag); n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const fmt = n => n == null ? '—' : new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 }).format(n);
  const statistic = (n, digits) => n == null ? '—' : new Intl.NumberFormat('fr-FR', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
  const name = r => { const person = r.assignedIdentity || r.identity || r.read; return [person?.firstName, person?.lastName].filter(Boolean).join(' ') || 'Identité à attribuer'; };
  window.ResultsWorkspace = class {
    constructor(hooks) {
      this.hooks = hooks; this.exam = null; this.batches = []; this.report = { rows: [] }; this.filtered = []; this.page = 0; this.sortKey = null; this.sortDirection = 1; this.busy = false; this.externalBusy = false; this.exportingPDF = false;
      $('resultsView').innerHTML = `
        <div class="batch-heading"><div><h2>Résultats et exports</h2><p id="resultsSummary" class="intro"></p></div></div>
        <div id="resultsNotice" class="notice" role="status" hidden></div>
        <section class="results-export" aria-labelledby="exportTitle"><h3 id="exportTitle">Exportation</h3><div class="export-columns">
          <div class="export-column"><button id="exportResultsCSV" class="button primary export-action" type="button">Exporter en CSV</button></div>
          <div class="export-column"><button id="exportAnnotatedPDF" class="button primary export-action" type="button">Exporter les copies annotées (1 seul PDF)</button><button id="cancelPDFExport" class="button secondary" type="button" hidden>Annuler l’export PDF</button></div>
          <div class="export-column"><button id="exportMultiplePDF" class="button primary export-action" type="button">Exporter les copies annotées (plusieurs PDF)</button></div>
        </div><p id="pdfExportStatus" class="grading-meta" role="status" aria-live="polite"></p></section>
        <div class="identity-filters results-filters"><label>Lot<select id="resultsBatch"><option value="">Tous les lots</option></select></label><label>État<select id="resultsState"><option value="all">Toutes les copies</option><option value="complete">Complètes</option><option value="incomplete">À compléter</option><option value="warnings">Avec signalements</option></select></label><label class="identity-search">Rechercher<input id="resultsSearch" type="search" placeholder="Étudiant, lot ou n° de copie"></label></div>
        <p id="resultsScope" class="grading-meta"></p>
        <dl class="results-statistics" aria-label="Statistiques des notes totales affichées"><div><dt>Minimum</dt><dd id="statMinimum">—</dd></div><div><dt>Médiane</dt><dd id="statMedian">—</dd></div><div><dt>Maximum</dt><dd id="statMaximum">—</dd></div><div><dt>Moyenne</dt><dd id="statMean">—</dd></div><div><dt>Écart-type</dt><dd id="statDeviation">—</dd></div></dl>
        <div class="results-table-wrap" tabindex="0" role="region" aria-label="Tableau des notes, défilement horizontal possible"><table class="results-table"><thead id="resultsHead"></thead><tbody id="resultsRows"></tbody></table></div><p id="resultsEmpty" class="identity-empty" hidden></p>
        <div class="identity-pagination"><button id="resultsPrevious" class="text-button" type="button">Précédentes</button><span id="resultsPage"></span><button id="resultsNext" class="text-button" type="button">Suivantes</button></div>
        <p class="grading-meta">Export CSV : UTF-8, séparateur point-virgule et décimales avec virgule. Toutes les copies de tous les lots sont exportées.</p>`;
      $('exportResultsCSV').addEventListener('click', () => this.exportCSV());
      $('exportAnnotatedPDF').addEventListener('click', () => { void this.hooks.exportPDF(); });
      $('exportMultiplePDF').addEventListener('click', () => { void this.hooks.exportMultiplePDF(); });
      $('cancelPDFExport').addEventListener('click', () => this.hooks.cancelPDF());
      for (const id of ['resultsBatch', 'resultsState', 'resultsSearch']) $(id).addEventListener(id === 'resultsSearch' ? 'input' : 'change', () => { this.page = 0; this.filter(); });
      $('resultsPrevious').addEventListener('click', () => { this.page--; this.render(); }); $('resultsNext').addEventListener('click', () => { this.page++; this.render(); });
    }
    message(text = '', error = false) { $('resultsNotice').textContent = text; $('resultsNotice').hidden = !text; $('resultsNotice').classList.toggle('error', error); }
    async show(exam) {
      this.exam = exam; const batches = this.batches = this.hooks.store.listBatches(exam.id);
      this.report = await ResultsCore.build(exam, batches);
      $('resultsBatch').replaceChildren(new Option('Tous les lots', '')); for (const batch of batches) $('resultsBatch').add(new Option(batch.title, batch.id));
      $('pdfExportStatus').textContent = '';
      $('resultsState').value = 'all'; $('resultsSearch').value = ''; this.page = 0; this.sortKey = null; this.sortDirection = 1; this.message();
      $('resultsSummary').textContent = `${this.report.rows.length} copie(s) · ${this.report.complete} complète(s) · ${this.report.warnings} avec signalement(s) · total sur ${fmt(this.report.maximum)}`;
      const header = el('tr');
      for (const [key, label] of [['copy', 'Copie'], ['student', 'Étudiant'], ['total', 'Total'], ...exam.questions.map((q, i) => [`question:${q.id}`, `Q${i + 1} / ${fmt(q.maxPoints)}`]), ['state', 'État']]) {
        const th = el('th'), button = el('button', 'result-sort'); th.scope = 'col'; th.dataset.sortKey = key; button.type = 'button';
        const arrow = el('span', 'sort-arrow', '↕'); arrow.setAttribute('aria-hidden', 'true'); button.append(el('span', '', label), arrow);
        button.addEventListener('click', () => { this.sortDirection = this.sortKey === key ? -this.sortDirection : 1; this.sortKey = key; this.page = 0; this.filter(); });
        th.append(button); header.append(th);
      }
      $('resultsHead').replaceChildren(header);
      this.filter();
    }
    close() { this.exam = null; this.batches = []; this.report = { rows: [] }; this.filtered = []; $('resultsRows').replaceChildren(); }
    sync() {
      const busy = this.busy || this.externalBusy;
      for (const control of document.querySelectorAll('#resultsView button,#resultsView input,#resultsView select')) control.disabled = busy;
      $('exportResultsCSV').disabled = busy || !this.report.rows.length;
      $('exportAnnotatedPDF').disabled = busy || !this.batches.length;
      $('exportMultiplePDF').disabled = busy || !this.report.rows.length;
      $('cancelPDFExport').hidden = !this.exportingPDF; $('cancelPDFExport').disabled = !this.exportingPDF || this.pdfCancelled;
      $('resultsPrevious').disabled = busy || this.page === 0; $('resultsNext').disabled = busy || (this.page + 1) * 20 >= this.filtered.length;
    }
    filter() {
      const batch = $('resultsBatch').value, state = $('resultsState').value, search = IdentityCore.normalize($('resultsSearch').value);
      this.filtered = this.report.rows.filter(r => (!batch || r.batch.id === batch) && (!search || IdentityCore.normalize(`${r.number} ${name(r)} ${r.batch.title}`).includes(search)) && (state === 'all' || (state === 'complete' ? r.complete : state === 'incomplete' ? !r.complete : r.warnings.length)));
      if (this.sortKey) this.filtered = ResultsCore.sortRows(this.filtered, this.sortKey, this.sortDirection);
      this.page = Math.min(this.page, Math.max(0, Math.ceil(this.filtered.length / 20) - 1)); this.render();
    }
    render() {
      for (const th of $('resultsHead').querySelectorAll('th')) {
        const active = th.dataset.sortKey === this.sortKey;
        th.setAttribute('aria-sort', active ? this.sortDirection === 1 ? 'ascending' : 'descending' : 'none');
        th.querySelector('.sort-arrow').textContent = active ? this.sortDirection === 1 ? '↑' : '↓' : '↕';
        th.querySelector('button').title = `Trier par ordre ${active && this.sortDirection === 1 ? 'décroissant' : 'croissant'}`;
      }
      $('resultsRows').replaceChildren(); const visible = this.filtered.slice(this.page * 20, (this.page + 1) * 20);
      const stats = ResultsCore.statistics(this.filtered);
      $('resultsScope').textContent = `${this.filtered.length} copie(s) affichée(s) · ${stats.count} note(s) totale(s) disponible(s).`;
      for (const [id, key, digits] of [['statMinimum', 'minimum', 1], ['statMedian', 'median', 1], ['statMaximum', 'maximum', 1], ['statMean', 'mean', 1], ['statDeviation', 'standardDeviation', 2]]) $(id).textContent = statistic(stats[key], digits);
      $('resultsPage').textContent = this.filtered.length ? `${this.page * 20 + 1}–${this.page * 20 + visible.length} sur ${this.filtered.length}` : 'Aucune copie';
      $('resultsEmpty').hidden = !!this.filtered.length; $('resultsEmpty').textContent = this.report.rows.length ? 'Aucune copie ne correspond à ces filtres.' : 'Importez un lot dans Copies pour retrouver ses résultats ici.';
      for (const row of visible) {
        const tr = el('tr'); tr.dataset.copyId = row.copy.id; tr.dataset.copyNumber = row.number;
        tr.append(el('td', '', String(row.number)));
        const student = el('td'), identity = el('button', 'result-student', name(row)); identity.type = 'button'; identity.addEventListener('click', () => this.hooks.identity(row.batch.id, row.copy.id));
        const total = el('td', 'result-total', fmt(row.total));
        student.append(identity); tr.append(student, total);
        for (const [i, grade] of row.grades.entries()) {
          const td = el('td', 'result-mark'), button = el('button', `result-score${grade.result ? '' : ' missing'}`, fmt(grade.score)); button.type = 'button'; button.title = grade.comment || grade.state; button.setAttribute('aria-label', `Copie ${row.number}, Q${i + 1} : ${fmt(grade.score)}. Voir la correction`);
          button.addEventListener('click', () => this.hooks.question(grade.questionId, row.batch.id, row.copy.id)); td.append(button); tr.append(td);
        }
        const state = el('td', 'result-status');
        state.append(el('span', `readiness${row.complete ? ' ready' : ''}`, row.complete ? 'Complet' : 'À compléter'));
        if (row.issues.length) state.append(el('p', '', row.issues.join(' · ')));
        if (row.warnings.length) { const details = el('details'); details.append(el('summary', '', `${row.warnings.length} signalement(s)`)); for (const warning of row.warnings) details.append(el('p', '', warning)); state.append(details); }
        tr.append(state); $('resultsRows').append(tr);
      }
      this.sync();
    }
    exportCSV() {
      if (this.busy || this.externalBusy || !this.report.rows.length || !this.exam) return;
      try {
        const content = ResultsCore.csv(this.exam, this.report.rows);
        this.hooks.download(new Blob([content], { type: 'text/csv;charset=utf-8' }), ResultsCore.filename(this.exam.title));
        this.message(`${this.report.rows.length} copie(s) exportée(s), tous les lots inclus. Les notes manquantes ou à revoir sont laissées vides ; consultez les colonnes d’état.`);
      } catch (error) { this.message(error.message, true); }
    }
  };
})();
