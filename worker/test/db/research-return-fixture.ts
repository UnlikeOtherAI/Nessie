import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { assertRunAdmission } from '@nessie/db'
import { PrismaClient } from '@prisma/client'
import { runWorkerReportTool } from '../../src/run/generic-worker-result.js'
import { sweepAgentDelegations } from '../../src/run/delegation/reconcile.js'
import { runSpawnSubtaskTool } from '../../src/run/subtask-tools.js'
import { specialistFixture } from './specialist-fixture.js'
import { createUoaWorkerAuthorityFixture } from './uoa-worker-authority-fixture.js'
import { assertGlobalQueuesQuiet } from './support.js'

export const researchFixture = async (park = false, uoa = false) => {
  const { seedRun } = await import('../../test-harness/pipeline.js')
  const prisma = new PrismaClient()
  await assertGlobalQueuesQuiet(prisma)
  const f = await specialistFixture(prisma)
  const { agentId, teamId, projectId, channelId, threadId, organizationId, ownerId: userId } = f.team
  let authority: Awaited<ReturnType<typeof createUoaWorkerAuthorityFixture>> | undefined
  const cleanup = async () => { await authority?.cleanup(); await f.cleanup(); await prisma.$disconnect() }
  try {
    await prisma.agent.update({ where: { id: agentId }, data: { visibility: 'team', delegationMode: 'none' } })
    await prisma.teamMember.create({ data: { teamId, userId, role: 'owner' } })
    await prisma.projectMember.create({ data: { projectId, userId, role: 'owner' } })
    await prisma.run.update({ where: { id: f.team.runId }, data: { status: 'completed' } })
    if (uoa) {
      const externalOrgId = randomUUID(), externalTeamId = randomUUID()
      await prisma.organization.update({ where: { id: organizationId }, data: { externalOrgId } })
      await prisma.team.update({ where: { id: teamId }, data: { externalOrgId, externalTeamId } })
      await prisma.project.update({ where: { id: projectId }, data: { teamId } })
      const owner = await prisma.user.update({ where: { id: userId }, data: {
        uoaSub: randomUUID(), displayName: null, email: null,
      } })
      authority = await createUoaWorkerAuthorityFixture(prisma, { organizationId, teamId, externalTeamId,
        externalOrganizationId: externalOrgId, users: [owner] })
      authority.setRole(userId, 'owner')
      f.context.humanAuthorityAdmission = authority.admission
      f.context.uoaAssuranceResolver = authority.resolver
    }
    const question = 'Porovnej možnosti pro duben. Kterou doporučuješ?'
    const brief = 'Compare the April dates against the internal calendar.'
    const secret = 'Private launch date 17 April.'
    const seeded = await seedRun(prisma, { ...f.team, userId }, question, 'owner', { threadId,
      prepareActor: authority ? actor => authority!.prepare({ ...actor, actionContext: {
        ...actor.actionContext, uoaIdentity: authority!.identity(userId),
      } }) : undefined,
    })
    await assertRunAdmission(prisma, seeded.payload)
    const root = await prisma.run.update({ where: { id: seeded.runId }, data: { status: 'running' } })
    Object.assign(f.context.run, { id: root.id, messageId: seeded.messageId })
    Object.assign(f.context.runContext!.run, root)
    f.context.actorContext = seeded.payload.actorContext
    f.context.toolCallId = randomUUID()
    const calendar = await prisma.channel.create({ data: { teamId, projectId, organizationId,
      visibility: 'private', slug: randomUUID(), label: 'Calendar', members: { create: [{ userId }] } } })
    await runSpawnSubtaskTool(f.context, { role: 'researcher', task: brief })
    const assignment = await prisma.agentDelegation.findFirstOrThrow({ where: { parentRunId: root.id } })
    assert.equal(assignment.requestingUserId, userId)
    assert.equal(assignment.returnThreadId, threadId)
    assert.equal((assignment.workerAssignment as { task: string }).task, brief)
    await f.complete(f.context, 'Checking sources.')
    await sweepAgentDelegations(prisma, 32, authority?.admission)
    const child = await f.childContext(assignment)
    child.consumedSources!.add({ scopeType: 'channel', scopeId: calendar.id })
    child.consumedSources!.addPrivateConversationSource({ sourceChannelId: calendar.id, sourceAuthorUserId: userId })
    if (park) {
      await runWorkerReportTool(child, { version: 1, state: 'needs_capability',
        summary: secret, evidence: [], missingCapabilityIds: ['knowledge'] })
      await prisma.run.update({ where: { id: child.run.id }, data: { status: 'waiting_input' } })
      await prisma.runCheckpoint.create({ data: { sources: { version: 1, links: [], investigationReceipts: [] },
        organizationId, runId: child.run.id, agentId: child.agentId, threadId: child.run.threadId,
        reason: 'needs_capability', note: 'Check the calendar.' } })
      await prisma.agentDelegation.update({ where: { id: assignment.id }, data: {
        status: 'awaiting_input',
      } })
    } else await f.complete(child, secret)
    return { prisma, f, authority, root, assignment, seeded, calendar, child, question, brief, secret, cleanup,
      userId, teamId, projectId, organizationId, agentId, threadId, channelId }
  } catch (error) {
    await cleanup()
    throw error
  }
}
