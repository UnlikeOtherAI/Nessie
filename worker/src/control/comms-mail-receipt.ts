import type { NormalizedEvent } from '@nessie/comms-connect'

/** Personal native mail remains provider-live; this is only a replay receipt. */
export const mailArrivalReceipt = (event: NormalizedEvent): NormalizedEvent => ({
  canonicalMessageId: event.canonicalMessageId, version: event.version, isDeleted: event.isDeleted,
  ...(event.editedAt ? { editedAt: event.editedAt } : {}),
  provider: event.provider, externalTenantId: event.externalTenantId,
  conversationId: event.conversationId, messageId: event.messageId,
  ...(event.threadId ? { threadId: event.threadId } : {}),
  eventType: event.eventType, occurredAt: event.occurredAt, visibility: event.visibility,
  participants: [], attachments: [], mentions: [], reactions: [],
})
