import { HomeWidgetDeleteQuerySchema, HomeWidgetSaveBodySchema } from '@nessie/schemas'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  deleteHomeWidgetDesign, listHomeWidgetDesigns, readHomeWidgetPicture, saveHomeWidgetDesign,
  type HomeWidgetSaveRefusal,
} from '../services/home-widgets/saved-designs.js'
import type { RouteDeps } from './types.js'

/** A picture at its limit, written in base64, beside a design at its own. */
const BODY_LIMIT = 1024 * 1024
const PATH = '/api/v1/integrations/home-widgets/designs'

const REFUSALS: Record<HomeWidgetSaveRefusal, [status: number, message: string]> = {
  PICTURE_REQUIRED: [409, 'Send the picture of this widget too.'],
  PICTURE_INVALID: [400, 'The picture of this widget could not be read.'],
  TOO_MANY_WIDGETS: [409, 'You have as many widgets in this team as fit. Delete one first.'],
  UNREADABLE: [409, 'A newer version of this widget could not be read.'],
}

const WidgetParams = z.object({ widgetId: z.string().uuid() })
const PictureParams = WidgetParams.extend({ pictureId: z.string().uuid() })

/** The widgets a person made on Android, for their other Android phones (docs/standards/home-widgets.md). */
export const registerHomeWidgetDesignRoutes = (
  app: FastifyInstance, { prisma, requireActorContext, requireUserActor }: RouteDeps,
): void => {
  const ownerOf = (request: FastifyRequest, reply: FastifyReply) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return null
    const { organizationId, teamId } = actor.tenant
    if (!teamId) {
      sendApiError(reply, 400, 'TEAM_REQUIRED', 'Select a team first.')
      return null
    }
    reply.header('cache-control', 'private, no-store')
    return { userId: actor.actor.actorId, organizationId, teamId }
  }

  app.get(PATH, async (request, reply) => {
    const owner = ownerOf(request, reply)
    if (!owner) return reply
    return createApiResponse({ widgets: await listHomeWidgetDesigns(prisma, owner) })
  })

  app.get(`${PATH}/:widgetId/pictures/:pictureId`, async (request, reply) => {
    const owner = ownerOf(request, reply)
    if (!owner) return reply
    const params = parseInput(PictureParams, request.params, reply, 'params')
    if (!params) return reply
    const picture = await readHomeWidgetPicture(prisma, owner, params.widgetId, params.pictureId)
    if (!picture) return sendApiError(reply, 404, 'NOT_FOUND', 'This picture is gone.')
    return createApiResponse({ data: picture.toString('base64') })
  })

  app.put(`${PATH}/:widgetId`, { bodyLimit: BODY_LIMIT }, async (request, reply) => {
    const owner = ownerOf(request, reply)
    if (!owner) return reply
    const params = parseInput(WidgetParams, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(HomeWidgetSaveBodySchema, request.body, reply)
    if (!body) return reply
    const answer = await saveHomeWidgetDesign(prisma, owner, params.widgetId, body)
    if (answer.ok) return createApiResponse(answer.result)
    const [status, message] = REFUSALS[answer.code]
    return sendApiError(reply, status, answer.code, message)
  })

  app.delete(`${PATH}/:widgetId`, async (request, reply) => {
    const owner = ownerOf(request, reply)
    if (!owner) return reply
    const params = parseInput(WidgetParams, request.params, reply, 'params')
    if (!params) return reply
    const query = parseInput(HomeWidgetDeleteQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const result = await deleteHomeWidgetDesign(prisma, owner, params.widgetId, query.changedAt)
    return result ? createApiResponse(result) : sendApiError(reply, 409, 'UNREADABLE', REFUSALS.UNREADABLE[1])
  })
}
