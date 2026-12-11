/* Geometry and grouping shared by preview, persistence and future crop calls. */
(() => {
  'use strict';
  const uid = () => crypto.randomUUID();
  const defaultAdjustment = () => ({ rotation: 0, angle: 0, dx: 0, dy: 0, scale: 1, overrides: {} });
  const isManualAdjustment = a => !!a && (a.manual === true || Object.keys(a.overrides || {}).length > 0 || (!a.alignment && (a.rotation !== 0 || a.angle !== 0 || a.dx !== 0 || a.dy !== 0 || a.scale !== 1)));
  function isManualPageAdjustment(a) {
    if (!a) return false;
    if (typeof a.manualPage === 'boolean') return a.manualPage;
    if (!isManualAdjustment(a)) return false;
    if (!Object.keys(a.overrides || {}).length) return true;
    // Older versions used a single flag for both page and region edits. A
    // region override with an otherwise untouched page is a region-only edit.
    if (!a.alignment) return a.angle !== 0 || a.dx !== 0 || a.dy !== 0 || a.scale !== 1;
    return a.manual === true;
  }
  const transformRegion = (r, a) => ({ x: .5 + (r.x - .5) * a.scale + a.dx, y: .5 + (r.y - .5) * a.scale + a.dy, w: r.w * a.scale, h: r.h * a.scale });
  // Keep the first zone's historical key so existing scans and grades remain valid.
  const questionRegions = q => [ ...(q?.region ? [{ id: q.id, region: q.region }] : []), ...(q?.additionalRegions || []).map(r => ({ id: r.id, region: r })) ];
  const layoutKey = exam => JSON.stringify([exam.template?.pageCount, exam.nameRegion, exam.questions.map(q => q.additionalRegions?.length ? [q.id, q.region, q.additionalRegions] : [q.id, q.region])]);
  function parsePages(value, count) {
    if (!value.trim()) return [];
    const result = [];
    for (const part of value.trim().split(/[,;\s]+/)) {
      const match = part.match(/^(\d+)(?:-(\d+))?$/);
      if (!match) throw new Error(`Numéro de page invalide : ${part}. Utilisez par exemple « 1, 2 » ou « 1-3 ».`);
      const start = Number(match[1]), end = Number(match[2] || start);
      if (start < 1 || end < start || end > count) throw new Error(`Les pages doivent être comprises entre 1 et ${count}.`);
      for (let page = start; page <= end; page++) result.push(page);
    }
    return result;
  }
  function split(count, size, excluded = []) {
    const pages = Array.from({ length: count }, (_, i) => i + 1).filter(p => !excluded.includes(p));
    const copies = [];
    for (let i = 0; i < pages.length; i += size) copies.push({ id: uid(), pages: pages.slice(i, i + size) });
    return copies;
  }
  function grouping(batch) {
    const seen = new Set(), duplicate = new Set(), invalid = [];
    for (const page of [...batch.copies.flatMap(c => c.pages), ...batch.excludedPages]) {
      if (!Number.isSafeInteger(page) || page < 1 || page > batch.pageCount) invalid.push(page);
      if (seen.has(page)) duplicate.add(page); seen.add(page);
    }
    const unassigned = Array.from({ length: batch.pageCount }, (_, i) => i + 1).filter(p => !seen.has(p));
    const incomplete = batch.copies.filter(c => c.pages.length !== batch.pagesPerCopy).length;
    return { duplicate: [...duplicate], invalid, unassigned, incomplete, valid: !duplicate.size && !invalid.length && !unassigned.length && !incomplete && batch.copies.length > 0 };
  }
  function effectiveRegions(exam, page, adjustment = defaultAdjustment()) {
    const base = [{ id: 'name', title: 'Prénom Nom', region: exam.nameRegion }, ...exam.questions.flatMap((q, i) => {
      const regions = questionRegions(q);
      return regions.map((r, j) => ({ ...r, title: `Q${i + 1} · ${q.title}${regions.length > 1 ? ` · zone ${j + 1}` : ''}` }));
    })];
    return base.filter(item => item.region?.page === page).map(item => {
      const region = adjustment.overrides?.[item.id] || item.region;
      return { ...item, region: transformRegion(region, adjustment) };
    });
  }
  const inverseRegion = (region, adjustment) => ({ x: .5 + (region.x - .5 - adjustment.dx) / adjustment.scale, y: .5 + (region.y - .5 - adjustment.dy) / adjustment.scale, w: region.w / adjustment.scale, h: region.h / adjustment.scale });
  function rebaseZoneOverrides(previous, next, ratio) {
    // Scale/offset move frames only; deskew rotates the scan itself. Preserve
    // the same manually selected scan content across both changes, then store
    // the rectangle relative to the newly estimated page transform.
    const result = {}, angle = (next.angle - previous.angle) * Math.PI / 180;
    const cos = Math.cos(angle), sin = Math.sin(angle);
    for (const [id, base] of Object.entries(previous.overrides || {})) {
      const r = transformRegion(base, previous), points = [];
      for (const x of [r.x, r.x + r.w]) for (const y of [r.y, r.y + r.h]) points.push({ x: .5 + cos * (x - .5) - sin * (y - .5) * ratio, y: .5 + sin * (x - .5) / ratio + cos * (y - .5) });
      const xs = points.map(p => p.x), ys = points.map(p => p.y);
      const x = Math.min(...xs), y = Math.min(...ys);
      result[id] = inverseRegion({ x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y }, next);
    }
    return result;
  }
  const outside = r => r.x < -0.000001 || r.y < -0.000001 || r.x + r.w > 1.000001 || r.y + r.h > 1.000001;
  function reviewIssues(batch, exam) {
    const status = grouping(batch), messages = [];
    if (!status.valid) messages.push('Le découpage est incomplet ou contient des pages en doublon.');
    if (batch.pagesPerCopy !== exam.template?.pageCount) messages.push('Le nombre de pages ne correspond plus au gabarit.');
    for (const copy of batch.copies) copy.pages.forEach((source, i) => {
      if (effectiveRegions(exam, i + 1, batch.adjustments[source] || defaultAdjustment()).some(item => outside(item.region))) messages.push(`Une zone dépasse de la page ${source}.`);
    });
    return [...new Set(messages)];
  }
  function validateBatch(raw, exam, pageCount, questionMap = {}, studentMap = {}) {
    if (!raw || raw.pageCount !== pageCount || !exam.template || !Array.isArray(raw.copies) || raw.copies.length > pageCount + 100 || raw.pagesPerCopy !== exam.template.pageCount || !Array.isArray(raw.excludedPages)) throw new Error('Configuration de lot invalide.');
    const batch = { id: uid(), examId: exam.id, title: typeof raw.title === 'string' ? raw.title.slice(0, 150) : 'Lot importé', sourceName: '', hash: '', pageCount, pagesPerCopy: raw.pagesPerCopy, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), excludedPages: raw.excludedPages.slice(), copies: [], adjustments: {}, reviewedAt: null, layoutKey: '' };
    if (typeof raw.createdAt === 'string' && !Number.isNaN(Date.parse(raw.createdAt))) batch.createdAt = new Date(raw.createdAt).toISOString();
    batch.copies = raw.copies.map(c => {
      if (!Array.isArray(c.pages) || c.pages.length > pageCount) throw new Error('Pages de copie invalides.');
      const copy = { id: uid(), pages: c.pages.slice() };
      if (c.identity) copy.identity = IdentityCore.validateIdentity(c.identity, studentMap);
      if (c.grades != null) {
        if (typeof c.grades !== 'object' || Array.isArray(c.grades) || Object.keys(c.grades).length > 1000) throw new Error('Liste de corrections invalide.');
        copy.grades = {};
        for (const [id, grade] of Object.entries(c.grades)) {
          const mapped = Object.hasOwn(questionMap, id) ? questionMap[id] : id;
          if (exam.questions.some(q => q.id === mapped)) copy.grades[mapped] = GradingCore.validateGrade(grade);
        }
      }
      return copy;
    });
    if (raw.groupingDraft) {
      if (!Array.isArray(raw.groupingDraft.rows) || raw.groupingDraft.rows.length > pageCount + 100 || typeof raw.groupingDraft.excluded !== 'string') throw new Error('Brouillon de découpage invalide.');
      const copyMap = new Map(raw.copies.map((c, i) => [c.id, batch.copies[i].id]));
      batch.groupingDraft = { rows: raw.groupingDraft.rows.map(row => ({ id: copyMap.get(row.id) || uid(), text: typeof row.text === 'string' ? row.text.slice(0, 10000) : '' })), excluded: raw.groupingDraft.excluded.slice(0, 10000) };
    }
    const status = grouping(batch);
    if (status.duplicate.length || status.invalid.length) throw new Error('Une page du lot est invalide ou utilisée plusieurs fois.');
    const validKeys = new Set(['name', ...exam.questions.flatMap(q => questionRegions(q).map(r => r.id))]);
    for (const [page, a] of Object.entries(raw.adjustments || {})) {
      if (!/^[1-9]\d*$/.test(page) || Number(page) > pageCount || !a || ![0, 90, 180, 270].includes(a.rotation) || !Number.isFinite(a.angle) || Math.abs(a.angle) > 10 || !Number.isFinite(a.dx) || Math.abs(a.dx) > .25 || !Number.isFinite(a.dy) || Math.abs(a.dy) > .25 || !Number.isFinite(a.scale) || a.scale < .5 || a.scale > 1.5) throw new Error('Ajustement de page invalide.');
      const result = { rotation: a.rotation, angle: a.angle, dx: a.dx, dy: a.dy, scale: a.scale, overrides: {} };
      if (a.manual === true) result.manual = true;
      if (typeof a.manualPage === 'boolean') result.manualPage = a.manualPage;
      if (a.alignment) {
        const info = a.alignment;
        if (!['matched', 'uncertain'].includes(info.status) || !Number.isSafeInteger(info.templatePage) || info.templatePage < 1 || info.templatePage > exam.template.pageCount) throw new Error('Repères de recalage invalides.');
        result.alignment = { method: 'printed-ink-v1', status: info.status, templatePage: info.templatePage, message: typeof info.message === 'string' ? info.message.slice(0, 500) : '' };
        for (const key of ['score', 'before', 'inliers']) if (Number.isFinite(info[key]) && info[key] >= 0 && info[key] <= 20) result.alignment[key] = info[key];
      }
      for (const [key, r] of Object.entries(a.overrides || {})) {
        const mapped = key === 'name' ? key : questionMap[key] || key;
        if (!validKeys.has(mapped)) continue;
        if (!r || ![r.x, r.y, r.w, r.h].every(Number.isFinite) || Math.abs(r.x) > 3 || Math.abs(r.y) > 3 || r.w <= 0 || r.h <= 0 || r.w > 4 || r.h > 4) throw new Error('Zone ajustée invalide.');
        result.overrides[mapped] = { x: r.x, y: r.y, w: r.w, h: r.h };
      }
      batch.adjustments[page] = result;
    }
    return batch;
  }
  window.BatchCore = { questionRegions, defaultAdjustment, isManualAdjustment, isManualPageAdjustment, rebaseZoneOverrides, layoutKey, parsePages, split, grouping, effectiveRegions, inverseRegion, outside, reviewIssues, validateBatch };
})();
