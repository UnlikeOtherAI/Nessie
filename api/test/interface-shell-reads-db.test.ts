import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import Fastify from 'fastify'
import { AGENT_DESIGNER_BLUEPRINT, ensureGlobalAgentBootstrap, findEntitledAgent,
  listAgentDirectory, readAgentRecordForActor } from '@nessie/team-admin'
import { AgentDirectoryRecordSchema, AgentRecordFieldsSchema, NewsArticleSchema, NewsAttentionSchema,
  createApiResponseSchema, type AuthorizedActionContext, type NewsArticle } from '@nessie/schemas'
import { registerAgentIndexRoutes } from '../src/routes/agent-index.js'
import { readNewsAttention, readNewsPage } from '../src/services/platform-news.js'
import { createPlatformNewsFixture } from './platform-news-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const versionOf = (article: NewsArticle): number => {
  assert.ok(article.publicationVersion && article.publicationVersion > 0)
  return article.publicationVersion
}

dbTest('News pages and personal read markers preserve the instance-wide archive alongside other publications', async () => {
  const prisma = new PrismaClient()
  const fixtures: Awaited<ReturnType<typeof createPlatformNewsFixture>>[] = []
  try {
    const fixture = await createPlatformNewsFixture(prisma)
    fixtures.push(fixture)
    const otherPublisher = await createPlatformNewsFixture(prisma)
    fixtures.push(otherPublisher)
    // Use the actual publication route/sequence, never invented versions or a reset sequence.
    const older = await otherPublisher.writeArticle({ title: 'Earlier independent publication', body: 'Earlier body' })
    const articles: NewsArticle[] = []
    for (let index = 0; index < 29; index += 1) {
      articles.push(await fixture.writeArticle({ title: `Reader publication ${index}`,
        body: `OWN_NEWS_BODY_${index} ` + 'Article content. '.repeat(100) }))
    }
    const draft = await fixture.writeArticle({ title: 'Unpublished draft', body: 'DRAFT_NEWS_BODY', published: false })
    const newer = await otherPublisher.writeArticle({ title: 'Later independent publication', body: 'Later body' })
    assert.ok(versionOf(newer) > versionOf(articles.at(-1)!))
    assert.ok(versionOf(articles[0]!) > versionOf(older))

    await prisma.$transaction(async (tx) => {
      // This exhaustive metadata oracle and every service read see the same real PG snapshot.
      // Foreign suites may publish/delete concurrently; no global size/newest/empty assumption is made.
      const reference = await tx.platformNewsArticle.findMany({
        where: { publicationVersion: { not: null } }, orderBy: { publicationVersion: 'desc' },
        select: { id: true, title: true, publicationVersion: true },
      })
      assert.ok(reference.some((row) => row.id === older.id))
      assert.ok(reference.some((row) => row.id === newer.id))
      assert.ok(!reference.some((row) => row.id === draft.id))
      const arrived = await otherPublisher.writeArticle({ title: 'Arrived during snapshot', body: 'Concurrent body' })
      assert.ok(!reference.some((row) => row.id === arrived.id))
      const attention = await readNewsAttention(tx, fixture.userId)
      assert.deepEqual(attention, { newest: reference[0], unreadCount: reference.length, notificationsMuted: false })
      assert.ok(!JSON.stringify(attention).includes('OWN_NEWS_BODY'))

      const first = await readNewsPage(tx, { limit: 25 })
      assert.deepEqual(first.data.map((row) => row.id), reference.slice(0, 25).map((row) => row.id))
      assert.equal(first.meta.prevCursor, null)
      assert.ok(first.meta.nextCursor)
      const second = await readNewsPage(tx, { limit: 25, cursor: first.meta.nextCursor! })
      assert.deepEqual(second.data.map((row) => row.id), reference.slice(25, 50).map((row) => row.id))
      const previous = await readNewsPage(tx, { limit: 25, cursor: second.meta.prevCursor!, direction: 'backward' })
      assert.deepEqual(previous.data.map((row) => row.id), first.data.map((row) => row.id))
      const capped = await readNewsPage(tx, { limit: 1000 })
      assert.ok(capped.data.length <= 100)
      assert.deepEqual(capped.data.map((row) => row.id), reference.slice(0, 100).map((row) => row.id))

      // Traverse until this fixture's publications are reached, even with foreign rows interleaved.
      let cursor = String(versionOf(articles.at(-1)!) + 1)
      const expected = reference.filter((row) => row.publicationVersion! < Number(cursor))
      const seen = new Set<string>()
      let offset = 0
      while (!articles.every((article) => seen.has(article.id))) {
        const page = await readNewsPage(tx, { limit: 25, cursor })
        assert.ok(page.data.length > 0, 'owned publications must remain reachable')
        assert.deepEqual(page.data.map((row) => row.id), expected.slice(offset, offset + 25).map((row) => row.id))
        for (const row of page.data) {
          assert.ok(!seen.has(row.id)); seen.add(row.id)
          const own = articles.find((article) => article.id === row.id)
          if (own) assert.equal(row.body, own.body)
        }
        offset += page.data.length
        if (articles.every((article) => seen.has(article.id))) break
        assert.ok(page.meta.nextCursor)
        cursor = page.meta.nextCursor!
      }
      // Empty boundaries come from this snapshot's actual extrema, never the fixture's presumed extrema.
      const beyondEnd = await readNewsPage(tx, { limit: 25, cursor: String(reference.at(-1)!.publicationVersion) })
      const beforeStart = await readNewsPage(tx, {
        limit: 25, cursor: String(reference[0]!.publicationVersion), direction: 'backward',
      })
      const empty = { data: [], meta: { hasMore: false, nextCursor: null, prevCursor: null } }
      assert.deepEqual(beyondEnd, empty)
      assert.deepEqual(beforeStart, empty)
    }, { isolationLevel: 'RepeatableRead', timeout: 60_000 })

    const { reader } = fixture
    const summary = await reader.inject({ url: '/api/news/attention' })
    assert.equal(summary.statusCode, 200)
    createApiResponseSchema(NewsAttentionSchema).parse(summary.json())
    assert.ok(!summary.body.includes('OWN_NEWS_BODY'))
    assert.equal((await reader.inject({ url: '/api/news/archive?limit=101' })).statusCode, 400)
    assert.equal((await reader.inject({ url: '/api/news/archive?cursor=not-a-cursor' })).statusCode, 400)
    assert.equal((await reader.inject({ url: `/api/news/${draft.id}/image` })).statusCode, 404)
    assert.equal((await reader.inject({ url: '/api/platform/announcements' })).statusCode, 403)

    const visibleVersion = versionOf(articles.at(-1)!)
    const mark = async (throughVersion: number) => {
      const response = await reader.inject({ method: 'POST', url: '/api/news/read', payload: { throughVersion } })
      assert.equal(response.statusCode, 200)
      assert.equal(response.json().data.readThrough, throughVersion)
    }
    await mark(visibleVersion)
    await mark(versionOf(articles[0]!))
    const state = () => prisma.platformNewsReadState.findUniqueOrThrow({ where: { userId: fixture.userId } })
    assert.equal((await state()).lastSeenPublicationVersion, visibleVersion, 'read markers cannot move backwards')
    assert.equal(await prisma.platformNewsReadState.findUnique({ where: { userId: otherPublisher.userId } }), null)
    const mute = await reader.inject({ method: 'PATCH', url: '/api/news/preferences',
      payload: { notificationsMuted: true } })
    assert.equal(mute.statusCode, 200)
    assert.equal((await state()).notificationsMuted, true)

    const published = await fixture.writeArticle({ title: draft.title, body: 'New publication body' }, draft)
    assert.ok(versionOf(published) > visibleVersion)
    await mark(visibleVersion)
    assert.equal((await state()).lastSeenPublicationVersion, visibleVersion,
      'a publication arriving after the visible page remains unread')
    const edited = await fixture.writeArticle({ title: draft.title, body: 'Edited same publication' }, published)
    assert.equal(versionOf(edited), versionOf(published), 'editing a published body must not republish it')
    const page = await reader.inject({ url: `/api/news/archive?limit=25&cursor=${versionOf(edited) + 1}` })
    assert.equal(page.statusCode, 200)
    const archive = createApiResponseSchema(NewsArticleSchema.array()).parse(page.json())
    assert.ok(archive.data.length <= 25)
    assert.equal(archive.data.find((row) => row.id === edited.id)?.body, edited.body)
    const reload = await reader.inject({ url: `/api/news/archive?limit=25&cursor=${versionOf(edited) + 1}` })
    assert.equal(reload.json().data.find((row: NewsArticle) => row.id === edited.id)?.body, edited.body)
    const legacy = await reader.inject({ url: '/api/news' })
    assert.equal(legacy.statusCode, 200)
    assert.equal(legacy.json().data.articles.find((row: NewsArticle) => row.id === edited.id)?.body, edited.body)
    await prisma.$transaction(async (tx) => {
      const current = await tx.platformNewsReadState.findUniqueOrThrow({ where: { userId: fixture.userId } })
      const publications = await tx.platformNewsArticle.findMany({
        where: { publicationVersion: { not: null } }, orderBy: { publicationVersion: 'desc' },
        select: { id: true, title: true, publicationVersion: true },
      })
      assert.ok(publications.some((row) => row.id === edited.id
        && row.publicationVersion! > current.lastSeenPublicationVersion))
      assert.deepEqual(await readNewsAttention(tx, fixture.userId), {
        newest: publications[0], notificationsMuted: true,
        unreadCount: publications.filter((row) => row.publicationVersion! > current.lastSeenPublicationVersion).length,
      })
    }, { isolationLevel: 'RepeatableRead' })
  } finally {
    try { await Promise.all(fixtures.map((fixture) => fixture.close())) }
    finally { await prisma.$disconnect() }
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
    await prisma.teamMember.createMany({ data: [userId, otherUserId].flatMap((id) =>
      [teamId, otherTeamId].map((selected) => ({ teamId: selected, userId: id }))) })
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

    const home = await ensureGlobalAgentBootstrap(prisma, { blueprint: AGENT_DESIGNER_BLUEPRINT,
      organizationId, teamId, userId })
    const privateHome = await ensureGlobalAgentBootstrap(prisma, { blueprint: AGENT_DESIGNER_BLUEPRINT,
      organizationId, teamId, userId: otherUserId })
    const siblingHome = await ensureGlobalAgentBootstrap(prisma, { blueprint: AGENT_DESIGNER_BLUEPRINT,
      organizationId, teamId: otherTeamId, userId })
    const publicRoom = await prisma.channel.create({ data: { label: 'Readable placement', slug: 'readable-placement',
      organizationId, teamId, projectId: project.id } })
    const privateRoom = await prisma.channel.create({ data: { label: 'Other private placement',
      slug: 'other-private-placement', organizationId, teamId, projectId: project.id, visibility: 'private' } })
    await prisma.channelMember.create({ data: { channelId: privateRoom.id, userId: otherUserId } })
    await prisma.agentBinding.createMany({ data: [publicRoom, privateRoom].map((channel) => ({
      channelId: channel.id, agentId: home.agentId })) })
    const privateRun = await prisma.run.create({ data: { agentId: home.agentId,
      threadId: privateHome.threadId, status: 'running' } })
    await prisma.toolCall.create({ data: { agentId: home.agentId, runId: privateRun.id,
      toolName: 'PRIVATE_SINGLETON_TOOL', inputSummary: 'Private fixture work', startedAt: new Date() } })
    await prisma.agent.update({ where: { id: home.agentId }, data: { status: 'executing' } })
    const fields = ['status', 'lastActivityAt', 'updatedAt', 'currentRunId', 'currentToolName', 'currentToolStartedAt']
    for (const includeUnbound of [false, true]) {
      const scope = { ...source, includeUnbound, includeSystemManaged: true }
      const directory = (await listAgentDirectory(prisma, scope)).find((row) => row.id === home.agentId)
      const detail = await findEntitledAgent(prisma, home.agentId, scope)
      assert.ok(directory && detail)
      for (const record of [directory, detail]) {
        assert.deepEqual(new Set(record.channelIds), new Set([home.channelId, publicRoom.id]))
        assert.ok(!record.channelIds.includes(privateHome.channelId))
        assert.ok(!record.channelIds.includes(siblingHome.channelId))
        assert.ok(!record.channelIds.includes(privateRoom.id))
        for (const field of fields) assert.ok(!(field in record), field)
      }
      const canonical = await readAgentRecordForActor(prisma, { agentId: home.agentId,
        isOrganizationAdmin: includeUnbound, organizationId, teamId, userId })
      assert.equal(canonical?.record, null)
      assert.equal(canonical?.config.systemPrompt, detail.systemPrompt)
    }
    const actor: AuthorizedActionContext = { actionContext: { requestId: randomUUID() },
      actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
      tenant: { organizationId, projectId: project.id, teamId } }
    await prisma.organizationMember.update({ where: { organizationId_userId: { organizationId, userId } },
      data: { role: 'owner' } })
    const app = Fastify()
    registerAgentIndexRoutes(app, { prisma, requireActorContext: () => actor,
      requireUserActor: (context): context is AuthorizedActionContext & {
        actor: AuthorizedActionContext['actor'] & { actorType: 'user' }
      } => context.actor.actorType === 'user' })
    try {
      for (const url of ['/api/agents/directory', '/api/agents?listTab=built-in', `/api/agents/${home.agentId}`]) {
        const response = await app.inject({ url })
        assert.equal(response.statusCode, 200, response.body)
        const data = response.json().data
        const record = Array.isArray(data) ? data.find((row) => row.id === home.agentId) : data
        assert.ok(record)
        for (const field of fields) assert.ok(!(field in record), `${url}: ${field}`)
        if (Array.isArray(data)) AgentDirectoryRecordSchema.array().parse(data)
        assert.equal(AgentRecordFieldsSchema.safeParse(record).success, false,
          'the old strict full-record shape cannot safely represent this singleton')
      }
      for (const url of ['/api/agents', '/api/agents?scope=all']) {
        const response = await app.inject({ url })
        assert.equal(response.statusCode, 200, response.body)
        const records = AgentRecordFieldsSchema.array().parse(response.json().data)
        assert.ok(records.some((row) => row.id === own.id && row.status === own.status))
        assert.ok(records.every((row) => !row.systemManaged), 'old bundles never receive invented or private operations')
      }
    } finally { await app.close() }
  } finally {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: { in: [userId, otherUserId] } } })
    await prisma.$disconnect()
  }
})
