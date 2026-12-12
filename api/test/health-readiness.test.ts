// `/api/v1/health` and `/api/v1/health/ready` are mounted by `createApiServerShell`
// on both the modular monolith and every standalone single-section server.
//
// Readiness answers 200 on a live database even when no worker heartbeat exists,
// and 503 when the database round trip fails or the replica has begun draining.
// `getReadiness` in `sections/billing-platform` separately reports worker
// heartbeat status for ops diagnostics.

import assert from 'node:assert/strict'
import test from 'node:test'

import { loadConfig } from '@nessie/config'
import type { PrismaClient } from '@prisma/client'

import { beginDraining, createLifecycleState, isDraining } from '../src/lifecycle.js'
import type { ServerContext } from '../src/platform/server-context.js'
import { createApiServerShell } from '../src/platform/server-shell.js'
import { getReadiness } from '../src/sections/billing-platform/public.js'

type PrismaStub = {
  databaseUp: boolean
  runners: { heartbeatAt: Date | null; status: string }[]
}

const makePrisma = (stub: PrismaStub): PrismaClient => ({
  $queryRaw: async () => {
    if (!stub.databaseUp) {
      throw new Error('connection refused')
    }
    return [{ '?column?': 1 }]
  },
  executionRunner: {
    findMany: async () => stub.runners,
  },
}) as unknown as PrismaClient

const buildHealthApp = async (stub: PrismaStub) => {
  const prisma = makePrisma(stub)
  const config = loadConfig({ argv: [], env: { NESSIE_MODE: 'local' } })
  const serverContext = {
    allowedCorsOrigins: new Set<string>(),
    authenticateRequest: async () => true,
    config,
    prisma,
    rateLimiter: {
      guard: async () => ({ allowed: true, remaining: 100, retryAfterSeconds: 0 }),
    } as never,
    teamHostBaseDomain: undefined,
  } as unknown as ServerContext

  const lifecycle = createLifecycleState()
  const { app } = await createApiServerShell({ lifecycle, serverContext })
  return { app, lifecycle, prisma }
}

const readyBody = (payload: string) =>
  (JSON.parse(payload) as { data: { ready: boolean; checks: { database: boolean } } }).data

test('readiness is 200 on a live database even with no worker heartbeat at all', async () => {
  const { app, prisma } = await buildHealthApp({ databaseUp: true, runners: [] })

  const response = await app.inject({ method: 'GET', url: '/api/v1/health/ready' })

  assert.equal(response.statusCode, 200)
  const body = readyBody(response.payload)
  assert.equal(body.ready, true)
  assert.equal(body.checks.database, true)

  // Worker status stays reported by `getReadiness` for ops diagnostics without
  // gating the load-balancer readiness probe.
  const diagnostics = await getReadiness(prisma)
  assert.equal(diagnostics.checks.worker, 'down')
  await app.close()
})

test('readiness is 200 when the worker heartbeat is merely stale', async () => {
  const { app, prisma } = await buildHealthApp({
    databaseUp: true,
    runners: [{ heartbeatAt: new Date(Date.now() - 120_000), status: 'active' }],
  })

  const response = await app.inject({ method: 'GET', url: '/api/v1/health/ready' })

  assert.equal(response.statusCode, 200)
  assert.equal(readyBody(response.payload).ready, true)
  assert.equal((await getReadiness(prisma)).checks.worker, 'stale')
  await app.close()
})

test('readiness is 503 when the database round trip fails', async () => {
  const { app } = await buildHealthApp({
    databaseUp: false,
    runners: [{ heartbeatAt: new Date(), status: 'active' }],
  })

  const response = await app.inject({ method: 'GET', url: '/api/v1/health/ready' })

  assert.equal(response.statusCode, 503)
  assert.equal(readyBody(response.payload).ready, false)
  await app.close()
})

test('liveness is a flat 200 while the process is serving', async () => {
  const { app } = await buildHealthApp({ databaseUp: true, runners: [] })

  const response = await app.inject({ method: 'GET', url: '/api/v1/health' })

  assert.equal(response.statusCode, 200)
  assert.equal(
    (JSON.parse(response.payload) as { data: { status: string } }).data.status,
    'ok',
  )
  await app.close()
})

// `beginDraining` is one-way, exactly as a real shutdown is — but it is scoped
// to this server, so the tests above keep serving on their own apps.
test('a draining replica reports 503 on both health endpoints', async () => {
  const { app, lifecycle } = await buildHealthApp({
    databaseUp: true,
    runners: [{ heartbeatAt: new Date(), status: 'active' }],
  })

  assert.equal(isDraining(lifecycle), false)
  const beforeDrain = await app.inject({ method: 'GET', url: '/api/v1/health/ready' })
  assert.equal(beforeDrain.statusCode, 200)

  beginDraining(lifecycle)

  const ready = await app.inject({ method: 'GET', url: '/api/v1/health/ready' })
  assert.equal(ready.statusCode, 503, 'a draining replica must not be routed new work')
  assert.equal(readyBody(ready.payload).ready, false)
  // The database is still fine — draining is the only reason it says no.
  assert.equal(readyBody(ready.payload).checks.database, true)

  const live = await app.inject({ method: 'GET', url: '/api/v1/health' })
  assert.equal(live.statusCode, 503)
  assert.equal(
    (JSON.parse(live.payload) as { data: { status: string } }).data.status,
    'draining',
  )

  await app.close()
})
