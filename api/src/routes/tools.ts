import type { FastifyInstance } from 'fastify'
import { toolRegistryInstanceVisibilityWhere } from '@nessie/mcp-manage'

import { CreateToolRegistryEntryBodySchema, ToolDescriptorSchema, ToolRegistryEntrySchema } from '../contracts/tools.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { requestMcpAccess } from './mcp/instance-access.js'
import {
  listAvailableTools,
  listToolRegistryEntries,
  registerToolRegistryEntry,
  TOOL_REGISTRY_ERROR_CODES,
  ToolRegistryError,
} from '../services/tools.js'
import type { RouteDeps } from './types.js'

export const registerToolRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const { prisma, requireActorContext, requireOrgAdmin } = deps

  app.get('/api/v1/integrations/tools', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const access = await requestMcpAccess(prisma, actorContext)
    const tools = await listAvailableTools(
      prisma,
      actorContext.tenant.organizationId,
      toolRegistryInstanceVisibilityWhere(access, actorContext.actor.actorId),
    )
    return createApiResponse(ToolDescriptorSchema.array().parse(tools))
  })

  app.get('/api/v1/integrations/tools/registry', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const access = await requestMcpAccess(prisma, actorContext)
    const entries = await listToolRegistryEntries(
      prisma,
      actorContext.tenant.organizationId,
      toolRegistryInstanceVisibilityWhere(access, actorContext.actor.actorId),
    )
    return createApiResponse(ToolRegistryEntrySchema.array().parse(entries))
  })

  app.post('/api/v1/integrations/tools/registry', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOrgAdmin(actorContext, reply)) {
      return reply
    }

    const body = parseInput(CreateToolRegistryEntryBodySchema, request.body, reply)
    if (!body) {
      return reply
    }

    let entry
    try {
      entry = await registerToolRegistryEntry(
        prisma,
        actorContext.tenant.organizationId,
        body,
      )
    }
    catch (error) {
      if (
        error instanceof ToolRegistryError
        && error.code === TOOL_REGISTRY_ERROR_CODES.BUILTIN_TOOL_ID_RESERVED
      ) {
        sendApiError(reply, 409, error.code, error.message)
        return reply
      }
      throw error
    }
    return reply.code(201).send(createApiResponse(ToolRegistryEntrySchema.parse(entry)))
  })
}
