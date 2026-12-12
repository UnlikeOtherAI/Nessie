import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import {
  WebsiteChatCreateInputSchema,
  WebsiteChatRemoveInputSchema,
  WebsiteChatWidgetPatchSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { resolvePublicOrigin } from '../lib/public-origin.js'
import { createWebsiteChatAccess, websiteChatRefusal } from '../services/comms/website-chat/access.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import { createKnowledgeAccess } from './knowledge-base-access.js'
import type { RouteDeps } from './types.js'

const ParamsSchema = z.object({ endpointId: z.string().uuid() }).strict()

export const registerCustomerCommsWebsiteChatRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps
  const access = createWebsiteChatAccess({
    prisma, knowledge: createKnowledgeAccess(deps), fileService: deps.fileService,
  })

  const person = (request: FastifyRequest, reply: FastifyReply): AuthorizedActionContext | null => {
    const actor = requireActorContext(request, reply)
    return actor && requireUserActor(actor, reply) ? actor : null
  }

  const refuse = (reply: FastifyReply, error: unknown) => {
    const { status, code, error: message, details } = websiteChatRefusal(error)
    return sendApiError(reply, status, code, message, undefined, details)
  }

  const managed = async (actor: AuthorizedActionContext, request: FastifyRequest, reply: FastifyReply) => {
    const params = parseInput(ParamsSchema, request.params, reply, 'params')
    return params ? access.managed(actor, params.endpointId) : null
  }

  const origin = (request: FastifyRequest) => () => resolvePublicOrigin(request, deps.config)

  app.post('/api/v1/comms/website-chat', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    try {
      const create = access.creator(actor)
      const input = parseInput(WebsiteChatCreateInputSchema, request.body, reply)
      if (!input) return reply
      return createApiResponse(await create(input))
    } catch (error) {
      return refuse(reply, error)
    }
  })

  app.get('/api/v1/comms/website-chat/:endpointId', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor) return reply
    try {
      const chat = await managed(actor, request, reply)
      if (!chat) return reply
      return createApiResponse(await chat.read(origin(request)))
    } catch (error) {
      return refuse(reply, error)
    }
  })

  app.patch('/api/v1/comms/website-chat/:endpointId', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    try {
      const chat = await managed(actor, request, reply)
      if (!chat) return reply
      const patch = parseInput(WebsiteChatWidgetPatchSchema, request.body, reply)
      if (!patch) return reply
      return createApiResponse(await chat.update(patch, origin(request)))
    } catch (error) {
      return refuse(reply, error)
    }
  })

  app.post('/api/v1/comms/website-chat/:endpointId/key', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    try {
      const chat = await managed(actor, request, reply)
      if (!chat) return reply
      return createApiResponse(await chat.rotateKey(origin(request)))
    } catch (error) {
      return refuse(reply, error)
    }
  })

  app.delete('/api/v1/comms/website-chat/:endpointId', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    try {
      const chat = await managed(actor, request, reply)
      if (!chat || !parseInput(WebsiteChatRemoveInputSchema, request.body, reply)) return reply
      return createApiResponse(await chat.remove())
    } catch (error) {
      return refuse(reply, error)
    }
  })

  app.get('/api/v1/comms/website-chat/:endpointId/folder-candidates', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor) return reply
    try {
      const chat = await managed(actor, request, reply)
      if (!chat) return reply
      return createApiResponse(await chat.folderCandidates())
    } catch (error) {
      return refuse(reply, error)
    }
  })

  app.post('/api/v1/comms/website-chat/:endpointId/support', async (request, reply) => {
    const actor = person(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps, { emptyBody: true })) return reply
    try {
      const chat = await managed(actor, request, reply)
      if (!chat) return reply
      return createApiResponse(await chat.enableSupport())
    } catch (error) {
      return refuse(reply, error)
    }
  })
}
