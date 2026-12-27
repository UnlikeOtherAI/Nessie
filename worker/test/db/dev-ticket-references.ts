import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import { exchangeTicketWatch } from '@nessie/executor-manage'
import { claimDevThreadChecks } from '../../src/control/dev-thread-requests.js'
import { checkTicketSession } from '../../src/control/ticket-session-check.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { ticketReferences } from '../../src/run/dev-ticket-references.js'
import { coordinationFixture, type Parent } from './dev-ticket-coordination-fixture.js'
import type { TicketWorkSeed } from './ticket-work-fixture.js'

export function referenceTests(fixture: () => { ctx: Parent; seed: TicketWorkSeed }) {
  it('shares status in both directions, keeping the exact writer under one assignment', async () => {
    const { ctx, seed } = fixture()
    const a = await coordinationFixture(ctx, seed, 'ordinary')
    const b = await coordinationFixture(ctx, seed, 'ordinary')
    const c = await coordinationFixture(ctx, seed, 'ordinary')
    const { prisma, sessionId } = a
    const change = (ticketId: string, action = 'reference') => runDevThread('dev_thread_organize',
      { sessionId, action, ticketId }, { ...a.ctx, resolvedBuiltinToolIds: new Set(['dev_thread_start']) },
      a.connect, a.routes)
    const list = (f: typeof a) => ticketReferences(f.ctx, { references: true })
    await change(b.task.id)
    await change(b.task.id)
    await change(c.task.id)
    const owner = (await list(a)).sessions.find(s => s.sessionId === sessionId)
    assert.ok(owner && !owner.statusOnly)
    assert.deepEqual(owner.referencedBy?.sort(), [b.task.id, c.task.id].sort())
    const other = await list(b)
    assert.equal(other.sessions.length, 2)
    const shared = other.sessions.find(s => s.statusOnly)
    assert.equal(shared?.ownerTicketId, a.task.id)
    assert.equal(shared?.sessionId, sessionId)
    assert.equal(shared?.referencedBy, undefined)
    assert.ok(!JSON.stringify(shared).includes(a.environmentId))
    await assert.rejects(runDevThread('dev_thread_read', { sessionId }, b.ctx, b.connect, b.routes), /access|Stale/)
    await assert.rejects(change(a.task.id), /access/)
    await assert.rejects(change(randomUUID()), /access/)
    await prisma.devThreadLink.update({ where: { id: sessionId }, data: { state: 'waiting' } })
    const check = () => checkTicketSession(prisma, { ...seed, taskId: b.task.id, workId: b.work.id })
    assert.match(await check(), /shared session/)
    await change(c.task.id, 'unreference')
    assert.equal((await list(c)).sessions.length, 1)
    await prisma.task.update({ where: { id: b.task.id }, data: { assignmentRevision: { increment: 1 } } })
    assert.doesNotMatch(await check(), /shared session/)
    assert.deepEqual((await list(a)).sessions[0]?.referencedBy, [])
    assert.equal(a.classificationInputs.length + b.classificationInputs.length + c.classificationInputs.length, 0)
  })

  it('a signed connection can bring forward only a fresh check of its own active writer', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const { prisma, sessionId, environmentId } = f
    const now = new Date()
    const physical = randomUUID()
    const env = await prisma.devEnvironment.update({ where: { id: environmentId }, data: { remoteEnvironmentId: physical } })
    const where = { id: sessionId }
    const link = await prisma.devThreadLink.update({ where, data: { requestCheckAt: now } })
    const report = { environmentId: physical, threadIds: [link.threadId!] }
    const exchange = (input?: typeof report, machine = env.machineId!) =>
      prisma.$transaction(tx => exchangeTicketWatch(tx, machine, input, now))
    const check = () => claimDevThreadChecks(prisma, now, f.work.id)
    assert.deepEqual(await exchange(), report)
    assert.equal(await exchange(report, randomUUID()), undefined)
    await exchange({ ...report, environmentId: randomUUID() })
    await exchange({ ...report, threadIds: ['other'] })
    assert.equal((await check()).length, 0)
    await exchange(report)
    assert.deepEqual((await check()).map(c => c.id), [sessionId])
    assert.equal((await check()).length, 0)
    assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where })).state, link.state)
    assert.equal(f.classificationInputs.length, 0)
    assert.equal(f.sentAnswers.size, 0)
    await prisma.devTicketWriter.update({ where, data: { pendingTurn: randomUUID(), pendingDigest: 'pending' } })
    assert.equal(await exchange(report), undefined)
  })
}
