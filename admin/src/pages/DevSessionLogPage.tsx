import { useRef, useState } from 'react'
import type { DevLogEntry } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { DevSessionStatePill } from '../components/features/dev/work/dev-work-words'
import { Icon } from '../components/primitives/icons'
import { Notice } from '../components/primitives/Notice'
import { Pill } from '../components/primitives/Pill'
import { PageBody } from '../components/shared/PageBody'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useDevSessionLog, useDevSessionLogOlder } from '../facades/dev/hooks'
import { useT3OrganizeSiteAgent } from '../facades/executors/useT3OrganizeSiteAgent'
import { T3OrganizeButton } from '../components/features/dev/useT3ThreadOrganize'
import { useLocalT3Sessions } from '../facades/executors/local-t3-sessions'
import { collectT3Sessions } from '../lib/recent-t3-sessions'
import { knownT3ThreadGroups } from '../lib/t3-thread-groups'
import { formatDateTime } from '../i18n/formatters'

const TOOL_TONE = { running: 'info', succeeded: 'success', failed: 'danger' } as const

const LogEntry = ({ entry, locale }: { entry: DevLogEntry; locale: string }) => {
  const { t } = useTranslation('dev')
  const when = entry.at ? formatDateTime(entry.at, locale) : null
  if (entry.kind === 'status') {
    return <li className="text-xs text-[color:var(--tx3)]">{[when, entry.text].filter(Boolean).join(' · ')}</li>
  }
  return (
    <li className="grid min-w-0 gap-1" data-kind={entry.kind}>
      <span className="flex flex-wrap items-center gap-2 text-xs text-[color:var(--tx3)]">
        <strong className="font-semibold text-[color:var(--tx2)]">
          {entry.kind === 'tool' && entry.tool ? entry.tool.name : t(`log.kind.${entry.kind}`)}
        </strong>
        {entry.tool?.status ? (
          <Pill size="sm" tone={TOOL_TONE[entry.tool.status]}>{t(`log.tool.${entry.tool.status}`)}</Pill>
        ) : null}
        {when ? <span>{when}</span> : null}
        {entry.truncated ? <span>{t('log.shortened')}</span> : null}
      </span>
      {entry.text ? <p className="min-w-0 whitespace-pre-wrap break-words text-sm">{entry.text}</p> : null}
      {entry.tool?.output ? (
        <details className="min-w-0">
          <summary className="min-h-11 cursor-pointer content-center text-sm text-[color:var(--tx2)]">
            {t('log.output')}
          </summary>
          <pre className="max-h-96 min-w-0 overflow-auto whitespace-pre-wrap break-words rounded-md bg-[color:var(--bg2)] p-3 text-xs">
            {entry.tool.output}
          </pre>
        </details>
      ) : null}
    </li>
  )
}

/**
 * What one T3 Code session did for its ticket, oldest first: the instructions
 * it was given, what the agent said, and each command or tool with how it
 * ended. Read-only: answering or steering a session happens in T3 Code.
 */
export const DevSessionLogPage = () => {
  const { sessionId = '', taskId } = useParams<{ sessionId: string; taskId: string }>()
  const { t, i18n } = useTranslation('dev')
  const log = useDevSessionLog(sessionId)
  const olderRead = useDevSessionLogOlder(sessionId)
  // Earlier pages a person asked for, kept while the newest page re-reads itself.
  const [older, setOlder] = useState<{ entries: DevLogEntry[]; cursor: string | null } | null>(null)
  const locale = i18n.resolvedLanguage ?? i18n.language
  const data = log.data
  const session = data?.session
  const root = useRef<HTMLDivElement>(null)
  useT3OrganizeSiteAgent(root, session?.organize?.canOrganize ? sessionId : null, taskId)
  const { query: lists } = useLocalT3Sessions(undefined, Boolean(session?.organize?.canOrganize))
  const groups = knownT3ThreadGroups(collectT3Sessions(lists.data ?? []), locale)
  const organizeAction = session?.organize?.canOrganize && session.machine ? {
    target: { sessionId, taskId }, title: session.title, computer: session.machine.label,
    state: session.organize, working: ['working', 'starting', 'waiting'].includes(session.state),
  } : null
  const olderCursor = older ? older.cursor : data?.olderCursor ?? null
  const entries = [...(older?.entries ?? []), ...(data?.entries ?? [])]
  const loadOlder = () => {
    if (!olderCursor) return
    olderRead.mutate(olderCursor, {
      onSuccess: page => setOlder(current => ({
        entries: [...page.entries, ...(current?.entries ?? [])], cursor: page.olderCursor,
      })),
    })
  }
  return (
    <div ref={root} className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={[...(data?.session.openUrl ? [{
          id: 'open-t3', kind: 'link' as const, href: data.session.openUrl, label: t('ticket.openInT3'),
          priority: 90, rel: 'noopener noreferrer', target: '_blank',
        }] : []), ...(organizeAction ? [{
          id: 'organize', kind: 'custom' as const, collapse: 'never' as const, priority: 80, trailing: true,
          label: t('t3Organize.menu', { title: organizeAction.title }),
          render: (measuring: boolean) => measuring ? <span className="inline-block size-11" aria-hidden /> :
            <T3OrganizeButton subject={organizeAction} groups={groups} scope="ticket" />,
        }] : [])]}
        leading={<Icon name="code" />}
        title={data?.session.title ?? t('log.title')}
        wrapTitle
      />
      <PageBody>
        <QueryState errorLabel={t('log.loadError')} loadingLabel={t('log.loading')} query={log}>
          {() => data ? (
            <div className="grid min-w-0 gap-5" data-testid="dev-session-log">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-[color:var(--tx2)]">
                <DevSessionStatePill session={data.session} t={t} />
                <span>{[t(`sessionRole.${data.session.role}`), data.session.machine?.label, data.session.model]
                  .filter(Boolean).join(' · ')}</span>
              </div>
              <Notice tone="neutral">{t('log.readOnly')}</Notice>
              {olderCursor ? (
                <div>
                  <button className="admin-button admin-button-secondary min-h-11" disabled={olderRead.isPending}
                    onClick={loadOlder} type="button">{t('log.earlier')}</button>
                </div>
              ) : null}
              {olderRead.isError ? <p className="text-sm text-[color:var(--danger)]" role="alert">
                {t('log.loadError')}</p> : null}
              {entries.length ? (
                <ol className="grid min-w-0 gap-4">
                  {entries.map(entry => <LogEntry entry={entry} key={entry.id} locale={locale} />)}
                </ol>
              ) : <p className="text-sm text-[color:var(--tx2)]">{t('log.empty')}</p>}
            </div>
          ) : null}
        </QueryState>
      </PageBody>
    </div>
  )
}
