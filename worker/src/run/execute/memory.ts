import {
  type AccessibleScopes,
  constrainScopesToDestination,
  constrainScopesToProjectWrite,
  isWithinProjectWriteScopes,
  loadThoughtDisclosureLineage,
  resolveAccessibleScopes,
  searchAndLogThoughtsInScopes,
  thoughtIdsInTeam,
  type RetainSearchResults,
  type ScopeRef,
  type ScopeResolutionMode,
  type SearchResult,
  type ThoughtDisclosureLineage,
} from '@nessie/memory'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import { type LiveEntitlements } from '@nessie/runtime'
import { resolveRunLiveEntitlements } from '../run-live-authority.js'
import {
  agentActsAsRequestingPerson,
  runDelegatesToRequestingPerson,
  type DelegatedRunFacts,
} from '../delegated-identity.js'
import type { RetrievedMemory, RunContext } from './types.js'
import { roomRestrictionOf } from './agent-message.js'
import { markUnknownPrivateConversationScopes } from './private-conversation-lineage.js'
import type { ConsumedSourceSink, PrivateConversationSource, RequestedReadAsker } from './disclosure-basis.js'
import { hasIntrinsicPrivateTodoSources, type PrivateTodoRecallScope } from './agent-todo-disclosure.js'
import type { PrismaClient } from '@prisma/client'
import { resolveRunTeamId } from '../pa-tools/access.js'
import { buildLearnedContext, type LearnedRecall } from '../learned-memory.js'
import { learnedRecallFor, learnedShownByThoughts, type RecallDeps } from './learned-recall.js'

const MAX_MEMORY_RESULTS = 5
const MAX_MEMORY_CONTEXT_LENGTH = 220


/**
 * How many times its normal depth a contained recall searches.
 *
 * A contained run judges each recalled item's whole lineage after the search
 * (`recallLineageGate`), so a search that asked for only the normal count came
 * back short — or empty — whenever the requester's best matches had been fed
 * by a private DM, while material the room may read sat just below the cut.
 * Such a run searches this many times deeper and keeps at most the normal
 * count of what survives. A fixed multiple, so the search stays bounded. Every
 * recall searches at this depth now, a delegate's home included, because every
 * recall also refuses what lies outside its reach (`thoughtWithinReach`): a
 * gone room's memories, re-filed under the person they were learned with,
 * would otherwise crowd out what the run may take.
 */
export const CONTAINED_RECALL_DEPTH = 3

/**
 * The structural facts delegation and containment are decided on, as a run
 * carries them. One reading for recall, history and the transcript alike.
 */
export const runDelegationFacts = (context: {
  agent: Pick<RunContext['agent'], 'agentKind' | 'systemSlug'>
  channel: Pick<RunContext['channel'], 'dmKey' | 'organizationId' | 'systemChannelType'>
}): DelegatedRunFacts => ({
  agentKind: context.agent.agentKind,
  dmKey: context.channel.dmKey,
  organizationId: context.channel.organizationId,
  systemChannelType: context.channel.systemChannelType,
  systemSlug: context.agent.systemSlug,
})

/**
 * Delegate identity decides whose accessible scopes are considered; the
 * DESTINATION decides whether those scopes must be contained.
 *
 * The exemption keys on the surface and never on the agent kind — the scopes
 * doc is explicit about this, and a shared PA presence is exactly why: it
 * carries the owner's identity into a room full of other people. The exempt
 * surfaces are the single-member private homes: the PA's own DM and a DM-homed
 * global agent's own home DM. Both hold exactly one human — enforced by the
 * deferred `channel_members` trigger — so "the destination already implies this
 * person's private estate" is true there and nowhere else.
 *
 * Always on. It used to have a deployment switch (`NESSIE_DISCLOSURE_CONTAINMENT`)
 * from the days it was a rollout floor; automatic recall limited to what the
 * room may see is now a rule (docs/standards/disclosure-boundaries.md, rule 3),
 * not an option.
 */
export const requiresMemoryDestinationContainment = (facts: DelegatedRunFacts): boolean =>
  !runDelegatesToRequestingPerson(facts)

const truncateForContext = (value: string, maxLength: number): string =>
  value.length <= maxLength ? value : `${value.slice(0, maxLength - 3)}...`

const LEADING_SECTION_TAG_REGEX = /^\s*\[[A-Za-z][A-Za-z\s/-]{0,24}\]\s*/

export const stripLeadingSectionTag = (text: string): string =>
  text.replace(LEADING_SECTION_TAG_REGEX, '')

export const buildMemoryContext = (memories: RetrievedMemory[]): string | null => {
  if (memories.length === 0) {
    return null
  }

  const lines = memories.map(
    (memory, index) =>
      `${index + 1}. ${truncateForContext(memory.content.trim(), MAX_MEMORY_CONTEXT_LENGTH)}`,
  )

  return ['Relevant long-term memories:', ...lines].join('\n')
}

/** Which memory tools a run holds, from its resolved toolset. */
export type MemoryToolFacts = { hasSave: boolean; hasSearch: boolean }

/**
 * Guidance for the memory tools a run actually holds, and nothing for one it
 * does not. It replaces the line every trigger prompt used to carry ("store
 * the key findings in your long-term memory"), which named no tool.
 */
export const buildMemoryToolsBlock = (facts: MemoryToolFacts): string | null => {
  const lines = [
    facts.hasSearch
      ? 'Recalled memories are evidence with a date and a source. When the answer depends on earlier work or a '
        + 'detail you lack, search with memory_search; it finds only what the person asking may open.'
      : '',
    facts.hasSave
      ? 'Save a durable finding, decision, procedure or preference with memory_save. Never say something was '
        + 'remembered without its successful result.'
      : '',
  ].filter((line) => line.length > 0)
  return lines.length > 0 ? lines.join(' ') : null
}

const isSuppressedMemory = (metadata: unknown): boolean => {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return false
  }

  const record = metadata as Record<string, unknown>
  return record['suppressed'] === true || record['suppressionState'] === 'suppressed'
}

/** Add each recalled Thought's stored authors without letting another Thought mask a legacy gap. */
export const admitRememberedThoughtLineage = async (
  prisma: PrismaClient,
  sink: ConsumedSourceSink,
  lineages: readonly ThoughtDisclosureLineage[],
): Promise<void> => {
  const unrepresentedAudiences = []
  for (const lineage of lineages) {
    if (lineage.audienceId && lineage.audienceType) {
      sink.add({ scopeId: lineage.audienceId, scopeType: lineage.audienceType })
    }
    for (const source of lineage.sources) sink.addPrivateConversationSource(source)
    if (
      lineage.audienceType === 'channel'
      && lineage.audienceId
      && !lineage.sources.some((source) => source.sourceChannelId === lineage.audienceId)
    ) {
      unrepresentedAudiences.push({ scopeId: lineage.audienceId, scopeType: lineage.audienceType })
    }
  }
  await markUnknownPrivateConversationScopes(prisma, sink, unrepresentedAudiences)
}

/**
 * Every scope a recalled thought brings into the run: its audience, and each
 * private conversation it was captured from, which the sink records as that
 * conversation's channel scope.
 */
export const thoughtLineageScopes = (lineage: ThoughtDisclosureLineage): ScopeRef[] => [
  ...(lineage.audienceId && lineage.audienceType
    ? [{ scopeId: lineage.audienceId, scopeType: lineage.audienceType }]
    : []),
  ...lineage.sources.map((source) => ({ scopeId: source.sourceChannelId, scopeType: 'channel' })),
]

/** A legacy home-channel thought without its author would add unknown lineage on admission. */
export const thoughtLineagePrivateSources = (
  lineage: ThoughtDisclosureLineage,
  privateScope?: PrivateTodoRecallScope,
): readonly PrivateConversationSource[] => lineage.audienceType === 'channel'
  && lineage.audienceId === privateScope?.homeChannelId
  && !lineage.sources.some((source) => source.sourceChannelId === lineage.audienceId)
  ? [...lineage.sources, { sourceChannelId: lineage.audienceId, sourceAuthorUserId: null }]
  : lineage.sources

/**
 * A contained run that holds project-delegated write tools recalls only what
 * every project reader already has (`constrainScopesToProjectWrite`).
 *
 * The project write gate refuses a run holding any channel, team or user
 * source, so a memory the requester's private DM fed — admitted because its
 * audience is the organisation — used to shut every ticket write for the rest
 * of the run, silently. Narrowing recall for exactly these runs keeps the gate
 * as it is: the run simply does not remember that material. A run without
 * write tools, and a delegate in its own home, recall as they always did.
 */
export const requiresProjectWriteRecallContainment = (
  facts: DelegatedRunFacts,
  holdsProjectWriteTools: boolean,
): boolean =>
  holdsProjectWriteTools && requiresMemoryDestinationContainment(facts)

/**
 * Which recalled thoughts a run may take, judged on each one's whole lineage;
 * null when it takes all it can reach.
 *
 * Automatic recall is limited to what the whole room may see
 * (docs/standards/disclosure-boundaries.md, rule 3), so in a contained run a
 * thought is taken only when the room may read its whole lineage
 * (`roomRestrictionOf`), whatever the run already holds. A shared agent posting
 * into a public room used to recall its requester's private DM with it — for a
 * schedule, the schedule's owner — and the post was withheld from everyone
 * else in the room. Material the room may read, from any conversation, is
 * still recalled. A run lent project writes takes the narrower floor of what
 * every project reader has, because the write gate refuses even the room's own
 * team and channel. A delegate home offered private checklist writes instead
 * takes only intrinsic owner/home lineage, so platform recall cannot disable
 * those writes.
 */
export const recallLineageGate = (
  facts: DelegatedRunFacts,
  context: Parameters<typeof roomRestrictionOf>[0],
  holdsProjectWriteTools: boolean,
  options: { privateTodoScope?: PrivateTodoRecallScope } = {},
): ((scopes: readonly ScopeRef[], sources?: readonly PrivateConversationSource[]) => boolean) | null => {
  const { privateTodoScope } = options
  if (privateTodoScope) {
    return (scopes, sources = []) => hasIntrinsicPrivateTodoSources(privateTodoScope, scopes, sources)
  }
  if (!requiresMemoryDestinationContainment(facts)) return null
  if (holdsProjectWriteTools) {
    return (scopes) => isWithinProjectWriteScopes(scopes, context.channel)
  }
  return (scopes) => roomRestrictionOf(context, scopes).length === 0
}

/**
 * Whether a run reads its own room's history as the room does.
 *
 * A run no person is live in — a schedule, an event trigger, a channel policy
 * acting on its saved authorizer — reads as the person behind it, but what it
 * writes is a contribution to the room rather than an answer to them. So a
 * turn whose lineage would add to its reply basis is withheld from it, like a
 * turn its viewer cannot read (`loadConversation`'s `addedRestriction`).
 * Otherwise one restricted post kept every later one restricted: each inherited
 * the stamp from the post before it. A live requester's own turn keeps its
 * history — continuing a restricted answer with the person who may read it is
 * the point — and so does a delegate in its own home.
 */
export const readsRoomHistoryAsRoom = (
  facts: DelegatedRunFacts,
  liveRequester: boolean,
): boolean =>
  !liveRequester && requiresMemoryDestinationContainment(facts)

/**
 * A thought that vanished after search has no durable provenance to admit, and
 * one whose source is gone with nobody it was learned with belongs to nobody
 * (`loadThoughtDisclosureLineage`). Exclude both before they reach model
 * context rather than treating the missing audience as unrestricted.
 */
export const retainThoughtsWithLineage = <T extends { id: string }>(
  results: readonly T[],
  lineages: readonly ThoughtDisclosureLineage[],
): T[] => {
  const lineageIds = new Set(
    lineages
      .filter((lineage) => lineage.audienceId !== null && lineage.audienceType !== null)
      .map((lineage) => lineage.thoughtId),
  )
  return results.filter((result) => lineageIds.has(result.id))
}

/**
 * Whether a recalled thought's audience is one this run may reach.
 *
 * The search matched each thought on its recorded audience, which is in reach
 * by construction. A thought whose source is gone or was never recorded is
 * re-filed under the one person it was learned with
 * (`loadThoughtDisclosureLineage`), so it stays in reach only where that
 * person's own audience is — their delegate's home — and nowhere else.
 */
export const thoughtWithinReach = (
  lineage: ThoughtDisclosureLineage,
  reach: Pick<AccessibleScopes, 'audienceIds' | 'audienceTypes'>,
): boolean =>
  lineage.audienceType !== null
  && lineage.audienceId !== null
  && reach.audienceTypes.some((audienceType, index) =>
    audienceType === lineage.audienceType && reach.audienceIds[index] === lineage.audienceId)

/** What one recall took, in rank order, and the lineage each brought into the run. */
export type RecalledMemories = {
  lineages: ThoughtDisclosureLineage[]
  memories: SearchResult[]
  /** What the memory service added: null when it is not set up, off for the agent, or there is no person. */
  learned: LearnedRecall | null
}

export type RecallMemoriesOptions = {
  /** Offered write capabilities set an automatic-recall floor. */
  holdsProjectWriteTools?: boolean
  privateTodoScope?: PrivateTodoRecallScope
  /** How many memories to take; the normal count when absent. */
  limit?: number
  /**
   * The live person asking, when this recall is one they asked for
   * (`memory_search` in their own turn; `ConsumedSourceSink.requester`). It
   * then reaches what that person may open, their own memories included,
   * rather than only what the room may read (rules 2 and 3), and everything it
   * takes is a read of their request.
   */
  requestedBy?: RequestedReadAsker | null
}

/**
 * The one recall entry point: automatic recall at run setup and
 * `memory_search` both come through here, so one gate decides what a memory
 * search may hand a run: the requester's live reach, the team, the room (or,
 * for a requested search, the asker), and each memory's whole lineage.
 * Throws when the search cannot run; an empty result means nothing was found.
 */
export const recallMemories = async (
  deps: RecallDeps,
  context: RunContext,
  payload: Pick<RunExecuteJobPayload, 'actorContext'> & { messageId?: string },
  prompt: string,
  liveEntitlements?: LiveEntitlements,
  options: RecallMemoriesOptions = {},
): Promise<RecalledMemories> => {
  const nothing: RecalledMemories = { learned: null, lineages: [], memories: [] }
  const limit = Math.max(1, Math.trunc(options.limit ?? MAX_MEMORY_RESULTS))
  const effectiveUserId =
    payload.actorContext.actionContext.effectiveUserId
    ?? (payload.actorContext.actor.actorType === 'user'
      ? payload.actorContext.actor.actorId
      : undefined)

  const delegationFacts = runDelegationFacts(context)

  // Scope resolution follows delegate identity everywhere it acts — the PA, or
  // a DM-homed global agent. The containment exemption below is narrower: only
  // the delegate's own single-member home implies that person's private estate.
  // A delegate acts as its person, so it recalls everything that person can;
  // without a person there is nothing to act as.
  const actsAsPerson =
    agentActsAsRequestingPerson(delegationFacts)
    // A delegated system DM is that person's surface whatever kind of agent is
    // answering in it, which is the fact the destination arm has always
    // carried; keep it so a home DM never silently drops to `autonomous`.
    || runDelegatesToRequestingPerson(delegationFacts)
  if (actsAsPerson && !effectiveUserId) {
    return nothing
  }
  const requestedBy = options.requestedBy && options.requestedBy.userId === effectiveUserId
    ? options.requestedBy
    : null

  const mode: ScopeResolutionMode = actsAsPerson
    ? 'personal_assistant'
    : effectiveUserId
      ? 'user_shared'
      : 'autonomous'

  const entitlements = effectiveUserId
    ? liveEntitlements ?? await resolveRunLiveEntitlements(deps.prisma, {
      organizationId: context.channel.organizationId,
      uoaIdentity: payload.actorContext.actionContext.uoaIdentity,
      userId: effectiveUserId,
    })
    : undefined
  const resolved = await resolveAccessibleScopes(
    {
      agentId: context.agent.id,
      entitlements,
      mode,
      organizationId: context.channel.organizationId,
      teamId: resolveRunTeamId({ actorContext: payload.actorContext, channel: context.channel }),
      userId: effectiveUserId ?? null,
    },
    deps.searchConfig.pool,
  )
  // A person asking may open their own memories wherever they ask, provided
  // the live entitlement check left them any reach at all.
  const ownMemories = { audienceId: requestedBy?.userId ?? null, audienceType: 'user', sources: [], thoughtId: '' }
  const reachableScopes = requestedBy && resolved.audienceTypes.length > 0
    && !thoughtWithinReach(ownMemories, resolved)
    ? {
      ...resolved,
      audienceIds: [...resolved.audienceIds, requestedBy.userId],
      audienceTypes: [...resolved.audienceTypes, 'user'],
    }
    : resolved

  // Containment (always on): a shared or autonomous run recalls only what the
  // destination room's own scope chain already implies, so cross-scope material
  // never enters the run — and therefore cannot reach the transcript, the
  // realtime wire, consolidated memory, or any artifact derived from the run.
  // A delegate home is exempt from destination containment. Offered private
  // checklist writes still judge full lineage below so recall cannot disable them.
  // See docs/standards/disclosure-boundaries.md, rule 3.
  const destination = {
    channelId: context.channel.id,
    organizationId: context.channel.organizationId,
    projectId: context.channel.projectId,
    teamId: context.channel.teamId,
  }
  // A search the person asked for is a deliberate read, as them: it reaches
  // what they may open and stamps the run like any other read, so neither
  // the room's containment nor the automatic-recall floors narrow it.
  const projectWrite = !requestedBy && requiresProjectWriteRecallContainment(
    delegationFacts,
    options.holdsProjectWriteTools === true,
  )
  const lineageGate = requestedBy ? null : recallLineageGate(
    delegationFacts,
    context,
    options.holdsProjectWriteTools === true,
    { privateTodoScope: options.privateTodoScope },
  )
  const scopes = requestedBy
    ? reachableScopes
    : projectWrite
      ? constrainScopesToProjectWrite(reachableScopes, destination)
      : requiresMemoryDestinationContainment(delegationFacts)
        ? constrainScopesToDestination(reachableScopes, destination)
        : reachableScopes

  if (scopes.audienceTypes.length === 0) {
    return nothing
  }

  // The memory service is asked beside the thought search, never after it,
  // and what it finds is held to the gate below, as a thought would be. A
  // private checklist home keeps its intrinsic floor: no learned recall.
  const learnedPromise = options.privateTodoScope ? Promise.resolve(null) : learnedRecallFor(deps, context, payload, {
    admit: (lineage) => thoughtWithinReach(lineage, scopes) && thoughtWithinReach(lineage, reachableScopes)
      && (!lineageGate || lineageGate(thoughtLineageScopes(lineage),
        thoughtLineagePrivateSources(lineage, options.privateTodoScope))),
    contained: scopes,
    limit,
    query: prompt,
    reach: reachableScopes,
    requestedBy: requestedBy?.userId ?? null,
    teamId: resolveRunTeamId({ actorContext: payload.actorContext, channel: context.channel }),
  }).catch(() => null)

  // The thoughts this run takes, in rank order, and the lineage each brings.
  // The search already narrowed the audience; a thought captured from a
  // private conversation still carries that conversation, so a contained
  // run judges the whole lineage before admitting it.
  let takenLineages: ThoughtDisclosureLineage[] = []
  const take: RetainSearchResults = async (found, db) => {
    // A memory is its team's: one filed in another team's project is never
    // recalled, an organisation- or person-wide audience included.
    const inTeam = await thoughtIdsInTeam(db, found.map((result) => result.id),
      resolveRunTeamId({ actorContext: payload.actorContext, channel: context.channel }))
    const retained = found.filter((result) => inTeam.has(result.id) && !isSuppressedMemory(result.metadata))
    if (retained.length === 0) return retained
    const loaded = await loadThoughtDisclosureLineage(db, retained.map((result) => result.id))
    const lineages = loaded.filter((lineage) => thoughtWithinReach(lineage, reachableScopes)
      && (!lineageGate || lineageGate(thoughtLineageScopes(lineage),
        thoughtLineagePrivateSources(lineage, options.privateTodoScope))))
    // In rank order, so a deeper contained search still hands the model no
    // more than the normal count, and only those enter the basis.
    const taken = retainThoughtsWithLineage(retained, lineages).slice(0, limit)
    const takenIds = new Set(taken.map((result) => result.id))
    takenLineages = lineages.filter((lineage) => takenIds.has(lineage.thoughtId))
    return taken
  }

  const results = await searchAndLogThoughtsInScopes(
    {
      audienceIds: scopes.audienceIds,
      audienceTypes: scopes.audienceTypes,
      channelId: context.channel.id,
      includeReasoning: false,
      limit: limit * CONTAINED_RECALL_DEPTH,
      organizationId: context.channel.organizationId,
      projectId: payload.actorContext.tenant.projectId ?? null,
      query: prompt,
      runningAgentId: context.agent.id,
      sessionId: payload.actorContext.actionContext.sessionId,
      teamId:
        payload.actorContext.tenant.teamId
        ?? payload.actorContext.actionContext.teamId
        ?? null,
      threadId: context.run.threadId,
      taskId: context.task.id,
      runId: context.run.id,
      agentId: context.agent.id,
      agentKind: context.agent.agentKind,
      actorId: payload.actorContext.actor.actorId,
      actorType: payload.actorContext.actor.actorType,
      requestId: payload.actorContext.actionContext.requestId,
      correlationId: payload.actorContext.actionContext.correlationId ?? null,
      uoaIdentity: payload.actorContext.actionContext.uoaIdentity,
      userId: effectiveUserId ?? null,
      ...(requestedBy ? { outputAudience: { audienceId: requestedBy.userId, audienceType: 'user' as const } } : {}),
    },
    deps.searchConfig,
    // A contained search goes deeper than it keeps, so only what it keeps
    // is marked accessed and logged as recalled. Access feeds the recency
    // term of every later ranking: bumping the DM-fed thoughts it refused
    // would keep lifting exactly those above the material it came for. The
    // team filter refuses on every path, so every path keeps through it.
    take,
  )

  // Record what this run actually consumed. The basis of anything the run
  // later materialises is computed from this sink, so a memory that reached
  // the model is provenance even if the model never quotes it.
  await admitRememberedThoughtLineage(deps.prisma, context.consumedSources, takenLineages)
  const learned = await learnedPromise
  if (learned) {
    // What its card entries' sources name, and the lineage of each placed
    // memory, enter the run like any recalled lineage.
    for (const scope of learned.learned.scopes) context.consumedSources.add(scope)
    const taken = new Set(takenLineages.map((lineage) => lineage.thoughtId))
    await admitRememberedThoughtLineage(deps.prisma, context.consumedSources,
      learned.lineages.filter((lineage) => !taken.has(lineage.thoughtId)))
  }
  return { learned: learned?.learned ?? null, lineages: takenLineages, memories: results }
}

/**
 * A run's whole recalled context at setup: its thoughts and, when the memory
 * service is set up for the agent, the person's card and what was discovered,
 * the learned half deduplicated against thoughts it was admitted from. A
 * failed search continues without memories.
 */
export const retrieveRunRecall = async (
  deps: RecallDeps,
  context: RunContext,
  payload: Pick<RunExecuteJobPayload, 'actorContext'> & { messageId?: string },
  prompt: string,
  liveEntitlements?: LiveEntitlements,
  options: { holdsProjectWriteTools?: boolean; privateTodoScope?: PrivateTodoRecallScope } = {},
): Promise<{ learnedContext: string | null; memories: SearchResult[] }> => {
  try {
    const { learned, memories } = await recallMemories(deps, context, payload, prompt, liveEntitlements, options)
    return {
      learnedContext: learned
        ? buildLearnedContext(learned, { skipRevisionIds: learnedShownByThoughts(memories, learned) })
        : null,
      memories,
    }
  } catch (error) {
    console.warn(
      '[worker] Memory search failed, continuing without memories:',
      error instanceof Error ? error.message : error,
    )
    return { learnedContext: null, memories: [] }
  }
}

/**
 * Automatic recall at run setup: the one indexed memory query, limited to what
 * the whole room may read (`recallMemories` without a requester). Recall is
 * context, not the answer, so a failed search continues without memories.
 */
export const retrieveRelevantMemories = async (
  deps: RecallDeps,
  context: RunContext,
  payload: Pick<RunExecuteJobPayload, 'actorContext'>,
  prompt: string,
  liveEntitlements?: LiveEntitlements,
  /** Offered write capabilities set an automatic-recall floor. */
  options: { holdsProjectWriteTools?: boolean; privateTodoScope?: PrivateTodoRecallScope } = {},
): Promise<SearchResult[]> => {
  try {
    return (await recallMemories(deps, context, payload, prompt, liveEntitlements, options)).memories
  } catch (error) {
    console.warn(
      '[worker] Memory search failed, continuing without memories:',
      error instanceof Error ? error.message : error,
    )
    return []
  }
}
