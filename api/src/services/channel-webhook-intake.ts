import { createHash, randomUUID } from 'node:crypto'

import { Prisma, type PrismaClient } from '@prisma/client'
import type { ChannelWebhookMessageMetadata } from '@nessie/schemas'
import { createSystemAuthoredMessage, ensureDefaultThread } from '@nessie/team-admin'

import { channelWebhookContent, type ChannelWebhookBody } from './channel-webhook-payload.js'
import { hashChannelWebhookToken } from './channel-webhooks.js'
import { publishMessageNew, type MessageEnvelopeDeps } from './message-delivery.js'

/**
 * One request to an incoming channel webhook, posted as one message in the
 * channel's General thread (docs/standards/channel-webhooks.md).
 *
 * Written inline rather than queued, unlike the agent-trigger receiver: the
 * whole effect is one message row, so the sender learns it landed. What a
 * webhook deliberately does not do is what makes that cheap and safe — the
 * message is server-authored (`createSystemAuthoredMessage`), so it mentions
 * nobody, follows nobody and starts no agent run. An alert a person should act
 * on is read by people; an agent reads it only when somebody asks it to, and
 * then as text from a tool, not an instruction (`metadata.channelWebhook`).
 */

const LAST_USED_RESOLUTION_MS = 60_000

/** The token's webhook and the channel it posts to, or null for an unknown token. */
export const findChannelWebhookByToken = (prisma: PrismaClient, token: string) =>
  prisma.channelWebhook.findUnique({
    where: { tokenHash: hashChannelWebhookToken(token) },
    select: {
      id: true,
      name: true,
      channel: {
        select: {
          archivedAt: true,
          deletedAt: true,
          id: true,
          organizationId: true,
          systemChannelType: true,
          visibility: true,
        },
      },
    },
  })

export type ResolvedChannelWebhook = NonNullable<Awaited<ReturnType<typeof findChannelWebhookByToken>>>

/**
 * The message's id: derived from the sender's delivery key, so a retry of the
 * same delivery collides on the primary key instead of posting twice; random
 * when the sender offers none, so every request posts.
 */
const messageIdFor = (webhookId: string, deliveryKey: string | null): string => {
  if (!deliveryKey) return randomUUID()
  const hex = createHash('sha256').update(`channel-webhook:${webhookId}:${deliveryKey}`).digest('hex')
  const variant = ((parseInt(hex[16]!, 16) & 0x3) | 0x8).toString(16)
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-${variant}${hex.slice(17, 20)}-${hex.slice(20, 32)}`
}

export type ChannelWebhookPost =
  | { kind: 'posted'; messageId: string; duplicate: boolean }
  | { kind: 'empty' }

export const postChannelWebhookMessage = async (
  deps: MessageEnvelopeDeps & { prisma: PrismaClient },
  input: { body: ChannelWebhookBody; deliveryKey: string | null; webhook: ResolvedChannelWebhook },
): Promise<ChannelWebhookPost> => {
  const { prisma } = deps
  const { webhook } = input
  const parsed = channelWebhookContent(input.body)
  if (parsed.kind === 'empty') return parsed

  const threadId = await ensureDefaultThread(prisma, webhook.channel.id)
  const messageId = messageIdFor(webhook.id, input.deliveryKey)
  const channelWebhook: ChannelWebhookMessageMetadata = { webhookId: webhook.id, name: webhook.name }
  let message
  try {
    message = await prisma.$transaction((tx) => createSystemAuthoredMessage(tx, {
      content: parsed.content,
      // Nobody follows an alert: a reply under it is a conversation people
      // start, and they follow it then, as with any message.
      followedByUserIds: [],
      id: messageId,
      metadata: { channelWebhook },
      role: 'user',
      threadId,
    }))
  } catch (error) {
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
      return { kind: 'posted', messageId, duplicate: true }
    }
    throw error
  }

  // At most one write a minute, whatever the request rate.
  await prisma.channelWebhook.updateMany({
    where: {
      id: webhook.id,
      OR: [{ lastUsedAt: null }, { lastUsedAt: { lt: new Date(Date.now() - LAST_USED_RESOLUTION_MS) } }],
    },
    data: { lastUsedAt: new Date() },
  })

  try {
    await publishMessageNew(deps, {
      channel: {
        id: webhook.channel.id,
        organizationId: webhook.channel.organizationId,
        systemChannelType: webhook.channel.systemChannelType,
        visibility: webhook.channel.visibility,
      },
      message,
      threadId,
    })
  } catch (error) {
    // The row is the record of truth; a dropped announcement costs a refresh.
    console.error('[channel-webhook] message committed but realtime publish failed:', error)
  }
  return { kind: 'posted', messageId: message.id, duplicate: false }
}
