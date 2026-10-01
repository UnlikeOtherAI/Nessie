import { Prisma } from '@prisma/client'
import { AgentCardMessageMetadataSchema, type AgentCardSpec, type PreparedCardActions, type AgentModelReplacement } from '@nessie/schemas'
import { renderAgentCardPlainText } from '@nessie/team-admin'

import { createAgentMessage } from '../execute/agent-message.js'
import { applyRunReplyBookkeeping } from '../execute/lifecycle.js'
import { publishMessageCreated } from '../execute/realtime.js'
import type { RunContext } from '../execute/types.js'
import { prepareMessageMentionAlerts } from '../mention-alerts.js'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

type CardPostContext = Pick<BuiltinToolRuntimeContext, 'prisma' | 'realtimeTransport' | 'agentId'> & {
  channel: Pick<BuiltinToolRuntimeContext['channel'], 'id' | 'organizationId' | 'systemChannelType'>
  run: Pick<BuiltinToolRuntimeContext['run'], 'id' | 'threadId'>
}
import { buildRealtimeScopesForChannel } from './message-destination.js'

/**
 * Posting one agent chat card: its message, its row and the pointer between
 * them and the respondents' notification metadata in one transaction, then
 * reply bookkeeping and the message realtime notice.
 *
 * `card_post` posts the card a model wrote; a tool that posts a card the
 * server wrote — the executor review card, the browser sign-in card — goes
 * through the same door, so a card can never exist without its message, and
 * the pointer is written only after the row exists, so a client never reads a
 * card id that resolves to nothing. What follows the commit is best-effort:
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
    card: AgentCardSpec
    expiresAt: Date | null
    /** A prepared executor access change the card opens a review of. */
    executorAccessChangeId?: string
    /** A prepared workspace promotion the card opens a review of. */
    executorWorkspacePromotionId?: string
    /**
     * The personal browser sign-in the card hands over (`browser_login_request`;
     * `card_post` never passes it, so no model-written card can grant browser
     * access). The grant is written inside the card's own transaction, so
     * neither exists without the other, and its deadline — which the
     * deployment's browser TTL may shorten — replaces `expiresAt`.
     */
    browserLogin?: (tx: Prisma.TransactionClient) => Promise<{
      expiresAt: Date
      record: { grantId: string; mode: 'temporary'; origins: string[]; service: string }
    }>
    respondentUserIds: string[]
    /**
     * The tool call each prepared button stands for (`card_post` `prepared`),
     * stored beside the spec and never in it: the spec is what viewers see.
     */
    preparedActions?: PreparedCardActions
    /** Only the admission gate may supply this recovery binding. */
    modelReplacement?: AgentModelReplacement
    /** Bind a domain record to the card in the same transaction as its message. */
    afterCardCreated?: (tx: Prisma.TransactionClient, cardId: string) => Promise<void>
  },
): Promise<{ cardId: string; messageId: string; restricted: boolean }> => {
  const created = await context.prisma.$transaction(async (tx) => {
    const message = await createAgentMessage(tx, runContext, {
      agentId: context.agentId,
      content: renderAgentCardPlainText(input.card),
      role: 'assistant',
      threadId: context.run.threadId,
      ...(runContext.replyRootMessageId
        ? { rootMessageId: runContext.replyRootMessageId }
        : {}),
    })
    const browserLogin = input.browserLogin ? await input.browserLogin(tx) : null
    const card = await tx.agentCard.create({
      data: {
        agentId: context.agentId,
        ...(browserLogin ? { browserLogin: browserLogin.record } : {}),
        channelId: context.channel.id,
        ...(input.executorAccessChangeId
          ? { executorAccessChangeId: input.executorAccessChangeId }
          : {}),
        ...(input.executorWorkspacePromotionId
          ? { executorWorkspacePromotionId: input.executorWorkspacePromotionId }
          : {}),
        expiresAt: browserLogin?.expiresAt ?? input.expiresAt,
        messageId: message.id,
        organizationId: context.channel.organizationId,
        ...(input.preparedActions
          ? { preparedActions: input.preparedActions as unknown as Prisma.InputJsonValue }
          : {}),
        respondentUserIds: input.respondentUserIds,
        ...(input.modelReplacement
          ? { modelReplacement: input.modelReplacement } : {}),
        runId: context.run.id,
        spec: input.card as unknown as Prisma.InputJsonValue,
        threadId: context.run.threadId,
      },
      select: { id: true },
    })
    await input.afterCardCreated?.(tx, card.id)
    await tx.message.update({
      data: {
        metadata: AgentCardMessageMetadataSchema.parse({
          agentCard: { cardId: card.id, schemaVersion: 1 },
        }) as unknown as Prisma.InputJsonValue,
      },
      where: { id: message.id },
    })
    await prepareMessageMentionAlerts(tx, { channelId: context.channel.id, threadId: context.run.threadId,
      organizationId: context.channel.organizationId, messageId: message.id,
      rootMessageId: runContext.replyRootMessageId, actorAgentId: context.agentId,
      recipientUserIds: input.respondentUserIds })
    return { cardId: card.id, message }
  })

  // Bookkeeping that fails still announces the card, without its place in the
  // reply thread.
  const reply = runContext.replyRootMessageId
    ? await afterCommit('reply bookkeeping', created.cardId, () =>
      applyRunReplyBookkeeping(context.prisma, runContext, created.message.createdAt))
    : undefined
  await afterCommit('message publish', created.cardId, () =>
    publishMessageCreated(context.realtimeTransport, runContext, {
      content: created.message.content,
      messageId: created.message.id,
      role: 'assistant',
      ...(created.message.basis.length > 0 ? { restricted: true } : {}),
      ...(reply ? { reply } : {}),
    }))

  // Named respondents are being asked for something, so they get the ordinary
  // mention bell and push. A thread-wide card alerts nobody: it is read like
  // any other channel message. Best-effort on its own (`mention-alerts.ts`).
  await alertCardRespondents(context, {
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
