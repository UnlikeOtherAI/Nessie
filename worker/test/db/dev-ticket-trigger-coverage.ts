import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { it } from 'node:test'
import { DevT3Client, DevT3Error, DevT3Refusal } from '@nessie/mcp-manage'
import { exchangeTicketWatch } from '@nessie/executor-manage'
import { checkDevThreadRequest } from '../../src/control/dev-thread-requests.js'
import { createTicketPullInspector } from '../../src/control/dev-thread-wake.js'
import { ticketLaunchGrants } from '../../src/run/dev-ticket-workspace.js'
import { coordinationFixture, ring, type Parent } from './dev-ticket-coordination-fixture.js'
import type { TicketWorkSeed } from './ticket-work-fixture.js'

export function registerTriggerCoverageTests(fixture: () => { ctx: Parent; seed: TicketWorkSeed }) {
  it('triggers CTO via t3_request on scope, spend, unknown, and secret requests without exposing hidden text', async t => {
    const { ctx, seed } = fixture()
    for (const kind of ['scope', 'spend', 'unknown', 'secret'] as const) {
      const f = await coordinationFixture(ctx, seed, 'ordinary')
      t.after(async () => {
        await f.prisma.approvalRequest.updateMany({ where: { taskId: f.task.id, status: 'pending' },
          data: { status: 'expired' } })
      })
      const before = await f.wakes()
      const hidden = `TOP_SECRET_TEXT_${kind}_${randomUUID()}`
      if (kind === 'secret') {
        f.remote.protectedItem = randomUUID()
        f.remote.protectedType = 'secret_request'
      } else {
        f.remote.question = hidden
        f.remote.classification = kind
      }
      await f.check()
      await f.check()
      assert.equal(await f.wakes(), before + 1, `${kind} must trigger CTO exactly once`)
      const notice = f.wakeNotices.at(-1)!
      assert.ok(!notice.includes(hidden), `${kind} wake must never expose question text`)
      assert.ok(!notice.includes('protected prompt text'), `${kind} wake must never expose secret text`)
      assert.equal(f.sentAnswers.size, 0)
    }
  })

  it('triggers CTO when a T3 session crashes or stops with pendingRequestCount > 0 or drops out of recentRuns', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const before = await f.wakes()
    f.remote.protectedItem = randomUUID()
    f.remote.protectedType = 'approval_request'
    f.finish('failed')
    await f.check()
    await f.check()
    assert.equal(await f.wakes(), before + 1, 'failed stop with pendingRequestCount > 0 must wake CTO once')
    assert.match(f.wakeNotices.at(-1)!, /stopped with requests still pending|failed/i)

    // Unreleased writer whose coordination was stopped still triggers CTO when the turn finishes.
    const f2 = await coordinationFixture(ctx, seed, 'ordinary')
    await f2.prisma.devTicketCoordination.create({
      data: {
        organizationId: seed.organizationId, teamId: seed.teamId, projectId: seed.projectId,
        workId: f2.work.id, writerId: f2.sessionId, generation: 0,
        coordinatorRunId: f2.ctx.run.id, key: 'session', kind: 'questions', status: 'stopped',
      },
    })
    const before2 = await f2.wakes()
    f2.finish('interrupted')
    await f2.check()
    assert.equal(await f2.wakes(), before2 + 1, 'stopped coordination must not suppress terminal stop trigger')
  })

  it('triggers CTO on thread_not_found, signed_out, credential_changed, and sustained unreachable', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const env = await f.prisma.devEnvironment.findUniqueOrThrow({ where: { id: f.environmentId } })
    const candidate = { id: f.sessionId, workId: f.work.id, instanceId: env.instanceId!, triggerId: seed.triggerId }
    let wakes = 0
    const notices: string[] = []
    const seam = {
      startTicketWork: async () => assert.fail('must not start'),
      wakeTicketWork: async (_tx: unknown, input: { workId: string; event: unknown }) => {
        wakes++
        notices.push(JSON.stringify(input.event))
        return { outcome: 'woken' as const, workId: input.workId }
      },
    }
    const call = (connect: Parameters<typeof checkDevThreadRequest>[4], unreachableCount?: number) =>
      checkDevThreadRequest(f.prisma, candidate, ctx.mcpSecrets!.resolver, seam, connect, f.routes,
        { ring, unreachableCount }, createTicketPullInspector())

    // 1. credential_changed wakes immediately.
    await call(async () => ({ client: (await f.connect()).client, credentialDigest: 'rotated-cred' }))
    assert.equal(wakes, 1)
    assert.match(notices.at(-1)!, /credential_changed/)

    // 2. thread_not_found wakes immediately (and still throws for caller observability).
    const missingClient = new DevT3Client(async () => ({
      isError: true, content: [], structuredContent: { code: 'thread_not_found', message: 'gone' },
    }), async () => {})
    await assert.rejects(call(async () => ({ client: missingClient, credentialDigest: 'first' })),
      err => err instanceof DevT3Refusal && err.code === 'thread_not_found')
    assert.equal(wakes, 2)
    assert.match(notices.at(-1)!, /thread_not_found/)

    // 3. signed_out wakes immediately.
    await assert.rejects(call(async () => { throw new DevT3Error('signed_out') }),
      err => err instanceof DevT3Error && err.state === 'signed_out')
    assert.equal(wakes, 3)
    assert.match(notices.at(-1)!, /signed_out/)

    // 4. unreachable wakes once threshold (3) is reached, not on a single fresh blip.
    await f.prisma.devThreadLink.update({ where: { id: f.sessionId }, data: { lastCheckedAt: new Date() } })
    await assert.rejects(call(async () => { throw new DevT3Error('unreachable') }, 1))
    assert.equal(wakes, 3)
    await assert.rejects(call(async () => { throw new DevT3Error('unreachable') }, 3))
    assert.equal(wakes, 4)
    assert.match(notices.at(-1)!, /unreachable/)
  })

  it('keeps watching held tickets in exchangeTicketWatch so T3 questions and stops push immediately', async () => {
    const { ctx, seed } = fixture()
    const f = await coordinationFixture(ctx, seed, 'ordinary')
    const physical = randomUUID()
    const env = await f.prisma.devEnvironment.update({ where: { id: f.environmentId },
      data: { remoteEnvironmentId: physical } })
    await f.prisma.agentTicketWork.update({ where: { id: f.work.id },
      data: { deliveryReceipt: { hold: 'waiting_for_window' } } })
    const link = await f.prisma.devThreadLink.findUniqueOrThrow({ where: { id: f.sessionId } })
    const watch = await f.prisma.$transaction(tx =>
      exchangeTicketWatch(tx, env.machineId!, undefined, new Date(), ticketLaunchGrants))
    assert.deepEqual(watch, { environmentId: physical, threadIds: [link.threadId!] })
  })
}
