import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { changeTicketLiveVerificationAuthority, checkTicketLiveVerification, moveProjectTaskToColumn,
  readTicketVerification, transitionProjectTask, type TaskActor } from '../src/index.js'
import { recordInboundItemEvents } from '../src/board-source-apply-events.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip

dbTest('Forgejo attestation needs an exact deployed SHA and independent recorded verification on a standalone ticket', async () => {
  const db = new PrismaClient()
  const org = await db.organization.create({ data: { name: 'Forgejo verification' } })
  const person = await db.user.create({ data: { displayName: 'Release admin' } })
  try {
    await db.organizationMember.create({ data: { organizationId: org.id, userId: person.id, role: 'owner' } })
    const home = async (name: string) => {
      const project = await db.project.create({ data: { organizationId: org.id, name,
        liveVerificationRequired: true, liveVerificationTarget: { url: 'https://live.example.test',
          forgejoRepository: 'https://build1.example.test/team/project' } } })
      const team = await db.team.create({ data: { projectId: project.id, name } })
      await db.teamMember.create({ data: { teamId: team.id, userId: person.id, role: 'admin' } })
      const channel = await db.channel.create({ data: { label: name, organizationId: org.id,
        projectId: project.id, teamId: team.id, slug: randomUUID() } })
      return { project, team, channel }
    }
    const { project, team, channel } = await home('Delivery')
    const foreign = await home('Foreign')
    const thread = await db.thread.create({ data: { channelId: channel.id } })
    const agent = async (name: string) => {
      const row = await db.agent.create({ data: { name, organizationId: org.id, teamId: team.id } })
      await db.agentBinding.create({ data: { agentId: row.id, channelId: channel.id } })
      const run = await db.run.create({ data: { agentId: row.id, threadId: thread.id } })
      return { kind: 'agent' as const, agentId: row.id, runId: run.id }
    }
    const writer = await agent('Writer')
    const independent = await agent('Independent tester')
    const unassigned = await agent('Unassigned tester')
    const mirroredAssignee = await agent('Original mirrored assignee')
    const board = await db.board.create({ data: { projectId: project.id, organizationId: org.id, name: 'Release',
      position: 0, columns: { create: { organizationId: org.id, name: 'Done', category: 'done', position: 0 } } },
      include: { columns: true } })
    const task = await db.task.create({ data: { organizationId: org.id, projectId: project.id,
      boardId: board.id, status: 'review', assigneeAgentId: writer.agentId, title: 'Standalone release' } })
    const evalRow = await db.taskEval.create({ data: { organizationId: org.id, taskId: task.id, sequence: 0,
      title: 'Inspect the delivery options', liveVerification: { method: 'observed_flow', mutates: false } } })
    await db.taskEvent.create({ data: { taskId: task.id, eventType: 'created',
      payload: { assigneeAgentId: unassigned.agentId, assigneeUserId: person.id } } })
    await db.$transaction(tx => recordInboundItemEvents(tx, {
      source: { id: randomUUID(), organizationId: org.id, projectId: project.id }, taskId: task.id, boardId: null,
      previous: null, next: { status: 'review', archivedAt: null, detail: null,
        assigneeUserId: null, assigneeAgentId: mirroredAssignee.agentId }, remoteStateId: 'open',
    }))
    const actor: TaskActor = { organizationId: org.id, teamId: team.id, userId: person.id,
      isOrganizationAdmin: true, origin: { kind: 'session' } }
    const mergedSha = 'a'.repeat(40)
    let deployedSha = 'b'.repeat(40)
    const pullRequestUrl = 'https://build1.example.test/team/project/pulls/34'
    const receipt = { action: 'record_merge', mergedSha, pullRequestUrl } as const
    const confirm = () => changeTicketLiveVerificationAuthority(db, actor, task.id, receipt,
      { organizationId: org.id, teamId: team.id, userId: person.id })
    const done = () => db.task.update({ where: { id: task.id }, data: { status: 'done' } })
    const liveVerificationTransport = async (url: URL | Request | string) => {
      assert.equal(String(url), 'https://live.example.test/api/health')
      return new Response('ready', { headers: { 'x-nessie-source-revision': deployedSha } })
    }
    const doneInput = { taskId: task.id, organizationId: org.id, actorId: person.id, liveVerificationTransport }
    const transitionDone = () => transitionProjectTask(db, { ...doneInput, status: 'done' })
    const moveDone = () => moveProjectTaskToColumn(db, { ...doneInput, columnId: board.columns[0]!.id })
    const syntheticKey = 'sk_test_' + 'a'.repeat(24)
    const authorizationValue = 'dTpw'
    const check = (tester?: typeof writer, submit = false, outcome: 'passed' | 'failed' = 'passed') => checkTicketLiveVerification(db, {
      taskId: task.id, expectedTeamId: team.id, tester,
      ...(submit ? { expectedDeployedSha: mergedSha, observations: [
        { evalId: evalRow.id, outcome, detail: `Delivery choices were checked. ${syntheticKey}\nAuthorization: Basic ${authorizationValue}` },
      ] } : {}),
      transport: async () => new Response('ready', { headers: { 'x-nessie-source-revision': deployedSha } }),
      includesMerge: async () => { throw new Error('A human merge record must require an exact SHA') },
    })
    assert.equal(await check(), 'merge_required')
    assert.equal(await changeTicketLiveVerificationAuthority(db, { ...actor, origin: { kind: 'token', keyId: randomUUID() } },
      task.id, receipt), 'forbidden')
    assert.equal(await changeTicketLiveVerificationAuthority(db, { ...actor, agentId: writer.agentId }, task.id, receipt), 'forbidden')
    assert.equal(await changeTicketLiveVerificationAuthority(db, { ...actor, teamId: foreign.team.id }, task.id, receipt), 'not_available')
    assert.equal(await changeTicketLiveVerificationAuthority(db, actor, task.id, { ...receipt,
      pullRequestUrl: 'https://build1.example.test/team/other/pulls/34' }), 'repository_invalid')
    assert.equal(await confirm(), 'saved')
    assert.equal(await db.agentTicketWork.count({ where: { taskId: task.id } }), 0)
    const evidence = (await readTicketVerification(db, task.id))?.authority?.merge
    assert.equal(evidence?.recordedByUserId, person.id)
    assert.equal(evidence?.pullRequestUrl, pullRequestUrl)
    assert.equal(evidence?.hostConfirmation, 'not_confirmed')
    assert.equal(await changeTicketLiveVerificationAuthority(db, actor, task.id, { ...receipt, mergedSha: 'b'.repeat(40) }),
      'replacement_required', 'a different revision needs a new replacement PR')
    assert.equal(await check(), 'awaiting_deployment')
    await assert.rejects(done, /LIVE_VERIFICATION_REQUIRED/)

    const assign = (agentId: string) => changeTicketLiveVerificationAuthority(db, actor, task.id, {
      action: 'assign_tester', agentId, writerAgentId: null,
    })
    assert.equal(await assign(writer.agentId), 'tester_invalid', 'a person cannot inadvertently assign the ticket writer')
    assert.equal(await assign(unassigned.agentId), 'tester_invalid', 'a former assignee from the created event was a writer')
    assert.equal(await assign(mirroredAssignee.agentId), 'tester_invalid', 'a mirrored creation preserves the original assignee')
    assert.equal(await assign(independent.agentId), 'saved')
    const legacy = await db.task.create({ data: { organizationId: org.id, projectId: project.id, status: 'review' } })
    await db.taskEvent.create({ data: { taskId: legacy.id, eventType: 'created',
      payload: { origin: { kind: 'source', boardSourceId: randomUUID() }, assigneeUserId: null } } })
    const assignLegacy = (agentId: string, writerAgentId: string | null) => changeTicketLiveVerificationAuthority(db, actor,
      legacy.id, { action: 'assign_tester', agentId, writerAgentId })
    assert.equal(await assignLegacy(mirroredAssignee.agentId, null), 'tester_invalid', 'missing history cannot establish independence')
    assert.equal(await assignLegacy(mirroredAssignee.agentId, mirroredAssignee.agentId), 'tester_invalid')
    assert.equal(await assignLegacy(independent.agentId, mirroredAssignee.agentId), 'saved', 'the administrator can identify the original writer')
    assert.equal(await checkTicketLiveVerification(db, { taskId: task.id, tester: { kind: 'user', userId: person.id } }),
      'tester_forbidden', 'the original human assignee cannot recheck after handover')
    deployedSha = mergedSha
    assert.equal(await check(independent, true), 'invalid_evidence', 'an agent must check the live revision before reporting')
    assert.equal(await check(independent), 'awaiting_verification')
    assert.equal(await check(writer, true), 'tester_forbidden')
    assert.equal(await check(unassigned, true), 'tester_forbidden')
    assert.equal(await check({ ...independent, runId: writer.runId }, true), 'tester_forbidden')
    await assert.rejects(done, /LIVE_VERIFICATION_REQUIRED/)
    assert.equal(await check(independent, true, 'failed'), 'failed')
    assert.equal(await db.agentReminder.count({ where: { agentId: writer.agentId, workId: null,
      note: { contains: task.id } } }), 1)
    assert.ok(!(await readTicketVerification(db, task.id))?.proof?.flows[0]?.detail.includes(syntheticKey))
    assert.equal(await db.taskComment.count({ where: { taskId: task.id, body: { contains: syntheticKey } } }), 0)
    assert.equal(await db.agentReminder.count({ where: { agentId: writer.agentId, note: { contains: syntheticKey } } }), 0)
    const failedEvent = await db.taskEvent.findFirstOrThrow({ where: { taskId: task.id, eventType: 'live_verification_checked' } })
    assert.doesNotMatch(JSON.stringify(failedEvent.payload), /dTpw/u)
    assert.equal(await db.taskComment.count({ where: { taskId: task.id, body: { contains: authorizationValue } } }), 0)
    assert.equal(await db.agentReminder.count({ where: { agentId: writer.agentId, note: { contains: authorizationValue } } }), 0)
    assert.equal(await db.taskEvent.count({ where: { taskId: task.id, eventType: 'status_changed' } }), 1)
    assert.equal(await check(independent), 'awaiting_verification')
    assert.equal(await check(independent, true), 'verified')
    const proof = (await readTicketVerification(db, task.id))?.proof
    assert.deepEqual(proof?.tester, independent)
    assert.equal(proof?.mergeAttestationId, evidence?.id)
    assert.equal(proof?.mergeConfirmation, 'not_confirmed')
    assert.equal(proof?.deployedSha, mergedSha)
    const event = await db.taskEvent.findFirstOrThrow({ where: { taskId: task.id, eventType: 'live_verification_checked',
      payload: { path: ['state'], equals: 'verified' } } })
    assert.deepEqual(event.payload, proof)

    deployedSha = 'b'.repeat(40)
    assert.deepEqual(await transitionDone(), { error: 'LIVE_VERIFICATION_REQUIRED' })
    assert.deepEqual(await moveDone(), { error: 'LIVE_VERIFICATION_REQUIRED' })
    assert.equal((await readTicketVerification(db, task.id))?.proof?.state, 'verified', 'the Done requests re-probed before any sweep')
    assert.equal((await db.task.findUniqueOrThrow({ where: { id: task.id } })).status, 'in_progress')
    assert.equal(await check(), 'failed', 'a confirmed proof is re-probed even without a tester')
    await assert.rejects(done, /LIVE_VERIFICATION_REQUIRED/)
    const mismatch = (await readTicketVerification(db, task.id))?.proof
    assert.equal(mismatch?.unexpectedDeployedSha, deployedSha)
    assert.equal(mismatch?.deploymentIssue, 'revision_mismatch')
    assert.equal(await db.taskComment.count({ where: { taskId: task.id, body: { contains: deployedSha } } }), 1)
    assert.equal(await db.agentReminder.count({ where: { agentId: writer.agentId, note: { contains: deployedSha } } }), 1)
    assert.equal(await check(), 'failed')
    assert.equal(await db.taskComment.count({ where: { taskId: task.id, body: { contains: deployedSha } } }), 1)
    deployedSha = mergedSha

    assert.equal(await changeTicketLiveVerificationAuthority(db, actor, task.id, { action: 'remove_tester' }), 'saved')
    await assert.rejects(done, /LIVE_VERIFICATION_REQUIRED/, 'withdrawing the assignment invalidates current proof')
    assert.equal(await check(independent, true), 'tester_forbidden')
    assert.equal(await assign(independent.agentId), 'saved')
    await db.task.update({ where: { id: task.id }, data: { status: 'review' } })
    assert.equal(await check(independent), 'awaiting_verification')
    assert.equal(await check(independent, true), 'verified')
    const replacementSha = 'b'.repeat(40)
    assert.equal(await changeTicketLiveVerificationAuthority(db, actor, task.id, { ...receipt,
      mergedSha: replacementSha, pullRequestUrl: 'https://build1.example.test/team/project/pulls/35' }), 'saved')
    await assert.rejects(done, /LIVE_VERIFICATION_REQUIRED/)
    deployedSha = replacementSha
    assert.equal(await check(independent), 'awaiting_verification')
    assert.equal(await checkTicketLiveVerification(db, { taskId: task.id, tester: independent,
      expectedDeployedSha: replacementSha, observations: [{ evalId: evalRow.id, outcome: 'passed', detail: 'Replacement flow passed.' }],
      transport: async () => new Response('ready', { headers: { 'x-nessie-source-revision': deployedSha } }),
    }), 'verified')
    const finished = await transitionDone()
    assert.ok('status' in finished)
    assert.equal(finished.status, 'done')

    const connected = await db.task.create({ data: { organizationId: org.id, projectId: project.id, status: 'review',
      liveVerificationAuthority: { projectId: project.id, merge: evidence! } } })
    const work = await db.agentTicketWork.create({ data: {
      taskId: connected.id, organizationId: org.id, projectId: project.id, agentId: writer.agentId,
      threadId: thread.id, status: 'active', pullRequestUrl, lastPrState: 'OPEN',
    } })
    assert.equal(await changeTicketLiveVerificationAuthority(db, actor, connected.id, receipt), 'host_confirmation_required')
    assert.equal(await checkTicketLiveVerification(db, { taskId: connected.id }), 'merge_required')
    const current = await db.task.findUniqueOrThrow({ where: { id: connected.id } })
    await db.task.update({ where: { id: connected.id }, data: { liveVerification: {
      ...proof!, workId: work.id, evalRevision: current.liveVerificationRevision,
    } as unknown as import('@prisma/client').Prisma.InputJsonObject } })
    await assert.rejects(db.task.update({ where: { id: connected.id }, data: { status: 'done' } }), /LIVE_VERIFICATION_REQUIRED/)
  } finally {
    await db.organization.delete({ where: { id: org.id } })
    await db.user.delete({ where: { id: person.id } })
    await db.$disconnect()
  }
})
