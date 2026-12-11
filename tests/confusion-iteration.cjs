const assert = require('node:assert/strict');
const { fixture, complete, until, tick } = require('./confusion-concurrency.cjs');
async function main() {
  const f = fixture(3, 45), run = f.workspace.generate(f.state); await complete(f); await run;
  const rounds = f.stages.filter(stage => stage.type === 'synthesis');
  assert.deepEqual(rounds.map(stage => stage.observations.length), [15, 30, 45]);
  assert.deepEqual(rounds.map(stage => stage.requestsAtCall), [15, 30, 45]);
  assert.equal(rounds[0].previous, null); assert.equal(rounds[1].previous.categories[0].id, 'C1');
  assert.equal(f.stages.at(-1).type, 'audit'); assert.equal(f.state.cache.iteration.phase, 'complete');
  assert.equal(f.requests.length, 45); assert.equal(f.peak(), 3); assert.ok(f.context.ConfusionCore.current(f.state.data, f.state.cache));
  const restored = f.context.ConfusionCore.restore(JSON.parse(JSON.stringify(f.state.cache)));
  assert.equal(restored.iteration.round, 3); assert.equal(restored.iteration.phase, 'complete');
  console.log('OK Trois lots : première classification avant la fin des analyses, confrontation aux catégories précédentes, reclassification globale et contrôle final.');

  const fail = fixture(3, 45); fail.control.failSynthesis = 2;
  const failedRun = fail.workspace.generate(fail.state); await complete(fail); await failedRun;
  assert.equal(fail.state.cache.iteration.round, 1); assert.equal(Object.keys(fail.state.cache.analyses).length, 30);
  const resume = fixture(2, 45); resume.state.cache = resume.context.ConfusionCore.restore(JSON.parse(JSON.stringify(fail.state.cache)));
  resume.writes.push(structuredClone(resume.state.cache));
  const resumedRun = resume.workspace.generate(resume.state); await complete(resume); await resumedRun;
  assert.equal(resume.requests.length, 15); assert.equal(resume.stages[0].observations.length, 30); assert.equal(resume.syntheses(), 2);
  assert.equal(resume.state.cache.iteration.phase, 'complete');
  const audit = fixture(2, 20); audit.control.failAudit = true;
  const auditRun = audit.workspace.generate(audit.state); await complete(audit); await auditRun;
  assert.equal(audit.state.cache.iteration.phase, 'audit'); const calls = audit.syntheses(), analyses = audit.requests.length;
  const auditResume = audit.workspace.generate(audit.state); await complete(audit); await auditResume;
  assert.equal(audit.requests.length, analyses); assert.equal(audit.syntheses(), calls); assert.equal(audit.state.cache.iteration.phase, 'complete');
  console.log('OK Reprise après restauration JSON au tour interrompu, sans répéter les analyses ni les tours déjà enregistrés ; reprise du seul contrôle si nécessaire.');

  const review = fixture(2, 32), targets = review.state.data.items.slice(0, 2).map(item => item.id);
  review.control.audit = { needsRevision: true, reviewAnswerIds: targets, note: 'Préciser les observations ambiguës et séparer les omissions.' };
  const reviewRun = review.workspace.generate(review.state); let answered = 0; const seen = new Set();
  while (review.workspace.busy) {
    const pending = review.requests.slice(answered); answered = review.requests.length;
    for (const request of pending) {
      const repeated = seen.has(request.item.id); seen.add(request.item.id);
      request.resolve(repeated ? { ...review.value, errors: [...review.value.errors, { summary: 'Justification absente.', evidence: 'Aucun argument.', criteria: [1] }] } : review.value);
    }
    await tick();
  }
  await reviewRun;
  assert.equal(review.requests.length, 34); assert.equal(review.syntheses(), 4);
  assert.equal(review.state.cache.iteration.reviewed.length, 2); assert.equal(review.stages.at(-1).observations.length, 34);
  assert.equal(review.stages.at(-1).feedback, review.control.audit.note);
  assert.ok(review.context.ConfusionCore.current(review.state.data, review.state.cache));
  console.log('OK Relectures limitées aux réponses signalées, observations réellement réanalysées et consolidation de toutes les associations après modification des erreurs.');

  const interrupted = fixture(2, 20), ids = interrupted.state.data.items.slice(0, 2).map(item => item.id);
  interrupted.control.audit = { needsRevision: true, reviewAnswerIds: ids, note: 'Observations contradictoires.' };
  const interruptedRun = interrupted.workspace.generate(interrupted.state); answered = 0;
  while (interrupted.state.cache.iteration?.phase !== 'review') {
    const pending = interrupted.requests.slice(answered); answered = interrupted.requests.length;
    pending.forEach(request => request.resolve(interrupted.value)); await tick();
  }
  await until(() => interrupted.requests.length === 22); interrupted.requests[20].resolve(interrupted.value);
  await until(() => interrupted.writes.at(-1).iteration.reviewed.length === 1);
  interrupted.workspace.controller.abort(); await interruptedRun;
  const finish = fixture(2, 20); finish.state.cache = finish.context.ConfusionCore.restore(JSON.parse(JSON.stringify(interrupted.state.cache)));
  const finishRun = finish.workspace.generate(finish.state); await complete(finish); await finishRun;
  assert.equal(finish.requests.length, 1); assert.equal(finish.requests[0].item.id, ids[1]);
  assert.equal(finish.syntheses(), 1); assert.equal(finish.state.cache.iteration.reviewed.length, 2);
  console.log('OK Arrêt pendant une relecture : progression par copie sauvegardée, seule relecture restante relancée avant la consolidation finale.');

  const planData = { sourceKey: 'b'.repeat(64), items: Array.from({ length: 67 }, (_, i) => ({ id: `r_${i.toString(16).padStart(64, '0')}`, batch: { id: i % 2 ? 'b1' : 'b2' }, grade: { score: i % 3 } })) };
  const plan = f.context.ConfusionCore.createIteration(planData);
  assert.deepEqual(Array.from(plan.waves, wave => wave.length), [15, 15, 37]);
  assert.equal(new Set(plan.waves.flat()).size, 67); assert.ok(f.context.ConfusionCore.reusableIteration(planData, plan));
  assert.equal(f.context.ConfusionCore.reusableIteration({ ...planData, sourceKey: 'c'.repeat(64) }, plan), false);
  assert.throws(() => f.context.ConfusionCore.restore({ version: 1, analyses: {}, iteration: { ...plan, waves: [[plan.waves[0][0], plan.waves[0][0]]] } }));
  assert.throws(() => f.context.ConfusionCore.validateAudit({ needsRevision: true, reviewAnswerIds: plan.waves[0].slice(0, 6), note: '' }));
  console.log('OK Plan varié et borné à trois tours, contrôle des références et limite de cinq relectures.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
