import { Prisma } from '@prisma/client'
import type { FastifyInstance } from 'fastify'
import {
  DocumentStructureError, PlatformSkillError, createPlatformSkill, createPlatformSkillPage, getPlatformSkill,
  getPlatformSkillPage, listPlatformSkillCategories, listPlatformSkillPages,
  listPlatformSkillVersions, listPlatformSkills,
  publishPlatformSkill, restorePlatformSkillVersion, unpublishPlatformSkill,
  updatePlatformSkill, updatePlatformSkillPage,
  createPlatformSkillCategory, updatePlatformSkillCategory, getPlatformSkillReview, checkPlatformSkill,
} from '@nessie/knowledge'
import {
  CreatePlatformSkillPageSchema, CreatePlatformSkillSchema, PlatformSkillIdParamsSchema,
  PlatformSkillListQuerySchema, PlatformSkillPageParamsSchema, PublishPlatformSkillSchema,
  RestorePlatformSkillVersionSchema, UpdatePlatformSkillPageSchema, UpdatePlatformSkillSchema,
  PlatformSkillVersionListQuerySchema, PlatformSkillManagementListQuerySchema, PlatformSkillCategoryListQuerySchema,
  CreatePlatformSkillCategorySchema, UpdatePlatformSkillCategorySchema,
} from '@nessie/schemas'
import { z } from 'zod'
import { CatalogContentReviewError } from '@nessie/runtime'
import { createApiResponse, parseInput, sendApiError } from '../lib/api.js'
import type { RouteDeps } from './types.js'

type PlatformSkillRouteDeps = Pick<RouteDeps, 'prisma' | 'requireActorContext' | 'requireSuperAdmin'>

/** Entire management tree, including drafts/history, is installation-superuser-only. */
export const registerPlatformSkillRoutes = (app: FastifyInstance, deps: PlatformSkillRouteDeps): void => {
  void app.register(async (app) => {
    app.addHook('preHandler', async (request, reply) => {
      const actor = deps.requireActorContext(request, reply)
      if (!actor) return reply
      if (!await deps.requireSuperAdmin(actor, reply)) return reply
    })
  const actorId = (request: Parameters<typeof deps.requireActorContext>[0],
    reply: Parameters<typeof deps.requireActorContext>[1]): string | null => {
    const actor = deps.requireActorContext(request, reply)
    return actor?.actor.actorType === 'user' ? actor.actor.actorId : null
  }
  const attempt = async (reply: Parameters<typeof deps.requireActorContext>[1], operation: () => Promise<unknown>) => {
    try { return createApiResponse(await operation()) } catch (error) {
      if (error instanceof DocumentStructureError) return sendApiError(reply, 400, 'VALIDATION_ERROR', error.message)
      if (error instanceof PlatformSkillError || error instanceof CatalogContentReviewError) {
        return sendApiError(reply, error.status, 'PLATFORM_SKILL_ERROR', error.message)
      }
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        return sendApiError(reply, 409, 'CONFLICT', 'This skill slug or document path already exists')
      }
      throw error
    }
  }
  app.get('/api/v1/agents/platform-skills', async (request, reply) => {
    const query = parseInput(PlatformSkillManagementListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const result = await listPlatformSkills(deps.prisma, query)
    return createApiResponse(result.data, result.meta)
  })
  app.post('/api/v1/agents/platform-skills', async (request, reply) => {
    const body = parseInput(CreatePlatformSkillSchema, request.body, reply)
    const author = actorId(request, reply)
    if (!body || !author) return reply
    return attempt(reply, () => createPlatformSkill(deps.prisma, author, body))
  })
  app.get('/api/v1/agents/platform-skills/categories', async (request, reply) => {
    const query = parseInput(PlatformSkillCategoryListQuerySchema, request.query, reply, 'query')
    if (!query) return reply
    const result = await listPlatformSkillCategories(deps.prisma, query)
    return createApiResponse(result.data, result.meta)
  })
  app.post('/api/v1/agents/platform-skills/categories', async (request, reply) => {
    const body = parseInput(CreatePlatformSkillCategorySchema, request.body, reply)
    const author = actorId(request, reply)
    if (!body || !author) return reply
    return attempt(reply, () => createPlatformSkillCategory(deps.prisma, author, body))
  })
  app.patch('/api/v1/agents/platform-skills/categories/:categoryId', async (request, reply) => {
    const params = parseInput(z.object({ categoryId: z.string().uuid() }), request.params, reply, 'params')
    const body = parseInput(UpdatePlatformSkillCategorySchema, request.body, reply)
    const author = actorId(request, reply)
    if (!body || !author || !params) return reply
    return attempt(reply, () => updatePlatformSkillCategory(deps.prisma, author, params.categoryId, body))
  })
  app.get('/api/v1/agents/platform-skills/:skillId/check', async (request, reply) => {
    const params = parseInput(PlatformSkillIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    return attempt(reply, () => getPlatformSkillReview(deps.prisma, params.skillId))
  })
  app.post('/api/v1/agents/platform-skills/:skillId/check', async (request, reply) => {
    const params = parseInput(PlatformSkillIdParamsSchema, request.params, reply, 'params')
    const body = parseInput(PublishPlatformSkillSchema, request.body, reply)
    const actor = deps.requireActorContext(request, reply)
    if (!params || !body || !actor) return reply
    return attempt(reply, () => checkPlatformSkill(deps.prisma, actor, params.skillId, body.revision))
  })
  app.get('/api/v1/agents/platform-skills/:skillId', async (request, reply) => {
    const params = parseInput(PlatformSkillIdParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    return attempt(reply, () => getPlatformSkill(deps.prisma, params.skillId))
  })
  app.patch('/api/v1/agents/platform-skills/:skillId', async (request, reply) => {
    const params = parseInput(PlatformSkillIdParamsSchema, request.params, reply, 'params')
    const body = parseInput(UpdatePlatformSkillSchema, request.body, reply)
    const author = actorId(request, reply)
    if (!params || !body || !author) return reply
    return attempt(reply, () => updatePlatformSkill(deps.prisma, author, params.skillId, body))
  })
  app.get('/api/v1/agents/platform-skills/:skillId/pages', async (request, reply) => {
    const params = parseInput(PlatformSkillIdParamsSchema, request.params, reply, 'params')
    const query = parseInput(PlatformSkillListQuerySchema, request.query, reply, 'query')
    if (!params || !query) return reply
    try {
      const result = await listPlatformSkillPages(deps.prisma, params.skillId, query)
      return createApiResponse(result.data, result.meta)
    } catch (error) { return attempt(reply, async () => { throw error }) }
  })
  app.post('/api/v1/agents/platform-skills/:skillId/pages', async (request, reply) => {
    const params = parseInput(PlatformSkillIdParamsSchema, request.params, reply, 'params')
    const body = parseInput(CreatePlatformSkillPageSchema, request.body, reply)
    const author = actorId(request, reply)
    if (!params || !body || !author) return reply
    return attempt(reply, () => createPlatformSkillPage(deps.prisma, author, params.skillId, body))
  })
  app.get('/api/v1/agents/platform-skills/:skillId/pages/:pageId', async (request, reply) => {
    const params = parseInput(PlatformSkillPageParamsSchema, request.params, reply, 'params')
    if (!params) return reply
    return attempt(reply, () => getPlatformSkillPage(deps.prisma, params.skillId, params.pageId))
  })
  app.patch('/api/v1/agents/platform-skills/:skillId/pages/:pageId', async (request, reply) => {
    const params = parseInput(PlatformSkillPageParamsSchema, request.params, reply, 'params')
    const body = parseInput(UpdatePlatformSkillPageSchema, request.body, reply)
    const author = actorId(request, reply)
    if (!params || !body || !author) return reply
    return attempt(reply, () => updatePlatformSkillPage(deps.prisma, author, params.skillId, params.pageId, body))
  })
  app.get('/api/v1/agents/platform-skills/:skillId/pages/:pageId/versions', async (request, reply) => {
    const params = parseInput(PlatformSkillPageParamsSchema, request.params, reply, 'params')
    const query = parseInput(PlatformSkillVersionListQuerySchema, request.query, reply, 'query')
    if (!params || !query) return reply
    try {
      const result = await listPlatformSkillVersions(deps.prisma, params.skillId, params.pageId, query)
      return createApiResponse(result.data, result.meta)
    } catch (error) { return attempt(reply, async () => { throw error }) }
  })
  app.post('/api/v1/agents/platform-skills/:skillId/pages/:pageId/restore', async (request, reply) => {
    const params = parseInput(PlatformSkillPageParamsSchema, request.params, reply, 'params')
    const body = parseInput(RestorePlatformSkillVersionSchema, request.body, reply)
    const author = actorId(request, reply)
    if (!params || !body || !author) return reply
    return attempt(reply, () => restorePlatformSkillVersion(deps.prisma, author,
      params.skillId, params.pageId, body.versionId, body.revision))
  })
  for (const [action, operation] of [['publish', publishPlatformSkill], ['unpublish',
    unpublishPlatformSkill]] as const) {
    app.post(`/api/v1/agents/platform-skills/:skillId/${action}`, async (request, reply) => {
      const params = parseInput(PlatformSkillIdParamsSchema, request.params, reply, 'params')
      const body = parseInput(PublishPlatformSkillSchema, request.body, reply)
      const author = actorId(request, reply)
      if (!params || !body || !author) return reply
      return attempt(reply, () => operation(deps.prisma, author, params.skillId, body.revision))
    })
  }
  })
}
