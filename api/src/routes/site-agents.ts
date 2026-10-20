import type { FastifyInstance } from 'fastify'
import { isAdminActor } from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  createSiteAgentInstallation, deleteSiteAgentInstallation, findSiteAgentInstallation,
  listSiteAgentInstallations, SiteAgentInstallationError, updateSiteAgentInstallation,
} from '../services/site-agent-installations.js'
import { requireMailMutationRequest } from './connected-mail.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ installationId: z.string().uuid() }).strict()
const Name = z.string().trim().min(2).max(80)
const Origin = z.string().max(255)
const Instructions = z.string().max(20_000)
const Create = z.object({
  id: z.string().uuid(), name: Name, frontendOrigin: Origin,
  instructions: Instructions.optional(),
}).strict()
const Update = z.object({
  name: Name.optional(), frontendOrigin: Origin.optional(), instructions: Instructions.optional(),
}).strict().refine((value) => Object.keys(value).length > 0)

/** Draft setup is admin-only. No route here grants site execution or paid access. */
export const registerSiteAgentRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireUserActor } = deps

  const admin = (
    request: Parameters<typeof requireActorContext>[0],
    reply: Parameters<typeof requireActorContext>[1],
  ) => {
    const actor = requireActorContext(request, reply)
    if (!actor || !requireUserActor(actor, reply)) return null
    if (!isAdminActor(actor)) {
      sendApiError(reply, 403, 'FORBIDDEN', 'Only an administrator can manage site agents')
      return null
    }
    return actor
  }
  const failed = (reply: Parameters<typeof sendApiError>[0], error: unknown) => {
    if (error instanceof SiteAgentInstallationError) {
      return sendApiError(reply, error.status, error.code, error.message)
    }
    throw error
  }

  app.get('/api/site-agents', async (request, reply) => {
    const actor = admin(request, reply)
    if (!actor) return reply
    try { return createApiResponse(await listSiteAgentInstallations(prisma, actor)) }
    catch (error) { return failed(reply, error) }
  })

  app.post('/api/site-agents', async (request, reply) => {
    const actor = admin(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const input = parseInput(Create, request.body, reply)
    if (!input) return reply
    try { return reply.code(201).send(createApiResponse(await createSiteAgentInstallation(prisma, actor, input))) }
    catch (error) { return failed(reply, error) }
  })

  app.get('/api/site-agents/:installationId', async (request, reply) => {
    const actor = admin(request, reply)
    if (!actor) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return reply
    try {
      const row = await findSiteAgentInstallation(prisma, actor, params.installationId)
      return row ? createApiResponse(row)
        : sendApiError(reply, 404, 'SITE_AGENT_NOT_FOUND', 'Site agent not found')
    } catch (error) { return failed(reply, error) }
  })

  app.patch('/api/site-agents/:installationId', async (request, reply) => {
    const actor = admin(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const input = parseInput(Update, request.body, reply)
    if (!params || !input) return reply
    try {
      return createApiResponse(await updateSiteAgentInstallation(prisma, actor, params.installationId, input))
    } catch (error) { return failed(reply, error) }
  })

  app.delete('/api/site-agents/:installationId', async (request, reply) => {
    const actor = admin(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return reply
    try {
      await deleteSiteAgentInstallation(prisma, actor, params.installationId)
      return reply.code(204).send()
    } catch (error) { return failed(reply, error) }
  })
}
