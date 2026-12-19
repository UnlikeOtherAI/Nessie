import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { runDatabaseTest } from './support.js'

// A claim that finds a run's Stop already requested never executes it
// (docs/plans/2026-10-12-run-liveness-and-ownership.md, D0). Through the real
// `executeRunJob`: the run ends `cancelled` with the Stop notice, and the model
// is never asked — including a takeover of a silent executor, which before the
// compare-and-set claim resumed the run first and only then noticed the Stop.
// Nor does one whose trigger was paused between its claim and its first step.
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

type Seed = Awaited<ReturnType<Harness['harnessModule']['seedRun']>> & { agentId: string }

const withSeededRun = async (
  label: string,
  state: string,
  check: (harnessed: Harness, seeded: Seed,
    updates: string[]) => Promise<void>,
  values: unknown[] = [],
  /** Runs before the job, and answers with what happens once the run is claimed and announced. */
  arrange?: (harnessed: Harness, seeded: Seed) => Promise<() => Promise<void>>,
  options: {
    reject?: 'run.updated' | 'task.updated' | 'stream.done'
    during?: (harnessed: Harness, seeded: Seed, execute: () => Promise<void>) => Promise<void>
  } = {},
): Promise<void> => {
  const harnessed = await useHarness()
  const { pipeline } = harnessed
  const scope = await harnessed.harnessModule.seedScope(pipeline.prisma, label)
  const seeded = { ...await harnessed.harnessModule.seedRun(pipeline.prisma, scope, 'Please do the thing.'),
    agentId: scope.agentId }
  try {
    // Direct execution bypasses enqueueRunExecution. Verify the seeded human
    // start and write its admission receipt before simulating the race.
    const { assertRunAdmission, runHasCurrentStartOccurrence } = await import('@nessie/db')
    await assertRunAdmission(pipeline.prisma, seeded.payload)
    assert.ok(await runHasCurrentStartOccurrence(pipeline.prisma, seeded.runId))
    await pipeline.pool.query(`UPDATE runs SET ${state} WHERE id = $1::uuid`, [seeded.runId, ...values])
    const onStart = await arrange?.(harnessed, seeded)
    let rejected = 0
    const reject = (event: unknown) => {
      if (options.reject && options.reject === event) {
        rejected++
        throw new Error('deliberate terminal notification failure')
      }
    }
    const updates: string[] = []
    const realtimeTransport = new Proxy(pipeline.deps.realtimeTransport, { get: (target, key) => {
      const value: unknown = Reflect.get(target, key)
      if (typeof value !== 'function') return value
      if (key === 'publishWs') return (scopes: unknown, event: { event: string }, ...rest: unknown[]) => {
        updates.push(event.event)
        reject(event.event)
        return Reflect.apply(value, target, [scopes, event, ...rest])
      }
      return key !== 'publishSse' ? value.bind(target) : async (...args: unknown[]) => {
        if (args[1] === 'stream.start') await onStart?.()
        reject(args[1])
        return Reflect.apply(value, target, args)
      }
    } })
    const before = requests(harnessed)
    const execute = () => harnessed.runJob.executeRunJob({ ...pipeline.deps, realtimeTransport }, seeded.payload,
      { attempt: options.reject ? 3 : 1, maxAttempts: 3 })
    if (options.during) await options.during(harnessed, seeded, execute)
    else await execute()
    if (options.reject) assert.equal(rejected, 1, 'attempted exactly one rejected publication')
    assert.equal(requests(harnessed), before, 'the model was never asked')
    await check(harnessed, seeded, updates)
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

const addWake = async ({ pipeline: { prisma } }: Harness, { agentId, runId }: { agentId: string; runId: string }) => {
  const trigger = await prisma.agentTrigger.create({ data: { agentId, type: 'event', enabled: true, status: 'active' } })
  const delivery = await prisma.agentTriggerDelivery.create({ data: { triggerId: trigger.id, source: 'mailbox.events',
    dedupeKey: `event:${trigger.id}:wake`, status: 'delivered', launchRevision: trigger.launchRevision, payload: {} } })
  await prisma.run.update({ where: { id: runId }, data: { drainedTriggerDeliveryIds: { push: delivery.id } } })
  return { id: delivery.id, triggerId: trigger.id, pause: async () => {
    await prisma.agentTrigger.update({ where: { id: trigger.id }, data: { enabled: false, status: 'paused' } })
  } }
}

runDatabaseTest('a run whose trigger is paused once it is claimed, before anything ran, skips the wake it took', async () => {
  let deliveryId = ''
  let started = false
  await withSeededRun('claim-trigger-paused', 'started_at = NULL', async (harnessed, seeded) => {
    assert.ok(started, 'the run was claimed and announced')
    assert.equal((await runState(harnessed, seeded.runId)).status, 'cancelled')
    const delivery = await harnessed.pipeline.prisma.agentTriggerDelivery.findUniqueOrThrow({
      where: { id: deliveryId }, select: { status: true, errorMessage: true } })
    assert.deepEqual(delivery, { status: 'skipped', errorMessage: 'trigger_paused' })
  }, [], async (h, seeded) => {
    const wake = await addWake(h, seeded)
    deliveryId = wake.id
    return async () => {
      started = (await runState(h, seeded.runId)).status === 'running'
      await wake.pause()
    }
  })
})

for (const live of [true, false]) for (const stopped of [true, false]) {
  runDatabaseTest(`invalid start with a ${live ? 'live' : 'silent'} executor, Stop=${stopped}`, async () => {
    const holder = randomUUID()
    let deliveryId = ''
    await withSeededRun('invalid-start', `status = 'running', executor_token = $2::uuid,
      executor_heartbeat_at = now() - $3::interval, cancel_requested_at = CASE WHEN $4 THEN now() END`,
    async (h, { runId, taskId }, updates) => {
      const { prisma } = h.pipeline
      const after = await runState(h, runId)
      assert.equal(after.status, live ? 'running' : 'cancelled')
      if (live) assert.equal(after.executorToken, holder)
      else assert.ok(after.executorToken && after.executorToken !== holder, 'recovery took a fresh claim')
      assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).status, live ? 'inbox' : 'cancelled')
      assert.equal((await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: deliveryId } })).status, 'delivered')
      assert.equal(await prisma.runToolEffect.count({ where: { runId } }), live ? 1 : 0)
      assert.deepEqual(updates, [])
    }, [holder, live ? '0 seconds' : '10 minutes', stopped], async (h, seeded) => {
      const wake = await addWake(h, seeded)
      deliveryId = wake.id
      await wake.pause()
      await h.pipeline.prisma.runToolEffect.create({ data: {
        runId: seeded.runId, toolCallId: 'previous', toolName: 'test', state: 'dispatched',
      } })
      return async () => assert.fail('invalid start must never announce execution')
    })
  })
}

for (const race of ['takeover', 'completion', 'stop'] as const) {
  runDatabaseTest(`paused trigger after claim, racing ${race}`, async () => {
    let deliveryId = ''
    let winner: string | null = null
    await withSeededRun('claim-race', 'started_at = NULL', async (h, { runId, taskId, threadId }, updates) => {
      const { prisma } = h.pipeline
      assert.ok(winner, 'the race happened after claim')
      const status = race === 'stop' ? 'cancelled' : race === 'completion' ? 'completed' : 'running'
      assert.deepEqual(await runState(h, runId), { executorToken: winner, status })
      assert.equal((await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: deliveryId } })).status, 'delivered')
      const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId } })
      assert.equal(task.status, race === 'stop' ? 'cancelled' : 'inbox')
      assert.deepEqual(updates, race === 'stop' ? ['run.updated', 'task.updated', 'agent.status'] : [])
      assert.equal(await prisma.threadStreamEvent.count({ where: { threadId,
        eventName: 'stream.done' } }), race === 'stop' ? 1 : 0)
      if (race !== 'stop') {
        assert.equal(await prisma.runToolEffect.count({ where: { runId } }), 1)
        assert.equal(await prisma.taskEvent.count({ where: { taskId, eventType: { in: ['run.stages', 'run.timing'] } } }), 0)
      }
    }, [], async (h, seeded) => {
      const wake = await addWake(h, seeded)
      deliveryId = wake.id
      return async () => {
        const { prisma } = h.pipeline
        const { runId } = seeded
        await wake.pause()
        winner = (await runState(h, runId)).executorToken
        if (race === 'takeover') {
          const { withRunExecutorFence, claimRunForExecution } = await import('../../src/run/execute/lifecycle.js')
          await prisma.$executeRaw`UPDATE runs SET executor_heartbeat_at = now() - interval '10 minutes'
            WHERE id = ${runId}::uuid`
          const next = await withRunExecutorFence(runId, () => claimRunForExecution(prisma, runId))
          assert.ok(next.claimed)
          winner = next.token
        } else {
          await prisma.run.update({ where: { id: runId }, data: race === 'completion'
            ? { status: 'completed', finishedAt: new Date() } : { cancelRequestedAt: new Date() } })
        }
        if (race !== 'stop') await prisma.runToolEffect.create({ data: {
          runId, toolCallId: 'successor', toolName: 'test', state: 'dispatched',
        } })
      }
    })
  })
}

runDatabaseTest('an external turn losing admission after claim uses its own token, even if a successor goes silent', async (t) => {
  const h = await useHarness()
  const { prisma, pool, deps } = h.pipeline
  const scope = await h.harnessModule.seedScope(prisma, 'external-claim')
  const ids: string[] = []
  t.after(() => h.harnessModule.cleanupScope(prisma, pool, scope, ids))
  const { claimRunForExecution, handBackRunExecution, withRunExecutorFence, loadRunContext } =
    await import('../../src/run/execute/lifecycle.js')
  const { cancelRunAtClaim } = await import('../../src/run/execute/cancel-stop.js')
  const { assertRunAdmission } = await import('@nessie/db')
  for (const owner of ['original', 'successor', 'released'] as const) {
    const { payload, runId, taskId } = await h.harnessModule.seedRun(prisma, scope, 'Please check this message.')
    ids.push(runId)
    await assertRunAdmission(prisma, payload)
    const context = await loadRunContext(prisma, payload)
    assert.ok(context)
    await withRunExecutorFence(runId, async () => {
      const claim = await claimRunForExecution(prisma, runId)
      assert.ok(claim.claimed)
      const holder = owner === 'successor' ? randomUUID() : owner === 'released' ? null : claim.token
      if (owner === 'successor') await prisma.$executeRaw`UPDATE runs SET executor_token = ${holder}::uuid,
        executor_heartbeat_at = now() - interval '10 minutes' WHERE id = ${runId}::uuid`
      if (owner === 'released') assert.ok(await handBackRunExecution(prisma, runId))
      const held = owner === 'original'
      assert.equal(await cancelRunAtClaim(deps, payload, context), held)
      assert.deepEqual(await runState(h, runId), { executorToken: holder, status: held ? 'cancelled' : 'running' })
      assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).status, held ? 'cancelled' : 'inbox')
      assert.equal(await stopNotices(h, context.run.threadId), 0, 'loss of email admission is not a person pressing Stop')
    })
  }
})

for (const reject of ['run.updated', 'task.updated', 'stream.done'] as const) {
  runDatabaseTest(`post-claim pause survives a rejected ${reject} on the final attempt`, async () => {
    let winner: string | null = null
    let deliveryId = ''
    await withSeededRun('pause-notify', 'started_at = NULL', async (h, seeded, updates) => {
      const { runId, taskId, threadId, agentId } = seeded
      const { prisma } = h.pipeline
      assert.ok(winner)
      assert.deepEqual(await runState(h, runId), { status: 'cancelled', executorToken: winner })
      assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).status, 'cancelled')
      assert.equal((await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: deliveryId } })).status, 'skipped')
      assert.deepEqual(updates, ['run.updated', 'task.updated', 'agent.status'])
      assert.equal(await prisma.taskEvent.count({ where: { taskId, eventType: 'run.failed' } }), 0)
      assert.equal(await prisma.taskEvent.count({ where: { taskId, eventType: 'run.timing',
        payload: { path: ['outcome'], equals: 'cancelled' } } }), 1)
      const done = await prisma.threadStreamEvent.findMany({ where: { threadId, eventName: 'stream.done' } })
      assert.deepEqual(done.map(row => row.data), reject === 'stream.done' ? [] : [{ agentId, runId }])
      assert.equal(await prisma.message.count({ where: { threadId, role: 'assistant' } }), 0)
      assert.equal(await prisma.queueJob.count({ where: { idempotencyKey: `push:reply:${runId}` } }), 0)
    }, [], async (h, seeded) => {
      const wake = await addWake(h, seeded)
      deliveryId = wake.id
      return async () => {
        winner = (await runState(h, seeded.runId)).executorToken
        await wake.pause()
      }
    }, { reject })
  })
}

for (const race of ['pending', 'recovery', 'takeover', 'stop'] as const) {
  runDatabaseTest(`scheduled checklist rechecks trigger and claim after waiting for its run lock: ${race}`, async () => {
    const { whileItWaits } = await import('../../../packages/team-admin/test/agent-source-conversation-fixture.js')
    const { acquireAgentTodoRunLock } = await import('../../../packages/team-admin/src/agent-todo-lock.js')
    let triggerId = ''
    let deliveryId = ''
    let winner: string | null = null
    await withSeededRun('checklist-pause', 'started_at = NULL', async (h, { runId, taskId, threadId, agentId }, updates) => {
      const { prisma } = h.pipeline
      assert.ok(winner, 'the checklist waited after stream.start')
      const lost = race === 'takeover'
      assert.deepEqual(await runState(h, runId), { status: lost ? 'running' : 'cancelled', executorToken: winner })
      assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).status, lost ? 'inbox' : 'cancelled')
      const delivery = await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: deliveryId } })
      assert.equal(delivery.status, race === 'pending' ? 'skipped' : 'delivered')
      if (race === 'pending') assert.equal(delivery.errorMessage, 'trigger_paused')
      assert.equal(await prisma.agentTodo.count({ where: { agentId } }), 0)
      assert.equal(await prisma.message.count({ where: { threadId, role: 'assistant' } }), 0)
      assert.deepEqual(updates, lost ? [] : ['run.updated', 'task.updated', 'agent.status'])
      const done = await prisma.threadStreamEvent.findMany({ where: { threadId, eventName: 'stream.done' } })
      assert.deepEqual(done.map(row => row.data), lost ? [] : [{ runId, agentId }])
    }, [], async (h, seeded) => {
      const { prisma } = h.pipeline
      const { agentId, messageId, runId } = seeded
      const wake = await addWake(h, seeded)
      triggerId = wake.triggerId
      deliveryId = wake.id
      const { organizationId, teamId } = await prisma.agent.findUniqueOrThrow({ where: { id: agentId } })
      assert.ok(teamId)
      const template = await prisma.agentTodoTemplate.create({ data: {
        agentId, teamId, organizationId, name: 'Read agenda', authorType: 'user', status: 'active',
        steps: [{ key: 'read', title: 'Read', instructions: 'Read the agenda.' }],
      } })
      await prisma.message.update({ where: { id: messageId }, data: {
        metadata: { todoScheduledKickoff: { todoTemplates: [{ templateId: template.id, triggerId }] } },
      } })
      if (race === 'recovery') {
        const { initialGoalBudget } = await import('@nessie/team-admin')
        await prisma.run.update({ where: { id: runId }, data: { goalBudgetRootRunId: runId,
          status: 'running', executorToken: randomUUID(), executorHeartbeatAt: new Date(0), goalBudgetState: initialGoalBudget() } })
      }
      return async () => { winner = (await runState(h, runId)).executorToken }
    }, { during: async ({ pipeline: { prisma } }, { runId }, execute) => {
      await whileItWaits(prisma, async tx => {
        assert.ok(winner)
        if (race === 'pending' || race === 'recovery') {
          await tx.agentTrigger.update({ where: { id: triggerId }, data: { enabled: false, status: 'paused' } })
        }
        if (race === 'takeover') {
          const { claimRunExecution } = await import('@nessie/db')
          await tx.run.update({ where: { id: runId }, data: { executorHeartbeatAt: new Date(0) } })
          winner = randomUUID()
          assert.ok((await claimRunExecution(tx, runId, winner)).claimed)
        }
        if (race === 'stop') await tx.run.update({ where: { id: runId }, data: { cancelRequestedAt: new Date() } })
      }, tx => acquireAgentTodoRunLock(tx, runId), execute)
    } })
  })
}

for (const interactive of [false, true]) {
  runDatabaseTest(`Stop wins a failed stream start (interactive=${interactive})`, async () => {
    await withSeededRun('stop-setup', 'started_at = NULL', async (h, { runId, taskId, threadId }) => {
      const { prisma } = h.pipeline
      assert.equal((await runState(h, runId)).status, 'cancelled')
      assert.equal(await prisma.taskEvent.count({ where: { taskId, eventType: 'run.failed' } }), 0)
      assert.equal(await prisma.taskEvent.count({ where: { taskId, eventType: 'run.cancelled' } }), 1)
      assert.equal(await prisma.threadStreamEvent.count({ where: { threadId, eventName: 'stream.done' } }), 1)
      assert.equal(await stopNotices(h, threadId), interactive ? 1 : 0)
    }, [], async ({ pipeline: { prisma } }, { runId, payload }) => {
      payload.interactive = interactive
      return async () => {
        await prisma.run.update({ where: { id: runId }, data: { cancelRequestedAt: new Date() } })
        throw new Error('lost stream start acknowledgement')
      }
    })
  })
}

for (const race of ['cancelled', 'completed', 'takeover'] as const) {
  runDatabaseTest(`an exception at stream start cannot fail a ${race} run`, async () => {
    let winner: string | null = null
    await withSeededRun('late-failure', 'started_at = NULL', async (h, { runId, taskId, threadId }, updates) => {
      const { prisma } = h.pipeline
      assert.ok(winner)
      assert.deepEqual(await runState(h, runId), { executorToken: winner, status: race === 'takeover' ? 'running' : race })
      const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId } })
      assert.equal(task.status, race === 'takeover' ? 'in_progress' : race === 'completed' ? 'done' : 'cancelled')
      assert.equal(await prisma.runToolEffect.count({ where: { runId } }), 1)
      assert.equal(await prisma.taskEvent.count({ where: { taskId, eventType: { in: ['run.failed', 'run.timing'] } } }), 0)
      assert.equal(await prisma.threadStreamEvent.count({ where: { threadId, eventName: 'stream.done' } }), 0)
      assert.equal(await prisma.message.count({ where: { threadId, role: 'assistant' } }), 0)
      assert.deepEqual(updates, [])
    }, [], async ({ pipeline: { prisma } }, { runId, taskId }) => async () => {
      await prisma.$transaction(async tx => {
        const current = await tx.run.findUniqueOrThrow({ where: { id: runId } })
        winner = current.executorToken
        if (race === 'takeover') {
          const { claimRunExecution } = await import('@nessie/db')
          await tx.run.update({ where: { id: runId }, data: { executorHeartbeatAt: new Date(0) } })
          winner = randomUUID()
          assert.ok((await claimRunExecution(tx, runId, winner)).claimed)
        } else {
          await tx.run.update({ where: { id: runId }, data: { status: race, finishedAt: new Date() } })
        }
        await tx.task.update({ where: { id: taskId }, data: {
          status: race === 'takeover' ? 'in_progress' : race === 'completed' ? 'done' : 'cancelled',
        } })
        await tx.runToolEffect.create({ data: { runId, toolCallId: 'winner', toolName: 'test', state: 'dispatched' } })
      })
      throw new Error('deliberate late failure after a competing disposition')
    })
  })
}

runDatabaseTest('ordinary refusal leaves a current wake and a synthetic start unlocked', async () => {
  const h = await useHarness()
  const { prisma, pool } = h.pipeline
  const scope = await h.harnessModule.seedScope(prisma, 'ordinary-refusal')
  const seeded = await h.harnessModule.seedRun(prisma, scope, 'Review the agenda.')
  const { runId, taskId } = seeded
  try {
    const { assertRunAdmission } = await import('@nessie/db')
    const { cancelUnexecutedRun } = await import('../../src/run/execute/lifecycle.js')
    await assertRunAdmission(prisma, seeded.payload)
    const wake = await addWake(h, { agentId: scope.agentId, runId })
    const { triggerDeliveryId } = await prisma.run.findUniqueOrThrow({ where: { id: runId } })
    assert.ok(triggerDeliveryId)
    let checked = false
    const db = prisma.$extends({ query: { run: { async update({ args, query }) {
      if (args.data.status === 'cancelled') {
        // At the terminal write the cancelling connection still holds all
        // transaction locks. A mailbox retirement must be free to lock either delivery.
        const rows = await prisma.$queryRaw<{ id: string }[]>`
          SELECT id FROM agent_trigger_deliveries WHERE id IN (${wake.id}::uuid, ${triggerDeliveryId}::uuid)
          FOR NO KEY UPDATE NOWAIT`
        assert.equal(rows.length, 2)
        checked = true
      }
      return query(args)
    } } } }) as unknown as typeof prisma
    assert.equal(await cancelUnexecutedRun(db, { runId, taskId }, null), true)
    assert.ok(checked)
    assert.equal((await prisma.agentTriggerDelivery.findUniqueOrThrow({ where: { id: wake.id } })).status, 'delivered')
  } finally {
    await h.harnessModule.cleanupScope(prisma, pool, scope, [runId])
  }
})

runDatabaseTest('harness teardown', async () => {
  if (!harness) return
  await harness.pipeline.stop()
  await harness.server.close()
  harness = null
})
