import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import { runDatabaseTest } from './support.js'
import { cleanup, composeRecorder, holdRun, seed, sessionFor } from './document-session-fixture.js'

// Recorder shutdown and inference replacement must respect the same session claim.

runDatabaseTest(
  'a superseded executor cannot terminalize a session it no longer holds',
  async () => {
    const prisma = new PrismaClient()
    const fixture = await seed(prisma)
    try {
      const token = randomUUID()
      await holdRun(fixture, token)
      const toolCallId = `terminalize-${randomUUID()}`
      const recorder = composeRecorder(fixture, {
        markdown: '# Half written',
        title: 'Half written',
        token,
        toolCallId,
      })
      await recorder.settle(toolCallId)
      await holdRun(fixture, randomUUID())

      // The failure path's terminaliser, which is also the recorder's own: a
      // fenced-out executor must not report a document lost.
      await recorder.finalizeOutstanding('run_failed')

      const session = await sessionFor(fixture, toolCallId)
      assert.equal(session.status, 'streaming', 'the refused terminaliser changed nothing')
      assert.equal(session.errorReason, null)
    } finally {
      await cleanup(fixture)
      await prisma.$disconnect()
    }
  },
)

runDatabaseTest(
  'a superseded executor cannot terminalize a replaced invocation',
  async () => {
    const prisma = new PrismaClient()
    const fixture = await seed(prisma)
    try {
      const token = randomUUID()
      await holdRun(fixture, token)
      const toolCallId = `replaced-${randomUUID()}`
      const writes: Promise<unknown>[] = []
      const recorder = composeRecorder(fixture, {
        markdown: '# Retried',
        title: 'Retried',
        token,
        toolCallId,
        writes,
      })
      await recorder.settle(toolCallId)
      await holdRun(fixture, randomUUID())

      // The recorder's own terminaliser: a new inference attempt marks whatever
      // was streaming `superseded`. Same fence.
      recorder.beginInvocation(randomUUID())
      await recorder.close()
      // The terminaliser is dispatched, not awaited, so wait for the statement
      // it issued rather than for a wall-clock guess.
      await Promise.all(writes)

      const session = await sessionFor(fixture, toolCallId)
      assert.equal(session.status, 'streaming')
      assert.equal(session.errorReason, null)
    } finally {
      await cleanup(fixture)
      await prisma.$disconnect()
    }
  },
)

