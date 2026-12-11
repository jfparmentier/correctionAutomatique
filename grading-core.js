/* Question context, geometry, score validation and local persistence format.
   No student identity is part of the grading context or its fingerprint. */
(() => {
  'use strict';
  const EPS = .000001;
  const payload = q => ({ enonce: q.statement, reponse_attendue: q.expectedAnswer, points: q.maxPoints, notation_criteres: 'tout_ou_rien', bareme: q.criteria.map((c, i) => ({ numero: i + 1, description: c.description, points: c.points })) });
  function issues(q) {
    if (!q) return ['Ajoutez une question dans Configuration.'];
    const result = [];
    if (!BatchCore.questionRegions(q).length) result.push('Définissez une zone de cette question.');
    if (!q.statement.trim() || !q.expectedAnswer.trim()) result.push('Complétez l’énoncé et la réponse attendue.');
    if (!Number.isFinite(q.maxPoints) || q.maxPoints <= 0) result.push('Renseignez un nombre de points strictement positif.');
    if (!q.criteria.length || q.criteria.some(c => !c.description.trim() || !Number.isFinite(c.points) || c.points < 0) || Math.abs(q.criteria.reduce((sum, c) => sum + c.points, 0) - q.maxPoints) > EPS) result.push('Complétez le barème : la somme des critères doit être égale au total.');
    return result;
  }
  async function questionKey(q) {
    const bytes = new TextEncoder().encode(JSON.stringify(payload(q)));
    return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2, '0')).join('');
  }
  function context(exam, batch, copy, q, key) {
    const zones = BatchCore.questionRegions(q);
    if (!zones.length) return { error: 'Définissez une zone de la question dans Configuration.' };
    const regions = [];
    for (const zone of zones) {
      const sourcePage = copy.pages[zone.region.page - 1];
      if (!sourcePage) return { error: `La page ${zone.region.page} de cette question manque dans la copie.` };
      const adjustment = batch.adjustments[sourcePage] || BatchCore.defaultAdjustment();
      const region = BatchCore.effectiveRegions(exam, zone.region.page, adjustment).find(r => r.id === zone.id)?.region;
      if (!region || BatchCore.outside(region)) return { error: `Une zone de réponse dépasse de la page ${zone.region.page}. Ajustez-la dans Copies.` };
      regions.push({ zoneId: zone.id, templatePage: zone.region.page, sourcePage, adjustment, region });
    }
    const { sourcePage, adjustment, region } = regions[0];
    const round = n => Math.round(n * 1000000) / 1000000;
    const sourceKey = JSON.stringify(regions.length === 1
      ? ['grading-v1', batch.hash, copy.pages, sourcePage, adjustment.rotation, round(adjustment.angle), [region.x, region.y, region.w, region.h].map(round), key]
      : ['grading-v2', batch.hash, copy.pages, regions.map(r => [r.sourcePage, r.adjustment.rotation, round(r.adjustment.angle), [r.region.x, r.region.y, r.region.w, r.region.h].map(round)]), key]);
    return { sourceKey, sourcePage, adjustment, region, regions, question: q };
  }
  function resultState(record, ctx) {
    // Both origins use the historical `manual` storage slot. Only an actual
    // teacher edit is a manual grade; accepting GPT is a validated grade.
    // A rubric change invalidates GPT, but preserves the teacher's evaluation
    // of the same answer. Changes to the actual answer/crop still need review.
    const manualCurrent = !!(record?.manual?.by === 'manual' && !ctx.error && sameAnswer(record.manual.sourceKey, ctx.sourceKey));
    let autoCurrent = !!(record?.automatic && !ctx.error && record.automatic.sourceKey === ctx.sourceKey && record.automatic.maxPoints === ctx.question?.maxPoints);
    if (autoCurrent) { try { validateResult(record.automatic, ctx.question); } catch { autoCurrent = false; } }
    let validatedCurrent = !!(record?.manual?.by === 'accepted-auto' && !ctx.error && record.manual.sourceKey === ctx.sourceKey && record.manual.maxPoints === ctx.question?.maxPoints);
    if (validatedCurrent) { try { if (Math.abs(criterionResult(record.manual.criteria, ctx.question).score - record.manual.score) > EPS) validatedCurrent = false; } catch { validatedCurrent = false; } }
    // Also recover saved reruns made before obsolete validations were cleared.
    if (validatedCurrent && autoCurrent && (record.automatic.at > record.manual.at || record.automatic.score !== record.manual.score || record.automatic.comment !== record.manual.comment || JSON.stringify(record.automatic.criteria) !== JSON.stringify(record.manual.criteria))) validatedCurrent = false;
    const confirmedCurrent = manualCurrent || validatedCurrent;
    const stale = !confirmedCurrent && !autoCurrent && !!(record?.manual || record?.automatic);
    const result = confirmedCurrent ? record.manual : autoCurrent ? record.automatic : null;
    return { manualCurrent, validatedCurrent, confirmedCurrent, autoCurrent, stale, result, needsReview: stale || !!(result && !confirmedCurrent && record.automatic.needsReview) };
  }
  function sameAnswer(previous, current) {
    if (typeof previous !== 'string' || typeof current !== 'string') return false;
    if (previous === current) return true;
    try {
      const before = JSON.parse(previous), after = JSON.parse(current);
      return Array.isArray(before) && Array.isArray(after) && ((before.length === 8 && before[0] === 'grading-v1') || (before.length === 5 && before[0] === 'grading-v2')) && before.length === after.length && JSON.stringify(before.slice(0, -1)) === JSON.stringify(after.slice(0, -1));
    } catch { return false; }
  }
  function criterionResult(value, q) {
    if (!Array.isArray(value) || value.length !== q.criteria.length) throw new Error('Le détail reçu ne contient pas tous les critères du barème.');
    const seen = new Set(), criteria = value.map(c => {
      if (!Number.isSafeInteger(c?.number) || c.number < 1 || c.number > q.criteria.length || seen.has(c.number) || !Number.isFinite(c.points) || c.points < 0 || c.points > q.criteria[c.number - 1].points) throw new Error('Les points reçus pour un critère sont invalides.');
      if (c.points !== 0 && c.points !== q.criteria[c.number - 1].points) throw new Error(`Le critère ${c.number} doit recevoir 0 ou la totalité de ses points (${q.criteria[c.number - 1].points}). Les points partiels sont interdits.`);
      seen.add(c.number); return { number: c.number, points: c.points };
    }).sort((a, b) => a.number - b.number);
    const total = Number(criteria.reduce((sum, c) => sum + c.points, 0).toPrecision(15));
    if (total > q.maxPoints + EPS) throw new Error('La somme des critères dépasse les points de la question.');
    return { criteria, score: Math.min(total, q.maxPoints) };
  }
  function validateResult(value, q) {
    if (!value || !Number.isFinite(value.score) || value.score < 0 || value.score > q.maxPoints || typeof value.comment !== 'string' || !value.comment.trim() || value.comment.length > 2000 || typeof value.needsReview !== 'boolean' || typeof value.reviewReason !== 'string' || value.reviewReason.length > 1000 || (value.needsReview && !value.reviewReason.trim())) throw new Error('Note ou commentaire reçu invalide. La note doit respecter les points de la question.');
    const result = criterionResult(value.criteria, q);
    if (Math.abs(result.score - value.score) > EPS) throw new Error('La somme des critères reçus ne correspond pas à la note.');
    return { ...result, comment: value.comment.trim(), needsReview: value.needsReview, reviewReason: value.reviewReason.trim() };
  }
  function validateGrade(value) {
    if (!value || value.version !== 1) throw new Error('Format de correction inconnu.');
    const result = { version: 1 };
    const str = (v, max) => { if (typeof v !== 'string' || v.length > max) throw new Error('Données de correction invalides.'); return v; };
    const score = (r, commentLimit = 4000) => {
      if (!Number.isFinite(r.maxPoints) || r.maxPoints <= 0 || r.maxPoints > 10000 || !Number.isFinite(r.score) || r.score < 0 || r.score > r.maxPoints || typeof r.comment !== 'string' || !r.comment.trim()) throw new Error('Note sauvegardée invalide.');
      return { score: r.score, maxPoints: r.maxPoints, comment: str(r.comment, commentLimit), sourceKey: str(r.sourceKey, 100000), at: str(r.at, 100) };
    };
    // Historical corrections can contain partial marks. Preserve their data
    // for comparison; the policy in questionKey makes them stale on reopening.
    const savedCriteria = values => {
      if (!Array.isArray(values) || !values.length || values.length > 100) throw new Error('Détail de correction invalide.');
      const seen = new Set();
      return values.map(c => {
        if (!Number.isSafeInteger(c?.number) || c.number < 1 || c.number > values.length || seen.has(c.number) || !Number.isFinite(c.points) || c.points < 0 || c.points > 10000) throw new Error('Critère sauvegardé invalide.');
        seen.add(c.number); return { number: c.number, points: c.points };
      }).sort((a, b) => a.number - b.number);
    };
    if (value.automatic) {
      const a = value.automatic;
      if (typeof a.needsReview !== 'boolean') throw new Error('Détail de correction invalide.');
      const criteria = savedCriteria(a.criteria);
      if (Math.abs(criteria.reduce((sum, c) => sum + c.points, 0) - a.score) > EPS || typeof a.reviewReason !== 'string' || (a.needsReview && !a.reviewReason.trim())) throw new Error('Total de correction invalide.');
      result.automatic = { ...score(a), criteria, needsReview: a.needsReview, reviewReason: str(a.reviewReason, 1000), model: str(a.model, 150) };
    }
    if (value.manual) {
      if (!['manual', 'accepted-auto'].includes(value.manual.by)) throw new Error('Origine de note invalide.');
      result.manual = { ...score(value.manual, 30000), by: value.manual.by };
      if (value.manual.criteria !== undefined) {
        const criteria = savedCriteria(value.manual.criteria);
        if (Math.abs(criteria.reduce((sum, c) => sum + c.points, 0) - value.manual.score) > EPS) throw new Error('Total de correction manuelle invalide.');
        result.manual.criteria = criteria;
      }
    }
    if (value.error) result.error = { message: str(value.error.message, 1000), sourceKey: str(value.error.sourceKey, 100000), at: str(value.error.at, 100) };
    return result;
  }
  window.GradingCore = { payload, issues, questionKey, context, resultState, criterionResult, validateResult, validateGrade };
})();
