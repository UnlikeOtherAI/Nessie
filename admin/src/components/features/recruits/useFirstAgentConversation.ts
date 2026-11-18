import { useTranslation } from 'react-i18next'

import { useStartAgentConversation } from '../../../facades/agents/hooks'
import { useStartChannelConversation } from '../../../facades/channels/hooks'
import { useOpenRoute } from '../../../navigation/useOpenRoute'
import { conversationPath } from '../agents/conversations/AgentConversationList'

/**
 * The first conversation with an agent that came with notes to go through
 * (docs/standards/agent-templates.md → "The two notes"). The person who added
 * it lands in their direct conversation with it, and the opening message is
 * sent as theirs, in their language, through the door every first message
 * takes: the agent then reads `IMPORT.md` and `INSTALL.md` in its documents
 * and takes them through both. If the conversation cannot be opened, the
 * person lands where they would have without it.
 */
export const useFirstAgentConversation = () => {
  const { t } = useTranslation('recruits')
  const navigate = useOpenRoute()
  const openDirect = useStartChannelConversation()
  const start = useStartAgentConversation()

  return (agentId: string, otherwise: string): void => {
    openDirect.mutate({ agentIds: [agentId] }, {
      onError: () => void navigate(otherwise),
      onSuccess: (channel) => start.mutate({ agentId, channelId: channel.id, message: t('shelf.firstMessage') }, {
        onError: () => void navigate(`/channels/${encodeURIComponent(channel.id)}`),
        onSuccess: (result) => void navigate(conversationPath(result.conversation)),
      }),
    })
  }
}
