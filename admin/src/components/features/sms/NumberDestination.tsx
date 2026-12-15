import { useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import { useAuthSession } from '../../../providers/AuthSessionProvider'
import { useAgents } from '../../../facades/agents/hooks'
import { useSmsAction, useSmsAgentCandidates } from '../../../facades/sms/hooks'
import { smsErrorMessage } from '../../../facades/sms/error-message'
import type { SmsErrorDetail } from '../../../facades/sms/error-message'
import type { SmsNumber } from '../../../facades/sms/contracts'
import { CommsIcon } from '../../../navigation/nav-items'
import { AgentAvatar } from '../../shared/AgentAvatar'
import { Section } from '../../shared/PageBody'
import { ContextMenu, type ContextMenuItem } from '../../overlays/ContextMenu'
import { useContextMenu } from '../../overlays/useContextMenu'
import { SmsError, SmsQuery } from './SmsPage'
import { isSmsPrepaidUnavailable } from '../../../facades/sms/errors'

/** The same selected-agent control for a number's independent SMS and voice routes. */
const DestinationChoice = ({ title, description, selectedId, selectedLabel, noneLabel,
  firstChoice, showNone = true, choices, face, canManage, disabled, pending, error, onChoose }: {
  title: string; description: string; selectedId: string | null; selectedLabel: string | null
  noneLabel: string; choices: Array<{ id: string; name: string }>
  firstChoice?: { id: string; label: string }
  showNone?: boolean
  face: (id: string | null) => ReactNode
  canManage: boolean; disabled: boolean; pending: boolean
  error: string | SmsErrorDetail | null | undefined
  onChoose: (agentId: string | null) => void
}) => {
  const menu = useContextMenu()
  const trigger = useRef<HTMLButtonElement>(null)
  const selected = choices.find((agent) => agent.id === selectedId)
  const label = selected?.name ?? (selectedId === firstChoice?.id ? firstChoice.label : selectedLabel ?? noneLabel)
  const items: ContextMenuItem[] = [...(firstChoice ? [{ kind: 'item' as const, id: firstChoice.id,
    label: firstChoice.label, leading: face(null), onSelect: () => onChoose(firstChoice.id) }] : []),
  ...(showNone ? [{ kind: 'item' as const, id: 'none', label: noneLabel,
    leading: face(null), onSelect: () => onChoose(null) }] : []), ...choices.map((agent) => ({
    kind: 'item' as const, id: agent.id, label: agent.name, leading: face(agent.id),
    onSelect: () => onChoose(agent.id),
  }))]
  return <Section title={title} description={description}>
    {canManage ? <>
      <button ref={trigger} type="button" className="admin-input flex items-center justify-between gap-3 text-left"
        aria-label={title} aria-haspopup="menu" aria-expanded={menu.anchor !== null}
        disabled={disabled || pending} onClick={(event) => menu.openFor(event.currentTarget)}>
        <span className="flex min-w-0 items-center gap-2">{face(selectedId)}
          <span className="truncate">{label}</span></span>
        <ChevronDown aria-hidden="true" className="h-4 w-4 shrink-0" />
      </button>
      <ContextMenu anchor={menu.anchor} items={items} label={title}
        onClose={menu.close} returnFocusRef={trigger} />
    </> : <p className="flex items-center gap-2">{face(selectedId)}{label}</p>}
    <SmsError error={error ?? undefined} />
  </Section>
}

/** Number detail owns both destinations; changing one never mutates the other. */
export const NumberDestination = ({ number }: { number: SmsNumber }) => {
  const textsOnly = 'texts-only'
  const { t } = useTranslation('sms')
  const { token } = useAuthSession()
  const agents = useAgents()
  const candidates = useSmsAgentCandidates(number.teamId ?? '', number.id, number.canManage)
  const smsAction = useSmsAction()
  const voiceAction = useSmsAction()
  const choices = (agents.data ?? []).filter((agent) => agent.id === number.agentId
    || agent.id === number.voiceAgentId
    || candidates.data?.agents.some((candidate) => candidate.agentId === agent.id))
  const personal = Boolean(number.personalOwnerSubject)
  const personalAssistant = t('voicePersonalAssistantNamed', {
    name: number.personalOwnerName ?? t('memberUnavailable'),
  })
  const face = (id: string | null) => id && id !== textsOnly
    ? <AgentAvatar agent={choices.find((agent) => agent.id === id)} agentId={id} token={token} size="xs" />
    : <CommsIcon className="h-6 w-6 shrink-0" />
  const chooseSms = (agentId: string | null) => {
    if (agentId === number.agentId && (number.automaticReplies || !personal && !agentId)) return
    smsAction.mutate({ path: 'teams/' + number.teamId + '/numbers/' + number.id,
      body: { agentId, mode: agentId || personal ? 'auto' : 'on_request', revision: number.revision,
        prepaidConsent: Boolean(agentId || personal) } })
  }
  const chooseVoice = (agentId: string | null) => {
    if (agentId === null && !number.personalOwnerSubject) return
    const allowed = agentId !== textsOnly
    const selectedAgentId = allowed ? agentId : null
    if (!voiceAction.isError && allowed === number.voiceAllowed && selectedAgentId === number.voiceAgentId) return
    voiceAction.mutate({ path: 'teams/' + number.teamId + '/numbers/' + number.id + '/voice-agent',
      body: { agentId: selectedAgentId, allowed, revision: number.revision } })
  }
  return <>
    <SmsQuery query={candidates}>{() => <SmsQuery query={agents}>{() => <>
      {number.smsCapable && <DestinationChoice title={t('incomingDestination')} description={t('incomingVerifiedOnly')}
        selectedId={number.agentId}
        selectedLabel={personal && !number.agentId
          ? number.automaticReplies ? personalAssistant : t('numberChooseTextResponder')
          : number.agentName}
        noneLabel={personal ? personalAssistant : t('clientsInbox')}
        choices={choices} face={face} canManage={number.canManage}
        disabled={!number.routingReady} pending={smsAction.isPending}
        error={!smsAction.error ? null : isSmsPrepaidUnavailable(smsAction.error)
          ? t('prepaid.agentBillingUnavailable') : smsErrorMessage(smsAction.error)} onChoose={chooseSms} />}
      <DestinationChoice title={t('voiceDestination')}
        description={t('voiceServiceExplanation')}
        selectedId={number.voiceAllowed && (number.voiceAgentId || number.personalOwnerSubject)
          ? number.voiceAgentId : textsOnly}
        selectedLabel={number.voiceAllowed ? number.voiceAgentName : null}
        firstChoice={{ id: textsOnly, label: t(number.smsCapable ? 'voiceTextsOnly' : 'callsOff') }}
        showNone={personal}
        noneLabel={personalAssistant}
        choices={choices} face={face} canManage={number.canManage}
        disabled={number.voiceCapable === false} pending={voiceAction.isPending}
        error={voiceAction.error ? smsErrorMessage(voiceAction.error) : null} onChoose={chooseVoice} />
    </>}</SmsQuery>}</SmsQuery>
  </>
}
