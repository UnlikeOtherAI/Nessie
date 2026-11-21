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

databaseTest('a Trello popup redeems only after its own signed-in team confirms its challenge', async t => {
  const { default: Fastify } = await import('fastify')
  const { registerBoardSourceAdapter, clearBoardSourceAdapters } = await import('@nessie/board-sources')
  const { createTrelloAdapter } = await import('../../packages/board-source-trello/src/index.js')
  const { registerBoardSourceConnectionRoutes } = await import('../src/routes/board-sources/connections.js')
  const { hashToken } = await import('../src/routes/board-sources/oauth-state.js')
  const s = await seedBoardSourceAuthority()
  t.after(s.cleanup)
  const app = Fastify()
  t.after(() => app.close())
  const origin = 'https://tenant.nessie.test'
  const providerToken = 'synthetic-board-fixture'
  let exchanges = 0
  registerBoardSourceAdapter('trello', () => createTrelloAdapter({
    apiKey: 'test-app', apiSecret: 'test-app-secret',
    transport: { json: async <T>(request: { url: string; headers?: Record<string, string> }) => {
      assert.equal(request.url, 'https://api.trello.com/1/members/me')
      assert.ok(request.headers?.authorization?.includes(providerToken))
      exchanges += 1
      return { id: 'fixture-member', username: 'fixture' } as T
    } },
  }))
  t.after(clearBoardSourceAdapters)
  let actor = s.actor
  registerBoardSourceConnectionRoutes(app, {
    prisma: s.prisma, humanAuthority: s.humanAuthority, encryptionKeyRing: s.encryption,
    requireActorContext: () => actor, requireUserActor: () => true,
    allowedCorsOrigins: new Set([origin]), config: { mode: 'selfHosted', api: { publicUrl: 'https://api.nessie.test' } },
  } as unknown as import('../src/routes/types.js').RouteDeps)
  const root = '/api/board-sources/connections/trello'
  const denied = await app.inject({ method: 'POST', url: root + '/start',
    headers: { origin: 'https://unrelated.test' }, payload: {} })
  assert.equal(denied.statusCode, 403)
  const start = await app.inject({ method: 'POST', url: root + '/start', headers: { origin }, payload: {} })
  assert.equal(start.statusCode, 200)
  const { confirmationState: state, authorizeUrl, callbackOrigin } = start.json().data
  assert.equal(callbackOrigin, 'https://api.nessie.test')
  const authorization = new URL(authorizeUrl)
  assert.equal(authorization.searchParams.get('callback_method'), 'fragment')
  const callback = new URL(authorization.searchParams.get('return_url')!)
  assert.equal(callback.searchParams.get('state'), state)
  const page = await app.inject({ url: callback.pathname + callback.search })
  assert.equal(page.statusCode, 200)
  assert.ok(page.body.includes(origin))
  const proof = 'a'.repeat(64)
  const confirm = () => app.inject({ method: 'POST', url: root + '/confirm', headers: { origin },
    payload: { state, challenge: hashToken(proof) } })
  const redeem = () => app.inject({ method: 'POST', url: root + '/redeem',
    payload: { state, proof, token: providerToken } })
  actor = (await s.addTeam()).actor
  assert.equal((await confirm()).statusCode, 403)
  assert.equal((await redeem()).statusCode, 403)
  assert.equal(exchanges, 0)
  actor = s.actor
  assert.equal((await confirm()).statusCode, 200)
  const replace = await app.inject({ method: 'POST', url: root + '/confirm', headers: { origin },
    payload: { state, challenge: hashToken('different-proof') } })
  assert.equal(replace.statusCode, 403)
  const wrongProvider = await app.inject({ url: '/api/board-sources/connections/github/callback',
    query: { code: 'synthetic-code', state } })
  assert.match(wrongProvider.body, /already been used/)
  const success = await redeem()
  assert.equal(success.statusCode, 200)
  const saved = await s.prisma.boardSourceConnection.findUniqueOrThrow({
    where: { id: success.json().data.connectionId },
  })
  assert.equal(saved.selectedTeamId, s.team.id)
  assert.equal(saved.ownerUserId, s.user.id)
  assert.ok(saved.currentAuthorityEpochId)
  assert.ok(!success.body.includes(providerToken))
  assert.equal((await redeem()).statusCode, 403)
  assert.equal(exchanges, 1)
})
