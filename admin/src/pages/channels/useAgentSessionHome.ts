import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { conversationPath } from '../../components/features/agents/conversations/AgentConversationList'
import type { AgentSessionHomeProps } from '../../components/features/agents/conversations/AgentSessionHome'
import { focusComposerState } from '../../components/features/agents/conversations/conversation-intent'
import { useStartAgentConversation } from '../../facades/agents/hooks'
import { useSetConversationStart } from '../../facades/channels/hooks'
import { formErrorMessage } from '../../facades/forms/form-errors'
import type { AgentRecord, ChannelRecord } from '../../lib/api-client'

/**
 * An agent DM's home — what its bare route shows: a way to start a
 * conversation, what to ask, and the reader's choice of whether the DM's
 * entry opens here at all or on the latest conversation
 * (`startWithLatestConversation`, docs/standards/reply-threads.md). `null`
 * anywhere else: a conversation route, a room that is not an agent DM.
 */
export const useAgentSessionHome = (input: {
  activeChannel: ChannelRecord | null
  conversationAgent: AgentRecord | null
  conversationsAt: AgentSessionHomeProps['conversationsAt']
  threadRoute: boolean
}): AgentSessionHomeProps | null => {
  const { t } = useTranslation('channels')
  const { t: homeT } = useTranslation('agentConversations')
  const navigate = useNavigate()
  const start = useStartAgentConversation()
  const conversationStart = useSetConversationStart()
  const [error, setError] = useState<string | null>(null)
  const [startWithLatestError, setStartWithLatestError] = useState<string | null>(null)
  const { activeChannel, conversationAgent } = input
  if (input.threadRoute || activeChannel?.type !== 'dm' || !conversationAgent) return null

  return {
    agent: conversationAgent,
    channelId: activeChannel.id,
    conversationsAt: input.conversationsAt,
    busy: start.isPending,
    error,
    onStart: (message?: string) => {
      setError(null)
      start.mutate(
        { agentId: conversationAgent.id, channelId: activeChannel.id, ...(message ? { message } : {}) },
        {
          onSuccess: (result) => {
            void navigate(conversationPath(result.conversation), {
              state: message ? undefined : focusComposerState(),
            })
          },
          onError: (cause: unknown) => setError(formErrorMessage(cause, t('compose.startError'))),
        },
      )
    },
    startWithLatest: {
      checked: activeChannel.startWithLatestConversation === true,
      error: startWithLatestError,
      pending: conversationStart.isPending,
      onChange: (next: boolean) => {
        setStartWithLatestError(null)
        conversationStart.mutate(
          { channelId: activeChannel.id, startWithLatestConversation: next },
          {
            onError: (cause: unknown) => setStartWithLatestError(
              formErrorMessage(cause, homeT('home.startWithLatestFailed')),
            ),
          },
        )
      },
    },
  }
}
