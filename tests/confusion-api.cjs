/* Exercise real request serialization and deadlines with a virtual clock. */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { webcrypto, createHash } = require('node:crypto');
const requests = [], timers = new Map(); let clock = 0, timerId = 0;
const context = { crypto: webcrypto, TextEncoder, AbortController, DOMException,
  setTimeout(fn, ms) { const id = ++timerId; timers.set(id, { fn, at: clock + ms, ms }); return id; },
  clearTimeout(id) { timers.delete(id); },
  fetch(url, options) {
    return new Promise((resolve, reject) => {
      const request = { url, signal: options.signal, body: JSON.parse(options.body), resolve, reject,
        reply(value) { resolve({ ok: true, status: 200, json: async () => ({ status: 'completed', output: [{ content: [{ type: 'output_text', text: JSON.stringify(value) }] }] }) }); } };
      requests.push(request);
      if (options.signal.aborted) reject(new DOMException('Aborted', 'AbortError'));
      else options.signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
    });
  }
}; context.window = context;
for (const file of ['grading-core.js', 'confusion-core.js', 'confusion-api.js']) vm.runInNewContext(fs.readFileSync(path.join(__dirname, '..', file), 'utf8'), context);
const AI = context.ConfusionAI;
const question = { statement: 'Décrire la transformation.', expectedAnswer: 'Elle échange de la chaleur avec le bain.', maxPoints: 1.3, criteria: [{ description: 'Justifier les échanges thermiques.', points: 1.3 }] };
const credentials = { key: 'test-only', model: 'gpt-test', timeoutMs: 90000, reasoningEffort: 'low' };
const observations = [];
// Same volume as the reported Q4: 112 observations from 66 nonblank answers.
for (let answer = 1; answer <= 66; answer++) for (let error = 1; error <= (answer <= 46 ? 2 : 1); error++) {
  const answerId = `r_${createHash('sha256').update(`answer-${answer}`).digest('hex')}`;
  observations.push({ id: `${answerId}:${error}`, answerId, summary: error === 1 ? 'Confond isotherme et adiabatique.' : 'Applique la relation sans vérifier ses conditions.', evidence: 'La réponse affirme que la relation s’applique.', criteria: [1] });
}
const advance = ms => { clock += ms; for (const [id, timer] of [...timers]) if (timer.at <= clock) { timers.delete(id); timer.fn(); } };
const duration = () => [...timers.values()].at(-1).ms;
const response = () => ({ categories: [{ id: 'C1', title: 'Conditions d’application', description: 'La condition adiabatique n’est pas vérifiée.' }], assignments: observations.map((_, i) => ({ errorId: i + 1, categoryIds: ['C1'] })).reverse() });
async function main() {
  const before = JSON.stringify(observations), run = AI.synthesize({ question, observations, credentials }), request = requests.at(-1), body = request.body;
  assert.equal(duration(), 300000); assert.equal(body.store, false); assert.deepEqual(body.reasoning, { effort: 'low' });
  const input = JSON.parse(body.input[0].content[0].text);
  assert.equal(input.erreurs.length, 112); assert.equal(new Set(input.erreurs.map(e => e.answerId)).size, 66);
  assert.deepEqual(input.erreurs.map(e => e.id), Array.from({ length: 112 }, (_, i) => i + 1));
  assert.equal(body.text.format.schema.properties.assignments.items.properties.errorId.type, 'integer');
  assert.doesNotMatch(JSON.stringify(body), /r_[a-f0-9]{64}/);
  advance(90001); assert.equal(request.signal.aborted, false);
  request.reply(response()); const result = await run;
  assert.equal(result.assignments.length, 112); assert.equal(result.assignments[0].errorId, observations.at(-1).id);
  for (const assignment of result.assignments) assert.ok(observations.some(error => error.id === assignment.errorId));
  assert.equal(JSON.stringify(observations), before); assert.equal(timers.size, 0);
  console.log('OK Volume Q4 (112 erreurs) : identifiants courts, regroupement des réponses conservé, associations restituées sans modifier les observations et délai de 90 secondes réservé aux analyses.');

  const timeout = AI.synthesize({ question, observations, credentials });
  advance(300000);
  await assert.rejects(timeout, /Regroupement des erreurs : délai GPT dépassé \(5 min\)/); assert.equal(timers.size, 0);
  const configured = AI.synthesize({ question, observations, credentials: { ...credentials, synthesisTimeoutMs: 450000 } });
  assert.equal(duration(), 450000); requests.at(-1).reply(response()); await configured;
  const analyze = AI.analyze({ question, credentials, item: { grade: { score: 0, criteria: [{ number: 1, points: 0 }], comment: 'Condition non vérifiée.' }, review: '' }, image: 'data:image/png;base64,test' });
  assert.equal(duration(), 90000); advance(90000);
  await assert.rejects(analyze, /Analyse d’une réponse : délai GPT dépassé \(90 s\)/);
  console.log('OK Délai de synthèse distinct et configurable, expiration identifiant l’étape, durée des analyses inchangée.');

  const controller = new AbortController(), cancelled = AI.synthesize({ question, observations, credentials, signal: controller.signal });
  controller.abort(); await assert.rejects(cancelled, error => error.name === 'AbortError'); assert.equal(timers.size, 0);
  const bodyController = new AbortController(), reading = AI.synthesize({ question, observations, credentials, signal: bodyController.signal });
  requests.at(-1).resolve({ ok: true, status: 200, json: () => new Promise((resolve, reject) => {
    requests.at(-1).signal.addEventListener('abort', () => reject(new DOMException('Aborted', 'AbortError')), { once: true });
  }) });
  await new Promise(resolve => setImmediate(resolve)); bodyController.abort();
  await assert.rejects(reading, error => error.name === 'AbortError'); assert.equal(timers.size, 0);
  console.log('OK Arrêt utilisateur prioritaire, y compris pendant la lecture du JSON, sans laisser de minuteur actif.');

  for (const invalid of ['1', 0, 113, 1.5, null]) {
    const pending = AI.synthesize({ question, observations, credentials }), value = response(); value.assignments[0].errorId = invalid;
    requests.at(-1).reply(value); await assert.rejects(pending, /Association d’erreur inconnue/);
  }
  for (const change of [value => value.assignments.pop(), value => value.assignments.push(value.assignments[0])]) {
    const pending = AI.synthesize({ question, observations, credentials }), value = response(); change(value);
    requests.at(-1).reply(value); await assert.rejects(pending, /chaque erreur|dupliquée/);
  }
  const count = requests.length;
  assert.deepEqual(JSON.parse(JSON.stringify(await AI.synthesize({ question, observations: [], credentials }))), { categories: [], assignments: [] });
  assert.equal(requests.length, count); assert.equal(timers.size, 0);
  console.log('OK Identifiants hors plage, non entiers, manquants et dupliqués refusés ; aucune requête pour une synthèse vide.');

  const synthesis = { categories: [{ id: 'C1', title: 'Conditions', description: 'Conditions non vérifiées.' }], assignments: observations.map(error => ({ errorId: error.id, categoryIds: ['C1'] })) };
  const review = AI.synthesize({ question, observations, credentials, previous: synthesis, feedback: 'Séparer les omissions.' });
  const revisedInput = JSON.parse(requests.at(-1).body.input[0].content[0].text);
  assert.deepEqual(revisedInput.categories_precedentes, synthesis.categories); assert.equal(revisedInput.points_a_corriger, 'Séparer les omissions.');
  assert.doesNotMatch(JSON.stringify(revisedInput), /r_[a-f0-9]{64}/); requests.at(-1).reply(response()); await review;
  const audit = AI.audit({ question, observations, synthesis, credentials });
  assert.equal(duration(), 300000); assert.equal(requests.at(-1).body.text.format.name, 'controle_categories_question');
  assert.doesNotMatch(JSON.stringify(requests.at(-1).body), /r_[a-f0-9]{64}/);
  requests.at(-1).reply({ needsRevision: true, reviewAnswerIds: [2, 1], note: 'Observations contradictoires.' });
  const audited = await audit, answerIds = [...new Set(observations.map(error => error.answerId))];
  assert.deepEqual(Array.from(audited.reviewAnswerIds), [answerIds[1], answerIds[0]]);
  for (const reviewAnswerIds of [[67], [1, 1], [1, 2, 3, 4, 5, 6], ['1']]) {
    const invalid = AI.audit({ question, observations, synthesis, credentials });
    requests.at(-1).reply({ needsRevision: true, reviewAnswerIds, note: '' });
    await assert.rejects(invalid, /inconnue|invalide/);
  }
  assert.equal(timers.size, 0);
  console.log('OK Révision avec les catégories précédentes, contrôle final anonyme, références de relecture vérifiées et limite de cinq réponses.');
}
main().catch(error => { console.error(error); process.exitCode = 1; });
