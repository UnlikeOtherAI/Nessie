import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import { NewsArticleSchema, createApiResponseSchema, type AuthorizedActionContext, type NewsArticle } from '@nessie/schemas'
import { registerPlatformAnnouncementRoutes } from '../src/routes/platform-announcements.js'

/** Local-install functional fixture; HTTP authority is deliberately not under test here. */
export const createPlatformNewsFixture = async (prisma: PrismaClient) => {
  const userId = randomUUID()
  const articleIds = new Set<string>()
  const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: userId, roles: ['member'] },
    tenant: { organizationId: randomUUID(), teamId: randomUUID() }, actionContext: { requestId: randomUUID() } }
  const app = (canPublish: boolean) => {
    const server = Fastify()
    registerPlatformAnnouncementRoutes(server, {
      prisma, requireActorContext: () => actor,
      requireUserActor: (context): context is typeof context & { actor: typeof context.actor & { actorType: 'user' } } =>
        context.actor.actorType === 'user',
      requireSuperAdmin: async (_context, reply) => {
        if (canPublish) return true
        reply.code(403).send()
        return false
      },
    })
    return server
  }
  const reader = app(false)
  const operator = app(true)
  const writeArticle = async (data: { title: string; body: string; published?: boolean }, existing?: NewsArticle) => {
    const response = await operator.inject({ method: existing ? 'PUT' : 'POST',
      url: `/api/platform/announcements/news${existing ? `/${existing.id}` : ''}`,
      payload: { ...data, published: data.published ?? true, imageUrl: null, youtubeUrl: null },
    })
    assert.equal(response.statusCode, existing ? 200 : 201, response.body)
    const article = createApiResponseSchema(NewsArticleSchema).parse(response.json()).data
    articleIds.add(article.id)
    if (data.published !== false) assert.ok(article.publicationVersion && article.publicationVersion > 0)
    return article
  }
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.test`, displayName: 'Local News reader' } })
  return {
    userId, reader, operator, articleIds, writeArticle,
    async close() {
      try { await Promise.all([reader.close(), operator.close()]) }
      finally {
        await prisma.platformNewsArticle.deleteMany({ where: { id: { in: [...articleIds] } } })
        await prisma.user.deleteMany({ where: { id: userId } })
      }
    },
  }
}
