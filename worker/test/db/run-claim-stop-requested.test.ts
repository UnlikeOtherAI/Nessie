import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { runDatabaseTest } from './support.js'

// A claim that finds a run's Stop already requested never executes it
// (docs/plans/2026-10-12-run-liveness-and-ownership.md, D0). Through the real
// `executeRunJob`: the run ends `cancelled` with the Stop notice, and the model
// is never asked — including a takeover of a silent executor, which before the
// compare-and-set claim resumed the run first and only then noticed the Stop.
//
// Model config must be in place before any worker module loads, which is why
// every worker import below is dynamic and the mock server is started first.

process.env['NESSIE_MODEL_PROVIDER'] ??= 'openai'
process.env['NESSIE_MODEL_API_KEY'] ??= 'mock-token'
process.env['OPENAI_API_KEY'] ??= 'mock-token'
process.env['NESSIE_DB_URL'] ??= process.env['DATABASE_URL'] ?? ''

const SCENARIO = {
  defaults: { latencyMs: 0, model: 'mock-model' },
  description: 'A run that must never be asked anything.',
  name: 'claim-stop-requested',
  turns: [{ latencyMs: 0, text: 'This answer must never be produced.', usage: { inputTokens: 10, outputTokens: 5 } }],
}

const startHarness = async () => {
  const { createMockLlmServer, parseScenario } = await import('@nessie/mock-llm')
  const server = await createMockLlmServer({ scenario: parseScenario(SCENARIO) })
  process.env['NESSIE_MODEL_BASE_URL'] = `${server.url}/v1`
  const harnessModule = await import('../../test-harness/pipeline.js')
  const pipeline = await harnessModule.startMockPipeline({ workers: 0 })
  const runJob = await import('../../src/run/execute.js')
  return { harnessModule, pipeline, runJob, server }
}

type Harness = Awaited<ReturnType<typeof startHarness>>
let harness: Harness | null = null
const useHarness = async (): Promise<Harness> => {
  harness ??= await startHarness()
  return harness
}

const requests = (harnessed: Harness): number =>
  Object.values(harnessed.server.stats().turnCounts).reduce((sum, count) => sum + count, 0)

const stopNotices = async (harnessed: Harness, threadId: string): Promise<number> =>
  (await harnessed.pipeline.pool.query<{ count: string }>(
    `SELECT count(*)::text AS count FROM messages
     WHERE thread_id = $1::uuid AND role = 'assistant'
       AND metadata #>> '{runStop,notice,key}' = 'cancelled'`,
    [threadId],
  )).rows.map((row) => Number(row.count))[0]!

const runState = async (harnessed: Harness, runId: string) =>
  harnessed.pipeline.prisma.run.findUniqueOrThrow({
    where: { id: runId }, select: { status: true, executorToken: true },
  })

const withSeededRun = async (
  label: string,
  state: string,
  check: (harnessed: Harness, seeded: { runId: string; taskId: string; threadId: string }) => Promise<void>,
  values: unknown[] = [],
): Promise<void> => {
  const harnessed = await useHarness()
  const { pipeline } = harnessed
  const scope = await harnessed.harnessModule.seedScope(pipeline.prisma, label)
  const seeded = await harnessed.harnessModule.seedRun(pipeline.prisma, scope, 'Please do the thing.')
  try {
    await pipeline.pool.query(`UPDATE runs SET ${state} WHERE id = $1::uuid`, [seeded.runId, ...values])
    const before = requests(harnessed)
    await harnessed.runJob.executeRunJob(pipeline.deps, seeded.payload, { attempt: 1, maxAttempts: 3 })
    assert.equal(requests(harnessed), before, 'the model was never asked')
    await check(harnessed, seeded)
  } finally {
    // The Stop notice is an interactive reply, so it queued its push too.
    await pipeline.pool.query(`DELETE FROM queue_jobs WHERE payload->>'threadId' = $1 OR idempotency_key = $2`,
      [seeded.threadId, `push:reply:${seeded.runId}`])
    await harnessed.harnessModule.cleanupScope(pipeline.prisma, pipeline.pool, scope, [seeded.runId])
  }
}

runDatabaseTest('a queued run whose Stop was requested ends cancelled without being executed', async () => {
  await withSeededRun('claim-stop-queued', 'cancel_requested_at = now()', async (harnessed, seeded) => {
    assert.equal((await runState(harnessed, seeded.runId)).status, 'cancelled')
    assert.equal(await stopNotices(harnessed, seeded.threadId), 1, 'the Stop notice is posted')
    const task = await harnessed.pipeline.prisma.task.findUniqueOrThrow({
      where: { id: seeded.taskId }, select: { status: true },
    })
    assert.equal(task.status, 'cancelled')
  })
})

runDatabaseTest('a silent executor\'s Stop-requested run is ended, not taken over and resumed', async () => {
  await withSeededRun('claim-stop-takeover',
    `status = 'running', executor_token = $2::uuid,
     executor_heartbeat_at = now() - interval '10 minutes', cancel_requested_at = now() - interval '9 minutes'`,
    async (harnessed, seeded) => {
      assert.equal((await runState(harnessed, seeded.runId)).status, 'cancelled')
      assert.equal(await stopNotices(harnessed, seeded.threadId), 1)
    }, [randomUUID()])
})

runDatabaseTest('a Stop-requested run a live executor holds is left to that executor', async () => {
  const holder = randomUUID()
  await withSeededRun('claim-stop-held',
    `status = 'running', executor_token = $2::uuid, executor_heartbeat_at = now(), cancel_requested_at = now()`,
    async (harnessed, seeded) => {
      assert.deepEqual(await runState(harnessed, seeded.runId), { executorToken: holder, status: 'running' })
      assert.equal(await stopNotices(harnessed, seeded.threadId), 0)
    }, [holder])
})

runDatabaseTest('harness teardown', async () => {
  if (!harness) return
  await harness.pipeline.stop()
  await harness.server.close()
  harness = null
})
