import { useTranslation } from 'react-i18next'
import { useAgents } from '../../../facades/agents/hooks'
import { useSmsAction, useSmsAgentCandidates } from '../../../facades/sms/hooks'
import type { SmsNumber } from '../../../facades/sms/contracts'

export function useNumberDestination(number: SmsNumber) {
  const textsOnly = 'texts-only'
  const { t } = useTranslation('sms')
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
  const chooseSms = (agentId: string | null) => {
    if (!number.canManage || !number.teamId || !number.routingReady || smsAction.isPending) return
    if (agentId === number.agentId && (number.automaticReplies || !personal && !agentId)) return
    smsAction.mutate({ path: 'teams/' + number.teamId + '/numbers/' + number.id,
      body: { agentId, mode: agentId || personal ? 'auto' : 'on_request', revision: number.revision,
        prepaidConsent: Boolean(agentId || personal) } })
  }
  const chooseVoice = (agentId: string | null) => {
    if (!number.canManage || !number.teamId || number.voiceCapable === false || voiceAction.isPending) return
    if (agentId === null && !number.personalOwnerSubject) return
    const allowed = agentId !== textsOnly
    const selectedAgentId = allowed ? agentId : null
    if (!voiceAction.isError && allowed === number.voiceAllowed && selectedAgentId === number.voiceAgentId) return
    voiceAction.mutate({ path: 'teams/' + number.teamId + '/numbers/' + number.id + '/voice-agent',
      body: { agentId: selectedAgentId, allowed, revision: number.revision } })
  }

  return { t, textsOnly, agents, candidates, smsAction, voiceAction, choices,
    personal, personalAssistant, chooseSms, chooseVoice }
}
