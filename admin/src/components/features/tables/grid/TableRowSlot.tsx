import type { TableRowSlotProps } from '../page/slot-props'
import { TableRowScreen } from './phone/TableRowScreen'

/** One row's page on a phone, `/tables/:tableId/rows/:rowId`. */
export const TableRowSlot = ({ rowId, tableId }: TableRowSlotProps) => (
  <TableRowScreen rowId={rowId} tableId={tableId} />
)
