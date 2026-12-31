import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import Fastify, { type FastifyInstance } from 'fastify'

import { registerMcpAgentConsentRoutes } from '../src/routes/mcp-agent-consent.js'
import { registerMcpAgentOAuthRoutes } from '../src/routes/mcp-agent-oauth.js'
import { hashAgentCredential, verifyAgentAccessCredential } from '../src/services/mcp-agent/agent-credential.js'
import { sweepAgentAuthorizations } from '../src/services/mcp-agent/authorization-sweep.js'

// The authorization-code grant end to end, through the real routes and a real
// database: what ChatGPT and Claude do when a person adds Nessie. The
// properties pinned are the ones that keep a code and its tokens with the one
// program the person allowed — PKCE, the registered redirect, single use,
// rotation — and that the person's decision is the only thing that mints.
const dbTest = process.env.DATABASE_URL ? test : test.skip

const ISSUER = 'https://api.example.test'
const ADMIN = 'https://app.example.test'
const CHATGPT_REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect'

type Seed = { actor: AuthorizedActionContext; organizationId: string; userId: string }

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const org = await prisma.organization.create({ data: { name: `oauth ${randomUUID()}` } })
  const user = await prisma.user.create({
    data: { displayName: 'Approver', email: `oauth-${randomUUID()}@example.test` },
  })
  await prisma.organizationMember.create({
    data: { organizationId: org.id, role: 'member', userId: user.id },
  })
  const project = await prisma.project.create({ data: { name: 'p', organizationId: org.id } })
  const team = await prisma.team.create({ data: { name: 't', projectId: project.id } })
  return {
    actor: {
      actionContext: { requestId: 'oauth-test' },
      actor: { actorId: user.id, actorType: 'user', roles: ['member'] },
      tenant: { organizationId: org.id, projectId: project.id, teamId: team.id },
    },
    organizationId: org.id,
    userId: user.id,
  }
}

const cleanup = async (prisma: PrismaClient, s: Seed, clientIds: string[]) => {
  await prisma.agentAccessCredential.deleteMany({ where: { userId: s.userId } })
  await prisma.agentAuthorizationRequest.deleteMany({ where: { oauthClientId: { in: clientIds } } })
  await prisma.agentOAuthClient.deleteMany({ where: { id: { in: clientIds } } })
  await prisma.organization.delete({ where: { id: s.organizationId } }).catch(() => undefined)
  await prisma.user.delete({ where: { id: s.userId } }).catch(() => undefined)
}

const buildApp = async (prisma: PrismaClient, actor: AuthorizedActionContext) => {
  process.env.NESSIE_ADMIN_PUBLIC_URL = ADMIN
  const app = Fastify()
  const deps = {
    config: { api: { mcpAliasOrigins: [], publicUrl: ISSUER }, mode: 'selfHosted' },
    encryptionKeyRing: 'isolated-test-encryption-key-with-sufficient-length',
    prisma,
    requireActorContext: () => actor,
  } as never
  registerMcpAgentOAuthRoutes(app, deps)
  registerMcpAgentConsentRoutes(app, deps)
  await app.ready()
  return app
}

const pkce = () => {
  const verifier = randomBytes(32).toString('base64url')
  return { challenge: createHash('sha256').update(verifier).digest('base64url'), verifier }
}

const form = (fields: Record<string, string>) => ({
  headers: { 'content-type': 'application/x-www-form-urlencoded' },
  payload: new URLSearchParams(fields).toString(),
})

const register = async (app: FastifyInstance, body: Record<string, unknown>) => {
  const response = await app.inject({ method: 'POST', payload: body, url: '/mcp/oauth/register' })
  return { body: response.json(), status: response.statusCode }
}

/** Register, authorize and allow; returns the code the client receives. */
const allow = async (
  app: FastifyInstance,
  clientId: string,
  options: { approve?: boolean; challenge: string; requestedScopes?: string[]; scopes?: string[] },
) => {
  const requestedScopes = options.requestedScopes ?? ['boards_read', 'boards_write']
  const query = new URLSearchParams({
    client_id: clientId,
    code_challenge: options.challenge,
    code_challenge_method: 'S256',
    redirect_uri: CHATGPT_REDIRECT,
    resource: `${ISSUER}/mcp`,
    response_type: 'code',
    scope: requestedScopes.join(' '),
    state: 'state-from-client',
  })
  const authorize = await app.inject({ method: 'GET', url: `/mcp/oauth/authorize?${query}` })
  assert.equal(authorize.statusCode, 302)
  const consent = new URL(authorize.headers.location as string)
  assert.equal(`${consent.origin}${consent.pathname}`, `${ADMIN}/settings/security`)
  const requestId = consent.searchParams.get('authorize')!

  const pending = await app.inject({
    method: 'GET',
    url: `/api/v1/integrations/mcp/agent-access/authorization?request=${requestId}`,
  })
  assert.equal(pending.statusCode, 200)
  const shown = pending.json().data
  assert.equal(shown.clientName, 'ChatGPT')
  assert.equal(shown.redirectHost, 'chatgpt.com', 'the consent screen names where the code goes')
  assert.deepEqual(shown.requestedScopes, requestedScopes)

  const decided = await app.inject({
    method: 'POST',
    payload: {
      approve: options.approve ?? true,
      requestId,
      scopes: options.scopes ?? ['boards_read', 'boards_write'],
    },
    url: '/api/v1/integrations/mcp/agent-access/authorization/decide',
  })
  assert.equal(decided.statusCode, 200)
  const back = new URL(decided.json().data.redirectTo)
  assert.equal(`${back.origin}${back.pathname}`, CHATGPT_REDIRECT)
  assert.equal(back.searchParams.get('state'), 'state-from-client')
  assert.equal(back.searchParams.get('iss'), ISSUER)
  return back
}

const testTokenLifecycle = (scope: string) => dbTest(`a person allows ${scope}, and its tokens work, rotate and end`, async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const clientIds: string[] = []
  const app = await buildApp(prisma, s.actor)
  try {
    const registered = await register(app, {
      client_name: 'ChatGPT',
      redirect_uris: [CHATGPT_REDIRECT],
      token_endpoint_auth_method: 'none',
    })
    assert.equal(registered.status, 201)
    assert.equal(registered.body.client_secret, undefined, 'a public client gets no secret')
    clientIds.push(registered.body.client_id)

    const { challenge, verifier } = pkce()
    // The person grants less than was asked: the grant is what they ticked.
    const requestedScopes = scope === 'boards_read'
      ? ['boards_read', 'boards_write'] : ['coding_sessions_read', 'coding_sessions_execute']
    const back = await allow(app, registered.body.client_id, { challenge, requestedScopes, scopes: [scope] })
    const code = back.searchParams.get('code')!

    const wrongVerifier = await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: registered.body.client_id, code, code_verifier: pkce().verifier,
      grant_type: 'authorization_code', redirect_uri: CHATGPT_REDIRECT,
    }) })
    assert.equal(wrongVerifier.statusCode, 400)
    assert.equal(wrongVerifier.json().error, 'invalid_grant', 'a code is worthless without its verifier')

    const exchanged = await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: registered.body.client_id, code, code_verifier: verifier,
      grant_type: 'authorization_code', redirect_uri: CHATGPT_REDIRECT, resource: `${ISSUER}/mcp`,
    }) })
    assert.equal(exchanged.statusCode, 200)
    assert.equal(exchanged.headers['cache-control'], 'no-store')
    const first = exchanged.json()
    assert.equal(first.token_type, 'Bearer')
    assert.equal(first.scope, scope)
    assert.match(first.access_token, /^nag1_/)
    assert.match(first.refresh_token, /^nagr1_/)
    assert.ok(first.expires_in > 3500 && first.expires_in <= 3600, 'an hour-long access token')

    const verified = await verifyAgentAccessCredential(prisma, first.access_token)
    assert.equal(verified.ok, true)
    if (verified.ok) {
      assert.equal(verified.actorContext.actor.actorId, s.userId, 'it acts as the person who allowed it')
      assert.deepEqual(verified.scopes, [scope])
      assert.equal(verified.credential.label, 'ChatGPT', 'listed under the name it gave')
    }

    const refreshed = await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: registered.body.client_id, grant_type: 'refresh_token', refresh_token: first.refresh_token,
    }) })
    assert.equal(refreshed.statusCode, 200)
    const second = refreshed.json()
    assert.equal(second.scope, scope, 'refresh keeps the exact approved scope, without implied read')
    assert.notEqual(second.access_token, first.access_token)
    assert.notEqual(second.refresh_token, first.refresh_token)
    assert.equal((await verifyAgentAccessCredential(prisma, first.access_token)).ok, false,
      'the replaced access token stops working')
    assert.equal((await verifyAgentAccessCredential(prisma, second.access_token)).ok, true)

    const lost = await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: registered.body.client_id, grant_type: 'refresh_token', refresh_token: first.refresh_token,
    }) })
    assert.equal(lost.statusCode, 200)
    assert.equal(lost.json().refresh_token, second.refresh_token,
      'inside the leeway a lost response gets the same successor back, never a second one')

    const widened = await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: registered.body.client_id, grant_type: 'refresh_token', refresh_token: second.refresh_token,
      scope: requestedScopes.join(' '),
    }) })
    assert.equal(widened.json().error, 'invalid_scope', 'a refresh cannot add what the person did not grant')

    // A retired token presented after the leeway can only be a copy: the connection ends.
    await prisma.agentRefreshTokenRetirement.updateMany({
      data: { retiredAt: new Date(Date.now() - 3 * 60_000) },
      where: { hash: hashAgentCredential(first.refresh_token) },
    })
    const replayed = await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: registered.body.client_id, grant_type: 'refresh_token', refresh_token: first.refresh_token,
    }) })
    assert.equal(replayed.json().error, 'invalid_grant')
    const afterReplay = await verifyAgentAccessCredential(prisma, second.access_token)
    assert.equal(afterReplay.ok, false, 'a replayed refresh token revokes the whole connection')

    const revoked = await app.inject({ method: 'POST', url: '/mcp/oauth/revoke', ...form({
      client_id: registered.body.client_id, token: second.refresh_token,
    }) })
    assert.equal(revoked.statusCode, 200)
    const after = await verifyAgentAccessCredential(prisma, second.access_token)
    assert.equal(after.ok, false)
    if (!after.ok) assert.equal(after.code, 'AGENT_CREDENTIAL_REVOKED', 'signing out ends the whole grant')
  } finally {
    await app.close()
    await cleanup(prisma, s, clientIds)
    await prisma.$disconnect()
  }
})

for (const scope of ['boards_read', 'coding_sessions_read', 'coding_sessions_execute']) testTokenLifecycle(scope)

dbTest('a code works once, for the client it was issued to, and a replay revokes', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const clientIds: string[] = []
  const app = await buildApp(prisma, s.actor)
  try {
    const chatgpt = await register(app, { client_name: 'ChatGPT', redirect_uris: [CHATGPT_REDIRECT], token_endpoint_auth_method: 'none' })
    const other = await register(app, { client_name: 'Other', redirect_uris: [CHATGPT_REDIRECT], token_endpoint_auth_method: 'none' })
    clientIds.push(chatgpt.body.client_id, other.body.client_id)
    const { challenge, verifier } = pkce()
    const code = (await allow(app, chatgpt.body.client_id, { challenge })).searchParams.get('code')!

    const stolen = await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: other.body.client_id, code, code_verifier: verifier, grant_type: 'authorization_code',
      redirect_uri: CHATGPT_REDIRECT,
    }) })
    assert.equal(stolen.json().error, 'invalid_grant', 'a code is bound to the client it was issued to')

    const exchange = () => app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: chatgpt.body.client_id, code, code_verifier: verifier, grant_type: 'authorization_code',
      redirect_uri: CHATGPT_REDIRECT,
    }) })
    const first = (await exchange()).json()
    assert.match(first.access_token, /^nag1_/)

    const replay = await exchange()
    assert.equal(replay.json().error, 'invalid_grant')
    const after = await verifyAgentAccessCredential(prisma, first.access_token)
    assert.equal(after.ok, false, 'somebody else holds the code, so what it produced is revoked')
  } finally {
    await app.close()
    await cleanup(prisma, s, clientIds)
    await prisma.$disconnect()
  }
})

dbTest('refusals never send a code, and never redirect where nothing was registered', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const clientIds: string[] = []
  const app = await buildApp(prisma, s.actor)
  try {
    const refusedUri = await register(app, { redirect_uris: ['http://evil.example/cb'] })
    assert.equal(refusedUri.status, 400)
    assert.equal(refusedUri.body.error, 'invalid_redirect_uri')

    const client = await register(app, { client_name: 'ChatGPT', redirect_uris: [CHATGPT_REDIRECT], token_endpoint_auth_method: 'none' })
    clientIds.push(client.body.client_id)
    const { challenge } = pkce()

    // An address the client never registered: an error page of ours, no redirect.
    const elsewhere = await app.inject({ method: 'GET', url: `/mcp/oauth/authorize?${new URLSearchParams({
      client_id: client.body.client_id, code_challenge: challenge, code_challenge_method: 'S256',
      redirect_uri: 'https://attacker.example/cb', response_type: 'code',
    })}` })
    assert.equal(elsewhere.statusCode, 400)
    assert.equal(elsewhere.headers.location, undefined)
    assert.match(elsewhere.headers['content-type'] as string, /text\/html/)

    // No PKCE: refused back to the genuine client, in the protocol's words.
    const noPkce = await app.inject({ method: 'GET', url: `/mcp/oauth/authorize?${new URLSearchParams({
      client_id: client.body.client_id, redirect_uri: CHATGPT_REDIRECT, response_type: 'code', state: 'z',
    })}` })
    assert.equal(noPkce.statusCode, 302)
    const noPkceBack = new URL(noPkce.headers.location as string)
    assert.equal(noPkceBack.searchParams.get('error'), 'invalid_request')
    assert.equal(noPkceBack.searchParams.get('state'), 'z')
    assert.equal(noPkceBack.searchParams.get('iss'), ISSUER)

    // The person says no: the client is told, and nothing exists to exchange.
    const denied = await allow(app, client.body.client_id, { approve: false, challenge })
    assert.equal(denied.searchParams.get('error'), 'access_denied')
    assert.equal(denied.searchParams.get('code'), null)
    assert.equal(await prisma.agentAccessCredential.count({ where: { userId: s.userId } }), 0)
  } finally {
    await app.close()
    await cleanup(prisma, s, clientIds)
    await prisma.$disconnect()
  }
})

dbTest('a client that asked for a secret must present it', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const clientIds: string[] = []
  const app = await buildApp(prisma, s.actor)
  try {
    // No method named: RFC 7591's default, client_secret_basic.
    const client = await register(app, { client_name: 'ChatGPT', redirect_uris: [CHATGPT_REDIRECT] })
    clientIds.push(client.body.client_id)
    assert.equal(client.body.token_endpoint_auth_method, 'client_secret_basic')
    assert.ok(typeof client.body.client_secret === 'string')

    const { challenge, verifier } = pkce()
    const code = (await allow(app, client.body.client_id, { challenge })).searchParams.get('code')!

    const bare = await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: client.body.client_id, code, code_verifier: verifier, grant_type: 'authorization_code',
      redirect_uri: CHATGPT_REDIRECT,
    }) })
    assert.equal(bare.statusCode, 401)
    assert.equal(bare.json().error, 'invalid_client')

    const basic = Buffer.from(`${client.body.client_id}:${client.body.client_secret}`).toString('base64')
    const authenticated = await app.inject({
      headers: { authorization: `Basic ${basic}`, 'content-type': 'application/x-www-form-urlencoded' },
      method: 'POST',
      payload: new URLSearchParams({ code, code_verifier: verifier, grant_type: 'authorization_code',
      redirect_uri: CHATGPT_REDIRECT }).toString(),
      url: '/mcp/oauth/token',
    })
    assert.equal(authenticated.statusCode, 200)
    assert.match(authenticated.json().access_token, /^nag1_/)
  } finally {
    await app.close()
    await cleanup(prisma, s, clientIds)
    await prisma.$disconnect()
  }
})

dbTest('an expired access token is refused, so the client knows to refresh', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const clientIds: string[] = []
  const app = await buildApp(prisma, s.actor)
  try {
    const client = await register(app, { client_name: 'ChatGPT', redirect_uris: [CHATGPT_REDIRECT], token_endpoint_auth_method: 'none' })
    clientIds.push(client.body.client_id)
    const { challenge, verifier } = pkce()
    const code = (await allow(app, client.body.client_id, { challenge })).searchParams.get('code')!
    const tokens = (await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: client.body.client_id, code, code_verifier: verifier, grant_type: 'authorization_code',
      redirect_uri: CHATGPT_REDIRECT,
    }) })).json()

    await prisma.agentAccessCredential.updateMany({
      data: { accessExpiresAt: new Date(Date.now() - 1000) },
      where: { userId: s.userId },
    })
    const expired = await verifyAgentAccessCredential(prisma, tokens.access_token)
    assert.equal(expired.ok, false)
    if (!expired.ok) assert.equal(expired.code, 'AGENT_CREDENTIAL_EXPIRED')

    const refreshed = await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: client.body.client_id, grant_type: 'refresh_token', refresh_token: tokens.refresh_token,
    }) })
    assert.equal(refreshed.statusCode, 200)
    assert.equal((await verifyAgentAccessCredential(prisma, refreshed.json().access_token)).ok, true)
  } finally {
    await app.close()
    await cleanup(prisma, s, clientIds)
    await prisma.$disconnect()
  }
})

dbTest('lapsed requests and clients that never connected are swept; a connected client is kept', async () => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const clientIds: string[] = []
  const app = await buildApp(prisma, s.actor)
  try {
    const connected = await register(app, { client_name: 'ChatGPT', redirect_uris: [CHATGPT_REDIRECT], token_endpoint_auth_method: 'none' })
    const abandoned = await register(app, { client_name: 'Abandoned', redirect_uris: [CHATGPT_REDIRECT], token_endpoint_auth_method: 'none' })
    clientIds.push(connected.body.client_id, abandoned.body.client_id)
    const { challenge, verifier } = pkce()
    const code = (await allow(app, connected.body.client_id, { challenge })).searchParams.get('code')!
    await app.inject({ method: 'POST', url: '/mcp/oauth/token', ...form({
      client_id: connected.body.client_id, code, code_verifier: verifier, grant_type: 'authorization_code',
      redirect_uri: CHATGPT_REDIRECT,
    }) })
    // An authorization nobody finished, for the abandoned client.
    await app.inject({ method: 'GET', url: `/mcp/oauth/authorize?${new URLSearchParams({
      client_id: abandoned.body.client_id, code_challenge: challenge, code_challenge_method: 'S256',
      redirect_uri: CHATGPT_REDIRECT, response_type: 'code',
    })}` })

    // Forty days on: every request has lapsed, and both clients are old.
    const later = new Date(Date.now() + 40 * 24 * 60 * 60_000)
    await prisma.agentOAuthClient.updateMany({
      data: { createdAt: new Date(Date.now() - 40 * 24 * 60 * 60_000) },
      where: { id: { in: clientIds } },
    })
    await sweepAgentAuthorizations(prisma, later)

    assert.equal(await prisma.agentAuthorizationRequest.count({ where: { oauthClientId: { in: clientIds } } }), 0)
    assert.equal(await prisma.agentOAuthClient.count({ where: { id: abandoned.body.client_id } }), 0,
      'a client that never connected goes')
    assert.equal(await prisma.agentOAuthClient.count({ where: { id: connected.body.client_id } }), 1,
      'a client holding a credential stays, or its refresh would sign the program out')
  } finally {
    await app.close()
    await cleanup(prisma, s, clientIds)
    await prisma.$disconnect()
  }
})
