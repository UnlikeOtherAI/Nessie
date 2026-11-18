import { TableHistoryDrawer } from '../history/TableHistoryDrawer'
import type { TableOverlaysSlotProps } from '../page/slot-props'
import { TableExportDialog } from '../transfer/TableExportDialog'

/** The table's two overlays from its More menu: the Export dialog and the History drawer. */
export const TableOverlaysSlot = ({ detail, exportRows = null, onClose, overlay, state }: TableOverlaysSlotProps) => (
  <>
    {overlay === 'export' ? (
      <TableExportDialog detail={detail} onClose={onClose} state={state} target={exportRows} />
    ) : null}
    <TableHistoryDrawer detail={detail} onClose={onClose} open={overlay === 'history'} state={state} />
  </>
)
