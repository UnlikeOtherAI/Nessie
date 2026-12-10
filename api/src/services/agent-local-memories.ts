import { computeFingerprint, retireMemoryDerivations, recallLedgerDbOf } from '@nessie/memory'
import { z } from 'zod'
import { resolvePageLimit } from '@nessie/schemas'
import { Prisma } from '@prisma/client'
import { resolveExplicitPersonalThoughtAuthority, personalThoughtWhere, findExplicitPersonalThoughtCandidates,
  type PersonalThoughtScope,
  type ExplicitPersonalThought } from '@nessie/runtime'
import { isSelectedTeam } from '@nessie/db'
import type { AgentMemoryDetail, AgentMemoryItem, AgentMemoryList, AuthorizedActionContext } from '@nessie/schemas'
import type { AgentMemoriesDeps } from './agent-memories.js'
import { AgentMemoryError } from './agent-memory-actor.js'
import { resolveMemoryReadableScopeKeys } from './memory-gate.js'

const PREFIX = 'local.'
export const localMemoryId = (id: string): string => `${PREFIX}${id}`
export const isLocalMemoryId = (id: string): boolean => id.startsWith(PREFIX)
const notFound = () => new AgentMemoryError(404, 'MEMORY_NOT_FOUND', 'Memory not found')
const metadataOf = (thought: ExplicitPersonalThought): Record<string, Prisma.JsonValue> =>
  thought.metadata as Record<string, Prisma.JsonValue>
export const linkedMemoryRevision = (thought: ExplicitPersonalThought): string | null => {
  const value = metadataOf(thought)['remember_revision_id']
  return typeof value === 'string' && value ? value : null
}

const scopeOf = async (deps: AgentMemoriesDeps, actor: AuthorizedActionContext,
  agentId: string): Promise<PersonalThoughtScope> => {
  if (actor.actor.actorType !== 'user') throw new AgentMemoryError(403, 'PERSON_REQUIRED', 'Memories are read by a person.')
  if (!isSelectedTeam(actor.tenant.teamId)) throw new AgentMemoryError(409, 'TEAM_REQUIRED', 'Choose a team to see its memories.')
  const scope = { agentId, organizationId: actor.tenant.organizationId,
    teamId: actor.tenant.teamId, userId: actor.actor.actorId }
  return { ...scope, readableScopeKeys: new Set(await resolveMemoryReadableScopeKeys(deps.prisma, deps.pool,
    { ...scope, sourceActor: actor, uoaIdentity: actor.actionContext.uoaIdentity })) }
}

export const loadLocalMemory = async (deps: AgentMemoriesDeps, actor: AuthorizedActionContext,
  agentId: string, revisionId: string, finishLinkedForget = false) => {
  const id = revisionId.slice(PREFIX.length)
  if (!isLocalMemoryId(revisionId) || !z.string().uuid().safeParse(id).success) throw notFound()
  const scope = await scopeOf(deps, actor, agentId)
  const thought = await deps.prisma.thought.findFirst({ where: { ...personalThoughtWhere(scope),
    ...(finishLinkedForget ? { deletedAt: undefined } : {}), id },
    include: { disclosureSources: true } })
  if (!thought || !await resolveExplicitPersonalThoughtAuthority(deps.prisma, scope, thought, { finishLinkedForget })) {
    throw notFound()
  }
  return { thought, scope }
}

const itemOf = (thought: ExplicitPersonalThought): AgentMemoryItem => ({
  otherAgent: false, recordId: localMemoryId(thought.id), revisionId: localMemoryId(thought.id),
  role: thought.memoryCategory === 'preference' ? 'preference'
    : thought.memoryType === 'procedural' ? 'procedure' : 'knowledge',
  scope: 'personal', slot: null, state: 'active', text: thought.content, store: 'local',
})

export const listLocalMemories = async (deps: AgentMemoriesDeps, actor: AuthorizedActionContext,
  agentId: string, input: { offset?: number; query?: string; limit?: number; scope: 'personal' | 'shared' }): Promise<AgentMemoryList> => {
  const scope = await scopeOf(deps, actor, agentId)
  if (input.scope !== 'personal') return { card: null, nextOffset: null, records: [], retrieval: 'list', scope: input.scope }
  const offset = input.offset ?? 0
  const limit = resolvePageLimit(input.limit)
  const rows = await findExplicitPersonalThoughtCandidates(deps.prisma, scope, { offset, query: input.query, limit })
  const records: AgentMemoryItem[] = []
  for (const row of rows) {
    if (await resolveExplicitPersonalThoughtAuthority(deps.prisma, scope, row)) records.push(itemOf(row))
  }
  // Offsets count candidates so a denied row does not shift subsequent pages.
  const nextOffset = offset + rows.length
  const more = rows.length === limit && (await findExplicitPersonalThoughtCandidates(deps.prisma, scope,
    { offset: nextOffset, query: input.query, limit: 1 })).length > 0
  return { card: null, nextOffset: more ? nextOffset : null, records, retrieval: 'list', scope: input.scope }
}

export const readLocalMemory = async (deps: AgentMemoriesDeps, actor: AuthorizedActionContext,
  agentId: string, revisionId: string): Promise<AgentMemoryDetail> => {
  const { thought } = await loadLocalMemory(deps, actor, agentId, revisionId)
  // Linked records keep Remember's existing correction/forget semantics; a local ID never bypasses its authority.
  return { ...itemOf(thought), correctionState: linkedMemoryRevision(thought) ? 'draft' : 'active',
    canEdit: true, canForget: true, createdAt: thought.createdAt.toISOString(),
    descriptor: thought.content, markdown: thought.content,
    sources: [{ count: 1, href: `/channels/${thought.channelId}`, kind: 'channel', label: null }] }
}

/** Immutable correction or retirement; a competing edit cannot overwrite an already retired revision. */
export const changeLocalMemory = async (deps: AgentMemoriesDeps, actor: AuthorizedActionContext,
  agentId: string, revisionId: string, input: { markdown: string; requestId: string } | null) => {
  const { thought, scope } = await loadLocalMemory(deps, actor, agentId, revisionId)
  if (linkedMemoryRevision(thought)) {
    throw new AgentMemoryError(409, 'MEMORY_LINKED', 'Change the linked memory through the memory service.')
  }
  if (input?.markdown === thought.content) throw new AgentMemoryError(400, 'MEMORY_UNCHANGED', 'Nothing was changed.')
  return deps.prisma.$transaction(async tx => {
    if (!await resolveExplicitPersonalThoughtAuthority(tx, scope, thought)) throw notFound()
    const metadata = metadataOf(thought)
    const retired = await tx.thought.updateMany({ where: { ...personalThoughtWhere(scope), id: thought.id,
      metadata: { equals: thought.metadata as Prisma.InputJsonValue } }, data: { deletedAt: new Date(),
      appliedCount: 0, passedCount: 0, failedCount: 0,
      metadata: { ...metadata, local_retirement: input ? 'corrected' : 'forgotten', remember_admission: 'forgotten' } } })
    if (retired.count !== 1) throw notFound()
    await retireMemoryDerivations(recallLedgerDbOf(tx), thought.id)
    let nextId: string | null = null
    if (input) {
      const next = await tx.thought.create({ data: {
        content: input.markdown, contentHash: computeFingerprint(input.markdown),
        ownerId: thought.ownerId, ownerType: thought.ownerType, audienceType: thought.audienceType,
        audienceId: thought.audienceId, organizationId: thought.organizationId, projectId: thought.projectId,
        teamId: thought.teamId, channelId: thought.channelId, threadId: thought.threadId, userId: thought.userId,
        privateToAgentId: thought.privateToAgentId, visibility: thought.visibility,
        sensitivityTier: thought.sensitivityTier, memoryType: thought.memoryType,
        memoryCategory: thought.memoryCategory, importance: thought.importance,
        metadata: { ...metadata, local_previous_revision_id: thought.id, local_edit_request_id: input.requestId,
          remember_admission: 'not_admissible' },
        disclosureSources: { create: thought.disclosureSources.map(source => ({ organizationId: source.organizationId,
          sourceChannelId: source.sourceChannelId, sourceAuthorUserId: source.sourceAuthorUserId })) },
      } })
      nextId = localMemoryId(next.id)
      await tx.thoughtLink.create({ data: { sourceId: next.id, targetId: thought.id, relation: 'supersedes' } })
    }
    await tx.thoughtAuditLog.create({ data: { thoughtId: thought.id, actorType: 'user', actorId: scope.userId,
      action: input ? 'corrected' : 'forgotten', diff: { nextRevisionId: nextId } } })
    return nextId
  })
}
