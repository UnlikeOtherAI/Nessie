import { randomBytes } from 'node:crypto'

import type { Prisma, PrismaClient } from '@prisma/client'
import { knowledgeSpaceInTeamWhere } from '@nessie/db'
import {
  WebsiteChatAppearanceSchema,
  WebsiteChatIntakeSchema,
  WebsiteChatLimitsSchema,
  WebsiteChatWidgetSchema,
  type WebsiteChatWidget,
} from '@nessie/schemas'

/*
 * One website chat as the admin page reads it: the widget row beside its `web`
 * endpoint, with names resolved at read and nothing copied
 * (docs/plans/2026-10-16-website-chat/api.md → Admin routes).
 */

type Reader = PrismaClient | Prisma.TransactionClient

/** The one script every embed loads, under the API's `/api` family the edge always routes. */
export const WEBSITE_CHAT_SCRIPT_PATH = '/api/widget/v1/chat.js'

export const websiteChatScriptUrl = (apiOrigin: string): string => `${apiOrigin}${WEBSITE_CHAT_SCRIPT_PATH}`

/** `wc_` and 24 url-safe characters: 18 random bytes. Public, never a secret; the domain list is the lock. */
export const newWebsiteChatKey = (): string => `wc_${randomBytes(18).toString('base64url')}`

/** Midnight UTC of `now`: the day the widget's automatic replies are counted in. */
export const websiteChatUtcDay = (now: Date): Date =>
  new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()))

/** The widget's stored sections, validated as every write validates them. */
export const parseWebsiteChatSections = (row: { appearance: unknown; intake: unknown; limits: unknown }) => ({
  appearance: WebsiteChatAppearanceSchema.parse(row.appearance),
  intake: WebsiteChatIntakeSchema.parse(row.intake),
  limits: WebsiteChatLimitsSchema.parse(row.limits),
})

/** Takes the endpoint's advisory lock: the order intake, every send and every widget write take. */
export const lockWebsiteChatEndpoint = (tx: Prisma.TransactionClient, endpointId: string) =>
  tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${endpointId}))`

/** A widget's answer folders by name, in its order, without any that is no longer its endpoint team's. */
export const readWebsiteChatAnswerSources = async (
  client: Reader,
  input: { answerSpaceIds: readonly string[]; organizationId: string; teamId: string },
): Promise<{ spaceId: string; name: string }[]> => {
  if (input.answerSpaceIds.length === 0) return []
  const spaces = await client.knowledgeSpace.findMany({
    where: {
      id: { in: [...input.answerSpaceIds] },
      organizationId: input.organizationId,
      deletedAt: null,
      ...knowledgeSpaceInTeamWhere(input.teamId, null),
    },
    select: { id: true, name: true },
  })
  const spaceNames = new Map(spaces.map((space) => [space.id, space.name]))
  return input.answerSpaceIds.flatMap((spaceId) => {
    const name = spaceNames.get(spaceId)
    return name === undefined ? [] : [{ spaceId, name }]
  })
}

/**
 * The widget of a `web` endpoint, or null when the endpoint is not one. Answer
 * sources drop any space that is no longer the endpoint team's; the Support
 * agent shows only while it exists.
 */
export const readWebsiteChatWidget = async (
  client: Reader,
  input: { endpointId: string; scriptUrl: string; now: Date },
): Promise<WebsiteChatWidget | null> => {
  const endpoint = await client.commsEndpoint.findUnique({
    where: { id: input.endpointId },
    select: {
      label: true, provider: true, teamId: true, organizationId: true,
      team: { select: { name: true } },
      websiteChat: true,
    },
  })
  const widget = endpoint?.websiteChat
  if (!endpoint || endpoint.provider !== 'web' || !widget) return null
  const [answerSources, supportAgent, crmUser] = await Promise.all([
    readWebsiteChatAnswerSources(client, { answerSpaceIds: widget.answerSpaceIds,
      organizationId: endpoint.organizationId, teamId: endpoint.teamId }),
    widget.supportAgentId ? client.agent.findFirst({
      where: { id: widget.supportAgentId, organizationId: endpoint.organizationId, deletedAt: null },
      select: { id: true, name: true },
    }) : null,
    widget.crmIdentityUserId ? client.user.findUnique({
      where: { id: widget.crmIdentityUserId }, select: { id: true, displayName: true },
    }) : null,
  ])
  const today = websiteChatUtcDay(input.now)
  return WebsiteChatWidgetSchema.parse({
    endpointId: input.endpointId,
    label: endpoint.label,
    teamName: endpoint.team.name,
    supportAgent: supportAgent ? { agentId: supportAgent.id, name: supportAgent.name } : null,
    crmIdentity: crmUser ? { userId: crmUser.id, name: crmUser.displayName } : null,
    key: widget.key,
    scriptUrl: input.scriptUrl,
    ...parseWebsiteChatSections(widget),
    answerSources,
    seen: {
      lastSeenAt: widget.lastSeenAt?.toISOString() ?? null,
      lastOrigin: widget.lastSeenOrigin,
      refused: widget.refusedOrigin && widget.refusedAt
        ? { origin: widget.refusedOrigin, at: widget.refusedAt.toISOString() }
        : null,
    },
    autoRepliesToday: widget.autoRepliesDay?.getTime() === today.getTime() ? widget.autoRepliesCount : 0,
    revision: widget.revision,
  })
}
