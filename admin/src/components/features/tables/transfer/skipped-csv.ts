import type { TableImportSkippedRow } from '@nessie/schemas'

// The skipped rows as a CSV the browser builds from the import's own list:
// the row's number in the file, the column, the value and why it was left out.
// docs/plans/2026-11-17-team-databases/build.md → "What the IO tranche handed on"

/** One CSV field: quoted when it holds a comma, a quote or a line break; a leading formula sign is defused. */
export const csvField = (value: string): string => {
  const safe = /^[=+\-@\t\r]/.test(value) ? `'${value}` : value
  return /[",\r\n]/.test(safe) ? `"${safe.replaceAll('"', '""')}"` : safe
}

export type SkippedCsvWords = {
  headings: { row: string; column: string; value: string; reason: string }
  reason: (row: TableImportSkippedRow) => string
  /** The column as the table names it; the row's own key when absent. */
  column?: (row: TableImportSkippedRow) => string
}

export const skippedRowsCsv = (rows: readonly TableImportSkippedRow[], words: SkippedCsvWords): string => {
  const { headings } = words
  const lines = [[headings.row, headings.column, headings.value, headings.reason]]
  for (const row of rows) {
    lines.push([String(row.row), words.column?.(row) ?? row.column ?? '', row.value ?? '', words.reason(row)])
  }
  // A byte-order mark so Excel reads the file as UTF-8.
  return `﻿${lines.map((line) => line.map(csvField).join(',')).join('\r\n')}\r\n`
}

/** "Venues master — skipped rows.csv", from the source's name. */
export const skippedRowsFileName = (sourceName: string, suffix: string): string =>
  `${sourceName.replace(/\.(csv|tsv|xlsx)$/i, '').trim() || 'import'} ${suffix}.csv`
