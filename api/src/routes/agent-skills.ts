import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import {
  authorizeAgentSkillPolicy, getAgentSkillPolicy, saveAgentSkillPolicy, listPlatformSkills,
  readPublishedPlatformSkill, listPlatformSkillCategories, PlatformSkillError,
} from '@nessie/knowledge'
import { AgentSkillPolicyWriteSchema, PlatformSkillCatalogueQuerySchema,
  ReadPlatformSkillSchema, PlatformSkillListQuerySchema } from '@nessie/schemas'
import { AgentEditAuthorityError, CatalogContentReviewError } from '@nessie/runtime'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

type Deps = Pick<RouteDeps, 'prisma' | 'requireActorContext'>
const Params = z.object({ agentId: z.string().uuid() })
const ReaderParams = Params.extend({ skillId: z.string().uuid() })
const ReaderQuery = z.object({ path: z.string().max(500).default('SKILL.md'),
  releaseId: z.string().uuid().optional(), versionId: z.string().uuid().optional(),
  offset: z.coerce.number().int().min(0).default(0),
    limit: z.coerce.number().int().min(1).max(20_000).default(20_000) })

/** Catalogue reads intentionally show all eligible choices. Runtime readers enforce the saved policy separately. */
export const registerAgentSkillRoutes = (app: FastifyInstance, deps: Deps): void => {
  const attempt = async (reply: Parameters<Deps['requireActorContext']>[1], action: () => Promise<unknown>) => {
    try { return await action() } catch (error) {
      if (error instanceof PlatformSkillError || error instanceof CatalogContentReviewError) {
        return sendApiError(reply, error.status, 'AGENT_SKILL_ERROR', error.message)
      }
      if (error instanceof AgentEditAuthorityError) return sendApiError(reply, 403, error.code, error.message)
      throw error
    }
  }
  app.get('/api/v1/agents/:agentId/skills', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply), params = parseInput(Params, request.params, reply, 'params')
    if (!actor || !params) return reply
    return attempt(reply, async () => createApiResponse(await getAgentSkillPolicy(deps.prisma, actor, params.agentId)))
  })
  app.put('/api/v1/agents/:agentId/skills', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply), params = parseInput(Params, request.params, reply, 'params')
    const body = parseInput(AgentSkillPolicyWriteSchema, request.body, reply)
    if (!actor || !params || !body) return reply
    return attempt(reply, async () => createApiResponse(await saveAgentSkillPolicy(deps.prisma, actor,
      params.agentId, body)))
  })
  app.get('/api/v1/agents/:agentId/skills/catalogue', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply), params = parseInput(Params, request.params, reply, 'params')
    const query = parseInput(PlatformSkillCatalogueQuerySchema, request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    return attempt(reply, async () => {
      await authorizeAgentSkillPolicy(deps.prisma, actor, params.agentId)
      const result = await listPlatformSkills(deps.prisma, query, true)
      return createApiResponse(result.data, result.meta)
    })
  })
  app.get('/api/v1/agents/:agentId/skills/categories', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply), params = parseInput(Params, request.params, reply, 'params')
    const query = parseInput(PlatformSkillListQuerySchema, request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    return attempt(reply, async () => {
      await authorizeAgentSkillPolicy(deps.prisma, actor, params.agentId)
      const result = await listPlatformSkillCategories(deps.prisma, query)
      return createApiResponse(result.data, result.meta)
    })
  })
  app.get('/api/v1/agents/:agentId/skills/catalogue/:skillId', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply), params = parseInput(ReaderParams, request.params,
      reply, 'params')
    const query = parseInput(ReaderQuery, request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    const read = parseInput(ReadPlatformSkillSchema, { skillId: params.skillId, ...query }, reply, 'query')
    if (!read) return reply
    return attempt(reply, async () => {
      await authorizeAgentSkillPolicy(deps.prisma, actor, params.agentId)
      return createApiResponse(await readPublishedPlatformSkill(deps.prisma, read))
    })
  })
}
