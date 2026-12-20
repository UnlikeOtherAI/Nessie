import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import {
  clearConnectors,
  registerConnector,
  sealSecret,
} from '@nessie/comms-connect'
import {
  createGoogleConnector,
  GMAIL_READONLY_SCOPE,
  type FetchLike,
} from '@nessie/comms-google'
import {
  executeCommsIncrementalSweepJob,
  executeCommsIncrementalSyncJob,
  renewCommsSubscriptions,
} from '../src/control/comms-sync.js'

const ENCRYPTION_SECRET = 'test-comms-secret'
const CONNECTION_ID = '11111111-1111-4111-8111-111111111111'
const JOB_ID = '22222222-2222-4222-8222-222222222222'

type JobRow = {
  id: string
  connectionId: string
  resourceId: string | null
  phase: 'history' | 'incremental' | 'reconciliation'
  cursor: string | null
  oldestImportedAt: Date | null
  newestImportedAt: Date | null
  status: 'pending' | 'running' | 'completed' | 'failed'
  retryCount: number
  lastError: string | null
  createdAt: Date
}

type ConnectionRow = {
  id: string
  organizationId: string
  ownerUserId: string
  teamId: string | null
  authorizationOrigin: unknown
  provider: 'google'
  externalTenantId: string
  externalUserId: string
  status: 'active' | 'needs_reauthorization' | 'disconnected' | 'error'
  grantedScopes: string[]
  disabledCapabilities: string[]
  authorizationRevision: number
  pollIntervalMinutes: number | null
  lastMailReconciledAt: Date | null
  initialSyncCompletedAt: Date | null
  lastSuccessfulSyncAt: Date | null
  subscriptions: Array<{
    externalSubscriptionId: string
    expiresAt: Date
    clientState: string | null
  }>
  credential: {
    accessTokenCiphertext: string
    refreshTokenCiphertext: string | null
    expiresAt: Date | null
    updatedAt: Date
  }
}

type FakeState = {
  connection: ConnectionRow
  job: JobRow
  queuedRaw: unknown[]
}

const makeState = (disabledCapabilities: string[] = []): FakeState => ({
  connection: {
    id: CONNECTION_ID,
    organizationId: '33333333-3333-4333-8333-333333333333',
    ownerUserId: '44444444-4444-4444-8444-444444444444',
    teamId: null,
    authorizationOrigin: null,
    provider: 'google',
    externalTenantId: 'cloud-identity@example.test',
    externalUserId: 'cloud-identity@example.test',
    status: 'active',
    grantedScopes: [GMAIL_READONLY_SCOPE],
    disabledCapabilities: [...disabledCapabilities],
    authorizationRevision: 1,
    pollIntervalMinutes: 10,
    lastMailReconciledAt: null,
    initialSyncCompletedAt: null,
    lastSuccessfulSyncAt: null,
    subscriptions: [],
    credential: {
      accessTokenCiphertext: sealSecret(ENCRYPTION_SECRET, 'access-token', 'comms.credential'),
      refreshTokenCiphertext: sealSecret(ENCRYPTION_SECRET, 'refresh-token', 'comms.credential'),
      expiresAt: null,
      updatedAt: new Date('2026-09-01T00:00:00Z'),
    },
  },
  job: {
    id: JOB_ID,
    connectionId: CONNECTION_ID,
    resourceId: null,
    phase: 'incremental',
    cursor: null,
    oldestImportedAt: null,
    newestImportedAt: null,
    status: 'pending',
    retryCount: 0,
    lastError: null,
    createdAt: new Date('2026-09-01T00:00:00Z'),
  },
  queuedRaw: [],
})

const makeFakePrisma = (state: FakeState): PrismaClient =>
  ({
    $transaction: (write: (client: PrismaClient) => Promise<void>) => write(makeFakePrisma(state)),
    $executeRaw: (query: unknown) => {
      state.queuedRaw.push(query)
      return Promise.resolve(1)
    },
    $queryRaw: () => Promise.resolve([]),
    organization: { findUnique: () => Promise.resolve({ externalOrgId: null }) },
    user: { findUnique: () => Promise.resolve({ uoaSub: null }) },
    organizationMember: { findFirst: () => Promise.resolve({ id: 'member-1' }) },
    mailboxShareRequest: { deleteMany: () => Promise.resolve({ count: 0 }) },
    commsConnection: {
      findMany: () => Promise.resolve([state.connection]),
      findUnique: () => Promise.resolve(state.connection),
      updateMany: ({ data }: { data: Partial<ConnectionRow> }) => {
        Object.assign(state.connection, data)
        return Promise.resolve({ count: state.connection.status === 'active' ? 1 : 0 })
      },
      update: ({
        data,
      }: {
        data: Partial<ConnectionRow> & { authorizationRevision?: { increment: number } }
      }) => {
        const { authorizationRevision, ...rest } = data
        Object.assign(state.connection, rest)
        if (authorizationRevision && typeof authorizationRevision.increment === 'number') {
          state.connection.authorizationRevision += authorizationRevision.increment
        }
        return Promise.resolve(state.connection)
      },
    },
    commsSyncJob: {
      findFirst: ({
        where,
      }: {
        where: { phase?: string; status?: string | { not: string }; resourceId?: string | null }
      }) => {
        const matches = (!where.phase || where.phase === state.job.phase)
          && (where.status === undefined || (typeof where.status === 'string'
            ? state.job.status === where.status
            : state.job.status !== where.status.not))
          && (where.resourceId === undefined || where.resourceId === state.job.resourceId)
        return Promise.resolve(matches ? state.job : null)
      },
      create: ({ data }: { data: Partial<JobRow> }) => {
        Object.assign(state.job, data)
        return Promise.resolve(state.job)
      },
      update: ({ data }: { data: Partial<JobRow> & { retryCount?: unknown } }) => {
        const patch: Partial<JobRow> = { ...(data as Partial<JobRow>) }
        const rc = data.retryCount
        if (rc && typeof rc === 'object' && 'increment' in rc) {
          patch.retryCount = state.job.retryCount + (rc as { increment: number }).increment
        }
        Object.assign(state.job, patch)
        return Promise.resolve(state.job)
      },
    },
  }) as unknown as PrismaClient

const stubFetch = (status: number, body: unknown): FetchLike =>
  async () => ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
    text: async () => JSON.stringify(body),
  })

const registerGoogleWith = (fetch: FetchLike) => {
  registerConnector('google', () =>
    createGoogleConnector({
      clientId: 'test-client-id',
      fetch,
      pubsubTopic: 'projects/test/topics/gmail',
    }),
  )
}

afterEach(() => {
  clearConnectors()
})

test('Google 400 failedPrecondition disables gmail.read, stops retries, and halts future sweeps', async () => {
  for (const payload of [
    {
      error: {
        code: 400,
        message: 'Mail service not enabled',
        status: 'FAILED_PRECONDITION',
        errors: [{ domain: 'global', message: 'Mail service not enabled', reason: 'failedPrecondition' }],
      },
    },
    {
      error: {
        code: 400,
        message: 'Precondition failed',
        status: 'FAILED_PRECONDITION',
      },
    },
  ]) {
    clearConnectors()
    const state = makeState(['calendar.write'])
    const prisma = makeFakePrisma(state)
    registerGoogleWith(stubFetch(400, payload))

    // Must not rethrow: permanent lack of Gmail must not retry or dead-letter.
    await executeCommsIncrementalSyncJob(
      { prisma, encryptionSecret: ENCRYPTION_SECRET },
      { connectionId: CONNECTION_ID },
    )

    assert.equal(state.connection.status, 'active')
    assert.deepEqual(state.connection.disabledCapabilities, ['calendar.write', 'gmail.read'])
    assert.equal(state.connection.authorizationRevision, 2)
    assert.equal(state.job.status, 'failed')
    assert.equal(state.job.retryCount, 0)
    assert.match(state.job.lastError ?? '', /mail sync disabled/i)

    // Subsequent sweeps see gmail.read disabled and enqueue nothing.
    await executeCommsIncrementalSweepJob(
      { prisma },
      { provider: 'google', bucket: 42 },
    )
    assert.equal(state.queuedRaw.length, 0)
  }
})

test('transient 5xx/429 and 401/403 Gmail errors do not disable gmail.read and still rethrow', async () => {
  for (const [status, body] of [
    [500, { error: { code: 500, message: 'Internal error', status: 'INTERNAL' } }],
    [429, { error: { code: 429, message: 'Rate limit', errors: [{ reason: 'rateLimitExceeded' }] } }],
    [401, { error: { code: 401, message: 'Invalid credentials', status: 'UNAUTHENTICATED' } }],
    [403, { error: { code: 403, message: 'Forbidden', errors: [{ reason: 'insufficientPermissions' }] } }],
  ] as const) {
    clearConnectors()
    const state = makeState()
    const prisma = makeFakePrisma(state)
    registerGoogleWith(stubFetch(status, body))

    await assert.rejects(
      executeCommsIncrementalSyncJob(
        { prisma, encryptionSecret: ENCRYPTION_SECRET },
        { connectionId: CONNECTION_ID },
      ),
    )

    assert.deepEqual(state.connection.disabledCapabilities, [])
    assert.equal(state.connection.status, 'active')
    assert.equal(state.job.status, 'failed')
    assert.equal(state.job.retryCount, 1)
  }
})

test('watch renewal disables gmail.read when Google answers 400 failedPrecondition', async () => {
  const state = makeState()
  const prisma = makeFakePrisma(state)
  registerGoogleWith(stubFetch(400, {
    error: {
      code: 400,
      message: 'Mail service not enabled',
      status: 'FAILED_PRECONDITION',
      errors: [{ domain: 'global', message: 'Mail service not enabled', reason: 'failedPrecondition' }],
    },
  }))

  await renewCommsSubscriptions(
    { prisma, encryptionSecret: ENCRYPTION_SECRET },
    { connectionId: CONNECTION_ID },
  )

  assert.equal(state.connection.status, 'active')
  assert.deepEqual(state.connection.disabledCapabilities, ['gmail.read'])
})
