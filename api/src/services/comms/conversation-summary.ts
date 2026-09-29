import type { CommsConversationSummary, CommsEndpoint, CommsLatestMessage } from '@nessie/schemas'

import { commsCustomerSeed } from './overview.js'

type SummaryStream = {
  streamId: string
  stream: { endpointId: string; customerAddress: string; endpoint: { provider: CommsEndpoint['provider'] } }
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
 * whichever order the caller loaded the streams in.
 */
export const commsConversationSummary = (
  conversation: SummarySource,
  assignedUserLabel: string | null,
  latestMessage: CommsLatestMessage | null,
  /** The first stream's contact, when its identity has one (contact-identities/api.md §2). */
  contact: { id: string; label: string } | null,
): CommsConversationSummary => {
  const first = [...conversation.streams].sort((left, right) =>
    left.streamId.localeCompare(right.streamId))[0]!.stream
  return {
    id: conversation.id,
    topic: conversation.topic,
    state: conversation.state,
    endpointId: first.endpointId,
    provider: first.endpoint.provider,
    customerLabel: contact?.label ?? first.customerAddress,
    contactId: contact?.id ?? null,
    customerSeed: contact?.id ?? commsCustomerSeed(first.customerAddress),
    latestMessage,
    assignedUserId: conversation.assignedUserId,
    assignedUserLabel,
    latestMessageAt: conversation.latestMessageAt?.toISOString() ?? null,
    oldestNeedsReplyAt: conversation.oldestNeedsReplyAt?.toISOString() ?? null,
    resolutionOutcome: conversation.resolutionOutcome,
    revision: conversation.revision,
  }
}
