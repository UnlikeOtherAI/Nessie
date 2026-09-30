import type { PrismaClient } from '@prisma/client'
import { CohortSchema, type Cohort } from '@remember-ninja/learning'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { rememberActorIdentity } from './remember-identity.js'

export type LearningCohortResolution = {
  mode: 'legacy' | 'remember' | 'disabled'
  cohort: Cohort | null
  configurationId: string | null
  policyVersion: string | null
  unavailableReason: string | null
}

/** Shared configuration applies only to explicitly public source channels. */
export const selectLearningCohortConfiguration = <T extends { scope: string }>(
  configs: readonly T[], visibility: string,
): T | undefined => visibility === 'public'
  ? configs.find(row => row.scope === 'shared') ?? configs.find(row => row.scope === 'personal')
  : configs.find(row => row.scope === 'personal')

/** One explicit product configuration controls both capture and recall. */
export const resolveLearningCohort = async (
  prisma: Pick<PrismaClient, 'learningCohort' | 'thread'>,
  input: { actorContext: AuthorizedActionContext; agentId: string; threadId: string },
): Promise<LearningCohortResolution> => {
  const actor = input.actorContext
  const userId = actor.actionContext.effectiveUserId
    ?? (actor.actor.actorType === 'user' ? actor.actor.actorId : null)
  if (!userId) return {
    mode: 'disabled', cohort: null, configurationId: null, policyVersion: null,
    unavailableReason: 'originating_human_required',
  }
  const thread = await prisma.thread.findFirst({
    where: { id: input.threadId, channel: { organizationId: actor.tenant.organizationId } },
    select: { channel: { select: { teamId: true, visibility: true, systemChannelType: true } } },
  })
  if (!thread) return {
    mode: 'disabled', cohort: null, configurationId: null, policyVersion: null,
    unavailableReason: 'source_thread_unavailable',
  }
  const configs = await prisma.learningCohort.findMany({
    where: { organizationId: actor.tenant.organizationId, agentId: input.agentId,
      OR: [{ scope: 'personal', userId, teamId: null },
        { scope: 'shared', userId: null, teamId: thread.channel.teamId }] },
  })
  // Shared scope is chosen only by its explicitly configured source audience.
  const config = selectLearningCohortConfiguration(configs, thread.channel.visibility)
  if (!config) return {
    mode: 'legacy', cohort: null, configurationId: null, policyVersion: null, unavailableReason: null,
  }
  if (config.mode !== 'remember') return {
    mode: config.mode === 'legacy' ? 'legacy' : 'disabled', cohort: null,
    configurationId: config.id, policyVersion: config.policyVersion,
    unavailableReason: config.mode === 'legacy' || config.mode === 'disabled' ? null : 'unknown_cohort_mode',
  }
  try {
    const { identity, teamId } = rememberActorIdentity(actor)
    if (config.scope === 'shared' && thread.channel.teamId !== teamId) throw new Error('source_team_mismatch')
    const cohort = CohortSchema.parse(config.scope === 'personal' ? {
      organizationId: identity.organizationId, agentId: input.agentId,
      scope: 'personal', subject: identity.subject, teamId: null,
    } : {
      organizationId: identity.organizationId, agentId: input.agentId,
      scope: 'shared', subject: null, teamId: identity.teamId,
    })
    return { mode: 'remember', cohort, configurationId: config.id,
      policyVersion: config.policyVersion, unavailableReason: null }
  } catch {
    // This is a blocked Remember cohort, not permission to revive a Thought writer.
    return { mode: 'remember', cohort: null, configurationId: config.id,
      policyVersion: config.policyVersion, unavailableReason: 'captured_uoa_identity_required' }
  }
}
