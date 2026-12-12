import type { Prisma, PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { EXPLICIT_START_DELIVERY } from '@nessie/team-admin'

export const manualStartDeliveryWhere = { source: EXPLICIT_START_DELIVERY }
export const withoutManualStarts = { deliveries: { none: manualStartDeliveryWhere } }

type ManualStartViewer = { organizationId: string; teamId: string; userId: string }

export const manualTriggerDedupeNamespace = (viewer: ManualStartViewer): string =>
  `manual:${viewer.organizationId}:${viewer.teamId}:${viewer.userId}`

export const manualStartViewer = (actor: AuthorizedActionContext): ManualStartViewer | null =>
  actor.actor.actorType === 'user' ? {
    organizationId: actor.tenant.organizationId,
    teamId: selectedTeamIdOf(actor.tenant),
    userId: actor.actor.actorId,
  } : null

export const ownManualStartDeliveryWhere = (viewer: ManualStartViewer): Prisma.AgentTriggerDeliveryWhereInput => ({
  ...manualStartDeliveryWhere,
  AND: [
    { payload: { path: ['organizationId'], equals: viewer.organizationId } },
    { payload: { path: ['teamId'], equals: viewer.teamId } },
    { payload: { path: ['actorId'], equals: viewer.userId } },
  ],
})

/** Preserve ordinary workflow trigger references and redact other people's receipts. */
export const discloseWorkflowRunTriggerRefs = async <
  Record extends { triggerId?: string | null | undefined; triggerDeliveryId?: string | null | undefined },
>(prisma: PrismaClient, actor: AuthorizedActionContext, records: Record[])
  : Promise<Array<Record & { privateManualStart?: boolean }>> => {
  const triggerIds = [...new Set(records.flatMap(record => record.triggerId ? [record.triggerId] : []))]
  if (!triggerIds.length) return records
  const viewer = manualStartViewer(actor)
  const receipts = await prisma.agentTrigger.findMany({
    where: { id: { in: triggerIds }, deliveries: { some: manualStartDeliveryWhere } },
    select: { id: true, deliveries: { where: viewer ? ownManualStartDeliveryWhere(viewer)
      : { id: { in: [] } }, take: 1, select: { id: true } } },
  })
  const ownerReceipts = new Map(receipts.map(row => [row.id, row.deliveries[0]?.id]))
  return records.map(record => {
    if (!record.triggerId || !ownerReceipts.has(record.triggerId)) return record
    const deliveryId = ownerReceipts.get(record.triggerId)
    return deliveryId && deliveryId === record.triggerDeliveryId
      ? { ...record, privateManualStart: true }
      : { ...record, triggerId: undefined, triggerDeliveryId: undefined }
  })
}
