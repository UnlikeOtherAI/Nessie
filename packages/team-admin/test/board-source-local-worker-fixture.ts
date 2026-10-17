import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { type TestContext } from 'node:test'

import type { BoardSourceWriteMode, PrismaClient } from '@prisma/client'
import { type NormalisedItem } from '@nessie/board-sources'
import type { AuthorizedActionContext } from '@nessie/schemas'

import { applyInboundItem, type BoardSourceApplyContext } from '../src/board-source-apply.js'
import { createLocalPrincipals } from './local-principal-fixture.js'

export const runDatabaseTest = (name: string, run: (context: TestContext) => Promise<void>) =>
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

export const item = (over: Partial<NormalisedItem> = {}): NormalisedItem => ({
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

export type Seed = {
  organizationId: string
  projectId: string
  sourceId: string
  connectionId: string
  userId: string
  teamId: string
  agentId: string
  tenantKey: string
}

export const seed = async (prisma: PrismaClient, writeMode: BoardSourceWriteMode = 'read_only'): Promise<Seed> => {
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { displayName: 'Source tester', email: `source-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({ data: { name: `sources-${suffix}` } })
  await createLocalPrincipals(prisma, organization.id, [user.id])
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
      writeMode,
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

export const context = (seeded: Seed, over: Partial<BoardSourceApplyContext> = {}): BoardSourceApplyContext => ({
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

export const cleanup = async (prisma: PrismaClient, seeded: Seed): Promise<void> => {
  await prisma.organization.deleteMany({ where: { id: seeded.organizationId } })
  await prisma.user.deleteMany({ where: { id: seeded.userId } })
}


export const actor = (s: Seed, userId = s.userId, teamId = s.teamId): AuthorizedActionContext => ({
  actor: { actorId: userId, actorType: 'user', roles: ['owner'] },
  actionContext: { requestId: randomUUID(), purpose: 'test' },
  tenant: { organizationId: s.organizationId, teamId },
} as AuthorizedActionContext)

export const providerOwner = { externalUserId: 'provider-person', displayName: 'Provider owner' }
export const mirror = async (prisma: PrismaClient, s: Seed, assignee: NormalisedItem['assignee'] = providerOwner) => {
  await prisma.boardSourceIdentityLink.create({ data: {
    organizationId: s.organizationId, provider: 'linear', externalTenantKey: s.tenantKey,
    externalUserId: providerOwner.externalUserId, userId: s.userId, matchedBy: 'manual',
  } })
  const ctx = context(s, { identityByExternalUserId: new Map([
    [providerOwner.externalUserId, { userId: s.userId, agentId: null }],
  ]) })
  const result = await applyInboundItem(prisma, ctx, item({ assignee }))
  assert.ok('taskId' in result)
  return { ctx, taskId: result.taskId }
}

export const startWork = async (prisma: PrismaClient, s: Seed, taskId: string) => {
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
