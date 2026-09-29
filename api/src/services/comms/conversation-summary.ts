import type { CommsAutomation, CommsConversationSummary, CommsEndpoint, CommsLatestMessage } from '@nessie/schemas'

type SummaryStream = {
  streamId: string
  stream: {
    endpointId: string
    customerAddress: string
    /** A Meta customer's name; their address is a Page-scoped id nobody can read. */
    customerDisplayName: string | null
    endpoint: { provider: CommsEndpoint['provider'] }
  }
}

type SummarySource = {
  id: string
  topic: string
  state: CommsConversationSummary['state']
  assignedUserId: string | null
  latestMessageAt: Date | null
  oldestNeedsReplyAt: Date | null
  resolutionOutcome: string | null
  revision: number
  streams: SummaryStream[]
}

/**
 * One conversation as the Inbox list and the open conversation both describe
 * it. The account, customer and network are the first stream's, by stream id,
 * whichever order the caller loaded the streams in. `automation` is what the
 * channel's agent is doing with it (`services/comms/automation.ts`).
 */
export const commsConversationSummary = (
  conversation: SummarySource,
  assignedUserLabel: string | null,
  latestMessage: CommsLatestMessage | null,
  automation: CommsAutomation,
): CommsConversationSummary => {
  const first = [...conversation.streams].sort((left, right) =>
    left.streamId.localeCompare(right.streamId))[0]!.stream
  return {
    id: conversation.id,
    topic: conversation.topic,
    state: conversation.state,
    endpointId: first.endpointId,
    provider: first.endpoint.provider,
    customerLabel: first.customerDisplayName ?? first.customerAddress,
    latestMessage,
    assignedUserId: conversation.assignedUserId,
    assignedUserLabel,
    latestMessageAt: conversation.latestMessageAt?.toISOString() ?? null,
    oldestNeedsReplyAt: conversation.oldestNeedsReplyAt?.toISOString() ?? null,
    resolutionOutcome: conversation.resolutionOutcome,
    revision: conversation.revision,
    automation,
  }
}
