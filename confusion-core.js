/* Confusion reports contain anonymous answer references and observations only.
   All counts, cache keys and cross-reference checks are computed locally. */
(() => {
  'use strict';
  const VERSION = 1, EPS = .000001;
  const statuses = ['errors', 'incomplete', 'blank', 'unreadable', 'uncertain'];
  const digest = async value => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(value))))].map(n => n.toString(16).padStart(2, '0')).join('');
  const string = (value, limit, required = true) => {
    if (typeof value !== 'string' || value.length > limit || (required && !value.trim())) throw new Error('Texte du rapport de confusion invalide.');
    return value.trim();
  };
  function validateAnalysis(value, criterionCount = 100) {
    if (!value || !statuses.includes(value.status) || !Array.isArray(value.errors) || value.errors.length > 10) throw new Error('Analyse des erreurs invalide.');
    const errors = value.errors.map(error => {
      if (!Array.isArray(error.criteria) || error.criteria.length > criterionCount || new Set(error.criteria).size !== error.criteria.length || error.criteria.some(n => !Number.isInteger(n) || n < 1 || n > criterionCount)) throw new Error('Critères de l’analyse invalides.');
      return { summary: string(error.summary, 500), evidence: string(error.evidence, 800), criteria: error.criteria.slice() };
    });
    if (['errors', 'incomplete'].includes(value.status) !== !!errors.length) throw new Error('Les observations ne correspondent pas à l’état de la réponse.');
    return { status: value.status, note: string(value.note, 1000, false), errors };
  }
  function validateSynthesis(value, observations = null) {
    if (!value || !Array.isArray(value.categories) || value.categories.length > 100 || !Array.isArray(value.assignments) || value.assignments.length > 200000) throw new Error('Synthèse des erreurs invalide.');
    const categoryIds = new Set(), used = new Set(), seen = new Set();
    const categories = value.categories.map(category => {
      const id = string(category.id, 40);
      if (!/^[a-zA-Z][a-zA-Z0-9_-]*$/.test(id) || categoryIds.has(id)) throw new Error('Catégorie absente ou dupliquée.');
      categoryIds.add(id);
      return { id, title: string(category.title, 160), description: string(category.description, 1600) };
    });
    const expected = observations && new Set(observations.map(error => error.id));
    const assignments = value.assignments.map(assignment => {
      const errorId = string(assignment.errorId, 85), ids = assignment.categoryIds;
      if (!/^r_[a-f0-9]{64}:\d+$/.test(errorId) || seen.has(errorId) || (expected && !expected.has(errorId)) || !Array.isArray(ids) || !ids.length || ids.length > 10 || new Set(ids).size !== ids.length || ids.some(id => !categoryIds.has(id))) throw new Error('Association d’erreur inconnue, manquante ou dupliquée.');
      seen.add(errorId); ids.forEach(id => used.add(id));
      return { errorId, categoryIds: ids.slice() };
    });
    if ((expected && expected.size !== seen.size) || used.size !== categoryIds.size) throw new Error('La synthèse doit classer chaque erreur et utiliser chaque catégorie.');
    return { categories, assignments };
  }
  function validateAudit(value, allowedIds = null) {
    if (!value || typeof value.needsRevision !== 'boolean' || !Array.isArray(value.reviewAnswerIds) || value.reviewAnswerIds.length > 5 || new Set(value.reviewAnswerIds).size !== value.reviewAnswerIds.length || value.reviewAnswerIds.some(id => !/^r_[a-f0-9]{64}$/.test(id) || (allowedIds && !allowedIds.has(id)))) throw new Error('Contrôle des catégories invalide.');
    return { needsRevision: value.needsRevision || value.reviewAnswerIds.length > 0, reviewAnswerIds: value.reviewAnswerIds.slice(), note: string(value.note, 2000, false) };
  }
  function restoreIteration(value) {
    if (!value || value.version !== 1 || !/^[a-f0-9]{64}$/.test(value.sourceKey) || !Array.isArray(value.waves) || value.waves.length > 3 || !Number.isInteger(value.round) || value.round < 0 || value.round > value.waves.length || !['rounds', 'audit', 'review', 'consolidate', 'finalize', 'complete'].includes(value.phase)) throw new Error('Progression du rapport invalide.');
    const ids = value.waves.flat();
    if (value.waves.some(wave => !Array.isArray(wave) || !wave.length) || ids.length > 20000 || new Set(ids).size !== ids.length || ids.some(id => !/^r_[a-f0-9]{64}$/.test(id))) throw new Error('Lots d’analyse invalides.');
    const result = value.result ? validateSynthesis(value.result) : null;
    if ((value.round > 0 && !result) || (value.phase !== 'rounds' && value.round !== value.waves.length)) throw new Error('Tour d’analyse incomplet.');
    const audit = value.audit ? validateAudit(value.audit, new Set(ids)) : null;
    if (!Array.isArray(value.reviewed) || new Set(value.reviewed).size !== value.reviewed.length || value.reviewed.some(id => !audit?.reviewAnswerIds.includes(id))) throw new Error('Relectures du rapport invalides.');
    if ((['review', 'consolidate', 'finalize', 'complete'].includes(value.phase) && !audit) || (value.phase === 'rounds' && value.round >= value.waves.length) || (['finalize', 'complete'].includes(value.phase) && audit.reviewAnswerIds.length !== value.reviewed.length)) throw new Error('Étape du contrôle final incomplète.');
    return { version: 1, sourceKey: value.sourceKey, waves: value.waves.map(wave => wave.slice()), round: value.round, phase: value.phase, result, audit, reviewed: value.reviewed.slice() };
  }
  function createIteration(data) {
    // Alternate beginning/end within each lot/score, then interleave groups.
    // Persist the plan so new IDs or ordering after restoration cannot move it.
    const groups = new Map();
    for (const item of data.items) {
      const key = JSON.stringify([item.batch?.id || '', item.grade?.score ?? 0]);
      if (!groups.has(key)) groups.set(key, []); groups.get(key).push(item);
    }
    const buckets = [...groups.values()].map(items => {
      const spread = []; let left = 0, right = items.length - 1;
      while (left <= right) { spread.push(items[left++]); if (left <= right) spread.push(items[right--]); }
      return spread;
    });
    const ordered = [];
    for (let index = 0; ordered.length < data.items.length; index++) for (const bucket of buckets) if (bucket[index]) ordered.push(bucket[index].id);
    const rounds = Math.min(3, Math.ceil(ordered.length / 15)), size = rounds ? Math.min(15, Math.ceil(ordered.length / rounds)) : 0, waves = [];
    for (let i = 0; i < rounds; i++) waves.push(ordered.slice(i * size, i === rounds - 1 ? undefined : (i + 1) * size));
    return { version: 1, sourceKey: data.sourceKey, waves, round: 0, phase: waves.length ? 'rounds' : 'finalize', result: waves.length ? null : { categories: [], assignments: [] }, audit: waves.length ? null : { needsRevision: false, reviewAnswerIds: [], note: '' }, reviewed: [] };
  }
  function reusableIteration(data, iteration) {
    const ids = new Set(data.items.map(item => item.id)), planned = iteration?.waves?.flat() || [];
    return iteration?.sourceKey === data.sourceKey && planned.length === ids.size && planned.every(id => ids.has(id));
  }
  function restore(value) {
    if (value == null) return { version: VERSION, analyses: Object.create(null), synthesis: null };
    if (value.version !== VERSION || !value.analyses || typeof value.analyses !== 'object' || Array.isArray(value.analyses) || Object.keys(value.analyses).length > 20000) throw new Error('Rapport de confusion sauvegardé invalide.');
    const analyses = Object.create(null);
    const key = value => { if (!/^[a-f0-9]{64}$/.test(value)) throw new Error('Empreinte du rapport invalide.'); return value; };
    for (const [id, entry] of Object.entries(value.analyses)) {
      if (!/^r_[a-f0-9]{64}$/.test(id)) throw new Error('Référence de réponse invalide.');
      analyses[id] = { sourceKey: key(entry.sourceKey), result: validateAnalysis(entry.result), at: string(entry.at, 100), model: string(entry.model, 150) };
    }
    const synthesis = value.synthesis ? { sourceKey: key(value.synthesis.sourceKey), result: validateSynthesis(value.synthesis.result), at: string(value.synthesis.at, 100), model: string(value.synthesis.model, 150) } : null;
    const result = { version: VERSION, analyses, synthesis };
    if (value.iteration != null) result.iteration = restoreIteration(value.iteration);
    return result;
  }
  async function dataset(exam, question, rows) {
    const questionKey = await GradingCore.questionKey(question), items = [], membership = [], occurrences = new Map(), excluded = [];
    let graded = 0, ungraded = 0, incompatible = 0;
    for (const row of rows) {
      const grade = row.grades.find(g => g.questionId === question.id);
      const source = [row.batch.hash, row.batch.createdAt, row.copy.pages], reference = JSON.stringify(source), occurrence = occurrences.get(reference) || 0;
      occurrences.set(reference, occurrence + 1);
      const id = `r_${await digest([...source, occurrence])}`;
      if (!grade?.result) { ungraded++; membership.push([id, 'ungraded']); continue; }
      const result = grade.result;
      // Full-credit answers are naturally outside error analysis. Retained
      // teacher decisions need no criterion interpretation or exclusion alert.
      if (result.score >= result.maxPoints - EPS) { graded++; membership.push([id, 'maximum', result.score, result.maxPoints]); continue; }
      // Historical teacher grades can survive rubric edits in Results. Never
      // interpret those criteria against a different rubric in this report.
      let reason = grade.criteriaCurrent ? '' : 'Correction conservée pour une ancienne version de l’énoncé, de la réponse attendue ou du barème.';
      if (!reason) {
        try { if (Math.abs(GradingCore.criterionResult(result.criteria, question).score - result.score) >= EPS) reason = 'La somme des critères ne correspond pas à la note retenue.'; }
        catch { reason = 'Détail des critères absent ou non conforme au barème actuel.'; }
      }
      if (reason) {
        incompatible++; membership.push([id, 'incompatible']);
        excluded.push({ number: row.number, batchId: row.batch.id, copyId: row.copy.id, score: result.score, maxPoints: result.maxPoints, reason });
        continue;
      }
      graded++;
      const ctx = GradingCore.context(exam, row.batch, row.copy, question, questionKey);
      const automatic = row.copy.grades?.[question.id]?.automatic;
      const review = grade.confirmed ? '' : automatic?.needsReview ? automatic.reviewReason : '';
      const sourceKey = await digest([VERSION, ctx.sourceKey, result.score, result.maxPoints, result.criteria, result.comment, result.by || 'automatic', review]);
      membership.push([id, sourceKey]);
      if (result.score < result.maxPoints - EPS) items.push({ id, sourceKey, ctx, batch: row.batch, copy: row.copy, number: row.number, grade: result, review });
    }
    if (items.length > 20000) throw new Error('Un rapport est limité à 20 000 réponses sans note maximale.');
    membership.sort((a, b) => a[0].localeCompare(b[0]));
    return { question, questionKey, items, graded, ungraded, incompatible, excluded, total: rows.length, sourceKey: await digest([VERSION, questionKey, membership]) };
  }
  const analysis = (cache, item) => cache.analyses[item.id]?.sourceKey === item.sourceKey ? cache.analyses[item.id].result : null;
  function observations(data, cache) {
    return data.items.flatMap(item => (analysis(cache, item)?.errors || []).map((error, index) => ({ id: `${item.id}:${index + 1}`, answerId: item.id, ...error })));
  }
  function current(data, cache) {
    if (cache.synthesis?.sourceKey !== data.sourceKey || data.items.some(item => !analysis(cache, item))) return false;
    try { validateSynthesis(cache.synthesis.result, observations(data, cache)); return true; } catch { return false; }
  }
  function summary(data, cache) {
    const errors = new Map(observations(data, cache).map(error => [error.id, error]));
    const byId = new Map(data.items.map(item => [item.id, item]));
    const categories = cache.synthesis.result.categories.map(category => {
      const members = new Map();
      for (const assignment of cache.synthesis.result.assignments) if (assignment.categoryIds.includes(category.id)) {
        const error = errors.get(assignment.errorId), item = byId.get(error.answerId);
        if (!members.has(item.id)) members.set(item.id, { item, errors: [] });
        members.get(item.id).errors.push(error);
      }
      const examples = [...members.values()].sort((a, b) => a.item.number - b.item.number);
      return { ...category, count: members.size, percentage: data.items.length ? members.size / data.items.length * 100 : 0, classPercentage: data.graded ? members.size / data.graded * 100 : 0, examples: examples.slice(0, 3) };
    }).sort((a, b) => b.count - a.count || a.title.localeCompare(b.title, 'fr'));
    const special = ['blank', 'unreadable', 'uncertain'].map(status => ({ status, items: data.items.filter(item => analysis(cache, item)?.status === status) })).filter(group => group.items.length);
    return { categories, special };
  }
  const specialLabels = {
    blank: ['Réponses blanches', 'Aucun élément de réponse observable.'],
    unreadable: ['Réponses illisibles', 'La lecture ne permet pas de décrire une erreur pédagogique fiable.'],
    uncertain: ['Analyses incertaines', 'Les éléments disponibles ne permettent pas d’identifier une erreur avec fiabilité.']
  };
  window.ConfusionCore = { VERSION, dataset, restore, validateAnalysis, validateSynthesis, validateAudit, createIteration, reusableIteration, analysis, observations, current, summary, specialLabels };
})();
