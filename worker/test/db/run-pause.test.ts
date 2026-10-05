import assert from 'node:assert/strict'

import type { PrismaClient } from '@prisma/client'
import { RunExecuteJobPayloadSchema } from '@nessie/schemas'

import {
  catalogTurn,
  CHECKPOINT_NOTE,
  personContext,
  startOneOnOneHarness,
  type OneOnOneHarness,
  type OneOnOneRoom,
} from './one-on-one-run-fixture.js'
import { runDatabaseTest } from './support.js'

// Pause keeps a working run's place; Stop abandons it
// (docs/standards/tech-and-run-budgets.md → "Active run lifecycle controls").
// The flag `POST /api/runs/:id/pause` writes is set here directly while the run
// waits on its model, exactly where a person presses Pause; everything after it
// is the real run executor. The route itself is `api/test/run-pause.test.ts`.

const CHECKPOINT_HEADER = 'Working notes from an earlier incomplete run'

// The mock picks its turn by the assistant turns already in the request, which
// for a later run includes the conversation's earlier answers: every turn is
// the one answer that run should give.
const answerTurns = (text: string) => Array.from({ length: 8 }, () => ({ text }))

let harness: OneOnOneHarness | null = null
const useHarness = async (): Promise<OneOnOneHarness> => {
  harness ??= await startOneOnOneHarness()
  return harness
}

const flag = (prisma: PrismaClient, runId: string, flags: { cancel?: boolean; pause?: boolean }, userId: string) =>
  prisma.run.update({
    where: { id: runId },
    data: {
      ...(flags.pause ? { pauseRequestedAt: new Date(), pauseRequestedByUserId: userId } : {}),
      ...(flags.cancel ? { cancelRequestedAt: new Date(), cancelRequestedByUserId: userId } : {}),
    },
  })

/** A run pressed while it worked: the flags land during its first model call. */
const pressedRun = async (
  h: OneOnOneHarness,
  room: OneOnOneRoom,
  flags: { cancel?: boolean; pause?: boolean },
) => {
  const started = await h.startRun(room, 'Rebuild the VAT position for the last quarter.')
  h.script(
    [catalogTurn('Opening the quarter.', `pause-${started.runId.slice(0, 8)}`), { text: 'Rebuilt.' }],
    async (_body, index) => {
      if (index === 0) await flag(h.prisma, started.runId, flags, room.people[0]!)
    },
  )
  await h.executeRunJob(h.pipeline.deps, started.payload, { attempt: 1, maxAttempts: 3 })
  return started
}

const lastAnswer = (prisma: PrismaClient, room: OneOnOneRoom) =>
  prisma.message.findFirstOrThrow({
    where: { role: 'assistant', threadId: room.threadId },
    orderBy: { createdAt: 'desc' },
  })

runDatabaseTest('T4: a pause stops at the boundary with a checkpoint the notice offers to continue', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await pressedRun(h, room, { pause: true })

  assert.equal(h.requests.length, 1, 'the run asked its model nothing after the pause')
  const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
  assert.equal(run.status, 'completed')
  const checkpoint = await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: started.runId } })
  assert.equal(checkpoint.reason, 'paused')
  assert.equal(checkpoint.note, CHECKPOINT_NOTE)
  assert.equal(checkpoint.consumedByRunId, null)
  assert.equal(checkpoint.crashState, null, 'the machine state is shed; the note is what resumes it')

  const notice = await lastAnswer(h.prisma, room)
  assert.match(notice.content, /^Opening the quarter\.\n\n_⏸️ This run was paused/)
  assert.deepEqual((notice.metadata as { runStop: unknown }).runStop, {
    checkpointId: checkpoint.id,
    continuable: true,
    runId: started.runId,
    stopReason: 'paused',
  })
  const paused = await h.prisma.taskEvent.findFirstOrThrow({
    where: { eventType: 'run.paused', taskId: started.taskId },
  })
  assert.equal((paused.payload as { pausedByUserId: string }).pausedByUserId, room.people[0])
  assert.equal((paused.payload as { checkpointId: string }).checkpointId, checkpoint.id)

  // The admin holds "Pausing…" until the bubble goes: the run's outbox job
  // ends the stream with the notice, as it does for every finished run.
  await h.deliver(started.runId)
  const done = h.sse.find((event) => event.event === 'stream.done' && event.data.runId === started.runId)
  assert.equal(done?.data.messageId, notice.id)
})

runDatabaseTest('T4: Continue resumes a paused run from its checkpoint', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await pressedRun(h, room, { pause: true })
  await h.deliver(started.runId)
  const checkpoint = await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: started.runId } })

  // The press, as `resumeSuspendedRun` makes it: a continuation of the stopped
  // run replaying its trigger, with the checkpoint claimed for it set-once.
  const continuation = await h.prisma.run.create({
    data: {
      agentId: room.agentId,
      continuationOfRunId: started.runId,
      replyPlacement: 'channel',
      threadId: room.threadId,
      triggerMessageId: started.messageId,
    },
  })
  const claimed = await h.prisma.runCheckpoint.updateMany({
    where: { consumedByRunId: null, id: checkpoint.id },
    data: { consumedAt: new Date(), consumedByRunId: continuation.id },
  })
  assert.equal(claimed.count, 1)
  const task = await h.prisma.task.create({
    data: {
      agentId: room.agentId, organizationId: room.organizationId, projectId: room.projectId,
      runId: continuation.id, title: 'continue',
    },
  })
  const context = personContext(room, room.people[0]!)
  h.script(answerTurns('Picking up at receipt fifteen.'))
  await h.executeRunJob(h.pipeline.deps, RunExecuteJobPayloadSchema.parse({
    actorContext: { ...context, actionContext: { ...context.actionContext, taskId: task.id } },
    agentId: room.agentId,
    interactive: true,
    messageId: started.messageId,
    runId: continuation.id,
    taskId: task.id,
    threadId: room.threadId,
  }), { attempt: 1, maxAttempts: 3 })

  assert.equal((await h.prisma.run.findUniqueOrThrow({ where: { id: continuation.id } })).status, 'completed')
  assert.ok(h.requests[0]!.includes(CHECKPOINT_HEADER), 'the continuation is handed the paused run\'s notes')
  assert.ok(h.requests[0]!.includes(CHECKPOINT_NOTE))
  await h.deliver(continuation.id)
})

runDatabaseTest('T4: a reply in the conversation resumes a paused run from its checkpoint', async (t) => {
  const h = await useHarness()
  const room = await h.seedRoom(t)
  const started = await pressedRun(h, room, { pause: true })
  await h.deliver(started.runId)
  const checkpoint = await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { runId: started.runId } })

  const reply = await h.startRun(room, 'Carry on, please.')
  h.script(answerTurns('Carrying on from receipt fifteen.'))
  await h.executeRunJob(h.pipeline.deps, reply.payload, { attempt: 1, maxAttempts: 3 })

  assert.equal((await h.prisma.run.findUniqueOrThrow({ where: { id: reply.runId } })).status, 'completed')
  assert.ok(h.requests[0]!.includes(CHECKPOINT_NOTE), 'the person\'s reply resumes the paused work')
  assert.equal(
    (await h.prisma.runCheckpoint.findUniqueOrThrow({ where: { id: checkpoint.id } })).consumedByRunId,
    reply.runId,
  )
  await h.deliver(reply.runId)
})

runDatabaseTest('T4: Stop still keeps nothing, and wins over a pause pressed as well', async (t) => {
  const h = await useHarness()
  for (const flags of [{ cancel: true }, { cancel: true, pause: true }]) {
    const room = await h.seedRoom(t)
    const started = await pressedRun(h, room, flags)

    const run = await h.prisma.run.findUniqueOrThrow({ where: { id: started.runId } })
    assert.equal(run.status, 'cancelled', JSON.stringify(flags))
    assert.equal(await h.prisma.runCheckpoint.count({ where: { runId: started.runId } }), 0, 'nothing to continue')
    assert.equal(await h.prisma.taskEvent.count({ where: { eventType: 'run.paused', taskId: started.taskId } }), 0)
    assert.equal(await h.prisma.taskEvent.count({ where: { eventType: 'run.cancelled', taskId: started.taskId } }), 1)
  }
})

runDatabaseTest('harness teardown', async () => {
  if (!harness) return
  await harness.close()
  harness = null
})
