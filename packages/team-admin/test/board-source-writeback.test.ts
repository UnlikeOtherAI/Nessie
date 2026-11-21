import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  type BoardSourceAdapter,
  type NormalisedItem,
  SourceRejectedError,
  itemFingerprint,
} from '@nessie/board-sources'

import type { HumanAuthorityAdmission } from '@nessie/runtime'
import { seedLocalBoardSourceAuthority } from './board-source-local-authority-fixture.js'

import { applyInboundItem, parseStateMapping } from '../src/board-source-apply.js'
import { externalTenantKeyFor } from '../src/board-source-identity.js'
import { createBoardSourceWriteBack } from '../src/board-source-writeback.js'
import { assignProjectTask, listBoards, moveProjectTaskToColumn, transitionProjectTask, updateProjectTask } from '../src/index.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip

const item = (over: Partial<NormalisedItem> = {}): NormalisedItem => ({
  externalId: 'issue-1',
  externalKey: 'ENG-1',
  url: 'https://linear.app/acme/issue/ENG-1',
  title: 'Ship it',
  description: null,
  stateId: 'state-todo',
  stateName: 'Todo',
  assignee: null,
  priority: null,
  dueDate: null,
  labels: [],
  fields: {},
  createdAt: '2026-09-01T00:00:00.000Z',
  updatedAt: '2026-09-02T00:00:00.000Z',
  archived: false,
  ...over,
})

/** A stand-in provider: records what it was asked, answers with an echo. */
const fakeAdapter = (behaviour: {
  onApply?: (change: Record<string, unknown>) => void
  refuseWith?: SourceRejectedError
  echo?: NormalisedItem
}): BoardSourceAdapter =>
  ({
    provider: 'linear',
    allowedHosts: ['api.linear.app'],
    oauth: {
      buildAuthorizeUrl: () => '',
      exchange: async () => {
        throw new Error('unused')
      },
      refresh: async (credential) => credential,
    },
    listContainers: async () => [],
    describeContainer: async () => ({ states: [], fields: [], members: [] }),
    fetchPage: async () => ({ items: [], checkpoint: { phase: 'incremental' }, hasMore: false }),
    fetchItems: async () => [],
    ensureWebhook: async () => null,
    verifyWebhook: () => true,
    parseWebhook: () => ({ deliveryId: '', containerKey: null, externalIds: [] }),
    applyChange: async (_ctx, _container, _item, change) => {
      behaviour.onApply?.(change as Record<string, unknown>)
      if (behaviour.refuseWith) throw behaviour.refuseWith
      return behaviour.echo ?? item({ stateId: 'state-done', stateName: 'Done' })
    },
  }) as unknown as BoardSourceAdapter

type Seed = {
  organizationId: string
  projectId: string
  sourceId: string
  humanAuthority: HumanAuthorityAdmission
  taskId: string
  userId: string
}

const seed = async (
  prisma: PrismaClient,
  writeMode: 'read_only' | 'read_write',
): Promise<Seed> => {
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { displayName: 'Writeback tester', email: `wb-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({ data: { name: `wb-${suffix}` } })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, userId: user.id },
  })
  const project = await prisma.project.create({
    data: { name: `project-${suffix}`, organizationId: organization.id },
  })
  const connection = await prisma.boardSourceConnection.create({
    data: {
      organizationId: organization.id,
      ownerUserId: user.id,
      provider: 'linear',
      externalAccountId: `acct-${suffix}`,
      externalTenantId: `org-${suffix}`,
    },
  })
  const { humanAuthority } = await seedLocalBoardSourceAuthority(prisma, {
    connectionId: connection.id, projectId: project.id, userId: user.id, encryption: 'test-secret',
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
      writeMode,
      createdByUserId: user.id,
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
    },
  })

  const applied = await applyInboundItem(
    prisma,
    {
      id: source.id,
      organizationId: organization.id,
      projectId: project.id,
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
    },
    item(),
  )

  return {
    organizationId: organization.id,
    projectId: project.id,
    sourceId: source.id,
    humanAuthority,
    taskId: applied.taskId as string,
    userId: user.id,
  }
}

const cleanup = async (prisma: PrismaClient, seeded: Seed): Promise<void> => {
  await prisma.organization.deleteMany({ where: { id: seeded.organizationId } })
  await prisma.user.deleteMany({ where: { id: seeded.userId } })
}

const doneColumn = async (prisma: PrismaClient, projectId: string, organizationId: string) => {
  const [board] = await listBoards(prisma, { id: projectId, organizationId })
  const column = board?.columns.find((entry) => entry.category === 'done')
  assert.ok(column)
  return column
}

runDatabaseTest('a read-only source refuses a stage-changing move, in words', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma, 'read_only')
  try {
    const column = await doneColumn(prisma, seeded.projectId, seeded.organizationId)
    const outcome = await moveProjectTaskToColumn(
      prisma,
      {
        taskId: seeded.taskId,
        organizationId: seeded.organizationId,
        columnId: column.id,
        actorId: seeded.userId,
      },
      createBoardSourceWriteBack({
        prisma,
        encryptionSecret: 'test-secret',
        humanAuthority: seeded.humanAuthority,
        resolveAdapter: () => fakeAdapter({}),
      }),
    )
    assert.ok('error' in outcome)
    assert.equal(outcome.error, 'SOURCE_READ_ONLY')
    assert.match((outcome as { detail: string }).detail, /read & write/)

    // Nothing local moved either: the board and the ticket still agree.
    const task = await prisma.task.findUniqueOrThrow({ where: { id: seeded.taskId } })
    assert.equal(task.status, 'inbox')
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a read-write move asks the provider and applies its echo', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma, 'read_write')
  try {
    const column = await doneColumn(prisma, seeded.projectId, seeded.organizationId)
    const asked: Record<string, unknown>[] = []
    const outcome = await moveProjectTaskToColumn(
      prisma,
      {
        taskId: seeded.taskId,
        organizationId: seeded.organizationId,
        columnId: column.id,
        actorId: seeded.userId,
      },
      createBoardSourceWriteBack({
        prisma,
        encryptionSecret: 'test-secret',
        humanAuthority: seeded.humanAuthority,
        resolveAdapter: () => fakeAdapter({ onApply: (change) => asked.push(change) }),
      }),
    )
    assert.ok(!('error' in outcome), JSON.stringify(outcome))

    // The state written is the one mapped as that category's default.
    assert.deepEqual(asked, [{ stateId: 'state-done' }])

    const task = await prisma.task.findUniqueOrThrow({ where: { id: seeded.taskId } })
    assert.equal(task.status, 'done')

    // The echo's fingerprint is stamped, which is what makes the webhook this
    // write triggers recognisable as our own.
    const link = await prisma.taskExternalLink.findUniqueOrThrow({
      where: { taskId: seeded.taskId },
    })
    assert.equal(
      link.outboundFingerprint,
      itemFingerprint(item({ stateId: 'state-done', stateName: 'Done' }), []),
    )
    assert.notEqual(link.lastOutboundAt, null)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a provider refusal is surfaced and nothing local changes', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma, 'read_write')
  try {
    const column = await doneColumn(prisma, seeded.projectId, seeded.organizationId)
    const outcome = await moveProjectTaskToColumn(
      prisma,
      {
        taskId: seeded.taskId,
        organizationId: seeded.organizationId,
        columnId: column.id,
        actorId: seeded.userId,
      },
      createBoardSourceWriteBack({
        prisma,
        encryptionSecret: 'test-secret',
        humanAuthority: seeded.humanAuthority,
        resolveAdapter: () =>
          fakeAdapter({
            refuseWith: new SourceRejectedError(
              'LINEAR_UPDATE_REFUSED',
              'ENG-1 has no transition to Done',
            ),
          }),
      }),
    )
    assert.ok('error' in outcome)
    assert.equal(outcome.error, 'SOURCE_REJECTED')
    assert.match((outcome as { detail: string }).detail, /no transition to Done/)

    const task = await prisma.task.findUniqueOrThrow({ where: { id: seeded.taskId } })
    assert.equal(task.status, 'inbox')
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a native task is untouched by the write-back path', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma, 'read_only')
  try {
    const native = await prisma.task.create({
      data: {
        organizationId: seeded.organizationId,
        projectId: seeded.projectId,
        status: 'inbox',
        title: 'A native task',
      },
    })
    const column = await doneColumn(prisma, seeded.projectId, seeded.organizationId)
    const outcome = await moveProjectTaskToColumn(
      prisma,
      {
        taskId: native.id,
        organizationId: seeded.organizationId,
        columnId: column.id,
        actorId: seeded.userId,
      },
      createBoardSourceWriteBack({
        prisma,
        encryptionSecret: 'test-secret',
        humanAuthority: seeded.humanAuthority,
        resolveAdapter: () => {
          throw new Error('a native task must never reach a provider')
        },
      }),
    )
    assert.ok(!('error' in outcome), JSON.stringify(outcome))
    const task = await prisma.task.findUniqueOrThrow({ where: { id: native.id } })
    assert.equal(task.status, 'done')
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('ticket content survives provider normalization and webhook redelivery', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma, 'read_write')
  try {
    const echo = item({ title: 'Provider title', description: 'Provider detail', dueDate: '2027-01-02', updatedAt: new Date().toISOString() })
    const writeBack = createBoardSourceWriteBack({ prisma, encryptionSecret: 'test-secret',
      humanAuthority: seeded.humanAuthority, resolveAdapter: () => fakeAdapter({ echo }) })
    const saved = await updateProjectTask(prisma, { taskId: seeded.taskId, organizationId: seeded.organizationId,
      fields: { title: 'Requested title', detail: 'Requested detail', dueDate: new Date('2027-01-01') }, actorId: seeded.userId }, writeBack)
    assert.ok(!('error' in saved))
    assert.equal(saved.title, echo.title)
    assert.equal(saved.detail, echo.description)
    assert.equal(saved.dueDate?.slice(0, 10), echo.dueDate)
    const source = await prisma.boardSource.findUniqueOrThrow({ where: { id: seeded.sourceId } })
    await applyInboundItem(prisma, { ...source, stateMapping: parseStateMapping(source.stateMapping),
      fieldMappings: [], identityByExternalUserId: new Map() }, echo)
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: seeded.taskId } })).title, echo.title)
    assert.equal(await prisma.taskEvent.count({ where: { taskId: seeded.taskId, eventType: 'detail_edited' } }), 1)
  } finally { await cleanup(prisma, seeded); await prisma.$disconnect() }
})

runDatabaseTest('direct ticket transitions honor provider read-only and the resulting state', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma, 'read_only')
  try {
    const writes: unknown[] = []
    let echo = item({ stateId: 'state-done', stateName: 'Done', updatedAt: new Date().toISOString() })
    const writer = createBoardSourceWriteBack({ prisma, encryptionSecret: 'test-secret',
      humanAuthority: seeded.humanAuthority, resolveAdapter: () => fakeAdapter({ onApply: change => writes.push(change), echo }) })
    const request = { taskId: seeded.taskId, organizationId: seeded.organizationId, actorId: seeded.userId }
    const blocked = await transitionProjectTask(prisma, { ...request, status: 'cancelled' }, writer)
    assert.equal('error' in blocked && blocked.error, 'SOURCE_READ_ONLY')
    assert.equal(writes.length, 0)
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: seeded.taskId } })).status, 'inbox')
    await prisma.boardSource.update({ where: { id: seeded.sourceId }, data: { writeMode: 'read_write' } })
    const accepted = await transitionProjectTask(prisma, { ...request, status: 'done' }, writer)
    assert.ok(!('error' in accepted))
    assert.equal(accepted.status, 'done')
    assert.deepEqual(writes, [{ stateId: 'state-done' }])
    const source = await prisma.boardSource.findUniqueOrThrow({ where: { id: seeded.sourceId } })
    await prisma.boardSource.update({ where: { id: source.id }, data: {
      stateMapping: [...parseStateMapping(source.stateMapping), { externalStateId: 'state-closed',
        externalStateName: 'Closed', category: 'archived', isDefaultForCategory: false }],
    } })
    for (const [requested, stateId, resultingStatus] of [
      ['inbox', 'state-todo', 'inbox'], ['cancelled', 'state-closed', 'cancelled'], ['inbox', 'state-todo', 'inbox'],
      ['done', 'state-todo', 'inbox'],
    ] as const) {
      echo = item({ stateId, updatedAt: new Date().toISOString() })
      const changed = await transitionProjectTask(prisma, { ...request, status: requested }, writer)
      assert.ok(!('error' in changed), JSON.stringify(changed))
      assert.equal(changed.status, resultingStatus)
    }
    assert.deepEqual(writes, ['state-done', 'state-todo', 'state-closed', 'state-todo', 'state-done']
      .map(stateId => ({ stateId })))

  } finally { await cleanup(prisma, seeded); await prisma.$disconnect() }
})

runDatabaseTest('assigning the confirmed provider owner replaces their local worker', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma, 'read_write')
  try {
    const source = await prisma.boardSource.findUniqueOrThrow({ where: { id: seeded.sourceId }, include: { connection: true } })
    const teamId = source.connection.selectedTeamId!
    const actor = { actor: { actorType: 'user' as const, actorId: seeded.userId, roles: ['member'] },
      tenant: { organizationId: seeded.organizationId, teamId }, actionContext: { requestId: 'return-to-owner' } }
    const agent = await prisma.agent.create({ data: { name: 'Helper', visibility: 'private',
      organizationId: seeded.organizationId, teamId, ownerUserId: seeded.userId } })
    const owner = { externalUserId: 'confirmed-owner', displayName: 'Owner' }
    await prisma.boardSourceIdentityLink.create({ data: { organizationId: seeded.organizationId,
      provider: 'linear', externalTenantKey: externalTenantKeyFor(source), matchedBy: 'manual', externalUserId: owner.externalUserId,
      userId: seeded.userId } })
    const echo = item({ assignee: owner, updatedAt: new Date().toISOString() })
    const writer = createBoardSourceWriteBack({ prisma, encryptionSecret: 'test-secret',
      humanAuthority: seeded.humanAuthority, resolveAdapter: () => fakeAdapter({ echo }) })
    const request = { taskId: seeded.taskId, organizationId: seeded.organizationId, actorContext: actor }
    assert.ok(!('error' in await assignProjectTask(prisma, { ...request, assigneeAgentId: agent.id }, writer)))
    const assigned = await assignProjectTask(prisma, { ...request, assigneeUserId: seeded.userId }, writer)
    assert.ok(!('error' in assigned), JSON.stringify(assigned))
    assert.equal(assigned.assigneeAgentId, null)
    assert.equal(assigned.assigneeUserId, seeded.userId)
    assert.equal((await prisma.taskExternalLink.findUniqueOrThrow({where: {taskId: seeded.taskId}})).localAgentAssignment, false)
  } finally { await cleanup(prisma, seeded); await prisma.$disconnect() }
})
