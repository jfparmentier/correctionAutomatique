/* Local result aggregation and CSV serialization. No API or PDF upload. */
(() => {
  'use strict';
  const G = window.GradingCore, I = window.IdentityCore;
  const sum = values => Number(values.reduce((total, n) => total + n, 0).toPrecision(15));
  async function build(exam, batches) {
    const keys = new Map(await Promise.all(exam.questions.map(async q => [q.id, await G.questionKey(q)])));
    const configured = new Map(exam.questions.map(q => [q.id, G.issues(q).length === 0]));
    const maximum = exam.questions.length && exam.questions.every(q => Number.isFinite(q.maxPoints) && q.maxPoints > 0) ? sum(exam.questions.map(q => q.maxPoints)) : null;
    const rows = []; let number = 0;
    for (const batch of batches) {
      const batchReady = I.readyBatch(batch, exam);
      for (const [index, copy] of batch.copies.entries()) {
        const identityContext = I.context(exam, batch, copy);
        const assignedIdentity = I.named(copy.identity?.assignment) ? copy.identity.assignment : null;
        const identity = assignedIdentity && I.assignmentFresh(copy.identity, identityContext, exam.roster || []) ? assignedIdentity : null;
        const read = !identityContext.error && copy.identity?.read?.sourceKey === identityContext.sourceKey ? copy.identity.read : null;
        const identityState = identity ? 'Attribuée' : copy.identity?.assignment ? 'À revoir' : read ? read.legible ? 'À attribuer' : 'Lecture incertaine' : 'À lire';
        const issues = [], warnings = [];
        if (!batchReady) issues.push('Lot à vérifier');
        if (!identity) issues.push(`Identité : ${identityState.toLocaleLowerCase('fr')}`);
        if (!exam.questions.length) issues.push('Aucune question configurée');
        const grades = exam.questions.map((q, i) => {
          const ctx = G.context(exam, batch, copy, q, keys.get(q.id)), record = copy.grades?.[q.id], data = G.resultState(record, ctx);
          const result = configured.get(q.id) ? data.result : null;
          const currentError = !ctx.error && record?.error && record.error.sourceKey === ctx.sourceKey;
          const state = !configured.get(q.id) ? 'Configuration incomplète' : result ? data.manualCurrent ? 'Manuelle' : data.validatedCurrent ? 'Validée' : 'GPT' : data.stale ? 'À revoir' : currentError ? 'Erreur' : 'Non corrigée';
          if (!result) issues.push(`Q${i + 1} : ${state.toLocaleLowerCase('fr')}`);
          if (result && !data.confirmedCurrent && record.automatic.needsReview) warnings.push(`Q${i + 1} : ${record.automatic.reviewReason}`);
          if (currentError) warnings.push(`Q${i + 1}, dernière tentative : ${record.error.message}`);
          return { questionId: q.id, result, criteriaCurrent: !!result && result.sourceKey === ctx.sourceKey && result.maxPoints === q.maxPoints, state, confirmed: !!result && data.confirmedCurrent, score: result?.score ?? null, comment: result?.comment || '' };
        });
        const total = batchReady && grades.length && grades.every(g => g.result) ? sum(grades.map(g => g.score)) : null;
        rows.push({ batch, copy, number: ++number, localNumber: index + 1, identity, assignedIdentity, read, identityState, grades, total, maximum, issues, warnings, complete: issues.length === 0 });
      }
    }
    const duplicates = I.duplicates(rows.map(row => ({ copy: { id: row.copy.id, identity: row.identity ? { assignment: row.identity } : null }, number: row.number, proposal: { reliable: false } })));
    for (const row of rows) if (duplicates.has(row.copy.id)) row.warnings.push(`Identité également attribuée à la/aux copie(s) ${duplicates.get(row.copy.id).join(', ')}`);
    const configuration = !!(exam.template && exam.nameRegion && exam.questions.length && exam.questions.every(q => q.title.trim() && q.configurationConfirmed !== false && !q.configurationDraft) && [...configured.values()].every(Boolean));
    const copies = batches.length > 0 && batches.every(batch => I.readyBatch(batch, exam));
    const identities = copies && rows.length > 0 && rows.every(row => row.identity && (I.teacherDecision(row.identity) || (!duplicates.has(row.copy.id) && I.match(row.read, exam.roster || []).reason === 'exact')));
    const grading = configuration && copies && rows.length > 0 && rows.every(row => row.grades.every(grade => grade.confirmed));
    const progress = { configuration, copies, identities, grading, results: configuration && copies && identities && grading && rows.every(row => Number.isFinite(row.total)) };
    progress.statistics = progress.results;
    return { rows, maximum, complete: rows.filter(r => r.complete).length, warnings: rows.filter(r => r.warnings.length).length, questions: exam.questions.length, progress };
  }
  function statistics(rows) {
    const values = rows.map(row => row.total).filter(Number.isFinite).sort((a, b) => a - b);
    if (!values.length) return { count: 0, minimum: null, median: null, maximum: null, mean: null, standardDeviation: null };
    let mean = 0, squares = 0;
    values.forEach((value, index) => { const delta = value - mean; mean += delta / (index + 1); squares += delta * (value - mean); });
    const middle = Math.floor(values.length / 2);
    return { count: values.length, minimum: values[0], median: values.length % 2 ? values[middle] : (values[middle - 1] + values[middle]) / 2, maximum: values[values.length - 1], mean, standardDeviation: Math.sqrt(Math.max(0, squares / values.length)) };
  }
  function sortRows(rows, key, direction = 1) {
    const collator = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });
    const value = row => {
      if (key === 'copy') return row.number;
      if (key === 'total') return row.total;
      if (key === 'state') return row.complete ? 'Complet' : 'À compléter';
      if (key === 'student') { const person = row.assignedIdentity || row.identity || row.read; return person?.lastName?.trim() || null; }
      return row.grades.find(grade => `question:${grade.questionId}` === key)?.score ?? null;
    };
    return rows.slice().sort((a, b) => {
      const left = value(a), right = value(b);
      if (left == null || right == null) return left == null && right == null ? a.number - b.number : left == null ? 1 : -1;
      const compared = typeof left === 'number' && typeof right === 'number' ? left - right : collator.compare(left, right);
      return compared * direction || a.number - b.number;
    });
  }
  function questionStatistics(exam, rows) {
    const questions = exam.questions.map((q, index) => ({ questionId: q.id, number: index + 1, title: q.title, statement: q.statement, maxPoints: q.maxPoints, count: 0, percentage: null, criteriaCount: 0, criteria: q.criteria.map(c => ({ description: c.description, points: c.points, correct: 0, count: 0, percentage: null })) }));
    const byId = new Map(questions.map((q, index) => [q.questionId, { summary: q, question: exam.questions[index], ratios: [] }]));
    for (const row of rows) for (const grade of row.grades) {
      const entry = byId.get(grade.questionId), result = grade.result;
      if (!entry || !result || !Number.isFinite(result.score) || !Number.isFinite(result.maxPoints) || result.maxPoints <= 0 || result.score < 0 || result.score > result.maxPoints) continue;
      entry.ratios.push(result.score / result.maxPoints);
      // A teacher's historical total can remain valid after a rubric edit.
      // Its numbered criteria must never be attributed to the new rubric.
      if (!grade.criteriaCurrent) continue;
      let detail;
      try { detail = G.criterionResult(result.criteria, entry.question); } catch { continue; }
      if (Math.abs(detail.score - result.score) > .000001) continue;
      entry.summary.criteriaCount++;
      for (const criterion of detail.criteria) {
        const summary = entry.summary.criteria[criterion.number - 1];
        summary.count++;
        // A zero-point criterion has no saved correct/incorrect distinction.
        if (summary.points > 0 && criterion.points === summary.points) summary.correct++;
      }
    }
    for (const { summary, ratios } of byId.values()) {
      summary.count = ratios.length;
      summary.percentage = ratios.length ? sum(ratios) / ratios.length * 100 : null;
      for (const criterion of summary.criteria) criterion.percentage = criterion.count && criterion.points > 0 ? criterion.correct / criterion.count * 100 : null;
    }
    return questions;
  }
  function sortQuestions(questions, key, direction = 1) {
    const collator = new Intl.Collator('fr', { numeric: true, sensitivity: 'base' });
    return questions.slice().sort((a, b) => {
      const left = a[key], right = b[key];
      if (left == null || right == null) return left == null && right == null ? a.number - b.number : left == null ? 1 : -1;
      return (key === 'title' ? collator.compare(left, right) : left - right) * direction || a.number - b.number;
    });
  }
  function csvCell(value) {
    let text = value == null ? '' : typeof value === 'number' ? String(value).replace('.', ',') : String(value);
    // Keep untrusted names and model comments as spreadsheet text.
    if (typeof value !== 'number' && (/^[\u0000-\u0020]*[=+\-@]/.test(text) || /^[\t\r\n]/.test(text))) text = `'${text}`;
    return `"${text.replaceAll('"', '""')}"`;
  }
  function csv(exam, rows) {
    const header = ['Lot', 'Copie', 'Nom', 'Prénom', 'Nom détecté', 'Prénom détecté', 'État de l’identité', 'Note totale', 'Total possible', 'État des résultats'];
    for (const [i, q] of exam.questions.entries()) header.push(`Q${i + 1} — ${q.title || 'Question'} — Note`, `Q${i + 1} — Justification`, `Q${i + 1} — État`);
    header.push('Points à compléter', 'Signalements');
    const lines = [header.map(csvCell).join(';')]; let characters = lines[0].length;
    for (const row of rows) {
      // Keep the saved assignment visible even when it needs another review.
      // Its freshness is reported separately in the identity/status columns.
      const person = row.assignedIdentity || row.identity;
      const values = [row.batch.title, row.number, person?.lastName || '', person?.firstName || '', row.read?.lastName || '', row.read?.firstName || '', row.identityState, row.total, row.maximum, row.complete ? 'Complet' : 'Incomplet'];
      for (const grade of row.grades) values.push(grade.score, grade.comment, grade.state);
      values.push(row.issues.join(' | '), row.warnings.join(' | '));
      const line = values.map(csvCell).join(';'); characters += line.length + 2;
      if (characters > 128 * 1024 * 1024) throw new Error('Cet export est trop volumineux (limite de 128 Mo).');
      lines.push(line);
    }
    return '\uFEFF' + lines.join('\r\n') + '\r\n';
  }
  const filename = title => `${title.replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 80) || 'examen'}_notes.csv`;
  window.ResultsCore = { build, statistics, sortRows, questionStatistics, sortQuestions, csv, csvCell, filename };
})();
