import type { SectionSkill } from './skill.js'

export const tablesSkill: SectionSkill = {
  id: 'tables',
  section: 'tables',
  title: 'Tables',
  when: 'Read, query and change the team’s tables: rows, columns and saved views; import and export CSV or Excel.',
  scopes: { read: ['documents_read'], change: ['documents_write'] },
  things: [
    'table `table` ← nessie_table_list, nessie_table_create',
    'saved view `viewId` ← nessie_table_describe',
    'import `importId` ← nessie_table_import',
    'document to import `pageId` ← nessie_doc_search',
    'project `projectId` ← nessie_project_list',
  ],
  rules: [
    'Call nessie_table_describe before a query or a write: it gives every column’s key, type and choices.',
    'Removing is the delete runner: delete and deleteWhere in nessie_table_rows_write, and remove_column, '
    + 'delete_table or `emptyUnconvertible` in nessie_table_alter. Every other mode and action uses the write runner.',
    'updateWhere and deleteWhere in nessie_table_rows_write need `expectedCount` from a count made first.',
    'Removed rows, columns and tables are kept for 30 days; the restore mode and actions bring them back.',
    'A table with no project is seen and changed by everyone in the team.',
  ],
  elsewhere: [
    { section: 'spreadsheets', for: 'Spreadsheet documents' },
    { section: 'documents', for: 'Files and spaces to import from' },
    { section: 'projects', for: 'Projects' },
  ],
  toolSetHash: 'a4c11d8d3c0236f3',
}
