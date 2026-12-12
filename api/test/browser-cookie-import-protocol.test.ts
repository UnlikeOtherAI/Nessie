import assert from 'node:assert/strict'
import { createHash, generateKeyPairSync, sign } from 'node:crypto'
import test from 'node:test'

import { canonicalExecutorPayload, type ExecutorDaemonControlType } from '@nessie/executor-manage'
import { canonicalExecutorJson } from '@nessie/schemas'
import Fastify from 'fastify'

import { registerGlobalAuthHook } from '../src/lib/global-auth-hook.js'
import { registerBrowserCookieImportRoutes } from '../src/routes/browser-cookie-imports.js'

const executorId = '11111111-1111-4111-8111-111111111111'
const requestId = '22222222-2222-4222-8222-222222222222'
const origin = 'https://example.test'
const now = (): string => new Date().toISOString()

type ImportState = 'pending' | 'importing' | 'imported'

const protocolHarness = (connectionEpoch = '7') => {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519')
  const publicDer = publicKey.export({ format: 'der', type: 'spki' })
  let imports = 0
  let authenticateCalls = 0
  let state: ImportState = 'pending'
  const row = {
    scopeKind: 'browser_cookie_import',
    scopeId: executorId,
    operationKey: requestId,
    id: requestId,
    organizationId: 'org-1',
    status: 'pending' as ImportState,
    expiresAt: new Date(Date.now() + 60_000),
    createdAt: new Date(),
    payload: {
      actorId: 'user-1',
      billingIdentity: { subject: 'subject-1', organizationId: 'org-1', teamId: 'team-1', tokenVersion: 1,
        assuranceCredentialId: '33333333-3333-4333-8333-333333333333' },
      agentId: 'agent-1',
      origins: [origin],
      // The personal store's team, recorded when the import was offered.
      teamId: 'team-1' as string | null,
      threadId: 'thread-1',
      claimedAt: null as string | null,
      importedAt: null as string | null,
      errorCode: null as string | null,
    },
  }
  const prisma = {
    $executeRaw: async (): Promise<number> => 1,
    $transaction: async <Result>(action: (tx: unknown) => Promise<Result>): Promise<Result> => action(prisma),
    operationReceipt: {
      findFirst: async (input: { where: { operationKey?: string; status: ImportState } }) => {
        if (input.where.operationKey && input.where.operationKey !== requestId) return null
        return input.where.status === state ? row : null
      },
      update: async (input: { data: { status?: ImportState; payload?: typeof row.payload } }) => {
        if (input.data.status) state = input.data.status
        if (input.data.payload) row.payload = input.data.payload
        return row
      },
      updateMany: async (input: { data: { status?: ImportState; payload?: typeof row.payload }; where: { status: ImportState } }) => {
        if (input.where.status !== state) return { count: 0 }
        if (input.data.status) state = input.data.status
        if (input.data.payload) row.payload = input.data.payload
        return { count: 1 }
      },
    },
    executor: {
      findUnique: async () => ({
        activeConnectionEpoch: BigInt(connectionEpoch),
        id: executorId,
        lastSeenAt: new Date(),
        machinePublicKey: publicDer.subarray(-32).toString('base64url'),
        organizationId: 'org-1',
        pairingOwnerUserId: 'user-1',
        scopeKind: 'private',
        status: 'online',
      }),
      update: async () => ({ id: executorId }),
      updateMany: async () => ({ count: 0 }),
    },
  }
  const signature = (
    type: ExecutorDaemonControlType,
    payload: Record<string, unknown>,
  ): string => sign(
    null,
    Buffer.from(canonicalExecutorPayload(`nessie.executor.daemon.${type}.v1`, payload)),
    privateKey,
  ).toString('base64url')
  return {
    app: Fastify(),
    imports: () => imports,
    prisma,
    signature,
    state: () => state,
    authenticateCalls: () => authenticateCalls,
    authenticate: async () => { authenticateCalls += 1 },
    importer: async () => { imports += 1 },
  }
}

const signedPoll = (
  harness: ReturnType<typeof protocolHarness>,
  epoch = '7',
) => {
  const observedAt = now()
  const payload = { connectionEpoch: epoch, executorId, observedAt }
  return { ...payload, signature: harness.signature('browser_cookie_import.poll', payload) }
}

const signedUpload = (
  harness: ReturnType<typeof protocolHarness>,
  epoch = '7',
) => {
  const submittedAt = now()
  const cookies = {
    imports: [{
      cookies: [{
        domain: 'example.test', hostOnly: true, httpOnly: true, name: 'session', path: '/',
        sameSite: 'lax', secure: true, session: true, value: 'synthetic-cookie-value',
      }],
      origin,
    }],
    version: 1 as const,
  }
  const payloadDigest = `sha256:${createHash('sha256').update(canonicalExecutorJson(cookies)).digest('hex')}`
  const payload = {
    connectionEpoch: epoch, cookies, executorId, payloadDigest, requestId,
    selectedOrigins: [origin], submittedAt,
  }
  return { ...payload, signature: harness.signature('browser_cookie_import.upload', payload) }
}

const appWithProtocol = async (harness: ReturnType<typeof protocolHarness>) => {
  registerGlobalAuthHook(harness.app, {
    authenticateRequest: harness.authenticate,
    config: { api: { rateLimit: {} } } as never,
    prisma: harness.prisma,
    rateLimiter: { guard: async () => ({ allowed: true }) } as never,
  } as never)
  registerBrowserCookieImportRoutes(harness.app, {
    authSecret: 'test-auth-secret-for-cookie-import-protocol',
    browserCookieImporter: harness.importer,
    prisma: harness.prisma,
    privateImportTargetLoader: async () => ({ agentName: 'Private agent', agentOwnerUserId: 'user-1' }),
  } as never)
  await harness.app.ready()
  return harness.app
}

test('signed cookie import daemon calls bypass global session auth and can be used once', async () => {
  const harness = protocolHarness()
  const app = await appWithProtocol(harness)
  try {
    const poll = await app.inject({
      method: 'POST', url: '/api/executor-daemon/browser-cookie-imports/pending', payload: signedPoll(harness),
    })
    assert.equal(poll.statusCode, 200)
    assert.equal(poll.json().data.offer.requestId, requestId)
    assert.equal(harness.authenticateCalls(), 0)

    const first = await app.inject({
      method: 'POST', url: '/api/executor-daemon/browser-cookie-imports/upload', payload: signedUpload(harness),
    })
    assert.equal(first.statusCode, 200)
    assert.deepEqual(first.json().data, { status: 'imported' })
    assert.equal(first.body.includes('synthetic-cookie-value'), false)
    assert.equal(harness.imports(), 1)
    assert.equal(harness.state(), 'imported')

    const replay = await app.inject({
      method: 'POST', url: '/api/executor-daemon/browser-cookie-imports/upload', payload: signedUpload(harness),
    })
    assert.equal(replay.statusCode, 409)
    assert.equal(replay.json().error.code, 'BROWSER_COOKIE_IMPORT_UNAVAILABLE')
    assert.equal(harness.imports(), 1)
    assert.equal(harness.authenticateCalls(), 0)
  } finally {
    await app.close()
  }
})

test('an offer that recorded no team never reaches a store', async () => {
  const harness = protocolHarness()
  const offer = await harness.prisma.operationReceipt.findFirst({ where: { status: 'pending' } })
  if (offer) Object.assign(offer.payload, { teamId: null })
  const app = await appWithProtocol(harness)
  try {
    const upload = await app.inject({
      method: 'POST', url: '/api/executor-daemon/browser-cookie-imports/upload', payload: signedUpload(harness),
    })
    assert.equal(upload.statusCode, 409)
    assert.equal(upload.json().error.code, 'BROWSER_COOKIE_IMPORT_UNAVAILABLE')
    assert.equal(harness.imports(), 0)
    assert.equal(harness.state(), 'pending')
  } finally {
    await app.close()
  }
})

test('a signed import request from a fenced connection epoch is refused', async () => {
  const harness = protocolHarness('8')
  const app = await appWithProtocol(harness)
  try {
    const response = await app.inject({
      method: 'POST', url: '/api/executor-daemon/browser-cookie-imports/pending', payload: signedPoll(harness, '7'),
    })
    assert.equal(response.statusCode, 401)
    assert.equal(response.json().error.code, 'EXECUTOR_CONNECTION_FENCED')
    assert.equal(harness.authenticateCalls(), 0)
  } finally {
    await app.close()
  }
})
