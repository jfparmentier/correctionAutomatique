/* Saved repeated corrections, including records written before this fix. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../grading-core.js'), 'utf8'), context);
const G = context.window.GradingCore;
const question = { maxPoints: 2, criteria: [{ points: 1.5 }, { points: .5 }] };
const key = rubric => JSON.stringify(['grading-v1', 'pdf-hash', [1, 2], 1, 0, 0, [.1, .2, .3, .4], rubric]);
const ctx = { sourceKey: key('new-rubric'), question };
const automatic = {
  score: 2, maxPoints: 2, criteria: [{ number: 1, points: 1.5 }, { number: 2, points: .5 }],
  comment: 'Nouvelle correction.', needsReview: false, reviewReason: '',
  sourceKey: ctx.sourceKey, at: '2026-12-08T12:00:00.000Z'
};
const previous = { ...automatic, score: 0, criteria: [{ number: 1, points: 0 }, { number: 2, points: 0 }], comment: 'Correction précédente.', sourceKey: key('old-rubric'), at: '2026-12-07T12:00:00.000Z' };
for (const sourceKey of [key('old-rubric'), ctx.sourceKey]) {
  const record = { version: 1, automatic, manual: { ...previous, sourceKey, by: 'accepted-auto' } };
  const state = G.resultState(record, ctx);
  assert.equal(state.result, automatic); assert.equal(state.stale, false);
  assert.equal(state.confirmedCurrent, false); assert.equal(state.needsReview, false);
  const flagged = { ...record, automatic: { ...automatic, needsReview: true, reviewReason: 'À vérifier.' } };
  assert.equal(G.resultState(flagged, ctx).needsReview, true);
}
const identicalRerun = { version: 1, automatic, manual: { ...automatic, by: 'accepted-auto', at: previous.at } };
assert.equal(G.resultState(identicalRerun, ctx).confirmedCurrent, false);
const validated = { version: 1, automatic, manual: { ...automatic, by: 'accepted-auto', at: '2026-12-08T13:00:00.000Z' } };
assert.equal(G.resultState(validated, ctx).validatedCurrent, true);
console.log('OK Les anciennes validations ne masquent pas un résultat GPT plus récent, y compris si sa note est identique ; les validations actuelles restent reconnues.');

const manual = { ...previous, by: 'manual' }, record = { version: 1, automatic, manual };
const before = JSON.stringify(record);
for (const q of [question, { maxPoints: 3, criteria: [{ points: 3 }] }]) {
  const state = G.resultState(record, { ...ctx, question: q });
  assert.equal(state.result, manual); assert.equal(state.manualCurrent, true);
  assert.equal(state.confirmedCurrent, true); assert.equal(state.stale, false);
}
assert.equal(JSON.stringify(record), before);
const differentAnswer = JSON.parse(ctx.sourceKey); differentAnswer[3] = 2;
assert.equal(G.resultState({ manual }, { ...ctx, sourceKey: JSON.stringify(differentAnswer) }).stale, true);
assert.equal(G.resultState({ manual }, { ...ctx, sourceKey: 'invalid' }).manualCurrent, false);
assert.equal(G.resultState({ manual }, { error: 'Page manquante.' }).manualCurrent, false);
const legacyManual = { ...manual }; delete legacyManual.criteria;
assert.equal(G.resultState({ manual: legacyManual }, ctx).result, legacyManual);
console.log('OK Les notes, critères et commentaires manuels sont conservés après modification du barème, sans mutation ; les changements de copie et de cadrage restent signalés.');
