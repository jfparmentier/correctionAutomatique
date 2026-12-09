const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = { window: {} };
for (const file of ['grading-core.js', 'results-core.js']) vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context);
const core = context.window.ResultsCore;
const exam = { questions: [
  { id: 'q1', title: 'Énergie 10', maxPoints: 2, criteria: [{ description: 'Bilan', points: 1.5 }, { description: 'Unité', points: .5 }, { description: 'Observation', points: 0 }] },
  { id: 'q2', title: 'énergie 2', maxPoints: 1, criteria: [{ description: 'Calcul', points: 1 }] },
  { id: 'q3', title: 'Aucune note', maxPoints: null, criteria: [] }
] };
const grade = (questionId, score, maxPoints, criteria, criteriaCurrent = true) => ({ questionId, result: { score, maxPoints, criteria }, criteriaCurrent });
const detail = (a, b) => [{ number: 2, points: b }, { number: 3, points: 0 }, { number: 1, points: a }];
const rows = [
  { grades: [grade('q1', 1.5, 2, detail(1.5, 0)), grade('q2', 0, 1, [{ number: 1, points: 0 }])] },
  { grades: [grade('q1', 2, 2, detail(1.5, .5)), grade('q2', 1, 1, [{ number: 1, points: 1 }])] },
  { grades: [grade('q1', 0, 2, detail(0, 0)), { questionId: 'q2', result: null }] },
  { grades: [{ questionId: 'q1', result: null }] },
  // Retained teacher decisions: no detail, partial historical marks, or an old rubric.
  { grades: [grade('q1', 1, 2, undefined)] },
  { grades: [grade('q1', 1, 2, detail(1, 0))] },
  { grades: [grade('q1', 4, 4, detail(1.5, .5), false)] },
  { grades: [grade('q1', NaN, 2, detail(0, 0)), grade('q2', 1, 0, [])] }
];
const before = structuredClone(rows), stats = core.questionStatistics(exam, rows), [first, second, empty] = stats;
assert.equal(first.count, 6); assert.ok(Math.abs(first.percentage - 62.5) < 1e-12);
assert.equal(first.criteriaCount, 3);
assert.equal(first.criteria[0].count, 3); assert.equal(first.criteria[0].correct, 2);
assert.ok(Math.abs(first.criteria[0].percentage - 200 / 3) < 1e-12);
assert.equal(first.criteria[1].correct, 1); assert.ok(Math.abs(first.criteria[1].percentage - 100 / 3) < 1e-12);
assert.equal(first.criteria[2].percentage, null);
assert.equal(second.count, 2); assert.equal(second.percentage, 50); assert.equal(second.criteria[0].percentage, 50);
assert.equal(empty.count, 0); assert.equal(empty.percentage, null);
assert.deepEqual(rows, before);
const order = (key, direction) => Array.from(core.sortQuestions(stats, key, direction), q => q.questionId);
assert.deepEqual(order('title', 1), ['q3', 'q2', 'q1']); assert.deepEqual(order('title', -1), ['q1', 'q2', 'q3']);
assert.deepEqual(order('percentage', 1), ['q2', 'q1', 'q3']); assert.deepEqual(order('percentage', -1), ['q1', 'q2', 'q3']);
const tied = [{ number: 2, title: 'a', percentage: 0 }, { number: 1, title: 'A', percentage: 0 }, { number: 3, title: 'b', percentage: null }];
for (const key of ['title', 'percentage']) assert.deepEqual(Array.from(core.sortQuestions(tied, key, -1), q => q.number), key === 'title' ? [3, 1, 2] : [1, 2, 3]);
assert.equal(core.questionStatistics({ questions: [] }, rows).length, 0);
for (const question of core.questionStatistics(exam, [])) { assert.equal(question.count, 0); assert.equal(question.percentage, null); }
console.log('OK Statistiques par question et critère : notes manuelles prioritaires, décimales, zéros, absences, barèmes historiques, détails incompatibles, critères sans points et tri dans les deux sens.');
