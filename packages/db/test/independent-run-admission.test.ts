import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { assertRunAdmission, IndependentRunAdmissionError, recordRunAdmission } from '../src/independent-run-admission.js'
import { seedLiveness } from './run-liveness-fixture.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('run admission needs causal evidence and preserves a proven legacy job', async (t) => {
  const db = new PrismaClient()
  const seed = await seedLiveness(db)
  t.after(async () => { await seed.cleanup() })
  test.after(async () => { await db.$disconnect() })
  const { agentId, threadId } = seed
  const fakePrompt = await db.message.create({ data: {
    threadId, agentId, role: 'assistant', content: 'A message is not ingress',
  } })
  const old = new Date('2000-01-01T00:00:00Z')
  const run = await db.run.create({ data: { agentId, threadId, triggerMessageId: fakePrompt.id, createdAt: old } })
  const candidate = { runId: run.id, agentId, threadId }
  await assert.rejects(assertRunAdmission(db, candidate), IndependentRunAdmissionError)

  const childOfUnadmitted = await db.run.create({ data: { agentId, threadId, launchParentRunId: run.id } })
  await assert.rejects(
    assertRunAdmission(db, { ...candidate, runId: childOfUnadmitted.id }), IndependentRunAdmissionError,
  )
  await assert.rejects(db.queueJob.create({ data: { topic: 'run.execute', payload: candidate } }),
    /INDEPENDENT_RUN_ADMISSION_REQUIRED/)

  // Materialize the same physical queue row that would have existed before
  // the fence. The test-only permit is not a verified admission receipt.
  const job = await db.$transaction(async tx => {
    await recordRunAdmission(tx, run.id, false)
    return tx.queueJob.create({ data: { topic: 'run.execute', payload: candidate } })
  })
  await assert.rejects(assertRunAdmission(db, candidate), IndependentRunAdmissionError)
  await db.queueJob.update({ where: { id: job.id }, data: { enqueuedAt: old } })
  await assertRunAdmission(db, { ...candidate, runId: childOfUnadmitted.id })
  await assertRunAdmission(db, candidate)
  await db.queueJob.delete({ where: { id: job.id } })
  await assertRunAdmission(db, candidate)

  const child = await db.run.create({ data: { agentId, threadId, restartOfRunId: run.id } })
  await assertRunAdmission(db, { ...candidate, runId: child.id })
  const otherTeam = await seedLiveness(db)
  t.after(otherTeam.cleanup)
  const foreignChild = await db.run.create({ data: {
    agentId: otherTeam.agentId, threadId: otherTeam.threadId, launchParentRunId: run.id,
  } })
  await assert.rejects(assertRunAdmission(db, { ...otherTeam, runId: foreignChild.id }), IndependentRunAdmissionError)

  const person = await db.user.create({ data: { displayName: 'Fixture', email: `${randomUUID()}@example.test` } })
  try {
    const thread = await db.thread.findUniqueOrThrow({ where: { id: threadId }, select: { channelId: true } })
    const message = await db.message.create({ data: {
      threadId, userId: person.id, role: 'user', content: 'A real conversation message',
    } })
    const reply = await db.run.create({ data: { agentId, threadId, triggerMessageId: message.id } })
    const replyCandidate = { ...candidate, runId: reply.id }
    await assert.rejects(assertRunAdmission(db, replyCandidate), IndependentRunAdmissionError)
    await db.queueJob.create({ data: {
      topic: 'orchestrate.decide', idempotencyKey: `orchestrate:${message.id}`,
      payload: { messageId: message.id, threadId, channelId: thread.channelId, channelAgents: [{ id: agentId }],
        actorContext: { actor: { actorType: 'user', actorId: person.id } } },
    } })
    await assertRunAdmission(db, replyCandidate)
  } finally {
    await db.user.delete({ where: { id: person.id } })
  }

  const bare = await db.run.create({ data: { agentId, threadId } })
  await assert.rejects(assertRunAdmission(db, { ...candidate, runId: bare.id }), IndependentRunAdmissionError)
  const [{ count }] = await db.$queryRaw<{ count: number }[]>(Prisma.sql`
    SELECT count(*)::int AS count FROM independent_run_admission_receipts WHERE run_id = ${bare.id}::uuid
  `)
  assert.equal(count, 0)
})
