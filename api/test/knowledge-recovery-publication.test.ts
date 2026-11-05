import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { seedKnowledgeCreation } from './support/knowledge-creation-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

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
  const publish = (revision: number) => f.app.inject({ method: 'POST', url: publishUrl,
    headers: { 'if-match': String(revision) }, payload: { expectedVersionId: page.latestVersion.id } })
  const published = await publish(page.revision)
  assert.equal(published.statusCode, 200, published.body)
  assert.equal(published.json().data.revision, page.revision + 1)
  assert.equal((await publish(page.revision)).statusCode, 409, 'the pre-publication revision is stale')
  assert.equal((await publish(published.json().data.revision)).statusCode, 200)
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
