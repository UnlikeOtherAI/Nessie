import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { claimDevThreadChecks } from '../../src/control/dev-thread-requests.js'
import { checkTicketSession } from '../../src/control/ticket-session-check.js'
import { readWriter, type TicketWriter } from '../../src/run/dev-ticket-writer.js'
import type { MockThread } from './dev-ticket-migration-host.js'
import type { seedTicketWork, ticketWorkToolContext } from './ticket-work-fixture.js'

type Context = ReturnType<typeof ticketWorkToolContext>
type Seed = Awaited<ReturnType<typeof seedTicketWork>>

export async function checkPausedMove(db: Context['prisma'], workId: string, sessionId: string,
  reconcile: () => Promise<unknown>, expected: string) {
  await withPausedGoal(db, workId, async () => {
    await reconcile()
    const held = (await readWriter(db, sessionId))!
    assert.equal(held.pendingTurn, expected, 'a paused goal cannot resume a move')
    assert.equal(held.withdrawnAt, null, 'pausing keeps the current assignment')
  })
}

// Retirement revokes the launch grant. Unlike a pause, it withdraws this
// writer permanently, even if someone later restores the trigger.
export async function checkRetiredMove({ prisma: db }: Context, seed: Seed, source: TicketWriter, pending: string,
  destination: MockThread, reconcile: () => Promise<unknown>, sends: () => number) {
  destination.settled = false
  delete destination.settledAt
  destination.pullRequests = []
  const before = sends()
  const sessionId = source.id
  const check = async () => {
    await reconcile()
    const held = (await readWriter(db, sessionId))!
    assert.ok(held.withdrawnAt)
    assert.equal(held.releasedAt, null, 'the moved destination has not been retired')
    assert.equal(held.pendingTurn, pending)
    assert.equal(held.sessionId, source.sessionId)
    assert.equal(sends(), before)
    assert.equal(await db.devTicketTurn.count({ where: { writerId: sessionId, requestKey: pending } }), 0)
  }
  const where = { id: seed.triggerId }
  await db.agentTrigger.update({ where, data: { retiredAt: new Date() } })
  try { await check() } finally {
    await db.agentTrigger.update({ where, data: { retiredAt: null } })
  }
  await check()
}

export async function withPausedGoal(db: Context['prisma'], workId: string, check: () => Promise<void>) {
  const rootId = randomUUID()
  const goalMetadata = { revisions: [{ revision: 1, spec: { schemaVersion: 1, objective: 'Answer',
    criteria: [{ id: 'answer', requirement: 'Answer', required: true }] }, bytes: 'Answer', sha256: 'a'.repeat(64),
    authorizedByUserId: randomUUID(), admittedAt: new Date().toISOString(), sourceLineage: {
      sourceMessageId: randomUUID(), sourceRunId: rootId, basis: [], privateSources: [],
    } }], cursor: 0, noProgressTurns: 0, suspension: { reason: 'user_pause', detail: 'Paused by the person' },
    pausedAt: new Date().toISOString(), settledRunIds: [], evidence: [], budgetRootRunId: rootId }
  await db.agentTicketWork.update({ where: { id: workId }, data: { goalMetadata } })
  try { await check() } finally {
    await db.agentTicketWork.update({ where: { id: workId }, data: { goalMetadata: Prisma.DbNull } })
  }
}

export async function checkSettledRetirement({ prisma: db }: Context, seed: Seed, taskId: string, workId: string,
  sessionId: string, head: string, hold: { agentId: string; runId: string; at: string }, destination: MockThread,
  reconcile: () => Promise<unknown>) {
  const current = () => db.devTicketWriter.findUniqueOrThrow({ where: { id: sessionId } })
  const row = await current()
  assert.equal((row.feedbackState as Prisma.JsonObject).settledMerge, head)
  assert.ok(row.withdrawnAt)
  assert.equal(row.lastWake, row.lastRunId)
  assert.doesNotMatch(await checkTicketSession(db, { ...seed, taskId, workId }), /lacks a receipt|unconfirmed send/)
  assert.deepEqual(await claimDevThreadChecks(db, new Date(), workId), [])
  await db.agentTicketWork.update({ where: { id: workId }, data: { deliveryReceipt: { hold } } })
  await reconcile()
  assert.equal(destination.archived, false)
  assert.equal((await current()).releasedAt, null)
  await db.agentTicketWork.update({ where: { id: workId }, data: { deliveryReceipt: Prisma.DbNull } })
  destination.queued = true
  await reconcile()
  assert.equal(destination.archived, false)
  destination.queued = false
  destination.settled = false
  destination.activeRunId = 'reopened'
  await reconcile()
  assert.equal(destination.activeRunId, 'reopened')
  assert.equal(destination.archived, false)
  assert.equal((await current()).releasedAt, null)
  destination.activeRunId = null
  destination.settled = true
  await reconcile()
  assert.equal(destination.archived, true)
}
