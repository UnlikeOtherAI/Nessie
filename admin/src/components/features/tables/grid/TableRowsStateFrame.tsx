import { GridLoadFailed, GridNoMatch, GridNoRows } from './GridStates'
import type { TableQueryState } from '../useTableQueryState'

/**
 * Shared error / no-match / empty-rows state banners rendered by both
 * `TableGrid` and `TableRowList`.
 */
export const TableRowsStateFrame = ({
  canEdit,
  empty,
  error,
  onAddRow,
  onImportRows,
  onRetry,
  state,
}: {
  canEdit: boolean
  empty: boolean
  error: unknown
  onAddRow: () => void
  onImportRows: () => void
  onRetry: () => void
  state: Pick<TableQueryState, 'clearFilter' | 'narrowed' | 'setSearch'>
}) => (
  <>
    {error ? <GridLoadFailed error={error} narrowed={state.narrowed} onRetry={onRetry} /> : null}
    {empty ? (
      state.narrowed ? (
        <GridNoMatch onClear={() => { state.clearFilter(); state.setSearch('') }} />
      ) : (
        <GridNoRows canEdit={canEdit} onAddRow={onAddRow} onImportRows={onImportRows} />
      )
    ) : null}
  </>
)
