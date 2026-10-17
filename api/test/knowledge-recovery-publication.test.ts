import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient, type Prisma } from '@prisma/client'
import { apiKnowledgeProviderOptions } from '../src/routes/knowledge-provider-options.js'
import { prepareTeamAttentionAudience } from '../src/services/push-attention.js'
import { seedKnowledgeCreation } from './support/knowledge-creation-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

test('the API adapter refuses to publish without its prepared publication authority', async () => {
  const prisma = new PrismaClient()
  const options = apiKnowledgeProviderOptions({
    fileService: { openStream: async () => null } as never,
    prisma,
    sharedModelClient: null,
  })
  assert.ok(options.onPagePublished)
  await assert.rejects(options.onPagePublished({} as Prisma.TransactionClient, {
    actorUserId: null,
    organizationId: randomUUID(),
    pageId: randomUUID(),
    projectId: randomUUID(),
    spaceId: randomUUID(),
    versionId: randomUUID(),
  }), /publication audience was not prepared/)
  await prisma.$disconnect()
})

dbTest('a prepared publication audience is reusable only inside its consuming transaction', async (t) => {
  const f = await seedKnowledgeCreation(t)
  await f.prisma.teamMember.create({ data: { teamId: f.team.id, userId: f.user.id, role: 'member' } })
  const audience = await prepareTeamAttentionAudience(f.prisma, f.actor, { uoaConfigured: false })
  assert.ok(audience)

  const first = await f.prisma.$transaction(async (tx) => {
    const consumed = await audience.consume(tx)
    const reused = await audience.consume(tx)
    assert.deepEqual(reused, consumed)
    return consumed
  })
  assert.deepEqual([...first], [f.user.id])
  await assert.rejects(f.prisma.$transaction((tx) => audience.consume(tx)), /Prepared team roster invalid/)

  const fresh = await prepareTeamAttentionAudience(f.prisma, f.actor, { uoaConfigured: false })
  assert.ok(fresh)
  assert.deepEqual([...(await f.prisma.$transaction((tx) => fresh.consume(tx)))], [f.user.id])
  f.markSuccessful()
})

dbTest('receipt recovery preserves exact publication, provenance and published project-body sharing', async (t) => {
  const publications: Array<{ actorUserId: string | null; versionId: string }> = []
  const f = await seedKnowledgeCreation(t, {
    onPagePublished: async (_tx, event) => { publications.push(event) },
  })
  await f.prisma.project.update({ where: { id: f.project.id }, data: { teamId: f.team.id } })
  await f.prisma.projectMember.create({ data: { projectId: f.project.id, userId: f.user.id } })
  await f.prisma.teamMember.create({ data: { teamId: f.team.id, userId: f.user.id } })
  await f.prisma.knowledgeSpace.update({ where: { id: f.space.id }, data: { visibility: 'project' } })
  const key = randomUUID(), original = { title: 'Reviewed decision', body: '<p>Original words</p>', visibility: 'project' }
  const created = await f.create(key, original)
  assert.equal(created.statusCode, 201, created.body)
  const page = created.json().data
  const publishUrl = `/api/knowledge-base/pages/${page.id}/publish`
  assert.equal((await f.app.inject({ method: 'POST', url: publishUrl, payload: {} })).statusCode, 400,
    'the normal publish menu must still name the exact reviewed version')
  const publish = () => f.app.inject({ method: 'POST', url: publishUrl,
    headers: { 'if-match': String(page.revision) }, payload: { expectedVersionId: page.latestVersion.id } })
  assert.equal((await publish()).statusCode, 200)
  assert.equal((await publish()).statusCode, 200)
  assert.deepEqual(publications.map(({ actorUserId, versionId }) => ({ actorUserId, versionId })),
    [{ actorUserId: f.user.id, versionId: page.latestVersion.id }])
  const receipt = await f.receipt(key)
  assert.equal(receipt.statusCode, 200, receipt.body)
  assert.equal(receipt.json().data.creation.createdVersionId, page.latestVersion.id)
  assert.equal(receipt.json().data.creation.createdRevision, 0)
  assert.equal(receipt.json().data.page.publishedVersionId, page.latestVersion.id)
  const stored = await f.prisma.knowledgePageVersion.findUniqueOrThrow({ where: { id: page.latestVersion.id } })
  assert.equal(stored.authorId, f.user.id)
  assert.equal(stored.authorType, 'user')
  assert.equal(stored.body, original.body)
  const releaseUrl = `/api/knowledge-base/pages/${page.id}/project-body-disclosure`
  const review = await f.app.inject({ method: 'GET', url: releaseUrl })
  assert.equal(review.statusCode, 200, review.body)
  const { versionId, projectId, contentHash, basisHash } = review.json().data
  const shared = await f.app.inject({ method: 'POST', url: releaseUrl,
    payload: { versionId, projectId, contentHash, basisHash } })
  assert.equal(shared.statusCode, 201, shared.body)
  const grant = await f.prisma.disclosureGrant.findUniqueOrThrow({ where: { id: shared.json().data.id } })
  assert.equal(grant.knowledgeVersionId, page.latestVersion.id)
  assert.equal(grant.grantedByUserId, f.user.id)
  assert.equal(grant.contentHash, contentHash)
  assert.equal(grant.basisHash, basisHash)
  const replay = await f.create(key, original)
  assert.equal(replay.statusCode, 201, replay.body)
  assert.equal(replay.json().data.id, page.id)
  assert.equal(await f.prisma.knowledgePageVersion.count({ where: { pageId: page.id } }), 1)
  assert.equal(publications.length, 1)
  f.markSuccessful()
})
