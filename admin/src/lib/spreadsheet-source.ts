/** File formats the spreadsheet importer can read; legacy XLS remains an ordinary upload. */
export type SpreadsheetSourceVerdict = 'convertible' | 'legacy-xls' | 'no'

export const spreadsheetSourceFor = (filename: string): SpreadsheetSourceVerdict => {
  const ext = filename.split('.').pop()?.toLowerCase()
  if (!filename.includes('.')) return 'no'
  if (ext === 'xlsx' || ext === 'csv' || ext === 'tsv') return 'convertible'
  return ext === 'xls' ? 'legacy-xls' : 'no'
}

export const isSpreadsheetSourceFilename = (filename: string): boolean =>
  spreadsheetSourceFor(filename) === 'convertible'
