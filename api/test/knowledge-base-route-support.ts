import Fastify from 'fastify'
import { Prisma, type PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import {
  KnowledgePageRecord,
  KnowledgeProvider,
  KnowledgeSpaceRecord,
} from '@nessie/knowledge'
import { registerKnowledgeBaseRoutes } from '../src/routes/knowledge-base.js'

export const organizationId = '00000000-0000-4000-8000-000000000001'
export const projectId = '00000000-0000-4000-8000-000000000002'
export const userId = '00000000-0000-4000-8000-000000000003'
export const spaceId = '00000000-0000-4000-8000-000000000004'
export const pageId = '00000000-0000-4000-8000-000000000005'
export const versionId = '00000000-0000-4000-8000-000000000006'
// The selected team, which holds the test project.
export const teamId = '00000000-0000-4000-8000-000000000007'

export const actorContext: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
  tenant: { organizationId, projectId, teamId: teamId as never },
  actionContext: { requestId: 'req-kb-test' },
}

export const policyRow = (effect: 'allow' | 'deny') => ({
  id: `00000000-0000-4000-8000-0000000000${effect === 'allow' ? '10' : '11'}`,
  scope: 'organization',
  scopeId: organizationId,
  resourceType: 'knowledge_page',
  action: 'create',
  effect,
  priority: 10,
  conditions: null,
  actorType: 'role',
  actorId: '*',
})

export const makeSpace = (input: Partial<KnowledgeSpaceRecord> = {}): KnowledgeSpaceRecord => ({
  id: spaceId,
  name: 'Engineering',
  description: null,
  metadata: null,
  writeRestricted: false,
  memberUserIds: [],
  memberAgentIds: [],
  ownerAgentId: null,
  organizationId,
  projectId,
  teamId: null,
  channelId: null,
  threadId: null,
  userId: null,
  visibility: 'project',
  sensitivityTier: 'normal',
  privateToAgentId: null,
  createdBy: userId,
  deletedAt: null,
  createdAt: '2026-05-31T10:00:00.000Z',
  updatedAt: '2026-05-31T10:00:00.000Z',
  ...input,
})

export const makePage = (input: Partial<KnowledgePageRecord> = {}): KnowledgePageRecord => ({
  id: pageId,
  spaceId,
  title: 'Runbook',
  summary: null,
  metadata: null,
  parentPageId: null,
  position: 0,
  status: 'draft',
  labels: ['ops'],
  latestVersion: {
    id: versionId,
    pageId,
    versionNumber: 1,
    body: '# Runbook',
    bodyRef: null,
    authorType: 'user',
    authorId: userId,
    changeComment: null,
    createdAt: '2026-05-31T10:00:00.000Z',
    basisScopes: [],
    disclosureSources: [],
  },
  publishedVersion: null,
  publishedVersionId: null,
  organizationId,
  projectId,
  teamId: null,
  channelId: null,
  threadId: null,
  userId: null,
  visibility: 'project',
  sensitivityTier: 'normal',
  privateToAgentId: null,
  createdBy: userId,
  deletedAt: null,
  createdAt: '2026-05-31T10:00:00.000Z',
  updatedAt: '2026-05-31T10:00:00.000Z',
  ...input,
})

export const versionConflictError = () =>
  new Prisma.PrismaClientKnownRequestError(
    'Unique constraint failed on the fields: (`page_id`,`version_number`)',
    {
      clientVersion: 'test',
      code: 'P2002',
      meta: { target: ['page_id', 'version_number'] },
    },
  )

export const makeProvider = (
  calls: string[],
  overrides: Partial<KnowledgeProvider> = {},
): KnowledgeProvider => {
  const provider: KnowledgeProvider = {
    id: 'test',
    kind: 'first_party',
    capabilities: {
      canWrite: true,
      canIncrementalSync: false,
      supportsNativeSearch: true,
      supportsServerSideACL: true,
      supportsVersionHistory: true,
      supportsHierarchicalPages: true,
      supportsDeterministicSearch: true,
    },
    archivePage: async () => null,
    archiveSpace: async () => null,
    createPage: async () => {
      calls.push('createPage')
      return makePage()
    },
    createSpace: async () => {
      calls.push('createSpace')
      return makeSpace()
    },
    getPage: async () => makePage(),
    getSpace: async () => makeSpace(),
    listPages: async () => [],
    listPageSummaries: async () => [],
    listRecentPages: async () => [],
    listSpaces: async () => ({ data: [], meta: { cursor: null, hasMore: false } }),
    listVersions: async () => [makePage().latestVersion]
      .filter((version): version is NonNullable<typeof version> => version !== null),
    movePage: async () => null,
    publishPage: async () => null,
    restoreVersion: async () => null,
    searchPages: async () => ({ data: [], meta: { cursor: null, hasMore: false } }),
    updatePage: async () => null,
    updateSpace: async () => null,
  }
  return { ...provider, ...overrides }
}

export const makeApp = (
  effect: 'allow' | 'deny',
  providerOverrides: Partial<KnowledgeProvider> = {},
  actorContextOverride: AuthorizedActionContext = actorContext,
  visibleAgentIds: string[] = [],
) => {
  const auditLogs: Array<Record<string, unknown>> = []
  const calls: string[] = []
  const prisma = {
    $queryRaw: async () => (effect === 'allow' ? [policyRow('allow')] : [policyRow('deny')]),
    // The hash-chain audit writer takes a pg advisory lock + reads the chain tip.
    $executeRaw: async () => 0,
    $transaction: async (operation: (tx: unknown) => Promise<unknown>) => operation(prisma),
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        auditLogs.push(data)
      },
      // The hash-chain audit writer reads the current chain tip first.
      findFirst: async () => null,
    },
    // The per-space access layer (loadSpaceViewer) resolves the caller's project
    // memberships; the actor is a member of the space's project.
    projectMember: {
      findMany: async () => [{ projectId }],
    },
    project: {
      findMany: async () => [{ id: projectId }],
      findFirst: async () => ({ teamId }),
    },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    // The live local membership is the role authority, so it serves the role
    // each test's actor holds.
    organizationMember: {
      findFirst: async () => ({
        id: 'member-1',
        role: actorContextOverride.actor.roles?.includes('owner') ? 'owner' : 'member',
      }),
    },
    channelMember: { findMany: async () => [] },
    teamMember: { findMany: async () => [] },
    // A page mutation first asks whether the page is an agent core document;
    // none of these fixture pages are.
    agentCoreDocument: { findUnique: async () => null },
    agent: { findMany: async () => visibleAgentIds.map((id) => ({ id })) },
    agentBinding: {
      findMany: async () => [],
    },
    knowledgeSpaceMember: {
      findMany: async () => [],
    },
  } as unknown as PrismaClient
  const app = Fastify({ logger: false })
  registerKnowledgeBaseRoutes(app, {
    prisma,
    knowledgeProvider: makeProvider(calls, providerOverrides),
    requireActorContext: () => actorContextOverride,
  } as unknown as Parameters<typeof registerKnowledgeBaseRoutes>[1])
  return { app, auditLogs, calls }
}
