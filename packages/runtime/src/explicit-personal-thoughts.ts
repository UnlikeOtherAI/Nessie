import { Prisma, type PrismaClient } from '@prisma/client'
import { channelInTeamWhere } from '@nessie/db'
import { z } from 'zod'
import { resolvePageLimit } from '@nessie/schemas'
import { originalHumanAuthorId } from './private-conversation-lineage.js'

/** Current source authority for explicit personal preferences and facts saved in a person's DM. */
export type PersonalThoughtReader = Pick<PrismaClient, 'thought' | 'run' | 'message' | 'channel' | '$queryRaw'>
export type PersonalThoughtScope = {
  organizationId: string
  teamId: string
  userId: string
  agentId: string
  /** Resolved for this person/team by the existing memory access predicate in this request. */
  readableScopeKeys: ReadonlySet<string>
}

const Provenance = z.object({
  memory_origin: z.literal('agent_memory_save'),
  requested_by_user_id: z.string().uuid(),
  source_message_id: z.string().uuid(),
  source_channel_id: z.string().uuid(),
  source_run_id: z.string().uuid(),
  source_thread_id: z.string().uuid(),
}).passthrough()

export const personalThoughtWhere = (scope: PersonalThoughtScope): Prisma.ThoughtWhereInput => ({
  organizationId: scope.organizationId, teamId: scope.teamId, deletedAt: null,
  OR: [{ audienceType: 'user', audienceId: scope.userId, memoryCategory: 'preference',
    ownerType: 'user', ownerId: scope.userId, userId: scope.userId },
  { audienceType: 'channel', memoryCategory: 'fact', ownerType: 'agent', ownerId: scope.agentId,
    userId: null }],
  AND: [{ metadata: { path: ['memory_origin'], equals: 'agent_memory_save' } },
    { metadata: { path: ['requested_by_user_id'], equals: scope.userId } }],
})

export type ExplicitPersonalThought = Prisma.ThoughtGetPayload<{ include: { disclosureSources: true } }>

type CandidateInput = {
  offset?: number; query?: string; limit?: number
  /** One kind of save only. */
  category?: 'fact' | 'preference'
  /** Only what was saved from this conversation. */
  sourceChannelId?: string
}

const findCandidateBatch = async (db: PersonalThoughtReader, scope: PersonalThoughtScope,
  input: CandidateInput = {}): Promise<Array<ExplicitPersonalThought | null>> => {
  const rows = await db.$queryRaw<Array<{ id: string }>>(Prisma.sql`
    SELECT t.id FROM thoughts t
    WHERE t.organization_id = ${scope.organizationId}::uuid AND t.team_id = ${scope.teamId}::uuid
      AND t.deleted_at IS NULL
      AND ((t.audience_type = 'user' AND t.audience_id = ${scope.userId}::uuid
        AND t.owner_type = 'user' AND t.owner_id = ${scope.userId} AND t.user_id = ${scope.userId}::uuid
        AND t.memory_category = 'preference')
      OR (t.audience_type = 'channel' AND t.audience_id = t.channel_id
        AND t.owner_type = 'agent' AND t.owner_id = ${scope.agentId} AND t.user_id IS NULL
        AND t.memory_category = 'fact' AND EXISTS (SELECT 1 FROM channels c
          WHERE c.id = t.channel_id AND c.type = 'dm')))
      AND t.metadata->>'memory_origin' = 'agent_memory_save'
      AND t.metadata->>'requested_by_user_id' = ${scope.userId}
      AND EXISTS (SELECT 1 FROM runs r WHERE r.id::text = t.metadata->>'source_run_id'
        AND r.agent_id = ${scope.agentId}::uuid)
      ${input.query ? Prisma.sql`AND position(lower(${input.query}) in lower(t.content)) > 0` : Prisma.empty}
      ${input.category ? Prisma.sql`AND t.memory_category = ${input.category}::"ThoughtMemoryCategory"` : Prisma.empty}
      ${input.sourceChannelId ? Prisma.sql`AND t.channel_id = ${input.sourceChannelId}::uuid` : Prisma.empty}
    ORDER BY GREATEST(t.created_at, (t.metadata->>'restated_at')::timestamp) DESC, t.id ASC
    LIMIT ${resolvePageLimit(input.limit)} OFFSET ${input.offset ?? 0}
  `)
  const thoughts = await db.thought.findMany({
    where: { ...personalThoughtWhere(scope), id: { in: rows.map(row => row.id) } },
    include: { disclosureSources: true },
  })
  const byId = new Map(thoughts.map(thought => [thought.id, thought]))
  return rows.map(({ id }) => byId.get(id) ?? null)
}

/**
 * The person's newest word first: one they said again counts from then
 * (`restateMemory`). Saving-agent lineage is checked before pagination, then
 * current source authority is rechecked on loaded rows.
 */
export const findExplicitPersonalThoughtCandidates = async (db: PersonalThoughtReader, scope: PersonalThoughtScope,
  input: CandidateInput = {}): Promise<ExplicitPersonalThought[]> =>
  (await findCandidateBatch(db, scope, input)).filter((thought): thought is ExplicitPersonalThought => thought !== null)

type Authority = {
  /** What the original turn and the run that saved it carried, plus their conversation and the person. */
  basis: Array<{ scopeType: string; scopeId: string }>;
  /** The same without the conversation and the person: what saving it there had read. */
  carried: Array<{ scopeType: string; scopeId: string }>;
  privateSources: Array<{ sourceChannelId: string; sourceAuthorUserId: string }>;
}

const readableOrigin = (
  scope: PersonalThoughtScope,
  thought: ExplicitPersonalThought,
  finishLinkedForget?: boolean,
) => {
  const parsed = Provenance.safeParse(thought.metadata)
  const personal = thought.audienceType === 'user' && thought.audienceId === scope.userId
    && thought.ownerType === 'user' && thought.ownerId === scope.userId && thought.userId === scope.userId
    && thought.memoryCategory === 'preference'
  const roomFact = thought.audienceType === 'channel' && thought.audienceId === thought.channelId
    && thought.ownerType === 'agent' && thought.ownerId === scope.agentId && thought.userId === null
    && thought.memoryCategory === 'fact'
  if (!parsed.success || parsed.data.requested_by_user_id !== scope.userId
    || thought.organizationId !== scope.organizationId || thought.teamId !== scope.teamId
    || !personal && !roomFact
    || thought.deletedAt !== null && !(finishLinkedForget
      && parsed.data['remember_admission'] === 'forgotten' && typeof parsed.data['remember_revision_id'] === 'string')
    || thought.privateToAgentId && thought.privateToAgentId !== scope.agentId) return null
  const origin = parsed.data
  if (thought.channelId !== origin.source_channel_id || thought.threadId !== origin.source_thread_id
    || !scope.readableScopeKeys.has(`channel:${origin.source_channel_id}`)
    || thought.disclosureSources.some(source => source.sourceAuthorUserId !== scope.userId
      || !scope.readableScopeKeys.has(`channel:${source.sourceChannelId}`))) return null
  return origin
}

/** Resolve the same live source authority for single reads and whole candidate batches. */
const resolveBatchAuthority = async (db: PersonalThoughtReader, scope: PersonalThoughtScope,
  thoughts: readonly ExplicitPersonalThought[], finishLinkedForget?: boolean): Promise<Map<string, Authority>> => {
  const candidates = thoughts.flatMap(thought => {
    const origin = readableOrigin(scope, thought, finishLinkedForget)
    return origin ? [{ thought, origin }] : []
  })
  if (!candidates.length) return new Map()
  const runIds = [...new Set(candidates.map(({ origin }) => origin.source_run_id.toLowerCase()))]
  const messageIds = [...new Set(candidates.map(({ origin }) => origin.source_message_id.toLowerCase()))]
  const channelIds = [...new Set(candidates.flatMap(({ thought, origin }) =>
    [origin.source_channel_id, ...thought.disclosureSources.map(source => source.sourceChannelId)]))]
  const [runs, messages, channels] = await Promise.all([
    db.run.findMany({ where: { id: { in: runIds }, agentId: scope.agentId },
      select: { id: true, threadId: true, thread: { select: { channelId: true } },
        basisScopes: { select: { scopeType: true, scopeId: true } } } }),
    db.message.findMany({
      where: { id: { in: messageIds }, userId: scope.userId, role: 'user', deletedAt: null },
      select: {
        id: true, threadId: true, agentId: true, onBehalfOfUserId: true, role: true, userId: true, metadata: true,
        basisScopes: { select: { scopeType: true, scopeId: true } },
      },
    }),
    db.channel.findMany({ where: { id: { in: channelIds }, organizationId: scope.organizationId,
      deletedAt: null, ...channelInTeamWhere(scope.teamId, scope.userId) },
    select: { id: true, type: true, projectId: true, project: { select: { channelRoot: true } } } }),
  ])
  const runById = new Map(runs.map(run => [run.id, run]))
  const messageById = new Map(messages.map(message => [message.id, message]))
  const channelById = new Map(channels.map(channel => [channel.id, channel]))
  const allowed = new Map<string, Authority>()
  for (const { thought, origin } of candidates) {
    const run = runById.get(origin.source_run_id.toLowerCase())
    const message = messageById.get(origin.source_message_id.toLowerCase())
    const channel = channelById.get(origin.source_channel_id)
    if (!run || run.threadId !== origin.source_thread_id || run.thread.channelId !== origin.source_channel_id
      || !message || message.threadId !== origin.source_thread_id || originalHumanAuthorId(message) !== scope.userId
      || !channel || thought.audienceType === 'channel' && channel.type !== 'dm'
      // Homes, direct messages and shared rooms hang from the team's channel
      // root, which nobody is a member of: reading the conversation is the access.
      || thought.projectId && !(channel.project?.channelRoot && channel.projectId === thought.projectId)
        && !scope.readableScopeKeys.has(`project:${thought.projectId}`)
      || thought.disclosureSources.some(source => !channelById.has(source.sourceChannelId))) continue
    const sources = [...run.basisScopes, ...message.basisScopes]
    if (sources.some(source => !scope.readableScopeKeys.has(`${source.scopeType}:${source.scopeId}`))) continue
    allowed.set(thought.id, {
      carried: sources,
      basis: [...sources, { scopeType: 'channel', scopeId: origin.source_channel_id }, { scopeType: 'user', scopeId: scope.userId }],
      privateSources: [{ sourceChannelId: origin.source_channel_id, sourceAuthorUserId: scope.userId },
        ...thought.disclosureSources.map(source => ({ sourceChannelId: source.sourceChannelId,
          sourceAuthorUserId: scope.userId }))],
    })
  }
  return allowed
}

/** IDs and a personal audience alone grant nothing; every original source still has to be readable. */
export const resolveExplicitPersonalThoughtAuthority = async (db: PersonalThoughtReader,
  scope: PersonalThoughtScope, thought: ExplicitPersonalThought,
  options: { finishLinkedForget?: boolean } = {}): Promise<Authority | null> =>
  (await resolveBatchAuthority(db, scope, [thought], options.finishLinkedForget)).get(thought.id) ?? null

/** Keep the raw offset contract while filling the visible page and finding a readable successor. */
export const listReadableExplicitPersonalThoughts = async (db: PersonalThoughtReader, scope: PersonalThoughtScope,
  input: { offset?: number; query?: string; limit?: number }): Promise<{
    rows: ExplicitPersonalThought[]; nextOffset: number | null;
  }> => {
  const rows: ExplicitPersonalThought[] = []
  const limit = resolvePageLimit(input.limit)
  const batchSize = 100
  let offset = input.offset ?? 0
  for (;;) {
    const batch = await findCandidateBatch(db, scope, { offset, query: input.query, limit: batchSize })
    const authority = await resolveBatchAuthority(db, scope, batch.filter(thought => thought !== null))
    for (const [index, thought] of batch.entries()) {
      if (!thought || !authority.has(thought.id)) continue
      if (rows.length === limit) return { rows, nextOffset: offset + index }
      rows.push(thought)
    }
    if (batch.length < batchSize) return { rows, nextOffset: null }
    offset += batch.length
  }
}
