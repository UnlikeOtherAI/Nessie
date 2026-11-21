import type { Prisma } from '@prisma/client'
import { enqueueOrchestrateDecide } from '@nessie/db'
import {
  outboxSendBackContent,
  OutboxSendBackMessageMetadataSchema,
  UiLanguageSchema,
  UserPreferencesSchema,
  type AuthorizedActionContext,
  type OutboxItem,
  type OutboxItemSendBack,
} from '@nessie/schemas'
import {
  createSystemAuthoredMessage,
  createSystemAuthoredReply,
  loadOutboxItem,
  OutboxError,
  sendBackOutboxItems,
  type OutboxScope,
} from '@nessie/team-admin'

import type { RouteDeps } from '../../routes/types.js'
import { buildCardOrchestrationPayload } from '../agent-cards.js'
import { publishMessageNew, publishMessageReply } from '../message-delivery.js'
import { findThreadForUser } from '../message-read-state.js'
import { readOutboxItem, type OutboxDeps } from './outbox.js'

/**
 * Sending messages back to the agent with a note
 * (docs/standards/clients-outbox.md → "Sending back"). The note is a real
 * message from the person in the conversation the request came from, under
 * the request's card, and it wakes only the agent that prepared them — the
 * card press's path. So only a person who can write in that conversation can
 * send a note; anyone else is told whose conversation it is.
 */

type SendBackDeps = OutboxDeps & Pick<RouteDeps, 'buildChannelRealtimeScopes' | 'realtimeHub'>

const unavailable = (): OutboxError => new OutboxError('OUTBOX_NOT_ANSWERABLE',
  'Only someone in the conversation the request came from can send a note to the agent', { reason: 'conversation' })

const uiLanguage = async (tx: Prisma.TransactionClient, userId: string) => {
  const user = await tx.user.findUnique({ where: { id: userId }, select: { preferences: true } })
  return UiLanguageSchema.safeParse(UserPreferencesSchema.safeParse(user?.preferences).data?.language).data ?? 'en-GB'
}

export const sendOutboxItemBack = async (
  deps: SendBackDeps, actor: AuthorizedActionContext, scope: OutboxScope, id: string, input: OutboxItemSendBack,
): Promise<OutboxItem> => {
  const row = await loadOutboxItem(deps.prisma, scope, id)
  const request = row.request
  const threadId = request?.threadId
  if (!threadId) throw unavailable()
  const thread = await findThreadForUser(deps.prisma, threadId, scope.userId, scope.organizationId, scope.teamId,
    actor.actionContext.uoaIdentity, undefined, actor)
  if (!thread) throw unavailable()
  const posted = await deps.prisma.$transaction(async (tx) => {
    const sent = await sendBackOutboxItems(tx, scope, id, input)
    const agent = await tx.agent.findFirst({ where: { id: request.agentId, organizationId: scope.organizationId,
      deletedAt: null }, select: { id: true, name: true, role: true, systemPrompt: true } })
    const bound = agent ? await tx.agentBinding.findFirst({ where: { agentId: agent.id, channelId: thread.channelId },
      select: { id: true } }) : null
    if (!agent || !bound) throw unavailable()
    const card = request.cardMessageId ? await tx.message.findFirst({
      where: { deletedAt: null, id: request.cardMessageId, threadId },
      select: { basisScopes: { select: { scopeId: true, scopeType: true } }, id: true, rootMessageId: true },
    }) : null
    const content = outboxSendBackContent(await uiLanguage(tx, scope.userId), sent.itemIds.length,
      request.title, input.note)
    const metadata = OutboxSendBackMessageMetadataSchema.parse({ outboxSendBack: {
      itemIds: sent.itemIds, requestId: request.id, schemaVersion: 1 } }) as Prisma.InputJsonValue
    // Under the card, a note is never more visible than the card it answers.
    const message = {
      basisScopes: card?.basisScopes ?? [], content, followedByUserIds: [scope.userId], metadata,
      role: 'user' as const, threadId, userId: scope.userId,
    }
    const rootMessageId = card ? card.rootMessageId ?? card.id : null
    const created = rootMessageId
      ? (await createSystemAuthoredReply(tx, { ...message, authorId: scope.userId, rootMessageId })).message
      : await createSystemAuthoredMessage(tx, message)
    // The structural fact the orchestrator wakes the preparing agent from, as a card press's response row is.
    await tx.outboxItem.updateMany({ where: { id: { in: sent.itemIds } }, data: { sentBackMessageId: created.id } })
    await enqueueOrchestrateDecide(tx, buildCardOrchestrationPayload({ actorContext: actor, agent,
      channelId: thread.channelId, content, messageId: created.id, threadId }), `orchestrate:outbox:${created.id}`)
    return { content, messageId: created.id, restricted: message.basisScopes.length > 0, rootMessageId }
  })
  const channel = { id: thread.channel.id, organizationId: thread.channel.organizationId,
    systemChannelType: thread.channel.systemChannelType, visibility: thread.channel.visibility }
  const announced = { content: posted.content, id: posted.messageId, role: 'user' as const, userId: scope.userId,
    ...(posted.restricted ? { restricted: true } : {}) }
  // The note and the wake are committed; a dropped announcement costs a refresh, never the answer.
  await (posted.rootMessageId
    ? publishMessageReply(deps, { channel, message: announced, rootMessageId: posted.rootMessageId, threadId })
    : publishMessageNew(deps, { channel, message: announced, threadId })).catch(() => undefined)
  return readOutboxItem(deps, actor, scope, id)
}
