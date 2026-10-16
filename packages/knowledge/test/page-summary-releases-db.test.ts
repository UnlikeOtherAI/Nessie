import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { createNativeKnowledgeProvider } from '../src/native-provider.js'
import { preparePublishedBodyDisclosureRead, reviewProjectBodyDisclosure,
  shareProjectBodyDisclosure } from '../src/project-body-disclosure.js'
import { createDirectoryMeasurement } from './support/directory-measurement.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('released published captions account for exact body rereads and recheck current grantor authority', async t => {
  const meter = createDirectoryMeasurement()
  const { prisma } = meter
  const organizationId = randomUUID()
  const ownerId = randomUUID()
  const readerId = randomUUID()
  t.after(async () => {
    try {
      await prisma.$transaction(async tx => {
        await tx.project.updateMany({ where: { organizationId }, data: { teamId: null } })
        await tx.organization.deleteMany({ where: { id: organizationId } })
        await tx.user.deleteMany({ where: { id: { in: [ownerId, readerId] } } })
      })
    } finally { await meter.disconnect() }
  })
  const organization = await prisma.organization.create({ data: {
    id: organizationId, name: `release-cost-${randomUUID()}` } })
  const owner = await prisma.user.create({ data: { id: ownerId,
    email: `${randomUUID()}@example.test`, displayName: 'Publisher' } })
  const reader = await prisma.user.create({ data: { id: readerId,
    email: `${randomUUID()}@example.test`, displayName: 'Reader' } })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Release project' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Release team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  for (const user of [owner, reader]) {
    await prisma.organizationMember.create({ data: { organizationId: organization.id, userId: user.id } })
    await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id } })
  }
  const grantor = { organizationId: organization.id, teamId: team.id, userId: owner.id }
  const viewer = { kind: 'user' as const, userId: reader.id, teamId: team.id,
    scopes: [{ scopeType: 'project', scopeId: project.id }] }
  const provider = createNativeKnowledgeProvider(prisma)
  for (const exceptions of [1, 4]) {
    const space = await prisma.knowledgeSpace.create({ data: { organizationId: organization.id,
      projectId: project.id, teamId: team.id, name: `Releases ${exceptions}`, createdBy: owner.id } })
    const subjects = []
    for (let index = 0; index < exceptions; index += 1) {
      const body = `<p>Released caption ${index}</p><p>${'safe publication '.repeat(2048)}</p>`
      const page = await prisma.knowledgePage.create({ data: { organizationId: organization.id,
        projectId: project.id, teamId: team.id, spaceId: space.id, title: 'Private draft metadata',
        createdBy: owner.id, summary: 'Private summary', versions: { create: {
          versionNumber: 1, body, authorType: 'user', authorId: owner.id,
          basisScopes: { create: { organizationId: organization.id, scopeType: 'user', scopeId: owner.id } },
        } },
      }, include: { versions: true } })
      const version = page.versions[0]!
      await prisma.knowledgePage.update({ where: { id: page.id }, data: {
        publishedVersionId: version.id, status: 'published' } })
      const review = await reviewProjectBodyDisclosure(prisma, { ...grantor, pageId: page.id })
      const grant = await shareProjectBodyDisclosure(prisma, { ...grantor, pageId: page.id,
        versionId: review.versionId, projectId: review.projectId,
        contentHash: review.contentHash, basisHash: review.basisHash })
      subjects.push({ pageId: page.id, versionId: version.id, grantId: grant.id, body })
    }
    const input = { organizationId: organization.id, spaceId: space.id, disclosureViewer: viewer }
    const read = () => provider.listPageSummaries(input)
    const released = await meter.measure(read)
    assert.equal(released.value.length, exceptions)
    assert.deepEqual(released.value.map(page => page.title).sort(),
      subjects.map((_, index) => `Released caption ${index}`).sort())
    assert.ok(released.value.every(page => page.publishedReadOnly && page.summary === null
      && page.latestVersion?.body === null && page.publishedVersion?.body === null))
    assert.equal(released.measurement.bodyReads.length, exceptions,
      'each caption comes from its one exact canonical live-subject proof')
    assert.equal(released.measurement.operations.filter(operation => operation.model === 'KnowledgePageVersion'
      && operation.operation === 'findMany').length, 1, 'release text must not enter the separate caption batch')
    assert.equal(released.measurement.bodyReads.reduce((sum, row) => sum + row.bytes, 0),
      subjects.reduce((sum, subject) => sum + Buffer.byteLength(subject.body), 0))
    const first = subjects[0]!
    const prepared = await preparePublishedBodyDisclosureRead(prisma, {
      organizationId: organization.id, versionId: first.versionId, viewer })
    assert.deepEqual(await prepared(prisma), { id: first.grantId,
      projectId: project.id, versionId: first.versionId }, 'the existing dispatch receipt gains no body or caption fields')
    const replacement = await prisma.knowledgePageVersion.create({ data: { pageId: first.pageId,
      versionNumber: 2, body: '<p>Unreviewed replacement</p>', authorType: 'user', authorId: owner.id,
      basisScopes: { create: { organizationId: organization.id, scopeType: 'user', scopeId: owner.id } } } })
    await prisma.knowledgePage.update({ where: { id: first.pageId }, data: { publishedVersionId: replacement.id } })
    assert.equal(await prepared(prisma), null, 'a publication change after preparation cannot reuse the old proof')
    await prisma.knowledgePage.update({ where: { id: first.pageId }, data: { publishedVersionId: first.versionId } })
    await prisma.disclosureGrant.update({ where: { id: first.grantId }, data: { revokedAt: new Date() } })
    assert.equal(await prepared(prisma), null, 'revocation after preparation is checked at final dispatch')
    const revoked = await meter.measure(read)
    assert.equal(revoked.value.some(page => page.id === first.pageId), false)
    assert.equal(revoked.measurement.bodyReads.some(row => row.id === first.versionId), false,
      'a revoked release does not qualify for the body batch')
    await prisma.disclosureGrant.update({ where: { id: first.grantId }, data: { revokedAt: null,
      contentHash: '0'.repeat(64) } })
    assert.equal((await read()).some(page => page.id === first.pageId), false, 'changed exact pins cannot release text')
    t.diagnostic(JSON.stringify({ proof: 'real-postgres-canonical-release-cost', n: 1, exceptions,
      queryCount: released.measurement.queries.length, bodyRows: released.measurement.bodyReads.length,
      bodyBytes: released.measurement.bodyReads.reduce((sum, row) => sum + row.bytes, 0),
      operations: released.measurement.operations,
      limitations: 'Local-install grantor authority; no live UOA or historical-product latency claim.' }))
  }
  // An otherwise valid grant cannot outlive its publisher's current source
  // standing. This is a refusal, not a replacement grant or persisted caption.
  await prisma.organizationMember.delete({ where: { organizationId_userId: {
    organizationId: organization.id, userId: owner.id } } })
  const validSpace = await prisma.knowledgeSpace.findFirstOrThrow({ where: { organizationId: organization.id },
    orderBy: { createdAt: 'desc' }, select: { id: true } })
  // The canonical entitlement preparation refuses missing org membership before
  // the document-specific grant boundary. Its existing error family is retained.
  await assert.rejects(() => provider.listPageSummaries({ organizationId: organization.id,
    spaceId: validSpace.id, disclosureViewer: viewer }))
})
