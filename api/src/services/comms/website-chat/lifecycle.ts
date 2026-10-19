import type { Prisma, PrismaClient } from '@prisma/client'
import {
  WebsiteChatAppearanceSchema,
  WebsiteChatIntakeSchema,
  WebsiteChatLimitsSchema,
  type WebsiteChatCreateInput,
} from '@nessie/schemas'
import { advanceCommsEndpointFences, removeCommsEndpointAgents } from '@nessie/team-admin'

import { websiteChatNotFound, websiteChatRemoved } from './errors.js'
import { lockWebsiteChatEndpoint, newWebsiteChatKey } from './widget-record.js'

/*
 * A website chat's life as a channel: made in one transaction with its
 * endpoint, its key rotated, and removed by disconnecting the endpoint while
 * the widget row stays so its page can still say what it was
 * (docs/plans/2026-10-16-website-chat/api.md → Admin routes, Removal).
 */

type Actor = { organizationId: string; actorUserId: string }

const recordChange = (
  tx: Prisma.TransactionClient,
  input: Actor & { endpointId: string; detail: Prisma.InputJsonObject },
) => tx.commsActivity.create({ data: {
  organizationId: input.organizationId,
  endpointId: input.endpointId,
  actorUserId: input.actorUserId,
  kind: 'website_chat_changed',
  detail: input.detail,
} })

/**
 * The `web` endpoint and its widget, in the selected team, with schema
 * defaults, the creator as its manager and as the person a visitor's email is
 * written to the CRM as. A new widget loads nowhere until a domain is allowed.
 */
export const createWebsiteChat = async (
  prisma: PrismaClient,
  input: Actor & { teamId: string; chat: WebsiteChatCreateInput },
): Promise<{ endpointId: string }> => prisma.$transaction(async (tx) => {
  const key = newWebsiteChatKey()
  const endpoint = await tx.commsEndpoint.create({ data: {
    organizationId: input.organizationId,
    teamId: input.teamId,
    provider: 'web',
    externalAccountId: key,
    label: input.chat.label,
    address: input.chat.domain ?? '',
    // There is nothing to connect: the channel answers from creation, and
    // nothing ever syncs it.
    status: 'active',
    syncHealthCode: 'healthy',
    grants: { create: {
      userId: input.actorUserId, role: 'manager', grantedByUserId: input.actorUserId,
    } },
  } })
  await tx.commsWebsiteChatWidget.create({ data: {
    endpointId: endpoint.id,
    organizationId: input.organizationId,
    teamId: input.teamId,
    key,
    appearance: WebsiteChatAppearanceSchema.parse({}),
    intake: WebsiteChatIntakeSchema.parse({}),
    limits: WebsiteChatLimitsSchema.parse({ allowedDomains: input.chat.domain ? [input.chat.domain] : [] }),
    crmIdentityUserId: input.actorUserId,
    welcomePublisherUserId: input.actorUserId,
  } })
  await recordChange(tx, { ...input, endpointId: endpoint.id, detail: { created: true } })
  return { endpointId: endpoint.id }
})

const lockLiveWidget = async (tx: Prisma.TransactionClient, endpointId: string) => {
  await lockWebsiteChatEndpoint(tx, endpointId)
  const endpoint = await tx.commsEndpoint.findUnique({
    where: { id: endpointId }, select: { provider: true, status: true, roomChannelId: true, websiteChat: true },
  })
  if (!endpoint?.websiteChat || endpoint.provider !== 'web') throw websiteChatNotFound()
  return { endpoint, widget: endpoint.websiteChat }
}

/**
 * A new key on the widget and its endpoint. Pages still carrying the old one
 * stop loading the chat; a run that read the old boundaries cannot send under
 * the new ones.
 */
export const rotateWebsiteChatKey = async (
  prisma: PrismaClient,
  input: Actor & { endpointId: string },
): Promise<{ key: string; revision: number }> => prisma.$transaction(async (tx) => {
  const { endpoint, widget } = await lockLiveWidget(tx, input.endpointId)
  if (endpoint.status === 'disconnected') throw websiteChatRemoved()
  const key = newWebsiteChatKey()
  const updated = await tx.commsWebsiteChatWidget.update({
    where: { endpointId: input.endpointId },
    data: { key, revision: widget.revision + 1 },
    select: { key: true, revision: true },
  })
  await tx.commsEndpoint.update({ where: { id: input.endpointId }, data: { externalAccountId: key } })
  await advanceCommsEndpointFences(tx, input.endpointId)
  await recordChange(tx, { ...input, detail: { changed: ['key'] } })
  return updated
})

/**
 * The manager makes themselves the person visitors are written to the CRM as,
 * which is the one way out of a CRM identity problem
 * (docs/standards/capability-health-alerts.md): the problem is cleared and the
 * revision advanced, so an open page adopts the change. Captures already
 * refused stay as they are; their visitors are linked from Customer details.
 */
export const takeOverWebsiteChatCrmIdentity = async (
  prisma: PrismaClient,
  input: Actor & { endpointId: string },
): Promise<void> => prisma.$transaction(async (tx) => {
  const { endpoint, widget } = await lockLiveWidget(tx, input.endpointId)
  if (endpoint.status === 'disconnected') throw websiteChatRemoved()
  await tx.commsWebsiteChatWidget.update({
    where: { endpointId: input.endpointId },
    data: {
      crmIdentityUserId: input.actorUserId,
      crmIdentityProblem: null,
      crmIdentityProblemAt: null,
      revision: widget.revision + 1,
    },
  })
  await recordChange(tx, { ...input, detail: { changed: ['crmIdentity'] } })
})

/**
 * Removes the chat from every website: the endpoint is disconnected, its
 * agents leave with it, and its conversations stay in the Inbox. Removing a
 * removed chat changes nothing.
 */
export const removeWebsiteChat = async (
  prisma: PrismaClient,
  input: Actor & { endpointId: string },
): Promise<{ removed: true }> => prisma.$transaction(async (tx) => {
  const { endpoint } = await lockLiveWidget(tx, input.endpointId)
  if (endpoint.status === 'disconnected') return { removed: true as const }
  await tx.commsEndpoint.update({ where: { id: input.endpointId }, data: { status: 'disconnected' } })
  await removeCommsEndpointAgents(tx, { endpointId: input.endpointId, roomChannelId: endpoint.roomChannelId })
  await advanceCommsEndpointFences(tx, input.endpointId)
  await tx.commsActivity.create({ data: {
    organizationId: input.organizationId,
    endpointId: input.endpointId,
    actorUserId: input.actorUserId,
    kind: 'endpoint_disconnected',
    detail: { provider: 'web' },
  } })
  return { removed: true as const }
})
