import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import type { BuiltinToolRuntimeContext } from '../tool-types.js'

export const ORG_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d001'
export const PROJECT_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d002'
export const TEAM_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d003'
export const USER_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d004'
export const RUN_CHANNEL_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d005'
export const TARGET_CHANNEL_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d006'
export const THREAD_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d007'
export const AGENT_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d008'
export const NEW_CHANNEL_ID = '4f7d1c00-0e64-4d10-a517-0d0b69c1d009'

export const UOA_IDENTITY = {
  subject: 'uoa-subject-1',
  organizationId: 'uoa-org-1',
  teamId: 'uoa-team-1',
  tokenVersion: 3,
}

export type PrismaStub = Record<string, unknown>

/** A complete published pair, including the exact empty sources recovery checks. */
export const completedCoreDocuments = () => {
  const rows = (['identity', 'working_rules'] as const).map(role => ({ role, page: {
    deletedAt: null, id: `page-${role}`, parentPageId: null, projectId: PROJECT_ID,
    kind: 'file', documentRole: role, title: role === 'identity' ? 'AGENTS.md' : 'personality.md',
    sensitivityTier: 'normal', visibility: 'private',
    space: { deletedAt: null, id: 'agent-documents', organizationId: ORG_ID, ownerAgentId: AGENT_ID,
      projectId: PROJECT_ID, sensitivityTier: 'normal', visibility: 'private' },
    publishedVersion: { attachmentId: `source-${role}`, id: `version-${role}`, versionNumber: 1,
      sourceContentHash: createHash('sha256').update('').digest('hex'), basisScopes: [], disclosureSources: [] },
  } }))
  return {
    agentCoreDocumentMigration: { findUnique: async () => ({ documentCount: rows.length }) },
    agentCoreDocument: { findMany: async ({ where }: {
      where: { agentId: string; agent: { organizationId: string } }
    }) => where.agentId === AGENT_ID && where.agent.organizationId === ORG_ID ? rows : [] },
    attachment: { findMany: async ({ where }: { where: { id: { in: string[] }; organizationId: string } }) =>
      where.organizationId === ORG_ID ? rows.map(row => ({ id: row.page.publishedVersion.attachmentId }))
        .filter(source => where.id.in.includes(source.id)) : [] },
  }
}

/** Creation locks and re-reads the saved trigger before placing its reporting conversation. */
export const withTriggerPlacement = (prisma: PrismaStub): PrismaStub => {
  const triggers = prisma.agentTrigger as {
    create?: (input: { data: Record<string, unknown> }) => Promise<{ id: string }>
    findUnique?: unknown
    findUniqueOrThrow?: unknown
  } | undefined
  const create = triggers?.create
  if (!create || triggers?.findUnique || triggers?.findUniqueOrThrow || prisma.$queryRaw) return prisma
  const rows = new Map<string, Record<string, unknown>>()
  return {
    ...prisma,
    agentTrigger: {
      ...triggers,
      create: async (input: { data: Record<string, unknown> }) => {
        const saved = await create(input)
        rows.set(saved.id, { reportThreadId: null, ...input.data, ...saved })
        return { id: saved.id }
      },
      findUnique: async ({ where }: { where: { id: string } }) => rows.get(where.id) ?? null,
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        const row = rows.get(where.id)
        assert.ok(row, 'Expected to read the trigger created in this transaction')
        return row
      },
    },
    $queryRaw: async (query: { sql: string; values: string[] }) => {
      assert.match(query.sql, /SELECT id FROM agent_triggers WHERE id = .+ FOR NO KEY UPDATE/)
      const [id] = query.values
      assert.ok(id && rows.has(id))
      return [{ id }]
    },
  }
}

export const buildContext = (
  role: 'owner' | 'admin' | 'member',
  prisma: PrismaStub,
  options: { uoaIdentity?: boolean } = {},
): BuiltinToolRuntimeContext =>
  ({
    actorContext: {
      actionContext: {
        requestId: 'request-1',
        teamId: TEAM_ID,
        ...(options.uoaIdentity ? { uoaIdentity: UOA_IDENTITY } : {}),
      },
      actor: { actorId: USER_ID, actorType: 'user', roles: [role] },
      tenant: {
        organizationId: ORG_ID,
        projectId: PROJECT_ID,
        teamId: TEAM_ID,
      },
    },
    agentId: 'assistant-1',
    agentKind: 'personal_assistant',
    channel: { id: RUN_CHANNEL_ID, organizationId: ORG_ID, owningTeamId: TEAM_ID },
    ledgerIdentity: null,
    prisma: {
      organization: { findUnique: async () => ({ externalOrgId: null }) },
      // Nobody here has agent rules (docs/standards/member-agent-rules.md).
      scopedSetting: { findMany: async () => [], findFirst: async () => null },
      user: { findUnique: async () => ({ uoaSub: null }) },
      team: { findFirst: async () => ({ externalOrgId: null, externalTeamId: null, systemManaged: false }) },
      organizationMember: {
        // `findUnique` resolves the acting member; `findFirst` is the
        // active-membership check the owner stamp runs before creating an agent.
        findFirst: async () => ({ id: 'membership-1' }),
        findUnique: async () => ({ role, deactivatedAt: null }),
        count: async () => 1,
      },
      productAccountLink: { findUnique: async () => null },
      ...withTriggerPlacement(prisma),
    },
    realtimeTransport: {},
    run: { id: 'run-1', interactive: true, messageId: 'message-1', threadId: THREAD_ID },
    runContext: { soleReaderUserId: USER_ID },
    toolCallId: 'call-1',
  }) as unknown as BuiltinToolRuntimeContext

export const rejection = async (promise: Promise<unknown>): Promise<string> => {
  try {
    await promise
  } catch (error) {
    return error instanceof Error ? error.message : String(error)
  }
  throw new Error('expected the tool to refuse')
}

// The columns `mapAgentRecord` reads, so the tool sees the same record the
// Agents page renders.
export const buildAgentRow = (input: {
  id: string
  name: string
  role: string
  channelIds: string[]
}) => ({
  agentKind: 'shared' as const,
  avatarAttachmentId: null,
  bindings: input.channelIds.map((channelId) => ({ channelId })),
  createdAt: new Date('2026-01-01T00:00:00Z'),
  delegationMode: 'none' as const,
  effort: 'medium' as const,
  id: input.id,
  messages: [],
  model: null,
  name: input.name,
  parentAgentId: null,
  provider: null,
  role: input.role,
  runs: [],
  status: 'idle' as const,
  surfacePolicy: 'shared' as const,
  systemManaged: false,
  systemPrompt: null,
  todosEnabled: false,
  updatedAt: new Date('2026-01-01T00:00:00Z'),
  visibility: 'team' as const,
})
