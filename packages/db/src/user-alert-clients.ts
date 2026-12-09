import type { Prisma } from '@prisma/client'
import { COMMS_CUSTOMER_ATTENTION_REASONS } from '@nessie/schemas'
import type { UserAlertVisibilityInput } from './user-alert-authority.js'

/**
 * The pause each conversation reason of a `clients_attention` alert stands
 * for, as `CommsConversation.automationPausedReason` records it: an agent's
 * handover is `agent`; a reply limit or a grantor who no longer manages the
 * channel is `limit` or `authority`. A person's own takeover (`person`)
 * alerts nobody. The writer and the bell read this one table.
 */
export const CLIENTS_ATTENTION_PAUSE_REASONS = {
  agent_needs_help: ['agent'],
  auto_replies_paused: ['limit', 'authority'],
} as const satisfies Record<'agent_needs_help' | 'auto_replies_paused', readonly string[]>

/** A conversation still paused for `reason`'s pause, with nobody assigned. */
const clientsConversationStillPaused = (
  reason: keyof typeof CLIENTS_ATTENTION_PAUSE_REASONS,
  organizationId: string,
): Prisma.UserAlertWhereInput => ({
  metadata: { path: ['reason'], equals: reason },
  commsConversation: {
    is: {
      organizationId,
      assignedUserId: null,
      automationPausedAt: { not: null },
      automationPausedReason: { in: [...CLIENTS_ATTENTION_PAUSE_REASONS[reason]] },
    },
  },
})

/** The `clients_attention` arm of `visibleUserAlertWhere`. */
export const clientsAttentionAlertVisibility = (input: UserAlertVisibilityInput): Prisma.UserAlertWhereInput => ({
  // A Clients channel that needs reconnecting, or a conversation an agent
  // handed over or stopped answering. It surfaces while its recipient
  // still holds a grant on the channel, the channel is not disconnected,
  // and the cause still stands: the channel still needs reconnecting, or
  // the conversation is still paused for the reason the alert names with
  // nobody assigned. Reconnecting, taking the conversation over or
  // resuming automatic replies stops it surfacing with nothing to delete;
  // deleting the channel or the conversation cascades the row away.
  kind: 'clients_attention',
  commsEndpoint: {
    is: {
      organizationId: input.organizationId,
      status: { not: 'disconnected' },
      grants: { some: { userId: input.userId } },
    },
  },
  OR: [
    {
      commsConversationId: null,
      commsEndpoint: { is: { organizationId: input.organizationId, syncHealthCode: 'provider_needs_reauthorization' } },
    },
    {
      // A customer service that paused itself: shown while one of the
      // channel's services is still paused for its health, so a manager
      // re-saving it clears the row without a delete.
      commsConversationId: null,
      metadata: { path: ['reason'], equals: 'service_paused' },
      commsEndpoint: { is: { organizationId: input.organizationId, services: { some: {
        organizationId: input.organizationId, pausedAt: { not: null }, healthReason: { not: null },
      } } } },
    },
    clientsConversationStillPaused('agent_needs_help', input.organizationId),
    clientsConversationStillPaused('auto_replies_paused', input.organizationId),
    {
      // A website chat whose automatic replies reached its managers' number: a fact about that day, with
      // replies going on, so it shows while the reader holds a grant on the channel.
      commsConversationId: null,
      metadata: { path: ['reason'], equals: 'website_chat_busy' },
    },
    {
      // A customer run's alert (docs/standards/clients-records.md): replies go on, so it shows while
      // nobody, or the reader as its assignee, has taken the conversation over.
      OR: COMMS_CUSTOMER_ATTENTION_REASONS.map((reason) => ({ metadata: { path: ['reason'], equals: reason } })),
      AND: [{ OR: [null, input.userId].map((assignedUserId) =>
        ({ commsConversation: { is: { organizationId: input.organizationId, assignedUserId } } })) }],
    },
  ],
})
