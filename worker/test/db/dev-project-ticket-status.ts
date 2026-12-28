import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DEV_SECTION_SCOPE } from '@nessie/runtime'
import { runDevT3Readiness } from '../../src/run/dev-t3-readiness.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { coordinationFixture, type Parent } from './dev-ticket-coordination-fixture.js'
import { newTask, seedTicketWork, ticketWorkInteractiveTurn } from './ticket-work-fixture.js'

export async function checkProjectTicketStatus(parent: Parent) {
  const { prisma } = parent
  const seed = await seedTicketWork(prisma)
  const { agentId, editorId, projectId, channelId, triggerId } = seed
  try {
    await prisma.channelMember.create({ data: { channelId, userId: editorId } })
    const f = await coordinationFixture(parent, seed, 'ordinary')
    const skipped = await newTask(prisma, seed)
    const hidden = await newTask(prisma, seed)
    await prisma.task.updateMany({ where: { id: { in: [skipped.id, f.task.id] } },
      data: { status: 'review', assigneeAgentId: agentId } })
    await prisma.task.update({ where: { id: hidden.id }, data: { status: 'in_progress', assigneeUserId: editorId } })
    await prisma.agentTriggerDelivery.create({ data: { triggerId, dedupeKey: randomUUID(),
      status: 'skipped', source: 'pickup', payload: { taskId: skipped.id, taskEventId: randomUUID(),
        eventType: 'column_entered', originKind: 'token', outcome: 'skipped', skipReason: 'token_origin' } } })
    const setup = async () => ({ ...await ticketWorkInteractiveTurn(prisma, seed, f.ctx),
      resolvedBuiltinToolIds: new Set(['dev_thread_read', 'dev_t3_readiness', 'ticket_read']) })
    const args = { projectId, ticketStatus: true }
    const calls = f.calls.length
    const status = async (turn: Parent, extra = {}, routes = f.routes) => {
      const reply = await runDevT3Readiness(turn, { ...args, ...extra },
        async () => { throw new Error('Setup status must not connect to T3') }, routes)
      return JSON.parse(reply.outputPreview!)
    }
    const turn = await setup()
    const result = await status(turn)
    assert.equal(result.statusOnly, true)
    assert.equal(result.tickets.length, 2)
    const [started] = result.tickets.filter((t: { activeWork: boolean }) => t.activeWork)
    assert.equal(started.taskId, f.task.id)
    assert.equal(started.writers.length, 1)
    const tail = await status(await setup(), { after: result.tickets.at(-1).taskId })
    assert.deepEqual(tail.tickets, [])
    assert.deepEqual(Object.keys(started.writers[0]).sort(),
      ['archived', 'checkedAt', 'pullRequest', 'released', 'settled', 'state'])
    assert.ok(result.tickets.some((t: { taskId: string; lastSkip?: string }) =>
      t.taskId === skipped.id && t.lastSkip === 'token_origin'))
    for (const id of [f.sessionId, f.environmentId, f.work.id, hidden.id, f.task.title]) {
      assert.ok(!JSON.stringify(result).includes(id))
    }
    assert.ok(turn.consumedSources!.list().some(scope => scope.scopeType === DEV_SECTION_SCOPE))
    assert.ok(turn.consumedSources!.hostOutputScopes().length)
    await assert.rejects(runDevThread('dev_thread_read', { references: true }, turn), /ticketStatus/)
    await assert.rejects(runDevThread('dev_thread_read', { sessionId: f.sessionId }, turn, f.connect, f.routes))
    assert.equal((await status(f.ctx)).state, 'ticket_run_unsupported')
    await assert.rejects(status(turn, { environmentId: f.environmentId }))
    await assert.rejects(status(turn, { projectId: randomUUID() }))
    const denied = await setup()
    denied.resolvedBuiltinToolIds.delete('dev_thread_read')
    await assert.rejects(status(denied))
    const unbound = await status(await setup(), {}, async () => [])
    assert.ok(unbound.tickets.every((t: { writers?: unknown[] }) => !t.writers?.length))
    const env = await prisma.devEnvironment.findUniqueOrThrow({ where: { id: f.environmentId } })
    assert.ok(env.instanceId)
    const withdraw = async () => {
      await prisma.toolRegistryEntry.updateMany({ where: { mcpInstanceId: env.instanceId }, data: { enabled: false } })
      return f.routes()
    }
    await assert.rejects(status(await setup(), {}, withdraw))
    await assert.rejects(status(await setup()))
    assert.equal(f.calls.length, calls)
  } finally {
    await seed.cleanup()
  }
}
