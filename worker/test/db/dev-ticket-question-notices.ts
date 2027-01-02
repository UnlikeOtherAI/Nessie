import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import type { UoaSessionIdentity } from '@nessie/schemas'
import { it, type TestContext } from 'node:test'
import { coordinationFixture, type Parent } from './dev-ticket-coordination-fixture.js'
import { withPausedGoal } from './dev-ticket-move-guards.js'
import type { TicketWorkSeed } from './ticket-work-fixture.js'

async function noticeFixture(t: TestContext, ctx: Parent, seed: TicketWorkSeed, ownerIdentity?: UoaSessionIdentity) {
  const f = await coordinationFixture(ctx, seed, 'ordinary', ownerIdentity)
  const { organizationId } = seed
  if (!await f.prisma.agent.count({ where: { organizationId, agentKind: 'personal_assistant' } })) {
    await f.prisma.agent.create({ data: { organizationId, name: 'Personal Assistant',
      agentKind: 'personal_assistant', systemManaged: true, surfacePolicy: 'dm_only',
      delegationMode: 'act_as_requesting_user' } })
  }
  // Keep these cases from exhausting the shared agent’s pending-card allowance.
  t.after(async () => {
    await f.prisma.approvalRequest.updateMany({ where: { taskId: f.task.id, status: 'pending' },
      data: { status: 'expired' } })
  })
  return f
}

export function questionNoticeTests(fixture: () => { ctx: Parent; seed: TicketWorkSeed }) {
  it('expires the prior secret card even when the next turn already needs approval', async t => {
    const { ctx, seed } = fixture()
    const f = await noticeFixture(t, ctx, seed)
    const state = async (id: string) => (await f.prisma.approvalRequest.findUniqueOrThrow({ where: { id } })).status
    f.remote.protectedItem = randomUUID()
    await f.check()
    const secret = (await f.query()).find(row => row.verdict === 'secret')
    assert.ok(secret?.approvalId)
    f.remote.queued = randomUUID()
    await f.check()
    assert.equal(await state(secret.approvalId), 'pending', 'a queued follow-up has not started')
    f.remote.queued = null
    f.remote.protectedItem = null
    f.finish()
    await f.send('Verify the next revision')
    f.remote.protectedItem = randomUUID()
    f.remote.protectedType = 'approval_request'
    await f.check()
    const current = (await f.query()).find(row => row.verdict === 'approval')
    assert.ok(current?.approvalId && current.runId === f.remote.latest)
    assert.notEqual(current.runId, secret.runId)
    assert.equal(await state(secret.approvalId), 'expired')
    assert.equal(await state(current.approvalId), 'pending')
    assert.equal(current.status, 'human')
    assert.equal(f.sentAnswers.size, 0)
  })

  it('reports a visible completed result once while current requests still block settlement', async t => {
    const { ctx, seed } = fixture()
    const f = await noticeFixture(t, ctx, seed)
    const question = 'Má mít přesun přednost před termínem?'
    f.remote.question = question
    f.remote.classification = 'unknown'
    await f.check()
    const item = (await f.query()).find(row => row.requestId === f.questionKey(question))
    assert.ok(item?.approvalId)
    const approvalId = item.approvalId
    const approval = () => f.prisma.approvalRequest.findUniqueOrThrow({ where: { id: approvalId } })
    const alert = await f.prisma.userAlert.findFirstOrThrow({ where: { approvalRequestId: approvalId } })
    assert.ok(alert.messageId)
    assert.equal((await approval()).status, 'pending')
    const before = await f.wakes()
    const where = { id: f.sessionId }
    const writer = () => f.prisma.devTicketWriter.findUniqueOrThrow({ where })
    f.finish()
    f.remote.background = true
    await f.check()
    assert.equal(await f.wakes(), before)
    assert.equal((await f.query()).find(row => row.id === item.id)?.status, 'closed')
    assert.equal((await approval()).status, 'expired')
    const message = await f.prisma.message.findUniqueOrThrow({ where: { id: alert.messageId } })
    assert.equal((message.metadata as { approvalGate: { status: string } }).approvalGate.status, 'cancelled')
    f.remote.background = false
    await withPausedGoal(f.prisma, f.work.id, async () => {
      await f.check()
      assert.equal(await f.wakes(), before)
      assert.equal((await f.prisma.devThreadLink.findUniqueOrThrow({ where })).state, 'waiting')
    })
    f.remote.failWake = true
    await assert.rejects(f.check(), /Channel unavailable/)
    assert.equal(await f.wakes(), before)
    f.remote.failWake = false
    await Promise.all([f.check(), f.check()])
    await f.check()
    assert.equal(await f.wakes(), before + 1)
    const notice = f.wakeNotices.at(-1)!
    assert.match(notice, /Pending requests still block settlement/)
    for (const value of [question, item.requestId!, item.approvalId]) assert.ok(!notice.includes(value))
    assert.equal((await f.prisma.devThreadLink.findUniqueOrThrow({ where })).state, 'waiting')
    assert.notEqual((await writer()).lastWake, f.remote.latest)
    assert.ok(!(await f.query()).some(row => row.kind === 'turn'))
    assert.equal(f.sentAnswers.size, 0)
    assert.equal(await f.prisma.approvalRequest.count({ where: { taskId: f.task.id } }), 1)
    f.remote.question = null
    await f.check()
    await f.check()
    assert.equal(await f.wakes(), before + 2)
    assert.equal((await writer()).lastWake, f.remote.latest)
    assert.equal((await f.prisma.devThreadLink.findUniqueOrThrow({ where })).state, 'idle')
  })

  it('withholds the pending result wake without a visible writer turn', async t => {
    const { ctx, seed } = fixture()
    const f = await noticeFixture(t, ctx, seed)
    f.remote.question = 'Potřebujeme schválení?'
    f.remote.classification = 'unknown'
    await f.check()
    const before = await f.wakes()
    const runId = f.remote.latest
    assert.ok(runId && (await f.query()).some(row => row.runId === runId && row.status === 'human'))
    assert.equal(await f.prisma.$executeRaw`UPDATE dev_ticket_turns SET receipt = receipt - 'audience'
      WHERE writer_id = ${f.sessionId}::uuid AND run_id = ${runId} AND receipt ? 'audience'`, 1)
    f.finish()
    await f.check()
    await f.check()
    assert.equal(await f.wakes(), before)
    assert.equal(f.sentAnswers.size, 0)
  })

  it('rechecks an unchanged legacy unknown once after expiry and wakes the assigned agent', async t => {
    const { ctx, seed } = fixture()
    const f = await noticeFixture(t, ctx, seed)
    const before = await f.wakes()
    f.remote.question = 'Win čeká, pustíme stejný testy na Linuxu pls?'
    f.remote.classification = 'unknown'
    await f.check()
    assert.equal(await f.wakes(), before + 1, 'human-routed unknown questions still wake the assigned agent via trigger')
    assert.ok(!f.wakeNotices.at(-1)!.includes(f.remote.question), 'human-routed wake must never expose hidden question text')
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
    assert.equal(await f.wakes(), before + 2)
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
    it('keeps an expired unknown private on a ' + verdict + ' recheck of a protected decision', async t => {
      const { ctx, seed } = fixture()
      const f = await noticeFixture(t, ctx, seed)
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
      assert.equal(await f.wakes(), before + 1, 'wakes once with content-free human-question notice and never double-wakes')
      assert.ok(!f.wakeNotices.at(-1)!.includes(f.remote.question!))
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

  it('verifies a transferred GitHub repository by ID before an unlinked pull wake', async () => {
    const { ctx, seed } = fixture()
    const paths: string[] = []
    let id = 988
    const f = await coordinationFixture(ctx, seed, 'ordinary', undefined, async () => async (path, post) => {
      paths.push(path)
      assert.equal(post, undefined)
      return { id, full_name: 'new-org/app' }
    })
    const { remote } = f
    remote.position = 5
    remote.background = true
    await f.check()
    const before = await f.wakes()
    remote.position++
    remote.openPr = true
    remote.pullUrl = 'https://github.com/new-org/app/pull/10'
    await withPausedGoal(f.prisma, f.work.id, async () => { await f.check() })
    assert.deepEqual(paths, [])
    await f.check()
    assert.equal(await f.wakes(), before, 'matching name with a different ID')
    assert.deepEqual(paths, ['/repositories/987'])
    id = 987
    remote.pullTime += 20_000
    remote.pullUrl = 'https://github.com/unrelated/app/pull/10'
    await f.check()
    assert.equal(await f.wakes(), before, 'same number on another repository')
    remote.pullUrl = 'https://github.com/new-org/app/pull/10'
    remote.pullSummary = 'ok'
    remote.position++
    await f.check()
    assert.equal(remote.summaryReads, 1)
    assert.equal(await f.wakes(), before + 1)
    assert.ok(!f.wakeNotices.at(-1)!.includes(remote.pullUrl))
    remote.pullTime += 60_000
    await f.check()
    assert.equal(await f.wakes(), before + 1)
    assert.deepEqual(paths, Array(3).fill('/repositories/987'))
  })

  it('verifies a count-only PR hint on the same turn without advancing the activity cursor', async t => {
    const { ctx, seed } = fixture()
    const f = await noticeFixture(t, ctx, seed)
    const { remote, sessionId } = f
    remote.position = 5
    remote.background = true
    await f.check()
    const before = await f.wakes()
    remote.position = 6
    remote.openPr = true
    remote.pullUrl = 'https://forge.example/demo/app/pulls/10'
    remote.closedPulls = 1
    remote.pullSummary = 'fail'
    await withPausedGoal(f.prisma, f.work.id, async () => {
      await f.check()
      assert.equal(remote.summaryReads, 0)
    })
    await f.check()
    assert.equal(remote.summaryReads, 1)
    const cursor = async () => (await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: sessionId } })).pollPosition
    assert.equal(await cursor(), 6)
    remote.pullSummary = 'changed'
    await f.check()
    assert.equal(remote.summaryReads, 1, 'a failed probe backs off')
    remote.pullTime += 20_000
    await f.check()
    assert.equal(remote.summaryReads, 2)
    assert.equal(await f.wakes(), before)
    remote.pullSummary = 'ok'
    remote.pullTime += 20_000
    remote.failWake = true
    await f.check()
    assert.equal(await f.wakes(), before)
    remote.failWake = false
    remote.pullTime += 19_999
    await f.check()
    assert.equal(remote.summaryReads, 3, 'do not probe on every poll after a refused wake')
    remote.pullTime++
    await f.check()
    assert.equal(await f.wakes(), before + 1)
    const reads = remote.summaryReads
    remote.pullTime += 30_000
    await f.check()
    assert.equal(remote.summaryReads, reads, 'a delivered hint throttles further reads')
    remote.openPr = false
    remote.closedPulls = 2
    remote.pullTime += 60_000
    await f.check()
    await f.check()
    assert.equal(remote.summaryReads, reads + 1, 'recheck even after delivery, then reuse closed history')
    assert.equal(await cursor(), 6)
    assert.equal(await f.wakes(), before + 1)
    assert.match(f.wakeNotices.at(-1)!, /dev_thread_publish with pullRequestUrl and head/)
    assert.ok(!f.wakeNotices.at(-1)!.includes(remote.pullUrl))
    assert.equal((await f.prisma.devTicketWriter.findUniqueOrThrow({ where: { id: sessionId } })).prNumber, null)
  })

  it('requires one open link for an unlinked pull even with older closed links', async t => {
    const { ctx, seed } = fixture()
    const f = await noticeFixture(t, ctx, seed)
    const { remote } = f
    const before = await f.wakes()
    remote.pullUrl = 'https://forge.example/demo/app/pulls/10'
    remote.background = true
    remote.position = 5
    remote.closedPulls = 1
    remote.pullSummary = 'ok'
    await f.check()
    assert.equal(remote.summaryReads, 0, 'the initial header already establishes closed history')
    await f.check()
    await f.check()
    assert.equal(remote.summaryReads, 1, 'closed history is checked once')
    remote.pullTime += 60_000
    remote.reportedOpen = 0
    await f.check()
    await f.check()
    assert.equal(remote.summaryReads, 2, 'older explicit zero is also cached')
    remote.reportedOpen = undefined
    remote.openPr = remote.secondOpen = true
    await f.check()
    await f.check()
    assert.equal(remote.summaryReads, 3, 'two open links do not warrant a fresh read every poll')
    remote.pullSummary = null
    remote.secondOpen = false
    remote.closedPulls = 1
    remote.reportedOpen = 2
    await f.check()
    assert.equal(await f.wakes(), before, 'a partial list cannot establish one open PR')
    remote.reportedOpen = 1
    remote.malformedTotal = true
    await f.check()
    assert.equal(await f.wakes(), before, 'a malformed total cannot establish an open PR')
    remote.malformedTotal = false
    await f.check()
    await f.check()
    assert.equal(await f.wakes(), before + 1)
  })

  it('preserves private routing when a pull-only kickoff throws after writing', async t => {
    const { ctx, seed } = fixture()
    const f = await noticeFixture(t, ctx, seed)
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

  it('delivers a later secret independently and retries scope with the ticket owner’s own UOA sign-in', async t => {
    const { ctx, seed } = fixture()
    const { organizationId, teamId, editorId, outsiderId } = seed
    const { prisma } = ctx
    const externalOrgId = randomUUID()
    const externalTeamId = randomUUID()
    const org = { id: organizationId }
    const team = { id: teamId }
    const users = [editorId, outsiderId].map(id => ({ id, uoaSub: randomUUID() }))
    const { createUoaWorkerAuthorityFixture } = await import('./uoa-worker-authority-fixture.js')
    const authority = await createUoaWorkerAuthorityFixture(prisma, {
      organizationId, teamId, externalOrganizationId: externalOrgId, externalTeamId, users,
    })
    try {
      // The work origin is immutable. Capture the proof during creation, before
      // switching this local fixture to the bound team for the notice checks.
      const f = await noticeFixture(t, ctx, seed, authority.identity(editorId))
      for (const { id, uoaSub } of users) await prisma.user.update({ where: { id }, data: { uoaSub } })
      await prisma.organization.update({ where: org, data: { externalOrgId } })
      await prisma.team.update({ where: team, data: { externalOrgId, externalTeamId } })
      // Expire the authorizer's original proof before the first observation.
      await prisma.uoaAssuranceCredential.update({ where: { id: authority.identity(editorId).assuranceCredentialId },
        data: { expiresAt: new Date(0) } })
      await authority.issueSuccessor(editorId)
      await authority.openSignIn(editorId)
      const setOwner = (ownerUserId: string) => prisma.task.update({ where: { id: f.task.id }, data: { ownerUserId } })
      await setOwner(editorId)
      const check = () => f.check(authority.admission)
      const receipts = async (verdict: string) => {
        const item = (await f.query()).find(row => row.verdict === verdict)
        assert.ok(item?.approvalId)
        return (await prisma.userAlert.findMany({ where: { approvalRequestId: item.approvalId,
          messageId: { not: null } }, select: { userId: true } })).map(alert => alert.userId)
      }
      f.remote.question = 'Which scheduling rule takes priority?'
      f.remote.classification = 'scope'
      await check()
      assert.deepEqual(await receipts('scope'), [editorId])
      const original = (await f.query()).find(row => row.verdict === 'scope')
      assert.ok(original?.approvalId)
      await setOwner(outsiderId)
      const link = { id: f.sessionId }
      await prisma.devThreadLink.update({ where: link, data: { requestHintAt: new Date() } })
      f.remote.protectedItem = randomUUID()
      await check()
      assert.deepEqual(await receipts('secret'), [editorId])
      const pending = (await f.query()).find(row => row.verdict === 'scope')
      assert.equal(pending?.status, 'human')
      assert.equal(pending?.approvalId, original.approvalId)
      assert.ok((await prisma.devThreadLink.findUniqueOrThrow({ where: link })).requestHintAt)
      // UOA denies the first candidate. The other sign-in must pass real admission.
      const denied = authority.identity(outsiderId).assuranceCredentialId
      await authority.openSignIn(outsiderId)
      await authority.issueSuccessor(outsiderId)
      const eligible = authority.identity(outsiderId).assuranceCredentialId
      await authority.openSignIn(outsiderId)
      await prisma.uoaAssuranceCredential.update({ where: { id: eligible },
        data: { createdAt: new Date(Date.now() - 60_000) } })
      const tried: (string | undefined)[] = []
      const prepare = authority.admission.prepare
      authority.admission.prepare = async (scope, options) => {
        const id = scope.uoaIdentity?.assuranceCredentialId
        if (scope.userId === outsiderId) tried.push(id)
        if (id === denied) return { decision: { status: 'denied', interactionRequired: true } }
        return prepare(scope, options)
      }
      await check()
      assert.deepEqual(tried.slice(0, 2), [denied, eligible])
      await check()
      assert.deepEqual(await receipts('scope'), [outsiderId])
      assert.deepEqual(await receipts('secret'), [editorId])
      assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where: link })).requestHintAt, null)
      await setOwner(editorId)
      await check()
      assert.equal((await f.query()).find(row => row.verdict === 'scope')?.approvalId, original.approvalId)
      assert.deepEqual(await receipts('scope'), [editorId])
      await setOwner(outsiderId)
      await check()
      assert.deepEqual(await receipts('scope'), [outsiderId])
      const card = { id: original.approvalId }
      await prisma.approvalRequest.update({ where: card, data: { status: 'expired' } })
      await setOwner(editorId)
      await prisma.devThreadLink.update({ where: link, data: { requestHintAt: new Date() } })
      await check()
      assert.equal((await f.query()).find(row => row.verdict === 'scope')?.approvalId, card.id)
      assert.equal((await prisma.approvalRequest.findUniqueOrThrow({ where: card })).status, 'expired')
      assert.deepEqual(await receipts('scope'), [editorId])
      assert.equal((await prisma.devThreadLink.findUniqueOrThrow({ where: link })).requestHintAt, null)
      assert.equal(await prisma.approvalRequest.count({ where: { taskId: f.task.id } }), 3)
      f.remote.question = null
      await check()
      const countPending = () => prisma.approvalRequest.count({ where: { taskId: f.task.id, status: 'pending' } })
      assert.equal(await countPending(), 1, 'only the separate secret remains pending after both owner notices close')
      f.remote.protectedItem = null
      await check()
      assert.equal(await countPending(), 0)
      assert.equal(f.sentAnswers.size, 0)
    } finally {
      await authority.cleanup()
      await prisma.team.update({ where: team, data: { externalOrgId: null, externalTeamId: null } })
      await prisma.organization.update({ where: org, data: { externalOrgId: null } })
      await prisma.user.updateMany({ where: { id: { in: [editorId, outsiderId] } }, data: { uoaSub: null } })
    }
  })
}
