import { randomUUID } from 'node:crypto'

import { Prisma } from '@prisma/client'
import {
  AgentCardMessageMetadataSchema,
  MailComposeCardRecordSchema,
  type AgentCardSpec,
  type AgentModelReplacement,
  type AgentPortraitCardRequest,
  NessieSupportCardRequestSchema,
  type NessieSupportCardRequest,
  type BrowserSignInCardRecord,
  type MailComposeCardRecord,
  type PreparedCardActions,
} from '@nessie/schemas'
import { renderAgentCardPlainText } from '@nessie/team-admin'

import { createAgentMessage, runReplyBasis } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import type { RunContext } from '../execute/types.js'
import { alertCardRespondents } from '../mention-alerts.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

type CardPostContext = Pick<BuiltinToolRuntimeContext, 'prisma' | 'realtimeTransport' | 'agentId'> & {
  channel: Pick<BuiltinToolRuntimeContext['channel'], 'id' | 'organizationId' | 'systemChannelType'>
  run: Pick<BuiltinToolRuntimeContext['run'], 'id' | 'threadId'>
}
import { buildRealtimeScopesForChannel } from './message-destination.js'

/**
 * Posting one agent chat card: its message, its row and the pointer between
 * them in one transaction, then the reply bookkeeping, the realtime notice and
 * the respondents' bell.
 *
 * `card_post` posts the card a model wrote; a tool that posts a card the
 * server wrote — the executor review card, the browser sign-in card — goes
 * through the same door, so a card can never exist without its message, and
 * the message carries its pointer from the start, beside the stamp of the run
 * that posted it, so the run never reads its own card back as a message that
 * arrived while it worked. What follows the commit is best-effort:
 * the card is durable and answerable by then, so a step that fails is logged
 * and the post still answers with the card, rather than a failure the model
 * would answer by posting it again.
 *
 * Design: docs/plans/2026-09-01-agent-chat-cards.md
 */

const afterCommit = async <T>(
  step: string,
  cardId: string,
  action: () => Promise<T>,
): Promise<T | undefined> => {
  try {
    return await action()
  } catch (error) {
    console.error(`[agent-card] ${step} failed after the card committed`, {
      cardId,
      error: error instanceof Error ? error.message : String(error),
    })
    return undefined
  }
}

export const postAgentCard = async (
  context: CardPostContext,
  runContext: RunContext,
  input: {
    /** Reserved by the run's preview for this authorized card_post call. */
    previewCardId?: string
    card: AgentCardSpec
    /** Reserve this run before the card can be answered. */
    wait?: boolean
    expiresAt: Date | null
    /** A prepared executor access change the card opens a review of. */
    executorAccessChangeId?: string
    /** A prepared workspace promotion the card opens a review of. */
    executorWorkspacePromotionId?: string
    /**
     * The browser session a sign-in card names (`browser_login_request`;
     * `card_post` never passes it, so no model-written card becomes one).
     */
    browserLogin?: BrowserSignInCardRecord
    respondentUserIds: string[]
    /**
     * The tool call each prepared button stands for (`card_post` `prepared`),
     * stored beside the spec and never in it: the spec is what viewers see.
     */
    preparedActions?: PreparedCardActions
    /** Set only by the funded Treg tool. A model-authored card cannot grant spending. */
    tregConsentKey?: string
    /** Only the admission gate may supply this recovery binding. */
    modelReplacement?: AgentModelReplacement
    /** Canonical mail compose authority; generic card_post never supplies it. */
    mailCompose?: MailComposeCardRecord
    /** The verified profile target. Model-authored cards never supply it. */
    portraitRequest?: AgentPortraitCardRequest
    /** The Nessie Support report binding; only `nessie_report_offer` supplies it. */
    supportReport?: NessieSupportCardRequest
    authorizePost?: (tx: Prisma.TransactionClient) => Promise<void>
    /** Bind a domain record to the card in the same transaction as its message. */
    afterCardCreated?: (tx: Prisma.TransactionClient, cardId: string) => Promise<void>
    /** Domain-authorized cross-room card; never exposed to generic card_post. */
    destination?: { channel: RunContext['channel']; threadId: string }
  },
): Promise<{ cardId: string; messageId: string; restricted: boolean }> => {
  if (runContext.mailAutomation) runContext.mailAutomationNeedsAttention = true
  // A durable worker asks in the conversation that owns its assignment. The
  // waitRunId/resume state still names this isolated worker run, never its parent.
  if (runContext.run.delegationInvocationId) {
    const assignment = await context.prisma.agentDelegation.findFirst({ where: {
      id: runContext.run.delegationInvocationId, targetRunId: context.run.id,
      organizationId: context.channel.organizationId, targetAgentId: context.agentId,
    }, select: { workerAssignment: true, returnThreadId: true } })
    if (assignment?.workerAssignment) {
      const destination = await context.prisma.thread.findUniqueOrThrow({
        where: { id: assignment.returnThreadId }, select: { channelId: true },
      })
      if (destination.channelId !== context.channel.id) throw new Error('Worker question audience changed.')
      context = { ...context, run: { ...context.run, threadId: assignment.returnThreadId } }
      runContext = { ...runContext, run: { ...runContext.run, threadId: assignment.returnThreadId },
        replyRootMessageId: undefined }
    }
  }
  const presentationContext = input.destination ? { ...runContext, channel: input.destination.channel,
    run: { ...runContext.run, threadId: input.destination.threadId }, replyRootMessageId: undefined,
    soleReaderUserId: undefined, soleReaderScopes: undefined } : runContext
  const cardId = input.previewCardId ?? randomUUID()
  const created = await context.prisma.$transaction(async (tx) => {
    await input.authorizePost?.(tx)
    const message = await createAgentMessage(tx, runContext, {
      agentId: context.agentId,
      content: renderAgentCardPlainText(input.card),
      metadata: AgentCardMessageMetadataSchema.parse({
        agentCard: { cardId, schemaVersion: 1 },
      }) as unknown as Prisma.InputJsonValue,
      role: 'assistant',
      threadId: context.run.threadId,
      ...(input.destination ? { basis: runReplyBasis(presentationContext) } : {}),
      ...(presentationContext.replyRootMessageId
        ? { rootMessageId: presentationContext.replyRootMessageId }
        : {}),
    })
    const card = await tx.agentCard.create({
      data: {
        agentId: context.agentId,
        ...(input.browserLogin ? { browserLogin: input.browserLogin } : {}),
        channelId: context.channel.id,
        ...(input.executorAccessChangeId
          ? { executorAccessChangeId: input.executorAccessChangeId }
          : {}),
        ...(input.executorWorkspacePromotionId
          ? { executorWorkspacePromotionId: input.executorWorkspacePromotionId }
          : {}),
        expiresAt: input.expiresAt,
        ...(input.tregConsentKey ? { tregConsentKey: input.tregConsentKey } : {}),
        messageId: message.id,
        organizationId: context.channel.organizationId,
        ...(input.preparedActions
          ? { preparedActions: input.preparedActions as unknown as Prisma.InputJsonValue }
          : {}),
        respondentUserIds: input.respondentUserIds,
        ...(input.modelReplacement
          ? { modelReplacement: input.modelReplacement } : {}),
        ...(input.mailCompose ? { mailCompose: MailComposeCardRecordSchema.parse(input.mailCompose) } : {}),
        ...(input.portraitRequest ? { portraitRequest: input.portraitRequest } : {}),
        ...(input.supportReport ? { supportReport: NessieSupportCardRequestSchema.parse(input.supportReport) } : {}),
        ...(input.wait ? { waitRunId: context.run.id } : {}),
        runId: context.run.id,
        id: cardId,
        spec: input.card as unknown as Prisma.InputJsonValue,
        threadId: context.run.threadId,
      },
      select: { id: true },
    })
    await input.afterCardCreated?.(tx, card.id)
    return { cardId: card.id, message }
  })

  // Bookkeeping that fails still announces the card, without its place in the
  // reply thread.
  const reply = presentationContext.replyRootMessageId
    ? await afterCommit('reply bookkeeping', created.cardId, () =>
      applyRunReplyBookkeeping(context.prisma, runContext, created.message.createdAt))
    : undefined
  await afterCommit('message publish', created.cardId, () =>
    publishMessageCreated(context.realtimeTransport, presentationContext, {
      content: created.message.content,
      messageId: created.message.id,
      role: 'assistant',
      ...(created.message.basis.length > 0 ? { restricted: true } : {}),
      ...(reply ? { reply } : {}),
    }, input.destination ? { channelOnly: true } : {}))

  // Named respondents are being asked for something, so they get the ordinary
  // mention bell and push. A thread-wide card alerts nobody: it is read like
  // any other channel message. Best-effort on its own (`mention-alerts.ts`).
  await alertCardRespondents(context, {
    actorAgentId: context.agentId,
    channelId: context.channel.id,
    messageCreatedAt: created.message.createdAt,
    messageId: created.message.id,
    organizationId: context.channel.organizationId,
    recipientUserIds: input.respondentUserIds,
    scopes: buildRealtimeScopesForChannel({
      channelId: context.channel.id,
      organizationId: context.channel.organizationId,
      systemChannelType: context.channel.systemChannelType ?? null,
    }),
    threadId: context.run.threadId,
  })

  return { cardId: created.cardId, messageId: created.message.id, restricted: created.message.basis.length > 0 }
}
