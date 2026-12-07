/* Local annotated PDF export. Original page streams are copied, never rasterized.
   No credentials, roster or network access are used here. */
(() => {
  'use strict';
  const MAX_BYTES = 512 * 1024 * 1024, MAX_SIDE = 14400;
  const fmt = n => Number.isFinite(n) ? new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6, useGrouping: false }).format(n) : '?';
  const check = signal => { if (signal?.aborted) throw new DOMException('Export annulé.', 'AbortError'); };
  const breathe = async signal => { await new Promise(resolve => setTimeout(resolve, 0)); check(signal); };
  const clean = value => String(value ?? '').normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/[\x00-\x08\x0b-\x1f\x7f\u200b\ufeff\ufe0e\ufe0f]/g, '');
  const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));

  function pageBlocks(exam, batch, entries, excluded, keys) {
    const blocks = [], add = (text, style = 'body', background) => blocks.push({ text: clean(text), style, background });
    add('CORRECTION', 'eyebrow');
    if (excluded || entries.length !== 1) {
      add(excluded ? 'Page ignorée dans le découpage' : entries.length ? 'Page associée à plusieurs copies' : 'Page non attribuée', 'student');
      add('Page originale conservée. Aucune attribution ou note ne peut être présentée pour cette page.', 'body');
      return blocks;
    }
    const { row, templatePage } = entries[0];
    add(row.identity ? [row.identity.firstName, row.identity.lastName].filter(Boolean).join(' ') : row.identityState === 'À revoir' ? 'Identité à revoir' : 'Identité à attribuer', 'student');
    add(`Copie ${row.localNumber}`, 'meta');
    add(row.total == null ? `Total incomplet / ${fmt(row.maximum)}` : `Total : ${fmt(row.total)} / ${fmt(row.maximum)}`, 'total');
    if (!IdentityCore.readyBatch(batch, exam)) add('Lot à vérifier : les notes ci-dessous restent consultables, le total est incomplet.', 'warning');
    const questions = exam.questions.map((q, index) => ({ q, index })).filter(({ q }) => q.region && row.copy.pages[q.region.page - 1] ? q.region.page === templatePage : templatePage === 1);
    if (!questions.length) add('Aucune question à annoter sur cette page.', 'body');
    for (const { q, index } of questions) {
      const grade = row.grades[index], ctx = GradingCore.context(exam, batch, row.copy, q, keys.get(q.id));
      const record = row.copy.grades?.[q.id], state = GradingCore.resultState(record, ctx);
      const automatic = !GradingCore.issues(q).length && state.autoCurrent ? record.automatic : null;
      const background = !grade.result ? 'neutral' : grade.score === q.maxPoints ? 'full' : grade.score === 0 ? 'zero' : 'partial';
      add(`Q${index + 1} · ${q.title || 'Question'}`, 'question', background);
      add(grade.result ? `Note : ${fmt(grade.score)} / ${fmt(q.maxPoints)}` : `${grade.state} · note indisponible / ${fmt(q.maxPoints)}`, 'score');
      if (ctx.error) add(ctx.error, 'warning');
      add('Barème', 'label');
      if (!q.criteria.length) add('Barème non renseigné.', 'body');
      for (const [i, criterion] of q.criteria.entries()) {
        const points = grade.result?.criteria?.find(c => c.number === i + 1)?.points;
        add(`${i + 1}. ${criterion.description || 'Critère non renseigné'} : ${points == null ? 'non noté' : fmt(points)} / ${fmt(criterion.points)} pt`, 'criterion');
      }
      // Only the retained grade decides whether a comment is useful. A current
      // teacher decision also takes precedence over the model's explanation.
      if (grade.result && grade.score === q.maxPoints) continue;
      if (state.confirmedCurrent && grade.result) {
        add('Commentaire', 'label'); add(grade.comment);
      } else if (automatic && grade.result) {
        add('Commentaire', 'label'); add(automatic.comment);
        if (automatic.needsReview) add(`Signalement GPT : ${automatic.reviewReason}`, 'warning');
      } else add('Aucun commentaire actuel.', 'meta');
    }
    return blocks;
  }

  // All lengths in the panel are physical PDF points, independent of UserUnit.
  function layout(blocks, width, fonts) {
    const styles = {
      eyebrow: { size: 9, bold: true, gap: 7, color: 'teal' },
      meta: { size: 9, gap: 5, color: 'muted' }, student: { size: 15, bold: true, gap: 13, before: 9 },
      total: { size: 12, bold: true, gap: 8, color: 'teal' }, question: { size: 12, bold: true, gap: 7, before: 16, rule: true },
      score: { size: 10.5, bold: true, gap: 8 }, label: { size: 9.5, bold: true, gap: 4, before: 6 },
      body: { size: 10.2, gap: 6 }, criterion: { size: 10.2, gap: 5 }, warning: { size: 9.5, gap: 7, color: 'warning' }
    };
    const lines = [], sections = []; let height = 22;
    for (const block of blocks) {
      const style = styles[block.style], font = style.bold ? fonts.bold : fonts.regular, lineHeight = style.size * 1.38;
      height += style.before || 0;
      if (block.style === 'question') {
        const top = height - 10;
        if (sections.length) sections[sections.length - 1].bottom = top;
        sections.push({ top, background: block.background });
      }
      const wrapped = wrap(block.text, font, style.size, width - 44);
      const color = block.style === 'score' ? sections[sections.length - 1].background : style.color;
      for (const [i, text] of wrapped.entries()) { lines.push({ text, font, ...style, color, top: height, rule: i === 0 && style.rule }); height += lineHeight; }
      height += style.gap;
    }
    if (sections.length) sections[sections.length - 1].bottom = height + 8;
    return { lines, sections, height: height + 42 };
  }
  function wrap(text, font, size, width) {
    const allowed = new Set(font.getCharacterSet());
    for (const c of text) if (c !== '\n' && !allowed.has(c.codePointAt(0))) throw new Error(`Le caractère « ${c} » (U+${c.codePointAt(0).toString(16).toUpperCase()}) n’est pas pris en charge par la police PDF. Modifiez le texte concerné puis relancez l’export.`);
    const lines = [];
    for (const paragraph of text.split('\n')) {
      let line = '';
      for (const word of paragraph.split(/ +/).filter(Boolean)) {
        const combined = line ? `${line} ${word}` : word;
        if (font.widthOfTextAtSize(combined, size) <= width) { line = combined; continue; }
        if (line) { lines.push(line); line = ''; }
        for (const c of word) {
          if (font.widthOfTextAtSize(line + c, size) > width && line) { lines.push(line); line = ''; }
          line += c;
        }
      }
      lines.push(line);
    }
    return lines;
  }
  function geometry(page) {
    const { PDFName, PDFNumber } = PDFLib, media = page.getMediaBox(), crop = page.getCropBox();
    const x = Math.max(media.x, crop.x), y = Math.max(media.y, crop.y);
    const w = Math.min(media.x + media.width, crop.x + crop.width) - x, h = Math.min(media.y + media.height, crop.y + crop.height) - y;
    const angle = ((page.getRotation().angle % 360) + 360) % 360;
    const unit = page.node.lookupMaybe(PDFName.of('UserUnit'), PDFNumber)?.asNumber() || 1;
    if (![0, 90, 180, 270].includes(angle) || ![x, y, w, h, unit].every(Number.isFinite) || w <= 0 || h <= 0 || unit <= 0) throw new Error('Une page présente une géométrie PDF non prise en charge.');
    return { x, y, w, h, angle, unit, width: (angle % 180 ? h : w) * unit, height: (angle % 180 ? w : h) * unit };
  }
  function placePanel(page, panel, g, width, height) {
    const { degrees, rgb } = PDFLib, col = width / g.unit, extra = (height - g.height) / g.unit;
    const { x, y, w, h, angle } = g;
    const box = angle === 0 ? [x, y - extra, w + col, h + extra] : angle === 90 ? [x, y, w + extra, h + col] : angle === 180 ? [x - col, y, w + col, h + extra] : [x - extra, y - col, w + extra, h + col];
    for (const setter of ['setMediaBox', 'setCropBox', 'setTrimBox', 'setBleedBox', 'setArtBox']) page[setter](...box);
    page.setRotation(degrees(angle));
    const [nx, ny, nw, nh] = box;
    const map = (u, v) => angle === 0 ? [nx + u, ny + v] : angle === 90 ? [nx + nw - v, ny + u] : angle === 180 ? [nx + nw - u, ny + nh - v] : [nx + v, ny + nh - u];
    const [leftX, leftY] = map(0, 0);
    if (extra > 0) page.drawRectangle({ x: leftX, y: leftY, width: g.width / g.unit, height: extra, rotate: degrees(angle), color: rgb(1, 1, 1) });
    const [panelX, panelY] = map(g.width / g.unit, 0);
    page.drawPage(panel, { x: panelX, y: panelY, width: col, height: height / g.unit, rotate: degrees(angle) });
  }
  async function create({ exam, batches, loadSource, signal, onProgress = () => {} }) {
    if (!window.PDFLib || !window.fontkit || !window.AnnotationFonts) throw new Error('Les bibliothèques d’export PDF manquent. Conservez le dossier vendor avec l’application.');
    if (!batches.length) throw new Error('Importez un lot de copies avant d’exporter un PDF.');
    const { PDFDocument, rgb } = PDFLib;
    const total = batches.reduce((n, batch) => n + batch.pageCount, 0);
    const progress = text => onProgress(text);
    check(signal); progress('Préparation des annotations…'); await breathe(signal);
    const report = await ResultsCore.build(exam, batches);
    const keys = new Map(await Promise.all(exam.questions.map(async q => [q.id, await GradingCore.questionKey(q)])));
    const out = await PDFDocument.create(), panels = await PDFDocument.create(); panels.registerFontkit(fontkit);
    const fonts = { regular: await panels.embedFont(decode(AnnotationFonts.regular), { subset: true }), bold: await panels.embedFont(decode(AnnotationFonts.bold), { subset: true }) };
    const colors = { text: rgb(.12, .19, .23), muted: rgb(.36, .44, .48), teal: rgb(.04, .40, .35), warning: rgb(.52, .32, .09), neutral: rgb(.36, .44, .48), full: rgb(.12, .40, .20), partial: rgb(.60, .30, .04), zero: rgb(.65, .12, .12) };
    const backgrounds = { neutral: rgb(.98, .99, .99), full: rgb(.90, .97, .90), partial: rgb(1, .94, .84), zero: rgb(1, .89, .89) };
    const placements = []; let inputBytes = 0, number = 0;
    for (const batch of batches) {
      progress(`Lecture du lot « ${batch.title} »…`); await breathe(signal);
      const source = await loadSource(batch.id); check(signal);
      if (!(source?.bytes instanceof Uint8Array) || await BatchPDF.hash(source.bytes) !== batch.hash) throw new Error(`Le PDF du lot « ${batch.title} » est absent ou différent de l’original. Restaurez une sauvegarde JSON antérieure.`);
      inputBytes += source.bytes.length;
      if (inputBytes > MAX_BYTES) throw new Error('L’export dépasse 512 Mo de sources. Exportez les lots séparément.');
      let original;
      try { original = await PDFDocument.load(source.bytes, { updateMetadata: false }); }
      catch { throw new Error(`Le PDF du lot « ${batch.title} » ne peut pas être exporté (fichier protégé ou format non pris en charge).`); }
      if (original.getPageCount() !== batch.pageCount) throw new Error(`Le nombre de pages du lot « ${batch.title} » est incohérent.`);
      const copied = await out.copyPages(original, original.getPageIndices()); check(signal);
      const rows = report.rows.filter(row => row.batch.id === batch.id), byPage = new Map();
      for (const row of rows) for (const [i, p] of row.copy.pages.entries()) { if (!byPage.has(p)) byPage.set(p, []); byPage.get(p).push({ row, templatePage: i + 1 }); }
      for (const [i, page] of copied.entries()) {
        progress(`Annotation de la page ${++number} / ${total} · ${batch.title}`); await breathe(signal);
        const g = geometry(page), blocks = pageBlocks(exam, batch, byPage.get(i + 1) || [], batch.excludedPages.includes(i + 1), keys);
        let width = 340, content = layout(blocks, width, fonts);
        if (content.height > g.height) { width = 430; content = layout(blocks, width, fonts); }
        const height = Math.max(g.height, Math.ceil(content.height));
        if (g.width + width > MAX_SIDE || height > MAX_SIDE) throw new Error(`Les annotations de la page ${i + 1} du lot « ${batch.title} » sont trop longues. Raccourcissez les textes pour conserver une page lisible.`);
        const panel = panels.addPage([width, height]); panel.drawRectangle({ x: 0, y: 0, width, height, color: backgrounds.neutral });
        for (const section of content.sections) panel.drawRectangle({ x: 2, y: height - section.bottom, width: width - 2, height: section.bottom - section.top, color: backgrounds[section.background] });
        panel.drawRectangle({ x: 0, y: 0, width: 2, height, color: rgb(.78, .85, .85) });
        for (const line of content.lines) {
          if (line.rule) panel.drawLine({ start: { x: 22, y: height - line.top + 6 }, end: { x: width - 22, y: height - line.top + 6 }, thickness: .5, color: rgb(.78, .85, .85) });
          panel.drawText(line.text, { x: 22, y: height - line.top - line.size, size: line.size, font: line.font, color: colors[line.color || 'text'] });
        }
        panel.drawText(`Copies · PDF annoté · ${number} / ${total}`, { x: 22, y: 19, size: 8, font: fonts.regular, color: colors.muted });
        out.addPage(page); placements.push({ page, g, width, height });
      }
    }
    progress('Assemblage du PDF…'); await breathe(signal);
    await panels.flush(); check(signal);
    // Embed all panels together: one finalized subset per font, shared by every page.
    const embedded = await out.embedPages(panels.getPages());
    for (const [i, p] of placements.entries()) { placePanel(p.page, embedded[i], p.g, p.width, p.height); if (i % 8 === 0) await breathe(signal); }
    out.setTitle(`${exam.title} - copies annotées`); out.setAuthor(''); out.setCreator('Copies - export local'); out.setProducer('Copies / pdf-lib'); out.setSubject('Copies originales et corrections par question');
    progress('Enregistrement du PDF…'); await breathe(signal);
    const bytes = await out.save(); check(signal);
    if (bytes.length > MAX_BYTES) throw new Error('Le PDF dépasse 512 Mo. Exportez les lots séparément.');
    return { bytes, pageCount: out.getPageCount(), incomplete: report.rows.filter(row => !row.complete).length };
  }
  const filename = (examTitle, batchTitle) => `${[examTitle, batchTitle].filter(Boolean).join('_').replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 120) || 'examen'}_copies_annotees.pdf`;
  window.AnnotatedPDF = { create, filename };
})();
