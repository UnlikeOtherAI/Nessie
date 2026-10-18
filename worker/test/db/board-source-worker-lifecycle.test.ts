import { seedLocalBoardSourceAuthority } from '../../../packages/team-admin/test/board-source-local-authority-fixture.js'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { PrismaClient } from '@prisma/client'
import {
  clearBoardSourceAdapters, registerBoardSourceAdapter,
  type BoardSourceAdapter, type NormalisedItem,
} from '@nessie/board-sources'
import { sealSecret } from '@nessie/runtime'
import { applyInboundItem, assignProjectTask } from '@nessie/team-admin'

import { processBoardSourceWebhook } from '../../src/control/board-source-webhook.js'
import { runDatabaseTest } from './support.js'
import { drainTicketJobs, seedTicketWork, SESSION, type TicketWorkSeed } from './ticket-work-fixture.js'

const SECRET = 'source-worker-test-encryption'
const initialItem: NormalisedItem = {
  externalId: 'issue-1', externalKey: 'ENG-1', url: 'https://linear.app/acme/issue/ENG-1',
  title: 'Source worker', description: null, stateId: 'todo', stateName: 'Todo',
  assignee: { externalUserId: 'provider-owner', displayName: 'Provider owner' },
  priority: null, dueDate: null, labels: [], fields: {}, archived: false,
  createdAt: '2026-09-01T00:00:00Z', updatedAt: '2026-09-02T00:00:00Z',
}

const seedSource = async (prisma: PrismaClient, s: TicketWorkSeed) => {
  const connection = await prisma.boardSourceConnection.create({ data: {
    organizationId: s.organizationId, ownerUserId: s.editorId, provider: 'linear',
    externalAccountId: randomUUID(), externalTenantId: randomUUID(),
    credential: { create: { accessTokenCiphertext: sealSecret(SECRET, 'synthetic-provider-token', 'board-source.credential') } },
  } })
  const source = await prisma.boardSource.create({ data: {
    organizationId: s.organizationId, projectId: s.projectId, boardId: s.boardId,
    provider: 'linear', connectionId: connection.id, container: { teamId: 'team-1' },
    containerKey: 'team-1', name: 'Source', createdByUserId: s.editorId,
    stateMapping: [{ externalStateId: 'todo', externalStateName: 'Todo', category: 'todo', isDefaultForCategory: true }],
  } })
  const ctx = {
    id: source.id, organizationId: s.organizationId, projectId: s.projectId, provider: 'linear',
    stateMapping: [{ externalStateId: 'todo', externalStateName: 'Todo', category: 'todo' as const, isDefaultForCategory: true }],
    fieldMappings: [], identityByExternalUserId: new Map([
      ['provider-owner', { userId: s.editorId, agentId: null }],
    ]),
  }
  const mirrored = await applyInboundItem(prisma, ctx, initialItem)
  assert.ok('taskId' in mirrored)
  const assigned = await assignProjectTask(prisma, {
    taskId: mirrored.taskId, organizationId: s.organizationId, actorContext: s.actorContext,
    assigneeAgentId: s.agentId, origin: SESSION,
  })
  assert.ok(!('error' in assigned))
  const sourceAuthority = await seedLocalBoardSourceAuthority(prisma, { connectionId: connection.id,
    projectId: s.projectId, userId: s.editorId, encryption: SECRET })
  return { ...sourceAuthority, sourceId: source.id, taskId: mirrored.taskId, ctx, connection }
}

const activeWork = async (prisma: PrismaClient, s: TicketWorkSeed, taskId: string) => {
  const thread = await prisma.thread.create({ data: { channelId: s.channelId } })
  return prisma.agentTicketWork.create({ data: {
    organizationId: s.organizationId, agentId: s.agentId, taskId, projectId: s.projectId,
    threadId: thread.id, triggerId: s.triggerId, startedByUserId: s.editorId, status: 'active',
  } })
}

for (const scenario of ['deleted', 'restored', 'failed_read', 'ordinary_absence'] as const) {
  runDatabaseTest(`verified webhook ${scenario} respects explicit removal and current existence`, async (t) => {
    const prisma = new PrismaClient()
    const s = await seedTicketWork(prisma)
    t.after(async () => { clearBoardSourceAdapters(); await s.cleanup(); await prisma.$disconnect() })
    const world = await seedSource(prisma, s)
    const work = await activeWork(prisma, s, world.taskId)
    const adapter = {
      provider: 'linear',
      auth: { apiKey: { form: { createUrl: 'https://example.test', createLabel: 'Test', fields: [] },
        verify: async () => { throw new Error('unused') } } },
      verifyWebhook: () => true,
      parseWebhook: () => ({
        deliveryId: 'test-remove', containerKey: 'team-1', externalIds: ['issue-1'],
        ...(scenario === 'ordinary_absence' ? {} : { removedItemExternalIds: ['issue-1'] }),
      }),
      fetchItems: async (_context: unknown, container: { teamId: string }, ids: string[]) => {
        assert.equal(container.teamId, 'team-1')
        assert.deepEqual(ids, ['issue-1'])
        if (scenario === 'failed_read') throw new Error('provider timeout')
        return scenario === 'restored' ? [initialItem] : []
      },
    } as unknown as BoardSourceAdapter
    clearBoardSourceAdapters()
    registerBoardSourceAdapter('linear', () => adapter)
    const call = () => processBoardSourceWebhook({
      prisma, encryptionSecret: SECRET, humanAuthority: world.humanAuthority,
        enqueueHealthAlert: async () => {}, publishBoardUpdated: async () => {},
    }, { sourceEpochs: { [world.sourceId]: world.authorityEpochId }, provider: 'linear', headers: {}, rawBody: '{}' })
    if (scenario === 'failed_read') await assert.rejects(call(), /provider timeout/)
    else await call()
    const current = await prisma.task.findUniqueOrThrow({
      where: { id: world.taskId }, include: { externalLink: true },
    })
    const currentWork = await prisma.agentTicketWork.findUniqueOrThrow({ where: { id: work.id } })
    if (scenario === 'deleted') {
      assert.ok(current.archivedAt)
      assert.equal(currentWork.status, 'cancelled')
      assert.equal(current.externalLink?.localAgentAssignment, false)
      const count = await prisma.taskEvent.count({ where: { taskId: world.taskId } })
      await call()
      assert.equal(await prisma.taskEvent.count({ where: { taskId: world.taskId } }), count)
    } else {
      assert.equal(current.archivedAt, null)
      assert.equal(currentWork.status, 'active')
      assert.equal(current.externalLink?.localAgentAssignment, true)
    }
  })
}

runDatabaseTest('a cleared local assignment cannot start from its delayed event even when legacy mapping restores same agent', async (t) => {
  const prisma = new PrismaClient()
  const s = await seedTicketWork(prisma)
  t.after(async () => { await s.cleanup(); await prisma.$disconnect() })
  await prisma.agentTrigger.update({ where: { id: s.triggerId }, data: { config: {
    boardId: s.boardId, onAssignment: true, pickup: null, endOn: [{ category: 'done' }],
    authorUserId: s.editorId, instructions: { general: 'Read this ticket.' },
  } } })
  const world = await seedSource(prisma, s)
  await prisma.boardSourceIdentityLink.create({ data: {
    organizationId: s.organizationId, provider: 'linear', externalTenantKey: JSON.stringify([world.connection.id, world.connection.externalTenantId]),
    externalUserId: 'provider-owner', agentId: s.agentId, matchedBy: 'manual',
  } })
  await assignProjectTask(prisma, {
    taskId: world.taskId, organizationId: s.organizationId, actorContext: s.actorContext, origin: SESSION,
  })
  assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: world.taskId } })).assigneeAgentId, s.agentId)
  await drainTicketJobs(prisma, s, new Set())
  assert.equal(await prisma.agentTicketWork.count({ where: { taskId: world.taskId } }), 0)
  assert.equal(await prisma.run.count({ where: { agentId: s.agentId } }), 0)
})
