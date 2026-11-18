import { TableImportProposalSchema, type TableImportProposal } from '@nessie/schemas'

import type { TeamDataDeps } from '../types.js'
import { scanSource, tooManyRows } from './scan.js'
import { sourceSummary, type TableImportSource } from './source.js'
import { proposeColumn } from './suggest.js'

// Preview: read the heading row and up to 200 rows, and propose a name, a
// key and a type for each column. A file without a heading row proposes
// Column 1, Column 2 and so on, by place. It stores nothing and creates no database:
// looking at a file is not using Tables.
// docs/plans/2026-11-17-team-databases/data-and-queries.md → "Import"

/**
 * The proposal for a file: its columns with suggested types, the reason for
 * each and three of its values, how many rows it holds, and a workbook's
 * sheets. A file past a table's row limit is refused with its row count.
 */
export const previewImport = async (
  deps: Pick<TeamDataDeps, 'teamData'>, source: TableImportSource,
  options: { sheet?: string; firstRowIsHeadings?: boolean } = {},
): Promise<TableImportProposal> => {
  const { limits } = deps.teamData.settings
  const scan = await scanSource(source, options.sheet, limits,
    options.firstRowIsHeadings === undefined ? {} : { firstRowIsHeadings: options.firstRowIsHeadings })
  if (scan.rowCount > limits.maxRows) throw tooManyRows(scan.rowCount, limits.maxRows)
  const taken = new Set<string>()
  const columns = scan.headings.map((heading, index) =>
    proposeColumn(heading, index, scan.sample.map((row) => row[index] ?? null), taken))
  return TableImportProposalSchema.parse({
    source: sourceSummary(source.reference),
    sheets: scan.sheets.slice(0, 200).map((sheet) => sheet.slice(0, 200)),
    sheet: scan.sheet,
    columns,
    rowCount: scan.rowCount,
    firstRowIsHeadings: scan.firstRowIsHeadings,
  })
}
