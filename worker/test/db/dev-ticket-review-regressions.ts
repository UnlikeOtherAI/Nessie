import assert from 'node:assert/strict'
import { ticketReferences } from '../../src/run/dev-ticket-references.js'
import { referenceTests } from './dev-ticket-references.js'
import { randomUUID } from 'node:crypto'
import { Prisma } from '@prisma/client'
import { it } from 'node:test'
import { localFixtureAdmission } from '../../test-harness/local-human-authority.js'
import { claimDevThreadChecks } from '../../src/control/dev-thread-requests.js'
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
  referenceTests(fixture)
  it('waits for delegated work and the complete page, then reports one end for the exact run', async () => {
    const { ctx, seed } = fixture()
    const f = await readyWriter(ctx, seed)
    const before = await f.wakes()
    const run = f.remote.latest
    f.finish()
    f.remote.background = true
    await f.check()
    const link = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    assert.equal(link.state, 'working')
    f.remote.background = false
    f.remote.blocked = true
    await f.check()
    f.remote.blocked = false
    f.remote.hasMore = true
    f.remote.position = 3
    await f.check()
    f.remote.hasMore = false
    f.remote.latest = randomUUID()
    await f.check()
    assert.equal(await f.wakes(), before)
    assert.equal((await f.query()).some(row => row.kind === 'turn' && row.runId === run), false)
    f.remote.latest = run
    await Promise.all([f.check(), f.check()])
    f.remote.archived = true
    await f.check()
    assert.equal(await f.wakes(), before + 1)
    assert.equal(f.classificationInputs.length, 0)
  })

  it('queues one review in the real ticket thread and stops polling a finished writer until new instructions', async () => {
    const { ctx, seed } = fixture()
    const f = await readyWriter(ctx, seed)
    const real = () => f.check(localFixtureAdmission(f.prisma), true)
    const pending = () => f.prisma.runThreadPendingMessage.findMany({ where: { threadId: f.work.threadId },
      select: { message: { select: { content: true } } } })
    await real()
    f.finish()
    f.remote.background = true
    await real()
    assert.equal((await pending()).length, 0)
    f.remote.background = false
    await real()
    await real()
    const rows = await pending()
    assert.equal(rows.length, 1)
    assert.match(rows[0]!.message.content, /Check the evidence against the ticket/)
    const claim = () => claimDevThreadChecks(f.prisma, new Date(), f.work.id)
    const idle = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    assert.equal(idle.requestHintAt, null)
    assert.equal((await claim()).length, 0, 'an idle specialist needs a signal or a new turn')
    await f.send('Repair the failing test in the same branch.')
    assert.equal((await claim()).length, 1)
  })

  it('checks a quiet writer once and rearms only after real progress', async () => {
    const { ctx, seed } = fixture()
    const f = await readyWriter(ctx, seed)
    const before = await f.wakes()
    const check = () => f.check(localFixtureAdmission(f.prisma))
    const age = () => f.prisma.$executeRaw`UPDATE workflow_progress_cursors
      SET checked_at = NOW() - INTERVAL '16 minutes' WHERE writer_id = ${f.sessionId}::uuid`
    f.remote.updatedAt = new Date(Date.now() - 3600_000).toISOString()
    f.remote.position = 3
    await check()
    await check()
    assert.equal(await age(), 1)
    f.remote.position = 4
    await check()
    assert.equal(await f.wakes(), before)
    assert.equal(await age(), 1)
    await Promise.all([check(), check()])
    await check()
    assert.equal(await f.wakes(), before + 1)
    f.remote.position = 5
    await check()
    await age()
    f.remote.background = true
    await check()
    assert.equal(await age(), 0)
    f.remote.background = false
    await check()
    assert.equal(await f.wakes(), before + 1)
    await age()
    await check()
    assert.equal(await f.wakes(), before + 2)
    assert.equal(f.classificationInputs.length, 0)
  })

  it('hands an unanswered technical question to the ticket owner without sending an answer or waking again', async () => {
    const { ctx, seed } = fixture()
    const f = await readyWriter(ctx, seed)
    const before = await f.wakes()
    f.remote.question = 'Kterou variantu mám použít?'
    await f.check()
    const question = (await f.query()).find(row => row.requestId === f.questionKey(f.remote.question!))
    assert.ok(question)
    await f.tool({ action: 'question', itemId: question.id })
    await f.tool({ action: 'escalate', itemId: question.id })
    await f.check()
    await f.check()
    const item = (await f.query()).find(row => row.id === question.id)
    assert.ok(item?.approvalId)
    assert.equal(item.status, 'human')
    assert.equal(item.verdict, 'scope')
    await assert.rejects(f.tool({ action: 'decide', itemId: item.id, answers: { q: 'A' } }), /not an eligible/)
    assert.equal(f.sentAnswers.size, 0)
    assert.equal(f.classificationInputs.length, 1)
    assert.equal(await f.wakes(), before + 1)
  })

  it('routes a second failed classification to a person and stops retrying', async () => {
    const { ctx, seed } = fixture()
    const f = await readyWriter(ctx, seed)
    const before = await f.wakes()
    f.remote.question = 'What should I do here?'
    f.remote.classification = 'error'
    await f.check()
    const item = (await f.query()).find(row => row.requestId === f.questionKey(f.remote.question!))
    assert.ok(item?.leaseUntil)
    await f.check()
    assert.equal(f.classificationInputs.length, 1)
    await f.prisma.devTicketCoordination.update({ where: { id: item.id }, data: { leaseUntil: new Date(0) } })
    await f.check()
    await f.check()
    const current = (await f.query()).find(row => row.id === item.id)
    assert.equal(current?.status, 'human')
    assert.ok(current?.approvalId)
    assert.equal(f.classificationInputs.length, 2)
    assert.equal(await f.wakes(), before)
  })

  it('rechecks an unchanged legacy unknown once after expiry and wakes the assigned agent', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const before = await f.wakes()
    f.remote.question = 'Win čeká, pustíme stejný testy na Linuxu pls?'
    f.remote.classification = 'unknown'
    await f.check()
    const item = (await f.query()).find(row => row.kind === 'question')
    assert.ok(item?.approvalId && item.questionDigest)
    const where = { id: item.id }
    await f.prisma.devTicketCoordination.update({ where, data: { questionPolicy: null } })
    f.remote.classification = 'engineering'
    await f.check()
    assert.equal(f.classificationInputs.length, 1, 'the existing owner still has a pending notice')
    await f.prisma.approvalRequest.update({ where: { id: item.approvalId }, data: { status: 'expired' } })
    await Promise.all([f.check(), f.check()])
    await f.check()
    const current = await f.prisma.devTicketCoordination.findUniqueOrThrow({ where })
    assert.equal(current.status, 'open')
    assert.equal(current.verdict, 'engineering')
    assert.equal(current.approvalId, null)
    assert.equal(current.questionDigest, item.questionDigest)
    assert.equal(f.classificationInputs.length, 2)
    assert.equal(await f.wakes(), before + 1)
    assert.equal(f.sentAnswers.size, 0)
    await f.tool({ action: 'question', itemId: item.id })
    await f.tool({ action: 'escalate', itemId: item.id })
    await f.check()
    const escalated = await f.prisma.devTicketCoordination.findUniqueOrThrow({ where })
    assert.ok(escalated.approvalId && escalated.approvalId !== item.approvalId)
    assert.equal(escalated.verdict, 'scope')
    assert.equal(f.classificationInputs.length, 2)
  })

  for (const verdict of ['scope', 'spend', 'engineering'] as const) {
    it('keeps an expired unknown private on a ' + verdict + ' recheck of a protected decision', async () => {
      const { ctx, seed } = fixture()
      const f = await coordinationFixture(ctx, seed, 'ordinary')
      await f.prisma.task.update({ where: { id: f.task.id }, data: { ownerUserId: seed.outsiderId } })
      const before = await f.wakes()
      f.remote.question = verdict === 'scope' ? 'Planner approval needed. Which deadline wins?'
        : 'Máme koupit další licenci?'
      f.remote.classification = 'unknown'
      await f.check()
      const item = (await f.query()).find(row => row.kind === 'question')
      assert.ok(item?.approvalId)
      const where = { id: item.id }
      await f.prisma.approvalRequest.update({ where: { id: item.approvalId }, data: { status: 'expired' } })
      await f.check()
      assert.equal(f.classificationInputs.length, 1, 'current policy questions are never reclassified')
      await f.prisma.devTicketCoordination.update({ where, data: { questionPolicy: verdict === 'spend' ? null : 1 } })
      f.remote.classification = verdict
      await f.check()
      await f.check()
      const current = await f.prisma.devTicketCoordination.findUniqueOrThrow({ where })
      assert.equal(current.status, 'human')
      assert.equal(current.questionPolicy, 2)
      assert.equal(f.classificationInputs.length, 2)
      assert.equal(await f.wakes(), before)
      assert.equal(f.sentAnswers.size, 0)
      await assert.rejects(f.tool({ action: 'question', itemId: item.id }), /not an eligible/)
      if (verdict === 'engineering') {
        assert.equal(current.verdict, 'unknown')
        assert.equal(current.approvalId, item.approvalId)
        return
      }
      assert.equal(current.verdict, verdict)
      assert.ok(current.approvalId && current.approvalId !== item.approvalId)
      const cards = await f.prisma.approvalRequest.findMany({ where: { taskId: f.task.id,
        context: { path: ['itemId'], equals: item.id } } })
      assert.equal(cards.length, 2)
      const card = cards.find(row => row.id === current.approvalId)
      assert.equal(card?.status, 'pending')
      assert.equal(card?.requiredApproverUserId, verdict === 'scope' ? seed.outsiderId : seed.editorId)
    })
  }

  it('preserves private routing when a pull-only kickoff throws after writing', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const before = await f.wakes()
    f.remote.openPr = f.remote.failWake = true
    f.remote.pullUrl = 'https://forge.example/demo/app/pulls/10'
    f.remote.question = 'potřebuju schválení změny rozsahu'
    f.remote.classification = 'scope'
    await f.check()
    assert.equal(f.wakeNotices.length, 1)
    assert.equal(await f.wakes(), before)
    assert.ok((await f.query()).some(item => item.status === 'human' && item.approvalId))
    f.remote.failWake = false
    await f.check()
    await f.check()
    assert.equal(await f.wakes(), before + 1)
    assert.equal(f.classificationInputs.length, 1)
  })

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
    assert.ok(!('projectGroup' in replacement), 'grouping by default needs the group tool too')
    assert.equal((await readWriter(f.prisma, replacement.sessionId as string))?.generation, initial.generation)
    const old = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    assert.ok(old.fencedAt)
    await f.prisma.devThreadLink.updateMany({ where: { taskId: f.task.id }, data: { groupState: Prisma.DbNull } })
    const ungranted = (await ticketReferences(f.ctx, { references: true })).sessions
    assert.ok(ungranted.length > 1 && ungranted.every(row => !row.projectGroupPending),
      'an agent without the group tool is not asked to group')
    const owned = (await ticketReferences({ ...f.ctx, resolvedBuiltinToolIds: new Set(['dev_thread_group']) },
      { references: true })).sessions
    assert.deepEqual(owned.filter(row => row.projectGroupPending).map(row => row.sessionId), [replacement.sessionId])
    assert.ok(owned.some(row => row.sessionId === f.sessionId && row.released))
    assert.ok(owned.some(row => row.sessionId === replacement.sessionId && !row.released))
    assert.ok(owned.every(row => !row.statusOnly && row.ownerTicketId === f.task.id))
  })

  it('closes a pending reply after a terminal observation and drains advice', async () => {
    const { ctx, seed } = fixture()
    const f = await readyWriter(ctx, seed)
    f.remote.question = 'How should the fixture be named?'
    await f.check()
    const question = (await f.query()).find(row => row.requestId === f.questionKey(f.remote.question!))
    assert.ok(question)
    const decision = { action: 'decide', itemId: question.id, answers: { q: 'Use the ticket name.' } }
    await assert.rejects(f.tool(decision), /Read the pending question/)
    await f.tool({ action: 'question', itemId: question.id })
    await f.tool(decision)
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
    await assert.rejects(f.send('Continue with the approved brief'), /current sources cannot be shared/)
    f.ctx.consumedSources = createConsumedSourceSink()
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

  it('allows shared team-visible specialist own-agent docs and rejects private specialist docs on release', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'backend')
    const architect = await f.assign('architect')
    const delegation = await f.prisma.agentDelegation.findUniqueOrThrow({ where: { id: architect.item.delegationId! } })
    await f.prisma.agentDelegation.update({ where: { id: delegation.id }, data: {
      status: 'completed', resultText: 'Architecture using own published AGENTS.md',
      resultDisclosureBasis: [{ scopeType: 'agent', scopeId: delegation.targetAgentId }],
      resultPrivateSources: [],
    } })
    await f.release(architect.item.id)
    await f.check()
    assert.equal(f.messages.size, 1)
    f.finish()
    const tester = await f.assign('tester')
    const testerDel = await f.prisma.agentDelegation.findUniqueOrThrow({ where: { id: tester.item.delegationId! } })
    await f.prisma.agent.update({ where: { id: testerDel.targetAgentId }, data: { visibility: 'private' } })
    await f.prisma.agentDelegation.update({ where: { id: testerDel.id }, data: {
      status: 'completed', resultText: 'Private specialist notes',
      resultDisclosureBasis: [{ scopeType: 'agent', scopeId: testerDel.targetAgentId }],
      resultPrivateSources: [],
    } })
    await assert.rejects(f.release(tester.item.id), /cannot be shared/)
  })
}
