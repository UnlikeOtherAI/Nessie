import { Prisma, type PrismaClient } from '@prisma/client'
import { createRememberLearningClient, rememberActorIdentity, requireRememberLiveAuthority } from '@nessie/memory'
import { isAdminActor, type AuthorizedActionContext, type LearningConfiguration,
  type LearningConfigurationResponse } from '@nessie/schemas'

export class LearningConfigurationError extends Error {
  constructor(readonly code: string, readonly status: number) { super(code) }
}

/** Deployment pairing uses the current UOA identity, not a second human account. */
export const checkLearningConnection = async (
  prisma: PrismaClient, actor: AuthorizedActionContext, agentId: string,
) => {
  rememberActorIdentity(actor)
  await requireRememberLiveAuthority(prisma, actor)
  const client = createRememberLearningClient({ prisma }, { actorContext: actor, agentId,
    destinationId: `knowledge:${agentId}`, runId: null })
  await client.call('health', {})
  await client.call('writeHealth', {})
  return { ready: true as const, checkedAt: new Date().toISOString() }
}

export const readLearningConfiguration = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  agentId: string, scope: 'personal' | 'shared', teamId: string | null,
): Promise<LearningConfigurationResponse> => {
  if (actor.actor.actorType !== 'user') throw new LearningConfigurationError('PERSON_REQUIRED', 403)
  const userId = actor.actor.actorId
  if (scope === 'shared' && teamId !== (actor.actionContext.teamId ?? actor.tenant.teamId)) {
    throw new LearningConfigurationError('SELECT_MEMORY_TEAM', 403)
  }
  const row = await prisma.learningCohort.findFirst({ where: {
    organizationId: actor.tenant.organizationId, agentId, scope,
    userId: scope === 'personal' ? userId : null, teamId: scope === 'shared' ? teamId : null,
  } })
  return { configuration: { scope, teamId: scope === 'shared' ? teamId : null,
    mode: row?.mode === 'remember' ? 'remember' : row?.mode === 'disabled' ? 'disabled' : 'legacy',
    processorId: row?.processorId === 'jina' ? 'jina' : null },
  externalTeamId: actor.actionContext.uoaIdentity?.teamId ?? null,
  canManage: scope === 'personal' || isAdminActor(actor),
  identityReady: Boolean(actor.actionContext.uoaIdentity?.subject) }
}

/** One exclusive cutover covers both readers and writers, including first inserts. */
export const writeLearningConfiguration = async (prisma: PrismaClient, actor: AuthorizedActionContext,
  agentId: string, configuration: LearningConfiguration,
): Promise<LearningConfigurationResponse> => {
  const prior = await readLearningConfiguration(prisma, actor, agentId, configuration.scope, configuration.teamId)
  if (!prior.canManage) throw new LearningConfigurationError('MEMORY_CONFIGURATION_DENIED', 403)
  if (configuration.processorId && configuration.mode !== 'remember') throw new LearningConfigurationError('MEMORY_PROCESSOR_REQUIRES_LEARNING', 400)
  if (configuration.mode === 'remember') await checkLearningConnection(prisma, actor, agentId)
  await prisma.$transaction(async tx => {
    await tx.$executeRaw(Prisma.sql`LOCK TABLE learning_cohorts IN EXCLUSIVE MODE`)
    const where = { organizationId: actor.tenant.organizationId, agentId, scope: configuration.scope,
      userId: configuration.scope === 'personal' ? actor.actor.actorId : null,
      teamId: configuration.scope === 'shared' ? configuration.teamId : null }
    const existing = await tx.learningCohort.findFirst({ where })
    const data = { mode: configuration.mode, processorId: configuration.processorId, policyVersion: 'learning-v1' }
    if (existing) await tx.learningCohort.update({ where: { id: existing.id }, data })
    else await tx.learningCohort.create({ data: { ...where, ...data } })
  })
  return readLearningConfiguration(prisma, actor, agentId, configuration.scope, configuration.teamId)
}
