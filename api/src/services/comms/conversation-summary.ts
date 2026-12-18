import { isPrivateOutboxBinding } from '@nessie/team-admin'
import { NESSIE_SUPPORT_NAME } from '@nessie/schemas'
import type {
  CommsAutomation, CommsConversationSummary, CommsEndpoint, CommsLatestDelivery, CommsLatestMessage,
  CommsLifecycleStage,
} from '@nessie/schemas'

import { commsCustomerPictureUrl, commsCustomerSeed } from './overview.js'

type SummaryStream = {
  streamId: string
  stream: {
    endpointId: string
    customerAddress: string
    /** A Meta customer's name; their address is a Page-scoped id nobody can read. */
    customerDisplayName: string | null
    /** Their network picture, stored by the profile lookup (Facebook, Instagram). */
    customerPictureAttachmentId: string | null
    endpoint: {
      provider: CommsEndpoint['provider']
      audience: CommsConversationSummary['audience']
      externalAccountId?: string
    }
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

/** Personal wins over team, except private Outbox bindings whose replied customer threads belong to the team queue. */
const summaryAudience = (streams: SummaryStream[]): CommsConversationSummary['audience'] => {
  const audiences = streams.map(({ stream }) => (
    stream.endpoint.audience === 'personal'
    && stream.endpoint.externalAccountId
    && isPrivateOutboxBinding(stream.endpoint.externalAccountId)
      ? 'team'
      : stream.endpoint.audience
  ))
  if (audiences.includes('personal')) return 'personal'
  return audiences.length > 0 && audiences.every(audience => audience === 'team') ? 'team' : null
}

/**
 * One conversation as the Inbox list and the open conversation both describe
 * it. The account, customer and network are the first stream's, by stream id,
 * whichever order the caller loaded the streams in. `automation` is what the
 * channel's agent is doing with it (`services/comms/automation.ts`). Without a
 * contact, a Meta customer is named by their provider name, never their
 * Page-scoped id. `unreadCount` is the viewer's own and `lifecycle` is read as
 * the viewer, so a summary is never one person's answer for another.
 */
export const commsConversationSummary = (
  conversation: SummarySource,
  assignedUserLabel: string | null,
  latest: { message: CommsLatestMessage | null; delivery: CommsLatestDelivery | null },
  /** The first stream's contact, when its identity has one (contact-identities/api.md §2). */
  contact: { id: string; label: string } | null,
  automation: CommsAutomation,
  viewer: { unreadCount: number; lifecycle: CommsLifecycleStage | null },
): CommsConversationSummary => {
  const first = [...conversation.streams].sort((left, right) =>
    left.streamId.localeCompare(right.streamId))[0]!.stream
  // A captured identity initially uses its transport address as a fallback
  // label. A later provider profile name is more useful until a CRM name or
  // another actual contact name replaces that fallback.
  const contactLabel = contact?.label && contact.label !== first.customerAddress
    ? contact.label : null
  return {
    id: conversation.id,
    topic: conversation.topic,
    state: conversation.state,
    endpointId: first.endpointId,
    audience: summaryAudience(conversation.streams),
    provider: first.endpoint.provider,
    customerLabel: first.endpoint.provider === 'nessie' ? first.customerDisplayName ?? NESSIE_SUPPORT_NAME
      : contactLabel ?? first.customerDisplayName ?? (contact?.label || first.customerAddress),
    contactId: contact?.id ?? null,
    customerSeed: contact?.id ?? commsCustomerSeed(first.customerAddress),
    pictureUrl: commsCustomerPictureUrl(first.customerPictureAttachmentId),
    latestMessage: latest.message,
    latestDelivery: latest.delivery,
    assignedUserId: conversation.assignedUserId,
    assignedUserLabel,
    latestMessageAt: conversation.latestMessageAt?.toISOString() ?? null,
    oldestNeedsReplyAt: conversation.oldestNeedsReplyAt?.toISOString() ?? null,
    resolutionOutcome: conversation.resolutionOutcome,
    revision: conversation.revision,
    automation,
    unreadCount: viewer.unreadCount,
    lifecycle: viewer.lifecycle,
  }
}
