import type { TableImportSlotProps } from '../page/slot-props'
import { TableImportFlow } from '../transfer/TableImportFlow'

/** The import flow at `/tables/import`: into a new table, or with `?into=` into one that exists. */
export const TableImportSlot = ({ intoTableId }: TableImportSlotProps) => (
  <div className="min-h-0 flex-1 overflow-y-auto" data-testid="table-import-slot">
    <TableImportFlow intoTableId={intoTableId} />
  </div>
)
