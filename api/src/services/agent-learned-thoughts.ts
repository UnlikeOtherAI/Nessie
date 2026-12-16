import { applyLocalLearningEvent, learningMetadataOf, loadThoughtDisclosureLineage,
  recallLedgerDbOf, lockPracticeMemory, retireMemoryDerivations, computeFingerprint } from '@nessie/memory'
import { isSelectedTeam } from '@nessie/db'
import type { AgentMemoryDetail, AgentMemoryItem, AgentMemoryList, AuthorizedActionContext } from '@nessie/schemas'
import { resolvePageLimit } from '@nessie/schemas'
import { Prisma, type Thought } from '@prisma/client'
import { validateProcedureMarkdown } from '@remember-ninja/learning'

import type { AgentMemoriesDeps } from './agent-memories.js'
import { AgentMemoryError } from './agent-memory-actor.js'
import { resolveMemoryAgentAuthority, resolveMemoryReadableScopeKeys } from './memory-gate.js'
import { memoryStateReason, lastSuccessfulMemoryRun } from './agent-memory-learning-view.js'
import { localLearningNeedsTrials } from './agent-local-learning-risk.js'

const isPractice = (thought: Thought) =>
  (thought.metadata as Record<string, unknown>)?.['memory_origin'] === 'team_practice'
const PREFIX = 'learned.'
export const isLearnedThoughtId = (id: string): boolean => id.startsWith(PREFIX)
const missing = () => new AgentMemoryError(404, 'MEMORY_NOT_FOUND', 'Memory not found')

const scopeOf = async (deps: AgentMemoriesDeps, actor: AuthorizedActionContext, agentId: string) => {
  if (actor.actor.actorType !== 'user' || !isSelectedTeam(actor.tenant.teamId)) throw missing()
  const scope = { agentId, sourceActor: actor, organizationId: actor.tenant.organizationId,
    teamId: actor.tenant.teamId, userId: actor.actor.actorId, uoaIdentity: actor.actionContext.uoaIdentity }
  const allowed = new Set(await resolveMemoryReadableScopeKeys(deps.prisma, deps.pool, scope))
  const authority = await resolveMemoryAgentAuthority(deps.prisma, scope)
  return { ...scope, allowed, canEdit: authority.canEdit }
}

const readable = async (deps: AgentMemoriesDeps, thought: Thought, scope: Awaited<ReturnType<typeof scopeOf>>) => {
  if (thought.organizationId !== scope.organizationId || thought.teamId !== scope.teamId || thought.deletedAt
    || thought.ownerId !== scope.agentId
    || (thought.privateToAgentId && thought.privateToAgentId !== scope.agentId)) return false
  const learning = learningMetadataOf(thought.metadata)
  if (!learning) return false
  const metadata = thought.metadata as Record<string, unknown>
  if (metadata['suppressed'] === true || metadata['suppressionState'] === 'suppressed') return false
  const [lineage] = await loadThoughtDisclosureLineage(deps.pool, [thought.id])
  return !!lineage?.audienceId && !!lineage.audienceType
    && scope.allowed.has(`${lineage.audienceType}:${lineage.audienceId}`)
    && lineage.sources.every(source => scope.allowed.has(`channel:${source.sourceChannelId}`))
}

const itemOf = (thought: Thought, canEdit: boolean): AgentMemoryItem => {
  const learning = learningMetadataOf(thought.metadata)!
  const requiresTrials = learning.state !== 'active' && localLearningNeedsTrials(thought)
  return { store: 'local', otherAgent: false, recordId: `${PREFIX}${thought.id}`, revisionId: `${PREFIX}${thought.id}`,
    role: learning.kind, scope: thought.audienceType === 'team' ? 'shared' : 'personal', slot: null,
    state: learning.state, text: learning.descriptor,
    learning: { applied: thought.appliedCount, passed: thought.passedCount, failed: thought.failedCount,
      canSetReliable: canEdit && !requiresTrials, lastAppliedRunId: null,
      reliableRefusal: !canEdit ? 'write_denied' : requiresTrials ? 'requires_trials' : null,
      stateReason: memoryStateReason(learning.stateReason?.code) } }
}

export const loadLearnedThought = async (deps: AgentMemoriesDeps, actor: AuthorizedActionContext,
  agentId: string, revisionId: string) => {
  const id = revisionId.slice(PREFIX.length)
  const validId = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id)
  if (!isLearnedThoughtId(revisionId) || !validId) throw missing()
  const scope = await scopeOf(deps, actor, agentId)
  const thought = await deps.prisma.thought.findUnique({ where: { id } })
  if (!thought || !await readable(deps, thought, scope)) throw missing()
  const linked = (thought.metadata as Record<string, unknown>)['remember_revision_id']
  return { thought, scope, item: itemOf(thought, scope.canEdit),
    linked: typeof linked === 'string' && linked ? linked : undefined }
}

export const listLearnedThoughts = async (deps: AgentMemoriesDeps, actor: AuthorizedActionContext,
  agentId: string, input: { offset?: number; query?: string; limit?: number; scope: 'personal' | 'shared' })
  : Promise<AgentMemoryList> => {
  const scope = await scopeOf(deps, actor, agentId)
  const limit = resolvePageLimit(input.limit)
  const offset = input.offset ?? 0
  const rows = await deps.prisma.thought.findMany({ where: {
    organizationId: scope.organizationId, teamId: scope.teamId, ownerType: 'agent', ownerId: agentId, deletedAt: null,
    ...(input.scope === 'shared' ? { audienceType: 'team' } : { audienceType: { not: 'team' } }),
    metadata: { path: ['learning'], not: Prisma.AnyNull },
    ...(input.query?.trim() ? { content: { contains: input.query.trim(), mode: 'insensitive' } } : {}),
  }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], skip: offset, take: limit })
  const records: AgentMemoryItem[] = []
  for (const thought of rows) {
    if ((thought.metadata as Record<string, unknown>)['remember_revision_id']) continue
    if (await readable(deps, thought, scope)) records.push(itemOf(thought, scope.canEdit))
  }
  return { card: null, records, scope: input.scope, retrieval: 'list',
    nextOffset: rows.length === limit ? offset + limit : null }
}

export const readLearnedThought = async (deps: AgentMemoriesDeps, actor: AuthorizedActionContext,
  agentId: string, revisionId: string): Promise<AgentMemoryDetail> => {
  const { thought, scope, item } = await loadLearnedThought(deps, actor, agentId, revisionId)
  const last = await lastSuccessfulMemoryRun(deps.prisma, thought.id, scope.allowed)
  return { ...item, canEdit: scope.canEdit && !isPractice(thought), canForget: scope.canEdit, correctionState: 'draft',
    createdAt: thought.createdAt.toISOString(), descriptor: item.text, markdown: thought.content,
    learning: { ...item.learning!, lastAppliedRunId: last?.id ?? null,
      lastSuccessfulRunHref: last?.href ?? null },
    sources: [{ count: 1, kind: thought.audienceType === 'team' ? 'team' : 'channel', label: null,
      href: thought.channelId ? `/channels/${thought.channelId}` : null }] }
}

/** One shared lifecycle function handles the person's explicit offline decision. */
export const setLearnedThoughtReliable = async (deps: AgentMemoriesDeps, actor: AuthorizedActionContext,
  agentId: string, revisionId: string, reliable: boolean): Promise<void> => {
  const { thought, scope, linked } = await loadLearnedThought(deps, actor, agentId, revisionId)
  if (!scope.canEdit) throw new AgentMemoryError(403, 'MEMORY_WRITE_DENIED', 'You cannot change this memory.')
  if (linked) throw new AgentMemoryError(409, 'MEMORY_LINKED', 'Change the linked memory through the memory service.')
  if (reliable && localLearningNeedsTrials(thought)) {
    throw new AgentMemoryError(409, 'MEMORY_TRIAL_REQUIRED', 'This procedure needs independent verification before activation.')
  }
  await deps.prisma.$transaction(async tx => applyLocalLearningEvent(recallLedgerDbOf(tx), {
    thoughtId: thought.id, organizationId: scope.organizationId, event: { type: 'person', reliable },
  }))
}

export const changeLearnedThought = async (deps: AgentMemoriesDeps, actor: AuthorizedActionContext,
  agentId: string, revisionId: string, markdown: string | null, requestId?: string): Promise<string | null> => {
  if (markdown !== null && requestId) {
    const scope = await scopeOf(deps, actor, agentId)
    const held = await deps.prisma.thought.findFirst({ where: { organizationId: scope.organizationId,
      ownerId: agentId, metadata: { path: ['local_edit_request_id'], equals: requestId } } })
    if (held && await readable(deps, held, scope)) {
      if (held.content !== markdown || (held.metadata as Record<string, unknown>)['local_previous_revision_id']
        !== revisionId.slice(PREFIX.length)) throw new AgentMemoryError(409, 'MEMORY_EDIT_CONFLICT', 'This edit request was already used.')
      return `${PREFIX}${held.id}`
    }
  }
  const { thought, scope, linked } = await loadLearnedThought(deps, actor, agentId, revisionId)
  if (!scope.canEdit) throw new AgentMemoryError(403, 'MEMORY_WRITE_DENIED', 'You cannot change this memory.')
  if (linked) throw new AgentMemoryError(409, 'MEMORY_LINKED', 'Change the linked memory through the memory service.')
  const learning = learningMetadataOf(thought.metadata)!
  if (markdown !== null && isPractice(thought)) {
    throw new AgentMemoryError(403, 'MEMORY_WRITE_DENIED', 'You cannot change this memory.')
  }
  if (markdown !== null && validateProcedureMarkdown(markdown, learning.kind).length) {
    throw new AgentMemoryError(400, 'VALIDATION_ERROR', 'Keep every required procedure section within 1600 characters.')
  }
  return deps.prisma.$transaction(async tx => {
    await lockPracticeMemory(recallLedgerDbOf(tx), scope.teamId)
    const retired = await tx.thought.updateMany({ where: { id: thought.id, deletedAt: null,
      metadata: { equals: thought.metadata as Prisma.InputJsonValue } }, data: { deletedAt: new Date(),
      appliedCount: 0, passedCount: 0, failedCount: 0 } })
    if (retired.count !== 1) {
      // Only publication's superseded_by marker may differ from the revision
      // the caller already read and authorized before acquiring the fence.
      if (markdown !== null || !isPractice(thought)) throw missing()
      const held = await tx.$queryRaw`SELECT id FROM thoughts WHERE id = ${thought.id}::uuid
        AND organization_id = ${scope.organizationId}::uuid AND team_id = ${scope.teamId}::uuid
        AND owner_id = ${agentId} AND audience_type = 'team' AND audience_id = team_id
        AND deleted_at IS NOT NULL AND metadata ? 'superseded_by'
        AND metadata - 'superseded_by' = ${JSON.stringify(thought.metadata)}::jsonb FOR UPDATE`
      if (!Array.isArray(held) || !held.length) throw missing()
    }
    await retireMemoryDerivations(recallLedgerDbOf(tx), thought.id, scope)
    await tx.thoughtAuditLog.create({ data: { thoughtId: thought.id, actorType: 'user', actorId: scope.userId,
      action: markdown === null ? 'forgotten' : 'corrected', diff: {} } })
    if (markdown === null) return null
    const next = await tx.thought.create({ data: { organizationId: thought.organizationId, teamId: thought.teamId,
      ownerId: thought.ownerId, ownerType: thought.ownerType,
      audienceId: thought.audienceId, audienceType: thought.audienceType,
      projectId: thought.projectId, channelId: thought.channelId, threadId: thought.threadId, userId: thought.userId,
      privateToAgentId: thought.privateToAgentId, visibility: thought.visibility,
      sensitivityTier: thought.sensitivityTier,
      memoryType: thought.memoryType, memoryCategory: thought.memoryCategory, importance: thought.importance,
      content: markdown, contentHash: computeFingerprint(markdown),
      metadata: { ...(thought.metadata as Prisma.InputJsonObject), supersedes: thought.id,
        local_previous_revision_id: thought.id, ...(requestId ? { local_edit_request_id: requestId } : {}),
        remember_agent_id: scope.agentId, remember_asker_id: scope.userId, remember_admission: 'pending',
        learning: { ...learning, state: 'candidate', stateReason: { code: 'corrected' }, stateAt: Date.now() } },
    } })
    const sources = await tx.thoughtDisclosureSource.findMany({ where: { thoughtId: thought.id } })
    if (sources.length) await tx.thoughtDisclosureSource.createMany({ data: sources.map(source => ({
      thoughtId: next.id, organizationId: source.organizationId,
      sourceChannelId: source.sourceChannelId, sourceAuthorUserId: source.sourceAuthorUserId })) })
    await tx.thoughtLink.create({ data: { sourceId: next.id, targetId: thought.id, relation: 'supersedes' } })
    return `${PREFIX}${next.id}`
  })
}
