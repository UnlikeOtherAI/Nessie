import { createHash, randomBytes } from 'node:crypto'

import type { PrismaClient } from '@prisma/client'
import { selectedTeamIdOf } from '@nessie/db'
import {
  CHANNEL_WEBHOOK_LIMIT,
  isAdminActor,
  type AuthorizedActionContext,
  type ChannelWebhookRecord,
} from '@nessie/schemas'
import { canModifyChannel } from '@nessie/team-admin'

import { canAdminPostInChannel } from './channel-posting-policy.js'

/**
 * Managing a channel's incoming webhooks (docs/standards/channel-webhooks.md).
 *
 * Who may: whoever may change the channel itself (`canModifyChannel` — its
 * members, or an organisation owner or admin), on a standard room only. A room
 * where only administrators post also needs that posting right, because a
 * webhook posts there on its maker's say-so.
 *
 * The URL carries a 256-bit token. Only its SHA-256 is stored, under a unique
 * index: the intake resolves a request with one equality lookup, and a copy of
 * the database never yields a working URL. That is why the URL is answered
 * once — when the webhook is made, or given a new one — and never again.
 */

export const CHANNEL_WEBHOOK_PATH = '/api/channel-webhooks'

const TOKEN_PREFIX = 'nwh_'

export const hashChannelWebhookToken = (token: string): string =>
  createHash('sha256').update(token, 'utf8').digest('hex')

const mintToken = (): { hash: string; hint: string; token: string } => {
  const token = `${TOKEN_PREFIX}${randomBytes(32).toString('base64url')}`
  return { hash: hashChannelWebhookToken(token), hint: token.slice(-4), token }
}

export const channelWebhookUrl = (origin: string, token: string): string =>
  `${origin}${CHANNEL_WEBHOOK_PATH}/${token}`

const WEBHOOK_SELECT = {
  id: true,
  channelId: true,
  name: true,
  tokenHint: true,
  createdAt: true,
  lastUsedAt: true,
  createdBy: { select: { id: true, displayName: true } },
} as const

type WebhookRow = {
  id: string
  channelId: string
  name: string
  tokenHint: string
  createdAt: Date
  lastUsedAt: Date | null
  createdBy: { id: string; displayName: string | null } | null
}

const toRecord = (row: WebhookRow): ChannelWebhookRecord => ({
  id: row.id,
  channelId: row.channelId,
  name: row.name,
  tokenHint: row.tokenHint,
  createdAt: row.createdAt.toISOString(),
  lastUsedAt: row.lastUsedAt?.toISOString() ?? null,
  createdBy: row.createdBy ? { id: row.createdBy.id, name: row.createdBy.displayName } : null,
})

export type ChannelWebhookRefusal =
  | { kind: 'channel_not_found' }
  | { kind: 'not_supported' }
  | { kind: 'posting_restricted' }
  | { kind: 'channel_archived' }
  | { kind: 'limit_reached' }
  | { kind: 'webhook_not_found' }

type ManagedChannel = { id: string; organizationId: string }

/**
 * The channel, when the caller may manage its webhooks; a refusal otherwise.
 * `forWrite` adds what only making or replacing a URL needs: a room still in
 * use, and the right to post in it.
 */
const resolveManagedChannel = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  channelId: string,
  forWrite: boolean,
): Promise<{ channel: ManagedChannel } | { refusal: ChannelWebhookRefusal }> => {
  const manage = await canModifyChannel(prisma, {
    channelId,
    isOrganizationAdmin: isAdminActor(actorContext),
    organizationId: actorContext.tenant.organizationId,
    teamId: selectedTeamIdOf(actorContext.tenant),
    userId: actorContext.actor.actorId,
  })
  if (!manage) return { refusal: { kind: 'channel_not_found' } }
  const { channel } = manage
  if (channel.type !== 'standard') return { refusal: { kind: 'not_supported' } }
  if (!forWrite) return { channel }
  if (channel.archivedAt) return { refusal: { kind: 'channel_archived' } }
  if (channel.adminOnlyPosting) {
    const posting = await prisma.channel.findUniqueOrThrow({
      where: { id: channel.id },
      select: {
        id: true, organizationId: true, teamId: true, type: true, systemChannelType: true,
        organization: { select: { externalOrgId: true } },
        team: { select: { externalTeamId: true } },
      },
    })
    if (!await canAdminPostInChannel(prisma, posting, actorContext.actor.actorId, actorContext)) {
      return { refusal: { kind: 'posting_restricted' } }
    }
  }
  return { channel }
}

export const listChannelWebhooks = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  channelId: string,
): Promise<{ webhooks: ChannelWebhookRecord[] } | { refusal: ChannelWebhookRefusal }> => {
  const resolved = await resolveManagedChannel(prisma, actorContext, channelId, false)
  if ('refusal' in resolved) return resolved
  const rows = await prisma.channelWebhook.findMany({
    where: { channelId: resolved.channel.id },
    orderBy: { createdAt: 'asc' },
    select: WEBHOOK_SELECT,
  })
  return { webhooks: rows.map(toRecord) }
}

export const createChannelWebhook = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: { channelId: string; name: string },
): Promise<{ token: string; webhook: ChannelWebhookRecord } | { refusal: ChannelWebhookRefusal }> => {
  const resolved = await resolveManagedChannel(prisma, actorContext, input.channelId, true)
  if ('refusal' in resolved) return resolved
  const minted = mintToken()
  // Counted and written under the channel's row lock, so two concurrent makes
  // cannot both pass the limit.
  const row = await prisma.$transaction(async (tx) => {
    await tx.$queryRaw`SELECT 1 FROM "channels" WHERE "id" = ${resolved.channel.id}::uuid FOR UPDATE`
    const count = await tx.channelWebhook.count({ where: { channelId: resolved.channel.id } })
    if (count >= CHANNEL_WEBHOOK_LIMIT) return null
    return tx.channelWebhook.create({
      data: {
        channelId: resolved.channel.id,
        organizationId: resolved.channel.organizationId,
        name: input.name,
        tokenHash: minted.hash,
        tokenHint: minted.hint,
        createdByUserId: actorContext.actor.actorId,
      },
      select: WEBHOOK_SELECT,
    })
  })
  if (!row) return { refusal: { kind: 'limit_reached' } }
  return { token: minted.token, webhook: toRecord(row) }
}

const findWebhook = (prisma: PrismaClient, channelId: string, webhookId: string) =>
  prisma.channelWebhook.findFirst({ where: { id: webhookId, channelId }, select: { id: true } })

export const renameChannelWebhook = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: { channelId: string; name: string; webhookId: string },
): Promise<{ webhook: ChannelWebhookRecord } | { refusal: ChannelWebhookRefusal }> => {
  const resolved = await resolveManagedChannel(prisma, actorContext, input.channelId, false)
  if ('refusal' in resolved) return resolved
  if (!await findWebhook(prisma, resolved.channel.id, input.webhookId)) {
    return { refusal: { kind: 'webhook_not_found' } }
  }
  const row = await prisma.channelWebhook.update({
    where: { id: input.webhookId },
    data: { name: input.name },
    select: WEBHOOK_SELECT,
  })
  return { webhook: toRecord(row) }
}

/** A new URL for the webhook; the old one stops working in the same write. */
export const replaceChannelWebhookUrl = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: { channelId: string; webhookId: string },
): Promise<{ token: string; webhook: ChannelWebhookRecord } | { refusal: ChannelWebhookRefusal }> => {
  const resolved = await resolveManagedChannel(prisma, actorContext, input.channelId, true)
  if ('refusal' in resolved) return resolved
  if (!await findWebhook(prisma, resolved.channel.id, input.webhookId)) {
    return { refusal: { kind: 'webhook_not_found' } }
  }
  const minted = mintToken()
  const row = await prisma.channelWebhook.update({
    where: { id: input.webhookId },
    data: { tokenHash: minted.hash, tokenHint: minted.hint },
    select: WEBHOOK_SELECT,
  })
  return { token: minted.token, webhook: toRecord(row) }
}

export const deleteChannelWebhook = async (
  prisma: PrismaClient,
  actorContext: AuthorizedActionContext,
  input: { channelId: string; webhookId: string },
): Promise<{ deleted: true } | { refusal: ChannelWebhookRefusal }> => {
  const resolved = await resolveManagedChannel(prisma, actorContext, input.channelId, false)
  if ('refusal' in resolved) return resolved
  const { count } = await prisma.channelWebhook.deleteMany({
    where: { id: input.webhookId, channelId: resolved.channel.id },
  })
  return count === 0 ? { refusal: { kind: 'webhook_not_found' } } : { deleted: true }
}
