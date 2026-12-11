import assert from 'node:assert/strict'
import { createMockLlmServer, parseScenario } from '@nessie/mock-llm'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'
import type { TestContext } from 'node:test'

export async function startWeeklyRecipientCalibration(t: TestContext, calibrationThreadId: string) {
  assert.equal(Reflect.get(globalThis, Symbol.for('nessie.test.loopbackOnly')), true)
  const marker = 'Synthetic weekly start calibration completed.'
  const mock = await createMockLlmServer({ scenario: parseScenario({ name: 'weekly-recipient-calibration',
    turns: [{ text: marker }] }) })
  t.after(() => mock.close())
  Object.assign(process.env, { NESSIE_MODEL_PROVIDER: 'openai', NESSIE_MODEL_NAME: 'mock-model',
    NESSIE_MODEL_BASE_URL: mock.url + '/v1', NESSIE_MODEL_API_KEY: 'mock-token', OPENAI_API_KEY: 'mock-token' })
  const { startMockPipeline } = await import('./pipeline.js')
  const { executeRunJob } = await import('../src/run/execute.js')
  const pipeline = await startMockPipeline({ workers: 0, systemComponent: 'weekly-recipient-calibration' })
  const frames: { threadId: string; runId: string; at: string }[] = []
  const transport = pipeline.deps.realtimeTransport
  const original = transport.publishSse.bind(transport)
  transport.publishSse = async (...args: Parameters<typeof original>) => {
    const [threadId, event, frame] = args
    const published = await original(...args)
    if (event === 'stream.start' && frame && typeof frame === 'object' && 'runId' in frame
      && typeof frame.runId === 'string') frames.push({ threadId, runId: frame.runId, at: new Date().toISOString() })
    return published
  }
  const controller = new AbortController()
  const subscription = pipeline.queueProvider.subscribe('run.execute', async (job, { signal }) => {
    const payload = RunExecuteJobPayloadSchema.parse(job.payload)
    await executeRunJob(pipeline.deps, payload, { attempt: job.attempt, maxAttempts: job.maxAttempts }, { signal })
  }, { signal: controller.signal })
  t.after(async () => {
    controller.abort()
    await subscription.done
    await pipeline.stop()
  })
  return {
    frames,
    async observe(runId: string) {
      assert.equal((await pipeline.waitForTerminalRuns([runId], 120_000)).get(runId), 'completed')
      assert.deepEqual(frames.map(({ threadId, runId: id }) => ({ threadId, runId: id })),
        [{ threadId: calibrationThreadId, runId }])
      assert.equal(await pipeline.prisma.message.count({ where: { threadId: calibrationThreadId, content: marker } }), 1)
      return { marker, start: frames[0] }
    },
  }
}
