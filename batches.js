(() => {
  'use strict';
  const C = window.BatchCore;
  const $ = id => document.getElementById(id);
  const uid = () => crypto.randomUUID();
  const clamp = (n, low, high) => Math.min(high, Math.max(low, n));
  const el = (tag, cls = '', text) => { const n = document.createElement(tag); n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const setRect = (node, r) => { node.style.left = `${r.x * 100}%`; node.style.top = `${r.y * 100}%`; node.style.width = `${r.w * 100}%`; node.style.height = `${r.h * 100}%`; };
  const MAX_BYTES = 80 * 1024 * 1024;
  const DRAG_THRESHOLD = 4;
  async function openPDF(data) {
    if (!(data?.bytes instanceof Uint8Array) || data.bytes.length > MAX_BYTES || !new TextDecoder('latin1').decode(data.bytes.subarray(0, 1024)).includes('%PDF-')) throw new Error('PDF invalide ou supérieur à 80 Mo.');
    let password = false;
    const task = pdfjsLib.getDocument({ data: data.bytes.slice(), isEvalSupported: false, useWasm: false, useWorkerFetch: false, useSystemFonts: true, isImageDecoderSupported: false, enableXfa: false, verbosity: 0 });
    task.onPassword = () => { password = true; void task.destroy(); };
    try { return await task.promise; } catch (error) { throw new Error(password ? 'Utilisez un PDF déverrouillé.' : error.message); }
  }
  async function renderPage(pdf, number, adjustment, dimension = 2400) {
    const page = await pdf.getPage(number);
    const rotation = (page.rotate + adjustment.rotation) % 360;
    const base = page.getViewport({ scale: 1, rotation });
    const viewport = page.getViewport({ scale: Math.min(3, dimension / Math.max(base.width, base.height)), rotation });
    const canvas = document.createElement('canvas'); canvas.width = Math.ceil(viewport.width); canvas.height = Math.ceil(viewport.height);
    await page.render({ canvasContext: canvas.getContext('2d'), viewport, background: '#ffffff' }).promise;
    if (!adjustment.angle) return canvas;
    return deskew(canvas, adjustment.angle);
  }
  function deskew(source, angle) {
    const canvas = document.createElement('canvas'); canvas.width = source.width; canvas.height = source.height;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.translate(canvas.width / 2, canvas.height / 2); ctx.rotate(angle * Math.PI / 180); ctx.drawImage(source, -source.width / 2, -source.height / 2);
    return canvas;
  }
  async function hash(bytes) { return [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))].map(n => n.toString(16).padStart(2, '0')).join(''); }
  function cropCanvas(source, region) {
    if (C.outside(region)) return null;
    const x = Math.max(0, Math.floor(region.x * source.width)), y = Math.max(0, Math.floor(region.y * source.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.min(source.width, Math.ceil((region.x + region.w) * source.width)) - x);
    canvas.height = Math.max(1, Math.min(source.height, Math.ceil((region.y + region.h) * source.height)) - y);
    canvas.getContext('2d').drawImage(source, x, y, canvas.width, canvas.height, 0, 0, canvas.width, canvas.height); return canvas;
  }
  function combineCrops(crops, layout = 'vertical') {
    if (crops.length === 1) return crops[0].canvas;
    const horizontal = layout === 'horizontal', gap = 16;
    const width = horizontal ? crops.reduce((sum, c) => sum + c.canvas.width, 0) + gap * (crops.length - 1) : Math.max(...crops.map(c => c.canvas.width));
    const height = horizontal ? Math.max(...crops.map(c => c.canvas.height)) + 40 : crops.reduce((sum, c) => sum + c.canvas.height + 40, 0);
    const scale = Math.min(1, 30000 / height, 16000 / width);
    const canvas = document.createElement('canvas'); canvas.width = Math.ceil(width * scale); canvas.height = Math.ceil(height * scale);
    const ctx = canvas.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, canvas.width, canvas.height); ctx.scale(scale, scale);
    let x = 0, y = 0;
    crops.forEach(({ canvas: crop, page }, i) => {
      ctx.fillStyle = '#334155'; ctx.font = '20px sans-serif'; ctx.fillText(`Zone ${i + 1} · page ${page}`, x + 8, y + 27);
      ctx.drawImage(crop, x, y + 40);
      if (horizontal) x += crop.width + gap; else y += crop.height + 40;
    });
    return canvas;
  }
  async function answerCanvas(pdf, regions, signal, layout = 'vertical') {
    const crops = []; let source, previous;
    for (const r of regions) {
      signal?.throwIfAborted();
      if (previous !== r.sourcePage) source = await renderPage(pdf, r.sourcePage, r.adjustment);
      previous = r.sourcePage;
      const canvas = cropCanvas(source, r.region);
      if (!canvas) throw new Error('Une zone de réponse dépasse de la page. Ajustez-la dans Copies.');
      crops.push({ canvas, page: r.templatePage });
    }
    signal?.throwIfAborted();
    return combineCrops(crops, layout);
  }
  window.BatchPDF = { open: openPDF, renderPage, hash, cropCanvas, combineCrops, answerCanvas };
  window.BatchWorkspace = class {
    constructor(hooks) {
      this.hooks = hooks; this.exam = null; this.list = []; this.batch = null; this.pdf = null; this.busy = false;
      this.copyIndex = 0; this.pageIndex = 0; this.galleryPage = 0; this.selectedZone = ''; this.generation = 0;
      this.saveQueue = Promise.resolve(); this.revision = 0; this.dirty = false; this.zoom = 1; this.fit = true;
      this.pendingSaves = 0; this.saveError = false;
      this.referencePdf = null; this.referencePages = new Map(); this.aligning = false; this.alignmentCancelled = false;
      $('batchesView').innerHTML = `
        <div class="batch-heading"><div><h2>Lots de copies</h2><p id="batchOverview" class="intro"></p></div><div class="batch-import-actions"><button id="cancelAlignment" class="button secondary" type="button" hidden>Annuler le recalage</button><button id="importBatchButton" class="button primary" type="button">Importer un lot PDF</button></div></div>
        <div id="batchNotice" class="notice" role="status" hidden></div>
        <div id="batchEmpty" class="library-empty batch-drop"><span class="empty-icon" aria-hidden="true"><svg viewBox="0 0 64 64"><path d="M17 7h22l10 10v40H17zM39 7v12h10M25 29h16M25 37h16M25 45h10"/></svg></span><h2>Ajoutez les copies de vos étudiants</h2><p>Un PDF par lot. Les pages sont regroupées d’après la feuille réponse, puis vous vérifiez le découpage.</p><button id="emptyBatchButton" class="button primary" type="button">Choisir un PDF de copies</button><small>PDF conservés localement · aucun appel GPT</small></div>
        <div id="batchWorkspace" class="batch-layout" hidden>
          <aside class="batch-list-panel"><p class="sidebar-label">LOTS IMPORTÉS</p><div id="batchList"></div></aside>
          <div class="batch-content">
            <div class="batch-detail-heading"><div><label class="field-label" for="batchTitle">Titre du lot</label><input id="batchTitle" class="batch-title" maxlength="150"><p id="batchSource" class="field-help"></p></div><span id="batchReadiness" class="readiness"></span></div>
            <details id="batchGrouping" class="grouping-panel"><summary>Vérifier le découpage <span id="groupingSummary"></span></summary><p id="groupingHelp" class="field-help"></p><div id="groupingRows" class="grouping-rows"></div><button id="addCopyRow" type="button" class="text-button">Ajouter une copie</button><label class="field-label" for="excludedPages">Pages ignorées (facultatif)</label><input id="excludedPages" class="full-input" placeholder="Ex. 1, 9-10"><p class="field-help">Indiquez les pages de garde ou les pages blanches à écarter. Dans chaque copie, l’ordre saisi correspond à celui du gabarit.</p><div class="grouping-actions"><button id="rebuildGroups" class="button secondary" type="button">Recalculer les groupes</button><button id="applyGrouping" class="button primary" type="button">Appliquer le découpage</button></div><div id="groupingStatus" class="grouping-status" role="status"></div></details>
            <p id="batchAlignmentStatus" class="field-help alignment-summary"></p><div class="batch-review-bar"><span id="batchReviewHelp"></span><div class="batch-import-actions"><button id="alignBatchButton" class="button secondary" type="button">Recaler ce lot</button><button id="validateBatch" class="button primary" type="button">Valider le lot</button></div></div>
            <div id="copyGallery"><div class="gallery-heading"><h3>Copies du lot</h3><div><button id="galleryPrevious" class="text-button" type="button">Précédentes</button><span id="galleryLabel"></span><button id="galleryNext" class="text-button" type="button">Suivantes</button></div></div><div id="copyCards" class="copy-cards"></div></div>
            <section id="copyPreview" hidden><div class="copy-preview-heading"><button id="backToGallery" class="text-button" type="button">Toutes les copies</button><div class="copy-navigation"><button id="previousCopy" class="text-button" type="button">Copie précédente</button><select id="copySelect" aria-label="Copie affichée"></select><button id="nextCopy" class="text-button" type="button">Copie suivante</button></div></div>
              <div class="copy-workbench"><section class="viewer-panel"><div class="viewer-toolbar"><div class="page-navigation"><button id="previousCopyPage" class="icon-button" type="button" aria-label="Page précédente de la copie">‹</button><span id="copyPageLabel"></span><button id="nextCopyPage" class="icon-button" type="button" aria-label="Page suivante de la copie">›</button></div><div class="zoom-controls"><button id="copyZoomOut" class="icon-button" type="button" aria-label="Réduire le scan">−</button><button id="copyZoomIn" class="icon-button" type="button" aria-label="Agrandir le scan">+</button><button id="copyFit" class="text-button" type="button">Ajuster</button></div></div><div id="copyViewport" class="viewer-viewport"><div id="copyPaper" class="paper"><canvas id="copyCanvas" aria-label="Page de la copie scannée"></canvas><div id="copyZoneLayer" class="copy-zone-layer"><div id="copyOtherZones"></div><div id="copyActiveZone" class="selection-box" tabindex="0" role="group" aria-label="Zone de cette copie. Flèches pour déplacer, Maj pour accélérer." hidden><span id="copyActiveLabel" class="selection-label"></span><span class="handle nw" data-handle="nw"></span><span class="handle ne" data-handle="ne"></span><span class="handle sw" data-handle="sw"></span><span class="handle se" data-handle="se"></span></div></div></div></div><div id="copyPageSource" class="viewer-footer"></div></section>
              <aside class="copy-adjustments"><h3>Ajuster cette page</h3><button id="alignCopyPage" class="button secondary" type="button">Recaler cette page</button><p id="copyAlignmentStatus" class="field-help" role="status"></p><p class="field-help">Corrigez l’orientation du scan, puis alignez les cadres sur les réponses.</p><label class="field-label" for="copyRotation">Orientation du scan</label><select id="copyRotation" class="full-input"><option value="0">Originale</option><option value="90">+90°</option><option value="180">180°</option><option value="270">−90°</option></select><label class="field-label" for="copyAngle">Redressement fin (°)</label><input id="copyAngle" class="full-input" type="number" min="-10" max="10" step="0.1"><div class="alignment-grid"><label class="field-label">Horizontal (%)<input id="copyOffsetX" class="full-input" type="number" min="-25" max="25" step="0.1"></label><label class="field-label">Vertical (%)<input id="copyOffsetY" class="full-input" type="number" min="-25" max="25" step="0.1"></label></div><label class="field-label" for="copyScale">Échelle des cadres (%)</label><input id="copyScale" class="full-input" type="number" min="50" max="150" step="0.1"><button id="resetCopyPage" class="text-button" type="button">Réinitialiser cette page</button><hr><label class="field-label" for="copyZoneSelect">Zone à vérifier</label><select id="copyZoneSelect" class="full-input"></select><p id="copyZoneHelp" class="field-help"></p><div id="copyCropPanel" hidden><img id="copyCropImage" alt="Extrait de la copie après ajustement"><p id="copyCropDimensions" class="field-help"></p><div class="geometry-fields"><label>X (%)<input id="copyRegionX" type="number" min="0" max="100" step="0.1"></label><label>Y (%)<input id="copyRegionY" type="number" min="0" max="100" step="0.1"></label><label>Largeur (%)<input id="copyRegionW" type="number" min="0.1" max="100" step="0.1"></label><label>Hauteur (%)<input id="copyRegionH" type="number" min="0.1" max="100" step="0.1"></label></div><button id="resetCopyZone" class="text-button" type="button">Reprendre la zone du gabarit</button></div><p class="field-help">Les ajustements concernent cette page uniquement. Le gabarit et le PDF original sont conservés.</p></aside></div>
            </section>
            <div class="batch-footer"><button id="deleteBatch" class="text-button danger-text" type="button">Supprimer ce lot</button></div>
          </div>
        </div>`;
      this.bind();
      new ResizeObserver(() => this.paperSize()).observe($('copyViewport'));
    }
    message(text = '', error = false) { $('batchNotice').textContent = text; $('batchNotice').hidden = !text; $('batchNotice').classList.toggle('error', error); }
    setBusy(value) { this.busy = value; this.hooks.busy(value); this.sync(); }
    sync() {
      const busy = this.busy || this.externalBusy;
      for (const n of document.querySelectorAll('#batchesView button,#batchesView input,#batchesView select')) n.disabled = busy;
      $('batchInput').disabled = busy || !this.exam?.template;
      $('importBatchButton').disabled = $('emptyBatchButton').disabled = busy || !this.exam?.template;
      $('cancelAlignment').hidden = !this.aligning; $('cancelAlignment').disabled = !this.aligning;
      if (!this.batch) return;
      $('validateBatch').disabled = busy || this.draftDirty || (this.isReviewed(this.batch) && !this.saveError) || C.reviewIssues(this.batch, this.exam).length > 0;
      $('applyGrouping').disabled = busy || !this.draftDirty;
      $('alignBatchButton').disabled = busy || this.draftDirty;
      $('addCopyRow').disabled = busy || this.draft.rows.length >= this.batch.pageCount + 100;
      $('galleryPrevious').disabled = busy || this.galleryPage <= 0;
      $('galleryNext').disabled = busy || (this.galleryPage + 1) * 12 >= this.batch.copies.length;
      $('previousCopy').disabled = busy || this.copyIndex <= 0;
      $('nextCopy').disabled = busy || this.copyIndex >= this.batch.copies.length - 1;
      $('previousCopyPage').disabled = busy || this.pageIndex <= 0;
      $('nextCopyPage').disabled = busy || this.pageIndex >= (this.copy()?.pages.length || 0) - 1;
      $('copyZoneLayer').classList.toggle('busy', busy);
      $('copyZoneSelect').disabled = busy || !this.regions()?.length;
      $('resetCopyZone').disabled = busy || !this.adjustment().overrides[this.selectedZone];
    }
    async show(exam) {
      if (this.exam?.id !== exam.id) { await this.close(); this.exam = exam; this.list = this.hooks.store.listBatches(exam.id); }
      this.exam = exam; this.summary();
      if (this.batch) { this.renderStatus(); this.drawZones(); this.sync(); }
      else if (this.list.length) await this.openBatch(this.list[0].id);
      else this.message(exam.template ? '' : 'Importez d’abord la feuille réponse dans Configuration.');
    }
    async close() {
      await this.flush(); this.generation++; if (this.pdf) void this.pdf.destroy();
      this.pdf = null; this.exam = null; this.batch = null; this.list = []; this.drag = null; this.baseCanvas = null;
      if (this.referencePdf) void this.referencePdf.destroy(); this.referencePdf = null; this.referencePages.clear();
      this.dirty = false; this.saveError = false;
    }
    summary() {
      const count = this.list.reduce((sum, b) => sum + b.copies.length, 0);
      $('batchOverview').textContent = `${this.list.length} lot${this.list.length > 1 ? 's' : ''} · ${count} copie${count > 1 ? 's' : ''} · ${this.exam?.template?.pageCount || '—'} page(s) par copie`;
      $('batchEmpty').hidden = this.list.length > 0; $('batchWorkspace').hidden = !this.list.length;
      $('batchList').replaceChildren();
      for (const batch of this.list) {
        const button = el('button', `batch-list-item${this.batch?.id === batch.id ? ' active' : ''}`); button.type = 'button'; button.dataset.batchId = batch.id;
        button.append(el('strong', '', batch.title), el('small', '', `${batch.copies.length} copie(s) · ${batch.pageCount} pages`), el('span', this.isReviewed(batch) ? 'batch-valid' : '', this.isReviewed(batch) ? 'Lot validé' : 'À vérifier'));
        button.addEventListener('click', () => { void this.openBatch(batch.id); }); $('batchList').append(button);
      }
      this.sync();
    }
    isReviewed(batch) { return !!batch.reviewedAt && batch.layoutKey === C.layoutKey(this.exam) && !batch.groupingDraft && !C.reviewIssues(batch, this.exam).length; }
    async importFiles(files) {
      if (this.busy || this.externalBusy || !this.exam?.template) return;
      this.setBusy(true); let imported = 0, skipAlignment = false; const failures = [];
      try {
        await this.flush();
        for (const file of files) {
          let sourcePdf;
          try {
            if (file.size > MAX_BYTES) throw new Error('Le PDF dépasse 80 Mo.');
            this.message(`Lecture locale de « ${file.name} »…`);
            const data = { name: file.name, bytes: new Uint8Array(await file.arrayBuffer()) };
            const digest = await hash(data.bytes);
            const existing = this.list.find(b => b.hash === digest);
            if (existing) throw new Error(`Ce PDF est déjà dans « ${existing.title} ».`);
            sourcePdf = await openPDF(data); await renderPage(sourcePdf, 1, C.defaultAdjustment(), 400);
            const now = new Date().toISOString();
            const batch = { id: uid(), examId: this.exam.id, title: `Lot ${this.list.length + 1}`, sourceName: file.name, hash: digest, pageCount: sourcePdf.numPages, pagesPerCopy: this.exam.template.pageCount, createdAt: now, updatedAt: now, excludedPages: [], copies: C.split(sourcePdf.numPages, this.exam.template.pageCount), adjustments: {}, reviewedAt: null, layoutKey: '', groupingDraft: null };
            if (!skipAlignment) {
              try { batch.adjustments = await this.calculateAlignment(sourcePdf, batch); }
              catch (error) {
                if (error.name === 'AbortError') { skipAlignment = true; failures.push('Recalage annulé : le lot et les fichiers suivants sont importés sans recalage automatique.'); }
                else failures.push(`${file.name} : recalage indisponible. Le lot est importé avec les coordonnées du gabarit.`);
              }
            }
            try { await this.hooks.store.saveBatch(batch, data); }
            catch { failures.push(`${file.name} : sauvegarde indisponible, lot conservé en mémoire. Exportez-le avant de fermer.`); }
            this.list.push(batch); imported++;
          } catch (error) { failures.push(`${file.name} : ${error.name === 'AbortError' ? 'recalage annulé, lot non ajouté.' : error.message}`); if (error.name === 'AbortError') break; }
          finally { if (sourcePdf) await sourcePdf.destroy(); }
        }
        this.hooks.changed(); this.summary();
        if (imported) { this.setBusy(false); await this.openBatch(this.list.at(-1).id); }
        this.message([imported ? `${imported} lot(s) ajouté(s). Vérifiez le découpage et les zones.` : '', ...failures].filter(Boolean).join(' '), failures.length > 0);
      } finally { this.setBusy(false); }
    }
    async openBatch(id) {
      if (this.busy || !this.exam) return;
      this.setBusy(true); let nextPdf;
      try {
        await this.flush();
        const candidate = this.list.find(b => b.id === id); if (!candidate) return;
        const data = await this.hooks.store.getBatchDocument(id);
        if (!data) throw new Error('Le PDF de ce lot est introuvable. Restaurez sa sauvegarde.');
        nextPdf = await openPDF(data);
        this.generation++; if (this.pdf) void this.pdf.destroy(); this.pdf = nextPdf; nextPdf = null; this.batch = candidate;
        this.dirty = this.hooks.store.isBatchUnsaved(id); this.saveError = this.dirty && this.hooks.store.persistent;
        this.copyIndex = Math.max(0, this.batch.copies.findIndex(c => c.id === this.batch.view?.copyId));
        this.pageIndex = clamp(this.batch.view?.pageIndex || 0, 0, Math.max(0, (this.copy()?.pages.length || 1) - 1));
        this.galleryPage = 0; this.selectedZone = ''; $('batchGrouping').open = false; this.message(); this.renderDetail();
      } catch (error) { this.message(error.message, true); }
      finally { if (nextPdf) void nextPdf.destroy(); this.setBusy(false); }
    }
    renderDetail() {
      $('batchTitle').value = this.batch.title;
      $('batchSource').textContent = `${this.batch.sourceName} · ${this.batch.pageCount} pages source`;
      this.draftDirty = !!this.batch.groupingDraft;
      this.draft = this.batch.groupingDraft ? structuredClone(this.batch.groupingDraft) : { rows: this.batch.copies.map(c => ({ id: c.id, text: c.pages.join(', ') })), excluded: this.batch.excludedPages.join(', ') };
      this.renderDraft(); this.renderStatus(); this.summary(); this.showGallery();
    }
    renderDraft() {
      $('groupingRows').replaceChildren();
      this.draft.rows.forEach((row, i) => {
        const line = el('div', 'grouping-row');
        const label = el('label', '', `Copie ${i + 1}`), input = el('input', 'full-input'); input.value = row.text; input.placeholder = 'Ex. 1, 2'; input.maxLength = 10000; input.setAttribute('aria-label', `Pages de la copie ${i + 1}`);
        input.addEventListener('input', () => { row.text = input.value; this.draftChanged(); }); label.append(input);
        const remove = el('button', 'text-button danger-text', 'Retirer'); remove.type = 'button'; remove.setAttribute('aria-label', `Retirer la copie ${i + 1} du découpage`);
        remove.addEventListener('click', () => { this.draft.rows.splice(i, 1); this.renderDraft(); this.draftChanged(); }); line.append(label, remove); $('groupingRows').append(line);
      });
      $('excludedPages').value = this.draft.excluded;
      $('groupingHelp').textContent = `${this.batch.pagesPerCopy} page(s) attendue(s) par copie. Saisissez les numéros du PDF source, par exemple « 1, 2 ».`;
      this.draftStatus();
    }
    draftChanged() { this.draftDirty = true; this.batch.groupingDraft = structuredClone(this.draft); this.markChanged(); this.draftStatus(); this.sync(); }
    parseDraft() { return { ...this.batch, excludedPages: C.parsePages(this.draft.excluded, this.batch.pageCount), copies: this.draft.rows.map(row => ({ id: row.id, pages: C.parsePages(row.text, this.batch.pageCount) })) }; }
    draftStatus() {
      try {
        const status = C.grouping(this.parseDraft()), messages = [];
        if (this.draftDirty) messages.push('Modifications enregistrées, à appliquer au découpage.');
        if (status.duplicate.length) messages.push(`Pages utilisées plusieurs fois : ${status.duplicate.join(', ')}.`);
        if (status.unassigned.length) messages.push(`Pages non attribuées : ${status.unassigned.join(', ')}.`);
        if (status.incomplete) messages.push(`${status.incomplete} copie(s) n’ont pas ${this.batch.pagesPerCopy} pages.`);
        if (!status.valid && !this.draft.rows.length) messages.push('Aucune copie dans ce lot.');
        $('groupingStatus').textContent = messages.join(' ') || 'Toutes les pages sont réparties, sans doublon.';
        $('groupingStatus').classList.toggle('valid', status.valid);
      } catch (error) { $('groupingStatus').textContent = error.message; $('groupingStatus').classList.remove('valid'); }
      $('groupingSummary').textContent = `${this.batch.copies.length} copie(s) · ${this.batch.pagesPerCopy} pages par copie`;
    }
    applyDraft() {
      try {
        const draft = this.parseDraft(), status = C.grouping(draft);
        if (status.duplicate.length) throw new Error(`Pages utilisées plusieurs fois : ${status.duplicate.join(', ')}. Corrigez le découpage.`);
        const oldPositions = new Map(this.batch.copies.flatMap(c => c.pages.map((p, i) => [p, i])));
        for (const copy of draft.copies) copy.pages.forEach((p, i) => {
          if (oldPositions.get(p) === i || !this.batch.adjustments[p]) return;
          const previous = this.batch.adjustments[p];
          if (previous.alignment && !C.isManualPageAdjustment(previous)) this.batch.adjustments[p] = { ...C.defaultAdjustment(), rotation: previous.rotation, manualPage: false };
          else { previous.manualPage = C.isManualPageAdjustment(previous); previous.overrides = {}; previous.manual = previous.manualPage; }
        });
        // An attribution follows the physical pages when groups are reordered.
        // Changed pages keep the old reading, whose source key now marks it stale.
        const remaining = new Set(this.batch.copies);
        const matches = draft.copies.map(copy => {
          const old = [...remaining].find(c => JSON.stringify(c.pages) === JSON.stringify(copy.pages));
          if (old) remaining.delete(old);
          return old;
        });
        this.batch.copies = draft.copies.map((copy, i) => {
          const old = matches[i] || [...remaining].find(c => c.id === copy.id);
          if (old) remaining.delete(old);
          return old ? { ...old, pages: copy.pages } : copy;
        });
        this.batch.excludedPages = draft.excludedPages; this.batch.groupingDraft = null; this.draftDirty = false;
        this.copyIndex = 0; this.pageIndex = 0; this.markChanged(); this.renderDetail();
        this.message(status.valid ? 'Découpage appliqué. Vérifiez les zones, puis validez le lot.' : 'Découpage enregistré. Complétez les copies ou les pages non attribuées avant de valider.');
      } catch (error) { this.message(error.message, true); }
    }
    renderStatus() {
      if (!this.batch) return;
      const reviewed = this.isReviewed(this.batch);
      $('batchReadiness').textContent = reviewed ? 'Lot validé' : 'À vérifier'; $('batchReadiness').classList.toggle('ready', reviewed);
      const problems = C.reviewIssues(this.batch, this.exam);
      $('batchReviewHelp').textContent = this.draftDirty ? 'Appliquez le découpage modifié avant de valider.' : problems[0] || (reviewed ? 'Découpage et zones validés pour ce lot.' : 'Vérifiez les pages et le placement des zones avant de valider.');
      const pages = this.batch.copies.flatMap(copy => copy.pages), adjusted = pages.map(p => this.batch.adjustments[p]);
      const automatic = adjusted.filter(a => a?.alignment?.status === 'matched').length;
      const manual = adjusted.filter(a => C.isManualAdjustment(a)).length;
      const uncertain = adjusted.filter(a => a?.alignment?.status === 'uncertain').length;
      $('batchAlignmentStatus').textContent = automatic || manual || uncertain ? `${automatic} page(s) recalée(s) automatiquement · ${manual} page(s) retouchée(s) manuellement${uncertain ? ` · ${uncertain} page(s) aux repères incertains, à vérifier manuellement` : ''}. Les zones retouchées sont conservées. Remplacer des réglages globaux manuels demande confirmation.` : 'Les coordonnées du gabarit sont utilisées. « Recaler ce lot » compense localement les différences de numérisation.';
      this.sync();
    }
    markChanged(invalidate = true) {
      if (invalidate) { this.batch.reviewedAt = null; this.batch.layoutKey = ''; }
      this.batch.updatedAt = new Date().toISOString(); this.revision++; this.dirty = true;
      clearTimeout(this.saveTimer); this.hooks.status('Sauvegarde du lot en cours…', 'saving');
      this.saveTimer = setTimeout(() => { void this.flush(); }, 180);
      this.renderStatus();
    }
    async flush() {
      clearTimeout(this.saveTimer);
      if (this.batch && this.dirty) {
        const snapshot = structuredClone(this.batch), revision = this.revision; this.dirty = false;
        this.pendingSaves++;
        this.saveQueue = this.saveQueue.catch(() => {}).then(async () => {
          try {
            await this.hooks.store.saveBatch(snapshot);
            this.saveError = false;
            this.hooks.changed();
          } catch { this.dirty = true; this.saveError = true; this.hooks.status('En mémoire · exportez cet examen', 'memory'); this.message('Le lot reste en mémoire. Exportez-le avant de fermer cette fenêtre.', true); }
          finally {
            this.pendingSaves--;
            if (!this.saveError && this.revision === revision && !this.hasPending) this.hooks.status(this.hooks.store.persistent ? 'Lot enregistré' : 'En mémoire · exportez cet examen', this.hooks.store.persistent ? 'saved' : 'memory');
          }
        });
      }
      await this.saveQueue;
    }
    get hasPending() { return this.dirty || this.pendingSaves > 0; }
    showGallery() { $('copyPreview').hidden = true; $('copyGallery').hidden = false; this.renderGallery(); }
    renderGallery() {
      if (!this.batch || !this.pdf) return;
      const token = ++this.generation, pdf = this.pdf;
      this.galleryPage = clamp(this.galleryPage, 0, Math.max(0, Math.ceil(this.batch.copies.length / 12) - 1));
      $('copyCards').replaceChildren();
      const start = this.galleryPage * 12, visible = this.batch.copies.slice(start, start + 12);
      $('galleryLabel').textContent = visible.length ? `${start + 1}–${start + visible.length} / ${this.batch.copies.length}` : 'Aucune copie';
      for (const [i, copy] of visible.entries()) {
        const card = el('button', 'copy-card'); card.type = 'button'; card.dataset.copyId = copy.id;
        const thumb = el('div', 'copy-thumbnail', copy.pages.length ? 'Aperçu…' : 'Aucune page');
        card.append(thumb, el('strong', '', `Copie ${start + i + 1}`), el('small', '', `Pages ${copy.pages.join(', ') || 'à définir'}`));
        if (copy.pages.length !== this.batch.pagesPerCopy) card.append(el('span', 'copy-warning', 'Copie incomplète'));
        card.addEventListener('click', () => { void this.openCopy(start + i, 0); }); $('copyCards').append(card);
        if (copy.pages.length) void (async () => {
          try {
            const canvas = await renderPage(pdf, copy.pages[0], this.batch.adjustments[copy.pages[0]] || C.defaultAdjustment(), 320);
            if (token !== this.generation) return; thumb.replaceChildren(canvas);
          } catch { if (token === this.generation) thumb.textContent = 'Aperçu indisponible'; }
        })();
      }
      this.sync();
    }
    copy() { return this.batch?.copies[this.copyIndex]; }
    sourcePage() { return this.copy()?.pages[this.pageIndex]; }
    adjustment() { return this.batch?.adjustments[this.sourcePage()] || C.defaultAdjustment(); }
    regions() { return this.exam && this.sourcePage() ? C.effectiveRegions(this.exam, this.pageIndex + 1, this.adjustment()) : []; }
    async openCopy(index, pageIndex = 0) {
      if (this.busy || !this.batch?.copies[index]?.pages.length) return;
      this.copyIndex = index; this.pageIndex = clamp(pageIndex, 0, this.copy().pages.length - 1);
      this.setBusy(true); const token = ++this.generation;
      try {
        const a = this.adjustment(); this.baseCanvas = await renderPage(this.pdf, this.sourcePage(), { ...a, angle: 0 });
        if (token !== this.generation) return;
        $('copyGallery').hidden = true; $('copyPreview').hidden = false;
        $('copySelect').replaceChildren(); this.batch.copies.forEach((c, i) => { const option = el('option', '', `Copie ${i + 1}`); option.value = i; $('copySelect').append(option); }); $('copySelect').value = this.copyIndex;
        $('copyPageLabel').textContent = `Page ${this.pageIndex + 1} / ${this.copy().pages.length}`;
        $('copyPageSource').textContent = `${this.batch.sourceName} · page source ${this.sourcePage()} · page ${this.pageIndex + 1} du gabarit`;
        this.paint(); this.loadAdjustmentFields(); this.drawZones(); this.paperSize();
        $('copyViewport').scrollTop = 0; $('copyViewport').scrollLeft = 0;
        this.batch.view = { copyId: this.copy().id, pageIndex: this.pageIndex }; this.markChanged(false);
      } catch (error) { this.message(`Page impossible à afficher : ${error.message}`, true); }
      finally { this.setBusy(false); }
    }
    paint() {
      if (!this.baseCanvas) return;
      const source = this.adjustment().angle ? deskew(this.baseCanvas, this.adjustment().angle) : this.baseCanvas;
      const canvas = $('copyCanvas'); canvas.width = source.width; canvas.height = source.height; canvas.getContext('2d').drawImage(source, 0, 0);
    }
    paperSize() {
      if (!$('copyPreview') || $('copyPreview').hidden || !this.baseCanvas) return;
      const viewport = $('copyViewport'), style = getComputedStyle(viewport);
      const available = viewport.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
      $('copyPaper').style.width = `${this.fit ? Math.max(100, available) : this.baseCanvas.width * this.zoom / 2}px`;
    }
    loadAdjustmentFields() {
      const a = this.adjustment(); $('copyRotation').value = a.rotation; $('copyAngle').value = a.angle;
      $('copyOffsetX').value = Math.round(a.dx * 10000) / 100; $('copyOffsetY').value = Math.round(a.dy * 10000) / 100; $('copyScale').value = Math.round(a.scale * 10000) / 100;
      $('copyAlignmentStatus').textContent = C.isManualPageAdjustment(a) ? 'Réglages globaux manuels de cette page.' : a.alignment?.status === 'matched' ? `Page recalée sur les repères imprimés${Object.keys(a.overrides || {}).length ? ', avec des zones retouchées individuellement' : ''}.` : a.alignment ? a.alignment.message || 'Repères incertains : vérifiez les cadres manuellement.' : 'Coordonnées du gabarit. Recalez cette page pour compenser la numérisation.';
    }
    drawZones() {
      if (!this.batch || !this.exam) return;
      const regions = this.regions();
      if (!regions.some(r => r.id === this.selectedZone)) this.selectedZone = regions[0]?.id || '';
      $('copyZoneSelect').replaceChildren();
      for (const entry of regions) { const option = el('option', '', entry.title); option.value = entry.id; $('copyZoneSelect').append(option); }
      if (!regions.length) $('copyZoneSelect').append(el('option', '', 'Aucune zone sur cette page'));
      $('copyZoneSelect').value = this.selectedZone;
      $('copyOtherZones').replaceChildren();
      for (const entry of regions) {
        if (entry.id === this.selectedZone) continue;
        const box = el('div', `batch-zone${entry.id === 'name' ? ' identity' : ''}`); box.dataset.zoneId = entry.id; setRect(box, entry.region); box.append(el('span', '', entry.title)); $('copyOtherZones').append(box);
      }
      const selected = regions.find(r => r.id === this.selectedZone);
      $('copyActiveZone').hidden = !selected;
      if (selected) {
        setRect($('copyActiveZone'), selected.region); $('copyActiveZone').classList.toggle('question-region', selected.id !== 'name'); $('copyActiveLabel').textContent = selected.title;
        $('copyActiveLabel').style.top = selected.region.y < .035 ? '0px' : '-23px';
      }
      this.updateCrop(selected); this.sync();
    }
    updateCrop(selected = this.regions().find(r => r.id === this.selectedZone)) {
      const image = selected && this.baseCanvas ? cropCanvas($('copyCanvas'), selected.region) : null;
      $('copyCropPanel').hidden = !image;
      $('copyZoneHelp').textContent = !selected ? 'Définissez les zones de cette page dans Configuration.' : !image ? 'Cette zone dépasse du scan. Ajustez le décalage, l’échelle ou le cadre avant de valider le lot.' : 'Déplacez ou redimensionnez le cadre pour cette page seulement.';
      if (!image) { $('copyCropImage').removeAttribute('src'); return; }
      $('copyCropImage').src = image.toDataURL('image/png'); $('copyCropDimensions').textContent = `${image.width} × ${image.height} px`;
      for (const [id, key] of [['copyRegionX', 'x'], ['copyRegionY', 'y'], ['copyRegionW', 'w'], ['copyRegionH', 'h']]) $(id).value = (selected.region[key] * 100).toFixed(1);
    }
    commitZone(region) {
      const a = structuredClone(this.adjustment()); a.manualPage = C.isManualPageAdjustment(a); a.manual = true; a.overrides[this.selectedZone] = C.inverseRegion(region, a);
      this.batch.adjustments[this.sourcePage()] = a; this.markChanged(); this.drawZones();
    }
    point(event) { const box = $('copyZoneLayer').getBoundingClientRect(); return { x: clamp((event.clientX - box.left) / box.width, 0, 1), y: clamp((event.clientY - box.top) / box.height, 0, 1) }; }
    async referenceFor(page) {
      if (!this.referencePdf) {
        const data = await this.hooks.store.getDocument(this.exam.id);
        if (!data) throw new Error('La feuille réponse de référence est introuvable.');
        this.referencePdf = await openPDF(data);
      }
      if (!this.referencePages.has(page)) {
        const canvas = await renderPage(this.referencePdf, page, C.defaultAdjustment(), 1000);
        this.referencePages.set(page, PageAlignment.prepareReference(canvas));
      }
      return this.referencePages.get(page);
    }
    async calculateAlignment(pdf, batch, onlyPages = null) {
      this.aligning = true; this.alignmentCancelled = false; this.sync();
      const adjustments = structuredClone(batch.adjustments);
      const pages = batch.copies.flatMap(copy => copy.pages.map((source, i) => ({ source, template: i + 1 })));
      try {
        for (const [i, entry] of pages.entries()) {
          if (this.alignmentCancelled) throw new DOMException('Recalage annulé.', 'AbortError');
          if (onlyPages && !onlyPages.has(entry.source)) continue;
          const previous = adjustments[entry.source] || C.defaultAdjustment();
          this.message(`Recalage local des repères imprimés : page ${i + 1} / ${pages.length}…`);
          const reference = await this.referenceFor(entry.template);
          const canvas = await renderPage(pdf, entry.source, { ...previous, angle: 0 }, 1000);
          const result = await PageAlignment.estimate(reference, canvas);
          if (this.alignmentCancelled) throw new DOMException('Recalage annulé.', 'AbortError');
          const round = value => Math.round(value * 1000000) / 1000000;
          const info = { method: 'printed-ink-v1', templatePage: entry.template, status: result.matched ? 'matched' : 'uncertain', message: result.matched ? '' : result.reason };
          for (const key of ['score', 'before', 'inliers']) if (Number.isFinite(result[key])) info[key] = round(result[key]);
          if (result.matched) {
            const next = { ...C.defaultAdjustment(), rotation: previous.rotation, angle: round(result.angle), scale: round(result.scale), dx: round(result.dx), dy: round(result.dy), alignment: info, manualPage: false };
            next.overrides = C.rebaseZoneOverrides(previous, next, canvas.height / canvas.width);
            if (Object.keys(next.overrides).length) next.manual = true;
            adjustments[entry.source] = next;
          } else adjustments[entry.source] = { ...previous, alignment: info };
          await new Promise(resolve => setTimeout(resolve, 0));
        }
        return adjustments;
      } finally { this.aligning = false; this.sync(); }
    }
    async alignExistingBatch() {
      if (this.busy || this.externalBusy || !this.batch || this.draftDirty) return;
      const pages = this.batch.copies.flatMap(copy => copy.pages);
      this.setBusy(true); let applied = false;
      const previewVisible = !$('copyPreview').hidden;
      try {
        await this.flush();
        const adjustments = await this.calculateAlignment(this.pdf, this.batch);
        if (!await this.confirmPageChanges(adjustments, pages)) { this.message('Recalage annulé. Vos réglages et zones sont conservés.'); return; }
        this.batch.adjustments = adjustments; this.markChanged(); await this.flush(); applied = true;
        this.renderStatus(); this.summary();
      } catch (error) { this.message(error.name === 'AbortError' ? 'Recalage annulé. Aucun ajustement modifié.' : `Recalage impossible : ${error.message}`, true); }
      finally { this.setBusy(false); }
      if (applied) {
        if (previewVisible) await this.openCopy(this.copyIndex, this.pageIndex); else this.renderGallery();
        const uncertain = pages.filter(p => this.batch.adjustments[p]?.alignment?.status === 'uncertain').length;
        this.message(uncertain ? `Recalage terminé. ${uncertain} page(s) à vérifier manuellement. Les zones retouchées ont été conservées.` : 'Recalage terminé. Vérifiez les cadres avant de valider le lot. Les zones retouchées ont été conservées.', uncertain > 0);
      }
    }
    async alignCurrentPage() {
      if (this.busy || this.externalBusy || !this.sourcePage()) return;
      this.setBusy(true); let applied = false, matched = false;
      try {
        await this.flush();
        const adjustments = await this.calculateAlignment(this.pdf, this.batch, new Set([this.sourcePage()]));
        if (!await this.confirmPageChanges(adjustments, [this.sourcePage()])) { this.message('Recalage annulé. Vos réglages et zones sont conservés.'); return; }
        matched = adjustments[this.sourcePage()].alignment?.status === 'matched';
        this.batch.adjustments = adjustments; this.markChanged(matched); await this.flush(); applied = true;
        this.renderStatus(); this.summary();
      } catch (error) { this.message(error.name === 'AbortError' ? 'Recalage annulé. Aucun ajustement modifié.' : `Recalage impossible : ${error.message}`, true); }
      finally { this.setBusy(false); }
      if (applied) { await this.openCopy(this.copyIndex, this.pageIndex); this.message(matched ? 'Page recalée sur le gabarit. Vérifiez le placement des cadres.' : 'Repères incertains. Les réglages précédents sont conservés : ajustez les cadres manuellement.', !matched); }
    }
    async confirmPageChanges(adjustments, pages) {
      const changed = pages.filter(page => {
        const before = this.batch.adjustments[page] || C.defaultAdjustment(), after = adjustments[page];
        return C.isManualPageAdjustment(before) && after?.alignment?.status === 'matched' && (Math.abs(before.scale - after.scale) > .00005 || Math.abs(before.dx - after.dx) > .00005 || Math.abs(before.dy - after.dy) > .00005 || Math.abs(before.angle - after.angle) > .005);
      });
      if (!changed.length) return true;
      const format = value => value.toLocaleString('fr-FR', { maximumFractionDigits: 2 });
      const details = changed.slice(0, 4).map(page => {
        const a = this.batch.adjustments[page], b = adjustments[page];
        return `Page ${page} : échelle ${format(a.scale * 100)} % → ${format(b.scale * 100)} %, horizontal ${format(a.dx * 100)} % → ${format(b.dx * 100)} %, vertical ${format(a.dy * 100)} % → ${format(b.dy * 100)} %, angle ${format(a.angle)}° → ${format(b.angle)}°.`;
      });
      return this.hooks.confirm('Remplacer les réglages globaux ?', `Le recalage modifiera les réglages manuels de ${changed.length} page(s). Les zones ajustées individuellement conserveront leur position sur le contenu scanné.\n\n${details.join('\n')}${changed.length > 4 ? '\nD’autres pages sont concernées.' : ''}`, 'Appliquer le recalage');
    }
    bind() {
      $('cancelAlignment').addEventListener('click', () => { this.alignmentCancelled = true; });
      $('alignBatchButton').addEventListener('click', () => { void this.alignExistingBatch(); });
      $('alignCopyPage').addEventListener('click', () => { void this.alignCurrentPage(); });
      for (const id of ['importBatchButton', 'emptyBatchButton']) $(id).addEventListener('click', () => $('batchInput').click());
      $('batchInput').addEventListener('change', event => { const files = [...event.target.files]; event.target.value = ''; void this.importFiles(files); });
      $('batchesView').addEventListener('dragover', event => { event.preventDefault(); if (!this.busy) $('batchEmpty').classList.add('dragover'); });
      $('batchesView').addEventListener('dragleave', () => $('batchEmpty').classList.remove('dragover'));
      $('batchesView').addEventListener('drop', event => { event.preventDefault(); $('batchEmpty').classList.remove('dragover'); void this.importFiles([...event.dataTransfer.files]); });
      $('batchTitle').addEventListener('input', () => { if ($('batchTitle').value.trim()) { this.batch.title = $('batchTitle').value.trim(); this.markChanged(false); this.summary(); } });
      $('batchTitle').addEventListener('blur', () => { if (this.batch) $('batchTitle').value = this.batch.title; });
      $('excludedPages').addEventListener('input', () => { this.draft.excluded = $('excludedPages').value; this.draftChanged(); });
      $('addCopyRow').addEventListener('click', () => { this.draft.rows.push({ id: uid(), text: '' }); this.renderDraft(); this.draftChanged(); });
      $('rebuildGroups').addEventListener('click', () => {
        try { const excluded = C.parsePages(this.draft.excluded, this.batch.pageCount); this.draft.rows = C.split(this.batch.pageCount, this.batch.pagesPerCopy, excluded).map(c => ({ id: c.id, text: c.pages.join(', ') })); this.renderDraft(); this.draftChanged(); }
        catch (error) { this.message(error.message, true); }
      });
      $('applyGrouping').addEventListener('click', () => this.applyDraft());
      $('validateBatch').addEventListener('click', async () => {
        if (this.busy || this.externalBusy || !this.batch || this.draftDirty || (this.isReviewed(this.batch) && !this.saveError) || C.reviewIssues(this.batch, this.exam).length) return;
        this.batch.reviewedAt = new Date().toISOString(); this.batch.layoutKey = C.layoutKey(this.exam); this.markChanged(false); await this.flush(); this.summary(); $('batchGrouping').open = false; this.message('Lot validé. Les copies sont prêtes pour l’étape d’attribution des étudiants.');
      });
      $('deleteBatch').addEventListener('click', async () => {
        if (this.busy || !await this.hooks.confirm('Supprimer ce lot ?', 'Le PDF de ce lot, son découpage, ses ajustements, ses attributions et ses notes seront supprimés. Les autres lots et le gabarit seront conservés.', 'Supprimer le lot')) return;
        this.setBusy(true);
        try {
          await this.flush(); const id = this.batch.id; await this.hooks.store.removeBatch(id); this.list = this.list.filter(b => b.id !== id);
          this.generation++; if (this.pdf) void this.pdf.destroy(); this.pdf = null; this.batch = null; this.baseCanvas = null;
          this.hooks.changed(); this.summary(); this.setBusy(false); if (this.list.length) await this.openBatch(this.list[0].id); this.message('Lot supprimé.');
        } catch (error) { this.message(`Suppression impossible : ${error.message}`, true); } finally { this.setBusy(false); }
      });
      $('galleryPrevious').addEventListener('click', () => { this.galleryPage--; this.renderGallery(); }); $('galleryNext').addEventListener('click', () => { this.galleryPage++; this.renderGallery(); });
      $('backToGallery').addEventListener('click', () => this.showGallery());
      $('copySelect').addEventListener('change', () => { void this.openCopy(Number($('copySelect').value)); });
      $('previousCopy').addEventListener('click', () => { void this.openCopy(this.copyIndex - 1); }); $('nextCopy').addEventListener('click', () => { void this.openCopy(this.copyIndex + 1); });
      $('previousCopyPage').addEventListener('click', () => { void this.openCopy(this.copyIndex, this.pageIndex - 1); }); $('nextCopyPage').addEventListener('click', () => { void this.openCopy(this.copyIndex, this.pageIndex + 1); });
      for (const [id, delta] of [['copyZoomIn', .15], ['copyZoomOut', -.15]]) $(id).addEventListener('click', () => { this.zoom = clamp($('copyPaper').getBoundingClientRect().width * 2 / this.baseCanvas.width + delta, .25, 2.5); this.fit = false; this.paperSize(); });
      $('copyFit').addEventListener('click', () => { this.fit = true; this.paperSize(); });
      for (const [id, field, divisor, min, max] of [['copyRotation', 'rotation', 1, 0, 270], ['copyAngle', 'angle', 1, -10, 10], ['copyOffsetX', 'dx', 100, -25, 25], ['copyOffsetY', 'dy', 100, -25, 25], ['copyScale', 'scale', 100, 50, 150]]) $(id).addEventListener('change', () => {
        const value = Number($(id).value); if (!Number.isFinite(value)) return;
        const a = structuredClone(this.adjustment()); a.manualPage = field === 'rotation' ? C.isManualPageAdjustment(a) : true; a.manual = true; a[field] = clamp(value, min, max) / divisor; this.batch.adjustments[this.sourcePage()] = a;
        this.markChanged(); this.loadAdjustmentFields();
        if (field === 'rotation') void this.openCopy(this.copyIndex, this.pageIndex); else { if (field === 'angle') this.paint(); this.drawZones(); }
      });
      $('resetCopyPage').addEventListener('click', () => { this.batch.adjustments[this.sourcePage()] = { ...C.defaultAdjustment(), manual: true, manualPage: true }; this.markChanged(); void this.openCopy(this.copyIndex, this.pageIndex); });
      $('copyZoneSelect').addEventListener('change', () => { this.selectedZone = $('copyZoneSelect').value; this.drawZones(); });
      $('resetCopyZone').addEventListener('click', () => { const a = structuredClone(this.adjustment()); a.manualPage = C.isManualPageAdjustment(a); delete a.overrides[this.selectedZone]; a.manual = a.manualPage || Object.keys(a.overrides).length > 0; this.batch.adjustments[this.sourcePage()] = a; this.markChanged(); this.drawZones(); });
      for (const id of ['copyRegionX', 'copyRegionY', 'copyRegionW', 'copyRegionH']) $(id).addEventListener('change', () => {
        const values = ['copyRegionX', 'copyRegionY', 'copyRegionW', 'copyRegionH'].map(id => $(id).valueAsNumber / 100);
        if (!values.every(Number.isFinite)) { this.updateCrop(); return; }
        let [x, y, w, h] = values; w = clamp(w, .001, 1); h = clamp(h, .001, 1); x = clamp(x, 0, 1 - w); y = clamp(y, 0, 1 - h); this.commitZone({ x, y, w, h });
      });
      $('copyZoneLayer').addEventListener('pointerdown', event => {
        if (this.busy || event.button !== 0 || this.drag) return;
        const ghost = event.target.closest('[data-zone-id]'); if (ghost) { this.selectedZone = ghost.dataset.zoneId; this.drawZones(); }
        const selected = this.regions().find(r => r.id === this.selectedZone);
        if (!selected || (!ghost && !event.target.closest('#copyActiveZone'))) return;
        event.preventDefault(); this.drag = { pointerId: event.pointerId, start: this.point(event), startClient: { x: event.clientX, y: event.clientY }, started: false, original: selected.region, mode: event.target.dataset.handle || 'move', draft: null };
        $('copyZoneLayer').setPointerCapture(event.pointerId);
      });
      $('copyZoneLayer').addEventListener('pointermove', event => {
        const d = this.drag; if (!d || d.pointerId !== event.pointerId) return;
        // Tiny movements must not create overrides or invalidate saved corrections.
        if (!d.started) {
          if (Math.hypot(event.clientX - d.startClient.x, event.clientY - d.startClient.y) < DRAG_THRESHOLD) return;
          d.started = true;
        }
        const p = this.point(event), r = d.original;
        if (d.mode === 'move') d.draft = { ...r, x: clamp(r.x + p.x - d.start.x, 0, Math.max(0, 1 - r.w)), y: clamp(r.y + p.y - d.start.y, 0, Math.max(0, 1 - r.h)) };
        else {
          let x1 = r.x, y1 = r.y, x2 = r.x + r.w, y2 = r.y + r.h;
          if (d.mode.includes('w')) x1 = p.x; if (d.mode.includes('e')) x2 = p.x; if (d.mode.includes('n')) y1 = p.y; if (d.mode.includes('s')) y2 = p.y;
          d.draft = { x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1) };
        }
        setRect($('copyActiveZone'), d.draft);
      });
      const finish = (event, cancel = false) => {
        const d = this.drag; if (!d || d.pointerId !== event.pointerId) return; this.drag = null;
        if ($('copyZoneLayer').hasPointerCapture(event.pointerId)) $('copyZoneLayer').releasePointerCapture(event.pointerId);
        if (!cancel && d.draft && d.draft.w > .002 && d.draft.h > .002 && !C.outside(d.draft)) this.commitZone(d.draft); else this.drawZones();
      };
      $('copyZoneLayer').addEventListener('pointerup', event => finish(event)); $('copyZoneLayer').addEventListener('pointercancel', event => finish(event, true));
      document.addEventListener('keydown', event => { if (event.key === 'Escape' && this.drag) finish({ pointerId: this.drag.pointerId }, true); if (event.key === 'Escape' && this.aligning) this.alignmentCancelled = true; });
      $('copyActiveZone').addEventListener('keydown', event => {
        const vector = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
        if (this.busy || !vector) return; event.preventDefault(); const r = this.regions().find(r => r.id === this.selectedZone)?.region; if (!r) return;
        const box = $('copyZoneLayer').getBoundingClientRect(), step = event.shiftKey ? 10 : 1;
        this.commitZone({ ...r, x: clamp(r.x + vector[0] * step / box.width, 0, Math.max(0, 1 - r.w)), y: clamp(r.y + vector[1] * step / box.height, 0, Math.max(0, 1 - r.h)) });
      });
    }
  };
})();
