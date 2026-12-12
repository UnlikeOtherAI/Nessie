import type { PrismaClient } from '@prisma/client'
import { MetaGraphError } from '@nessie/comms-meta'
import {
  COMMS_META_VERIFY_TOPIC,
  type CommsMetaVerifyJobPayload,
} from '@nessie/schemas'
import { claimCommsEndpointHealth, openCommsMetaPageToken } from '@nessie/team-admin'

import { EPHEMERAL_TOKEN_KIND } from '@nessie/db'
import { enqueueQueueJob } from '../queue.js'
import type { CommsMetaJobDeps } from './comms-meta-webhook.js'

const PAGE_SIZE = 100
const SESSION_RETENTION_MS = 24 * 60 * 60 * 1000

/**
 * One verify job per active Page connection for this 15-minute bucket, and
 * connect sessions deleted a day after they expired. The bucketed idempotency
 * keys are the claim: however many workers run the sweep, each connection is
 * verified once per bucket.
 */
export const sweepCommsMetaConnections = async (
  prisma: PrismaClient,
  bucket: number,
  now = new Date(),
): Promise<number> => {
  let afterId: string | undefined
  let queued = 0
  for (;;) {
    const page = await prisma.commsMetaPageConnection.findMany({
      where: { status: 'active', ...(afterId ? { id: { gt: afterId } } : {}) },
      orderBy: { id: 'asc' },
      take: PAGE_SIZE,
      select: { id: true },
    })
    for (const connection of page) {
      await enqueueQueueJob(prisma, {
        topic: COMMS_META_VERIFY_TOPIC,
        payload: { connectionId: connection.id },
        idempotencyKey: `comms-meta-verify:${connection.id}:${bucket}`,
      })
      queued += 1
    }
    afterId = page.at(-1)?.id
    if (page.length < PAGE_SIZE) break
  }
  await prisma.ephemeralAuthToken.deleteMany({
    where: {
      kind: EPHEMERAL_TOKEN_KIND.COMMS_META_CONNECT_SESSION,
      expiresAt: { lt: new Date(now.getTime() - SESSION_RETENTION_MS) },
    },
  })
  return queued
}

/** The endpoint states a successful verify may clear; reconnecting is the only way out of the rest. */
const RECOVERABLE = new Set(['not_synced', 'temporarily_unavailable'])

/**
 * The Page still answers to its token and this app still receives its
 * webhooks. A Page that lost its subscription is subscribed again, once. A
 * refusal moves every live endpoint of the connection to the state that names
 * its remedy.
 */
export const verifyCommsMetaConnection = async (
  deps: CommsMetaJobDeps,
  payload: CommsMetaVerifyJobPayload,
): Promise<void> => {
  const { client, prisma } = deps
  if (!client) return
  const connection = await prisma.commsMetaPageConnection.findUnique({
    where: { id: payload.connectionId },
    select: {
      id: true, status: true, pageId: true,
      endpoints: {
        where: { status: { not: 'disconnected' } },
        select: { id: true, syncHealthCode: true },
      },
    },
  })
  if (connection?.status !== 'active') return
  const pageToken = await openCommsMetaPageToken(prisma, { connectionId: connection.id }, {
    encryptionSecret: deps.encryptionKeyRing,
  })
  if (!pageToken) return
  try {
    const page = await client.verifyPage({ pageId: connection.pageId, pageToken })
    if (!page.subscribed) await client.subscribePage({ pageId: connection.pageId, pageToken })
    const now = new Date()
    await prisma.commsMetaPageConnection.update({
      where: { id: connection.id },
      data: {
        lastVerifiedAt: now,
        pageName: page.name,
        ...(page.subscribed ? {} : { subscribedAt: now }),
      },
    })
    for (const endpoint of connection.endpoints) {
      if (RECOVERABLE.has(endpoint.syncHealthCode)) {
        await claimCommsEndpointHealth(prisma, { endpointId: endpoint.id, next: 'healthy' })
      }
    }
  } catch (error) {
    if (!(error instanceof MetaGraphError)) throw error
    const next = error.code === 'NEEDS_REAUTHORIZATION'
      ? 'provider_needs_reauthorization' as const : 'temporarily_unavailable' as const
    for (const endpoint of connection.endpoints) {
      await claimCommsEndpointHealth(prisma, { endpointId: endpoint.id, next })
    }
  }
}
