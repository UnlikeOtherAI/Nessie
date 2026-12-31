import { buildEntityPath, type AgentConversationRecord } from '@nessie/schemas'
import { useTranslation } from 'react-i18next'
import { Link, useLocation } from 'react-router-dom'
import { useConversation } from '../../../../facades/threads/conversation'

/** The current entitled read supplies the channel; a prior thread is never a destination. */
export const TodoThreadLinkView = ({ threadId, conversation, unavailable }: {
  threadId: string | null
  conversation: AgentConversationRecord | undefined
  unavailable: boolean
}) => {
  const { t } = useTranslation('agents')
  const { key } = useLocation()
  if (unavailable || !threadId || conversation?.id !== threadId) return null
  return (
    <Link
      state={{ interfaceChatOriginKey: key }}
      className="text-xs text-[color:var(--thinking)] underline"
      to={buildEntityPath('conversation', { id: conversation.id, channelId: conversation.channel.id }) ?? '/channels'}
    >
      {t('todos.instances.openThread')}
    </Link>
  )
}

export const TodoThreadLink = ({ threadId }: { threadId: string | null }) => {
  const conversation = useConversation(threadId ?? undefined)
  return <TodoThreadLinkView conversation={conversation.data} threadId={threadId}
    unavailable={conversation.isError || conversation.isPlaceholderData} />
}
