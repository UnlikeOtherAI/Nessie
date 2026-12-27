import { ChannelMessageFeed } from '../../src/components/features/channels/ChannelMessageFeed'
import type { PendingStreamMessage } from '../../src/facades/threads/thinking'
import type { AgentIdentity } from '../../src/lib/agent-identity'
import type { AgentRecord, ThreadMessageRecord } from '../../src/lib/api-client'

const noop = () => undefined

// Keep the real feed responsible for ordering streamed text, anchoring runs
// to their root and handing off from the liveness hint to the working agent.
export const LiveRunFeed = ({
  agents, pending, root, showLivenessHint, surface = 'channel', threadId, token = null,
}: {
  agents: AgentIdentity[]
  pending: PendingStreamMessage[]
  root?: ThreadMessageRecord
  showLivenessHint?: boolean
  surface?: 'channel' | 'thread'
  threadId?: string
  token?: string | null
}) => {
  const agentMap = new Map(agents.map((agent) => [agent.id, agent as AgentRecord]))
  return (
    <ChannelMessageFeed
      agentById={agentMap} agentMap={agentMap} bounded channelId={null}
      editingContent="" editingMessageId={null} emptyState={false}
      feedItems={root ? [{ kind: 'message', message: root }] : []}
      isPersonalAssistantConversation={false} meAvatar={{}} meDisplayName="Ondrej" meUserId="fixture-person"
      optimisticMessages={[]} pendingMessages={pending} renderContent={(text) => text}
      showLivenessHint={showLivenessHint} thinkingSurface={surface} threadId={threadId}
      token={token} updatePending={false}
      onAddReaction={noop} onCancelEdit={noop} onChangeEditingContent={noop}
      onConfirmDelete={noop} onStartEdit={noop} onSubmitEdit={noop}
    />
  )
}
