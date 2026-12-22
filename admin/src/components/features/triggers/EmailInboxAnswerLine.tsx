import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import type { EmailTriggerSetupOptions } from '@nessie/schemas'
import { useMailAutomationSettings, useSetMailAutomationSettings } from '../../../facades/accounts/hooks'
import { agentKeys } from '../../../facades/agents/keys'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import { emailAccountRouteId } from './email-trigger-form'
import { inboxHandover, type InboxRole } from './email-inbox-handover'

export function useInboxAnswer(account: EmailTriggerSetupOptions['accounts'][number], agentId: string, role: InboxRole) {
  const { t } = useTranslation('triggers')
  const cache = useQueryClient()
  const handover = inboxHandover(account.incomingMailActions, agentId, role)
  const routeId = emailAccountRouteId(account)
  const settings = useMailAutomationSettings(routeId, Boolean(handover))
  const write = useSetMailAutomationSettings(routeId)
  const primary = role === 'clients' && account.clientsResponder?.agentId !== agentId
    ? account.clientsResponder : undefined
  const blocker = handover?.blocker ?? 'none'
  const name = blocker === 'none' ? null : settings.data?.agents.find(agent => agent.id === blocker)?.name
    ?? (account.currentReader?.agentId === blocker ? account.currentReader.name : t('emailReceived.anotherAgent'))
  const current = settings.data
  const handOver = () => {
    if (!current || !handover || primary || !current.canManage) return
    void write.mutateAsync({ ...current, ...handover.next(current) })
      // A reader handover saves that agent's routing trigger; its options and list read it back.
      .then(() => Promise.all([agentKeys.emailTriggerOptions(agentId), agentKeys.triggers(agentId)]
        .map(queryKey => cache.invalidateQueries({ queryKey }))))
      .catch(() => undefined)
  }
  return { t, primary, handover, name, current, handOver, write }
}

/**
 * The one line an email trigger shows about the mailbox's routing, and only
 * when somebody else already answers new Inbox email: who, and one press that
 * hands it to this agent through the mailbox's own folder-choice writer.
 */
export const EmailInboxAnswerLine = ({ account, agentId, agentName, role }: {
  account: EmailTriggerSetupOptions['accounts'][number]; agentId: string; agentName: string; role: InboxRole
}) => {
  const { t, primary, handover, name, current, handOver, write } = useInboxAnswer(account, agentId, role)
  // Setup never replaces another Clients responder; that choice lives with the Clients roles.
  if (primary) return <p className="text-sm text-[color:var(--tx2)]" role="status">
    {t('emailReceived.answeredBy', { name: primary.name })}{' '}
    <Link className="underline" to={'/comms/accounts/' + account.clientsEndpointId}>{t('emailReceived.clientsRoles')}</Link>
  </p>
  if (!handover) return null
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="email-inbox-answer">
    <p className="text-sm text-[color:var(--tx2)]" role="status">
      {name ? t('emailReceived.answeredBy', { name }) : t('emailReceived.inboxOff')}
    </p>
    {current?.canManage ? <button className="admin-button admin-button-secondary"
      disabled={write.isPending} onClick={handOver} type="button">
      {t('emailReceived.answerInstead', { name: agentName })}
    </button> : null}
    {write.isError ? <p className="w-full text-sm text-[color:var(--danger-text)]" role="alert">
      {formErrorMessage(write.error, t('errors.saveFailed'))}</p> : null}
  </div>
}
