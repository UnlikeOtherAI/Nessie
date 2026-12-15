import assert from 'node:assert/strict'
import { createHash, randomBytes } from 'node:crypto'
import test, { type TestContext } from 'node:test'
import Fastify from 'fastify'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { registerMcpAgentOAuthRoutes } from '../src/routes/mcp-agent-oauth.js'
import { registerMcpAgentConsentRoutes } from '../src/routes/mcp-agent-consent.js'
import type { authorizeUoaRequest } from '../src/services/uoa-request-authorization.js'
import { verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { mcpUoaFixture } from './support/mcp-uoa-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const issuer = 'https://api.example.test'
const admin = 'https://app.example.test'
const webCallback = 'https://claude.ai/api/mcp/auth_callback'
const localCallback = 'http://localhost:33418/callback'

const fixture = async (t: TestContext, callback = webCallback) => {
  const f = await mcpUoaFixture(t)
  const previous = process.env.NESSIE_ADMIN_PUBLIC_URL
  process.env.NESSIE_ADMIN_PUBLIC_URL = admin
  t.after(() => {
    if (previous === undefined) delete process.env.NESSIE_ADMIN_PUBLIC_URL
    else process.env.NESSIE_ADMIN_PUBLIC_URL = previous
  })
  let authority: 'allowed' | 'unavailable' | 'forbidden' = 'allowed'
  let reads = 0
  const authorizeUoa: typeof authorizeUoaRequest = async (organization, identity) => {
    reads++
    assert.equal(organization, f.identity.organizationId)
    assert.deepEqual(identity, f.identity)
    return authority === 'allowed' ? f.authorize(organization, identity) : { status: authority }
  }
  const actor: AuthorizedActionContext = {
    actor: { actorId: f.user.id, actorType: 'user', roles: ['admin'] },
    tenant: { organizationId: f.input.organizationId, projectId: f.input.projectId, teamId: f.input.teamId },
    actionContext: { requestId: 'oauth-uoa-test', uoaIdentity: f.identity },
  }
  const app = Fastify()
  const deps = { prisma: f.prisma, authorizeUoa, requireActorContext: () => actor,
    config: { mode: 'selfHosted', api: { publicUrl: issuer, mcpAliasOrigins: [] } } } as never
  registerMcpAgentOAuthRoutes(app, deps)
  registerMcpAgentConsentRoutes(app, deps)
  await app.ready()
  t.after(() => app.close())
  const registered = await app.inject({ method: 'POST', url: '/mcp/oauth/register', payload: {
    client_name: 'Claude test', redirect_uris: [callback], token_endpoint_auth_method: 'none',
  } })
  assert.equal(registered.statusCode, 201)
  const clientId = registered.json().client_id as string
  t.after(() => f.prisma.agentOAuthClient.deleteMany({ where: { id: clientId } }))
  const verifier = randomBytes(32).toString('base64url')
  const query = new URLSearchParams({ client_id: clientId, redirect_uri: callback, response_type: 'code',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'), code_challenge_method: 'S256',
    scope: 'boards_read', state: 'client-state', resource: issuer + '/mcp' })
  const started = await app.inject({ method: 'GET', url: '/mcp/oauth/authorize?' + query.toString() })
  assert.equal(started.statusCode, 302)
  const consent = new URL(started.headers.location as string)
  assert.equal(consent.origin, admin)
  const requestId = consent.searchParams.get('authorize')!
  const shown = await app.inject({ method: 'GET', url: '/api/v1/integrations/mcp/agent-access/authorization?request=' + requestId })
  assert.equal(shown.statusCode, 200)
  assert.equal(shown.json().data.redirectHost, new URL(callback).host)
  const approved = await app.inject({ method: 'POST', url: '/api/v1/integrations/mcp/agent-access/authorization/decide',
    payload: { requestId, approve: true, scopes: ['boards_read'] } })
  assert.equal(approved.statusCode, 200)
  const back = new URL(approved.json().data.redirectTo)
  assert.equal(back.origin + back.pathname, callback)
  assert.equal(back.searchParams.get('state'), 'client-state')
  const exchange = () => app.inject({ method: 'POST', url: '/mcp/oauth/token', payload: {
    client_id: clientId, grant_type: 'authorization_code', code: back.searchParams.get('code'),
    code_verifier: verifier, redirect_uri: callback, resource: issuer + '/mcp',
  } })
  const refresh = (token: string) => app.inject({ method: 'POST', url: '/mcp/oauth/token', payload: {
    client_id: clientId, grant_type: 'refresh_token', refresh_token: token,
  } })
  return { ...f, exchange, refresh, requestId, authorizeUoa, reads: () => reads,
    setAuthority: (value: typeof authority) => { authority = value } }
}

for (const callback of [webCallback, localCallback]) {
  dbTest('UOA OAuth issues and refreshes at the registered callback: ' + callback, async (t) => {
    const f = await fixture(t, callback)
    const issued = await f.exchange()
    assert.equal(issued.statusCode, 200)
    assert.equal(f.reads(), 1, 'issuance uses the API instance authority')
    const verified = await verifyAgentAccessCredential(f.prisma, issued.json().access_token, f.authorizeUoa)
    assert.equal(verified.ok, true)
    const refreshed = await f.refresh(issued.json().refresh_token)
    assert.equal(refreshed.statusCode, 200)
    assert.equal(f.reads(), 3, 'refresh uses the same instance authority')
    assert.notEqual(refreshed.json().refresh_token, issued.json().refresh_token)
  })
}

dbTest('an authority outage preserves the approved code and retries through the token route', async (t) => {
  const f = await fixture(t)
  f.setAuthority('unavailable')
  const failed = await f.exchange()
  assert.equal(failed.statusCode, 503)
  assert.equal(failed.json().error, 'temporarily_unavailable')
  const retained = await f.prisma.agentAuthorizationRequest.findUniqueOrThrow({ where: { id: f.requestId } })
  assert.equal(retained.redeemedAt, null)
  assert.equal(retained.credentialId, null)
  assert.equal(await f.prisma.agentAccessCredential.count({ where: { userId: f.user.id } }), 0)
  f.setAuthority('allowed')
  const issued = await f.exchange()
  assert.equal(issued.statusCode, 200)
  const replay = await f.exchange()
  assert.equal(replay.statusCode, 400)
  assert.equal(replay.json().error, 'invalid_grant')
  assert.equal((await verifyAgentAccessCredential(f.prisma, issued.json().access_token, f.authorizeUoa)).ok, false)
})

dbTest('refresh survives an outage but refuses revoked UOA membership', async (t) => {
  const f = await fixture(t)
  const issued = await f.exchange()
  assert.equal(issued.statusCode, 200)
  f.setAuthority('unavailable')
  const unavailable = await f.refresh(issued.json().refresh_token)
  assert.equal(unavailable.statusCode, 503)
  assert.equal(unavailable.json().error, 'temporarily_unavailable')
  f.setAuthority('allowed')
  const refreshed = await f.refresh(issued.json().refresh_token)
  assert.equal(refreshed.statusCode, 200)
  f.setAuthority('forbidden')
  const denied = await f.refresh(refreshed.json().refresh_token)
  assert.equal(denied.statusCode, 400)
  assert.equal(denied.json().error, 'invalid_grant')
})

dbTest('denied issuance never creates a credential or reports an internal server error', async (t) => {
  const f = await fixture(t)
  f.setAuthority('forbidden')
  const denied = await f.exchange()
  assert.equal(denied.statusCode, 400)
  assert.equal(denied.json().error, 'invalid_grant')
  assert.equal(await f.prisma.agentAccessCredential.count({ where: { userId: f.user.id } }), 0)
})

dbTest('concurrent exchanges issue one credential', async (t) => {
  const f = await fixture(t)
  const responses = await Promise.all([f.exchange(), f.exchange()])
  assert.deepEqual(responses.map(response => response.statusCode).sort(), [200, 400])
  assert.equal(await f.prisma.agentAccessCredential.count({ where: { userId: f.user.id } }), 1)
})
