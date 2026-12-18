import { Prisma } from '@prisma/client'
import { isAdminRole } from '@nessie/schemas'
import type { SpaceViewer, SpaceViewerAgentScopes, SpaceViewerTeam } from './access.js'

// Builds the same read-access rule as `canReadSpace` (access.ts), but as a SQL
// subquery so chunk/page search candidates can be scoped in the database
// instead of being fetched and filtered in app code. Keep the two in lockstep:
// agent-owned (visible agent OR explicit space membership), without falling
// through to the ordinary creator / organization / project / member arms.
// Bypass viewers (service actors) skip this filter entirely at the call site —
// never call this for a bypass viewer, since there is no userId to scope by.
export const readableSpaceIdsSql = (
  organizationId: string,
  viewer: SpaceViewer,
): Prisma.Sql => {
  if (viewer.userId === null) {
    throw new Error('readableSpaceIdsSql requires a non-bypass viewer with a userId')
  }
  const userId = viewer.userId
  const projectIds = Array.from(
    isAdminRole(viewer.organizationRole)
      ? viewer.team?.projectIds ?? [] : viewer.projectIds,
  )
  const visibleAgentIds = Array.from(viewer.visibleAgentIds)
  return Prisma.sql`
    SELECT s.id
    FROM knowledge_spaces s
    WHERE s.deleted_at IS NULL
      AND s.organization_id = ${organizationId}::uuid
      AND (
        (
          s.owner_agent_id IS NOT NULL
          AND EXISTS (
            SELECT 1 FROM knowledge_space_members m
            WHERE m.space_id = s.id AND m.user_id = ${userId}::uuid
          )
        )
        ${visibleAgentIds.length > 0
          ? Prisma.sql`
            OR (
              s.owner_agent_id IS NOT NULL
              AND s.owner_agent_id = ANY(${visibleAgentIds}::uuid[])
            )`
          : Prisma.empty}
        OR (
          s.owner_agent_id IS NULL
          AND (
            s.created_by = ${userId}
            OR s.visibility = 'organization'::"ThoughtVisibility"
            ${projectIds.length > 0
              ? Prisma.sql`
                OR (
                  s.visibility = 'project'::"ThoughtVisibility"
                  AND s.project_id IN (${Prisma.join(projectIds.map((id) => Prisma.sql`${id}::uuid`))})
                )`
              : Prisma.empty}
            OR EXISTS (
              SELECT 1 FROM knowledge_space_members m
              WHERE m.space_id = s.id AND m.user_id = ${userId}::uuid
            )
          )
        )
      )
  `
}

// One arm of the agent read-access rule: `s.<column> IN (ids)` guarded by the
// matching visibility, or `Prisma.empty` when the agent has no ids to scope
// by. `column` is a fixed, non-user-controlled identifier (never request
// input), so Prisma.raw is safe here.
const scopedVisibilityArm = (
  visibility: 'project' | 'team' | 'channel',
  column: string,
  ids: Set<string>,
): Prisma.Sql => {
  const values = Array.from(ids)
  if (values.length === 0) return Prisma.empty
  return Prisma.sql`
    OR (
      s.visibility = ${Prisma.raw(`'${visibility}'`)}::"ThoughtVisibility"
      AND ${Prisma.raw(column)} IN (${Prisma.join(values.map((id) => Prisma.sql`${id}::uuid`))})
    )`
}

// Mirrors `canReadSpace`'s agent arm exactly: restricted spaces are excluded
// outright, then privateToAgentId / creator / explicit member / owner-or-parent
// grants, then visibility-scoped reach (organization / project / team /
// channel), then the folders the call's channel lists (`answerSpaceIds`).
// `private` visibility has no reach arm, matching the app-level rule.
export const readableSpaceIdsSqlForAgent = (
  organizationId: string,
  agent: SpaceViewerAgentScopes,
): Prisma.Sql => {
  const memberSpaceIds = Array.from(agent.memberSpaceIds)
  const answerSpaceIds = Array.from(agent.answerSpaceIds ?? [])
  const ownerAgentIds = [agent.id, ...(agent.parentAgentId ? [agent.parentAgentId] : [])]
  return Prisma.sql`
    SELECT s.id
    FROM knowledge_spaces s
    WHERE s.deleted_at IS NULL
      AND s.organization_id = ${organizationId}::uuid
      AND s.sensitivity_tier <> 'restricted'::"SensitivityTier"
      AND (
        s.private_to_agent_id = ${agent.id}::uuid
        OR s.created_by = ${agent.id}
        -- The owning agent and a spawn_subtask child share the parent's home;
        -- see docs/plans/2026-08-31-agent-documents.md §4.1.
        OR s.owner_agent_id = ANY(${ownerAgentIds}::uuid[])
        ${memberSpaceIds.length > 0
          ? Prisma.sql`OR s.id IN (${Prisma.join(memberSpaceIds.map((id) => Prisma.sql`${id}::uuid`))})`
          : Prisma.empty}
        ${agent.orgBound ? Prisma.sql`OR s.visibility = 'organization'::"ThoughtVisibility"` : Prisma.empty}
        ${scopedVisibilityArm('project', 's.project_id', agent.projectIds)}
        ${scopedVisibilityArm('team', 's.team_id', agent.teamIds)}
        ${scopedVisibilityArm('channel', 's.channel_id', agent.channelIds)}
        ${answerSpaceIds.length > 0
          ? Prisma.sql`OR s.id IN (${Prisma.join(answerSpaceIds.map((id) => Prisma.sql`${id}::uuid`))})`
          : Prisma.empty}
      )
  `
}

// `isSpaceInViewerTeam` as SQL, over the same sets the viewer loaded.
const inViewerTeamSql = (team: SpaceViewerTeam): Prisma.Sql => Prisma.sql`(
  (s.owner_agent_id IS NOT NULL AND s.owner_agent_id = ANY(${[...team.agentIds]}::uuid[]))
  OR (s.owner_agent_id IS NULL AND s.project_id = ANY(${[...team.projectIds]}::uuid[]))
  ${team.viewer && team.allProjectIds ? Prisma.sql`OR (s.owner_agent_id IS NULL AND s.user_id = ${team.viewer}::uuid
    AND s.project_id = ANY(${[...team.allProjectIds]}::uuid[]))` : Prisma.empty}
)`

// Picks the readable-space-ids fragment for whichever viewer kind is present:
// no filter for a bypass (service) viewer, the agent arm for an agent viewer,
// the user arm otherwise. Returns null when no filter should be applied
// (bypass, or no viewer supplied) — callers skip the `space_id IN (...)`
// predicate entirely in that case. The selected team is applied here, around
// either arm, so every search, recent and link read stays inside it.
export const readableSpaceIdsSqlForViewer = (
  organizationId: string,
  viewer: SpaceViewer,
): Prisma.Sql | null => {
  if (viewer.bypass) return null
  if (viewer.baseEntitled === false || !viewer.team) {
    return Prisma.sql`SELECT s.id FROM knowledge_spaces s WHERE FALSE`
  }
  const readable = viewer.agent
    ? readableSpaceIdsSqlForAgent(organizationId, viewer.agent)
    : readableSpaceIdsSql(organizationId, viewer)
  return Prisma.sql`
    SELECT s.id FROM knowledge_spaces s
    WHERE s.id IN (${readable}) AND ${inViewerTeamSql(viewer.team)}
  `
}
