import { hashJsonValue } from '@deep/agent'
import {
  constrainScopesToDestination,
  constrainScopesToProjectOnly,
  constrainScopesToProjectWrite,
  loadThoughtDisclosureLineage,
  learningMetadataOf,
  logRecalls,
  resolveAccessibleScopes,
  searchAndLogThoughtsInScopes,
  thoughtIdsInTeam,
  type RetainSearchResults,
  type ScopeResolutionMode,
  type SearchResult,
  type ThoughtDisclosureLineage,
} from '@nessie/memory'
import type { RunExecuteJobPayload } from '@nessie/schemas'
import type { DisclosureViewer, LiveEntitlements } from '@nessie/runtime'
import { isChosenConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { resolveDisclosureViewer } from './disclosure-viewer.js'
import { resolveRunLiveEntitlements } from '../run-live-authority.js'
import {
  agentActsAsRequestingPerson,
  runDelegatesToRequestingPerson,
  type DelegatedRunFacts,
} from '../delegated-identity.js'
import type { RunContext } from './types.js'
import type { RequestedReadAsker } from './disclosure-basis.js'
import { type PrivateTodoRecallScope } from './agent-todo-disclosure.js'
import { resolveRunTeamId } from '../pa-tools/access.js'
import { agentMemoryEnabled, buildLearnedContext, type LearnedContext, type LearnedRecall } from '../learned-memory.js'
import { learnedRecallFor, learnedShownByThoughts, type RecallDeps } from './learned-recall.js'
import { memorySectionBudgetTokens, packMemorySection, renderMemoryBlocks, renderMemorySection, thoughtFloorFor,
  type MemoryBlock, type MemorySectionInput, type RenderedMemorySection } from './memory-budget.js'

import { admitRememberedThoughtLineage, canUseOptionalThoughtSources, isSuppressedMemory, recallLineageGate,
  requiresMemoryDestinationContainment, requiresProjectWriteRecallContainment, retainThoughtsWithLineage,
  thoughtLineagePrivateSources, thoughtLineageScopes, thoughtWithinReach } from './memory-lineage.js'
export { admitRememberedThoughtLineage, recallLineageGate, readsRoomHistoryAsRoom,
  requiresProjectWriteRecallContainment, retainThoughtsWithLineage, thoughtLineagePrivateSources,
  thoughtLineageScopes, thoughtWithinReach } from './memory-lineage.js'

import { recallExplicitPersonalFacts, recallStatedPreferences, type StatedPreference } from './personal-preference-recall.js'
import { isCurrentRequestCopy } from '../memory-record-kind.js'
import { exactMemoryCandidate } from './memory-exact.js'
import { isInstalledProcedure, isSavedProcedure, matchesRankedProcedureQuery, memoryIndexEntry,
  memoryIndexParts, type RecalledThought } from './memory-index.js'
import { recallStandingFacts, type StandingFacts } from './standing-fact-recall.js'
import { resolveTicketWorkMemoryProjectId } from './ticket-work-setup.js'

const MAX_MEMORY_RESULTS = 5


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

/** The admitted-version marker of a thought read as an earlier, replaced version (`replacedVersion`). */
export const REPLACED_THOUGHT_VERSION = 'replaced'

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
export { requiresMemoryDestinationContainment } from './memory-lineage.js'

/**
 * The run's memory block as the prompt carries it: the thoughts and learned
 * entries a recall kept (`retrieveRunRecall` already fitted them to the
 * budget), and the tokens each section costs, for Timing. `blocks` is the
 * same content with one block per memory, which an Agent-managed run's prompt
 * carries instead (`renderMemoryBlocks`).
 */
export const buildMemoryContext = (input: {
  memories: readonly RecalledThought[]
  learned?: LearnedContext | null
  selected?: MemorySectionInput
}): RenderedMemorySection & { blocks: MemoryBlock[]; hasProcedureIndex: boolean } => {
  const section = input.selected ?? { cards: input.learned?.cards ?? [], learned: input.learned?.learned ?? [],
    ...memoryIndexParts(input.memories) }
  return { ...renderMemorySection(section), blocks: renderMemoryBlocks(section),
    hasProcedureIndex: section.procedures.length > 0
      || input.memories.some(memory => isSavedProcedure(memory) || isInstalledProcedure(memory)) }
}

/** Which memory tools a run holds, from its resolved toolset. */
export type MemoryToolFacts = { hasSave: boolean; hasSearch: boolean; hasRead?: boolean }

/**
 * Guidance for the memory tools a run actually holds, and nothing for one it
 * does not. It replaces the line every trigger prompt used to carry ("store
 * the key findings in your long-term memory"), which named no tool.
 */
export const buildMemoryToolsBlock = (facts: MemoryToolFacts): string | null => {
  const lines = [
    facts.hasRead
      ? 'To reopen or quote a recalled memory, use memory_read with its cited ID. The index shows only the opening '
        + 'of a saved procedure. Read the procedure before applying it: whenever a listed procedure matches the task, '
        + 'call memory_read with its cited ID before calling task tools and check its conditions, date and exceptions.'
      : '',
    facts.hasSearch ? 'For an established procedure, decision or preference, the index is a shortlist, not a complete inventory. Do not wait for the person to mention memory. '
      + 'Make focused memory_search calls together in one turn, limit 3 each. Skip recall when the request is self-contained. Results are dated, access-checked evidence. '
      + 'Use history for prior versions. Missing results cannot disprove a past statement; past assistant conclusions are dated reports.' : '',
    facts.hasSave ? 'Use memory_save for durable findings and reusable corrections (use kind="procedure" for procedural or structural rules). Confirm its result before saying something was remembered.' : '',
    // Said outright because the failure it answers was silent: an agent agreed
    // to shorter answers, saved nothing, and wrote long ones the next day.
    facts.hasSave ? 'When the person says how they want to be answered or worked with from now on (length, tone, language, format, '
      + 'what to ask first), call memory_save with kind="preference" in that same turn, then answer that way, this reply included. '
      + 'Write one sentence that stands alone. When they change or withdraw a wish listed as theirs, save the new one with '
      + 'replaces set to its memory id. A wish about this one answer is not saved. One already listed is saved again only when '
      + 'they have to ask for it again: that records that it was not followed.' : '',
  ].filter((line) => line.length > 0)
  return lines.length > 0 ? lines.join(' ') : null
}

/** What one recall took, in rank order, and the lineage each brought into the run. */
export type RecalledMemories = {
  localSearch: 'unsearched' | 'exact' | 'lexical' | 'hybrid'
  lineages: ThoughtDisclosureLineage[]
  memories: SearchResult[]
  /** What the memory service added: null when it is not set up, off for the agent, or there is no person. */
  learned: LearnedRecall | null
  /**
   * The asking person's standing facts, read by key in automatic recall and
   * not yet in the run: the caller admits the lineage of the ones its memory
   * block keeps (`retrieveRunRecall`). Empty unless `standingFacts` asked, and
   * for a search a person asked for.
   */
  standing: StandingFacts
  /**
   * With `deferThoughtAdmission`: stamps the run's sources with the lineage
   * and version of exactly the given memories (and the learned entries' sources).
   */
  admitThoughts?: (kept: readonly SearchResult[]) => Promise<void>
}

export type RecallMemoriesOptions = {
  /** An exact requested read uses the same live scope/lineage gate without an embedding. */
  exactMemoryId?: string
  /** With `exactMemoryId`: read a version a newer memory replaced, through the same gate. */
  replacedVersion?: boolean
  /** Revalidate a consumed source after this run replaced it. Never set for a fresh read. */
  recheckOwnReplacement?: boolean
  /** Offered write capabilities set an automatic-recall floor. */
  holdsProjectWriteTools?: boolean
  privateTodoScope?: PrivateTodoRecallScope
  /** How many memories to take; the normal count when absent. */
  limit?: number
  /**
   * Also read the asking person's standing facts by key (`recallStandingFacts`):
   * run setup asks, since only its memory block has a place for them.
   */
  standingFacts?: boolean
  /** Memories run setup already took by key (`recallStatedPreferences`): never shown twice. */
  alreadyTaken?: ReadonlySet<string>
  /** Run setup's live viewer, for optional native thoughts only. */
  optionalRecallViewer?: DisclosureViewer
  /** Ranked tool discovery checks live source channels before retaining any result. */
  rankedDiscovery?: boolean
  /**
   * The live person asking, when this recall is one they asked for
   * (`memory_search` in their own turn; `ConsumedSourceSink.requester`). It
   * then reaches what that person may open, their own memories included,
   * rather than only what the room may read (rules 2 and 3), and everything it
   * takes is a read of their request.
   */
  requestedBy?: RequestedReadAsker | null
  /**
   * Leave the thoughts' lineage and versions out of the run's sources and hand
   * back `admitThoughts`: run setup fits the memory block to its budget first
   * and stamps only what the block keeps
   * (docs/plans/2026-12-09-nessie-ontology/step2-search-sweep.md §5).
   */
  deferThoughtAdmission?: boolean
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
  payload: Pick<RunExecuteJobPayload, 'actorContext'> & { messageId?: string; interactive?: boolean },
  prompt: string,
  liveEntitlements?: LiveEntitlements,
  options: RecallMemoriesOptions = {},
): Promise<RecalledMemories> => {
  const nothing: RecalledMemories = { localSearch: 'unsearched', learned: null, lineages: [], memories: [],
    standing: { facts: [], lineages: [] } }
  if (context.run.personalInferenceSnapshot != null) {
    if (options.requestedBy) throw new Error(
      'Requested memory search requires source-aware inference that this ChatGPT route does not support.')
    return nothing // Automatic embeddings/learned recall are optional and omitted before source/input reads.
  }
  const runTeamId = resolveRunTeamId({ actorContext: payload.actorContext, channel: context.channel })
  const ticketProjectId = await resolveTicketWorkMemoryProjectId(deps.prisma, payload.actorContext, {
    agentId: context.agent.id,
    organizationId: context.channel.organizationId,
    teamId: runTeamId,
    threadId: context.run.threadId,
  })
  if (ticketProjectId === null) {
    return nothing
  }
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
  const requestedBy = ticketProjectId !== undefined
    ? null
    : options.requestedBy && options.requestedBy.userId === effectiveUserId
      ? options.requestedBy
      : null

  const currentMessageId = options.exactMemoryId ? null : requestedBy?.messageId ?? payload.messageId

  const mode: ScopeResolutionMode = actsAsPerson
    ? 'personal_assistant'
    : effectiveUserId
      ? 'user_shared'
      : 'autonomous'

  const entitlements = effectiveUserId
    ? liveEntitlements ?? await resolveRunLiveEntitlements(deps.prisma, {
      organizationId: context.channel.organizationId,
      actorContext: payload.actorContext,
      uoaIdentity: payload.actorContext.actionContext.uoaIdentity,
      userId: effectiveUserId,
    })
    : undefined
  const resolved = ticketProjectId
    ? { audienceTypes: ['project'], audienceIds: [ticketProjectId], channelIds: [] }
    : await resolveAccessibleScopes(
      {
        agentId: context.agent.id,
        entitlements,
        mode,
        organizationId: context.channel.organizationId,
        teamId: runTeamId,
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
  const projectWrite = !requestedBy && !ticketProjectId && requiresProjectWriteRecallContainment(
    delegationFacts,
    options.holdsProjectWriteTools === true,
  )
  const lineageGate = requestedBy ? null : recallLineageGate(
    delegationFacts,
    context,
    options.holdsProjectWriteTools === true,
    { privateTodoScope: options.privateTodoScope, ...(ticketProjectId ? { ticketProjectId } : {}) },
  )
  const scopes = ticketProjectId
    ? constrainScopesToProjectOnly(reachableScopes, ticketProjectId)
    : requestedBy
      ? reachableScopes
      : projectWrite
        ? constrainScopesToProjectWrite(reachableScopes, destination)
        : requiresMemoryDestinationContainment(delegationFacts)
          ? constrainScopesToDestination(reachableScopes, destination)
          : reachableScopes

  if (scopes.audienceTypes.length === 0) {
    return nothing
  }

  const rankedViewer = options.rankedDiscovery
    ? await resolveDisclosureViewer(deps.prisma, payload, context.channel.organizationId,
      context.channel.owningTeamId ?? context.channel.teamId, entitlements)
    : undefined
  const chosenBy = rankedViewer && isChosenConsumedSourceSink(context.consumedSources) ? requestedBy?.userId : undefined
  const canRecallLineage = (lineage: ThoughtDisclosureLineage) => thoughtWithinReach(lineage, reachableScopes)
    && (!lineageGate || lineageGate(thoughtLineageScopes(lineage),
      thoughtLineagePrivateSources(lineage, options.privateTodoScope)))
  const admitOptionalThought = (lineage: ThoughtDisclosureLineage) => canRecallLineage(lineage)
    && canUseOptionalThoughtSources(lineage, rankedViewer ?? options.optionalRecallViewer, chosenBy)

  // The memory service is asked beside the thought search, never after it,
  // and what it finds is held to the gate below, as a thought would be. A
  // private checklist home keeps its intrinsic floor: no learned recall.
  const learnedPromise = options.privateTodoScope || options.exactMemoryId || ticketProjectId ? Promise.resolve(null)
    : learnedRecallFor(deps, context, payload, {
    admit: (lineage) => thoughtWithinReach(lineage, scopes)
      && (rankedViewer ? admitOptionalThought(lineage) : canRecallLineage(lineage)),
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
  let personal: Awaited<ReturnType<typeof recallExplicitPersonalFacts>> = {
    memories: [], lineages: [], basis: [],
  }
  const take: RetainSearchResults = async (found, db) => {
    if (!requestedBy && !projectWrite && !ticketProjectId && !options.privateTodoScope && !options.exactMemoryId) {
      personal = await recallExplicitPersonalFacts(deps, context, payload, entitlements, limit)
    }
    const personalIds = new Set([...personal.memories.map(memory => memory.id), ...options.alreadyTaken ?? []])
    // A memory is its team's: one filed in another team's project is never
    // recalled, an organisation- or person-wide audience included.
    const inTeam = await thoughtIdsInTeam(db, found.map((result) => result.id),
      resolveRunTeamId({ actorContext: payload.actorContext, channel: context.channel }))
    const allowDocuments = Boolean(requestedBy || options.exactMemoryId)
      || !found.some(result => learningMetadataOf(result.metadata))
      || await agentMemoryEnabled(deps.prisma, context.agent.id)
    const retained = found.filter((result) => inTeam.has(result.id)
      && (!options.rankedDiscovery || matchesRankedProcedureQuery(result))
      && !isCurrentRequestCopy(result.metadata, currentMessageId)
      && !personalIds.has(result.id) && !isSuppressedMemory(result.metadata)
      && (allowDocuments || !learningMetadataOf(result.metadata)))
    if (retained.length === 0) return retained
    const loaded = await loadThoughtDisclosureLineage(db, retained.map((result) => result.id))
    const lineages = loaded.filter(options.exactMemoryId ? canRecallLineage : admitOptionalThought)
    // In rank order, so a deeper contained search still hands the model no
    // more than the normal count, and only those enter the basis.
    const taken = retainThoughtsWithLineage(retained, lineages).slice(0, Math.max(0, limit - personal.memories.length))
    const takenIds = new Set(taken.map((result) => result.id))
    takenLineages = lineages.filter((lineage) => takenIds.has(lineage.thoughtId))
    return taken
  }

  const results = options.exactMemoryId
    ? await take(await exactMemoryCandidate(deps.searchConfig.pool, { id: options.exactMemoryId,
      agentId: context.agent.id, organizationId: context.channel.organizationId, scopes,
      replaced: options.replacedVersion === true,
      ...(options.recheckOwnReplacement ? { recheckRunId: context.run.id } : {}) }), deps.searchConfig.pool)
    : await searchAndLogThoughtsInScopes(
    {
      audienceIds: scopes.audienceIds,
      audienceTypes: scopes.audienceTypes,
      channelId: context.channel.id,
      includeReasoning: false,
      limit: limit * CONTAINED_RECALL_DEPTH,
      organizationId: context.channel.organizationId,
      projectId: ticketProjectId ?? payload.actorContext.tenant.projectId ?? null,
      query: prompt,
      runningAgentId: context.agent.id,
      sessionId: payload.actorContext.actionContext.sessionId,
      selectedTeamId: resolveRunTeamId({ actorContext: payload.actorContext, channel: context.channel }),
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
      ...(ticketProjectId
        ? { outputAudience: { audienceId: ticketProjectId, audienceType: 'project' as const } }
        : requestedBy
          ? { outputAudience: { audienceId: requestedBy.userId, audienceType: 'user' as const } }
          : {}),
    },
    deps.searchConfig,
    // A contained search goes deeper than it keeps, so only what it keeps
    // is marked accessed and logged as recalled. Access feeds the recency
    // term of every later ranking: bumping the DM-fed thoughts it refused
    // would keep lifting exactly those above the material it came for. The
    // team filter refuses on every path, so every path keeps through it.
    take,
  )

  // No question ranks what a person said about themselves in passing, so
  // automatic recall also reads those facts by key, in the audiences it
  // searched and through the same lineage gate.
  const standing: StandingFacts = !options.standingFacts || requestedBy || options.exactMemoryId || ticketProjectId
    || options.privateTodoScope || !effectiveUserId
    ? nothing.standing
    : await recallStandingFacts(deps.searchConfig.pool, {
      admit: admitOptionalThought,
      agentId: context.agent.id,
      channelId: context.channel.id,
      organizationId: context.channel.organizationId,
      scopes,
      shown: new Set([...personal.memories.map((memory) => memory.id), ...results.map((memory) => memory.id),
        ...options.alreadyTaken ?? []]),
      teamId: resolveRunTeamId({ actorContext: payload.actorContext, channel: context.channel }),
      userId: effectiveUserId,
    }).catch((error: unknown) => {
      // The facts are a supplement: a failed read costs them, never what the search found.
      console.warn('[worker] Standing facts could not be read:', { runId: context.run.id,
        error: error instanceof Error ? error.message : error })
      return nothing.standing
    })

  if (personal.memories.length) {
    await logKeyedRecalls(deps, context, payload, prompt, personal.memories)
    takenLineages = [...personal.lineages, ...takenLineages]
    context.consumedSources.addAll(personal.basis)
  }

  const learned = await learnedPromise
  const memories = [...personal.memories, ...results]
  // Record what this run actually consumed. The basis of anything the run
  // later materialises is computed from this sink, so a memory that reached
  // the model is provenance even if the model never quotes it — and one that
  // never reached it is not.
  const admitThoughts = async (kept: readonly SearchResult[]) => {
    const keptIds = new Set(kept.map((memory) => memory.id))
    const keptLineages = takenLineages.filter((lineage) => keptIds.has(lineage.thoughtId))
    await admitRememberedThoughtLineage(deps.prisma, context.consumedSources, keptLineages)
    if (learned) {
      // What its card entries' sources name, and the lineage of each placed
      // memory, enter the run like any recalled lineage.
      for (const scope of learned.learned.scopes) context.consumedSources.add(scope)
      const admitted = new Set(keptLineages.map((lineage) => lineage.thoughtId))
      await admitRememberedThoughtLineage(deps.prisma, context.consumedSources,
        learned.lineages.filter((lineage) => !admitted.has(lineage.thoughtId)))
    }
    for (const memory of kept) context.consumedSources.recordAdmittedVersion?.({
      // An earlier version is its own version, so a later recheck reads it through the same history gate.
      kind: 'thought', id: memory.id, version: options.replacedVersion ? REPLACED_THOUGHT_VERSION : '1',
      hash: hashJsonValue(memory.content),
    })
  }
  const recalled = {
    learned: learned?.learned ?? null,
    lineages: takenLineages,
    localSearch: (options.exactMemoryId ? 'exact' : deps.searchConfig.lexicalOnly ? 'lexical' : 'hybrid') as
      RecalledMemories['localSearch'],
    memories,
    standing,
  }
  if (options.deferThoughtAdmission) return { ...recalled, admitThoughts }
  await admitThoughts(memories)
  return recalled
}

/** Memories read by key are recalled like ranked ones, so each gets its receipt in the recall ledger. */
const logKeyedRecalls = async (
  deps: RecallDeps, context: RunContext, payload: Pick<RunExecuteJobPayload, 'actorContext'>,
  prompt: string, memories: readonly SearchResult[],
): Promise<void> => {
  const { actionContext, actor } = payload.actorContext
  const userId = actionContext.effectiveUserId ?? (actor.actorType === 'user' ? actor.actorId : null)
  const receipts = await logRecalls(memories.map((memory, index) => ({
    thoughtId: memory.id, requesterUserId: userId, sessionId: actionContext.sessionId, channelId: context.channel.id,
    outputAudienceType: 'user', outputAudienceId: userId, queryText: prompt,
    queryEmbedding: null, similarity: memory.similarity, rankPosition: index + 1, retrievalMode: 'lexical',
    runId: context.run.id,
  })), deps.searchConfig.pool)
  for (const memory of memories) {
    memory.recallId = receipts.find(receipt => receipt.thoughtId === memory.id)?.id
  }
}

/**
 * A run's whole recalled context at setup: its thoughts and, when the memory
 * service is set up for the agent, the person's card and what was discovered,
 * the learned half deduplicated against thoughts it was admitted from — fitted
 * to the memory budget for the run's model window (`packMemorySection`). Only
 * what fits comes back, so only what the model reads is marked injected; what
 * was left out is logged with the run id. A failed search continues without
 * memories.
 *
 * What the person told this agent about how to answer them is read first and
 * by key, on its own: no search, embedding or ranking stands between it and
 * the reply, so an outage of any of them does not bring the long answers back.
 */
export const retrieveRunRecall = async (
  deps: RecallDeps,
  context: RunContext,
  payload: Pick<RunExecuteJobPayload, 'actorContext'> & { messageId?: string; interactive?: boolean },
  prompt: string,
  liveEntitlements?: LiveEntitlements,
  options: { holdsProjectWriteTools?: boolean; privateTodoScope?: PrivateTodoRecallScope;
    toolNames?: ReadonlySet<string>; optionalRecallViewer?: DisclosureViewer } = {},
): Promise<{ learnedContext: LearnedContext | null; memories: SearchResult[]; selected?: MemorySectionInput }> => {
  const stated: StatedPreference[] = context.run.personalInferenceSnapshot != null ? []
    : await recallStatedPreferences(deps, context, payload, {
      entitlements: liveEntitlements, facts: runDelegationFacts(context),
      holdsProjectWriteTools: options.holdsProjectWriteTools === true, privateTodoScope: options.privateTodoScope,
    }).catch((error: unknown) => {
      console.warn('[worker] Stated preferences could not be read:', { runId: context.run.id,
        error: error instanceof Error ? error.message : error })
      return []
    })
  const preferences = stated.map(({ memory }) => memoryIndexEntry(memory))
  const budgetTokens = memorySectionBudgetTokens(context.run.modelContextWindowTokens)
  // Only what the block holds enters the run's sources and the recall ledger.
  const takeStated = async (kept: readonly { id: string }[]): Promise<SearchResult[]> => {
    const keptIds = new Set(kept.map((entry) => entry.id))
    const taken = stated.filter(({ memory }) => keptIds.has(memory.id))
    if (taken.length === 0) return []
    const memories = taken.map(({ memory }) => memory)
    await logKeyedRecalls(deps, context, payload, prompt, memories)
    for (const { basis, memory, sources } of taken) {
      context.consumedSources.addAll(basis)
      for (const source of sources) context.consumedSources.addPrivateConversationSource(source)
      context.consumedSources.recordAdmittedVersion?.({ kind: 'thought', id: memory.id, version: '1',
        hash: hashJsonValue(memory.content) })
    }
    return memories
  }
  try {
    const { admitThoughts, learned, memories, standing } = await recallMemories(deps, context, payload, prompt,
      liveEntitlements, { ...options, standingFacts: true, deferThoughtAdmission: true,
        alreadyTaken: new Set(stated.map(({ memory }) => memory.id)) })
    const candidates = learned
      ? buildLearnedContext(learned, { skipRevisionIds:
        learnedShownByThoughts([...stated.map(({ memory }) => memory), ...memories], learned) })
      : null
    // A fact the memory service already offers as a learned entry is left to it: loaded once.
    const offered = new Set((candidates?.learned ?? []).map((entry) => entry.id))
    const facts = standing.facts.filter((fact) => !learned
      || ![...learnedShownByThoughts([fact], learned)].some((revisionId) => offered.has(revisionId)))
    const packed = packMemorySection({
      budgetTokens,
      preferences,
      cards: candidates?.cards ?? [],
      learned: candidates?.learned ?? [],
      ...memoryIndexParts(memories, options.toolNames),
      standing: facts.map(memoryIndexEntry),
      // The question and every recalled thought share this model, so their cosine is on its scale.
      thoughtFloor: thoughtFloorFor(deps.searchConfig.modelClient.embeddingModel),
    })
    if (packed.omitted.length > 0) {
      console.debug('[worker] memory block omitted entries', { omitted: packed.omitted, runId: context.run.id })
    }
    const keptThoughts = new Set([...packed.selected.thoughts, ...packed.selected.procedures].map((entry) => entry.id))
    // Only the thoughts the block holds enter the run's sources: one the
    // budget left out never reached the model, so it is no provenance.
    const keptMemories = memories.filter((memory) => keptThoughts.has(memory.id))
    await admitThoughts?.(keptMemories)
    const { cards, learned: keptLearned } = packed.selected
    // A standing fact enters the run only when the block holds it: its lineage
    // and its version join the run's sources then, as a ranked thought's did
    // when recall took it.
    const keptFacts = facts.filter((fact) => keptThoughts.has(fact.id))
    const keptFactIds = new Set(keptFacts.map((fact) => fact.id))
    await admitRememberedThoughtLineage(deps.prisma, context.consumedSources,
      standing.lineages.filter((lineage) => keptFactIds.has(lineage.thoughtId)))
    for (const fact of keptFacts) context.consumedSources.recordAdmittedVersion?.({
      kind: 'thought', id: fact.id, version: '1', hash: hashJsonValue(fact.content) })
    return {
      selected: packed.selected,
      learnedContext: cards.length > 0 || keptLearned.length > 0
        ? { cards: [...cards], learned: [...keptLearned] }
        : null,
      memories: [...await takeStated(packed.selected.preferences ?? []), ...keptMemories, ...keptFacts],
    }
  } catch (error) {
    console.warn(
      '[worker] Memory search failed, continuing without memories:',
      error instanceof Error ? error.message : error,
    )
    const { selected } = packMemorySection({
      budgetTokens, cards: [], learned: [], preferences, procedures: [], thoughts: [],
    })
    const memories = await takeStated(selected.preferences ?? []).catch(() => [])
    return { learnedContext: null, memories, ...(memories.length > 0 ? { selected } : {}) }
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
