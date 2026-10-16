import assert from 'node:assert/strict'
import test from 'node:test'
import { disconnectPrismaClient, getPrismaClient } from '@nessie/db'
import { createServerContext } from '../src/lib/server-context.js'

const testWithDatabase = process.env.DATABASE_URL ? test : test.skip

testWithDatabase('the embedded worker releases its Prisma lease while the API context keeps the client live', async () => {
  const keys = ['DATABASE_URL', 'NESSIE_DB_URL', 'NESSIE_MODE', 'NESSIE_AUTH_SECRET', 'NESSIE_STORAGE_PROVIDER']
  const previous = new Map(keys.map((key) => [key, process.env[key]]))
  const databaseUrl = process.env.DATABASE_URL!
  process.env.NESSIE_DB_URL = databaseUrl
  process.env.NESSIE_MODE = 'local'
  process.env.NESSIE_AUTH_SECRET = 'embedded-worker-lifecycle-test-secret'
  process.env.NESSIE_STORAGE_PROVIDER = 'filesystem'

  let context: ReturnType<typeof createServerContext> | undefined
  let worker: { stop: () => Promise<void> } | undefined
  try {
    await disconnectPrismaClient()
    context = createServerContext()
    const apiPrisma = context.prisma
    const { startWorker } = await import('@nessie/worker')
    worker = await startWorker({
      standalone: false,
      localInferenceFrames: { watch: () => () => undefined },
    })

    await worker.stop()
    worker = undefined
    assert.equal(getPrismaClient(), apiPrisma)

    await context.disconnectPrismaClient()
    context = undefined
    assert.notEqual(getPrismaClient(), apiPrisma)
  } finally {
    await worker?.stop()
    await context?.disconnectPrismaClient()
    await disconnectPrismaClient()
    for (const [key, value] of previous) {
      if (value === undefined) delete process.env[key]
      else process.env[key] = value
    }
  }
})
