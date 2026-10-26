import assert from 'node:assert/strict'
import test from 'node:test'
import { completeOAuth, reconnectAppConnection, storeAppOAuthClient, startOAuth,
  prepareAppOAuthClient, writeAppOAuthClient } from '../src/index.js'
import { ownClientFixture, CALLBACK, RESOURCE } from './own-oauth-client-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const client = { clientId: 'synthetic-client', clientSecret: 'synthetic-client-secret' }

dbTest('a server without registration asks for a client and resumes the exact pending account through PKCE', async t => {
  const f = await ownClientFixture(t)
  const needed = await reconnectAppConnection(f.context, f.instance.id)
  assert.deepEqual(needed, { status: 'needs_client', connectionId: f.instance.id,
    redirectUri: CALLBACK, clientSecretRequired: true })
  await storeAppOAuthClient(f.context, f.instance.id, client)
  const current = await f.prisma.mcpServerInstance.findUniqueOrThrow({ where: { id: f.instance.id } })
  assert.equal(current.id, f.instance.id)
  assert.equal(current.credentialRef, null, 'a client alone never grants provider access')
  assert.equal(JSON.stringify(current).includes(client.clientSecret), false)
  const flow = await startOAuth({ prisma: f.prisma, instanceId: f.instance.id, actorContext: f.context.actorContext,
    callbackUrl: CALLBACK, store: f.stateStore, secretStore: f.secretStore,
    secretResolver: f.secretResolver, discovery: f.context.oauth.discovery })
  const url = new URL(flow.authorizationUrl)
  assert.equal(url.searchParams.get('client_id'), client.clientId)
  assert.equal(url.searchParams.get('redirect_uri'), CALLBACK)
  assert.equal(url.searchParams.get('code_challenge_method'), 'S256')
  assert.equal(url.searchParams.get('resource'), RESOURCE)
  assert.equal(flow.authorizationUrl.includes(client.clientSecret), false)
  assert.equal(JSON.stringify(await f.stateStore.peek(flow.state)).includes(client.clientSecret), false)
  let exchanges = 0
  await completeOAuth({ prisma: f.prisma, store: f.stateStore, state: flow.state, code: 'synthetic-code',
    callbackUrl: CALLBACK, secretStore: f.secretStore, secretResolver: f.secretResolver,
    managerFactory: f.context.managerFactory,
    tokenExchange: async request => {
      exchanges += 1
      assert.equal(request.clientId, client.clientId)
      assert.equal(request.clientSecret, client.clientSecret)
      assert.ok(request.codeVerifier)
      return { accessToken: 'synthetic-access', refreshToken: 'synthetic-refresh' }
    } })
  assert.equal(exchanges, 1)
  assert.equal(await f.prisma.mcpServerInstance.count({ where: { catalogEntryId: f.catalog.id } }), 1)
})

dbTest('own client writes reject other people, missing teams and revoked membership before discovery or storage', async t => {
  const f = await ownClientFixture(t)
  for (const actorContext of [await f.actorFor(f.other.id),
    { ...f.context.actorContext, tenant: { ...f.context.actorContext.tenant, teamId: undefined } }]) {
    await assert.rejects(storeAppOAuthClient({ ...f.context, actorContext }, f.instance.id, client))
  }
  await f.prisma.organizationMember.delete({ where: {
    organizationId_userId: { organizationId: f.org.id, userId: f.owner.id } } })
  await assert.rejects(storeAppOAuthClient(f.context, f.instance.id, client))
  assert.deepEqual(f.requests, [])
  assert.deepEqual(f.refs, [])
})

dbTest('changed authorization endpoints cannot receive an existing client and client rotation fences old callbacks', async t => {
  const f = await ownClientFixture(t)
  await storeAppOAuthClient(f.context, f.instance.id, client)
  const flow = await startOAuth({ prisma: f.prisma, instanceId: f.instance.id, actorContext: f.context.actorContext,
    callbackUrl: CALLBACK, store: f.stateStore, secretStore: f.secretStore,
    secretResolver: f.secretResolver, discovery: f.context.oauth.discovery })
  await storeAppOAuthClient(f.context, f.instance.id, { ...client, clientId: 'synthetic-replacement' })
  let exchanged = false
  await assert.rejects(completeOAuth({ prisma: f.prisma, store: f.stateStore, state: flow.state, code: 'old-code',
    callbackUrl: CALLBACK, secretStore: f.secretStore, secretResolver: f.secretResolver,
    tokenExchange: async () => { exchanged = true; return { accessToken: 'must-not-exchange' } } }))
  assert.equal(exchanged, false)
  f.metadata.token_endpoint = 'https://93.184.216.36/new-token'
  assert.equal((await reconnectAppConnection(f.context, f.instance.id)).status, 'needs_client')
})

dbTest('changed connection scope refuses a prepared client without storing its secret', async t => {
  const f = await ownClientFixture(t)
  const prepared = await prepareAppOAuthClient(f.context, f.instance.id)
  await f.prisma.mcpServerInstance.update({ where: { id: f.instance.id }, data: { scopeId: f.other.id } })
  await assert.rejects(f.prisma.$transaction(tx => writeAppOAuthClient(tx, f.context, prepared, client)))
  assert.deepEqual(f.refs, [])
})
