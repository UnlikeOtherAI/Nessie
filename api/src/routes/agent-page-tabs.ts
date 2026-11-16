import type { FastifyInstance } from 'fastify'
import { z } from 'zod'
import { AgentDoneTriggerListQuerySchema, AgentTriggerRecordSchema, AgentTriggerActivityRecordSchema,
  AgentDoneTriggerRecordSchema, ClientsEmailTriggerSourceSchema, PlatformSkillCatalogueQuerySchema,
  AgentSpecialistGraphSchema, isAdminActor } from '@nessie/schemas'
import { authorizeAgentSkillPolicy, presentAgentSkillPolicy, listPlatformSkills,
  listPlatformSkillCategories, PlatformSkillError } from '@nessie/knowledge'
import { resolveOriginalActorEntitlements, AgentEditAuthorityError, CatalogContentReviewError } from '@nessie/runtime'
import { listAgentTriggers, readAgentEmailTriggerSources,
  loadAgentSpecialistGraph, AgentSpecialistError, SpecialistAuthorityUnavailableError,
  EmailTriggerSetupError, CommsEndpointAgentError } from '@nessie/team-admin'
import { listAgentTriggerActivity, listDoneAgentTriggerRows } from '../services/trigger-activity.js'
import { readAgentTriggerHolder } from './trigger-reads.js'
import { accountViewer } from './accounts.js'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

const Params = z.object({ agentId: z.string().uuid() })
type Deps = Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'requireUserActor'
  | 'resolveAgentTriggerHolder' | 'uoaAssuranceResolver'>

/** Initial tab reads compose the same operations; individual routes remain refresh owners. */
export const registerAgentPageTabRoutes = (app: FastifyInstance, deps: Deps): void => {
  app.get('/api/agents/:agentId/page/sub-agents', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(Params, request.params, reply, 'params')
    const query = parseInput(z.object({ revision: z.string().uuid().optional(),
      rootRunId: z.string().uuid().optional() }).strict(), request.query, reply, 'query')
    if (!actor || !params || !query || !deps.requireUserActor(actor, reply)) return reply
    try {
      return createApiResponse(AgentSpecialistGraphSchema.parse(
        await loadAgentSpecialistGraph(deps.prisma, actor, params.agentId, query)))
    } catch (error) {
      if (error instanceof AgentSpecialistError || error instanceof SpecialistAuthorityUnavailableError) {
        return sendApiError(reply, error.statusCode, error.code, error.message)
      }
      throw error
    }
  })
  app.get('/api/agents/:agentId/page/skills', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(Params, request.params, reply, 'params')
    const query = parseInput(PlatformSkillCatalogueQuerySchema, request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    try {
      const authority = await authorizeAgentSkillPolicy(deps.prisma, actor, params.agentId)
      if (authority.agent.executionMode === 'external_mcp') {
        return createApiResponse({ policy: await presentAgentSkillPolicy(deps.prisma, params.agentId, authority) })
      }
      const [policy, catalogue] = await Promise.all([
        presentAgentSkillPolicy(deps.prisma, params.agentId, authority),
        listPlatformSkills(deps.prisma, query, true),
      ])
      const categories = []
      let cursor: string | undefined
      do {
        const page = await listPlatformSkillCategories(deps.prisma, { limit: 50, cursor })
        categories.push(...page.data)
        cursor = page.meta.hasMore ? page.meta.nextCursor ?? undefined : undefined
      } while (cursor)
      categories.sort((a, b) => a.position - b.position || a.name.localeCompare(b.name))
      return createApiResponse({ policy, catalogue, categories })
    } catch (error) {
      if (error instanceof PlatformSkillError || error instanceof CatalogContentReviewError) {
        return sendApiError(reply, error.status, 'AGENT_SKILL_ERROR', error.message)
      }
      if (error instanceof AgentEditAuthorityError) return sendApiError(reply, 403, error.code, error.message)
      throw error
    }
  })
  app.get('/api/agents/:agentId/page/triggers', async (request, reply) => {
    const actor = deps.requireActorContext(request, reply)
    const params = parseInput(Params, request.params, reply, 'params')
    const query = parseInput(AgentDoneTriggerListQuerySchema, request.query, reply, 'query')
    if (!actor || !params || !query) return reply
    const live = await resolveOriginalActorEntitlements(deps.prisma, actor)
    const read = await readAgentTriggerHolder(deps, actor, params.agentId, live)
    if (!('holder' in read)) return sendApiError(reply, read.status, read.code, read.message)
    const triggers = AgentTriggerRecordSchema.array().parse(
      await listAgentTriggers(deps.prisma, params.agentId, read.holder, { state: 'live' }))
    const [activity, done] = await Promise.all([
      listAgentTriggerActivity(deps.prisma, params.agentId, read.holder, { state: 'live' },
        triggers.map(row => row.id)),
      listDoneAgentTriggerRows(deps.prisma, params.agentId, read.holder, query),
    ])
    let sources: z.infer<typeof ClientsEmailTriggerSourceSchema>[] = []
    if (isAdminActor(actor) && read.holder.authorUserId === null) {
      if (!deps.requireUserActor(actor, reply)) return reply
      try {
        const viewer = accountViewer(actor, deps)
        const rows = await readAgentEmailTriggerSources(deps.prisma, viewer, params.agentId, actor, live)
        if (!rows) {
          return sendApiError(reply, 404, 'EMAIL_TRIGGER_UNAVAILABLE',
            'This email setup is not available in your selected team.')
        }
        sources = ClientsEmailTriggerSourceSchema.array().parse(rows)
      } catch (error) {
        if (error instanceof EmailTriggerSetupError || error instanceof CommsEndpointAgentError) {
          return sendApiError(reply, error.status, error.code, error.message)
        }
        throw error
      }
    }
    return createApiResponse({ triggers, activity: AgentTriggerActivityRecordSchema.array().parse(activity),
      done: { ...done, data: AgentDoneTriggerRecordSchema.array().parse(done.data) }, sources })
  })
}
