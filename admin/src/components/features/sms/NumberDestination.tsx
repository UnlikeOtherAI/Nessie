import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useAgents } from '../../../facades/agents/hooks'
import { useSmsAction, useSmsAgentCandidates } from '../../../facades/sms/hooks'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { CommsIcon } from '../../../navigation/nav-items'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { Section } from '../../shared/PageBody'
import { ContextMenu, type ContextMenuItem } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { SmsError, SmsQuery } from './SmsPage'
import { isSmsPrepaidUnavailable } from '../../../facades/sms/errors'

/** One destination choice, reused in organisation and selected-team number settings. */
export const NumberDestination = ({ number }: { number: SmsNumber }) => {
  const { t } = useTranslation('sms')
  const { token } = useAuthSession()
  const agents = useAgents()
  const candidates = useSmsAgentCandidates(number.teamId ?? '', number.id, number.canManage)
  const action = useSmsAction()
  const menu = useContextMenu()
  const trigger = useRef<HTMLButtonElement>(null)
  const choices = (agents.data ?? []).filter((agent) => agent.id === number.agentId
    || candidates.data?.agents.some((candidate) => candidate.agentId === agent.id))
  const selected = choices.find((agent) => agent.id === number.agentId)
  const face = (id: string | null) => id
    ? <AgentAvatar agent={choices.find((agent) => agent.id === id)} agentId={id} token={token} size="xs" />
    : <CommsIcon className="h-6 w-6 shrink-0" />
  const choose = (agentId: string | null) => {
    if (agentId === number.agentId && (!agentId || number.automaticReplies)) return
    action.mutate({ path: 'teams/' + number.teamId + '/numbers/' + number.id,
      body: { agentId, mode: agentId ? 'auto' : 'on_request', revision: number.revision,
        prepaidConsent: Boolean(agentId) } })
  }
  const items: ContextMenuItem[] = [{ kind: 'item', id: 'clients', label: t('clientsInbox'),
    leading: face(null), onSelect: () => choose(null) }, ...choices.map((agent) => ({
    kind: 'item' as const, id: agent.id, label: agent.name, leading: face(agent.id),
    onSelect: () => choose(agent.id),
  }))]
  if (!number.canManage) return <Section title={t('incomingDestination')}>
    <p className="flex items-center gap-2">{face(number.agentId)}{number.agentName ?? t('clientsInbox')}</p>
  </Section>
  return <Section title={t('incomingDestination')} description={t('incomingDestinationExplanation')}>
    <SmsQuery query={candidates}>{() => <SmsQuery query={agents}>{() => <>
      <button ref={trigger} type="button" className="admin-input flex items-center justify-between gap-3 text-left"
        aria-label={t('incomingDestination')} aria-haspopup="menu" aria-expanded={menu.anchor !== null}
        disabled={!number.canManage || !number.routingReady || action.isPending}
        onClick={(event) => menu.openFor(event.currentTarget)}>
        <span className="flex min-w-0 items-center gap-2">{face(number.agentId)}
          <span className="truncate">{selected?.name ?? number.agentName ?? t('clientsInbox')}</span></span>
        <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0" />
      </button>
      <ContextMenu anchor={menu.anchor} items={items} label={t('incomingDestination')}
        onClose={menu.close} returnFocusRef={trigger} />
    </>}</SmsQuery>}</SmsQuery>
    <SmsError error={!action.error ? undefined : isSmsPrepaidUnavailable(action.error)
      ? t('prepaid.agentBillingUnavailable') : smsErrorMessage(action.error)} />
  </Section>
}
