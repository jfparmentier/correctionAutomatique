/* Local ZIP and XLSX export. All spreadsheet values are explicit text cells. */
(() => {
  'use strict';
  const MAX_BYTES = 512 * 1024 * 1024, encoder = new TextEncoder();
  const check = signal => { if (signal?.aborted) throw new DOMException('Export annulé.', 'AbortError'); };
  const breathe = async signal => { await new Promise(resolve => setTimeout(resolve, 0)); check(signal); };
  const crcTable = Uint32Array.from({ length: 256 }, (_, value) => {
    for (let i = 0; i < 8; i++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    return value >>> 0;
  });
  // Stored ZIP entries work offline, including for the nested OOXML workbook.
  async function zip(entries, signal, onProgress = () => {}) {
    if (entries.length > 65535) throw new Error('Trop de fichiers pour une archive ZIP (65 535 maximum).');
    const parts = [], directory = []; let offset = 0, directorySize = 0;
    for (const entry of entries) {
      check(signal); onProgress(entry.name);
      const name = encoder.encode(entry.name), data = typeof entry.data === 'string' ? encoder.encode(entry.data) : entry.data;
      if (offset + directorySize + 76 + 2 * name.length + data.length + 22 > MAX_BYTES) throw new Error('L’archive ZIP dépasse la limite de 512 Mo.');
      let crc = 0xffffffff;
      for (let start = 0; start < data.length; start += 1024 * 1024) {
        const end = Math.min(start + 1024 * 1024, data.length);
        for (let i = start; i < end; i++) crc = crcTable[(crc ^ data[i]) & 255] ^ (crc >>> 8);
        await breathe(signal);
      }
      crc = (crc ^ 0xffffffff) >>> 0;
      const local = new Uint8Array(30), l = new DataView(local.buffer);
      l.setUint32(0, 0x04034b50, true); l.setUint16(4, 20, true); l.setUint16(6, 0x0800, true); l.setUint16(12, 0x21, true);
      l.setUint32(14, crc, true); l.setUint32(18, data.length, true); l.setUint32(22, data.length, true); l.setUint16(26, name.length, true);
      const central = new Uint8Array(46), c = new DataView(central.buffer);
      c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x0800, true); c.setUint16(14, 0x21, true);
      c.setUint32(16, crc, true); c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true);
      c.setUint32(38, entry.name.endsWith('/') ? 0x10 : 0, true); c.setUint32(42, offset, true);
      parts.push(local, name, data); directory.push(central, name); offset += local.length + name.length + data.length; directorySize += central.length + name.length;
    }
    const end = new Uint8Array(22), view = new DataView(end.buffer);
    view.setUint32(0, 0x06054b50, true); view.setUint16(8, entries.length, true); view.setUint16(10, entries.length, true);
    view.setUint32(12, directorySize, true); view.setUint32(16, offset, true); check(signal);
    return new Blob([...parts, ...directory, end], { type: 'application/zip' });
  }
  const xml = value => String(value ?? '').replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff]/g, '').replace(/_x[\da-f]{4}_/gi, '_x005F$&').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c]);
  const documentXML = body => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>${body}`;
  async function workbook(rows, signal) {
    const headers = ['Nom', 'Prénom', 'Email', 'FichierPDF', 'StatutEnvoi'], ref = `A1:E${rows.length + 1}`;
    const sheetRows = [headers, ...rows.map(row => [row.lastName, row.firstName, row.email, row.filename, ''])].map((values, i) =>
      `<row r="${i + 1}">${values.map((value, j) => `<c r="${String.fromCharCode(65 + j)}${i + 1}" t="inlineStr"${i === 0 ? ' s="1"' : ''}><is><t xml:space="preserve">${xml(value)}</t></is></c>`).join('')}</row>`).join('');
    const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', rel = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
    return zip([
      { name: '[Content_Types].xml', data: documentXML(`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/><Override PartName="/xl/tables/table1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.table+xml"/></Types>`) },
      { name: '_rels/.rels', data: documentXML(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`) },
      { name: 'xl/workbook.xml', data: documentXML(`<workbook xmlns="${ns}" xmlns:r="${rel}"><sheets><sheet name="Liste_envoi" sheetId="1" r:id="rId1"/></sheets></workbook>`) },
      { name: 'xl/_rels/workbook.xml.rels', data: documentXML(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/></Relationships>`) },
      { name: 'xl/styles.xml', data: documentXML(`<styleSheet xmlns="${ns}"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`) },
      { name: 'xl/worksheets/sheet1.xml', data: documentXML(`<worksheet xmlns="${ns}" xmlns:r="${rel}"><dimension ref="${ref}"/><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols><col min="1" max="2" width="24" customWidth="1"/><col min="3" max="3" width="36" customWidth="1"/><col min="4" max="4" width="64" customWidth="1"/><col min="5" max="5" width="18" customWidth="1"/></cols><sheetData>${sheetRows}</sheetData><tableParts count="1"><tablePart r:id="rId1"/></tableParts></worksheet>`) },
      { name: 'xl/worksheets/_rels/sheet1.xml.rels', data: documentXML(`<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${rel}/table" Target="../tables/table1.xml"/></Relationships>`) },
      { name: 'xl/tables/table1.xml', data: documentXML(`<table xmlns="${ns}" id="1" name="ListeEnvoi" displayName="ListeEnvoi" ref="${ref}" totalsRowShown="0"><autoFilter ref="${ref}"/><tableColumns count="5">${headers.map((header, i) => `<tableColumn id="${i + 1}" name="${xml(header)}"/>`).join('')}</tableColumns><tableStyleInfo name="TableStyleMedium2" showFirstColumn="0" showLastColumn="0" showRowStripes="1" showColumnStripes="0"/></table>`) }
    ], signal);
  }
  const safeName = value => Array.from(String(value || '').normalize('NFC').replace(/[^\p{L}\p{N}_-]/gu, '_')).slice(0, 100).join('');
  async function create(options) {
    const { exam, batches, signal, onProgress = () => {} } = options;
    check(signal);
    const report = await ResultsCore.build(exam, batches);
    if (!report.rows.length) throw new Error('Aucune copie à exporter. Vérifiez le découpage des lots.');
    if (report.rows.length > 65533) throw new Error('Trop de copies pour une archive ZIP (65 533 maximum).');
    const annotated = await AnnotatedPDF.create(options); check(signal);
    onProgress('Préparation des PDF individuels…'); await breathe(signal);
    const source = await PDFLib.PDFDocument.load(annotated.bytes, { updateMetadata: false });
    const offsets = new Map(), roster = new Map((exam.roster || []).map(person => [person.id, person])); let offset = 0, size = 0;
    for (const batch of batches) { offsets.set(batch.id, offset); offset += batch.pageCount; }
    const entries = [{ name: 'copies/', data: new Uint8Array() }], rows = [];
    for (const row of report.rows) {
      onProgress(`Création de la copie ${row.number} / ${report.rows.length}…`); await breathe(signal);
      const person = row.assignedIdentity || row.identity;
      const filename = `${safeName([person?.lastName, person?.firstName].filter(Boolean).join('_')) || 'Sans_identite'}_copie_${row.number}.pdf`;
      if (!row.copy.pages.length || row.copy.pages.some(p => !Number.isInteger(p) || p < 1 || p > row.batch.pageCount)) throw new Error(`Le découpage de la copie ${row.number} est invalide.`);
      const pdf = await PDFLib.PDFDocument.create();
      const pages = await pdf.copyPages(source, row.copy.pages.map(p => offsets.get(row.batch.id) + p - 1));
      for (const page of pages) pdf.addPage(page);
      pdf.setTitle(filename.slice(0, -4)); pdf.setCreator('Copies - export local');
      const bytes = await pdf.save(); check(signal); size += bytes.length;
      if (size > MAX_BYTES) throw new Error('L’archive ZIP dépasse la limite de 512 Mo.');
      entries.push({ name: `copies/${filename}`, data: bytes });
      rows.push({ lastName: person?.lastName || '', firstName: person?.firstName || '', email: roster.get(person?.studentId)?.email || '', filename });
    }
    onProgress('Création de Liste_envoi.xlsx…'); await breathe(signal);
    entries.push({ name: 'Liste_envoi.xlsx', data: new Uint8Array(await (await workbook(rows, signal)).arrayBuffer()) });
    const blob = await zip(entries, signal, name => onProgress(`Assemblage du ZIP · ${name}`));
    return { blob, copyCount: rows.length, incomplete: annotated.incomplete };
  }
  const filename = title => `${safeName(title) || 'examen'}_copies_annotees.zip`;
  window.CopiesExport = { create, filename };
})();
