import { Trans, useTranslation } from 'react-i18next'
import type { TableListItem } from '@nessie/schemas'
import { actorName, formatDay, restorableUntil } from '../present'

type TableDeletedStateProps = {
  error: string | null
  onRestore: () => void
  restoring: boolean
  table: TableListItem
}

/**
 * "This table was deleted by Asha on 12 November. It can be restored until
 * 12 December, then it is deleted for good." with Restore table.
 */
export const TableDeletedState = ({ error, onRestore, restoring, table }: TableDeletedStateProps) => {
  const { t } = useTranslation('tables')
  const deletedAt = table.deletedAt ?? table.updatedAt
  return (
    <div className="mx-auto grid w-full max-w-md justify-items-center gap-3 px-[var(--page-gutter)] py-16 text-center"
      data-testid="table-deleted">
      <p className="text-sm leading-6 text-[color:var(--tx2)]">
        <Trans components={{ strong: <strong className="text-[color:var(--tx)]" /> }} i18nKey="deleted.body" ns="tables"
          values={{ date: formatDay(deletedAt), name: actorName(table.deletedByDisplay),
            until: formatDay(restorableUntil(deletedAt)) }} />
      </p>
      <button aria-busy={restoring} className="admin-button admin-button-primary" disabled={restoring} onClick={onRestore}
        type="button">
        {t('deleted.restore')}
      </button>
      {error ? <p className="text-xs text-[color:var(--danger-text)]" role="alert">{error}</p> : null}
    </div>
  )
}
