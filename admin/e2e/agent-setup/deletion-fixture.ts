import { KnowledgePageSummarySchema } from '@nessie/schemas'
import { AGENT_ID, ORG, PROJECT, TEAM, USER } from './fixture-data'

export const DOC_SPACE = '71000000-0000-4000-8000-000000000010'
const folder = '71000000-0000-4000-8000-000000000011'
const note = '71000000-0000-4000-8000-000000000012'
export const DOC_FILE = '71000000-0000-4000-8000-000000000013'
export const DOC_VERSION = '71000000-0000-4000-8000-000000000014'
const stamp = '2026-11-09T12:00:00.000Z'
const page = (id: string, title: string, kind: 'folder' | 'document' | 'file', parentPageId: string | null) => {
  const version = kind === 'folder' ? null : {
    id: DOC_VERSION, pageId: id, versionNumber: 1, body: null, bodyRef: null, attachmentId: null,
    sourceContentHash: null, authorType: 'user', authorId: USER, changeComment: null, createdAt: stamp,
  }
  return KnowledgePageSummarySchema.parse({
    id, title, kind, parentPageId, spaceId: DOC_SPACE, organizationId: ORG, projectId: PROJECT, teamId: TEAM,
    summary: null, metadata: null, position: 0, status: 'published', labels: [], latestVersion: version,
    publishedVersion: version, publishedVersionId: version?.id ?? null, revision: 0,
    childPageIds: id === folder ? [note, DOC_FILE] : [], visibility: 'project', sensitivityTier: 'normal',
    taskId: null, createdBy: USER, deletedAt: null, createdAt: stamp, updatedAt: stamp,
    sourceRef: 'fixture', visibilityReason: 'fixture', policyChainTrace: [],
  })
}
const pages = [page(folder, 'Research', 'folder', null), page(note, 'Notes', 'document', folder),
  page(DOC_FILE, 'Leads.txt', 'file', folder)]

export const deletionRead = (path: string, mode: string | null): unknown => {
  if (path === `/api/agents/${AGENT_ID}/deletion-documents`) {
    if (mode === 'refused') throw new Error('The complete document home is unavailable.')
    return [{ id: DOC_SPACE, name: 'Shared Helper documents', pageCount: mode === 'incomplete' ? 4 : 3 }]
  }
  if (path === `/api/knowledge-base/spaces/${DOC_SPACE}/page-summaries`) return pages
  if (path === `/api/knowledge-base/pages/${note}`) return {
    ...pages[1], latestVersion: { ...pages[1]!.latestVersion, body: '# Research notes\nKeep this work.\n' },
  }
  return undefined
}
