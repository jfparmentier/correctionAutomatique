/* Copier ce fichier vers config.local.js après clonage.
   Le fichier personnel config.local.js est exclu de Git.
   Pour un hébergement public, conserver les clés API côté serveur PHP. */
window.COPIES_CONFIG = {
  apiKey: '',
  models: { analysis: 'gpt-5.4' },
  gradingReasoningEffort: 'low',
  gradingConcurrency: 10,
  timeoutMs: 120000,
  confusionSynthesisTimeoutMs: 300000
};
