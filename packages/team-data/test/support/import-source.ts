import { randomUUID } from 'node:crypto'

import type { TableImportCell, TableImportSource, TableImportSourceReference } from '../../src/index.js'

// A source the tests build from rows in memory, the shape a caller's reader
// hands `@nessie/team-data`. `failAfter` makes a reader die part-way through,
// the way a worker does when its process is killed.

export type MemorySheets = Record<string, readonly (readonly TableImportCell[])[]>

export const memorySource = (
  sheets: MemorySheets, options: {
    format?: TableImportSourceReference['format']; name?: string; failAfter?: number; reads?: { count: number }
  } = {},
): TableImportSource => {
  const format = options.format ?? (Object.keys(sheets).length > 1 || !('' in sheets) ? 'xlsx' : 'csv')
  const reference: TableImportSourceReference = {
    kind: 'attachment', id: randomUUID(), name: options.name ?? `rows.${format}`, format,
    attachmentId: randomUUID(), versionId: null,
  }
  return {
    reference,
    sheets: async () => format === 'xlsx' ? Object.keys(sheets) : [],
    rows: (sheet) => (async function* () {
      if (options.reads) options.reads.count += 1
      const rows = sheets[sheet ?? '']
      if (!rows) throw Object.assign(new Error('no such sheet'), { code: 'unreadable_file' })
      for (const [index, row] of rows.entries()) {
        if (options.failAfter !== undefined && index >= options.failAfter) throw new Error('worker killed')
        yield row
      }
    })(),
  }
}

/** A CSV-shaped source: one unnamed sheet. */
export const csvSource = (rows: readonly (readonly TableImportCell[])[], options: { failAfter?: number } = {}) =>
  memorySource({ '': rows }, { format: 'csv', ...options })

/** `count` data rows below a heading row, made by `row(n)` for n from 1. */
export const manyRows = (
  headings: readonly string[], count: number, row: (n: number) => readonly TableImportCell[],
): TableImportCell[][] => [[...headings], ...Array.from({ length: count }, (_, index) => [...row(index + 1)])]
