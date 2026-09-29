import type { MessageRole, Prisma, PrismaClient } from '@prisma/client'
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
 * notices (`failure.ts`), budget notices (`budget-gate.ts`), and the rolling
 * watch status (`watch-status.ts`, both its create and its in-place edit).
 * These are the paths where the model's words leave a run.
 *
 * **Deliberately outside, because there is nothing to stamp** — server-authored
 * fixed copy that no model produced and no context informed: the pre-run budget
 * block notice (`orchestrate.ts`), the comms connect card (`comms-card.ts`), the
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
export const runReplyBasis = (context: ReplyDestinationContext): BasisScope[] =>
  computeReplyBasis(
    context.consumedSources.list(),
    destinationFor(context),
    context.boundAgentIds,
    // When the destination IS a conversation's operations thread, that one
    // conversation is not privileged here — the rest of its mailbox still is.
    context.emailConversationId ?? null,
  )

export const runReplyIsRestricted = (context: RunContext): boolean =>
  Boolean(context.run.delegationInvocationId || context.run.delegationAwaitingResults)
  || runReplyBasis(context).length > 0

const scopeKey = (scope: BasisScope): string => `${scope.scopeType}:${scope.scopeId}`

/**
 * What consuming these scopes would add to this run's reply basis: the
 * destination's own subtraction, less what the run already holds.
 *
 * Asked of a source *before* it is consumed, by context the platform assembles
 * on the run's behalf rather than one the run chose to read — recall, and the
 * transcript of a run no person is live in. That context must never be what
 * restricts a reply in its own room: a scheduled joke recalled its owner's DM
 * with the agent and was withheld from everyone else in the channel, and every
 * later joke inherited the stamp from the one before it through the room's
 * history (docs/standards/disclosure-boundaries.md → "Assembled context never
 * restricts a reply"). Empty means admitting the source changes no one's access
 * to the reply.
 */
export const addedReplyRestriction = (
  context: ReplyDestinationContext,
  scopes: readonly BasisScope[],
): BasisScope[] => {
  const held = new Set(runReplyBasis(context).map(scopeKey))
  return computeReplyBasis(
    scopes,
    destinationFor(context),
    context.boundAgentIds,
    context.emailConversationId ?? null,
  ).filter((scope) => !held.has(scopeKey(scope)))
}

export type AgentMessageDraft = {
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
  /** The basis actually written. Empty means the message is unrestricted. */
  basis: BasisScope[]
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
 * Create an agent-originated message, stamped with the run's disclosure basis.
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
  const basis = draft.basis ?? runReplyBasis(context)

  return inTransaction(tx, async (inner) => {
    const message = await inner.message.create({
      data: {
        content: draft.content,
        role: draft.role,
        threadId: draft.threadId,
        ...(draft.agentId ? { agentId: draft.agentId } : {}),
        ...(context.run.principalUserId
          ? { onBehalfOfUserId: context.run.principalUserId }
          : {}),
        ...(draft.userId ? { userId: draft.userId } : {}),
        ...(draft.rootMessageId ? { rootMessageId: draft.rootMessageId } : {}),
        ...(draft.metadata === undefined ? {} : { metadata: draft.metadata }),
      },
      select: { id: true, createdAt: true, threadId: true, content: true, role: true },
    })

    await insertBasisScopes(inner, {
      basis,
      messageId: message.id,
      organizationId: context.channel.organizationId,
    })
    await insertPrivateConversationSources(inner, {
      messageId: message.id,
      organizationId: context.channel.organizationId,
      sources: context.consumedSources.privateConversationSources(),
    })
    await persistRunBasis(inner, {
      // The RUN's basis, not the message's: a post into another surface may be
      // stamped more narrowly than the run holds, and the run's own ledger must
      // still record everything it consumed.
      basis: runReplyBasis(context),
      organizationId: context.channel.organizationId,
      runId: context.run.id,
    })

    return { ...message, basis: [...basis] }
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
