import type { RealtimeReplayEvent } from '@nessie/runtime'
import { parseChannelId, parseOrganizationId, parseUserId, type WsScope } from '@nessie/schemas'
import { parseCallDeliveryEvent, type CallDeliveryEvent, type CallDeliveryIdentity } from './call-delivery-records.js'

/** The sole historical calls publisher proves separate, complete singleton audiences. */
export const parseLegacyCallRouting = (event: RealtimeReplayEvent,
  identity: CallDeliveryIdentity): CallDeliveryEvent | null => {
  if (event.deliveryRoutingState !== 'legacy') return null
  const call = parseCallDeliveryEvent(event.payload)
  if (!call || call.event !== event.eventType) return null
  if (call.event === 'call.updated') {
    return event.recipientUserId === null && event.channelId === call.data.channelId ? call : null
  }
  return event.channelId === null && event.recipientUserId === identity.userId ? call : null
}

/** Called only after current calls-domain proof, never a generic first-channel reconstruction. */
export const legacyCallScopes = (event: CallDeliveryEvent, identity: CallDeliveryIdentity): WsScope[] =>
  event.event === 'call.updated' ? [{ kind: 'channel', channelId: parseChannelId(event.data.channelId) }]
    : [{ kind: 'user', organizationId: parseOrganizationId(identity.organizationId),
        userId: parseUserId(identity.userId) }]
