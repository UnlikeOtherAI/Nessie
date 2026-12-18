import assert from 'node:assert/strict'
import test from 'node:test'

import type { PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import Fastify from 'fastify'

import { registerAgentRoutes } from '../src/routes/agents.js'

const organizationId = '00000000-0000-4000-8000-000000000001'
const projectId = '00000000-0000-4000-8000-000000000003'
const teamId = '00000000-0000-4000-8000-000000000004'
const userId = '00000000-0000-4000-8000-000000000005'
const avatarAttachmentId = '00000000-0000-4000-8000-000000000030'

const makeCreatedAgent = (data: Record<string, unknown>) => ({
  agentKind: 'shared' as const,
  avatarAttachmentId: null,
  bindings: [] as Array<{ channelId: string }>,
  createdAt: new Date('2026-01-01T00:00:00.000Z'),
  delegationMode: 'none' as const,
  id: '00000000-0000-4000-8000-000000000010',
  messages: [] as Array<{ createdAt: Date }>,
  model: 'gpt-5',
  name: 'Researcher',
  organizationId,
  parentAgentId: null,
  projectId,
  provider: 'openai',
  role: 'assistant',
  runs: [],
  status: 'idle' as const,
  surfacePolicy: 'shared' as const,
  systemManaged: false,
  systemPrompt: null,
  teamId,
  todosEnabled: false,
  toolPolicy: {},
  updatedAt: new Date('2026-01-01T00:00:00.000Z'),
  ...data,
})

const makeApp = (role: 'member' | 'owner' | 'admin') => {
  let createCalls = 0
  let created: ReturnType<typeof makeCreatedAgent> | null = null
  const db = {
    $executeRaw: async () => 0,
    agent: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        createCalls += 1
        created = makeCreatedAgent(data)
        return created
      },
      // A created agent's project decides whether its core documents home is
      // prepared; the migration then re-reads the created row.
      findFirst: async () => created,
      findMany: async () => [],
      findUnique: async () => created ? { projectId: created.projectId } : null,
    },
    // Preparing the new agent's documents home: the home exists, no migration
    // marker yet, and the knowledge viewer resolves the creator's live local
    // membership and reach.
    agentBinding: { findMany: async () => [] },
    dashboardDataset: { findMany: async () => [] },
    dashboardSourceMaterial: { findMany: async () => [] },
    // No Clients customer picture is any of these files.
    commsStream: { findUnique: async () => null },
    // None of these files is a built-in tool's image, so the run-scoped
    // tool-image arm never answers.
    toolImageAttachment: {
      findUnique: async (query: { where: { attachmentId: string } }) => {
        assert.equal(typeof query.where.attachmentId, 'string')
        return null
      },
      count: async (query: { where: { attachmentId: string } }) => {
        assert.equal(typeof query.where.attachmentId, 'string')
        return 0
      },
    },
    personalAssistantPortrait: {
      count: async (query: { where: { attachmentId: string } }) => {
        assert.equal(query.where.attachmentId, avatarAttachmentId)
        return 0
      },
    },
    financeNativeArtifactOutput: {
      count: async ({ where }: { where: { attachmentId: string } }) => {
        assert.deepEqual(where, { attachmentId: avatarAttachmentId })
        return 0
      },
    },
    financeCashReceipt: { count: async () => 0 },
    financeCashStatement: { count: async () => 0 },
    toolImageAttachmentRun: { findMany: async () => [] },
    smsDocument: {
      findFirst: async (query: { where: { attachmentId: string }; select: unknown }) => {
        assert.deepEqual(query, { where: { attachmentId: avatarAttachmentId },
          select: { business: { select: { organizationId: true } } } })
        return null
      },
    },
    agentCoreDocumentMigration: { findUnique: async () => null },
    channelMember: { findMany: async () => [] },
    knowledgeSpace: {
      findMany: async () => [],
      findFirst: async () => ({
        id: '00000000-0000-4000-8000-000000000040',
        projectId,
      }),
    },
    knowledgeSpaceMember: { findMany: async () => [] },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    user: { findUnique: async () => ({ uoaSub: null }) },
    team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null,
      systemManaged: false }), findMany: async () => [{ id: teamId }] },
    project: { findFirst: async () => ({ id: projectId }), findMany: async () => [{ id: projectId }] },
    projectMember: { findMany: async () => [{ projectId }] },
    guestSetup: { count: async () => 0 },
    teamMember: { findMany: async () => [{ teamId }], findUnique: async () => ({ id: 'local-team-seat' }) },
    attachment: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === avatarAttachmentId
          ? {
              id: avatarAttachmentId,
              kind: 'image',
              knowledgePageId: null,
              messageId: null,
              organizationId,
              uploaderId: userId,
            }
          : null,
    },
    knowledgePageVersion: {
      findFirst: async () => null,
    },
    organizationMember: {
      count: async () => 1,
      findUnique: async () => ({ role, deactivatedAt: null }),
      findFirst: async ({ where }: { where: { organizationId: string; userId: string } }) =>
        where.organizationId === organizationId && where.userId === userId
          ? { id: '00000000-0000-4000-8000-000000000099' }
          : null,
    },
    toolRegistryEntry: {
      findMany: async () => [],
    },
  }
  const prisma = {
    ...db,
    $transaction: async <T>(action: (tx: typeof db) => Promise<T>) => action(db),
  } as unknown as PrismaClient
  const actorContext: AuthorizedActionContext = {
    actionContext: { requestId: `request-${role}` },
    actor: { actorId: userId, actorType: 'user', roles: [role] },
    tenant: { organizationId, projectId, teamId },
  }
  const app = Fastify({ logger: false })
  registerAgentRoutes(app, {
    config: { model: {} },
    createAgentVisibilityScope: () => ({}),
    getChannelIfMember: async () => null,
    isAgentAccessibleToActor: async () => false,
    // A created agent always stages the required Markdown pair, including
    // when both initial documents are empty.
    fileService: {
      delete: async () => true,
      store: async (input: { filename: string }) => ({
        attachment: { id: `attachment-${input.filename}` },
        bytesWritten: 0,
      }),
    },
    knowledgeProvider: {
      getSpace: async () => null,
      migrateAgentCoreDocuments: async () => ({ kind: 'migrated', pageIds: [] }),
      updateAgentCoreDocuments: async () => ({ kind: 'updated', pageIds: [] }),
    },
    prisma,
    requireActorContext: () => actorContext,
    requireOrgAdmin: (_context: AuthorizedActionContext, reply) => {
      if (role === 'owner' || role === 'admin') return true
      void reply.code(403).send({ error: { code: 'FORBIDDEN' } })
      return false
    },
  } as unknown as Parameters<typeof registerAgentRoutes>[1])

  return {
    app,
    get createCalls() {
      return createCalls
    },
  }
}

test('owners and admins can enable to-dos while creating an agent; members cannot', async () => {
  const member = makeApp('member')
  try {
    const refused = await member.app.inject({
      method: 'POST',
      payload: { name: 'Member-enabled to-do agent', todosEnabled: true },
      url: '/api/v1/agents',
    })

    assert.equal(refused.statusCode, 403)
    assert.equal(refused.json().error.code, 'AGENT_TODOS_OWNER_REQUIRED')
    assert.match(refused.json().error.message, /Only organization owners or admins can enable to-dos/)
    assert.equal(member.createCalls, 0)
  } finally {
    await member.app.close()
  }

  for (const role of ['owner', 'admin'] as const) {
    const manager = makeApp(role)
    try {
      const created = await manager.app.inject({
      method: 'POST',
      payload: {
        avatarAttachmentId,
        name: 'Owner-enabled to-do agent',
        todosEnabled: true,
      },
      url: '/api/v1/agents',
    })

    assert.equal(created.statusCode, 201, created.body)
    assert.equal(created.json().data.todosEnabled, true)
      assert.equal(manager.createCalls, 1)
    } finally {
      await manager.app.close()
    }
  }

  const ordinaryMember = makeApp('member')
  try {
    const created = await ordinaryMember.app.inject({
      method: 'POST',
      payload: { avatarAttachmentId, name: 'Member-default to-do agent' },
      url: '/api/v1/agents',
    })

    assert.equal(created.statusCode, 201, created.body)
    assert.equal(created.json().data.todosEnabled, false)
    assert.equal(ordinaryMember.createCalls, 1)
  } finally {
    await ordinaryMember.app.close()
  }
})
