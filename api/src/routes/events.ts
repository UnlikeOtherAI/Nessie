import { captureApiFault } from '../lib/api-faults.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'
import type { WsScope } from '@nessie/schemas'

import { sendApiError } from '../lib/api.js'
import { API_SECURITY_HEADERS } from '../lib/security-headers.js'
import { buildStreamCorsHeaders } from '../lib/server-context.js'
import { markConnected, touch } from '../services/presence.js'
import { resolveUserChannelRealtimeScopes } from '../services/realtime-events.js'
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

  app.get('/api/v1/messaging/events/stream', async (request, reply) => {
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

    if (realtimeHub.canAcceptConnection?.('user', userId) === false) {
      sendApiError(reply, 429, 'REALTIME_CONNECTION_LIMIT', 'Too many concurrent live event streams')
      return reply
    }

    // Presence is the heartbeat alone — the stream's close handler writes
    // nothing, because a row this process stops touching goes offline by
    // itself and a hard kill would never have run the handler (audit 2.4).
    await markConnected(prisma, userId, organizationId)

    reply.hijack()
    reply.raw.writeHead(200, {
      ...API_SECURITY_HEADERS,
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

    const keepAlive = setInterval(() => {
      reply.raw.write(': keepalive\n\n')
      void touch(prisma, userId).catch((err: unknown) => {
        captureApiFault(err, 'sse', 'presence_touch_failed', request)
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
          sessionId: actorContext.actionContext.sessionId ?? undefined,
          uoaIdentity: actorContext.actionContext.uoaIdentity,
          userId,
        },
        reply.raw,
        lastEventId,
      )
      if (socketClosed) {
        realtimeHub.removeSseConnection(streamConnection)
      }
    } catch (err) {
      captureApiFault(err, 'sse', 'user_stream_setup_failed', request)
      clearInterval(keepAlive)
      reply.raw.end()
      request.log.error({ err }, 'user_sse_setup_failed')
      return reply
    }

    return reply
  })
}
