import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { selectedTeamIdOf } from '@nessie/db'

import { GlobalAgentHomeResponseSchema } from '../contracts/agents.js'
import { createApiResponse, sendApiError } from '../lib/api.js'
import { openGlobalAgentHome } from '../services/global-agent-home.js'
import { openBoardProjectManager } from '../services/board-project-manager.js'
import { createBoardRouteGate } from './board-route-gate.js'
import type { RouteDeps } from './types.js'

/**
 * Global agents — the app-provided tier — have one route home of their own, as
 * the Personal Assistant does. Keeping it separate from the PA's file is the
 * point: the PA is an organisation singleton with presence routes, a global
 * agent is a blueprint addressed by slug, and a shared file would invite the
 * two lifecycles to borrow each other's rules.
 */
export const registerGlobalAgentRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  const gate = createBoardRouteGate(deps)

  app.post('/api/v1/messaging/projects/:projectId/boards/:boardId/project-manager', async (request, reply) => {
    const loaded = await gate.loadBoard(request, reply, { modify: true })
    if (!loaded) return reply
    const home = await openBoardProjectManager(prisma, {
      actorContext: loaded.actorContext, boardId: loaded.board.id, projectId: loaded.project.id,
    })
    return reply.code(200).send(createApiResponse(GlobalAgentHomeResponseSchema.parse(home)))
  })

  /**
   * Open this person's home DM with a global agent — the doorway behind
   * Create -> Agent on every client. It ensures before it answers, so the chat
   * is reachable even where the best-effort login bootstrap did not run, and
   * every surface (web, desktop, phone) gets there through this one call rather
   * than each reimplementing a lookup with a fallback.
   */
  app.post('/api/v1/messaging/global-agents/:slug/home', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext || !requireUserActor(actorContext, reply)) return reply

    const { slug } = routeParams(request.params, 'slug')
    const home = await openGlobalAgentHome(prisma, {
      organizationId: actorContext.tenant.organizationId,
      slug,
      teamId: selectedTeamIdOf(actorContext.tenant),
      userId: actorContext.actor.actorId,
    })
    if (!home) {
      sendApiError(reply, 404, 'GLOBAL_AGENT_NOT_FOUND', 'Unknown global agent')
      return reply
    }

    return reply.code(200).send(createApiResponse(GlobalAgentHomeResponseSchema.parse(home)))
  })
}
