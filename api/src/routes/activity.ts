import { prepareActorHumanAuthority } from '@nessie/runtime'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import { WsClientMessageSchema, type WsScope } from '@nessie/schemas'
import { buildSnapshotForScopes } from '../services/agents.js'
import type { RouteDeps } from './types.js'

export const registerActivityRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const {
    prisma,
    realtimeHub,
    filterAuthorizedScopes,
    createAgentVisibilityScope,
  } = deps

  app.get('/api/activity', { websocket: true }, (socket, request) => {
    const actorContext = request.actorContext
    if (!actorContext) {
      socket.close(4001, 'Authentication required')
      return
    }

    const userId = actorContext.actor.actorId
    const tenantOrganizationId = actorContext.tenant.organizationId
    const teamId = selectedTeamIdOf(actorContext.tenant)
    const wsConnectionReady = realtimeHub.registerWsConnection({
      organizationId: tenantOrganizationId,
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
    void wsConnectionReady.catch(() => socket.close(1012, 'Directory initialization interrupted'))
    let currentScopes: WsScope[] = []
    let idleTimer: NodeJS.Timeout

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

    socket.on('message', async (rawMessage: Buffer) => {
      resetIdleTimer()
      let wsConnection
      try {
        wsConnection = await wsConnectionReady
      } catch {
        socket.close(1012, 'Directory initialization interrupted')
        return
      }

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

      const nextScopes =
        parsed.data.type === 'set_subscriptions'
          ? parsed.data.scopes
          : [...currentScopes, ...parsed.data.scopes]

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

      sendJson({
        type: 'subscribed',
        scopes: currentScopes,
        snapshot,
      })
    })

    socket.on('close', () => {
      clearTimeout(idleTimer)
      void wsConnectionReady.then(connection => realtimeHub.removeWsConnection(connection)).catch(() => undefined)
    })
  })
}
