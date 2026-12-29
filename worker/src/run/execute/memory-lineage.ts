import type { PrismaClient } from '@prisma/client'
import { viewerSatisfiesBasis, type DisclosureViewer } from '@nessie/runtime'
import { isOwnedOrphanMemoryLineage, isWithinProjectOnlyScopes, isWithinProjectWriteScopes,
  type AccessibleScopes, type ScopeRef, type ThoughtDisclosureLineage } from '@nessie/memory'
import { runDelegatesToRequestingPerson, type DelegatedRunFacts } from '../delegated-identity.js'
import { roomRestrictionOf } from './agent-message.js'
import { markUnknownPrivateConversationScopes } from './private-conversation-lineage.js'
import type { ConsumedSourceSink, PrivateConversationSource } from './disclosure-basis.js'
import { hasIntrinsicPrivateTodoSources, type PrivateTodoRecallScope } from './agent-todo-disclosure.js'

export const requiresMemoryDestinationContainment = (facts: DelegatedRunFacts): boolean =>
  !runDelegatesToRequestingPerson(facts)

export const isSuppressedMemory = (metadata: unknown): boolean => {
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    return false
  }

  const record = metadata as Record<string, unknown>
  return record['suppressed'] === true || record['suppressionState'] === 'suppressed'
    || typeof record['remember_pending_failure'] === 'string'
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
    const asker = sink.requester()
    const ownedOrphan = asker && isOwnedOrphanMemoryLineage(lineage, asker.userId)
    for (const source of lineage.sources) {
      if (ownedOrphan) sink.addOwnedOrphanMemorySource(source, asker.userId)
      else sink.addPrivateConversationSource(source)
    }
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
 * An optional native thought cannot introduce a private channel the current
 * viewer cannot read. Published copies with no private sources follow the
 * ordinary audience checks. A chosen owner-orphan read keeps its trusted proof
 * and original lineage. Provider admission still rechecks the full basis.
 */
export const canUseOptionalThoughtSources = (
  lineage: ThoughtDisclosureLineage,
  viewer?: DisclosureViewer,
  chosenBy?: string,
): boolean =>
  !viewer || lineage.sources.length === 0
  || (viewer.kind === 'user' && viewer.userId === chosenBy && isOwnedOrphanMemoryLineage(lineage, viewer.userId))
  || viewerSatisfiesBasis(lineage.sources.map(source =>
    ({ scopeType: 'channel', scopeId: source.sourceChannelId })), viewer)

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
  options: { privateTodoScope?: PrivateTodoRecallScope; ticketProjectId?: string } = {},
): ((scopes: readonly ScopeRef[], sources?: readonly PrivateConversationSource[]) => boolean) | null => {
  const { privateTodoScope, ticketProjectId } = options
  if (ticketProjectId) {
    return (scopes, sources = []) => sources.length === 0 && isWithinProjectOnlyScopes(scopes, ticketProjectId)
  }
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
