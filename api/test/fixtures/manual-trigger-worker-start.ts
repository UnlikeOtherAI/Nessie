import assert from 'node:assert/strict'
import type { TestContext } from 'node:test'
import type { PrismaClient } from '@prisma/client'

/** Initialize the scripted sink before importing the API, worker, or Low-tier model resolver. */
export const startIsolatedWorkerFixture = async (t: TestContext, options: {
  onStreamStart?: (runId: string, prisma: PrismaClient) => Promise<void>
} = {}) => {
  assert.ok(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')) === true,
    'The isolated worker fixture requires the calibrated loopback-only preloader')
  const database = new URL(process.env.DATABASE_URL ?? '')
  assert.ok(['127.0.0.1', '[::1]'].includes(database.hostname)
    && !database.searchParams.has('host') && !database.searchParams.has('hostaddr'),
    'The isolated worker fixture requires a loopback synthetic database')
  process.env.NESSIE_DB_URL = database.href
  const { loadConfig } = await import('@nessie/config')
  const { startRoomHarness } = await import('../../../worker/test/db/room-run-harness.js')
  const worker = await startRoomHarness({
    ...options,
    configureSink: baseUrl => {
      assert.equal(new URL(baseUrl).hostname, '127.0.0.1')
      Object.assign(process.env, {
        NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_SERVICE_ID: 'openai', NESSIE_MODEL_BACKENDS: '',
        NESSIE_MODEL_BASE_URL: baseUrl, NESSIE_MODEL_NAME: 'gpt-5-mini', NESSIE_MODEL_API_KEY: 'fixture',
        NESSIE_EMBEDDING_PROVIDER: 'openai', NESSIE_EMBEDDING_BASE_URL: baseUrl, NESSIE_EMBEDDING_API_KEY: 'fixture',
      })
      const { model, embedding } = loadConfig()
      assert.ok(model.baseUrl === baseUrl && embedding.baseUrl === baseUrl && model.backends.length === 0,
        'Model and embedding must use the scripted sink exclusively')
      assert.ok(model.provider === 'openai' && model.serviceId === 'openai' && model.modelName === 'gpt-5-mini',
        'The deployment default and unassigned utility tier must select the fixture model')
    },
  })
  t.after(() => worker.close())
  return worker
}

export const startManualTriggerWorkerFixture = async (t: TestContext) =>
  process.env.NESSIE_MANUAL_TRIGGER_WORKER_FIXTURE === '1' ? startIsolatedWorkerFixture(t) : undefined
