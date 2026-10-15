import { ChannelMessageFeed } from '../../src/components/features/channels/ChannelMessageFeed'
import type { AgentRecord, ThreadMessageRecord } from '../../src/lib/api-client'

const CARD = '75000000-0000-4000-8000-000000000001'
const AGENT = '75000000-0000-4000-8000-000000000002'
const message = { id: '75000000-0000-4000-8000-000000000003', role: 'assistant', agentId: AGENT,
  content: '', createdAt: '2026-10-15T00:00:00Z', metadata: { agentCard: { cardId: CARD, schemaVersion: 1 } },
  reactions: [], replyCount: 0, attachmentCount: 0 } as unknown as ThreadMessageRecord
const agents = new Map([[AGENT, { id: AGENT, name: 'Research assistant', role: 'Research' } as AgentRecord]])
const noAction = () => undefined

/** The same product message/card renderer used in the feed and reply thread. */
export const AgentCardPeople = () => <div className="grid gap-6 lg:grid-cols-2">
  {(['channel', 'thread'] as const).map((surface) => <section aria-label={`${surface} card`} key={surface}>
    <ChannelMessageFeed readOnly channelId={null} agentById={agents} agentMap={agents}
      feedItems={[{ kind: 'message', message }]} editingContent="" editingMessageId={null}
      isPersonalAssistantConversation={false} meAvatar={{}} meDisplayName="Viewer fixture"
      meUserId="10000000-0000-4000-8000-000000000001" optimisticMessages={[]} pendingMessages={[]}
      onAddReaction={noAction} onCancelEdit={noAction} onChangeEditingContent={noAction} onConfirmDelete={noAction}
      onStartEdit={noAction} onSubmitEdit={noAction} renderContent={(value) => value}
      thinkingSurface={surface} token="audit-fixture" updatePending={false} />
  </section>)}
</div>
