import assert from 'node:assert/strict'
import test from 'node:test'
import { seedWatchFixture } from '../../worker/test/db/deep-water-watch-fixture.js'
import { resolveDeepWaterResearchViewer, loadVisibleDeepWaterRun } from '../src/services/deepwater-research-access.js'
import { resolveDeepWaterRequesterIdentity } from '../src/services/deepwater-research-readiness.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('modern admitted DeepWater readiness projects addressing without dropping original custody', async t => {
  const fixture = await seedWatchFixture(true)
  t.after(() => fixture.cleanup())
  const original = fixture.sourceActor.actionContext.uoaIdentity!
  await fixture.prisma.productAccountLink.create({ data: {
    organizationId: fixture.ids.organization, userId: fixture.ids.requester, productSlug: 'deep-water',
    status: 'linked', uoaSub: original.subject, uoaTokenVersion: original.tokenVersion,
    activeOrgId: original.organizationId, activeTeamId: original.teamId,
  } })
  assert.deepEqual(await resolveDeepWaterRequesterIdentity(fixture.prisma,
    fixture.sourceActor, fixture.ids.team), {
    subject: original.subject, organizationId: original.organizationId,
    teamId: original.teamId, tokenVersion: original.tokenVersion,
  })
  assert.ok(fixture.sourceActor.actionContext.uoaIdentity?.assuranceCredentialId)
  assert.equal(await resolveDeepWaterRequesterIdentity(fixture.prisma,
    fixture.sourceActor, '00000000-0000-0000-0000-000000000000'), null)
})

databaseTest('zero-mirror research reads use the admitted reader and refuse its revoked original proof', async t => {
  const fixture = await seedWatchFixture(true)
  t.after(() => fixture.cleanup())
  const run = await fixture.insert('person')
  const viewer = await resolveDeepWaterResearchViewer(fixture.prisma, fixture.sourceActor)
  assert.equal((await loadVisibleDeepWaterRun(fixture.prisma, viewer, run.id))?.id, run.id)
  assert.equal(await fixture.prisma.organizationMember.count({ where: { organizationId: run.organizationId } }), 0)
  await fixture.prisma.uoaAssuranceCredential.update({
    where: { id: fixture.sourceActor.actionContext.uoaIdentity!.assuranceCredentialId },
    data: { revokedAt: new Date() },
  })
  const withdrawn = await resolveDeepWaterResearchViewer(fixture.prisma, fixture.sourceActor)
  assert.equal(await loadVisibleDeepWaterRun(fixture.prisma, withdrawn, run.id), null)
})
