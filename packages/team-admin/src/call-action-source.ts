import { createHash } from 'node:crypto'
import { UoaSessionIdentitySchema } from '@nessie/schemas'

export type CallActionSubscription = {
  id: string; organizationId: string; userId: string; endpoint: string; p256dh: string; auth: string
  uoaIdentity: unknown; createdAt: Date; lastSeenAt: Date
}

/** Public digest only. Never place subscription secrets or the original proof in an action token. */
export const callActionSubscriptionDigest = (subscription: CallActionSubscription): string => {
  const identity = subscription.uoaIdentity === null ? null : UoaSessionIdentitySchema.parse(subscription.uoaIdentity)
  return createHash('sha256').update(JSON.stringify([
    'nessie.call-action.webpush.v3', subscription.id, subscription.organizationId, subscription.userId,
    subscription.endpoint, subscription.p256dh, subscription.auth,
    subscription.createdAt.toISOString(), subscription.lastSeenAt.toISOString(), identity,
  ])).digest('hex')
}

export const callActionTargetDigest = (call: {
  id: string; channelId: string; startedById: string; startedAt: Date; meetingUri: string | null
  provider: string; roomId: string | null
  ringExpiresAt: Date | null
}): string => createHash('sha256').update(JSON.stringify([
  'nessie.call-target.v3', call.id, call.channelId, call.startedById,
  call.startedAt.toISOString(), call.provider, call.roomId, call.meetingUri, call.ringExpiresAt?.toISOString(),
])).digest('hex')
