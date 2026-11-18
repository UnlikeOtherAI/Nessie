import { readTableCardRef, type TableCardRef } from '@nessie/schemas'
import { Trans, useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useProjects } from '../../../../facades/projects/hooks'
import { TablesIcon } from '../../../../navigation/nav-items'
import { SkeletonBlock } from '../../../primitives/Skeleton'
import { ChatCardShell } from '../../../shared/ChatCardShell'
import { tableRefusalMessage, useTable, useTablesBin } from '../api'
import { isTableNotAvailable } from '../refusals'
import { tablePagePath } from '../paths'
import { formatCount } from '../present'
import { useTablesEnabled } from '../useTablesEnabled'
import { tableCardForm } from './table-card'

/** Whether a message carries a table card this viewer is shown; its text is then the card's plain-text twin. */
export const useCarriesTableCard = (metadata: Record<string, unknown> | undefined): boolean =>
  useTablesEnabled() && readTableCardRef(metadata) !== null

/**
 * The card an agent's work posts when it makes a table, starts an import or
 * saves a view: `metadata.tableRef`, written by the server only, rendered
 * from the viewer's own read of the table right now. It navigates; nothing
 * on it is pressed. With Tables switched off there is no card.
 * docs/plans/2026-11-17-team-databases/interface.md → "10. The table card in a conversation"
 */
export const TableCard = ({ metadata }: { metadata: Record<string, unknown> | undefined }) => {
  const enabled = useTablesEnabled()
  const pointer = readTableCardRef(metadata)
  return enabled && pointer ? <ResolvedTableCard pointer={pointer} /> : null
}

const tableHref = (tableId: string, viewId: string | undefined): string =>
  viewId ? `${tablePagePath(tableId)}?${new URLSearchParams({ view: viewId })}` : tablePagePath(tableId)

const ResolvedTableCard = ({ pointer }: { pointer: TableCardRef }) => {
  const { t } = useTranslation('tablesTransfer')
  const table = useTable(pointer.tableId)
  const asksProject = Boolean(pointer.projectId) && table.isError
  const projects = useProjects(asksProject)
  // Only a table the viewer's bin lists was deleted; any other they cannot read is one they cannot open.
  const bin = useTablesBin(table.isError && isTableNotAvailable(table.error))
  const deletedTableIds = bin.data ? new Set(bin.data.deletedTables.map((deleted) => deleted.id))
    : bin.isError ? new Set<string>() : null
  const form = tableCardForm({ pointer, detail: table.data, error: table.error, pending: table.isPending,
    projects: projects.data ?? [], projectsPending: asksProject && projects.isPending, deletedTableIds })
  if (form.kind === 'loading') {
    return (
      <ChatCardShell testId="table-card">
        <div className="flex flex-col gap-2">
          <SkeletonBlock className="h-3 w-40" />
          <SkeletonBlock className="h-3 w-56" />
        </div>
      </ChatCardShell>
    )
  }
  return (
    <ChatCardShell testId="table-card">
      <div className="flex items-start gap-3">
        <span className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-[color:var(--overlay)]
          text-[color:var(--tx2)]">
          <TablesIcon className="h-4 w-4" />
        </span>
        <div className="min-w-0 flex-1">
          {form.kind === 'table' ? (
            <>
              <div className="truncate text-sm font-semibold text-[color:var(--tx)]">{form.name}</div>
              <div className="mt-0.5 text-xs text-[color:var(--tx3)]">
                {t('card.facts', { count: form.rowCount, formatted: formatCount(form.rowCount),
                  audience: form.projectName ?? t('card.wholeTeam') })}
              </div>
              {form.view ? (
                <div className="mt-0.5 truncate text-xs text-[color:var(--tx2)]">
                  {t('card.view', { name: form.view.name })}
                </div>
              ) : null}
              <Link className="admin-button admin-button-secondary admin-button-compact mt-2 inline-flex"
                to={tableHref(form.tableId, form.view?.id)}>
                {t('card.open')}
              </Link>
            </>
          ) : (
            <p className="text-xs text-[color:var(--tx2)]">
              {form.kind === 'projectOnly' ? (
                <Trans components={{ strong: <strong className="font-semibold text-[color:var(--tx)]" /> }}
                  i18nKey="card.projectOnly" ns="tablesTransfer" values={{ project: form.projectName }} />
              ) : form.kind === 'deleted' ? t('card.deleted')
                : form.kind === 'cantOpen' ? t('card.cantOpen') : tableRefusalMessage(form.error)}
            </p>
          )}
        </div>
      </div>
    </ChatCardShell>
  )
}
