import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'

import { PrismaClient } from '@prisma/client'
import { PROJECT_BRIEF_TITLE, PROJECT_KICKOFF_SKILL_SLUG } from '@nessie/team-admin'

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
    channel: { organizationId: s.organizationId, owningTeamId: s.teamId, projectId: s.projectId, systemChannelType: null, teamId: s.teamId },
  } as unknown as RunContext
  const turn = { confined: false, holds: () => true, liveRequester: true }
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
})
