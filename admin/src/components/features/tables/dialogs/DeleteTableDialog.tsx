import { Trans, useTranslation } from 'react-i18next'
import type { TableListItem } from '@nessie/schemas'
import { ConfirmDialog } from '../../../shared/ConfirmDialog'
import { formatCount } from '../present'

type DeleteTableDialogProps = {
  error: string | null
  onCancel: () => void
  onConfirm: () => void
  open: boolean
  pending: boolean
  table: TableListItem
}

/** "Delete Venues and its 4,340 rows? It can be restored for 30 days from Recently deleted." */
export const DeleteTableDialog = ({ error, onCancel, onConfirm, open, pending, table }: DeleteTableDialogProps) => {
  const { t } = useTranslation('tables')
  return (
    <ConfirmDialog
      body={<>
        <Trans components={{ strong: <strong /> }} count={table.rowCount}
          i18nKey={table.rowCount === 0 ? 'delete.questionEmpty' : 'delete.question'} ns="tables"
          values={{ formatted: formatCount(table.rowCount), name: table.name }} />
        {' '}{t('delete.restorable')}
        {error ? <span className="mt-2 block text-[color:var(--danger-text)]" role="alert">{error}</span> : null}
      </>}
      confirmLabel={t('page.delete')}
      destructive
      onCancel={onCancel}
      onConfirm={onConfirm}
      open={open}
      pending={pending}
      title={t('page.delete')}
    />
  )
}
