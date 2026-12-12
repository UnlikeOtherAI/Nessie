import type { ApiClient } from '@nessie/client-core'
import { AGENT_ID, ORG, PROJECT, USER } from './fixture-data'

const SPACE = '72000000-0000-4000-8000-000000000001'
const PERSONAL = '72000000-0000-4000-8000-000000000002'
const now = '2026-10-26T10:00:00Z'
const params = new URLSearchParams(location.search)
const mode = params.get('memoryState') ?? 'loaded'
const calls: string[] = []
Object.assign(window, { __agentMemoryCalls: calls })
const space = {
  id: SPACE, name: 'Delivery Helper — Documents', ownerAgentId: AGENT_ID,
  organizationId: ORG, projectId: PROJECT, description: null, metadata: null,
  visibility: 'private', sensitivityTier: 'normal', writeRestricted: false,
  memberAgentIds: [], memberUserIds: [], canWrite: true, canManageAccess: true,
  createdBy: USER, deletedAt: null, sourceRef: 'fixture', visibilityReason: 'fixture',
  policyChainTrace: [], createdAt: now, updatedAt: now,
}
const personal = { ...space, id: PERSONAL, name: 'My Documents', ownerAgentId: null }
const root = (value: typeof space | typeof personal) => ({ ...value, spaceId: value.id, projectName: null })
const page = {
  ...space, id: '72000000-0000-4000-8000-000000000003', spaceId: SPACE, title: 'AGENTS.md',
  kind: 'document', summary: null, parentPageId: null, position: 0, status: 'published', labels: [],
  latestVersion: null, publishedVersion: null, publishedVersionId: null, childPageIds: [], taskId: null, revision: 0,
}
const memory = (scope: string) => ({
  revisionId: '72000000-0000-4000-8000-000000000004', recordId: '72000000-0000-4000-8000-000000000005',
  scope, role: 'knowledge', state: 'active', slot: null, otherAgent: false,
  text: 'Confirm delivery dates with the carrier before replying.',
})

/** Actual profile and Finder components over synthetic, requester-scoped data. */
export const withMemoryAnswers = (base: ApiClient): ApiClient => {
  const get = async (path: string): Promise<unknown> => {
    const url = new URL(path, location.origin)
    if (url.pathname.startsWith(`/api/v1/agents/${AGENT_ID}/memor`)) calls.push(path)
    if (url.pathname === `/api/v1/agents/${AGENT_ID}/memory`) {
      if (mode === 'loading') return new Promise(() => undefined)
      if (mode === 'error') throw new Error('Memory settings are unavailable.')
      return { canChange: params.get('readonly') !== '1', enabled: true, refusal: 'Only its manager can change this.',
        connection: { configured: mode !== 'disconnected', identityReady: true, service: 'remember.ninja' } }
    }
    if (url.pathname === `/api/v1/agents/${AGENT_ID}/memories`) return {
      card: null, nextOffset: null, scope: url.searchParams.get('scope'), retrieval: 'list',
      records: url.searchParams.get('store') === 'local' || ['empty', 'disconnected'].includes(mode)
        ? [] : [memory(url.searchParams.get('scope') ?? 'personal')],
    }
    if (url.pathname.startsWith(`/api/v1/agents/${AGENT_ID}/memories/`)) return {
      ...memory('personal'), canEdit: false, canForget: false, createdAt: now,
      markdown: memory('personal').text, descriptor: 'Delivery dates', sources: [],
    }
    if (url.pathname === `/api/v1/agents/${AGENT_ID}/docs`) return {
      core: { state: 'active' }, coreDocuments: [], space: { canRead: true, id: SPACE, name: space.name },
    }
    if (url.pathname === '/api/v1/knowledge/root') return { myDocuments: root(personal),
      projects: [], agentHomes: [root(space)], agentHomesTruncated: false,
      shared: [], sharedTruncated: false, sharedWithMeCount: 0 }
    if (url.pathname === '/api/v1/knowledge/spaces') return [space]
    if (url.pathname === `/api/v1/knowledge/spaces/${SPACE}`) return space
    if (url.pathname === `/api/v1/knowledge/spaces/${PERSONAL}`) return personal
    if (url.pathname === `/api/v1/knowledge/spaces/${SPACE}/page-summaries`) return [page]
    if (url.pathname === `/api/v1/knowledge/spaces/${PERSONAL}/page-summaries`) return []
    if (url.pathname === '/api/v1/agents') return [await base.get(`/api/v1/agents/${AGENT_ID}`)]
    return base.get(path)
  }
  return { ...base, get,
    getPage: async (path: string) => ({ data: await get(path), meta: { hasMore: false } }),
    post: async (path: string, body: unknown) => path === '/api/v1/knowledge/my-docs'
      ? { spaceId: PERSONAL } : base.post(path, body),
  } as unknown as ApiClient
}
