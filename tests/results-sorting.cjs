const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const context = { window: {} };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../results-core.js'), 'utf8'), context);
const rows = [
  { number: 1, total: 10, assignedIdentity: { firstName: 'Pierre', lastName: 'Abo' }, grades: [{ questionId: 'q', score: 10 }], complete: true },
  { number: 2, total: 2, assignedIdentity: { firstName: 'Aristide', lastName: 'Bruan' }, grades: [{ questionId: 'q', score: 2 }], complete: true },
  { number: 3, total: 0, assignedIdentity: { firstName: 'Émile', lastName: 'Évrard' }, grades: [{ questionId: 'q', score: null }], complete: false },
  { number: 4, total: null, assignedIdentity: { firstName: 'Zébulon', lastName: 'abo' }, grades: [{ questionId: 'q', score: 0 }], complete: false }
];
const order = (key, direction) => Array.from(context.window.ResultsCore.sortRows(rows, key, direction), row => row.number);
assert.deepEqual(order('total', 1), [3, 2, 1, 4]); assert.deepEqual(order('total', -1), [1, 2, 3, 4]);
assert.deepEqual(order('question:q', 1), [4, 2, 1, 3]); assert.deepEqual(order('question:q', -1), [1, 2, 4, 3]);
assert.deepEqual(order('student', 1), [1, 4, 2, 3]); assert.deepEqual(order('copy', -1), [4, 3, 2, 1]);
assert.deepEqual(order('student', -1), [3, 2, 1, 4]);
assert.deepEqual(order('state', 1), [3, 4, 1, 2]); assert.deepEqual(rows.map(row => row.number), [1, 2, 3, 4]);
console.log('OK Tri numérique et alphabétique, zéros conservés, notes absentes en dernier dans les deux sens, égalités stables et données sources inchangées.');
