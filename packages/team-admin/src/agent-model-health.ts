import { Prisma, type PrismaClient } from '@prisma/client'
import { agentModelHealthAlertKey, isAgentModelFailure, type AgentModelHealthAlertMetadata } from '@nessie/schemas'

/**
 * An agent's AI model owns the way its owner finds out that it stopped
 * answering (docs/standards/capability-health-alerts.md → "An agent's AI
 * model"). An unattended run that fails posts nothing, so without this an
 * agent on a schedule or a ticket goes quiet and nobody is told why.
 */

/**
 * Record that a run failed because the agent's model could not answer. The one
 * conditional UPDATE is the claim: only the first failure since the model last
 * worked passes it, and only that one rings. A person's own local model has its
 * own health (`local_inference_health`) and is left out.
 *
 * `toldUserId` is the person this run already answered with the failure. When
 * they own the agent the bell has nothing to add.
 */
export const noteAgentModelFailure = async (
  prisma: PrismaClient,
  input: { agentId: string; reason: string; toldUserId: string | null },
): Promise<void> => {
  if (!isAgentModelFailure(input.reason)) return
  await prisma.$transaction(async (tx) => {
    const claimed = (await tx.$queryRaw<Array<{
      healthRevision: number; organizationId: string | null; ownerUserId: string | null
    }>>(Prisma.sql`
      UPDATE agents
      SET model_health_reason = ${input.reason}, model_health_revision = model_health_revision + 1
      WHERE id = ${input.agentId}::uuid
        AND deleted_at IS NULL
        AND local_inference_binding_id IS NULL
        AND model_health_reason IS NULL
      RETURNING model_health_revision AS "healthRevision", organization_id::text AS "organizationId",
        owner_user_id::text AS "ownerUserId"`))[0]
    if (!claimed?.organizationId || !claimed.ownerUserId || claimed.ownerUserId === input.toldUserId) return
    await tx.userAlert.createMany({
      data: [{
        organizationId: claimed.organizationId,
        userId: claimed.ownerUserId,
        kind: 'agent_model_health',
        actorAgentId: input.agentId,
        eventKey: agentModelHealthAlertKey(input.agentId, claimed.healthRevision),
        metadata: { reason: input.reason } satisfies AgentModelHealthAlertMetadata,
      }],
      skipDuplicates: true,
    })
  })
}

/**
 * A run ended well, so the model answers again. The row it rang goes with the
 * reason, or the next outage would show it again beside its own. Both happen
 * under the agent's row lock, so a failure in another thread that claims a new
 * outage meanwhile keeps the row it writes.
 */
export const noteAgentModelWorks = async (prisma: PrismaClient, agentId: string): Promise<void> => {
  const failing = { id: agentId, modelHealthReason: { not: null } }
  if (await prisma.agent.count({ where: failing }) === 0) return
  await prisma.$transaction(async (tx) => {
    const cleared = await tx.$executeRaw(Prisma.sql`
      UPDATE agents SET model_health_reason = NULL
      WHERE id = ${agentId}::uuid AND model_health_reason IS NOT NULL`)
    if (cleared === 0) return
    await tx.userAlert.deleteMany({ where: { actorAgentId: agentId, kind: 'agent_model_health' } })
  })
}
