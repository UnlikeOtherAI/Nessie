import { hasTeamPractice } from './team-practice-authority.js'
import { resolvePageLimit } from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'
import {
  forgetThoughtOfRecord,
  thoughtOfRecord, thoughtRecordId,
  memoryEditGrant,
  memoryForgetGrant,
  RememberRequestError,
  rememberContentHash,
  rememberRequestHash,
  type RememberClient,
  type RememberConnection,
  type RememberPerson,
} from '@nessie/memory'
import { isSelectedTeam } from '@nessie/db'
import type {
  AgentMemoryDetail,
  AgentMemoryEditResult,
  AgentMemoryItem,
  AgentMemoryList,
  AgentMemoryScope,
  AgentMemorySettings,
  AuthorizedActionContext,
  MemoryConnectionCheck,
  MemoryConnectionStatus,
  RememberCardEntry,
  RememberCohort,
  RememberDescriptor,
  RememberRevision,
  UoaSessionIdentity,
} from '@nessie/schemas'

import { describeMemorySources } from './agent-memory-sources.js'
import { learnedRevisionView } from './agent-memory-learning-view.js'
import {
  loadMemoryAgent,
  memoryCohortWritable,
  resolveMemoryAgentAuthority,
  resolveMemoryReadableScopeKeys,
  sourcesReadable,
  type MemoryGatePool,
} from './memory-gate.js'

import { changeLocalMemory, isLocalMemoryId, linkedMemoryRevision, listLocalMemories,
  loadLocalMemory, readLocalMemory } from './agent-local-memories.js'
import { changeLearnedThought, isLearnedThoughtId, listLearnedThoughts, loadLearnedThought,
  readLearnedThought } from './agent-learned-thoughts.js'

/**
 * The Memories view (docs/standards/agent-memories.md): what an agent learned,
 * read from the memory service as the person looking, inside their selected
 * team, filtered by the one source gate. Explicit personal saves also retain their local Thought record. Local review
 * uses its original source authority; linked records keep Remember operations.
 */

export type AgentMemoriesDeps = {
  client: RememberClient | null
  connection: RememberConnection | null
  now?: () => number
  pool: MemoryGatePool
  prisma: PrismaClient
  /** The readable places (`resolveMemoryReadableScopeKeys`); replaced only in tests. */
  readableScopeKeys?: (viewer: MemoryViewer, agentId: string) => Promise<string[]>
  /** The agent page's Save authority (`resolveMemoryAgentAuthority`); replaced only in tests. */
  agentAuthority?: (person: MemoryActor, agentId: string) => Promise<{ canEdit: boolean; refusal: string | null }>
}

export { AgentMemoryError } from './agent-memory-actor.js'
import { AgentMemoryError, type MemoryActor } from './agent-memory-actor.js'
export type { MemoryActor } from './agent-memory-actor.js'
export type MemoryViewer = MemoryActor & { identity: UoaSessionIdentity & { tokenVersion: number } }

/** The agent id the connection check binds: no agent's memory is read or written. */
export const CONNECTION_CHECK_AGENT_ID = 'nessie-connection-check'

const viewerOf = (actor: AuthorizedActionContext): MemoryViewer => {
  const identity = actor.actionContext.uoaIdentity
  const teamId = actor.tenant.teamId
  if (actor.actor.actorType !== 'user') throw new AgentMemoryError(403, 'PERSON_REQUIRED', 'Memories are read by a person.')
  if (!isSelectedTeam(teamId)) throw new AgentMemoryError(409, 'TEAM_REQUIRED', 'Choose a team to see its memories.')
  if (!identity || identity.tokenVersion === null) throw new RememberRequestError('identity_required', 'uoa_identity_required')
  return {
    actor,
    identity: { ...identity, tokenVersion: identity.tokenVersion },
    organizationId: actor.tenant.organizationId,
    teamId,
    uoaIdentity: identity,
    userId: actor.actor.actorId,
  }
}

const requireClient = (deps: AgentMemoriesDeps): RememberClient => {
  if (!deps.client || !deps.connection) throw new RememberRequestError('not_configured', 'memory_not_configured')
  return deps.client
}

const readable = async (deps: AgentMemoriesDeps, viewer: MemoryViewer, agentId: string): Promise<string[]> =>
  deps.readableScopeKeys
    ? deps.readableScopeKeys(viewer, agentId)
    : resolveMemoryReadableScopeKeys(deps.prisma, deps.pool, {
      agentId,
      sourceActor: viewer.actor,
      organizationId: viewer.organizationId,
      teamId: viewer.teamId,
      uoaIdentity: viewer.identity,
      userId: viewer.userId,
    })

const agentAuthority = (deps: AgentMemoriesDeps, memoryActor: MemoryActor, agentId: string) =>
  deps.agentAuthority
    ? deps.agentAuthority(memoryActor, agentId)
    : resolveMemoryAgentAuthority(deps.prisma, {
      agentId,
      sourceActor: memoryActor.actor,
      organizationId: memoryActor.organizationId,
      teamId: memoryActor.teamId,
      userId: memoryActor.userId,
      ...(memoryActor.uoaIdentity ? { uoaIdentity: memoryActor.uoaIdentity } : {}),
    })

const person = (viewer: MemoryViewer, agentId: string, grantId?: string): RememberPerson => ({
  actor: viewer.actor,
  agentId,
  destinationId: `knowledge:${agentId}`,
  ...(grantId ? { grantId } : {}),
})

/** The team boundary, applied again to what came back: another team's memory is never shown. */
const inViewerTeam = (cohort: RememberCohort, teamId: string, viewer: MemoryViewer): boolean =>
  cohort.organizationId === viewer.identity.organizationId
  && cohort.teamId === viewer.identity.teamId
  && teamId === viewer.identity.teamId
  && (cohort.scope === 'shared' || cohort.subject === viewer.identity.subject)

const otherAgent = (cohort: RememberCohort, agentId: string): boolean =>
  cohort.agentId !== null && cohort.agentId !== agentId

const descriptorItem = (descriptor: RememberDescriptor, agentId: string): AgentMemoryItem => ({
  otherAgent: otherAgent(descriptor.cohort, agentId),
  recordId: descriptor.recordId,
  revisionId: descriptor.revisionId,
  role: descriptor.role,
  scope: descriptor.cohort.scope,
  slot: null,
  state: descriptor.state,
  text: descriptor.descriptor,
})

const cardItem = (entry: RememberCardEntry): AgentMemoryItem => ({
  otherAgent: false,
  recordId: entry.recordId,
  revisionId: entry.revisionId,
  role: entry.role,
  scope: 'personal',
  slot: entry.slot,
  state: 'active',
  text: entry.text,
})

export const memoryConnectionStatus = (
  deps: AgentMemoriesDeps,
  actor: AuthorizedActionContext,
): MemoryConnectionStatus => {
  const identity = actor.actionContext.uoaIdentity
  return {
    configured: deps.connection !== null,
    identityReady: Boolean(identity && identity.tokenVersion !== null && isSelectedTeam(actor.tenant.teamId)),
    service: deps.connection?.origin ?? null,
  }
}

/**
 * Check connection: one read and one write round trip as the person, each
 * with its own delegated operation and the live source callback, creating no
 * memory. A read that works never stands in for a write.
 */
export const checkMemoryConnection = async (
  deps: AgentMemoriesDeps,
  actor: AuthorizedActionContext,
): Promise<MemoryConnectionCheck> => {
  const leg = async (endpoint: 'health' | 'writeHealth'): Promise<MemoryConnectionCheck['read']> => {
    try {
      const viewer = viewerOf(actor)
      await requireClient(deps).human(endpoint, {}, person(viewer, CONNECTION_CHECK_AGENT_ID))
      return { failure: null, ok: true }
    } catch (error) {
      if (error instanceof RememberRequestError) return { failure: error.failure, ok: false }
      if (error instanceof AgentMemoryError) return { failure: 'identity_required', ok: false }
      throw error
    }
  }
  const [read, write] = await Promise.all([leg('health'), leg('writeHealth')])
  return { checkedAt: new Date((deps.now ?? Date.now)()).toISOString(), read, write }
}

export const readAgentMemorySettings = async (
  deps: AgentMemoriesDeps,
  actor: AuthorizedActionContext,
  agentId: string,
): Promise<AgentMemorySettings> => {
  const agent = await loadMemoryAgent(deps.prisma, actor.tenant.organizationId, agentId)
  if (!agent) throw new AgentMemoryError(404, 'AGENT_NOT_FOUND', 'Agent not found')
  const teamId = actor.tenant.teamId
  const authority = actor.actor.actorType === 'user' && isSelectedTeam(teamId)
    ? await agentAuthority(deps, {
      actor,
      organizationId: actor.tenant.organizationId,
      teamId,
      userId: actor.actor.actorId,
      ...(actor.actionContext.uoaIdentity ? { uoaIdentity: actor.actionContext.uoaIdentity } : {}),
    }, agentId)
    : { canEdit: false, refusal: 'Choose a team to change this agent.' }
  return {
    canChange: authority.canEdit,
    connection: memoryConnectionStatus(deps, actor),
    enabled: agent.memoryEnabled,
    refusal: authority.canEdit ? null : authority.refusal,
  }
}

export const writeAgentMemorySettings = async (
  deps: AgentMemoriesDeps,
  actor: AuthorizedActionContext,
  agentId: string,
  enabled: boolean,
): Promise<AgentMemorySettings> => {
  const current = await readAgentMemorySettings(deps, actor, agentId)
  if (!current.canChange) {
    throw new AgentMemoryError(403, 'AGENT_MEMORY_SWITCH_DENIED', current.refusal ?? 'You cannot change this agent.')
  }
  await deps.prisma.agent.update({ data: { memoryEnabled: enabled }, where: { id: agentId } })
  return { ...current, enabled }
}

/**
 * One page of the view. The personal scope's first page leads with the
 * person's card — the four how-to-treat-me slots, then its other entries —
 * and continues with what was learned; the shared scope lists what the agent
 * keeps for its team. Remember filters by the readable places before ranking;
 * the team boundary and the card's source check are applied again here.
 */
export const listAgentMemories = async (
  deps: AgentMemoriesDeps,
  actor: AuthorizedActionContext,
  agentId: string,
  input: { offset?: number; query?: string; limit?: number; scope: AgentMemoryScope;
    store?: 'local' | 'remember' | 'learned' },
): Promise<AgentMemoryList> => {
  if (input.store === 'local') return listLocalMemories(deps, actor, agentId, input)
  if (input.store === 'learned') return listLearnedThoughts(deps, actor, agentId, input)
  const client = requireClient(deps)
  const viewer = viewerOf(actor)
  const keys = await readable(deps, viewer, agentId)
  const allowed = new Set(keys)
  const filters = { scopeKeys: keys }
  const query = input.query?.trim() ?? ''
  const offset = input.offset ?? 0
  const withCard = input.scope === 'personal' && !query && offset === 0
  const [card, found] = await Promise.all([
    withCard ? client.human('card', { filters }, person(viewer, agentId)) : Promise.resolve(null),
    client.human('discover', {
      filters,
      limit: resolvePageLimit(input.limit),
      mode: 'inspection',
      ...(offset > 0 ? { offset } : {}),
      query,
      scope: input.scope,
    }, person(viewer, agentId)),
  ])
  const current = card?.status === 'current' ? card : null
  const slots = (current?.slots ?? []).map(cardItem)
  const entries = (current?.entries ?? []).filter((entry) => sourcesReadable(entry.sources, allowed)).map(cardItem)
  const onCard = new Set([...slots, ...entries].map((item) => item.revisionId))
  const records = found.descriptors
    .filter((descriptor) => descriptor.cohort.scope === input.scope
      && inViewerTeam(descriptor.cohort, descriptor.teamId, viewer)
      && !onCard.has(descriptor.revisionId))
    .map((descriptor) => descriptorItem(descriptor, agentId))
  return {
    card: current ? { entries, omitted: current.omitted, slots } : null,
    nextOffset: found.nextOffset,
    records,
    retrieval: found.retrieval.mode,
    scope: input.scope,
  }
}

/** One revision, whole, when the person may open every source it was learned from. */
const loadReadableRevision = async (
  deps: AgentMemoriesDeps,
  actor: AuthorizedActionContext,
  agentId: string,
  revisionId: string,
): Promise<{ revision: RememberRevision; viewer: MemoryViewer }> => {
  const client = requireClient(deps)
  const viewer = viewerOf(actor)
  const allowed = new Set(await readable(deps, viewer, agentId))
  let result
  try {
    result = await client.human('materialise', { maxTokens: 1_000_000, mode: 'inspection', revisionId }, person(viewer, agentId))
  } catch (error) {
    // The source callback refused: to this person the memory does not exist.
    if (error instanceof RememberRequestError && error.status === 403 && error.failure === 'refused'
      && ['source_denied', 'memory_unavailable', 'cohort_denied'].includes(error.code)) {
      throw new AgentMemoryError(404, 'MEMORY_NOT_FOUND', 'Memory not found')
    }
    throw error
  }
  if (result.status !== 'materialised') throw new AgentMemoryError(404, 'MEMORY_NOT_FOUND', 'Memory not found')
  const { revision } = result
  if (!inViewerTeam(revision.cohort, revision.teamId, viewer)
    || !sourcesReadable(revision.evidence.map((evidence) => evidence.source), allowed)) {
    throw new AgentMemoryError(404, 'MEMORY_NOT_FOUND', 'Memory not found')
  }
  return { revision, viewer }
}

const writable = (deps: AgentMemoriesDeps, viewer: MemoryViewer, agentId: string, cohort: RememberCohort) =>
  memoryCohortWritable(cohort, {
    agentAuthority: () => agentAuthority(deps, viewer, agentId),
    agentId,
    identity: viewer.identity,
  })

export const readAgentMemory = async (
  deps: AgentMemoriesDeps,
  actor: AuthorizedActionContext,
  agentId: string,
  revisionId: string,
): Promise<AgentMemoryDetail> => {
  if (isLearnedThoughtId(revisionId)) {
    const { linked } = await loadLearnedThought(deps, actor, agentId, revisionId)
    return linked ? readAgentMemory(deps, actor, agentId, linked) : readLearnedThought(deps, actor, agentId, revisionId)
  }
  if (isLocalMemoryId(revisionId)) return readLocalMemory(deps, actor, agentId, revisionId)
  const { revision, viewer } = await loadReadableRevision(deps, actor, agentId, revisionId)
  const [canWrite, sources] = await Promise.all([
    writable(deps, viewer, agentId, revision.cohort),
    describeMemorySources(deps.prisma, viewer, revision.evidence.map((evidence) => evidence.source)),
  ])
  const changeable = canWrite && !await hasTeamPractice(deps.prisma, actor.tenant.organizationId,
    viewer.teamId, revision.evidence.map(item => item.source), revision.recordId)
    && !['tombstoned', 'rejected'].includes(revision.state)
  return {
    canEdit: changeable,
    canForget: canWrite,
    learning: await learnedRevisionView(deps.prisma, revision,
      actor.tenant.organizationId, actor.tenant.teamId!, canWrite, new Set(await readable(deps, viewer, agentId))),
    createdAt: new Date(revision.createdAt).toISOString(),
    descriptor: revision.descriptor,
    markdown: revision.markdown,
    otherAgent: otherAgent(revision.cohort, agentId),
    recordId: revision.recordId,
    revisionId: revision.revisionId,
    role: revision.role,
    scope: revision.cohort.scope,
    slot: revision.cardSlot ?? null,
    sources,
    state: revision.state,
  }
}

/**
 * Saves the person's correction as a draft revision of the one they read. The
 * memory service keeps the previous active version in use: a human edit is
 * unverified evidence, never an activation.
 */
export const editAgentMemory = async (
  deps: AgentMemoriesDeps,
  actor: AuthorizedActionContext,
  agentId: string,
  revisionId: string,
  input: { markdown: string; requestId: string },
  expectedThoughtId?: string,
): Promise<AgentMemoryEditResult> => {
  if (isLearnedThoughtId(revisionId)) {
    const viewed = await loadLearnedThought(deps, actor, agentId, revisionId).catch(error => {
      if (error instanceof AgentMemoryError && error.status === 404) return null
      throw error
    })
    const { thought, linked } = viewed ?? { thought: null, linked: null }
    if (linked && thought) return editAgentMemory(deps, actor, agentId, linked, input, thought.id)
    return { revisionId: await changeLearnedThought(deps, actor, agentId, revisionId, input.markdown, input.requestId), state: 'draft' }
  }
  if (isLocalMemoryId(revisionId)) {
    const { thought } = await loadLocalMemory(deps, actor, agentId, revisionId)
    const linked = linkedMemoryRevision(thought)
    if (linked) return editAgentMemory(deps, actor, agentId, linked, input, thought.id)
    return { revisionId: await changeLocalMemory(deps, actor, agentId, revisionId, input), state: 'active' }
  }
  const { revision, viewer } = await loadReadableRevision(deps, actor, agentId, revisionId)
  if (await hasTeamPractice(deps.prisma, actor.tenant.organizationId,
    viewer.teamId, revision.evidence.map(item => item.source), revision.recordId)
    || !(await writable(deps, viewer, agentId, revision.cohort))) {
    throw new AgentMemoryError(403, 'MEMORY_WRITE_DENIED', 'You cannot change this memory.')
  }
  if (expectedThoughtId && revision.recordId !== thoughtRecordId(expectedThoughtId)) {
    throw new AgentMemoryError(404, 'MEMORY_NOT_FOUND', 'Memory not found')
  }
  const markdownHash = rememberContentHash(input.markdown)
  if (markdownHash === revision.canonicalHash) throw new AgentMemoryError(400, 'MEMORY_UNCHANGED', 'Nothing was changed.')
  const client = requireClient(deps)
  const reviewId = input.requestId
  const window = {
    afterSequence: 0,
    manifestHash: rememberRequestHash({ markdownHash, revisionId: revision.revisionId }),
    policyVersion: 'human-edit-v1',
    streamId: `knowledge-edit:${reviewId}`,
    throughSequence: 1,
  }
  await client.fence({
    cohort: revision.cohort,
    epoch: 1,
    expiresAt: (deps.now ?? Date.now)() + 60_000,
    reviewId,
    window,
  })
  const receipt = await client.human('admit', {
    cohort: revision.cohort,
    epoch: 1,
    idempotencyKey: `human-edit:${reviewId}`,
    proposal: {
      applicability: revision.applicability,
      ...(revision.cardSlot ? { cardSlot: revision.cardSlot } : {}),
      descriptor: revision.descriptor,
      evidence: revision.evidence,
      expectedRevisionId: revision.revisionId,
      manifest: revision.manifest,
      markdown: input.markdown,
      recordId: revision.recordId,
      revalidateAfter: revision.revalidateAfter,
      risk: revision.risk,
      role: revision.role,
    },
    reviewId,
    sources: revision.evidence,
    window,
  }, person(viewer, agentId, memoryEditGrant({ markdownHash, risk: revision.risk, role: revision.role })))
  return { revisionId: receipt.revisionId, state: 'draft' }
}

/**
 * Forgets the whole memory — every version — for everyone it was kept for,
 * and the thought it was admitted from with it, so the agent's own recall
 * forgets it too.
 *
 * The thought goes first. If the memory service then does not answer, the
 * agent knows less than the view shows, never more, and pressing Forget again
 * finishes it. The other order could leave the service saying "forgotten"
 * while thought recall still served the text, and a record the service no
 * longer returns leads nowhere back to its thought.
 */
export const forgetAgentMemory = async (
  deps: AgentMemoriesDeps,
  actor: AuthorizedActionContext,
  agentId: string,
  revisionId: string,
  expectedThoughtId?: string,
): Promise<{ forgotten: true }> => {
  if (isLearnedThoughtId(revisionId)) {
    const { thought, linked } = await loadLearnedThought(deps, actor, agentId, revisionId)
    if (linked) return forgetAgentMemory(deps, actor, agentId, linked, thought.id)
    await changeLearnedThought(deps, actor, agentId, revisionId, null)
    return { forgotten: true }
  }
  if (isLocalMemoryId(revisionId)) {
    const { thought } = await loadLocalMemory(deps, actor, agentId, revisionId, true)
    const linked = linkedMemoryRevision(thought)
    if (linked) return forgetAgentMemory(deps, actor, agentId, linked, thought.id)
    await changeLocalMemory(deps, actor, agentId, revisionId, null)
    return { forgotten: true }
  }
  const { revision, viewer } = await loadReadableRevision(deps, actor, agentId, revisionId)
  if (!(await writable(deps, viewer, agentId, revision.cohort))) {
    throw new AgentMemoryError(403, 'MEMORY_WRITE_DENIED', 'You cannot forget this memory.')
  }
  if (expectedThoughtId && revision.recordId !== thoughtRecordId(expectedThoughtId)) {
    throw new AgentMemoryError(404, 'MEMORY_NOT_FOUND', 'Memory not found')
  }
  const retired = await forgetThoughtOfRecord(
    {
      cohortAgentId: revision.cohort.agentId, organizationId: viewer.organizationId,
      recordId: revision.recordId, teamId: viewer.teamId,
      userId: revision.cohort.scope === 'personal' ? viewer.userId : null,
    },
    deps.pool,
  )
  const linkedId = thoughtOfRecord(revision.recordId)
  if (!retired && linkedId) {
    const held = await deps.prisma.thought.findFirst({ where: { id: linkedId,
      organizationId: viewer.organizationId, teamId: viewer.teamId,
      metadata: { path: ['memory_origin'], equals: 'team_practice' } }, select: { metadata: true } })
    if (held && (held.metadata as Record<string, unknown>)['remember_admission'] !== 'forgotten') {
      throw new AgentMemoryError(403, 'MEMORY_WRITE_DENIED', 'You cannot forget this memory.')
    }
  }
  await requireClient(deps).human('forget', { recordId: revision.recordId }, person(viewer, agentId, memoryForgetGrant()))
  return { forgotten: true }
}
