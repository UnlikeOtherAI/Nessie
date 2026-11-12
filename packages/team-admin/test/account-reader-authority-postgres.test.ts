import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { getGoogleCapability } from '@nessie/schemas'
import { resolveAccountReaderAuthority } from '../src/account-reader-authority.js'
import { listConnectedMailAccounts } from '../src/connected-mail.js'
import { resolveConnectedMailPresentationAccess } from '../src/connected-mail-presentation.js'
import { commsSourceFixture } from './comms-source-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('bound mail readers and agent doorways consume the original receipt with no local memberships or profiles', async t => {
  const f = await commsSourceFixture(t)
  const original = await f.identity(0)
  const viewer = { organizationId: f.org.id, teamId: f.team.id, userId: f.people[0]!.id,
    actorContext: original.actor }
  const connection = await f.prisma.commsConnection.create({ data: {
    organizationId: f.org.id, teamId: f.team.id, ownerUserId: viewer.userId, provider: 'google',
    externalTenantId: 'google', externalUserId: 'mail@example.test', status: 'active',
    grantedScopes: [...getGoogleCapability('gmail.read').scopes],
  } })
  assert.deepEqual(await resolveAccountReaderAuthority(f.prisma, viewer),
    { organizationAllowed: true, teamIds: [f.team.id] })
  assert.deepEqual((await listConnectedMailAccounts(f.prisma, viewer)).map(row => row.id), [connection.id])
  const doorway = await resolveConnectedMailPresentationAccess(f.prisma, {
    accountId: connection.id, agentId: f.agent.id, effectiveUserId: viewer.userId,
    organizationId: f.org.id, teamId: f.team.id, source: 'gmail', mode: 'account', actorContext: original.actor,
  })
  assert.equal(doorway.accountId, connection.id)
  assert.deepEqual(await resolveAccountReaderAuthority(f.prisma, { ...viewer, teamId: randomUUID() }),
    { organizationAllowed: false, teamIds: [] })
  await assert.rejects(resolveAccountReaderAuthority(f.prisma, { ...viewer, actorContext: original.raw }))
  await f.identity(0)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: original.proof }, data: { revokedAt: new Date() } })
  assert.deepEqual(await listConnectedMailAccounts(f.prisma, viewer), [], 'a later login cannot replace this receipt')
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.org.id } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: f.team.id } }), 0)
  assert.deepEqual(await f.prisma.user.findUniqueOrThrow({ where: { id: viewer.userId },
    select: { email: true, displayName: true } }), { email: null, displayName: null })
})
