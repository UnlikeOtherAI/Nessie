import { isSelectedTeam, selectedTeamIdOf } from '@nessie/db'
import { LiveProgressDeviceReportSchema, type AuthorizedActionContext } from '@nessie/schemas'
import { isUuid, listLiveProgress, reportLiveProgressDevice, stopLiveProgress,
  type LiveProgressOwner } from '@nessie/team-admin'
import type { FastifyInstance } from 'fastify'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { routeParams } from '../lib/request-input.js'
import type { RouteDeps } from './types.js'

/** The person signed in, in the team they selected. */
const ownerOf = (actorContext: AuthorizedActionContext): LiveProgressOwner | null => {
  const teamId = selectedTeamIdOf(actorContext.tenant)
  return actorContext.actor.actorType === 'user' && isSelectedTeam(teamId)
    ? { organizationId: actorContext.tenant.organizationId, teamId, userId: actorContext.actor.actorId }
    : null
}

/**
 * Live progress on a person's phones (docs/standards/live-progress.md): what
 * is on them now, taking one off, and what the phones themselves report.
 * Starting one is an agent's tool, because a person asks for it in words.
 */
export const registerLiveProgressRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext } = deps

  app.get('/api/v1/messaging/live-progress', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const owner = ownerOf(actorContext)
    return createApiResponse(owner ? await listLiveProgress(prisma, owner) : [])
  })

  app.post('/api/v1/messaging/live-progress/:id/stop', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) return reply
    const { id } = routeParams(request.params, 'id')
    const owner = ownerOf(actorContext)
    if (!owner || !isUuid(id)) {
      return sendApiError(reply, 404, 'LIVE_PROGRESS_NOT_FOUND', 'Live progress not found')
    }
    // One that ended by itself meanwhile is as stopped as the person wants it.
    await stopLiveProgress(prisma, owner, { id })
    return reply.code(204).send()
  })

  // The phone reports from the background, where the app holds no session. The
  // key came in the push and speaks for one progress on one phone, nothing else.
  app.post('/api/v1/messaging/live-progress/devices/report', { config: { public: true } }, async (request, reply) => {
    const report = parseInput(LiveProgressDeviceReportSchema, request.body, reply)
    if (!report) return reply
    if (!await reportLiveProgressDevice(prisma, report)) {
      return sendApiError(reply, 404, 'LIVE_PROGRESS_NOT_FOUND', 'Live progress not found')
    }
    return reply.code(204).send()
  })
}
