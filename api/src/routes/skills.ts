import type { FastifyInstance, FastifyReply } from 'fastify'
import { BUILTIN_TOOL_IDS } from '@nessie/runtime'
import {
  AgentSkillToggleSchema,
  SkillCreateInputSchema,
  SkillImportInputSchema,
  SkillPickerUpdateSchema,
  SkillUpdateInputSchema,
  type AuthorizedActionContext,
} from '@nessie/schemas'
import {
  AgentEditAuthorityError,
  archiveSkill,
  createSkill,
  exportSkill,
  getSkillDetail,
  importSkill,
  listAgentSkills,
  listSkills,
  setAgentSkill,
  setAgentSkillPicker,
  SkillArtifactError,
  SkillServiceError,
  updateSkill,
  type SkillActor,
} from '@nessie/team-admin'
import { z } from 'zod'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

const SkillIdParamsSchema = z.object({ skillId: z.string().uuid() })
const AgentIdParamsSchema = z.object({ agentId: z.string().uuid() })
const AgentSkillParamsSchema = z.object({
  agentId: z.string().uuid(),
  skillId: z.string().uuid(),
})
const ListSkillsQuerySchema = z.object({
  includeArchived: z.enum(['true', 'false']).optional(),
  source: z.enum(['curated', 'custom', 'all']).optional(),
})

const loadActorRole = async (
  deps: RouteDeps,
  actorContext: AuthorizedActionContext,
): Promise<'owner' | 'admin' | 'member'> => {
  const member = await deps.prisma.organizationMember.findFirst({
    select: { role: true },
    where: {
      deactivatedAt: null,
      organizationId: actorContext.tenant.organizationId,
      userId: actorContext.actor.actorId,
    },
  })
  if (member?.role === 'owner' || member?.role === 'admin') return member.role
  return 'member'
}

const toSkillActor = async (
  deps: RouteDeps,
  actorContext: AuthorizedActionContext,
): Promise<SkillActor> => {
  const role = await loadActorRole(deps, actorContext)
  return {
    actorId: actorContext.actor.actorId,
    actorType: 'user',
    isOrgAdmin: role === 'owner' || role === 'admin',
    organizationId: actorContext.tenant.organizationId,
    userRole: role,
  }
}

const handleSkillError = (reply: FastifyReply, error: unknown): FastifyReply => {
  if (error instanceof SkillServiceError) {
    return sendApiError(reply, error.status, `SKILL_${error.code}`, error.message)
  }
  if (error instanceof SkillArtifactError) {
    return sendApiError(reply, 400, error.code, error.message)
  }
  if (error instanceof AgentEditAuthorityError) {
    return sendApiError(reply, 403, error.code, error.message)
  }
  throw error
}

export const registerSkillRoutes = (
  app: FastifyInstance,
  deps: RouteDeps,
): void => {
  app.get('/api/skills', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const query = parseInput(ListSkillsQuerySchema, request.query ?? {}, reply, 'query')
    if (!query) return reply
    const skills = await listSkills(deps.prisma, {
      includeArchived: query.includeArchived === 'true',
      kind: query.source ?? 'all',
      organizationId: actorContext.tenant.organizationId,
    })
    return createApiResponse(skills)
  })

  app.post('/api/skills', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(SkillCreateInputSchema, request.body, reply)
    if (!body) return reply
    try {
      const actor = await toSkillActor(deps, actorContext)
      const created = await createSkill(deps.prisma, actor, SkillCreateInputSchema.parse(body))
      return reply.code(201).send(createApiResponse(created))
    } catch (error) {
      return handleSkillError(reply, error)
    }
  })

  app.post('/api/skills/import', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const body = parseInput(SkillImportInputSchema, request.body, reply)
    if (!body) return reply
    try {
      const actor = await toSkillActor(deps, actorContext)
      const imported = await importSkill(deps.prisma, actor, body, BUILTIN_TOOL_IDS)
      return reply.code(201).send(createApiResponse(imported))
    } catch (error) {
      return handleSkillError(reply, error)
    }
  })

  app.get('/api/skills/:skillId', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(SkillIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const actor = await toSkillActor(deps, actorContext)
      const detail = await getSkillDetail(deps.prisma, {
        actor,
        organizationId: actorContext.tenant.organizationId,
        skillId: params.skillId,
      })
      return createApiResponse(detail)
    } catch (error) {
      return handleSkillError(reply, error)
    }
  })

  app.patch('/api/skills/:skillId', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(SkillIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(SkillUpdateInputSchema, request.body, reply)
    if (!body) return reply
    try {
      const actor = await toSkillActor(deps, actorContext)
      const updated = await updateSkill(deps.prisma, actor, params.skillId, SkillUpdateInputSchema.parse(body))
      return createApiResponse(updated)
    } catch (error) {
      return handleSkillError(reply, error)
    }
  })

  app.delete('/api/skills/:skillId', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(SkillIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const actor = await toSkillActor(deps, actorContext)
      const archived = await archiveSkill(deps.prisma, actor, params.skillId)
      return createApiResponse(archived)
    } catch (error) {
      return handleSkillError(reply, error)
    }
  })

  app.get('/api/skills/:skillId/export', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(SkillIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    try {
      const exported = await exportSkill(deps.prisma, {
        organizationId: actorContext.tenant.organizationId,
        skillId: params.skillId,
      })
      return createApiResponse(exported)
    } catch (error) {
      return handleSkillError(reply, error)
    }
  })

  app.get('/api/agents/:agentId/skills', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(AgentIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    if (!(await deps.isAgentAccessibleToActor(actorContext, params.agentId))) {
      return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    }
    try {
      const result = await listAgentSkills(deps.prisma, {
        agentId: params.agentId,
        organizationId: actorContext.tenant.organizationId,
      })
      return createApiResponse(result)
    } catch (error) {
      return handleSkillError(reply, error)
    }
  })

  app.put('/api/agents/:agentId/skills/:skillId', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(AgentSkillParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(AgentSkillToggleSchema, request.body, reply)
    if (!body) return reply
    if (!(await deps.isAgentAccessibleToActor(actorContext, params.agentId))) {
      return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    }
    try {
      const updated = await setAgentSkill(deps.prisma, {
        actor: {
          organizationId: actorContext.tenant.organizationId,
          ...(actorContext.actionContext.uoaIdentity
            ? { uoaIdentity: actorContext.actionContext.uoaIdentity }
            : {}),
          userId: actorContext.actor.actorId,
        },
        actorId: actorContext.actor.actorId,
        actorType: 'user',
        agentId: params.agentId,
        enabled: body.enabled,
        organizationId: actorContext.tenant.organizationId,
        skillId: params.skillId,
      })
      return createApiResponse(updated)
    } catch (error) {
      return handleSkillError(reply, error)
    }
  })

  app.patch('/api/agents/:agentId/skill-picker', async (request, reply) => {
    const actorContext = deps.requireActorContext(request, reply)
    if (!actorContext) return reply
    const params = parseInput(AgentIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    const body = parseInput(SkillPickerUpdateSchema, request.body, reply)
    if (!body) return reply
    if (!(await deps.isAgentAccessibleToActor(actorContext, params.agentId))) {
      return sendApiError(reply, 404, 'AGENT_NOT_FOUND', 'Agent not found')
    }
    try {
      const updated = await setAgentSkillPicker(deps.prisma, {
        actor: {
          organizationId: actorContext.tenant.organizationId,
          ...(actorContext.actionContext.uoaIdentity
            ? { uoaIdentity: actorContext.actionContext.uoaIdentity }
            : {}),
          userId: actorContext.actor.actorId,
        },
        actorId: actorContext.actor.actorId,
        actorKind: 'person',
        agentId: params.agentId,
        cause: 'asked',
        enabled: body.enabled,
        organizationId: actorContext.tenant.organizationId,
        reason: body.reason,
      })
      return createApiResponse(updated)
    } catch (error) {
      return handleSkillError(reply, error)
    }
  })
}
