import type { FastifyInstance } from 'fastify'
import { isAdminActor } from '@nessie/schemas'
import { z } from 'zod'

import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import {
  createSiteAgentInstallation, deleteSiteAgentInstallation, findSiteAgentInstallation,
  listSiteAgentInstallations, SiteAgentInstallationError, updateSiteAgentInstallation,
} from '../services/site-agent-installations.js'
import { requireMailMutationRequest } from './connected-mail-route-context.js'
import type { RouteDeps } from './types.js'

import { registerSiteAgentHostAdminRoutes } from './site-agent-host-admin.js'

const Params = z.object({ installationId: z.string().uuid() }).strict()
const Name = z.string().trim().min(2).max(80)
const Origin = z.string().max(255)
const Instructions = z.string().max(20_000)
const Create = z.object({
  id: z.string().uuid(), name: Name, frontendOrigin: Origin,
  instructions: Instructions.optional(), conversationEnabled: z.boolean().optional(),
}).strict()
const Update = z.object({
  name: Name.optional(), frontendOrigin: Origin.optional(), instructions: Instructions.optional(),
  conversationEnabled: z.boolean().optional(),
}).strict().refine((value) => Object.keys(value).length > 0)

/** Registration is admin-only. Consumer access still needs its own exact UOA authority. */
export const registerSiteAgentRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  registerSiteAgentHostAdminRoutes(app, deps)
  const { prisma, requireActorContext, requireUserActor } = deps
  const scriptOrigin = deps.siteAgentFrameOrigin
    ? deps.config.api.publicUrl ? new URL(deps.config.api.publicUrl).origin : deps.siteAgentFrameOrigin
    : null
  const display = <T extends object>(row: T) => ({ ...row,
    ...(scriptOrigin ? { scriptUrl: `${scriptOrigin}/api/site-agent/script.js` } : {}) })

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

  app.get('/api/v1/comms/site-agents', async (request, reply) => {
    const actor = admin(request, reply)
    if (!actor) return reply
    try { return createApiResponse((await listSiteAgentInstallations(prisma, actor)).map(display)) }
    catch (error) { return failed(reply, error) }
  })

  app.post('/api/v1/comms/site-agents', async (request, reply) => {
    const actor = admin(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const input = parseInput(Create, request.body, reply)
    if (!input) return reply
    try {
      const row = await createSiteAgentInstallation(prisma, actor, input, deps.config.mode === 'local')
      return reply.code(201).send(createApiResponse(display(row)))
    }
    catch (error) { return failed(reply, error) }
  })

  app.get('/api/v1/comms/site-agents/:installationId', async (request, reply) => {
    const actor = admin(request, reply)
    if (!actor) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    if (!params) return reply
    try {
      const row = await findSiteAgentInstallation(prisma, actor, params.installationId)
      return row ? createApiResponse(display(row))
        : sendApiError(reply, 404, 'SITE_AGENT_NOT_FOUND', 'Site agent not found')
    } catch (error) { return failed(reply, error) }
  })

  app.patch('/api/v1/comms/site-agents/:installationId', async (request, reply) => {
    const actor = admin(request, reply)
    if (!actor || !requireMailMutationRequest(request, reply, deps)) return reply
    const params = parseInput(Params, request.params, reply, 'params')
    const input = parseInput(Update, request.body, reply)
    if (!params || !input) return reply
    try {
      const row = await updateSiteAgentInstallation(prisma, actor, params.installationId, input,
        deps.config.mode === 'local')
      return createApiResponse(display(row))
    } catch (error) { return failed(reply, error) }
  })

  app.delete('/api/v1/comms/site-agents/:installationId', async (request, reply) => {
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
