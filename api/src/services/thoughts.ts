import type { Pool } from 'pg'
import type { EntitySearchGenerator, NotOfferedGenerator } from '@nessie/retrieval'
import type { AuthorizedActionContext, ThoughtAudienceType } from '@nessie/schemas'
import {
  captureThought,
  createMemorySearchGenerator,
  searchAndLogThoughts,
  recordRecallSignal,
  recordRecallOutcome,
  recordOutcome,
  linkThoughts,
  getExperienceStats,
  thoughtIdsInTeam,
  type CaptureConfig,
  type MemorySearchReader,
  type SearchExecutionConfig,
} from '@nessie/memory'
import { resolveThoughtOutputAudience } from './thought-audiences.js'

export type ThoughtServiceDeps = {
  pool: Pool
  captureConfig: CaptureConfig
  searchConfig: SearchExecutionConfig
}

type VerifyThoughtAccessInput = {
  thoughtId: string
  organizationId: string
  requesterUserId: string
  outputAudienceType: ThoughtAudienceType
  outputAudienceId: string
  /** The selected team; another team's thought reads as missing. */
  teamId: string | null
}

export const createThoughtService = (deps: ThoughtServiceDeps) => ({
  capture: (input: Parameters<typeof captureThought>[0]) =>
    captureThought(input, deps.captureConfig),

  search: (input: Parameters<typeof searchAndLogThoughts>[0]) =>
    searchAndLogThoughts(input, deps.searchConfig),

  /** Memories in `GET /api/v1/messaging/search`: the same ranking and admission as `search`, read-only. */
  searchGenerator: (reader: MemorySearchReader) => createMemorySearchGenerator(deps.searchConfig.pool, reader),

  verifyAccess: async (input: VerifyThoughtAccessInput) => {
    const result = await deps.pool.query(
      `SELECT t.id
       FROM thoughts AS t
       WHERE t.id = $1
         AND t.organization_id = $2
         AND t.deleted_at IS NULL
         AND thought_requester_has_access(
           $3::uuid,
           $4::"ThoughtAudienceType",
           $5::uuid,
           t.organization_id
         )
         AND thought_requester_has_access(
           $3::uuid,
           resolve_thought_audience_type(
             t.audience_type,
             t.visibility,
             t.owner_type,
             t.owner_id,
             t.user_id,
             t.organization_id,
             t.project_id,
             t.team_id,
             t.channel_id
           ),
           resolve_thought_audience_id(
             t.audience_id,
             resolve_thought_audience_type(
               t.audience_type,
               t.visibility,
               t.owner_type,
               t.owner_id,
               t.user_id,
               t.organization_id,
               t.project_id,
               t.team_id,
               t.channel_id
             ),
             t.organization_id,
             t.project_id,
             t.team_id,
             t.channel_id,
             t.user_id,
             t.owner_type,
             t.owner_id
           ),
           t.organization_id
         )
         AND thought_audience_compatible_with_output(
           resolve_thought_audience_type(
             t.audience_type,
             t.visibility,
             t.owner_type,
             t.owner_id,
             t.user_id,
             t.organization_id,
             t.project_id,
             t.team_id,
             t.channel_id
           ),
           resolve_thought_audience_id(
             t.audience_id,
             resolve_thought_audience_type(
               t.audience_type,
               t.visibility,
               t.owner_type,
               t.owner_id,
               t.user_id,
               t.organization_id,
               t.project_id,
               t.team_id,
               t.channel_id
             ),
             t.organization_id,
             t.project_id,
             t.team_id,
             t.channel_id,
             t.user_id,
             t.owner_type,
             t.owner_id
           ),
           $4::"ThoughtAudienceType",
           $5::uuid,
           t.organization_id
         )`,
      [
        input.thoughtId,
        input.organizationId,
        input.requesterUserId,
        input.outputAudienceType,
        input.outputAudienceId,
      ],
    )
    if (result.rowCount === null || result.rowCount === 0) return false
    return (await thoughtIdsInTeam(deps.pool, [input.thoughtId], input.teamId)).has(input.thoughtId)
  },

  recordOutcome: (input: Parameters<typeof recordOutcome>[0]) =>
    recordOutcome(input, deps.pool),

  recordRecallSignal: (input: Parameters<typeof recordRecallSignal>[0]) =>
    recordRecallSignal(input, deps.pool),

  recordRecallOutcome: (input: Parameters<typeof recordRecallOutcome>[0]) =>
    recordRecallOutcome(input, deps.pool),

  link: (input: Parameters<typeof linkThoughts>[0]) =>
    linkThoughts(input, deps.pool),

  experienceStats: (organizationId: string, actorId: string | null, teamId: string, requesterUserId?: string) =>
    getExperienceStats(organizationId, actorId, teamId, deps.pool, requesterUserId),
})

/**
 * Memories in `GET /api/v1/messaging/search` for a signed-in person: offered when the
 * memory service is set up, for the same audience the Thoughts API reads for
 * (the person, or the room they search from).
 */
export const personMemorySearchGenerator = (
  thoughtService: ReturnType<typeof createThoughtService> | null | undefined,
  actor: AuthorizedActionContext,
): EntitySearchGenerator<'memory'> | NotOfferedGenerator => {
  const audience = resolveThoughtOutputAudience(actor).audience
  return thoughtService && audience
    ? thoughtService.searchGenerator({
      outputAudienceType: audience.audienceType, outputAudienceId: audience.audienceId,
    })
    : { notOffered: 'outside_search' }
}
