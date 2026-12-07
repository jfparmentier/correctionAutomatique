/* Student lists and name matching stay in the browser. This module has no
   API access and never builds an LLM prompt. */
(() => {
  'use strict';
  const clean = value => String(value || '').trim().replace(/\s+/g, ' ');
  const normalize = value => clean(value).toLocaleLowerCase('fr').replaceAll('œ', 'oe').replaceAll('æ', 'ae').normalize('NFKD').replace(/\p{M}/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
  const tokens = value => normalize(value).split(' ').filter(Boolean).sort().join(' ');
  const nameKey = person => tokens(`${person.firstName} ${person.lastName}`);
  const named = person => !!(clean(person?.firstName) || clean(person?.lastName));
  const teacherDecision = assignment => ['manual', 'validated'].includes(assignment?.by);
  const uid = () => crypto.randomUUID();
  function email(value) {
    if (value == null || value === '') return '';
    if (typeof value !== 'string') throw new Error('Adresse email invalide.');
    const text = value.trim(), parts = text.split('@'), local = parts[0], domain = parts[1];
    if (text.length > 254 || parts.length !== 2 || !local || local.length > 64 || local.startsWith('.') || local.endsWith('.') || local.includes('..') || !/^[a-zA-Z0-9.!#$%&'*+/=?^_`{|}~-]+$/.test(local) || !domain || !domain.split('.').every(p => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(p))) throw new Error('Adresse email invalide.');
    return `${local}@${domain.toLowerCase()}`;
  }
  function parseCSV(text) {
    text = text.replace(/^\uFEFF/, '');
    const counts = { ';': 0, ',': 0, '\t': 0 }; let quoted = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (ch === '"') { if (quoted && text[i + 1] === '"') i++; else quoted = !quoted; }
      else if (!quoted) { if (ch === '\n' || ch === '\r') break; if (Object.hasOwn(counts, ch)) counts[ch]++; }
    }
    const delimiter = Object.keys(counts).sort((a, b) => counts[b] - counts[a])[0];
    if (!counts[delimiter]) throw new Error('Deux colonnes séparées par une virgule, un point-virgule ou une tabulation sont attendues.');
    const rows = []; let cells = [], field = '', inQuote = false, afterQuote = false, line = 1, startLine = 1;
    const endField = () => { cells.push(clean(field)); field = ''; afterQuote = false; };
    const endRow = () => {
      endField();
      if (cells.some(Boolean)) {
        if (![2, 3].includes(cells.length) || (rows.length && cells.length !== rows[0].cells.length)) throw new Error(`Ligne ${startLine} : deux colonnes (prénom, nom) ou trois (avec email en dernière colonne) sont attendues, identiques sur chaque ligne.`);
        rows.push({ cells, line: startLine });
        if (rows.length > 10001) throw new Error('La liste est limitée à 10 000 étudiants.');
      }
      cells = [];
    };
    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuote) {
        if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else { inQuote = false; afterQuote = true; } }
        else { field += ch; if (ch === '\n') line++; }
      } else if (ch === delimiter) endField();
      else if (ch === '\r' || ch === '\n') { endRow(); if (ch === '\r' && text[i + 1] === '\n') i++; line++; startLine = line; }
      else if (ch === '"' && !field.trim() && !afterQuote) { field = ''; inQuote = true; }
      else if (afterQuote) { if (!/\s/.test(ch)) throw new Error(`Ligne ${line} : caractère inattendu après un guillemet.`); }
      else field += ch;
      if (field.length > 2000) throw new Error(`Ligne ${line} : champ trop long.`);
    }
    if (inQuote) throw new Error('Un champ entre guillemets n’est pas terminé.');
    if (field || cells.length || afterQuote) endRow();
    if (!rows.length) throw new Error('La liste CSV est vide.');
    const headers = rows[0].cells.map(normalize);
    const first = new Set(['prenom', 'prenoms', 'first name', 'firstname', 'given name', 'given names']);
    const last = new Set(['nom', 'noms', 'nom de famille', 'last name', 'lastname', 'surname', 'family name']);
    const hasHeader = ((first.has(headers[0]) && last.has(headers[1])) || (last.has(headers[0]) && first.has(headers[1]))) && (headers.length === 2 || ['email', 'e mail', 'mail', 'courriel', 'adresse email', 'adresse e mail'].includes(headers[2]));
    return { rows, delimiter, hasHeader, firstColumn: hasHeader && last.has(headers[0]) ? 'last' : 'first' };
  }
  function rosterFromCSV(parsed, hasHeader, firstColumn) {
    const rows = parsed.rows.slice(hasHeader ? 1 : 0);
    if (!rows.length) throw new Error('Aucun étudiant après la ligne d’en-tête.');
    if (rows.length > 10000) throw new Error('La liste est limitée à 10 000 étudiants.');
    return rows.map(row => {
      const person = { id: uid(), firstName: row.cells[firstColumn === 'first' ? 0 : 1], lastName: row.cells[firstColumn === 'first' ? 1 : 0], line: row.line };
      if (!named(person) || person.firstName.length > 200 || person.lastName.length > 200) throw new Error(`Ligne ${row.line} : nom ou prénom invalide.`);
      try { person.email = email(row.cells[2]); } catch { throw new Error(`Ligne ${row.line} : adresse email invalide.`); }
      return person;
    });
  }
  function validateRoster(value) {
    if (value == null) return [];
    if (!Array.isArray(value) || value.length > 10000) throw new Error('Liste d’étudiants invalide.');
    const ids = new Set();
    return value.map(p => {
      if (!p || typeof p.firstName !== 'string' || typeof p.lastName !== 'string' || p.firstName.length > 200 || p.lastName.length > 200 || !named(p) || typeof p.id !== 'string' || !p.id || p.id.length > 200 || ids.has(p.id)) throw new Error('Nom, prénom ou identifiant invalide dans la liste.');
      ids.add(p.id);
      return { id: uid(), firstName: clean(p.firstName), lastName: clean(p.lastName), email: email(p.email), line: Number.isSafeInteger(p.line) && p.line > 0 ? p.line : null };
    });
  }
  function similarity(a, b) {
    if (a === b) return a ? 1 : 0;
    if (!a || !b) return 0;
    if (Math.abs(a.length - b.length) > Math.max(a.length, b.length) / 2) return 0;
    const previous = Array.from({ length: b.length + 1 }, (_, i) => i); let older = previous.slice();
    for (let i = 1; i <= a.length; i++) {
      const current = [i];
      for (let j = 1; j <= b.length; j++) {
        current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) current[j] = Math.min(current[j], older[j - 2] + 1);
      }
      older = previous.slice(); previous.splice(0, previous.length, ...current);
    }
    return 1 - previous[b.length] / Math.max(a.length, b.length);
  }
  function match(read, roster) {
    const empty = { person: null, reliable: false, ambiguous: false, reason: 'unread', candidates: [] };
    if (!read) return empty;
    if (!roster.length) {
      const person = named(read) ? { firstName: read.firstName, lastName: read.lastName, id: null } : null;
      return { ...empty, person, reliable: !!(person && read.legible && person.firstName && person.lastName), reason: read.legible ? 'without-list' : 'unreadable' };
    }
    const first = normalize(read.firstName), last = normalize(read.lastName);
    const raw = tokens(read.rawText.replace(/^\s*(?:pr[eé]nom\s*(?:et\s*)?nom|nom\s*(?:et\s*)?pr[eé]nom|pr[eé]nom|nom)\s*[:：]\s*/i, ''));
    const full = tokens(`${read.firstName} ${read.lastName}`);
    const candidates = roster.map(person => {
      const f = normalize(person.firstName), l = normalize(person.lastName), key = nameKey(person);
      let score = 0;
      if (key && (key === full || key === raw)) score = 1;
      else {
        if (first && last) score = Math.max(.45 * similarity(first, f) + .55 * similarity(last, l), .45 * similarity(last, f) + .55 * similarity(first, l));
        if (full.split(' ').length >= 2) score = Math.max(score, similarity(full, key));
        if (raw.split(' ').length >= 2) score = Math.max(score, similarity(raw, key));
      }
      return { person, score };
    }).sort((a, b) => b.score - a.score || a.person.lastName.localeCompare(b.person.lastName, 'fr'));
    const top = candidates[0], second = candidates[1];
    const exact = top?.score === 1, tie = second && Math.abs(top.score - second.score) < .000001;
    const reliable = !!(read.legible && top && !tie && ((exact && second?.score !== 1) || (top.score >= .88 && top.score - (second?.score || 0) >= .09)));
    return { person: top?.score >= .55 ? top.person : null, reliable, ambiguous: !!(top && top.score >= .55 && !reliable), reason: !read.legible ? 'unreadable' : reliable ? exact ? 'exact' : 'approximate' : top?.score >= .55 ? 'ambiguous' : 'unlisted', candidates: candidates.slice(0, 5), score: top?.score || 0 };
  }
  function context(exam, batch, copy) {
    const zone = exam.nameRegion;
    if (!zone) return { error: 'Définissez la zone Prénom Nom dans Configuration.' };
    const sourcePage = copy.pages[zone.page - 1];
    if (!sourcePage) return { error: 'La page contenant l’identité manque dans cette copie.' };
    const adjustment = batch.adjustments[sourcePage] || BatchCore.defaultAdjustment();
    const region = BatchCore.effectiveRegions(exam, zone.page, adjustment).find(r => r.id === 'name')?.region;
    if (!region || BatchCore.outside(region)) return { error: 'La zone Prénom Nom dépasse de cette page. Ajustez-la dans Copies.' };
    const round = n => Math.round(n * 1000000) / 1000000;
    const sourceKey = JSON.stringify([batch.hash, copy.pages, sourcePage, adjustment.rotation, round(adjustment.angle), [region.x, region.y, region.w, region.h].map(round)]);
    return { sourceKey, sourcePage, adjustment, region };
  }
  const readyBatch = (batch, exam) => !!batch.reviewedAt && batch.layoutKey === BatchCore.layoutKey(exam) && !batch.groupingDraft && BatchCore.reviewIssues(batch, exam).length === 0;
  function assignmentFresh(identity, ctx, roster) {
    const a = identity?.assignment;
    return !!(a && !ctx.error && a.sourceKey === ctx.sourceKey && (!roster.length || !a.studentId || roster.some(p => p.id === a.studentId)));
  }
  function duplicates(items) {
    const groups = new Map(), result = new Map();
    for (const item of items) {
      const person = item.copy.identity?.assignment || (item.proposal.reliable ? item.proposal.person : null);
      if (!person || !named(person)) continue;
      const key = nameKey(person); if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push({ item, studentId: person.studentId || person.id || null });
    }
    for (const group of groups.values()) for (let i = 0; i < group.length; i++) for (let j = i + 1; j < group.length; j++) {
      const a = group[i], b = group[j];
      if (a.studentId && b.studentId && a.studentId !== b.studentId) continue;
      if (!result.has(a.item.copy.id)) result.set(a.item.copy.id, []); if (!result.has(b.item.copy.id)) result.set(b.item.copy.id, []);
      result.get(a.item.copy.id).push(b.item.number); result.get(b.item.copy.id).push(a.item.number);
    }
    return result;
  }
  function validateIdentity(value, studentMap = {}) {
    if (value == null) return null;
    if (value.version !== 1) throw new Error('Format d’identité inconnu.');
    const result = { version: 1 };
    const str = (v, max) => { if (typeof v !== 'string' || v.length > max) throw new Error('Données d’identité invalides.'); return v; };
    if (value.read) {
      const r = value.read;
      if (typeof r.legible !== 'boolean') throw new Error('Lecture d’identité invalide.');
      if (r.engine != null && !['paddle', 'gpt'].includes(r.engine)) throw new Error('Moteur de reconnaissance inconnu.');
      result.read = { firstName: str(r.firstName, 200), lastName: str(r.lastName, 200), rawText: str(r.rawText, 1200), legible: r.legible, sourceKey: str(r.sourceKey, 16000), model: str(r.model, 150), at: str(r.at, 100), engine: r.engine || 'gpt' };
    }
    if (value.assignment) {
      const a = value.assignment;
      if (!['manual', 'proposal', 'validated'].includes(a.by) || !named(a) || (a.studentId != null && typeof a.studentId !== 'string')) throw new Error('Attribution invalide.');
      result.assignment = { firstName: clean(str(a.firstName, 200)), lastName: clean(str(a.lastName, 200)), studentId: a.studentId ? Object.hasOwn(studentMap, a.studentId) ? studentMap[a.studentId] : str(a.studentId, 200) : null, sourceKey: str(a.sourceKey, 16000), by: a.by, at: str(a.at, 100) };
    }
    if (value.error) result.error = { message: str(value.error.message, 1000), sourceKey: str(value.error.sourceKey, 16000), at: str(value.error.at, 100) };
    return result;
  }
  window.IdentityCore = { clean, normalize, nameKey, named, teacherDecision, email, parseCSV, rosterFromCSV, validateRoster, match, context, readyBatch, assignmentFresh, duplicates, validateIdentity };
})();
