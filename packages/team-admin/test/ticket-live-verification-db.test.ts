import assert from 'node:assert/strict'
import { createHash, randomBytes, randomUUID } from 'node:crypto'
import test from 'node:test'
import { beforeBoardLock, waitForBlock } from './blocked-comment.js'
import { runSandboxTicketChallenge } from '../src/live-verification-sandbox.js'
import { Prisma, PrismaClient } from '@prisma/client'
import { LiveVerificationEvalSchema } from '@nessie/schemas'
import {
  checkTicketLiveVerification, getTaskEvals, liveVerificationSandboxWhere, moveProjectTaskToColumn, readTicketVerification,
  transitionProjectTask, writeTaskEvals, type TaskActor,
} from '../src/index.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

test('live Eval definitions reject unsupported mutations and URL credentials', () => {
  assert.equal(LiveVerificationEvalSchema.safeParse({ method: 'observed_flow', mutates: true }).success, false)
  assert.equal(LiveVerificationEvalSchema.safeParse({ method: 'http_get', path: '/deliveries?token=fixture',
    expectedStatus: 200, expectedText: 'Delivery' }).success, false)
  assert.equal(LiveVerificationEvalSchema.safeParse({ method: 'http_get', path: '/deliveries/Authorization%3A%20Basic%20dTpw',
    expectedStatus: 200, expectedText: 'Delivery' }).success, false)
})

dbTest('merge and observed deployment gate every Done write, with live failure, wake and retest', async () => {
  const db = new PrismaClient()
  const org = await db.organization.create({ data: { name: 'Live gate fixture' } })
  const sandboxId = randomUUID()
  const reader = await db.user.create({ data: { displayName: 'Read-only board viewer' } })
  try {
    const project = await db.project.create({ data: { organizationId: org.id, name: 'Site', visibility: 'public' } })
    const team = await db.team.create({ data: { projectId: project.id, name: 'Team' } })
    const other = await db.project.create({ data: { organizationId: org.id, name: 'Other' } })
    await db.team.create({ data: { projectId: other.id, name: 'Other team' } })
    const user = await db.user.create({ data: { displayName: 'Tester' } })
    await db.organizationMember.create({ data: { organizationId: org.id, userId: user.id, role: 'owner' } })
    await db.teamMember.create({ data: { teamId: team.id, userId: user.id } })
    await db.projectMember.create({ data: { projectId: project.id, userId: user.id } })
    await db.organizationMember.create({ data: { organizationId: org.id, userId: reader.id, role: 'member' } })
    await db.teamMember.create({ data: { teamId: team.id, userId: reader.id, role: 'member' } })
    const board = await db.board.create({ data: { projectId: project.id, organizationId: org.id, name: 'Dev', position: 0,
      columns: { create: { organizationId: org.id, name: 'Done', category: 'done', position: 0 } } },
      include: { columns: true } })
    const otherBoard = await db.board.create({ data: { projectId: other.id, organizationId: org.id, name: 'Sandbox', position: 0 } })
    const actor: TaskActor = { organizationId: org.id, teamId: team.id, userId: user.id,
      isOrganizationAdmin: true, origin: { kind: 'session' } }
    const task = await db.task.create({ data: { organizationId: org.id, projectId: project.id, boardId: board.id,
      ownerUserId: reader.id, status: 'review', title: 'Release' } })
    const freshTask = await beforeBoardLock(db, project.id, board.id, 'verification', async () =>
      db.task.create({ data: { organizationId: org.id, projectId: project.id, status: 'done' } }))
    assert.equal(freshTask.status, 'done', 'a genuinely unconfigured project still follows its ordinary transitions')
    const regular = { ...actor, userId: reader.id, isOrganizationAdmin: false }
    assert.ok('evals' in await getTaskEvals(db, regular, task.id))
    assert.deepEqual(await writeTaskEvals(db, regular, { taskId: task.id, change: { action: 'add',
      title: 'Read-only users cannot opt in a ticket', liveVerification: { method: 'sandbox_ticket' } } }),
    { error: 'LIVE_EVAL_PERSON_REQUIRED' })
    const added = await writeTaskEvals(db, actor, { taskId: task.id, change: {
      action: 'add', title: 'Browse deliveries', checked: true,
      liveVerification: { method: 'http_get', path: '/deliveries', expectedStatus: 200, expectedText: 'Delivery options' },
    } })
    assert.ok('evals' in added)
    const observed = await writeTaskEvals(db, actor, { taskId: task.id, change: {
      action: 'add', title: 'Sign in with security key',
      liveVerification: { method: 'observed_flow', mutates: false, possibleBlock: 'hardware' },
    } })
    assert.ok('evals' in observed)
    const manualEval = observed.evals.evals[1]!
    await db.projectMember.create({ data: { projectId: project.id, userId: reader.id } })
    assert.deepEqual(await writeTaskEvals(db, regular, { taskId: task.id, change: {
      action: 'remove', evalId: manualEval.id,
    } }), { error: 'LIVE_EVAL_PERSON_REQUIRED' })
    assert.deepEqual(await writeTaskEvals(db, { ...actor, origin: { kind: 'system' } }, {
      taskId: task.id, change: { action: 'remove', evalId: manualEval.id },
    }), { error: 'LIVE_EVAL_PERSON_REQUIRED' })
    const directDone = () => db.task.updateMany({ where: { id: task.id }, data: { status: 'done' } })
    await assert.rejects(directDone, /LIVE_VERIFICATION_REQUIRED/)
    assert.deepEqual(await moveProjectTaskToColumn(db, { taskId: task.id, organizationId: org.id,
      actorId: user.id, columnId: board.columns[0]!.id }), { error: 'LIVE_VERIFICATION_REQUIRED' })
    assert.deepEqual(await transitionProjectTask(db, { taskId: task.id, organizationId: org.id,
      actorId: user.id, status: 'done' }), { error: 'LIVE_VERIFICATION_REQUIRED' })
    await assert.rejects(db.taskBoardPlacement.create({ data: {
      taskId: task.id, boardId: board.id, columnId: board.columns[0]!.id,
    } }), /LIVE_VERIFICATION_REQUIRED/)

    const environment = 'https://staging.example.test'
    const updateTarget = async (target: Prisma.InputJsonValue | typeof Prisma.DbNull) => db.project.update({
      where: { id: project.id }, data: { liveVerificationRequired: true, liveVerificationTarget: target,
        liveVerificationTargetRevision: { increment: 1 } },
    })
    await updateTarget({ url: environment, sandbox: { projectId: other.id, boardId: otherBoard.id } })
    assert.equal(await db.board.count({ where: liveVerificationSandboxWhere(team.id, other.id, otherBoard.id) }), 0)
    const sha = 'a'.repeat(40)
    const agent = await db.agent.create({ data: { organizationId: org.id, teamId: team.id, name: 'Agent' } })
    const channel = await db.channel.create({ data: {
      organizationId: org.id, projectId: project.id, teamId: team.id, label: 'Build', slug: randomUUID(),
    } })
    const thread = await db.thread.create({ data: { channelId: channel.id } })
    const work = await db.agentTicketWork.create({ data: {
      organizationId: org.id, projectId: project.id, taskId: task.id, agentId: agent.id,
      threadId: thread.id, status: 'active', lastPrState: 'MERGED', deliveryReceipt: { merge: { mergeCommit: sha } },
    } })
    let revision = 'b'.repeat(40)
    const content = 'Delivery options'
    let featureRevision = true
    const credentials = { taskId: task.id, workId: work.id, expectedProjectId: project.id,
      transport: async (url: URL | Request | string) => new Response(
        String(url).endsWith('/api/health') ? 'healthy' : content,
        { headers: String(url).endsWith('/api/health') || featureRevision ? { 'x-nessie-source-revision': revision } : {} }),
    }
    assert.equal(await checkTicketLiveVerification(db, credentials), 'target_required')
    await updateTarget({ url: environment })
    await assert.rejects(db.agentTicketWork.update({ where: { id: work.id }, data: {
      status: 'done', endedReason: 'merged', endedAt: new Date(),
    } }), /LIVE_VERIFICATION_REQUIRED/)
    assert.equal(await checkTicketLiveVerification(db, { ...credentials, expectedTeamId: randomUUID() }), 'not_available')
    assert.equal(await checkTicketLiveVerification(db, credentials), 'awaiting_deployment')
    await assert.rejects(directDone, /LIVE_VERIFICATION_REQUIRED/)
    revision = sha
    assert.equal(await checkTicketLiveVerification(db, credentials), 'awaiting_verification')
    assert.equal((await readTicketVerification(db, task.id))?.status, 'review')
    await db.task.update({ where: { id: task.id }, data: { assigneeUserId: user.id } })
    assert.equal(await checkTicketLiveVerification(db, { ...credentials, tester: { kind: 'user', userId: user.id } }), 'tester_forbidden')
    await db.task.update({ where: { id: task.id }, data: { assigneeUserId: null } })

    const observedFlow = { evalId: manualEval.id, detail: 'USB security key required at the WebAuthn prompt.' }
    const check = (outcome: 'blocked' | 'passed', reason?: 'hardware' | 'external_credential') =>
      checkTicketLiveVerification(db, { ...credentials, expectedDeployedSha: sha, tester: { kind: 'user', userId: user.id }, observations: [
        { ...observedFlow, outcome, reason },
      ] })
    assert.equal(await check('blocked', 'external_credential'), 'invalid_evidence')
    assert.equal(await check('blocked', 'hardware'), 'blocked')
    await assert.rejects(directDone, /LIVE_VERIFICATION_REQUIRED/)
    featureRevision = false
    assert.equal(await check('passed'), 'failed')
    const failed = await readTicketVerification(db, task.id)
    assert.equal(failed?.status, 'in_progress')
    const trace = 'GET /deliveries returned HTTP 200 without the confirmed deployed revision.'
    assert.equal(failed?.proof?.flows[0]?.detail, trace)
    assert.equal(await db.taskComment.count({ where: { taskId: task.id, body: { contains: trace } } }), 1)
    assert.equal(await db.agentReminder.count({ where: { workId: work.id, note: { contains: trace } } }), 1)
    await assert.rejects(directDone, /LIVE_VERIFICATION_REQUIRED/)
    await updateTarget(Prisma.DbNull)
    await assert.rejects(db.task.create({ data: {
      projectId: project.id, organizationId: org.id, status: 'done',
    } }), /LIVE_VERIFICATION_REQUIRED/)
    await assert.rejects(directDone, /LIVE_VERIFICATION_REQUIRED/)
    await db.task.update({ where: { id: task.id }, data: { status: 'review' } })
    await updateTarget({ url: environment })
    featureRevision = true
    assert.equal(await checkTicketLiveVerification(db, credentials), 'awaiting_verification')
    assert.equal(await check('passed'), 'verified')
    assert.equal((await readTicketVerification(db, task.id))?.proof?.deployedSha, sha)

    revision = 'c'.repeat(40)
    const includesMerge = async (deployed: string, merged: string) => {
      assert.equal(deployed, revision)
      assert.equal(merged, sha)
      return true
    }
    assert.equal(await checkTicketLiveVerification(db, { ...credentials, includesMerge }), 'awaiting_verification')
    assert.equal((await readTicketVerification(db, task.id))?.proof?.deployedSha, revision)
    await assert.rejects(directDone, /LIVE_VERIFICATION_REQUIRED/, 'even a verified descendant needs fresh Evals')
    assert.equal(await checkTicketLiveVerification(db, { ...credentials, expectedDeployedSha: revision,
      tester: { kind: 'user', userId: user.id }, observations: [{ ...observedFlow, outcome: 'passed' }] }), 'verified')
    revision = sha

    await db.agentTicketWork.update({ where: { id: work.id }, data: { deliveryReceipt: { merge: { mergeCommit: 'b'.repeat(40) } } } })
    await assert.rejects(directDone, /LIVE_VERIFICATION_REQUIRED/)
    await db.agentTicketWork.update({ where: { id: work.id }, data: { deliveryReceipt: { merge: { mergeCommit: sha } } } })
    await assert.rejects(directDone, /LIVE_VERIFICATION_REQUIRED/, 'reverting a receipt cannot restore old proof')
    assert.equal(await checkTicketLiveVerification(db, credentials), 'awaiting_verification')
    assert.equal(await check('passed'), 'verified')
    await db.task.update({ where: { id: task.id }, data: { status: 'in_progress' } })
    await assert.rejects(directDone, /LIVE_VERIFICATION_REQUIRED/, 'leaving Review invalidates proof')
    await db.task.update({ where: { id: task.id }, data: { status: 'review' } })
    assert.equal(await checkTicketLiveVerification(db, credentials), 'awaiting_verification')
    assert.equal(await check('passed'), 'verified')
    const replacement = await db.agentTicketWork.create({ data: {
      organizationId: org.id, projectId: project.id, taskId: task.id, agentId: agent.id, threadId: thread.id,
      status: 'active', lastPrState: 'MERGED', deliveryReceipt: { merge: { mergeCommit: sha } },
    } })
    await assert.rejects(directDone, /LIVE_VERIFICATION_REQUIRED/, 'a new work record requires its own proof')
    const sandboxProject = await db.project.create({ data: {
      id: sandboxId, organizationId: org.id, teamId: team.id, name: 'Separate sandbox project',
    } })
    const sandboxBoard = await db.board.create({ data: {
      organizationId: org.id, projectId: sandboxProject.id, name: 'Sandbox', position: 0,
    } })
    await updateTarget({ url: environment, sandbox: { projectId: sandboxProject.id, boardId: sandboxBoard.id } })
    const next = { ...credentials, workId: replacement.id }
    assert.equal(await beforeBoardLock(db, project.id, board.id, 'verification',
      () => checkTicketLiveVerification(db, next)), 'awaiting_verification')
    assert.equal(await checkTicketLiveVerification(db, { ...next, expectedDeployedSha: sha,
      tester: { kind: 'user', userId: user.id }, observations: [{ ...observedFlow, outcome: 'passed' }] }), 'verified')
    // The completion trigger must wait on the sandbox project without holding its board.
    const completed = await beforeBoardLock(db, sandboxProject.id, sandboxBoard.id, 'writer', async () => directDone())
    assert.equal(completed.count, 1)
    await assert.rejects(db.taskEval.update({ where: { id: manualEval.id }, data: { title: 'Other observation' } }),
      /REOPEN_TICKET_BEFORE_EDITING_LIVE_EVAL/)
    await db.task.update({ where: { id: task.id }, data: { status: 'review' } })
    await assert.rejects(directDone, /LIVE_VERIFICATION_REQUIRED/, 'reopening invalidates proof')
    await db.task.update({ where: { id: task.id }, data: { projectId: other.id } })
    await assert.rejects(directDone, /LIVE_VERIFICATION_REQUIRED/, 'rehoming cannot remove the requirement')
    await db.user.delete({ where: { id: user.id } })
  } finally {
    await db.project.deleteMany({ where: { id: sandboxId, organizationId: org.id } })
    await db.organization.delete({ where: { id: org.id } })
    await db.user.delete({ where: { id: reader.id } })
    await db.$disconnect()
  }
})

for (const prefix of ['1', 'f']) {
  dbTest(`a sandbox starting with ${prefix} waits behind the ticket project starting with 8`, async () => {
    const db = new PrismaClient()
    const org = await db.organization.create({ data: { name: 'Sandbox ordering' } })
    const organizationId = org.id
    const projectId = '8' + randomUUID().slice(1)
    const peer = prefix + randomUUID().slice(1)
    const key = randomBytes(32).toString('base64url')
    const keyHash = createHash('sha256').update(key).digest('hex')
    const scratchId = randomUUID()
    const revision = 'd'.repeat(40)
    let pending: ReturnType<typeof runSandboxTicketChallenge> | undefined
    try {
      await db.project.create({ data: { id: projectId, organizationId, name: 'Ticket project' } })
      const team = await db.team.create({ data: { projectId, name: 'Team' } })
      await db.project.create({ data: { id: peer, organizationId, teamId: team.id, name: 'Sandbox' } })
      const board = await db.board.create({ data: { organizationId, projectId: peer, name: 'Scratch', position: 0 } })
      const policy = await db.project.update({ where: { id: projectId }, data: {
        liveVerificationTarget: { url: 'https://staging.example.test', sandbox: { projectId: peer, boardId: board.id } },
        liveVerificationTargetRevision: 1,
      } })
      const data = { organizationId, projectId, status: 'review' as const }
      const moving = await db.task.create({ data })
      const checking = await db.task.create({ data: { ...data, liveVerificationRequired: true } })
      const flow = await db.taskEval.create({ data: { taskId: checking.id, organizationId, title: 'Scratch',
        sequence: 0, liveVerification: { method: 'sandbox_ticket' } } })
      const current = await db.task.findUniqueOrThrow({ where: { id: checking.id } })
      const reserve = (hash: string, id: string) => db.liveVerificationChallenge.create({ data: {
        keyHash: hash, taskId: checking.id, evalId: flow.id, projectId, teamId: team.id, scratchId: id,
        expiresAt: new Date(Date.now() + 60_000), deployedSha: revision,
        targetRevision: policy.liveVerificationTargetRevision, evalRevision: current.liveVerificationRevision,
      } })
      await reserve(keyHash, scratchId)
      await db.$transaction(async tx => {
        // Reproduce the move's held rows, then run the real Done trigger and a different ticket's challenge.
        await tx.$queryRaw`SELECT id FROM tasks WHERE id = ${moving.id}::uuid FOR NO KEY UPDATE`
        const [holder] = await tx.$queryRaw<{ pid: number }[]>`
          SELECT pg_backend_pid() AS pid FROM projects WHERE id = ${projectId}::uuid FOR UPDATE`
        pending = runSandboxTicketChallenge(db, key, revision)
        pending.catch(() => undefined)
        await waitForBlock(tx, holder!.pid)
        await tx.$queryRaw`SELECT id FROM projects WHERE id = ${peer}::uuid FOR UPDATE NOWAIT`
        await tx.task.update({ where: { id: moving.id }, data: { status: 'done' } })
      }, { timeout: 20_000 })
      assert.equal(await pending, true)
      assert.ok((await db.task.findUniqueOrThrow({ where: { id: scratchId } })).archivedAt)
      if (peer < projectId) {
        const nextKey = randomBytes(32).toString('base64url')
        const nextHash = createHash('sha256').update(nextKey).digest('hex')
        const nextScratch = randomUUID()
        const back = await db.board.create({ data: { projectId, organizationId, name: 'Reciprocal', position: 0 } })
        await db.project.update({ where: { id: peer }, data: { liveVerificationTarget: {
          url: 'https://staging.example.test', sandbox: { projectId, boardId: back.id },
        } } })
        await reserve(nextHash, nextScratch)
        await db.$transaction(async tx => {
          await tx.$queryRaw`SELECT id FROM projects WHERE id = ${peer}::uuid FOR UPDATE`
          assert.equal(await runSandboxTicketChallenge(db, nextKey, revision), 'busy')
          await tx.$queryRaw`SELECT id FROM projects WHERE id = ${projectId}::uuid FOR UPDATE NOWAIT`
        }, { timeout: 15_000 })
        assert.equal(await db.task.count({ where: { id: nextScratch } }), 0)
      }
    } finally {
      await pending?.catch(() => undefined)
      await db.liveVerificationChallenge.deleteMany({ where: { projectId } })
      await db.task.deleteMany({ where: { id: scratchId, organizationId } })
      await db.project.deleteMany({ where: { id: peer, organizationId } })
      await db.organization.delete({ where: { id: organizationId } })
      await db.$disconnect()
    }
  })
}
