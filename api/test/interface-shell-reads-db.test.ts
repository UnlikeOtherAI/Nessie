import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { PrismaClient } from '@prisma/client'
import { listAgentDirectory } from '@nessie/team-admin'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { registerPlatformAnnouncementRoutes } from '../src/routes/platform-announcements.js'
import { readNewsAttention, readNewsPage } from '../src/services/platform-news.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('News attention stays body-free and each bounded owning page carries its displayed articles', async () => {
  const prisma = new PrismaClient({ log: [{ level: 'query', emit: 'event' }] })
  const queries: string[] = []
  let marker: (() => void) | undefined
  prisma.$on('query', (event) => {
    if (event.query.includes('interface_shell_query_marker')) marker?.()
    else queries.push(event.query)
  })
  const drain = async () => {
    const arrived = new Promise<void>((resolve) => { marker = resolve })
    await prisma.$queryRaw`SELECT 1 AS interface_shell_query_marker`
    await arrived
    marker = undefined
  }
  const userId = randomUUID()
  const ids = Array.from({ length: 100 }, () => randomUUID())
  const version = 1_000_000_000 + Math.floor(Math.random() * 100_000_000)
  const at = new Date('2026-10-16T09:00:00Z')
  try {
    await prisma.user.create({ data: { id: userId, email: `${userId}@example.test`, displayName: 'News reader' } })
    await prisma.platformNewsReadState.create({ data: { userId, lastSeenPublicationVersion: version - 1 } })
    await prisma.platformNewsArticle.create({ data: { id: ids[0], title: 'Newest publication',
      body: 'Large publication body. '.repeat(800), publicationVersion: version, publishedAt: at } })
    await drain(); queries.length = 0
    const one = await readNewsAttention(prisma, userId)
    await drain()
    const oneQueries = [...queries]
    await prisma.platformNewsArticle.createMany({ data: ids.slice(1).map((id, index) => ({
      id, title: `Older publication ${index}`, body: 'Large archived body. '.repeat(800),
      publicationVersion: version - index - 1, publishedAt: at,
    })) })
    await drain(); queries.length = 0
    const hundred = await readNewsAttention(prisma, userId)
    await drain()
    assert.deepEqual(hundred, one)
    assert.equal(Buffer.byteLength(JSON.stringify(hundred)), Buffer.byteLength(JSON.stringify(one)))
    assert.equal(queries.length, oneQueries.length)
    assert.ok(queries.every((sql) => !sql.includes('"body"')))
    const seen = new Set<string>()
    let cursor: string | undefined
    do {
      queries.length = 0
      const page = await readNewsPage(prisma, { limit: 25, cursor })
      await drain()
      assert.ok(page.data.length <= 25)
      assert.ok(page.data.every((article) => typeof article.body === 'string'))
      assert.equal(queries.filter((sql) => sql.includes('platform_news_articles')).length, 1)
      for (const article of page.data) {
        assert.ok(!seen.has(article.id)); seen.add(article.id)
      }
      if (!page.meta.hasMore) break
      assert.ok(page.meta.nextCursor)
      cursor = page.meta.nextCursor ?? undefined
    } while (seen.size <= 100)
    assert.ok(ids.every((id) => seen.has(id)))
    const first = await readNewsPage(prisma, { limit: 25 })
    const second = await readNewsPage(prisma, { limit: 25, cursor: first.meta.nextCursor! })
    const previous = await readNewsPage(prisma, { limit: 25, cursor: second.meta.prevCursor!, direction: 'backward' })
    assert.deepEqual(previous.data.map((row) => row.id), first.data.map((row) => row.id))
    assert.equal(first.meta.prevCursor, null)
    const beyondEnd = await readNewsPage(prisma, { limit: 25, cursor: String(version - 100) })
    assert.deepEqual(beyondEnd, { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } })
    const beforeStart = await readNewsPage(prisma, {
      limit: 25, cursor: String(version + 1), direction: 'backward',
    })
    assert.deepEqual(beforeStart, { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } })
    assert.equal((await readNewsPage(prisma, { limit: 1000 })).data.length, 100)

    const app = Fastify()
    const actor: AuthorizedActionContext = { actor: { actorType: 'user', actorId: userId, roles: ['member'] },
      tenant: { organizationId: randomUUID(), teamId: randomUUID() }, actionContext: { requestId: randomUUID() } }
    registerPlatformAnnouncementRoutes(app, {
      prisma, requireActorContext: () => actor,
      requireUserActor: (context): context is typeof context & { actor: typeof context.actor & { actorType: 'user' } } =>
        context.actor.actorType === 'user',
      requireSuperAdmin: async (_context, reply) => { reply.code(403).send(); return false },
    })
    try {
      const summary = await app.inject({ url: '/api/news/attention' })
      assert.equal(summary.statusCode, 200)
      assert.ok(!summary.body.includes('Large publication body'))
      const body = await app.inject({ url: '/api/news/archive?limit=25' })
      assert.equal(body.json().data.length, 25)
      assert.equal(body.json().data[0].body, 'Large publication body. '.repeat(800))
      assert.equal((await app.inject({ url: '/api/news/archive?limit=101' })).statusCode, 400)
      assert.equal((await app.inject({ url: '/api/news/archive?cursor=not-a-cursor' })).statusCode, 400)
      const draft = await prisma.platformNewsArticle.create({ data: { title: 'Draft', body: 'Private draft' } })
      ids.push(draft.id)
      assert.ok(!(await readNewsPage(prisma, { limit: 100 })).data.some((article) => article.id === draft.id))
      assert.equal((await app.inject({ url: `/api/news/${draft.id}/image` })).statusCode, 404)
      assert.equal((await app.inject({ url: '/api/platform/announcements' })).statusCode, 403)
      await app.inject({ method: 'POST', url: '/api/news/read', payload: { throughVersion: version - 1 } })
      assert.equal((await readNewsAttention(prisma, userId)).unreadCount, 1)
      await app.inject({ method: 'POST', url: '/api/news/read', payload: { throughVersion: version } })
      assert.equal((await readNewsAttention(prisma, userId)).unreadCount, 0)
      await app.inject({ method: 'PATCH', url: '/api/news/preferences', payload: { notificationsMuted: true } })
      assert.equal((await readNewsAttention(prisma, userId)).notificationsMuted, true)
      await prisma.platformNewsArticle.update({ where: { id: draft.id }, data: {
        body: 'New publication body', publishedAt: new Date(), publicationVersion: version + 1,
      } })
      await app.inject({ method: 'POST', url: '/api/news/read', payload: { throughVersion: version } })
      assert.equal((await readNewsAttention(prisma, userId)).unreadCount, 1,
        'a publication arriving after the visible page remains unread')
      assert.equal((await app.inject({ url: '/api/news/archive?limit=25' })).json().data[0].body, 'New publication body')
      await prisma.platformNewsArticle.update({ where: { id: draft.id }, data: {
        body: 'Edited same publication',
      } })
      assert.equal((await app.inject({ url: '/api/news/archive?limit=25' })).json().data[0].body, 'Edited same publication')
      assert.equal((await readNewsAttention(prisma, userId)).newest?.publicationVersion, version + 1)
    } finally { await app.close() }
  } finally {
    await prisma.platformNewsArticle.deleteMany({ where: { id: { in: ids } } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  }
})

dbTest('compact agent directory preserves selected-team and private-owner isolation for members and admins', async () => {
  const prisma = new PrismaClient()
  const organizationId = randomUUID()
  const userId = randomUUID()
  const otherUserId = randomUUID()
  const teamId = randomUUID()
  const otherTeamId = randomUUID()
  try {
    await prisma.organization.create({ data: { id: organizationId, name: 'Shell read fixture' } })
    await prisma.user.createMany({ data: [userId, otherUserId].map((id) => ({
      id, displayName: 'Synthetic reader', email: `${id}@example.test`,
    })) })
    await prisma.organizationMember.createMany({ data: [userId, otherUserId].map((id) => ({
      organizationId, userId: id, role: 'member',
    })) })
    const project = await prisma.project.create({ data: { name: 'Selected', organizationId } })
    const otherProject = await prisma.project.create({ data: { name: 'Independent', organizationId } })
    await prisma.team.createMany({ data: [{ id: teamId, name: 'Selected', projectId: project.id },
      { id: otherTeamId, name: 'Independent', projectId: otherProject.id }] })
    await prisma.project.update({ where: { id: project.id }, data: { teamId } })
    await prisma.project.update({ where: { id: otherProject.id }, data: { teamId: otherTeamId } })
    const own = await prisma.agent.create({ data: { name: 'Owned', organizationId, teamId,
      ownerUserId: userId, systemPrompt: 'Long instructions. '.repeat(10000), toolPolicy: { web_search: true } } })
    const sibling = await prisma.agent.create({ data: { name: 'Other team', organizationId, teamId: otherTeamId,
      ownerUserId: userId } })
    const privateAgent = await prisma.agent.create({ data: { name: 'Other person private', organizationId,
      teamId, ownerUserId: otherUserId, visibility: 'private' } })
    const source = { organizationId, teamId, userId, includeUnbound: false }
    for (const includeUnbound of [false, true]) {
      const rows = await listAgentDirectory(prisma, { ...source, includeUnbound })
      assert.ok(rows.some((row) => row.id === own.id))
      assert.ok(!rows.some((row) => row.id === sibling.id || row.id === privateAgent.id))
      assert.ok(rows.every((row) => !('systemPrompt' in row) && !('toolPolicy' in row)))
    }
    const before = JSON.stringify(await listAgentDirectory(prisma, source))
    await prisma.agent.update({ where: { id: own.id }, data: { systemPrompt: 'Short' } })
    // updatedAt is a real identity fact; fix it for an equal-payload comparison.
    await prisma.agent.update({ where: { id: own.id }, data: { updatedAt: own.updatedAt } })
    assert.equal(JSON.stringify(await listAgentDirectory(prisma, source)), before)
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } })
    await prisma.$disconnect()
  }
})
