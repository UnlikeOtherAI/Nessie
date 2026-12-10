import { createHash } from 'node:crypto'
import type { Prisma } from '@prisma/client'
import { selectedTeamIdOf } from './team-scope.js'
import type { AuthorizedActionContext } from '@nessie/schemas'

export const EXPLICIT_START_DELIVERY = 'explicit_human_start'

type ManualStartTarget =
  | { agentId: string; workflowInstallationId?: never }
  | { agentId?: never; workflowInstallationId: string }

/**
 * Call inside the same transaction that admits and persists the root launch.
 * The caller supplies an action key after checking the target's entitlement.
 * This receipt records who started the action. It grants no execution access.
 */
export const recordManualStartDelivery = async (
  tx: Prisma.TransactionClient,
  actor: AuthorizedActionContext,
  target: ManualStartTarget,
  input: {
    kind: string
    actionKey: string
    subjectId: string
    binding?: Prisma.InputJsonObject
  },
) => {
  if (actor.actor.actorType !== 'user') throw new Error('A manual start requires a human actor')

  const organizationId = actor.tenant.organizationId
  const teamId = selectedTeamIdOf(actor.tenant)
  const actorId = actor.actor.actorId
  const dedupeKey = createHash('sha256').update(JSON.stringify([
    organizationId, teamId, actorId, target.agentId ?? null, target.workflowInstallationId ?? null,
    input.kind, input.subjectId, input.actionKey,
  ])).digest('hex')
  const triggerId = `${dedupeKey.slice(0, 8)}-${dedupeKey.slice(8, 12)}-8${dedupeKey.slice(13, 16)}-a${dedupeKey.slice(17, 20)}-${dedupeKey.slice(20, 32)}`
  await tx.$queryRaw`SELECT 1::int AS locked FROM pg_advisory_xact_lock(
    hashtextextended(${`manual-start:${dedupeKey}`}, 0)
  )`
  const existing = await tx.agentTriggerDelivery.findUnique({
    where: { triggerId_dedupeKey: { triggerId, dedupeKey } },
    select: { id: true, triggerId: true },
  })
  if (existing) return { triggerId: existing.triggerId, triggerDeliveryId: existing.id, replay: true }

  const now = new Date()
  const trigger = await tx.agentTrigger.create({
    data: {
      ...target,
      id: triggerId,
      enabled: false,
      status: 'paused',
      type: 'manual',
      lastFiredAt: now,
    },
    select: { id: true },
  })
  const delivery = await tx.agentTriggerDelivery.create({
    data: {
      triggerId: trigger.id,
      dedupeKey,
      source: EXPLICIT_START_DELIVERY,
      status: 'delivered',
      deliveredAt: now,
      payload: { ...input.binding, kind: input.kind, subjectId: input.subjectId, actorId, organizationId, teamId },
    },
    select: { id: true },
  })
  return { triggerId: trigger.id, triggerDeliveryId: delivery.id, replay: false }
}
