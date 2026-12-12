import assert from 'node:assert/strict'
import test from 'node:test'

import { McpAuthError, type McpToolDescriptor } from '@nessie/mcp-client'
import {
  MCP_OAUTH_ERROR_CODES,
  McpOAuthError,
  completeOAuth,
} from '../src/index.js'
import {
  APP_CONNECT_ERROR_CODES,
  AppConnectError,
  chooseConnectStep,
  mapHandshakeError,
  resolveConnection,
  runConnectHandshake,
} from '../src/apps/app-connect.js'
import { deriveConnectionStatus } from '../src/apps/app-connections.js'
import type { McpCatalogEntryRow } from '../src/index.js'
import {
  MEMBER,
  ORG,
  OTHER,
  PROJECT,
  TEAM,
  catalogEntry,
  instanceRow,
  makeAppConnectStub,
} from './app-connect-test-support.js'

/**
 * The universal Connect flow.
 *
 * What is worth testing here is the one thing Connect actually decides — probe,
 * sign in, or ask for a key — plus the two boundaries it owns: that an upstream
 * transport message never becomes a member-facing error, and that reaching an
 * existing connection is a different right from creating one.
 *
 * Everything else in the flow (`createInstance`'s scope/lock/SSRF guards,
 * `testInstance`'s projection, `startOAuth`'s PKCE and discovery) is covered by
 * the suites that own those functions; re-asserting them here would only test
 * that the orchestration calls them, which the types already state.
 *
 * Endpoints are literal public IPs so the SSRF guard resolves nothing: every
 * test in this file is offline.
 */
// ─── The decision ───────────────────────────────────────────────────────────

test('chooseConnectStep: an unauthenticated server just gets probed', () => {
  assert.equal(chooseConnectStep('none', false), 'probe')
  assert.equal(chooseConnectStep('none', true), 'probe')
  // Reconnecting a server with no auth has nothing to re-authorise.
  assert.equal(chooseConnectStep('none', false, true), 'probe')
})

test('chooseConnectStep: OAuth signs in until there is a grant, then probes', () => {
  assert.equal(chooseConnectStep('oauth2', false), 'oauth')
  assert.equal(chooseConnectStep('oauth2', true), 'probe')
})

test('chooseConnectStep: reconnect re-authorises rather than probing a doubtful grant', () => {
  assert.equal(chooseConnectStep('oauth2', true, true), 'oauth')
})

test('chooseConnectStep: a credentialled server asks for its key exactly once', () => {
  for (const method of ['bearer', 'api_key', 'basic'] as const) {
    assert.equal(chooseConnectStep(method, false), 'secret')
    // Once a key exists the probe runs, so a wrong key fails visibly at the
    // server instead of looping back to the same dialog forever.
    assert.equal(chooseConnectStep(method, true), 'probe')
    // Reconnect asks for a replacement key after a rejected credential.
    assert.equal(chooseConnectStep(method, true, true), 'secret')
  }
})

// ─── Handshake ──────────────────────────────────────────────────────────────

test('a clean handshake on an open server reports connected', async () => {
  const { ctx } = makeAppConnectStub({
    probe: { descriptors: [{ name: 'search', description: 'Search' } as McpToolDescriptor] },
  })
  const outcome = await runConnectHandshake(
    ctx,
    { label: 'Acme', authMethod: 'none' },
    instanceRow(),
  )
  assert.deepEqual(outcome, { status: 'connected', connectionId: 'instance-1' })
})

test('a server that wants a key is not probed, and no connection is claimed', async () => {
  const { ctx, updates } = makeAppConnectStub()
  const outcome = await runConnectHandshake(
    ctx,
    { label: 'Acme', authMethod: 'bearer' },
    instanceRow(),
  )
  assert.deepEqual(outcome, { status: 'needs_secret', connectionId: 'instance-1' })
  // Nothing was dialled, so nothing marked the connection as failed.
  assert.equal(updates.length, 0)
})

test('an unreachable server never leaks the upstream transport message', async () => {
  const { ctx } = makeAppConnectStub({
    probe: { failWith: 'connect ECONNREFUSED https://internal.acme.example/mcp' },
  })
  await assert.rejects(
    runConnectHandshake(ctx, { label: 'Acme', authMethod: 'none' }, instanceRow()),
    (error: unknown) => {
      assert.ok(error instanceof AppConnectError)
      assert.equal(error.code, APP_CONNECT_ERROR_CODES.SERVER_UNREACHABLE)
      assert.equal(error.message, "We couldn't reach Acme's server.")
      assert.ok(!error.message.includes('internal.acme.example'))
      return true
    },
  )
})

test('a provider that denies client registration names its approval requirement', () => {
  assert.throws(
    () => mapHandshakeError(
      new McpOAuthError(
        MCP_OAUTH_ERROR_CODES.CLIENT_APPROVAL_REQUIRED,
        'Dynamic client registration failed: HTTP 403',
      ),
      'Figma MCP Server',
    ),
    (error: unknown) => {
      assert.ok(error instanceof AppConnectError)
      assert.equal(error.code, APP_CONNECT_ERROR_CODES.CLIENT_APPROVAL_REQUIRED)
      assert.equal(
        error.message,
        'Figma MCP Server must approve Nessie as a sign-in client before it can connect.',
      )
      return true
    },
  )
})

/** A pre-registered (static) OAuth app, the curated Notion/Linear shape. */
const oauthEntry = (): McpCatalogEntryRow =>
  catalogEntry({
    authMethod: 'oauth2',
    authConfig: {
      method: 'oauth2',
      authorizationUrl: 'https://93.184.216.34/authorize',
      tokenUrl: 'https://93.184.216.34/token',
      clientId: 'nessie-test-client',
      scopes: [],
    },
  })

test('an OAuth server hands back an authorization URL instead of connecting', async () => {
  const { ctx } = makeAppConnectStub({ entry: oauthEntry() })
  const outcome = await runConnectHandshake(
    ctx,
    { label: 'Acme', authMethod: 'oauth2' },
    instanceRow(),
  )
  assert.equal(outcome.status, 'authorize')
  if (outcome.status !== 'authorize') return
  assert.equal(outcome.connectionId, 'instance-1')
  assert.ok(outcome.authorizationUrl.startsWith('https://93.184.216.34/authorize?'))
  // The state token is minted by `startOAuth`; connect neither invents nor
  // rewrites one.
  assert.ok(new URL(outcome.authorizationUrl).searchParams.get('state'))
})

test('a typed rejected OAuth credential starts sign-in on the same connection', async () => {
  const { ctx, connection, updates } = makeAppConnectStub({
    entry: oauthEntry(),
    credentialRef: 'secret_old',
    probe: { failWith: new McpAuthError('upstream token body', { statusCode: 401 }) },
  })
  ctx.secretResolver = { resolve: async () => 'old-token' }
  const outcome = await runConnectHandshake(ctx, oauthEntry(), instanceRow())
  assert.equal(outcome.status, 'authorize')
  assert.equal(outcome.connectionId, 'instance-1')
  assert.equal(connection()?.lifecycleState, 'error')
  assert.equal(updates.length, 1)
  assert.ok(!JSON.stringify(outcome).includes('upstream token body'))
})

test('a typed 403 denial does not become reauthorization or a network error', async () => {
  const { ctx } = makeAppConnectStub({
    entry: oauthEntry(),
    credentialRef: 'secret_old',
    probe: { failWith: new McpAuthError('upstream forbidden body', { statusCode: 403 }) },
  })
  ctx.secretResolver = { resolve: async () => 'old-token' }
  await assert.rejects(runConnectHandshake(ctx, oauthEntry(), instanceRow()),
    (error: unknown) => {
      assert.ok(error instanceof AppConnectError)
      assert.equal(error.code, APP_CONNECT_ERROR_CODES.SERVER_ACCESS_DENIED)
      assert.equal(error.message,
        'The app refused access. Check this account’s permissions, then try again.')
      assert.ok(!error.message.includes('upstream forbidden body'))
      return true
    })
})

test('a registry 401 with no discoverable auth exits after one discovery', async () => {
  const { ctx, discoveryUrls } = makeAppConnectStub({
    appSource: 'mcp_registry',
    discoverAuthMethod: 'none',
    probe: { failWith: new McpAuthError('invalid_token body', { statusCode: 401 }) },
  })
  await assert.rejects(runConnectHandshake(ctx, {
    id: 'entry-1', label: 'Acme', authMethod: 'none',
    defaultTransportConfig: { transport: 'http', url: 'https://93.184.216.34/mcp' },
  }, instanceRow()), (error: unknown) => error instanceof AppConnectError
    && error.code === APP_CONNECT_ERROR_CODES.CONNECTION_FAILED)
  assert.deepEqual(discoveryUrls, ['https://93.184.216.34/mcp'])
})

test('coming back from the provider leaves a connected account, not a spinner', async () => {
  // The half of Connect that only exists once the person returns. Connect hands
  // out an authorization URL and stops; if nothing probes when the callback
  // lands, the instance sits at `pending_setup` — `connecting` in the store's
  // vocabulary — so a successful sign-in reads as a failure to the one person
  // who knows it worked, and Capabilities stays empty.
  const { ctx, connection } = makeAppConnectStub({
    entry: oauthEntry(),
    probe: { descriptors: [{ name: 'search', description: '' } as McpToolDescriptor] },
  })
  const outcome = await runConnectHandshake(
    ctx,
    { label: 'Acme', authMethod: 'oauth2' },
    instanceRow(),
  )
  assert.equal(outcome.status, 'authorize')
  if (outcome.status !== 'authorize') return

  await completeOAuth({
    prisma: ctx.prisma,
    store: ctx.oauth.stateStore,
    secretStore: { put: async () => 'secret_connect_test' },
    tokenExchange: async () => ({ accessToken: 'ya29.fake', tokenType: 'Bearer' }),
    state: new URL(outcome.authorizationUrl).searchParams.get('state') ?? '',
    code: 'auth-code-123',
    callbackUrl: ctx.oauth.callbackUrl,
    managerFactory: ctx.managerFactory,
  })

  const stored = connection()
  assert.equal(stored?.credentialRef, 'secret_connect_test')
  assert.equal(deriveConnectionStatus(stored?.lifecycleState ?? 'pending_setup'), 'connected')
})

// ─── Reaching versus creating a connection ──────────────────────────────────

test('connecting without connectionId creates a new account even when one exists in the same scope', async () => {
  const existing = instanceRow({ id: 'instance-shared', scopeType: 'organization', scopeId: ORG })
  const { ctx, created } = makeAppConnectStub({ instanceAtScope: existing, instance: existing, role: 'owner' })
  const resolved = await resolveConnection(ctx, 'entry-1', 'organization', ORG)
  assert.equal(resolved.instance.id, 'instance-new')
  assert.equal(resolved.created, true)
  assert.equal(created.length, 1)
})

test('connecting with connectionId continues that existing account and rejects unknown, cross-app, cross-org, or unauthorized ids', async () => {
  const existing = instanceRow({ id: 'instance-existing', scopeType: 'user', scopeId: MEMBER })
  const returning = makeAppConnectStub({ instance: existing })
  const resolved = await resolveConnection(
    returning.ctx, 'entry-1', 'user', MEMBER, undefined, '', undefined, existing.id,
  )
  assert.equal(resolved.instance.id, existing.id)
  assert.equal(resolved.created, false)
  assert.equal(returning.created.length, 0)

  const missing = makeAppConnectStub({ instance: null })
  await assert.rejects(
    resolveConnection(missing.ctx, 'entry-1', 'user', MEMBER, undefined, '', undefined, 'missing-id'),
    (error: unknown) =>
      error instanceof AppConnectError
      && error.code === APP_CONNECT_ERROR_CODES.CONNECTION_NOT_FOUND,
  )

  const otherEntry = makeAppConnectStub({ instance: instanceRow({ id: existing.id, catalogEntryId: 'other-entry' }) })
  await assert.rejects(
    resolveConnection(otherEntry.ctx, 'entry-1', 'user', MEMBER, undefined, '', undefined, existing.id),
    (error: unknown) =>
      error instanceof AppConnectError
      && error.code === APP_CONNECT_ERROR_CODES.CONNECTION_NOT_FOUND,
  )

  const otherOrg = makeAppConnectStub({ instance: instanceRow({ id: existing.id, organizationId: 'other-org' }) })
  await assert.rejects(
    resolveConnection(otherOrg.ctx, 'entry-1', 'user', MEMBER, undefined, '', undefined, existing.id),
    (error: unknown) =>
      error instanceof AppConnectError
      && error.code === APP_CONNECT_ERROR_CODES.CONNECTION_NOT_FOUND,
  )

  const otherUser = makeAppConnectStub({ instance: instanceRow({ scopeType: 'user', scopeId: OTHER }), actorId: MEMBER })
  await assert.rejects(
    resolveConnection(otherUser.ctx, 'entry-1', 'user', MEMBER, undefined, '', undefined, 'instance-1'),
    (error: unknown) =>
      error instanceof AppConnectError
      && error.code === APP_CONNECT_ERROR_CODES.CONNECT_FORBIDDEN,
  )

  const otherTeam = makeAppConnectStub({ instance: instanceRow({ scopeType: 'team', scopeId: 'other-team' }), role: 'member' })
  await assert.rejects(
    resolveConnection(otherTeam.ctx, 'entry-1', 'team', TEAM, undefined, '', undefined, 'instance-1'),
    (error: unknown) =>
      error instanceof AppConnectError
      && error.code === APP_CONNECT_ERROR_CODES.CONNECT_FORBIDDEN,
  )
})

test('any catalogue app accepts an accountLabel without a hardcoded allowlist', async () => {
  const { ctx, created } = makeAppConnectStub({ instanceAtScope: null })
  const resolved = await resolveConnection(ctx, 'entry-1', 'user', MEMBER, undefined, 'Billing Sandbox')
  assert.equal(resolved.instance.id, 'instance-new')
  assert.equal(created.length, 1)
  assert.equal(created[0]?.accountLabel, 'Billing Sandbox')
})

test('a member cannot install a new organisation-wide connection', async () => {
  const { ctx, created } = makeAppConnectStub({ instanceAtScope: null })
  await assert.rejects(
    resolveConnection(ctx, 'entry-1', 'organization', ORG),
    (error: unknown) =>
      error instanceof AppConnectError
      && error.code === APP_CONNECT_ERROR_CODES.CONNECT_FORBIDDEN,
  )
  assert.equal(created.length, 0)
})

test('a member cannot install a project connection by naming a stale project id', async () => {
  const { ctx, created } = makeAppConnectStub({ instanceAtScope: null })
  await assert.rejects(
    resolveConnection(ctx, 'entry-1', 'project', PROJECT),
    (error: unknown) =>
      error instanceof AppConnectError
      && error.code === APP_CONNECT_ERROR_CODES.CONNECT_FORBIDDEN,
  )
  assert.equal(created.length, 0)
})

test('a member installs their own connection at their own user scope', async () => {
  const { ctx, created } = makeAppConnectStub({ instanceAtScope: null })
  const resolved = await resolveConnection(ctx, 'entry-1', 'user', MEMBER)
  assert.equal(resolved.instance.id, 'instance-new')
  assert.equal(created.length, 1)
  assert.equal(created[0]?.scopeId, MEMBER)
})

test('a withdrawn catalog entry refuses new accounts but preserves continuing an existing connectionId', async () => {
  const entry = catalogEntry({ ownedCatalogId: 'registry:example/withdrawn', ownedCatalogLifecycle: 'withdrawn' })
  const fresh = makeAppConnectStub({ entry, instanceAtScope: null })
  await assert.rejects(resolveConnection(fresh.ctx, entry.id, 'user', MEMBER), /no longer available/)
  assert.equal(fresh.created.length, 0)
  const existing = instanceRow()
  const returning = makeAppConnectStub({ entry, instanceAtScope: existing, instance: existing })
  assert.equal(
    (await resolveConnection(returning.ctx, entry.id, 'user', MEMBER, undefined, '', undefined, existing.id)).instance.id,
    existing.id,
  )
  assert.equal(returning.created.length, 0)
})

test('a failed registry probe discovers OAuth through its catalog endpoint', async () => {
  const endpoint = 'https://mcp.linear.app/mcp'
  const authorizationServer = 'https://auth.linear.test'
  const resolveHost = async () => ['93.184.216.34']
  const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    if ((init?.method ?? 'GET') === 'POST' && url === endpoint) {
      return new Response('', { status: 401, headers: { 'www-authenticate': 'Bearer' } })
    }
    if (url === 'https://mcp.linear.app/.well-known/oauth-protected-resource/mcp') {
      return new Response(JSON.stringify({ authorization_servers: [authorizationServer] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })
    }
    if (url === 'https://auth.linear.test/.well-known/oauth-authorization-server') {
      return new Response(JSON.stringify({
        authorization_endpoint: `${authorizationServer}/authorize`,
        token_endpoint: `${authorizationServer}/token`,
        registration_endpoint: `${authorizationServer}/register`,
        code_challenge_methods_supported: ['S256'],
      }), { status: 200, headers: { 'content-type': 'application/json' } })
    }
    if (init?.method === 'POST' && url === `${authorizationServer}/register`) {
      return new Response(JSON.stringify({ client_id: 'linear-test-client' }), {
        status: 201,
        headers: { 'content-type': 'application/json' },
      })
    }
    return new Response('not found', { status: 404 })
  }) as typeof fetch
  const { ctx, catalogWrites, discoveryUrls } = makeAppConnectStub({
    entry: catalogEntry({ defaultTransportConfig: { transport: 'http', url: endpoint } }),
    appSource: 'mcp_registry',
    discoverAuthMethod: 'oauth2',
    oauthDiscovery: { fetchImpl, resolveHost },
    probe: { failWith: 'HTTP 401' },
    role: 'owner',
  })
  ctx.oauth.resolveHost = resolveHost
  const outcome = await runConnectHandshake(ctx, {
    id: 'entry-1',
    label: 'Linear',
    authMethod: 'none',
    defaultTransportConfig: { transport: 'http', url: endpoint },
  }, instanceRow())
  assert.equal(outcome.status, 'authorize')
  assert.deepEqual(discoveryUrls, [endpoint])
  assert.deepEqual(catalogWrites, [{ authConfig: { method: 'oauth2' }, authMethod: 'oauth2' }])
})

test('a server that wants a bearer token persists that before opening the key panel', async () => {
  const { ctx, catalogWrites } = makeAppConnectStub({
    appSource: 'mcp_registry',
    discoverAuthMethod: 'bearer',
    probe: { failWith: 'connect ECONNREFUSED https://acme.example/mcp' },
    role: 'owner',
  })
  assert.deepEqual(
    await runConnectHandshake(
      ctx,
      { id: 'entry-1', label: 'Acme', authMethod: 'none' },
      instanceRow({ transportConfig: { transport: 'http', url: 'https://acme.example/mcp' } }),
    ),
    { status: 'needs_secret', connectionId: 'instance-1' },
  )
  // The next Connect loads this catalogue row again. It must therefore know to
  // inject the saved token into the probe, instead of retrying anonymously.
  assert.deepEqual(catalogWrites, [{ authConfig: { method: 'bearer' }, authMethod: 'bearer' }])
})

test('a human-authored row is never re-derived, and a dead listing still reads as one', async () => {
  // `appSource` defaults to 'nessie' here: a declared `none` is a statement, so
  // the probe failure stands rather than being second-guessed.
  const { ctx } = makeAppConnectStub({
    discoverAuthMethod: 'oauth2',
    probe: { failWith: 'connect ECONNREFUSED https://acme.example/mcp' },
    role: 'owner',
  })
  await assert.rejects(
    runConnectHandshake(ctx, { id: 'entry-1', label: 'Acme', authMethod: 'none' }, instanceRow()),
    (error: unknown) => {
      assert.ok(error instanceof AppConnectError)
      assert.equal(error.code, APP_CONNECT_ERROR_CODES.SERVER_UNREACHABLE)
      return true
    },
  )
})
