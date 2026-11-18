import type { FastifyInstance, FastifyReply } from 'fastify'
import { z } from 'zod'
import {
  AddSubAgentTemplateBodySchema, AgentSpecialistCandidatesSchema, AgentSpecialistGraphSchema,
  SubAgentTemplateAddedSchema, SubAgentTemplatesSchema, UpsertAgentSpecialistBodySchema,
} from '@nessie/schemas'
import {
  AgentSpecialistError, SpecialistAuthorityUnavailableError, addSubAgentTemplate,
  ledgerAgentModelCatalogRequestHeaders, listAgentSpecialistCandidates, listSubAgentTemplates,
  loadAgentSpecialistGraph, removeAgentSpecialist, upsertAgentSpecialist,
} from '@nessie/team-admin'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import { enterKnowledgeInferenceActorContext } from '../services/knowledge-inference-origin.js'
import { sendAgentManagementError, sendProtectedPolicyError } from './agent-route-errors.js'
import { createKnowledgeAccess } from './knowledge-base-access.js'
import type { RouteDeps } from './types.js'

const RootParams = z.object({ agentId: z.string().uuid() }).strict()
const EdgeParams = RootParams.extend({ specialistId: z.string().uuid() })
const TemplateParams = RootParams.extend({ key: z.string().min(1).max(80) })
const GraphQuery = z.object({
  revision: z.string().uuid().optional(), rootRunId: z.string().uuid().optional(),
}).strict()
const sendSpecialistError = (reply: FastifyReply, error: unknown) => {
  if (!(error instanceof AgentSpecialistError) && !(error instanceof SpecialistAuthorityUnavailableError)) throw error
  return sendApiError(reply, error.statusCode, error.code, error.message)
}

export const registerAgentSpecialistRoutes = (app: FastifyInstance, deps: RouteDeps): void => {
  const actor = (request: Parameters<RouteDeps['requireActorContext']>[0], reply: FastifyReply) => {
    const context = deps.requireActorContext(request, reply)
    return context && deps.requireUserActor(context, reply) ? context : null
  }
  app.get('/api/agents/:agentId/specialists', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(RootParams, request.params, reply, 'params')
    const query = parseInput(GraphQuery, request.query, reply, 'query')
    if (!params || !query) return reply
    try {
      const graph = await loadAgentSpecialistGraph(deps.prisma, context, params.agentId, query)
      return createApiResponse(AgentSpecialistGraphSchema.parse(graph))
    } catch (error) { return sendSpecialistError(reply, error) }
  })
  app.get('/api/agents/:agentId/specialists/candidates', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(RootParams, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(AgentSpecialistCandidatesSchema.parse(
        await listAgentSpecialistCandidates(deps.prisma, context, params.agentId),
      ))
    } catch (error) { return sendSpecialistError(reply, error) }
  })
  // The ready-made sub-agents this agent can be given, and which it already has.
  app.get('/api/agents/:agentId/specialists/templates', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(RootParams, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(SubAgentTemplatesSchema.parse(
        await listSubAgentTemplates(deps.prisma, context, params.agentId),
      ))
    } catch (error) { return sendSpecialistError(reply, error) }
  })
  // Makes the sub-agent and connects it: the one function the Designer's and the agent's own tools call.
  app.post('/api/agents/:agentId/specialists/templates/:key', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(TemplateParams, request.params, reply, 'params')
    const body = parseInput(AddSubAgentTemplateBodySchema, request.body ?? {}, reply)
    if (!params || !body) return reply
    try {
      // The instruction documents that follow attribute their inference to
      // this person, as `POST /api/agents` arranges.
      enterKnowledgeInferenceActorContext(context)
      const added = await addSubAgentTemplate(deps.prisma, {
        avatarGeneration: {
          config: deps.config.model,
          ledgerIdentity: deps.ledgerIdentity,
          onFailure: (error) => request.log.warn({ err: error }, 'sub-agent avatar generation failed'),
        },
        files: deps.fileService,
        knowledge: createKnowledgeAccess(deps).provider,
        models: {
          config: deps.config.model,
          ...(process.env.LEDGER_PUBLIC_URL ? { ledgerPublicUrl: process.env.LEDGER_PUBLIC_URL } : {}),
          requestHeaders: () => ledgerAgentModelCatalogRequestHeaders({
            actorContext: context, ledgerIdentity: deps.ledgerIdentity,
          }),
        },
      }, context, params.agentId, params.key, body)
      return reply.code(added.created ? 201 : 200).send(createApiResponse(SubAgentTemplateAddedSchema.parse(added)))
    } catch (error) {
      if (sendProtectedPolicyError(reply, error)) return reply
      if (sendAgentManagementError(reply, error)) return reply
      return sendSpecialistError(reply, error)
    }
  })
  app.put('/api/agents/:agentId/specialists/:specialistId', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(EdgeParams, request.params, reply, 'params')
    const body = parseInput(UpsertAgentSpecialistBodySchema, request.body, reply)
    if (!params || !body) return reply
    try {
      return createApiResponse(AgentSpecialistGraphSchema.parse(
        await upsertAgentSpecialist(deps.prisma, context, params.agentId, params.specialistId, body),
      ))
    } catch (error) { return sendSpecialistError(reply, error) }
  })
  app.delete('/api/agents/:agentId/specialists/:specialistId', async (request, reply) => {
    const context = actor(request, reply)
    if (!context) return reply
    const params = parseInput(EdgeParams, request.params, reply, 'params')
    if (!params) return reply
    try {
      return createApiResponse(AgentSpecialistGraphSchema.parse(
        await removeAgentSpecialist(deps.prisma, context, params.agentId, params.specialistId),
      ))
    } catch (error) { return sendSpecialistError(reply, error) }
  })
}
