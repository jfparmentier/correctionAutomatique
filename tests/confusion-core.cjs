const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto } = require('node:crypto');
const context = { crypto: webcrypto, TextEncoder }; context.window = context;
for (const file of ['batches-core.js', 'grading-core.js', 'confusion-core.js']) vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context);
const C = context.ConfusionCore, G = context.GradingCore;
const q = { id: 'q1', title: 'Vitesse', statement: 'Décrire le mouvement.', expectedAnswer: 'Accélération nulle, vitesse constante.', maxPoints: 2, region: { page: 1, x: .1, y: .1, w: .8, h: .3 }, criteria: [{ description: 'Vitesse', points: 1 }, { description: 'Accélération', points: 1 }] };
const exam = { questions: [q] };
const observation = (summary = 'Confond vitesse et accélération.') => ({ summary, evidence: 'La réponse assimile accélération nulle et vitesse nulle.', criteria: [1] });
const good = { status: 'errors', note: '', errors: [observation()] };
async function main() {
  const rows = [];
  for (let i = 0; i < 7; i++) {
    const batch = { id: 'batch', hash: 'pdf-hash', createdAt: '2026-01-01T00:00:00.000Z', adjustments: {} }, copy = { id: `c${i}`, pages: [i + 1] };
    const ctx = G.context(exam, batch, copy, q, await G.questionKey(q));
    const result = { score: i === 2 ? 2 : 0, maxPoints: 2, criteria: q.criteria.map((_, n) => ({ number: n + 1, points: i === 2 ? 1 : 0 })), comment: 'Commentaire retenu', sourceKey: ctx.sourceKey, by: 'manual' };
    rows.push({ batch, copy, number: i + 1, grades: [{ questionId: q.id, result: i === 5 ? null : result, criteriaCurrent: i !== 6, confirmed: true }] });
  }
  const data = await C.dataset(exam, q, rows), cache = C.restore();
  assert.equal(data.total, 7); assert.equal(data.graded, 5); assert.equal(data.items.length, 4); assert.equal(data.ungraded, 1); assert.equal(data.incompatible, 1);
  assert.equal(data.excluded[0].number, 7); assert.equal(data.excluded[0].copyId, 'c6'); assert.match(data.excluded[0].reason, /ancienne version/);
  const fullCredit = structuredClone(rows); fullCredit[6].grades[0].result.score = 2;
  const fullData = await C.dataset(exam, q, fullCredit);
  assert.equal(fullData.graded, 6); assert.equal(fullData.incompatible, 0); assert.equal(fullData.excluded.length, 0); assert.equal(fullData.items.length, 4);
  data.items.forEach((item, i) => { cache.analyses[item.id] = { sourceKey: item.sourceKey, result: C.validateAnalysis(i < 2 ? { ...good, errors: i ? [observation(), observation('Omet l’unité.')] : [observation()] } : { status: i === 2 ? 'blank' : 'unreadable', note: 'Aucun élément fiable.', errors: [] }), model: 'test', at: new Date().toISOString() }; });
  const observations = C.observations(data, cache);
  const synthesis = { categories: [{ id: 'vitesse', title: 'Vitesse et accélération', description: 'Les deux grandeurs sont confondues.' }, { id: 'unite', title: 'Unités', description: 'L’unité est omise.' }], assignments: observations.map((o, i) => ({ errorId: o.id, categoryIds: i === 2 ? ['vitesse', 'unite'] : ['vitesse'] })) };
  cache.synthesis = { sourceKey: data.sourceKey, result: C.validateSynthesis(synthesis, observations), at: new Date().toISOString(), model: 'test' };
  assert.equal(C.current(data, cache), true);
  const summary = C.summary(data, cache);
  assert.equal(summary.categories[0].count, 2); assert.equal(summary.categories[0].percentage, 50); assert.equal(summary.categories[0].classPercentage, 40); assert.equal(summary.categories[0].examples.length, 2);
  assert.equal(summary.categories[1].count, 1); assert.equal(summary.special.length, 2);
  assert.equal(C.current(data, C.restore(JSON.parse(JSON.stringify(cache)))), true);
  const duplicated = await C.dataset(exam, q, [rows[0], structuredClone(rows[0])]);
  assert.notEqual(duplicated.items[0].id, duplicated.items[1].id);
  console.log('OK Fréquences par copie distincte, multi catégories, réponses blanches et illisibles, dénominateurs et restauration du cache.');
  const original = data.sourceKey;
  rows[0].identity = { firstName: 'Nouveau', lastName: 'Nom' }; rows[0].batch.id = 'nouveau-batch'; rows[0].copy.id = 'nouvelle-copie';
  const restoredQ = { ...q, id: 'restored', title: 'Titre modifié', criteria: q.criteria.map(c => ({ ...c, id: 'nouveau' })) };
  const restoredRows = structuredClone(rows); restoredRows.forEach(row => row.grades[0].questionId = restoredQ.id);
  const imported = await C.dataset({ questions: [restoredQ] }, restoredQ, restoredRows);
  assert.equal(imported.sourceKey, original); assert.equal(C.current(imported, cache), true);
  assert.equal((await C.dataset(exam, q, rows.slice().reverse())).sourceKey, original);
  rows[0].grades[0].result.comment = 'Correction retouchée.';
  const changed = await C.dataset(exam, q, rows);
  assert.notEqual(changed.sourceKey, original); assert.equal(C.current(changed, cache), false);
  assert.equal(changed.items.filter(item => !C.analysis(cache, item)).length, 1);
  rows[1].batch.adjustments[2] = { ...context.BatchCore.defaultAdjustment(), angle: 1 };
  const recropped = await C.dataset(exam, q, rows);
  assert.equal(recropped.items.filter(item => !C.analysis(cache, item)).length, 2);
  const removed = await C.dataset(exam, q, rows.slice(1)); assert.notEqual(removed.sourceKey, recropped.sourceKey);
  const editedQ = { ...q, expectedAnswer: 'Nouvelle réponse attendue.' };
  assert.notEqual((await C.dataset(exam, editedQ, rows)).sourceKey, recropped.sourceKey);
  console.log('OK Cache indépendant des identités, des nouveaux identifiants de restauration, du titre et du tri ; invalidation par commentaire, recadrage, suppression et contexte pédagogique.');
  for (const invalid of [{ ...good, status: 'blank' }, { ...good, errors: [] }, { ...good, errors: [{ ...observation(), criteria: [1, 1] }] }, { ...good, errors: [{ ...observation(), criteria: [3] }] }]) assert.throws(() => C.validateAnalysis(invalid, 2));
  for (const invalid of [
    { ...synthesis, assignments: synthesis.assignments.slice(1) },
    { ...synthesis, assignments: [...synthesis.assignments, synthesis.assignments[0]] },
    { ...synthesis, assignments: [{ errorId: observations[0].id, categoryIds: ['inventee'] }] },
    { ...synthesis, categories: [...synthesis.categories, synthesis.categories[0]] },
    { ...synthesis, categories: [...synthesis.categories, { id: 'inutilisee', title: 'Vide', description: 'Vide' }] },
    { ...synthesis, assignments: [...synthesis.assignments, { errorId: `r_${'a'.repeat(64)}:1`, categoryIds: ['vitesse'] }] }
  ]) assert.throws(() => C.validateSynthesis(invalid, observations));
  assert.throws(() => C.restore({ version: 1, analyses: { '__proto__': {} }, synthesis: { sourceKey: 'incorrect' } }));
  assert.deepEqual(JSON.parse(JSON.stringify(C.validateSynthesis({ categories: [], assignments: [] }, []))), { categories: [], assignments: [] });
  console.log('OK Rejet des analyses incohérentes, critères inconnus, références inventées, catégories dupliquées et erreurs oubliées.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
