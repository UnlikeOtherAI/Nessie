import assert from 'node:assert/strict'
import test from 'node:test'
import { UoaEntitlementAuthorizationError } from '@nessie/runtime'
import { executeCustomerImportPage } from '../src/services/comms/customer-import/execution.js'
import { dbFixture, errorCode } from './comms-customer-import-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('bound import authority keeps no identity projections and ignores ambient team metadata', async t => {
  const f = await dbFixture(t)
  assert.notEqual(f.person.id, f.person.subject)
  assert.notEqual(f.org.id, f.org.externalOrgId)
  assert.notEqual(f.team.id, f.team.externalTeamId)
  assert.equal(f.org.name, null)
  assert.equal(f.team.name, null)
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: { in: [f.team.id, f.standing.otherTeam.id] } } }), 0)
  const user = await f.prisma.user.findUniqueOrThrow({ where: { id: f.person.id } })
  assert.deepEqual([user.email, user.displayName, user.avatarUrl], [null, null, null])
  const anchor = await f.prisma.project.findUniqueOrThrow({ where: { id: f.team.projectId } })
  assert.equal(anchor.name, null)
  assert.equal(await f.prisma.projectMember.count({ where: { projectId: anchor.id } }), 0)
  assert.equal(await f.prisma.organizationPrincipal.count({ where: { organizationId: f.org.id, userId: user.id } }), 1)
  const link = await f.prisma.productAccountLink.findFirstOrThrow({
    where: { organizationId: f.org.id, userId: user.id },
  })
  assert.equal(link.activeTeamId, f.standing.otherTeam.externalTeamId)
  assert.equal(f.actor.tenant.teamId, f.team.id)
  assert.ok(f.standing.reads() > 0)
  const batch = await f.prepare()
  const otherTeamActor = await f.standing.readActor(user.id, f.standing.otherTeam)
  await assert.rejects(executeCustomerImportPage(f.deps, otherTeamActor, batch.id, batch.mappingHash!),
    errorCode('IMPORT_NOT_FOUND'))
  assert.equal(f.writes.length, 0)
})

dbTest('provider admission distinguishes live authority outage from retired local binding', async t => {
  const f = await dbFixture(t)
  f.person.authority.available = false
  await assert.rejects(f.standing.readActor(f.person.id), error =>
    error instanceof UoaEntitlementAuthorizationError && error.kind === 'unavailable')
  const reads = f.standing.reads()
  await f.prisma.productAccountLink.updateMany({ where: { organizationId: f.org.id, userId: f.person.id },
    data: { status: 'revoked' } })
  await assert.rejects(f.standing.readActor(f.person.id), error =>
    error instanceof UoaEntitlementAuthorizationError && error.kind === 'denied')
  assert.equal(f.standing.reads(), reads, 'a retired local binding makes no new UOA request')
  assert.equal(f.writes.length, 0)
})
