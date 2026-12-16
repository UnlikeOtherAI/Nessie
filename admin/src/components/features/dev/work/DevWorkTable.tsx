import { DevWriterLineage } from './DevWriterLineage'
import type { DevWorkItem } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { formatRelativeTime } from '../../../../i18n/formatters'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Icon } from '../../../primitives/icons'
import { DataTable } from '../../../shared/DataTable'
import { DevStagePill, pullRequestText, sessionMachines, stageReasonText, ticketKey } from './dev-work-words'

export const devTicketPath = (taskId: string) => `/dev/work/${taskId}`

/**
 * The tickets being developed, one row each: what stage it is at and why, who
 * and what is working on it, where, and its pull request. A row opens the
 * ticket's own Dev page.
 */
export const DevWorkTable = ({ empty, items, loading }: {
  empty: string
  items: DevWorkItem[]
  loading: boolean
}) => {
  const { t, i18n } = useTranslation('dev')
  const openRoute = useOpenRoute()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const working = (item: DevWorkItem) => {
    const machines = sessionMachines(item.sessions)
    return [
      item.agent?.name,
      item.sessions.length ? t('work.sessions', { count: item.sessions.length }) : t('work.notStarted'),
      machines.length ? machines.join(', ') : null,
    ].filter(Boolean).join(' · ')
  }
  const stage = (item: DevWorkItem) => {
    const waiting = item.sessions.find(session => session.waiting)?.waiting
    const reason = stageReasonText(item.stageReason, t)
      ?? (item.stage === 'needs_you' && waiting ? t(`sessionWaiting.${waiting.kind}`) : null)
    return (
      <span className="grid justify-items-start gap-1">
        <DevStagePill stage={item.stage} t={t} />
        {reason ? <span className="text-xs text-[color:var(--tx3)]">{reason}</span> : null}
      </span>
    )
  }
  return (
    <DataTable
      columns={[
        { key: 'ticket', header: t('work.columns.ticket'), render: item => (
          <span className="grid min-w-0 gap-0.5 py-1">
            <span className="text-xs text-[color:var(--tx3)]">
              {[ticketKey(item), item.project.name, formatRelativeTime(item.updatedAt, locale)]
                .filter(Boolean).join(' · ')}
            </span>
            <strong className="min-w-0 break-words font-semibold">{item.title}</strong>
            <DevWriterLineage compact session={item.sessions.find(s => s.lineage?.active)} />
            <span className="pt-1 @3xl:hidden">{stage(item)}</span>
            <span className="text-xs text-[color:var(--tx3)] @3xl:hidden">{working(item)}</span>
          </span>
        ) },
        { key: 'stage', header: t('work.columns.stage'), hideWhenNarrow: true, width: '13rem', render: stage },
        { key: 'working', header: t('work.columns.working'), hideWhenNarrow: true, render: item => (
          <span className="text-sm text-[color:var(--tx2)]">{working(item)}</span>
        ) },
        { key: 'pull', header: t('work.columns.pullRequest'), hideBelow: 'md', width: '12rem', render: item => item.pullRequest ? (
          <a className="inline-flex min-h-11 items-center gap-1" href={item.pullRequest.url} rel="noopener noreferrer"
            target="_blank" onClick={event => event.stopPropagation()}>
            <span>#{item.pullRequest.number} · {pullRequestText(item.pullRequest, t)}</span>
            <Icon name="arrowUpRight" size="sm" />
          </a>
        ) : <span className="text-[color:var(--tx3)]">—</span> },
      ]}
      empty={empty}
      expandable={false}
      label={t('work.title')}
      layout="fixed"
      loading={loading}
      onRowClick={item => openRoute(devTicketPath(item.taskId))}
      rowActionLabel={item => t('work.open', { key: ticketKey(item) ?? item.title })}
      rowKey={item => item.taskId}
      rows={items}
    />
  )
}
