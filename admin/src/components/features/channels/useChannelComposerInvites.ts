import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { useBindAgent } from '../../../facades/agents/hooks'
import type { ChannelPendingAgentInvite, PendingAgentInvite } from '../../../facades/messages/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'
import type { ChannelRecord } from '../../../lib/api-client'
import { claimError } from '../../../lib/claimed-errors'
import { useChannelVisit } from './useChannelVisit'

type PendingInvite = PendingAgentInvite & { triggerMessageId: string; error?: string }

export const useChannelComposerInvites = (
  channel: ChannelRecord | null,
  threadId: string | undefined,
  draftKey: string | null,
) => {
  const { t } = useTranslation('channels')
  const bindAgent = useBindAgent()
  const channelId = channel?.id
  const canBind = channel?.viewerCanManageAgents === true
  const visit = useChannelVisit(JSON.stringify([channelId, threadId, draftKey]))
  const [pending, setPending] = useState<PendingInvite[]>([])
  const [invitingAgentId, setInvitingAgentId] = useState<string | null>(null)
  const inviting = useRef(false)

  useLayoutEffect(() => {
    inviting.current = false
    setInvitingAgentId(null)
    setPending(current => current.length ? [] : current)
  }, [visit])

  const dismissPendingAgent = useCallback((agentId: string) => {
    setPending(current => current.filter(invite => invite.id !== agentId))
  }, [])

  const invitePendingAgent = useCallback(async (agentId: string) => {
    const invite = pending.find(entry => entry.id === agentId)
    if (!channelId || !canBind || !invite || !visit.isOpen() || inviting.current) return
    inviting.current = true
    setInvitingAgentId(agentId)
    try {
      await bindAgent.mutateAsync({ agentId, channelId, triggerMessageId: invite.triggerMessageId })
      // Dismissal and a later mention can create a new prompt for the same agent.
      // Only the prompt that initiated this binding owns the result.
      if (visit.isOpen()) setPending(current => current.filter(entry => entry !== invite))
    } catch (error) {
      claimError(error)
      if (!visit.isOpen()) return
      const message = error instanceof ApiClientError && error.status === 403
        && error.code === 'POLICY_DENIED'
        ? t('child.inviteAgentPolicyDenied')
        : error instanceof ApiClientError && error.status === 403
          && error.code === 'CHANNEL_SYSTEM_MANAGED'
          ? t('child.inviteAgentSystemChannel')
          : error instanceof ApiClientError && error.status === 404
            && error.code === 'AGENT_NOT_FOUND'
            ? t('child.inviteAgentUnavailable')
            : formErrorMessage(error, t('child.inviteAgentError'))
      setPending(current => current.map(entry => entry === invite ? { ...entry, error: message } : entry))
    } finally {
      if (visit.isOpen()) {
        inviting.current = false
        setInvitingAgentId(null)
      }
    }
  }, [bindAgent, canBind, channelId, pending, t, visit])

  const recordPendingInvites = useCallback((agents: readonly PendingAgentInvite[], messageId: string) => {
    if (!visit.isOpen() || agents.length === 0) return
    setPending(current => {
      const byId = new Map(current.map(invite => [invite.id, invite]))
      for (const agent of agents) {
        if (!byId.has(agent.id)) byId.set(agent.id, { ...agent, triggerMessageId: messageId })
      }
      return [...byId.values()]
    })
  }, [visit])

  const pendingAgentInvites: ChannelPendingAgentInvite[] = []
  const inviteErrors: Record<string, string> = {}
  if (channel) {
    for (const { id, name, error } of pending) {
      pendingAgentInvites.push({ id, name, channelLabel: channel.label, canBind })
      if (canBind && error && invitingAgentId !== id) inviteErrors[id] = error
    }
  }
  return {
    dismissPendingAgent,
    inviteErrors,
    invitePendingAgent,
    invitingAgentId,
    pendingAgentInvites,
    recordPendingInvites,
  }
}
