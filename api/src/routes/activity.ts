import { prepareActorHumanAuthority } from '@nessie/runtime'
import { captureApiFault } from '../lib/api-faults.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import { WsClientMessageSchema, type WsScope } from '@nessie/schemas'
import { RealtimeCapacityError } from '../realtime/hub.js'
import { buildSnapshotForScopes } from '../services/agents.js'
import type { RouteDeps } from './types.js'

const MAX_WS_QUEUED_FRAMES = 16
const MAX_WS_FRAMES_PER_WINDOW = 60
const WS_FRAME_WINDOW_MS = 10_000
const MAX_WS_SCOPES = 250

export const registerActivityRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const {
    prisma,
    realtimeHub,
    filterAuthorizedScopes,
    createAgentVisibilityScope,
  } = deps

  app.get('/api/v1/messaging/activity', { websocket: true, config: { websocketToken: true } }, (socket, request) => {
    const actorContext = request.actorContext
    if (!actorContext) {
      socket.close(4001, 'Authentication required')
      return
    }

    const userId = actorContext.actor.actorId
    const tenantOrganizationId = actorContext.tenant.organizationId
    const teamId = selectedTeamIdOf(actorContext.tenant)
    let wsConnection: ReturnType<typeof realtimeHub.registerWsConnection>
    try {
      wsConnection = realtimeHub.registerWsConnection({
        organizationId: tenantOrganizationId,
        sessionId: actorContext.actionContext.sessionId ?? undefined,
        teamId,
        uoaIdentity: actorContext.actionContext.uoaIdentity,
        userId,
        send: (message) => {
          sendJson(message)
        },
        // Lets a drain close this socket with 1012 ("service restart") — the hub
        // tracks the connection but never sees the socket.
        close: (code, reason) => {
          socket.close(code, reason)
        },
      })
    } catch (error) {
      if (error instanceof RealtimeCapacityError) {
        socket.close(1008, 'Too many concurrent activity streams')
        return
      }
      throw error
    }
    let currentScopes: WsScope[] = []
    let idleTimer: NodeJS.Timeout
    let closed = false
    const frameTimes: number[] = []
    const pendingFrames: Buffer[] = []
    let processingQueue = false

    const resetIdleTimer = () => {
      clearTimeout(idleTimer)
      idleTimer = setTimeout(() => {
        socket.close(4002, 'Idle timeout')
      }, 60000)
    }

    const sendJson = (value: unknown) => {
      socket.send(JSON.stringify(value))
    }

    resetIdleTimer()

    const onMessage = async (rawMessage: Buffer): Promise<void> => {
      if (!await realtimeHub.admitsWsSession(wsConnection)) return
      resetIdleTimer()
      let payload: unknown
      try {
        payload = JSON.parse(rawMessage.toString())
      } catch {
        sendJson({ type: 'error', code: 'INVALID_JSON', message: 'Invalid JSON payload' })
        return
      }

      const parsed = WsClientMessageSchema.safeParse(payload)
      if (!parsed.success) {
        sendJson({ type: 'error', code: 'INVALID_MESSAGE', message: 'Invalid WebSocket message' })
        return
      }

      if (parsed.data.type === 'ping') {
        sendJson({ type: 'pong', ts: new Date().toISOString() })
        return
      }

      if (parsed.data.type === 'unsubscribe') {
        const requested = new Set(parsed.data.scopes.map((scope) => JSON.stringify(scope)))
        currentScopes = currentScopes.filter((scope) => !requested.has(JSON.stringify(scope)))
        realtimeHub.setWsScopes(wsConnection, currentScopes)
        return
      }

      const nextScopes = (
        parsed.data.type === 'set_subscriptions'
          ? parsed.data.scopes
          : [...currentScopes, ...parsed.data.scopes]
      ).slice(0, MAX_WS_SCOPES)

      let reader = actorContext
      if (reader.actionContext.uoaIdentity) {
        const prepared = await prepareActorHumanAuthority(deps.humanAuthority, reader)
        if (!prepared.actorContext) {
          sendJson({ type: 'error', code: prepared.decision.status === 'unavailable'
            ? 'AUTHORITY_UNAVAILABLE' : 'AUTHENTICATION_REQUIRED' })
          return
        }
        reader = prepared.actorContext
      }
      currentScopes = await filterAuthorizedScopes(userId, tenantOrganizationId, nextScopes, teamId, reader)
      realtimeHub.setWsScopes(wsConnection, currentScopes)
      const snapshot = await buildSnapshotForScopes(prisma, currentScopes, {
        visibility: await createAgentVisibilityScope(reader),
      })

      if (!await realtimeHub.admitsWsSession(wsConnection)) return
      sendJson({
        type: 'subscribed',
        scopes: currentScopes,
        snapshot,
      })
    }
    const drainQueue = async (): Promise<void> => {
      processingQueue = true
      try {
        while (!closed && pendingFrames.length > 0) {
          const next = pendingFrames.shift()
          if (!next) break
          await onMessage(next)
        }
      } finally {
        processingQueue = false
      }
    }

    socket.on('message', (rawMessage: Buffer) => {
      const now = Date.now()
      while (frameTimes.length > 0 && now - frameTimes[0]! > WS_FRAME_WINDOW_MS) {
        frameTimes.shift()
      }
      if (frameTimes.length >= MAX_WS_FRAMES_PER_WINDOW || pendingFrames.length >= MAX_WS_QUEUED_FRAMES) {
        sendJson({ type: 'error', code: 'RATE_LIMITED', message: 'Too many WebSocket messages' })
        return
      }
      frameTimes.push(now)
      pendingFrames.push(rawMessage)
      if (!processingQueue) {
        void drainQueue().catch((error: unknown) => {
          captureApiFault(error, 'websocket', 'activity_message_failed', request)
          if (socket.readyState < 2) socket.close(1011, 'Activity stream unavailable')
        })
      }
    })

    socket.on('close', () => {
      closed = true
      pendingFrames.length = 0
      clearTimeout(idleTimer)
      realtimeHub.removeWsConnection(wsConnection)
    })
  })
}
