import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { createHmac } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { beforeEach, test } from 'node:test'

import websocket from '@fastify/websocket'
import { SLACK_SIGNING_SECRET_ENV } from '@nessie/comms-providers'
import {
  initNodeErrorReporting,
  resetNodeErrorReportingForTest,
} from '@nessie/error-reporting/node'
import { AT_REST_SECRET_PURPOSE, encryptWithKeyRing } from '@nessie/runtime'
import type { AuthorizedActionContext } from '@nessie/schemas'
import Fastify from 'fastify'
import { z } from 'zod'

import { issueSessionToken } from '../src/auth/session.js'
import { createConnectionHydration } from '../src/realtime/connection-hydration.js'
import type { ThreadSseConnection, UserSseConnection } from '../src/realtime/notification-delivery.js'
import { createSseSessionLifetime } from '../src/realtime/sse-session-lifetime.js'
import { createLifecycleState, runShutdown } from '../src/lifecycle.js'
import { registerApiErrorHandler } from '../src/lib/error-handler.js'
import { registerActivityRoutes } from '../src/routes/activity.js'
import { registerAppsRegistryRoutes } from '../src/routes/apps-registry.js'
import { registerAuthLogoutRoute } from '../src/routes/auth-logout.js'
import { registerBrowserCloudCanvasRoutes } from '../src/routes/browser-cloud-canvas.js'
import { enqueueKnowledgeExtract } from '../src/services/knowledge-file-extract.js'
import { registerCommsWebhookRoutes } from '../src/routes/comms-webhooks.js'
import type { RouteDeps } from '../src/routes/types.js'
import { runRefreshCredentialSweep } from '../src/services/api-maintenance.js'
import { emitAuditEvent } from '../src/services/audit.js'
import { AuthExchangeRejectedError } from '../src/services/auth-exchange-error.js'
import { createDashboardCredentialStore } from '../src/services/dashboard-runtime.js'
import { exchangeExternalAuthCode } from '../src/services/external-auth.js'
import { withKnowledgeInferenceActorContext } from '../src/services/knowledge-inference-origin.js'
import { createPushSecretStore } from '../src/services/push-secret-store.js'
import { fetchUoaTeamDirectory } from '../src/services/uoa-team-directory.js'

type ReportEvent = Parameters<NonNullable<Parameters<typeof initNodeErrorReporting>[0]['onEvent']>>[0]

const events: ReportEvent[] = []
const secret = 'private-bearer-fixture'
const email = 'fixture@example.com'
const requestData = 'private-request-fixture'
const fail = async (): Promise<never> => {
  const error = new TypeError(`Bearer ${secret} for ${email} at C:\\Users\\PrivateFixture\\vault.key`)
  // Use a portable frame to exercise the sanitizer on Windows and POSIX.
  error.stack = `${error.name}: ${error.message}\n    at fail (/Users/PrivateFixture/api/src/fault.ts:12:8)`
  throw error
}

beforeEach(() => {
  resetNodeErrorReportingForTest()
  events.length = 0
  initNodeErrorReporting({
    dsn: undefined,
    component: 'api',
    surface: 'api',
    onEvent: (event) => events.push(event),
  })
})

const assertSanitized = (event: ReportEvent | undefined): void => {
  assert.ok(event)
  const serialized = JSON.stringify(event)
  for (const value of [secret, email, requestData, 'PrivateFixture', 'vault.key']) {
    assert.ok(!serialized.includes(value), `event exposed fixture value: ${value}`)
  }
  assert.equal(event.request, undefined)
  assert.equal(event.user, undefined)
  assert.equal(event.exception?.values?.[0]?.type, 'TypeError')
  assert.equal(event.exception?.values?.[0]?.stacktrace?.frames?.[0]?.filename, 'api/src/fault.ts')
}

test('captures an unexpected HTTP exception once with the registered route template', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  registerApiErrorHandler(app)
  app.post('/api/example/:id', fail)
  app.post('/api/other/:id', fail)

  const response = await app.inject({
    method: 'POST',
    url: `/api/example/${requestData}?token=${secret}`,
    payload: { email },
    headers: { authorization: `Bearer ${secret}` },
  })

  assert.equal(response.statusCode, 500)
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.['phase'], 'http_error_handler')
  assert.equal(events[0]?.tags?.['route_template'], '/api/example/:id')
  assert.equal(events[0]?.tags?.['status_code'], '500')
  assertSanitized(events[0])

  await app.inject({ method: 'POST', url: '/api/other/record' })
  assert.equal(events.length, 2)
  assert.equal(events[1]?.tags?.['route_template'], '/api/other/:id')
})

test('captures an explicit 5xx and excludes aborts, validation, auth, rate limits and quota', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  registerApiErrorHandler(app)
  app.get('/handled', async (_request, reply) => reply.code(503).send({ secret }))
  app.get('/abort', async () => { throw new DOMException(secret, 'AbortError') })
  app.get('/validation', async () => z.number().parse(secret))
  app.get('/quota', async () => { throw Object.assign(new Error(secret), { statusCode: 507 }) })
  app.get('/denied', async (_request, reply) => reply.code(403).send())
  app.get('/rate-limit', async (_request, reply) => reply.code(429).send())

  for (const [url, status] of [
    ['/abort', 500], ['/validation', 400], ['/quota', 507], ['/denied', 403], ['/rate-limit', 429],
  ] as const) {
    assert.equal((await app.inject(url)).statusCode, status)
  }
  assert.equal(events.length, 0)
  assert.equal((await app.inject('/handled')).statusCode, 503)
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.['phase'], 'http_response')
  assert.equal(events[0]?.tags?.['route_template'], '/handled')
  assert.ok(!JSON.stringify(events).includes(secret))
})

test('retains the webhook acknowledgement when queueing fails and emits a sanitized fault', async (t) => {
  const previousSlackSecret = process.env[SLACK_SIGNING_SECRET_ENV]
  const signingSecret = 'fixture-slack-signing-secret'
  process.env[SLACK_SIGNING_SECRET_ENV] = signingSecret
  t.after(() => {
    if (previousSlackSecret === undefined) delete process.env[SLACK_SIGNING_SECRET_ENV]
    else process.env[SLACK_SIGNING_SECRET_ENV] = previousSlackSecret
  })

  const app = Fastify()
  t.after(() => app.close())
  registerApiErrorHandler(app)
  registerCommsWebhookRoutes(app, { prisma: { $executeRaw: fail } } as unknown as RouteDeps)

  const timestamp = String(Math.floor(Date.now() / 1000))
  const rawBody = JSON.stringify({ email })
  const signature = `v0=${createHmac('sha256', signingSecret).update(`v0:${timestamp}:${rawBody}`, 'utf8').digest('hex')}`
  const response = await app.inject({
    method: 'POST',
    url: `/api/comms/webhooks/slack?token=${secret}`,
    headers: {
      'content-type': 'application/json',
      'x-slack-request-timestamp': timestamp,
      'x-slack-signature': signature,
    },
    payload: rawBody,
  })

  assert.equal(response.statusCode, 200)
  assert.deepEqual(response.json(), { ok: true })
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.['fault_code'], 'comms_enqueue_failed')
  assertSanitized(events[0])
})

test('captures the actual failure during a maintenance sweep', async () => {
  const lockPool = {
    connect: async () => ({ query: fail, release: () => undefined }),
  }
  await runRefreshCredentialSweep({} as RouteDeps['prisma'], lockPool)
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.['fault_code'], 'expired_refresh_credentials_sweep_failed')
  assertSanitized(events[0])
})

test('catches an asynchronous activity WebSocket failure and closes with 1011', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  await app.register(websocket)
  app.addHook('onRequest', async (request) => {
    request.actorContext = actorContext
  })
  registerActivityRoutes(app, {
    filterAuthorizedScopes: fail,
    realtimeHub: {
      registerWsConnection: () => 'fixture',
      admitsWsSession: async () => true,
      removeWsConnection: () => undefined,
    },
  } as unknown as RouteDeps)
  await app.ready()

  const socket = await app.injectWS(`/api/v1/messaging/activity?token=${secret}`)
  t.after(() => socket.terminate())
  const reply = once(socket, 'message')
  socket.send('invalid JSON')
  const [message] = await reply
  assert.equal(JSON.parse(String(message)).code, 'INVALID_JSON')
  assert.equal(events.length, 0)

  const closed = once(socket, 'close')
  socket.send(JSON.stringify({ type: 'set_subscriptions', scopes: [] }))
  const [code] = await closed
  assert.equal(code, 1011)
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.['route_template'], '/api/v1/messaging/activity')
  assert.equal(events[0]?.tags?.['fault_code'], 'activity_message_failed')
  assertSanitized(events[0])
})

test('reports a drain timeout before exiting nonzero', async () => {
  const lifecycle = createLifecycleState()
  const exits: number[] = []
  await runShutdown('SIGTERM', {
    app: { close: () => new Promise<void>(() => {}) } as unknown as Parameters<typeof runShutdown>[1]['app'],
    hub: { closeLiveConnections: () => undefined },
    lifecycle,
    timeoutMs: 1,
    exit: ((code: number) => { exits.push(code) }) as (code: number) => never,
    log: () => undefined,
  })
  assert.equal(lifecycle.draining, true)
  assert.deepEqual(exits, [1])
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.['fault_code'], 'drain_timeout')
})

const actorContext = {
  actor: { actorId: 'fixture-user', actorType: 'user' },
  actionContext: { requestId: requestData },
  tenant: { organizationId: 'fixture-org', teamId: 'fixture-team' },
} as AuthorizedActionContext

test('loads the env file before deciding whether API error reporting is enabled', (t) => {
  const dir = mkdtempSync(join(tmpdir(), 'nessie-api-reporting-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const file = join(dir, '.env')
  writeFileSync(file, 'NESSIE_API_SENTRY_DSN=https://0123456789abcdef@example.invalid/1\nSENTRY_ENVIRONMENT=fixture\n')
  const instrumentUrl = new URL('../src/instrument.ts', import.meta.url).href
  const env: NodeJS.ProcessEnv = { ...process.env, SENTRY_ENVIRONMENT: 'process-override' }
  for (const key of ['SENTRY_DSN', 'NESSIE_SENTRY_DSN', 'NESSIE_API_SENTRY_DSN']) {
    delete env[key]
  }
  execFileSync(process.execPath, ['--import', 'tsx', '--input-type=module', '--eval', `
    import assert from 'node:assert/strict'
    import { getGlobalNodeReporter } from '@nessie/error-reporting/node'
    import { initApiErrorReporting } from ${JSON.stringify(instrumentUrl)}
    assert.equal(process.env.NESSIE_API_SENTRY_DSN, undefined)
    initApiErrorReporting(process.argv[1])
    assert.equal(getGlobalNodeReporter().enabled, true)
    assert.equal(process.env.SENTRY_ENVIRONMENT, 'process-override')
  `, '--', file], { cwd: fileURLToPath(new URL('..', import.meta.url)), env, timeout: 10_000 })
})

test('standalone reconciliation reports once and flushes before its nonzero exit', () => {
  const preload = `
    import { initNodeErrorReporting } from ${JSON.stringify(import.meta.resolve('@nessie/error-reporting/node'))}
    const reporter = initNodeErrorReporting({
      dsn: undefined, component: 'api', surface: 'api',
      onEvent: (event) => console.log('fault:' + event.tags.fault_code),
    })
    reporter.flush = async (timeout) => {
      await new Promise((resolve) => setImmediate(resolve))
      console.log('flush:' + timeout)
      return true
    }
  `
  const run = spawnSync(process.execPath, ['--import', 'tsx', '--import',
    `data:text/javascript,${encodeURIComponent(preload)}`, 'src/db/reconcile-cli.ts'], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env: { ...process.env, NESSIE_MODE: 'fixture-invalid-mode' },
    encoding: 'utf8', timeout: 15_000,
  })
  assert.equal(run.status, 1, run.stderr)
  assert.deepEqual(run.stdout.trim().split(/\r?\n/), ['fault:reconcile_failed', 'flush:2000'])
})

test('reports the audit write failure and preserves the mutation acknowledgement', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  app.post('/fixture', async (_request, reply) => {
    await emitAuditEvent({ $transaction: fail } as unknown as RouteDeps['prisma'], {
      actorContext,
      action: 'kb.page.created',
      resourceType: 'private-audit-resource',
      metadata: { fixture: 'private-audit-metadata' },
      outcome: 'success',
    })
    return reply.code(201).send({ saved: true })
  })
  const response = await app.inject({ method: 'POST', url: '/fixture' })
  assert.equal(response.statusCode, 201)
  assert.deepEqual(response.json(), { saved: true })
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.['fault_code'], 'audit_write_failed')
  assert.ok(!JSON.stringify(events).includes('private-audit-'))
  assertSanitized(events[0])
})

for (const lane of ['thread', 'user'] as const) {
  test(`reports live ${lane} replay failures and skips streams that closed during the read`, async () => {
    const response = { once: () => undefined, write: () => true }
    const thread: ThreadSseConnection = {
      kind: 'thread', lastSequence: 0, pending: [], response, hydrating: false,
      saturated: false, threadId: requestData, viewer: null, channelId: null,
    }
    const user: UserSseConnection = {
      kind: 'user', lastEventId: 0n, pending: [], response, hydrating: false, scopes: [],
      organizationId: requestData, userId: requestData, channelIds: new Set(),
    }
    const connection = lane === 'thread' ? thread : user
    const threadSseConnections = new Set(lane === 'thread' ? [thread] : [])
    const userSseConnections = new Set(lane === 'user' ? [user] : [])
    const sessions = createSseSessionLifetime(threadSseConnections, userSseConnections)
    const register = () => {
      connection.hydrating = false
      if (lane === 'thread') threadSseConnections.add(thread)
      else userSseConnections.add(user)
    }
    const hydration = createConnectionHydration({
      logger: { warn: () => undefined },
      threadSseConnections,
      userSseConnections,
      sessions,
      resetConnectionGates: () => undefined,
      canReadThread: async () => true,
      canReadUserReplay: async () => true,
      transport: {
        listThreadEvents: async () => {
          await Promise.resolve()
          return fail()
        },
        listRealtimeEventsAfter: async () => {
          await Promise.resolve()
          return fail()
        },
      },
    })
    const resync = hydration.resyncRegisteredConnections()
    sessions.close(connection)
    await resync
    assert.equal(events.length, 0)

    register()
    await hydration.resyncRegisteredConnections()
    assert.equal(threadSseConnections.size + userSseConnections.size, 0)
    assert.equal(events.length, 1)
    assert.equal(events[0]?.tags?.['fault_code'], 'realtime_replay_failed')
    assertSanitized(events[0])
  })
}

for (const disconnect of ['viewer', 'provider'] as const) {
  test(`canvas reports a ${disconnect} disconnect only when the provider drops the socket`, async (t) => {
    const app = Fastify()
    t.after(() => app.close())
    await app.register(websocket)
    app.addHook('onRequest', async (request) => { request.actorContext = actorContext })
    const cdpClosed = Promise.withResolvers<void>()
    const frameStarted = Promise.withResolvers<void>()
    const frame = Promise.withResolvers<Record<string, unknown>>()
    const disconnectCdp = async () => {
      await fail().catch(frame.reject)
      cdpClosed.resolve()
    }
    registerBrowserCloudCanvasRoutes(app, {
      authenticateRequest: async () => ({ actorContext }),
      browserCanvasOperations: {
        agentHasBrowserOpenGrant: async () => true,
        attachOwnedPage: async () => 'page',
        liveTabs: async () => [],
        connectCdp: async () => ({
          attachToPage: async () => 'page',
          call: async (method: string) => {
            if (method !== 'Page.captureScreenshot') return {}
            frameStarted.resolve()
            return frame.promise
          },
          close: () => { void disconnectCdp() },
          closed: cdpClosed.promise,
          targets: async () => [],
        }),
        loadSessionCapability: async () => ({ connectUrl: 'wss://fixture.invalid' }),
        loadViewableSession: async () => ({
          id: requestData, status: 'active', expiresAt: new Date(Date.now() + 60_000),
          viewport: { width: 800, height: 600 },
        }),
      },
      prisma: {},
    } as unknown as RouteDeps)
    await app.ready()
    const socket = await app.injectWS(`/api/v1/executors/browser-sessions/${requestData}/canvas`)
    t.after(() => socket.terminate())
    await frameStarted.promise
    const closed = once(socket, 'close')
    if (disconnect === 'viewer') socket.close(1000)
    else await disconnectCdp()
    const [code] = await closed
    await cdpClosed.promise
    await new Promise<void>((resolve) => setImmediate(resolve))
    assert.equal(code, disconnect === 'viewer' ? 1000 : 1011)
    assert.equal(events.length, disconnect === 'viewer' ? 0 : 1)
    if (disconnect === 'provider') assert.equal(events[0]?.tags?.['fault_code'], 'canvas_cdp_closed')
    assert.ok(!JSON.stringify(events).includes(requestData))
  })
}

test('reports directory server, JSON and transport failures with the same fallback as throttling', async () => {
  const settings = { baseUrl: 'https://directory.example.test', domain: 'api.example.test', clientSecret: secret }
  const fetchDirectory = (fetchImpl: NonNullable<Parameters<typeof fetchUoaTeamDirectory>[3]>['fetchImpl']) =>
    fetchUoaTeamDirectory(settings as Parameters<typeof fetchUoaTeamDirectory>[0], 'https://api.example.test', secret, {
      fetchImpl,
      resolveHost: async () => ['93.184.216.34'],
    })
  assert.equal(await fetchDirectory(async () => new Response(null, { status: 429 })), undefined)
  assert.equal(events.length, 0)
  assert.equal(await fetchDirectory(async () => new Response(null, { status: 503 })), undefined)
  assert.equal(await fetchDirectory(async () => new Response('invalid JSON')), undefined)
  assert.equal(await fetchDirectory(fail), undefined)
  assert.equal(events.length, 3)
  for (const event of events) {
    assert.equal(event.tags?.['fault_code'], 'uoa_team_directory_read_failed')
  }
  assert.ok(!JSON.stringify(events).includes(secret))
})

test('retains the userinfo status and treats access refusals and throttling as expected', async () => {
  const { createHash } = await import('node:crypto')
  const { exportJWK, generateKeyPair, SignJWT } = await import('jose')
  const { privateKey, publicKey } = await generateKeyPair('RS256')
  const jwk = await exportJWK(publicKey)
  const nonce = createHash('sha256').update('verifier').digest('base64url')
  const idToken = await new SignJWT({ sub: 'fixture-sub', nonce })
    .setProtectedHeader({ alg: 'RS256', kid: 'fixture-k1', typ: 'JWT' })
    .setIssuer('https://idp.example.test')
    .setAudience('fixture')
    .setIssuedAt()
    .setExpirationTime('5m')
    .sign(privateKey)
  const provider = {
    providerId: 'fixture', type: 'oidc', clientId: 'fixture', clientSecret: secret,
    issuerUrl: 'https://idp.example.test', scopes: [],
  } as Parameters<typeof exchangeExternalAuthCode>[0]
  for (const status of [401, 403, 429, 503]) {
    await assert.rejects(exchangeExternalAuthCode(provider, {
      code: secret, codeVerifier: 'verifier', redirectUri: 'https://admin.example.test/callback',
    }, {
      resolveHost: async () => ['93.184.216.34'],
      fetchImpl: async (input) => {
        const path = new URL(String(input)).pathname
        if (path.includes('openid-configuration')) return Response.json({
          jwks_uri: 'https://idp.example.test/.well-known/jwks.json',
          token_endpoint: 'https://idp.example.test/token',
          userinfo_endpoint: 'https://idp.example.test/userinfo',
        })
        if (path.includes('jwks.json')) {
          return Response.json({ keys: [{ ...jwk, kid: 'fixture-k1', alg: 'RS256', use: 'sig' }] })
        }
        if (path === '/token') return Response.json({ access_token: secret, id_token: idToken })
        return new Response(null, { status })
      },
    }), (error: unknown) => {
      assert.equal((error as { statusCode: number }).statusCode, status)
      assert.equal(error instanceof AuthExchangeRejectedError, status < 500)
      return true
    })
  }
})

test('returns 204 after logout revocation when the replica broadcast fails', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  const revoked: string[] = []
  const sid = 'private-session-fixture'
  const { token } = await issueSessionToken({
    sub: 'fixture-user', org: 'fixture-org', proj: 'fixture-project', team: 'fixture-team',
    providerType: 'uoa', providerId: 'fixture-provider', roles: ['owner'], tv: 1,
  }, secret, 3600, sid)
  registerAuthLogoutRoute(app, {
    authSecret: secret,
    getAuthorizationToken: () => token,
    invalidateSessionRevocationCache: (sessionId) => revoked.push(sessionId),
    prisma: {} as RouteDeps['prisma'],
    publishSessionRevocation: fail,
  }, {
    clearPresence: async () => undefined,
    revokeByRefreshToken: async () => null,
    revokeSession: async () => 1,
  })
  const response = await app.inject({ method: 'DELETE', url: '/api/auth/session' })
  assert.equal(response.statusCode, 204)
  assert.deepEqual(revoked, [sid])
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.['fault_code'], 'session_revocation_broadcast_failed')
  assert.ok(!JSON.stringify(events).includes(sid))
  assertSanitized(events[0])
})

test('reports registry synchronization failure and retains the accepted response', async (t) => {
  const app = Fastify()
  t.after(() => app.close())
  const pendingRun = Promise.withResolvers<never>()
  registerAppsRegistryRoutes(app, {
    requireActorContext: () => actorContext,
    requireSuperAdmin: async () => true,
    prisma: { mcpRegistrySyncRun: { create: () => pendingRun.promise } },
  } as unknown as RouteDeps)
  const response = await app.inject({ method: 'POST', url: '/api/v1/integrations/admin/mcp-registry/sync' })
  assert.equal(response.statusCode, 202)
  assert.equal(response.json().data.started, true)
  await fail().catch(pendingRun.reject)
  await new Promise<void>((resolve) => setImmediate(resolve))
  assert.equal(events.length, 1)
  assert.equal(events[0]?.tags?.['fault_code'], 'mcp_registry_sync_failed')
  assertSanitized(events[0])
})

test('reports extraction enqueue failures without interrupting callers', async () => {
  const prisma = {
    $executeRaw: fail,
    modelPricingProfile: { findMany: fail },
    inferenceProvider: { findFirst: fail },
  } as unknown as RouteDeps['prisma']
  await withKnowledgeInferenceActorContext(actorContext, () => enqueueKnowledgeExtract(prisma, {
    organizationId: actorContext.tenant.organizationId, pageId: requestData, versionId: requestData,
    attachmentId: requestData, filename: 'fixture.pdf', mime: 'application/pdf',
  }))
  assert.deepEqual(events.map((event) => event.tags?.['fault_code']), [
    'knowledge_extract_enqueue_failed',
  ])
  events.forEach(assertSanitized)
})

test('reports failed credential cleanup and rewrap while retaining the decrypted credential', async () => {
  const keys = { old: 'fixture-old-key', active: 'fixture-active-key' }
  const stored = encryptWithKeyRing({ activeVersion: 'old', keys }, AT_REST_SECRET_PURPOSE.pushCredential, secret)
  const prisma = {
    mcpOAuthSecret: { deleteMany: fail, findUnique: async () => stored, updateMany: fail },
  } as unknown as RouteDeps['prisma']
  const ring = { activeVersion: 'active', keys }
  await createDashboardCredentialStore(prisma, ring).delete('secret_dashboard_fixture')
  assert.equal(await createPushSecretStore(prisma, ring).resolve('secret_push_fixture'), secret)
  assert.deepEqual(events.map((event) => event.tags?.['fault_code']), [
    'dashboard_credential_delete_failed', 'push_credential_rewrap_failed',
  ])
  events.forEach(assertSanitized)
})
