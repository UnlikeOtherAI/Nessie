import { createHash, randomBytes } from 'node:crypto'

import {
  HomeWidgetFeedBodySchema, type AuthorizedActionContext,
  type HomeWidgetSource, type UoaSessionIdentity,
} from '@nessie/schemas'
import type { HomeWidgetFeed, Prisma, PrismaClient } from '@prisma/client'
import type { z } from 'zod'

import { delegatedPersonContext } from '../delegated-person-context.js'
import { hasActiveUserSession } from '../refresh-session-management.js'
import { readDelegatedCredentialAuthority } from '../uoa-delegated-credential-authority.js'
import { authorizeUoaRequest } from '../uoa-request-authorization.js'

/**
 * The key a phone's Home Screen widgets read with while the app is closed.
 *
 * It is weaker than a session on purpose. It opens one route, and that route
 * runs only the reads the signed-in app stored in this row: whoever holds the
 * key sees what those widgets show and can ask nothing else. Like the voice
 * credential it is a random secret whose digest is a row, so every read asks
 * again whether the sign-in and the person's place in the team still stand.
 */
export const HOME_WIDGET_KEY_PREFIX = 'nhw1_'

/** An app nobody opens stops reading; opening it starts the clock again. */
const FEED_TTL_MS = 60 * 24 * 60 * 60_000

const digestOf = (key: string): string => createHash('sha256').update(key, 'utf8').digest('hex')

type Refusal = { ok: false; code: 'HOME_WIDGET_FEED_ENDED' | 'UOA_AUTHORIZATION_UNAVAILABLE' }
const refusalFor = (status: 'denied' | 'unavailable'): Refusal =>
  ({ ok: false, code: status === 'unavailable' ? 'UOA_AUTHORIZATION_UNAVAILABLE' : 'HOME_WIDGET_FEED_ENDED' })

/** Store what this device's widgets read in the selected team, and give it a new key. */
export const registerHomeWidgetFeed = async (
  prisma: PrismaClient,
  input: {
    userId: string; organizationId: string; teamId: string; projectId: string
    sessionId: string; tokenVersion: number; uoaIdentity?: UoaSessionIdentity | undefined
  } & z.output<typeof HomeWidgetFeedBodySchema>,
  authorize = authorizeUoaRequest,
): Promise<{ ok: true; key: string; expiresAt: Date } | Refusal> => {
  const { installationId, widgets, uoaIdentity, ...person } = input
  const authority = await readDelegatedCredentialAuthority(prisma, { ...person, identity: uoaIdentity }, authorize)
  if (authority.status !== 'allowed') return refusalFor(authority.status)
  const key = `${HOME_WIDGET_KEY_PREFIX}${randomBytes(32).toString('base64url')}`
  const expiresAt = new Date(Math.min(Date.now() + FEED_TTL_MS, authority.expiresAt?.getTime() ?? Infinity))
  const data = {
    ...person, installationId, expiresAt, tokenHash: digestOf(key),
    widgets: widgets as unknown as Prisma.InputJsonValue,
    ...(uoaIdentity ? { uoaIdentity } : {}),
  }
  await prisma.homeWidgetFeed.upsert({
    where: { userId_teamId_installationId: { userId: person.userId, teamId: person.teamId, installationId } },
    create: data, update: data,
  })
  return { ok: true, key, expiresAt }
}

export type HomeWidgetFeedAccess = { ok: true; feed: HomeWidgetFeed; actorContext: AuthorizedActionContext }

export const openHomeWidgetFeed = async (
  prisma: PrismaClient, authorization: string | undefined, authorize = authorizeUoaRequest,
): Promise<HomeWidgetFeedAccess | Refusal> => {
  const key = authorization?.startsWith('Bearer ') ? authorization.slice('Bearer '.length).trim() : ''
  if (!key.startsWith(HOME_WIDGET_KEY_PREFIX)) return refusalFor('denied')
  const feed = await prisma.homeWidgetFeed.findUnique({ where: { tokenHash: digestOf(key) } })
  if (!feed || feed.expiresAt.getTime() <= Date.now()
    || !await hasActiveUserSession(prisma, feed.userId, feed.sessionId)) return refusalFor('denied')
  const authority = await readDelegatedCredentialAuthority(prisma, { ...feed, identity: feed.uoaIdentity }, authorize)
  if (authority.status !== 'allowed') return refusalFor(authority.status)
  await prisma.homeWidgetFeed.updateMany({ where: { id: feed.id }, data: { lastUsedAt: new Date() } })
  return { ok: true, feed, actorContext: delegatedPersonContext(feed, authority) }
}

/** The reads stored for one widget, or null when this device has not sent it. */
export const storedHomeWidgetSources = (feed: HomeWidgetFeed, widgetId: string): HomeWidgetSource[] | null => {
  const widgets = HomeWidgetFeedBodySchema.shape.widgets.safeParse(feed.widgets)
  return widgets.success ? widgets.data.find(widget => widget.id === widgetId)?.data ?? null : null
}

export const endHomeWidgetFeeds = (prisma: PrismaClient, input: {
  userId: string; organizationId: string; installationId: string
}) => prisma.homeWidgetFeed.deleteMany({ where: input })
