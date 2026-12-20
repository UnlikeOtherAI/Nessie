import type { SectionSkill } from './skill.js'

export const spreadsheetsSkill: SectionSkill = {
  id: 'spreadsheets',
  section: 'spreadsheets',
  title: 'Spreadsheets',
  when: 'Inspect sheets, read/write ranges and formulas, search cells, and manage sheets, rows, columns and formatting.',
  scopes: { read: ['documents_read'], change: ['documents_write'] },
  things: [
    { kind: 'document', text: '`pageId` ← nessie_doc_search, nessie_doc_list, nessie_doc_create' },
    'sheet name `sheet` and used range ← nessie_sheet_describe',
    'A1 range `range` ← nessie_sheet_describe, nessie_sheet_find',
  ],
  rules: [
    'Start with nessie_sheet_describe to read sheet names, dimensions and used ranges before reading or writing cells.',
    'nessie_sheet_write_range writes literal values or formulas; pass a caller-generated `requestId` for safe retries.',
    'Use nessie_sheet_structure for row, column, freeze, sort and clear operations, nessie_sheet_tabs for sheet tabs, and nessie_sheet_format_range for cell formatting.',
    'Export a spreadsheet snapshot with nessie_sheet_export when a person needs a downloadable file.',
  ],
  elsewhere: [
    { section: 'documents', for: 'Finding spreadsheet pages in spaces (nessie_doc_search)' },
    { section: 'tables', for: 'Structured team tables and CSV/Excel imports' },
  ],
  toolSetHash: '2b2423d7a9bd8a26',
}
