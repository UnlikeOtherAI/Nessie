import type { TableDetailResponse, TablePredicate, TableQuery } from '@nessie/schemas'
import type { TableBarPopover, TableQueryState } from '../useTableQueryState'

// What the table page hands the parts the grid and query tranches fill. The
// frame owns these shapes; each slot's file is its tranche's to replace.
// docs/plans/2026-11-17-team-databases/build.md → "UI1", "UI2", "UI3"

/** `grid/TableGridSlot.tsx`: the grid, its states, and on a phone the row list. */
export type TableGridSlotProps = {
  detail: TableDetailResponse
  state: TableQueryState
  /** Bumped by the title row's Add row: add a row and put the cursor in its first cell. */
  addRowRequest: number
  /** A phone's "Show as a table": the real grid instead of the list of rows. */
  showAsTable: boolean
  onImportRows: () => void
  /** "See what changed" on the agent line opens History. */
  onOpenHistory: () => void
  /** The bulk bar's Export selected: the query tranche's Export, for these rows. Absent, the button is not shown. */
  onExportRows?: (target: TableExportRowsTarget) => void
}

/**
 * The rows an export names. Export selected: rows ticked by id, or every row a
 * filter and search match, with the count shown. Export these rows beside a
 * question's answer: the rows that query counted, with the count when the
 * answer is one.
 */
export type TableExportRowsTarget =
  | { kind: 'ids'; ids: string[] }
  | { kind: 'where'; where: TablePredicate; search?: string; count: number }
  | { kind: 'query'; query: TableQuery; count: number | null }

/** `query/TableQueryPanelSlot.tsx`: Ask a question, above the grid (a full-height sheet on a phone). */
export type TableQueryPanelSlotProps = {
  detail: TableDetailResponse
  state: TableQueryState
  open: boolean
  onClose: () => void
  /** Export these rows, beside an answer the panel gives. */
  onExportRows?: (target: TableExportRowsTarget) => void
}

/** `query/TableBarPopoverSlot.tsx`: what Filter, Sort, Columns, Summarise and Save as a view open. */
export type TableBarPopoverSlotProps = {
  detail: TableDetailResponse
  state: TableQueryState
  popover: TableBarPopover
  onClose: () => void
}

/** The table's two overlays from its More menu, both the query tranche's. */
export type TableOverlay = 'export' | 'history'

/** `query/TableOverlaysSlot.tsx`: the Export dialog and the History drawer. */
export type TableOverlaysSlotProps = {
  detail: TableDetailResponse
  state: TableQueryState
  overlay: TableOverlay | null
  /** With `overlay: 'export'`: the rows Export selected or Export these rows named; null is what the bar shows. */
  exportRows?: TableExportRowsTarget | null
  onClose: () => void
}

/** `import/TableImportSlot.tsx`: the import flow at `/tables/import`. */
export type TableImportSlotProps = {
  /** Import rows into this table (from its More menu); null makes a new table. */
  intoTableId: string | null
}

/** `grid/TableRowSlot.tsx`: one row's page on a phone, `/tables/:tableId/rows/:rowId`. */
export type TableRowSlotProps = {
  tableId: string
  rowId: string
}
