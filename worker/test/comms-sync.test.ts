import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import type { PrismaClient } from '@prisma/client'
import {
  clearConnectors,
  registerConnector,
  sealSecret,
  SyncCursorExpiredError,
  type CommunicationsConnector,
  type ConnectorConnectionContext,
  type CredentialBundle,
  type Resource,
  type SubscriptionDescriptor,
  type SyncResult,
} from '@nessie/comms-connect'
import {
  executeCommsIncrementalSweepJob,
  executeCommsIncrementalSyncJob,
} from '../src/control/comms-sync.js'

const ENCRYPTION_SECRET = 'test-comms-secret'
const CONNECTION_ID = '11111111-1111-1111-1111-111111111111'
const JOB_ID = '22222222-2222-2222-2222-222222222222'
const DAY_MS = 24 * 60 * 60 * 1000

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
  provider: 'slack' | 'google' | 'microsoft'
  externalTenantId: string
  externalUserId: string
  status: 'active' | 'needs_reauthorization' | 'disconnected' | 'error'
  grantedScopes: string[]
  initialSyncCompletedAt: Date | null
  lastSuccessfulSyncAt: Date | null
  credential: {
    generation: string
    accessTokenCiphertext: string
    refreshTokenCiphertext: string | null
    expiresAt: Date | null
  }
}

type FakeState = { connection: ConnectionRow; job: JobRow; ownerActive: boolean }

const makeConnection = (lastSyncAt: Date | null): ConnectionRow => ({
  id: CONNECTION_ID,
  organizationId: '33333333-3333-3333-3333-333333333333',
  ownerUserId: '44444444-4444-4444-4444-444444444444',
  provider: 'slack',
  externalTenantId: 'T1',
  externalUserId: 'U1',
  status: 'active',
  grantedScopes: ['channels:history'],
  initialSyncCompletedAt: new Date(),
  lastSuccessfulSyncAt: lastSyncAt,
  credential: {
    generation: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
    accessTokenCiphertext: sealSecret(ENCRYPTION_SECRET, 'access-token', 'comms.credential'),
    refreshTokenCiphertext: sealSecret(ENCRYPTION_SECRET, 'refresh-token', 'comms.credential'),
    expiresAt: null,
  },
})

const makeState = (lastSyncAt: Date | null): FakeState => ({
  ownerActive: true,
  connection: makeConnection(lastSyncAt),
  job: {
    id: JOB_ID,
    connectionId: CONNECTION_ID,
    resourceId: null,
    phase: 'incremental',
    cursor: 'stale-cursor',
    oldestImportedAt: null,
    newestImportedAt: null,
    status: 'pending',
    retryCount: 0,
    lastError: null,
    createdAt: new Date(),
  },
})

const makeFakePrisma = (state: FakeState): PrismaClient =>
  ({
    $queryRaw: () => Promise.resolve([]),
    $transaction: (write: (client: PrismaClient) => Promise<void>) => write(makeFakePrisma(state)),
    commsConnection: {
      updateMany: ({ data, where }: {
        data: Partial<ConnectionRow>; where: { status?: string; credential?: { generation: string } }
      }) => {
        if ((where.status && where.status !== state.connection.status)
          || (where.credential && where.credential.generation !== state.connection.credential.generation)) {
          return Promise.resolve({ count: 0 })
        }
        Object.assign(state.connection, data)
        return Promise.resolve({ count: 1 })
      },
      findUnique: () => Promise.resolve(state.connection),
      update: ({ data }: { data: Partial<ConnectionRow> }) => {
        Object.assign(state.connection, data)
        return Promise.resolve(state.connection)
      },
    },
    organization: { findUnique: () => Promise.resolve({ externalOrgId: null }) },
    user: { findUnique: () => Promise.resolve({ uoaSub: null }) },
    organizationMember: {
      findFirst: () =>
        Promise.resolve(state.ownerActive ? { id: 'member-1' } : null),
    },
    commsSyncJob: {
      findFirst: ({ where }: {
        where: { phase?: string; status?: string | { not: string }; resourceId?: string | null }
      }) => {
        const matches = (!where.phase || where.phase === state.job.phase)
          && (where.status === undefined || (typeof where.status === 'string'
            ? state.job.status === where.status : state.job.status !== where.status.not))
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
          patch.retryCount =
            state.job.retryCount + (rc as { increment: number }).increment
        }
        Object.assign(state.job, patch)
        return Promise.resolve(state.job)
      },
    },
  }) as unknown as PrismaClient

/** A connector whose incremental sync always throws the supplied error. */
const throwingConnector = (error: unknown): CommunicationsConnector => ({
  provider: 'slack',
  connect: () => Promise.reject(error),
  refreshCredentials: (): Promise<CredentialBundle> => Promise.reject(error),
  discoverResources: (): Promise<Resource[]> => Promise.resolve([]),
  runInitialSync: (): Promise<SyncResult> => Promise.reject(error),
  runIncrementalSync: (
    _connection: ConnectorConnectionContext,
  ): Promise<SyncResult> => Promise.reject(error),
  processWebhook: () => Promise.resolve([]),
  renewSubscriptions: (): Promise<SubscriptionDescriptor[]> =>
    Promise.resolve([]),
  disconnect: () => Promise.resolve(),
})

afterEach(() => {
  clearConnectors()
})

test('SyncCursorExpiredError resets the job to a bounded history re-sync', async () => {
  const lastSyncAt = new Date('2026-07-01T00:00:00.000Z')
  const state = makeState(lastSyncAt)
  registerConnector('slack', () =>
    throwingConnector(new SyncCursorExpiredError()),
  )

  // Must not rethrow: the queue should not retry a dead cursor.
  await executeCommsIncrementalSyncJob(
    { prisma: makeFakePrisma(state), encryptionSecret: ENCRYPTION_SECRET },
    { connectionId: CONNECTION_ID },
  )

  assert.equal(state.job.status, 'pending')
  assert.equal(state.job.phase, 'history')
  assert.equal(state.job.cursor, null)
  assert.equal(state.job.newestImportedAt, null)
  // Seeded from lastSuccessfulSyncAt minus a 1-day overlap.
  assert.equal(
    state.job.oldestImportedAt?.getTime(),
    lastSyncAt.getTime() - DAY_MS,
  )
  // The connection is untouched — the credential is still valid.
  assert.equal(state.connection.status, 'active')
})

test('SyncCursorExpiredError with no prior sync seeds a null window', async () => {
  const state = makeState(null)
  registerConnector('slack', () =>
    throwingConnector(new SyncCursorExpiredError()),
  )

  await executeCommsIncrementalSyncJob(
    { prisma: makeFakePrisma(state), encryptionSecret: ENCRYPTION_SECRET },
    { connectionId: CONNECTION_ID },
  )

  assert.equal(state.job.status, 'pending')
  assert.equal(state.job.phase, 'history')
  assert.equal(state.job.oldestImportedAt, null)
})

test('needsReauthorization parks the connection and fails without retry', async () => {
  const state = makeState(new Date())
  const reauthError = Object.assign(new Error('token_revoked'), {
    needsReauthorization: true,
  })
  registerConnector('slack', () => throwingConnector(reauthError))

  // Must not rethrow: retrying dead credentials is pointless.
  await executeCommsIncrementalSyncJob(
    { prisma: makeFakePrisma(state), encryptionSecret: ENCRYPTION_SECRET },
    { connectionId: CONNECTION_ID },
  )

  assert.equal(state.connection.status, 'needs_reauthorization')
  assert.equal(state.job.status, 'failed')
  assert.match(state.job.lastError ?? '', /reauthorization required/i)
})

test('a deactivated owner stops the sync before touching the connector', async () => {
  const state = makeState(new Date())
  state.ownerActive = false
  let syncCalled = false
  registerConnector('slack', () => {
    syncCalled = true
    return throwingConnector(new Error('should never run'))
  })

  // Must not rethrow and must not run the connector: a removed maintainer's
  // connection loses access instantly, like every other revocation surface.
  await executeCommsIncrementalSyncJob(
    { prisma: makeFakePrisma(state), encryptionSecret: ENCRYPTION_SECRET },
    { connectionId: CONNECTION_ID },
  )

  assert.equal(syncCalled, false)
  // The job is left untouched (still pending) — no work was attempted.
  assert.equal(state.job.status, 'pending')
  assert.equal(state.connection.status, 'active')
})

test('an ordinary error still fails the job and rethrows for queue retry', async () => {
  const state = makeState(new Date())
  registerConnector('slack', () =>
    throwingConnector(new Error('transient network blip')),
  )

  await assert.rejects(
    executeCommsIncrementalSyncJob(
      { prisma: makeFakePrisma(state), encryptionSecret: ENCRYPTION_SECRET },
      { connectionId: CONNECTION_ID },
    ),
    /transient network blip/,
  )

  assert.equal(state.job.status, 'failed')
  assert.equal(state.job.retryCount, 1)
  assert.equal(state.connection.status, 'active')
})

test('the page safety cap retries from its checkpoint instead of completing early', async () => {
  const state = makeState(new Date())
  const priorSuccessfulSync = state.connection.lastSuccessfulSyncAt
  let pages = 0
  registerConnector('slack', () => ({
    ...throwingConnector(new Error('unused')),
    runIncrementalSync: async (_connection, checkpoint) => {
      pages += 1
      return {
        checkpoint: { ...checkpoint, cursor: `page-${pages}` },
        events: [],
        hasMore: true,
      }
    },
  }))

  await assert.rejects(
    executeCommsIncrementalSyncJob(
      { prisma: makeFakePrisma(state), encryptionSecret: ENCRYPTION_SECRET },
      { connectionId: CONNECTION_ID },
    ),
    /page limit reached.*retry from checkpoint/,
  )

  assert.equal(pages, 100)
  assert.equal(state.job.cursor, 'page-100')
  assert.equal(state.job.status, 'failed')
  assert.equal(state.job.retryCount, 1)
  assert.equal(state.connection.lastSuccessfulSyncAt, priorSuccessfulSync)
})

test('incremental polling selects only opted-in providers and pages past its limit', async () => {
  const ids = [
    '10000000-0000-0000-0000-000000000001',
    '10000000-0000-0000-0000-000000000002',
    '10000000-0000-0000-0000-000000000003',
  ]
  const queried: unknown[] = []
  const queued: Array<{ values?: unknown[] }> = []
  const prisma = {
    commsConnection: {
      findMany: (input: { where: { provider: string; id?: { gt: string } }; take: number }) => {
        queried.push(input)
        const after = input.where.id?.gt
        return Promise.resolve(
          ids.filter((id) => !after || id > after).slice(0, input.take).map((id) => ({ id, provider: 'microsoft', grantedScopes: ['Mail.Read'] })),
        )
      },
    },
    $executeRaw: (query: { values?: unknown[] }) => {
      queued.push(query)
      return Promise.resolve(1)
    },
  } as unknown as PrismaClient
  const polling = { ...throwingConnector(new Error('unused')), provider: 'microsoft' as const, incrementalPollingIntervalMs: 60_000 }
  registerConnector('microsoft', () => polling)
  registerConnector('slack', () => throwingConnector(new Error('unused')))

  await executeCommsIncrementalSweepJob(
    { prisma },
    { provider: 'microsoft', bucket: 7, limit: 2 },
  )

  assert.equal((queried[0] as { where: { provider: string } }).where.provider, 'microsoft')
  assert.equal(queued.length, 3) // two sync jobs plus one continuation page
  const continuation = queued.at(-1)?.values?.find(
    (value): value is string => typeof value === 'string' && value.includes('afterId'),
  )
  assert.match(continuation ?? '', /000000000002/)

  await executeCommsIncrementalSweepJob(
    { prisma },
    { provider: 'microsoft', bucket: 7, afterId: ids[1], limit: 2 },
  )
  assert.equal(queued.length, 4)

  await executeCommsIncrementalSweepJob(
    { prisma },
    { provider: 'slack', bucket: 7, limit: 2 },
  )
  assert.equal(queried.length, 2)
})


test('implicit Graph history is recovered in place through a fresh incremental cutoff', async () => {
  const state = makeState(null)
  state.connection.provider = 'microsoft'
  state.connection.grantedScopes = ['Mail.Read']
  state.connection.initialSyncCompletedAt = null
  state.job.phase = 'history'
  state.job.status = 'failed'
  state.job.cursor = JSON.stringify({ kind: 'initial', folders: [{ id: 'inbox', pageLink: 'old-history-page' }],
    folderIndex: 0 })
  let incrementalCalls = 0
  registerConnector('microsoft', () => ({
    ...throwingConnector(new Error('history must not be called')),
    provider: 'microsoft',
    runIncrementalSync: async (_connection, checkpoint) => {
      assert.equal(checkpoint.cursor, undefined)
      incrementalCalls += 1
      return { events: [], hasMore: false, checkpoint: { cursor: 'fresh-filtered-graph-delta' } }
    },
  }))
  await executeCommsIncrementalSyncJob({ prisma: makeFakePrisma(state), encryptionSecret: ENCRYPTION_SECRET },
    { connectionId: CONNECTION_ID })
  assert.equal(state.job.id, JOB_ID)
  assert.equal(state.job.phase, 'incremental')
  assert.equal(state.job.status, 'completed')
  assert.equal(incrementalCalls, 1)
  assert.ok(state.connection.initialSyncCompletedAt)
})


test('chat cursor recovery still resumes its pending historical checkpoint', async () => {
  const state = makeState(new Date())
  state.job.phase = 'history'
  state.job.cursor = null
  let initialCalls = 0
  registerConnector('slack', () => ({
    ...throwingConnector(new Error('incremental must wait for chat history recovery')),
    runInitialSync: async () => {
      initialCalls += 1
      return { events: [], hasMore: false, checkpoint: { cursor: 'chat-recovered' } }
    },
  }))
  await executeCommsIncrementalSyncJob({ prisma: makeFakePrisma(state), encryptionSecret: ENCRYPTION_SECRET },
    { connectionId: CONNECTION_ID })
  assert.equal(initialCalls, 1)
  assert.equal(state.job.id, JOB_ID)
  assert.equal(state.job.phase, 'history')
  assert.equal(state.job.status, 'completed')
})


test('legacy Graph expiry history retains a bounded missed-arrival recovery window', async () => {
  const lastSuccess = new Date('2026-10-13T01:00:00Z')
  const state = makeState(lastSuccess)
  state.connection.provider = 'microsoft'
  state.connection.grantedScopes = ['Mail.Read']
  state.connection.initialSyncCompletedAt = new Date('2026-10-13T00:00:00Z')
  state.job.phase = 'history'
  state.job.status = 'failed'
  state.job.cursor = null
  registerConnector('microsoft', () => ({ ...throwingConnector(new Error('must not enumerate full history')),
    provider: 'microsoft', runIncrementalSync: async (_connection, checkpoint) => {
      assert.equal(checkpoint.oldestImportedAt, '2026-10-13T00:00:00.000Z')
      return { events: [], hasMore: false, checkpoint: { cursor: 'bounded-graph-delta' } }
    } }))
  await executeCommsIncrementalSyncJob({ prisma: makeFakePrisma(state), encryptionSecret: ENCRYPTION_SECRET },
    { connectionId: CONNECTION_ID })
  assert.equal(state.job.id, JOB_ID)
  assert.equal(state.job.phase, 'incremental')
  assert.equal(state.job.status, 'completed')
})


test('a completed Graph history checkpoint continues delta rather than discarding its missed-mail gap', async () => {
  for (const completedConnection of [true, false]) {
    const before = Date.now()
    const state = makeState(new Date('2026-10-13T01:00:00Z'))
    state.connection.provider = 'microsoft'
    state.connection.grantedScopes = ['Mail.Read']
    state.connection.initialSyncCompletedAt = new Date('2026-10-13T00:00:00Z')
    if (!completedConnection) {
      state.connection.initialSyncCompletedAt = null
      state.connection.lastSuccessfulSyncAt = null
    }
    state.job.phase = 'history'
    state.job.status = 'completed'
    const deltaLink = 'https://graph.microsoft.com/v1.0/me/mailFolders/inbox/messages/delta?$deltatoken=saved'
    state.job.cursor = JSON.stringify({ kind: 'incremental', folderIndex: 0, folders: [{ id: 'inbox', deltaLink }] })
    registerConnector('microsoft', () => ({ ...throwingConnector(new Error('history must stay inert')),
      provider: 'microsoft', runIncrementalSync: async (_connection, checkpoint) => {
        const cursor = JSON.parse(checkpoint.cursor!) as { folders: Array<{ deltaLink: string }>; arrivalSince: string }
        assert.equal(cursor.folders[0]?.deltaLink, deltaLink)
        if (completedConnection) assert.equal(cursor.arrivalSince, '2026-10-13T00:00:00.000Z')
        else assert.ok(Date.parse(cursor.arrivalSince) >= before && Date.parse(cursor.arrivalSince) <= Date.now())
        return { events: [], hasMore: false, checkpoint }
      } }))
    await executeCommsIncrementalSyncJob({ prisma: makeFakePrisma(state), encryptionSecret: ENCRYPTION_SECRET },
      { connectionId: CONNECTION_ID })
    assert.equal(state.job.phase, 'incremental')
  }
})

test('a provider rejection after reconnect retries without disabling the new credential', async () => {
  const state = makeState(new Date())
  const rejection = Object.assign(new Error('old token rejected'), { needsReauthorization: true })
  registerConnector('slack', () => ({
    ...throwingConnector(rejection),
    runIncrementalSync: async () => {
      state.connection.credential.generation = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'
      state.connection.credential.accessTokenCiphertext = sealSecret(ENCRYPTION_SECRET, 'new-token', 'comms.credential')
      throw rejection
    },
  }))
  await assert.rejects(executeCommsIncrementalSyncJob(
    { prisma: makeFakePrisma(state), encryptionSecret: ENCRYPTION_SECRET },
    { connectionId: CONNECTION_ID },
  ), error => error === rejection)
  assert.equal(state.connection.status, 'active')
  assert.equal(state.connection.credential.generation, 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb')
})
