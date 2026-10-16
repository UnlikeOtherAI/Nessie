import assert from 'node:assert/strict'
import test from 'node:test'
import Fastify from 'fastify'
import type { PrismaClient } from '@prisma/client'
import {
  createAppResources,
  type AppResourceFactories,
} from '../src/app-resources.js'
import {
  createAppResourceOwner,
  withAppConstructionCleanup,
} from '../src/app-resource-owner.js'
import { createRealtimeHub, type RealtimeHubResourceFactories } from '../src/realtime/hub.js'
import { createLocalInferenceRelayHub } from '../src/services/local-inference-wake.js'
import { createPgListener } from '@nessie/runtime'
import type { Pool } from 'pg'

type RealtimeHub = Awaited<ReturnType<typeof createRealtimeHub>>
type LocalInferenceRelay = ReturnType<typeof createLocalInferenceRelayHub>
type Listener = ReturnType<typeof createPgListener>

const buildResourceFixture = (events: string[], failAt?: string) => {
  const fakeHub = {
    pool: {},
    close: async () => { events.push('hub.close') },
  } as unknown as RealtimeHub
  const fakeRelay = {
    frames: {},
    close: async () => { events.push('relay.close') },
  } as unknown as LocalInferenceRelay
  const fakeListener = {
    close: async () => { events.push('listener.close') },
  } as unknown as Listener
  const factories: AppResourceFactories = {
    createRealtimeHub: async () => {
      events.push('hub.acquire')
      if (failAt === 'hub') throw new Error('hub failed')
      return fakeHub
    },
    createPgListener: () => {
      events.push('listener.acquire')
      if (failAt === 'listener') throw new Error('listener failed')
      return fakeListener
    },
    createLocalInferenceRelayHub: () => {
      events.push('relay.acquire')
      if (failAt === 'relay') throw new Error('relay failed')
      return fakeRelay
    },
  }
  return { factories, fakeHub, fakeRelay }
}

const resourceInput = (owner: ReturnType<typeof createAppResourceOwner>, factories: AppResourceFactories) => {
  const prisma = {} as PrismaClient
  return {
    owner,
    factories,
    realtime: { databaseUrl: 'postgres://fixture', poolMax: 2, poolMin: 0, prisma },
    localInference: { prisma, workerSecret: null },
  }
}

test('realtime hub closes its partially acquired transport and pool when LISTEN fails', async () => {
  const events: string[] = []
  const fakePool = { end: async () => { events.push('pool.end') } } as unknown as Pool
  const fakeTransport = {
    listen: async () => { events.push('listen'); throw new Error('LISTEN failed') },
    close: async () => { events.push('transport.close') },
  } as unknown as ReturnType<RealtimeHubResourceFactories['createTransport']>

  await assert.rejects(() => createRealtimeHub({
    databaseUrl: 'postgres://fixture',
    poolMax: 2,
    poolMin: 0,
    prisma: {} as PrismaClient,
  }, {
    createPool: (() => fakePool) as RealtimeHubResourceFactories['createPool'],
    createTransport: () => fakeTransport,
  }), /LISTEN failed/u)
  assert.deepEqual(events, ['listen', 'transport.close', 'pool.end'])
})

test('realtime hub closes its pool when transport construction fails', async () => {
  const events: string[] = []
  const fakePool = { end: async () => { events.push('pool.end') } } as unknown as Pool
  await assert.rejects(() => createRealtimeHub({
    databaseUrl: 'postgres://fixture',
    poolMax: 2,
    poolMin: 0,
    prisma: {} as PrismaClient,
  }, {
    createPool: (() => fakePool) as RealtimeHubResourceFactories['createPool'],
    createTransport: () => { events.push('transport.acquire'); throw new Error('transport failed') },
  }), /transport failed/u)
  assert.deepEqual(events, ['transport.acquire', 'pool.end'])
})

test('failed construction closes every acquired boundary in reverse order exactly once', async (t) => {
  const cases: Array<{ failAt: string; expected: string[] }> = [
    { failAt: 'hub', expected: ['hub.acquire', 'prisma.close'] },
    { failAt: 'listener', expected: ['hub.acquire', 'listener.acquire', 'hub.close', 'prisma.close'] },
    {
      failAt: 'relay',
      expected: ['hub.acquire', 'listener.acquire', 'relay.acquire', 'listener.close', 'hub.close', 'prisma.close'],
    },
    {
      failAt: 'routes',
      expected: ['hub.acquire', 'listener.acquire', 'relay.acquire', 'routes', 'relay.close', 'hub.close', 'prisma.close'],
    },
    {
      failAt: 'maintenance',
      expected: [
        'hub.acquire', 'listener.acquire', 'relay.acquire', 'maintenance.acquire',
        'maintenance.close', 'relay.close', 'hub.close', 'prisma.close',
      ],
    },
  ]

  for (const scenario of cases) {
    await t.test(`failure after ${scenario.failAt}`, async () => {
      const events: string[] = []
      const app = Fastify()
      const owner = createAppResourceOwner(app)
      owner.own(() => { events.push('prisma.close') })
      const { factories } = buildResourceFixture(events, scenario.failAt)
      await assert.rejects(() => withAppConstructionCleanup(app, owner, async () => {
        await createAppResources(resourceInput(owner, factories))
        if (scenario.failAt === 'routes') {
          events.push('routes')
          throw new Error('routes failed')
        }
        if (scenario.failAt === 'maintenance') {
          events.push('maintenance.acquire')
          owner.own(() => { events.push('maintenance.close') })
          throw new Error('maintenance failed')
        }
      }), /failed/u)
      assert.deepEqual(events, scenario.expected)
    })
  }
})

test('successful app close stops embedded worker and maintenance before transports and Prisma', async () => {
  const events: string[] = []
  const app = Fastify()
  const owner = createAppResourceOwner(app)
  app.addHook('onClose', async () => { events.push('routes.close') })
  owner.own(() => { events.push('prisma.close') })
  const { factories } = buildResourceFixture(events)
  await createAppResources(resourceInput(owner, factories))
  owner.own(() => { events.push('maintenance.close') })
  owner.own(() => { events.push('worker.stop') })
  owner.attach()

  await app.close()
  await owner.close()

  assert.deepEqual(events, [
    'hub.acquire', 'listener.acquire', 'relay.acquire',
    'routes.close', 'worker.stop', 'maintenance.close', 'relay.close', 'hub.close', 'prisma.close',
  ])
})

test('one app closing leaves another app resource owner untouched', async () => {
  const closed: string[] = []
  const first = Fastify()
  const second = Fastify()
  const firstOwner = createAppResourceOwner(first)
  const secondOwner = createAppResourceOwner(second)
  firstOwner.own(() => { closed.push('first') })
  secondOwner.own(() => { closed.push('second') })
  firstOwner.attach()
  secondOwner.attach()

  await first.close()
  assert.deepEqual(closed, ['first'])
  await second.close()
  assert.deepEqual(closed, ['first', 'second'])
})

test('construction rollback attempts every resource and retains construction and cleanup errors', async () => {
  const events: string[] = []
  const app = Fastify()
  const owner = createAppResourceOwner(app)
  const constructionError = new Error('construction failed')
  const cleanupError = new Error('last resource failed')
  owner.own(() => { events.push('first.close') })
  owner.own(() => {
    events.push('last.close')
    throw cleanupError
  })

  await assert.rejects(
    () => withAppConstructionCleanup(app, owner, async () => { throw constructionError }),
    (error: unknown) => error instanceof AggregateError
      && error.errors[0] === constructionError
      && error.errors[1] instanceof AggregateError
      && error.errors[1].errors[0] === cleanupError,
  )
  assert.deepEqual(events, ['last.close', 'first.close'])
})
