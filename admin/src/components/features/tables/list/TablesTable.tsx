import type { TableListItem } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useProjects } from '../../../../facades/projects/hooks'
import { useAuthSession } from '../../../../providers/AuthSessionProvider'
import { DataTable } from '../../../shared/DataTable'
import { ProjectAvatar } from '../../../shared/ProjectAvatar'
import { actorName, formatAgo, formatCount } from '../present'

type TablesTableProps = {
  loading?: boolean
  onOpen: (table: TableListItem) => void
  onPrewarm: (table: TableListItem) => void
  tables: TableListItem[]
}

/** Who can use a table: the whole team, or one project, drawn with that project's own mark. */
const Audience = ({ table }: { table: TableListItem }) => {
  const { t } = useTranslation('tables')
  const { token } = useAuthSession()
  const projects = useProjects(table.project !== null)
  if (!table.project) return <span>{t('list.wholeTeam')}</span>
  const project = projects.data?.find((candidate) => candidate.id === table.project?.id)
  return (
    <span className="inline-flex min-w-0 items-center gap-2">
      <ProjectAvatar avatarAttachmentId={project?.avatarAttachmentId ?? null}
        avatarEmoji={project?.avatarEmoji ?? null} size={20} token={token} />
      <span className="min-w-0 truncate">{table.project.name ?? t('list.aProject')}</span>
    </span>
  )
}

/**
 * Every table the reader may use, one row each, opening its own page. On a
 * narrow table the rows, who can use it and the last change fold into one line
 * under the name. docs/plans/2026-11-17-team-databases/interface.md → "Returning"
 */
export const TablesTable = ({ loading = false, onOpen, onPrewarm, tables }: TablesTableProps) => {
  const { t } = useTranslation('tables')
  const changed = (table: TableListItem) =>
    t('list.changedBy', { name: actorName(table.updatedByDisplay), when: formatAgo(table.updatedAt) })
  return (
    <DataTable
      columns={[
        { key: 'name', header: t('list.name'), render: (table) => (
          <div className="grid min-w-0 gap-0.5">
            <span className="truncate font-medium text-[color:var(--tx)]">{table.name}</span>
            {table.description ? (
              <span className="truncate text-xs text-[color:var(--tx3)]">{table.description}</span>
            ) : null}
            <span className="flex min-w-0 flex-wrap gap-x-1 text-xs text-[color:var(--tx3)] @3xl:hidden">
              <span>{t('list.rowCount', { count: table.rowCount, formatted: formatCount(table.rowCount) })}</span>
              <span aria-hidden="true">·</span>
              <Audience table={table} />
              <span aria-hidden="true">·</span>
              <span>{changed(table)}</span>
            </span>
          </div>
        ) },
        { key: 'rows', header: t('list.rows'), align: 'right', hideWhenNarrow: true, width: '7rem',
          render: (table) => <span className="tabular-nums text-[color:var(--tx2)]">{formatCount(table.rowCount)}</span> },
        { key: 'audience', header: t('list.audience'), hideWhenNarrow: true, width: '13rem',
          render: (table) => <span className="text-sm text-[color:var(--tx2)]"><Audience table={table} /></span> },
        { key: 'changed', header: t('list.lastChanged'), hideWhenNarrow: true, width: '13rem',
          render: (table) => <span className="text-sm text-[color:var(--tx2)]">{changed(table)}</span> },
      ]}
      expandable={false}
      label={t('list.label')}
      layout="fixed"
      loading={loading}
      onRowClick={onOpen}
      onRowPrewarm={onPrewarm}
      rowActionLabel={(table) => t('list.open', { name: table.name })}
      rowKey={(table) => table.id}
      rows={tables}
    />
  )
}
