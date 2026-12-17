import assert from 'node:assert/strict'
import { Prisma } from '@prisma/client'

/**
 * The change journal rows the fixtures' writers recorded (`change-journal.ts`):
 * every canonical writer journals in its own transaction, so a fake
 * transaction models the journal lock, insert and notify instead of failing.
 */
export const fixtureJournal: Array<{ kind: string; spaceId: string; pageId: string | null }> = []

const journalStatement = (query: Prisma.Sql): 'lock' | 'insert' | 'notify' | null => {
  if (query.sql.includes("hashtext('knowledge_change_journal')")) return 'lock'
  if (query.sql.includes('INSERT INTO knowledge_change_journal')) return 'insert'
  if (query.sql.includes('pg_notify(')) return 'notify'
  return null
}

/** Journal inserts bind 11 values per row: organization, space, page, kind, … */
const recordJournalInsert = (query: Prisma.Sql) => {
  const rows = []
  for (let index = 0; index + 11 <= query.values.length; index += 11) {
    const [organizationId, spaceId, pageId, kind] = query.values.slice(index, index + 4) as Array<string | null>
    fixtureJournal.push({ kind: kind!, spaceId: spaceId!, pageId: pageId ?? null })
    rows.push({ seq: BigInt(fixtureJournal.length), organizationId, spaceId })
  }
  return rows
}

/** These provider fixtures explicitly represent a deployment-owned public page. */
export const deploymentPageTransaction = <T extends object>(tx: T): T => new Proxy(tx, {
  get(target, property) {
    if (property === '$executeRaw') return async (query: Prisma.Sql) => {
      if (journalStatement(query)) return 1
      if (query.sql.includes('pg_advisory_xact_lock_shared(hashtextextended(')) {
        assert.deepEqual(query.values, [`document-trigger-baseline:${projectId}`], 'lock the save against trigger creation')
        return 1
      }
      const delegate = Reflect.get(target, property)
      if (typeof delegate !== 'function') throw new Error(`Unexpected fixture statement: ${query.sql}`)
      return delegate.call(target, query)
    }
    if (property === 'approvalRequest') return { updateManyAndReturn: async () => [] }
    if (property === '$queryRaw') return async (query: Prisma.Sql) => {
      if (journalStatement(query) === 'insert') return recordJournalInsert(query)
      if (query.sql.includes('SELECT MAX(created_at) FROM agent_triggers')) {
        assert.deepEqual(query.values, [projectId])
        return [{ time: now }]
      }
      const statement = query.sql.replace(/\s+/g, ' ').trim()
      if (statement === [
        'SELECT DISTINCT a.id::text AS id FROM knowledge_pages p',
        'JOIN knowledge_spaces s ON s.id = p.space_id',
        'JOIN agents a ON a.id = COALESCE(p.private_to_agent_id, s.private_to_agent_id)',
        'OR EXISTS (SELECT 1 FROM agent_core_documents d WHERE d.page_id = p.id AND d.agent_id = a.id)',
        'WHERE p.id = ?::uuid AND p.organization_id = ?::uuid ORDER BY id',
      ].join(' ')) {
        assert.deepEqual(query.values, [pageId, organizationId], 'look up source policy owners for the exact fixture page')
        return [] // This deployment-owned fixture has no agent source policy owner.
      }
      if (statement === 'SELECT id FROM knowledge_pages WHERE id = ?::uuid'
        + ' AND organization_id = ?::uuid AND deleted_at IS NULL FOR UPDATE'
        || statement === 'SELECT id FROM knowledge_pages WHERE id = ?::uuid'
        + ' AND organization_id = ?::uuid FOR NO KEY UPDATE') {
        assert.deepEqual(query.values, [pageId, organizationId], 'lock the exact fixture page and tenant')
        return [{ id: pageId }]
      }
      if (statement === 'SELECT id FROM knowledge_spaces WHERE id = ?::uuid FOR SHARE') {
        assert.deepEqual(query.values, [spaceId])
        return [{ id: spaceId }]
      }
      if (query.sql.includes('SELECT DISTINCT a.id::text AS id FROM knowledge_page_versions')) return []
      if (query.sql.includes('RETURNING v.embedding_source AS source')) return [{ source: 'deployment' }]
      const delegate = Reflect.get(target, property)
      if (typeof delegate !== 'function') throw new Error(`Unexpected fixture query: ${query.sql}`)
      return delegate.call(target, query)
    }
    return Reflect.get(target, property)
  },
})

export const scopedColumns = {
  channelId: 'channel_id',
  organizationId: 'organization_id',
  privateToAgentId: 'private_to_agent_id',
  projectId: 'project_id',
  sensitivityTier: 'sensitivity_tier',
  teamId: 'team_id',
  threadId: 'thread_id',
  userId: 'user_id',
  visibility: 'visibility',
}

export const organizationId = '00000000-0000-4000-8000-000000000001'
export const otherOrganizationId = '00000000-0000-4000-8000-000000000002'
export const projectId = '00000000-0000-4000-8000-000000000003'
export const spaceId = '00000000-0000-4000-8000-000000000004'
export const pageId = '00000000-0000-4000-8000-000000000005'
export const parentPageId = '00000000-0000-4000-8000-000000000006'
export const now = new Date('2026-05-31T10:00:00.000Z')

export type QueryArgs = {
  data?: Record<string, unknown>
  include?: unknown
  orderBy?: unknown
  select?: Record<string, unknown>
  where?: Record<string, unknown>
}

export const versionConflictError = () =>
  new Prisma.PrismaClientKnownRequestError(
    'Unique constraint failed on the fields: (`page_id`,`version_number`)',
    {
      clientVersion: 'test',
      code: 'P2002',
      meta: { target: ['page_id', 'version_number'] },
    },
  )

export const pageRow = (
  input: {
    id?: string
    latestVersionNumber?: number
    organizationId?: string
    parentPageId?: string | null
    status?: 'draft' | 'published' | 'archived'
    taskId?: string | null
  } = {},
) => ({
  id: input.id ?? pageId,
  spaceId,
  title: 'Runbook',
  summary: 'Ops runbook',
  metadata: null,
  parentPageId: input.parentPageId ?? null,
  position: 0,
  status: input.status ?? 'draft',
  publishedVersionId: null,
  privateToAgentId: null,
  taskId: input.taskId ?? null,
  organizationId: input.organizationId ?? organizationId,
  projectId,
  teamId: null,
  channelId: null,
  threadId: null,
  userId: null,
  visibility: 'project',
  sensitivityTier: 'normal',
  createdBy: 'user-1',
  deletedAt: null,
  createdAt: now,
  updatedAt: now,
  labels: [{ name: 'ops', normalizedName: 'ops' }],
  versions: [{
    id: `version-${input.latestVersionNumber ?? 1}`,
    pageId: input.id ?? pageId,
    versionNumber: input.latestVersionNumber ?? 1,
    body: '# Runbook',
    bodyRef: null,
    authorType: 'user',
    authorId: 'user-1',
    changeComment: null,
    createdAt: now,
    basisScopes: [],
    disclosureSources: [],
  }],
  publishedVersion: null,
})

export const agentA = '00000000-0000-4000-8000-000000000101'
export const agentB = '00000000-0000-4000-8000-000000000102'
export const foreignAgent = '00000000-0000-4000-8000-000000000103'

export const spaceRow = (members: Array<{ userId: string | null; agentId: string | null }> = []) => ({
  id: spaceId,
  name: 'Engineering',
  description: null,
  metadata: null,
  ownerAgentId: null,
  writeRestricted: false,
  members,
  organizationId,
  projectId,
  teamId: null,
  channelId: null,
  threadId: null,
  userId: null,
  visibility: 'project',
  sensitivityTier: 'normal',
  privateToAgentId: null,
  createdBy: 'user-1',
  deletedAt: null,
  createdAt: now,
  updatedAt: now,
})

