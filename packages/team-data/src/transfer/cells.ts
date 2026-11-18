import type { TableCellValue, TableColumn } from '@nessie/schemas'

import type { TableImportCell } from './source.js'

// A file's cell to the value a column takes. This only reshapes what the
// file wrote into the form the row writer checks (`checkCell`); it never
// decides a value is valid. A value it cannot reshape is passed on as written
// and the writer refuses it, naming the column and the rule.

type ImportColumn = Pick<TableColumn, 'kind' | 'options'>

/** A cell as text, the way a person would read it in the file. */
export const cellText = (cell: TableImportCell | undefined): string =>
  cell === null || cell === undefined ? '' : typeof cell === 'string' ? cell : String(cell)

export const isEmptyCell = (cell: TableImportCell | undefined): boolean => cellText(cell).trim() === ''

/** A row with nothing in it, which an import passes over without counting it. */
export const isEmptyRow = (cells: readonly TableImportCell[]): boolean => cells.every(isEmptyCell)

/** The spellings of yes and no a spreadsheet writes; any other text is refused by the writer. */
const YES = new Set(['true', 'yes'])
const NO = new Set(['false', 'no'])

const choiceCode = (column: ImportColumn, text: string): string => {
  const choices = 'choices' in column.options ? column.options.choices : []
  const lower = text.toLowerCase()
  return choices.find((choice) => choice.code === text)?.code
    ?? choices.find((choice) => choice.label.trim().toLowerCase() === lower)?.code
    ?? text
}

/** The value a cell of the file becomes in a column of this kind, before the writer checks it. */
export const importValue = (column: ImportColumn, cell: TableImportCell | undefined): TableCellValue => {
  if (cell === undefined || cell === null) return null
  if (column.kind === 'text') return cellText(cell)
  if (typeof cell === 'string' && cell.trim() === '') return null
  switch (column.kind) {
    case 'integer':
      return typeof cell === 'number' ? cell : cellText(cell).trim()
    case 'decimal':
      return typeof cell === 'number' ? String(cell) : cellText(cell).trim()
    case 'boolean': {
      if (typeof cell === 'boolean') return cell
      const word = cellText(cell).trim().toLowerCase()
      return YES.has(word) ? true : NO.has(word) ? false : cellText(cell)
    }
    case 'date':
    case 'instant':
      return cellText(cell).trim()
    case 'enum':
      return choiceCode(column, cellText(cell).trim())
  }
}
