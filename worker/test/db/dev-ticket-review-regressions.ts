import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import { linkedThreadLog } from '@nessie/mcp-manage'
import { reconcileWithdrawnWriter } from '../../src/control/dev-ticket-reconcile.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { ticketToolHasPrivateContent } from '../../src/run/execute/tool-events.js'
import { readWriter } from '../../src/run/dev-ticket-writer.js'
import { coordinationFixture, type Parent } from './dev-ticket-coordination-fixture.js'
import { fixtureStart } from './dev-ticket-writer.js'
import type { TicketWorkSeed } from './ticket-work-fixture.js'

async function readyWriter(parent: Parent, seed: TicketWorkSeed) {
  const f = await coordinationFixture(parent, seed, 'backend')
  for (const role of ['architect', 'tester']) {
    const specialist = await f.assign(role)
    await specialist.finish('Approved coding guidance')
    await f.release(specialist.item.id)
    await f.check()
    if (role === 'architect') f.finish()
  }
  return f
}

export function registerTicketRepairTests(fixture: () => { ctx: Parent; seed: TicketWorkSeed }) {
  it('requires the independent verdict before exposing or answering a writer request', async () => {
    const { ctx, seed } = fixture()
    const f = await readyWriter(ctx, seed)
    f.remote.question = 'Unclassified decision payload'
    f.remote.classification = 'unknown'
    await f.check()
    const item = (await f.query()).find(row => row.requestId === f.questionKey(f.remote.question!))
    assert.ok(item?.questionDigest)
    assert.equal(item.verdict, 'unknown')
    assert.ok(f.classificationInputs.length)
    // GUARD_S1_EXPECT_REJECTION
    await assert.rejects(f.tool({ action: 'decide', itemId: item.id, answers: { q: 'Go ahead.' } }),
      /not an eligible engineering question/)
    await assert.rejects(f.tool({ action: 'question', itemId: item.id }), /not an eligible engineering question/)
    const link = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    const { client } = await f.connect()
    assert.doesNotMatch(JSON.stringify(await linkedThreadLog(f.prisma, client, link, { limit: 25 }, null)),
      /Unclassified decision payload/)
    assert.equal(f.sentAnswers.size, 0)
  })

  it('refuses a restricted launch brief and excludes older unproven transcript receipts', async () => {
    const { ctx, seed } = fixture()
    const f = await readyWriter(ctx, seed)
    const link = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    const { client } = await f.connect()
    f.remote.question = 'Unproven transcript text'
    const receipt = await f.prisma.devTicketCoordination.findFirstOrThrow({ where: { writerId: f.sessionId,
      kind: 'specialist', runId: f.remote.latest } })
    await f.prisma.devTicketCoordination.update({ where: { id: receipt.id },
      data: { lineage: { basis: [{ scopeType: 'channel', scopeId: seed.channelId }], privateSources: [], delegationIds: [] } } })
    const log = await linkedThreadLog(f.prisma, client, link, { limit: 25 }, null)
    assert.ok(!log.entries.length)
    await f.interrupt(true)
    await reconcileWithdrawnWriter(f.prisma, f.sessionId, ctx.mcpSecrets!.resolver, f.connect, f.routes)
    f.ctx.consumedSources = createConsumedSourceSink()
    f.ctx.consumedSources.add({ scopeType: 'channel', scopeId: seed.channelId })
    const calls = f.calls.length
    await assert.rejects(f.launch({ message: 'Restricted launch brief' }), /cannot be shared/)
    assert.equal(f.calls.length, calls)
  })

  it('blocks a queued instruction derived from revoked specialist material', async () => {
    const { ctx, seed } = fixture()
    const f = await readyWriter(ctx, seed)
    const researcher = await f.assign('researcher')
    await researcher.finish('Research to consider')
    await f.tool({ action: 'result', itemId: researcher.item.id })
    const historicalId = randomUUID()
    await f.prisma.$executeRaw`INSERT INTO dev_ticket_writers (
      id, task_id, work_id, agent_id, project_id, team_id, organization_id, assignment_revision,
      generation, source, machine_id, request_key, intent, released_at, withdrawn_at
    ) SELECT ${historicalId}::uuid, task_id, work_id, agent_id, project_id, team_id, organization_id,
      assignment_revision, generation, source, machine_id, ${randomUUID()}::uuid, intent, now(), now()
      FROM dev_ticket_writers WHERE id = ${f.sessionId}::uuid`
    await f.prisma.devTicketCoordination.update({ where: { id: researcher.item.id }, data: { writerId: historicalId } })
    const queued = await f.send('Use the research finding', undefined, [researcher.item.delegationId!])
    assert.ok('itemId' in queued)
    const pendingTurn = String(queued.itemId)
    const instruction = await f.prisma.devTicketCoordination.findUniqueOrThrow({ where: { id: pendingTurn } })
    await f.prisma.devTicketCoordination.update({ where: { id: pendingTurn }, data: { status: 'sending' } })
    await f.prisma.devTicketWriter.update({ where: { id: f.sessionId },
      data: { pendingTurn, pendingDigest: instruction.digest } })
    await f.prisma.agentSpecialist.update({ where: { id: researcher.edge.id }, data: { enabled: false } })
    const calls = f.calls.length
    await assert.rejects(f.check(), /REVOKED/)
    assert.equal(f.calls.length, calls)
    assert.equal((await f.prisma.devTicketCoordination.findUniqueOrThrow({ where: { id: pendingTurn } })).status, 'denied')
    assert.equal((await readWriter(f.prisma, f.sessionId))?.pendingTurn, null)
  })

  it('withholds the stock T3 question tool activity from the ordinary log and read previews', async () => {
    const { ctx, seed } = fixture()
    const f = await readyWriter(ctx, seed)
    f.remote.question = 'Confidential proposal in dynamic tool input'
    f.remote.classification = 'unknown'
    f.remote.questionToolActivity = true
    await f.check()
    const log = await runDevThread('dev_thread_read', { sessionId: f.sessionId }, f.ctx, f.connect, f.routes)
    assert.doesNotMatch(JSON.stringify(log), /Confidential proposal|question-tool/)
    assert.match(JSON.stringify(log), /ordinary-tool/)
    assert.ok(ticketToolHasPrivateContent('dev_thread_read'))
  })

  it('rejects architect release when a cited researcher was revoked after assignment', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'backend')
    const researcher = await f.assign('researcher')
    await researcher.finish('Finding used by the architect')
    await f.tool({ action: 'result', itemId: researcher.item.id })
    const architect = await f.assign('architect', undefined, [researcher.item.delegationId!])
    await architect.finish('Architecture based on that finding')
    await f.prisma.agentSpecialist.update({ where: { id: researcher.edge.id }, data: { enabled: false } })
    const calls = f.calls.length
    await assert.rejects(f.release(architect.item.id), /REVOKED/)
    assert.equal(f.calls.length, calls)
    assert.equal((await f.prisma.devTicketCoordination.findUniqueOrThrow({ where: { id: architect.item.id } })).status, 'open')
  })

  it('delivers an unrelated engineering answer despite revoking a previously read researcher', async () => {
    const { ctx, seed } = fixture()
    const f = await readyWriter(ctx, seed)
    const researcher = await f.assign('researcher')
    await researcher.finish('Unrelated research finding')
    await assert.rejects(f.send('An unread finding', undefined, [researcher.item.delegationId!]), /not read/)
    await f.tool({ action: 'result', itemId: researcher.item.id })
    await f.prisma.agentSpecialist.update({ where: { id: researcher.edge.id }, data: { enabled: false } })
    const question = 'Which approved fixture name should I use?'
    f.remote.question = question
    await f.check()
    const item = (await f.query()).find(row => row.requestId === f.questionKey(question))
    assert.ok(item)
    await f.tool({ action: 'question', itemId: item.id })
    await f.tool({ action: 'decide', itemId: item.id, answers: { q: 'Use the ticket name.' } })
    await f.check()
    await f.check()
    assert.deepEqual([...f.sentAnswers], [f.questionKey(question)])
    f.finish()
    f.ctx.consumedSources = createConsumedSourceSink()
    await f.send('Apply the research finding', undefined, [researcher.item.delegationId!])
    const calls = f.calls.length
    await assert.rejects(f.check(), /REVOKED/)
    assert.equal(f.calls.length, calls)
  })

  it('releases refused reservations so the same ticket generation can reserve again', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'backend')
    await f.interrupt(true)
    await reconcileWithdrawnWriter(f.prisma, f.sessionId, ctx.mcpSecrets!.resolver, f.connect, f.routes)
    const initial = await readWriter(f.prisma, f.sessionId)
    assert.ok(initial?.releasedAt)
    f.remote.archived = false
    f.remote.refuseLaunch = true
    // GUARD_N1_EXPECT_REJECTION
    await assert.rejects(f.launch(), /invalid_request/)
    const refused = await f.prisma.devTicketWriter.findFirstOrThrow({ where: { taskId: f.task.id, noWork: true } })
    assert.ok(refused.releasedAt)
    const sealed = await f.prisma.devTicketCoordination.findFirstOrThrow({ where: { writerId: refused.id, key: 'session' } })
    assert.equal(sealed.status, 'stopped')
    assert.equal(sealed.sealed, null)
    f.remote.refuseLaunch = false
    const selection = fixtureStart(seed, f.task.id, f.environmentId).modelSelection
    await assert.rejects(f.launch({ modelSelection: { ...selection, model: 'claude-fable-5' } }), /reserved for the design/)
    const replacement = await f.launch()
    assert.ok('sessionId' in replacement && replacement.sessionId !== f.sessionId)
    assert.equal((await readWriter(f.prisma, replacement.sessionId as string))?.generation, initial.generation)
  })

  it('closes a pending reply after a terminal observation and drains advice', async () => {
    const { ctx, seed } = fixture()
    const f = await readyWriter(ctx, seed)
    f.remote.question = 'How should the fixture be named?'
    await f.check()
    const question = (await f.query()).find(row => row.requestId === f.questionKey(f.remote.question!))
    assert.ok(question)
    await f.tool({ action: 'decide', itemId: question.id, answers: { q: 'Use the ticket name.' } })
    await f.prisma.devTicketCoordination.update({ where: { id: question.id }, data: { status: 'sending' } })
    const claimed = (await f.query()).find(row => row.id === question.id)
    await f.prisma.devTicketWriter.update({ where: { id: f.sessionId },
      data: { pendingTurn: question.id, pendingDigest: claimed?.digest } })
    f.remote.question = null
    f.finish()
    await f.check()
    assert.equal((await f.query()).find(row => row.id === question.id)?.status, 'closed')
    assert.equal((await readWriter(f.prisma, f.sessionId))?.pendingTurn, null)
    assert.equal(f.sentAnswers.size, 0)
    await f.send('Continue with the approved brief')
    await f.check()
    assert.equal(f.messages.size, 3)
  })

  it('drains a stopped writer claim only after its send lease expires', async () => {
    const { ctx, seed } = fixture()
    const f = await readyWriter(ctx, seed)
    const queued = await f.send('Advice that must not be sent after stop')
    assert.ok('itemId' in queued)
    const pendingTurn = String(queued.itemId)
    const instruction = await f.prisma.devTicketCoordination.findUniqueOrThrow({ where: { id: pendingTurn } })
    await f.prisma.devTicketCoordination.update({ where: { id: pendingTurn },
      data: { status: 'sending', leaseUntil: new Date(Date.now() + 60_000) } })
    await f.prisma.devTicketWriter.update({ where: { id: f.sessionId },
      data: { pendingTurn, pendingDigest: instruction.digest } })
    await f.interrupt()
    await reconcileWithdrawnWriter(f.prisma, f.sessionId, ctx.mcpSecrets!.resolver, f.connect, f.routes)
    assert.equal((await readWriter(f.prisma, f.sessionId))?.pendingTurn, pendingTurn)
    await f.prisma.devTicketCoordination.update({ where: { id: pendingTurn }, data: { leaseUntil: new Date(0) } })
    await reconcileWithdrawnWriter(f.prisma, f.sessionId, ctx.mcpSecrets!.resolver, f.connect, f.routes)
    const current = await readWriter(f.prisma, f.sessionId)
    assert.ok(current && !current.pendingTurn && !current.withdrawnAt)
    assert.equal(f.messages.size, 2)
  })
}
