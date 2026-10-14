import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import { WsClientMessageSchema, type WsScope } from '@nessie/schemas'
import { buildSnapshotForScopes } from '../services/agents.js'
import type { RouteDeps } from './types.js'
import { revalidateRealtimeActor } from '../services/realtime-actor-admission.js'
import { createEntitlementGate } from '../realtime/delivery-entitlements.js'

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
    const wsConnection = realtimeHub.registerWsConnection({
      organizationId: tenantOrganizationId,
      teamId,
      userId,
      uoaIdentity: actorContext.actionContext.uoaIdentity,
      send: (message) => {
        sendJson(message)
      },
      // Lets a drain close this socket with 1012 ("service restart") — the hub
      // tracks the connection but never sees the socket.
      close: (code, reason) => {
        socket.close(code, reason)
      },
    })
    let currentScopes: WsScope[] = []
    let idleTimer: NodeJS.Timeout
    let admission: Awaited<ReturnType<typeof revalidateRealtimeActor>> | undefined
    const admitMessage = createEntitlementGate(async (_organizationId: string) => {
      admission = await revalidateRealtimeActor(prisma, actorContext)
      if (admission.status !== 'allowed') return false
      actorContext.actor.roles = [admission.role]
      actorContext.actionContext.uoaTeamRoles = admission.teamRoles ?? {}
      return true
    })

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

      if (!await admitMessage(tenantOrganizationId)) {
        sendJson({ type: 'error',
          code: admission?.status === 'unavailable' ? 'UOA_AUTHORIZATION_UNAVAILABLE' : 'UOA_ACCESS_REVOKED',
          message: admission?.status === 'unavailable'
            ? 'Current access could not be checked. Please retry.' : 'Current access no longer permits this stream.' })
        return
      }

      currentScopes = await filterAuthorizedScopes(userId, tenantOrganizationId, nextScopes, teamId)
      realtimeHub.setWsScopes(wsConnection, currentScopes)
      const snapshot = await buildSnapshotForScopes(prisma, currentScopes, {
        visibility: createAgentVisibilityScope(actorContext),
      })

      sendJson({
        type: 'subscribed',
        scopes: currentScopes,
        snapshot,
      })
    })

    socket.on('close', () => {
      clearTimeout(idleTimer)
      realtimeHub.removeWsConnection(wsConnection)
    })
  })
}
