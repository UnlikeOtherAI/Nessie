import { prepareActorHumanAuthority } from '@nessie/runtime'
import { externalTenantKeyFor, loadIdentityLinks } from '../src/board-source-identity.js'
import { putBoardSourceMappings } from '../src/board-source-structure.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { BoardSourceAuthorityError, prepareBoardSourceAuthority, isPreparedBoardSourceAuthority } from '../src/board-source-authority.js'
import { loadBoardSourceConnectionContext } from '../src/board-source-credential.js'
import { seedBoardSourceAuthority } from './board-source-authority-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('board credential uses original proof without copied membership, and transaction consumption makes no HTTP', async t => {
  const s = await seedBoardSourceAuthority()
  t.after(s.cleanup)
  const prepared = await prepareBoardSourceAuthority(s.prisma, s.connection.id, { humanAuthority: s.humanAuthority,
    expectedEpochId: s.epoch.id, organizationId: s.org.id, teamId: s.team.id })
  assert.equal(isPreparedBoardSourceAuthority(prepared), true)
  assert.equal(isPreparedBoardSourceAuthority(Object.freeze({ ...prepared })), false)
  const requests = s.requests()
  await s.prisma.$transaction(tx => prepared.consume(tx))
  assert.equal(s.requests(), requests)
  assert.equal(await s.prisma.organizationMember.count({ where: { organizationId: s.org.id } }), 0)
  assert.equal(await s.prisma.teamMember.count({ where: { teamId: s.team.id } }), 0)
  const ctx = await loadBoardSourceConnectionContext(s.prisma, s.connection.id, s.encryption,
    { humanAuthority: s.humanAuthority, expectedEpochId: s.epoch.id })
  assert.ok(!('error' in ctx))
  assert.equal(ctx.authorityEpochId, s.epoch.id)
  assert.equal(ctx.credential.accessToken, 'provider-secret')
  await s.addProof() // A newer healthy login is not this connection's original authorization.
  await s.prisma.uoaAssuranceCredential.update({ where: { id: s.identity.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  await assert.rejects(s.prisma.$transaction(tx => prepared.consume(tx)), BoardSourceAuthorityError)
  const refused = await loadBoardSourceConnectionContext(s.prisma, s.connection.id, s.encryption,
    { humanAuthority: s.humanAuthority })
  assert.deepEqual(refused, { error: 'CONNECTION_NEEDS_REAUTHORIZATION' })
  assert.equal(s.requests(), requests)
})

databaseTest('reconnect epoch cannot revive a frozen older publication, change scope, clear pointer or revoke history', async t => {
  const s = await seedBoardSourceAuthority()
  t.after(s.cleanup)
  const prior = await prepareBoardSourceAuthority(s.prisma, s.connection.id, { humanAuthority: s.humanAuthority })
  const next = await s.addEpoch()
  await s.prisma.boardSourceConnection.update({ where: { id: s.connection.id },
    data: { currentAuthorityEpochId: next.id } })
  await assert.rejects(s.prisma.$transaction(tx => prior.consume(tx)), BoardSourceAuthorityError)
  await assert.rejects(prepareBoardSourceAuthority(s.prisma, s.connection.id,
    { humanAuthority: s.humanAuthority, expectedEpochId: s.epoch.id }), BoardSourceAuthorityError)
  for (const data of [{ currentAuthorityEpochId: s.epoch.id }, { currentAuthorityEpochId: null },
    { selectedTeamId: randomUUID() }, { externalAccountId: randomUUID() }]) {
    await assert.rejects(s.prisma.boardSourceConnection.update({ where: { id: s.connection.id }, data }))
  }
  await assert.rejects(s.prisma.boardSourceAuthorityEpoch.update({ where: { id: next.id },
    data: { authorizerOrigin: {} } }))
  await s.prisma.boardSourceAuthorityEpoch.update({ where: { id: next.id }, data: { revokedAt: new Date() } })
  await assert.rejects(s.prisma.boardSourceAuthorityEpoch.update({ where: { id: next.id }, data: { revokedAt: null } }))
})

databaseTest('missing original proof, wrong selected team and unavailable authority never decrypt a credential', async t => {
  const s = await seedBoardSourceAuthority()
  t.after(s.cleanup)
  await assert.rejects(prepareBoardSourceAuthority(s.prisma, s.connection.id, {}), BoardSourceAuthorityError)
  await assert.rejects(prepareBoardSourceAuthority(s.prisma, s.connection.id,
    { humanAuthority: s.humanAuthority, teamId: randomUUID() }), BoardSourceAuthorityError)
  s.unavailable()
  assert.deepEqual(await loadBoardSourceConnectionContext(s.prisma, s.connection.id, s.encryption,
    { humanAuthority: s.humanAuthority }), { error: 'AUTHORITY_UNAVAILABLE' })
  assert.equal((await s.prisma.boardSourceConnection.findUniqueOrThrow({ where: { id: s.connection.id } })).status, 'active')
})

databaseTest('absolute attempt freshness expires without per-hop renewal or borrowing another login', async t => {
  const s = await seedBoardSourceAuthority()
  t.after(s.cleanup)
  const prepared = await prepareBoardSourceAuthority(s.prisma, s.connection.id, { humanAuthority: s.humanAuthority })
  const requests = s.requests()
  s.advance()
  await assert.rejects(s.prisma.$transaction(tx => prepared.consume(tx)), BoardSourceAuthorityError)
  assert.equal(s.requests(), requests)
})


databaseTest('a lost sibling project grant does not stop a healthy source using the same original epoch', async t => {
  const s = await seedBoardSourceAuthority('member')
  t.after(s.cleanup)
  await s.prisma.projectMember.create({ data: { projectId: s.project.id, userId: s.user.id } })
  const sibling = await s.prisma.project.create({ data: { organizationId: s.org.id, teamId: s.team.id,
    name: 'Independent project' } })
  for (const project of [s.project, sibling]) await s.prisma.boardSource.create({ data: {
    organizationId: s.org.id, projectId: project.id, connectionId: s.connection.id,
    provider: 'linear', name: 'Provider board', createdByUserId: s.user.id, container: {}, containerKey: project.id } })
  const healthy = await loadBoardSourceConnectionContext(s.prisma, s.connection.id, s.encryption,
    { humanAuthority: s.humanAuthority, projectId: s.project.id })
  assert.equal('error' in healthy, false)
  const denied = await loadBoardSourceConnectionContext(s.prisma, s.connection.id, s.encryption,
    { humanAuthority: s.humanAuthority, projectId: sibling.id })
  assert.equal('error' in denied, true)
  assert.equal((await s.prisma.boardSourceConnection.findUniqueOrThrow({ where: { id: s.connection.id } })).status, 'active')
})

databaseTest('manual mappings use the exact connection and canonical team without local membership copies', async t => {
  const s = await seedBoardSourceAuthority()
  t.after(s.cleanup)
  const oldEnvironment = Object.fromEntries(Object.keys(s.rosterEnvironment).map(key => [key, process.env[key]]))
  Object.assign(process.env, s.rosterEnvironment)
  t.after(() => { for (const [key, value] of Object.entries(oldEnvironment)) {
    if (value === undefined) delete process.env[key]
    else process.env[key] = value
  } })
  const source = await s.prisma.boardSource.create({ data: { organizationId: s.org.id, projectId: s.project.id,
    connectionId: s.connection.id, provider: 'linear', name: 'Provider board', createdByUserId: s.user.id,
    container: {}, containerKey: randomUUID() } })
  const key = externalTenantKeyFor({ ...source, connection: s.connection })
  const siblingKey = externalTenantKeyFor({ ...source, connectionId: randomUUID(), connection: s.connection })
  assert.notEqual(key, siblingKey)
  for (const externalTenantKey of ['', siblingKey]) await s.prisma.boardSourceIdentityLink.create({ data: {
    organizationId: s.org.id, provider: 'linear', externalTenantKey, externalUserId: 'external-person',
    userId: s.user.id, matchedBy: 'manual' } })
  const tenant = { organizationId: s.org.id, provider: 'linear' as const, externalTenantKey: key }
  assert.equal((await loadIdentityLinks(s.prisma, tenant)).size, 0)
  const prepared = await prepareActorHumanAuthority(s.humanAuthority, s.actor)
  const result = await putBoardSourceMappings(s.prisma, s.project.id, source.id, {
    stateMapping: [], fieldMappings: [], actorUserId: s.user.id, actorContext: prepared.actorContext!,
    humanAuthority: s.humanAuthority, rosterTransport: s.rosterTransport,
    viewer: { organizationId: s.org.id, teamId: s.team.id, userId: s.user.id, isOrganizationAdmin: true },
    identityLinks: [{ externalUserId: 'external-person', externalDisplayName: 'Must not persist', userId: s.user.id }],
  })
  assert.equal('error' in result, false)
  const row = await s.prisma.boardSourceIdentityLink.findFirstOrThrow({ where: { organizationId: s.org.id,
    externalTenantKey: key } })
  assert.equal(row.externalDisplayName, null)
  assert.equal(row.userId, s.user.id)
  assert.equal(await s.prisma.organizationMember.count({ where: { organizationId: s.org.id } }), 0)
  assert.equal(await s.prisma.teamMember.count({ where: { teamId: s.team.id } }), 0)
})
