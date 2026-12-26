import {
  ApprovalNeededEventSchema, ApprovalRequestRecordSchema, ApprovalResolvedEventSchema, CallInviteUpdatedEventSchema,
  ExecutorStatusChangedSchema,
} from '@nessie/schemas'
import type { DocumentDeliveryIdentity, RealtimeDeliveryEntitlements } from './delivery-entitlements.js'
import { canDeliverExecutorSessionEvent } from './executor-session-delivery.js'

function sectionForEvent({ event, data }: { event: string; data: unknown }) {
  const kind = data && typeof data === 'object' && 'kind' in data ? data.kind : undefined
  if (event === 'directory.updated') {
    if (kind === 'project') return 'projects'
    if (['contact-list', 'comms-endpoint', 'connected-mail-account', 'crm-stages'].some(value => value === kind)) return 'comms'
  }
  if (event.startsWith('comms.') || event.startsWith('mail.')) return 'comms'
  if (event.startsWith('task.') || event === 'dashboard.updated' || event === 'board.updated'
    || event === 'alert.created' && kind === 'task_assigned') return 'projects'
  if (event.startsWith('integration.')) return 'admin'
  return undefined
}

/** Apply resource-specific access after matching the recipient's subscription, including on replay. */
export const canReadUserEvent = async (
  connection: DocumentDeliveryIdentity, message: { event: string; data: unknown },
  entitlements?: Partial<RealtimeDeliveryEntitlements>, sessionScoped = false,
): Promise<boolean> => {
  const section = sectionForEvent(message)
  if (section && entitlements?.canAccessSection
    && !await entitlements.canAccessSection(connection, section)) return false
  if (!await canDeliverExecutorSessionEvent(message, connection, entitlements,
    sessionScoped)) return false
  if (message.event === 'call.invite.updated') {
    const invite = CallInviteUpdatedEventSchema.safeParse(message.data)
    return invite.success && (await entitlements?.canAccessCallInviteEvent?.({ ...connection,
      callId: invite.data.callId, inviteeId: invite.data.userId }) ?? false)
  }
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
