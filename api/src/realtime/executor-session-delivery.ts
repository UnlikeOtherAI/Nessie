import { ExecutorSessionChangedSchema } from '@nessie/schemas'
import type { DocumentDeliveryIdentity, RealtimeDeliveryEntitlements } from './delivery-entitlements.js'

/** A grant addressed by the publisher is only a candidate, never human admission. */
export const canDeliverExecutorSessionEvent = async (
  message: { event: string; data: unknown }, viewer: DocumentDeliveryIdentity,
  entitlements?: Partial<RealtimeDeliveryEntitlements>, sessionScoped = false,
): Promise<boolean> => {
  if (message.event !== 'executor.session.changed') return !sessionScoped
  const parsed = ExecutorSessionChangedSchema.safeParse(message.data)
  if (!parsed.success || !viewer.teamId || !entitlements?.canAccessExecutorSessionEvent) return false
  return entitlements.canAccessExecutorSessionEvent({
    organizationId: viewer.organizationId, userId: viewer.userId, teamId: viewer.teamId,
    uoaIdentity: viewer.uoaIdentity,
    executorId: parsed.data.executorId, sessionId: parsed.data.sessionId,
  })
}
