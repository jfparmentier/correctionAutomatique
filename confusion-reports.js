/* On-demand orchestration. Each finished analysis is saved before continuing. */
(() => {
  'use strict';
  const C = window.ConfusionCore;
  const el = (tag, cls = '', text) => { const node = document.createElement(tag); node.className = cls; if (text !== undefined) node.textContent = text; return node; };
  const fmt = n => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 }).format(n);
  const check = signal => { if (signal?.aborted) throw new DOMException('Génération arrêtée.', 'AbortError'); };
  window.ConfusionReports = class {
    constructor(hooks) {
      this.hooks = hooks; this.states = new Map(); this.roots = new Map(); this.pdfs = new Map(); this.images = new Map(); this.cropQueue = Promise.resolve(); this.saveQueue = Promise.resolve(); this.generation = 0; this.busy = false;
      document.addEventListener('keydown', event => { if (event.key === 'Escape' && this.controller) { this.controller.abort(); this.update(this.active, 'Arrêt en cours… Les analyses terminées sont conservées.'); this.sync(); } });
    }
    show(exam, rows) { this.exam = exam; this.rows = rows; }
    close() {
      this.controller?.abort(); this.generation++;
      for (const pdf of this.pdfs.values()) void pdf.destroy().catch(() => {});
      this.pdfs.clear(); this.images.clear(); this.states.clear(); this.roots.clear(); this.exam = null; this.rows = []; this.cropQueue = Promise.resolve();
    }
    mount(questionId) {
      const root = el('section', 'confusion-report'); root.dataset.questionId = questionId; this.roots.set(questionId, root);
      let state = this.states.get(questionId);
      if (!state) {
        state = { question: this.exam.questions.find(q => q.id === questionId), message: '', error: false }; this.states.set(questionId, state);
        const generation = this.generation;
        void (async () => {
          try {
            state.data = await C.dataset(this.exam, state.question, this.rows); state.cache = C.restore(state.question.confusionReport);
          } catch (error) { state.message = error.message; state.error = true; }
          if (generation === this.generation) this.render(state);
        })();
      }
      this.render(state); return root;
    }
    setBusy(value, state) { this.busy = value; this.active = value ? state : null; this.hooks.busy(value); this.sync(); }
    update(state, message, error = false) {
      state.message = message; state.error = error;
      const status = this.roots.get(state.question.id)?.querySelector('[data-confusion-status]');
      if (status) { status.textContent = message; status.classList.toggle('error', error); }
    }
    sync() {
      for (const [id, root] of this.roots) {
        const state = this.states.get(id), ready = !!(state?.data && state?.cache), busy = this.busy || this.externalBusy;
        for (const button of root.querySelectorAll('button')) {
          const action = button.dataset.confusionAction;
          button.disabled = action === 'cancel' ? this.active !== state || this.controller?.signal.aborted : busy || !ready || (action === 'generate' && !state.data.graded) || (action === 'download' && !C.current(state.data, state.cache));
        }
      }
    }
    render(state) {
      const root = this.roots.get(state.question.id); if (!root) return;
      root.replaceChildren(el('h3', '', 'Rapport de confusion'));
      const status = el('p', 'api-status', state.message); status.dataset.confusionStatus = ''; status.setAttribute('role', 'status'); status.setAttribute('aria-live', 'polite'); status.classList.toggle('error', state.error);
      if (!state.data || !state.cache) { root.append(status); if (!state.error) status.textContent = 'Préparation du rapport…'; return; }
      const { data, cache } = state, current = C.current(data, cache), completed = data.items.filter(item => C.analysis(cache, item)).length;
      const pending = C.reusableIteration(data, cache.iteration) && cache.iteration.phase !== 'complete';
      root.append(el('p', 'grading-meta', `${data.graded} copie(s) corrigée(s) · ${data.items.length} réponse(s) sans note maximale.`));
      if (data.ungraded) root.append(el('p', 'grading-meta', `Hors analyse : ${data.ungraded} copie(s) sans correction actuelle.`));
      if (data.incompatible) {
        const details = el('details', 'confusion-exclusions'); details.append(el('summary', '', `${data.incompatible} correction(s) écartée(s) : voir les copies et les motifs`));
        details.append(el('p', 'grading-meta', 'Ces notes restent conservées dans les résultats. Leur contexte ou leur détail ne permet pas de les interpréter avec le barème actuel.'));
        for (const copy of data.excluded) {
          const entry = el('p', 'grading-meta'), open = el('button', 'text-button', `Copie ${copy.number} · ${fmt(copy.score)} / ${fmt(copy.maxPoints)} points · Voir la correction`);
          open.type = 'button'; open.dataset.confusionAction = 'open'; open.addEventListener('click', () => this.hooks.question?.(data.question.id, copy.batchId, copy.copyId));
          entry.append(open, el('span', '', copy.reason)); details.append(entry);
        }
        root.append(details);
      }
      if (!current) {
        root.append(el('p', 'grading-meta', cache.synthesis ? 'Le rapport est périmé : les réponses ou leur correction ont changé. Actualisez-le avant de télécharger le PDF.' : 'Analyse les erreurs fréquentes et les illustre avec des extraits de réponses. La génération utilise GPT uniquement à votre demande.'));
        if (completed) root.append(el('p', 'grading-meta', `${completed} / ${data.items.length} analyse(s) déjà disponible(s) et réutilisable(s).`));
        if (!data.graded) root.append(el('p', 'grading-meta', 'Corrigez au moins une réponse avec le barème actuel pour générer un rapport.'));
      } else root.append(el('p', 'grading-meta', `${this.hooks.store.persistent && !state.needsSave ? `Rapport enregistré le ${new Date(cache.synthesis.at).toLocaleString('fr-FR')}.` : 'Rapport disponible en mémoire.'} Le téléchargement ne nécessite aucun appel GPT.`));
      if (pending) root.append(el('p', 'grading-meta', `Affinement enregistré : ${cache.iteration.round} / ${cache.iteration.waves.length} tour(s) terminé(s). La reprise continue à l’étape interrompue.`));
      else if (cache.iteration?.phase === 'complete' && cache.iteration.waves.length) root.append(el('p', 'grading-meta', `Affinement itératif : ${cache.iteration.round} tour(s), contrôle final terminé, ${cache.iteration.reviewed.length} réponse(s) relue(s).`));
      const actions = el('div', 'confusion-actions');
      const button = (action, label, cls, handler) => { const node = el('button', `button ${cls}`, label); node.type = 'button'; node.dataset.confusionAction = action; node.addEventListener('click', handler); actions.append(node); };
      if (!current || pending) button('generate', pending ? 'Reprendre l’affinement' : cache.synthesis ? 'Actualiser le rapport' : completed ? 'Reprendre la génération' : 'Générer le rapport de confusion', 'primary', () => { void this.generate(state); });
      if (current) button('download', 'Télécharger le PDF', 'primary', () => { void this.download(state); });
      if (current && !pending && C.observations(data, cache).length) button('refine', 'Revoir les catégories', 'secondary', () => { void this.generate(state, true); });
      if (state.needsSave) button('save', 'Réessayer la sauvegarde', 'secondary', () => { void this.retrySave(state); });
      if (this.active === state) button('cancel', 'Arrêter', 'secondary', () => { this.controller?.abort(); this.update(state, 'Arrêt en cours… Les analyses terminées sont conservées.'); this.sync(); });
      root.append(actions, status);
      if (!this.hooks.store.persistent) root.append(el('p', 'grading-meta confusion-warning', 'Rapport conservé en mémoire : exportez une sauvegarde JSON de l’examen avant de fermer cette fenêtre.'));
      this.sync();
    }
    persist(state) {
      state.question.confusionReport = state.cache;
      const task = this.saveQueue.then(async () => {
        try { await this.hooks.save(); state.needsSave = false; }
        catch { state.needsSave = true; throw new Error('L’enregistrement local a échoué. Les analyses restent en mémoire. Réessayez la sauvegarde ou exportez une sauvegarde JSON avant de fermer.'); }
      });
      this.saveQueue = task.catch(() => {}); return task;
    }
    async retrySave(state) {
      if (this.busy || this.externalBusy) return;
      this.setBusy(true, state);
      try { await this.persist(state); this.update(state, 'Rapport sauvegardé.'); }
      catch (error) { this.update(state, error.message, true); }
      finally { this.setBusy(false); this.render(state); }
    }
    async generate(state, restart = false) {
      if (this.busy || this.externalBusy || !state.data?.graded) return;
      const credentials = this.hooks.getCredentials(), { data, cache } = state;
      const missing = data.items.filter(item => !C.analysis(cache, item));
      const reviewsPending = C.reusableIteration(data, cache.iteration) && cache.iteration.audit?.reviewAnswerIds.some(id => !cache.iteration.reviewed.includes(id));
      if ((missing.length || C.observations(data, cache).length || reviewsPending) && !credentials.key) { this.update(state, 'Renseignez une clé API dans Réglages GPT pour générer le rapport.', true); this.hooks.settings(); return; }
      this.controller = new AbortController(); const { signal } = this.controller;
      this.setBusy(true, state); this.render(state);
      try {
        // Drop removed answers, retaining all currently reusable analyses.
        const retained = new Set(data.items.map(item => item.id));
        for (const id of Object.keys(cache.analyses)) if (!retained.has(id)) delete cache.analyses[id];
        await this.iterate(state, credentials, signal, restart); this.update(state, 'Rapport prêt.');
      } catch (error) { this.update(state, signal.aborted ? 'Génération arrêtée. Les analyses terminées sont conservées ; vous pouvez reprendre.' : error.message, !signal.aborted); }
      finally { this.controller = null; this.setBusy(false); this.render(state); }
    }
    async iterate(state, credentials, signal, restart) {
      const { data, cache } = state;
      if (restart || !C.reusableIteration(data, cache.iteration) || cache.iteration.phase === 'complete') {
        cache.iteration = C.createIteration(data);
        if (cache.iteration.waves.length) await this.persist(state);
      }
      const iteration = cache.iteration, items = new Map(data.items.map(item => [item.id, item]));
      while (iteration.phase === 'rounds') {
        check(signal);
        const label = `Tour ${iteration.round + 1} / ${iteration.waves.length}`, wave = iteration.waves[iteration.round].map(id => items.get(id));
        const missing = wave.filter(item => !C.analysis(cache, item));
        await this.analyzeMissing(state, missing, credentials, signal, { label: `${label} · analyse libre`, total: wave.length });
        check(signal); this.update(state, `${label} · confrontation et révision des catégories…`);
        const ids = new Set(iteration.waves.slice(0, iteration.round + 1).flat());
        const observations = C.observations({ ...data, items: data.items.filter(item => ids.has(item.id)) }, cache);
        const result = await ConfusionAI.synthesize({ question: data.question, observations, previous: iteration.result, credentials, signal }); check(signal);
        iteration.result = C.validateSynthesis(result, observations); iteration.round++;
        if (iteration.round === iteration.waves.length) iteration.phase = 'audit';
        await this.persist(state);
      }
      if (iteration.phase === 'audit') {
        check(signal); this.update(state, 'Contrôle final : pertinence des catégories, associations et ambiguïtés…');
        const audit = await ConfusionAI.audit({ question: data.question, observations: C.observations(data, cache), synthesis: iteration.result, credentials, signal }); check(signal);
        iteration.audit = C.validateAudit(audit, new Set(data.items.map(item => item.id)));
        iteration.phase = iteration.audit.needsRevision ? 'review' : 'finalize'; await this.persist(state);
      }
      if (iteration.phase === 'review') {
        const missing = iteration.audit.reviewAnswerIds.filter(id => !iteration.reviewed.includes(id)).map(id => items.get(id));
        await this.analyzeMissing(state, missing, credentials, signal, { label: 'Relecture ciblée et indépendante', total: iteration.audit.reviewAnswerIds.length, completed: iteration.reviewed.length, review: true });
        check(signal); iteration.phase = 'consolidate'; await this.persist(state);
      }
      if (iteration.phase === 'consolidate') {
        check(signal); this.update(state, 'Consolidation finale après contrôle et relectures…');
        const observations = C.observations(data, cache);
        const result = await ConfusionAI.synthesize({ question: data.question, observations, previous: iteration.result, feedback: iteration.audit.note, credentials, signal }); check(signal);
        iteration.result = C.validateSynthesis(result, observations); iteration.phase = 'finalize'; await this.persist(state);
      }
      check(signal);
      cache.synthesis = { sourceKey: data.sourceKey, result: C.validateSynthesis(iteration.result, C.observations(data, cache)), at: new Date().toISOString(), model: C.observations(data, cache).length ? credentials.model : 'local' };
      iteration.phase = 'complete'; await this.persist(state);
    }
    async analyzeMissing(state, missing, credentials, signal, options = {}) {
      const { data, cache } = state, concurrency = Number.isInteger(credentials.concurrency) ? Math.max(1, Math.min(20, credentials.concurrency)) : 10;
      const total = options.total ?? data.items.length;
      let next = 0, active = 0, completed = options.completed ?? total - missing.length, stopped = false, firstError;
      const progress = () => this.update(state, `${options.label || 'Analyse des réponses'} : ${completed} / ${total} terminées · ${active} en cours${stopped ? ' · fin des appels déjà lancés…' : '…'}`);
      const worker = async () => {
        while (next < missing.length && !stopped && !signal.aborted) {
          const item = missing[next++]; active++; progress();
          try {
            const image = await this.image(item, signal); check(signal); if (stopped) continue;
            const result = await ConfusionAI.analyze({ question: data.question, item, image, credentials, signal }); check(signal);
            cache.analyses[item.id] = { sourceKey: item.sourceKey, result, at: new Date().toISOString(), model: credentials.model };
            if (options.review) { cache.iteration.reviewed.push(item.id); cache.synthesis = null; }
            await this.persist(state); completed++;
          } catch (error) {
            stopped = true; if (!signal.aborted && !firstError) firstError = error;
          } finally { active--; progress(); }
        }
      };
      await Promise.all(Array.from({ length: Math.min(concurrency, missing.length) }, () => worker()));
      check(signal); if (firstError) throw firstError;
    }
    async download(state) {
      if (this.busy || this.externalBusy || !C.current(state.data, state.cache)) return;
      this.controller = new AbortController(); const { signal } = this.controller;
      this.setBusy(true, state); this.render(state);
      try {
        const result = await ConfusionPDF.create({ exam: this.exam, data: state.data, cache: state.cache, loadImage: (item, signal) => this.image(item, signal), signal, onProgress: message => this.update(state, message) });
        check(signal); this.hooks.download(new Blob([result.bytes], { type: 'application/pdf' }), result.filename); this.update(state, 'PDF téléchargé.');
      } catch (error) { this.update(state, signal.aborted ? 'Export PDF annulé.' : error.message, !signal.aborted); }
      finally { this.controller = null; this.setBusy(false); this.render(state); }
    }
    async image(item, signal) {
      const generation = this.generation, key = item.ctx.sourceKey;
      const task = this.cropQueue.catch(() => {}).then(async () => {
        check(signal); if (generation !== this.generation) throw new Error('Affichage fermé.');
        if (this.images.has(key)) return this.images.get(key);
        let pdf = this.pdfs.get(item.batch.id);
        if (!pdf) {
          const source = await this.hooks.store.getBatchDocument(item.batch.id); check(signal);
          if (!(source?.bytes instanceof Uint8Array) || await BatchPDF.hash(source.bytes) !== item.batch.hash) throw new Error('Le PDF du lot est absent ou différent de l’original. Restaurez une sauvegarde de l’examen.');
          pdf = await BatchPDF.open(source);
          if (generation !== this.generation) { await pdf.destroy(); throw new Error('Affichage fermé.'); }
          this.pdfs.set(item.batch.id, pdf);
          if (this.pdfs.size > 2) { const first = this.pdfs.keys().next().value; await this.pdfs.get(first).destroy(); this.pdfs.delete(first); }
        }
        check(signal); const crop = await BatchPDF.answerCanvas(pdf, item.ctx.regions, signal); check(signal);
        if (generation !== this.generation) throw new Error('Affichage fermé.');
        const image = crop.toDataURL('image/png'); this.images.set(key, image); if (this.images.size > 24) this.images.delete(this.images.keys().next().value);
        return image;
      });
      this.cropQueue = task.then(() => {}, () => {}); return task;
    }
  };
})();
