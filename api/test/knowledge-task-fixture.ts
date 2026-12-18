import assert from 'node:assert/strict'

import Fastify from 'fastify'
import type { Prisma, PrismaClient } from '@prisma/client'
import type { AuthorizedActionContext } from '@nessie/schemas'
import { type FileService } from '@nessie/runtime'
import {
  type CreatePageInput,
  type KnowledgePageRecord,
  type KnowledgeProvider,
} from '@nessie/knowledge'
import { registerKnowledgeTaskRoutes } from '../src/routes/knowledge-tasks.js'

export const organizationId = '00000000-0000-4000-8000-000000000001'
export const projectId = '00000000-0000-4000-8000-000000000002'
// The selected team, which holds the test project.
export const teamId = '00000000-0000-4000-8000-0000000000f2'
export const userId = '00000000-0000-4000-8000-000000000003'
export const taskId = '00000000-0000-4000-8000-000000000007'
export const docsSpaceId = '00000000-0000-4000-8000-000000000008'
export const pageId = '00000000-0000-4000-8000-000000000010'
export const versionId = '00000000-0000-4000-8000-000000000011'

export const actorContext: AuthorizedActionContext = {
  actor: { actorType: 'user', actorId: userId, roles: ['owner'] },
  tenant: { organizationId, projectId, teamId: teamId as never },
  actionContext: { requestId: 'req-kb-tasks-test' },
}

const policyRow = (effect: 'allow' | 'deny') => ({
  id: '00000000-0000-4000-8000-000000000099',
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

export const makePage = (input: Partial<KnowledgePageRecord> = {}): KnowledgePageRecord => ({
  id: pageId,
  spaceId: docsSpaceId,
  title: 'Ticket note',
  summary: null,
  metadata: null,
  kind: 'document',
  parentPageId: null,
  position: 0,
  status: 'draft',
  taskId,
  labels: [],
  latestVersion: {
    id: versionId,
    pageId,
    versionNumber: 1,
    body: '<p>hello</p>',
    bodyRef: null,
    authorType: 'user',
    authorId: userId,
    changeComment: null,
    createdAt: '2026-07-06T10:00:00.000Z',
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
  createdAt: '2026-07-06T10:00:00.000Z',
  updatedAt: '2026-07-06T10:00:00.000Z',
  ...input,
})

type MakeAppOptions = {
  policyEffect?: 'allow' | 'deny'
  actorContextOverride?: AuthorizedActionContext
  task?: { id: string; title: string | null; projectId: string | null } | null
  existingMyDocsSpaceId?: string | null
  existingProjectDocsSpaceId?: string | null
  projectMemberships?: string[]
  createProviderPage?: KnowledgeProvider['createPage']
  fileServiceOverrides?: Partial<{
    store: () => Promise<{ attachment: { id: string }; bytesWritten: number }>
    delete: FileService['delete']
  }>
}

export const makeApp = (options: MakeAppOptions = {}) => {
  const auditLogs: Array<Record<string, unknown>> = []
  const createPageCalls: CreatePageInput[] = []
  const spaceCreateCalls: Array<Record<string, unknown>> = []
  const ticketPageQueries: Array<Record<string, unknown>> = []
  const spreadsheetHeads: unknown[] = []
  const journalWrites: Array<{ organizationId: unknown; spaceId: unknown; kind: unknown }> = []

  const defaultCreatePage: KnowledgeProvider['createPage'] = async (input) => {
    createPageCalls.push(input)
    return makePage({ title: input.title, taskId: input.taskId ?? null, kind: input.kind ?? 'document',
      parentPageId: input.parentPageId ?? null })
  }

  const localUser = { findUnique: async ({ where }: { where: { id: string } }) =>
    where.id === (options.actorContextOverride ?? actorContext).actor.actorId
      ? { id: where.id, uoaSub: null } : null }
  const txPrisma = {
    user: localUser,
    $executeRaw: async () => 0,
    $queryRaw: async (query: Prisma.Sql | TemplateStringsArray, ...values: unknown[]) => {
      if (!('sql' in query)) {
        assert.match(query.join('?'), /SELECT id FROM projects WHERE id = \?::uuid\s+AND organization_id = \?::uuid AND deleted_at IS NULL FOR SHARE/)
        const [lockedProjectId, lockedOrganizationId] = values
        return lockedProjectId === projectId && lockedOrganizationId === organizationId ? [{ id: projectId }] : []
      }
      assert.ok(query.sql.includes('INSERT INTO knowledge_change_journal'))
      const row = { organizationId: query.values[0], spaceId: query.values[1], kind: query.values[3] }
      journalWrites.push(row)
      return [{ ...row, seq: BigInt(journalWrites.length) }]
    },
    // My Documents are filed under a project of the selected team.
    project: { findMany: async () => [{ id: projectId }] },
    auditLog: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        auditLogs.push(data)
      },
      // The hash-chain audit writer reads the current chain tip first.
      findFirst: async () => null,
    },
    spreadsheetHead: { create: async ({ data }: { data: unknown }) => { spreadsheetHeads.push(data); return data } },
    knowledgeSpace: {
      findMany: async () => [],
      findFirst: async (args: { where: Record<string, unknown> }) => {
        // Personal spaces have a userId filter; project spaces do not.
        if ('userId' in args.where) {
          return options.existingMyDocsSpaceId ? { id: options.existingMyDocsSpaceId } : null
        }
        return options.existingProjectDocsSpaceId ? { id: options.existingProjectDocsSpaceId } : null
      },
      create: async (args: { data: Record<string, unknown> }) => {
        spaceCreateCalls.push(args.data)
        return { id: args.data['userId'] ? docsSpaceId : docsSpaceId }
      },
    },
  }

  const prisma = {
    user: localUser,
    $queryRaw: async () => (options.policyEffect === 'deny' ? [policyRow('deny')] : [policyRow('allow')]),
    $transaction: async <T>(callback: (tx: typeof txPrisma) => Promise<T>) => callback(txPrisma),
    projectMember: {
      findMany: async () => (options.projectMemberships ?? [projectId]).map((id) => ({ projectId: id })),
    },
    agent: { findMany: async () => [] },
    project: { findMany: async () => [{ id: projectId }] },
    agentBinding: { findMany: async () => [] },
    // The knowledge viewer resolves a live entitlement first: an unbound local
    // organisation with an active membership, plus the person's channel and
    // team reach for the version disclosure viewer.
    channelMember: { findMany: async () => [] },
    organization: { findUnique: async () => ({ externalOrgId: null }) },
    organizationMember: { findFirst: async () => ({ id: 'member-1', role: 'owner' }) },
    teamMember: { findMany: async () => [] },
    guestSetup: { count: async () => 0 },
    knowledgeSpaceMember: { findMany: async () => [] },
    knowledgeSpace: txPrisma.knowledgeSpace,
    task: {
      findFirst: async () =>
        options.task === null
          ? null
          : options.task ?? { id: taskId, title: 'Fix the thing', projectId },
    },
    knowledgePage: {
      findMany: async (args: { where: Record<string, unknown> }) => {
        ticketPageQueries.push(args.where)
        return []
      },
    },
  } as unknown as PrismaClient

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
    addFileVersion: async () => null,
    archivePage: async () => null,
    archiveSpace: async () => null,
    createPage: options.createProviderPage ?? defaultCreatePage,
    createSpace: async () => {
      throw new Error('createSpace should not be called directly by the tasks routes')
    },
    getPage: async () => null,
    getSpace: async () => ({
      id: docsSpaceId,
      name: 'Project Documents',
      description: null,
      metadata: { projectDocuments: true },
      writeRestricted: false,
      memberUserIds: [],
      memberAgentIds: [],
      organizationId,
      projectId,
      teamId: null,
      channelId: null,
      threadId: null,
      userId: null,
      visibility: 'project',
      sensitivityTier: 'normal',
      privateToAgentId: null,
      ownerAgentId: null,
      createdBy: userId,
      deletedAt: null,
      createdAt: '2026-07-06T10:00:00.000Z',
      updatedAt: '2026-07-06T10:00:00.000Z',
    }),
    listPages: async () => [],
    listPageSummaries: async () => [],
    listRecentPages: async () => [],
    listSpaces: async () => ({ data: [], meta: { cursor: null, hasMore: false } }),
    listVersions: async () => [],
    movePage: async () => null,
    publishPage: async () => null,
    restoreVersion: async () => null,
    searchPages: async () => ({ data: [], meta: { cursor: null, hasMore: false } }),
    updatePage: async () => null,
    updateSpace: async () => null,
  }

  const fileService = {
    store: options.fileServiceOverrides?.store ?? (async () => ({
      attachment: { id: '00000000-0000-4000-8000-000000000012' },
      bytesWritten: 3,
    })),
    delete: options.fileServiceOverrides?.delete ?? (async () => true),
    openStream: async () => null,
    purgeKnowledgePageFiles: async () => undefined,
    checkQuota: async () => ({ allowed: true }),
    currentUsage: async () => ({ usedBytes: 0n, limitBytes: null }),
    usageForScope: async () => 0n,
  }

  const app = Fastify({ logger: false })
  registerKnowledgeTaskRoutes(app, {
    prisma,
    knowledgeProvider: provider,
    fileService,
    requireActorContext: () => options.actorContextOverride ?? actorContext,
  } as unknown as Parameters<typeof registerKnowledgeTaskRoutes>[1])

  return { app, auditLogs, createPageCalls, spaceCreateCalls, ticketPageQueries, journalWrites, spreadsheetHeads }
}
