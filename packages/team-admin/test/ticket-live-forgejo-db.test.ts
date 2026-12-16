import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { changeTicketLiveVerificationAuthority, checkTicketLiveVerification, readTicketVerification, type TaskActor } from '../src/index.js'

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
    const task = await db.task.create({ data: { organizationId: org.id, projectId: project.id,
      status: 'review', assigneeAgentId: writer.agentId, title: 'Standalone release' } })
    const evalRow = await db.taskEval.create({ data: { organizationId: org.id, taskId: task.id, sequence: 0,
      title: 'Inspect the delivery options', liveVerification: { method: 'observed_flow', mutates: false } } })
    const actor: TaskActor = { organizationId: org.id, teamId: team.id, userId: person.id,
      isOrganizationAdmin: true, origin: { kind: 'session' } }
    const mergedSha = 'a'.repeat(40)
    let deployedSha = 'b'.repeat(40)
    const pullRequestUrl = 'https://build1.example.test/team/project/pulls/34'
    const receipt = { action: 'record_merge', mergedSha, pullRequestUrl } as const
    const confirm = () => changeTicketLiveVerificationAuthority(db, actor, task.id, receipt,
      { organizationId: org.id, teamId: team.id, userId: person.id })
    const done = () => db.task.update({ where: { id: task.id }, data: { status: 'done' } })
    const syntheticKey = 'sk_test_' + 'a'.repeat(24)
    const check = (tester?: typeof writer, submit = false, outcome: 'passed' | 'failed' = 'passed') => checkTicketLiveVerification(db, {
      taskId: task.id, expectedTeamId: team.id, tester,
      ...(submit ? { expectedDeployedSha: mergedSha, observations: [
        { evalId: evalRow.id, outcome, detail: `Delivery choices were checked. ${syntheticKey}` },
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
    assert.equal(await check(), 'awaiting_deployment')
    await assert.rejects(done, /LIVE_VERIFICATION_REQUIRED/)

    const assign = (agentId: string) => changeTicketLiveVerificationAuthority(db, actor, task.id, {
      action: 'assign_tester', agentId, writerAgentId: null,
    })
    assert.equal(await assign(writer.agentId), 'tester_invalid', 'a person cannot inadvertently assign the ticket writer')
    assert.equal(await assign(independent.agentId), 'saved')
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
    assert.equal(await db.taskEvent.count({ where: { taskId: task.id, eventType: 'status_changed' } }), 1)
    assert.equal(await check(independent), 'awaiting_verification')
    assert.equal(await check(independent, true), 'verified')
    const proof = (await readTicketVerification(db, task.id))?.proof
    assert.deepEqual(proof?.tester, independent)
    assert.equal(proof?.mergeAttestationId, evidence?.id)
    assert.equal(proof?.deployedSha, mergedSha)
    const event = await db.taskEvent.findFirstOrThrow({ where: { taskId: task.id, eventType: 'live_verification_checked',
      payload: { path: ['state'], equals: 'verified' } } })
    assert.deepEqual(event.payload, proof)

    assert.equal(await changeTicketLiveVerificationAuthority(db, actor, task.id, { action: 'remove_tester' }), 'saved')
    await assert.rejects(done, /LIVE_VERIFICATION_REQUIRED/, 'withdrawing the assignment invalidates current proof')
    assert.equal(await check(independent, true), 'tester_forbidden')
    assert.equal(await assign(independent.agentId), 'saved')
    await db.task.update({ where: { id: task.id }, data: { status: 'review' } })
    assert.equal(await check(independent), 'awaiting_verification')
    assert.equal(await check(independent, true), 'verified')
    assert.equal((await done()).status, 'done')
  } finally {
    await db.organization.delete({ where: { id: org.id } })
    await db.user.delete({ where: { id: person.id } })
    await db.$disconnect()
  }
})
