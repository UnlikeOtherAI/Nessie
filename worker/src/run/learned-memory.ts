import { randomUUID } from 'node:crypto'

import {
  createRememberClient,
  loadRememberConnection,
  type RememberClient,
  type RememberFetch,
  type RememberPerson,
} from '@nessie/memory'
import { createUoaDelegatedIdentityService, type UoaDelegatedIdentityService,
  type UoaAssuranceResolver } from '@nessie/runtime'
import type {
  AuthorizedActionContext,
  RememberCardEntry,
  RememberDescriptor,
  RunExecuteJobPayload,
  UoaSessionIdentity,
} from '@nessie/schemas'
import type { PrismaClient } from '@prisma/client'

import type { MemoryEntry } from './execute/memory-budget.js'

/**
 * Learned recall and admission against the memory service (remember.ninja):
 * step 8 of docs/plans/2026-10-02-memory-gating-and-learning.md, held to its
 * budget. A keyed card read and one indexed discover per message, both under a
 * short time budget the run never waits past; admission after the run, in its
 * consolidation job. Without `NESSIE_REMEMBER_URL` none of this exists and
 * recall is exactly the thought recall it was (docs/standards/agent-memories.md
 * → "Learned recall and admission").
 */

/** How long a run waits for the card and the discover before it proceeds without them. */
export const LEARNED_RECALL_BUDGET_MS = 800

type CardCacheEntry = { entries: RememberCardEntry[]; revision: string; slots: RememberCardEntry[] }

/**
 * The memory service as one worker process holds it, built once at start:
 * its client (whose delegations stay cached between runs) and the last card
 * each person, agent, team and set of places read, by revision. The card cache
 * is a bounded read-through cache, never an authority: every read sends its
 * revision and Remember answers whether it is still the card, so another
 * replica, or a restart, only costs bytes.
 */
export type LearnedMemoryService = {
  budgetMs: number
  cards: Map<string, CardCacheEntry>
  client: RememberClient
}

export const createLearnedMemoryService = (
  client: RememberClient,
  budgetMs = LEARNED_RECALL_BUDGET_MS,
): LearnedMemoryService => ({ budgetMs, cards: new Map(), client })

/**
 * This deployment's memory service, or null when it is not set up: any part
 * of the connection missing reads as "not set up", never half working.
 */
export const loadLearnedMemoryService = (
  prisma: PrismaClient,
  input: { assuranceResolver?: UoaAssuranceResolver; delegation?: UoaDelegatedIdentityService;
    env?: NodeJS.ProcessEnv; fetch?: RememberFetch } = {},
): LearnedMemoryService | null => {
  const connection = loadRememberConnection(input.env ?? process.env)
  if (!connection) return null
  return createLearnedMemoryService(createRememberClient({
    connection,
    delegation: input.delegation ?? createUoaDelegatedIdentityService({ prisma,
      settings: { ...connection.signing, assuranceResolver: input.assuranceResolver } }),
    ...(input.fetch ? { fetch: input.fetch } : {}),
  }))
}

/**
 * The question's own embedding, when its message is already indexed in this
 * deployment's profile: Remember compares it only with passages of the same
 * profile, and computes its own otherwise. Never a second embedding call here.
 */
export const loadQuestionVector = async (
  prisma: PrismaClient,
  input: { embeddingModel: string; messageId: string | undefined },
): Promise<{ profile: string; values: number[] } | null> => {
  if (!input.messageId) return null
  const rows = await prisma.$queryRaw<{ embedding: string | null }[]>`
    SELECT embedding::text AS embedding FROM message_embeddings
    WHERE message_id = ${input.messageId}::uuid AND status = 'indexed'
      AND embedding_model = ${input.embeddingModel} AND embedding IS NOT NULL
    LIMIT 1`
  const text = rows[0]?.embedding
  if (!text) return null
  const values = text.replace(/^\[|\]$/gu, '').split(',').map(Number)
  return values.length > 0 && values.length <= 4096 && values.every(Number.isFinite)
    ? { profile: input.embeddingModel, values }
    : null
}

/** Whether this agent learns and recalls through the memory service (`Agent.memoryEnabled`). */
export const agentMemoryEnabled = async (prisma: PrismaClient, agentId: string): Promise<boolean> =>
  (await prisma.agent.findUnique({ select: { memoryEnabled: true }, where: { id: agentId } }))?.memoryEnabled === true

/**
 * The person a run's memory requests are made as: the one its reads act for,
 * with the session identity their turn carried, in the run's team. Null when
 * there is no such person, no identity to delegate, or the identity is for a
 * UOA team other than the one the run's team is bound to — a session in one
 * team never reads or files another's memories — and then nothing is asked.
 */
export const runMemoryPerson = async (
  prisma: PrismaClient,
  actorContext: RunExecuteJobPayload['actorContext'],
  input: { agentId: string; channelId: string; runId: string; teamId: string; uoaIdentity?: UoaSessionIdentity },
): Promise<RememberPerson | null> => {
  const userId = actorContext.actionContext.effectiveUserId
    ?? (actorContext.actor.actorType === 'user' ? actorContext.actor.actorId : null)
  const uoaIdentity = input.uoaIdentity ?? actorContext.actionContext.uoaIdentity
  if (!userId || !uoaIdentity || uoaIdentity.tokenVersion === null) return null
  const team = await prisma.team.findUnique({
    select: { externalOrgId: true, externalTeamId: true }, where: { id: input.teamId },
  })
  if (team?.externalTeamId !== uoaIdentity.teamId || team.externalOrgId !== uoaIdentity.organizationId) return null
  const actor = {
    ...actorContext,
    actionContext: { ...actorContext.actionContext, uoaIdentity },
    actor: { actorId: userId, actorType: 'user', roles: actorContext.actor.roles },
    tenant: { ...actorContext.tenant, teamId: input.teamId },
  } as AuthorizedActionContext
  return { actor, agentId: input.agentId, destinationId: `channel:${input.channelId}`, runId: input.runId }
}

const scopeOfKey = (key: string): { scopeId: string; scopeType: string } | null => {
  const index = key.indexOf(':')
  return index > 0 ? { scopeId: key.slice(index + 1), scopeType: key.slice(0, index) } : null
}

export type LearnedRecall = {
  /** The four how-to-treat-me slots: the asker's own, in any room. */
  slots: RememberCardEntry[]
  /** Card entries whose every source passes the room's gate. */
  entries: RememberCardEntry[]
  /** Discovered memories of the person's team, inside the places they were asked for (not yet placed). */
  descriptors: RememberDescriptor[]
  /** Scopes the loaded entries carry into the run's sink. */
  scopes: { scopeId: string; scopeType: string }[]
  /** The service did not answer inside the budget, or failed: the run went on without it. */
  unavailable: boolean
}

const CARD_CACHE_LIMIT = 500

const cardKey = (person: RememberPerson, keys: readonly string[]): string => {
  const identity = person.actor.actionContext.uoaIdentity
  return [person.agentId, identity?.subject, identity?.teamId, [...keys].sort().join(',')].join('|')
}

const keepCard = (cards: LearnedMemoryService['cards'], key: string, entry: CardCacheEntry): void => {
  cards.delete(key)
  cards.set(key, entry)
  if (cards.size > CARD_CACHE_LIMIT) cards.delete(cards.keys().next().value as string)
}

const withinBudget = async <T>(work: Promise<T>, budgetMs: number): Promise<T | null> => {
  let timer: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), budgetMs) })
  try {
    return await Promise.race([work.catch(() => null), late])
  } finally {
    clearTimeout(timer)
  }
}

/**
 * The card and one discover for a run's question, as its person, inside the
 * places the gate already computed (`scopeKeys`): automatic recall sends the
 * room's, a search the person asked for sends theirs. Remember filters inside
 * its one indexed query before ranking; what comes back is checked again here
 * — the team boundary on every discovered memory, and every non-slot card
 * entry's sources against the places sent. The question's existing embedding
 * travels as `queryVector` when there is one; otherwise Remember computes its
 * own. Nothing past the budget is waited for.
 */
export const recallLearnedMemories = async (
  service: LearnedMemoryService,
  person: RememberPerson,
  input: {
    limit: number
    query: string
    queryVector: { profile: string; values: number[] } | null
    scopeKeys: readonly string[]
  },
): Promise<LearnedRecall> => {
  const identity = person.actor.actionContext.uoaIdentity
  const empty: LearnedRecall = { descriptors: [], entries: [], scopes: [], slots: [], unavailable: true }
  if (!identity || input.scopeKeys.length === 0) return empty
  const filters = { scopeKeys: [...input.scopeKeys] }
  const key = cardKey(person, input.scopeKeys)
  const cached = service.cards.get(key)
  // Each answers on its own: a card that fails never costs the discover.
  const answered = await withinBudget(Promise.all([
    service.client.human('card', { filters, ...(cached ? { revision: cached.revision } : {}) }, person)
      .catch(() => null),
    service.client.human('discover', {
      filters,
      limit: input.limit,
      mode: 'production',
      query: input.query.slice(0, 2000),
      ...(input.queryVector ? { queryVector: input.queryVector } : {}),
    }, person).catch(() => null),
  ]), service.budgetMs)
  if (!answered || (!answered[0] && !answered[1])) return empty
  const [card, found] = answered
  const current: CardCacheEntry | null = card?.status === 'current'
    ? { entries: card.entries, revision: card.revision, slots: card.slots }
    : card && cached && cached.revision === card.revision ? cached : null
  if (current && card?.status === 'current') keepCard(service.cards, key, current)
  const allowed = new Set(input.scopeKeys)
  const readable = (entry: RememberCardEntry): boolean =>
    entry.sources.length > 0
    && entry.sources.every((source) => source.scopeKey !== undefined && allowed.has(source.scopeKey))
  const entries = (current?.entries ?? []).filter((entry) => entry.slot === null && readable(entry))
  const inTeam = (descriptor: RememberDescriptor): boolean =>
    descriptor.cohort.organizationId === identity.organizationId
    && descriptor.cohort.teamId === identity.teamId && descriptor.teamId === identity.teamId
    && (descriptor.cohort.scope === 'shared' || descriptor.cohort.subject === identity.subject)
    && descriptor.state === 'active'
  const descriptors = (found?.descriptors ?? []).filter(inTeam).slice(0, input.limit)
  const scopes = entries.flatMap((entry) => entry.sources)
    .flatMap((source) => source.scopeKey ? scopeOfKey(source.scopeKey) ?? [] : [])
  return {
    descriptors,
    entries,
    scopes,
    slots: (current?.slots ?? []).filter((entry) => entry.slot !== null),
    unavailable: false,
  }
}

/** What a use report says: what a run loaded or chose, or how a memory it applied turned out. */
export type LearnedUseReport =
  | { descriptors: readonly RememberDescriptor[]; kind: 'retrieved' | 'selected'; runId: string }
  | {
    contextTokens: number
    cost: number
    descriptors: ReadonlyArray<Pick<RememberDescriptor, 'bundleHash' | 'revisionId'>>
    kind: 'outcome'
    /** `evaluation` is the harness's, whose verdicts carry `reason: 'verifier'`. */
    mode?: 'evaluation' | 'production'
    outcome: 'fail' | 'pass'
    /** Which evidence decided it: `verifier`, `next_turn`, `reaction` or `terminal`. */
    reason: string
    runId: string
  }

/**
 * Tell the memory service what a run loaded (`retrieved`), chose by asking
 * (`selected`), or how a memory it applied turned out (`outcome`, after the
 * run), for its ranking and promotion. Never awaited: a lost report costs
 * ranking, not an answer.
 */
export const reportLearnedUse = (
  service: LearnedMemoryService,
  person: RememberPerson,
  input: LearnedUseReport,
): void => {
  const outcome = input.kind === 'outcome'
    ? { contextTokens: input.contextTokens, cost: input.cost, mode: input.mode ?? 'production',
      outcome: input.outcome, reason: input.reason }
    : { contextTokens: 0, cost: 0, mode: 'production', outcome: null, reason: null }
  for (const descriptor of input.descriptors) {
    if (!descriptor.bundleHash) continue
    void service.client.human('use', {
      bundleHash: descriptor.bundleHash,
      elapsedMs: 0,
      eventId: `use:${input.runId}:${descriptor.revisionId}:${randomUUID()}`,
      interventions: 0,
      kind: input.kind,
      revisionId: descriptor.revisionId,
      runId: input.runId,
      sourceSpans: [],
      toolCallIds: [],
      ...outcome,
    }, person).catch(() => undefined)
  }
}

/**
 * The learned half of a run's recalled context, beside its thoughts: the card
 * slots and the learned entries as candidate lines for the memory block, each
 * capped where the block renders it (`renderMemorySection`) and placed by its
 * budget (`packMemorySection`). Null when there is nothing to offer.
 */
export type LearnedContext = { cards: MemoryEntry[]; learned: MemoryEntry[] }

export const buildLearnedContext = (
  recall: LearnedRecall,
  options: { skipRevisionIds?: ReadonlySet<string> } = {},
): LearnedContext | null => {
  const skip = options.skipRevisionIds ?? new Set<string>()
  const cards = recall.slots.map((slot) => ({
    id: slot.revisionId, text: `${slot.slot?.replace(/_/gu, ' ')}: ${slot.text.trim()}`,
  }))
  const learned = [
    ...recall.entries.filter((entry) => !skip.has(entry.revisionId))
      .map((entry) => ({ id: entry.revisionId, reference: `[memory ${entry.revisionId}]`, text: entry.text.trim() })),
    ...recall.descriptors.filter((descriptor) => !skip.has(descriptor.revisionId))
      .map((descriptor) => ({
        id: descriptor.revisionId,
        reference: `[memory ${descriptor.revisionId}]`,
        text: `${descriptor.descriptor.trim()} (applies: ${descriptor.applicability.trim()})`,
      })),
  ]
  return cards.length > 0 || learned.length > 0 ? { cards, learned } : null
}
