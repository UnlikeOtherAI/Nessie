import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import { PrismaClient } from '@prisma/client'
import { type NormalisedItem } from '@nessie/board-sources'

import { applyInboundItem, type BoardSourceApplyContext } from '../src/board-source-apply.js'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { assignProjectTask } from '../src/project-task-assignment.js'
import { removeInboundItems } from '../src/board-source-remove.js'
import { reprojectIdentityLinks } from '../src/board-source-identity.js'

const runDatabaseTest = (name: string, run: (context: TestContext) => Promise<void>) =>
  (process.env.DATABASE_URL ? test : test.skip)(name, async (context) => {
    // The full package suite shares a process. UOA fixtures configure hosted
    // identity at import time; these fixtures deliberately model a local install.
    const uoa = { config: process.env.UOA_CONFIG_URL, domain: process.env.UOA_DOMAIN }
    delete process.env.UOA_CONFIG_URL
    delete process.env.UOA_DOMAIN
    try {
      await run(context)
    } finally {
      if (uoa.config !== undefined) process.env.UOA_CONFIG_URL = uoa.config
      if (uoa.domain !== undefined) process.env.UOA_DOMAIN = uoa.domain
    }
  })

const item = (over: Partial<NormalisedItem> = {}): NormalisedItem => ({
  externalId: 'linear-issue-1',
  externalKey: 'ENG-1',
  url: 'https://linear.app/acme/issue/ENG-1',
  title: 'Ship the mirror',
  description: 'From upstream',
  stateId: 'state-todo',
  stateName: 'Todo',
  assignee: null,
  priority: 'high',
  dueDate: null,
  labels: [],
  fields: {},
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-02T00:00:00.000Z',
  archived: false,
  ...over,
})

type Seed = {
  organizationId: string
  projectId: string
  sourceId: string
  connectionId: string
  userId: string
  teamId: string
  agentId: string
  tenantKey: string
}

const seed = async (prisma: PrismaClient): Promise<Seed> => {
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { displayName: 'Source tester', email: `source-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({ data: { name: `sources-${suffix}` } })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, userId: user.id },
  })
  const project = await prisma.project.create({
    data: { name: `project-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({ data: { name: 'Workers', projectId: project.id } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'owner' } })
  const agent = await prisma.agent.create({ data: {
    name: 'Private CTO', organizationId: organization.id, teamId: team.id,
    visibility: 'private', ownerUserId: user.id,
  } })
  const connection = await prisma.boardSourceConnection.create({
    data: {
      organizationId: organization.id,
      ownerUserId: user.id,
      provider: 'linear',
      externalAccountId: `acct-${suffix}`,
      externalTenantId: `org-${suffix}`,
    },
  })
  const source = await prisma.boardSource.create({
    data: {
      projectId: project.id,
      organizationId: organization.id,
      connectionId: connection.id,
      provider: 'linear',
      name: 'Engineering',
      container: { teamId: 'team-1' },
      containerKey: 'team-1',
      createdByUserId: user.id,
    },
  })
  return {
    organizationId: organization.id,
    projectId: project.id,
    sourceId: source.id,
    connectionId: connection.id,
    userId: user.id, teamId: team.id, agentId: agent.id, tenantKey: connection.externalTenantId,
  }
}

const context = (seeded: Seed, over: Partial<BoardSourceApplyContext> = {}): BoardSourceApplyContext => ({
  id: seeded.sourceId,
  organizationId: seeded.organizationId,
  projectId: seeded.projectId,
  provider: 'linear',
  stateMapping: [
    {
      externalStateId: 'state-todo',
      externalStateName: 'Todo',
      category: 'todo',
      isDefaultForCategory: true,
    },
    {
      externalStateId: 'state-done',
      externalStateName: 'Done',
      category: 'done',
      isDefaultForCategory: true,
    },
  ],
  fieldMappings: [],
  identityByExternalUserId: new Map(),
  ...over,
})

const cleanup = async (prisma: PrismaClient, seeded: Seed): Promise<void> => {
  await prisma.organization.deleteMany({ where: { id: seeded.organizationId } })
  await prisma.user.deleteMany({ where: { id: seeded.userId } })
}


const actor = (s: Seed, userId = s.userId, teamId = s.teamId): AuthorizedActionContext => ({
  actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
  actionContext: { requestId: randomUUID(), purpose: 'test' },
  tenant: { organizationId: s.organizationId, teamId },
} as AuthorizedActionContext)

const providerOwner = { externalUserId: 'provider-person', displayName: 'Provider owner' }
const mirror = async (prisma: PrismaClient, s: Seed) => {
  await prisma.boardSourceIdentityLink.create({ data: {
    organizationId: s.organizationId, provider: 'linear', externalTenantKey: s.tenantKey,
    externalUserId: providerOwner.externalUserId, userId: s.userId, matchedBy: 'manual',
  } })
  const ctx = context(s, { identityByExternalUserId: new Map([
    [providerOwner.externalUserId, { userId: s.userId, agentId: null }],
  ]) })
  const result = await applyInboundItem(prisma, ctx, item({ assignee: providerOwner }))
  assert.ok('taskId' in result)
  return { ctx, taskId: result.taskId }
}

const assignWorker = (prisma: PrismaClient, s: Seed, taskId: string) => assignProjectTask(prisma, {
  taskId, organizationId: s.organizationId, actorContext: actor(s),
  assigneeAgentId: s.agentId, origin: { kind: 'session' },
}, { apply: async () => { assert.fail('Local worker assignment must not write upstream') } })

const startWork = async (prisma: PrismaClient, s: Seed, taskId: string) => {
  const channel = await prisma.channel.create({ data: {
    organizationId: s.organizationId, projectId: s.projectId, teamId: s.teamId,
    label: 'Work', slug: randomUUID(),
  } })
  const thread = await prisma.thread.create({ data: { channelId: channel.id } })
  const trigger = await prisma.agentTrigger.create({ data: {
    agentId: s.agentId, type: 'manual', targetThreadId: thread.id, targetChannelId: channel.id,
  } })
  return prisma.agentTicketWork.create({ data: {
    agentId: s.agentId, taskId, organizationId: s.organizationId, projectId: s.projectId,
    threadId: thread.id, triggerId: trigger.id, startedByUserId: s.userId, status: 'active',
  } })
}

runDatabaseTest('private worker stays local through polling, item edits and identity reprojection', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))
  const { ctx, taskId } = await mirror(prisma, s)
  assert.ok(!('error' in await assignWorker(prisma, s, taskId)))
  const work = await startWork(prisma, s, taskId)
  const events = await prisma.taskEvent.count({ where: { taskId } })
  assert.ok(!('error' in await assignWorker(prisma, s, taskId)))
  assert.equal(await prisma.taskEvent.count({ where: { taskId } }), events)
  assert.equal((await applyInboundItem(prisma, ctx, item({ assignee: providerOwner }))).applied, 'unchanged')
  await applyInboundItem(prisma, ctx, item({ assignee: providerOwner, title: 'New upstream title' }))
  await reprojectIdentityLinks(prisma, {
    organizationId: s.organizationId, provider: 'linear', externalTenantKey: s.tenantKey,
  }, [{ ...providerOwner, email: null, userId: s.userId, agentId: null }])
  const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId }, include: { externalLink: true } })
  assert.equal(task.assigneeAgentId, s.agentId)
  assert.equal(task.assigneeUserId, null)
  assert.equal(task.externalLink?.remoteAssigneeExternalId, providerOwner.externalUserId)
  assert.equal(task.externalLink?.localAgentAssignment, true)
  assert.equal((await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).status, 'active')
  const identity = await prisma.boardSourceIdentityLink.findFirstOrThrow({
    where: { organizationId: s.organizationId },
  })
  assert.equal(identity.userId, s.userId)
  assert.equal(identity.agentId, null)
})

for (const change of ['handoff', 'unassigned', 'archive'] as const) {
  runDatabaseTest(`provider ${change} ends local work atomically`, async (t) => {
    const prisma = new PrismaClient()
    const s = await seed(prisma)
    t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))
    const { ctx, taskId } = await mirror(prisma, s)
    assert.ok(!('error' in await assignWorker(prisma, s, taskId)))
    const work = await startWork(prisma, s, taskId)
    await applyInboundItem(prisma, ctx, item({
      assignee: change === 'unassigned' ? null : change === 'handoff'
        ? { externalUserId: 'new-person', displayName: 'New person' } : providerOwner,
      archived: change === 'archive',
    }))
    const ended = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    assert.equal(ended.status, 'cancelled')
    assert.equal(ended.endedReason, 'left_flow')
    const link = await prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId } })
    assert.equal(link.localAgentAssignment, false)
    const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId } })
    assert.equal(task.assigneeAgentId, null)
    if (change === 'archive') assert.ok(task.archivedAt)
  })
}

runDatabaseTest('clearing local work restores provider owner without writeback or identity changes', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))
  const { taskId } = await mirror(prisma, s)
  assert.ok(!('error' in await assignWorker(prisma, s, taskId)))
  const work = await startWork(prisma, s, taskId)
  const result = await assignProjectTask(prisma, {
    taskId, organizationId: s.organizationId, actorContext: actor(s), origin: { kind: 'session' },
  }, { apply: async () => { assert.fail('Clearing local work must not clear provider owner') } })
  assert.ok(!('error' in result))
  assert.equal(result.assigneeUserId, s.userId)
  assert.equal(result.assigneeAgentId, null)
  assert.equal((await prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId } })).localAgentAssignment, false)
  assert.equal((await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).status, 'cancelled')
})

runDatabaseTest('private assignment fails closed for another owner, selected team, and revoked agent', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  const other = await prisma.user.create({ data: { displayName: 'Org owner', email: `${randomUUID()}@example.test` } })
  t.after(async () => {
    await cleanup(prisma, s)
    await prisma.user.delete({ where: { id: other.id } })
    await prisma.$disconnect()
  })
  await prisma.organizationMember.create({ data: { organizationId: s.organizationId, userId: other.id, role: 'owner' } })
  await prisma.teamMember.create({ data: { teamId: s.teamId, userId: other.id } })
  const { taskId } = await mirror(prisma, s)
  for (const ctx of [actor(s, other.id), actor(s, s.userId, randomUUID())]) {
    const result = await assignProjectTask(prisma, {
      taskId, organizationId: s.organizationId, actorContext: ctx, assigneeAgentId: s.agentId,
    })
    assert.deepEqual(result, { error: ctx.tenant.teamId === s.teamId ? 'ASSIGNEE_AGENT_NOT_FOUND' : 'NOT_FOUND' })
  }
  await prisma.agent.update({ where: { id: s.agentId }, data: { deletedAt: new Date() } })
  assert.deepEqual(await assignWorker(prisma, s, taskId), { error: 'ASSIGNEE_AGENT_NOT_FOUND' })
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).assigneeUserId, s.userId)
  assert.equal((await prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId } })).localAgentAssignment, false)
})

for (const change of ['archive', 'project', 'team'] as const) {
  runDatabaseTest(`assignment refuses a ${change} change after its preflight read`, async (t) => {
    const prisma = new PrismaClient()
    const s = await seed(prisma)
    t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))
    const { taskId } = await mirror(prisma, s)
    const eventCount = await prisma.taskEvent.count({ where: { taskId } })
    let changed = false
    const racing = prisma.$extends({ query: { task: { async findFirst({ args, query }) {
      const result = await query(args)
      if (!changed && args.where?.id === taskId) {
        changed = true
        if (change === 'archive') await prisma.task.update({ where: { id: taskId }, data: { archivedAt: new Date() } })
        else if (change === 'team') {
          const team = await prisma.team.create({ data: { name: 'Other team', projectId: s.projectId } })
          await prisma.project.update({ where: { id: s.projectId }, data: { teamId: team.id } })
        }
        else {
          const project = await prisma.project.create({ data: {
            organizationId: s.organizationId, teamId: s.teamId, name: 'Moved project',
          } })
          await prisma.task.update({ where: { id: taskId }, data: { projectId: project.id } })
        }
      }
      return result
    } } } })
    assert.deepEqual(await assignWorker(racing as unknown as PrismaClient, s, taskId), { error: 'NOT_FOUND' })
    assert.equal(changed, true)
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).assigneeAgentId, null)
    assert.equal((await prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId } })).localAgentAssignment, false)
    assert.equal(await prisma.taskEvent.count({ where: { taskId } }), eventCount)
  })
}

runDatabaseTest('clearing local work does not restore a deleted provider-mapped agent', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))
  const { taskId } = await mirror(prisma, s)
  assert.ok(!('error' in await assignWorker(prisma, s, taskId)))
  const work = await startWork(prisma, s, taskId)
  await prisma.boardSourceIdentityLink.updateMany({ where: { organizationId: s.organizationId }, data: {
    userId: null, agentId: s.agentId,
  } })
  await prisma.agent.update({ where: { id: s.agentId }, data: { deletedAt: new Date() } })
  const result = await assignProjectTask(prisma, {
    taskId, organizationId: s.organizationId, actorContext: actor(s), origin: { kind: 'session' },
  })
  assert.ok(!('error' in result))
  assert.equal(result.assigneeAgentId, null)
  assert.equal(result.assigneeUserId, null)
  assert.equal((await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).status, 'cancelled')
})

runDatabaseTest('assignment failure rolls back local marker, event and work teardown', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))
  const { taskId } = await mirror(prisma, s)
  const eventCount = await prisma.taskEvent.count({ where: { taskId } })
  await assert.rejects(assignProjectTask(prisma, {
    taskId, organizationId: s.organizationId, actorContext: actor(s),
    assigneeAgentId: s.agentId, origin: { kind: 'session' },
    assignmentAttention: async () => { throw new Error('attention failed') },
  }), /attention failed/)
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).assigneeUserId, s.userId)
  assert.equal((await prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId } })).localAgentAssignment, false)
  assert.equal(await prisma.taskEvent.count({ where: { taskId } }), eventCount)
  assert.ok(!('error' in await assignWorker(prisma, s, taskId)))
  const work = await startWork(prisma, s, taskId)
  const refused = await assignProjectTask(prisma, {
    taskId, organizationId: s.organizationId, actorContext: actor(s), assigneeUserId: s.userId,
  }, { apply: async () => ({ error: 'SOURCE_READ_ONLY', provider: 'linear', detail: 'Read-only source' }) })
  assert.deepEqual(refused, { error: 'SOURCE_READ_ONLY', provider: 'linear', detail: 'Read-only source' })
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).assigneeAgentId, s.agentId)
  assert.equal((await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).status, 'active')
})

runDatabaseTest('explicit source removal is scoped and idempotently archives ticket and cancels work', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))
  const { taskId } = await mirror(prisma, s)
  assert.ok(!('error' in await assignWorker(prisma, s, taskId)))
  const work = await startWork(prisma, s, taskId)
  const source = { id: s.sourceId, organizationId: s.organizationId,
    projectId: s.projectId, connectionId: s.connectionId }
  assert.equal((await removeInboundItems(prisma, { ...source, organizationId: randomUUID() }, ['linear-issue-1'])).size, 0)
  assert.equal((await removeInboundItems(prisma, source, ['not-this-ticket'])).size, 0)
  assert.equal((await removeInboundItems(prisma, source, ['linear-issue-1'])).size, 1)
  const events = await prisma.taskEvent.count({ where: { taskId } })
  assert.equal((await removeInboundItems(prisma, source, ['linear-issue-1'])).size, 0)
  assert.equal(await prisma.taskEvent.count({ where: { taskId } }), events)
  const task = await prisma.task.findUniqueOrThrow({ where: { id: taskId }, include: { externalLink: true } })
  assert.equal(task.status, 'cancelled')
  assert.ok(task.archivedAt)
  assert.ok(task.externalLink?.remoteDeletedAt)
  assert.equal(task.externalLink?.remoteAssigneeExternalId, providerOwner.externalUserId)
  assert.equal(task.externalLink?.localAgentAssignment, false)
  const ended = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
  assert.equal(ended.status, 'cancelled')
  assert.equal(ended.endedReason, 'left_flow')
})

runDatabaseTest('a provider handoff revokes local work even when its new state is unmapped', async (t) => {
  const prisma = new PrismaClient()
  const s = await seed(prisma)
  t.after(() => cleanup(prisma, s).then(() => prisma.$disconnect()))
  const { taskId, ctx } = await mirror(prisma, s)
  assert.ok(!('error' in await assignWorker(prisma, s, taskId)))
  const work = await startWork(prisma, s, taskId)
  const outcome = await applyInboundItem(prisma, ctx, item({
    stateId: 'unknown-state', assignee: { externalUserId: 'next-owner', displayName: 'Next owner' },
  }))
  assert.equal(outcome.applied, 'unmapped_state')
  assert.equal((await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })).status, 'cancelled')
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: taskId } })).assigneeAgentId, null)
  assert.equal((await prisma.taskExternalLink.findUniqueOrThrow({ where: { taskId } })).localAgentAssignment, false)
})
