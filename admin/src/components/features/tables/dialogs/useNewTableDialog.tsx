import { useState, type ReactNode } from 'react'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { isTablesGettingReady, tableRefusalMessage, useCreateTable } from '../api'
import { NewTableDialog } from './NewTableDialog'

type NewTableDoorway = {
  /** The project the doorway stands in; null for the whole team. */
  projectId: string | null
  /** Where the table opens once it is made. */
  tablePath: (tableId: string) => string
}

/**
 * Docs' New › Table: the New table dialog, starting on the project the
 * person is in, and the new table opened once it is made. The team's first
 * table also makes its database: the dialog's button waits while that
 * happens, as the list's own New table does.
 */
export const useNewTableDialog = ({ projectId, tablePath }: NewTableDoorway) => {
  const openRoute = useOpenRoute()
  const create = useCreateTable()
  const [open, setOpen] = useState(false)
  const error = create.error && !isTablesGettingReady(create.error)
    ? tableRefusalMessage(create.error) : null
  const dialog: ReactNode = (
    <NewTableDialog error={error} initialProjectId={projectId} key={projectId ?? 'team'}
      onClose={() => { setOpen(false); create.reset() }}
      onCreate={(request) => create.mutate(request, {
        onSuccess: (detail) => { setOpen(false); void openRoute(tablePath(detail.table.id)) },
      })}
      open={open} pending={create.isPending} />
  )
  return { dialog, openCreate: () => setOpen(true) }
}
