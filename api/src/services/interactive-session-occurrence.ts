import { createHash } from 'node:crypto'
import type { PrismaClient } from '@prisma/client'

export type SessionStart = {
  source: 'site_member' | 'site_host' | 'realtime_voice' | 'telephone'
  agentId: string
  organizationId: string
  teamId: string
  responsibleUserId: string
  responsibleSubject: string
  effectiveActorId: string
  standingAuthorizationId?: string
  invokingSubject?: string | null
  scope: Array<string | number | null>
}

const digest = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex')

/** Source-specific access is checked by the caller. A delivery records that decision,
 * never grants resource access, and contains no page text, phone numbers or credentials. */
export async function verifySessionOccurrence(db: PrismaClient, id: string, start: SessionStart, create: boolean) {
  if (![start.responsibleUserId, start.responsibleSubject, start.teamId, start.effectiveActorId].every(Boolean)) {
    return false
  }
  const binding = {
    responsibleUserId: start.responsibleUserId, responsibleSubject: start.responsibleSubject,
    effectiveActorId: start.effectiveActorId, organizationId: start.organizationId, teamId: start.teamId,
    standingAuthorizationId: start.standingAuthorizationId ?? null, invokingSubject: start.invokingSubject ?? null,
    scopeDigest: digest(start.scope),
  }
  const managedSourceKey = 'interactive:' + digest([start.source, start.agentId, binding.organizationId,
    binding.teamId, binding.responsibleUserId])
  return db.$transaction(async tx => {
    if (create) {
      await tx.agentTrigger.createMany({ data: { managedSourceKey, agentId: start.agentId, type: 'event',
        config: { createdByUserId: start.responsibleUserId, interactiveSource: start.source } }, skipDuplicates: true })
      const trigger = await tx.agentTrigger.findUniqueOrThrow({ where: { managedSourceKey },
        select: { id: true, enabled: true, status: true, retiredAt: true } })
      if (!trigger.enabled || trigger.status !== 'active' || trigger.retiredAt) return false
      await tx.agentTriggerDelivery.createMany({ data: { id, triggerId: trigger.id, source: start.source,
        dedupeKey: id, status: 'delivered', deliveredAt: new Date(), payload: binding }, skipDuplicates: true })
    }
    const rows = await tx.$queryRaw<Array<{ admitted: boolean }>>`
      SELECT EXISTS (SELECT 1 FROM agent_trigger_deliveries d JOIN agent_triggers t ON t.id = d.trigger_id
        WHERE d.id = ${id}::uuid AND d.dedupe_key = ${id} AND t.managed_source_key = ${managedSourceKey}
          AND t.agent_id = ${start.agentId}::uuid AND t.retired_at IS NULL AND t.type = 'event'
          AND d.source = ${start.source} AND d.status = 'delivered' AND d.payload = ${JSON.stringify(binding)}::jsonb
          AND launch_delivery_is_current(d.id,t.id)) AS admitted`
    return rows[0]?.admitted === true
  })
}
