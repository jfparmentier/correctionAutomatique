/* Local A4 report: model observations, exact counts, original answer crops. */
(() => {
  'use strict';
  const clean = value => String(value ?? '').normalize('NFC').replace(/\r\n?/g, '\n').replace(/\t/g, '    ').replace(/[\x00-\x08\x0b-\x1f\x7f\u200b\ufe0e\ufe0f\ufeff]/g, '');
  const fmt = n => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 6 }).format(n);
  const percent = n => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(n);
  const check = signal => { if (signal?.aborted) throw new DOMException('Export annulé.', 'AbortError'); };
  const decode = value => Uint8Array.from(atob(value), c => c.charCodeAt(0));
  async function create({ exam, data, cache, loadImage, signal, onProgress = () => {} }) {
    if (!ConfusionCore.current(data, cache)) throw new Error('Actualisez le rapport avant de télécharger le PDF.');
    if (!window.PDFLib || !window.fontkit || !window.AnnotationFonts) throw new Error('Les bibliothèques PDF locales sont absentes.');
    const { PDFDocument, rgb } = PDFLib, pdf = await PDFDocument.create(); pdf.registerFontkit(fontkit);
    const regular = await pdf.embedFont(decode(AnnotationFonts.regular), { subset: true }), bold = await pdf.embedFont(decode(AnnotationFonts.bold), { subset: true });
    const allowed = new Set(regular.getCharacterSet()), ink = rgb(.12, .19, .23), muted = rgb(.36, .44, .48), teal = rgb(.03, .40, .35);
    const width = 595.28, height = 841.89, margin = 44, usable = width - 2 * margin, bottom = 49;
    let page, y;
    const next = () => {
      check(signal); page = pdf.addPage([width, height]); y = height - 46;
      page.drawText('COPIES  /  RAPPORT DE CONFUSION', { x: margin, y, size: 8, font: bold, color: teal });
      page.drawLine({ start: { x: margin, y: y - 12 }, end: { x: width - margin, y: y - 12 }, thickness: .6, color: rgb(.80, .87, .84) }); y -= 36;
    };
    const ensure = space => { if (y - space < bottom) next(); };
    const wrap = (value, font, size, maxWidth) => {
      const text = clean(value), lines = [];
      for (const c of text) if (c !== '\n' && !allowed.has(c.codePointAt(0))) throw new Error(`Le caractère « ${c} » n’est pas pris en charge par la police PDF. Modifiez le texte concerné avant l’export.`);
      for (const paragraph of text.split('\n')) {
        let line = '';
        for (const word of paragraph.split(/ +/).filter(Boolean)) {
          if (font.widthOfTextAtSize(line ? `${line} ${word}` : word, size) <= maxWidth) { line = line ? `${line} ${word}` : word; continue; }
          if (line) { lines.push(line); line = ''; }
          for (const c of word) { if (line && font.widthOfTextAtSize(line + c, size) > maxWidth) { lines.push(line); line = ''; } line += c; }
        }
        lines.push(line);
      }
      return lines;
    };
    const text = (value, { size = 10.5, strong = false, color = ink, gap = 9 } = {}) => {
      const font = strong ? bold : regular, lineHeight = size * 1.45;
      for (const line of wrap(value, font, size, usable)) { check(signal); ensure(lineHeight); page.drawText(line, { x: margin, y: y - size, size, font, color }); y -= lineHeight; }
      y -= gap;
    };
    const label = value => { ensure(55); text(value, { size: 12, strong: true, color: teal, gap: 7 }); };
    const fullReport = ConfusionCore.summary(data, cache), q = data.question;
    // Compare exact counts before rounding (e.g. 7/141 rounds to 5%, but is <5%).
    const frequent = count => count * 20 >= data.graded;
    const report = { categories: fullReport.categories.filter(category => frequent(category.count)), special: fullReport.special.filter(group => frequent(group.items.length)) };
    next();
    text('Rapport de confusion', { size: 24, strong: true, gap: 12 });
    text(exam.title, { size: 12, color: muted });
    text(q.title || 'Question', { size: 17, strong: true, gap: 13 });
    const date = new Date(cache.synthesis.at).toLocaleString('fr-FR');
    text(`${data.graded} copies corrigées · ${data.items.length} réponses sans note maximale\nGénéré le ${date}`, { size: 9.5, color: muted });
    if (data.ungraded) text(`Hors rapport : ${data.ungraded} copies sans correction actuelle.`, { size: 9.5, color: muted });
    for (const copy of data.excluded) text(`Copie ${copy.number} - ${fmt(copy.score)} / ${fmt(copy.maxPoints)} points : ${copy.reason}`, { size: 9.5, color: muted });
    label('Énoncé'); text(q.statement);
    label('Réponse attendue'); text(q.expectedAnswer);
    label(`Barème - ${fmt(q.maxPoints)} points`);
    q.criteria.forEach((c, i) => text(`${i + 1}. ${c.description} (${fmt(c.points)} pt)`, { size: 10, gap: 5 }));
    y -= 10; label('Erreurs observées');
    text('Fréquences calculées sur les réponses analysées, sans note maximale, y compris les réponses blanches ou incertaines. La proportion dans la classe est indiquée séparément. Une réponse peut relever de plusieurs catégories ; leur somme peut dépasser 100 %. Les observations décrivent les réponses sans établir les intentions des élèves.', { size: 9.5, color: muted });
    text('Ce PDF présente uniquement les catégories observées dans au moins 5 % des copies corrigées.', { size: 9.5, color: muted });
    if (!report.categories.length) text(fullReport.categories.length ? 'Aucune catégorie n’atteint le seuil de 5 % des copies corrigées.' : data.items.length ? 'Aucune erreur pédagogique identifiable avec fiabilité dans les réponses analysées.' : 'Toutes les réponses corrigées ont obtenu la note maximale.');
    report.categories.forEach(category => text(`${category.title} : ${category.count} / ${data.items.length} réponses analysées (${percent(category.percentage)} %)`, { strong: true, size: 10, gap: 7 }));
    for (const group of report.special) text(`${ConfusionCore.specialLabels[group.status][0]} : ${group.items.length} / ${data.items.length} réponses analysées`, { size: 10 });
    for (const [index, category] of report.categories.entries()) {
      onProgress(`Préparation des exemples : catégorie ${index + 1} / ${report.categories.length}…`);
      next(); text(category.title, { size: 18, strong: true, color: teal, gap: 11 });
      text(`${category.count} / ${data.items.length} réponses analysées (${percent(category.percentage)} %)`, { size: 10, strong: true });
      text(`Dans la classe : ${category.count} / ${data.graded} copies corrigées (${percent(category.classPercentage)} %).`, { size: 9.5, color: muted });
      text(category.description); y -= 4;
      for (const example of category.examples) {
        check(signal); const src = await loadImage(example.item, signal); check(signal);
        const image = await pdf.embedPng(src), scale = Math.min(usable / image.width, 200 / image.height), w = image.width * scale, h = image.height * scale;
        ensure(h + 65);
        text(`Exemple - copie ${example.item.number} · ${fmt(example.item.grade.score)} / ${fmt(q.maxPoints)} points`, { size: 10, strong: true, gap: 7 });
        page.drawRectangle({ x: margin - 1, y: y - h - 1, width: usable + 2, height: h + 2, color: rgb(1, 1, 1), borderColor: rgb(.82, .88, .85), borderWidth: .6 });
        page.drawImage(image, { x: margin + (usable - w) / 2, y: y - h, width: w, height: h }); y -= h + 10;
        for (const error of example.errors) text(`${error.summary}\nÉlément observé : ${error.evidence}`, { size: 9.5, color: muted, gap: 8 });
        y -= 7;
      }
    }
    if (report.special.length) {
      next(); text('Réponses à distinguer des confusions', { size: 18, strong: true, color: teal });
      for (const group of report.special) {
        label(`${ConfusionCore.specialLabels[group.status][0]} - ${group.items.length} / ${data.items.length} réponses analysées`);
        text(ConfusionCore.specialLabels[group.status][1]);
        for (const item of group.items) text(`Copie ${item.number} : ${ConfusionCore.analysis(cache, item).note || ConfusionCore.specialLabels[group.status][1]}`, { size: 9.5, color: muted });
      }
    }
    const pages = pdf.getPages();
    pages.forEach((p, index) => p.drawText(`${index + 1} / ${pages.length}`, { x: width - margin - 40, y: 25, size: 8, font: regular, color: muted }));
    pdf.setTitle(`${exam.title} - ${q.title} - rapport de confusion`); pdf.setAuthor(''); pdf.setCreator('Copies - rapport local');
    check(signal); onProgress('Enregistrement du PDF…'); const bytes = await pdf.save(); check(signal);
    const safe = value => value.replace(/[^\p{L}\p{N}_-]/gu, '_').slice(0, 60) || 'question';
    return { bytes, filename: `${safe(exam.title)}_${safe(q.title)}_confusion.pdf` };
  }
  window.ConfusionPDF = { create };
})();
