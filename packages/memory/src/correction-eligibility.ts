import { thoughtInTeamSql } from './scopes.js'

/** Which stored thoughts count as a correction in force, and for whom: one rule for reading, checking and retiring. */
export const eligibleAudienceSql = (projectParamIndex: number, includeTeamScope: boolean): string =>
  includeTeamScope
    ? `((th.audience_type = 'team'::"ThoughtAudienceType" AND th.audience_id = $2::uuid) `
      + `OR ($${projectParamIndex}::uuid IS NOT NULL `
      + `AND th.audience_type = 'project'::"ThoughtAudienceType" AND th.audience_id = $${projectParamIndex}::uuid))`
    : `($${projectParamIndex}::uuid IS NOT NULL `
      + `AND th.audience_type = 'project'::"ThoughtAudienceType" AND th.audience_id = $${projectParamIndex}::uuid)`

export const privateAgentMatchSql = (agentParamIndex: number): string =>
  `(th.private_to_agent_id IS NULL OR ($${agentParamIndex}::uuid IS NOT NULL `
  + `AND th.private_to_agent_id = $${agentParamIndex}::uuid))`

export const ELIGIBLE_CORRECTION_PREDICATE_SQL = `
  th.organization_id = $1::uuid AND ${thoughtInTeamSql(2)} AND th.deleted_at IS NULL
  AND th.memory_type = 'procedural'::"ThoughtMemoryType"
  AND th.memory_category = 'constraint'::"ThoughtMemoryCategory"
  AND COALESCE(th.metadata->>'correction', 'false') = 'true'
  AND COALESCE(th.metadata->>'suppressed', 'false') <> 'true'
  AND COALESCE(th.metadata->>'status', 'active') <> 'retired'
  AND th.visibility <> 'private'::"ThoughtVisibility"
  AND NOT EXISTS (SELECT 1 FROM thought_disclosure_sources tds WHERE tds.thought_id = th.id)`
