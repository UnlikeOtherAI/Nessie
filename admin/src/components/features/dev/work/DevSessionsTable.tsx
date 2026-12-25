import { DevWriterLineage } from './DevWriterLineage'
import type { DevWorkSession } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'

import { useLocalT3Sessions } from '../../../../facades/executors/local-t3-sessions'
import { collectT3Sessions } from '../../../../lib/recent-t3-sessions'
import { knownT3ThreadGroups } from '../../../../lib/t3-thread-groups'
import { T3GroupMark } from '../t3-organize-items'
import { T3OrganizeButton } from '../useT3ThreadOrganize'
import { formatRelativeTime } from '../../../../i18n/formatters'
import { useOpenRoute } from '../../../../navigation/useOpenRoute'
import { Icon } from '../../../primitives/icons'
import { DataTable } from '../../../shared/DataTable'
import { DevSessionStatePill } from './dev-work-words'

export const devSessionLogPath = (taskId: string, sessionId: string) =>
  `/dev/work/${taskId}/sessions/${encodeURIComponent(sessionId)}`

/** Where a session opens: its log for a T3 Code thread, Nessie's own screen otherwise. */
const sessionPath = (taskId: string, session: DevWorkSession): string | null =>
  session.source === 't3' ? devSessionLogPath(taskId, session.id) : session.watchPath

/** A helper started by another session sits under it, one step in. */
const ordered = (sessions: readonly DevWorkSession[]): Array<{ session: DevWorkSession; child: boolean }> => {
  const ids = new Set(sessions.map(session => session.id))
  const roots = sessions.filter(session => !session.parentId || !ids.has(session.parentId))
  return roots.flatMap(root => [
    { session: root, child: false },
    ...sessions.filter(session => session.parentId === root.id).map(session => ({ session, child: true })),
  ])
}

/**
 * The coding sessions working one ticket: what each is for, how it stands,
 * where it runs and on which model. A row opens what the session did.
 */
export const DevSessionsTable = ({ sessions, taskId }: { sessions: DevWorkSession[]; taskId: string }) => {
  const { t, i18n } = useTranslation('dev')
  const openRoute = useOpenRoute()
  const locale = i18n.resolvedLanguage ?? i18n.language
  const rows = ordered(sessions)
  const { query } = useLocalT3Sessions(undefined, sessions.some(session => session.organize?.canOrganize))
  const groups = knownT3ThreadGroups(collectT3Sessions(query.data ?? []), locale)
  return (
    <DataTable
      canOpenRow={row => sessionPath(taskId, row.session) !== null}
      columns={[
        { key: 'session', header: t('ticket.columns.session'), render: ({ child, session }) => (
          <span className={`grid min-w-0 gap-0.5 py-1 ${child ? 'pl-5' : ''}`}>
            <span className="text-xs text-[color:var(--tx3)]">
              {t(`sessionRole.${session.role}`)} · {t(`sessionSource.${session.source}`)}
              {session.organize?.group
                ? <> · <T3GroupMark group={session.organize.group} /> {session.organize.group.name}</>
                : null}
              {' · '}{formatRelativeTime(session.updatedAt, locale)}
            </span>
            <strong className="min-w-0 break-words font-semibold">{session.title}</strong>
            <DevWriterLineage session={session} />
            <span className="pt-1 @3xl:hidden"><DevSessionStatePill session={session} t={t} /></span>
            {session.waiting && !session.waiting.answerableHere ? (
              <span className="text-xs text-[color:var(--tx2)]">{t(`sessionAnswerIn.${session.source}`)}</span>
            ) : null}
          </span>
        ) },
        { key: 'state', header: t('ticket.columns.state'), hideWhenNarrow: true, width: '11rem', render: ({ session }) => (
          <DevSessionStatePill session={session} t={t} />
        ) },
        { key: 'machine', header: t('ticket.columns.machine'), hideBelow: 'sm', render: ({ session }) => (
          <span className="text-sm text-[color:var(--tx2)]">{session.machine?.label ?? '—'}</span>
        ) },
        { key: 'model', header: t('ticket.columns.model'), hideBelow: 'md', render: ({ session }) => (
          <span className="text-sm text-[color:var(--tx2)]">{session.model ?? '—'}</span>
        ) },
        { key: 'open', header: t('ticket.openInT3'), headerSrOnly: true, hideBelow: 'md', width: '11rem', render: ({ session }) => (
          session.openUrl ? (
            <a className="inline-flex min-h-11 items-center gap-1 whitespace-nowrap" href={session.openUrl}
              rel="noopener noreferrer" target="_blank" onClick={event => event.stopPropagation()}>
              {t('ticket.openInT3')}<Icon name="arrowUpRight" size="sm" />
            </a>
          ) : null
        ) },
        { key: 'organize', header: t('t3Organize.menu', { title: '' }), headerSrOnly: true, width: '3.5rem',
          render: ({ session }) => session.source === 't3' && session.organize?.canOrganize && session.machine
            ? <T3OrganizeButton subject={{ target: { sessionId: session.id, taskId }, title: session.title,
                computer: session.machine.label, state: session.organize,
                working: ['working', 'starting', 'waiting'].includes(session.state) }}
              groups={groups} scope="ticket" /> : null },
      ]}
      empty={t('ticket.noSessions')}
      expandable={false}
      label={t('ticket.sessions.title')}
      layout="fixed"
      onRowClick={row => {
        const path = sessionPath(taskId, row.session)
        if (path) openRoute(path)
      }}
      rowActionLabel={row => t('ticket.openSession', { title: row.session.title })}
      rowKey={row => `${row.session.source}:${row.session.id}`}
      rows={rows}
    />
  )
}
