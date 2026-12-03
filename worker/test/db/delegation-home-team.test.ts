import { admitFixtureChatRun } from '../../../packages/db/test/admitted-chat-run.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { RunExecuteJobPayloadSchema, sharedAgentDmKey } from '@nessie/schemas'
import { AGENT_DESIGNER_BLUEPRINT, ensureGlobalAgentBootstrap } from '@nessie/team-admin'

import { InvalidDelegationTargetError, startDelegationRun } from '../../src/run/delegation/dispatch.js'
import { prepareDelegationAuthority } from '../../src/run/delegation/specialist-authority.js'
import { deleteThreadQueueJobs, runDatabaseTest } from './support.js'

/**
 * A design assignment to a built-in agent runs in its requester's home with
 * that agent in the delegating run's team, never in the same person's home in
 * another team (docs/standards/team-model.md → "The team is the data
 * boundary"), and the run it starts acts in that team.
 */

runDatabaseTest('a design assignment opens in the requester’s home in the delegating run’s team', async (t) => {
  const prisma = new PrismaClient()
  const suffix = randomUUID()
  const organization = await prisma.organization.create({ data: { name: `delegation-home-${suffix}` } })
  const person = await prisma.user.create({
    data: { displayName: 'Requester', email: `delegation-home-${suffix}@example.test` },
  })
  await prisma.organizationMember.create({ data: { organizationId: organization.id, role: 'member', userId: person.id } })
  const team = async (name: string) => {
    const anchor = await prisma.project.create({ data: { name: `${name} ${suffix}`, organizationId: organization.id } })
    const row = await prisma.team.create({ data: { name: `${name} ${suffix}`, projectId: anchor.id } })
    await prisma.project.update({ where: { id: anchor.id }, data: { teamId: row.id } })
    await prisma.teamMember.create({ data: { teamId: row.id, userId: person.id } })
    return { projectId: anchor.id, teamId: row.id }
  }
  const teamA = await team('Team A')
  const teamB = await team('Team B')
  const teamC = await team('Team C')
  const threadIds: string[] = []
  t.after(async () => {
    for (const threadId of threadIds) await deleteThreadQueueJobs(prisma, threadId)
    await prisma.outcomeJob.deleteMany({ where: { organizationId: organization.id } })
    await prisma.agent.deleteMany({ where: { organizationId: organization.id } })
    await prisma.project.updateMany({ where: { organizationId: organization.id }, data: { teamId: null } })
    await prisma.organization.deleteMany({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: person.id } })
    await prisma.$disconnect()
  })

  const homeIn = (teamId: string) => ensureGlobalAgentBootstrap(prisma, {
    blueprint: AGENT_DESIGNER_BLUEPRINT, organizationId: organization.id, teamId, userId: person.id,
  })
  const homeA = await homeIn(teamA.teamId)
  const homeB = await homeIn(teamB.teamId)
  assert.equal(homeA.agentId, homeB.agentId, 'one Agent Designer, a home per team')
  const lead = await prisma.agent.create({
    data: { name: 'Lead', organizationId: organization.id, role: 'assistant', systemManaged: true,
      systemSlug: 'delivery-manager', visibility: 'team' },
  })

  const assign = async (teamId: string, projectId: string) => {
    const room = await prisma.channel.create({
      data: {
        label: 'planning', organizationId: organization.id, projectId, slug: `planning-${randomUUID()}`,
        teamId, visibility: 'public',
      },
    })
    const origin = await prisma.thread.create({ data: { channelId: room.id, title: 'General' } })
    threadIds.push(origin.id)
    const message = await prisma.message.create({ data: {
      threadId: origin.id, userId: person.id, role: 'user', content: 'Assign the requested specialist work.',
    } })
    const parent = await prisma.run.create({ data: {
      agentId: lead.id, threadId: origin.id, triggerMessageId: message.id, status: 'running',
    } })
    await admitFixtureChatRun(prisma, parent.id)
    const job = await prisma.outcomeJob.create({ data: {
      organizationId: organization.id, requesterUserId: person.id, originThreadId: origin.id,
      rootRunId: parent.id, leadAgentId: lead.id,
      title: 'Operating design', outcome: 'A bounded operating design',
    } })
    const record = await prisma.agentDelegation.create({
      data: {
        actorContext: {
          actionContext: { effectiveUserId: person.id, requestId: randomUUID() },
          actor: { actorId: person.id, actorType: 'user', roles: ['member'] },
          tenant: { organizationId: organization.id, teamId },
        },
        brief: 'Propose a bounded operating design.',
        coordinatorAgentId: lead.id,
        correlationKey: `delegation-home:${randomUUID()}`,
        depth: 1,
        kind: 'design',
        organizationId: organization.id,
        outcomeJobId: job.id,
        parentRunId: parent.id,
        requestingUserId: person.id,
        returnThreadId: origin.id,
        rootRunId: parent.id,
        targetAgentId: homeA.agentId,
      },
    })
    return record
  }

  const recordB = await assign(teamB.teamId, teamB.projectId)
  const preparedB = await prepareDelegationAuthority(prisma, recordB)
  await prisma.$transaction((tx) => startDelegationRun(tx, recordB, [], preparedB))
  const started = await prisma.agentDelegation.findUniqueOrThrow({
    where: { id: recordB.id },
    select: { targetRun: { select: { id: true, thread: { select: { channelId: true, id: true } } } } },
  })
  assert.equal(started.targetRun?.thread.channelId, homeB.channelId, 'Team B’s home, not Team A’s')
  threadIds.push(started.targetRun!.thread.id)
  const job = await prisma.queueJob.findFirstOrThrow({
    where: { topic: 'run.execute', payload: { path: ['runId'], equals: started.targetRun!.id } },
  })
  assert.equal(RunExecuteJobPayloadSchema.parse(job.payload).actorContext.tenant.teamId, teamB.teamId,
    'and the run it starts acts in Team B')

  const recordA = await assign(teamA.teamId, teamA.projectId)
  const preparedA = await prepareDelegationAuthority(prisma, recordA)
  await prisma.$transaction((tx) => startDelegationRun(tx, recordA, [], preparedA))
  const startedA = await prisma.agentDelegation.findUniqueOrThrow({
    where: { id: recordA.id },
    select: { targetRun: { select: { thread: { select: { channelId: true, id: true } } } } },
  })
  assert.equal(startedA.targetRun?.thread.channelId, homeA.channelId)
  threadIds.push(startedA.targetRun!.thread.id)

  // A team where the requester has no home with the agent is refused, not
  // served from another team's.
  const recordC = await assign(teamC.teamId, teamC.projectId)
  const preparedC = await prepareDelegationAuthority(prisma, recordC)
  await assert.rejects(
    prisma.$transaction((tx) => startDelegationRun(tx, recordC, [], preparedC)),
    InvalidDelegationTargetError,
  )

  // A shared agent reached from inside a home gets the person's DM in the
  // home's real team — the one they open from that team — never a second DM
  // keyed by the home's hidden system team.
  const shared = await prisma.agent.create({
    data: {
      name: 'Shared', organizationId: organization.id, ownerUserId: person.id,
      projectId: teamA.projectId, role: 'assistant', teamId: teamA.teamId, visibility: 'team',
    },
  })
  const homeThread = await prisma.thread.create({ data: { channelId: homeA.channelId, title: 'Home' } })
  threadIds.push(homeThread.id)
  const homeMessage = await prisma.message.create({ data: {
    threadId: homeThread.id, userId: person.id, role: 'user', content: 'Check the numbers.',
  } })
  const homeParent = await prisma.run.create({ data: {
    agentId: homeA.agentId, threadId: homeThread.id, triggerMessageId: homeMessage.id,
  } })
  await admitFixtureChatRun(prisma, homeParent.id)
  const homeJob = await prisma.outcomeJob.create({ data: {
    organizationId: organization.id, requesterUserId: person.id, originThreadId: homeThread.id,
    rootRunId: homeParent.id, leadAgentId: homeA.agentId, status: 'working',
    title: 'Home specialist check', outcome: 'Check the numbers',
  } })
  const setup = await prisma.outcomeJobSetupRevision.create({ data: {
    outcomeJobId: homeJob.id, revision: 1, proposal: {}, approvedAt: new Date(),
    approvedByUserId: person.id,
  } })
  await prisma.outcomeJob.update({ where: { id: homeJob.id },
    data: { currentSetupRevisionId: setup.id, approvedSetupRevisionId: setup.id } })
  await prisma.run.update({ where: { id: homeParent.id }, data: { outcomeJobId: homeJob.id } })
  const homeActor = {
    actionContext: { effectiveUserId: person.id, requestId: randomUUID() },
    actor: { actorId: person.id, actorType: 'user', roles: ['member'] },
    tenant: { organizationId: organization.id, teamId: teamA.teamId },
  }
  await prisma.outcomeJobSpecialist.create({ data: {
    outcomeJobId: homeJob.id, setupRevisionId: setup.id,
    organizationId: organization.id, coordinatorAgentId: homeA.agentId, specialistAgentId: shared.id,
    targetOwnerUserId: person.id, purpose: 'Check the numbers', lifetime: 'job_only',
  } })
  const fromHome = await prisma.agentDelegation.create({
    data: {
      actorContext: homeActor,
      brief: 'Check the numbers.',
      coordinatorAgentId: homeA.agentId,
      correlationKey: `delegation-home:${randomUUID()}`,
      depth: 1,
      kind: 'specialist',
      outcomeJobId: homeJob.id,
      organizationId: organization.id,
      parentRunId: homeParent.id,
      requestingUserId: person.id,
      returnThreadId: homeThread.id,
      rootRunId: homeParent.id,
      targetAgentId: shared.id,
    },
  })
  const preparedHome = await prepareDelegationAuthority(prisma, fromHome)
  await prisma.$transaction((tx) => startDelegationRun(tx, fromHome, [], preparedHome))
  const dm = await prisma.agentDelegation.findUniqueOrThrow({
    where: { id: fromHome.id },
    select: { targetRun: { select: { thread: { select: { channel: { select: { dmKey: true } }, id: true } } } } },
  })
  threadIds.push(dm.targetRun!.thread.id)
  assert.equal(dm.targetRun?.thread.channel.dmKey, sharedAgentDmKey({
    agentId: shared.id, organizationId: organization.id, teamId: teamA.teamId, userId: person.id,
  }), 'keyed by Team A, the home’s real team')
})
