import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import { loadAgentActivity } from '../src/agent-activity.js'

const databaseTest = process.env.DATABASE_URL ? test : test.skip

databaseTest('one-agent activity limits SQL reads and never enumerates the reader channel directory', { timeout: 60_000 }, async t => {
  const prisma = new PrismaClient({ log: [{ level: 'query', emit: 'event' }] })
  const organizationId = randomUUID(), userId = randomUUID(), agentId = randomUUID()
  const queries: string[] = []
  let boundaryRead: (() => void) | undefined
  prisma.$on('query', event => {
    if (event.query.includes('fast_e_query_boundary')) boundaryRead?.()
    else queries.push(event.query)
  })
  const drainQueries = async () => {
    const drained = new Promise<void>(resolve => { boundaryRead = resolve })
    await prisma.$queryRaw`SELECT 1 AS "fast_e_query_boundary"`
    await drained
    boundaryRead = undefined
  }
  t.after(async () => {
    await prisma.organization.deleteMany({ where: { id: organizationId } })
    await prisma.user.deleteMany({ where: { id: userId } })
    await prisma.$disconnect()
  })
  await prisma.organization.create({ data: { id: organizationId, name: `activity-${organizationId}` } })
  await prisma.user.create({ data: { id: userId, email: `${userId}@example.test`, displayName: 'Reader' } })
  await prisma.organizationMember.create({ data: { organizationId, userId, role: 'member' } })
  const project = await prisma.project.create({ data: { organizationId, name: 'Activity fixture' } })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Activity team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  const channelIds = Array.from({ length: 100 }, () => randomUUID())
  await prisma.channel.createMany({ data: channelIds.map((id, index) => ({
    id, organizationId, projectId: project.id, teamId: team.id, label: `Public ${index}`,
    slug: `public-${id}`, type: 'standard' as const, visibility: 'public' as const,
  })) })
  const privateChannel = await prisma.channel.create({ data: {
    organizationId, projectId: project.id, teamId: team.id, label: 'Private',
    slug: `private-${organizationId}`, type: 'standard', visibility: 'private',
  } })
  const publicThread = await prisma.thread.create({ data: { channelId: channelIds[0]! } })
  const privateThread = await prisma.thread.create({ data: { channelId: privateChannel.id } })
  await prisma.agent.create({ data: { id: agentId, organizationId, projectId: project.id,
    teamId: team.id, ownerUserId: userId, name: 'Activity agent' } })
  const visibleAt = new Date('2026-01-01T12:00:00Z')
  const privateAt = new Date('2026-01-01T13:00:00Z')
  await prisma.message.createMany({ data: Array.from({ length: 200 }, (_, index) => ({
    agentId, threadId: publicThread.id, role: 'assistant' as const, content: 'Fixture message',
    createdAt: new Date(visibleAt.getTime() - (199 - index) * 1000),
  })) })
  await prisma.message.create({ data: { agentId, threadId: privateThread.id, role: 'assistant',
    content: 'Private fixture message', createdAt: privateAt } })
  const run = await prisma.run.create({ data: { agentId, threadId: publicThread.id,
    status: 'running', createdAt: visibleAt } })
  await prisma.run.create({ data: { agentId, threadId: privateThread.id,
    status: 'running', createdAt: privateAt } })
  await prisma.toolCall.create({ data: { agentId, runId: run.id, toolName: 'visible-tool',
    inputSummary: 'Fixture', startedAt: visibleAt } })
  let channelRows = 0
  const measured = prisma.$extends({ query: { channel: {
    async findMany({ args, query }) {
      const rows = await query(args)
      channelRows += rows.length
      return rows
    },
  } } }) as unknown as PrismaClient
  await drainQueries()
  queries.length = 0
  const activity = await loadAgentActivity(measured, [agentId], {
    organizationId, teamId: team.id, userId, includeUnbound: false,
  })
  await drainQueries()
  assert.equal(channelRows, 0, 'the page must not materialise the accessible channel directory')
  assert.ok(queries.length > 0 && queries.length <= 3, 'activity uses at most three SQL probes')
  assert.ok(queries.every(query => query.includes('LIMIT')), 'every probe limits rows in SQL')
  assert.equal(activity.get(agentId)?.messages?.[0]?.createdAt.toISOString(), visibleAt.toISOString())
  assert.equal(activity.get(agentId)?.runs?.[0]?.id, run.id, 'a newer private run stays undisclosed')
  assert.equal(activity.get(agentId)?.runs?.[0]?.toolCalls?.[0]?.toolName, 'visible-tool')
})
