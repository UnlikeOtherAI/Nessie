import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Pill } from '../../../primitives/Pill'
import { ComputerNowWorking } from '../ComputerNowWorking'
import { Section } from '../../../shared/PageBody'
import { Row, RowList } from '../../../shared/RowList'
import { isSessionRunning } from './computer-page-data'
import type { ComputerDetail, ComputerPageActions, ComputerSession } from './computer-page-model'
import { SESSION_TONES } from './computer-page-words'
import { useComputerWords } from './computer-presentation'


type SessionRowProps = { actions: ComputerPageActions; now: number; pending: boolean; session: ComputerSession }

const SessionRow = ({ actions, now, pending, session }: SessionRowProps) => {
  const { t } = useTranslation('computerPage')
  const { t: commonT } = useTranslation('common')
  const words = useComputerWords()
  return (
    <Row
      subtitle={[
        session.existing ? `${session.program} · ${t('sessions.existing')}`
          : session.agent ? `${session.agent} · ${session.program}` : session.program,
        t('sessions.active', { ago: words.ago(session.updatedAt, now) }),
        session.reason,
        session.status === 'failed' && session.canOpen ? t('sessions.openToSeeWhy') : null,
      ].filter(Boolean).join(' · ')}
      title={
        <span className="flex items-center gap-2">
          <span className="truncate">{session.title}</span>
          <Pill height="control" tone={SESSION_TONES[session.status]} uppercase={false}>
            {t(`sessions.status.${session.status}`)}
          </Pill>
        </span>
      }
      trailing={<>
        {session.closing ? <span className="text-sm text-[color:var(--tx3)]">{t('sessions.closing')}</span>
          : session.canClose ? (
            <button aria-label={t('sessions.closeLabel', { title: session.title })}
              className="admin-button admin-button-secondary" disabled={pending}
              onClick={() => actions.onCloseSession(session.id)} type="button">{t('sessions.close')}</button>
          ) : null}
        {session.canOpen ? (
          <button aria-label={t('sessions.openLabel', { title: session.title })} className="admin-button admin-button-secondary"
            onClick={() => actions.onOpenSession(session.id)} type="button">{t('sessions.open')}</button>
        ) : null}
      </>}
    >
      {session.ticket ? (
        <span className="block break-words text-xs text-[color:var(--tx3)]">
          {session.ticket.href && session.ticket.title ? <>
            <Link className="text-[color:var(--lnk)] hover:underline" to={session.ticket.href}>{session.ticket.title}</Link>
            {' · '}{t('sessions.ticketAuthor', { author: session.ticket.author ?? commonT('unknownUser') })}
          </> : t('sessions.ticketHidden', { author: session.ticket.author ?? commonT('unknownUser') })}
        </span>
      ) : null}
    </Row>
  )
}

type ComputerSessionsTabProps = {
  actions: ComputerPageActions
  computer: ComputerDetail
  now: number
  pending: boolean
}

/**
 * Sessions: what agents are doing on this computer now (`ComputerNowWorking`),
 * the command windows and coding tools agents opened on it, running first,
 * then earlier ones; and, for its administrators,
 * the agents using the computer's apps for someone right now. A person can
 * watch a session live and let named people watch too; only the agent types.
 */
export const ComputerSessionsTab = ({ actions, computer, now, pending }: ComputerSessionsTabProps) => {
  const { t } = useTranslation('computerPage')
  const running = computer.sessions.filter(isSessionRunning)
  const earlier = computer.sessions.filter((session) => !isSessionRunning(session))
  const row = (session: ComputerSession) =>
    <SessionRow actions={actions} key={session.id} now={now} pending={pending} session={session} />
  return (
    <div className="grid gap-8">
      <ComputerNowWorking computerName={computer.name} executorId={computer.id} />
      <Section description={t('sessions.description')} title={t('sessions.running')}>
        {running.length ? <RowList label={t('sessions.runningList')}>{running.map(row)}</RowList>
          : <p className="text-sm text-[color:var(--tx3)]">
            {computer.sessionsUnchecked ? t('sessions.unchecked') : t('sessions.noneRunning', { name: computer.name })}
          </p>}
        {computer.canCloseSessions === false && running.length ? (
          <p className="text-xs text-[color:var(--tx3)]">{t('sessions.ownerCloses', { name: computer.name })}</p>
        ) : null}
      </Section>
      {computer.inUse ? (
        <Section description={t('inUse.description')} title={t('inUse.title')}>
          {computer.inUse.length ? (
            <RowList label={t('inUse.title')}>
              {computer.inUse.map((use) => (
                <Row
                  key={use.id}
                  subtitle={t('inUse.detail', { person: use.person, until: use.until })}
                  title={use.agent ?? t('inUse.agentHidden')}
                  trailing={<button aria-label={t('inUse.endLabel', { person: use.person })}
                    className="admin-button admin-button-secondary" disabled={pending}
                    onClick={() => actions.onEndUse(use.id)} type="button">{t('inUse.end')}</button>}
                >
                  <span className="block truncate text-xs text-[color:var(--tx3)]">
                    {use.conversation ? (
                      <Link className="text-[color:var(--lnk)] hover:underline" to={use.conversation.href}>
                        {use.conversation.label}
                      </Link>
                    ) : t('inUse.conversationHidden')}
                  </span>
                </Row>
              ))}
            </RowList>
          ) : <p className="text-sm text-[color:var(--tx3)]">{t('inUse.none')}</p>}
        </Section>
      ) : null}
      <Section description={t('sessions.earlierDescription')} title={t('sessions.earlier')}>
        {earlier.length ? <RowList label={t('sessions.earlierList')}>{earlier.map(row)}</RowList>
          : <p className="text-sm text-[color:var(--tx3)]">{t('sessions.noneEarlier')}</p>}
      </Section>
    </div>
  )
}
