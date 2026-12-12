import assert from 'node:assert/strict'
import type { PrismaClient } from '@prisma/client'
import { loadConfig } from '@nessie/config'
import { createPgListener, createPgPool, createUoaHumanAdmission, PgQueueProvider, type QueueJob,
  type QueueSubscription } from '@nessie/runtime'
import { COMMS_AGENT_WAKE_TOPIC } from '@nessie/schemas'
import { registerWorkerClientsSubscriptions } from '../../worker/src/worker-subscriptions-clients.js'

/** Consume the committed HTTP Share answer job through the actual registered worker and PostgreSQL queue. */
export const consumeQuestionAnswerWake = async (prisma: PrismaClient, expectedJobId: string): Promise<void> => {
  const url = process.env.DATABASE_URL
  assert.ok(url)
  const pool = createPgPool(url, { max: 4 })
  const listener = createPgListener(url)
  const provider = new PgQueueProvider(pool, { listener })
  const abort = new AbortController()
  let subscription: QueueSubscription | undefined
  let complete: (() => void) | undefined
  const consumed = new Promise<void>(resolve => { complete = resolve })
  const timeout = setTimeout(() => abort.abort(new Error('Share answer wake was not consumed')), 30_000)
  const deadline = new Promise<never>((_resolve, reject) => {
    abort.signal.addEventListener('abort', () => reject(abort.signal.reason), { once: true })
  })
  type Deps = Parameters<typeof registerWorkerClientsSubscriptions>[0]
  try {
    registerWorkerClientsSubscriptions({ prisma, abortSignal: abort.signal,
      config: loadConfig({ argv: [], env: {} }), encryptionKeyRing: 'synthetic-question-wake-ring',
      fileService: {} as Deps['fileService'], realtimeTransport: {} as Deps['realtimeTransport'],
      // The worker's own admission, as `startWorker` builds it.
      humanAuthorityAdmission: createUoaHumanAdmission(prisma),
      subscribe: (topic, handler, options) => {
        if (topic !== COMMS_AGENT_WAKE_TOPIC) {
          return { done: Promise.resolve(), stop: () => {}, abandon: async () => {} }
        }
        subscription = provider.subscribe(topic, async (job: QueueJob, context) => {
          assert.equal(job.id, expectedJobId, 'this exclusive fixture never consumes another question')
          await handler(job, context)
          complete?.()
        }, options)
        return subscription
      },
    })
    assert.ok(subscription, 'the worker subscribes to question wakes without Meta or SMS configuration')
    await provider.reconcile()
    await Promise.race([consumed, deadline])
    subscription.stop()
    await subscription.done
    const settled = await prisma.queueJob.findUniqueOrThrow({ where: { id: expectedJobId } })
    assert.equal(settled.status, 'done', settled.errorMessage ?? '')
    assert.equal(settled.attempt, 1, 'the canonical handler consumes the committed answer once')
  } finally {
    clearTimeout(timeout)
    subscription?.stop()
    await subscription?.done
    await listener.close()
    await pool.end()
  }
}
