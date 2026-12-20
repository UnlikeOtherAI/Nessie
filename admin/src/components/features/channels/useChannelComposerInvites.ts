import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiClientError } from '@nessie/client-core'
import { useBindAgent } from '../../../facades/agents/hooks'
import type { ChannelPendingAgentInvite } from '../../../facades/messages/hooks'
import { formErrorMessage } from '../../../facades/forms/form-errors'

export const useChannelComposerInvites = (
  channelId: string | null | undefined,
  threadId: string | undefined,
) => {
  const { t } = useTranslation('channels')
  const bindAgent = useBindAgent()
  const [pendingAgentInvites, setPendingAgentInvites] = useState<ChannelPendingAgentInvite[]>([])
  const [pendingInviteMessageIds, setPendingInviteMessageIds] = useState<Record<string, string>>({})
  const [invitingAgentId, setInvitingAgentId] = useState<string | null>(null)
  const [inviteErrors, setInviteErrors] = useState<Record<string, string>>({})

  useEffect(() => {
    setPendingAgentInvites([])
    setPendingInviteMessageIds({})
    setInviteErrors({})
  }, [channelId, threadId])

  const clearInviteError = useCallback((agentId: string) => {
    setInviteErrors((current) => {
      if (!(agentId in current)) return current
      const next = { ...current }
      delete next[agentId]
      return next
    })
  }, [])

  const dismissPendingAgent = useCallback((agentId: string) => {
    setPendingAgentInvites((current) => current.filter((invite) => invite.id !== agentId))
    setPendingInviteMessageIds((current) => {
      const next = { ...current }
      delete next[agentId]
      return next
    })
    clearInviteError(agentId)
  }, [clearInviteError])

  const invitePendingAgent = useCallback(async (agentId: string) => {
    if (!channelId) return
    setInvitingAgentId(agentId)
    clearInviteError(agentId)
    try {
      const triggerMessageId = pendingInviteMessageIds[agentId]
      await bindAgent.mutateAsync({
        agentId,
        channelId,
        ...(triggerMessageId ? { triggerMessageId } : {}),
      })
      dismissPendingAgent(agentId)
    } catch (error) {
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
      setInviteErrors((current) => ({ ...current, [agentId]: message }))
    } finally {
      setInvitingAgentId(null)
    }
  }, [bindAgent, channelId, clearInviteError, dismissPendingAgent, pendingInviteMessageIds, t])

  const recordPendingInvites = useCallback(
    (
      agents: ReadonlyArray<{ id: string; name: string }>,
      messageId: string,
      channel: { label: string; viewerCanManageAgents?: boolean },
    ) => {
      if (agents.length === 0) return
      setPendingAgentInvites((current) => {
        const seen = new Set(current.map((agent) => agent.id))
        return [
          ...current,
          ...agents
            .filter((agent) => !seen.has(agent.id))
            .map((agent) => ({
              ...agent,
              channelLabel: channel.label,
              // Only a viewer the API says may manage agents can bind one here.
              canBind: channel.viewerCanManageAgents === true,
            })),
        ]
      })
      setPendingInviteMessageIds((current) => {
        const next = { ...current }
        for (const agent of agents) next[agent.id] ??= messageId
        return next
      })
    },
    [],
  )

  return {
    dismissPendingAgent,
    inviteErrors,
    invitePendingAgent,
    invitingAgentId,
    pendingAgentInvites,
    pendingInviteMessageIds,
    recordPendingInvites,
    setPendingAgentInvites,
    setPendingInviteMessageIds,
  }
}
