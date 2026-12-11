/* Local identity review. PaddleOCR reads the displayed PNG on this computer.
   PDFs, identity images and the class roster never leave the browser. */
(() => {
  'use strict';
  const $ = id => document.getElementById(id), C = window.IdentityCore;
  const el = (tag, cls = '', text) => { const n = document.createElement(tag); n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const displayName = p => [p?.firstName, p?.lastName].filter(Boolean).join(' ') || 'Identité non renseignée';
  const icon = type => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 24 24'); svg.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS(svg.namespaceURI, 'path');
    path.setAttribute('d', type === 'edit' ? 'm16 3 5 5-12 12-6 1 1-6L16 3Zm-2 2 5 5M4 15l5 5' : 'M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5');
    svg.append(path); return svg;
  };
  const now = () => new Date().toISOString();
  const PAGE_SIZE = 40;
  const MAX_SUGGESTIONS = 3;
  window.IdentityWorkspace = class {
    constructor(hooks) {
      this.hooks = hooks; this.list = []; this.items = []; this.filtered = []; this.page = 0;
      this.busy = false; this.externalBusy = false; this.saveError = false; this.pending = 0;
      this.saveQueue = Promise.resolve(); this.cropQueue = Promise.resolve(); this.pdfs = new Map(); this.images = new Map(); this.generation = 0;
      this.matches = new WeakMap();
      this.validationNotice = ''; this.validationRetry = [];
      $('identitiesView').innerHTML = `
        <div class="batch-heading"><div><h2>Attribuer les étudiants</h2><p id="identitySummary" class="intro"></p></div><div class="batch-import-actions"><button id="readIdentities" class="button primary" type="button">Lancer l’identification</button><button id="rereadIdentities" class="button secondary" type="button">Relancer l’identification</button><button id="cancelIdentities" class="button secondary" type="button" hidden>Arrêter la lecture</button></div></div>
        <div id="identityNotice" class="notice" role="status" hidden></div>
        <div id="identityBlocker" class="notice identity-blocker" role="status" hidden><p id="identityBlockerMessage"></p><button id="reviewIdentityBatch" class="button secondary" type="button">Vérifier le lot dans Copies</button></div>
        <div id="identityProgress" class="identity-progress" role="status" hidden></div>
        <section class="roster-panel"><div><h3>Liste des étudiants <span class="optional">facultatif</span></h3><p id="rosterSummary" class="field-help"></p></div><div class="batch-import-actions"><button id="importRoster" class="button secondary" type="button">Importer un CSV</button><button id="removeRoster" class="text-button danger-text" type="button">Retirer la liste</button></div></section>
        <p class="field-help">L’identification démarre uniquement à votre demande. Après un ajout ou un changement de liste, relancez l’identification pour utiliser cette liste. Les attributions validées ou manuelles sont conservées.</p>
        <div class="identity-filters"><label>Lot<select id="identityBatch"><option value="">Tous les lots</option></select></label><label>État<select id="identityState"><option value="all">Tous les états</option><option value="exact">Correspondance exacte</option><option value="review">À vérifier</option><option value="missing">Identité à indiquer</option><option value="validated">Validées</option><option value="manual">Attribution manuelle</option></select></label><label class="identity-search">Rechercher<input id="identitySearch" type="search" placeholder="Nom, prénom, lot ou n° de copie"></label></div>
        <p id="identityScope" class="field-help"></p><div id="identityRows" class="identity-rows"></div>
        <div class="identity-pagination attribution-pagination"><button id="identityPrevious" class="button secondary" type="button">Précédentes</button><span id="identityPage"></span><button id="identityNext" class="button secondary" type="button">Suivantes</button><button id="validateIdentities" class="button primary" type="button" title="Valider toutes les attributions de la sélection, y compris les pages précédentes" hidden>Valider</button></div><p id="identityValidationStatus" class="field-help" role="status" hidden></p>
        <input id="rosterInput" type="file" accept=".csv,.tsv,text/csv,text/tab-separated-values" hidden>
        <dialog id="identityImageDialog" class="crop-image-dialog" aria-labelledby="identityImageTitle"><div class="crop-image-heading"><h2 id="identityImageTitle">Zone Prénom Nom</h2><div class="batch-import-actions"><button id="identityImageMinus" class="button secondary" type="button" aria-label="Dézoomer vers la page entière">−</button><button id="identityImagePlus" class="button secondary" type="button" aria-label="Agrandir l’extrait">+</button><button id="closeIdentityImage" class="button primary" type="button">Fermer</button></div></div><div id="identityImageViewport" class="crop-expanded"><img id="identityExpandedImage" alt="Zone Prénom Nom agrandie"></div></dialog>
        <dialog id="rosterDialog"><form id="rosterForm"><p class="eyebrow">LISTE LOCALE</p><h2>Vérifier les colonnes du CSV</h2><p id="rosterFilename" class="field-help"></p><label class="identity-checkbox"><input id="rosterHeader" type="checkbox"> La première ligne contient les en-têtes</label><label class="field-label" for="rosterOrder">Ordre des colonnes</label><select id="rosterOrder" class="full-input"><option value="first">Prénom, Nom</option><option value="last">Nom, Prénom</option></select><div id="rosterPreview" class="roster-preview"></div><p id="rosterError" class="field-help" role="alert"></p><div class="dialog-actions"><button id="cancelRoster" class="button secondary" type="button">Annuler</button><button id="saveRoster" class="button primary" type="submit">Utiliser cette liste</button></div></form></dialog>`;
      this.observer = new IntersectionObserver(entries => { for (const entry of entries) if (entry.isIntersecting) { this.observer.unobserve(entry.target); void this.loadRow(entry.target); } }, { rootMargin: '300px' });
      this.bind();
    }
    message(text = '', error = false) { $('identityNotice').textContent = text; $('identityNotice').hidden = !text; $('identityNotice').classList.toggle('error', error); }
    setBusy(value) { this.busy = value; this.hooks.busy(value); this.sync(); }
    get hasPending() { return this.pending > 0; }
    get pageSize() { return PAGE_SIZE; }
    async flush() { await this.saveQueue; }
    async save(batch) {
      batch.updatedAt = now(); const snapshot = structuredClone(batch); this.pending++;
      this.hooks.status('Sauvegarde des attributions…', 'saving');
      this.saveQueue = this.saveQueue.catch(() => {}).then(async () => {
        try {
          await this.hooks.store.saveBatch(snapshot);
          if (this.saveError) this.message('Sauvegarde rétablie. Les attributions sont enregistrées.');
          this.saveError = false; this.hooks.changed();
        }
        catch { this.saveError = true; this.message('Les attributions restent en mémoire. Exportez cet examen avant de fermer.', true); }
        finally {
          this.pending--;
          if (!this.pending) this.hooks.status(this.saveError || !this.hooks.store.persistent ? 'En mémoire · exportez cet examen' : 'Attributions enregistrées', this.saveError || !this.hooks.store.persistent ? 'memory' : 'saved');
        }
      });
      await this.saveQueue;
    }
    async show(exam) {
      await this.close(); this.exam = exam; this.exam.roster ||= []; this.list = this.hooks.store.listBatches(exam.id);
      $('identityBatch').replaceChildren(new Option('Tous les lots', ''));
      for (const batch of this.list) $('identityBatch').add(new Option(batch.title, batch.id));
      $('identityState').value = 'all'; $('identitySearch').value = ''; this.page = 0; this.message();
      $('identityProgress').hidden = true; this.refresh();
    }
    async close() {
      await this.flush(); this.generation++; this.observer.disconnect();
      // Wait until queued PDF renders finish before destroying their documents.
      await this.cropQueue.catch(() => {});
      for (const pdf of this.pdfs.values()) await pdf.destroy();
      this.pdfs.clear(); this.images.clear(); this.exam = null; this.list = []; this.items = []; this.filtered = [];
      this.matches = new WeakMap(); this.saveError = false;
      this.validationNotice = ''; this.validationRetry = [];
      this.editing = null; $('identityRows').replaceChildren(); $('rosterDialog').close(); $('identityImageDialog').close(); this.clearExpandedImage();
    }
    refresh() {
      if (!this.exam) return;
      this.items = []; let number = 0;
      const readiness = new Map(this.list.map(batch => [batch.id, C.readyBatch(batch, this.exam)]));
      for (const batch of this.list) for (const [index, copy] of batch.copies.entries()) {
        const ctx = C.context(this.exam, batch, copy), identity = copy.identity;
        const currentRead = identity?.read?.sourceKey === ctx.sourceKey && !ctx.error;
        let cached = currentRead && this.matches.get(identity.read);
        if (currentRead && cached?.roster !== this.exam.roster) {
          cached = { roster: this.exam.roster, result: C.match(identity.read, this.exam.roster) }; this.matches.set(identity.read, cached);
        }
        const proposal = currentRead ? cached.result : C.match(null, this.exam.roster);
        const confirmed = C.assignmentFresh(identity, ctx, this.exam.roster);
        const stale = !confirmed && !!(identity?.assignment || (identity?.read && !currentRead));
        const error = identity?.error?.sourceKey === ctx.sourceKey ? identity.error.message : '';
        const ready = readiness.get(batch.id);
        const state = confirmed ? 'confirmed' : stale ? 'stale' : ctx.error || !ready ? 'blocked' : error ? 'error' : !currentRead ? 'unread' : proposal.reliable ? 'proposed' : 'ambiguous';
        this.items.push({ batch, copy, ctx, proposal, currentRead, confirmed, stale, ready, error, state, number: ++number, localNumber: index + 1 });
      }
      this.duplicates = C.duplicates(this.items);
      for (const item of this.items) {
        const manual = item.copy.identity?.assignment?.by === 'manual';
        const validated = item.copy.identity?.assignment?.by === 'validated';
        // A displayed suggestion is not a saved attribution. Keep every
        // unassigned copy in the same list, including ambiguous OCR matches.
        const unassigned = !C.named(item.copy.identity?.assignment);
        item.category = unassigned ? 'missing' : item.confirmed && item.ready ? manual ? 'manual' : validated ? 'validated' : item.proposal.reason === 'exact' && !this.duplicates.has(item.copy.id) ? 'exact' : 'review' : 'review';
      }
      const count = this.items.filter(i => i.confirmed).length;
      const missing = this.items.filter(i => i.category === 'missing').length;
      $('identitySummary').textContent = `${count} / ${this.items.length} copie(s) attribuée(s) · ${this.items.filter(i => i.category === 'review').length} à vérifier${missing ? ` · ${missing} identité(s) à indiquer` : ''}`;
      const roster = this.exam.roster, homonyms = roster.length - new Set(roster.map(C.nameKey)).size;
      $('rosterSummary').textContent = roster.length ? `${roster.length} étudiant(s) · ${roster.filter(p => p.email).length} email(s) · ${this.exam.rosterSource || 'Liste importée'}${homonyms ? ` · ${homonyms} homonyme(s) : choisissez la bonne ligne manuellement` : ''}. Cette liste reste locale.` : 'Deux colonnes : prénom et nom ; une troisième colonne email est facultative pour l’envoi des copies. La liste aide à retrouver les noms malgré les erreurs de lecture. Sans liste, vérifiez et renseignez le prénom et le nom manuellement si nécessaire.';
      this.filter();
    }
    filter() {
      const batch = $('identityBatch').value, state = $('identityState').value, search = C.normalize($('identitySearch').value);
      this.filtered = this.items.filter(i => (!batch || i.batch.id === batch) && (!search || C.normalize(`${i.number} ${i.batch.title} ${displayName(i.copy.identity?.assignment)} ${displayName(i.proposal.person)} ${i.copy.identity?.read?.rawText || ''}`).includes(search)) && (state === 'all' || i.category === state));
      this.page = Math.min(this.page, Math.max(0, Math.ceil(this.filtered.length / PAGE_SIZE) - 1)); this.render();
    }
    canRead(i) { return i.ready && !i.ctx.error && !C.teacherDecision(i.copy.identity?.assignment); }
    pendingRead(i) { const identity = i.copy.identity, read = identity?.read; return !C.teacherDecision(identity?.assignment) && (!i.currentRead || read?.engine !== 'paddle' || identity?.error?.sourceKey === i.ctx.sourceKey); }
    needsRead(i) { return this.canRead(i) && this.pendingRead(i); }
    canValidate(i) { return i.ready && !i.ctx.error && i.confirmed && C.named(i.copy.identity?.assignment) && !this.duplicates.has(i.copy.id); }
    sync() {
      const busy = this.busy || this.externalBusy;
      for (const n of document.querySelectorAll('#identitiesView button,#identitiesView input,#identitiesView select')) n.disabled = busy;
      $('identityImageMinus').disabled = busy || !this.expandedPage || this.imageZoom <= this.minimumImageZoom;
      $('identityImagePlus').disabled = busy || !this.expandedPage || this.imageZoom >= 3;
      $('cancelIdentities').hidden = !this.reading; $('cancelIdentities').disabled = !this.reading || this.stopRequested;
      $('removeRoster').hidden = !this.exam?.roster?.length;
      if ($('rosterDialog').open) $('saveRoster').disabled = busy || !this.csvPeople;
      const unread = this.filtered.filter(i => this.needsRead(i)).length;
      const pending = this.filtered.filter(i => this.pendingRead(i)).length;
      const blocked = this.filtered.filter(i => !C.teacherDecision(i.copy.identity?.assignment) && (!i.ready || i.ctx.error));
      const readable = this.filtered.filter(i => this.canRead(i)), reread = readable.filter(i => i.copy.identity?.read).length;
      $('readIdentities').disabled = busy || !unread; $('readIdentities').textContent = `Lancer l’identification · ${unread || pending} copie(s)${!unread && pending ? ' à vérifier' : ''}`;
      $('rereadIdentities').hidden = !reread; $('rereadIdentities').disabled = busy || !readable.length;
      $('rereadIdentities').textContent = `Relancer l’identification · ${readable.length} copie(s)`;
      $('identityBlocker').hidden = !blocked.length;
      const error = blocked.find(i => i.ctx.error)?.ctx.error;
      $('identityBlockerMessage').textContent = blocked.length ? `${blocked.length} copie(s) ne peuvent pas encore être identifiées. ${error ? `${error} ` : ''}Vérifiez le découpage et les zones dans Copies, puis cliquez sur « Valider le lot ». L’identification pourra ensuite être lancée ici.` : '';
      $('reviewIdentityBatch').disabled = busy || !blocked.length;
      $('readIdentities').title = !unread && pending ? $('identityBlockerMessage').textContent : '';
      $('identityPrevious').disabled = busy || this.page === 0; $('identityNext').disabled = busy || (this.page + 1) * PAGE_SIZE >= this.filtered.length;
      const reviewing = $('identityState').value === 'review';
      const lastPage = this.filtered.length > 0 && (this.page + 1) * PAGE_SIZE >= this.filtered.length;
      const complete = this.filtered.length > 0 && this.filtered.every(i => this.canValidate(i));
      const retry = this.validationRetry.length > 0;
      $('validateIdentities').hidden = !reviewing || (!lastPage && !retry);
      $('validateIdentities').disabled = busy || !!this.editing || (!retry && !complete);
      $('validateIdentities').textContent = retry ? 'Réessayer la sauvegarde' : 'Valider';
      $('identityValidationStatus').textContent = reviewing ? this.validationNotice || (retry ? 'Validation conservée en mémoire. Réessayez la sauvegarde ou exportez cet examen avant de fermer.' : lastPage ? this.editing ? 'Terminez la modification du nom avant de valider la liste.' : !complete ? 'Vérifiez les lots, les attributions périmées et les doublons avant de valider toute la liste.' : `Valider confirme les ${this.filtered.length} attribution(s) de cette sélection et les classe dans « Validées ».` : '') : '';
      $('identityValidationStatus').hidden = !$('identityValidationStatus').textContent;
      for (const row of $('identityRows').children) {
        const item = this.items.find(i => i.copy.id === row.dataset.copyId);
        if (!item) continue;
        for (const button of row.querySelectorAll('[data-identity-action]')) {
          const action = button.dataset.identityAction;
          button.disabled = busy || row.dataset.loaded !== 'true' || (action === 'edit' && (!item.ready || !!item.ctx.error));
        }
        for (const control of row.querySelectorAll('.identity-name-input,.identity-roster-results button')) control.disabled = busy || !item.ready || !!item.ctx.error || row.dataset.loaded !== 'true';
      }
    }
    render() {
      this.editing = null; this.observer.disconnect(); $('identityRows').replaceChildren();
      const pageItems = this.filtered.slice(this.page * PAGE_SIZE, (this.page + 1) * PAGE_SIZE);
      $('identityScope').textContent = `${this.filtered.length} copie(s) dans cette sélection. L’identification porte sur toutes les pages de cette sélection, dans les lots validés. Les noms proposés restent à confirmer ; les attributions validées ou manuelles sont conservées.`;
      $('identityPage').textContent = this.filtered.length ? `${this.page * PAGE_SIZE + 1}–${this.page * PAGE_SIZE + pageItems.length} sur ${this.filtered.length}` : 'Aucune copie';
      if (!pageItems.length) $('identityRows').append(el('div', 'identity-empty', this.list.length ? 'Aucune copie ne correspond à ces filtres.' : 'Importez puis validez un lot dans l’onglet Copies pour commencer.'));
      const labels = { exact: 'Correspondance exacte', review: 'À vérifier', missing: 'Identité à indiquer', validated: 'Validée' };
      for (const item of pageItems) {
        const { copy, ctx, proposal } = item, row = el('article', 'identity-row'); row.dataset.copyId = copy.id;
        const crop = el('div', 'identity-crop'), image = el('img'); image.alt = `Zone Prénom Nom · copie ${item.number}`;
        crop.append(image, el('p', 'field-help crop-loading', ctx.error || 'Chargement de l’extrait…'));
        const content = el('div', 'identity-content'), heading = el('div', 'identity-name-line'), name = el('div', 'identity-name-slot');
        if (item.category !== 'missing') name.append(el('h3', 'identity-name', this.itemName(item)));
        heading.append(name);
        const edit = el('button', 'identity-edit'), imageButton = el('button', 'identity-image');
        edit.type = imageButton.type = 'button'; edit.dataset.identityAction = 'edit'; imageButton.dataset.identityAction = 'image';
        edit.append(icon('edit'), el('span', '', 'Modifier')); imageButton.append(icon('image'));
        imageButton.setAttribute('aria-label', 'Agrandir la zone Prénom Nom'); imageButton.title = 'Agrandir la zone Prénom Nom';
        edit.addEventListener('click', () => this.edit(item, row)); imageButton.addEventListener('click', () => { void this.enlarge(item); });
        if (item.category !== 'missing') heading.append(edit);
        heading.append(imageButton); content.append(heading);
        if (labels[item.category]) content.append(el('span', `identity-badge ${item.category}`, labels[item.category]));
        let help = ctx.error || (!item.ready ? 'Vérifiez le découpage et les zones, puis validez ce lot dans Copies.' : item.stale ? 'Les pages, la zone ou la liste ont changé. Vérifiez cet extrait puis modifiez l’attribution.' : item.error || (['manual', 'exact', 'validated'].includes(item.category) ? '' : proposal.reason === 'unreadable' ? 'Lecture incertaine : vérifiez l’extrait et choisissez ou saisissez un nom.' : proposal.reason === 'ambiguous' ? 'Correspondance ambiguë. Choisissez un étudiant ou modifiez le nom.' : proposal.reason === 'unlisted' ? 'Aucun étudiant suffisamment proche dans la liste.' : proposal.reason === 'approximate' ? 'Correspondance approchée, calculée localement.' : proposal.reason === 'without-list' ? 'Aucune liste locale : vérifiez le nom sur l’extrait.' : item.state === 'unread' ? 'Identité non lue.' : ''));
        if (help) content.append(el('p', 'field-help', help));
        if (item.confirmed && item.error) content.append(el('p', 'identity-warning', `Dernière relecture : ${item.error}`));
        if (this.duplicates.has(copy.id)) content.append(el('p', 'identity-warning', `Même identité sur la/les copie(s) ${this.duplicates.get(copy.id).join(', ')}. Vérifiez le doublon.`));
        row.append(crop, content); $('identityRows').append(row);
        if (item.category === 'missing') this.createEditor(item, row, true);
        if (!ctx.error) this.observer.observe(row);
      }
      this.sync();
    }
    async image(item) {
      if (item.ctx.error) throw new Error(item.ctx.error);
      const key = item.ctx.sourceKey, generation = this.generation;
      if (this.images.has(key)) return this.images.get(key);
      const task = this.cropQueue.catch(() => {}).then(async () => {
        if (generation !== this.generation) throw new Error('Affichage fermé.');
        if (this.images.has(key)) return this.images.get(key);
        const page = await this.renderImagePage(item);
        const canvas = BatchPDF.cropCanvas(page, item.ctx.region);
        if (!canvas) throw new Error('Extrait hors de la page. Ajustez la zone dans Copies.');
        const image = canvas.toDataURL('image/png'); this.images.set(key, image);
        if (this.images.size > 32) this.images.delete(this.images.keys().next().value);
        return image;
      });
      this.cropQueue = task.then(() => {}, () => {}); return task;
    }
    async renderImagePage(item) {
      if (item.ctx.error) throw new Error(item.ctx.error);
      let pdf = this.pdfs.get(item.batch.id);
      if (!pdf) {
        const source = await this.hooks.store.getBatchDocument(item.batch.id);
        if (!source) throw new Error('PDF du lot introuvable. Restaurez une sauvegarde.');
        pdf = await BatchPDF.open(source); this.pdfs.set(item.batch.id, pdf);
        if (this.pdfs.size > 2) { const first = this.pdfs.keys().next().value; await this.pdfs.get(first).destroy(); this.pdfs.delete(first); }
      }
      return BatchPDF.renderPage(pdf, item.ctx.sourcePage, item.ctx.adjustment);
    }
    async enlarge(item) {
      if (this.busy || this.externalBusy) return;
      this.setBusy(true); const generation = this.generation;
      try {
        const task = this.cropQueue.catch(() => {}).then(async () => {
          if (generation !== this.generation) throw new Error('Affichage fermé.');
          return this.renderImagePage(item);
        });
        this.cropQueue = task.then(() => {}, () => {});
        const page = await task;
        if (generation !== this.generation) return;
        this.expandedPage = page; this.expandedRegion = { ...item.ctx.region };
        const crop = BatchPDF.cropCanvas(page, this.expandedRegion);
        if (!crop) throw new Error('Extrait hors de la page. Ajustez la zone dans Copies.');
        this.expandedCropSource = crop.toDataURL('image/png');
        this.imageZoom = 1; this.minimumImageZoom = Math.min(this.expandedRegion.w, this.expandedRegion.h);
        $('identityImageTitle').textContent = `Zone Prénom Nom · copie ${item.number}`;
        this.renderExpandedImage(); await $('identityExpandedImage').decode();
        if (generation !== this.generation) return;
        $('identityImageDialog').showModal(); this.sizeExpandedImage();
      } catch (error) { this.clearExpandedImage(); this.message(error.message, true); }
      finally { this.setBusy(false); }
    }
    renderExpandedImage() {
      if (!this.expandedPage) return;
      const image = $('identityExpandedImage'), r = this.expandedRegion;
      if (this.imageZoom >= 1) image.src = this.expandedCropSource;
      else {
        const w = Math.min(1, r.w / this.imageZoom), h = Math.min(1, r.h / this.imageZoom);
        const region = { x: Math.max(0, Math.min(1 - w, r.x + r.w / 2 - w / 2)), y: Math.max(0, Math.min(1 - h, r.y + r.h / 2 - h / 2)), w, h };
        image.src = BatchPDF.cropCanvas(this.expandedPage, region).toDataURL('image/png');
      }
      image.style.width = `${Math.max(1, this.imageZoom) * 100}%`;
      image.style.maxHeight = this.imageZoom > 1 ? 'none' : 'calc(var(--crop-image-height, 70vh) - 2px)';
      $('identityImageViewport').scrollTo(0, 0); this.sync();
    }
    sizeExpandedImage() {
      const dialog = $('identityImageDialog'); if (!dialog.open) return;
      const style = getComputedStyle(dialog), heading = dialog.querySelector('.crop-image-heading');
      const available = innerHeight - 34 - heading.offsetHeight - 15 - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom);
      dialog.style.setProperty('--crop-image-height', `${Math.max(80, Math.min(innerHeight * .7, available))}px`);
    }
    clearExpandedImage() {
      this.expandedPage = null; this.expandedRegion = null; this.expandedCropSource = null;
      $('identityExpandedImage').removeAttribute('src');
    }
    async loadRow(row) {
      const item = this.items.find(i => i.copy.id === row.dataset.copyId);
      if (!item) return;
      try {
        const src = await this.image(item); if (!row.isConnected) return;
        row.querySelector('img').src = src; row.querySelector('.crop-loading').hidden = true; row.dataset.loaded = 'true'; this.sync();
      } catch (error) { if (row.isConnected) row.querySelector('.crop-loading').textContent = error.message; }
    }
    async assign(item, person, by) {
      if (this.busy || this.externalBusy || !item.ready || item.ctx.error || !C.named(person)) return;
      this.setBusy(true);
      try { await this.image(item); this.putAssignment(item, person, by); await this.save(item.batch); this.refresh(); }
      catch (error) { this.message(error.message, true); }
      finally { this.setBusy(false); }
    }
    async validateList() {
      if (this.busy || this.externalBusy || this.editing || $('identityState').value !== 'review') return;
      const retry = [...this.validationRetry], selected = retry.length ? [] : [...this.filtered];
      if (!retry.length && (!selected.length || (this.page + 1) * PAGE_SIZE < selected.length || selected.some(i => !this.canValidate(i)))) return;
      this.setBusy(true); this.validationNotice = '';
      try {
        // Check every crop before changing any attribution. A PDF/read failure
        // must not confirm names that could not be displayed for inspection.
        for (const item of selected) await this.image(item);
        for (const item of selected) {
          const assignment = item.copy.identity.assignment;
          this.putAssignment(item, { firstName: assignment.firstName, lastName: assignment.lastName, id: assignment.studentId }, 'validated');
        }
        const batches = retry.length ? retry : [...new Set(selected.map(i => i.batch))], failed = [];
        for (const batch of batches) { await this.save(batch); if (this.saveError) failed.push(batch); }
        this.validationRetry = failed; this.saveError = failed.length > 0;
        this.validationNotice = failed.length ? 'Validation conservée en mémoire. Réessayez la sauvegarde ou exportez cet examen avant de fermer.' : retry.length ? 'Validation enregistrée. Les attributions figurent dans « Validées ».' : `${selected.length} attribution(s) validée(s) et classée(s) dans « Validées ».`;
        this.refresh();
      } catch (error) { this.validationNotice = error.message; }
      finally { this.setBusy(false); }
    }
    putAssignment(item, person, by) {
      item.copy.identity ||= { version: 1 };
      item.copy.identity.assignment = { firstName: C.clean(person.firstName), lastName: C.clean(person.lastName), studentId: person.id || null, sourceKey: item.ctx.sourceKey, by, at: now() };
    }
    applyAutomaticAssignment(item, reread = false) {
      const identity = item.copy.identity;
      if (!item.ready || item.ctx.error || C.teacherDecision(identity?.assignment) || !identity?.read || identity.read.sourceKey !== item.ctx.sourceKey) return false;
      const proposal = C.match(identity.read, this.exam.roster);
      if (!proposal.reliable) {
        if (reread && identity.assignment) { delete identity.assignment; return true; }
        return false;
      }
      const person = proposal.person, assignment = identity.assignment;
      if (assignment?.sourceKey === item.ctx.sourceKey && assignment.studentId === (person.id || null) && assignment.firstName === person.firstName && assignment.lastName === person.lastName) return false;
      this.putAssignment(item, person, 'proposal'); return true;
    }
    async read(items) {
      items = items.filter(i => this.canRead(i));
      if (!items.length || this.busy || this.externalBusy) return;
      this.reading = true; this.stopRequested = false; this.setBusy(true); this.message();
      $('identityProgress').hidden = false; let completed = 0, failed = 0, stopped = false;
      try {
        for (const item of items) {
          if (this.stopRequested) { stopped = true; break; }
          const progress = `Lecture ${completed + failed + 1} / ${items.length} · copie ${item.number} · PaddleOCR`;
          $('identityProgress').textContent = progress;
          let timeout = false, timer;
          try {
            const image = await this.image(item);
            if (this.stopRequested) { stopped = true; break; }
            this.controller = new AbortController();
            timer = setTimeout(() => { timeout = true; this.controller?.abort(); }, 120000);
            const result = await IdentityOCR.recognize({ image, signal: this.controller.signal, onProgress: message => { $('identityProgress').textContent = `${progress} · ${message}`; } });
            item.copy.identity ||= { version: 1 };
            item.copy.identity.read = { ...result, sourceKey: item.ctx.sourceKey, model: IdentityOCR.model, engine: 'paddle', at: now() };
            this.applyAutomaticAssignment(item, true);
            delete item.copy.identity.error; completed++; await this.save(item.batch);
          } catch (error) {
            if (this.stopRequested) { stopped = true; break; }
            const message = timeout ? 'Délai de lecture dépassé. Relancez la lecture pour reprendre.' : `Lecture PaddleOCR impossible : ${error.message}`;
            item.copy.identity ||= { version: 1 }; item.copy.identity.error = { message, sourceKey: item.ctx.sourceKey, at: now() };
            failed++; await this.save(item.batch);
            this.message(message, true); stopped = true; break;
          } finally { clearTimeout(timer); this.controller = null; }
          this.refresh();
        }
      } finally {
        this.reading = false; this.refresh(); this.setBusy(false);
        $('identityProgress').textContent = `${stopped || this.stopRequested ? 'Lecture arrêtée' : 'Lecture terminée'} · ${completed} identité(s) lue(s) · ${failed} erreur(s). Les résultats sont conservés. « Lancer l’identification » reprend les lectures manquantes ou en erreur ; « Relancer l’identification » relit la sélection.`;
      }
    }
    async importCSV(file) {
      if (!file || this.busy || this.externalBusy) return;
      this.setBusy(true);
      try {
        if (file.size > 5 * 1024 * 1024) throw new Error('CSV limité à 5 Mo.');
        const bytes = await file.arrayBuffer(); let text;
        try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { text = new TextDecoder('windows-1252').decode(bytes); }
        this.csv = C.parseCSV(text); this.csvName = file.name;
        $('rosterFilename').textContent = file.name; $('rosterHeader').checked = this.csv.hasHeader; $('rosterOrder').value = this.csv.firstColumn; this.previewCSV(); $('rosterDialog').showModal();
      } catch (error) { this.message(error.message, true); }
      finally { this.setBusy(false); }
    }
    previewCSV() {
      $('rosterPreview').replaceChildren();
      try {
        this.csvPeople = C.rosterFromCSV(this.csv, $('rosterHeader').checked, $('rosterOrder').value);
        const table = el('table'), head = el('tr'); head.append(el('th', '', 'Prénom'), el('th', '', 'Nom'), el('th', '', 'Email')); table.append(head);
        for (const person of this.csvPeople.slice(0, 5)) { const row = el('tr'); row.append(el('td', '', person.firstName), el('td', '', person.lastName), el('td', '', person.email || '—')); table.append(row); }
        $('rosterPreview').append(table, el('p', 'field-help', `${this.csvPeople.length} étudiant(s) · aperçu des 5 premières lignes au maximum.`));
        $('rosterError').textContent = this.exam.roster.length ? 'Cette liste remplacera la liste actuelle. Les attributions validées ou manuelles seront conservées.' : ''; $('saveRoster').disabled = false;
      } catch (error) { this.csvPeople = null; $('rosterError').textContent = error.message; $('saveRoster').disabled = true; }
    }
    async replaceRoster(people, filename) {
      this.setBusy(true);
      try {
        this.exam.roster = people; this.exam.rosterSource = filename; this.exam.rosterImportedAt = now();
        // Keep teacher decisions. Relink only a unique identical full name.
        for (const batch of this.list) {
          let changed = false;
          for (const copy of batch.copies) if (C.teacherDecision(copy.identity?.assignment) && copy.identity.assignment.studentId) {
            const assignment = copy.identity.assignment, matches = people.filter(p => C.nameKey(p) === C.nameKey(assignment));
            const id = !people.length ? null : matches.length === 1 ? matches[0].id : assignment.studentId;
            if (id !== assignment.studentId) { assignment.studentId = id; changed = true; }
          }
          if (changed) await this.save(batch);
        }
        this.hooks.changed(); this.refresh(); this.message(people.length ? 'Liste importée. Lancez ou relancez l’identification pour utiliser cette liste. Les attributions validées ou manuelles sont conservées.' : 'Liste retirée. Vous pouvez relancer l’identification sans liste. Les attributions validées ou manuelles sont conservées.');
      } finally { this.setBusy(false); }
    }
    cancelEdit(focus = false) {
      if (!this.editing) return;
      const editing = this.editing, { item, row, slot, input, inline } = editing;
      this.editing = null;
      if (inline) { input.value = ''; this.searchRoster(editing); }
      else slot.replaceChildren(el('h3', 'identity-name', this.itemName(item)));
      if (focus) {
        if (inline) { this.editing = editing; input.focus(); }
        else row.querySelector('[data-identity-action="edit"]').focus();
      }
      this.sync();
    }
    itemName(item) {
      if (item.category === 'missing') return '';
      const person = item.copy.identity?.assignment || item.proposal.person || item.copy.identity?.read;
      return C.named(person) ? displayName(person) : item.copy.identity?.read?.rawText || 'Identité non renseignée';
    }
    edit(item, row) {
      if (this.busy || this.externalBusy || !item.ready || item.ctx.error) return;
      if (this.editing?.item.copy.id === item.copy.id) { this.editing.input.focus(); return; }
      this.cancelEdit();
      this.editing = this.createEditor(item, row);
      this.editing.input.focus(); this.editing.input.select();
      this.sync();
    }
    createEditor(item, row, inline = false) {
      const slot = row.querySelector('.identity-name-slot'), input = el('input', 'identity-name-input'), results = el('div', 'identity-roster-results');
      input.type = 'search'; input.maxLength = 401; input.autocomplete = 'off'; input.placeholder = this.exam.roster.length ? 'Chercher dans la liste locale' : 'Prénom Nom';
      input.setAttribute('aria-label', 'Chercher ou saisir un nom'); input.setAttribute('aria-describedby', `identity-search-help-${item.copy.id}`);
      const suggestion = item.category === 'missing' && C.named(item.proposal.person) ? displayName(item.proposal.person) : '';
      input.value = item.category === 'missing' ? suggestion : this.itemName(item) === 'Identité non renseignée' ? '' : this.itemName(item);
      results.id = `identity-search-results-${item.copy.id}`; input.setAttribute('aria-controls', results.id); input.setAttribute('aria-expanded', 'true');
      const help = el('p', 'field-help', `${suggestion ? 'Nom proposé, à confirmer. ' : ''}Choisissez un nom pour l’enregistrer. Entrée utilise la saisie ; Échap annule.`); help.id = `identity-search-help-${item.copy.id}`;
      const editing = { item, row, slot, input, results, inline, active: -1 };
      slot.replaceChildren(input, results, help);
      input.addEventListener('focus', () => {
        if (this.editing !== editing) { this.cancelEdit(); this.editing = editing; }
      });
      input.addEventListener('input', () => this.searchRoster(editing));
      input.addEventListener('keydown', event => {
        const buttons = [...results.querySelectorAll('button')];
        if (event.key === 'Escape') { event.preventDefault(); this.cancelEdit(true); }
        else if (['ArrowDown', 'ArrowUp'].includes(event.key) && buttons.length) {
          event.preventDefault(); editing.active = (editing.active + (event.key === 'ArrowDown' ? 1 : -1) + buttons.length) % buttons.length;
          buttons.forEach((button, index) => button.classList.toggle('active', index === editing.active));
          buttons[editing.active].scrollIntoView({ block: 'nearest' });
        } else if (event.key === 'Enter') {
          event.preventDefault();
          if (editing.active >= 0) buttons[editing.active]?.click();
          else if (buttons.length === 1) buttons[0].click();
          else help.textContent = 'Choisissez un étudiant dans les résultats pour distinguer les homonymes.';
        }
      });
      this.searchRoster(editing); return editing;
    }
    searchRoster(editing) {
      const { input, results, item } = editing, text = C.clean(input.value), query = C.normalize(text);
      const matches = this.exam.roster.filter(p => query.split(' ').every(word => C.normalize(displayName(p)).includes(word)));
      results.replaceChildren(); editing.active = -1;
      for (const person of matches.slice(0, MAX_SUGGESTIONS)) {
        const button = el('button', 'identity-candidate', `${displayName(person)} · ligne ${person.line || '—'}`); button.type = 'button';
        button.addEventListener('click', () => { void this.assign(item, person, 'manual'); }); results.append(button);
      }
      if (matches.length > MAX_SUGGESTIONS) results.append(el('p', 'field-help', '3 premiers résultats. Précisez votre recherche.'));
      else if (!matches.length && text) {
        const button = el('button', 'identity-candidate', `Utiliser « ${text} »`); button.type = 'button';
        button.addEventListener('click', () => {
          const previous = item.copy.identity?.assignment || item.copy.identity?.read;
          const keepFirst = previous?.firstName && text.startsWith(`${previous.firstName} `);
          const [first, ...last] = text.split(' ');
          const person = { firstName: keepFirst ? previous.firstName : first, lastName: keepFirst ? text.slice(previous.firstName.length + 1) : last.join(' ') };
          if (person.firstName.length > 200 || person.lastName.length > 200) { this.message('Le prénom et le nom sont limités à 200 caractères chacun.', true); return; }
          void this.assign(item, person, 'manual');
        }); results.append(button);
      } else if (!matches.length) results.append(el('p', 'field-help', 'Saisissez un prénom et un nom.'));
    }
    bind() {
      $('closeIdentityImage').addEventListener('click', () => $('identityImageDialog').close());
      $('identityImageDialog').addEventListener('close', () => this.clearExpandedImage());
      window.addEventListener('resize', () => this.sizeExpandedImage());
      for (const [id, factor] of [['identityImageMinus', 1 / 1.25], ['identityImagePlus', 1.25]]) $(id).addEventListener('click', () => {
        if (!this.expandedPage) return;
        this.imageZoom = Math.min(3, Math.max(this.minimumImageZoom, this.imageZoom * factor)); this.renderExpandedImage();
      });
      $('readIdentities').addEventListener('click', () => { void this.read(this.filtered.filter(i => this.needsRead(i))); });
      $('rereadIdentities').addEventListener('click', () => { void this.read(this.filtered.filter(i => this.canRead(i))); });
      $('reviewIdentityBatch').addEventListener('click', () => {
        if (this.busy || this.externalBusy) return;
        const blocked = this.filtered.filter(i => !C.teacherDecision(i.copy.identity?.assignment) && (!i.ready || i.ctx.error));
        const item = blocked.find(i => i.ctx.error) || blocked[0];
        if (item) this.hooks.openCopy(item.batch.id, item.copy.id);
      });
      $('cancelIdentities').addEventListener('click', () => { this.stopRequested = true; this.controller?.abort(); this.sync(); });
      document.addEventListener('keydown', event => { if (event.key === 'Escape' && this.reading) { this.stopRequested = true; this.controller?.abort(); this.sync(); } });
      for (const id of ['identityBatch', 'identityState', 'identitySearch']) $(id).addEventListener(id === 'identitySearch' ? 'input' : 'change', () => { this.page = 0; this.validationNotice = ''; this.filter(); });
      for (const [id, delta] of [['identityPrevious', -1], ['identityNext', 1]]) $(id).addEventListener('click', () => { this.page += delta; this.validationNotice = ''; this.render(); $('identityRows').scrollIntoView({ block: 'start' }); });
      $('validateIdentities').addEventListener('click', () => { void this.validateList(); });
      $('importRoster').addEventListener('click', () => $('rosterInput').click());
      $('rosterInput').addEventListener('change', event => { const file = event.target.files[0]; event.target.value = ''; void this.importCSV(file); });
      $('rosterHeader').addEventListener('change', () => this.previewCSV()); $('rosterOrder').addEventListener('change', () => this.previewCSV());
      $('cancelRoster').addEventListener('click', () => $('rosterDialog').close());
      $('rosterForm').addEventListener('submit', event => { event.preventDefault(); if (!this.csvPeople || this.busy) return; $('rosterDialog').close(); void this.replaceRoster(this.csvPeople, this.csvName); });
      $('removeRoster').addEventListener('click', async () => { if (await this.hooks.confirm('Retirer la liste ?', 'Les attributions validées ou manuelles sont conservées. Les prochaines lectures utiliseront les noms reconnus sans rapprochement avec une liste.', 'Retirer la liste')) await this.replaceRoster([], ''); });
    }
  };
})();
