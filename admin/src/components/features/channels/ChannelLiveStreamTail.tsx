import { useMemo, type ReactNode } from 'react'
import type { AgentIdentity } from '../../shared/agent-identity'
import type { PendingStreamMessage } from '../../../facades/threads/thinking'
import { StreamingMessageRow } from './ChannelTransientMessageRows'
import { ThinkingBubble } from './ThinkingBubble'

type ChannelLiveStreamTailProps = {
  isDedicatedAgentConversation: boolean
  onOpenThoughtProcess: (runId: string) => void
  /** The bubbles' reply control (`ThinkingBubble`); absent where there is no composer. */
  onReply?: (entry: PendingStreamMessage) => void
  pendingMessages: PendingStreamMessage[]
  renderContent: (text: string) => ReactNode
  resolveAgentIdentity: (agentId: string) => { agent: AgentIdentity | null; name: string }
  // Thread-anchored runs render under the message their reply will hang from
  // (`ChannelMessageFeed`'s own `pendingByRoot`); only the channel feed filters
  // those out here — a reply panel is already scoped to one root, so it owns
  // every run it is handed.
  thinkingSurface: 'channel' | 'thread'
  token: string | null
}

// In-flight runs that belong at the tail of this surface rather than anchored
// under one root message.
export const ChannelLiveStreamTail = ({
  isDedicatedAgentConversation,
  onOpenThoughtProcess,
  onReply,
  pendingMessages,
  renderContent,
  resolveAgentIdentity,
  thinkingSurface,
  token,
}: ChannelLiveStreamTailProps) => {
  const bottomPendingEntries = useMemo(
    () =>
      thinkingSurface === 'thread'
        ? pendingMessages
        : pendingMessages.filter((entry) => entry.rootMessageId == null),
    [pendingMessages, thinkingSurface],
  )

  if (bottomPendingEntries.length === 0) return null

  return (
    <>
      {bottomPendingEntries.filter((entry) => entry.content.length > 0).map((entry) => {
        const { agent, name } = resolveAgentIdentity(entry.agentId)
        return (
          <StreamingMessageRow
            key={entry.runId}
            agent={agent}
            displayName={name}
            entry={entry}
            isDedicatedAgentConversation={isDedicatedAgentConversation}
            renderContent={renderContent}
            token={token}
          />
        )
      })}
      {/* Work can continue after a post. Every active bubble follows the latest
          visible text, including text from another run on this surface. */}
      {bottomPendingEntries.map((entry) => {
        const { agent, name } = resolveAgentIdentity(entry.agentId)
        return (
          <ThinkingBubble
            key={entry.runId}
            agent={agent}
            agentName={name}
            entry={entry}
            token={token}
            variant="full"
            onOpen={onOpenThoughtProcess}
            onReply={onReply ? () => onReply(entry) : undefined}
          />
        )
      })}
    </>
  )
}
