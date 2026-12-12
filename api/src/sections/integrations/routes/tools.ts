import type { FastifyInstance } from 'fastify'

import { CreateToolRegistryEntryBodySchema, ToolDescriptorSchema, ToolRegistryEntrySchema } from '../contracts/tools.js'
import { createApiResponse, parseInput, sendApiError } from '../../../platform/http.js'
import {
  listAvailableTools,
  listToolRegistryEntries,
  registerToolRegistryEntry,
  TOOL_REGISTRY_ERROR_CODES,
  ToolRegistryError,
} from '../services/tools.js'
import type { IntegrationsSectionDeps } from '../deps.js'

export const registerToolRoutes = (
  app: FastifyInstance,
  deps: Pick<IntegrationsSectionDeps, 'prisma' | 'requireActorContext' | 'requireOwner'>,
): void => {
  const { prisma, requireActorContext, requireOwner } = deps

  app.get('/tools', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    const tools = await listAvailableTools(prisma, actorContext.tenant.organizationId)
    return createApiResponse(ToolDescriptorSchema.array().parse(tools))
  })

  app.get('/tools/registry', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOwner(actorContext, reply)) {
      return reply
    }

    const entries = await listToolRegistryEntries(prisma, actorContext.tenant.organizationId)
    return createApiResponse(ToolRegistryEntrySchema.array().parse(entries))
  })

  app.post('/tools/registry', async (request, reply) => {
    const actorContext = requireActorContext(request, reply)
    if (!actorContext) {
      return reply
    }

    if (!requireOwner(actorContext, reply)) {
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
