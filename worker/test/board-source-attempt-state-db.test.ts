import assert from 'node:assert/strict'
import test from 'node:test'
import { seedBoardSourceAuthority } from '../../packages/team-admin/test/board-source-authority-fixture.js'
import { prepareBoardSourceAuthority } from '../../packages/team-admin/src/board-source-authority.js'
import { consumeBoardSourceResultAuthority } from '../../packages/team-admin/src/board-source-result-authority.js'
import { mutateCurrentBoardSourceEpoch } from '../src/control/board-source-attempt-state.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const sourceFor = (s: Awaited<ReturnType<typeof seedBoardSourceAuthority>>) => s.prisma.boardSource.create({ data: {
  organizationId: s.org.id, projectId: s.project.id, connectionId: s.connection.id, createdByUserId: s.user.id,
  provider: 'linear', name: 'Current source', container: {}, containerKey: 'current' } })

dbTest('late old epoch health and registration cannot overwrite a reconnected healthy source', async t => {
  const s = await seedBoardSourceAuthority()
  t.after(s.cleanup)
  const source = await sourceFor(s)
  const next = await s.addEpoch()
  await s.prisma.boardSourceConnection.update({ where: { id: s.connection.id },
    data: { currentAuthorityEpochId: next.id } })
  let writes = 0
  assert.equal(await mutateCurrentBoardSourceEpoch(s.prisma, source.id, s.epoch.id, async tx => {
    writes++
    await tx.boardSource.update({ where: { id: source.id }, data: { healthState: 'needs_reauthorization' } })
  }), null)
  assert.equal(writes, 0)
  await mutateCurrentBoardSourceEpoch(s.prisma, source.id, next.id, tx => tx.boardSource.update({
    where: { id: source.id }, data: { webhookExternalId: 'current-registration' } }))
  const current = await s.prisma.boardSource.findUniqueOrThrow({ where: { id: source.id } })
  assert.equal(current.healthState, 'active')
  assert.equal(current.webhookExternalId, 'current-registration')
})

dbTest('same-transaction result acceptance refuses revoked original custody and preserves source state', async t => {
  const s = await seedBoardSourceAuthority()
  t.after(s.cleanup)
  const source = await sourceFor(s)
  const authority = await prepareBoardSourceAuthority(s.prisma, s.connection.id, { humanAuthority: s.humanAuthority })
  await s.addProof()
  await s.prisma.uoaAssuranceCredential.update({ where: { id: s.identity.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await assert.rejects(s.prisma.$transaction(async tx => {
    await consumeBoardSourceResultAuthority(tx, { id: source.id, sourceAuthority: authority })
    await tx.boardSource.update({ where: { id: source.id }, data: { webhookExternalId: 'old-registration' } })
  }))
  assert.equal((await s.prisma.boardSource.findUniqueOrThrow({ where: { id: source.id } })).webhookExternalId, null)
})

dbTest('an in-flight source attempt cannot undo an explicit pause', async t => {
  const s = await seedBoardSourceAuthority()
  t.after(s.cleanup)
  const source = await sourceFor(s)
  await s.prisma.boardSource.update({ where: { id: source.id }, data: { healthState: 'paused' } })
  assert.equal(await mutateCurrentBoardSourceEpoch(s.prisma, source.id, s.epoch.id, tx =>
    tx.boardSource.update({ where: { id: source.id }, data: { healthState: 'active' } })), null)
  assert.equal((await s.prisma.boardSource.findUniqueOrThrow({ where: { id: source.id } })).healthState, 'paused')
})
