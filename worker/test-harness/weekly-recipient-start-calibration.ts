import assert from 'node:assert/strict'
import { createMockLlmServer, parseScenario } from '@nessie/mock-llm'
import { OrchestrateDecideJobPayloadSchema, RunExecuteJobPayloadSchema } from '@nessie/schemas'
import type { TestContext } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import type { DecisionModelClient } from '@nessie/runtime'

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
  const { executeOrchestrateDecideJob } = await import('../src/run/orchestrate.js')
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
  const decisions: { jobId: string; requestId: string; messageId: string; choice: string }[] = []
  const deciding = pipeline.queueProvider.subscribe('orchestrate.decide', async job => {
    const payload = OrchestrateDecideJobPayloadSchema.parse(job.payload)
    const requestId = payload.actorContext.actionContext.requestId
    const decisionClient: DecisionModelClient = { evaluate: async input => {
      const engagement = input.questions.engagement
      assert.ok(engagement?.criteria.no_action, 'The synthetic quote fixture requires normal engagement choices')
      decisions.push({ jobId: job.id, requestId, messageId: payload.messageId, choice: 'no_action' })
      return Object.fromEntries(Object.entries(input.questions).map(([key, question]) => [key, {
        type: 'choice', choice: key === 'engagement' ? 'no_action' : Object.keys(question.criteria)[0]!,
        probabilities: Object.fromEntries(Object.keys(question.criteria).map(option =>
          [option, Number(option === (key === 'engagement' ? 'no_action' : Object.keys(question.criteria)[0]))])),
      }]))
    } }
    await executeOrchestrateDecideJob({ ...pipeline.deps, decisionClient }, payload)
  }, { signal: controller.signal })
  t.after(async () => {
    controller.abort()
    await Promise.all([subscription.done, deciding.done])
    await pipeline.stop()
  })
  return {
    frames,
    async settleQuote(messageId: string, requestId: string) {
      const deadline = Date.now() + 30_000
      while (Date.now() < deadline) {
        const job = await pipeline.prisma.queueJob.findUnique({
          where: { idempotencyKey: 'orchestrate:' + messageId },
          select: { id: true, topic: true, status: true, payload: true, completedAt: true, errorMessage: true },
        })
        if (job?.status === 'done' || job?.status === 'failed') {
          const payload = OrchestrateDecideJobPayloadSchema.parse(job.payload)
          assert.equal(payload.messageId, messageId)
          assert.equal(payload.actorContext.actionContext.requestId, requestId)
          return { id: job.id, topic: job.topic, status: job.status, completedAt: job.completedAt,
            messageId, requestId, error: job.errorMessage, decisions: decisions.filter(row => row.jobId === job.id) }
        }
        await delay(75)
      }
      throw new Error('Ordinary orchestration did not settle for weekly quote ' + messageId)
    },
    async observe(runId: string) {
      assert.equal((await pipeline.waitForTerminalRuns([runId], 120_000)).get(runId), 'completed')
      assert.deepEqual(frames.map(({ threadId, runId: id }) => ({ threadId, runId: id })),
        [{ threadId: calibrationThreadId, runId }])
      assert.equal(await pipeline.prisma.message.count({ where: { threadId: calibrationThreadId, content: marker } }), 1)
      return { marker, start: frames[0] }
    },
  }
}
