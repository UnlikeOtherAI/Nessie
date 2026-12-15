import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { Section } from '../../../shared/PageBody'
import { usePersonalSettingsPath } from '../../../../navigation/usePersonalSettingsPath'
import { SetupDoorway } from '../../../shared/SetupDoorway'
import { PROGRAMS_PATH } from '../../paired-agents/MailAiAppsDoorway'
import { Icon } from '../../../primitives/icons'
import { Row, RowList } from '../../../shared/RowList'
import { ExecutorSessionCatalog } from '../ExecutorSessionCatalog'
import type { ComputerDetail, ComputerPageActions } from './computer-page-model'

type ComputerSessionsTabProps = {
  actions: ComputerPageActions
  computer: ComputerDetail
  now: number
  pending: boolean
}

/** The same catalog, with the computer's existing authorized management actions. */
export const ComputerSessionsTab = ({ actions, computer, pending }: ComputerSessionsTabProps) => {
  const { t } = useTranslation('computerPage')
  const { t: commonT } = useTranslation('common')
  const { t: settings } = useTranslation('settings')
  const { t: shell } = useTranslation('shell')
  const settingsPath = usePersonalSettingsPath()
  const sessions = new Map(computer.sessions.map(session => [session.id, session]))
  return <div className="grid gap-8">
    <ExecutorSessionCatalog executorId={computer.id} windows={computer.os === 'windows'} rowActions={row => {
      const session = sessions.get(row.sessionId)
      return session?.closing ? <span className="text-sm text-[color:var(--tx3)]">{t('sessions.closing')}</span>
        : session?.canClose ? <button aria-label={t('sessions.closeLabel', { title: session.title })}
          className="admin-button admin-button-secondary" disabled={pending}
          onClick={event => { event.stopPropagation(); actions.onCloseSession(session.id) }} type="button">
          {t('sessions.close')}
        </button> : null
    }} rowDetail={row => {
      const session = sessions.get(row.sessionId)
      const ticket = session?.ticket
      return <>
        {session?.reason ? <span className="block text-xs text-[color:var(--tx3)]">{session.reason}</span> : null}
        {ticket ? <span className="block break-words text-xs text-[color:var(--tx3)]">
          {ticket.href && ticket.title ? <>
            <Link className="text-[color:var(--lnk)] hover:underline" onClick={event => event.stopPropagation()}
              to={ticket.href}>{ticket.title}</Link>
            {' · '}{t('sessions.ticketAuthor', { author: ticket.author ?? commonT('unknownUser') })}
          </> : t('sessions.ticketHidden', { author: ticket.author ?? commonT('unknownUser') })}
        </span> : null}
      </>
    }} />
    {computer.inUse ? <SetupDoorway guide={{ href: 'https://nessie.works/docs/connect' }}
      home={{
        place: [shell('overhaul.yourSettings'), shell('overhaul.settingsNav.security'), settings('security.nessieMcp')],
        to: settingsPath(PROGRAMS_PATH),
      }}
      mark={<Icon name="bot" size="lg" />} testId="computer-ai-app-launch-doorway"
      title={settings('pairedAgents.t3Launch.title')}>
      {settings('pairedAgents.t3Launch.doorway')}
    </SetupDoorway> : null}
    {computer.inUse ? <Section description={t('inUse.description')} title={t('inUse.title')}>
      {computer.inUse.length ? <RowList label={t('inUse.title')}>
        {computer.inUse.map(use => <Row key={use.id}
          subtitle={t('inUse.detail', { person: use.person, until: use.until })}
          title={use.agent ?? t('inUse.agentHidden')}
          trailing={<button aria-label={t('inUse.endLabel', { person: use.person })}
            className="admin-button admin-button-secondary" disabled={pending}
            onClick={() => actions.onEndUse(use.id)} type="button">{t('inUse.end')}</button>}>
          <span className="block truncate text-xs text-[color:var(--tx3)]">
            {use.conversation ? <Link className="text-[color:var(--lnk)] hover:underline" to={use.conversation.href}>
              {use.conversation.label}
            </Link> : t('inUse.conversationHidden')}
          </span>
        </Row>)}
      </RowList> : <p className="text-sm text-[color:var(--tx3)]">{t('inUse.none')}</p>}
    </Section> : null}
  </div>
}
