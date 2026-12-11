import { requiresDirectKnowledgeAccess } from '@nessie/runtime'
import type { MessageRole, Prisma, PrismaClient } from '@prisma/client'
import { projectCreatedMessageTicketLinks, replaceMessageTicketLinks } from '@nessie/db'
import { POSTED_BY_RUN_METADATA_KEY } from '@nessie/schemas'
import { computeReplyBasis, type BasisScope } from './disclosure-basis.js'
import { persistablePrivateConversationSources } from './private-conversation-source-storage.js'
import type { RunContext } from './types.js'

/**
 * The one place a message carrying a *run's own words* is written.
 *
 * This docstring used to claim nine call sites all routed through here, and none
 * of them audited it; four did not. The scope is narrower than "every agent
 * message" and stating it precisely is the point, because the boundary only
 * holds where content actually derives from a run's context:
 *
 * **Routes through here** — the normal reply and its delegated-PA branch
 * (`completion.ts`), cancellation partial text (`cancel-stop.ts`), failure
 * notices (`failure.ts`), could-not-start notices (`unstarted-run.ts`), and the rolling
 * watch status (`watch-status.ts`, both its create and its in-place edit).
 * These are the paths where the model's words leave a run.
 *
 * **Deliberately outside, because there is nothing to stamp** — server-authored
 * fixed copy that no model produced and no context informed: orchestration
 * notices (`orchestrate.ts`), the comms connect card (`comms-card.ts`), the
 * trigger kickoff directive (`trigger-run.ts`, a `system` row excluded from the
 * feed), and workflow run-status cards (`workflow-run-events.ts`, template copy
 * keyed by status). An empty basis is the correct answer for these, not a
 * missing one.
 *
 * **Outside and correct for its own reason** — external-agent replies
 * (`external-conversation.ts`) run no Nessie inference, so the content never
 * passed through a run's context and consumed nothing. `send_message`
 * (`pa-tools/message-delivery.ts`) computes its own destination-specific basis
 * because it posts into a *different* surface than the run is replying to.
 *
 * **Known gaps, not yet closed** — agent-to-agent mailbox delivery
 * (`control/mailbox.ts`) and workflow step messages
 * (`control/workflow-message-send.ts`) carry content authored by *another* run
 * and do not propagate that run's basis, because neither the mailbox row nor the
 * workflow step carries one to propagate.
 *
 * A message and its basis rows commit together — `inTransaction` guarantees that
 * here rather than relying on each caller to pass a transaction, which is how it
 * came to be false for four of them.
 */

type Tx = Prisma.TransactionClient | PrismaClient

/**
 * Run `work` inside a transaction, opening one if the caller did not.
 *
 * The atomicity this file promises was only ever true for the callers that
 * happened to pass a transaction — four of the five passed `deps.prisma`, so the
 * message row and its basis rows were two independent writes. A crash between
 * them leaves a message with no basis, and no basis means *unrestricted*: the
 * failure mode of a half-written stamp is publication, not an error. The
 * guarantee therefore belongs to the chokepoint rather than to each caller
 * remembering.
 */
const inTransaction = async <T>(tx: Tx, work: (inner: Tx) => Promise<T>): Promise<T> =>
  '$transaction' in tx ? tx.$transaction((inner) => work(inner)) : work(tx)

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
  // Exact space membership remains a reader check, including in the source room.
  if (basis.some(requiresDirectKnowledgeAccess)) {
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
  Boolean(context.authorizePresencePost || context.run.delegationInvocationId || context.run.delegationAwaitingResults)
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

export type AgentMessageDraft = {
  /** A durable operation key for tool-authored messages that may be retried. */
  clientMessageId?: string
  content: string
  threadId: string
  /** Assistant-authored (the usual case) or authored as the delegating user. */
  role: 'assistant' | 'user'
  agentId?: string | null
  userId?: string | null
  rootMessageId?: string | undefined
  metadata?: Prisma.InputJsonValue | undefined
  /**
   * The message's own basis, for the one case the run context cannot state it:
   * a message this run writes into a *different* surface than it replies into.
   *
   * The default — and every existing caller — is `runReplyBasis(context)`, the
   * run's destination-relative basis, because a reply always lands where the
   * run is. `agent_conversation_start`'s opener does not: it lands in the new
   * conversation, whose chain and bound agent are somebody else's, so its basis
   * is resolved against that destination (`computeDelegatedPostBasis`) and
   * handed in. The run's own ledger is still stamped from the run, never from
   * this field, so a narrower message basis can never narrow what the run is
   * recorded as holding.
   */
  basis?: readonly BasisScope[] | undefined
}

export type StampedMessage = {
  id: string
  createdAt: Date
  threadId: string
  content: string
  role: MessageRole
  /**
   * What restricts the message in the room it was written to. Usually the
   * basis written; empty when the write also shared it into that room
   * (`roomShareOf`). Empty means everyone who reads the room reads it, so
   * realtime and push may carry its text there.
   */
  basis: BasisScope[]
}

/**
 * Share a new reply built only on posts shared into this room into the room
 * too, in the write's own transaction, so no reader ever sees it withheld
 * first. The grant is re-checked on every read like one made from the card: it
 * lapses when its granter can no longer read the reply's sources, and an edit
 * closes it (the content-change trigger) like any other share.
 */
const shareIntoRoom = async (
  tx: Tx,
  input: { channelId: string; messageId: string; organizationId: string; sharedBy: string },
): Promise<void> => {
  await tx.disclosureGrant.create({
    data: {
      audienceId: input.channelId,
      audienceKind: 'channel',
      grantedByUserId: input.sharedBy,
      messageId: input.messageId,
      organizationId: input.organizationId,
    },
  })
}

const insertBasisScopes = async (
  tx: Tx,
  input: { messageId: string; organizationId: string; basis: readonly BasisScope[] },
): Promise<void> => {
  if (input.basis.length === 0) {
    return
  }
  await tx.messageBasisScope.createMany({
    data: input.basis.map((scope) => ({
      messageId: input.messageId,
      organizationId: input.organizationId,
      scopeId: scope.scopeId,
      scopeType: scope.scopeType,
    })),
    skipDuplicates: true,
  })
}

/** Preserve who authored private conversation material independently of scope. */
const insertPrivateConversationSources = async (
  tx: Tx,
  input: {
    messageId: string
    organizationId: string
    sources: ReturnType<RunContext['consumedSources']['privateConversationSources']>
  },
): Promise<void> => {
  const sources = await persistablePrivateConversationSources(tx, input.sources)
  if (sources.length === 0) return
  await tx.messageDisclosureSource.createMany({
    data: sources.map((source) => ({
      messageId: input.messageId,
      organizationId: input.organizationId,
      sourceAuthorUserId: source.sourceAuthorUserId,
      sourceChannelId: source.sourceChannelId,
    })),
    skipDuplicates: true,
  })
}

/**
 * Persist the run's own basis ledger. Idempotent: a run that stamps twice (a
 * reply plus a later notice) writes the same rows, and `skipDuplicates` plus the
 * `(run_id, scope_type, scope_id)` unique index make the second write a no-op.
 */
export const persistRunBasis = async (
  tx: Tx,
  input: { runId: string; organizationId: string; basis: readonly BasisScope[] },
): Promise<void> => {
  if (input.basis.length === 0) {
    return
  }
  await tx.runBasisScope.createMany({
    data: input.basis.map((scope) => ({
      organizationId: input.organizationId,
      runId: input.runId,
      scopeId: scope.scopeId,
      scopeType: scope.scopeType,
    })),
    skipDuplicates: true,
  })
}

/**
 * Make the run's live disclosure state durable before another record stores
 * content derived from it. The sink only grows, and `persistRunBasis` only
 * inserts, so this is monotone across planning, tool records and checkpoints.
 */
export const persistCurrentRunBasis = async (
  tx: Tx,
  context: RunContext,
): Promise<void> => {
  await persistRunBasis(tx, {
    basis: runReplyBasis(context),
    organizationId: context.channel.organizationId,
    runId: context.run.id,
  })
}

/**
 * The run whose words a message in `threadId` holds, as message metadata, so
 * the run's thought process stays reachable from the message once the run has
 * ended — for the run's own thread only. The thought log is read through that
 * thread, behind its visibility and the run's basis; a post into another
 * conversation (an opener, a hand-off, a message to somebody else) would lead
 * its readers to a record that conversation does not hold.
 */
export const postedByRunStamp = (
  context: Pick<RunContext, 'run'>,
  threadId: string,
): Prisma.InputJsonObject =>
  threadId === context.run.threadId ? { [POSTED_BY_RUN_METADATA_KEY]: context.run.id } : {}

/**
 * Create an agent-originated message, stamped with the run's disclosure basis
 * and, when it lands in the run's own thread, with the run that posted it
 * (`postedByRunStamp`) — the reply, a stop, pause, failure or waiting notice,
 * and every card the run posts there.
 *
 * `tx` lets a caller that already owns a transaction (mailbox delivery, subtask
 * spawn) join it rather than nesting. Callers keep their own post-commit
 * effects — realtime publication, alerts, status updates — deliberately outside:
 * a listener must never observe an uncommitted message id, and a basis failure
 * must not roll back a run's terminal state.
 */
export const createAgentMessage = async (
  tx: Tx,
  context: RunContext,
  draft: AgentMessageDraft,
): Promise<StampedMessage> => {
  const runBasis = draft.basis ?? runReplyBasis(context)
  // Only a reply into the run's own room can be the room's; a post handed its
  // own basis lands somewhere else.
  const share = draft.basis === undefined && runBasis.length > 0 ? roomShareOf(context) : null
  const sharedBy = share?.sharedBy ?? null
  // A requested share (rule 4) is the room's own content: no basis, and no
  // private source outside this room, so nothing links it back to where it
  // came from. The run's own ledger below still records all of it.
  const requestedBy = share?.requestedBy ?? null
  const basis = requestedBy ? [] : runBasis
  const sources = context.consumedSources.privateConversationSources()
  const asker = requestedBy ? context.consumedSources.requester() : null
  const stamps: Prisma.InputJsonObject = {
    ...postedByRunStamp(context, draft.threadId),
    ...(asker ? { requestedShare: { byUserId: asker.userId, messageId: asker.messageId } } : {}),
  }
  const metadata = Object.keys(stamps).length === 0
    ? draft.metadata
    : {
      ...(typeof draft.metadata === 'object' && draft.metadata !== null && !Array.isArray(draft.metadata)
        ? draft.metadata as Prisma.InputJsonObject
        : {}),
      ...stamps,
    }

  return inTransaction(tx, async (inner) => {
    const message = await inner.message.create({
      data: {
        ...(draft.clientMessageId ? { clientMessageId: draft.clientMessageId } : {}),
        content: draft.content,
        role: draft.role,
        threadId: draft.threadId,
        ...(draft.agentId ? { agentId: draft.agentId } : {}),
        ...(context.run.principalUserId
          ? { onBehalfOfUserId: context.run.principalUserId }
          : {}),
        ...(draft.userId ? { userId: draft.userId } : {}),
        ...(draft.rootMessageId ? { rootMessageId: draft.rootMessageId } : {}),
        ...(metadata === undefined ? {} : { metadata }),
      },
      select: { id: true, createdAt: true, threadId: true, content: true, role: true },
    })

    // Tickets the message presents are projected in the same transaction, so
    // a reader can never see the message and miss where it was presented.
    await projectCreatedMessageTicketLinks(inner, { id: message.id, metadata })
    await insertBasisScopes(inner, {
      basis,
      messageId: message.id,
      organizationId: context.channel.organizationId,
    })
    await insertPrivateConversationSources(inner, {
      messageId: message.id,
      organizationId: context.channel.organizationId,
      sources: requestedBy
        ? sources.filter((source) => source.sourceChannelId === context.channel.id)
        : sources,
    })
    await persistRunBasis(inner, {
      // The RUN's basis, not the message's: a post into another surface may be
      // stamped more narrowly than the run holds, and the run's own ledger must
      // still record everything it consumed.
      basis: runReplyBasis(context),
      organizationId: context.channel.organizationId,
      runId: context.run.id,
    })
    if (sharedBy) {
      await shareIntoRoom(inner, {
        channelId: context.channel.id,
        messageId: message.id,
        organizationId: context.channel.organizationId,
        sharedBy,
      })
    }

    return { ...message, basis: sharedBy ? [] : [...basis] }
  })
}

/**
 * Replace an existing agent message's content, re-stamping it.
 *
 * Editing is a second write path: `message_edit` and the DeepSignal digest both
 * replace content in place, and an edit that swaps unrestricted text for
 * privileged text must not inherit the original's empty basis. The new basis is
 * the **union** of what is already recorded and the editing run's basis — an
 * edit may narrow what a message says, never relax what it is allowed to say.
 */
export const replaceAgentMessageContent = async (
  tx: Tx,
  context: RunContext,
  input: {
    messageId: string
    content: string
    /** Written alongside the content; the rolling watch counter rides here. */
    metadata?: Prisma.InputJsonValue
    /** Caller-supplied edit time, so a caller that reports it can report the stored value. */
    editedAt?: Date
  },
): Promise<BasisScope[]> => {
  const basis = runReplyBasis(context)

  return inTransaction(tx, async (inner) => {
    await inner.message.update({
      data: {
        content: input.content,
        editedAt: input.editedAt ?? new Date(),
        ...(input.metadata === undefined ? {} : { metadata: input.metadata }),
      },
      where: { id: input.messageId },
    })

    // A replaced metadata is a new version of the source: its projected rows follow it.
    if (input.metadata !== undefined) {
      await replaceMessageTicketLinks(inner, { id: input.messageId, metadata: input.metadata })
    }
    await insertBasisScopes(inner, {
      basis,
      messageId: input.messageId,
      organizationId: context.channel.organizationId,
    })
    await insertPrivateConversationSources(inner, {
      messageId: input.messageId,
      organizationId: context.channel.organizationId,
      sources: context.consumedSources.privateConversationSources(),
    })
    await persistRunBasis(inner, {
      basis,
      organizationId: context.channel.organizationId,
      runId: context.run.id,
    })

    return basis
  })
}
