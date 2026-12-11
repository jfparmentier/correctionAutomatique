/* Real report scheduler with controlled API completions and asynchronous saves. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(predicate) { for (let i = 0; i < 1000; i++) { if (predicate()) return; await tick(); } throw new Error('État du rapport non atteint.'); }
function fixture(concurrency, count = 12) {
  const requests = [], writes = [], stages = [], control = {}, question = { id: 'q1' };
  let active = 0, peak = 0, activeWrites = 0, peakWrites = 0, syntheses = 0;
  const context = { window: {}, AbortController, DOMException, document: { addEventListener() {} }, ConfusionAI: {
    analyze(args) {
      active++; peak = Math.max(peak, active);
      return new Promise((resolve, reject) => {
        let done = false;
        const finish = (fn, value) => { if (!done) { done = true; active--; fn(value); } };
        const request = { ...args, resolve: value => finish(resolve, value), reject: error => finish(reject, error) };
        args.signal.addEventListener('abort', () => request.reject(new DOMException('Arrêté', 'AbortError')), { once: true }); requests.push(request);
      });
    },
    async synthesize(args) {
      syntheses++;
      stages.push({ type: 'synthesis', requestsAtCall: requests.length, ...structuredClone({ observations: args.observations, previous: args.previous, feedback: args.feedback }) });
      for (const observation of args.observations) assert.ok(writes.at(-1).analyses[observation.answerId], 'La synthèse attend les sauvegardes du lot.');
      if (control.failSynthesis === syntheses) throw new Error('Synthèse interrompue');
      return { categories: args.observations.length ? [{ id: 'C1', title: 'Confusion', description: 'Deux notions confondues.' }] : [], assignments: args.observations.map(error => ({ errorId: error.id, categoryIds: ['C1'] })) };
    },
    async audit(args) {
      stages.push({ type: 'audit' });
      if (control.failAudit) { control.failAudit = false; throw new Error('Contrôle interrompu'); }
      return control.audit || { needsRevision: false, reviewAnswerIds: [], note: '' };
    }
  } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../confusion-core.js'), 'utf8'), context);
  context.ConfusionCore = context.window.ConfusionCore;
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../confusion-reports.js'), 'utf8'), context);
  const workspace = new context.window.ConfusionReports({
    getCredentials: () => ({ key: 'test', model: 'test', concurrency }), store: { persistent: true }, busy() {},
    async save() {
      activeWrites++; peakWrites = Math.max(peakWrites, activeWrites);
      try {
        await tick(); if (control.failSave && Object.keys(question.confusionReport.analyses).length) { control.failSave = false; throw new Error('Échec simulé'); }
        writes.push(structuredClone(question.confusionReport));
      } finally { activeWrites--; }
    }
  });
  workspace.render = () => {};
  workspace.update = (state, message, error = false) => { state.message = message; state.error = error; };
  workspace.image = async item => {
    if (control.holdCrop) { control.holdCrop = false; await new Promise(resolve => { control.finishCrop = resolve; }); }
    return item.id;
  };
  const items = Array.from({ length: count }, (_, n) => ({ id: `r_${n.toString(16).padStart(64, '0')}`, sourceKey: (n + 1).toString(16).padStart(64, '0'), number: n + 1 }));
  const state = { question, data: { question, items, graded: count, sourceKey: 'a'.repeat(64) }, cache: { version: 1, analyses: {}, synthesis: null } };
  const value = { status: 'errors', note: '', errors: [{ summary: 'Confusion observée.', evidence: 'Deux notions sont confondues.', criteria: [1] }] };
  return { workspace, state, requests, writes, stages, context, control, value, peak: () => peak, peakWrites: () => peakWrites, syntheses: () => syntheses };
}
async function complete(f) {
  let answered = 0;
  while (f.workspace.busy) {
    const pending = f.requests.slice(answered); answered = f.requests.length;
    for (const request of pending.reverse()) request.resolve(f.value);
    await tick();
  }
}
async function main() {
  for (const [concurrency, limit, count] of [[1, 1, 12], [2, 2, 12], [undefined, 10, 12], [20, 20, 67], [21, 20, 67]]) {
    const f = fixture(concurrency, count), run = f.workspace.generate(f.state), firstLimit = Math.min(limit, 15);
    await until(() => f.requests.length === firstLimit); assert.equal(f.peak(), firstLimit);
    // The first wave contains only 15 answers; larger limits are reached in
    // the final wave. Check immediate renewal when the first wave has room.
    if (firstLimit < 15) {
      f.requests.at(-1).resolve(f.value); await until(() => f.requests.length === firstLimit + 1);
    }
    await complete(f); await run;
    assert.equal(f.requests.length, count); assert.equal(Object.keys(f.state.cache.analyses).length, count);
    assert.equal(f.peak(), limit); assert.equal(f.peakWrites(), 1); assert.equal(f.syntheses(), count === 12 ? 1 : 3);
    assert.equal(Object.keys(f.writes.at(-1).analyses).length, count); assert.equal(f.state.error, false);
  }
  console.log('OK Concurrence 1, 2, 10 par défaut et 20 maximum, même si 21 est fourni ; renouvellement immédiat des appels, arrivées désordonnées, sauvegardes sérialisées sans perte et synthèse après leur achèvement.');

  const quota = fixture(3), quotaRun = quota.workspace.generate(quota.state);
  await until(() => quota.requests.length === 3); quota.requests[0].reject(new Error('Quota atteint'));
  await tick(); quota.requests[2].resolve(quota.value); quota.requests[1].resolve(quota.value); await quotaRun;
  assert.equal(quota.requests.length, 3); assert.equal(Object.keys(quota.state.cache.analyses).length, 2); assert.equal(quota.syntheses(), 0);
  assert.match(quota.state.message, /Quota/);
  const succeeded = quota.requests[1].item.id, resume = quota.workspace.generate(quota.state); await complete(quota); await resume;
  assert.equal(quota.requests.filter(request => request.item.id === succeeded).length, 1);
  assert.equal(Object.keys(quota.writes.at(-1).analyses).length, 12);
  console.log('OK Une erreur arrête les nouveaux envois, conserve les succès des appels déjà lancés et reprend les seules analyses manquantes.');

  const cancelled = fixture(3), cancelledRun = cancelled.workspace.generate(cancelled.state);
  await until(() => cancelled.requests.length === 3); cancelled.requests[0].resolve(cancelled.value);
  await until(() => cancelled.requests.length === 4); cancelled.workspace.controller.abort(); await cancelledRun;
  assert.equal(Object.keys(cancelled.state.cache.analyses).length, 1); assert.equal(cancelled.syntheses(), 0); assert.match(cancelled.state.message, /arrêtée/);
  const resumed = cancelled.workspace.generate(cancelled.state); await complete(cancelled); await resumed;
  assert.equal(Object.keys(cancelled.state.cache.analyses).length, 12);
  const crop = fixture(1); crop.control.holdCrop = true; const cropRun = crop.workspace.generate(crop.state);
  await until(() => crop.control.finishCrop); crop.workspace.controller.abort(); crop.control.finishCrop(); await cropRun; assert.equal(crop.requests.length, 0);
  console.log('OK Arrêt de tous les appels et pendant le recadrage ; résultats sauvegardés conservés et reprise possible.');

  const disk = fixture(2, 4); disk.control.failSave = true; const diskRun = disk.workspace.generate(disk.state);
  await until(() => disk.requests.length === 2); disk.requests.forEach(request => request.resolve(disk.value)); await diskRun;
  assert.equal(disk.requests.length, 2); assert.equal(Object.keys(disk.state.cache.analyses).length, 2); assert.equal(disk.syntheses(), 0);
  assert.match(disk.state.message, /enregistrement local/);
  const diskResume = disk.workspace.generate(disk.state); await complete(disk); await diskResume;
  assert.equal(Object.keys(disk.writes.at(-1).analyses).length, 4); assert.equal(disk.peakWrites(), 1);
  console.log('OK Échec d’écriture pendant des arrivées simultanées : analyses conservées en mémoire et reprise sans perte de résultat.');
}
module.exports = { fixture, complete, until, tick };
if (require.main === module) main().catch(error => { console.error(error); process.exitCode = 1; });
