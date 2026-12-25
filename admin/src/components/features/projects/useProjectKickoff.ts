import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { projectKickoffSendKey, type ProjectKickoff } from '@nessie/schemas'

import { useBindAgent, useStartAgentConversation } from '../../../facades/agents/hooks'
import { useJoinChannel } from '../../../facades/channels/hooks'
import { projectKeys } from '../../../facades/projects/keys'
import { conversationPath } from '../../../lib/conversation-path'
import { useOpenRoute } from '../../../navigation/useOpenRoute'

/**
 * Starts the project's interview, or goes back to the one this person has open
 * (docs/standards/project-kickoff.md). The opening message is the person's own,
 * in their language, through the door every first message takes, so the agent
 * answers it as it answers anyone. The send key carries everything the message
 * depends on, so pressing twice opens one conversation.
 */
export const useProjectKickoff = (projectId: string, kickoff: ProjectKickoff) => {
  const { i18n, t } = useTranslation('projects')
  const navigate = useOpenRoute()
  const queryClient = useQueryClient()
  const join = useJoinChannel()
  const bind = useBindAgent()
  const start = useStartAgentConversation()
  const [failed, setFailed] = useState(false)
  const [pending, setPending] = useState(false)

  const open = async (): Promise<void> => {
    const { agentId, channelId, needsBinding, needsJoin, started } = kickoff
    if (started) {
      void navigate(conversationPath({ id: started.threadId, channel: { id: started.channelId } }))
      return
    }
    setFailed(false)
    setPending(true)
    try {
      if (needsJoin) await join.mutateAsync({ channelId })
      if (needsBinding) await bind.mutateAsync({ agentId, channelId })
      const { conversation } = await start.mutateAsync({
        agentId, channelId,
        clientMessageId: `${projectKickoffSendKey(projectId)}${i18n.language}:${channelId}`,
        message: t('kickoff.message'),
        title: t('kickoff.conversationTitle'),
      })
      void navigate(conversationPath(conversation))
    } catch {
      setFailed(true)
    } finally {
      setPending(false)
      void queryClient.invalidateQueries({ queryKey: projectKeys.qualityReadiness(projectId) })
    }
  }
  return { failed, open, pending }
}
