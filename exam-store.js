/* Local persistence. Documents are separate from metadata, so typing does not
   rewrite PDF bytes. Never pass an API key to this module. */
(() => {
  'use strict';
  let db = null;
  const exams = new Map(), documents = new Map(), settings = new Map();
  const batches = new Map(), batchDocuments = new Map();
  const unsavedBatches = new Set(), pendingBatchDocuments = new Map();
  const unsavedExams = new Set(), pendingDocuments = new Map();
  const examWrites = new Map(), batchWrites = new Map();
  const copy = value => value == null ? value : structuredClone(value);
  function transaction(stores, mode, action) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, mode);
      let result;
      tx.oncomplete = () => resolve(result);
      tx.onerror = tx.onabort = () => reject(tx.error || new Error('Écriture locale impossible.'));
      try {
        const req = action(tx);
        if (req) req.onsuccess = () => { result = req.result; };
      } catch (error) {
        // A synchronous put failure must also roll back requests already
        // queued in this transaction (metadata and PDF stay consistent).
        try { tx.abort(); } catch { /* Already inactive. */ }
        reject(error);
      }
    });
  }
  window.ExamStore = {
    get persistent() { return !!db; },
    async init() {
      try {
        db = await new Promise((resolve, reject) => {
          let settled = false;
          const timer = setTimeout(() => { settled = true; reject(new Error('Stockage local indisponible.')); }, 5000);
          const req = indexedDB.open('copies-exams', 2);
          req.onupgradeneeded = () => {
            for (const name of ['exams', 'documents', 'settings', 'batches', 'batchDocuments']) {
              if (!req.result.objectStoreNames.contains(name)) req.result.createObjectStore(name);
            }
          };
          req.onsuccess = () => {
            clearTimeout(timer);
            if (settled) { req.result.close(); return; }
            req.result.onversionchange = () => req.result.close();
            settled = true; resolve(req.result);
          };
          req.onerror = req.onblocked = () => { settled = true; clearTimeout(timer); reject(req.error || new Error('Fermez les autres onglets de Copies puis rechargez.')); };
        });
        const all = await transaction('exams', 'readonly', tx => tx.objectStore('exams').getAll());
        all.forEach(exam => exams.set(exam.id, exam));
        const allBatches = await transaction('batches', 'readonly', tx => tx.objectStore('batches').getAll());
        allBatches.forEach(batch => batches.set(batch.id, batch));
        await transaction('settings', 'readwrite', tx => tx.objectStore('settings').put(true, 'storage-probe'));
      } catch (error) { db?.close(); db = null; }
      return [...exams.values()].map(exam => ({ ...copy(exam), ...this.batchCounts(exam.id) }));
    },
    async getDocument(id) {
      if (!documents.has(id) && db) {
        const value = await transaction('documents', 'readonly', tx => tx.objectStore('documents').get(id));
        if (value) documents.set(id, value);
      }
      return copy(documents.get(id));
    },
    async save(exam, document) {
      exams.set(exam.id, copy(exam));
      if (document) { documents.set(exam.id, copy(document)); pendingDocuments.set(exam.id, document); }
      unsavedExams.add(exam.id);
      const version = (examWrites.get(exam.id) || 0) + 1; examWrites.set(exam.id, version);
      const source = pendingDocuments.get(exam.id);
      if (db) await transaction(['exams', 'documents'], 'readwrite', tx => {
        tx.objectStore('exams').put(exam, exam.id);
        if (source) tx.objectStore('documents').put(source, exam.id);
      });
      if (db) {
        if (examWrites.get(exam.id) === version) unsavedExams.delete(exam.id);
        if (pendingDocuments.get(exam.id) === source) pendingDocuments.delete(exam.id);
      }
    },
    async remove(id) {
      const associated = [...batches.values()].filter(b => b.examId === id);
      if (db) await transaction(['exams', 'documents', 'batches', 'batchDocuments'], 'readwrite', tx => {
        tx.objectStore('exams').delete(id); tx.objectStore('documents').delete(id);
        for (const batch of associated) { tx.objectStore('batches').delete(batch.id); tx.objectStore('batchDocuments').delete(batch.id); }
      });
      exams.delete(id); documents.delete(id);
      unsavedExams.delete(id); pendingDocuments.delete(id); examWrites.delete(id);
      for (const batch of associated) { batches.delete(batch.id); batchDocuments.delete(batch.id); unsavedBatches.delete(batch.id); pendingBatchDocuments.delete(batch.id); batchWrites.delete(batch.id); }
    },
    batchCounts(examId) {
      const list = [...batches.values()].filter(b => b.examId === examId);
      return { batchCount: list.length, copyCount: list.reduce((sum, b) => sum + b.copies.length, 0) };
    },
    listBatches(examId) { return [...batches.values()].filter(b => b.examId === examId).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)).map(copy); },
    hasUnsavedBatches(examId) { return [...batches.values()].some(b => b.examId === examId && unsavedBatches.has(b.id)); },
    hasUnsavedExam(id) { return unsavedExams.has(id); },
    hasUnsaved(id) { return id ? unsavedExams.has(id) || this.hasUnsavedBatches(id) : unsavedExams.size > 0 || unsavedBatches.size > 0; },
    isBatchUnsaved(id) { return unsavedBatches.has(id); },
    async getBatchDocument(id) {
      if (!batchDocuments.has(id) && db) {
        const data = await transaction('batchDocuments', 'readonly', tx => tx.objectStore('batchDocuments').get(id));
        if (data) batchDocuments.set(id, data);
      }
      return copy(batchDocuments.get(id));
    },
    async saveBatch(batch, document) {
      batches.set(batch.id, copy(batch));
      if (document) { batchDocuments.set(batch.id, copy(document)); pendingBatchDocuments.set(batch.id, document); }
      unsavedBatches.add(batch.id);
      const version = (batchWrites.get(batch.id) || 0) + 1; batchWrites.set(batch.id, version);
      const source = pendingBatchDocuments.get(batch.id);
      if (db) await transaction(['batches', 'batchDocuments'], 'readwrite', tx => {
        tx.objectStore('batches').put(batch, batch.id);
        if (source) tx.objectStore('batchDocuments').put(source, batch.id);
      });
      if (db) { if (batchWrites.get(batch.id) === version) unsavedBatches.delete(batch.id); if (pendingBatchDocuments.get(batch.id) === source) pendingBatchDocuments.delete(batch.id); }
    },
    async removeBatch(id) {
      if (db) await transaction(['batches', 'batchDocuments'], 'readwrite', tx => { tx.objectStore('batches').delete(id); tx.objectStore('batchDocuments').delete(id); });
      batches.delete(id); batchDocuments.delete(id);
      unsavedBatches.delete(id); pendingBatchDocuments.delete(id);
      batchWrites.delete(id);
    },
    async importExam(exam, document, bundles) {
      if (db) await transaction(['exams', 'documents', 'batches', 'batchDocuments'], 'readwrite', tx => {
        tx.objectStore('exams').put(exam, exam.id);
        if (document) tx.objectStore('documents').put(document, exam.id);
        for (const bundle of bundles) { tx.objectStore('batches').put(bundle.batch, bundle.batch.id); tx.objectStore('batchDocuments').put(bundle.document, bundle.batch.id); }
      });
      exams.set(exam.id, copy(exam)); if (document) documents.set(exam.id, copy(document));
      for (const bundle of bundles) { batches.set(bundle.batch.id, copy(bundle.batch)); batchDocuments.set(bundle.batch.id, copy(bundle.document)); }
      if (!db) {
        unsavedExams.add(exam.id); if (document) pendingDocuments.set(exam.id, document);
        for (const bundle of bundles) { unsavedBatches.add(bundle.batch.id); pendingBatchDocuments.set(bundle.batch.id, bundle.document); }
      }
    },
    async retryExam(id) {
      const exam = exams.get(id); if (!exam) throw new Error('Examen introuvable.');
      const errors = [];
      try { await this.save(copy(exam)); } catch { errors.push('configuration'); }
      for (const batch of this.listBatches(id).filter(b => unsavedBatches.has(b.id))) {
        try { await this.saveBatch(batch); } catch { errors.push(batch.title); }
      }
      if (errors.length || !db || this.hasUnsaved(id)) throw new Error('L’enregistrement local n’a pas abouti. Exportez une sauvegarde JSON pour conserver toutes les données en mémoire.');
    },
    async readSavedMetadata(id) {
      if (!db) throw new Error('Le stockage local est indisponible. Exportez une sauvegarde JSON.');
      const exam = await transaction('exams', 'readonly', tx => tx.objectStore('exams').get(id));
      const all = await transaction('batches', 'readonly', tx => tx.objectStore('batches').getAll());
      return { exam, batches: all.filter(b => b.examId === id).sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id)) };
    },
    async readSavedDocument(id, batch = false) {
      if (!db) throw new Error('Le stockage local est indisponible.');
      const name = batch ? 'batchDocuments' : 'documents';
      return transaction(name, 'readonly', tx => tx.objectStore(name).get(id));
    },
    async getSetting(key) {
      if (!settings.has(key) && db) settings.set(key, await transaction('settings', 'readonly', tx => tx.objectStore('settings').get(key)));
      return copy(settings.get(key));
    },
    async setSetting(key, value) {
      if (db) await transaction('settings', 'readwrite', tx => tx.objectStore('settings').put(value, key));
      settings.set(key, copy(value));
    },
    async readPrototype() {
      if (!db) return null;
      return new Promise(resolve => {
        const req = indexedDB.open('copies-local-prototype', 1);
        req.onupgradeneeded = () => req.transaction.abort();
        req.onerror = req.onblocked = () => resolve(null);
        req.onsuccess = () => {
          const legacy = req.result;
          if (!legacy.objectStoreNames.contains('sessions')) { legacy.close(); resolve(null); return; }
          const read = legacy.transaction('sessions').objectStore('sessions').get('current');
          read.onsuccess = () => { legacy.close(); resolve(read.result || null); };
          read.onerror = () => { legacy.close(); resolve(null); };
        };
      });
    }
  };
})();
