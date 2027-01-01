import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { ProjectAutonomousDriveSummarySchema } from '@nessie/schemas'
import {
  checkTicketLiveVerification, readProjectAutonomousDrive, readProjectDriveFollowUp,
  PROJECT_BRIEF_TITLE, PROJECT_KICKOFF_SKILL_SLUG,
} from '@nessie/team-admin'

import { projectLeadFacts } from '../../src/run/execute/project-lead-facts.js'
import type { RunContext } from '../../src/run/execute/types.js'
import { runDatabaseTest } from './support.js'
import { newTask, seedTicketWork } from './ticket-work-fixture.js'

// What an agent that leads projects is told on a person's own turn
// (docs/standards/project-kickoff.md, docs/standards/ticket-stalls.md).

runDatabaseTest('only a lead agent, on a person’s own turn, hears what its project is waiting for', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  const categoryId = randomUUID()
  await prisma.platformSkillCategory.create({ data: { id: categoryId, name: `Lead ${categoryId}`, slug: `lead-${categoryId}` } })
  const existing = await prisma.platformSkill.findUnique({ where: { slug: PROJECT_KICKOFF_SKILL_SLUG } })
  const skill = existing ?? await prisma.platformSkill.create({ data: {
    categoryId, description: 'Method', name: PROJECT_KICKOFF_SKILL_SLUG, slug: PROJECT_KICKOFF_SKILL_SLUG,
  } })
  t.after(async () => {
    await s.cleanup()
    if (!existing) await prisma.platformSkill.delete({ where: { id: skill.id } })
    await prisma.platformSkillCategory.delete({ where: { id: categoryId } })
    await prisma.$disconnect()
  })

  const context = {
    admittedSkillIds: [skill.id], agent: { id: s.agentId },
    channel: { organizationId: s.organizationId, owningTeamId: s.teamId, projectId: s.projectId,
      systemChannelType: null, teamId: s.teamId },
  } as unknown as RunContext
  const turn = { requesterId: s.editorId, confined: false, holds: (_tool: string) => true, liveRequester: true }
  const facts = (over: Partial<typeof turn> = {}, ctx = context) => projectLeadFacts(prisma, ctx, { ...turn, ...over })

  assert.equal(await facts(), null, 'an agent nobody made a lead is told nothing')
  await prisma.agent.update({ where: { id: s.agentId }, data: { recruitKey: 'cto' } })
  assert.match(await facts() ?? '', /offer the grill-me interview once/)
  assert.equal(await facts({ liveRequester: false }), null)
  assert.equal(await facts({ confined: true }), null)
  assert.equal(await facts({}, { ...context, admittedSkillIds: [] } as RunContext), null, 'a skill it cannot read is never offered')

  const task = await newTask(prisma, s, { title: 'Quiet' })
  const fiveDaysAgo = new Date(Date.now() - 5 * 24 * 60 * 60_000)
  await prisma.taskEvent.updateMany({ where: { taskId: task.id }, data: { createdAt: fiveDaysAgo } })
  await prisma.$executeRaw`UPDATE tasks SET status = 'in_progress', updated_at = ${fiveDaysAgo} WHERE id = ${task.id}::uuid`
  assert.match(await facts() ?? '', /1 is not moving[\s\S]*needsAttention: true/)
  assert.doesNotMatch(await facts({ holds: () => false } as Partial<typeof turn>) ?? '', /not moving/)

  const space = await prisma.knowledgeSpace.create({ data: {
    name: 'Docs', organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId, visibility: 'project', createdBy: s.editorId,
  } })
  await prisma.knowledgePage.create({ data: {
    organizationId: s.organizationId, projectId: s.projectId, spaceId: space.id, title: PROJECT_BRIEF_TITLE,
    createdBy: s.editorId, visibility: 'project',
  } })
  const withBrief = await facts() ?? ''
  assert.doesNotMatch(withBrief, /grill-me/)
  assert.match(withBrief, /not moving/)

  const done = await newTask(prisma, s)
  const other = await newTask(prisma, s)
  await prisma.task.update({ where: { id: task.id }, data: { assigneeAgentId: s.agentId } })
  await prisma.task.update({ where: { id: done.id }, data: { status: 'done', assigneeAgentId: s.agentId } })
  await prisma.task.update({ where: { id: other.id }, data: { status: 'done', assigneeUserId: s.editorId } })
  const scope = { organizationId: s.organizationId, projectId: s.projectId, agentId: s.agentId,
    viewer: { teamId: s.teamId, userId: s.editorId } }
  await prisma.taskEval.createMany({ data: [done.id, done.id, done.id, other.id].map((taskId, index) => ({
    organizationId: s.organizationId, taskId, sequence: index + 1, title: 'Do not copy into prompt',
    checkedAt: index === 2 ? new Date() : null,
  })) })
  const summary = await readProjectAutonomousDrive(prisma, scope)
  assert.deepEqual(ProjectAutonomousDriveSummarySchema.parse(summary).followUp, {
    reviewQuestionTaskIds: [], doneWithUncheckedEvals: 1, uncheckedEvalsOnDone: 2, inProgressWithoutWork: 1
  })
  const held = await facts() ?? ''
  assert.match(held, /In progress without live ticket work: 1/)
  assert.match(held, /Done tickets with unchecked Evals: 1. Unchecked Evals: 2/)
  assert.doesNotMatch(held, /Do not copy/)
  for (const override of [{ requesterId: s.outsiderId }, { confined: true }, { liveRequester: false },
    { holds: (tool: string) => tool !== 'ticket_evals_read' }]) {
    assert.doesNotMatch(await facts(override) ?? '', /outside backlog pickup/)
  }
  const teammate = await prisma.agent.create({ data: {
    name: 'Reviewer', organizationId: s.organizationId, teamId: s.teamId,
  } })
  const thread = await prisma.thread.create({ data: { agentId: s.agentId, channelId: s.channelId } })
  const run = await prisma.run.create({ data: { agentId: s.agentId, threadId: thread.id, status: 'completed' } })
  const noDone = async () => assert.equal((await readProjectDriveFollowUp(prisma, scope)).doneWithUncheckedEvals, 0)
  await prisma.task.update({ where: { id: done.id }, data: { assigneeAgentId: teammate.id } })
  await noDone()
  await prisma.task.update({ where: { id: done.id }, data: { assigneeAgentId: s.agentId, runId: run.id } })
  await noDone()
  await prisma.task.update({ where: { id: done.id }, data: { runId: null } })
  assert.equal((await readProjectDriveFollowUp(prisma, scope)).doneWithUncheckedEvals, 1)
  await prisma.taskEval.updateMany({ where: { taskId: done.id }, data: { checkedAt: new Date() } })
  assert.doesNotMatch(await facts() ?? '', /Done tickets with unchecked/)
  await prisma.task.update({ where: { id: task.id }, data: { archivedAt: new Date() } })
  assert.doesNotMatch(await facts() ?? '', /outside backlog pickup/)
})

runDatabaseTest('active Review questions reach only the authorized project view and clear with the answer', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  await prisma.agent.update({ where: { id: s.agentId }, data: { recruitKey: 'cto' } })
  const { organizationId, projectId, agentId, teamId } = s
  const context = {
    admittedSkillIds: [], agent: { id: agentId },
    channel: { organizationId, owningTeamId: teamId, projectId, systemChannelType: null, teamId },
  } as unknown as RunContext
  const turn = { requesterId: s.editorId, confined: false, holds: (_tool: string) => true, liveRequester: true }
  const facts = async (over: Partial<typeof turn> = {}) => await projectLeadFacts(prisma, context, { ...turn, ...over }) ?? ''
  const ids = async () => {
    const summary = await readProjectAutonomousDrive(prisma, { organizationId, projectId, agentId,
      viewer: { teamId, userId: s.editorId } })
    return ProjectAutonomousDriveSummarySchema.parse(summary).followUp.reviewQuestionTaskIds
  }
  const ask = async (minute: number) => {
    const task = await newTask(prisma, s, { title: 'Do not copy the ticket title' })
    await prisma.task.update({ where: { id: task.id }, data: { status: 'review', assigneeAgentId: agentId } })
    const thread = await prisma.thread.create({ data: { channelId: s.channelId, agentId } })
    return prisma.agentTicketWork.create({ data: {
      organizationId, projectId, agentId, taskId: task.id, threadId: thread.id, status: 'active',
      startedByUserId: s.editorId, awaitingAnswerAt: new Date(Date.UTC(2026, 0, 1, 0, minute)),
    } })
  }
  const first = await ask(0)
  assert.deepEqual(await ids(), [first.taskId])
  const hint = await facts()
  assert.ok(hint.includes(first.taskId))
  assert.match(hint, /ticket_comment_list .*newest/)
  const agentWhere = { id: agentId }
  await prisma.agent.update({ where: agentWhere, data: { visibility: 'private', ownerUserId: s.outsiderId } })
  assert.ok(!(await facts()).includes(first.taskId))
  await prisma.agent.update({ where: agentWhere, data: { ownerUserId: s.editorId } })
  assert.ok((await facts()).includes(first.taskId))
  await prisma.agent.update({ where: agentWhere, data: { visibility: 'team', ownerUserId: null } })
  assert.doesNotMatch(hint, /Do not copy the ticket title/)
  for (const over of [{ requesterId: s.outsiderId }, { liveRequester: false }, { confined: true },
    { holds: (tool: string) => tool !== 'ticket_comment_list' }]) {
    assert.ok(!(await facts(over)).includes(first.taskId))
  }
  const where = { id: first.taskId }
  await prisma.task.update({ where, data: { assigneeAgentId: null, assigneeUserId: s.editorId } })
  assert.deepEqual(await ids(), [])
  await prisma.task.update({ where, data: { assigneeAgentId: agentId, assigneeUserId: null, archivedAt: new Date() } })
  assert.deepEqual(await ids(), [])
  await prisma.task.update({ where, data: { archivedAt: null } })
  await prisma.agentTicketWork.update({ where: { id: first.id }, data: { status: 'parked' } })
  assert.deepEqual(await ids(), [])
  await prisma.agentTicketWork.update({ where: { id: first.id }, data: { status: 'active', awaitingAnswerAt: null } })
  assert.deepEqual(await ids(), [])
  assert.ok(!(await facts()).includes(first.taskId))
  const ordered: string[] = []
  for (let minute = 6; minute > 0; minute--) ordered.unshift((await ask(minute)).taskId)
  assert.deepEqual(await ids(), ordered.slice(0, 5))
})

runDatabaseTest('a verified live criterion on Done never creates a checkbox follow-up', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  const scope = { organizationId: s.organizationId, projectId: s.projectId, agentId: s.agentId,
    viewer: { teamId: s.teamId, userId: s.editorId } }
  const counts = async () => (await readProjectAutonomousDrive(prisma, scope))?.followUp
  const forgejoRepository = 'https://forgejo.example.test/acme/release'
  const mergedSha = 'a'.repeat(40)
  await prisma.project.update({ where: { id: s.projectId }, data: {
    liveVerificationTarget: { url: 'https://staging.example.test', forgejoRepository },
  } })
  const ticket = await newTask(prisma, s)
  await prisma.task.update({ where: { id: ticket.id }, data: {
    assigneeAgentId: s.agentId, status: 'review',
    liveVerificationAuthority: { projectId: s.projectId, merge: {
      id: randomUUID(), recordedByUserId: s.editorId, recordedAt: new Date().toISOString(),
      mergedSha, pullRequestUrl: `${forgejoRepository}/pulls/12`,
    } },
  } })
  const criterion = { organizationId: s.organizationId, taskId: ticket.id }
  const live = await prisma.taskEval.create({ data: {
    ...criterion, sequence: 0, title: 'Deployed feature',
    liveVerification: { method: 'http_get', path: '/feature', expectedStatus: 200, expectedText: 'Feature' },
  } })
  assert.equal(await checkTicketLiveVerification(prisma, {
    taskId: ticket.id,
    transport: async () => new Response('Feature', { headers: { 'x-nessie-source-revision': mergedSha } }),
  }), 'verified')
  await prisma.task.update({ where: { id: ticket.id }, data: { status: 'done' } })
  assert.equal((await prisma.taskEval.findUniqueOrThrow({ where: { id: live.id } })).checkedAt, null)
  assert.deepEqual(await counts(), {
    reviewQuestionTaskIds: [], doneWithUncheckedEvals: 0, uncheckedEvalsOnDone: 0, inProgressWithoutWork: 0
  })
  await prisma.taskEval.create({ data: { ...criterion, sequence: 1, title: 'Ordinary check' } })
  assert.deepEqual(await counts(), {
    reviewQuestionTaskIds: [], doneWithUncheckedEvals: 1, uncheckedEvalsOnDone: 1, inProgressWithoutWork: 0
  })
})
