import { createConsumedSourceSink } from '@nessie/runtime/consumed-source-sink'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import { resolveApprovalRequest } from '../../../api/src/services/approvals.js'
import { approvalTools } from '../../../api/src/mcp/tools/approvals.js'
import type { McpToolContext } from '../../../api/src/mcp/tool-context.js'
import { linkedThreadLog } from '@nessie/mcp-manage'
import { parseProjectId } from '@nessie/schemas'
import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { reconcileWithdrawnWriter } from '../../src/control/dev-ticket-reconcile.js'
import { returnDelegationResults } from '../../src/run/delegation/return.js'
import { runDevThread } from '../../src/run/dev-thread-tools.js'
import { readWriter } from '../../src/run/dev-ticket-writer.js'
import { coordinationFixture, type Parent } from './dev-ticket-coordination-fixture.js'
import { registerCancelledQueueTests } from './dev-ticket-cancelled-queue.js'
import { registerReviewerApprovalTests } from './dev-ticket-reviewer-approvals.js'
import { registerStalePendingTests } from './dev-ticket-stale-pending.js'
import { registerTicketRepairTests } from './dev-ticket-review-regressions.js'
import { fixtureStart } from './dev-ticket-writer.js'
import type { TicketWorkSeed } from './ticket-work-fixture.js'

async function checkTicketSpecialistTurns(parent: Parent, seed: TicketWorkSeed) {
  const f = await coordinationFixture(parent, seed, 'ui')
  if (!await f.prisma.agent.count({ where: { organizationId: seed.organizationId, agentKind: 'personal_assistant' } })) {
    await f.prisma.agent.create({ data: { organizationId: seed.organizationId, name: 'Personal Assistant',
      agentKind: 'personal_assistant', systemManaged: true, surfacePolicy: 'dm_only',
      delegationMode: 'act_as_requesting_user' } })
  }
  const html = '<!doctype html><html><body><main>Mockup</main></body></html>'
  await assert.rejects(f.assign('design', 'not-fable'), /pinned Fable/)
  const design = await f.assign('design')
  const architect = await f.assign('architect')
  const tester = await f.assign('tester')
  const researcher = await f.assign('researcher')
  await tester.finish('Acceptance criteria')
  await architect.finish('Can the writer reuse the existing view?')
  await researcher.finish('Finding: https://example.test/source')
  const researchBasis = { scopeType: 'project', scopeId: seed.projectId } as const
  await f.prisma.agentDelegation.update({
    where: { id: researcher.item.delegationId! }, data: { resultDisclosureBasis: [researchBasis] },
  })
  const research = await f.tool({ action: 'result', itemId: researcher.item.id })
  assert.match(JSON.stringify(research), /example.test\/source/)
  assert.deepEqual(f.ctx.consumedSources!.list(), [researchBasis])
  await f.release(tester.item.id)
  await f.prisma.agentDelegation.update({ where: { id: architect.item.delegationId! },
    data: { resultDisclosureBasis: [{ scopeType: 'channel', scopeId: seed.channelId }] } })
  await assert.rejects(f.release(architect.item.id), /cannot be shared/)
  await f.prisma.agentDelegation.update({ where: { id: architect.item.delegationId! },
    data: { resultDisclosureBasis: [] } })
  await f.release(architect.item.id)
  await f.check()
  assert.equal(f.messages.size, 0)
  const designResult = await design.finish(html)
  const initialRunId = f.ctx.run.id
  await f.prisma.run.update({ where: { id: initialRunId }, data: { status: 'completed' } })
  await f.prisma.agentTicketWork.update({ where: { id: f.work.id }, data: { status: 'parked' } })
  await returnDelegationResults(f.prisma, designResult)
  assert.equal((await f.prisma.agentDelegation.findUniqueOrThrow({ where: { id: designResult.id } })).deliveredAt, null)
  await f.prisma.agentTicketWork.update({ where: { id: f.work.id }, data: { status: 'active' } })
  await returnDelegationResults(f.prisma, designResult)
  await returnDelegationResults(f.prisma, designResult)
  const deliveries = await f.prisma.agentTriggerDelivery.findMany({
    where: { triggerId: seed.triggerId, dedupeKey: 'specialist-return:' + f.sessionId + ':' + initialRunId },
  })
  assert.equal(deliveries.length, 1)
  const resumed = await f.prisma.run.findFirstOrThrow({
    where: { ticketWorkId: f.work.id, triggerDeliveryId: deliveries[0]!.id },
  })
  const job = await f.prisma.queueJob.findFirstOrThrow({ where: { payload: { path: ['runId'], equals: resumed.id } } })
  const actor = (job.payload as { actorContext: typeof f.ctx.actorContext }).actorContext
  assert.equal(actor.actor.actorType, 'agent')
  assert.equal(actor.actionContext.effectiveUserId, undefined)
  assert.equal(actor.actionContext.ticketWorkId, f.work.id)
  await f.prisma.run.update({ where: { id: resumed.id }, data: { status: 'running' } })
  f.ctx.run.id = resumed.id
  assert.deepEqual(await f.tool({ action: 'result', itemId: design.item.id }),
    { status: 'completed', result: html, sourceDelegationId: design.item.delegationId })
  await f.release(design.item.id)
  await f.check()
  assert.equal(f.messages.size, 1)
  await f.check()
  assert.equal(f.messages.size, 1)
  const completedRun = f.remote.latest
  f.finish()
  await Promise.all([f.check(), f.check()])
  await f.check()
  assert.equal((await f.query()).filter(row => row.kind === 'turn' && row.runId === completedRun).length, 1)
  f.finish()
  await f.check()
  assert.deepEqual([...f.messages.values()].map(row => String(row.message).split('\n\n')[1]),
    [html, 'Can the writer reuse the existing view?', 'Acceptance criteria'])
  assert.equal(f.calls.filter(call => call.name === 't3_thread_launch').length, 1)
  assert.equal(await f.prisma.devTicketWriter.count({ where: { taskId: f.task.id } }), 1)

  f.finish('failed')
  const waking = (await f.prisma.agentTicketWork.findUniqueOrThrow({ where: { id: f.work.id } })).wakeCount
  await Promise.all([f.check(), f.check()])
  await f.check()
  const terminal = (await f.query()).filter(row => row.kind === 'turn' && row.runId === f.remote.latest)
  assert.equal(terminal.length, 1)
  assert.equal(terminal[0]?.status, 'failed')
  assert.equal((await f.prisma.agentTicketWork.findUniqueOrThrow({ where: { id: f.work.id } })).wakeCount, waking + 1)
  assert.equal(await f.prisma.agentTriggerDelivery.count({ where: { payload: { path: ['workId'], equals: f.work.id } } }), waking + 1)

  const requestKey = randomUUID()
  await f.send('Repair the failed check.', requestKey)
  f.remote.lost = true
  await assert.rejects(f.check(), /unreachable/)
  await assert.rejects(f.send('Different text', requestKey), /being reconciled/)
  await assert.rejects(f.send('Different key'), /being reconciled/)
  const generation = (await readWriter(f.prisma, f.sessionId))?.generation
  await Promise.all([f.check(), f.check()])
  assert.equal(f.messages.size, 4)
  assert.equal((await readWriter(f.prisma, f.sessionId))?.pendingTurn, null)
  assert.equal((await readWriter(f.prisma, f.sessionId))?.generation, generation)
  const replay = f.calls.filter(call => call.name === 't3_thread_send').slice(-2)
  assert.equal(replay[0]?.args.clientRequestId, replay[1]?.args.clientRequestId)

  const engineering = 'Which scope contains this password-free secret fixture?'
  f.remote.question = engineering
  f.remote.classification = 'error'
  await f.check()
  const question = (await f.query()).find(row => row.requestId === f.questionKey(engineering))
  assert.ok(question)
  const answerArgs = { action: 'decide', itemId: question.id, answers: { q: 'Use the fixture.' } }
  await assert.rejects(f.tool({ ...answerArgs, verdict: 'engineering' }))
  await assert.rejects(f.tool(answerArgs), /not an eligible engineering question/)
  await assert.rejects(f.tool({ action: 'question', itemId: question.id }), /not an eligible engineering question/)
  const link = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
  const { client } = await f.connect()
  assert.ok(!JSON.stringify(await linkedThreadLog(f.prisma, client, link, { limit: 10 }, null)).includes(engineering))
  assert.equal((await f.prisma.devTicketCoordination.findUniqueOrThrow({ where: { id: question.id } })).verdict, null)
  const before = await f.wakes()
  const classifications = f.classificationInputs.length
  f.remote.classification = 'engineering'
  await f.check()
  assert.equal(f.classificationInputs.length, classifications)
  assert.equal(await f.wakes(), before)
  await f.prisma.devTicketCoordination.update({ where: { id: question.id }, data: { leaseUntil: new Date(0) } })
  await Promise.all([f.check(), f.check()])
  await f.check()
  assert.equal(f.classificationInputs.length, classifications + 1)
  assert.equal(await f.wakes(), before + 1)
  const openStatus = await f.tool({ action: 'status' })
  assert.ok('items' in openStatus && Array.isArray(openStatus.items))
  const openQuestion = openStatus.items.find(item => item.id === question.id)
  assert.equal(openQuestion?.agentCanDecide, true)
  assert.equal('requestId' in (openQuestion ?? {}), false)
  assert.equal('questionDigest' in (openQuestion ?? {}), false)
  const actual = await f.tool({ action: 'question', itemId: question.id })
  assert.match(JSON.stringify(actual), /password-free secret fixture/)
  const race = await Promise.allSettled([f.tool(answerArgs), f.tool(answerArgs)])
  assert.equal(race.filter(result => result.status === 'fulfilled').length, 1)
  await Promise.all([f.check(), f.check()])
  await f.check()
  assert.deepEqual([...f.sentAnswers], [f.questionKey(engineering)])
  assert.equal((await f.query()).filter(row => row.requestId === f.questionKey(engineering)).length, 1)

  const { tokenVersion } = await f.prisma.user.findUniqueOrThrow({
    where: { id: seed.editorId }, select: { tokenVersion: true },
  })
  const credential = await f.prisma.agentAccessCredential.create({ data: {
    userId: seed.editorId, teamId: seed.teamId, projectId: seed.projectId, organizationId: seed.organizationId,
    scopes: ['approvals_read', 'approvals_write'], tokenVersion, label: 'Ticket review test', tokenPrefix: 'nag1_test',
    tokenHash: randomUUID(), expiresAt: new Date(Date.now() + 60_000),
  } })
  const pairedContext: McpToolContext = {
    prisma: f.prisma, scopes: ['approvals_read', 'approvals_write'], actorContext: {
      ...seed.actorContext,
      tenant: { ...seed.actorContext.tenant, projectId: parseProjectId(seed.projectId) },
      actionContext: { ...seed.actorContext.actionContext, agentCredentialId: credential.id },
    },
    checkPolicy: async () => ({ allowed: true, reasonCode: 'ALLOWED' }),
    encryptionKeyRing: 'ticket-review-test', getTask: async () => null,
    isProjectAccessibleToActor: async () => true, spreadsheet: null,
  }
  const decideTool = approvalTools().find(tool => tool.name === 'nessie_approval_decide')!
  const acknowledge = (approvalId: string, decision: 'approve' | 'decline' = 'approve') =>
    decideTool.run(pairedContext, { approvalId, decision })
  const readNotice = (approvalId: string) => approvalTools().find(tool => tool.name === 'nessie_approval_get')!
    .run(pairedContext, { approvalId }) as Promise<{ approval: { canDecide: boolean } }>
  const readQueue = () => approvalTools().find(tool => tool.name === 'nessie_approvals_list')!
    .run(pairedContext, {}) as Promise<{ approvals: { id: string; canDecide: boolean }[] }>
  for (const [text, verdict, decision] of [
    ['co s tim pls?', 'unknown', 'decline'],
    ['Přidáme placený plán a změníme rozsah?', 'scope', 'approve'],
    ['pls add payed servise, neu subscripton', 'spend', 'approve'],
    ['please confirm a different subscription', 'spend', 'decline'],
  ] as const) {
    f.remote.question = text
    f.remote.classification = verdict
    await Promise.all([f.check(), f.check()])
    const item = (await f.query()).find(row => row.requestId === f.questionKey(text))
    assert.ok(item && item.verdict === verdict)
    await assert.rejects(f.tool({ ...answerArgs, itemId: item.id }), /not an eligible engineering question/)
    const notices = await f.prisma.approvalRequest.findMany({ where: { context: { path: ['itemId'], equals: item.id },
      requiredApproverUserId: seed.editorId } })
    assert.equal(notices.length, 1)
    const { id: noticeId } = notices[0]!
    assert.equal((await readNotice(noticeId)).approval.canDecide, true)
    if (verdict === 'scope') {
      await f.prisma.task.update({ where: { id: f.task.id }, data: { ownerUserId: seed.outsiderId } })
      const stale = await resolveApprovalRequest(f.prisma, noticeId, seed.actorContext, 'approved')
      assert.ok(stale && 'error' in stale)
      assert.equal((await readNotice(noticeId)).approval.canDecide, false)
      assert.equal((await readQueue()).approvals.find(row => row.id === noticeId)?.canDecide, false)
      const refusedByMcp = await acknowledge(noticeId)
      assert.equal((refusedByMcp as { code: string }).code, 'APPROVER_REQUIRED', JSON.stringify(refusedByMcp))
      assert.equal((await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: noticeId } })).status, 'pending')
      await f.prisma.task.update({ where: { id: f.task.id }, data: { ownerUserId: null } })
    } else {
      if (decision === 'decline') {
        await f.prisma.agentAccessCredential.update({ where: { id: credential.id }, data: { revokedAt: new Date() } })
        assert.equal((await acknowledge(noticeId, decision) as { status: number }).status, 403)
        await f.prisma.agentAccessCredential.update({ where: { id: credential.id }, data: { revokedAt: null } })
      }
      const acknowledged = await acknowledge(noticeId, decision)
      const status = decision === 'approve' ? 'approved' : 'rejected'
      assert.equal((acknowledged as { approval?: { status: string } }).approval?.status, status,
        JSON.stringify(acknowledged))
      const audit = await f.prisma.auditLog.findFirstOrThrow({ where: {
        resourceId: noticeId, action: 'approval.' + status, actorId: seed.editorId,
      } })
      assert.ok(audit.entryHash)
      assert.equal((audit.metadata as { agentCredentialId?: string }).agentCredentialId, credential.id)
      assert.equal((await f.prisma.devTicketCoordination.findUniqueOrThrow({ where: { id: item.id } })).status, 'human')
      const resolvedRow = ((await f.tool({ action: 'status' })) as { items: Record<string, unknown>[] }).items
        .find(row => row.id === item.id)
      assert.equal(resolvedRow?.approvalStatus, status)
      assert.equal(resolvedRow?.privateCardDelivered, true)
      assert.equal(resolvedRow?.agentCanDecide, false)
    }
    f.remote.question = null
    await f.check()
    const final = await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: noticeId } })
    assert.equal(final.status, verdict === 'scope' ? 'expired' : decision === 'approve' ? 'approved' : 'rejected')
  }
  f.remote.protectedItem = randomUUID()
  await Promise.all([f.check(), f.check()])
  assert.equal(await f.wakes(), before + 6, 'human-routed questions and secret requests wake the coordinator once each')
  assert.ok(f.wakeNotices.every(n => !/co s tim pls|Přidáme placený|neu subscripton|different subscription|protected prompt text/.test(n)))
  const secret = (await f.query()).find(item => item.verdict === 'secret')
  assert.ok(secret?.approvalId)
  assert.equal(await f.prisma.approvalRequest.count({ where: { id: secret.approvalId, requiredApproverUserId: seed.editorId } }), 1)
  const notices = await f.prisma.userAlert.findMany({ where: { approvalRequestId: secret.approvalId } })
  assert.equal(notices.length, 1)
  assert.equal(notices[0]?.userId, seed.editorId)
  assert.ok(notices[0]?.messageId && notices[0].channelId !== seed.channelId)
  const outsider = { ...seed.actorContext, actor: {
    ...seed.actorContext.actor, actorId: seed.outsiderId as typeof seed.actorContext.actor.actorId,
  } }
  const refused = await resolveApprovalRequest(f.prisma, secret.approvalId, outsider, 'approved')
  assert.ok(!refused || 'error' in refused)
  const resolved = await resolveApprovalRequest(f.prisma, secret.approvalId, seed.actorContext, 'approved')
  assert.ok(resolved && !('error' in resolved))
  assert.equal(f.messages.size, 4)
  assert.equal(f.sentAnswers.size, 1)
  f.remote.protectedItem = null
  f.remote.child = true
  const readApproval = () => runDevThread('dev_thread_read', { sessionId: f.sessionId }, f.ctx, f.connect, f.routes)
  f.remote.childOrigin = 'earlier-private-run'
  assert.ok(!('childApprovalPending' in await readApproval()))
  await f.check()
  assert.equal(await f.wakes(), before + 6, 'a pending reviewer from another turn cannot wake this turn')
  assert.ok(!(await f.query()).some(row => row.verdict === 'approval'))
  f.remote.childOrigin = undefined
  // Already handled older items must not take the whole notification batch.
  const { organizationId, teamId, projectId, workId, writerId, coordinatorRunId } = secret
  await f.prisma.devTicketCoordination.createMany({ data: Array.from({ length: 8 }, (_, index) => ({
    organizationId, teamId, projectId, workId, generation: secret.generation, writerId, coordinatorRunId,
    key: 'backlog:' + index, kind: 'question', verdict: 'secret', status: 'human',
    approvalId: secret.approvalId, runId: f.remote.latest, createdAt: new Date(0),
  })) })
  const waiting = await readApproval()
  assert.ok('childApprovalPending' in waiting && waiting.childApprovalPending)
  assert.match(String(waiting.notice), /subagent needs approval/)
  assert.doesNotMatch(JSON.stringify(waiting), /protected prompt text|secret_request|approval_request/)
  f.remote.link = 't3-thread://v1/session'
  await f.check()
  await f.check()
  assert.equal(await f.wakes(), before + 7, 'one redacted wake even when the parent has no pending request')
  assert.ok(!f.calls.some(c => c.name === 't3_thread_read' && c.args.threadId === 'fork'))
  f.remote.active = false
  f.remote.background = true
  f.remote.runless = true
  await f.check()
  await f.check()
  assert.equal(await f.wakes(), before + 8, 'runless reviewer while the visible parent waits')
  assert.ok('childApprovalPending' in await readApproval(), 'visible parent waiting on a runless reviewer')
  const childNotices = (await f.query()).filter(row => row.verdict === 'approval')
  assert.equal(childNotices.length, 1, 'one owner notice for all approvals on the same parent turn')
  const child = childNotices[0]!
  assert.equal(child.status, 'human')
  assert.ok(child.approvalId)
  assert.equal(child.requestId, null)
  await f.prisma.devTicketCoordination.deleteMany({ where: { writerId, key: { startsWith: 'backlog:' } } })
  const alerts = await f.prisma.userAlert.findMany({ where: { approvalRequestId: child.approvalId } })
  assert.equal(alerts.length, 1)
  assert.equal(alerts[0]?.userId, seed.editorId)
  assert.ok(alerts[0]?.messageId && alerts[0].channelId !== seed.channelId)
  const card = await f.prisma.message.findUniqueOrThrow({ where: { id: alerts[0].messageId } })
  assert.doesNotMatch(JSON.stringify([card.content, card.metadata]), /protected prompt text|reviewer|secret_request/)
  const writer = await readWriter(f.prisma, f.sessionId)
  assert.ok(writer?.sessionId)
  assert.equal(await f.prisma.executorT3SessionFeed.count({ where: { executorId: writer.machineId } }), 0)
  assert.ok(card.content.includes('[T3 Code](https://app.t3.codes/threads/fixture%3Aremote/' + writer.sessionId + ')'))
  assert.ok(!card.content.includes('t3-thread:'))
  const childStatus = async () => {
    const status = await f.tool({ action: 'status' })
    assert.ok('items' in status && Array.isArray(status.items))
    return status.items.find(item => item.id === child.id)
  }
  const activeChild = await childStatus()
  assert.equal(activeChild?.privateCardDelivered, true)
  assert.equal(activeChild?.approvalStatus, 'pending')
  assert.equal(activeChild?.agentCanDecide, false)
  const alert = { id: alerts[0].id }
  await f.prisma.userAlert.update({ where: alert, data: { messageId: null } })
  const undeliveredChild = await childStatus()
  assert.equal(undeliveredChild?.privateCardDelivered, false, 'a request and alert alone are not a card receipt')
  assert.equal(undeliveredChild?.approvalStatus, 'pending')
  await f.prisma.userAlert.update({ where: alert, data: { messageId: card.id } })
  await assert.rejects(f.tool({ ...answerArgs, itemId: child.id }), /not an eligible engineering question/)
  assert.equal(f.sentAnswers.size, 1)
  // Keep the parent task as origin proof while the child is missing from the list.
  f.remote.hideChild = true
  const priorLists = f.remote.childLists
  assert.ok(!('childApprovalPending' in await readApproval()), 'no stale child flag on a later read')
  assert.equal(f.remote.childLists, priorLists + 1, 'the empty child list was fetched successfully')
  await f.check()
  const request = () => f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: child.approvalId! } })
  assert.equal((await request()).status, 'pending', 'an inconclusive scan cannot close the notice')
  const afterScan = f.remote.childLists
  f.remote.child = false
  assert.ok(!('childApprovalPending' in await readApproval()))
  assert.equal(f.remote.childLists, afterScan, 'a command alone cannot authorize listing reviewers')
  f.remote.hideChild = false
  f.remote.background = false
  f.finish()
  await f.check()
  assert.equal((await f.query()).find(row => row.id === child.id)?.status, 'closed')
  assert.equal((await request()).status, 'expired')
  const closedChild = await childStatus()
  assert.equal(closedChild?.approvalStatus, 'expired')
  assert.equal(closedChild?.privateCardDelivered, true)
  assert.equal(closedChild?.agentCanDecide, false)
  const closedCard = await f.prisma.message.findUniqueOrThrow({ where: { id: card.id } })
  assert.equal((closedCard.metadata as { approvalGate: { status: string } }).approvalGate.status, 'cancelled')
  // The read was scoped to one reply capability. Start the next model turn with a fresh source sink.
  f.ctx.consumedSources = createConsumedSourceSink()
  // The simulated Computer has no daemon to heartbeat during the approval round trips.
  assert.ok(writer.machineId)
  const now = new Date()
  await f.prisma.executor.update({ where: { id: writer.machineId }, data: { lastSeenAt: now, t3ConnectObservedAt: now } })

  const selection = fixtureStart(seed, f.task.id, f.environmentId).modelSelection
  const switched = await f.tool({ action: 'model', requestKey: randomUUID(), selection, reason: 'Use the admitted model' })
  assert.ok('status' in switched && switched.status === 'deferred_to_next_launch')
  await f.send('Cancelled follow-up')
  await f.interrupt(true)
  const stopped = await readWriter(f.prisma, f.sessionId)
  assert.ok(stopped?.withdrawnAt && !stopped.releasedAt)
  await assert.rejects(f.check(), /has ended/)
  await reconcileWithdrawnWriter(f.prisma, f.sessionId, parent.mcpSecrets!.resolver, f.connect, f.routes)
  assert.ok((await readWriter(f.prisma, f.sessionId))?.releasedAt)
  assert.equal(f.messages.size, 4)
  assert.equal(f.calls.filter(call => call.name === 't3_thread_launch').length, 1)
}

async function checkTicketSpecialistRefusals(parent: Parent, seed: TicketWorkSeed) {
  const f = await coordinationFixture(parent, seed, 'backend')
  await assert.rejects(f.assign('design'), /no design assignment/)
  assert.ok(!(await f.query()).some(item => item.verdict === 'design'))
  const architect = await f.assign('architect')
  const tester = await f.assign('tester')
  await tester.finish('Exact acceptance cases')
  await architect.finish('Approved architect contribution')
  await f.release(tester.item.id)
  await f.release(architect.item.id)
  await f.check()
  f.finish()
  await f.check()
  assert.deepEqual([...f.messages.values()].map(row => String(row.message).split('\n\n')[1]),
    ['Approved architect contribution', 'Exact acceptance cases'])
  const selection = fixtureStart(seed, f.task.id, f.environmentId).modelSelection
  await assert.rejects(f.tool({ action: 'model', requestKey: randomUUID(), selection,
    reason: 'Do not switch during work' }), /Wait for the current T3 turn/)
  await f.send('First queued instruction')
  await f.send('Second queued instruction')
  await f.check()
  assert.equal(f.messages.size, 2)
  f.finish()
  await f.check()
  await f.check()
  assert.equal(f.messages.size, 3)
  f.finish()
  await f.check()
  assert.deepEqual([...f.messages.values()].slice(2).map(row => row.message),
    ['First queued instruction', 'Second queued instruction'])
  const researcher = await f.assign('researcher')
  await researcher.finish('restricted findings')
  await f.prisma.agentDelegation.update({ where: { id: researcher.item.delegationId! }, data: {
    resultDisclosureBasis: [{ scopeType: 'channel', scopeId: randomUUID() }],
  } })
  await assert.rejects(f.tool({ action: 'result', itemId: researcher.item.id }), /no longer read the sources/)
  f.remote.question = randomUUID()
  await f.check()
  const staleQuestion = (await f.query()).find(item => item.requestId === f.questionKey(f.remote.question!))
  assert.ok(staleQuestion)
  await f.prisma.task.update({ where: { id: f.task.id }, data: { startGeneration: { increment: 1 } } })
  const messageCount = f.calls.length
  await assert.rejects(f.tool({ action: 'decide', itemId: staleQuestion.id,
    answers: { q: 'Stale answer' } }), /Stale/)
  await assert.rejects(f.check(), /Stale/)
  assert.equal(f.calls.length, messageCount)

  const other = await coordinationFixture(parent, seed, 'backend')
  const old = await other.assign('architect')
  await old.finish('Do not deliver this after revocation.')
  await other.release(old.item.id)
  const unavailable = async () => ({ status: 'unavailable' } as const)
  const authUnavailable: HumanAuthorityAdmission = Object.assign(unavailable, {
    prepare: async () => ({ decision: await unavailable() }), consume: unavailable,
  })
  const beforeUnavailable = other.calls.length
  await assert.rejects(other.check(authUnavailable), /SPECIALIST_AUTHORITY_UNAVAILABLE/)
  assert.equal(other.calls.length, beforeUnavailable)
  assert.equal((await other.prisma.devTicketCoordination.findUniqueOrThrow({ where: { id: old.item.id } })).status, 'ready')
  await other.prisma.agentSpecialist.update({ where: { id: old.edge.id }, data: { enabled: false } })
  const beforeRevocationCheck = other.calls.length
  await assert.rejects(other.check(), /REVOKED/)
  assert.equal(other.calls.length, beforeRevocationCheck)
  await assert.rejects(other.tool({ action: 'result', itemId: old.item.id }), /REVOKED/)
  assert.equal(other.messages.size, 0)

  const otherProject = await other.prisma.project.create({ data: { name: 'Other team', organizationId: seed.organizationId } })
  const otherTeam = await other.prisma.team.create({ data: { name: 'Other team', projectId: otherProject.id } })
  const actorContext = { ...other.ctx.actorContext, tenant: { ...other.ctx.actorContext.tenant,
    teamId: otherTeam.id as typeof other.ctx.actorContext.tenant.teamId } }
  const calls = other.calls.length
  await assert.rejects(runDevThread('dev_thread_coordinate', { action: 'status', sessionId: other.sessionId },
    { ...other.ctx, actorContext }, other.connect, other.routes), /No access/)
  assert.equal(other.calls.length, calls)
  const session = (await other.query()).find(item => item.kind === 'session')!
  const dedupe = { writerId: other.sessionId, workId: session.workId, organizationId: session.organizationId,
    projectId: session.projectId, generation: session.generation, coordinatorRunId: session.coordinatorRunId,
    key: 'same-observation', kind: 'turn', status: 'completed' }
  const scopedRows = await other.prisma.devTicketCoordination.createMany({ skipDuplicates: true,
    data: [{ ...dedupe, teamId: seed.teamId }, { ...dedupe, teamId: otherTeam.id }] })
  assert.equal(scopedRows.count, 2)
  await other.interrupt()
  await other.check()
  assert.equal(other.messages.size, 0)

  await other.prisma.task.update({ where: { id: other.task.id }, data: { startGeneration: { increment: 1 } } })
  await assert.rejects(other.check(), /Stale/)
  assert.equal(other.messages.size, 0)
}

export function registerTicketSpecialistTests(fixture: () => { ctx: Parent; seed: TicketWorkSeed }) {
  it('coordinates UI turns and recovers the original writer', async () => {
    const { ctx, seed } = fixture()
    await checkTicketSpecialistTurns(ctx, seed)
  })
  it('orders backend turns and refuses revoked or stale work', async () => {
    const { ctx, seed } = fixture()
    await checkTicketSpecialistRefusals(ctx, seed)
  })
  registerReviewerApprovalTests(fixture)
  registerCancelledQueueTests(fixture)
  it('answers an ordinary writer after a model switch without enabling specialists', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    assert.equal((await f.query()).length, 0)
    f.remote.model = 'astra'
    f.remote.question = 'Můžu do větve přidat změny z main?'
    await f.check()
    await f.check()
    const item = (await f.query()).find(row => row.kind === 'question')!
    assert.equal(item.verdict, 'engineering')
    assert.equal(f.classificationInputs.length, 1)
    await assert.rejects(f.tool({ action: 'assign', role: 'tester', agentId: seed.agentId, evidence: 'test' }),
      /Specialist/)
    const decide = () => f.tool({ action: 'decide', itemId: item.id, answers: { q: 'Ano, jen do větve.' } })
    await assert.rejects(decide(), /Read the pending question/)
    await f.tool({ action: 'question', itemId: item.id })
    await decide()
    await f.check()
    await f.check()
    assert.equal(f.sentAnswers.size, 1)
    f.finish()
    f.ctx.consumedSources = createConsumedSourceSink()
    await f.send('Check the updated branch.')
    assert.equal(f.messages.size, 1)
  })
  registerTicketRepairTests(fixture)
  registerStalePendingTests(fixture)
}
