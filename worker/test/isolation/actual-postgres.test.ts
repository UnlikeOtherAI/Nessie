import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'

import { currentAdmittedTeamScope, TeamScopeError } from '@nessie/db'
import type { QueueSubscription } from '@nessie/runtime'
import { withQueueTeamFixture } from '../../../packages/runtime/test/helpers/queue-team-fixture.js'
import { bindWorkerHandler } from '../../src/authority/claim-context.js'
import { bindPrismaToWorkerClaims } from '../../src/authority/claim-prisma.js'
import { bindServiceToWorkerClaims } from '../../src/authority/claim-services.js'
import { bindToolDispatchToWorkerClaims } from '../../src/authority/tool-dispatch.js'

const deferred = <T = void>() => {
  let resolve: (value: T) => void = () => undefined
  let reject: (error: unknown) => void = () => undefined
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}

const bounded = async <T>(work: Promise<T>): Promise<T> => {
  const timeout = new AbortController()
  try {
    return await Promise.race([work, delay(15_000, undefined, { signal: timeout.signal }).then(() => {
      throw new Error('The actual original-source worker did not reach its bounded gate.')
    })])
  } finally { timeout.abort() }
}

test('a real claimed worker cannot read sibling content or continue after original session revocation', async () => {
  await withQueueTeamFixture(async (fixture) => {
    const a = fixture.products[0]!
    const b = fixture.products[1]!
    const topic = `test.worker-lifetime.${randomUUID()}`
    let admissions = 0
    const queue = await fixture.createProvider({ beforeAuthorize: async () => { admissions += 1 } })
    const jobId = await fixture.seedPendingJob(topic)
    const db = bindPrismaToWorkerClaims(fixture.db)
    const realtime = bindServiceToWorkerClaims(fixture.transport)
    const providerEntered = deferred()
    const releaseProvider = deferred()
    const finished = deferred()
    let toolEffects = 0
    const tools = bindToolDispatchToWorkerClaims({
      executeTool: async () => {
        toolEffects += 1
        return { success: true, inputSummary: 'read', output: a.message.content }
      },
      prepareTool: async () => ({ kind: 'execute', execute: async () => {
        toolEffects += 1
        return { success: true, inputSummary: 'read', output: a.message.content }
      } }),
    })
    const provider = bindServiceToWorkerClaims({ request: async () => {
      const message = await db.message.findUniqueOrThrow({ where: { id: a.message.id } })
      providerEntered.resolve()
      await releaseProvider.promise
      return message.content
    } }, { network: true })
    let subscription: QueueSubscription | undefined
    subscription = queue.subscribe(topic, bindWorkerHandler(async (job) => {
      subscription!.stop()
      try {
        const scope = currentAdmittedTeamScope()
        assert.equal(scope?.authorityKind, 'job_claim')
        assert.equal(scope?.teamId, a.teamId)
        assert.equal(job.id, jobId)
        assert.equal(job.teamId, a.teamId)
        assert.deepEqual(await db.project.findMany({ where: { organizationId: a.organizationId },
          select: { id: true } }), [{ id: a.project.id }])
        assert.equal(await db.project.findUnique({ where: { id: b.project.id } }), null)
        assert.equal(await db.message.findUnique({ where: { id: b.message.id } }), null)
        await assert.rejects(db.project.update({ where: { id: b.project.id }, data: { name: 'Foreign write' } }))

        const beforeTransaction = admissions
        await db.$transaction(async (tx) => {
          assert.equal(admissions, beforeTransaction + 1)
          assert.equal((await tx.project.findUnique({ where: { id: a.project.id } }))?.id, a.project.id)
          assert.equal(await tx.project.findUnique({ where: { id: b.project.id } }), null)
          assert.equal(admissions, beforeTransaction + 1, 'Methods retain their one pinned transaction admission')
        })
        await db.project.update({ where: { id: a.project.id }, data: { name: 'Admitted worker write' } })
        await realtime.publishSse(a.thread.id, 'stream.delta', { runId: a.execution.id, content: 'Before revocation' })
        await assert.rejects(realtime.publishSse(b.thread.id, 'stream.delta', {
          runId: b.execution.id, content: b.message.content,
        }))
        const prepared = await tools.prepareTool!('clients_read', {}, 'original-call')
        assert.equal(prepared.kind, 'execute')

        // The test controller retires the original real human session while the
        // provider is suspended. No replacement session/team is supplied.
        await assert.rejects(provider.request(), /authority|scope|revoked|source/i)
        await assert.rejects(db.project.update({ where: { id: a.project.id },
          data: { name: 'Forbidden late persistence' } }), /authority|scope|revoked|source/i)
        await assert.rejects(realtime.publishSse(a.thread.id, 'stream.delta', {
          runId: a.execution.id, content: 'Forbidden late event',
        }), /authority|scope|revoked|source/i)
        if (prepared.kind === 'execute') await assert.rejects(prepared.execute(), /authority|scope|revoked|source/i)
        assert.equal(toolEffects, 0)
        finished.resolve()
      } catch (error) { finished.reject(error); throw error }
    }), { pollIntervalMs: 25 })
    try {
      await bounded(Promise.race([providerEntered.promise, finished.promise]))
      await fixture.revokeOriginalSession()
      releaseProvider.resolve()
      await bounded(finished.promise)
      await bounded(subscription.done)
      // This fixture-only migrator projection is bounded to these owned rows;
      // it verifies the negative effects after serving authority has retired.
      assert.equal((await fixture.offlineFixture.project.findUniqueOrThrow({
        where: { id: a.project.id }, select: { name: true },
      })).name, 'Admitted worker write')
      assert.equal((await fixture.offlineFixture.project.findUniqueOrThrow({
        where: { id: b.project.id }, select: { name: true },
      })).name, b.project.name)
      const events = await fixture.offlineFixture.threadStreamEvent.findMany({
        where: { organizationId: a.organizationId, threadId: a.thread.id }, select: { data: true },
      })
      assert.equal(events.length, 1)
      assert.equal(JSON.stringify(events).includes('Forbidden late event'), false)
      assert.throws(() => db.project.findMany(), TeamScopeError)
    } finally {
      releaseProvider.resolve()
      subscription.stop()
      await bounded(subscription.done)
    }
  })
})
