/* Local question and rubric statistics, using the same retained grades as Results. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id);
  const el = (tag, cls = '', text) => { const node = document.createElement(tag); node.className = cls; if (text !== undefined) node.textContent = text; return node; };
  const fmt = n => Number.isFinite(n) ? new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 }).format(n) : '—';
  const percent = n => n == null ? '—' : `${new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(n)} %`;
  function meter(value, label) {
    const wrap = el('div', 'statistics-performance'), track = el('div', 'statistics-track'), fill = el('span', 'statistics-fill');
    track.setAttribute('aria-hidden', 'true'); fill.style.width = `${Math.min(100, Math.max(0, value ?? 0))}%`; track.append(fill);
    const text = el('span', 'statistics-percent', percent(value));
    wrap.setAttribute('aria-label', `${label} : ${value == null ? 'indisponible' : percent(value)}`);
    wrap.append(track, text); return wrap;
  }
  window.StatisticsWorkspace = class {
    constructor(hooks) {
      this.hooks = hooks; this.questions = []; this.expanded = new Set(); this.sortKey = null; this.sortDirection = 1; this.externalBusy = false;
      this.reports = new ConfusionReports(hooks);
      $('statisticsView').innerHTML = `
        <div class="batch-heading"><div><h2>Statistiques</h2><p id="statisticsSummary" class="intro"></p></div></div>
        <div id="statisticsTable" class="results-table-wrap" tabindex="0" role="region" aria-label="Statistiques par question, défilement horizontal possible"><table class="results-table statistics-table"><thead><tr>
          <th scope="col" data-sort-key="title" aria-sort="none"><button class="result-sort" type="button"><span>Question</span><span class="sort-arrow" aria-hidden="true">↕</span></button></th>
          <th scope="col">Points</th>
          <th scope="col" data-sort-key="percentage" aria-sort="none"><button class="result-sort" type="button"><span>Score moyen</span><span class="sort-arrow" aria-hidden="true">↕</span></button></th>
        </tr></thead><tbody id="statisticsRows"></tbody></table></div>
        <p id="statisticsEmpty" class="identity-empty" hidden>Ajoutez des questions dans Configuration pour consulter leurs statistiques.</p>`;
      for (const th of $('statisticsView').querySelectorAll('[data-sort-key]')) th.querySelector('button').addEventListener('click', () => {
        const key = th.dataset.sortKey;
        this.sortDirection = this.sortKey === key ? -this.sortDirection : 1; this.sortKey = key; this.render();
      });
    }
    async show(exam) {
      const report = await ResultsCore.build(exam, this.hooks.store.listBatches(exam.id));
      this.reports.close(); this.reports.show(exam, report.rows);
      this.questions = ResultsCore.questionStatistics(exam, report.rows); this.sortKey = null; this.sortDirection = 1; this.expanded.clear();
      $('statisticsSummary').textContent = `${this.questions.length} question(s) · ${report.rows.length} copie(s) · tous les lots`;
      this.render();
    }
    close() { this.reports.close(); this.questions = []; this.expanded.clear(); $('statisticsRows').replaceChildren(); }
    sync() {
      for (const button of $('statisticsView').querySelectorAll('button')) button.disabled = this.externalBusy || this.reports.busy;
      this.reports.externalBusy = this.externalBusy; this.reports.sync();
    }
    render() {
      for (const th of $('statisticsView').querySelectorAll('[data-sort-key]')) {
        const active = th.dataset.sortKey === this.sortKey;
        th.setAttribute('aria-sort', active ? this.sortDirection === 1 ? 'ascending' : 'descending' : 'none');
        th.querySelector('.sort-arrow').textContent = active ? this.sortDirection === 1 ? '↑' : '↓' : '↕';
        th.querySelector('button').title = `Trier par ordre ${active && this.sortDirection === 1 ? 'décroissant' : 'croissant'}`;
      }
      $('statisticsRows').replaceChildren(); $('statisticsTable').hidden = !this.questions.length; $('statisticsEmpty').hidden = !!this.questions.length;
      const questions = this.sortKey ? ResultsCore.sortQuestions(this.questions, this.sortKey, this.sortDirection) : this.questions;
      for (const q of questions) {
        const row = el('tr', 'statistics-question'); row.dataset.questionId = q.questionId;
        const title = el('td'), button = el('button', 'statistics-toggle'), open = this.expanded.has(q.questionId);
        const detailId = `statistics-detail-${q.number}`, arrow = el('span', 'statistics-chevron', open ? '▾' : '▸'); arrow.setAttribute('aria-hidden', 'true');
        button.type = 'button'; button.setAttribute('aria-expanded', String(open)); button.setAttribute('aria-controls', detailId);
        button.append(arrow, el('span', '', `Q${q.number} — ${q.title || 'Question sans titre'}`)); title.append(button);
        const points = el('td', 'statistics-points', fmt(q.maxPoints)), score = el('td');
        score.append(meter(q.percentage, 'Score moyen'));
        row.append(title, points, score);
        const detail = el('tr', 'statistics-detail'); detail.id = detailId; detail.hidden = !open;
        const cell = el('td'); cell.colSpan = 3; if (open) cell.append(this.criteria(q)); detail.append(cell);
        const toggle = () => {
          if (this.externalBusy || this.reports.busy) return;
          if (this.expanded.has(q.questionId)) this.expanded.delete(q.questionId); else this.expanded.add(q.questionId);
          const expanded = this.expanded.has(q.questionId); button.setAttribute('aria-expanded', String(expanded)); arrow.textContent = expanded ? '▾' : '▸'; detail.hidden = !expanded;
          if (expanded && !cell.firstChild) cell.append(this.criteria(q));
        };
        row.addEventListener('click', toggle);
        $('statisticsRows').append(row, detail);
      }
      this.sync();
    }
    criteria(q) {
      const wrap = el('div', 'statistics-criteria');
      if (!q.criteria.length) { wrap.append(el('p', 'grading-meta', 'Aucun critère défini pour cette question.'), this.reports.mount(q.questionId)); return wrap; }
      const table = el('table', 'results-table statistics-criteria-table'), caption = el('caption', '', q.statement || 'Énoncé non renseigné.');
      const head = el('thead'), header = el('tr');
      for (const label of ['Critère', 'Points', 'Étudiants ayant validé le critère']) { const th = el('th', '', label); th.scope = 'col'; header.append(th); }
      head.append(header); const body = el('tbody');
      for (const criterion of q.criteria) {
        const row = el('tr'), description = el('td', '', criterion.description || 'Critère à renseigner'), points = el('td', 'statistics-points', fmt(criterion.points)), score = el('td');
        score.append(meter(criterion.percentage, 'Critère validé'));
        if (criterion.points === 0) score.append(el('p', 'statistics-criterion-note', 'Critère sans points : validation non mesurable.'));
        row.append(description, points, score); body.append(row);
      }
      table.append(caption, head, body); wrap.append(table);
      if (q.criteriaCount < q.count) wrap.append(el('p', 'grading-meta statistics-detail-note', `${q.count - q.criteriaCount} note(s) sans détail compatible avec le barème actuel, exclue(s) des pourcentages par critère. Les notes manuelles conservées utilisent leur barème d’origine pour le score moyen.`));
      wrap.append(this.reports.mount(q.questionId));
      return wrap;
    }
  };
})();
