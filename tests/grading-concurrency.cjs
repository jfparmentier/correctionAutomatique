/* Exercise the real correction scheduler and save queue without API calls. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const tick = () => new Promise(resolve => setImmediate(resolve));
async function until(predicate) {
  for (let i = 0; i < 1000; i++) { if (predicate()) return; await tick(); }
  throw new Error('La correction n’a pas atteint l’état attendu.');
}
function fixture(concurrency, count = 12) {
  const controls = new Map(), events = new Map(), requests = [], writes = [], persisted = new Map();
  const control = id => {
    if (!controls.has(id)) controls.set(id, { addEventListener(type, handler) { events.set(`${id}:${type}`, handler); } });
    return controls.get(id);
  };
  let active = 0, peak = 0;
  const window = { GradingCore: {}, addEventListener() {} };
  const document = { getElementById: control, addEventListener(type, handler) { events.set(type, handler); } };
  const GradingAI = { correct(args) {
    active++; peak = Math.max(peak, active);
    return new Promise((resolve, reject) => {
      let done = false;
      const finish = (fn, value) => { if (!done) { done = true; active--; fn(value); } };
      args.signal.addEventListener('abort', () => finish(reject, new DOMException('Annulé', 'AbortError')), { once: true });
      requests.push({ ...args, resolve: value => finish(resolve, value), reject: error => finish(reject, error) });
    });
  } };
  vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', 'grading.js'), 'utf8'), { window, document, GradingAI, AbortController, structuredClone, setTimeout, clearTimeout, TypeError });
  const workspace = Object.create(window.GradingWorkspace.prototype);
  Object.assign(workspace, {
    saveQueue: Promise.resolve(), pending: 0, busy: false, externalBusy: false,
    hooks: {
      getCredentials: () => ({ key: 'fixture', model: 'fixture', concurrency, timeoutMs: 1000 }),
      store: { persistent: true, async saveBatch(snapshot) { await tick(); writes.push(snapshot); persisted.set(snapshot.id, snapshot); } },
      status() {}, changed() {}
    },
    eligible: () => true,
    image: async item => `image:${item.copy.id}:${item.question.id}`,
    questionLabel: q => q.id,
    refresh() {}, sync() {}, setBusy(value) { this.busy = value; },
    message(text = '') { this.notice = text; }
  });
  workspace.bind();
  // The same copies have two questions, across two batches. Out-of-order
  // completions must merge into the saved batch without losing either grade.
  const batches = Array.from({ length: 2 }, (_, b) => ({ id: `b${b}`, copies: Array.from({ length: Math.ceil(count / 4) }, (_, c) => ({ id: `b${b}-c${c}` })) }));
  const items = Array.from({ length: count }, (_, n) => {
    const batch = batches[n % 2], copy = batch.copies[Math.floor(n / 4)];
    return { batch, copy, question: { id: `q${Math.floor(n / 2) % 2}`, maxPoints: 2 }, ctx: { sourceKey: `source:${n}` }, number: n + 1 };
  });
  const value = request => ({ score: 2, comment: request.image, criteria: [{ number: 1, points: 2 }], needsReview: false, reviewReason: '' });
  return { workspace, items, requests, writes, persisted, value, control, events, peak: () => peak };
}
async function complete(f) {
  let resolved = 0;
  while (f.workspace.running) {
    const pending = f.requests.slice(resolved); resolved = f.requests.length;
    for (const request of pending.reverse()) request.resolve(f.value(request));
    await tick();
  }
}
async function main() {
  for (const [concurrency, limit] of [[undefined, 10], [1, 1], [2, 2], [20, 20], [21, 20]]) {
    const f = fixture(concurrency, 24), run = f.workspace.correct(f.items);
    await until(() => f.requests.length === limit);
    assert.equal(f.peak(), limit);
    // Let a later answer arrive first. The next request must start without
    // waiting for the slowest answer in the initial group.
    f.requests.at(-1).resolve(f.value(f.requests.at(-1)));
    await until(() => f.requests.length === limit + 1);
    assert.equal(f.peak(), limit);
    await complete(f); await run;
    assert.equal(f.requests.length, f.items.length);
    assert.equal(f.writes.length, f.items.length);
    for (const item of f.items) {
      const saved = f.persisted.get(item.batch.id).copies.find(copy => copy.id === item.copy.id).grades[item.question.id].automatic;
      assert.equal(saved.comment, `image:${item.copy.id}:${item.question.id}`);
      assert.equal(saved.sourceKey, item.ctx.sourceKey);
    }
    assert.equal(f.workspace.pending, 0); assert.equal(f.workspace.busy, false);
    assert.match(f.control('gradingProgress').textContent, /Correction terminée.*24 réponse/);
  }
  console.log('OK Concurrence 1, 2, 10 par défaut et 20 maximum, même si 21 est fourni ; renouvellement immédiat des appels et sauvegarde des réponses dans le désordre sur deux questions et deux lots.');

  for (const action of ['button', 'escape']) {
    const f = fixture(3), run = f.workspace.correct(f.items);
    await until(() => f.requests.length === 3);
    f.requests[0].resolve(f.value(f.requests[0])); await until(() => f.requests.length === 4);
    const completed = f.writes.length;
    if (action === 'button') f.events.get('cancelGrading:click')();
    else f.events.get('keydown')({ key: 'Escape' });
    await run;
    assert.ok(f.requests.every(request => request.signal.aborted || request === f.requests[0]));
    assert.equal(f.requests.length, 4); assert.equal(f.writes.length, completed);
    assert.match(f.control('gradingProgress').textContent, /Correction arrêtée.*1 réponse.*0 erreur/);
    const remaining = f.items.filter(item => !item.copy.grades?.[item.question.id]?.automatic);
    const resume = f.workspace.correct(remaining); await complete(f); await resume;
    assert.equal(f.writes.length, f.items.length);
    assert.equal(f.requests.filter(request => request.image === f.requests[0].image).length, 1);
  }
  console.log('OK Bouton et Échap : tous les appels annulés, succès conservé et reprise des seules réponses manquantes.');

  const quota = fixture(2), quotaRun = quota.workspace.correct(quota.items);
  await until(() => quota.requests.length === 2);
  quota.requests[0].reject(Object.assign(new Error('Quota atteint'), { status: 429 }));
  await until(() => quota.writes.length === 1);
  quota.requests[1].resolve(quota.value(quota.requests[1])); await quotaRun;
  assert.equal(quota.requests.length, 2); assert.equal(quota.writes.length, 2);
  assert.match(quota.workspace.notice, /Quota/);
  assert.equal(quota.items[1].copy.grades[quota.items[1].question.id].automatic.score, 2);
  console.log('OK Quota : aucun nouvel envoi et conservation des résultats des appels déjà partis.');

  const timeout = fixture(2, 4), timeoutRun = timeout.workspace.correct(timeout.items);
  await until(() => timeout.requests.length === 2);
  timeout.requests[1].resolve(timeout.value(timeout.requests[1]));
  await until(() => timeout.requests.length === 3);
  await until(() => timeout.writes.length === 1);
  // Request 0 expires independently; request 2 also has its own controller.
  await new Promise(resolve => setTimeout(resolve, 1100)); await timeoutRun;
  assert.equal(timeout.requests.length, 3);
  assert.equal(timeout.requests[0].signal.aborted, true);
  assert.equal(timeout.requests[1].signal.aborted, false);
  assert.match(timeout.workspace.notice, /Délai/);
  assert.equal(timeout.items[1].copy.grades[timeout.items[1].question.id].automatic.score, 2);
  console.log('OK Délais indépendants : arrêt de la file et succès conservé.');

  const gate = fixture(2, 4); let releaseGate;
  const imageGate = new Promise(resolve => { releaseGate = resolve; });
  gate.workspace.image = () => imageGate;
  const gateRun = gate.workspace.correct(gate.items);
  gate.events.get('cancelGrading:click')(); releaseGate('image'); await gateRun;
  assert.equal(gate.requests.length, 0); assert.equal(gate.writes.length, 0);
  console.log('OK Arrêt pendant le recadrage : aucun appel envoyé.');

  const rerun = fixture(2, 4), manualItem = rerun.items[0], validatedItem = rerun.items[1];
  const manual = { by: 'manual', score: 0, comment: 'Décision de l’enseignant.', sourceKey: 'ancien-barème' };
  manualItem.copy.grades = { [manualItem.question.id]: { version: 1, manual } };
  validatedItem.copy.grades = { [validatedItem.question.id]: { version: 1, manual: { by: 'accepted-auto', score: 0 } } };
  const rerunTask = rerun.workspace.correct(rerun.items); await complete(rerun); await rerunTask;
  assert.equal(rerun.requests.length, 3);
  assert.equal(rerun.requests.some(request => request.image === `image:${manualItem.copy.id}:${manualItem.question.id}`), false);
  assert.deepEqual(manualItem.copy.grades[manualItem.question.id], { version: 1, manual });
  assert.equal(validatedItem.copy.grades[validatedItem.question.id].manual, undefined);
  assert.equal(validatedItem.copy.grades[validatedItem.question.id].automatic.score, 2);
  console.log('OK Nouvelle correction : aucune requête pour les évaluations manuelles, même anciennes ; les anciennes validations GPT sont retirées après succès.');

  const retry = fixture(1, 1), item = retry.items[0];
  const accepted = { by: 'accepted-auto', score: 0 };
  item.copy.grades = { [item.question.id]: { version: 1, manual: accepted } };
  const retryTask = retry.workspace.correct(retry.items);
  await until(() => retry.requests.length === 1);
  retry.requests[0].reject(new Error('Réponse invalide.')); await retryTask;
  assert.deepEqual(item.copy.grades[item.question.id].manual, accepted);
  console.log('OK Une nouvelle correction échouée conserve la précédente validation.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
