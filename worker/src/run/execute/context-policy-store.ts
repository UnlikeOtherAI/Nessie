import { ContextPolicySchema, contextPolicyHash } from '@deep/agent'
import type { PrismaClient } from '@prisma/client'
import type { AgentEditActor } from '@nessie/runtime'
import { DEFAULT_CONTEXT_POLICY, requireContextPolicyOwner } from './context-policy-read.js'
import { verifyContextPolicyExperiment } from './context-policy-experiment.js'

/** Explicit machine-only configuration; no scheduler or policy experiment is enabled by default. */
export const setContextPolicyLearning = async (prisma: PrismaClient, actor: AgentEditActor,
  agentId: string, enabled: boolean): Promise<void> => {
  await requireContextPolicyOwner(prisma, actor, agentId)
  await prisma.agent.update({ where: { id: agentId }, data: { contextLearningEnabled: enabled } })
}

/** Compare-and-swap only after the service recomputes the gate from durable actual evidence. */
export const activateContextPolicy = async (prisma: PrismaClient, actor: AgentEditActor,
  input: { agentId: string; revision: string; expectedRevision: string | null }): Promise<void> => {
  await requireContextPolicyOwner(prisma, actor, input.agentId)
  const revision = await prisma.agentContextPolicyRevision.findFirstOrThrow({ where: {
    revision: input.revision, agentId: input.agentId, organizationId: actor.organizationId, teamId: actor.teamId! } })
  const experiment = await prisma.contextPolicyExperiment.findUniqueOrThrow({ where: { id: revision.experimentId } })
  if (experiment.status !== 'candidate' || revision.status !== 'candidate') throw new Error('Policy is not an evaluated candidate')
  await verifyContextPolicyExperiment(prisma, actor, revision.experimentId)
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`context-policy:${input.agentId}`}, 0))`
    const agent = await requireContextPolicyOwner(tx, actor, input.agentId)
    const currentCandidate = await tx.agentContextPolicyRevision.findUniqueOrThrow({
      where: { revision: input.revision } })
    const currentExperiment = await tx.contextPolicyExperiment.findUniqueOrThrow({
      where: { id: revision.experimentId } })
    if (currentCandidate.status !== 'candidate' || currentExperiment.status !== 'candidate') {
      throw new Error('Policy candidate changed before activation')
    }
    if (!agent.contextLearningEnabled || agent.activeContextPolicyRevision !== input.expectedRevision
      || revision.parentRevision !== (input.expectedRevision ?? DEFAULT_CONTEXT_POLICY.revision)) {
      throw new Error('Context policy activation changed or learning is disabled')
    }
    if (input.expectedRevision) await tx.agentContextPolicyRevision.update({
      where: { revision: input.expectedRevision },
      data: { status: 'retired' } })
    await tx.agentContextPolicyRevision.update({ where: { revision: input.revision }, data: { status: 'active' } })
    await tx.agent.update({ where: { id: input.agentId }, data: { activeContextPolicyRevision: input.revision } })
    await tx.contextPolicyExperiment.update({ where: { id: revision.experimentId }, data: { status: 'approved' } })
  })
}

/** Rollback affects subsequent runs, never mutates admitted view semantics or immutable receipts. */
export const rollbackContextPolicy = async (prisma: PrismaClient, actor: AgentEditActor,
  input: { agentId: string; expectedRevision: string }): Promise<void> => {
  await prisma.$transaction(async tx => {
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`context-policy:${input.agentId}`}, 0))`
    const agent = await requireContextPolicyOwner(tx, actor, input.agentId)
    if (agent.activeContextPolicyRevision !== input.expectedRevision) throw new Error('Context policy changed before rollback')
    const current = await tx.agentContextPolicyRevision.findFirstOrThrow({ where: {
      revision: input.expectedRevision, agentId: input.agentId, organizationId: actor.organizationId,
        teamId: actor.teamId! } })
    const previous = current.parentRevision === DEFAULT_CONTEXT_POLICY.revision ? null : current.parentRevision
    if (previous) {
      const prior = await tx.agentContextPolicyRevision.findFirstOrThrow({ where: { revision: previous,
        agentId: input.agentId, organizationId: actor.organizationId, teamId: actor.teamId! } })
      if (contextPolicyHash(ContextPolicySchema.parse(prior.policy)) !== prior.policyHash) throw new Error('Rollback policy changed')
      await tx.agentContextPolicyRevision.update({ where: { revision: previous }, data: { status: 'active' } })
    }
    await tx.agentContextPolicyRevision.update({ where: { revision: current.revision }, data: { status: 'retired' } })
    await tx.agent.update({ where: { id: input.agentId }, data: { activeContextPolicyRevision: previous } })
  })
}
