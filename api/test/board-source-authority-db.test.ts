import assert from 'node:assert/strict'
import test from 'node:test'
import { persistBoardSourceConnection } from '../src/routes/board-sources/connection-persist.js'
import { seedBoardSourceAuthority } from '../../packages/team-admin/test/board-source-authority-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip
const inputFor = (s: Awaited<ReturnType<typeof seedBoardSourceAuthority>>) => ({
  organizationId: s.org.id, ownerUserId: s.user.id, teamId: s.team.id, actorContext: s.actor,
  humanAuthority: s.humanAuthority, provider: 'linear' as const, authMethod: 'api_key' as const,
  result: { externalAccountId: s.connection.externalAccountId, externalTenantId: s.connection.externalTenantId,
    grantedScopes: ['read', 'write'], credential: { accessToken: 'replacement-provider-secret', scopes: ['read', 'write'] } },
  encryptionSecret: s.encryption,
})

databaseTest('verified reconnect atomically publishes a new epoch while preserving the previous original grant', async t => {
  const s = await seedBoardSourceAuthority()
  t.after(s.cleanup)
  const next = await persistBoardSourceConnection(s.prisma, inputFor(s))
  assert.equal(next.id, s.connection.id)
  const row = await s.prisma.boardSourceConnection.findUniqueOrThrow({ where: { id: next.id } })
  assert.notEqual(row.currentAuthorityEpochId, s.epoch.id)
  const epochs = await s.prisma.boardSourceAuthorityEpoch.findMany({ where: { connectionId: next.id } })
  assert.equal(epochs.length, 2)
  assert.equal(JSON.stringify(epochs.map(e => e.authorizerOrigin)).includes('replacement-provider-secret'), false)
  assert.equal(epochs.find(e => e.id === s.epoch.id)?.accessTokenCiphertext, s.epoch.accessTokenCiphertext)
  assert.equal(await s.prisma.organizationMember.count({ where: { organizationId: s.org.id } }), 0)
})

databaseTest('same external account has independent selected-team credentials and cannot borrow the first team proof', async t => {
  const s = await seedBoardSourceAuthority()
  t.after(s.cleanup)
  const second = await s.addTeam()
  await assert.rejects(persistBoardSourceConnection(s.prisma, { ...inputFor(s), teamId: second.team.id }))
  const connected = await persistBoardSourceConnection(s.prisma,
    { ...inputFor(s), teamId: second.team.id, actorContext: second.actor })
  assert.notEqual(connected.id, s.connection.id)
  const first = await s.prisma.boardSourceConnection.findUniqueOrThrow({ where: { id: s.connection.id } })
  assert.equal(first.currentAuthorityEpochId, s.epoch.id)
  const next = await s.prisma.boardSourceConnection.findUniqueOrThrow({ where: { id: connected.id } })
  assert.equal(next.selectedTeamId, second.team.id)
})

databaseTest('authority outage preserves the current credential and creates no replacement epoch', async t => {
  const s = await seedBoardSourceAuthority()
  t.after(s.cleanup)
  s.unavailable()
  await assert.rejects(persistBoardSourceConnection(s.prisma, inputFor(s)))
  const row = await s.prisma.boardSourceConnection.findUniqueOrThrow({ where: { id: s.connection.id } })
  assert.equal(row.currentAuthorityEpochId, s.epoch.id)
  assert.equal(await s.prisma.boardSourceAuthorityEpoch.count({ where: { connectionId: row.id } }), 1)
})
