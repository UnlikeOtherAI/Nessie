import type { Prisma } from '@prisma/client'
import { QueueRetryAfterError, type HumanAuthorityAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema, isAdminRole } from '@nessie/schemas'

export type OpenEventPublisher = {
  queueJobId?: string
  canCommit: (tx: Prisma.TransactionClient) => Promise<boolean>
}

/** Source authority only. The configured Trigger still decides the run's identity. */
export async function prepareOpenEventPublisher(
  origin: unknown, admission: HumanAuthorityAdmission | undefined, queueJobId?: string,
): Promise<OpenEventPublisher> {
  const refuse = { queueJobId, canCommit: async () => false }
  const parsed = AuthorizedActionContextSchema.shape.actionContext.shape.authorizerOrigin.unwrap().safeParse(origin)
  if (!parsed.success) return refuse
  const scope = parsed.data
  if (!scope.uoaIdentity) return { queueJobId, canCommit: async tx => {
    const active = await tx.$queryRaw<{ id: string }[]>`
      SELECT om.id FROM organization_members om JOIN team_members tm ON tm.user_id = om.user_id
      JOIN users u ON u.id = om.user_id JOIN organizations o ON o.id = om.organization_id
      JOIN teams t ON t.id = tm.team_id JOIN projects p ON p.id = t.project_id
      WHERE om.user_id = ${scope.userId}::uuid AND om.organization_id = ${scope.organizationId}::uuid
        AND tm.team_id = ${scope.teamId}::uuid AND p.organization_id = o.id
        AND om.deactivated_at IS NULL AND om.role IN ('owner','admin') AND NOT t.system_managed
        AND u.uoa_sub IS NULL AND o.external_org_id IS NULL AND t.external_org_id IS NULL AND t.external_team_id IS NULL
      FOR SHARE OF om, tm, u, o, t, p`
    return active.length === 1
  } }
  if (!admission) return refuse
  const { decision, receipt } = await admission.prepare(scope, { fresh: true })
  if (decision.status === 'unavailable') throw new QueueRetryAfterError('Event publisher authority is unavailable.', 5000)
  if (!receipt || decision.status !== 'allowed' || decision.entitlements.kind !== 'uoa'
    || !isAdminRole(decision.entitlements.organizationRole)) return refuse
  return { queueJobId, canCommit: async tx => {
    const current = await admission.consume(tx, scope, receipt)
    if (current.status === 'expired' || current.status === 'unavailable') {
      throw new QueueRetryAfterError('Event publisher authority needs a fresh decision.', 5000)
    }
    return current.status === 'allowed' && current.entitlements.kind === 'uoa'
      && isAdminRole(current.entitlements.organizationRole)
  } }
}

export async function admitOpenEventDelivery(
  tx: Prisma.TransactionClient, input: { publisher?: OpenEventPublisher; trigger: { id: string };
    retry?: { reuseDeliveryId?: string; retryLeaseUntil?: Date } },
): Promise<boolean> {
  if (!input.publisher || await input.publisher.canCommit(tx)) return true
  if (input.retry?.reuseDeliveryId) {
    await tx.agentTriggerDelivery.updateMany({
      where: { id: input.retry.reuseDeliveryId, triggerId: input.trigger.id,
        status: 'failed', nextRetryAt: input.retry.retryLeaseUntil },
      data: { status: 'skipped', nextRetryAt: null, errorMessage: 'event_publisher_no_longer_authorized' },
    })
  }
  return false
}
