import type { Pool } from 'pg'
import type { LiveEntitlements } from '@nessie/runtime'
import { liveMemoryChannelSql, readableMemoryChannelSql } from './source-policy.js'

type Queryable = Pick<Pool, 'query'>

/**
 * The set of memory audiences an agent run may recall from, plus the channel
 * ids it may search past conversations in. This is the single access boundary
 * shared by curated-memory recall (`thoughts`) and conversation search
 * (`messages`/`threads`): a memory or message is eligible only if its scope is
 * in this set, which is derived purely from membership data.
 */
export type AccessibleScopes = {
  /** Zipped with `audienceIds`; values are ThoughtAudienceType literals. */
  audienceTypes: string[]
  audienceIds: string[]
  /** Channel ids in scope, for past-conversation search. */
  channelIds: string[]
}

export type ScopeResolutionMode =
  | 'personal_assistant'
  | 'user_shared'
  | 'autonomous'

export type ResolveAccessibleScopesInput = {
  organizationId: string
  agentId: string
  userId?: string | null
  mode: ScopeResolutionMode
  /** Fresh runtime authority bound to this exact user and organization. */
  entitlements?: LiveEntitlements
  /**
   * The team the run works in (docs/standards/team-model.md). Every channel,
   * team and project scope is taken inside it, so a person in two teams never
   * recalls the other team's memory; null leaves none of them.
   */
  teamId: string | null
}

/**
 * `projectInTeamWhere` (@nessie/db) in SQL, over a `projects p` row and the
 * team in parameter `$<index>`: the project's own team, or the team it anchors
 * until the backfill. A team's channel root (its homes and direct messages) is
 * its team's like any project.
 */
const projectInTeamSql = (index: number): string =>
  `(p.team_id = $${index}::uuid
    OR (p.team_id IS NULL AND EXISTS (SELECT 1 FROM teams t WHERE t.project_id = p.id AND t.id = $${index}::uuid)))`

type IdRow = { id: string }

const collectIds = (rows: unknown[]): string[] =>
  (rows as IdRow[]).map((row) => row.id)

/** The join `thoughtInTeamSql` reads, for a thought aliased `th`. */
export const THOUGHT_TEAM_JOINS_SQL = 'LEFT JOIN projects p ON p.id = th.project_id'

/**
 * Whether thought `th` is the team bound to parameter `$index`. A thought is
 * the team it was stamped with, exactly: every write stamps the team it was
 * made in (`captureThought` callers, consolidation, the API), so a memory made
 * in Team A — in a project room, a direct message or an assistant's home, for
 * any audience — is never Team B's, nor any real team's when it was stamped
 * with a home's hidden system team. An unstamped (older) thought is its
 * project's team's, a channel root's included.
 */
export const thoughtInTeamSql = (index: number): string =>
  `(th.team_id = $${index}::uuid
         OR (th.team_id IS NULL AND th.project_id IS NOT NULL
           AND ${projectInTeamSql(index)}))`

/** The thoughts among `thoughtIds` that are the team's (`thoughtInTeamSql`). */
export const thoughtIdsInTeam = async (
  db: Queryable,
  thoughtIds: readonly string[],
  teamId: string | null,
): Promise<Set<string>> => {
  if (!teamId || thoughtIds.length === 0) return new Set()
  const result = await db.query(
    `SELECT th.id FROM thoughts th
     ${THOUGHT_TEAM_JOINS_SQL}
     WHERE th.id = ANY($1::uuid[])
       AND ${thoughtInTeamSql(2)}`,
    [[...thoughtIds], teamId],
  )
  return new Set(collectIds(result.rows))
}

const filterTeamsByMembership = async (
  db: Queryable,
  userId: string,
  candidateTeamIds: readonly string[],
): Promise<string[]> => {
  if (candidateTeamIds.length === 0) {
    return []
  }
  const result = await db.query(
    `SELECT team_id AS id FROM team_members
     WHERE user_id = $1 AND team_id = ANY($2::uuid[])`,
    [userId, candidateTeamIds],
  )
  return collectIds(result.rows)
}

const filterProjectsByMembership = async (
  db: Queryable,
  userId: string,
  candidateProjectIds: string[],
): Promise<string[]> => {
  if (candidateProjectIds.length === 0) {
    return []
  }
  const result = await db.query(
    `SELECT project_id AS id FROM project_members
     WHERE user_id = $1 AND project_id = ANY($2::uuid[])`,
    [userId, candidateProjectIds],
  )
  return collectIds(result.rows)
}

/** The candidates that are projects of the team. */
const filterProjectsInTeam = async (
  db: Queryable,
  teamId: string,
  candidateProjectIds: string[],
): Promise<string[]> => {
  if (candidateProjectIds.length === 0) {
    return []
  }
  const result = await db.query(
    `SELECT p.id FROM projects p
     WHERE p.id = ANY($1::uuid[]) AND p.deleted_at IS NULL AND ${projectInTeamSql(2)}`,
    [candidateProjectIds, teamId],
  )
  return collectIds(result.rows)
}

const loadAgentScope = async (
  db: Queryable,
  agentId: string,
): Promise<{ teamId: string | null; projectId: string | null }> => {
  const result = await db.query(
    `SELECT team_id AS "teamId", project_id AS "projectId"
     FROM agents WHERE id = $1`,
    [agentId],
  )
  const row = result.rows[0] as
    | { teamId: string | null; projectId: string | null }
    | undefined
  return { teamId: row?.teamId ?? null, projectId: row?.projectId ?? null }
}

type BoundChannelRow = {
  id: string
  teamId: string | null
  projectId: string | null
}

const loadAgentBoundChannels = async (
  db: Queryable,
  agentId: string,
  organizationId: string,
  userId: string | null,
  teamId: string,
): Promise<BoundChannelRow[]> => {
  // When a user is present, restrict to channels that user can also access
  // (public, or a member of). When autonomous, every bound channel counts.
  // Either way only the channels of the run's team.
  const accessClause = userId
    ? `AND ${readableMemoryChannelSql(4)}`
    : ''
  const params = userId
    ? [agentId, organizationId, teamId, userId]
    : [agentId, organizationId, teamId]

  const result = await db.query(
    `SELECT c.id AS id, c.team_id AS "teamId", t.project_id AS "projectId"
     FROM channels c
     JOIN agent_bindings ab ON ab.channel_id = c.id
     JOIN projects p ON p.id = c.project_id
     LEFT JOIN teams t ON t.id = c.team_id
     WHERE ab.agent_id = $1
       AND c.organization_id = $2
       AND ${liveMemoryChannelSql}
       AND ${projectInTeamSql(3)}
       ${accessClause}`,
    params,
  )
  return result.rows as BoundChannelRow[]
}

const resolvePersonalAssistantScopes = async (
  db: Queryable,
  organizationId: string,
  userId: string,
  teamId: string,
  uoaTeamIds?: readonly string[],
): Promise<{ channelIds: string[]; teamIds: string[]; projectIds: string[] }> => {
  const [channels, teams, projects] = await Promise.all([
    // The personal assistant is its owner's delegate: it reaches every channel
    // the owner can access — public ones plus the private ones the owner is a
    // member of — but never a private channel the owner was not admitted to.
    // Unlike a shared agent it is not limited to channels the bot is bound to;
    // the boundary is the owner's own visibility, not the bot's bindings —
    // inside the one team the run works in, never the union of their teams.
    db.query(
      `SELECT c.id FROM channels c
       JOIN projects p ON p.id = c.project_id
       WHERE c.organization_id = $1
         AND ${projectInTeamSql(3)}
         AND ${readableMemoryChannelSql(2)}`,
      [organizationId, userId, teamId],
    ),
    uoaTeamIds
      ? Promise.resolve({ rows: uoaTeamIds.filter((id) => id === teamId).map((id) => ({ id })) })
      : filterTeamsByMembership(db, userId, [teamId]).then((ids) => ({ rows: ids.map((id) => ({ id })) })),
    db.query(
      `SELECT p.id FROM projects p
       WHERE p.organization_id = $1 AND p.deleted_at IS NULL
         AND ${projectInTeamSql(3)}
         AND EXISTS (SELECT 1 FROM project_members pm
                     WHERE pm.project_id = p.id AND pm.user_id = $2)`,
      [organizationId, userId, teamId],
    ),
  ])
  return {
    channelIds: collectIds(channels.rows),
    teamIds: collectIds(teams.rows),
    projectIds: collectIds(projects.rows),
  }
}

const dedupe = (values: Array<string | null>): string[] => [
  ...new Set(values.filter((value): value is string => Boolean(value))),
]

const assembleScopes = (input: {
  channelIds: string[]
  teamIds: string[]
  projectIds: string[]
  organizationId: string
  includeOrg: boolean
  userPrivateId: string | null
}): AccessibleScopes => {
  const audienceTypes: string[] = []
  const audienceIds: string[] = []

  for (const id of input.channelIds) {
    audienceTypes.push('channel')
    audienceIds.push(id)
  }
  for (const id of input.teamIds) {
    audienceTypes.push('team')
    audienceIds.push(id)
  }
  for (const id of input.projectIds) {
    audienceTypes.push('project')
    audienceIds.push(id)
  }
  if (input.includeOrg) {
    audienceTypes.push('organization')
    audienceIds.push(input.organizationId)
  }
  if (input.userPrivateId) {
    audienceTypes.push('user')
    audienceIds.push(input.userPrivateId)
  }

  return { audienceTypes, audienceIds, channelIds: input.channelIds }
}

export const resolveAccessibleScopes = async (
  input: ResolveAccessibleScopesInput,
  db: Queryable,
): Promise<AccessibleScopes> => {
  const { organizationId, agentId, mode, teamId } = input
  const userId = input.userId ?? null
  const entitlements = input.entitlements
  if (
    !teamId
    || (mode !== 'autonomous' && !entitlements)
    || entitlements?.kind === 'denied'
    || (entitlements && (
      entitlements.organizationId !== organizationId || entitlements.userId !== userId
    ))
    || (entitlements?.kind === 'uoa' && !entitlements.teamIds.includes(teamId))
  ) return assembleScopes({
    channelIds: [], teamIds: [], projectIds: [], organizationId,
    includeOrg: false, userPrivateId: null,
  })
  const uoaTeamIds = entitlements?.kind === 'uoa' ? entitlements.teamIds : undefined

  if (mode === 'personal_assistant') {
    if (!userId) {
      throw new Error('personal_assistant scope resolution requires a userId')
    }
    const { channelIds, teamIds, projectIds } =
      await resolvePersonalAssistantScopes(db, organizationId, userId, teamId, uoaTeamIds)
    return assembleScopes({
      channelIds,
      teamIds,
      projectIds,
      organizationId,
      includeOrg: true,
      userPrivateId: userId,
    })
  }

  const [bound, agentScope] = await Promise.all([
    loadAgentBoundChannels(db, agentId, organizationId, userId, teamId),
    loadAgentScope(db, agentId),
  ])
  const channelIds = dedupe(bound.map((row) => row.id))
  // The run's team is the only team scope; another team the agent once
  // recorded, or a system team a bound room hangs from, is never one.
  const candidateTeamIds = dedupe([
    ...bound.map((row) => row.teamId),
    agentScope.teamId,
  ]).filter((id) => id === teamId)
  const candidateProjectIds = await filterProjectsInTeam(db, teamId, dedupe([
    ...bound.map((row) => row.projectId),
    agentScope.projectId,
  ]))


  if (mode === 'autonomous') {
    // No requesting user: bound by the agent's own configured scope only.
    return assembleScopes({
      channelIds,
      teamIds: candidateTeamIds,
      projectIds: candidateProjectIds,
      organizationId,
      includeOrg: true,
      userPrivateId: null,
    })
  }

  // user_shared: intersect the agent's reach with what the user can access.
  if (!userId) {
    throw new Error('user_shared scope resolution requires a userId')
  }
  const [teamIds, projectIds, includeOrg] = await Promise.all([
    uoaTeamIds
      ? Promise.resolve(candidateTeamIds.filter((teamId) => uoaTeamIds.includes(teamId)))
      : filterTeamsByMembership(db, userId, candidateTeamIds),
    filterProjectsByMembership(db, userId, candidateProjectIds),
    Promise.resolve(true),
  ])
  return assembleScopes({
    channelIds,
    teamIds,
    projectIds,
    organizationId,
    includeOrg,
    userPrivateId: null,
  })
}

export { constrainScopesToDestination, constrainScopesToProjectWrite, isWithinProjectWriteScopes,
  scopeForVisibility, UNKNOWN_SOURCE_SCOPE_TYPE } from './scope-containment.js'
export type { DestinationScopeChain, ScopedRecord, ScopeRef } from './scope-containment.js'
