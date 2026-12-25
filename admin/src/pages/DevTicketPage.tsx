import { LiveVerificationPanel } from '../components/features/ticket-work/LiveVerificationPanel'
import { useTranslation } from 'react-i18next'
import { useParams } from 'react-router-dom'

import { BuildRows } from '../components/features/dev/builds/BuildRows'
import { DevPlacementSection } from '../components/features/dev/work/DevPlacementSection'
import { DevSessionsTable } from '../components/features/dev/work/DevSessionsTable'
import { DevTicketUsageTable } from '../components/features/dev/work/DevTicketUsageTable'
import {
  DevStagePill, pullRequestText, stageReasonText, ticketKey,
} from '../components/features/dev/work/dev-work-words'
import { Icon } from '../components/primitives/icons'
import { Notice } from '../components/primitives/Notice'
import { PageBody, Section } from '../components/shared/PageBody'
import { QueryState } from '../components/shared/QueryState'
import { ScreenHeader } from '../components/shared/ScreenHeader'
import { useDevTicket } from '../facades/dev/hooks'
import { formatDateTime } from '../i18n/formatters'
import { useOpenRoute } from '../navigation/useOpenRoute'

/** Event kinds the page has words for; any other kind shows only its own detail. */
const EVENT_KINDS = new Set([
  'started', 'session_started', 'session_finished', 'session_failed', 'session_waiting', 'review_requested',
  'review_approved', 'review_changes', 'pull_request_opened', 'pull_request_merged', 'paused', 'resumed', 'ended',
])

/**
 * One ticket's development: where it stands, the coding sessions working it,
 * where it may run, and what has happened. The ticket itself stays on its
 * board; this page is how its code is getting written.
 */
export const DevTicketPage = () => {
  const { taskId = '' } = useParams<{ taskId: string }>()
  const { t: triggerWords } = useTranslation('triggers')
  const { t, i18n } = useTranslation('dev')
  const ticket = useDevTicket(taskId)
  const openRoute = useOpenRoute()
  const { t: workflow } = useTranslation('workflows')
  const locale = i18n.resolvedLanguage ?? i18n.language
  const data = ticket.data
  const reason = data ? stageReasonText(data.stageReason, t) : null
  return (
    <div className="flex h-full min-h-0 flex-col">
      <ScreenHeader
        actions={data ? [
          { id: 'workflow', label: workflow('v2.ticket'), priority: 75,
            onSelect: () => void openRoute('/admin/automations/workflows/designer?schema=2&view=ticket&ticket=' + taskId) },
          { id: 'ticket', kind: 'link' as const, href: data.ticketPath, label: t('ticket.openTicket'), priority: 90 },
          ...(data.threadPath ? [{
            id: 'thread', kind: 'link' as const, href: data.threadPath, label: t('ticket.openConversation'), priority: 80,
          }] : []),
        ] : []}
        leading={<Icon name="code" />}
        title={data ? [ticketKey(data), data.title].filter(Boolean).join(' ') : t('ticket.title')}
        wrapTitle
      />
      <PageBody>
        <QueryState errorLabel={t('ticket.loadError')} loadingLabel={t('ticket.loading')} query={{ ...ticket, isError: ticket.isError && !ticket.data }}>
          {() => data ? (
            <div className="grid min-w-0 gap-8" data-testid="dev-ticket">
              <LiveVerificationPanel taskId={taskId} />
              <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-[color:var(--tx2)]">
                <DevStagePill stage={data.stage} t={t} />
                {reason ? <span>{reason}</span> : null}
                <span>{[data.project.name, data.board?.name].filter(Boolean).join(' · ')}</span>
                {data.agent ? <span>{t('ticket.workedBy', { name: data.agent.name })}</span> : null}
                {data.pullRequest ? (
                  <a className="inline-flex min-h-11 items-center gap-1" href={data.pullRequest.url}
                    rel="noopener noreferrer" target="_blank">
                    {t('ticket.pullRequest', { number: data.pullRequest.number })}
                    {' · '}{pullRequestText(data.pullRequest, t)}
                    <Icon name="arrowUpRight" size="sm" />
                  </a>
                ) : null}
              </div>
              {data.sessions.filter(session => session.waiting).map(session => (
                <Notice key={`${session.source}:${session.id}`} tone="warning">
                  <div className="flex flex-wrap items-center justify-between gap-3" data-testid="dev-ticket-waiting">
                    <span>{t(`ticket.waiting.${session.waiting!.kind}`, { title: session.title })}</span>
                    {session.source === 't3' && session.openUrl ? (
                      <a className="admin-button admin-button-primary inline-flex min-h-11 items-center gap-1"
                        href={session.openUrl} rel="noopener noreferrer" target="_blank">
                        {t('ticket.answerInT3')}<Icon name="arrowUpRight" size="sm" />
                      </a>
                    ) : session.watchPath ? (
                      <button className="admin-button admin-button-primary min-h-11" type="button"
                        onClick={() => openRoute(session.watchPath!)}>{t('ticket.answerHere')}</button>
                    ) : null}
                  </div>
                </Notice>
              ))}
              <Section description={t('ticket.sessions.description')} title={t('ticket.sessions.title')}>
                <DevSessionsTable sessions={data.sessions} taskId={data.taskId} />
              </Section>
              {data.usage ? (
                <Section description={t('ticket.usage.description')} title={t('ticket.usage.title')}>
                  <DevTicketUsageTable usage={data.usage} />
                </Section>
              ) : null}
              {data.builds && (data.builds.jobs.length || data.builds.coverage) ? <Section title={t('machines.columns.builds')}>
                {data.builds.coverage ? <div className="flex flex-wrap gap-x-2 text-sm" data-testid="build-coverage">
                  <span>{t(`build.revision.${data.builds.coverage.status}`)}</span>
                  <span>{t('build.revision.current')} · {data.builds.coverage.head
                    ? <code>{data.builds.coverage.head.slice(0, 12)}</code> : t('sessionState.unknown')}</span>
                </div> : null}
                {data.builds.jobs.length ? <BuildRows jobs={data.builds.jobs} title={t('machines.columns.builds')}
                  revisionStatus /> : null}
              </Section> : null}
              <DevPlacementSection taskId={data.taskId} />
              <Section title={t('ticket.events.title')}>
                {data.events.length ? (
                  <ol className="grid gap-2">
                    {data.events.map(event => (
                      <li className="grid gap-0.5 text-sm" key={event.id}>
                        <span className="text-xs text-[color:var(--tx3)]">{formatDateTime(event.at, locale)}</span>
                        <span>
                          {event.kind.startsWith('repository_feedback') ? [
                            event.detail, triggerWords(`repository.feedback.${event.repositoryFeedbackStatus ??
                            (event.kind === 'repository_feedback_sent' ? 'sent' : event.kind === 'repository_feedback_unverified'
                              ? 'unverified' : 'observed')}`),
                          ].filter(Boolean).join(' · ') : [
                            EVENT_KINDS.has(event.kind) ? t(`ticket.events.kind.${event.kind}`) : null, event.detail,
                          ]
                            .filter(Boolean).join(': ')}
                        </span>
                        {event.repositoryTriggerId ? <button className="admin-link w-fit" type="button"
                          onClick={() => openRoute(`/admin/automations/triggers/${event.repositoryTriggerId}`)}>
                          {triggerWords('facts.recentDeliveries')}
                        </button> : null}
                      </li>
                    ))}
                  </ol>
                ) : <p className="text-sm text-[color:var(--tx2)]">{t('ticket.events.none')}</p>}
              </Section>
            </div>
          ) : null}
        </QueryState>
      </PageBody>
    </div>
  )
}
