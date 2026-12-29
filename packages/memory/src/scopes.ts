import type { Pool } from 'pg'
import type { LiveEntitlements } from '@nessie/runtime'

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

/** Whether the person is a guest of the team (`isTeamGuest`, @nessie/db). */
const isGuestOfTeam = async (db: Queryable, teamId: string, userId: string): Promise<boolean> => {
  const result = await db.query(
    'SELECT team_id AS id FROM guest_setups WHERE team_id = $1 AND user_id = $2',
    [teamId, userId],
  )
  return result.rows.length > 0
}

/**
 * A guest's rooms are those of their projects and their own direct messages
 * (`channelInTeamWhere`, @nessie/db), over a `channels c` row and the person in
 * parameter `$<index>`.
 */
const guestRoomSql = (index: number): string =>
  `AND (EXISTS (SELECT 1 FROM project_members gpm WHERE gpm.project_id = c.project_id AND gpm.user_id = $${index})
        OR (c.type = 'dm' AND EXISTS (SELECT 1 FROM channel_members gcm
              WHERE gcm.channel_id = c.id AND gcm.user_id = $${index})))`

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
     WHERE p.id = ANY($1::uuid[]) AND ${projectInTeamSql(2)}`,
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
  guest: boolean,
): Promise<BoundChannelRow[]> => {
  // When a user is present, restrict to channels that user can also access
  // (public, or a member of). When autonomous, every bound channel counts.
  // Either way only the channels of the run's team.
  const accessClause = userId
    ? `AND (c.visibility = 'public'
            OR EXISTS (SELECT 1 FROM channel_members cm
                       WHERE cm.channel_id = c.id AND cm.user_id = $4))
       ${guest ? guestRoomSql(4) : ''}`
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
  guest: boolean,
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
         AND (c.visibility = 'public'
              OR EXISTS (SELECT 1 FROM channel_members cm
                         WHERE cm.channel_id = c.id AND cm.user_id = $2))
         ${guest ? guestRoomSql(2) : ''}`,
      [organizationId, userId, teamId],
    ),
    uoaTeamIds
      ? Promise.resolve({ rows: uoaTeamIds.filter((id) => id === teamId).map((id) => ({ id })) })
      : filterTeamsByMembership(db, userId, [teamId]).then((ids) => ({ rows: ids.map((id) => ({ id })) })),
    db.query(
      `SELECT p.id FROM projects p
       WHERE p.organization_id = $1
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
  ) return assembleScopes({
    channelIds: [], teamIds: [], projectIds: [], organizationId,
    includeOrg: false, userPrivateId: null,
  })
  // What the whole team or organisation remembers is not for the team's guests:
  // an agent working for one recalls their projects, their rooms and their own memory.
  const guest = userId !== null && await isGuestOfTeam(db, teamId, userId)
  const uoaTeamIds = guest ? [] : entitlements?.kind === 'uoa' ? entitlements.teamIds : undefined

  if (mode === 'personal_assistant') {
    if (!userId) {
      throw new Error('personal_assistant scope resolution requires a userId')
    }
    const { channelIds, teamIds, projectIds } =
      await resolvePersonalAssistantScopes(db, organizationId, userId, teamId, guest, uoaTeamIds)
    return assembleScopes({
      channelIds,
      teamIds,
      projectIds,
      organizationId,
      includeOrg: !guest,
      userPrivateId: userId,
    })
  }

  const [bound, agentScope] = await Promise.all([
    loadAgentBoundChannels(db, agentId, organizationId, userId, teamId, guest),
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
  const [teamIds, projectIds] = await Promise.all([
    uoaTeamIds
      ? Promise.resolve(candidateTeamIds.filter((teamId) => uoaTeamIds.includes(teamId)))
      : filterTeamsByMembership(db, userId, candidateTeamIds),
    filterProjectsByMembership(db, userId, candidateProjectIds),
  ])
  return assembleScopes({
    channelIds,
    teamIds,
    projectIds,
    organizationId,
    includeOrg: !guest,
    userPrivateId: null,
  })
}

/**
 * The scope chain a destination surface itself sits on. Every `Channel` carries
 * an organization → optional project → team → channel chain. Clients activity
 * rooms have no project and imply no project memory audience.
 */
export type DestinationScopeChain = {
  organizationId: string
  projectId: string | null
  teamId: string
  channelId: string
}

/**
 * Containment: narrow accessible scopes to those the *destination* implies.
 *
 * `resolveAccessibleScopes` answers "what may this agent, acting for this user,
 * reach?" — which is deliberately wider than the room the answer lands in. A
 * shared agent recalling a private-project memory into a channel outside that
 * project would be disclosing it to everyone present, and once that reply exists
 * it propagates through the transcript, the realtime wire, consolidated memory,
 * and every artifact derived from the run.
 *
 * Containment removes the possibility rather than tracking it: a run whose
 * destination is narrower than its reach recalls only what the destination's own
 * chain already implies, so nothing cross-scope enters the run at all. This is
 * the safe floor the full disclosure boundary is built behind — see
 * docs/plans/2026-08-11-disclosure-boundaries-build.md.
 *
 * `user`-audience (private) memories are never implied by any destination, so
 * they are always dropped here. Personal-assistant runs must therefore NOT be
 * contained — the PA acts as its owner, in a DM whose only human is that owner.
 *
 * Structural only: this compares scope ids, never message content.
 */
export const constrainScopesToDestination = (
  scopes: AccessibleScopes,
  destination: DestinationScopeChain,
): AccessibleScopes => ({
  ...keepAudiences(scopes, new Set<string>([
    `organization:${destination.organizationId}`,
    ...(destination.projectId ? [`project:${destination.projectId}`] : []),
    `team:${destination.teamId}`,
    `channel:${destination.channelId}`,
  ])),
  // Past-conversation search narrows to the destination channel for the same
  // reason: another channel's history is not implied by this room.
  channelIds: scopes.channelIds.filter((id) => id === destination.channelId),
})

/**
 * The scopes a project write implies: its organisation and the project itself.
 *
 * A ticket, checklist, label or board is readable by every project reader, so
 * the write gate (`assertProjectWriteDestination`,
 * `worker/src/run/pa-tools/ticket-context.ts`) takes a restricted consumed
 * source — a closed room, the destination's own protected channel among them —
 * only from a live person asking who can read it, and never on a run with
 * nobody asking.
 */
const projectWriteScopeKeys = (
  destination: Pick<DestinationScopeChain, 'organizationId' | 'projectId'>,
): Set<string> => new Set([
  `organization:${destination.organizationId}`,
  ...(destination.projectId ? [`project:${destination.projectId}`] : []),
])

/**
 * Project-write containment: the narrower floor for a contained run that also
 * holds project-delegated write tools.
 *
 * Destination containment admits the room's team and channel audiences, which
 * is right for a reply — everyone in the room already has them — and wrong for
 * a run that can write tickets, because the project write gate refuses a
 * closed one unless the person asking can read it. Recalling such a memory
 * silently shut every ticket write for the rest of the run. So a run that can write into its project recalls only what
 * every project reader already has, and the gate itself is unchanged. The
 * trade-off is in `docs/standards/disclosure-boundaries.md`.
 *
 * A subset of `constrainScopesToDestination` by construction.
 */
export const constrainScopesToProjectWrite = (
  scopes: AccessibleScopes,
  destination: DestinationScopeChain,
): AccessibleScopes => {
  const contained = constrainScopesToDestination(scopes, destination)
  return {
    ...keepAudiences(contained, projectWriteScopeKeys(destination)),
    channelIds: contained.channelIds,
  }
}

/**
 * Whether every scope of one recalled item is one a project write implies.
 *
 * The recall-side twin of `constrainScopesToProjectWrite`: a thought's audience
 * can pass the search while a private conversation it was captured from would
 * still enter the run as a channel scope, so the item's whole lineage is judged.
 * Structural only, like the rest of this file.
 */
export const isWithinProjectWriteScopes = (
  scopes: readonly ScopeRef[],
  destination: Pick<DestinationScopeChain, 'organizationId' | 'projectId'>,
): boolean => {
  const implied = projectWriteScopeKeys(destination)
  return scopes.every((scope) => implied.has(`${scope.scopeType}:${scope.scopeId}`))
}

/**
 * Ticket-work containment: narrow accessible scopes to the ticket's single
 * project audience. Ticket writers enforce a strict project-only audience fence
 * (`isTicketAudienceLineage`), so channel-, team- and organisation-scoped
 * memories would taint `consumedSources` and block every `dev_thread_*` call.
 */
export const constrainScopesToProjectOnly = (
  scopes: AccessibleScopes,
  projectId: string,
): AccessibleScopes => ({
  ...keepAudiences(scopes, new Set<string>([`project:${projectId}`])),
  channelIds: [],
})

/** Recall-side twin of `constrainScopesToProjectOnly`: every scope must be this exact project. */
export const isWithinProjectOnlyScopes = (
  scopes: readonly ScopeRef[],
  projectId: string,
): boolean =>
  scopes.every((scope) => scope.scopeType === 'project' && scope.scopeId === projectId)

const keepAudiences = (
  scopes: AccessibleScopes,
  implied: ReadonlySet<string>,
): Pick<AccessibleScopes, 'audienceIds' | 'audienceTypes'> => {
  const audienceTypes: string[] = []
  const audienceIds: string[] = []
  for (let index = 0; index < scopes.audienceTypes.length; index += 1) {
    const audienceType = scopes.audienceTypes[index]
    const audienceId = scopes.audienceIds[index]
    if (audienceType === undefined || audienceId === undefined) {
      continue
    }
    if (implied.has(`${audienceType}:${audienceId}`)) {
      audienceTypes.push(audienceType)
      audienceIds.push(audienceId)
    }
  }
  return { audienceTypes, audienceIds }
}

/**
 * A record that carries the shared scoped-content shape: a `visibility` plus the
 * tenant chain it is scoped against. `Thought` and `KnowledgeSpace` both satisfy
 * it by construction, which is why one resolver serves both.
 */
export type ScopedRecord = {
  visibility: string
  organizationId: string
  projectId?: string | null
  teamId?: string | null
  channelId?: string | null
  userId?: string | null
}

/**
 * The scope of a source nobody can place: a record that names no id at its own
 * visibility level and no person to fall back to. No viewer holds it, so a
 * reply built from such a source is withheld from every reader rather than
 * published to all of them.
 */
export const UNKNOWN_SOURCE_SCOPE_TYPE = 'unknown_source'

const scopeAtVisibility = (record: ScopedRecord): ScopeRef | null => {
  switch (record.visibility) {
    case 'private':
      return record.userId ? { scopeId: record.userId, scopeType: 'user' } : null
    case 'channel':
      return record.channelId ? { scopeId: record.channelId, scopeType: 'channel' } : null
    case 'team':
      return record.teamId ? { scopeId: record.teamId, scopeType: 'team' } : null
    case 'project':
      return record.projectId ? { scopeId: record.projectId, scopeType: 'project' } : null
    case 'organization':
      return { scopeId: record.organizationId, scopeType: 'organization' }
    default:
      return null
  }
}

/**
 * The single scope a scoped record lives at, in disclosure-basis vocabulary.
 *
 * A thought stores its audience as an explicit `(audience_type, audience_id)`
 * pair, but a knowledge space stores `visibility` plus the chain — the same fact
 * in a different shape. Resolving it here keeps one mapping from visibility to
 * audience type instead of a second copy beside every reader.
 *
 * Unknown means private (docs/standards/disclosure-boundaries.md, rule 5): a
 * record that names no id at its own visibility level, or a visibility this
 * mapping does not know, belongs to its person (`user:<userId>`), and with no
 * person to nobody (`UNKNOWN_SOURCE_SCOPE_TYPE`). It used to return null here,
 * which a reader takes as "no scope to be outside of" — so the source nobody
 * could place was the one that published a reply to everyone.
 */
export const scopeForVisibility = (record: ScopedRecord): ScopeRef =>
  scopeAtVisibility(record)
  ?? (record.userId
    ? { scopeId: record.userId, scopeType: 'user' }
    : { scopeId: record.organizationId, scopeType: UNKNOWN_SOURCE_SCOPE_TYPE })

export type ScopeRef = { scopeType: string; scopeId: string }
