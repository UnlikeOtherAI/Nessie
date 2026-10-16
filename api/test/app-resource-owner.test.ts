import assert from 'node:assert/strict'
import test from 'node:test'
import { Pool } from 'pg'
import Fastify, { type FastifyInstance } from 'fastify'
import { PgRealtimeTransport, type PgListener } from '@nessie/runtime'
import { acquirePrismaClientLease, disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { buildApp } from '../src/index.js'
import {
  createAppResourceOwner,
  startOwnedEmbeddedWorker,
  withAppConstructionCleanup,
} from '../src/app-resource-owner.js'
import { createServerContext } from '../src/lib/server-context.js'
import { createRealtimeHub } from '../src/realtime/hub.js'
import type { RealtimeHubResourceFactories } from '../src/realtime/hub.js'
import { createLocalInferenceRelayHub } from '../src/services/local-inference-wake.js'
import type { AppResourceFactories } from '../src/app-resources.js'
import type { AppConstructionPhase } from '../src/app-resource-owner.js'
import { startApiMaintenance } from '../src/services/api-maintenance.js'

class TrackingPool extends Pool {
  constructor(private readonly events: string[]) {
    super({ connectionString: 'postgresql://fixture:fixture@127.0.0.1:1/fixture', max: 1, min: 0 })
  }

  override async end(): Promise<void> {
    this.events.push('pool.close')
    await super.end()
  }
}

class PassiveTransport extends PgRealtimeTransport {
  constructor(pool: Pool, databaseUrl: string, protected readonly events: string[]) {
    super(pool, databaseUrl)
  }

  override async listen(): Promise<void> {
    this.events.push('realtime.listen')
  }

  override async close(): Promise<void> {
    this.events.push('transport.close')
  }
}

class FailingTransport extends PassiveTransport {
  override async listen(): Promise<void> {
    this.events.push('realtime.listen')
    throw new Error('LISTEN failed')
  }
}

const createFactories = (events: string[], failAt?: string): AppResourceFactories => ({
  createRealtimeHub: async (input) => {
    if (failAt === 'hub') throw new Error('hub failed')
    const hub = await createRealtimeHub(input, {
      createPool: () => new TrackingPool(events),
      createTransport: (pool, databaseUrl) => new PassiveTransport(pool, databaseUrl, events),
    })
    events.push('hub.ready')
    return hub
  },
  createPgListener: (): PgListener => {
    events.push('listener.acquire')
    if (failAt === 'listener') throw new Error('listener failed')
    return {
      subscribe() {
        events.push('listener.subscribe')
        return () => { events.push('listener.unsubscribe') }
      },
      async close() { events.push('listener.close') },
    }
  },
  createLocalInferenceRelayHub: (input) => {
    events.push('relay.acquire')
    if (failAt === 'relay') throw new Error('relay failed')
    const relay = createLocalInferenceRelayHub(input)
    return {
      ...relay,
      async close() {
        events.push('relay.close')
        await relay.close()
      },
    }
  },
})

const withLocalApiEnvironment = async (run: () => Promise<void>): Promise<void> => {
  const values: Record<string, string | undefined> = {}
  const keys = [
    'NESSIE_CONFIG_PATH', 'NESSIE_MODE', 'NESSIE_AUTH_SECRET', 'NESSIE_DB_URL', 'DATABASE_URL',
    'NESSIE_STORAGE_PROVIDER', 'NESSIE_ENCRYPTION_KEY_RING', 'NESSIE_ENCRYPTION_ACTIVE_KEY_VERSION',
    'NESSIE_API_INTERNAL_ORIGINS', 'NESSIE_INTERNAL_SERVICE_SECRET', 'NESSIE_MODEL_API_KEY',
    'OPENAI_API_KEY', 'OPENAI_CHAT_API_KEY',
  ]
  for (const key of keys) values[key] = process.env[key]
  process.env.NESSIE_MODE = 'local'
  process.env.NESSIE_AUTH_SECRET = 'lifecycle-test-auth-secret'
  process.env.NESSIE_DB_URL = 'postgresql://fixture:fixture@127.0.0.1:1/fixture'
  process.env.DATABASE_URL = process.env.NESSIE_DB_URL
  process.env.NESSIE_STORAGE_PROVIDER = 'filesystem'
  for (const key of keys) {
    if (key !== 'NESSIE_MODE' && key !== 'NESSIE_AUTH_SECRET' && key !== 'NESSIE_DB_URL'
      && key !== 'DATABASE_URL' && key !== 'NESSIE_STORAGE_PROVIDER') delete process.env[key]
  }
  try {
    await run()
  } finally {
    for (const key of keys) {
      const value = values[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

const withWorkerLifecycleEnvironment = async (run: () => Promise<void>): Promise<void> => {
  const keys = [
    'NESSIE_MODE', 'NESSIE_AUTH_SECRET', 'NESSIE_DB_URL', 'NESSIE_STORAGE_PROVIDER',
    'NESSIE_WORKER_RUN_CONCURRENCY', 'OPENAI_API_KEY', 'OPENAI_CHAT_API_KEY', 'NESSIE_MODEL_API_KEY',
  ]
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
  process.env.NESSIE_MODE = 'local'
  process.env.NESSIE_AUTH_SECRET = 'embedded-worker-lifecycle-test-secret'
  process.env.NESSIE_DB_URL = process.env.DATABASE_URL
  process.env.NESSIE_STORAGE_PROVIDER = 'filesystem'
  process.env.OPENAI_API_KEY = 'embedded-worker-lifecycle-test-key'
  delete process.env.OPENAI_CHAT_API_KEY
  delete process.env.NESSIE_MODEL_API_KEY
  try {
    await run()
  } finally {
    for (const key of keys) {
      const value = previous[key]
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
}

const buildWithResources = (
  context: ReturnType<typeof createServerContext>,
  events: string[],
  failAt?: string,
  onConstructionPhase?: (phase: AppConstructionPhase, app: FastifyInstance) => void,
) => buildApp({
  serverContext: context,
  resourceFactories: createFactories(events, failAt),
  onConstructionPhase,
  maintenanceFactory: (prisma, pool, realtime, files) => {
    const stop = startApiMaintenance(prisma, pool, realtime, files)
    return async () => {
      events.push('maintenance.close')
      await stop()
    }
  },
})

test('realtime hub closes acquired transport and pool when LISTEN rejects', async () => {
  const events: string[] = []
  const factories: Partial<RealtimeHubResourceFactories> = {
    createPool: () => new TrackingPool(events),
    createTransport: (pool, databaseUrl) => new FailingTransport(pool, databaseUrl, events),
  }
  await assert.rejects(() => createRealtimeHub({
    databaseUrl: 'postgresql://fixture:fixture@127.0.0.1:1/fixture',
    poolMax: 1,
    poolMin: 0,
    prisma: getPrismaClient(),
  }, factories), /LISTEN failed/u)
  assert.deepEqual(events, ['realtime.listen', 'transport.close', 'pool.close'])
  await disconnectPrismaClient()
})

test('realtime hub closes its pool when transport construction rejects', async () => {
  const events: string[] = []
  const factories: Partial<RealtimeHubResourceFactories> = {
    createPool: () => new TrackingPool(events),
    createTransport: () => { throw new Error('transport construction failed') },
  }
  await assert.rejects(() => createRealtimeHub({
    databaseUrl: 'postgresql://fixture:fixture@127.0.0.1:1/fixture',
    poolMax: 1,
    poolMin: 0,
    prisma: getPrismaClient(),
  }, factories), /transport construction failed/u)
  assert.deepEqual(events, ['pool.close'])
  await disconnectPrismaClient()
})

test('Fastify LIFO close runs routes before the app resource owner', async () => {
  const events: string[] = []
  const app = Fastify()
  const owner = createAppResourceOwner(app)
  owner.attach()
  app.addHook('onClose', async () => { events.push('routes.close') })
  owner.own(() => { events.push('resources.close') })

  await app.close()
  assert.deepEqual(events, ['routes.close', 'resources.close'])
})

test('construction failure after plugins, credential separation, routes or maintenance closes the built app', async () => {
  for (const phase of ['plugins', 'credential-separation', 'routes', 'maintenance'] as const) {
    await withLocalApiEnvironment(async () => {
      const events: string[] = []
      const context = createServerContext()
      try {
        await assert.rejects(() => buildWithResources(context, events, undefined, (current, app) => {
          if (current === 'routes') app.addHook('onClose', async () => { events.push('routes.close') })
          if (current === phase) throw new Error(`${phase} failed`)
        }), new RegExp(`${phase} failed`, 'u'))
        if (phase === 'routes' || phase === 'maintenance') {
          const routeClose = events.indexOf('routes.close')
          const resourceClose = events.indexOf('maintenance.close') >= 0
            ? events.indexOf('maintenance.close')
            : events.indexOf('relay.close')
          assert.ok(routeClose >= 0 && routeClose < resourceClose)
        }
        const cleanupStart = events.indexOf('routes.close') >= 0
          ? events.indexOf('routes.close')
          : events.indexOf('relay.close')
        assert.deepEqual(events.slice(cleanupStart), phase === 'maintenance'
          ? ['routes.close', 'maintenance.close', 'relay.close', 'listener.unsubscribe', 'listener.close', 'transport.close', 'pool.close']
          : phase === 'routes'
            ? ['routes.close', 'relay.close', 'listener.unsubscribe', 'listener.close', 'transport.close', 'pool.close']
            : ['relay.close', 'listener.unsubscribe', 'listener.close', 'transport.close', 'pool.close'])
      } finally {
        await context.disconnectPrismaClient()
      }
    })
  }
})

test('buildApp closes partial resources when hub, listener or relay construction fails', async () => {
  for (const failAt of ['hub', 'listener', 'relay']) {
    await withLocalApiEnvironment(async () => {
      const events: string[] = []
      const context = createServerContext()
      try {
        await assert.rejects(() => buildWithResources(context, events, failAt), new RegExp(`${failAt} failed`, 'u'))
        assert.ok(events.includes('hub.ready') === (failAt !== 'hub'))
        assert.ok(events.includes('listener.close') === (failAt === 'relay'))
        assert.ok(events.includes('transport.close') === (failAt !== 'hub'))
        assert.ok(events.includes('pool.close') === (failAt !== 'hub'))
      } finally {
        await context.disconnectPrismaClient()
      }
    })
  }
})

test('apps built from borrowed contexts release shared Prisma only after both contexts release', async () => {
  await withLocalApiEnvironment(async () => {
    const events: string[] = []
    const firstContext = createServerContext()
    const secondContext = createServerContext()
    const prisma = firstContext.prisma
    assert.equal(secondContext.prisma, prisma)
    try {
      const addRouteClose = (phase: AppConstructionPhase, app: FastifyInstance) => {
        if (phase === 'routes') app.addHook('onClose', async () => { events.push('routes.close') })
      }
      const first = await buildWithResources(firstContext, events, undefined, addRouteClose)
      const second = await buildWithResources(secondContext, events, undefined, addRouteClose)
      await firstContext.disconnectPrismaClient()
      await first.app.close()
      assert.equal(getPrismaClient(), prisma)
      await second.app.close()
      assert.equal(getPrismaClient(), prisma)
      await secondContext.disconnectPrismaClient()
      const replacement = getPrismaClient()
      assert.notEqual(replacement, prisma)
      await disconnectPrismaClient()
      const routeCloses = events.flatMap((event, index) => event === 'routes.close' ? [index] : [])
      const maintenanceCloses = events.flatMap((event, index) => event === 'maintenance.close' ? [index] : [])
      assert.equal(routeCloses.length, 2)
      assert.equal(maintenanceCloses.length, 2)
      assert.ok(routeCloses[0]! < maintenanceCloses[0]!)
      assert.ok(routeCloses[1]! < maintenanceCloses[1]!)
    } finally {
      await Promise.all([firstContext.disconnectPrismaClient(), secondContext.disconnectPrismaClient()])
    }
    assert.equal(events.filter((event) => event === 'relay.close').length, 2)
  })
})

test('buildApp releases its internally created context lease to the app', async () => {
  await withLocalApiEnvironment(async () => {
    const events: string[] = []
    const built = await buildApp({ resourceFactories: createFactories(events) })
    const prisma = getPrismaClient()
    await built.app.close()
    assert.notEqual(getPrismaClient(), prisma)
    await disconnectPrismaClient()
  })
})

test('Fastify constructor failure releases the app lease and leaves the borrowed context usable', async () => {
  await withLocalApiEnvironment(async () => {
    const context = createServerContext()
    const prisma = context.prisma
    try {
      await assert.rejects(() => buildApp({
        serverContext: context,
        fastifyFactory: () => { throw new Error('fastify constructor failed') },
      }), /fastify constructor failed/u)
      assert.equal(getPrismaClient(), prisma)
      await context.disconnectPrismaClient()
      assert.notEqual(getPrismaClient(), prisma)
      await disconnectPrismaClient()
    } finally {
      await context.disconnectPrismaClient()
    }
  })
})

test('Fastify constructor failure releases the internally owned context', async () => {
  await withLocalApiEnvironment(async () => {
    const prisma = getPrismaClient()
    await assert.rejects(() => buildApp({
      fastifyFactory: () => { throw new Error('fastify constructor failed') },
    }), /fastify constructor failed/u)
    assert.notEqual(getPrismaClient(), prisma)
    await disconnectPrismaClient()
  })
})

test('the real worker-only stop disconnects its Prisma client once', {
  skip: !process.env.DATABASE_URL,
}, async () => {
  await withWorkerLifecycleEnvironment(async () => {
    await disconnectPrismaClient()
    const worker = await import('@nessie/worker')
    const prisma = getPrismaClient()
    const disconnect = prisma.$disconnect.bind(prisma)
    let disconnectCalls = 0
    prisma.$disconnect = async () => {
      disconnectCalls += 1
      await disconnect()
    }
    try {
      await prisma.$queryRaw`SELECT 1`
      const embedded = await worker.startWorker({
        localInferenceFrames: { watch: () => () => undefined },
      })
      await embedded.stop()
      assert.equal(disconnectCalls, 1)
    } finally {
      prisma.$disconnect = disconnect
      await disconnectPrismaClient()
    }
  })
})

test('a failed worker startup releases its Prisma lease', {
  skip: !process.env.DATABASE_URL,
}, async () => {
  await withWorkerLifecycleEnvironment(async () => {
    await disconnectPrismaClient()
    const worker = await import('@nessie/worker')
    const prisma = getPrismaClient()
    const disconnect = prisma.$disconnect.bind(prisma)
    let disconnectCalls = 0
    prisma.$disconnect = async () => {
      disconnectCalls += 1
      await disconnect()
    }
    const previousConcurrency = process.env.NESSIE_WORKER_RUN_CONCURRENCY
    process.env.NESSIE_WORKER_RUN_CONCURRENCY = '0'
    try {
      await assert.rejects(() => worker.startWorker({
        localInferenceFrames: { watch: () => () => undefined },
      }), /NESSIE_WORKER_RUN_CONCURRENCY must be a positive integer/u)
      assert.equal(disconnectCalls, 1)
    } finally {
      if (previousConcurrency === undefined) delete process.env.NESSIE_WORKER_RUN_CONCURRENCY
      else process.env.NESSIE_WORKER_RUN_CONCURRENCY = previousConcurrency
      prisma.$disconnect = disconnect
      await disconnectPrismaClient()
    }
  })
})

test('the embedded worker releases its Prisma lease while the API owner keeps the client usable', {
  skip: !process.env.DATABASE_URL,
}, async () => {
  await withWorkerLifecycleEnvironment(async () => {
    await disconnectPrismaClient()
    const context = createServerContext()
    let stop: (() => Promise<void>) | undefined
    let restoreDisconnect: (() => void) | undefined
    try {
      const worker = await import('@nessie/worker')
      const prisma = context.prisma
      const disconnect = prisma.$disconnect.bind(prisma)
      let disconnectCalls = 0
      prisma.$disconnect = async () => {
        disconnectCalls += 1
        await disconnect()
      }
      restoreDisconnect = () => { prisma.$disconnect = disconnect }
      await prisma.$queryRaw`SELECT 1`
      const embedded = await worker.startWorker({
        localInferenceFrames: { watch: () => () => undefined },
      })
      stop = embedded.stop
      await embedded.stop()
      assert.equal(disconnectCalls, 0)
      await prisma.$queryRaw`SELECT 1`
      assert.equal(context.prisma, prisma)
      await context.disconnectPrismaClient()
      assert.equal(disconnectCalls, 1)
    } finally {
      if (stop) await stop()
      restoreDisconnect?.()
      await context.disconnectPrismaClient()
    }
  })
})

test('worker stop is owned before the shared Prisma lease is released', async () => {
  const events: string[] = []
  const app = Fastify()
  const owner = createAppResourceOwner(app)
  owner.attach()
  owner.own(() => { events.push('prisma.release') })
  await startOwnedEmbeddedWorker(owner, async () => ({
    async stop() { events.push('worker.stop') },
  }))

  await app.close()
  assert.deepEqual(events, ['worker.stop', 'prisma.release'])
})

test('Prisma leases share one client and concurrent releases disconnect it once', async () => {
  await disconnectPrismaClient()
  const first = acquirePrismaClientLease()
  const second = first.retain()
  const client = first.client
  await Promise.all([first.release(), first.release()])
  assert.equal(getPrismaClient(), client)
  await disconnectPrismaClient()
  assert.equal(getPrismaClient(), client)
  await second.release()
  assert.notEqual(getPrismaClient(), client)
  await disconnectPrismaClient()
})

test('resource owner shares an in-flight close promise among callers', async () => {
  const app = Fastify()
  const owner = createAppResourceOwner(app)
  let finish!: () => void
  let completed = false
  owner.own(() => new Promise<void>((resolve) => {
    finish = () => { completed = true; resolve() }
  }))
  const first = owner.close()
  const second = owner.close()
  await Promise.resolve()
  assert.equal(completed, false)
  finish()
  assert.equal(first, second)
  await Promise.all([first, second])
  assert.equal(completed, true)
})

test('construction cleanup runs every closer and preserves both original and cleanup failures', async () => {
  const events: string[] = []
  const app = Fastify()
  const owner = createAppResourceOwner(app)
  const constructionError = new Error('route construction failed')
  const closeError = new Error('transport close failed')
  owner.own(() => { events.push('pool.close') })
  owner.own(() => { events.push('transport.close'); throw closeError })

  await assert.rejects(
    () => withAppConstructionCleanup(app, owner, async () => { throw constructionError }),
    (error: unknown) => error instanceof AggregateError
      && error.errors[0] === constructionError
      && error.errors[1] instanceof AggregateError
      && error.errors[1].errors[0] === closeError,
  )
  assert.deepEqual(events, ['transport.close', 'pool.close'])
})
