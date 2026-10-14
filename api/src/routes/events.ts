import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import type { WsScope } from '@nessie/schemas'

import { buildStreamCorsHeaders } from '../lib/server-context.js'
import { markConnected, touch } from '../services/presence.js'
import { resolveUserChannelRealtimeScopes } from '../services/realtime-events.js'
import { createRealtimeDeliveryEntitlements } from '../realtime/delivery-entitlements.js'
import type { RouteDeps } from './types.js'

export const registerEventRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const {
    config,
    allowedCorsOrigins,
    prisma,
    realtimeHub,
    requireActorContext,
    requireUserActor,
    buildChannelRealtimeScopes,
    teamHostBaseDomain,
  } = deps

  app.get('/api/events/stream', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }
    if (!requireUserActor(actorContext, reply)) {
      return reply
    }

    const organizationId = actorContext.tenant.organizationId
    const userId = actorContext.actor.actorId
    const scopes = await resolveUserChannelRealtimeScopes(prisma, {
      buildChannelRealtimeScopes,
      organizationId,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId,
    })
    const channelIds = scopes
      .filter(
        (scope): scope is Extract<WsScope, { kind: 'channel' }> =>
          scope.kind === 'channel',
      )
      .map((scope) => scope.channelId)

    // Presence is the heartbeat alone — the stream's close handler writes
    // nothing, because a row this process stops touching goes offline by
    // itself and a hard kill would never have run the handler (audit 2.4).
    await markConnected(prisma, userId, organizationId, selectedTeamIdOf(actorContext.tenant))

    reply.hijack()
    reply.raw.writeHead(200, {
      ...buildStreamCorsHeaders({
        origin: request.headers.origin,
        allowedOrigins: allowedCorsOrigins,
        mode: config.mode,
        teamHostBaseDomain,
      }),
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Content-Type': 'text/event-stream',
    })
    reply.raw.write(': connected\n\n')

    const lastEventIdHeader = request.headers['last-event-id']
    const lastEventId = Array.isArray(lastEventIdHeader)
      ? lastEventIdHeader[0]
      : lastEventIdHeader

    const entitlements = createRealtimeDeliveryEntitlements(prisma)
    const keepAlive = setInterval(() => {
      reply.raw.write(': keepalive\n\n')
      void entitlements.canAccessOrganizationEvent({ organizationId, userId,
        teamId: selectedTeamIdOf(actorContext.tenant),
        uoaIdentity: actorContext.actionContext.uoaIdentity }).then((allowed) =>
        allowed ? touch(prisma, userId, selectedTeamIdOf(actorContext.tenant)) : undefined).catch((err: unknown) => {
        request.log.error({ err }, 'user_presence_touch_failed')
      })
    }, 15000)

    let streamConnection: Awaited<ReturnType<typeof realtimeHub.addSseConnection>> | null = null
    let socketClosed = false
    request.raw.on('close', () => {
      socketClosed = true
      clearInterval(keepAlive)
      if (streamConnection) {
        realtimeHub.removeSseConnection(streamConnection)
      }
      reply.raw.end()
    })

    try {
      streamConnection = await realtimeHub.addSseConnection(
        {
          kind: 'user',
          channelIds,
          organizationId,
          scopes,
          teamId: selectedTeamIdOf(actorContext.tenant),
          userId,
          uoaIdentity: actorContext.actionContext.uoaIdentity,
        },
        reply.raw,
        lastEventId,
      )
      if (socketClosed) {
        realtimeHub.removeSseConnection(streamConnection)
      }
    } catch (err) {
      clearInterval(keepAlive)
      reply.raw.end()
      request.log.error({ err }, 'user_sse_setup_failed')
      return reply
    }

    return reply
  })
}
