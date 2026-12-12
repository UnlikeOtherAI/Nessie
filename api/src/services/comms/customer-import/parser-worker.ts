/** Plain JavaScript runs in a capped worker in both compiled and tsx API runtimes. */
export const customerImportParserWorker = String.raw`
const { parentPort, workerData } = require('node:worker_threads');
const XLSX = require(workerData.modulePath);
const { SaxesParser } = require(workerData.xmlModulePath);
const { posix } = require('node:path');
const { inflateRawSync } = require('node:zlib');
const limits = workerData.limits;
const fail = (code, message) => { throw Object.assign(new Error(message), { code, importRefusal: true }); };
try {
  let bytes = Buffer.from(workerData.bytes);
  let extension = workerData.extension;
  const archiveXml = new Map(), archiveTables = [];
  const checkExtras = (start, length, boundary) => {
    const end = start + length;
    if (end > boundary) fail('INVALID_ARCHIVE', 'Workbook archive metadata is inconsistent.');
    while (start < end) {
      if (start + 4 > end) fail('INVALID_ARCHIVE', 'Workbook archive metadata is incomplete.');
      const type = bytes.readUInt16LE(start), size = bytes.readUInt16LE(start + 2);
      if (type === 1) fail('ARCHIVE_LIMIT', 'ZIP64 spreadsheets are unsupported.');
      start += 4 + size;
      if (start > end) fail('INVALID_ARCHIVE', 'Workbook archive metadata is invalid.');
    }
  };
  if (bytes.length > limits.bytes) fail('INPUT_TOO_LARGE', 'The spreadsheet exceeds the 8 MiB input limit.');
  if (bytes.length >= 4 && bytes.readUInt32LE(0) === 0x04034b50) {
    let end = bytes.length - 22;
    const first = Math.max(0, bytes.length - 65557);
    while (end >= first && bytes.readUInt32LE(end) !== 0x06054b50) end--;
    if (end < first) fail('INVALID_ARCHIVE', 'The workbook archive is incomplete.');
    if (bytes.lastIndexOf(Buffer.from('504b0506', 'hex')) !== end
      || bytes.readUInt16LE(end + 8) !== bytes.readUInt16LE(end + 10))
      fail('INVALID_ARCHIVE', 'The workbook archive directory is ambiguous.');
    if (bytes.readUInt16LE(end + 4) !== 0 || bytes.readUInt16LE(end + 6) !== 0)
      fail('INVALID_ARCHIVE', 'Split workbook archives are unsupported.');
    const count = bytes.readUInt16LE(end + 10), size = bytes.readUInt32LE(end + 12);
    const offset = bytes.readUInt32LE(end + 16);
    if (count === 65535 || count > 2000 || size > 1024 * 1024 || offset + size !== end)
      fail('ARCHIVE_LIMIT', 'The workbook archive directory exceeds the supported limits.');
    let cursor = offset, expanded = 0;
    const entryNames = new Set();
    for (let index = 0; index < count; index++) {
      if (cursor + 46 > end || bytes.readUInt32LE(cursor) !== 0x02014b50)
        fail('INVALID_ARCHIVE', 'The workbook archive directory is invalid.');
      if (bytes.readUInt16LE(cursor + 8) & 0x2041) fail('ENCRYPTED_SOURCE', 'Encrypted spreadsheets are unsupported.');
      const entrySize = bytes.readUInt32LE(cursor + 24);
      if (entrySize === 0xffffffff) fail('ARCHIVE_LIMIT', 'ZIP64 spreadsheets are unsupported.');
      const compressedSize = bytes.readUInt32LE(cursor + 20);
      const localOffset = bytes.readUInt32LE(cursor + 42);
      const flags = bytes.readUInt16LE(cursor + 8), method = bytes.readUInt16LE(cursor + 10);
      if (localOffset + 30 > offset || bytes.readUInt32LE(localOffset) !== 0x04034b50
        || bytes.readUInt16LE(localOffset + 6) !== flags || bytes.readUInt16LE(localOffset + 8) !== method)
        fail('INVALID_ARCHIVE', 'The workbook archive entry metadata is inconsistent.');
      const dataOffset = localOffset + 30 + bytes.readUInt16LE(localOffset + 26) + bytes.readUInt16LE(localOffset + 28);
      const centralNameLength = bytes.readUInt16LE(cursor + 28), localNameLength = bytes.readUInt16LE(localOffset + 26);
      const centralName = bytes.subarray(cursor + 46, cursor + 46 + centralNameLength);
      if (!centralName.equals(bytes.subarray(localOffset + 30, localOffset + 30 + localNameLength)))
        fail('INVALID_ARCHIVE', 'The workbook archive entry names are inconsistent.');
      checkExtras(cursor + 46 + centralNameLength, bytes.readUInt16LE(cursor + 30), end);
      checkExtras(localOffset + 30 + localNameLength, bytes.readUInt16LE(localOffset + 28), offset);
      if ((flags & 8) && ((bytes.readUInt32LE(localOffset + 18) !== 0
        && bytes.readUInt32LE(localOffset + 18) !== compressedSize) || (bytes.readUInt32LE(localOffset + 22) !== 0
        && bytes.readUInt32LE(localOffset + 22) !== entrySize)))
        fail('INVALID_ARCHIVE', 'The workbook archive descriptor sizes are inconsistent.');
      if (dataOffset + compressedSize > offset || (! (flags & 8)
        && (bytes.readUInt32LE(localOffset + 18) !== compressedSize || bytes.readUInt32LE(localOffset + 22) !== entrySize)))
        fail('INVALID_ARCHIVE', 'The workbook archive entry sizes are inconsistent.');
      if (expanded + entrySize > limits.expandedBytes) fail('ARCHIVE_LIMIT', 'The workbook exceeds the 32 MiB expanded limit.');
      const compressed = bytes.subarray(dataOffset, dataOffset + compressedSize);
      let inflated;
      try {
        inflated = method === 0 ? compressed : method === 8
          ? inflateRawSync(compressed, { maxOutputLength: Math.max(1, limits.expandedBytes - expanded) }) : null;
      } catch { fail('ARCHIVE_LIMIT', 'The workbook archive is invalid or exceeds the measured expansion limit.'); }
      if (!inflated || inflated.length !== entrySize) fail('INVALID_ARCHIVE', 'The workbook archive declares an incorrect expanded size.');
      expanded += inflated.length;
      const name = centralName.toString('utf8');
      if (entryNames.has(name)) fail('INVALID_ARCHIVE', 'The workbook archive contains ambiguous duplicate entry names.');
      entryNames.add(name);
      if (name.endsWith('.xml') || name.endsWith('.rels')) archiveXml.set(name, inflated);
      if (extension === 'zip' && name.toLowerCase().endsWith('.csv') && !posix.basename(name).startsWith('.'))
        archiveTables.push({ name: posix.basename(name).toLowerCase(), bytes: inflated });
      cursor += 46 + bytes.readUInt16LE(cursor + 28) + bytes.readUInt16LE(cursor + 30) + bytes.readUInt16LE(cursor + 32);
    }
    if (cursor !== end) fail('INVALID_ARCHIVE', 'The workbook archive directory is inconsistent.');
  } else if (['xlsx','xlsm','xlsb','ods','zip'].includes(extension)) {
    fail('INVALID_SOURCE', 'The selected file is not a supported spreadsheet archive.');
  }
  // An export a service hands out as an archive of CSV tables (LinkedIn's):
  // the connections table when the archive names one, else the only table in it.
  if (extension === 'zip') {
    const named = archiveTables.filter(table => table.name === 'connections.csv');
    const table = named.length === 1 ? named[0] : archiveTables.length === 1 ? archiveTables[0] : null;
    if (!table) fail('ARCHIVE_TABLE', 'The archive does not hold one CSV table. Choose the CSV file itself.');
    if (!table.bytes.length) fail('EMPTY_SOURCE', 'The spreadsheet has no table.');
    if (table.bytes.length > limits.bytes) fail('INPUT_TOO_LARGE', 'The table in the archive exceeds the 8 MiB input limit.');
    bytes = Buffer.from(table.bytes); extension = 'csv';
  }
  if (extension === 'xls') {
    const cfb = bytes.length >= 512 && bytes.subarray(0, 8).equals(Buffer.from('d0cf11e0a1b11ae1', 'hex'));
    const biff = bytes.length >= 4 && [0x0009, 0x0209, 0x0409, 0x0809].includes(bytes.readUInt16LE(0));
    if (!cfb && !biff) fail('INVALID_SOURCE', 'The selected file is not an Excel binary workbook.');
    if (cfb) {
      const shift = bytes.readUInt16LE(30), sectors = Math.floor(bytes.length / (2 ** shift));
      if (![9, 12].includes(shift) || bytes.readUInt32LE(44) > sectors
        || bytes.readUInt32LE(64) > sectors || bytes.readUInt32LE(72) > sectors)
        fail('INVALID_SOURCE', 'The Excel binary container declares invalid sector counts.');
    }
  }
  const delimited = ['csv', 'tsv', 'txt'].includes(extension);
  let separator = '\t';
  let content = bytes;
  if (delimited) {
    const encoding = bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0xfe ? 'utf-16le'
      : bytes.length >= 2 && bytes[0] === 0xfe && bytes[1] === 0xff ? 'utf-16be' : 'utf-8';
    try { content = new TextDecoder(encoding, { fatal: true }).decode(bytes); }
    catch { fail('INVALID_ENCODING', 'Use UTF-8 or BOM-declared UTF-16 text.'); }
    if (content.includes('\u0000')) fail('INVALID_ENCODING', 'Use UTF-8 or BOM-declared UTF-16 text.');
    // Validate quoted literal text before the permissive workbook reader. This
    // checks serialization syntax, not column meaning or natural-language intent.
    if (extension === 'csv') {
      const candidates = [',', ';', '\t'], counts = [];
      let current = [0, 0, 0], inQuotes = false, fieldStart = true;
      for (let i = 0; i < content.length && counts.length < 20; i++) {
        const ch = content[i];
        if (inQuotes) {
          if (ch === '"') { if (content[i + 1] === '"') i++; else inQuotes = false; }
        } else if (ch === '"' && fieldStart) { inQuotes = true; fieldStart = false; }
        else if (ch === '\r' || ch === '\n') {
          if (ch === '\r' && content[i + 1] === '\n') i++;
          counts.push(current); current = [0, 0, 0]; fieldStart = true;
        } else {
          const candidate = candidates.indexOf(ch);
          if (candidate >= 0) current[candidate]++;
          fieldStart = candidate >= 0;
        }
      }
      counts.push(current);
      const scores = candidates.map((_, index) => {
        const frequencies = new Map();
        for (const record of counts) if (record[index] > 0)
          frequencies.set(record[index], (frequencies.get(record[index]) || 0) + 1);
        return Math.max(0, ...frequencies.values());
      });
      const best = Math.max(...scores), matches = scores.flatMap((score, index) => score === best ? [index] : []);
      if (best > 0 && matches.length !== 1)
        fail('INVALID_DELIMITED_SOURCE', 'CSV delimiters are ambiguous. Export an unambiguous comma, semicolon or tab table.');
      separator = best > 0 ? candidates[matches[0]] : ',';
    }
    let quoted = false, closed = false, fieldStart = true, row = 1, columns = 1;
    for (let i = 0; i < content.length; i++) {
      const ch = content[i];
      if (quoted) {
        if (ch === '"') { if (content[i + 1] === '"') i++; else { quoted = false; closed = true; } }
        continue;
      }
      if (ch === separator) {
        fieldStart = true; closed = false; columns++;
      } else if (ch === '\r' || ch === '\n') {
        if (ch === '\r' && content[i + 1] === '\n') i++;
        row++; columns = 1; fieldStart = true; closed = false;
      } else if (ch === '"' && fieldStart) { quoted = true; fieldStart = false; }
      else {
        if (closed) fail('INVALID_DELIMITED_SOURCE', 'A quoted text cell has invalid trailing characters.');
        fieldStart = false;
      }
      if (row > limits.rows + 1 || columns > limits.columns)
        fail('TABLE_LIMIT', 'The workbook exceeds 10,000 rows or 100 columns.');
    }
    if (quoted) fail('INVALID_DELIMITED_SOURCE', 'A quoted text cell is unterminated.');
  }
  const readOptions = {
    type: delimited ? 'string' : 'buffer', raw: true, cellDates: true, UTC: true,
    cellNF: true, cellHTML: false, cellText: false, cellStyles: false, bookVBA: false,
    bookDeps: false, bookFiles: false, dense: false, WTF: true,
    ...(delimited ? { FS: separator } : {}),
  };
  const workbook = XLSX.read(content, { ...readOptions, cellFormula: true, sheetStubs: true });
  if (!workbook.SheetNames.length || workbook.SheetNames.length > limits.sheets)
    fail('SHEET_LIMIT', 'Choose a workbook with between 1 and 20 worksheets.');
  // SheetJS synthesizes a zero for formula-only cells. A formula-disabled read
  // distinguishes that placeholder from a genuine saved cached zero, including
  // shared/array formulas. Both reads stay in this worker's time/heap budgets.
  const hasFormulas = workbook.SheetNames.some(name => Object.values(workbook.Sheets[name] || {})
    .some(cell => cell && typeof cell === 'object' && (cell.f || cell.F)));
  const cached = hasFormulas ? XLSX.read(content, { ...readOptions, cellFormula: false, sheetStubs: false }) : null;
  const emptyFormulaCaches = new Map();
  const spreadsheetNamespaces = new Set([
    'http://schemas.openxmlformats.org/spreadsheetml/2006/main',
    'http://purl.oclc.org/ooxml/spreadsheetml/main',
    'http://schemas.microsoft.com/office/excel/2006/main',
    'http://schemas.microsoft.com/office/excel/2006/2',
  ]);
  const xmlEvents = (xml, onOpen, onClose, onText) => {
    const parser = new SaxesParser({ xmlns: true });
    parser.on('doctype', () => fail('INVALID_SOURCE', 'Workbook XML document types are unsupported.'));
    parser.on('error', () => fail('INVALID_SOURCE', 'Workbook XML is malformed.'));
    if (onText) parser.on('text', onText);
    parser.on('opentag', onOpen); if (onClose) parser.on('closetag', onClose);
    const encoding = xml[0] === 0xff && xml[1] === 0xfe ? 'utf-16le'
      : xml[0] === 0xfe && xml[1] === 0xff ? 'utf-16be' : 'utf-8';
    parser.write(new TextDecoder(encoding, { fatal: true }).decode(xml)).close();
  };
  const worksheetXml = name => {
      const metadata = workbook.Workbook?.Sheets?.find(sheet => sheet.name === name);
      const relationships = archiveXml.get('xl/_rels/workbook.xml.rels');
      let target;
      if (relationships && metadata?.id) xmlEvents(relationships, tag => {
        if (tag.local === 'Relationship' && tag.uri === 'http://schemas.openxmlformats.org/package/2006/relationships'
          && tag.attributes.Id?.value === metadata.id
          && tag.attributes.TargetMode?.value !== 'External') target = tag.attributes.Target?.value;
      });
      const path = typeof target === 'string' ? posix.normalize(target.startsWith('/') ? target.slice(1) : 'xl/' + target) : null;
      return path ? archiveXml.get(path) : null;
  };
  const hasSavedEmptyCache = (name, address) => {
    if (!emptyFormulaCaches.has(name)) {
      const present = new Set(), xml = worksheetXml(name);
      if (xml) {
        const needed = new Set(Object.entries(workbook.Sheets[name]).flatMap(([key, cell]) =>
          cell && typeof cell === 'object' && (cell.f || cell.F) && cell.v === '' ? [key] : []));
        let cell = null; const stack = [];
        xmlEvents(xml, tag => {
          if (tag.local === 'c' && spreadsheetNamespaces.has(tag.uri)) cell = tag.attributes.r?.value ?? null;
          if (tag.local === 'v' && spreadsheetNamespaces.has(tag.uri)
            && stack.at(-1)?.local === 'c' && stack.at(-1)?.uri === tag.uri && cell && needed.has(cell)) present.add(cell);
          stack.push({ local: tag.local, uri: tag.uri });
        }, tag => { stack.pop(); if (tag.local === 'c' && spreadsheetNamespaces.has(tag.uri)) cell = null; });
      }
      emptyFormulaCaches.set(name, present);
    }
    return emptyFormulaCaches.get(name).has(address);
  };
  const sheets = workbook.SheetNames.map(name => {
    const sheet = workbook.Sheets[name];
    if (!sheet) fail('INVALID_SOURCE', 'A worksheet could not be read.');
    // Payroll must use the saved decimal literal before SheetJS converts it to binary64.
    const literals = new Map();
    if (workerData.exactXlsxValues) {
      const xml = worksheetXml(name);
      if (!xml) fail('INVALID_SOURCE', 'The worksheet XML is missing.');
      let address, reading = false;
      xmlEvents(xml, tag => {
        if (!spreadsheetNamespaces.has(tag.uri)) return;
        if (tag.local === 'c') address = tag.attributes.r?.value;
        if (tag.local === 'v' && address) { reading = true; literals.set(address, ''); }
      }, tag => {
        if (tag.local === 'v') reading = false;
        if (tag.local === 'c') address = null;
      }, text => { if (reading) literals.set(address, literals.get(address) + text); });
    }
    let lastRow = -1, lastColumn = -1;
    for (const address of Object.keys(sheet)) {
      if (address.startsWith('!')) continue;
      const point = XLSX.utils.decode_cell(address);
      lastRow = Math.max(lastRow, point.r); lastColumn = Math.max(lastColumn, point.c);
    }
    if (sheet['!ref']) {
      const range = XLSX.utils.decode_range(sheet['!ref']);
      lastRow = Math.max(lastRow, range.e.r); lastColumn = Math.max(lastColumn, range.e.c);
    }
    if (lastRow >= limits.rows || lastColumn >= limits.columns)
      fail('TABLE_LIMIT', 'The workbook exceeds 10,000 rows or 100 columns.');
    const rows = [];
    for (let r = 0; r <= lastRow; r++) {
      const values = [], issues = [];
      for (let c = 0; c <= lastColumn; c++) {
        const cell = sheet[XLSX.utils.encode_cell({ r, c })];
        let value = cell?.v ?? null;
        const saved = cached?.Sheets[name]?.[XLSX.utils.encode_cell({ r, c })];
        if ((cell?.f || cell?.F) && (saved?.v === undefined || saved.v === null || saved.t === 'z'
          || (saved.v === '' && !hasSavedEmptyCache(name, XLSX.utils.encode_cell({ r, c }))))) {
          issues.push({ column: c, code: 'UNCACHED_FORMULA' }); value = null;
        } else if (cell?.t === 'e') {
          issues.push({ column: c, code: 'CELL_ERROR' }); value = null;
        } else if (value instanceof Date) {
          if (!Number.isFinite(value.getTime())) fail('INVALID_SOURCE', 'A worksheet has an invalid date.');
          value = value.toISOString();
        } else if (!['string', 'number', 'boolean'].includes(typeof value) && value !== null) {
          fail('INVALID_SOURCE', 'A worksheet has an unsupported cell value.');
        }
        if (typeof value === 'number' && !Number.isFinite(value)) fail('INVALID_SOURCE', 'A worksheet has an invalid number.');
        if (typeof value === 'string' && value.length > limits.cellCharacters)
          fail('CELL_LIMIT', 'A worksheet cell exceeds the 4,000 character limit.');
        if (workerData.exactXlsxValues && cell) {
          if (cell.f || cell.F) fail('INVALID_SOURCE', 'Save formulas as values before importing.');
          if (cell.t === 'n') {
            value = literals.get(XLSX.utils.encode_cell({ r, c }));
            if (typeof value !== 'string') fail('INVALID_SOURCE', 'Missing saved numeric value.');
          }
        }
        values.push(value);
      }
      rows.push({ ordinal: r + 1, values, issues });
    }
    return { name, rows, columns: Math.max(0, lastColumn + 1) };
  });
  if (!sheets.some(sheet => sheet.columns > 0 && sheet.rows.length > 0)) fail('EMPTY_SOURCE', 'The spreadsheet has no table.');
  if (Buffer.byteLength(JSON.stringify(sheets)) > limits.expandedBytes)
    fail('TABLE_LIMIT', 'The parsed workbook exceeds the 32 MiB staging limit.');
  parentPort.postMessage({ ok: true, sheets });
} catch (error) {
  parentPort.postMessage({ ok: false, code: error.importRefusal ? error.code : 'INVALID_SOURCE',
    message: error.importRefusal ? error.message : 'The file is malformed, encrypted or unsupported.' });
}
`
