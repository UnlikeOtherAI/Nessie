import { requiresDirectDisclosureAccess } from '@nessie/runtime'
import { computeReplyBasis, type BasisScope } from './disclosure-basis.js'
import type { RunContext } from './types.js'

/**
 * The scope chain of the surface a run is replying into. Both write paths below
 * and the live-stream gate must ask the same question of the same destination,
 * so the chain is built once rather than restated at each call. In a person's
 * own Personal Assistant DM that person is the whole audience, so what the
 * assistant read of theirs — their mail, their calendar, their teams' material
 * such as DeepCRM — restricts nothing.
 */
const destinationFor = (
  context: Pick<RunContext, 'channel' | 'soleReaderScopes' | 'soleReaderUserId'>,
) => ({
  channelId: context.channel.id,
  organizationId: context.channel.organizationId,
  projectId: context.channel.projectId,
  soleReaderScopes: context.soleReaderScopes ?? [],
  soleReaderUserId: context.soleReaderUserId ?? null,
  teamId: context.channel.teamId,
})

type ReplyDestinationContext = Pick<
  RunContext,
  | 'boundAgentIds'
  | 'channel'
  | 'consumedSources'
  | 'emailConversationId'
  | 'soleReaderScopes'
  | 'soleReaderUserId'
>

/**
 * Whether what this run has consumed *so far* would restrict its reply.
 *
 * The sink is additive and the destination is fixed, so this is monotone: once
 * true it stays true for the life of the run. That is what makes it usable as a
 * live-stream gate — text already published was produced before any restricted
 * source entered the context and therefore cannot be derived from one, while
 * everything after the flip is withheld until the finished message is read
 * through the disclosure predicate.
 */
export const runReplyBasis = (context: ReplyDestinationContext): BasisScope[] => {
  const basis = computeReplyBasis(
    context.consumedSources.list(),
    destinationFor(context),
    context.boundAgentIds,
    // When the destination IS a conversation's operations thread, that one
    // conversation is not privileged here — the rest of its mailbox still is.
    context.emailConversationId ?? null,
  )
  // A supervisor may read the conversation later. Keep the existing owner predicate on private material.
  const owner = context.soleReaderUserId
  if (owner && context.consumedSources.retainsOwnerScope(owner)) basis.push({ scopeType: 'user', scopeId: owner })
  return basis
}

const scopeKey = (scope: BasisScope): string => `${scope.scopeType}:${scope.scopeId}`

/**
 * The person who shared this reply's sources with its room by asking for them
 * (docs/standards/disclosure-boundaries.md, rule 4), or null.
 *
 * It is that person when, in their own live turn, everything that would
 * restrict the reply entered through reads the run chose after setup
 * (`requestedScopes` — never the window, recall or a checkpoint), they may
 * open every scope of it, and they read every private conversation behind it
 * outside this room, whoever wrote there (requester authority,
 * docs/standards/disclosure-boundaries/requester-authority.md). By rule 3
 * that is the only content in the run beyond what the room may see, so
 * nothing records what was "meant".
 *
 * The asker's own estate is theirs to share the same way: their mail, their
 * calendar, their personal memories (`user:<asker>`, which their viewer
 * holds). Another person's `user:` scope is never in the asker's reach, so it
 * always restricts. A connect or permission card is never shared this way: it
 * goes to its person's own conversation instead (`requestGoogleCapability`).
 */
const requestedShareOf = (context: ReplyDestinationContext, basis: readonly BasisScope[]): string | null => {
  const asker = context.consumedSources.requester()
  if (!asker) return null
  const requested = new Set(context.consumedSources.requestedScopes().map(scopeKey))
  const ownedMemory = new Set(context.consumedSources.ownedRequestedMemoryScopes().map(scopeKey))
  const opens = (key: string) => asker.scopeKeys.has(key) || ownedMemory.has(key)
  if (!basis.every(scope => requested.has(scopeKey(scope)) && opens(scopeKey(scope)))) return null
  const readsEveryConversation = context.consumedSources.privateConversationSources()
    .filter((source) => source.sourceChannelId !== context.channel.id)
    .every((source) => opens(`channel:${source.sourceChannelId}`))
  return readsEveryConversation ? asker.userId : null
}

export type RoomShare = {
  /** What restricts the reply in its room; empty when it is the room's to read. */
  restriction: BasisScope[]
  /** Who shared the posts it was built on into the room (a grant), or null. */
  sharedBy: string | null
  /** Who asked for its sources in their own turn, making it the room's own content, or null. */
  requestedBy: string | null
}

/**
 * How the run's reply stands in its own room.
 *
 * A **requested share** (rule 4) comes first: when the person asking fetched
 * everything that restricts the reply in their own turn and may open all of
 * it (`requestedShareOf`), `requestedBy` names them and the reply is the
 * room's own content — written with no basis and no link back to its source,
 * so it streams live, has no placeholder, and anything later built from it
 * treats the room as its source.
 *
 * Otherwise a post shared into the room is the room's to read
 * (docs/standards/disclosure-boundaries.md → "A post shared into a room is the
 * room's"): when everything that restricts the reply there entered only
 * through turns shared into this room, one person who shared all of it
 * (each share already re-checked that its granter reads every private
 * conversation behind it) shares the reply too: `sharedBy` names them and
 * `restriction` is empty. The reply is
 * still stamped with its whole basis (`runReplyBasis`), so it stays withheld
 * everywhere else and out of search, exactly like the post it was built on.
 *
 * Anything else — the window, recall, a checkpoint, a read the asker may not
 * open, a private conversation they do not read, a run nobody is live in —
 * leaves the whole basis restricting (`computeReplyBasis`).
 */
export const roomShareOf = (context: ReplyDestinationContext): RoomShare => {
  const basis = runReplyBasis(context)
  if (basis.length === 0) return { requestedBy: null, restriction: [], sharedBy: null }
  // Direct permissions remain reader checks, including in the source room.
  if (basis.some(requiresDirectDisclosureAccess)) {
    return { requestedBy: null, restriction: basis, sharedBy: null }
  }
  const requestedBy = requestedShareOf(context, basis)
  if (requestedBy) return { requestedBy, restriction: [], sharedBy: null }
  const sharers = new Map(context.consumedSources.roomSharedScopes()
    .map((entry) => [scopeKey(entry.scope), entry.sharedBy] as const))
  if (!basis.every((scope) => sharers.has(scopeKey(scope)))) {
    return { requestedBy: null, restriction: basis, sharedBy: null }
  }
  const sharerLists = basis.map((scope) => sharers.get(scopeKey(scope)) ?? [])
  const candidates = [...new Set(sharerLists.flat())]
    .filter((userId) => sharerLists.every((list) => list.includes(userId)))
    .sort()
  const sharedBy = candidates[0] ?? null
  return sharedBy
    ? { requestedBy: null, restriction: [], sharedBy }
    : { requestedBy: null, restriction: basis, sharedBy: null }
}

/** What restricts the run's reply in its own room (`roomShareOf`). */
export const runReplyRestriction = (context: ReplyDestinationContext): BasisScope[] =>
  roomShareOf(context).restriction

export const runReplyIsRestricted = (context: RunContext): boolean =>
  Boolean(context.authorizePresencePost || context.conversationReturn
    || context.run.delegationInvocationId || context.run.delegationAwaitingResults)
  || runReplyRestriction(context).length > 0

/**
 * What these scopes would restrict a reply in this room: the destination's own
 * subtraction and nothing else. Empty means everyone who reads the room may
 * read the source.
 *
 * Automatic recall asks it of every item it would take, whatever the run
 * already holds: what an agent brings to mind unprompted is common to the room
 * (docs/standards/disclosure-boundaries.md, rule 3). Recall used to take more
 * of a private source once the run held some of it — a live requester's
 * restricted post in the window was enough — so an unrequested memory could
 * ride along with one the person had asked for.
 */
export const roomRestrictionOf = (
  context: ReplyDestinationContext,
  scopes: readonly BasisScope[],
): BasisScope[] =>
  computeReplyBasis(
    scopes,
    destinationFor(context),
    context.boundAgentIds,
    context.emailConversationId ?? null,
  )

/**
 * What consuming these scopes would add to this run's reply basis: the
 * destination's own subtraction, less what the run already holds.
 *
 * Asked of a transcript turn *before* it is consumed by a run no person is
 * live in. That context must never be what restricts a reply in its own room:
 * a scheduled joke recalled its owner's DM with the agent and was withheld
 * from everyone else in the channel, and every later joke inherited the stamp
 * from the one before it through the room's history
 * (docs/standards/disclosure-boundaries.md → "Assembled context never
 * restricts a reply"). A turn whose lineage the run already carries — a
 * DeepWater wake's research card — changes no one's access and is admitted.
 * Recall asks the stricter `roomRestrictionOf`.
 */
export const addedReplyRestriction = (
  context: ReplyDestinationContext,
  scopes: readonly BasisScope[],
): BasisScope[] => {
  // What already restricts the reply in its room. A post shared into the room
  // is not held against it.
  const held = new Set(runReplyRestriction(context).map(scopeKey))
  return roomRestrictionOf(context, scopes).filter((scope) => !held.has(scopeKey(scope)))
}
