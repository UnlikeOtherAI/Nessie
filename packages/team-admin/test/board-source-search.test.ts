import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test from 'node:test'

import { PrismaClient } from '@prisma/client'
import {
  type BoardSourceAdapter,
  type NormalisedItem,
  type RemoteItemQuery,
  SourceAuthError,
  clearBoardSourceAdapters,
  registerBoardSourceAdapter,
} from '@nessie/board-sources'
import { sealSecret, createUoaHumanAdmission, captureHumanAuthorityReference,
  type HumanAuthorityAdmission } from '@nessie/runtime'
import { AuthorizedActionContextSchema } from '@nessie/schemas'

import { applyInboundItem, type BoardSourceApplyContext } from '../src/board-source-apply.js'
import { searchRemoteTickets } from '../src/board-source-search.js'

const runDatabaseTest = process.env.DATABASE_URL ? test : test.skip
const SECRET = 'test-secret'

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

/** A stand-in provider that records what it was asked and answers with items. */
const fakeAdapter = (behaviour: {
  provider?: 'linear' | 'github'
  items?: NormalisedItem[]
  throws?: Error
  seen?: { container: Record<string, unknown>; query: RemoteItemQuery }[]
}): BoardSourceAdapter =>
  ({
    provider: behaviour.provider ?? 'linear',
    allowedHosts: [behaviour.provider === 'github' ? 'api.github.com' : 'api.linear.app'],
    auth: {
      oauth: {
        buildAuthorizeUrl: () => '',
        exchange: async () => {
          throw new Error('unused')
        },
        refresh: async (credential: unknown) => credential,
      },
    },
    listContainers: async () => [],
    describeContainer: async () => ({ states: [], fields: [], members: [] }),
    fetchPage: async () => ({ items: [], checkpoint: { phase: 'incremental' }, hasMore: false }),
    fetchItems: async () => [],
    searchItems: async (
      _ctx: unknown,
      container: Record<string, unknown>,
      query: RemoteItemQuery,
    ) => {
      behaviour.seen?.push({ container, query })
      if (behaviour.throws) throw behaviour.throws
      return behaviour.items ?? []
    },
    ensureWebhook: async () => null,
    verifyWebhook: () => ({ ok: false as const, reason: 'unused' }),
  }) as unknown as BoardSourceAdapter

type Seed = {
  humanAuthority: HumanAuthorityAdmission
  organizationId: string
  projectId: string
  sourceId: string
  userId: string
}

const seed = async (
  prisma: PrismaClient,
  options: { healthState?: 'active' | 'paused'; provider?: 'linear' | 'github' } = {},
): Promise<Seed> => {
  const provider = options.provider ?? 'linear'
  const suffix = randomUUID()
  const user = await prisma.user.create({
    data: { displayName: 'Remote tester', email: `remote-${suffix}@example.test` },
  })
  const organization = await prisma.organization.create({ data: { name: `remote-${suffix}` } })
  await prisma.organizationMember.create({
    data: { organizationId: organization.id, userId: user.id },
  })
  const project = await prisma.project.create({
    data: { name: `project-${suffix}`, organizationId: organization.id },
  })
  const team = await prisma.team.create({ data: { projectId: project.id, name: 'Local project team' } })
  await prisma.project.update({ where: { id: project.id }, data: { teamId: team.id } })
  await prisma.teamMember.create({ data: { teamId: team.id, userId: user.id, role: 'member' } })
  await prisma.projectMember.create({ data: { projectId: project.id, userId: user.id, role: 'owner' } })
  const connection = await prisma.boardSourceConnection.create({
    data: {
      organizationId: organization.id,
      ownerUserId: user.id, selectedTeamId: team.id,
      provider,
      externalAccountId: `acct-${suffix}`,
      externalTenantId: `org-${suffix}`,
      credential: { create: { accessTokenCiphertext: sealSecret(SECRET, 'token', 'board-source.credential') } },
    },
  })
  const authorizer = AuthorizedActionContextSchema.parse({ actor: { actorType: 'user', actorId: user.id },
    tenant: { organizationId: organization.id, teamId: team.id }, actionContext: { requestId: randomUUID() } })
  const epoch = await prisma.boardSourceAuthorityEpoch.create({ data: { connectionId: connection.id,
    organizationId: organization.id, teamId: team.id, ownerUserId: user.id,
    authorizerOrigin: captureHumanAuthorityReference(authorizer), keyVersion: 'legacy',
    accessTokenCiphertext: sealSecret(SECRET, 'token', 'board-source.credential') } })
  await prisma.boardSourceConnection.update({ where: { id: connection.id },
    data: { currentAuthorityEpochId: epoch.id } })
  const source = await prisma.boardSource.create({
    data: {
      projectId: project.id,
      organizationId: organization.id,
      connectionId: connection.id,
      provider,
      name: 'Engineering',
      container: provider === 'github' ? { kind: 'repository', owner: 'fixture', repo: 'client' } : { teamId: 'team-1' },
      containerKey: provider === 'github' ? 'repo:fixture/client' : 'team-1',
      createdByUserId: user.id,
      ...(options.healthState ? { healthState: options.healthState } : {}),
    },
  })
  return {
    humanAuthority: createUoaHumanAdmission(prisma, { settings: null, uoaConfigured: false }),
    organizationId: organization.id,
    projectId: project.id,
    sourceId: source.id,
    userId: user.id,
  }
}

const cleanup = async (prisma: PrismaClient, seeded: Seed): Promise<void> => {
  clearBoardSourceAdapters()
  await prisma.organization.deleteMany({ where: { id: seeded.organizationId } })
  await prisma.user.deleteMany({ where: { id: seeded.userId } })
}

runDatabaseTest('a provider result says whether Nessie already mirrors it', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    const mirrored = item({ externalId: 'issue-mirrored', externalKey: 'ENG-1' })
    const notMirrored = item({ externalId: 'issue-new', externalKey: 'ENG-2', title: 'Newer' })
    await applyInboundItem(
      prisma,
      {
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
        ],
        fieldMappings: [],
        identityByExternalUserId: new Map(),
      } satisfies BoardSourceApplyContext,
      mirrored,
    )
    registerBoardSourceAdapter('linear', () => fakeAdapter({ items: [mirrored, notMirrored] }))

    const outcome = await searchRemoteTickets(prisma, {
      organizationId: seeded.organizationId,
      projectIds: [seeded.projectId],
      text: 'ship',
      humanAuthority: seeded.humanAuthority, encryptionSecret: SECRET,
    })

    const byKey = new Map(outcome.matches.map((match) => [match.externalKey, match]))
    assert.equal(typeof byKey.get('ENG-1')?.taskId, 'string')
    // The one Nessie has never seen is exactly what this tool exists to find,
    // and saying so is what stops an assistant trying to move it.
    assert.equal(byKey.get('ENG-2')?.taskId, null)
    assert.deepEqual(outcome.unavailable, [])
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('the search is bounded to the container the source attached', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  const seen: { container: Record<string, unknown>; query: RemoteItemQuery }[] = []
  try {
    registerBoardSourceAdapter('linear', () => fakeAdapter({ items: [], seen }))
    await searchRemoteTickets(prisma, {
      organizationId: seeded.organizationId,
      projectIds: [seeded.projectId],
      text: 'ship',
      limit: 5,
      humanAuthority: seeded.humanAuthority, encryptionSecret: SECRET,
    })
    // A credential is lent for one container; a search that ranged wider would
    // read a team the project never attached.
    assert.deepEqual(seen, [{ container: { teamId: 'team-1' }, query: { text: 'ship', limit: 5 } }])
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a source that cannot be asked is reported, not silently dropped', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  try {
    registerBoardSourceAdapter('linear', () =>
      fakeAdapter({ throws: new SourceAuthError('linear', 'nope') }),
    )
    const outcome = await searchRemoteTickets(prisma, {
      organizationId: seeded.organizationId,
      projectIds: [seeded.projectId],
      text: 'ship',
      humanAuthority: seeded.humanAuthority, encryptionSecret: SECRET,
    })
    assert.deepEqual(outcome.matches, [])
    assert.equal(outcome.unavailable.length, 1)
    assert.equal(outcome.unavailable[0]?.sourceName, 'Engineering')
    assert.match(outcome.unavailable[0]?.reason ?? '', /rejected the credential/)
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('a paused source is not woken by a search', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma, { healthState: 'paused' })
  const seen: { container: Record<string, unknown>; query: RemoteItemQuery }[] = []
  try {
    registerBoardSourceAdapter('linear', () => fakeAdapter({ items: [item()], seen }))
    const outcome = await searchRemoteTickets(prisma, {
      organizationId: seeded.organizationId,
      projectIds: [seeded.projectId],
      text: 'ship',
      humanAuthority: seeded.humanAuthority, encryptionSecret: SECRET,
    })
    // Paused means a person stopped it; a search must not reach past that.
    assert.deepEqual(seen, [])
    assert.deepEqual(outcome.matches, [])
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('no projects and no text both answer without dialling out', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma)
  const seen: { container: Record<string, unknown>; query: RemoteItemQuery }[] = []
  try {
    registerBoardSourceAdapter('linear', () => fakeAdapter({ items: [item()], seen }))
    assert.deepEqual(
      await searchRemoteTickets(prisma, {
        organizationId: seeded.organizationId,
        projectIds: [],
        text: 'ship',
        humanAuthority: seeded.humanAuthority, encryptionSecret: SECRET,
      }),
      { matches: [], unavailable: [] },
    )
    assert.deepEqual(
      await searchRemoteTickets(prisma, {
        organizationId: seeded.organizationId,
        projectIds: [seeded.projectId],
        text: '   ',
        humanAuthority: seeded.humanAuthority, encryptionSecret: SECRET,
      }),
      { matches: [], unavailable: [] },
    )
    assert.deepEqual(seen, [])
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})

runDatabaseTest('github search backfills missing importedRepositoryId once for original active imports only', async () => {
  const prisma = new PrismaClient()
  const seeded = await seed(prisma, { provider: 'github' })
  try {
    const applyCtx: BoardSourceApplyContext = {
      id: seeded.sourceId,
      organizationId: seeded.organizationId,
      projectId: seeded.projectId,
      provider: 'github',
      stateMapping: [
        { externalStateId: 'open', externalStateName: 'Open', category: 'todo', isDefaultForCategory: true },
      ],
      fieldMappings: [],
      identityByExternalUserId: new Map(),
    }
    const recoverable = item({
      externalId: 'gh-1',
      externalKey: '#1',
      url: 'https://github.com/fixture/client/issues/1',
      stateId: 'open',
      stateName: 'Open',
    })
    const foreignOrigin = item({
      externalId: 'gh-2',
      externalKey: '#2',
      url: 'https://github.com/fixture/client/issues/2',
      stateId: 'open',
      stateName: 'Open',
    })
    const archivedItem = item({
      externalId: 'gh-3',
      externalKey: '#3',
      url: 'https://github.com/fixture/client/issues/3',
      stateId: 'open',
      stateName: 'Open',
    })
    const r1 = await applyInboundItem(prisma, applyCtx, recoverable)
    const r2 = await applyInboundItem(prisma, applyCtx, foreignOrigin)
    const r3 = await applyInboundItem(prisma, applyCtx, archivedItem)
    assert.ok('taskId' in r1 && 'taskId' in r2 && 'taskId' in r3)
    await prisma.task.update({ where: { id: r2.taskId }, data: { importedSourceId: randomUUID() } })
    const archivedBoard = await prisma.board.create({
      data: { organizationId: seeded.organizationId, projectId: seeded.projectId, name: 'Archived', position: 0 },
    })
    await prisma.task.update({ where: { id: r3.taskId }, data: { boardId: archivedBoard.id } })
    await prisma.board.update({ where: { id: archivedBoard.id }, data: { archivedAt: new Date() } })

    registerBoardSourceAdapter('github', () => fakeAdapter({
      provider: 'github',
      items: [
        { ...recoverable, repositoryId: '424242' },
        { ...foreignOrigin, repositoryId: '424242' },
        { ...archivedItem, repositoryId: '424242' },
      ],
    }))
    const first = await searchRemoteTickets(prisma, {
      organizationId: seeded.organizationId,
      projectIds: [seeded.projectId],
      text: 'ship',
      humanAuthority: seeded.humanAuthority,
      encryptionSecret: SECRET,
    })
    assert.equal(first.matches.length, 3)
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: r1.taskId } })).importedRepositoryId, '424242')
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: r2.taskId } })).importedRepositoryId, null)
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: r3.taskId } })).importedRepositoryId, null)

    registerBoardSourceAdapter('github', () => fakeAdapter({
      provider: 'github',
      items: [{ ...recoverable, repositoryId: '999999' }],
    }))
    await searchRemoteTickets(prisma, {
      organizationId: seeded.organizationId,
      projectIds: [seeded.projectId],
      text: 'ship',
      humanAuthority: seeded.humanAuthority,
      encryptionSecret: SECRET,
    })
    assert.equal((await prisma.task.findUniqueOrThrow({ where: { id: r1.taskId } })).importedRepositoryId, '424242')
  } finally {
    await cleanup(prisma, seeded)
    await prisma.$disconnect()
  }
})
