import { randomUUID } from 'node:crypto'
import { ensureProjectDocumentsSpace } from '../../../../../packages/knowledge/src/provisioning.ts'
import { reviewProjectBodyDisclosure, shareProjectBodyDisclosure } from '../../../../../packages/knowledge/src/project-body-disclosure.ts'
import { seedDefaultPolicies } from '../../../../../api/src/services/policy-seed.ts'
import { createDisclosureFixtureScope, seed } from '../../../../../api/test/disclosure-read-fixtures.ts'

/** Local-install fixture; every durable row belongs to the returned owner. */
export const seedDocumentsBrowser = async prisma => {
  const scope = createDisclosureFixtureScope(prisma)
  try {
    const s = await seed(prisma, randomUUID(), scope)
    await prisma.project.update({ where: { id: s.projectId }, data: { teamId: s.teamId, name: 'PERF04 project' } })
    await prisma.team.update({ where: { id: s.teamId }, data: { name: 'PERF04 selected team' } })
    await prisma.$transaction(tx => seedDefaultPolicies(tx, s.organizationId, s.insiderId))
    const admin = await prisma.user.create({ data: { id: scope.allocateUserId(),
      email: `${randomUUID()}@example.test`, displayName: 'Documents admin' } })
    await prisma.organizationMember.create({ data: { organizationId: s.organizationId, userId: admin.id, role: 'admin' } })
    for (const userId of [s.insiderId, s.outsiderId, admin.id]) {
      await prisma.teamMember.create({ data: { teamId: s.teamId, userId } })
      await prisma.projectMember.create({ data: { projectId: s.projectId, userId } })
    }
    const { spaceId } = await ensureProjectDocumentsSpace(prisma, {
      organizationId: s.organizationId, projectId: s.projectId, actorId: s.insiderId,
    })
    const page = async (title, options = {}) => prisma.knowledgePage.create({ data: {
      organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId, spaceId,
      createdBy: s.insiderId, title, updatedAt: new Date('2026-10-16T09:00:00Z'), ...options,
    } })
    const version = (pageId, versionNumber, body, basisUserId) => prisma.knowledgePageVersion.create({ data: {
      pageId, versionNumber, body, authorType: 'user', authorId: s.insiderId,
      ...(basisUserId ? { basisScopes: { create: { organizationId: s.organizationId,
        scopeType: 'user', scopeId: basisUserId } } } : {}),
    } })
    const folder = await page('PERF04 working folder', { kind: 'folder', position: 0 })
    const ordinary = await page('Ordinary project note', { parentPageId: folder.id, position: 0 })
    await version(ordinary.id, 1, '<h1>Ordinary project note</h1><p>Opened through the real document reader.</p>')
    for (let index = 0; index < 20; index += 1) {
      const row = await page(`Reference note ${String(index).padStart(2, '0')}`, { position: index + 1 })
      await version(row.id, 1, `<p>Reference note ${index}</p>`)
    }
    const sourceEntitled = await page('Source-entitled note')
    await version(sourceEntitled.id, 1, '<p>Reader owns this source.</p>', s.outsiderId)
    const denied = await page('Denied older-history title')
    await version(denied.id, 1, '<p>Older private source.</p>', s.insiderId)
    await version(denied.id, 2, '<p>Newer unrestricted revision cannot disclose older history.</p>')
    const released = await page('Hidden release draft title')
    const publication = await version(released.id, 1,
      '<p>Reviewed project publication</p><p>Publicly released project text.</p>', s.insiderId)
    await version(released.id, 2, '<p>Hidden later private draft.</p>', s.insiderId)
    await prisma.knowledgePage.update({ where: { id: released.id }, data: {
      status: 'published', publishedVersionId: publication.id } })
    const grantor = { organizationId: s.organizationId, teamId: s.teamId, userId: s.insiderId, pageId: released.id }
    const review = await reviewProjectBodyDisclosure(prisma, grantor)
    await shareProjectBodyDisclosure(prisma, { ...grantor, versionId: review.versionId,
      projectId: review.projectId, contentHash: review.contentHash, basisHash: review.basisHash })
    const privateSpace = await prisma.knowledgeSpace.create({ data: { organizationId: s.organizationId,
      projectId: s.projectId, teamId: s.teamId, name: 'PERF04 private home', visibility: 'private', createdBy: s.insiderId } })
    const shared = await page('Shared private-home note', { spaceId: privateSpace.id })
    await version(shared.id, 1, '<h1>Shared private-home note</h1><p>Exact document share.</p>')
    await prisma.knowledgePageShare.create({ data: { organizationId: s.organizationId, pageId: shared.id,
      spaceId: privateSpace.id, granteeUserId: s.outsiderId, grantedByUserId: s.insiderId, access: 'view' } })
    const foreignProject = await prisma.project.create({ data: { organizationId: s.organizationId, name: 'Independent team' } })
    const foreignTeam = await prisma.team.create({ data: { projectId: foreignProject.id, name: 'Independent team' } })
    await prisma.project.update({ where: { id: foreignProject.id }, data: { teamId: foreignTeam.id } })
    const foreignSpace = await prisma.knowledgeSpace.create({ data: { organizationId: s.organizationId,
      projectId: foreignProject.id, teamId: foreignTeam.id, name: 'Independent documents', createdBy: s.insiderId } })
    const foreign = await page('Independent team hidden title', { projectId: foreignProject.id,
      teamId: foreignTeam.id, spaceId: foreignSpace.id })
    await version(foreign.id, 1, '<p>Independent team text.</p>')
    // Ensure the owning dashboard has a useful current row after its negative candidate.
    await prisma.knowledgePage.update({ where: { id: ordinary.id }, data: { updatedAt: new Date() } })
    await prisma.knowledgePage.update({ where: { id: denied.id }, data: { updatedAt: new Date(Date.now() + 1000) } })
    return { ...s, adminId: admin.id, spaceId, folderId: folder.id, ordinaryId: ordinary.id,
      sourceEntitledId: sourceEntitled.id,
      deniedId: denied.id, releasedId: released.id, sharedId: shared.id, privateSpaceId: privateSpace.id,
      foreignId: foreign.id, foreignProjectId: foreignProject.id, foreignSpaceId: foreignSpace.id,
      cleanup: () => scope.cleanup() }
  } catch (error) {
    try { await scope.cleanup() }
    catch (cleanupError) { throw new AggregateError([error, cleanupError], 'Documents fixture construction and cleanup failed') }
    throw error
  }
}
