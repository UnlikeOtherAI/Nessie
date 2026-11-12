import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import type { Prisma, RunStatus } from '@prisma/client'
import { AgentAccessUnavailableError, invalidateUoaLiveCaches } from '@nessie/runtime'
import { loadRunForActor } from '../src/services/run-access.js'
import { listActiveRuns, listRestartableRuns, requestRunCancellation, requestRunPause, restartRun } from '../src/services/runs.js'
import { continueRun } from '../src/services/run-continuation.js'
import { steerRun } from '../src/services/run-steering-inputs.js'
import { seedRunConversationAuthority } from './fixtures/run-conversation-authority.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
type Fixture = Awaited<ReturnType<typeof seedRunConversationAuthority>>
const makeRun = async (f: Fixture, status: RunStatus, threadId = f.thread.id, agentId = f.agent.id) => {
  const message = await f.prisma.message.create({ data: {
    content: 'Check the saved work', role: 'user', threadId, userId: f.owner.id,
  } })
  return f.prisma.run.create({ data: { agentId, threadId, status, triggerMessageId: message.id,
    authorizationOrigin: JSON.parse(JSON.stringify(await f.actorFor())) as Prisma.InputJsonValue,
    authorityCapturePending: false,
    ...(status === 'failed' ? { finishedAt: new Date() } : {}) } })
}

dbTest('original UOA private owner can list, pause, stop, restart and continue without membership mirrors', async t => {
  const f = await seedRunConversationAuthority(t, { privateAgent: true })
  const { prisma, organization, team, owner } = f
  const actor = await f.actorFor()
  const running = await makeRun(f, 'running')
  await prisma.run.update({ where: { id: running.id }, data: { steeringRequesterUserId: owner.id } })
  for (const content of ['Zkontroluj prosím i přílohu.', 'hey pls check teh attachment too']) {
    assert.equal((await steerRun(prisma, { organizationId: organization.id, teamId: team.id,
      runId: running.id, userId: owner.id, sourceActor: actor, id: randomUUID(), content })).kind, 'created')
  }
  assert.deepEqual((await listActiveRuns(prisma, organization.id, owner.id, team.id, actor)).map(r => r.id),
    [running.id])
  assert.equal((await requestRunPause(prisma, { organizationId: organization.id, teamId: team.id,
    runId: running.id, pausedByUserId: owner.id, sourceActor: actor })).kind, 'pause_requested')
  assert.equal((await requestRunCancellation(prisma, { organizationId: organization.id, teamId: team.id,
    runId: running.id, cancelledByUserId: owner.id, sourceActor: actor })).kind, 'cancel_requested')
  await prisma.run.update({ where: { id: running.id }, data: { status: 'cancelled', finishedAt: new Date() } })
  assert.deepEqual((await listRestartableRuns(prisma, organization.id, owner.id, team.id, actor)).map(r => r.id),
    [running.id])
  assert.equal((await restartRun(prisma, actor, { organizationId: organization.id, runId: running.id })).kind, 'restarted')
  // End the queued restart before continuing a separate checkpoint in this room.
  await prisma.run.updateMany({ where: { restartOfRunId: running.id }, data: { status: 'cancelled', finishedAt: new Date() } })
  const stopped = await makeRun(f, 'failed')
  await prisma.runCheckpoint.create({ data: { agentId: f.agent.id, organizationId: organization.id,
    threadId: f.thread.id, runId: stopped.id, reason: 'token_limit', note: 'Saved progress.', sources: [] } })
  assert.equal((await continueRun(prisma, actor, { organizationId: organization.id, runId: stopped.id })).kind, 'continued')
  assert.equal(await prisma.organizationMember.count({ where: { organizationId: organization.id } }), 0)
  assert.equal(await prisma.teamMember.count({ where: { teamId: team.id } }), 0)
})

dbTest('run reader rejects copied, foreign-user, foreign-team and revoked UOA originals', async t => {
  let clockOffset = 0
  const f = await seedRunConversationAuthority(t, { privateAgent: true, clock: () => Date.now() + clockOffset })
  const actor = await f.actorFor()
  const run = await makeRun(f, 'running')
  const scope = { organizationId: f.organization.id, teamId: f.team.id, userId: f.owner.id }
  assert.ok(await loadRunForActor(f.prisma, run.id, { ...scope, sourceActor: actor }))
  assert.equal(await loadRunForActor(f.prisma, run.id, {
    ...scope, sourceActor: JSON.parse(JSON.stringify(actor)),
  }), null)
  assert.equal(await loadRunForActor(f.prisma, run.id, { ...scope, userId: f.colleague.id, sourceActor: actor }), null)
  assert.equal(await loadRunForActor(f.prisma, run.id, { ...scope, teamId: f.otherTeam.id, sourceActor: actor }), null)
  assert.equal(await loadRunForActor(f.prisma, run.id, { ...scope,
    userId: f.colleague.id, sourceActor: await f.actorFor(f.colleague.id) }), null)
  const fetch = f.authority.deps.fetchImpl
  f.authority.deps.fetchImpl = async () => { throw new Error('fixture authority outage') }
  invalidateUoaLiveCaches(f.organization.externalOrgId!)
  // A valid request receipt deliberately avoids network I/O during consumption.
  // Expire that receipt to exercise the reader's original-custody refresh path.
  clockOffset = 61_000
  try {
    await assert.rejects(listActiveRuns(f.prisma, f.organization.id, f.owner.id, f.team.id, actor),
      AgentAccessUnavailableError)
  } finally {
    f.authority.deps.fetchImpl = fetch
    clockOffset = 0
  }
  await f.prisma.uoaAssuranceCredential.update({ where: { id: actor.actionContext.uoaIdentity!.assuranceCredentialId },
    data: { revokedAt: new Date() } })
  assert.deepEqual(await listActiveRuns(f.prisma, f.organization.id, f.owner.id, f.team.id, actor), [])
  assert.equal((await requestRunCancellation(f.prisma, { ...scope, runId: run.id,
    cancelledByUserId: f.owner.id, sourceActor: actor })).kind, 'not_found')
  assert.equal((await f.prisma.run.findUniqueOrThrow({ where: { id: run.id } })).cancelRequestedAt, null)
})

dbTest('both lists filter private rooms and system DMs before limits, including for administrators', async t => {
  const f = await seedRunConversationAuthority(t)
  await f.prisma.agent.update({ where: { id: f.agent.id }, data: { visibility: 'team' } })
  const publicChannel = await f.prisma.channel.create({ data: { organizationId: f.organization.id,
    teamId: f.team.id, projectId: f.project.id, label: 'Public', slug: randomUUID(), visibility: 'public' } })
  const publicThread = await f.prisma.thread.create({ data: { channelId: publicChannel.id } })
  const visibleActive = await makeRun(f, 'running', publicThread.id)
  const visibleFailed = await makeRun(f, 'failed', publicThread.id)
  // More hidden rows than either limit; post-query filtering would return empty lists.
  const trigger = await f.prisma.message.create({ data: { threadId: f.thread.id,
    userId: f.owner.id, role: 'user', content: 'Private canary' } })
  await f.prisma.run.createMany({ data: Array.from({ length: 125 }, () => ({
    agentId: f.agent.id, threadId: f.thread.id, status: 'pending' as const, triggerMessageId: trigger.id,
  })) })
  await f.prisma.run.createMany({ data: Array.from({ length: 25 }, () => ({
    agentId: f.agent.id, threadId: f.thread.id, status: 'failed' as const, triggerMessageId: trigger.id, finishedAt: new Date(),
  })) })
  for (const system of [false, true]) {
    const dm = await f.prisma.channel.create({ data: { organizationId: f.organization.id, teamId: f.team.id,
      projectId: f.project.id, label: system ? 'System DM' : 'Public-flagged DM', slug: randomUUID(), type: 'dm',
      visibility: system ? 'private' : 'public', members: { create: { userId: f.owner.id } },
      ...(system ? { systemChannelType: 'personal_assistant', dmKey: `pa:${f.organization.id}:${f.owner.id}` } : {}),
    } })
    const dmThread = await f.prisma.thread.create({ data: { channelId: dm.id } })
    await makeRun(f, 'running', dmThread.id)
    await makeRun(f, 'failed', dmThread.id)
  }
  const foreignChannel = await f.prisma.channel.create({ data: { organizationId: f.organization.id,
    teamId: f.otherTeam.id, projectId: f.otherProject.id, label: 'Other team', slug: randomUUID(), visibility: 'public' } })
  const foreignThread = await f.prisma.thread.create({ data: { channelId: foreignChannel.id } })
  await makeRun(f, 'running', foreignThread.id)
  await makeRun(f, 'failed', foreignThread.id)
  for (const user of [f.colleague, f.admin]) {
    const actor = await f.actorFor(user.id)
    const active = await listActiveRuns(f.prisma, f.organization.id, user.id, f.team.id, actor)
    const restartable = await listRestartableRuns(f.prisma, f.organization.id, user.id, f.team.id, actor)
    assert.deepEqual(active.map(r => r.id), [visibleActive.id])
    assert.deepEqual(restartable.map(r => r.id), [visibleFailed.id])
  }
})

dbTest('dashboard conversation summaries use the live resource grant, not retained channel participation', async t => {
  const f = await seedRunConversationAuthority(t)
  await f.prisma.agent.update({ where: { id: f.agent.id }, data: { visibility: 'team' } })
  const dashboard = await f.prisma.dashboard.create({ data: { organizationId: f.organization.id,
    projectId: f.project.id, title: 'Rendered results', createdByType: 'user', createdBy: f.owner.id } })
  await f.prisma.channel.update({ where: { id: f.channel.id }, data: { dashboardId: dashboard.id } })
  await f.prisma.channelMember.create({ data: { channelId: f.channel.id, userId: f.colleague.id } })
  const run = await makeRun(f, 'running')
  const actor = await f.actorFor(f.colleague.id)
  const read = () => listActiveRuns(f.prisma, f.organization.id, f.colleague.id, f.team.id, actor)
  assert.deepEqual(await read(), [])
  const grant = await f.prisma.dashboardGrant.create({ data: { organizationId: f.organization.id,
    resourceType: 'dashboard', resourceId: dashboard.id, subjectType: 'user', subjectId: f.colleague.id,
    level: 'view', createdBy: f.owner.id } })
  assert.deepEqual((await read()).map(row => row.id), [run.id])
  await f.prisma.dashboardGrant.update({ where: { id: grant.id }, data: { revokedAt: new Date() } })
  assert.deepEqual(await read(), [])
})
