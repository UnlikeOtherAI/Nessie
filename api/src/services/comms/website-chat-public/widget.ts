import type { PrismaClient } from '@prisma/client'
import {
  WebsiteChatAppearanceSchema,
  WebsiteChatIntakeSchema,
  WebsiteChatLimitsSchema,
  type WebsiteChatAppearance,
  type WebsiteChatIntake,
  type WebsiteChatLimits,
} from '@nessie/schemas'

/*
 * The widget a public call names by its key, and the three facts the public
 * side writes back about where it loads: the first allowed load (the moment
 * a website chat becomes a Clients channel), the latest one, and the latest
 * refused one. Each is one conditional statement, so N replicas answering
 * the same page at once write it once.
 */

/** What the snippet carries: `wc_` and url-safe characters. Anything else is not looked up. */
const KEY = /^[A-Za-z0-9_-]{1,128}$/

const SEEN_EVERY_MS = 60_000
const REFUSED_EVERY_MS = 60 * 60_000

export type PublicWidget = {
  endpointId: string
  organizationId: string
  teamId: string
  displayName: string
  key: string
  welcomeRevision: number
  welcomePublisherUserId: string | null
  welcomePublisherUoaIdentity?: unknown
  appearance: WebsiteChatAppearance
  intake: WebsiteChatIntake
  limits: WebsiteChatLimits
  firstSeenAt: Date | null
}

/** The widget behind a live `web` endpoint; null for an unknown key and for a removed channel. */
export const loadPublicWidget = async (prisma: PrismaClient, key: string): Promise<PublicWidget | null> => {
  if (!KEY.test(key)) return null
  const row = await prisma.commsWebsiteChatWidget.findUnique({
    where: { key },
    select: {
      endpointId: true, organizationId: true, teamId: true, key: true,
      appearance: true, intake: true, limits: true, firstSeenAt: true,
      welcomeRevision: true, welcomePublisherUserId: true, welcomePublisherUoaIdentity: true,
      endpoint: { select: { provider: true, status: true, organizationId: true, teamId: true, label: true } },
    },
  })
  if (!row || row.endpoint.provider !== 'web' || row.endpoint.status !== 'active'
    || row.endpoint.organizationId !== row.organizationId || row.endpoint.teamId !== row.teamId) return null
  return {
    endpointId: row.endpointId,
    organizationId: row.organizationId,
    teamId: row.teamId,
    displayName: row.endpoint.label,
    key: row.key,
    welcomeRevision: row.welcomeRevision,
    welcomePublisherUserId: row.welcomePublisherUserId,
    welcomePublisherUoaIdentity: row.welcomePublisherUoaIdentity,
    appearance: WebsiteChatAppearanceSchema.parse(row.appearance),
    intake: WebsiteChatIntakeSchema.parse(row.intake),
    limits: WebsiteChatLimitsSchema.parse(row.limits),
    firstSeenAt: row.firstSeenAt,
  }
}

/**
 * A load from an origin Allowed websites does not name, so a typo in the list
 * shows itself on the widget's page. At most once an hour per widget: a page
 * that keeps refreshing cannot keep the row hot.
 */
export const stampRefusedOrigin = async (
  prisma: PrismaClient,
  input: { endpointId: string; origin: string; now: Date },
): Promise<void> => {
  await prisma.commsWebsiteChatWidget.updateMany({
    where: {
      endpointId: input.endpointId,
      OR: [{ refusedAt: null }, { refusedAt: { lt: new Date(input.now.getTime() - REFUSED_EVERY_MS) } }],
    },
    data: { refusedOrigin: input.origin, refusedAt: input.now },
  })
}

/**
 * Where the widget was last seen loading, at most once a minute. The first
 * allowed load ever also activates the endpoint — the stamp the Inbox menu
 * and the setup guide read — and records it, in one transaction. Nobody
 * pressed anything, so the activity names no actor: it is the platform's own
 * observation (the `CommsActivity` actor columns are null for exactly that).
 */
export const stampSeen = async (
  prisma: PrismaClient,
  input: { widget: PublicWidget; origin: string; now: Date },
): Promise<void> => {
  const { widget, origin, now } = input
  if (!widget.firstSeenAt) {
    const first = await prisma.$transaction(async (tx) => {
      const claimed = await tx.commsWebsiteChatWidget.updateMany({
        where: { endpointId: widget.endpointId, firstSeenAt: null },
        data: { firstSeenAt: now, lastSeenAt: now, lastSeenOrigin: origin },
      })
      if (claimed.count === 0) return false
      await tx.commsEndpoint.updateMany({
        where: { id: widget.endpointId, senderActivatedAt: null },
        data: { senderActivatedAt: now },
      })
      await tx.commsActivity.create({
        data: {
          organizationId: widget.organizationId,
          endpointId: widget.endpointId,
          kind: 'website_chat_installed',
          detail: { origin },
        },
      })
      return true
    })
    if (first) return
  }
  await prisma.commsWebsiteChatWidget.updateMany({
    where: {
      endpointId: widget.endpointId,
      OR: [{ lastSeenAt: null }, { lastSeenAt: { lt: new Date(now.getTime() - SEEN_EVERY_MS) } }],
    },
    data: { lastSeenAt: now, lastSeenOrigin: origin },
  })
}
