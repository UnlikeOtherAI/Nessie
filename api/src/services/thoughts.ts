import type { Pool } from 'pg'
import type { AuthorizedActionContext, ThoughtAudienceType } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import { resolveOriginalActorEntitlements } from '@nessie/runtime'
import {
  captureThought,
  resolveAccessibleScopes,
  constrainScopesToDestination,
  searchAndLogThoughts,
  recordRecallSignal,
  recordRecallOutcome,
  recordOutcome,
  linkThoughts,
  getExperienceStats,
  thoughtIdsInTeam,
  type CaptureConfig,
  type SearchExecutionConfig,
} from '@nessie/memory'

export type ThoughtServiceDeps = {
  prisma: PrismaClient
  pool: Pool
  captureConfig: CaptureConfig
  searchConfig: SearchExecutionConfig
}

type VerifyThoughtAccessInput = {
  actorContext: AuthorizedActionContext
  thoughtId: string
  organizationId: string
  requesterUserId: string
  outputAudienceType: ThoughtAudienceType
  outputAudienceId: string
  /** The selected team; another team's thought reads as missing. */
  teamId: string | null
}

/** Resolve as the original admitted actor; never reconstruct an actor from UOA identity fields. */
export const createThoughtService = (deps: ThoughtServiceDeps) => {
  const readScopes = async (actor: AuthorizedActionContext) => {
    const teamId = actor.tenant.teamId ?? null
    const scopes = await resolveAccessibleScopes({
      organizationId: actor.tenant.organizationId, userId: actor.actor.actorId,
      teamId, agentId: '', mode: 'personal_assistant',
      entitlements: await resolveOriginalActorEntitlements(deps.prisma, actor),
    }, deps.pool)
    const channelId = actor.actionContext.channelId ?? actor.tenant.channelId
    if (!channelId) return scopes
    if (!scopes.channelIds.includes(channelId) || !teamId) {
      return { audienceIds: [], audienceTypes: [], channelIds: [] }
    }
    const channel = await deps.prisma.channel.findUnique({
      where: { id: channelId }, select: { projectId: true },
    })
    return channel ? constrainScopesToDestination(scopes, {
      channelId, organizationId: actor.tenant.organizationId, projectId: channel.projectId, teamId,
    }) : { audienceIds: [], audienceTypes: [], channelIds: [] }
  }
  return {
    capture: (input: Parameters<typeof captureThought>[0]) =>
      captureThought(input, deps.captureConfig),

    search: (input: Parameters<typeof searchAndLogThoughts>[0] & { actorContext: AuthorizedActionContext }) =>
      searchAndLogThoughts({ ...input, resolveScopes: () => readScopes(input.actorContext) }, deps.searchConfig),

    thoughtIdsInTeam: (thoughtIds: readonly string[], teamId: string | null) =>
      thoughtIdsInTeam(deps.pool, thoughtIds, teamId),

    verifyAccess: async (input: VerifyThoughtAccessInput) => {
      const scopes = await readScopes(input.actorContext)
      const result = await deps.pool.query(
        'SELECT id FROM admitted_thought_candidates($1::uuid, $2::uuid, $3::text[], $4::uuid[], NULL) WHERE id = $5::uuid',
        [input.organizationId, input.teamId, scopes.audienceTypes, scopes.audienceIds, input.thoughtId],
      )
      return result.rows.length > 0
    },

    recordOutcome: (input: Parameters<typeof recordOutcome>[0]) =>
      recordOutcome(input, deps.pool),

    recordRecallSignal: async (
      input: Parameters<typeof recordRecallSignal>[0] & { actorContext: AuthorizedActionContext },
    ) => {
      const scopes = await readScopes(input.actorContext)
      return recordRecallSignal({ ...input, teamId: input.actorContext.tenant.teamId ?? null, scopes }, deps.pool)
    },

    recordRecallOutcome: (input: Parameters<typeof recordRecallOutcome>[0]) =>
      recordRecallOutcome(input, deps.pool),

    link: (input: Parameters<typeof linkThoughts>[0]) =>
      linkThoughts(input, deps.pool),

    experienceStats: (organizationId: string, actorId: string | null, teamId: string) =>
      getExperienceStats(organizationId, actorId, teamId, deps.pool),
  }
}
