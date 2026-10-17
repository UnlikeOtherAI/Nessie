import assert from 'node:assert/strict'
import test from 'node:test'
import type { PrismaClient } from '@prisma/client'
import { createNativeKnowledgeProvider, KnowledgeConflictError, KnowledgeSpaceMemberAuthorityError } from '../src/index.js'
import { agentA, agentB, deploymentPageTransaction, foreignAgent, now, organizationId,
  projectId, spaceId, spaceRow, type QueryArgs } from './provider-fixture.js'

test('native listSpaces paginates backwards with the readable count and an executable boundary', async () => {
  const listCalls: QueryArgs[] = []
  const countCalls: QueryArgs[] = []
  const prisma = {
    knowledgeSpace: {
      count: async (args: QueryArgs) => {
        countCalls.push(args)
        return 3
      },
      findMany: async (args: QueryArgs) => {
        listCalls.push(args)
        return [spaceRow()]
      },
    },
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  const viewer = {
    bypass: true,
    team: null, baseEntitled: true, organizationRole: null, uoaMembershipVerified: false,
    projectIds: new Set<string>(),
    userId: 'user-1',
    visibleAgentIds: new Set<string>(),
  }
  const result = await provider.listSpaces({
    cursor: '2026-06-01T00:00:00.000Z|space-boundary',
    direction: 'backward',
    limit: 10,
    organizationId,
    viewer,
  })

  assert.equal(result.meta.total, 3)
  assert.equal(result.meta.cursor, `${now.toISOString()}|${spaceId}`)
  assert.equal(result.meta.hasMore, true)
  assert.equal(result.meta.previousCursor, null)
  assert.deepEqual(listCalls[0]?.orderBy, [{ updatedAt: 'asc' }, { id: 'asc' }])
  const cursorWhere = (listCalls[0]?.where?.['AND'] as Array<Record<string, unknown>>).at(-1)
  assert.deepEqual(cursorWhere, {
    OR: [
      { updatedAt: { gt: new Date('2026-06-01T00:00:00.000Z') } },
      { updatedAt: new Date('2026-06-01T00:00:00.000Z'), id: { gt: 'space-boundary' } },
    ],
  })
  const countFilters = countCalls[0]?.where?.['AND'] as Array<Record<string, unknown>>
  assert.deepEqual(countFilters, [
    { organizationId, deletedAt: null },
    {
      OR: [
        { userId: null },
        { userId: { not: 'user-1' } },
      ],
    },
  ])
})

test('native listSpaces includes a caller\'s own personal space only when explicitly asked', async () => {
  const listCalls: QueryArgs[] = []
  const prisma = {
    knowledgeSpace: {
      count: async () => 1,
      findMany: async (args: QueryArgs) => {
        listCalls.push(args)
        return [spaceRow()]
      },
    },
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  await provider.listSpaces({
    includePersonal: true,
    organizationId,
    viewer: {
      bypass: true,
      team: null, baseEntitled: true, organizationRole: null, uoaMembershipVerified: false,
      projectIds: new Set<string>(),
      userId: 'user-1',
      visibleAgentIds: new Set<string>(),
    },
  })

  assert.deepEqual(listCalls[0]?.where?.['AND'], [
    { organizationId, deletedAt: null },
  ])
})

test('native listSpaces keeps personal spaces discoverable to an agent viewer', async () => {
  const listCalls: QueryArgs[] = []
  const prisma = {
    knowledgeSpace: {
      count: async () => 1,
      findMany: async (args: QueryArgs) => {
        listCalls.push(args)
        return [spaceRow()]
      },
    },
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  await provider.listSpaces({
    organizationId,
    viewer: {
      bypass: true,
      team: null, baseEntitled: true, organizationRole: null, uoaMembershipVerified: false,
      projectIds: new Set<string>(),
      userId: null,
      visibleAgentIds: new Set<string>(),
    },
  })

  assert.deepEqual(listCalls[0]?.where?.['AND'], [
    { organizationId, deletedAt: null },
  ])
})

test('native createSpace rejects unknown/foreign agent ids in memberAgentIds', async () => {
  const tx = {
    project: { findFirst: async () => ({ id: projectId }) },
    agent: {
      findMany: async () => [{ id: agentA }],
    },
    knowledgeSpace: { create: async () => spaceRow() },
  }
  const prisma = ({
    ...tx,
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(tx),
  } as unknown as PrismaClient)
  const provider = createNativeKnowledgeProvider(prisma)

  await assert.rejects(
    provider.createSpace({
      name: 'Engineering',
      organizationId,
      projectId,
      createdBy: 'user-1',
      memberAgentIds: [agentA, foreignAgent],
    }),
    (error) =>
      error instanceof KnowledgeConflictError && error.message.includes(foreignAgent),
  )
})

test('native createSpace writes agent member rows (agentId set, userId null) after validating org membership', async () => {
  const createCalls: Array<Record<string, unknown>> = []
  const tx = {
    project: { findFirst: async () => ({ id: projectId }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findMany: async () => [{ userId: 'user-1' }] },
    agent: {
      findMany: async () => [{ id: agentA }, { id: agentB }],
    },
    knowledgeSpace: {
      create: async (args: { data: Record<string, unknown> }) => {
        createCalls.push(args.data)
        return spaceRow([
          { userId: 'user-1', agentId: null },
          { userId: null, agentId: agentA },
          { userId: null, agentId: agentB },
        ])
      },
    },
  }
  const prisma = ({
    ...tx,
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(tx),
  } as unknown as PrismaClient)
  const provider = createNativeKnowledgeProvider(prisma)

  const created = await provider.createSpace({
    name: 'Engineering',
    organizationId,
    projectId,
    createdBy: 'user-1',
    memberUserIds: ['user-1'],
    memberAgentIds: [agentA, agentB],
  })

  assert.deepEqual(created.memberAgentIds.sort(), [agentA, agentB].sort())
  assert.deepEqual(created.memberUserIds, ['user-1'])
  const membersCreate = createCalls[0]?.['members'] as { create: Array<Record<string, unknown>> }
  assert.deepEqual(
    membersCreate.create.map((m) => ('agentId' in m ? m['agentId'] : null)),
    [null, agentA, agentB],
  )
})

test('native createSpace rejects a project outside the active organization', async () => {
  const tx = {
    project: { findFirst: async () => null },
    knowledgeSpace: {
      create: async () => {
        throw new Error('must not create a space in a foreign project')
      },
    },
  }
  const prisma = ({
    ...tx,
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(tx),
  } as unknown as PrismaClient)
  const provider = createNativeKnowledgeProvider(prisma)

  await assert.rejects(
    provider.createSpace({
      name: 'Engineering',
      organizationId,
      projectId,
      createdBy: 'user-1',
    }),
    (error) =>
      error instanceof KnowledgeConflictError
      && error.message === 'Knowledge space project does not belong to this organization',
  )
})

test('native createSpace rejects user grants outside the active organization', async () => {
  const foreignUser = '00000000-0000-4000-8000-000000000104'
  const tx = {
    project: { findFirst: async () => ({ id: projectId }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findMany: async () => [] },
    knowledgeSpace: {
      create: async () => {
        throw new Error('must not create a space with a foreign user grant')
      },
    },
  }
  const prisma = ({
    ...tx,
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(tx),
  } as unknown as PrismaClient)
  const provider = createNativeKnowledgeProvider(prisma)

  await assert.rejects(
    provider.createSpace({
      name: 'Engineering',
      organizationId,
      projectId,
      createdBy: 'user-1',
      memberUserIds: [foreignUser],
    }),
    (error) => error instanceof KnowledgeConflictError && error.message.includes(foreignUser),
  )
})

test('native createSpace requires a prepared exact-team validator for bound human grants', async () => {
  const teamId = '00000000-0000-4000-8000-000000000106'
  let created = false
  const tx = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-1' }) },
    project: { findFirst: async () => ({ id: projectId, teamId }) },
    knowledgeSpace: { create: async () => { created = true; return spaceRow() } },
  }
  const prisma = ({
    ...tx,
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(tx),
  } as unknown as PrismaClient)
  const provider = createNativeKnowledgeProvider(prisma)

  await assert.rejects(provider.createSpace({
    name: 'Engineering', organizationId, projectId, createdBy: 'user-1', memberUserIds: ['person-1'],
  }), (error) => error instanceof KnowledgeSpaceMemberAuthorityError && error.code === 'required')
  assert.equal(created, false)
})

test('native createSpace consumes the exact-team member validator inside the write transaction', async () => {
  const teamId = '00000000-0000-4000-8000-000000000107'
  const userId = '00000000-0000-4000-8000-000000000108'
  const events: string[] = []
  const tx = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-1' }) },
    project: { findFirst: async () => ({ id: projectId, teamId }) },
    knowledgeSpace: { create: async () => {
      events.push('write')
      return spaceRow([{ userId, agentId: null }])
    } },
  }
  const prisma = ({
    ...tx,
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(tx),
  } as unknown as PrismaClient)
  const provider = createNativeKnowledgeProvider(prisma)
  const created = await provider.createSpace({
    name: 'Engineering', organizationId, projectId, createdBy: 'actor-1', memberUserIds: [userId],
  }, Object.freeze({ validateInTransaction: async (client, input) => {
    assert.equal(client, tx)
    assert.deepEqual(input, { organizationId, teamId, memberUserIds: [userId] })
    events.push('validated')
  } }))

  assert.deepEqual(events, ['validated', 'write'])
  assert.deepEqual(created.memberUserIds, [userId])
})

test('native createSpace refuses the local membership path when UOA deployment is configured', async () => {
  const prior = process.env['UOA_DOMAIN']
  process.env['UOA_DOMAIN'] = 'auth.example'
  try {
    const tx = {
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      project: { findFirst: async () => ({ id: projectId, teamId: null }) },
      organizationMember: { findMany: async () => [{ userId: 'person-1' }] },
      knowledgeSpace: { create: async () => { throw new Error('must fail closed before writing') } },
    }
    const prisma = ({
      ...tx,
      $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(tx),
    } as unknown as PrismaClient)
    const provider = createNativeKnowledgeProvider(prisma)
    await assert.rejects(provider.createSpace({
      name: 'Engineering', organizationId, projectId, createdBy: 'actor-1', memberUserIds: ['person-1'],
    }), (error) => error instanceof KnowledgeSpaceMemberAuthorityError && error.code === 'required')
  } finally {
    if (prior === undefined) delete process.env['UOA_DOMAIN']
    else process.env['UOA_DOMAIN'] = prior
  }
})

test('native updateSpace replaces agent members without touching user members when only memberAgentIds is provided', async () => {
  const deleteCalls: Array<Record<string, unknown>> = []
  const createCalls: Array<Record<string, unknown>> = []
  const tx = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    knowledgeSpace: {
      // A members-only patch must not touch space scalars at all.
      update: async () => {
        throw new Error('scalar update must not run for a members-only patch')
      },
      findFirst: async () => spaceRow([
        { userId: 'user-1', agentId: null },
        { userId: null, agentId: agentB },
      ]),
    },
    knowledgeSpaceMember: {
      deleteMany: async (args: Record<string, unknown>) => {
        deleteCalls.push(args)
        return { count: 0 }
      },
      createMany: async (args: { data: Array<Record<string, unknown>> }) => {
        createCalls.push(...args.data)
        return { count: args.data.length }
      },
    },
    agent: { findMany: async () => [{ id: agentB }] },
  }
  const prisma = {
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(deploymentPageTransaction(tx)),
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  const updated = await provider.updateSpace(organizationId, spaceId, { memberAgentIds: [agentB] })

  assert.deepEqual(updated?.memberAgentIds, [agentB])
  // Only the agent-member rows were touched; user membership was never deleted.
  assert.equal(deleteCalls.length, 1)
  const deletedWhere = deleteCalls[0]?.['where'] as Record<string, unknown> | undefined
  const agentFilter = deletedWhere?.['agentId'] as Record<string, unknown> | undefined
  assert.equal(agentFilter?.['not'], null)
  assert.deepEqual(createCalls, [{ spaceId, agentId: agentB, organizationId }])
})

test('native updateSpace rejects unknown agent ids before touching membership rows', async () => {
  const tx = {
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    knowledgeSpace: { findFirst: async () => ({ id: spaceId }) },
    knowledgeSpaceMember: {
      deleteMany: async () => {
        throw new Error('must not be called when validation fails')
      },
    },
    agent: { findMany: async () => [] },
  }
  const prisma = {
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(deploymentPageTransaction(tx)),
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  await assert.rejects(
    provider.updateSpace(organizationId, spaceId, { memberAgentIds: [foreignAgent] }),
    (error) => error instanceof KnowledgeConflictError,
  )
})

test('native updateSpace rejects foreign users before replacing existing grants', async () => {
  const foreignUser = '00000000-0000-4000-8000-000000000105'
  const tx = {
    knowledgeSpace: { findFirst: async () => ({ id: spaceId, projectId, teamId: null }) },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    project: { findFirst: async () => ({ id: projectId, teamId: null }) },
    organizationMember: { findMany: async () => [] },
    knowledgeSpaceMember: {
      deleteMany: async () => {
        throw new Error('must not replace grants before validation')
      },
    },
  }
  const prisma = {
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(deploymentPageTransaction(tx)),
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  await assert.rejects(
    provider.updateSpace(organizationId, spaceId, { memberUserIds: [foreignUser] }),
    (error) => error instanceof KnowledgeConflictError && error.message.includes(foreignUser),
  )
})

test('native updateSpace refuses a bound roster change before deleting existing grants without its validator', async () => {
  let deleteStarted = false
  const tx = {
    organization: { findUnique: async () => ({ externalOrgId: 'uoa-org-1' }) },
    knowledgeSpace: { findFirst: async () => ({ id: spaceId, projectId, teamId: 'team-a' }) },
    knowledgeSpaceMember: { deleteMany: async () => { deleteStarted = true } },
  }
  const prisma = {
    $transaction: async <T>(callback: (client: typeof tx) => Promise<T>) => callback(tx),
  } as unknown as PrismaClient
  const provider = createNativeKnowledgeProvider(prisma)

  await assert.rejects(provider.updateSpace(organizationId, spaceId, { memberUserIds: ['person-1'] }),
    (error) => error instanceof KnowledgeSpaceMemberAuthorityError && error.code === 'required')
  assert.equal(deleteStarted, false)
})
