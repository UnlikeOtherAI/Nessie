import assert from 'node:assert/strict'
import test from 'node:test'
import { randomUUID } from 'node:crypto'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { disconnectPrismaClient } from '@nessie/db'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { registerPlatformSkillRoutes } from '../src/routes/platform-skills.js'
import { createServerContext } from '../src/lib/server-context.js'
import { sendApiError } from '../src/lib/api.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
dbTest('platform management denies every draft/history doorway without the live superuser flag', async () => {
  const prisma = new PrismaClient(), operatorId = randomUUID(), otherId = randomUUID()
  const server = createServerContext(), app = Fastify()
  let actor: AuthorizedActionContext | null = {
    actor: { actorId: operatorId, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: randomUUID(), projectId: randomUUID() },
    actionContext: { requestId: 'platform-skills-evaluation' },
  } as AuthorizedActionContext
  registerPlatformSkillRoutes(app, { prisma, requireSuperAdmin: server.requireSuperAdmin,
    requireActorContext: (_request, reply) => {
      if (!actor) sendApiError(reply, 401, 'AUTH_REQUIRED', 'Authentication required')
      return actor
    } })
  app.get('/outside-platform-skills', async () => ({ outside: true }))
  let skillId: string | undefined
  try {
    await prisma.user.createMany({ data: [operatorId, otherId].map((id) => ({
      id, email: `${id}@platform-routes.test`, displayName: id, superAdmin: id === operatorId,
    })) })
    const created = await app.inject({ method: 'POST', url: '/api/platform-skills', payload: {
      slug: `route-${randomUUID()}`, name: 'Guide', description: 'Published product guide', category: 'Browser',
    } })
    assert.equal(created.statusCode, 200, created.body); skillId = created.json().data.id
    const document = await app.inject({ method: 'POST', url: `/api/platform-skills/${skillId}/pages`,
      payload: { kind: 'document', title: 'SKILL.md', body: 'Draft instructions' } })
    assert.equal(document.statusCode, 200, document.body)
    const page = document.json().data
    const root = `/api/platform-skills/${skillId}`, pageUrl = `${root}/pages/${page.id}`
    const doorways = [
      { method: 'GET', url: '/api/platform-skills' }, { method: 'GET', url: root },
      { method: 'GET', url: '/api/platform-skills/categories' },
      { method: 'GET', url: `${root}/pages` }, { method: 'GET', url: pageUrl },
      { method: 'GET', url: `${pageUrl}/versions` },
      { method: 'POST', url: '/api/platform-skills', payload: { slug: 'denied', name: 'No', description: 'No' } },
      { method: 'PATCH', url: root, payload: { revision: 0, name: 'No' } },
      { method: 'POST', url: `${root}/pages`, payload: { kind: 'folder', title: 'No' } },
      { method: 'PATCH', url: pageUrl, payload: { revision: 0, body: 'No' } },
      { method: 'POST', url: `${pageUrl}/restore`, payload: { revision: 0, versionId: page.latestVersion.id } },
      { method: 'POST', url: `${root}/publish`, payload: { revision: 0 } },
      { method: 'POST', url: `${root}/unpublish`, payload: { revision: 0 } },
    ] as const
    for (const role of ['owner', 'admin', 'member']) {
      actor = { ...actor!, actor: { actorId: otherId, actorType: 'user', roles: [role] } }
      for (const request of doorways) assert.equal((await app.inject(request)).statusCode, 403, `${role} ${request.url}`)
    }
    actor = { ...actor!, actor: { actorId: operatorId, actorType: 'agent', roles: ['owner'] } }
    assert.equal((await app.inject({ url: root })).statusCode, 403)
    actor = null
    assert.equal((await app.inject({ url: root })).statusCode, 401)
    assert.equal((await app.inject({ url: '/outside-platform-skills' })).statusCode, 200, 'guard is route-local')
    actor = { actor: { actorId: operatorId, actorType: 'user', roles: ['owner'] },
      tenant: { organizationId: randomUUID(), projectId: randomUUID() },
      actionContext: { requestId: 'operator' } } as AuthorizedActionContext
    assert.equal((await app.inject({ url: `${root}/pages` })).statusCode, 200)
    const categoryPage = await app.inject({ url: '/api/platform-skills/categories?limit=1' })
    assert.equal(categoryPage.statusCode, 200); assert.ok(Array.isArray(categoryPage.json().data))
    const filtered = await app.inject({ url: '/api/platform-skills?category=Browser&limit=50' })
    assert.equal(filtered.statusCode, 200)
    assert.ok(filtered.json().data.every((skill: { category: string }) => skill.category === 'Browser'))
    assert.equal((await app.inject({ url: '/api/platform-skills/categories?limit=51' })).statusCode, 400)
    assert.equal((await app.inject({ method: 'POST', url: `${root}/pages`,
      payload: { kind: 'folder', title: 'folder', body: 'Folder content forbidden' } })).statusCode, 400)
    assert.equal((await app.inject({ method: 'POST', url: `${root}/pages`,
      payload: { kind: 'document', title: '../escape.md', body: 'No' } })).statusCode, 400)
    assert.equal((await app.inject({ method: 'PATCH', url: pageUrl,
      payload: { revision: page.revision, body: '[Escape](../secret.md)' } })).statusCode, 400)
    await prisma.user.update({ where: { id: operatorId }, data: { superAdmin: false } })
    for (const request of doorways) assert.equal((await app.inject(request)).statusCode, 403, `revoked ${request.url}`)
    const retainedPage = await prisma.platformSkillPage.findUniqueOrThrow({ where: { id: page.id }, select: { versions: true } })
    assert.equal(Array.isArray(retainedPage.versions) ? retainedPage.versions.length : 0, 1, 'denied writes append no versions')
  } finally {
    if (skillId) {
      await prisma.catalogCurationAudit.deleteMany({ where: { subjectKind: 'platform_skill', subjectId: skillId } })
      await prisma.platformSkillPage.updateMany({ where: { skillId }, data: { parentPageId: null } })
      await prisma.platformSkill.delete({ where: { id: skillId } })
    }
    await prisma.user.deleteMany({ where: { id: { in: [operatorId, otherId] } } })
    await app.close(); await prisma.$disconnect(); await disconnectPrismaClient()
  }
})
