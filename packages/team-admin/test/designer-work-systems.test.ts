import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'
import { PrismaClient } from '@prisma/client'
import {
  clearBoardSourceAdapters,
  registerBoardSourceAdapter,
  type BoardSourceAdapter,
} from '@nessie/board-sources'

import {
  inspectBoardSourceProviderCapabilities,
  inspectDesignerWorkSystems,
  type DesignerWorkSystemsViewer,
} from '../src/designer-work-systems.js'
import { readExistingBoards } from '../src/board-structure.js'
import { seedTaskActivity, type TaskActivitySeed } from './task-activity-db-fixture.js'

const dbTest = process.env.DATABASE_URL ? test : test.skip
const viewer = (seed: TaskActivitySeed): DesignerWorkSystemsViewer => ({
  userId: seed.memberId,
  organizationId: seed.organizationId,
  teamId: seed.teamId,
  isOrganizationAdmin: false,
  uoaIdentity: undefined,
})

test('adapter readiness comes from registrations, and reads never invoke provider methods', () => {
  clearBoardSourceAdapters()
  const unexpected = async (): Promise<never> => { throw new Error('Discovery called a provider') }
  const adapter: BoardSourceAdapter = {
    provider: 'linear',
    allowedHosts: [],
    auth: {
      apiKey: { form: { createUrl: 'https://example.test', createLabel: 'Key', fields: [] }, verify: unexpected },
    },
    incrementalPollingIntervalMs: 300_000,
    listContainers: unexpected,
    describeContainer: unexpected,
    fetchPage: unexpected,
    fetchItems: unexpected,
    searchItems: unexpected,
    ensureWebhook: unexpected,
    verifyWebhook: () => { throw new Error('Discovery verified a webhook') },
    parseWebhook: () => { throw new Error('Discovery parsed a webhook') },
    applyChange: unexpected,
  }
  registerBoardSourceAdapter('linear', () => adapter)
  try {
    const capabilities = inspectBoardSourceProviderCapabilities()
    assert.deepEqual(capabilities.find((row) => row.provider === 'linear'), {
      provider: 'linear', registered: true, authMethods: ['api_key'],
      supportsImport: true, supportsWriteback: true, supportsLiveSearch: true,
      supportsCommentWriteback: false, pollingIntervalMinutes: 5, webhookDelivery: 'unverified',
    })
    assert.equal(capabilities.find((row) => row.provider === 'jira')?.registered, false)
    assert.equal(capabilities.find((row) => row.provider === 'jira')?.supportsWriteback, false)
  } finally {
    clearBoardSourceAdapters()
  }
})

dbTest('discovery does not create missing boards or read boards from another organisation', async () => {
  const prisma = new PrismaClient()
  const seed = await seedTaskActivity(prisma)
  try {
    const empty = await prisma.project.create({ data: {
      name: 'No configured boards', organizationId: seed.organizationId, teamId: seed.teamId,
      members: { create: { userId: seed.memberId, role: 'member' } },
    } })
    const result = await inspectDesignerWorkSystems(prisma, viewer(seed), { projectId: empty.id })
    assert.deepEqual(result.projects[0]?.boards, [])
    assert.equal(await prisma.board.count({ where: { projectId: empty.id } }), 0)
    assert.deepEqual(await readExistingBoards(prisma, {
      id: seed.projectId, organizationId: randomUUID(),
    }), [])
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

dbTest('inventory uses entitlement, exposes only safe own account facts, and never credentials', async () => {
  const prisma = new PrismaClient()
  const seed = await seedTaskActivity(prisma)
  try {
    await prisma.project.update({ where: { id: seed.otherProjectId }, data: { visibility: 'protected' } })
    const publicProject = await prisma.project.create({ data: {
      name: 'Public accessible work', organizationId: seed.organizationId, teamId: seed.teamId, visibility: 'public',
    } })
    const source = await prisma.boardSource.findUniqueOrThrow({ where: { id: seed.sourceId } })
    await prisma.boardSource.update({ where: { id: source.id }, data: {
      container: { secret: 'CONTAINER-SECRET-CANARY' },
      healthDetail: 'HEALTH-DETAIL-CANARY',
      webhookExternalId: 'WEBHOOK-REGISTRATION-CANARY',
    } })
    await prisma.boardSourceConnection.update({ where: { id: source.connectionId }, data: {
      selectedTeamId: seed.teamId,
      grantedScopes: ['SCOPE-CANARY'], externalAccountId: 'ACCOUNT-ID-CANARY',
    } })
    const otherConnection = await prisma.boardSourceConnection.create({ data: {
      organizationId: seed.organizationId, ownerUserId: seed.secondMemberId,
      provider: 'jira', externalAccountId: 'OTHER-ACCOUNT-CANARY',
    } })
    const result = await inspectDesignerWorkSystems(prisma, viewer(seed))
    assert.deepEqual(new Set(result.projects.map((row) => row.id)), new Set([seed.projectId, publicProject.id]))
    assert.equal(result.ownConnections.length, 1)
    assert.equal(result.ownConnections[0]?.id, source.connectionId)
    assert.ok(!result.ownConnections.some((row) => row.id === otherConnection.id))
    const inspectedSource = result.projects.find((row) => row.id === seed.projectId)?.sources
      .find((row) => row.id === seed.sourceId)
    assert.equal(inspectedSource?.writeMode, 'read_only')
    assert.equal(inspectedSource?.webhookConfigured, true)
    const serialized = JSON.stringify(result)
    for (const canary of ['CONTAINER-SECRET', 'HEALTH-DETAIL', 'WEBHOOK-REGISTRATION', 'SCOPE-', 'ACCOUNT-ID']) {
      assert.ok(!serialized.includes(canary), canary)
    }
    await assert.rejects(inspectDesignerWorkSystems(prisma, viewer(seed), {
      projectId: seed.otherProjectId,
    }), /not found or not accessible/)
    await assert.rejects(inspectDesignerWorkSystems(prisma, viewer(seed), {
      projectId: randomUUID(),
    }), /not found or not accessible/)
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

dbTest('ticket counts preserve board ownership, archives, private runs and producing-run disclosure', async () => {
  const prisma = new PrismaClient()
  const seed = await seedTaskActivity(prisma)
  try {
    const team = await prisma.team.findFirstOrThrow({ where: { projectId: seed.projectId } })
    const privateChannel = await prisma.channel.create({ data: {
      label: 'Private producing room', slug: `private-${randomUUID()}`, organizationId: seed.organizationId,
      projectId: seed.projectId, teamId: team.id, visibility: 'private',
      members: { create: { userId: seed.secondMemberId } },
    } })
    const publicChannel = await prisma.channel.create({ data: {
      label: 'Public producing room', slug: `public-${randomUUID()}`, organizationId: seed.organizationId,
      projectId: seed.projectId, teamId: team.id, visibility: 'public',
    } })
    const runs = []
    for (const channel of [privateChannel, publicChannel]) {
      const thread = await prisma.thread.create({ data: { channelId: channel.id } })
      runs.push(await prisma.run.create({ data: {
        agentId: seed.agentId, threadId: thread.id, status: 'completed',
      } }))
    }
    await prisma.runBasisScope.create({ data: {
      runId: runs[1]!.id, organizationId: seed.organizationId,
      scopeType: 'user', scopeId: seed.secondMemberId,
    } })
    await prisma.task.createMany({ data: [
      { boardId: null, runId: runs[0]!.id },
      { boardId: null, runId: runs[1]!.id },
      { boardId: seed.devBoard.id, runId: null },
      { boardId: null, runId: null, archivedAt: new Date() },
    ].map((row) => ({ ...row, organizationId: seed.organizationId, projectId: seed.projectId })) })
    const result = await inspectDesignerWorkSystems(prisma, viewer(seed), { projectId: seed.projectId })
    const boards = result.projects[0]!.boards
    assert.equal(boards.find((row) => row.id === seed.board.id)?.unarchivedTicketCount, 2)
    assert.equal(boards.find((row) => row.id === seed.devBoard.id)?.unarchivedTicketCount, 1)
    assert.ok(boards.every((row) => !row.ticketCountLimited))
    // A subsequent inspection must ask the live predicate again.
    await prisma.channelMember.create({ data: { channelId: privateChannel.id, userId: seed.memberId } })
    const afterGrant = await inspectDesignerWorkSystems(prisma, viewer(seed), { projectId: seed.projectId })
    assert.equal(afterGrant.projects[0]!.boards.find((row) => row.id === seed.board.id)?.unarchivedTicketCount, 3)
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

dbTest('bounded discovery reports omitted projects and boards, and a named project bypasses only pagination', async () => {
  const prisma = new PrismaClient()
  const seed = await seedTaskActivity(prisma)
  try {
    await prisma.project.createMany({ data: Array.from({ length: 11 }, (_, index) => ({
      name: `Public project ${index}`, organizationId: seed.organizationId, teamId: seed.teamId,
      visibility: 'public' as const,
    })) })
    await prisma.board.createMany({ data: Array.from({ length: 7 }, (_, index) => ({
      name: `Additional board ${index}`, organizationId: seed.organizationId,
      projectId: seed.projectId, position: index + 2,
    })) })
    const result = await inspectDesignerWorkSystems(prisma, viewer(seed))
    assert.equal(result.projects.length, 10)
    assert.equal(result.projectsTruncated, true)
    const selected = await inspectDesignerWorkSystems(prisma, viewer(seed), { projectId: seed.projectId })
    assert.equal(selected.projectsTruncated, false)
    assert.equal(selected.projects[0]?.boards.length, 6)
    assert.equal(selected.projects[0]?.boardsTruncated, true)
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})

dbTest('large run-derived ticket counts explicitly remain lower bounds', async () => {
  const prisma = new PrismaClient()
  const seed = await seedTaskActivity(prisma)
  try {
    const team = await prisma.team.findFirstOrThrow({ where: { projectId: seed.projectId } })
    const channel = await prisma.channel.create({ data: {
      label: 'Public ticket producer', slug: `producer-${randomUUID()}`, organizationId: seed.organizationId,
      projectId: seed.projectId, teamId: team.id, visibility: 'public',
    } })
    const thread = await prisma.thread.create({ data: { channelId: channel.id } })
    const runIds = Array.from({ length: 101 }, () => randomUUID())
    await prisma.run.createMany({ data: runIds.map((id) => ({
      id, agentId: seed.agentId, threadId: thread.id, status: 'completed' as const,
    })) })
    await prisma.task.createMany({ data: runIds.map((runId) => ({
      runId, organizationId: seed.organizationId, projectId: seed.projectId, boardId: seed.devBoard.id,
    })) })
    const result = await inspectDesignerWorkSystems(prisma, viewer(seed), { projectId: seed.projectId })
    const board = result.projects[0]!.boards.find((row) => row.id === seed.devBoard.id)
    assert.equal(board?.unarchivedTicketCount, 100)
    assert.equal(board?.ticketCountLimited, true)
  } finally {
    await seed.cleanup()
    await prisma.$disconnect()
  }
})
