import assert from 'node:assert/strict'
import { createHash, sign } from 'node:crypto'
import test from 'node:test'
import Fastify from 'fastify'
import { chooseBrowserSession, reconcileBrowserCookieImports, isPrivateBrowserHome } from '@nessie/browser-cloud'
import { canonicalExecutorJson, canonicalExecutorPayload } from '@nessie/schemas'
import { browserSessionAuthorityFixture } from './fixtures/browser-session-authority.js'
import { browserScopeFor } from '../src/routes/browser-cloud-access.js'
import { registerBrowserCookieImportRoutes } from '../src/routes/browser-cookie-imports.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('personal browser intent uses original UOA authority without membership mirrors', async t => {
  const f = await browserSessionAuthorityFixture()
  t.after(() => f.close())
  const actor = await f.actorFor()
  const input = { organizationId: f.organizationId, agentId: f.team.agentId,
    channelId: f.team.channelId, threadId: f.team.threadId, personUserId: f.owner.id, sourceActor: actor }
  const personal = { kind: 'personal', teamId: f.team.id, userId: f.owner.id }
  assert.deepEqual(await chooseBrowserSession(f.prisma, input), personal)
  assert.deepEqual(await chooseBrowserSession(f.prisma, { ...input, requested: 'personal' }), personal)
  const scope = await browserScopeFor(f.prisma, { ...input, teamId: f.team.id, viewerId: f.owner.id })
  assert.equal(scope?.principalUserId, f.owner.id)
  assert.deepEqual(await chooseBrowserSession(f.prisma, { ...input, sourceActor: undefined }), { refused: 'personal_not_here' })
  await assert.rejects(chooseBrowserSession(f.prisma, { ...input, sourceActor: JSON.parse(JSON.stringify(actor)) }),
    { message: 'UOA_AUTHORIZATION_UNAVAILABLE' })
  assert.equal(await isPrivateBrowserHome(f.prisma, { ...input, teamId: f.otherTeam.id, userId: f.owner.id }), false)
  // The PA's canonical home follows the same rule as a person's private agent.
  await f.prisma.agent.update({ where: { id: f.team.agentId }, data: { visibility: 'team', ownerUserId: null,
    agentKind: 'personal_assistant', systemManaged: true } })
  await f.prisma.channel.update({ where: { id: f.team.channelId }, data: {
    systemChannelType: 'personal_assistant', dmKey: 'pa:' + f.organizationId + ':' + f.owner.id + ':' + f.team.id,
  } })
  assert.deepEqual(await chooseBrowserSession(f.prisma, input), personal)
  await f.prisma.uoaAssuranceCredential.update({ where: { id: actor.actionContext.uoaIdentity!.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  assert.deepEqual(await chooseBrowserSession(f.prisma, input), { refused: 'personal_not_here' })
  assert.deepEqual(await chooseBrowserSession(f.prisma, { ...input, requested: 'personal' }), { refused: 'personal_not_here' })
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
  assert.equal(await f.prisma.teamMember.count({ where: { teamId: { in: [f.team.id, f.otherTeam.id] } } }), 0)
})

dbTest('cookie routes fence selected teams, original custody and abandoned imports without replay', async t => {
  const f = await browserSessionAuthorityFixture()
  t.after(() => f.close())
  let actor = await f.actorFor()
  let imports = 0
  let abandon = false
  let importingId = ''
  const app = Fastify()
  t.after(() => app.close())
  registerApiErrorHandler(app)
  registerBrowserCookieImportRoutes(app, { prisma: f.prisma, humanAuthority: f.authority.humanAuthority,
    requireActorContext: () => actor, requireUserActor: () => true,
    browserCookieImporter: async (_deps, input) => {
      await input.authorizeWrite?.()
      imports++
      if (abandon) {
        // Model a provider write whose process never durably completed its claim.
        await f.prisma.browserCookieImport.update({ where: { id: importingId }, data: { claimExpiresAt: new Date(0) } })
        await reconcileBrowserCookieImports(f.prisma, { where: { id: importingId } })
      }
    },
  } as Parameters<typeof registerBrowserCookieImportRoutes>[1])
  const origin = 'https://example.test'
  const create = (overrides = {}) => app.inject({ method: 'POST', url: '/api/browser-cookie-imports', payload: {
    agentId: f.team.agentId, threadId: f.team.threadId, executorId: f.team.executorId, origins: [origin], ...overrides,
  } })
  const makeOffer = async () => {
    const response = await create()
    assert.equal(response.statusCode, 201, response.body)
    return response.json().data.id as string
  }
  const status = (id: string) => app.inject({ method: 'GET', url: '/api/browser-cookie-imports/' + id })
  const upload = (requestId: string) => {
    const cookies = { version: 1, imports: [{ origin, cookies: [{ domain: 'example.test', hostOnly: true,
      httpOnly: true, name: 'session', path: '/', sameSite: 'lax', secure: true, session: true, value: 'synthetic' }] }] }
    const payload = { executorId: f.team.executorId, connectionEpoch: '1', requestId, submittedAt: new Date().toISOString(),
      selectedOrigins: [origin], cookies, payloadDigest: 'sha256:' + createHash('sha256').update(canonicalExecutorJson(cookies)).digest('hex') }
    const signature = sign(null, Buffer.from(canonicalExecutorPayload('nessie.executor.daemon.browser_cookie_import.upload.v1', payload)),
      f.team.keys.privateKey).toString('base64url')
    return app.inject({ method: 'POST', url: '/api/executor-daemon/browser-cookie-imports/upload', payload: { ...payload, signature } })
  }
  assert.equal((await create({ agentId: f.otherTeam.agentId, threadId: f.otherTeam.threadId })).statusCode, 404)
  assert.equal((await create({ executorId: f.otherTeam.executorId })).statusCode, 404)
  const expiring = await makeOffer()
  actor = await f.actorFor(f.owner, f.otherTeam)
  assert.equal((await status(expiring)).statusCode, 404)
  assert.equal((await app.inject({ method: 'DELETE', url: '/api/browser-cookie-imports/' + expiring })).statusCode, 409)
  assert.equal((await f.prisma.browserCookieImport.findUniqueOrThrow({ where: { id: expiring } })).state, 'pending')
  actor = await f.actorFor()
  await f.prisma.browserCookieImport.update({ where: { id: expiring }, data: { expiresAt: new Date(0) } })
  assert.equal((await status(expiring)).json().data.state, 'failed')
  assert.equal((await upload(expiring)).statusCode, 409)
  assert.equal(imports, 0)

  const success = await makeOffer()
  const imported = await upload(success)
  assert.equal(imported.statusCode, 200, imported.body)
  assert.equal((await status(success)).json().data.state, 'imported')
  assert.equal((await upload(success)).statusCode, 409)
  assert.equal(imports, 1)

  importingId = await makeOffer()
  abandon = true
  const uncertain = await upload(importingId)
  assert.equal(uncertain.statusCode, 409, uncertain.body)
  assert.equal(uncertain.json().error.code, 'BROWSER_COOKIE_IMPORT_UNKNOWN')
  assert.equal((await status(importingId)).json().data.state, 'unknown', 'late success cannot overwrite recovery')
  assert.equal((await upload(importingId)).statusCode, 409)
  assert.equal(imports, 2, 'an uncertain import is never replayed')
  abandon = false

  const moved = await makeOffer()
  await f.prisma.executor.update({ where: { id: f.team.executorId },
    data: { pairingTeamId: f.otherTeam.externalTeamId } })
  assert.equal((await upload(moved)).statusCode, 409)
  assert.equal(imports, 2)
  await f.prisma.executor.update({ where: { id: f.team.executorId }, data: { pairingTeamId: f.team.externalTeamId } })
  const revoked = await makeOffer()
  await f.prisma.uoaAssuranceCredential.update({ where: { id: actor.actionContext.uoaIdentity!.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  assert.equal((await upload(revoked)).statusCode, 409)
  assert.equal(imports, 2)
  assert.equal(await f.prisma.organizationMember.count({ where: { organizationId: f.organizationId } }), 0)
})
