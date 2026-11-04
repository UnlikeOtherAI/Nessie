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

/** Saving-agent lineage is checked before pagination, then current source authority is rechecked on loaded rows. */
export const findExplicitPersonalThoughtCandidates = async (db: PersonalThoughtReader, scope: PersonalThoughtScope,
  input: { offset?: number; query?: string; limit?: number } = {}): Promise<ExplicitPersonalThought[]> => {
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
    ORDER BY t.created_at DESC, t.id ASC LIMIT ${resolvePageLimit(input.limit)} OFFSET ${input.offset ?? 0}
  `)
  return db.thought.findMany({ where: { ...personalThoughtWhere(scope), id: { in: rows.map(row => row.id) } },
    include: { disclosureSources: true }, orderBy: [{ createdAt: 'desc' }, { id: 'asc' }] })
}

/** IDs and a personal audience alone grant nothing; every original source still has to be readable. */
export const resolveExplicitPersonalThoughtAuthority = async (db: PersonalThoughtReader,
  scope: PersonalThoughtScope, thought: ExplicitPersonalThought,
  options: { finishLinkedForget?: boolean } = {}): Promise<{ basis: Array<{ scopeType: string; scopeId: string }>;
    privateSources: Array<{ sourceChannelId: string; sourceAuthorUserId: string }> } | null> => {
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
    || thought.deletedAt !== null && !(options.finishLinkedForget
      && parsed.data['remember_admission'] === 'forgotten' && typeof parsed.data['remember_revision_id'] === 'string')
    || thought.privateToAgentId && thought.privateToAgentId !== scope.agentId) return null
  const origin = parsed.data
  if (thought.channelId !== origin.source_channel_id || thought.threadId !== origin.source_thread_id
    || !scope.readableScopeKeys.has(`channel:${origin.source_channel_id}`)
    || thought.projectId && !scope.readableScopeKeys.has(`project:${thought.projectId}`)) return null
  const [run, message, channel] = await Promise.all([
    db.run.findFirst({ where: { id: origin.source_run_id, agentId: scope.agentId,
      threadId: origin.source_thread_id, thread: { channel: { id: origin.source_channel_id,
        organizationId: scope.organizationId, deletedAt: null, ...channelInTeamWhere(scope.teamId) } } },
    select: { basisScopes: { select: { scopeType: true, scopeId: true } } } }),
    db.message.findFirst({ where: { id: origin.source_message_id, threadId: origin.source_thread_id,
      userId: scope.userId, role: 'user', deletedAt: null },
    select: { agentId: true, onBehalfOfUserId: true, role: true, userId: true, metadata: true,
      basisScopes: { select: { scopeType: true, scopeId: true } } } }),
    db.channel.findFirst({ where: { id: origin.source_channel_id, organizationId: scope.organizationId,
      deletedAt: null, ...channelInTeamWhere(scope.teamId) }, select: { id: true, type: true } }),
  ])
  if (!run || !message || originalHumanAuthorId(message) !== scope.userId || !channel
    || roomFact && channel.type !== 'dm'
    || [...run.basisScopes, ...message.basisScopes].some(source =>
    !scope.readableScopeKeys.has(`${source.scopeType}:${source.scopeId}`))) return null
  for (const source of thought.disclosureSources) {
    if (source.sourceAuthorUserId !== scope.userId
      || !scope.readableScopeKeys.has(`channel:${source.sourceChannelId}`)
      || !await db.channel.findFirst({ where: { id: source.sourceChannelId,
        organizationId: scope.organizationId, deletedAt: null, ...channelInTeamWhere(scope.teamId) },
      select: { id: true } })) return null
  }
  return {
    basis: [...run.basisScopes, ...message.basisScopes,
      { scopeType: 'channel', scopeId: origin.source_channel_id }, { scopeType: 'user', scopeId: scope.userId }],
    privateSources: [{ sourceChannelId: origin.source_channel_id, sourceAuthorUserId: scope.userId },
      ...thought.disclosureSources.map(source => ({ sourceChannelId: source.sourceChannelId,
        sourceAuthorUserId: source.sourceAuthorUserId! }))],
  }
}
