import assert from 'node:assert/strict'
import test from 'node:test'

import {
  createDeepSignalMcpIdentityServiceFromEnv,
  DeepSignalMcpIdentityError,
} from '../src/deepsignal-mcp-identity.js'
import { TeamScopeError } from '@nessie/db'
import {
  appKey,
  attribution,
  claimsOf,
  createOriginalDeepSignalFixture,
  delegationToken,
  env,
  linkedPrisma,
  verifyNessieSignature,
} from './deepsignal-mcp-identity-fixture.js'

test('hosted modes fail at startup without a valid dedicated dsk key', () => {
  assert.throws(
    () =>
      createDeepSignalMcpIdentityServiceFromEnv(
        linkedPrisma() as never,
        env({ DEEPSIGNAL_MCP_APP_KEY: undefined }),
      ),
    (error: unknown) =>
      error instanceof DeepSignalMcpIdentityError
      && error.code === 'DEEPSIGNAL_MCP_APP_KEY_REQUIRED',
  )
  for (const key of [` ${appKey}`, `${appKey} `, '\t', '\n']) {
    assert.throws(() => createDeepSignalMcpIdentityServiceFromEnv(linkedPrisma() as never,
      env({ DEEPSIGNAL_MCP_APP_KEY: key })), { code: 'DEEPSIGNAL_MCP_APP_KEY_INVALID' })
  }
  assert.throws(
    () =>
      createDeepSignalMcpIdentityServiceFromEnv(
        linkedPrisma() as never,
        env({ DEEPSIGNAL_MCP_APP_KEY: 'dsk_short' }),
      ),
    (error: unknown) =>
      error instanceof DeepSignalMcpIdentityError
      && error.code === 'DEEPSIGNAL_MCP_APP_KEY_INVALID',
  )
})

test('DeepSignal rejects reuse of every configured secret-bearing credential', () => {
  const reservedNames = [
    'LEDGER_PROXY_TOKEN',
    'NESSIE_MODEL_API_KEY',
    'UOA_CLIENT_SECRET',
    'NESSIE_AUTH_SECRET',
    'UOA_CONFIG_JWT_PRIVATE_KEY_B64',
    'DEEPSIGNAL_WEBHOOK_SIGNING_SECRET',
    'NESSIE_DB_PASSWORD',
    'DATABASE_URL',
    'SMTP_PASSWORD',
    'ADMIN_API_TOKEN',
    'NESSIE_GITHUB_TOKEN',
    'NESSIE_STORAGE_SECRET_ACCESS_KEY',
    'SERPER_API_KEY',
    'GATEWAY_API_KEY',
    'PUSH_APNS_P8',
    'PUSH_FCM_SERVICE_ACCOUNT',
  ]
  for (const name of reservedNames) {
    assert.throws(
      () =>
        createDeepSignalMcpIdentityServiceFromEnv(
          linkedPrisma() as never,
          env({ [name]: appKey }),
        ),
      (error: unknown) =>
        error instanceof DeepSignalMcpIdentityError
        && error.code === 'DEEPSIGNAL_MCP_APP_KEY_REUSED',
      name,
    )
  }
})

test('credential separation decodes URL userinfo and plural key collections', () => {
  const reusedShapes: NodeJS.ProcessEnv[] = [
    {
      DATABASE_URL:
        `postgresql://nessie:${encodeURIComponent(appKey)}@db.internal/nessie`,
    },
    {
      REDIS_URL:
        `redis://:${encodeURIComponent(appKey)}@redis.internal:6379/0`,
    },
    {
      ADMIN_API_KEYS: `unrelated-key, ${appKey}`,
    },
    {
      EMAIL_TOKENS: JSON.stringify(['unrelated-token', appKey]),
    },
  ]
  for (const reuse of reusedShapes) {
    assert.throws(
      () =>
        createDeepSignalMcpIdentityServiceFromEnv(
          linkedPrisma() as never,
          env(reuse),
        ),
      (error: unknown) =>
        error instanceof DeepSignalMcpIdentityError
        && error.code === 'DEEPSIGNAL_MCP_APP_KEY_REUSED',
      JSON.stringify(reuse),
    )
  }
})

test('startup validation requires a genuine original runtime and never enumerates encrypted webhooks', async (t) => {
  const previous = process.env.DEEPSIGNAL_MCP_APP_KEY
  t.after(() => {
    if (previous === undefined) delete process.env.DEEPSIGNAL_MCP_APP_KEY
    else process.env.DEEPSIGNAL_MCP_APP_KEY = previous
  })
  process.env.DEEPSIGNAL_MCP_APP_KEY = appKey
  const prisma = { ...linkedPrisma(), productWebhookSecret: new Proxy({}, {
    get() { assert.fail('Startup must not access encrypted Team webhook content.') },
  }) }
  const service = createDeepSignalMcpIdentityServiceFromEnv(prisma as never, env())
  assert.ok(service)
  await assert.rejects(
    service.validateStoredCredentialSeparation({} as never), TeamScopeError,
  )
  process.env.DEEPSIGNAL_MCP_APP_KEY = `${appKey}x`
  await assert.rejects(service.validateStoredCredentialSeparation({} as never),
    { code: 'DEEPSIGNAL_MCP_WEBHOOK_SECRET_CHECK_FAILED' })
})

test('hosted modes fail when UOA signing/exchange identity is incomplete', () => {
  assert.throws(
    () =>
      createDeepSignalMcpIdentityServiceFromEnv(
        linkedPrisma() as never,
        env({ UOA_CLIENT_SECRET: undefined }),
      ),
    (error: unknown) =>
      error instanceof DeepSignalMcpIdentityError
      && error.code === 'DEEPSIGNAL_MCP_IDENTITY_UNCONFIGURED',
  )
  assert.equal(
    createDeepSignalMcpIdentityServiceFromEnv(
      linkedPrisma() as never,
      { NESSIE_MODE: 'local' },
    ),
    null,
  )
})

test('mints exact DeepSignal delegation and fresh signed request provenance', async () => {
  const original = await createOriginalDeepSignalFixture()
  const exchanges: Array<Record<string, unknown>> = []
  const lookedUpProducts: string[] = []
  const service = createDeepSignalMcpIdentityServiceFromEnv(
    linkedPrisma((slug) => lookedUpProducts.push(slug)) as never,
    env(),
    {
      now: () => 2_000_000_000_000,
      fetchImpl: (async (_input, init) => {
        exchanges.push(
          JSON.parse(String(init?.body)) as Record<string, unknown>,
        )
        return new Response(JSON.stringify({
          access_token: delegationToken(),
          expires_in: 300,
        }))
      }) as typeof fetch,
    },
  )
  assert.ok(service)
  assert.equal(service.credentialRef, 'DEEPSIGNAL_MCP_APP_KEY')

  const first = await original.run(() => service.requestHeaders(attribution, {
    audience: 'https://api.deepsignal.live/mcp',
    toolCallId: 'request-1:chat',
  }))
  const second = await original.run(() => service.requestHeaders(attribution, {
    audience: 'https://api.deepsignal.live/mcp',
    toolCallId: 'request-1:conversation_history',
  }))

  assert.deepEqual(lookedUpProducts, [], 'Stored UOA profile/account mirrors are never identity authority.')
  assert.equal(exchanges.length, 1)
  assert.equal('Authorization' in first, false)
  assert.equal(first['X-UOA-Delegation'], delegationToken())
  assert.equal(second['X-UOA-Delegation'], delegationToken())
  assert.deepEqual(
    {
      product: exchanges[0]?.product,
      resource: exchanges[0]?.resource,
      scope: exchanges[0]?.scope,
    },
    {
      product: 'nessie',
      resource: 'https://api.deepsignal.live',
      scope: 'ai.invoke',
    },
  )

  const subjectAssertion = String(exchanges[0]?.subject_token)
  assert.equal(verifyNessieSignature(subjectAssertion), true)
  assert.deepEqual(claimsOf(subjectAssertion).active, {
    orgId: 'uoa-org',
    teamId: 'uoa-team',
  })
  assert.equal(claimsOf(subjectAssertion).tv, 7)

  const firstContext = first['X-Nessie-Context']
  const secondContext = second['X-Nessie-Context']
  assert.ok(firstContext && secondContext)
  assert.equal(verifyNessieSignature(firstContext), true)
  const firstClaims = claimsOf(firstContext)
  const secondClaims = claimsOf(secondContext)
  assert.equal(firstClaims.aud, 'https://api.deepsignal.live')
  assert.equal(firstClaims.sub, 'uoa-user')
  assert.equal(firstClaims.user_id, attribution.userId)
  assert.equal(firstClaims.organization_id, attribution.organizationId)
  assert.equal(firstClaims.team_id, attribution.teamId)
  assert.equal(firstClaims.agent_id, attribution.agentId)
  assert.equal(firstClaims.run_id, attribution.runId)
  assert.equal(firstClaims.request_id, attribution.requestId)
  assert.equal(firstClaims.tool_call_id, 'request-1:chat')
  assert.equal(firstClaims.exp, 2_000_000_300)
  assert.notEqual(firstClaims.jti, secondClaims.jti)
  assert.equal(
    secondClaims.tool_call_id,
    'request-1:conversation_history',
  )
})

test('refuses missing provenance and sibling owner tuples before any exchange', async () => {
  const original = await createOriginalDeepSignalFixture()
  let exchanges = 0
  const service = createDeepSignalMcpIdentityServiceFromEnv(linkedPrisma() as never, env(), {
    fetchImpl: async () => { exchanges += 1; throw new Error('Exchange must not run.') },
  })
  assert.ok(service)
  const request = { audience: 'https://api.deepsignal.live', toolCallId: 'request-1:chat' }
  await assert.rejects(original.run(() => service.requestHeaders({ ...attribution, requestId: null }, request)),
    { code: 'DEEPSIGNAL_MCP_PROVENANCE_REQUIRED' })
  await assert.rejects(original.run(() => service.requestHeaders({ ...attribution,
    teamId: '00000000-0000-4000-8000-000000000030' }, request)), { code: 'DEEPSIGNAL_MCP_TEAM_NOT_ENABLED' })
  await assert.rejects(service.requestHeaders(attribution, request), TeamScopeError)
  assert.equal(exchanges, 0)
})

test('disabled, stale or legacy channel bindings never reach a DeepSignal exchange', async () => {
  const original = await createOriginalDeepSignalFixture()
  const request = { audience: 'https://api.deepsignal.live', toolCallId: 'request-1:chat' }
  let exchanges = 0
  const fetchImpl: typeof fetch = async () => { exchanges += 1; throw new Error('Exchange must not run.') }
  for (const binding of [
    { enabled: false, externalOrgId: 'uoa-org', externalTeamId: 'uoa-team' },
    { enabled: true, externalOrgId: 'other-org', externalTeamId: 'other-team' },
    { enabled: true, externalOrgId: 'uoa-org', externalTeamId: 'previous-uoa-team' },
  ]) {
    const service = createDeepSignalMcpIdentityServiceFromEnv({ ...linkedPrisma(),
      productTeamEnablement: { findUnique: async () => binding },
    } as never, env(), { fetchImpl })
    assert.ok(service)
    await assert.rejects(original.run(() => service.requestHeaders(attribution, request)),
      { code: 'DEEPSIGNAL_MCP_TEAM_NOT_ENABLED' })
  }
  const legacy = createDeepSignalMcpIdentityServiceFromEnv({ ...linkedPrisma(), channel: {
    findFirst: async () => ({ dmKey: `extagent:deepsignal:${attribution.organizationId}:${attribution.userId}` }),
  } } as never, env(), { fetchImpl })
  assert.ok(legacy)
  await assert.rejects(original.run(() => legacy.requestHeaders(attribution, request)),
    { code: 'DEEPSIGNAL_MCP_CHANNEL_TEAM_MISMATCH' })
  assert.equal(exchanges, 0)
})

test('fresh UOA removal refuses even the original owner who still belongs to a sibling Team', async () => {
  const original = await createOriginalDeepSignalFixture()
  original.removeMembership()
  let exchanges = 0
  const service = createDeepSignalMcpIdentityServiceFromEnv(linkedPrisma() as never, env(), {
    fetchImpl: async () => { exchanges += 1; throw new Error('Exchange must not run.') },
  })
  assert.ok(service)
  await assert.rejects(original.run(() => service.requestHeaders(attribution, {
    audience: 'https://api.deepsignal.live', toolCallId: 'request-1:chat',
  })), { code: 'AUTHORITY_REVOKED' })
  assert.equal(exchanges, 0)
})

test('an exchange held across original source revocation cannot return signed headers', async () => {
  const original = await createOriginalDeepSignalFixture()
  let entered!: () => void, resume!: () => void
  const started = new Promise<void>((resolve) => { entered = resolve })
  const held = new Promise<void>((resolve) => { resume = resolve })
  const service = createDeepSignalMcpIdentityServiceFromEnv(linkedPrisma() as never, env(), {
    now: () => 2_000_000_000_000,
    fetchImpl: async () => {
      entered()
      await held
      return new Response(JSON.stringify({ access_token: delegationToken(), expires_in: 300 }))
    },
  })
  assert.ok(service)
  const pending = original.run(() => service.requestHeaders(attribution, {
    audience: 'https://api.deepsignal.live', toolCallId: 'request-1:chat',
  }))
  const refused = assert.rejects(pending, { code: 'AUTHORITY_REVOKED' })
  try { await started; original.revoke() } finally { resume() }
  await refused
})

test('refuses to sign a DeepSignal app-key call for any other origin', async () => {
  let exchangeCount = 0
  const service = createDeepSignalMcpIdentityServiceFromEnv(
    linkedPrisma() as never,
    env(),
    {
      fetchImpl: (async () => {
        exchangeCount += 1
        throw new Error('exchange must not run')
      }) as typeof fetch,
    },
  )
  assert.ok(service)

  await assert.rejects(
    service.requestHeaders(attribution, {
      audience: 'https://attacker.invalid/mcp',
      toolCallId: 'request-1:chat',
    }),
    (error: unknown) =>
      error instanceof DeepSignalMcpIdentityError
      && error.code === 'DEEPSIGNAL_MCP_ORIGIN_INVALID',
  )
  assert.equal(exchangeCount, 0)
})
