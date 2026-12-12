import { useState } from 'react'
import { FeedConversationContext } from '../../src/components/features/channels/feed-conversation'
import { useFeedMessageMenu } from '../../src/components/features/channels/useFeedMessageMenu'
import { ChannelMessageRow } from '../../src/components/features/channels/ChannelMessageRow'
import type { ThreadMessageRecord } from '../../src/lib/api-client'
import { ToastProvider } from '../../src/providers/ToastProvider'

const messages: ThreadMessageRecord[] = ['first', 'second'].map((id) => ({
  attachmentCount: 0,
  content: `A message for ${id} actions.`,
  createdAt: '2026-09-29T10:00:00Z',
  id,
  role: 'user',
  threadId: 'message-actions-fixture',
  userId: 'viewer',
}))

// The actual row and its action buttons, with one shared active message just
// as ChannelMessageFeed uses in both a channel and a reply thread.
export const MessageActionsFixture = () => {
  const [activeActionMessageId, setActiveActionMessageId] = useState<string | null>(null)
  const channelId = 'message-menu-room'
  const menu = useFeedMessageMenu(channelId)
  const [lastAction, setLastAction] = useState('none')
  return (
    <ToastProvider><FeedConversationContext.Provider value={{ channelId, menu }}>
      <section aria-label="Message actions" className="admin-chat-surface">
      {messages.map((message) => (
        <ChannelMessageRow
          key={message.id}
          activeActionMessageId={activeActionMessageId}
          agentMap={new Map()}
          assistantFallbackName="Assistant"
          editingContent=""
          editingMessageId={null}
          getPresence={() => null}
          isDedicatedAgentConversation={false}
          isExternalAgentConversation={false}
          meAvatar={{}}
          meDisplayName="Viewer"
          meUserId="viewer"
          message={message}
          readOnly={message.id === 'second'}
          onAddReaction={(_id, emoji) => setLastAction(emoji)}
          onCancelEdit={() => undefined}
          onChangeEditingContent={() => undefined}
          onConfirmDelete={() => setLastAction('delete')}
          onOpenThread={() => setLastAction('reply')}
          onStartEdit={() => setLastAction('edit')}
          onSubmitEdit={() => undefined}
          personalAssistantPresence={null}
          renderContent={(text) => text}
          resolveReactorName={() => 'Viewer'}
          setActiveActionMessageId={setActiveActionMessageId}
          token={null}
          updatePending={false}
        />
      ))}
      <output data-testid="message-action-result">{lastAction}</output>
    </section></FeedConversationContext.Provider></ToastProvider>
  )
}
