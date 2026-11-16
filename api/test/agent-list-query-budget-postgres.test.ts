import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { Prisma, PrismaClient } from '@prisma/client'
import { findEntitledAgent, listAgentsForUser, listAgentsPage, type AgentEntitlementScope } from '@nessie/team-admin'

const dbTest = process.env.DATABASE_URL ? test : test.skip

/**
 * What one Agents read costs, counted in statements rather than milliseconds.
 *
 * Each agent's latest-message probe walks that agent's messages newest first
 * until it reaches a room the reader can see; for a member, most of a shared
 * agent's history is in rooms they are not in, so a list paid for every listed
 * agent's whole history to fill fields no list row draws. Lists read no
 * activity now; the one-agent record still does.
 */
dbTest('agent lists read no message or run history; the record still reads its activity', async (t) => {
  const statements: string[] = []
  const prisma = new PrismaClient({ log: [{ emit: 'event', level: 'query' }] })
  prisma.$on('query', (event) => { statements.push(event.query) })
  const organization = await prisma.organization.create({ data: { name: `query-budget-${randomUUID()}` } })
  const [ownerId, memberId] = [randomUUID(), randomUUID()]
  t.after(async () => {
    await prisma.agent.deleteMany({ where: { organizationId: organization.id } })
    await prisma.organization.delete({ where: { id: organization.id } })
    await prisma.user.deleteMany({ where: { id: { in: [ownerId, memberId] } } })
    await prisma.$disconnect()
  })
  await prisma.user.createMany({ data: [ownerId, memberId].map((id) => ({ id, displayName: id, email: `${id}@example.test` })) })
  await prisma.organizationMember.createMany({ data: [
    { organizationId: organization.id, userId: ownerId, role: 'owner' },
    { organizationId: organization.id, userId: memberId, role: 'member' },
  ] })
  const project = await prisma.project.create({ data: { organizationId: organization.id, name: 'Selected' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Selected' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const room = await prisma.channel.create({ data: { organizationId: organization.id, projectId: project.id,
    teamId: team.id, label: 'General', slug: 'general' } })
  const agents = await Promise.all(Array.from({ length: 12 }, (_, i) => prisma.agent.create({ data: {
    organizationId: organization.id, teamId: team.id, visibility: 'team', name: `Agent ${i}`,
    systemPrompt: 'Long instructions. '.repeat(200),
  } })))
  await prisma.agentBinding.createMany({ data: agents.map((agent) => ({ agentId: agent.id, channelId: room.id })) })
  const thread = await prisma.thread.create({ data: { channelId: room.id } })
  await prisma.$executeRaw(Prisma.sql`
    INSERT INTO messages (id, thread_id, role, content, agent_id, created_at)
    SELECT gen_random_uuid(), ${thread.id}::uuid, 'assistant'::"MessageRole", 'hello', a, now() - (n || ' minutes')::interval
    FROM unnest(${agents.map((agent) => agent.id)}::uuid[]) a, generate_series(1, 5) n`)

  const scope: AgentEntitlementScope = { organizationId: organization.id, teamId: team.id, userId: memberId,
    includeUnbound: false, includeSystemManaged: true }
  const counted = async <T,>(read: () => Promise<T>) => {
    statements.length = 0
    const value = await read()
    const history = statements.filter((sql) => /"messages"|"runs"/.test(sql))
    return { value, history, total: statements.filter((sql) => !/^(BEGIN|COMMIT)/.test(sql.trim())).length }
  }

  for (const tab of ['all', 'shared'] as const) {
    const page = await counted(() => listAgentsPage(prisma, scope, tab, { limit: 25 }))
    assert.equal(page.value.data.length, 12, tab)
    assert.deepEqual(page.history, [], `the ${tab} page reads no history`)
    assert.ok(page.total <= 7, `the ${tab} page is ${page.total} statements`)
    assert.ok(page.value.data.every((row) => !('systemPrompt' in row) || row.systemPrompt === undefined),
      `${tab} rows leave the instructions out`)
  }
  const catalogue = await counted(() => listAgentsForUser(prisma, memberId, organization.id, team.id, false, true,
    undefined, { activity: false, instructions: false }))
  assert.equal(catalogue.value.length, 12)
  assert.ok(catalogue.value.every((row) => row.systemPrompt === undefined && !row.speakingStyle),
    'the catalogue leaves the instructions to the record')
  assert.deepEqual(catalogue.history, [], 'the catalogue reads no history')
  assert.ok(catalogue.value.every((row) => row.lastActivityAt === row.updatedAt), 'no activity is claimed for a row')

  const record = await counted(() => findEntitledAgent(prisma, agents[3]!.id, scope))
  assert.ok(record.history.length > 0, 'the record still reads its activity')
  assert.notEqual(record.value?.lastActivityAt, record.value?.updatedAt, 'and reports it')
  assert.ok(record.value?.systemPrompt, 'with its instructions')
})
