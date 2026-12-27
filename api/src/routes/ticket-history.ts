import { z } from 'zod'
import { routeParams } from '../lib/request-input.js'
import type { FastifyInstance } from 'fastify'
import { TicketActivityPageSchema, TicketActivityQuerySchema } from '@nessie/schemas'
import { readTicketActivity, TicketHistoryError } from '@nessie/team-admin'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { ticketDisplayViewer } from '../services/ticket-display-viewer.js'
import { createTaskActivityGate } from './task-activity-gate.js'
import type { RouteDeps } from './types.js'

/**
 * A ticket's history (docs/standards/history-reads.md): what changed on it and
 * who changed it, newest first. The same gate the comments and files read
 * through admits the ticket first, and the same function the worker's
 * `ticket_activity` builtin calls reads the journal, so an MCP or agent caller
 * is never answered differently from the browser.
 */
export const registerTicketHistoryRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const gate = createTaskActivityGate(deps)

  app.get('/api/v1/tasks/:taskId/activity', async (request, reply) => {
    const { taskId } = routeParams(request.params, 'taskId')
    const query = parseInput(TicketActivityQuerySchema.extend({ timeline: z.literal('1').optional() }),
      request.query ?? {}, reply, 'query')
    if (!query) return reply
    const access = await gate(request, reply, taskId)
    // A service actor reads no ticket history; the gate admitted a person.
    if (!access || access.actor.userId === null) return reply
    try {
      const { timeline, ...pageQuery } = query
      const page = await readTicketActivity(deps.prisma, access.actor, taskId, pageQuery, {
        timeline: timeline === '1',
        personNames: ticketDisplayViewer(deps.prisma, access.actorContext, deps.personDisplays).personNames,
      })
      return createApiResponse(TicketActivityPageSchema.parse(page))
    } catch (error) {
      if (error instanceof TicketHistoryError && error.code === 'CURSOR_INVALID') {
        return sendApiError(reply, 400, 'CURSOR_INVALID', 'Invalid activity cursor')
      }
      throw error
    }
  })
}
