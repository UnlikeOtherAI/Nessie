import type { PrismaClient } from '@prisma/client'
import { writeAuditEntryInTransaction } from '@nessie/db'
import { UpsertAgentSpecialistBodySchema, type AuthorizedActionContext, type UpsertAgentSpecialistBody } from '@nessie/schemas'
import { cancelAgentDelegations } from './agent-delegation-cancel.js'
import { AgentSpecialistError, requireSpecialistAgent, resolveSpecialistViewer } from './agent-specialist-access.js'
import { loadAgentSpecialistGraph } from './agent-specialist-graph.js'

/** Structural graph validation; no interpretation of assignment prose. */
export const specialistEdgeCreatesCycle = (
  edges: ReadonlyArray<{ coordinatorAgentId: string; specialistAgentId: string }>,
  coordinatorAgentId: string,
  specialistAgentId: string,
): boolean => {
  const seen = new Set<string>()
  const queue = [specialistAgentId]
  for (let index = 0; index < queue.length; index++) {
    const id = queue[index]!
    if (id === coordinatorAgentId) return true
    if (seen.has(id)) continue
    seen.add(id)
    for (const edge of edges) if (edge.coordinatorAgentId === id) queue.push(edge.specialistAgentId)
  }
  return false
}

export const upsertAgentSpecialist = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  coordinatorAgentId: string,
  specialistAgentId: string,
  input: UpsertAgentSpecialistBody,
) => {
  const body = UpsertAgentSpecialistBodySchema.parse(input)
  const initial = await resolveSpecialistViewer(prisma, context)
  await prisma.$transaction(async (tx) => {
    // Serializes both opposite-edge creates and re-enabling dormant edges.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`agent-specialists:${initial.actor.organizationId}`}, 0))`
    const viewer = await resolveSpecialistViewer(tx, context)
    const coordinator = await requireSpecialistAgent(tx, viewer, coordinatorAgentId)
    const target = await requireSpecialistAgent(tx, viewer, specialistAgentId)
    if (!await viewer.canEdit(coordinator) || !await viewer.canEdit(target)) {
      throw new AgentSpecialistError('SPECIALIST_ENLISTMENT_DENIED', 'You must be allowed to edit both agents to connect them.')
    }
    const edges = await tx.agentSpecialist.findMany({
      where: { organizationId: viewer.actor.organizationId },
      select: { coordinatorAgentId: true, specialistAgentId: true },
    })
    if (specialistEdgeCreatesCycle(edges, coordinatorAgentId, specialistAgentId)) {
      throw new AgentSpecialistError('SPECIALIST_CYCLE', 'This relationship would create a delegation cycle.', 409)
    }
    const actorContext = {
      actor: { actorType: 'user' as const, actorId: viewer.actor.userId },
      tenant: { organizationId: viewer.actor.organizationId, ...(viewer.teamId ? { teamId: viewer.teamId } : {}) },
      actionContext: {
        requestId: context.actionContext.requestId,
        ...(context.actionContext.uoaIdentity ? { uoaIdentity: context.actionContext.uoaIdentity } : {}),
      },
    }
    const authorization = {
      createdByUserId: viewer.actor.userId, targetOwnerUserId: target.ownerUserId,
      enlistmentActorContext: actorContext,
    }
    const relationship = await tx.agentSpecialist.upsert({
      where: { coordinatorAgentId_specialistAgentId: { coordinatorAgentId, specialistAgentId } },
      create: {
        organizationId: viewer.actor.organizationId, coordinatorAgentId, specialistAgentId, ...body, ...authorization,
      },
      update: { ...body, ...authorization, revision: { increment: 1 } },
    })
    if (!body.enabled) await cancelAgentDelegations(tx, {
      organizationId: viewer.actor.organizationId, cancelledByUserId: viewer.actor.userId,
      relationshipId: relationship.id,
    })
    await writeAuditEntryInTransaction(tx, {
      organizationId: viewer.actor.organizationId, actorType: 'user', actorId: viewer.actor.userId,
      action: 'agent.specialist_configured', resourceType: 'agent', resourceId: coordinatorAgentId,
      outcome: 'success', requestId: context.actionContext.requestId,
      metadata: { specialistAgentId, relationshipId: relationship.id, enabled: body.enabled },
    })
  }, { timeout: 30_000 })
  return loadAgentSpecialistGraph(prisma, context, coordinatorAgentId)
}

export const removeAgentSpecialist = async (
  prisma: PrismaClient,
  context: AuthorizedActionContext,
  coordinatorAgentId: string,
  specialistAgentId: string,
) => {
  const viewer = await resolveSpecialistViewer(prisma, context)
  const coordinator = await prisma.agent.findFirst({ where: { AND: [viewer.where], id: coordinatorAgentId } })
  const target = await prisma.agent.findFirst({ where: { AND: [viewer.where], id: specialistAgentId } })
  if (!(coordinator && await viewer.canEdit(coordinator)) && !(target && await viewer.canEdit(target))) {
    throw new AgentSpecialistError('SPECIALIST_REMOVE_DENIED', 'Only an editor of either agent can remove this relationship.')
  }
  await prisma.$transaction(async (tx) => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`agent-specialists:${viewer.actor.organizationId}`}, 0))`
    const current = await resolveSpecialistViewer(tx, context)
    const currentCoordinator = await tx.agent.findFirst({ where: { AND: [current.where], id: coordinatorAgentId } })
    const currentTarget = await tx.agent.findFirst({ where: { AND: [current.where], id: specialistAgentId } })
    if (!(currentCoordinator && await current.canEdit(currentCoordinator))
      && !(currentTarget && await current.canEdit(currentTarget))) {
      throw new AgentSpecialistError('SPECIALIST_REMOVE_DENIED', 'Only an editor of either agent can remove this relationship.')
    }
    const relationship = await tx.agentSpecialist.findFirst({
      where: { organizationId: viewer.actor.organizationId, coordinatorAgentId, specialistAgentId },
    })
    if (!relationship) return
    await cancelAgentDelegations(tx, {
      organizationId: viewer.actor.organizationId, cancelledByUserId: viewer.actor.userId,
      relationshipId: relationship.id,
    })
    await tx.agentSpecialist.delete({ where: { id: relationship.id } })
    await writeAuditEntryInTransaction(tx, {
      organizationId: viewer.actor.organizationId, actorType: 'user', actorId: viewer.actor.userId,
      action: 'agent.specialist_removed', resourceType: 'agent', resourceId: coordinatorAgentId,
      outcome: 'success', requestId: context.actionContext.requestId,
      metadata: { specialistAgentId, relationshipId: relationship.id },
    })
  }, { timeout: 30_000 })
  return loadAgentSpecialistGraph(prisma, context, coordinator ? coordinatorAgentId : specialistAgentId)
}
