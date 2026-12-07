import {
  ApprovalNeededEventSchema, ApprovalRequestRecordSchema, ApprovalResolvedEventSchema, ExecutorStatusChangedSchema,
} from '@nessie/schemas'
import type { DocumentDeliveryIdentity, RealtimeDeliveryEntitlements } from './delivery-entitlements.js'
import { canDeliverExecutorSessionEvent } from './executor-session-delivery.js'

/** Apply resource-specific access after matching the recipient's subscription, including on replay. */
export const canReadUserEvent = async (
  connection: DocumentDeliveryIdentity, message: { event: string; data: unknown },
  entitlements?: Partial<RealtimeDeliveryEntitlements>, sessionScoped = false,
): Promise<boolean> => {
  if (!await canDeliverExecutorSessionEvent(message, connection, entitlements,
    sessionScoped)) return false
  if (message.event === 'approval.needed' || message.event === 'approval.resolved') {
    const schema = message.event === 'approval.needed' ? ApprovalNeededEventSchema : ApprovalResolvedEventSchema
    const parsed = schema.safeParse(message.data)
    if (!parsed.success || !ApprovalRequestRecordSchema.shape.id.safeParse(parsed.data.approvalId).success) return false
    return await entitlements?.canAccessApprovalEvent?.({
      approvalId: parsed.data.approvalId, organizationId: connection.organizationId,
      teamId: connection.teamId, userId: connection.userId, uoaIdentity: connection.uoaIdentity,
    }) ?? false
  }
  const presence = message.event === 'executor.status.changed' ? ExecutorStatusChangedSchema.safeParse(message.data) : null
  if (presence && !presence.success) return false
  const executorId = presence?.success ? presence.data.executorId : null
  if (executorId && !(await entitlements?.canAccessExecutorEvent?.({
      executorId,
      organizationId: connection.organizationId, teamId: connection.teamId, userId: connection.userId,
      uoaIdentity: connection.uoaIdentity,
    }))) return false
  return true
}
