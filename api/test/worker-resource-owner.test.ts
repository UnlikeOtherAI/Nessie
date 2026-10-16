import assert from 'node:assert/strict'
import test from 'node:test'
import { disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { createServerContext } from '../src/lib/server-context.js'

const withWorkerLifecycleEnvironment = async (run: () => Promise<void>): Promise<void> => {
  const keys = [
    'NESSIE_MODE', 'NESSIE_AUTH_SECRET', 'NESSIE_DB_URL', 'NESSIE_STORAGE_PROVIDER',
    'NESSIE_WORKER_RUN_CONCURRENCY', 'OPENAI_API_KEY', 'OPENAI_CHAT_API_KEY', 'NESSIE_MODEL_API_KEY',
    'NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT',
  ]
  const previous = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
  process.env.NESSIE_MODE = 'local'
  process.env.NESSIE_AUTH_SECRET = 'embedded-worker-lifecycle-test-secret'
  process.env.NESSIE_DB_URL = process.env.DATABASE_URL
  process.env.NESSIE_STORAGE_PROVIDER = 'filesystem'
  process.env.NESSIE_WORKER_RUN_CONCURRENCY = '1'
  process.env.OPENAI_API_KEY = 'embedded-worker-lifecycle-test-key'
  delete process.env.OPENAI_CHAT_API_KEY
  delete process.env.NESSIE_MODEL_API_KEY
  delete process.env.NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT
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

const spyOnDisconnect = (prisma: ReturnType<typeof getPrismaClient>) => {
  const disconnect = prisma.$disconnect.bind(prisma)
  let calls = 0
  prisma.$disconnect = async () => {
    calls += 1
    await disconnect()
  }
  return {
    calls: () => calls,
    restore: () => { prisma.$disconnect = disconnect },
  }
}

const testWithDatabase = { skip: !process.env.DATABASE_URL }

test('worker-only repeated stop disconnects Prisma once', testWithDatabase, async () => {
  await withWorkerLifecycleEnvironment(async () => {
    await disconnectPrismaClient()
    const worker = await import('@nessie/worker')
    const prisma = getPrismaClient()
    const disconnect = spyOnDisconnect(prisma)
    try {
      await prisma.$queryRaw`SELECT 1`
      const standalone = await worker.startWorker({
        standalone: true,
        localInferenceFrames: { watch: () => () => undefined },
      })
      await standalone.stop()
      await standalone.stop()
      assert.equal(disconnect.calls(), 1)
    } finally {
      disconnect.restore()
      await disconnectPrismaClient()
    }
  })
})

test('standalone signal ownership does not disconnect the API-owned Prisma client', testWithDatabase, async () => {
  await withWorkerLifecycleEnvironment(async () => {
    await disconnectPrismaClient()
    const context = createServerContext()
    const worker = await import('@nessie/worker')
    const prisma = context.prisma
    const disconnect = spyOnDisconnect(prisma)
    const sigintCount = process.listenerCount('SIGINT')
    const sigtermCount = process.listenerCount('SIGTERM')
    let stop: (() => Promise<void>) | undefined
    try {
      await prisma.$queryRaw`SELECT 1`
      const standalone = await worker.startWorker({
        standalone: true,
        localInferenceFrames: { watch: () => () => undefined },
      })
      stop = standalone.stop
      assert.equal(process.listenerCount('SIGINT'), sigintCount + 1)
      assert.equal(process.listenerCount('SIGTERM'), sigtermCount + 1)
      const firstStop = standalone.stop()
      // A second signal during the drain must still reach the worker handler;
      // otherwise Node takes its default exit path before teardown completes.
      assert.equal(process.listenerCount('SIGINT'), sigintCount + 1)
      assert.equal(process.listenerCount('SIGTERM'), sigtermCount + 1)
      const secondStop = standalone.stop()
      assert.equal(secondStop, firstStop)
      await firstStop
      assert.equal(disconnect.calls(), 0)
      assert.equal(process.listenerCount('SIGINT'), sigintCount)
      assert.equal(process.listenerCount('SIGTERM'), sigtermCount)
      await prisma.$queryRaw`SELECT 1`
      assert.equal(context.prisma, prisma)
      await context.disconnectPrismaClient()
      assert.equal(disconnect.calls(), 1)
    } finally {
      if (stop) await stop()
      disconnect.restore()
      await context.disconnectPrismaClient()
      await disconnectPrismaClient()
    }
  })
})

test('worker startup failure releases its Prisma lease before resource acquisition', testWithDatabase, async () => {
  await withWorkerLifecycleEnvironment(async () => {
    await disconnectPrismaClient()
    const worker = await import('@nessie/worker')
    const prisma = getPrismaClient()
    const disconnect = spyOnDisconnect(prisma)
    const previousConcurrency = process.env.NESSIE_WORKER_RUN_CONCURRENCY
    process.env.NESSIE_WORKER_RUN_CONCURRENCY = '0'
    try {
      await assert.rejects(() => worker.startWorker({
        localInferenceFrames: { watch: () => () => undefined },
      }), /NESSIE_WORKER_RUN_CONCURRENCY must be a positive integer/u)
      assert.equal(disconnect.calls(), 1)
    } finally {
      if (previousConcurrency === undefined) delete process.env.NESSIE_WORKER_RUN_CONCURRENCY
      else process.env.NESSIE_WORKER_RUN_CONCURRENCY = previousConcurrency
      disconnect.restore()
      await disconnectPrismaClient()
    }
  })
})

test('late startup failure unwinds resources acquired before invalid CDP config', testWithDatabase, async () => {
  await withWorkerLifecycleEnvironment(async () => {
    await disconnectPrismaClient()
    const worker = await import('@nessie/worker')
    const prisma = getPrismaClient()
    const disconnect = spyOnDisconnect(prisma)
    process.env.NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT = 'invalid'
    try {
      await prisma.$queryRaw`SELECT 1`
      await assert.rejects(() => worker.startWorker({
        localInferenceFrames: { watch: () => () => undefined },
      }), /NESSIE_BROWSER_CLOUD_TEST_CDP_ENDPOINT is not a URL/u)
      assert.equal(disconnect.calls(), 1)
    } finally {
      disconnect.restore()
      await disconnectPrismaClient()
    }
  })
})

test('embedded worker release preserves the API owner’s live Prisma client', testWithDatabase, async () => {
  await withWorkerLifecycleEnvironment(async () => {
    await disconnectPrismaClient()
    const context = createServerContext()
    const worker = await import('@nessie/worker')
    const prisma = context.prisma
    const disconnect = spyOnDisconnect(prisma)
    try {
      await prisma.$queryRaw`SELECT 1`
      const embedded = await worker.startWorker({
        localInferenceFrames: { watch: () => () => undefined },
      })
      await embedded.stop()
      assert.equal(disconnect.calls(), 0)
      await prisma.$queryRaw`SELECT 1`
      assert.equal(context.prisma, prisma)
      await context.disconnectPrismaClient()
      assert.equal(disconnect.calls(), 1)
    } finally {
      disconnect.restore()
      await context.disconnectPrismaClient()
      await disconnectPrismaClient()
    }
  })
})
